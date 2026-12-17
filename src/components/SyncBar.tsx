import { useEffect, useState } from 'react';
import { CloudOff, RefreshCw, Wifi, AlertTriangle } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { discardOutboxItem, loadOutbox, retryFailedItems, syncFarm, useSyncStatus } from '../lib/offline';
import type { OutboxItem } from '../lib/offline';
import { btnGhost } from './ui';

export default function SyncBar() {
  const { farmId, role } = useAuth();
  const status = useSyncStatus(farmId, role);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<OutboxItem[]>([]);

  useEffect(() => {
    if (!farmId || !open) return;
    void loadOutbox(farmId).then(setItems);
  }, [farmId, open, status.pendingCount, status.failedCount, status.syncing]);

  if (!farmId) return null;

  const badgeCls = !status.online
    ? 'border-amber-200 bg-amber-50 text-amber-900'
    : status.failedCount > 0
      ? 'border-red-200 bg-red-50 text-red-900'
      : status.pendingCount > 0
        ? 'border-sky-200 bg-sky-50 text-sky-900'
        : 'border-emerald-200 bg-emerald-50 text-emerald-900';

  return (
    <div className="no-print mb-3 space-y-2">
      <div className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-1.5 text-xs ${badgeCls}`}>
        <div className="flex items-center gap-2">
          {!status.online ? <CloudOff size={14} /> : status.failedCount > 0 ? <AlertTriangle size={14} /> : <Wifi size={14} />}
          <span className="font-medium">
            {!status.online ? 'Offline mode' : status.syncing ? 'Syncing changes...' : 'Online'}
          </span>
          {status.pendingCount > 0 && <span>· {status.pendingCount} pending sync</span>}
          {status.failedCount > 0 && <span>· {status.failedCount} sync error{status.failedCount > 1 ? 's' : ''}</span>}
          {status.lastSyncedAt && status.pendingCount === 0 && status.failedCount === 0 && (
            <span className="hidden opacity-75 sm:inline">· Synced {new Date(status.lastSyncedAt).toLocaleTimeString()}</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {(status.pendingCount > 0 || status.failedCount > 0) && (
            <button type="button" className="underline" onClick={() => setOpen(v => !v)}>
              {open ? 'Hide queue' : 'View queue'}
            </button>
          )}
          <button
            type="button"
            className="inline-flex items-center gap-1 rounded border border-current/25 bg-white/70 px-2 py-0.5 font-medium hover:bg-white disabled:opacity-50"
            disabled={!status.online || status.syncing}
            onClick={() => void syncFarm(farmId, role)}
          >
            <RefreshCw size={12} className={status.syncing ? 'animate-spin' : ''} />
            Sync now
          </button>
        </div>
      </div>

      {open && (
        <div className="rounded-lg border border-slate-200 bg-white p-3 text-xs shadow-sm">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-semibold text-slate-700">Offline change queue ({items.length})</span>
            {status.failedCount > 0 && status.online && (
              <button type="button" className={btnGhost} onClick={() => void retryFailedItems(farmId, role)}>
                Retry failed
              </button>
            )}
          </div>
          {items.length === 0 ? (
            <p className="text-slate-500">All changes are synced.</p>
          ) : (
            <div className="space-y-1.5">
              {items.map(it => (
                <div key={it.id} className="flex items-start justify-between gap-2 border-t pt-1.5">
                  <div>
                    <div className="font-medium text-slate-800">{it.label}</div>
                    <div className="text-slate-500">{new Date(it.createdAt).toLocaleString()}</div>
                    {it.error && <div className="text-red-700">{it.error}</div>}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`rounded px-1.5 py-0.5 ${it.status === 'failed' ? 'bg-red-100 text-red-800' : 'bg-amber-100 text-amber-800'}`}>
                      {it.status}
                    </span>
                    <button
                      type="button"
                      className="text-slate-500 underline hover:text-red-700"
                      onClick={() => void discardOutboxItem(farmId, it.id, role)}
                    >
                      Discard
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
