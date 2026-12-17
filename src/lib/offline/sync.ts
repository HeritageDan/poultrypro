import type { Role } from '../auth';
import { supabase } from '../supabase';
import { applyMutation, emptySnapshot, remapValue } from './engine';
import {
  checkOnline,
  idbDriver,
  isNetworkError,
  loadCachedAuth,
  loadIdMap,
  loadOutbox,
  loadSnapshot,
  newUuid,
  saveCachedAuth,
  saveIdMap,
  saveOutbox,
  saveSnapshot,
  type StorageDriver,
} from './storage';
import type {
  BatchRecord,
  BatchReportRecord,
  CustomerPriceRecord,
  CustomerRecord,
  DailyProductionRecord,
  DemandEstimateRecord,
  ExpenseRecord,
  FarmSnapshot,
  FeedConsumptionRecord,
  FeedPurchaseRecord,
  FeedTypeRecord,
  HealthRecord,
  InventoryItemRecord,
  InventoryMovementRecord,
  MarketPriceRecord,
  OfflineOp,
  OutboxItem,
  PaymentRecord,
  PricingScenarioRecord,
  SaleItemRecord,
  SaleRecord,
  SyncStatus,
  VaccinationScheduleRecord,
} from './types';

type Res = PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>;

async function fetchAll<T>(make: (a: number, b: number) => Res): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await make(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as T[]));
    if (!data || data.length < 1000) break;
  }
  return out;
}

export async function pullFarmSnapshot(
  farmId: string,
  role: Role | null = null,
  driver: StorageDriver = idbDriver,
): Promise<FarmSnapshot> {
  const q =
    (table: string, order: string[] = ['id']) =>
    (a: number, b: number): Res => {
      let x = supabase.from(table).select('*').eq('farm_id', farmId);
      for (const o of order) x = x.order(o);
      return x.range(a, b);
    };

  const [
    batches,
    daily_production,
    feed_types,
    feed_purchases,
    feed_consumption,
    expenses,
    inventory_items,
    inventory_movements,
    health_records,
    vaccination_schedules,
    customers,
    customer_prices,
    sales,
    sale_items,
    payments,
    market_prices,
    demand_estimates,
    pricing_scenarios,
    batch_reports,
  ] = await Promise.all([
    fetchAll<BatchRecord>(q('batches', ['acquisition_date', 'id'])),
    fetchAll<DailyProductionRecord>(q('daily_production', ['record_date', 'id'])),
    fetchAll<FeedTypeRecord>(q('feed_types', ['name'])),
    fetchAll<FeedPurchaseRecord>(q('feed_purchases', ['purchase_date', 'id'])),
    fetchAll<FeedConsumptionRecord>(q('feed_consumption', ['consumed_on', 'id'])),
    fetchAll<ExpenseRecord>(q('expenses', ['expense_date', 'id'])),
    fetchAll<InventoryItemRecord>(q('inventory_items', ['name'])),
    fetchAll<InventoryMovementRecord>(q('inventory_movements', ['moved_on', 'id'])),
    fetchAll<HealthRecord>(q('health_records', ['record_date', 'id'])),
    fetchAll<VaccinationScheduleRecord>(q('vaccination_schedules', ['due_day', 'id'])),
    fetchAll<CustomerRecord>(q('customers', ['name'])),
    fetchAll<CustomerPriceRecord>(q('customer_prices', ['id'])),
    fetchAll<SaleRecord>(q('sales', ['receipt_no', 'id'])),
    fetchAll<SaleItemRecord>(q('sale_items', ['id'])),
    fetchAll<PaymentRecord>(q('payments', ['paid_on', 'id'])),
    fetchAll<MarketPriceRecord>(q('market_prices', ['observed_on', 'id'])),
    fetchAll<DemandEstimateRecord>(q('demand_estimates', ['price', 'id'])),
    fetchAll<PricingScenarioRecord>(q('pricing_scenarios', ['created_at', 'id'])),
    fetchAll<BatchReportRecord>(q('batch_reports', ['generated_at', 'id'])),
  ]);

  let snap: FarmSnapshot = {
    ...emptySnapshot(farmId),
    lastSyncedAt: new Date().toISOString(),
    batches,
    daily_production,
    feed_types,
    feed_purchases,
    feed_consumption,
    expenses,
    inventory_items,
    inventory_movements,
    health_records,
    vaccination_schedules,
    customers,
    customer_prices,
    sales,
    sale_items,
    payments,
    market_prices,
    demand_estimates,
    pricing_scenarios,
    batch_reports,
  };

  // Re-apply any unpushed local mutations on top of fresh server data
  const remaining = await loadOutbox(farmId, driver);
  const todayStr = new Date().toISOString().slice(0, 10);
  for (const item of remaining) {
    try {
      snap = applyMutation(snap, item.op, role, todayStr, newUuid).snapshot;
    } catch {
      // Failed items stay in outbox with error details; skip optimistic replay if conflicted
    }
  }

  await saveSnapshot(snap, driver);
  return snap;
}

