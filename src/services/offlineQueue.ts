import { Transaction } from '../types/accounting';
import type { CloudUserInfo } from './firestoreLedger';

export const OFFLINE_QUEUE_STORAGE_KEY = 'cashledger_offline_queue_v1';
export const LEDGER_CACHE_STORAGE_KEY = 'cashledger_offline_ledger_cache_v1';
export const VERIFIED_DEVICE_CACHE_KEY = 'cashledger_verified_device_v1';

export interface PendingCreateOp {
  queueId: string;
  kind: 'create';
  clientRequestId: string;
  tempId: string;
  payload: Partial<Transaction>;
  createdAt: string;
  attempts: number;
  lastError?: string;
}

export interface PendingBatchCreateOp {
  queueId: string;
  kind: 'batch_create';
  batchRequestId: string;
  transactions: Partial<Transaction>[];
  createdAt: string;
  attempts: number;
  lastError?: string;
}

export interface PendingUpdateOp {
  queueId: string;
  kind: 'update';
  clientRequestId: string;
  targetId: string;
  expectedVersion: number;
  patch: Partial<Transaction>;
  createdAt: string;
  attempts: number;
  lastError?: string;
}

export interface PendingReverseOp {
  queueId: string;
  kind: 'reverse';
  clientRequestId: string;
  targetId: string;
  expectedVersion?: number;
  createdAt: string;
  attempts: number;
  lastError?: string;
}

export interface PendingDeleteOp {
  queueId: string;
  kind: 'delete';
  clientRequestId: string;
  targetId: string;
  expectedVersion?: number;
  createdAt: string;
  attempts: number;
  lastError?: string;
}

export interface PendingClearOp {
  queueId: string;
  kind: 'clear';
  clientRequestId: string;
  register: 'ticket_counter' | 'supermarket' | 'all';
  createdAt: string;
  attempts: number;
  lastError?: string;
}

export interface PendingReconcileOp {
  queueId: string;
  kind: 'reconcile';
  requestId: string;
  payload: {
    toAdd: Partial<Transaction>[];
    toUpdate: { id: string; expectedVersion?: number; updatedData: Partial<Transaction> }[];
    toDeleteIds: string[];
  };
  createdAt: string;
  attempts: number;
  lastError?: string;
}

