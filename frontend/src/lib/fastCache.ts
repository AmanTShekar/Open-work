import type { MessageDTO, TaskDTO } from "./types";

const MAX_MEMORY_ENTRIES = 240;
const DEFAULT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const IDB_NAME = "openwork_fast_cache_v1";
const IDB_STORE = "snapshots";

interface CacheEnvelope<T> {
  value: T;
  updatedAt: number;
}

const memoryStore = new Map<string, CacheEnvelope<unknown>>();
let idbPromise: Promise<IDBDatabase | null> | null = null;

function openFastDB(): Promise<IDBDatabase | null> {
  if (typeof window === "undefined" || typeof indexedDB === "undefined") {
    return Promise.resolve(null);
  }
  if (idbPromise) return idbPromise;
  idbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return idbPromise;
}

function setMemoryEntry<T>(key: string, envelope: CacheEnvelope<T>): void {
  if (memoryStore.has(key)) {
    memoryStore.delete(key);
  }
  memoryStore.set(key, envelope);
  if (memoryStore.size > MAX_MEMORY_ENTRIES) {
    const oldestKey = memoryStore.keys().next().value;
    if (oldestKey !== undefined) {
      memoryStore.delete(oldestKey);
    }
  }
}

export function isCacheEntryFresh(updatedAt: number, maxAgeMs = DEFAULT_MAX_AGE_MS, now = Date.now()): boolean {
  if (!Number.isFinite(updatedAt) || updatedAt <= 0) return false;
  return now - updatedAt <= maxAgeMs;
}

export function getFastCacheSync<T>(key: string, maxAgeMs = DEFAULT_MAX_AGE_MS): T | null {
  const hit = memoryStore.get(key);
  if (!hit) return null;
  if (!isCacheEntryFresh(hit.updatedAt, maxAgeMs)) {
    memoryStore.delete(key);
    return null;
  }
  // Refresh LRU recency
  memoryStore.delete(key);
  memoryStore.set(key, hit);
  return hit.value as T;
}

export async function getFastCache<T>(key: string, maxAgeMs = DEFAULT_MAX_AGE_MS): Promise<T | null> {
  const syncHit = getFastCacheSync<T>(key, maxAgeMs);
  if (syncHit !== null) return syncHit;

  const db = await openFastDB();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readonly");
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(key);
      req.onsuccess = () => {
        const record = req.result as CacheEnvelope<T> | undefined;
        if (!record || !isCacheEntryFresh(record.updatedAt, maxAgeMs)) {
          resolve(null);
          return;
        }
        setMemoryEntry(key, record);
        resolve(record.value);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function setFastCache<T>(key: string, value: T): void {
  const envelope: CacheEnvelope<T> = { value, updatedAt: Date.now() };
  setMemoryEntry(key, envelope);

  void openFastDB().then((db) => {
    if (!db) return;
    try {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).put(envelope, key);
    } catch {
      // Ignore quota or private browsing write failures cleanly
    }
  });
}

export function deleteFastCache(key: string): void {
  memoryStore.delete(key);
  void openFastDB().then((db) => {
    if (!db) return;
    try {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).delete(key);
    } catch {
      // Ignore cleanup errors
    }
  });
}

export function clearAllFastCache(): void {
  memoryStore.clear();
  void openFastDB().then((db) => {
    if (!db) return;
    try {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).clear();
    } catch {
      // Ignore cleanup errors
    }
  });
}

export function capCachedMessages(messages: MessageDTO[], limit = 100): MessageDTO[] {
  const dedup = new Map<string, MessageDTO>();
  for (const m of messages) {
    if (!m || !m.id || m.id.startsWith("__opt__")) continue;
    dedup.set(m.id, m);
  }
  const clean = Array.from(dedup.values());
  if (clean.length <= limit) return clean;
  return clean.slice(clean.length - limit);
}

export function upsertOptimisticMessage(messages: MessageDTO[], optimisticMsg: MessageDTO): MessageDTO[] {
  const idx = messages.findIndex((m) => m.id === optimisticMsg.id);
  if (idx >= 0) {
    const next = messages.slice();
    next[idx] = optimisticMsg;
    return next;
  }
  return [...messages, optimisticMsg];
}

export function markOptimisticMessageState(
  messages: MessageDTO[],
  tempId: string,
  state: "sending" | "failed"
): MessageDTO[] {
  return messages.map((m) =>
    m.id === tempId
      ? {
          ...m,
          metadata: { ...(m.metadata || {}), _optimistic_state: state },
        }
      : m
  );
}

export function reconcileServerMessage(messages: MessageDTO[], incoming: MessageDTO): MessageDTO[] {
  const existingIdx = messages.findIndex((m) => m.id === incoming.id);
  const incomingNonce =
    incoming.metadata && typeof incoming.metadata.client_nonce === "string"
      ? incoming.metadata.client_nonce
      : "";

  if (existingIdx >= 0) {
    const next = messages.filter(
      (m) =>
        m.id === incoming.id ||
        !(
          incomingNonce &&
          m.id.startsWith("__opt__") &&
          m.metadata?.client_nonce === incomingNonce
        )
    );
    const updatedIdx = next.findIndex((m) => m.id === incoming.id);
    if (updatedIdx >= 0) next[updatedIdx] = incoming;
    return next;
  }

  if (incomingNonce) {
    const optIdx = messages.findIndex(
      (m) => m.id.startsWith("__opt__") && m.metadata?.client_nonce === incomingNonce
    );
    if (optIdx >= 0) {
      const next = messages.slice();
      next[optIdx] = incoming;
      return next;
    }
  }

  return [...messages, incoming];
}

export function applyTaskOptimisticPatches(
  tasks: TaskDTO[],
  patches: Record<string, Partial<TaskDTO>>
): TaskDTO[] {
  const keys = Object.keys(patches);
  if (keys.length === 0) return tasks;
  let changed = false;
  const next = tasks.map((t) => {
    const p = patches[t.id];
    if (!p) return t;
    changed = true;
    return { ...t, ...p };
  });
  return changed ? next : tasks;
}

export function omitTaskPatch(
  patches: Record<string, Partial<TaskDTO>>,
  taskId: string
): Record<string, Partial<TaskDTO>> {
  if (!(taskId in patches)) return patches;
  const next = { ...patches };
  delete next[taskId];
  return next;
}