function opTempIds(op: OfflineOp): string[] {
  switch (op.type) {
    case 'create_batch':
    case 'add_health_record':
    case 'create_sale':
      return [op.tempId];
    case 'complete_batch':
      return [op.tempReportId];
    case 'insert_daily':
    case 'insert_feed_type':
    case 'insert_feed_purchase':
    case 'insert_feed_waste':
    case 'insert_inv_item':
    case 'insert_inv_move':
    case 'insert_vaccine_schedule':
    case 'insert_customer':
    case 'insert_payment':
    case 'insert_market_price':
    case 'insert_pricing_scenario':
    case 'insert_batch_report':
      return [op.row.id];
    case 'insert_expenses':
      return op.rows.map(r => r.id);
    case 'complete_vaccination':
      return [op.tempHealthId];
    case 'copy_vaccination_schedule':
      return op.tempIds;
    default:
      return [];
  }
}

function opReferencesAny(op: OfflineOp, blockedIds: Set<string>): boolean {
  if (blockedIds.size === 0) return false;
  const serialized = JSON.stringify(op);
  for (const id of blockedIds) {
    if (serialized.includes(id)) return true;
  }
  return false;
}

export async function executeOpOnSupabase(
  rawOp: OfflineOp,
  idMap: Record<string, string>,
): Promise<Record<string, string>> {
  const op = remapValue(rawOp, idMap);
  const nextMap = { ...idMap };

  const fail = (error: { message: string } | null) => {
    if (error) throw new Error(error.message);
  };

  switch (op.type) {
    case 'create_batch': {
      const { data, error } = await supabase.rpc('create_batch', { p: op.payload });
      fail(error);
      if (typeof data === 'string') nextMap[op.tempId] = data;
      return nextMap;
    }
    case 'update_batch': {
      const { error } = await supabase.from('batches').update(op.patch).eq('id', op.id);
      fail(error);
      return nextMap;
    }
    case 'complete_batch': {
      const { data, error } = await supabase.rpc('complete_batch', { p_batch: op.batchId, p_snapshot: op.snapshot });
      fail(error);
      if (typeof data === 'string') nextMap[op.tempReportId] = data;
      return nextMap;
    }
    case 'insert_daily': {
      const { error } = await supabase.from('daily_production').insert(op.row);
      fail(error);
      return nextMap;
    }
    case 'insert_feed_type': {
      const { error } = await supabase.from('feed_types').insert(op.row);
      fail(error);
      return nextMap;
    }
    case 'insert_feed_purchase': {
      const { error } = await supabase.from('feed_purchases').insert(op.row);
      fail(error);
      return nextMap;
    }
    case 'insert_feed_waste': {
      const { error } = await supabase.from('feed_consumption').insert(op.row);
      fail(error);
      return nextMap;
    }
    case 'insert_expenses': {
      const { error } = await supabase.from('expenses').insert(op.rows);
      fail(error);
      return nextMap;
    }
    case 'update_expense': {
      const { error } = await supabase.from('expenses').update(op.patch).eq('id', op.id);
      fail(error);
      return nextMap;
    }
    case 'delete_expense': {
      const { data, error } = await supabase.from('expenses').delete().eq('id', op.id).select();
      fail(error);
      if (!data?.length) throw new Error('Only owners and managers can delete expenses.');
      return nextMap;
    }
    case 'insert_inv_item': {
      const { error } = await supabase.from('inventory_items').insert(op.row);
      fail(error);
      return nextMap;
    }
    case 'insert_inv_move': {
      const { error } = await supabase.from('inventory_movements').insert(op.row);
      fail(error);
      return nextMap;
    }
    case 'insert_vaccine_schedule': {
      const { error } = await supabase.from('vaccination_schedules').insert(op.row);
      fail(error);
      return nextMap;
    }
    case 'delete_vaccine_schedule': {
      const { error } = await supabase.from('vaccination_schedules').delete().eq('id', op.id);
      fail(error);
      return nextMap;
    }
    case 'complete_vaccination': {
      const { error } = await supabase.rpc('complete_vaccination', {
        p_id: op.id,
        p_date: op.date,
        p_cost: op.cost,
        p_as_expense: op.asExpense,
      });
      fail(error);
      return nextMap;
    }
    case 'copy_vaccination_schedule': {
      const { error } = await supabase.rpc('copy_vaccination_schedule', { p_from: op.fromBatchId, p_to: op.toBatchId });
      fail(error);
      return nextMap;
    }
    case 'add_health_record': {
      const { data, error } = await supabase.rpc('add_health_record', { p: op.payload });
      fail(error);
      if (typeof data === 'string') nextMap[op.tempId] = data;
      return nextMap;
    }
    case 'delete_health_record': {
      const { error } = await supabase.from('health_records').delete().eq('id', op.id);
      fail(error);
      return nextMap;
    }
    case 'insert_customer': {
      const { error } = await supabase.from('customers').insert(op.row);
      fail(error);
      return nextMap;
    }
    case 'update_customer': {
      const { error } = await supabase.from('customers').update(op.patch).eq('id', op.id);
      fail(error);
      return nextMap;
    }
    case 'upsert_customer_prices': {
      const rows = op.rows.map(({ id: _id, ...rest }) => rest);
      const { error } = await supabase.from('customer_prices').upsert(rows, { onConflict: 'customer_id,sale_format' });
      fail(error);
      return nextMap;
    }
    case 'create_sale': {
      const { data, error } = await supabase.rpc('create_sale', { p: op.payload });
      fail(error);
      if (typeof data === 'string') nextMap[op.tempId] = data;
      return nextMap;
    }
    case 'insert_payment': {
      const { error } = await supabase.from('payments').insert(op.row);
      fail(error);
      return nextMap;
    }
    case 'confirm_sale': {
      const { error } = await supabase.from('sales').update({ status: 'active' }).eq('id', op.id);
      fail(error);
      return nextMap;
    }
    case 'cancel_sale': {
      const { error } = await supabase.rpc('cancel_sale', { p_sale: op.id, p_reason: op.reason });
      fail(error);
      return nextMap;
    }
    case 'insert_market_price': {
      const { error } = await supabase.from('market_prices').insert(op.row);
      fail(error);
      return nextMap;
    }
    case 'delete_market_price': {
      const { error } = await supabase.from('market_prices').delete().eq('id', op.id);
      fail(error);
      return nextMap;
    }
    case 'save_demand_estimates': {
      const { error } = await supabase.rpc('save_demand_estimates', { p_batch: op.batchId, p_rows: op.rows });
      fail(error);
      return nextMap;
    }
    case 'insert_pricing_scenario': {
      const { error } = await supabase.from('pricing_scenarios').insert(op.row);
      fail(error);
      return nextMap;
    }
    case 'insert_batch_report': {
      const { error } = await supabase.from('batch_reports').insert(op.row);
      fail(error);
      return nextMap;
    }
    case 'update_farm_settings': {
      const { error } = await supabase
        .from('farms')
        .update({ name: op.name, vaccination_reminder_days: op.vaccination_reminder_days })
        .eq('id', op.farmId);
      fail(error);
      return nextMap;
    }
    case 'upsert_profile': {
      const { error } = await supabase.from('profiles').upsert({ id: op.userId, full_name: op.full_name });
      fail(error);
      return nextMap;
    }
  }
}

