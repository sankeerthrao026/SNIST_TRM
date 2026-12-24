import type { LogbookEntry, KhataEntry } from '@/lib/firebase/logbook';

export type OfflineQueueKind =
  | 'logbook_add'
  | 'logbook_update'
  | 'logbook_delete'
  | 'khata_add'
  | 'khata_payment'
  | 'khata_delete';

export interface OfflineQueueItem<T = any> {
  id: string;
  kind: OfflineQueueKind;
  entityId: string;
  payload: T;
  createdAt: number;
  updatedAt: number;
  attempts: number;
}

export interface FlushQueueResult {
  syncedCount: number;
  failedCount: number;
  remainingCount: number;
}

const inFlightFlushes = new Map<string, Promise<FlushQueueResult>>();

export function getOfflineQueueStorageKey(userId: string): string {
  return `ruralcred_offline_queue_${userId || 'demo-user'}`;
}

function getStorage(): Storage | null {
  if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
    return globalThis.localStorage;
  }
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

export function getOfflineQueue(userId: string): OfflineQueueItem[] {
  if (!userId) return [];
  const storage = getStorage();
  if (!storage) return [];

  try {
    const raw = storage.getItem(getOfflineQueueStorageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveOfflineQueue(userId: string, queue: OfflineQueueItem[]): void {
  const storage = getStorage();
  if (!storage || !userId) return;

  try {
    if (queue.length === 0) {
      storage.removeItem(getOfflineQueueStorageKey(userId));
    } else {
      storage.setItem(getOfflineQueueStorageKey(userId), JSON.stringify(queue));
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function getPendingOfflineCount(userId: string): number {
  return getOfflineQueue(userId).length;
}

export function clearOfflineQueue(userId: string): void {
  saveOfflineQueue(userId, []);
}

export function enqueueOfflineOperation<T = any>(
  userId: string,
  operation: {
    kind: OfflineQueueKind;
    entityId: string;
    payload: T;
  }
): OfflineQueueItem<T>[] {
  if (!userId || !operation.entityId) {
    return getOfflineQueue(userId);
  }

  const now = Date.now();
  const queue = getOfflineQueue(userId);
  const itemKey = `${operation.kind}:${operation.entityId}`;
  const existingIndex = queue.findIndex(
    (item) => item.kind === operation.kind && item.entityId === operation.entityId
  );

  if (existingIndex >= 0) {
    const updated = [...queue];
    updated[existingIndex] = {
      ...updated[existingIndex],
      payload: operation.payload,
      updatedAt: now,
    };
    saveOfflineQueue(userId, updated);
    return updated;
  }

  const newItem: OfflineQueueItem<T> = {
    id: itemKey,
    kind: operation.kind,
    entityId: operation.entityId,
    payload: operation.payload,
    createdAt: now,
    updatedAt: now,
    attempts: 0,
  };

  const nextQueue = [...queue, newItem];
  saveOfflineQueue(userId, nextQueue);
  return nextQueue;
}

export async function flushOfflineQueue(
  userId: string,
  syncFn: (item: OfflineQueueItem) => Promise<void>
): Promise<FlushQueueResult> {
  if (!userId) {
    return { syncedCount: 0, failedCount: 0, remainingCount: 0 };
  }

  const existingFlush = inFlightFlushes.get(userId);
  if (existingFlush) {
    return existingFlush;
  }

  const flushPromise = (async (): Promise<FlushQueueResult> => {
    const snapshot = getOfflineQueue(userId);
    if (snapshot.length === 0) {
      return { syncedCount: 0, failedCount: 0, remainingCount: 0 };
    }

    let syncedCount = 0;
    let failedCount = 0;

    for (const item of snapshot) {
      try {
        await syncFn(item);
        syncedCount += 1;
        // Remove succeeded item immediately so partial flushes never replay succeeded items
        const latest = getOfflineQueue(userId);
        const filtered = latest.filter(
          (q) => !(q.kind === item.kind && q.entityId === item.entityId)
        );
        saveOfflineQueue(userId, filtered);
      } catch {
        failedCount += 1;
        const latest = getOfflineQueue(userId);
        const updated = latest.map((q) =>
          q.kind === item.kind && q.entityId === item.entityId
            ? { ...q, attempts: (q.attempts || 0) + 1, updatedAt: Date.now() }
            : q
        );
        saveOfflineQueue(userId, updated);
      }
    }

    const remainingCount = getOfflineQueue(userId).length;
    return { syncedCount, failedCount, remainingCount };
  })();

  inFlightFlushes.set(userId, flushPromise);
  try {
    return await flushPromise;
  } finally {
    inFlightFlushes.delete(userId);
  }
}

export function mergeLogbookWithPendingQueue(
  userId: string,
  remoteEntries: LogbookEntry[]
): LogbookEntry[] {
  const queue = getOfflineQueue(userId);
  if (queue.length === 0) {
    return remoteEntries;
  }

  const entryMap = new Map<string, LogbookEntry>();
  for (const entry of remoteEntries) {
    if (entry?.id) {
      entryMap.set(entry.id, entry);
    }
  }

  for (const item of queue) {
    if (item.kind === 'logbook_add' && item.payload) {
      entryMap.set(item.entityId, { ...item.payload, id: item.entityId });
    } else if (item.kind === 'logbook_update' && item.payload) {
      const existing = entryMap.get(item.entityId);
      entryMap.set(item.entityId, { ...(existing || {}), ...item.payload, id: item.entityId });
    } else if (item.kind === 'logbook_delete') {
      entryMap.delete(item.entityId);
    }
  }

  return Array.from(entryMap.values()).sort(
    (a, b) => (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0)
  );
}

export function mergeKhataWithPendingQueue(
  userId: string,
  remoteEntries: KhataEntry[]
): KhataEntry[] {
  const queue = getOfflineQueue(userId);
  if (queue.length === 0) {
    return remoteEntries;
  }

  const entryMap = new Map<string, KhataEntry>();
  for (const entry of remoteEntries) {
    if (entry?.id) {
      entryMap.set(entry.id, entry);
    }
  }

  for (const item of queue) {
    if (item.kind === 'khata_add' && item.payload) {
      entryMap.set(item.entityId, { ...item.payload, id: item.entityId });
    } else if (item.kind === 'khata_payment' && item.payload) {
      const existing = entryMap.get(item.entityId);
      entryMap.set(item.entityId, { ...(existing || {}), ...item.payload, id: item.entityId });
    } else if (item.kind === 'khata_delete') {
      entryMap.delete(item.entityId);
    }
  }

  return Array.from(entryMap.values()).sort(
    (a, b) => (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0)
  );
}
