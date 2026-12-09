import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { JournalEntryLine, Transaction } from '../types/accounting';
import { generateJournalEntries } from '../utils/accountingEngine';

// Limits synchronized verbatim with firebase-blueprint.json & firestore.rules
const ID_PATTERN = /^[a-zA-Z0-9_-]+$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MAX_ID_LEN = 128;
const MAX_TIMESTAMP_LEN = 64;
const MAX_ACCOUNT_LEN = 120;
const MAX_DESC_LEN = 300;
const MAX_CATEGORY_LEN = 120;
const MAX_CREATED_BY_LEN = 120;
const MAX_SUPPLIER_LEN = 120;
const MAX_REF_LEN = 80;
const MAX_JOURNAL_LEN = 10;
const MAX_HISTORY_LEN = 30;
const MAX_AMOUNT = 100000000;

const VALID_REGISTERS = ['ticket_counter', 'supermarket', 'general', 'bank_payment'] as const;
const VALID_TYPES = [
  'receipt',
  'expense',
  'bank_withdrawal',
  'counter_collection',
  'transfer',
  'opening_balance',
  'shortage',
  'surplus',
  'reversal',
] as const;
const VALID_VAT_STATUS = ['included', 'excluded', 'no_vat', 'unknown'] as const;

export function sanitizeId(rawId: string, prefix = 'tx'): string {
  const cleaned = String(rawId || '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, MAX_ID_LEN);
  if (cleaned && ID_PATTERN.test(cleaned)) {
    return cleaned;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

function clampString(val: unknown, maxLen: number, fallback: string): string {
  const trimmed = String(val ?? '').trim().slice(0, maxLen);
  return trimmed.length > 0 ? trimmed : fallback;
}

function clampNumber(val: unknown, min: number, max: number, fallback = 0): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function sanitizeDateStr(raw: unknown): string {
  const str = String(raw ?? '').trim();
  if (DATE_PATTERN.test(str)) return str;
  return new Date().toISOString().split('T')[0];
}

function sanitizeRegister(raw: unknown): Transaction['register'] {
  if (VALID_REGISTERS.includes(raw as Transaction['register'])) {
    return raw as Transaction['register'];
  }
  return 'ticket_counter';
}

function sanitizeType(raw: unknown): Transaction['type'] {
  if (VALID_TYPES.includes(raw as Transaction['type'])) {
    return raw as Transaction['type'];
  }
  return 'receipt';
}

function sanitizeVatStatus(raw: unknown): Transaction['vatStatus'] {
  if (VALID_VAT_STATUS.includes(raw as Transaction['vatStatus'])) {
    return raw as Transaction['vatStatus'];
  }
  return 'no_vat';
}

function sanitizeJournalEntries(
  entries: JournalEntryLine[] | undefined,
  type: Transaction['type'],
  sourceAccount: string,
  targetAccount: string,
  amount: number
): JournalEntryLine[] {
  const base =
    Array.isArray(entries) && entries.length > 0
      ? entries
      : generateJournalEntries(type, sourceAccount, targetAccount, amount);

  const sanitized = base.slice(0, MAX_JOURNAL_LEN).map((entry) => ({
    debitAccount: clampString(entry?.debitAccount, MAX_ACCOUNT_LEN, targetAccount),
    creditAccount: clampString(entry?.creditAccount, MAX_ACCOUNT_LEN, sourceAccount),
    amount: clampNumber(entry?.amount, -MAX_AMOUNT, MAX_AMOUNT, amount),
  }));

  if (sanitized.length === 0) {
    return [
      {
        debitAccount: targetAccount,
        creditAccount: sourceAccount,
        amount,
      },
    ];
  }
  return sanitized;
}

function sanitizeHistory(
  history: Transaction['history']
): NonNullable<Transaction['history']> | undefined {
  if (!Array.isArray(history) || history.length === 0) return undefined;
  return history.slice(-MAX_HISTORY_LEN).map((item) => ({
    timestamp: clampString(item?.timestamp, MAX_TIMESTAMP_LEN, new Date().toISOString()),
    action: clampString(item?.action, 40, 'EDITED'),
    changes: clampString(item?.changes, MAX_DESC_LEN, 'Transaction updated'),
  }));
}

function buildCreateTransactionPayload(tx: Transaction, uid: string) {
  const id = sanitizeId(tx.id);
  const type = sanitizeType(tx.type);
  const register = sanitizeRegister(tx.register);
  const sourceAccount = clampString(tx.sourceAccount, MAX_ACCOUNT_LEN, 'Cash Register');
  const targetAccount = clampString(tx.targetAccount, MAX_ACCOUNT_LEN, 'Cash Register');
  const amount = clampNumber(tx.amount, -MAX_AMOUNT, MAX_AMOUNT, 0);

  const payload: Record<string, unknown> = {
    id,
    ownerId: uid,
    timestamp: clampString(tx.timestamp, MAX_TIMESTAMP_LEN, new Date().toISOString()),
    date: sanitizeDateStr(tx.date),
    register,
    type,
    sourceAccount,
    targetAccount,
    amount,
    description: clampString(tx.description, MAX_DESC_LEN, 'Cashbook Entry'),
    category: clampString(tx.category, MAX_CATEGORY_LEN, 'General'),
    vatStatus: sanitizeVatStatus(tx.vatStatus),
    vatPercentage: clampNumber(tx.vatPercentage, 0, 100, 0),
    vatAmount: clampNumber(tx.vatAmount, 0, MAX_AMOUNT, 0),
    totalPaid: clampNumber(tx.totalPaid, -MAX_AMOUNT, MAX_AMOUNT, amount),
    status: 'posted',
    journalEntries: sanitizeJournalEntries(
      tx.journalEntries,
      type,
      sourceAccount,
      targetAccount,
      amount
    ),
    createdBy: clampString(tx.createdBy, MAX_CREATED_BY_LEN, 'CashLedger User'),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (typeof tx.supplierName === 'string' && tx.supplierName.trim()) {
    payload.supplierName = tx.supplierName.trim().slice(0, MAX_SUPPLIER_LEN);
  }
  if (typeof tx.invoiceNumber === 'string' && tx.invoiceNumber.trim()) {
    payload.invoiceNumber = tx.invoiceNumber.trim().slice(0, MAX_REF_LEN);
  }
  if (typeof tx.referenceId === 'string' && tx.referenceId.trim()) {
    payload.referenceId = tx.referenceId.trim().slice(0, MAX_REF_LEN);
  }
  if (typeof tx.isDuplicate === 'boolean') {
    payload.isDuplicate = tx.isDuplicate;
  }
  if (typeof tx.originalTransactionId === 'string' && tx.originalTransactionId.trim()) {
    payload.originalTransactionId = sanitizeId(tx.originalTransactionId, 'orig');
  }
  const cleanHistory = sanitizeHistory(tx.history);
  if (cleanHistory) {
    payload.history = cleanHistory;
  }

  return { id, payload };
}

export async function ensureUserAccountDoc(
  uid: string
): Promise<{ seededDefaultLedger: boolean }> {
  const path = `users/${uid}`;
  const userRef = doc(db, 'users', uid);

  let snap;
  try {
    snap = await getDoc(userRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  if (snap.exists()) {
    const data = snap.data();
    return {
      seededDefaultLedger: Boolean(data?.seededDefaultLedger),
    };
  }

  try {
    await setDoc(userRef, {
      uid,
      seededDefaultLedger: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  return { seededDefaultLedger: false };
}

export function subscribeUserTransactions(
  uid: string,
  onData: (transactions: Transaction[]) => void,
  onError: (error: Error) => void
): () => void {
  const path = `users/${uid}/transactions`;
  const liveQuery = query(
    collection(db, path),
    where('ownerId', '==', uid),
    limit(2000)
  );

  return onSnapshot(
    liveQuery,
    (snapshot) => {
      const items: Transaction[] = snapshot.docs.map((docSnap) => {
        const d = docSnap.data();
        const tx: Transaction = {
          id: String(d.id || docSnap.id),
          timestamp: String(d.timestamp || ''),
          date: String(d.date || ''),
          register: sanitizeRegister(d.register),
          type: sanitizeType(d.type),
          sourceAccount: String(d.sourceAccount || ''),
          targetAccount: String(d.targetAccount || ''),
          amount: Number(d.amount) || 0,
          description: String(d.description || ''),
          category: String(d.category || ''),
          vatStatus: sanitizeVatStatus(d.vatStatus),
          vatPercentage: Number(d.vatPercentage) || 0,
          vatAmount: Number(d.vatAmount) || 0,
          totalPaid: Number(d.totalPaid) || 0,
          status: d.status === 'reversed' ? 'reversed' : 'posted',
          journalEntries: Array.isArray(d.journalEntries) ? d.journalEntries : [],
          createdBy: String(d.createdBy || ''),
        };

        if (typeof d.supplierName === 'string' && d.supplierName) {
          tx.supplierName = d.supplierName;
        }
        if (typeof d.invoiceNumber === 'string' && d.invoiceNumber) {
          tx.invoiceNumber = d.invoiceNumber;
        }
        if (typeof d.referenceId === 'string' && d.referenceId) {
          tx.referenceId = d.referenceId;
        }
        if (typeof d.isDuplicate === 'boolean') {
          tx.isDuplicate = d.isDuplicate;
        }
        if (typeof d.originalTransactionId === 'string' && d.originalTransactionId) {
          tx.originalTransactionId = d.originalTransactionId;
        }
        if (Array.isArray(d.history)) {
          tx.history = d.history;
        }
        return tx;
      });

      items.sort((a, b) => {
        const dateCmp = String(a.date || '').localeCompare(String(b.date || ''));
        if (dateCmp !== 0) return dateCmp;
        const tsCmp = String(a.timestamp || '').localeCompare(String(b.timestamp || ''));
        if (tsCmp !== 0) return tsCmp;
        return String(a.id).localeCompare(String(b.id));
      });

      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function createTransactionInFirestore(
  uid: string,
  tx: Transaction
): Promise<void> {
  const { id, payload } = buildCreateTransactionPayload(tx, uid);
  const path = `users/${uid}/transactions/${id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'transactions', id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateTransactionInFirestore(
  uid: string,
  existingTx: Transaction,
  updatedData: Partial<Transaction>
): Promise<void> {
  const id = sanitizeId(existingTx.id);
  const path = `users/${uid}/transactions/${id}`;

  const nextType = sanitizeType(updatedData.type ?? existingTx.type);
  const nextRegister = sanitizeRegister(updatedData.register ?? existingTx.register);
  const nextSource = clampString(
    updatedData.sourceAccount ?? existingTx.sourceAccount,
    MAX_ACCOUNT_LEN,
    existingTx.sourceAccount || 'Cash Register'
  );
  const nextTarget = clampString(
    updatedData.targetAccount ?? existingTx.targetAccount,
    MAX_ACCOUNT_LEN,
    existingTx.targetAccount || 'Cash Register'
  );
  const nextAmount = clampNumber(
    updatedData.amount !== undefined ? updatedData.amount : existingTx.amount,
    -MAX_AMOUNT,
    MAX_AMOUNT,
    existingTx.amount
  );

  const nextHistory = sanitizeHistory([
    ...(existingTx.history || []),
    {
      timestamp: new Date().toISOString(),
      action: 'EDITED',
      changes: 'Transaction fields updated',
    },
  ]);

  const updatePayload: Record<string, unknown> = {
    date: sanitizeDateStr(updatedData.date ?? existingTx.date),
    register: nextRegister,
    type: nextType,
    sourceAccount: nextSource,
    targetAccount: nextTarget,
    amount: nextAmount,
    description: clampString(
      updatedData.description ?? existingTx.description,
      MAX_DESC_LEN,
      existingTx.description || 'Cashbook Entry'
    ),
    category: clampString(
      updatedData.category ?? existingTx.category,
      MAX_CATEGORY_LEN,
      existingTx.category || 'General'
    ),
    vatStatus: sanitizeVatStatus(updatedData.vatStatus ?? existingTx.vatStatus),
    vatPercentage: clampNumber(
      updatedData.vatPercentage ?? existingTx.vatPercentage,
      0,
      100,
      0
    ),
    vatAmount: clampNumber(updatedData.vatAmount ?? existingTx.vatAmount, 0, MAX_AMOUNT, 0),
    totalPaid: clampNumber(
      updatedData.totalPaid ?? nextAmount,
      -MAX_AMOUNT,
      MAX_AMOUNT,
      nextAmount
    ),
    journalEntries: sanitizeJournalEntries(
      undefined,
      nextType,
      nextSource,
      nextTarget,
      nextAmount
    ),
    updatedAt: serverTimestamp(),
  };

  if (nextHistory) {
    updatePayload.history = nextHistory;
  }

  const nextSupplier = updatedData.supplierName ?? existingTx.supplierName;
  if (typeof nextSupplier === 'string' && nextSupplier.trim()) {
    updatePayload.supplierName = nextSupplier.trim().slice(0, MAX_SUPPLIER_LEN);
  }
  const nextInvoice = updatedData.invoiceNumber ?? existingTx.invoiceNumber;
  if (typeof nextInvoice === 'string' && nextInvoice.trim()) {
    updatePayload.invoiceNumber = nextInvoice.trim().slice(0, MAX_REF_LEN);
  }
  const nextRef = updatedData.referenceId ?? existingTx.referenceId;
  if (typeof nextRef === 'string' && nextRef.trim()) {
    updatePayload.referenceId = nextRef.trim().slice(0, MAX_REF_LEN);
  }

  try {
    await updateDoc(doc(db, 'users', uid, 'transactions', id), updatePayload);
  } catch (error) {
    const code = (error as { code?: string })?.code || '';
    const msg = error instanceof Error ? error.message : String(error);
    if (code === 'not-found' || msg.includes('No document to update')) {
      try {
        const mergedTx: Transaction = {
          ...existingTx,
          ...updatedData,
          id,
          date: sanitizeDateStr(updatedData.date ?? existingTx.date),
          register: nextRegister,
          type: nextType,
          sourceAccount: nextSource,
          targetAccount: nextTarget,
          amount: nextAmount,
          description: clampString(
            updatedData.description ?? existingTx.description,
            MAX_DESC_LEN,
            existingTx.description || 'Cashbook Entry'
          ),
          category: clampString(
            updatedData.category ?? existingTx.category,
            MAX_CATEGORY_LEN,
            existingTx.category || 'General'
          ),
          status: 'posted',
          history: nextHistory,
        };
        const { payload } = buildCreateTransactionPayload(mergedTx, uid);
        await setDoc(doc(db, 'users', uid, 'transactions', id), payload);
        return;
      } catch (fallbackError) {
        handleFirestoreError(fallbackError, OperationType.CREATE, path);
      }
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function reverseTransactionInFirestore(
  uid: string,
  existingTx: Transaction
): Promise<void> {
  const id = sanitizeId(existingTx.id);
  const path = `users/${uid}/transactions/${id}`;

  const nextHistory = sanitizeHistory([
    ...(existingTx.history || []),
    {
      timestamp: new Date().toISOString(),
      action: 'REVERSED',
      changes: 'Transaction reversed for audit correctness',
    },
  ]);

  const reversePayload: Record<string, unknown> = {
    status: 'reversed',
    updatedAt: serverTimestamp(),
  };
  if (nextHistory) {
    reversePayload.history = nextHistory;
  }

  try {
    await updateDoc(doc(db, 'users', uid, 'transactions', id), reversePayload);
  } catch (error) {
    const code = (error as { code?: string })?.code || '';
    const msg = error instanceof Error ? error.message : String(error);
    if (code === 'not-found' || msg.includes('No document to update')) {
      try {
        const { payload } = buildCreateTransactionPayload(
          { ...existingTx, id, status: 'posted' },
          uid
        );
        await setDoc(doc(db, 'users', uid, 'transactions', id), payload);
        await updateDoc(doc(db, 'users', uid, 'transactions', id), reversePayload);
        return;
      } catch (fallbackError) {
        handleFirestoreError(fallbackError, OperationType.WRITE, path);
      }
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteTransactionInFirestore(
  uid: string,
  txId: string
): Promise<void> {
  const id = sanitizeId(txId);
  const path = `users/${uid}/transactions/${id}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'transactions', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function batchDeleteTransactionsInFirestore(
  uid: string,
  txIds: string[]
): Promise<void> {
  if (txIds.length === 0) return;
  const path = `users/${uid}/transactions`;
  const CHUNK_SIZE = 400;

  try {
    for (let i = 0; i < txIds.length; i += CHUNK_SIZE) {
      const chunk = txIds.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const rawId of chunk) {
        const id = sanitizeId(rawId);
        batch.delete(doc(db, 'users', uid, 'transactions', id));
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function batchSaveTransactionsToFirestore(
  uid: string,
  txs: Transaction[],
  markSeededSentinel = false
): Promise<void> {
  const path = `users/${uid}/transactions`;
  const CHUNK_SIZE = 350;

  try {
    if (txs.length === 0) {
      if (markSeededSentinel) {
        await updateDoc(doc(db, 'users', uid), {
          seededDefaultLedger: true,
          updatedAt: serverTimestamp(),
        });
      }
      return;
    }

    for (let i = 0; i < txs.length; i += CHUNK_SIZE) {
      const chunk = txs.slice(i, i + CHUNK_SIZE);
      const isLastChunk = i + CHUNK_SIZE >= txs.length;
      const batch = writeBatch(db);

      for (const tx of chunk) {
        const { id, payload } = buildCreateTransactionPayload(tx, uid);
        batch.set(doc(db, 'users', uid, 'transactions', id), payload);
      }

      if (isLastChunk && markSeededSentinel) {
        batch.update(doc(db, 'users', uid), {
          seededDefaultLedger: true,
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export interface ReconciliationBatchOperations {
  toAdd: Transaction[];
  toUpdate: { existingTx: Transaction; updatedData: Partial<Transaction> }[];
  toDeleteIds: string[];
}

export async function batchApplyReconciliationToFirestore(
  uid: string,
  ops: ReconciliationBatchOperations
): Promise<void> {
  const path = `users/${uid}/transactions`;
  const CHUNK_SIZE = 350;

  type QueuedOp =
    | { kind: 'add'; tx: Transaction }
    | { kind: 'update'; existingTx: Transaction; updatedData: Partial<Transaction> }
    | { kind: 'delete'; id: string };

  const queue: QueuedOp[] = [
    ...ops.toAdd.map((tx): QueuedOp => ({ kind: 'add', tx })),
    ...ops.toUpdate.map((u): QueuedOp => ({ kind: 'update', ...u })),
    ...ops.toDeleteIds.map((id): QueuedOp => ({ kind: 'delete', id })),
  ];

  if (queue.length === 0) return;

  try {
    for (let i = 0; i < queue.length; i += CHUNK_SIZE) {
      const chunk = queue.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);

      for (const item of chunk) {
        if (item.kind === 'add') {
          const { id, payload } = buildCreateTransactionPayload(item.tx, uid);
          batch.set(doc(db, 'users', uid, 'transactions', id), payload);
        } else if (item.kind === 'update') {
          const id = sanitizeId(item.existingTx.id);
          const nextType = sanitizeType(item.updatedData.type ?? item.existingTx.type);
          const nextRegister = sanitizeRegister(
            item.updatedData.register ?? item.existingTx.register
          );
          const nextSource = clampString(
            item.updatedData.sourceAccount ?? item.existingTx.sourceAccount,
            MAX_ACCOUNT_LEN,
            item.existingTx.sourceAccount || 'Cash Register'
          );
          const nextTarget = clampString(
            item.updatedData.targetAccount ?? item.existingTx.targetAccount,
            MAX_ACCOUNT_LEN,
            item.existingTx.targetAccount || 'Cash Register'
          );
          const nextAmount = clampNumber(
            item.updatedData.amount !== undefined
              ? item.updatedData.amount
              : item.existingTx.amount,
            -MAX_AMOUNT,
            MAX_AMOUNT,
            item.existingTx.amount
          );

          const nextHistory = sanitizeHistory([
            ...(item.existingTx.history || []),
            {
              timestamp: new Date().toISOString(),
              action: 'RECONCILED',
              changes: 'Approved update from Excel reconciliation',
            },
          ]);

          const updatePayload: Record<string, unknown> = {
            date: sanitizeDateStr(item.updatedData.date ?? item.existingTx.date),
            register: nextRegister,
            type: nextType,
            sourceAccount: nextSource,
            targetAccount: nextTarget,
            amount: nextAmount,
            description: clampString(
              item.updatedData.description ?? item.existingTx.description,
              MAX_DESC_LEN,
              item.existingTx.description || 'Cashbook Entry'
            ),
            category: clampString(
              item.updatedData.category ?? item.existingTx.category,
              MAX_CATEGORY_LEN,
              item.existingTx.category || 'General'
            ),
            vatStatus: sanitizeVatStatus(
              item.updatedData.vatStatus ?? item.existingTx.vatStatus
            ),
            vatPercentage: clampNumber(
              item.updatedData.vatPercentage ?? item.existingTx.vatPercentage,
              0,
              100,
              0
            ),
            vatAmount: clampNumber(
              item.updatedData.vatAmount ?? item.existingTx.vatAmount,
              0,
              MAX_AMOUNT,
              0
            ),
            totalPaid: clampNumber(
              item.updatedData.totalPaid ?? nextAmount,
              -MAX_AMOUNT,
              MAX_AMOUNT,
              nextAmount
            ),
            journalEntries: sanitizeJournalEntries(
              undefined,
              nextType,
              nextSource,
              nextTarget,
              nextAmount
            ),
            updatedAt: serverTimestamp(),
          };
          if (nextHistory) {
            updatePayload.history = nextHistory;
          }

          batch.update(doc(db, 'users', uid, 'transactions', id), updatePayload);
        } else {
          const id = sanitizeId(item.id);
          batch.delete(doc(db, 'users', uid, 'transactions', id));
        }
      }

      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

