import { createContext, useContext, useEffect, useState, ReactNode, useCallback } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { checkOnline, clearCachedAuth, isNetworkError, loadCachedAuth, saveCachedAuth } from './offline/storage';

export type Role = 'owner' | 'manager' | 'worker';
export interface FarmInfo { id: string; name: string; is_demo: boolean; role: Role; reminder_days: number }
interface Ctx {
  session: Session | null;
  farmId: string | null;
  farmName: string;
  farms: FarmInfo[];
  role: Role | null;
  isDemo: boolean;
  reminderDays: number;
  loading: boolean;
  farmError: string | null;
  offlineAuth: boolean;
  refreshFarm: () => Promise<void>;
  selectFarm: (id: string) => void;
  signOut: () => Promise<void>;
}

const AuthCtx = createContext<Ctx>({
  session: null,
  farmId: null,
  farmName: '',
  farms: [],
  role: null,
  isDemo: false,
  reminderDays: 3,
  loading: true,
  farmError: null,
  offlineAuth: false,
  refreshFarm: async () => {},
  selectFarm: () => {},
  signOut: async () => {},
});
export const useAuth = () => useContext(AuthCtx);
type FarmRel = { name: string; is_demo: boolean; vaccination_reminder_days: number };

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [farms, setFarms] = useState<FarmInfo[]>([]);
  const [farmId, setFarmId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [farmError, setFarmError] = useState<string | null>(null);
  const [offlineAuth, setOfflineAuth] = useState(false);

  const loadFarms = useCallback(async (s: Session | null) => {
    if (!s) {
      const online = await checkOnline();
      if (!online) {
        const cached = await loadCachedAuth();
        if (cached) {
          setOfflineAuth(true);
          setSession({ user: { id: cached.userId, email: cached.email } } as Session);
          setFarms(cached.farms);
          setFarmId(cur => cur ?? cached.selectedFarmId ?? cached.farms[0]?.id ?? null);
          setFarmError(null);
          return;
        }
      }
      setOfflineAuth(false);
      setFarms([]);
      setFarmId(null);
      setFarmError(null);
      return;
    }

    setOfflineAuth(false);
    const online = await checkOnline();
    if (!online) {
      const cached = await loadCachedAuth();
      if (cached && cached.userId === s.user.id) {
        setFarms(cached.farms);
        setFarmId(cur => cur ?? cached.selectedFarmId ?? cached.farms[0]?.id ?? null);
        setFarmError(null);
        return;
      }
    }

    const { data, error } = await supabase
      .from('farm_members')
      .select('farm_id, role, farms(name,is_demo,vaccination_reminder_days)')
      .eq('user_id', s.user.id);

    if (error) {
      if (isNetworkError(error)) {
        const cached = await loadCachedAuth();
        if (cached && cached.userId === s.user.id) {
          setOfflineAuth(true);
          setFarms(cached.farms);
          setFarmId(cur => cur ?? cached.selectedFarmId ?? cached.farms[0]?.id ?? null);
          setFarmError(null);
          return;
        }
      }
      setFarmError(error.message);
      return;
    }

    setFarmError(null);
    const list = ((data ?? []) as unknown as { farm_id: string; role: Role; farms: FarmRel | FarmRel[] | null }[])
      .map(r => {
        const f = Array.isArray(r.farms) ? r.farms[0] : r.farms;
        return {
          id: r.farm_id,
          name: f?.name ?? '',
          is_demo: f?.is_demo ?? false,
          role: r.role,
          reminder_days: f?.vaccination_reminder_days ?? 3,
        };
      })
      .sort((a, b) => Number(a.is_demo) - Number(b.is_demo) || a.name.localeCompare(b.name));

    setFarms(list);
    let chosen: string | null = null;
    setFarmId(cur => {
      const saved = cur ?? localStorage.getItem('pp_farm');
      chosen = list.find(f => f.id === saved)?.id ?? list[0]?.id ?? null;
      return chosen;
    });

    const cachedPrev = await loadCachedAuth();
    await saveCachedAuth({
      userId: s.user.id,
      email: s.user.email ?? '',
      farms: list,
      selectedFarmId: chosen ?? list[0]?.id ?? null,
      profileName: cachedPrev?.userId === s.user.id ? cachedPrev.profileName : null,
    });
  }, []);

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data }) => {
      setSession(data.session);
      await loadFarms(data.session);
      setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === 'SIGNED_OUT') {
        void clearCachedAuth();
        setOfflineAuth(false);
      }
      setSession(s);
      void loadFarms(s);
    });
    return () => sub.subscription.unsubscribe();
  }, [loadFarms]);

  const cur = farms.find(f => f.id === farmId);
  const selectFarm = (id: string) => {
    localStorage.setItem('pp_farm', id);
    setFarmId(id);
    void loadCachedAuth().then(c => c && saveCachedAuth({ ...c, selectedFarmId: id }));
  };
  const signOut = async () => {
    await clearCachedAuth();
    setOfflineAuth(false);
    setFarms([]);
    setFarmId(null);
    setSession(null);
    await supabase.auth.signOut().catch(() => {});
  };

  return (
    <AuthCtx.Provider
      value={{
        session,
        farmId,
        farmName: cur?.name ?? '',
        farms,
        role: cur?.role ?? null,
        isDemo: cur?.is_demo ?? false,
        reminderDays: cur?.reminder_days ?? 3,
        loading,
        farmError,
        offlineAuth,
        refreshFarm: () => loadFarms(session),
        selectFarm,
        signOut,
      }}
    >
      {children}
    </AuthCtx.Provider>
  );
}