export async function pushOutbox(
  farmId: string,
  driver: StorageDriver = idbDriver,
  executor: (op: OfflineOp, idMap: Record<string, string>) => Promise<Record<string, string>> = executeOpOnSupabase,
): Promise<{ pushed: number; remaining: OutboxItem[]; networkStopped: boolean }> {
  const queue = await loadOutbox(farmId, driver);
  if (!queue.length) return { pushed: 0, remaining: [], networkStopped: false };

  let idMap = await loadIdMap(farmId, driver);
  const remaining: OutboxItem[] = [];
  const blockedIds = new Set<string>();
  let pushed = 0;
  let networkStopped = false;

  for (let i = 0; i < queue.length; i++) {
    const item = queue[i];
    if (networkStopped) {
      remaining.push(item);
      continue;
    }
    if (item.status === 'failed') {
      remaining.push(item);
      opTempIds(item.op).forEach(id => blockedIds.add(id));
      continue;
    }
    if (opReferencesAny(item.op, blockedIds)) {
      remaining.push(item);
      opTempIds(item.op).forEach(id => blockedIds.add(id));
      continue;
    }

    try {
      idMap = await executor(item.op, idMap);
      await saveIdMap(farmId, idMap, driver);
      pushed++;
    } catch (e) {
      if (isNetworkError(e)) {
        networkStopped = true;
        remaining.push(item);
      } else {
        remaining.push({ ...item, status: 'failed', error: (e as Error).message });
        opTempIds(item.op).forEach(id => blockedIds.add(id));
      }
    }
  }

  await saveOutbox(farmId, remaining, driver);
  if (remaining.length === 0 && Object.keys(idMap).length > 0) {
    await saveIdMap(farmId, {}, driver);
  }
  return { pushed, remaining, networkStopped };
}

