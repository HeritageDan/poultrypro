import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { createLocalSupabase } from './localSupabase';

const clean = (v: unknown) =>
  typeof v === 'string' ? v.trim().replace(/^["']|["']$/g, '') : '';

const url = clean(import.meta.env.VITE_SUPABASE_URL);
const key = clean(import.meta.env.VITE_SUPABASE_ANON_KEY);

const validRemoteConfig = Boolean(
  url &&
  key &&
  /^https?:\/\//i.test(url) &&
  key !== 'missing',
);

const forceLocal =
  typeof localStorage !== 'undefined' && localStorage.getItem('pp_force_local') === '1';

export const hasRemoteSupabase = validRemoteConfig;
export const isLocalMode = !validRemoteConfig || forceLocal;
export const configured = true;

export const supabase: SupabaseClient = !isLocalMode
  ? createClient(url, key)
  : (createLocalSupabase() as unknown as SupabaseClient);

export function enableLocalMode() {
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem('pp_force_local', '1');
  }
  window.location.reload();
}

export function disableLocalMode() {
  if (typeof localStorage !== 'undefined') {
    localStorage.removeItem('pp_force_local');
  }
  window.location.reload();
}