export type PendingSyncOperation =
  | PendingCreateOp
  | PendingBatchCreateOp
  | PendingUpdateOp
  | PendingReverseOp
  | PendingDeleteOp
  | PendingClearOp
  | PendingReconcileOp;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function getStorage(customStorage?: StorageLike): StorageLike | null {
  if (customStorage) return customStorage;
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

export function createQueueId(prefix = 'q'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function readOfflineQueue(storage?: StorageLike): PendingSyncOperation[] {
  const store = getStorage(storage);
  if (!store) return [];
  try {
    const raw = store.getItem(OFFLINE_QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PendingSyncOperation[]) : [];
  } catch {
    return [];
  }
}

export function writeOfflineQueue(
  queue: PendingSyncOperation[],
  storage?: StorageLike
): void {
  const store = getStorage(storage);
  if (!store) return;
  try {
    if (queue.length === 0) {
      store.removeItem(OFFLINE_QUEUE_STORAGE_KEY);
    } else {
      store.setItem(OFFLINE_QUEUE_STORAGE_KEY, JSON.stringify(queue));
    }
  } catch {
    // Ignore storage quota errors
  }
}

function getOpRequestKey(op: PendingSyncOperation): string {
  if (op.kind === 'batch_create') return `batch:${op.batchRequestId}`;
  if (op.kind === 'reconcile') return `recon:${op.requestId}`;
  return `${op.kind}:${op.clientRequestId}`;
}

export function enqueuePendingOperation(
  op: PendingSyncOperation,
  storage?: StorageLike
): PendingSyncOperation[] {
  const queue = readOfflineQueue(storage);
  const key = getOpRequestKey(op);

  // Prevent queuing duplicate request IDs
  if (queue.some((item) => getOpRequestKey(item) === key)) {
    return queue;
  }

  // Coalesce edits/reversals/deletes targeting a locally queued un-synced record
  if (op.kind === 'update' || op.kind === 'reverse' || op.kind === 'delete') {
    const createIdx = queue.findIndex(
      (item) => item.kind === 'create' && item.tempId === op.targetId
    );
    if (createIdx >= 0) {
      const targetCreate = queue[createIdx] as PendingCreateOp;
      if (op.kind === 'delete') {
        const next = queue.filter((_, idx) => idx !== createIdx);
        writeOfflineQueue(next, storage);
        return next;
      }
      if (op.kind === 'reverse') {
        const updatedCreate: PendingCreateOp = {
          ...targetCreate,
          payload: { ...targetCreate.payload, status: 'reversed' },
        };
        const next = [...queue];
        next[createIdx] = updatedCreate;
        writeOfflineQueue(next, storage);
        return next;
      }
      if (op.kind === 'update') {
        const updatedCreate: PendingCreateOp = {
          ...targetCreate,
          payload: { ...targetCreate.payload, ...op.patch },
        };
        const next = [...queue];
        next[createIdx] = updatedCreate;
        writeOfflineQueue(next, storage);
        return next;
      }
    }

    // Also coalesce into staged batch_create item if modified before batch synced
    const batchIdx = queue.findIndex(
      (item) =>
        item.kind === 'batch_create' &&
        item.transactions.some((tx) => tx.id === op.targetId)
    );
    if (batchIdx >= 0) {
      const targetBatch = queue[batchIdx] as PendingBatchCreateOp;
      const nextTxs =
        op.kind === 'delete'
          ? targetBatch.transactions.filter((tx) => tx.id !== op.targetId)
          : op.kind === 'reverse'
            ? targetBatch.transactions.map((tx) =>
                tx.id === op.targetId ? { ...tx, status: 'reversed' as const } : tx
              )
            : targetBatch.transactions.map((tx) =>
                tx.id === op.targetId ? { ...tx, ...op.patch } : tx
              );
      const next =
        nextTxs.length === 0
          ? queue.filter((_, idx) => idx !== batchIdx)
          : queue.map((item, idx) =>
              idx === batchIdx ? { ...targetBatch, transactions: nextTxs } : item
            );
      writeOfflineQueue(next, storage);
      return next;
    }

    // Coalesce consecutive updates on the same server record
    if (op.kind === 'update') {
      const existingUpdIdx = queue.findIndex(
        (item) => item.kind === 'update' && item.targetId === op.targetId
      );
      if (existingUpdIdx >= 0) {
        const existingUpd = queue[existingUpdIdx] as PendingUpdateOp;
        const next = [...queue];
        next[existingUpdIdx] = {
          ...existingUpd,
          patch: { ...existingUpd.patch, ...op.patch },
        };
        writeOfflineQueue(next, storage);
        return next;
      }
    }
  }

  const next = [...queue, op];
  writeOfflineQueue(next, storage);
  return next;
}

export function removePendingOperation(
  queueId: string,
  storage?: StorageLike
): PendingSyncOperation[] {
  const next = readOfflineQueue(storage).filter((op) => op.queueId !== queueId);
  writeOfflineQueue(next, storage);
  return next;
}

export function updatePendingOperationError(
  queueId: string,
  errorMessage: string,
  storage?: StorageLike
): PendingSyncOperation[] {
  const next = readOfflineQueue(storage).map((op) =>
    op.queueId === queueId
      ? { ...op, attempts: (op.attempts || 0) + 1, lastError: errorMessage }
      : op
  );
  writeOfflineQueue(next, storage);
  return next;
}

function buildPendingTxFromPartial(
  raw: Partial<Transaction>,
  fallbackId: string,
  clientRequestId?: string
): Transaction {
  return {
    id: raw.id || fallbackId,
    clientRequestId: clientRequestId || raw.clientRequestId,
    timestamp: raw.timestamp || new Date().toISOString(),
    date: raw.date || new Date().toISOString().split('T')[0],
    register: raw.register || 'supermarket',
    type: raw.type || 'expense',
    sourceAccount: raw.sourceAccount || '',
    targetAccount: raw.targetAccount || '',
    amount: Number(raw.amount) || 0,
    description: raw.description || raw.category || 'Pending Entry',
    category: raw.category || 'General',
    vatStatus: raw.vatStatus || 'no_vat',
    vatPercentage: Number(raw.vatPercentage) || 0,
    vatAmount: Number(raw.vatAmount) || 0,
    totalPaid: Number(raw.totalPaid ?? raw.amount) || 0,
    supplierName: raw.supplierName,
    invoiceNumber: raw.invoiceNumber,
    referenceId: raw.referenceId,
    status: raw.status === 'reversed' ? 'reversed' : 'posted',
    journalEntries: Array.isArray(raw.journalEntries) ? raw.journalEntries : [],
    createdBy: raw.createdBy || 'User',
    version: raw.version || 1,
    syncStatus: 'pending',
  };
}

export function applyPendingQueueToTransactions(
  serverTransactions: Transaction[],
  queue: PendingSyncOperation[]
): Transaction[] {
  let result: Transaction[] = serverTransactions.map((tx) => ({
    ...tx,
    syncStatus: 'synced',
  }));

  if (!Array.isArray(queue) || queue.length === 0) {
    return result;
  }

  for (const op of queue) {
    if (op.kind === 'create') {
      const alreadySynced = result.some(
        (t) =>
          (op.clientRequestId && t.clientRequestId === op.clientRequestId) ||
          t.id === op.tempId ||
          (op.payload.id && t.id === op.payload.id)
      );
      if (!alreadySynced) {
        result.push(
          buildPendingTxFromPartial(op.payload, op.tempId, op.clientRequestId)
        );
      }
    } else if (op.kind === 'batch_create') {
      op.transactions.forEach((raw, idx) => {
        const reqKey = raw.clientRequestId || `${op.batchRequestId}:${idx}`;
        const fallbackId = raw.id || `${op.queueId}_${idx}`;
        const alreadySynced = result.some(
          (t) => t.clientRequestId === reqKey || (raw.id && t.id === raw.id)
        );
        if (!alreadySynced) {
          result.push(buildPendingTxFromPartial(raw, fallbackId, reqKey));
        }
      });
    } else if (op.kind === 'update') {
      result = result.map((t) =>
        t.id === op.targetId
          ? {
              ...t,
              ...op.patch,
              syncStatus: 'pending',
            }
          : t
      );
    } else if (op.kind === 'reverse') {
      result = result.map((t) =>
        t.id === op.targetId
          ? {
              ...t,
              status: 'reversed',
              syncStatus: 'pending',
            }
          : t
      );
    } else if (op.kind === 'delete') {
      result = result.filter((t) => t.id !== op.targetId);
    } else if (op.kind === 'clear') {
      if (op.register === 'all') {
        result = [];
      } else {
        result = result.filter((t) => t.register !== op.register);
      }
    } else if (op.kind === 'reconcile') {
      const delSet = new Set(op.payload.toDeleteIds || []);
      result = result.filter((t) => !delSet.has(t.id));
      const updMap = new Map(
        (op.payload.toUpdate || []).map((u) => [u.id, u.updatedData])
      );
      result = result.map((t) =>
        updMap.has(t.id)
          ? { ...t, ...updMap.get(t.id), syncStatus: 'pending' }
          : t
      );
      (op.payload.toAdd || []).forEach((raw, idx) => {
        const reqKey = `${op.requestId}:add:${idx}`;
        const alreadySynced = result.some(
          (t) => t.clientRequestId === reqKey || (raw.id && t.id === raw.id)
        );
        if (!alreadySynced) {
          result.push(
            buildPendingTxFromPartial(raw, raw.id || `${op.queueId}_add_${idx}`, reqKey)
          );
        }
      });
    }
  }

  return result;
}

export function countPendingAffectedRecords(queue: PendingSyncOperation[]): number {
  let count = 0;
  for (const op of queue) {
    if (op.kind === 'batch_create') {
      count += op.transactions.length || 1;
    } else if (op.kind === 'reconcile') {
      count +=
        (op.payload.toAdd?.length || 0) +
        (op.payload.toUpdate?.length || 0) +
        (op.payload.toDeleteIds?.length || 0) || 1;
    } else {
      count += 1;
    }
  }
  return count;
}

export function saveVerifiedDeviceCache(
  user: CloudUserInfo,
  storage?: StorageLike
): void {
  const store = getStorage(storage);
  if (!store) return;
  try {
    store.setItem(
      VERIFIED_DEVICE_CACHE_KEY,
      JSON.stringify({ user, cachedAt: new Date().toISOString() })
    );
  } catch {
    // Ignore storage error
  }
}

export function loadVerifiedDeviceCache(storage?: StorageLike): CloudUserInfo | null {
  const store = getStorage(storage);
  if (!store) return null;
  try {
    const raw = store.getItem(VERIFIED_DEVICE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { user?: CloudUserInfo };
    return parsed?.user || null;
  } catch {
    return null;
  }
}

export function clearVerifiedDeviceCache(storage?: StorageLike): void {
  const store = getStorage(storage);
  if (!store) return;
  try {
    store.removeItem(VERIFIED_DEVICE_CACHE_KEY);
    store.removeItem(LEDGER_CACHE_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

export function saveLedgerReadCache(
  transactions: Transaction[],
  storage?: StorageLike
): void {
  const store = getStorage(storage);
  if (!store) return;
  try {
    store.setItem(
      LEDGER_CACHE_STORAGE_KEY,
      JSON.stringify({
        transactions,
        cachedAt: new Date().toISOString(),
      })
    );
  } catch {
    // Ignore quota errors
  }
}

export function loadLedgerReadCache(storage?: StorageLike): Transaction[] {
  const store = getStorage(storage);
  if (!store) return [];
  try {
    const raw = store.getItem(LEDGER_CACHE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { transactions?: Transaction[] };
    return Array.isArray(parsed?.transactions) ? parsed.transactions : [];
  } catch {
    return [];
  }
}
