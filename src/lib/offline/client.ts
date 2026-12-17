import { Network } from '@capacitor/network';
import { useEffect, useState } from 'react';
import type { Role } from '../auth';
import { today } from '../format';
import {
  applyMutation,
  computeBatchBirdBalance,
  computeBatchCostSummary,
  computeBatchOpeningPopulation,
  computeBatchReportInputs,
  computeSaleBalances,
  emptySnapshot,
  snapshotToRaw,
} from './engine';
import {
  checkOnline,
  idbDriver,
  isNetworkError,
  loadOutbox,
  loadSnapshot,
  newUuid,
  saveOutbox,
  saveSnapshot,
  type StorageDriver,
} from './storage';
import {
  executeOpOnSupabase,
  getSyncStatus,
  notifySyncListeners,
  pullFarmSnapshot,
  refreshSyncCounts,
  subscribeSync,
  syncFarm,
} from './sync';
import type { FarmSnapshot, OfflineOp, OutboxItem, SyncStatus } from './types';

export async function getFarmSnapshot(
  farmId: string,
  role: Role | null = null,
  options: { preferFresh?: boolean } = {},
  driver: StorageDriver = idbDriver,
): Promise<FarmSnapshot> {
  const existing = await loadSnapshot(farmId, driver);
  const online = await checkOnline();

  if (online && (options.preferFresh || !existing)) {
    try {
      const outbox = await loadOutbox(farmId, driver);
      if (outbox.some(x => x.status === 'pending')) {
        await syncFarm(farmId, role, driver);
        return (await loadSnapshot(farmId, driver)) ?? existing ?? emptySnapshot(farmId);
      }
      const fresh = await pullFarmSnapshot(farmId, role, driver);
      await refreshSyncCounts(farmId, driver);
      return fresh;
    } catch (e) {
      if (!isNetworkError(e) && !existing) throw e;
    }
  }

  await refreshSyncCounts(farmId, driver);
  return existing ?? emptySnapshot(farmId);
}

export async function runMutation(
  farmId: string,
  role: Role | null,
  label: string,
  op: OfflineOp,
  driver: StorageDriver = idbDriver,
): Promise<{ queued: boolean; createdId?: string }> {
  const current = (await loadSnapshot(farmId, driver)) ?? emptySnapshot(farmId);
  const todayDate = today();

  // Always validate & compute optimistic snapshot first so rules are enforced offline too
  const { snapshot: optimistic, createdId } = applyMutation(current, op, role, todayDate, newUuid);
  const outbox = await loadOutbox(farmId, driver);
  const online = await checkOnline();

  if (online && outbox.length === 0) {
    try {
      const map = await executeOpOnSupabase(op, {});
      const realId = createdId ? map[createdId] ?? createdId : undefined;
      try {
        await pullFarmSnapshot(farmId, role, driver);
      } catch {
        await saveSnapshot(optimistic, driver);
      }
      await refreshSyncCounts(farmId, driver);
      return { queued: false, createdId: realId };
    } catch (e) {
      if (!isNetworkError(e)) throw e;
      // Network dropped mid-request: queue offline
    }
  }

  const item: OutboxItem = {
    id: newUuid(),
    farmId,
    createdAt: new Date().toISOString(),
    label,
    op,
    status: 'pending',
  };
  await saveSnapshot(optimistic, driver);
  await saveOutbox(farmId, [...outbox, item], driver);
  await refreshSyncCounts(farmId, driver);
  return { queued: true, createdId };
}

export function useSyncStatus(farmId: string | null, role: Role | null) {
  const [status, setStatus] = useState<SyncStatus>(getSyncStatus);

  useEffect(() => {
    setStatus(getSyncStatus());
    const unsub = subscribeSync(() => setStatus(getSyncStatus()));
    void refreshSyncCounts(farmId);
    return unsub;
  }, [farmId]);

  useEffect(() => {
    if (!farmId) return;
    let active = true;

    const handleOnline = async () => {
      if (!active) return;
      const outbox = await loadOutbox(farmId);
      if (outbox.some(x => x.status === 'pending')) {
        await syncFarm(farmId, role);
      } else {
        await refreshSyncCounts(farmId);
      }
    };

    const onWindowOnline = () => void handleOnline();
    const onWindowOffline = () => void refreshSyncCounts(farmId);
    window.addEventListener('online', onWindowOnline);
    window.addEventListener('offline', onWindowOffline);

    let capHandle: { remove: () => Promise<void> } | null = null;
    void Network.addListener('networkStatusChange', st => {
      if (!active) return;
      if (st.connected) void handleOnline();
      else void refreshSyncCounts(farmId);
    })
      .then(h => {
        capHandle = h;
      })
      .catch(() => {
        // Ignore on platforms without Capacitor network listener
      });

    // Attempt initial sync if online and pending items exist
    void checkOnline().then(online => {
      if (active && online) void handleOnline();
    });

    return () => {
      active = false;
      window.removeEventListener('online', onWindowOnline);
      window.removeEventListener('offline', onWindowOffline);
      if (capHandle) void capHandle.remove();
      notifySyncListeners();
    };
  }, [farmId, role]);

  return status;
}

export const offlineViews = {
  birdBalance: computeBatchBirdBalance,
  costSummary: computeBatchCostSummary,
  saleBalances: computeSaleBalances,
  openingPopulation: computeBatchOpeningPopulation,
  reportInputs: computeBatchReportInputs,
  raw: snapshotToRaw,
};
