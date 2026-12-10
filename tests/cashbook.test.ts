import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, test } from 'node:test';
import { createCashbookApp } from '../server/app';
import { DIRTY_DOZEN_CASES } from '../firestore.rules.test';
import { INITIAL_TRANSACTIONS } from '../src/data/initialTransactions';
import { calculateBalances } from '../src/utils/accountingEngine';
import {
  StorageLike,
  applyPendingQueueToTransactions,
  countPendingAffectedRecords,
  enqueuePendingOperation,
  loadVerifiedDeviceCache,
  readOfflineQueue,
  removePendingOperation,
  saveVerifiedDeviceCache,
} from '../src/services/offlineQueue';
import { Transaction } from '../src/types/accounting';

let server: http.Server;
let baseUrl = '';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => (map.has(key) ? map.get(key)! : null),
    setItem: (key, val) => {
      map.set(key, val);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

before(async () => {
  const app = createCashbookApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });
});

after(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('GET /api/health responds with firebase-firestore status without PostgreSQL', async () => {
  const res = await fetch(`${baseUrl}/api/health`);
  assert.equal(res.status, 200);
  const data = (await res.json()) as { ok: boolean; storage: string };
  assert.equal(data.ok, true);
  assert.equal(data.storage, 'firebase-firestore');
});

test('POST /api/extract-bank-payments enforces CSRF header and image validation', async () => {
  const blocked = await fetch(`${baseUrl}/api/extract-bank-payments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ imageBase64: 'abc' }),
  });
  assert.equal(blocked.status, 403);

  const missingImage = await fetch(`${baseUrl}/api/extract-bank-payments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'CashLedger',
    },
    body: JSON.stringify({}),
  });
  assert.equal(missingImage.status, 400);
});

test('offlineQueue deduplicates, coalesces edits, and clears safely', () => {
  const store = createMemoryStorage();
  enqueuePendingOperation(
    {
      queueId: 'q_1',
      kind: 'create',
      clientRequestId: 'tx_100',
      tempId: 'tx_100',
      payload: {
        id: 'tx_100',
        date: '2026-12-10',
        register: 'ticket_counter',
        type: 'expense',
        amount: 250,
        description: 'Water supply',
        category: 'Utilities',
      },
      createdAt: new Date().toISOString(),
      attempts: 0,
    },
    store
  );

  // Duplicate clientRequestId must be ignored
  enqueuePendingOperation(
    {
      queueId: 'q_dup',
      kind: 'create',
      clientRequestId: 'tx_100',
      tempId: 'tx_100',
      payload: { id: 'tx_100', amount: 250 },
      createdAt: new Date().toISOString(),
      attempts: 0,
    },
    store
  );
  assert.equal(readOfflineQueue(store).length, 1);

  // Offline edit coalesces directly onto queued create
  enqueuePendingOperation(
    {
      queueId: 'q_upd',
      kind: 'update',
      clientRequestId: 'upd_100',
      targetId: 'tx_100',
      expectedVersion: 1,
      patch: { amount: 300, description: 'Water supply updated' },
      createdAt: new Date().toISOString(),
      attempts: 0,
    },
    store
  );
  const queue = readOfflineQueue(store);
  assert.equal(queue.length, 1);
  assert.equal(countPendingAffectedRecords(queue), 1);

  const overlay = applyPendingQueueToTransactions([] as Transaction[], queue);
  assert.equal(overlay.length, 1);
  assert.equal(overlay[0].amount, 300);
  assert.equal(overlay[0].syncStatus, 'pending');

  removePendingOperation('q_1', store);
  assert.equal(readOfflineQueue(store).length, 0);
});

test('offlineQueue caches CloudUserInfo across offline reloads', () => {
  const store = createMemoryStorage();
  saveVerifiedDeviceCache(
    {
      uid: 'user_abc',
      email: 'awalgsm@gmail.com',
      displayName: 'Desert Extreme',
      photoURL: null,
      emailVerified: true,
    },
    store
  );
  const loaded = loadVerifiedDeviceCache(store);
  assert.equal(loaded?.uid, 'user_abc');
  assert.equal(loaded?.email, 'awalgsm@gmail.com');
});

test('INITIAL_TRANSACTIONS conform to Firestore rule field bounds and calculateBalances stays accurate', () => {
  assert.ok(INITIAL_TRANSACTIONS.length > 0);
  for (const tx of INITIAL_TRANSACTIONS) {
    assert.match(tx.id, /^[a-zA-Z0-9_-]+$/);
    assert.ok(tx.id.length >= 1 && tx.id.length <= 128);
    assert.match(tx.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(tx.description.length >= 1 && tx.description.length <= 300);
    assert.ok(tx.category.length >= 1 && tx.category.length <= 120);
    assert.ok(tx.journalEntries.length >= 1 && tx.journalEntries.length <= 10);
  }
  const bal = calculateBalances(INITIAL_TRANSACTIONS);
  assert.ok(Number.isFinite(bal.combinedCash));
  assert.equal(DIRTY_DOZEN_CASES.length, 12);
});