type Listener = () => void;
const listeners = new Set<Listener>();
const inflightSync = new Map<string, Promise<SyncStatus>>();
let currentStatus: SyncStatus = {
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
  syncing: false,
  pendingCount: 0,
  failedCount: 0,
  lastSyncedAt: null,
  lastError: null,
};

export function notifySyncListeners() {
  for (const l of listeners) l();
}

export function subscribeSync(listener: Listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getSyncStatus(): SyncStatus {
  return currentStatus;
}

export async function refreshSyncCounts(farmId: string | null, driver: StorageDriver = idbDriver) {
  const online = await checkOnline();
  if (!farmId) {
    currentStatus = { ...currentStatus, online, pendingCount: 0, failedCount: 0, lastSyncedAt: null };
    notifySyncListeners();
    return currentStatus;
  }
  const [outbox, snap] = await Promise.all([loadOutbox(farmId, driver), loadSnapshot(farmId, driver)]);
  const failed = outbox.filter(x => x.status === 'failed');
  currentStatus = {
    ...currentStatus,
    online,
    pendingCount: outbox.filter(x => x.status === 'pending').length,
    failedCount: failed.length,
    lastSyncedAt: snap?.lastSyncedAt ?? null,
    lastError: failed[0]?.error ?? currentStatus.lastError,
  };
  notifySyncListeners();
  return currentStatus;
}

export async function syncFarm(
  farmId: string,
  role: Role | null = null,
  driver: StorageDriver = idbDriver,
): Promise<SyncStatus> {
  const existing = inflightSync.get(farmId);
  if (existing) return existing;

  const job = (async () => {
    const online = await checkOnline();
    if (!online) {
      return refreshSyncCounts(farmId, driver);
    }

    currentStatus = { ...currentStatus, online: true, syncing: true, lastError: null };
    notifySyncListeners();

    try {
      const { remaining, networkStopped } = await pushOutbox(farmId, driver);
      if (!networkStopped) {
        await pullFarmSnapshot(farmId, role, driver);
      }
      const failed = remaining.filter(x => x.status === 'failed');
      currentStatus = {
        online: !networkStopped,
        syncing: false,
        pendingCount: remaining.filter(x => x.status === 'pending').length,
        failedCount: failed.length,
        lastSyncedAt: (await loadSnapshot(farmId, driver))?.lastSyncedAt ?? currentStatus.lastSyncedAt,
        lastError: failed[0]?.error ?? null,
      };
    } catch (e) {
      currentStatus = {
        ...currentStatus,
        online: !isNetworkError(e),
        syncing: false,
        lastError: isNetworkError(e) ? null : (e as Error).message,
      };
    }
    notifySyncListeners();
    return currentStatus;
  })();

  inflightSync.set(farmId, job);
  try {
    return await job;
  } finally {
    inflightSync.delete(farmId);
  }
}

export async function retryFailedItems(farmId: string, role: Role | null = null, driver: StorageDriver = idbDriver) {
  const outbox = await loadOutbox(farmId, driver);
  await saveOutbox(
    farmId,
    outbox.map(x => (x.status === 'failed' ? { ...x, status: 'pending' as const, error: undefined } : x)),
    driver,
  );
  return syncFarm(farmId, role, driver);
}

export async function discardOutboxItem(farmId: string, itemId: string, role: Role | null = null, driver: StorageDriver = idbDriver) {
  const outbox = await loadOutbox(farmId, driver);
  await saveOutbox(
    farmId,
    outbox.filter(x => x.id !== itemId),
    driver,
  );
  if (await checkOnline()) {
    await pullFarmSnapshot(farmId, role, driver);
  }
  return refreshSyncCounts(farmId, driver);
}

export async function cacheAuthUpdate(patch: Partial<{ selectedFarmId: string | null; profileName: string | null }>) {
  const cur = await loadCachedAuth();
  if (!cur) return;
  await saveCachedAuth({ ...cur, ...patch });
}
