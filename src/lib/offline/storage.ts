import { Network } from '@capacitor/network';
import type { CachedAuth, FarmSnapshot, OutboxItem } from './types';

export interface StorageDriver {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T): Promise<void>;
  del(key: string): Promise<void>;
}

const DB_NAME = 'poultrypro_offline';
const STORE_NAME = 'kv';

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE_NAME)) {
        req.result.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open offline storage'));
  });
}

export const idbDriver: StorageDriver = {
  async get<T>(key: string): Promise<T | null> {
    if (typeof indexedDB === 'undefined') return null;
    const db = await openIdb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error('Offline read failed'));
    });
  },
  async set<T>(key: string, value: T): Promise<void> {
    if (typeof indexedDB === 'undefined') return;
    const db = await openIdb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Offline write failed'));
    });
  },
  async del(key: string): Promise<void> {
    if (typeof indexedDB === 'undefined') return;
    const db = await openIdb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Offline delete failed'));
    });
  },
};

export function createMemoryDriver(): StorageDriver {
  const map = new Map<string, unknown>();
  return {
    async get<T>(key: string) {
      return (map.get(key) as T | undefined) ?? null;
    },
    async set<T>(key: string, value: T) {
      map.set(key, structuredClone(value));
    },
    async del(key: string) {
      map.delete(key);
    },
  };
}

const AUTH_KEY = 'auth:cached';
const SNAP_KEY = (farmId: string) => `farm:${farmId}:snapshot`;
const OUTBOX_KEY = (farmId: string) => `farm:${farmId}:outbox`;
const IDMAP_KEY = (farmId: string) => `farm:${farmId}:idmap`;

export const loadCachedAuth = (d: StorageDriver = idbDriver) => d.get<CachedAuth>(AUTH_KEY);
export const saveCachedAuth = (auth: CachedAuth, d: StorageDriver = idbDriver) => d.set(AUTH_KEY, auth);
export const clearCachedAuth = (d: StorageDriver = idbDriver) => d.del(AUTH_KEY);

export const loadSnapshot = (farmId: string, d: StorageDriver = idbDriver) => d.get<FarmSnapshot>(SNAP_KEY(farmId));
export const saveSnapshot = (snap: FarmSnapshot, d: StorageDriver = idbDriver) => d.set(SNAP_KEY(snap.farmId), snap);

export async function loadOutbox(farmId: string, d: StorageDriver = idbDriver): Promise<OutboxItem[]> {
  return (await d.get<OutboxItem[]>(OUTBOX_KEY(farmId))) ?? [];
}
export const saveOutbox = (farmId: string, items: OutboxItem[], d: StorageDriver = idbDriver) => d.set(OUTBOX_KEY(farmId), items);

export async function loadIdMap(farmId: string, d: StorageDriver = idbDriver): Promise<Record<string, string>> {
  return (await d.get<Record<string, string>>(IDMAP_KEY(farmId))) ?? {};
}
export const saveIdMap = (farmId: string, map: Record<string, string>, d: StorageDriver = idbDriver) => d.set(IDMAP_KEY(farmId), map);

export function newUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export async function checkOnline(): Promise<boolean> {
  try {
    const st = await Network.getStatus();
    if (typeof st?.connected === 'boolean') return st.connected;
  } catch {
    // Fallback to navigator.onLine
  }
  return typeof navigator === 'undefined' ? true : navigator.onLine;
}

export function isNetworkError(err: unknown): boolean {
  const msg = typeof err === 'string' ? err : err instanceof Error ? err.message : (err as { message?: string } | null)?.message ?? '';
  return /failed to fetch|networkerror|network request failed|load failed|err_internet_disconnected|offline|fetch/i.test(msg);
}
