import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { createLocalSupabase } from './localSupabase';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
export const hasRemoteSupabase = Boolean(url && key);
export const configured = true;
export const supabase: SupabaseClient = hasRemoteSupabase
  ? createClient(url!, key!)
  : (createLocalSupabase() as unknown as SupabaseClient);

