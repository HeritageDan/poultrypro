import { useCallback, useEffect, useState } from 'react';
import { useAuth } from './auth';
import type { Raw } from './analytics';
import { today } from './format';
import { getFarmSnapshot, offlineViews, subscribeSync } from './offline';

export function useRaw() {
  const { farmId, role } = useAuth();
  const [raw, setRaw] = useState<Raw | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const reload = useCallback(async (preferFresh = true) => {
    if (!farmId) return;
    try {
      setErr(null);
      const snap = await getFarmSnapshot(farmId, role, { preferFresh });
      setRaw(offlineViews.raw(snap, today()));
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [farmId, role]);

  useEffect(() => {
    void reload(true);
    return subscribeSync(() => {
      void reload(false);
    });
  }, [reload]);

  return { raw, err, reload: () => reload(true) };
}
