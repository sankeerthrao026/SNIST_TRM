import assert from 'node:assert/strict';
import {
  clearOfflineQueue,
  enqueueOfflineOperation,
  flushOfflineQueue,
  getOfflineQueue,
  getPendingOfflineCount,
  mergeLogbookWithPendingQueue,
  type OfflineQueueItem,
} from '../lib/offline/sync-queue';
import type { LogbookEntry } from '../lib/firebase/logbook';

// Mock localStorage in Node
const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => {
    store.set(key, String(value));
  },
  removeItem: (key: string) => {
    store.delete(key);
  },
  clear: () => {
    store.clear();
  },
  key: (index: number) => Array.from(store.keys())[index] ?? null,
  get length() {
    return store.size;
  },
};

async function runTests() {
  const userId = 'test-user-offline-1';
  clearOfflineQueue(userId);
  assert.equal(getPendingOfflineCount(userId), 0, 'Queue should start empty');

  // 1. Queuing logbook additions, updates, and deletes while offline (with deduplication)
  const offlineAdd: LogbookEntry = {
    id: 'offline-entry-1',
    date: '24 Dec 2026',
    amount: 1200,
    type: 'income',
    category: 'Milk Sales',
    note: 'Morning milk collection',
    timestamp: 2000,
  };

  enqueueOfflineOperation(userId, {
    kind: 'logbook_add',
    entityId: offlineAdd.id,
    payload: offlineAdd,
  });

  // Duplicate add for same entityId should deduplicate
  enqueueOfflineOperation(userId, {
    kind: 'logbook_add',
    entityId: offlineAdd.id,
    payload: { ...offlineAdd, amount: 1350 },
  });

  assert.equal(getPendingOfflineCount(userId), 1, 'Duplicate (kind, entityId) enqueue must deduplicate');
  assert.equal(getOfflineQueue(userId)[0].payload.amount, 1350, 'Deduplicated entry should keep latest payload');

  // Queue an update for an existing remote entry (twice -> deduplicates)
  const remoteUpdated: LogbookEntry = {
    id: 'remote-entry-1',
    date: '23 Dec 2026',
    amount: 900,
    type: 'expense',
    category: 'Cattle Feed',
    note: 'Updated offline',
    timestamp: 1500,
  };
  enqueueOfflineOperation(userId, {
    kind: 'logbook_update',
    entityId: remoteUpdated.id,
    payload: { ...remoteUpdated, amount: 850 },
  });
  enqueueOfflineOperation(userId, {
    kind: 'logbook_update',
    entityId: remoteUpdated.id,
    payload: remoteUpdated,
  });

  // Queue a delete for another remote entry
  enqueueOfflineOperation(userId, {
    kind: 'logbook_delete',
    entityId: 'remote-entry-2',
    payload: { id: 'remote-entry-2' },
  });

  assert.equal(getPendingOfflineCount(userId), 3, 'Queue should have 3 distinct operations');

  // 2. Merging with remote entries without losing offline entries
  const remoteEntries: LogbookEntry[] = [
    {
      id: 'remote-entry-1',
      date: '23 Dec 2026',
      amount: 500, // stale remote amount
      type: 'expense',
      category: 'Cattle Feed',
      note: 'Stale remote note',
      timestamp: 1500,
    },
    {
      id: 'remote-entry-2',
      date: '22 Dec 2026',
      amount: 300,
      type: 'expense',
      category: 'Transport',
      note: 'Deleted while offline',
      timestamp: 1000,
    },
  ];

  const merged = mergeLogbookWithPendingQueue(userId, remoteEntries);
  assert.equal(merged.length, 2, 'Merged list should include offline add + updated remote1, and exclude deleted remote2');
  assert.equal(merged[0].id, 'offline-entry-1', 'Newest offline addition should be first');
  assert.equal(merged[0].amount, 1350, 'Offline addition amount should be preserved');
  assert.equal(merged[1].id, 'remote-entry-1', 'Updated remote entry should be present');
  assert.equal(merged[1].amount, 900, 'Offline update should override stale remote amount');
  assert.equal(
    merged.some((e) => e.id === 'remote-entry-2'),
    false,
    'Offline-deleted entry must not reappear after merge'
  );

  // 3. Partial failure keeps failed item and removes succeeded items
  const syncedIdsOnPartial: string[] = [];
  const partialResult = await flushOfflineQueue(userId, async (item: OfflineQueueItem) => {
    if (item.kind === 'logbook_delete') {
      throw new Error('Simulated transient network drop');
    }
    syncedIdsOnPartial.push(item.id);
  });

  assert.equal(partialResult.syncedCount, 2, 'Two items should succeed');
  assert.equal(partialResult.failedCount, 1, 'One item should fail');
  assert.equal(partialResult.remainingCount, 1, 'Only the failed item should remain in queue');
  assert.equal(getOfflineQueue(userId)[0].kind, 'logbook_delete');

  // 4. Concurrent flushes + replaying twice produces zero duplicates
  const replayedIds: string[] = [];
  const [flushA, flushB] = await Promise.all([
    flushOfflineQueue(userId, async (item: OfflineQueueItem) => {
      await new Promise((r) => setTimeout(r, 15));
      replayedIds.push(item.id);
    }),
    flushOfflineQueue(userId, async (item: OfflineQueueItem) => {
      replayedIds.push(item.id);
    }),
  ]);

  assert.equal(flushA.syncedCount, 1, 'Concurrent flush should sync remaining item once');
  assert.equal(flushB.syncedCount, 1, 'Concurrent caller shares the same in-flight promise');
  assert.equal(replayedIds.length, 1, 'In-flight lock must prevent duplicate sync execution');
  assert.equal(getPendingOfflineCount(userId), 0, 'Queue should be empty after flush');

  // Replay again -> zero operations
  const replayResult = await flushOfflineQueue(userId, async (item: OfflineQueueItem) => {
    replayedIds.push(item.id);
  });
  assert.equal(replayResult.syncedCount, 0, 'Second flush should sync 0 items');
  assert.equal(replayedIds.length, 1, 'Replaying twice must produce zero duplicates');

  console.log('ALL OFFLINE SYNC TESTS PASSED');
}

runTests().catch((err) => {
  console.error('OFFLINE SYNC TEST FAILED:', err);
  process.exit(1);
});
