import {
  Timestamp,
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  waitForPendingWrites,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  OperationType,
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  signInWithPopup,
  signOut,
} from '../firebase';
import {
  Account,
  CounterSaleRecord,
  JournalEntryLine,
  StaffExpenseAdvanceRecord,
  StaffMember,
  Transaction,
  TransactionType,
  VatStatus,
} from '../types/accounting';
import { calculateBalances, generateJournalEntries } from '../utils/accountingEngine';
import type { BackupModuleSelection, BackupPayloadV1 } from '../utils/backupRestore';
import {
  buildStaffExpenseAdvanceRecord,
  isAdvanceGivenTx,
  isAdvanceReturnedTx,
  isBillAgainstAdvanceTx,
} from '../utils/staffExpenseAdvances';
import {
  computeCounterSaleTotals,
  computeSingleCounterEntry,
  getCounterLabel,
} from '../utils/counterSales';

const WRITE_BATCH_CHUNK_SIZE = 400;
const PENDING_WRITES_WAIT_TIMEOUT_MS = 8000;

export interface CloudUserInfo {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  emailVerified: boolean;
}

export interface LegacyImportResult {
  insertedCount: number;
  skippedDuplicateCount: number;
  totalSubmittedCount: number;
  dbTotalCount: number;
  verifiedNetReceiptsAed: number;
  verifiedNetPaymentsAed: number;
  verifiedCombinedCashAed: number;
  alreadyCompletedEarlier: boolean;
}

export class ConflictError extends Error {
  code: 'VERSION_CONFLICT' | 'ENTRY_DELETED';
  serverTransaction: Transaction | null;
  deletedId?: string;

  constructor(payload: {
    error?: string;
    code?: 'VERSION_CONFLICT' | 'ENTRY_DELETED';
    serverTransaction?: Transaction | null;
    deletedId?: string;
  }) {
    super(payload.error || 'Conflict detected while saving entry.');
    this.name = 'ConflictError';
    this.code = payload.code || 'VERSION_CONFLICT';
    this.serverTransaction = payload.serverTransaction ?? null;
    this.deletedId = payload.deletedId;
  }
}

export function createClientRequestId(prefix = 'req'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function sanitizeFirestoreId(raw: string, fallbackPrefix = 'tx'): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 128);
  if (cleaned.length > 0) return cleaned;
  return `${fallbackPrefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function isPermissionDeniedError(err: unknown): boolean {
  if (!err) return false;
  const code = typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : '';
  if (code === 'permission-denied') return true;
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes('Missing or insufficient permissions') || msg.includes('permission-denied');
}

export function isConnectivityOrTransientError(err: unknown): boolean {
  if (err instanceof ConflictError || isPermissionDeniedError(err)) {
    return false;
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  const code =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code?: unknown }).code).toLowerCase()
      : '';
  if (
    code === 'unavailable' ||
    code === 'deadline-exceeded' ||
    code === 'resource-exhausted' ||
    code === 'aborted' ||
    code === 'cancelled' ||
    code === 'auth/network-request-failed'
  ) {
    return true;
  }
  if (err instanceof Error) {
    const msg = err.message.toLowerCase();
    return (
      msg.includes('the client is offline') ||
      msg.includes('failed to fetch') ||
      msg.includes('networkerror') ||
      msg.includes('network request failed') ||
      msg.includes('network-request-failed') ||
      msg.includes('timed out') ||
      msg.includes('unavailable') ||
      msg.includes('timeout')
    );
  }
  return false;
}

export function formatReadableFirestoreError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  try {
    const parsed = JSON.parse(raw) as { error?: string; operationType?: string; path?: string };
    if (parsed && parsed.error) {
      if (parsed.error.includes('Missing or insufficient permissions')) {
        return `Firestore permission check rejected (${parsed.operationType || 'write'} on ${parsed.path || 'ledger'}). Verify you are signed in with Google.`;
      }
      return parsed.error;
    }
  } catch {
    // Plain message
  }
  return raw;
}

const VALID_REGISTERS = new Set<Transaction['register']>([
  'ticket_counter',
  'supermarket',
  'general',
  'bank_payment',
]);

const VALID_TYPES = new Set<TransactionType>([
  'receipt',
  'expense',
  'bank_withdrawal',
  'counter_collection',
  'transfer',
  'opening_balance',
  'shortage',
  'surplus',
  'reversal',
]);

const VALID_VAT_STATUS = new Set<VatStatus>(['included', 'excluded', 'no_vat', 'unknown']);
const VALID_ADVANCE_ACTIONS = new Set<'advance_given' | 'bill_against_advance' | 'advance_returned'>([
  'advance_given',
  'bill_against_advance',
  'advance_returned',
]);

function clampNumber(val: unknown, min: number, max: number, fallback = 0): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  const rounded = Math.round(num * 100) / 100;
  return Math.min(max, Math.max(min, rounded));
}

function normalizeDateStr(raw: unknown): string {
  const s = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (s) {
    const d = new Date(s);
    if (!Number.isNaN(d.getTime())) {
      return d.toISOString().split('T')[0];
    }
  }
  return new Date().toISOString().split('T')[0];
}

function sanitizeStr(val: unknown, maxLen: number, fallback = ''): string {
  const s = String(val ?? '').trim();
  if (!s) return fallback.slice(0, maxLen);
  return s.slice(0, maxLen);
}

function sanitizeJournalLines(
  rawLines: unknown,
  type: TransactionType,
  sourceAccount: string,
  targetAccount: string,
  amount: number
): JournalEntryLine[] {
  let candidates: JournalEntryLine[] = [];
  if (Array.isArray(rawLines) && rawLines.length > 0) {
    candidates = rawLines
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item) => ({
        debitAccount: sanitizeStr(item.debitAccount, 120, targetAccount),
        creditAccount: sanitizeStr(item.creditAccount, 120, sourceAccount),
        amount: clampNumber(item.amount, -100000000, 100000000, amount),
      }));
  }
  if (candidates.length === 0) {
    candidates = generateJournalEntries(type, sourceAccount, targetAccount, amount).map((line) => ({
      debitAccount: sanitizeStr(line.debitAccount, 120, targetAccount),
      creditAccount: sanitizeStr(line.creditAccount, 120, sourceAccount),
      amount: clampNumber(line.amount, -100000000, 100000000, amount),
    }));
  }
  if (candidates.length === 0) {
    candidates = [
      {
        debitAccount: sanitizeStr(targetAccount, 120, 'Cash'),
        creditAccount: sanitizeStr(sourceAccount, 120, 'Revenue'),
        amount,
      },
    ];
  }
  return candidates.slice(0, 10);
}

function sanitizeHistoryList(
  rawHistory: unknown
): { timestamp: string; action: string; changes: string }[] {
  if (!Array.isArray(rawHistory)) return [];
  return rawHistory
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      timestamp: sanitizeStr(item.timestamp, 64, new Date().toISOString()),
      action: sanitizeStr(item.action, 40, 'updated'),
      changes: sanitizeStr(item.changes, 300, 'Entry updated'),
    }))
    .slice(-30);
}

function timestampToIso(val: unknown): string | undefined {
  if (!val) return undefined;
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'object' && val !== null && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return undefined;
}

export function firestoreDocToTransaction(
  docId: string,
  data: Record<string, unknown>,
  hasPendingWrites = false
): Transaction {
  const register = VALID_REGISTERS.has(data.register as Transaction['register'])
    ? (data.register as Transaction['register'])
    : 'supermarket';
  const type = VALID_TYPES.has(data.type as TransactionType)
    ? (data.type as TransactionType)
    : 'expense';
  const vatStatus = VALID_VAT_STATUS.has(data.vatStatus as VatStatus)
    ? (data.vatStatus as VatStatus)
    : 'no_vat';

  const tx: Transaction = {
    id: String(data.id || docId),
    timestamp: String(data.timestamp || new Date().toISOString()),
    date: normalizeDateStr(data.date),
    register,
    type,
    sourceAccount: String(data.sourceAccount || 'Cash'),
    targetAccount: String(data.targetAccount || 'General'),
    amount: Number(data.amount) || 0,
    description: String(data.description || 'Cashbook Entry'),
    category: String(data.category || 'General'),
    vatStatus,
    vatPercentage: Number(data.vatPercentage) || 0,
    vatAmount: Number(data.vatAmount) || 0,
    totalPaid: Number(data.totalPaid ?? data.amount) || 0,
    status: data.status === 'reversed' ? 'reversed' : 'posted',
    journalEntries: Array.isArray(data.journalEntries)
      ? (data.journalEntries as JournalEntryLine[])
      : [],
    createdBy: String(data.createdBy || 'User'),
    updatedAt: timestampToIso(data.updatedAt),
    syncStatus: hasPendingWrites ? 'pending' : 'synced',
  };

  if (typeof data.supplierName === 'string' && data.supplierName) {
    tx.supplierName = data.supplierName;
  }
  if (typeof data.invoiceNumber === 'string' && data.invoiceNumber) {
    tx.invoiceNumber = data.invoiceNumber;
  }
  if (typeof data.referenceId === 'string' && data.referenceId) {
    tx.referenceId = data.referenceId;
  }
  if (typeof data.subCategory === 'string' && data.subCategory) {
    tx.subCategory = data.subCategory;
  }
  if (typeof data.staffName === 'string' && data.staffName) {
    tx.staffName = data.staffName;
  }
  if (
    typeof data.advanceAction === 'string' &&
    VALID_ADVANCE_ACTIONS.has(data.advanceAction as NonNullable<Transaction['advanceAction']>)
  ) {
    tx.advanceAction = data.advanceAction as Transaction['advanceAction'];
  }
  if (typeof data.advanceTransactionId === 'string' && data.advanceTransactionId) {
    tx.advanceTransactionId = data.advanceTransactionId;
  }
  if (typeof data.isDuplicate === 'boolean') {
    tx.isDuplicate = data.isDuplicate;
  }
  if (typeof data.originalTransactionId === 'string' && data.originalTransactionId) {
    tx.originalTransactionId = data.originalTransactionId;
  }
  if (Array.isArray(data.history)) {
    tx.history = sanitizeHistoryList(data.history);
  }

  return tx;
}

function buildCreateDocumentPayload(
  raw: Partial<Transaction>,
  uid: string,
  txId: string,
  forcePosted = false
): Record<string, unknown> {
  const register: Transaction['register'] = VALID_REGISTERS.has(
    raw.register as Transaction['register']
  )
    ? (raw.register as Transaction['register'])
    : 'supermarket';
  const type: TransactionType = VALID_TYPES.has(raw.type as TransactionType)
    ? (raw.type as TransactionType)
    : 'expense';
  const vatStatus: VatStatus = VALID_VAT_STATUS.has(raw.vatStatus as VatStatus)
    ? (raw.vatStatus as VatStatus)
    : 'no_vat';

  const sourceAccount = sanitizeStr(raw.sourceAccount, 120, 'Cash');
  const targetAccount = sanitizeStr(raw.targetAccount, 120, 'General');
  const amount = clampNumber(raw.amount, -100000000, 100000000, 0);
  const vatPercentage = clampNumber(raw.vatPercentage, 0, 100, 0);
  const vatAmount = clampNumber(raw.vatAmount, 0, 100000000, 0);
  const totalPaid = clampNumber(raw.totalPaid ?? amount, -100000000, 100000000, amount);
  const description = sanitizeStr(raw.description, 300, sanitizeStr(raw.category, 300, 'Cashbook Entry'));
  const category = sanitizeStr(raw.category, 120, 'General');
  const createdBy = sanitizeStr(
    raw.createdBy,
    120,
    auth.currentUser?.displayName || auth.currentUser?.email || 'User'
  );
  const journalEntries = sanitizeJournalLines(
    raw.journalEntries,
    type,
    sourceAccount,
    targetAccount,
    amount
  );

  const payload: Record<string, unknown> = {
    id: txId,
    ownerId: uid,
    timestamp: sanitizeStr(raw.timestamp, 64, new Date().toISOString()),
    date: normalizeDateStr(raw.date),
    register,
    type,
    sourceAccount,
    targetAccount,
    amount,
    description,
    category,
    vatStatus,
    vatPercentage,
    vatAmount,
    totalPaid,
    status: forcePosted ? 'posted' : raw.status === 'reversed' ? 'reversed' : 'posted',
    journalEntries,
    createdBy,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const supplierName = sanitizeStr(raw.supplierName, 120, '');
  if (supplierName) payload.supplierName = supplierName;

  const invoiceNumber = sanitizeStr(raw.invoiceNumber, 80, '');
  if (invoiceNumber) payload.invoiceNumber = invoiceNumber;

  const referenceId = sanitizeStr(raw.referenceId, 80, '');
  if (referenceId) payload.referenceId = referenceId;

  const subCategory = sanitizeStr(raw.subCategory, 120, '');
  if (subCategory) payload.subCategory = subCategory;

  const staffName = sanitizeStr(raw.staffName, 120, '');
  if (staffName) payload.staffName = staffName;

  if (raw.advanceAction && VALID_ADVANCE_ACTIONS.has(raw.advanceAction)) {
    payload.advanceAction = raw.advanceAction;
  }

  const advanceTransactionId = sanitizeStr(raw.advanceTransactionId, 128, '');
  if (advanceTransactionId) payload.advanceTransactionId = advanceTransactionId;

  if (typeof raw.isDuplicate === 'boolean') {
    payload.isDuplicate = raw.isDuplicate;
  }

  const originalTransactionId = sanitizeStr(raw.originalTransactionId, 128, '');
  if (originalTransactionId) {
    payload.originalTransactionId = originalTransactionId;
  }

  const history = sanitizeHistoryList(raw.history);
  if (history.length > 0) {
    payload.history = history;
  }

  return payload;
}

function buildUpdateDocumentPatch(
  existing: Transaction,
  patch: Partial<Transaction>,
  actionLabel = 'edited'
): Record<string, unknown> {
  const nextRegister = patch.register ?? existing.register;
  const register: Transaction['register'] = VALID_REGISTERS.has(nextRegister)
    ? nextRegister
    : existing.register;

  const nextType = patch.type ?? existing.type;
  const type: TransactionType = VALID_TYPES.has(nextType) ? nextType : existing.type;

  const nextVatStatus = patch.vatStatus ?? existing.vatStatus;
  const vatStatus: VatStatus = VALID_VAT_STATUS.has(nextVatStatus)
    ? nextVatStatus
    : existing.vatStatus;

  const sourceAccount = sanitizeStr(patch.sourceAccount ?? existing.sourceAccount, 120, 'Cash');
  const targetAccount = sanitizeStr(patch.targetAccount ?? existing.targetAccount, 120, 'General');
  const amount = clampNumber(patch.amount ?? existing.amount, -100000000, 100000000, 0);
  const vatPercentage = clampNumber(
    patch.vatPercentage ?? existing.vatPercentage,
    0,
    100,
    0
  );
  const vatAmount = clampNumber(patch.vatAmount ?? existing.vatAmount, 0, 100000000, 0);
  const totalPaid = clampNumber(
    patch.totalPaid ?? (patch.amount !== undefined ? amount : existing.totalPaid),
    -100000000,
    100000000,
    amount
  );
  const category = sanitizeStr(patch.category ?? existing.category, 120, 'General');
  const description = sanitizeStr(
    patch.description ?? existing.description,
    300,
    category || 'Cashbook Entry'
  );
  const date = normalizeDateStr(patch.date ?? existing.date);

  const journalEntries = sanitizeJournalLines(
    patch.journalEntries ?? generateJournalEntries(type, sourceAccount, targetAccount, amount),
    type,
    sourceAccount,
    targetAccount,
    amount
  );

  const existingHistory = sanitizeHistoryList(existing.history);
  const historyEntry = {
    timestamp: new Date().toISOString().slice(0, 64),
    action: sanitizeStr(actionLabel, 40, 'edited'),
    changes: sanitizeStr(
      `Amount AED ${amount.toFixed(2)} | ${description}`,
      300,
      'Transaction updated'
    ),
  };
  const nextHistory = [...existingHistory, historyEntry].slice(-30);

  const updateData: Record<string, unknown> = {
    date,
    register,
    type,
    sourceAccount,
    targetAccount,
    amount,
    description,
    category,
    vatStatus,
    vatPercentage,
    vatAmount,
    totalPaid,
    journalEntries,
    history: nextHistory,
    updatedAt: serverTimestamp(),
  };

  if ('supplierName' in patch) {
    const val = sanitizeStr(patch.supplierName, 120, '');
    if (val) {
      updateData.supplierName = val;
    } else if (existing.supplierName) {
      updateData.supplierName = deleteField();
    }
  }

  if ('invoiceNumber' in patch) {
    const val = sanitizeStr(patch.invoiceNumber, 80, '');
    if (val) {
      updateData.invoiceNumber = val;
    } else if (existing.invoiceNumber) {
      updateData.invoiceNumber = deleteField();
    }
  }

  if ('referenceId' in patch) {
    const val = sanitizeStr(patch.referenceId, 80, '');
    if (val) {
      updateData.referenceId = val;
    } else if (existing.referenceId) {
      updateData.referenceId = deleteField();
    }
  }

  if ('subCategory' in patch) {
    const val = sanitizeStr(patch.subCategory, 120, '');
    if (val) {
      updateData.subCategory = val;
    } else if (existing.subCategory) {
      updateData.subCategory = deleteField();
    }
  }

  if ('staffName' in patch) {
    const val = sanitizeStr(patch.staffName, 120, '');
    if (val) {
      updateData.staffName = val;
    } else if (existing.staffName) {
      updateData.staffName = deleteField();
    }
  }

  if ('advanceAction' in patch) {
    if (patch.advanceAction && VALID_ADVANCE_ACTIONS.has(patch.advanceAction)) {
      updateData.advanceAction = patch.advanceAction;
    } else if (existing.advanceAction) {
      updateData.advanceAction = deleteField();
    }
  }

  if ('advanceTransactionId' in patch) {
    const val = sanitizeStr(patch.advanceTransactionId, 128, '');
    if (val) {
      updateData.advanceTransactionId = val;
    } else if (existing.advanceTransactionId) {
      updateData.advanceTransactionId = deleteField();
    }
  }

  return updateData;
}

async function waitForServerConfirmation(): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Internet connection is offline.');
  }
  let timerId: number | undefined;
  try {
    await Promise.race([
      waitForPendingWrites(db),
      new Promise<never>((_resolve, reject) => {
        timerId = window.setTimeout(() => {
          reject(new Error('Network request timed out waiting for Firestore confirmation.'));
        }, PENDING_WRITES_WAIT_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timerId !== undefined) {
      window.clearTimeout(timerId);
    }
  }
}

export async function signInWithGoogle(): Promise<CloudUserInfo> {
  const credential = await signInWithPopup(auth, googleProvider);
  const u = credential.user;
  return {
    uid: u.uid,
    email: u.email,
    displayName: u.displayName,
    photoURL: u.photoURL,
    emailVerified: u.emailVerified,
  };
}

export async function signOutFromGoogle(): Promise<void> {
  await signOut(auth);
}

export async function ensureUserAccountDoc(
  uid: string
): Promise<{ seededDefaultLedger: boolean }> {
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const data = snap.data();
      return { seededDefaultLedger: Boolean(data?.seededDefaultLedger) };
    }
    await setDoc(ref, {
      uid,
      seededDefaultLedger: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await waitForServerConfirmation();
    return { seededDefaultLedger: false };
  } catch (error) {
    if (isConnectivityOrTransientError(error)) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribeToUserTransactions(
  uid: string,
  onData: (
    transactions: Transaction[],
    meta: { fromCache: boolean; hasPendingWrites: boolean }
  ) => void,
  onError: (err: unknown) => void
): () => void {
  const colPath = `users/${uid}/transactions`;
  const q = query(
    collection(db, 'users', uid, 'transactions'),
    where('ownerId', '==', uid),
    limit(2500)
  );

  return onSnapshot(
    q,
    { includeMetadataChanges: true },
    (snapshot) => {
      const txs = snapshot.docs.map((docSnap) =>
        firestoreDocToTransaction(
          docSnap.id,
          docSnap.data() as Record<string, unknown>,
          docSnap.metadata.hasPendingWrites
        )
      );
      txs.sort((a, b) => {
        const d = String(b.date || '').localeCompare(String(a.date || ''));
        if (d !== 0) return d;
        return String(b.timestamp || '').localeCompare(String(a.timestamp || ''));
      });
      onData(txs, {
        fromCache: snapshot.metadata.fromCache,
        hasPendingWrites: snapshot.metadata.hasPendingWrites,
      });
    },
    (error) => {
      if (isConnectivityOrTransientError(error)) {
        onError(error);
        return;
      }
      try {
        handleFirestoreError(error, OperationType.LIST, colPath);
      } catch (wrapped) {
        onError(wrapped);
      }
    }
  );
}

export async function fetchAllUserTransactions(uid: string): Promise<Transaction[]> {
  const colPath = `users/${uid}/transactions`;
  try {
    const q = query(
      collection(db, 'users', uid, 'transactions'),
      where('ownerId', '==', uid),
      limit(2500)
    );
    const snapshot = await getDocs(q);
    const txs = snapshot.docs.map((docSnap) =>
      firestoreDocToTransaction(
        docSnap.id,
        docSnap.data() as Record<string, unknown>,
        docSnap.metadata.hasPendingWrites
      )
    );
    txs.sort((a, b) => {
      const d = String(b.date || '').localeCompare(String(a.date || ''));
      if (d !== 0) return d;
      return String(b.timestamp || '').localeCompare(String(a.timestamp || ''));
    });
    return txs;
  } catch (error) {
    if (isConnectivityOrTransientError(error)) {
      throw error;
    }
    handleFirestoreError(error, OperationType.LIST, colPath);
  }
}

export async function createTransactionInFirestore(
  uid: string,
  payload: Partial<Transaction>,
  clientRequestId?: string
): Promise<Transaction> {
  await ensureUserAccountDoc(uid);
  const txId = sanitizeFirestoreId(payload.id || clientRequestId || createClientRequestId('tx'));
  const path = `users/${uid}/transactions/${txId}`;
  const docRef = doc(db, 'users', uid, 'transactions', txId);

  try {
    const existingSnap = await getDoc(docRef);
    if (existingSnap.exists()) {
      return firestoreDocToTransaction(
        existingSnap.id,
        existingSnap.data() as Record<string, unknown>,
        false
      );
    }

    const wantsReversed = payload.status === 'reversed';
    const createDoc = buildCreateDocumentPayload(payload, uid, txId, true);
    await setDoc(docRef, createDoc);

    if (wantsReversed) {
      await updateDoc(docRef, {
        status: 'reversed',
        history: sanitizeHistoryList([
          ...(Array.isArray(payload.history) ? payload.history : []),
          {
            timestamp: new Date().toISOString(),
            action: 'reversed',
            changes: 'Reversed before sync completion',
          },
        ]),
        updatedAt: serverTimestamp(),
      });
    }

    await waitForServerConfirmation();
    const savedTx = firestoreDocToTransaction(txId, {
      ...createDoc,
      status: wantsReversed ? 'reversed' : 'posted',
    });
    await syncStaffExpenseAdvanceForTx(uid, savedTx);
    return savedTx;
  } catch (error) {
    if (isConnectivityOrTransientError(error)) {
      throw error;
    }
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateTransactionInFirestore(
  uid: string,
  id: string,
  patch: Partial<Transaction>
): Promise<Transaction> {
  await ensureUserAccountDoc(uid);
  const txId = sanitizeFirestoreId(id);
  const path = `users/${uid}/transactions/${txId}`;
  const docRef = doc(db, 'users', uid, 'transactions', txId);

  try {
    const snap = await getDoc(docRef);
    if (!snap.exists()) {
      throw new ConflictError({
        error: 'This entry was deleted on another browser or device.',
        code: 'ENTRY_DELETED',
        deletedId: txId,
        serverTransaction: null,
      });
    }

    const existing = firestoreDocToTransaction(
      snap.id,
      snap.data() as Record<string, unknown>,
      false
    );
    if (existing.status === 'reversed') {
      throw new ConflictError({
        error: 'This entry was already reversed and is locked for audit safety.',
        code: 'VERSION_CONFLICT',
        serverTransaction: existing,
      });
    }

    const updatePatch = buildUpdateDocumentPatch(existing, patch, 'edited');
    await updateDoc(docRef, updatePatch);
    await waitForServerConfirmation();
    const mergedTx: Transaction = {
      ...existing,
      ...patch,
      updatedAt: new Date().toISOString(),
      syncStatus: 'synced',
    };
    await syncStaffExpenseAdvanceForTx(uid, existing);
    await syncStaffExpenseAdvanceForTx(uid, mergedTx);
    return mergedTx;
  } catch (error) {
    if (error instanceof ConflictError || isConnectivityOrTransientError(error)) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function reverseTransactionInFirestore(
  uid: string,
  id: string
): Promise<Transaction> {
  await ensureUserAccountDoc(uid);
  const txId = sanitizeFirestoreId(id);
  const path = `users/${uid}/transactions/${txId}`;
  const docRef = doc(db, 'users', uid, 'transactions', txId);

  try {
    const snap = await getDoc(docRef);
    if (!snap.exists()) {
      throw new ConflictError({
        error: 'This entry was deleted on another device before your reversal.',
        code: 'ENTRY_DELETED',
        deletedId: txId,
        serverTransaction: null,
      });
    }

    const existing = firestoreDocToTransaction(
      snap.id,
      snap.data() as Record<string, unknown>,
      false
    );
    if (existing.status === 'reversed') {
      return existing;
    }

    const nextHistory = [
      ...sanitizeHistoryList(existing.history),
      {
        timestamp: new Date().toISOString().slice(0, 64),
        action: 'reversed',
        changes: sanitizeStr(
          `Marked reversed (AED ${existing.amount.toFixed(2)})`,
          300,
          'Reversed'
        ),
      },
    ].slice(-30);

    await updateDoc(docRef, {
      status: 'reversed',
      history: nextHistory,
      updatedAt: serverTimestamp(),
    });
    await waitForServerConfirmation();

    const reversedTx: Transaction = {
      ...existing,
      status: 'reversed',
      history: nextHistory,
      updatedAt: new Date().toISOString(),
      syncStatus: 'synced',
    };
    await syncStaffExpenseAdvanceForTx(uid, existing);
    return reversedTx;
  } catch (error) {
    if (error instanceof ConflictError || isConnectivityOrTransientError(error)) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteTransactionInFirestore(uid: string, id: string): Promise<void> {
  await ensureUserAccountDoc(uid);
  const txId = sanitizeFirestoreId(id);
  const path = `users/${uid}/transactions/${txId}`;
  const docRef = doc(db, 'users', uid, 'transactions', txId);

  try {
    const snap = await getDoc(docRef);
    if (!snap.exists()) {
      return;
    }
    const existing = firestoreDocToTransaction(
      snap.id,
      snap.data() as Record<string, unknown>,
      false
    );
    await deleteDoc(docRef);
    await waitForServerConfirmation();
    await syncStaffExpenseAdvanceForTx(uid, existing);
  } catch (error) {
    if (isConnectivityOrTransientError(error)) {
      throw error;
    }
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function batchCreateTransactionsInFirestore(
  uid: string,
  items: Partial<Transaction>[],
  options: { markSeededFlag?: boolean } = {}
): Promise<number> {
  const { seededDefaultLedger } = await ensureUserAccountDoc(uid);
  const existingRows = await fetchAllUserTransactions(uid);
  const existingIds = new Set(existingRows.map((t) => t.id));

  const toCreate: { txId: string; docData: Record<string, unknown>; reverseAfter: boolean }[] = [];
  const seenInBatch = new Set<string>();

  for (let i = 0; i < items.length; i += 1) {
    const raw = items[i];
    const txId = sanitizeFirestoreId(raw.id || createClientRequestId(`tx_${i}`));
    if (existingIds.has(txId) || seenInBatch.has(txId)) continue;
    seenInBatch.add(txId);
    const wantsReversed = raw.status === 'reversed';
    const docData = buildCreateDocumentPayload(raw, uid, txId, true);
    toCreate.push({ txId, docData, reverseAfter: wantsReversed });
  }

  for (let i = 0; i < toCreate.length; i += WRITE_BATCH_CHUNK_SIZE) {
    const chunk = toCreate.slice(i, i + WRITE_BATCH_CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const item of chunk) {
      const ref = doc(db, 'users', uid, 'transactions', item.txId);
      batch.set(ref, item.docData);
    }
    try {
      await batch.commit();
    } catch (error) {
      if (isConnectivityOrTransientError(error)) throw error;
      handleFirestoreError(error, OperationType.WRITE, `users/${uid}/transactions`);
    }
  }

  const toReverse = toCreate.filter((item) => item.reverseAfter);
  for (let i = 0; i < toReverse.length; i += WRITE_BATCH_CHUNK_SIZE) {
    const chunk = toReverse.slice(i, i + WRITE_BATCH_CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const item of chunk) {
      const ref = doc(db, 'users', uid, 'transactions', item.txId);
      batch.update(ref, {
        status: 'reversed',
        updatedAt: serverTimestamp(),
      });
    }
    try {
      await batch.commit();
    } catch (error) {
      if (isConnectivityOrTransientError(error)) throw error;
      handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/transactions`);
    }
  }

  if (options.markSeededFlag && !seededDefaultLedger) {
    const userRef = doc(db, 'users', uid);
    try {
      await updateDoc(userRef, {
        seededDefaultLedger: true,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      if (!isConnectivityOrTransientError(error)) {
        handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
      }
    }
  }

  if (toCreate.length > 0 || options.markSeededFlag) {
    await waitForServerConfirmation();
  }

  return toCreate.length;
}

export async function clearRegisterInFirestore(
  uid: string,
  targetRegister: 'ticket_counter' | 'supermarket' | 'all'
): Promise<number> {
  await ensureUserAccountDoc(uid);
  const allRows = await fetchAllUserTransactions(uid);
  const targets =
    targetRegister === 'all'
      ? allRows
      : allRows.filter((tx) => tx.register === targetRegister);

  for (let i = 0; i < targets.length; i += WRITE_BATCH_CHUNK_SIZE) {
    const chunk = targets.slice(i, i + WRITE_BATCH_CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const tx of chunk) {
      batch.delete(doc(db, 'users', uid, 'transactions', sanitizeFirestoreId(tx.id)));
    }
    try {
      await batch.commit();
    } catch (error) {
      if (isConnectivityOrTransientError(error)) throw error;
      handleFirestoreError(error, OperationType.DELETE, `users/${uid}/transactions`);
    }
  }

  if (targets.length > 0) {
    await waitForServerConfirmation();
  }
  return targets.length;
}

export async function applyReconciliationInFirestore(
  uid: string,
  payload: {
    toAdd: Partial<Transaction>[];
    toUpdate: { id: string; updatedData: Partial<Transaction> }[];
    toDeleteIds: string[];
  },
  actionLabel = 'excel_reconcile'
): Promise<void> {
  await ensureUserAccountDoc(uid);
  const existingRows = await fetchAllUserTransactions(uid);
  const existingMap = new Map(existingRows.map((tx) => [tx.id, tx]));

  type BatchOp =
    | { kind: 'set'; id: string; data: Record<string, unknown> }
    | { kind: 'update'; id: string; data: Record<string, unknown> }
    | { kind: 'delete'; id: string };

  const ops: BatchOp[] = [];

  for (let i = 0; i < payload.toAdd.length; i += 1) {
    const raw = payload.toAdd[i];
    const txId = sanitizeFirestoreId(raw.id || createClientRequestId(`rec_add_${i}`));
    if (!existingMap.has(txId)) {
      ops.push({
        kind: 'set',
        id: txId,
        data: buildCreateDocumentPayload(raw, uid, txId, true),
      });
    }
  }

  for (const upd of payload.toUpdate) {
    const txId = sanitizeFirestoreId(upd.id);
    const current = existingMap.get(txId);
    if (!current || current.status === 'reversed') continue;
    ops.push({
      kind: 'update',
      id: txId,
      data: buildUpdateDocumentPatch(current, upd.updatedData, actionLabel),
    });
  }

  for (const delId of payload.toDeleteIds) {
    const txId = sanitizeFirestoreId(delId);
    if (existingMap.has(txId)) {
      ops.push({ kind: 'delete', id: txId });
    }
  }

  for (let i = 0; i < ops.length; i += WRITE_BATCH_CHUNK_SIZE) {
    const chunk = ops.slice(i, i + WRITE_BATCH_CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const op of chunk) {
      const ref = doc(db, 'users', uid, 'transactions', op.id);
      if (op.kind === 'set') batch.set(ref, op.data);
      else if (op.kind === 'update') batch.update(ref, op.data);
      else batch.delete(ref);
    }
    try {
      await batch.commit();
    } catch (error) {
      if (isConnectivityOrTransientError(error)) throw error;
      handleFirestoreError(error, OperationType.WRITE, `users/${uid}/transactions`);
    }
  }

  if (ops.length > 0) {
    await waitForServerConfirmation();
  }
}

function buildTxSignature(tx: Partial<Transaction>): string {
  const amt = Math.round((Number(tx.amount) || 0) * 100);
  const desc = String(tx.description || '').trim().toLowerCase();
  const date = normalizeDateStr(tx.date);
  const reg = String(tx.register || 'supermarket');
  const type = String(tx.type || 'expense');
  return `${date}|${reg}|${type}|${amt}|${desc}`;
}

export async function importLegacyTransactionsToFirestore(
  uid: string,
  legacyTransactions: Partial<Transaction>[]
): Promise<LegacyImportResult> {
  await ensureUserAccountDoc(uid);
  const existingRows = await fetchAllUserTransactions(uid);
  const existingIds = new Set(existingRows.map((t) => t.id));
  const existingRefs = new Set(
    existingRows.map((t) => t.referenceId).filter((r): r is string => Boolean(r))
  );
  const existingSigs = new Set(existingRows.map((t) => buildTxSignature(t)));

  const uniqueToInsert: Partial<Transaction>[] = [];
  let skippedDuplicateCount = 0;

  for (let i = 0; i < legacyTransactions.length; i += 1) {
    const raw = legacyTransactions[i];
    const txId = sanitizeFirestoreId(raw.id || `legacy_${i}_${Date.now()}`);
    const refId = raw.referenceId ? String(raw.referenceId).trim() : '';
    const sig = buildTxSignature(raw);

    if (
      existingIds.has(txId) ||
      (refId && existingRefs.has(refId)) ||
      existingSigs.has(sig)
    ) {
      skippedDuplicateCount += 1;
      continue;
    }

    existingIds.add(txId);
    if (refId) existingRefs.add(refId);
    existingSigs.add(sig);
    uniqueToInsert.push({ ...raw, id: txId });
  }

  const insertedCount = await batchCreateTransactionsInFirestore(uid, uniqueToInsert);
  const updatedRows = await fetchAllUserTransactions(uid);
  const balances = calculateBalances(updatedRows);

  return {
    insertedCount,
    skippedDuplicateCount,
    totalSubmittedCount: legacyTransactions.length,
    dbTotalCount: updatedRows.length,
    verifiedNetReceiptsAed: balances.totalCounterCollections,
    verifiedNetPaymentsAed: balances.totalExpenses + balances.bankPaymentsTotal,
    verifiedCombinedCashAed: balances.combinedCash,
    alreadyCompletedEarlier: insertedCount === 0 && skippedDuplicateCount > 0,
  };
}

// ==========================================
// Staff Directory (/users/{userId}/staff)
// ==========================================

export function subscribeToUserStaff(
  uid: string,
  onData: (staff: StaffMember[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const path = `users/${uid}/staff`;
  const staffCol = collection(db, 'users', uid, 'staff');
  const q = query(staffCol, where('ownerId', '==', uid), limit(250));

  return onSnapshot(
    q,
    (snap) => {
      const rows: StaffMember[] = snap.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          id: sanitizeFirestoreId(String(data.id || d.id), 'staff'),
          name: sanitizeStr(data.name, 120, 'Staff Member'),
          designation: String(data.designation || '').trim().slice(0, 80),
          monthlySalary: Math.min(1000000, Math.max(0, Number(data.monthlySalary) || 0)),
          active: data.active !== false,
        };
      });
      rows.sort((a, b) => a.id.localeCompare(b.id));
      onData(rows);
    },
    (error) => {
      if (onError) onError(error);
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch {
        // Logged via handleFirestoreError
      }
    }
  );
}

export async function saveStaffMemberToFirestore(
  uid: string,
  member: StaffMember
): Promise<StaffMember> {
  const safeId = sanitizeFirestoreId(member.id || createClientRequestId('staff'), 'staff');
  const path = `users/${uid}/staff/${safeId}`;
  const docRef = doc(db, 'users', uid, 'staff', safeId);

  const safeMember: StaffMember = {
    id: safeId,
    name: sanitizeStr(member.name, 120, 'Staff Member'),
    designation: (String(member.designation || '').trim()).slice(0, 80),
    monthlySalary: Math.min(1000000, Math.max(0, Math.round((Number(member.monthlySalary) || 0) * 100) / 100)),
    active: member.active !== false,
  };

  try {
    const snap = await getDoc(docRef);
    if (snap.exists()) {
      await updateDoc(docRef, {
        name: safeMember.name,
        designation: safeMember.designation,
        monthlySalary: safeMember.monthlySalary,
        active: safeMember.active,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(docRef, {
        id: safeId,
        ownerId: uid,
        name: safeMember.name,
        designation: safeMember.designation,
        monthlySalary: safeMember.monthlySalary,
        active: safeMember.active,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return safeMember;
  } catch (error) {
    handleFirestoreError(error, snapSafeOp(member.id), path);
  }
}

function snapSafeOp(id?: string): OperationType {
  return id ? OperationType.WRITE : OperationType.CREATE;
}

export async function deleteStaffMemberFromFirestore(
  uid: string,
  staffId: string
): Promise<void> {
  const safeId = sanitizeFirestoreId(staffId, 'staff');
  const path = `users/${uid}/staff/${safeId}`;
  const docRef = doc(db, 'users', uid, 'staff', safeId);
  try {
    await deleteDoc(docRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ==========================================
// Chart of Accounts (/users/{userId}/accounts)
// ==========================================

const VALID_ACCOUNT_TYPES = new Set<Account['type']>([
  'asset',
  'liability',
  'equity',
  'revenue',
  'expense',
]);

export function subscribeToUserAccounts(
  uid: string,
  onData: (accounts: Account[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const path = `users/${uid}/accounts`;
  const colRef = collection(db, 'users', uid, 'accounts');
  const q = query(colRef, where('ownerId', '==', uid), limit(300));

  return onSnapshot(
    q,
    (snap) => {
      const rows: Account[] = snap.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        const rawType = String(data.type || 'expense') as Account['type'];
        return {
          id: sanitizeFirestoreId(String(data.id || d.id), 'acc'),
          name: sanitizeStr(data.name, 120, 'Account'),
          type: VALID_ACCOUNT_TYPES.has(rawType) ? rawType : 'expense',
          register: String(data.register || '').trim().slice(0, 40),
          active: data.active !== false,
        };
      });
      rows.sort((a, b) => a.name.localeCompare(b.name));
      onData(rows);
    },
    (error) => {
      if (onError) onError(error);
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch {
        // Logged via handleFirestoreError
      }
    }
  );
}

export async function saveAccountToFirestore(
  uid: string,
  account: Account
): Promise<Account> {
  const safeId = sanitizeFirestoreId(account.id || createClientRequestId('acc'), 'acc');
  const path = `users/${uid}/accounts/${safeId}`;
  const docRef = doc(db, 'users', uid, 'accounts', safeId);

  const safeType: Account['type'] = VALID_ACCOUNT_TYPES.has(account.type)
    ? account.type
    : 'expense';

  const safeAccount: Account = {
    id: safeId,
    name: sanitizeStr(account.name, 120, 'Account'),
    type: safeType,
    register: String(account.register || '').trim().slice(0, 40),
    active: account.active !== false,
  };

  try {
    const snap = await getDoc(docRef);
    if (snap.exists()) {
      await updateDoc(docRef, {
        name: safeAccount.name,
        type: safeAccount.type,
        register: safeAccount.register,
        active: safeAccount.active,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(docRef, {
        id: safeId,
        ownerId: uid,
        name: safeAccount.name,
        type: safeAccount.type,
        register: safeAccount.register,
        active: safeAccount.active,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return safeAccount;
  } catch (error) {
    handleFirestoreError(error, snapSafeOp(account.id), path);
  }
}

export async function deleteAccountFromFirestore(
  uid: string,
  accountId: string
): Promise<void> {
  const safeId = sanitizeFirestoreId(accountId, 'acc');
  const path = `users/${uid}/accounts/${safeId}`;
  const docRef = doc(db, 'users', uid, 'accounts', safeId);
  try {
    await deleteDoc(docRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ==========================================
// Counter Sales (/users/{userId}/counterSales)
// ==========================================

function sanitizeDateStr(val: unknown): string {
  const s = String(val || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return new Date().toISOString().split('T')[0];
}

export function subscribeToUserCounterSales(
  uid: string,
  onData: (records: CounterSaleRecord[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const path = `users/${uid}/counterSales`;
  const colRef = collection(db, 'users', uid, 'counterSales');
  const q = query(colRef, where('ownerId', '==', uid), limit(500));

  return onSnapshot(
    q,
    (snap) => {
      const rows: CounterSaleRecord[] = snap.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        const rawCounter = String(data.counter || '') as CounterSaleRecord['counter'];
        const hasSingleCounter =
          rawCounter === 'supermarket' ||
          rawCounter === 'photo' ||
          rawCounter === 'cafe' ||
          rawCounter === 'juice' ||
          rawCounter === 'popCorn' ||
          rawCounter === 'iceCream' ||
          rawCounter === 'necklace' ||
          rawCounter === 'sandArt';

        if (hasSingleCounter && rawCounter) {
          const savedRate =
            data.staffCommissionRate === undefined ? undefined : Number(data.staffCommissionRate);
          const savedAmt = Number(data.staffCommission) || 0;
          const single = computeSingleCounterEntry({
            counter: rawCounter,
            cashSale: Number(data.cashSale) || 0,
            cardSale: Number(data.cardSale) || 0,
            entryFee: Number(data.entryFee) || 0,
            dailyWages: Number(data.dailyWages) || 0,
            guideCommission: Number(data.guideCommission) || 0,
            staffCommissionMode:
              savedRate !== undefined && savedRate <= 0
                ? savedAmt > 0
                  ? 'amount'
                  : 'none'
                : undefined,
            staffCommissionRate: savedRate,
            staffCommissionAmount: savedAmt,
            emergencyFund: Number(data.emergencyFund) || 0,
            pettyCashTicketToSupermarket: Number(data.pettyCashTicketToSupermarket) || 0,
          });
          const hasManualOpening =
            rawCounter === 'supermarket' &&
            typeof data.openingCarryForward === 'number' &&
            Number.isFinite(data.openingCarryForward);
          return {
            id: sanitizeFirestoreId(String(data.id || d.id), 'cs'),
            date: sanitizeDateStr(data.date),
            ...single,
            ...(hasManualOpening
              ? { openingCarryForward: clampNumber(data.openingCarryForward, -100000000, 100000000, 0) }
              : {}),
            notes: String(data.notes || '').trim().slice(0, 300),
          };
        }

        const computed = computeCounterSaleTotals({
          supermarket: Number(data.supermarket) || 0,
          photo: Number(data.photo) || 0,
          cafe: Number(data.cafe) || 0,
          juice: Number(data.juice) || 0,
          popCorn: Number(data.popCorn) || 0,
          iceCream: Number(data.iceCream) || 0,
          necklace: Number(data.necklace) || 0,
          sandArt: Number(data.sandArt) || 0,
          guideCommission: Number(data.guideCommission) || 0,
          staffCommissionRate:
            data.staffCommissionRate === undefined ? 0 : Number(data.staffCommissionRate),
          staffCommissionAmount: Number(data.staffCommission) || 0,
          emergencyFund: Number(data.emergencyFund) || 0,
          pettyCashTicketToSupermarket: Number(data.pettyCashTicketToSupermarket) || 0,
        });
        return {
          id: sanitizeFirestoreId(String(data.id || d.id), 'cs'),
          date: sanitizeDateStr(data.date),
          ...computed,
          notes: String(data.notes || '').trim().slice(0, 300),
        };
      });
      rows.sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
      onData(rows);
    },
    (error) => {
      if (onError) onError(error);
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch {
        // Logged via handleFirestoreError
      }
    }
  );
}

export async function saveCounterSaleToFirestore(
  uid: string,
  record: CounterSaleRecord
): Promise<CounterSaleRecord> {
  const safeId = sanitizeFirestoreId(record.id || createClientRequestId('cs'), 'cs');
  const path = `users/${uid}/counterSales/${safeId}`;
  const docRef = doc(db, 'users', uid, 'counterSales', safeId);

  const safeRecord: CounterSaleRecord = record.counter
    ? {
        id: safeId,
        date: sanitizeDateStr(record.date),
        ...computeSingleCounterEntry({
          counter: record.counter,
          cashSale: Number(record.cashSale) || 0,
          cardSale: Number(record.cardSale) || 0,
          entryFee: Number(record.entryFee) || 0,
          dailyWages: Number(record.dailyWages) || 0,
          guideCommission: record.guideCommission,
          staffCommissionMode:
            record.staffCommissionRate <= 0
              ? record.staffCommission > 0
                ? 'amount'
                : 'none'
              : 'percent',
          staffCommissionRate: record.staffCommissionRate,
          staffCommissionAmount: record.staffCommission,
          emergencyFund: record.emergencyFund,
          pettyCashTicketToSupermarket: record.pettyCashTicketToSupermarket,
        }),
        notes: String(record.notes || '').trim().slice(0, 300),
      }
    : {
        id: safeId,
        date: sanitizeDateStr(record.date),
        ...computeCounterSaleTotals({
          supermarket: record.supermarket,
          photo: record.photo,
          cafe: record.cafe,
          juice: record.juice,
          popCorn: record.popCorn,
          iceCream: record.iceCream,
          necklace: record.necklace,
          sandArt: record.sandArt,
          guideCommission: record.guideCommission,
          staffCommissionRate: record.staffCommissionRate,
          staffCommissionAmount: record.staffCommission,
          emergencyFund: record.emergencyFund,
          pettyCashTicketToSupermarket: record.pettyCashTicketToSupermarket,
        }),
        notes: String(record.notes || '').trim().slice(0, 300),
      };

  const hasManualOpening =
    safeRecord.counter === 'supermarket' &&
    typeof record.openingCarryForward === 'number' &&
    Number.isFinite(record.openingCarryForward);
  const safeOpeningCarryForward = hasManualOpening
    ? clampNumber(record.openingCarryForward, -100000000, 100000000, 0)
    : undefined;
  if (safeOpeningCarryForward !== undefined) {
    safeRecord.openingCarryForward = safeOpeningCarryForward;
  }

  const singleFields = safeRecord.counter
    ? {
        counter: safeRecord.counter,
        cashSale: safeRecord.cashSale ?? 0,
        cardSale: safeRecord.cardSale ?? 0,
        entryFee: safeRecord.entryFee ?? 0,
        dailyWages: safeRecord.dailyWages ?? 0,
      }
    : {};

  if (safeRecord.counter) {
    try {
      const dupQuery = query(
        collection(db, 'users', uid, 'counterSales'),
        where('ownerId', '==', uid),
        where('date', '==', safeRecord.date),
        limit(50)
      );
      const existingSameDate = await getDocs(dupQuery);
      const duplicateDoc = existingSameDate.docs.find((d) => {
        if (d.id === safeId) return false;
        const dData = d.data() as Record<string, unknown>;
        if (dData.counter) return dData.counter === safeRecord.counter;
        return (Number(dData[safeRecord.counter!]) || 0) > 0;
      });
      if (duplicateDoc) {
        throw new Error(
          `${getCounterLabel(safeRecord.counter)} already has an entry for ${safeRecord.date}. Edit the existing entry instead of creating a duplicate.`
        );
      }
    } catch (dupErr) {
      if (dupErr instanceof Error && dupErr.message.includes('already has an entry')) {
        throw dupErr;
      }
      // Allow offline/cache fallback if query is temporarily unavailable
    }
  }

  try {
    const snap = await getDoc(docRef);
    if (snap.exists()) {
      const openingPatch =
        safeOpeningCarryForward !== undefined
          ? { openingCarryForward: safeOpeningCarryForward }
          : 'openingCarryForward' in (snap.data() || {})
            ? { openingCarryForward: deleteField() }
            : {};
      await updateDoc(docRef, {
        date: safeRecord.date,
        ...singleFields,
        ...openingPatch,
        supermarket: safeRecord.supermarket,
        photo: safeRecord.photo,
        cafe: safeRecord.cafe,
        juice: safeRecord.juice,
        popCorn: safeRecord.popCorn,
        iceCream: safeRecord.iceCream,
        necklace: safeRecord.necklace ?? 0,
        sandArt: safeRecord.sandArt ?? 0,
        grossTotal: safeRecord.grossTotal,
        guideCommission: safeRecord.guideCommission,
        staffCommissionRate: safeRecord.staffCommissionRate,
        staffCommission: safeRecord.staffCommission,
        emergencyFund: safeRecord.emergencyFund,
        pettyCashTicketToSupermarket: safeRecord.pettyCashTicketToSupermarket,
        netCounterSales: safeRecord.netCounterSales,
        cashHandoverTotal: safeRecord.cashHandoverTotal,
        notes: safeRecord.notes,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(docRef, {
        id: safeId,
        ownerId: uid,
        date: safeRecord.date,
        ...singleFields,
        ...(safeOpeningCarryForward !== undefined
          ? { openingCarryForward: safeOpeningCarryForward }
          : {}),
        supermarket: safeRecord.supermarket,
        photo: safeRecord.photo,
        cafe: safeRecord.cafe,
        juice: safeRecord.juice,
        popCorn: safeRecord.popCorn,
        iceCream: safeRecord.iceCream,
        necklace: safeRecord.necklace ?? 0,
        sandArt: safeRecord.sandArt ?? 0,
        grossTotal: safeRecord.grossTotal,
        guideCommission: safeRecord.guideCommission,
        staffCommissionRate: safeRecord.staffCommissionRate,
        staffCommission: safeRecord.staffCommission,
        emergencyFund: safeRecord.emergencyFund,
        pettyCashTicketToSupermarket: safeRecord.pettyCashTicketToSupermarket,
        netCounterSales: safeRecord.netCounterSales,
        cashHandoverTotal: safeRecord.cashHandoverTotal,
        notes: safeRecord.notes,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return safeRecord;
  } catch (error) {
    handleFirestoreError(error, snapSafeOp(record.id), path);
  }
}

export async function deleteCounterSaleFromFirestore(
  uid: string,
  recordId: string
): Promise<void> {
  const safeId = sanitizeFirestoreId(recordId, 'cs');
  const path = `users/${uid}/counterSales/${safeId}`;
  const docRef = doc(db, 'users', uid, 'counterSales', safeId);
  try {
    await deleteDoc(docRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ==========================================
// Staff Expense Advances (/users/{userId}/staffExpenseAdvances)
// Operational Asset / Receivable — isolated from Payroll/Salary
// ==========================================

const VALID_ADVANCE_STATUS = new Set<StaffExpenseAdvanceRecord['status']>([
  'open',
  'partially_settled',
  'settled',
]);

export function subscribeToUserStaffExpenseAdvances(
  uid: string,
  onData: (records: StaffExpenseAdvanceRecord[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const path = `users/${uid}/staffExpenseAdvances`;
  const colRef = collection(db, 'users', uid, 'staffExpenseAdvances');
  const q = query(colRef, where('ownerId', '==', uid), limit(1000));

  return onSnapshot(
    q,
    (snap) => {
      const rows: StaffExpenseAdvanceRecord[] = snap.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        const rawReg = String(data.register || 'ticket_counter') as Transaction['register'];
        const rawStatus = String(data.status || 'open') as StaffExpenseAdvanceRecord['status'];
        return {
          id: sanitizeFirestoreId(String(data.id || d.id), 'adv'),
          date: sanitizeDateStr(data.date),
          staffName: sanitizeStr(data.staffName, 120, 'Unassigned Staff'),
          register: VALID_REGISTERS.has(rawReg) ? rawReg : 'ticket_counter',
          sourceAccount: sanitizeStr(data.sourceAccount, 120, 'Ticket Counter Cash'),
          amount: clampNumber(data.amount, 0, 100000000, 0),
          settledBillsAmount: clampNumber(data.settledBillsAmount, 0, 100000000, 0),
          returnedCashAmount: clampNumber(data.returnedCashAmount, 0, 100000000, 0),
          remainingBalance: clampNumber(data.remainingBalance, -100000000, 100000000, 0),
          status: VALID_ADVANCE_STATUS.has(rawStatus) ? rawStatus : 'open',
          purpose: sanitizeStr(data.purpose, 300, 'Staff Expense Advance'),
          linkedTransactionId: sanitizeFirestoreId(
            String(data.linkedTransactionId || data.id || d.id),
            'tx'
          ),
          createdBy: sanitizeStr(data.createdBy, 120, 'User'),
        };
      });
      rows.sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
      onData(rows);
    },
    (error) => {
      if (onError) onError(error);
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch {
        // Logged via handleFirestoreError
      }
    }
  );
}

export async function syncAdvanceRecordInFirestore(
  uid: string,
  advanceIdRaw: string
): Promise<void> {
  const safeAdvId = sanitizeFirestoreId(advanceIdRaw, 'adv');
  const advRef = doc(db, 'users', uid, 'staffExpenseAdvances', safeAdvId);
  const allTxs = await fetchAllUserTransactions(uid);
  const advTx = allTxs.find((t) => t.id === safeAdvId && t.status === 'posted' && isAdvanceGivenTx(t));

  if (!advTx) {
    const existingSnap = await getDoc(advRef);
    if (existingSnap.exists()) {
      await deleteDoc(advRef);
    }
    return;
  }

  const record = buildStaffExpenseAdvanceRecord(advTx, allTxs);
  const snap = await getDoc(advRef);
  if (snap.exists()) {
    await updateDoc(advRef, {
      date: normalizeDateStr(record.date),
      staffName: sanitizeStr(record.staffName, 120, 'Unassigned Staff'),
      register: record.register,
      sourceAccount: sanitizeStr(record.sourceAccount, 120, 'Ticket Counter Cash'),
      amount: clampNumber(record.amount, 0, 100000000, 0),
      settledBillsAmount: clampNumber(record.settledBillsAmount, 0, 100000000, 0),
      returnedCashAmount: clampNumber(record.returnedCashAmount, 0, 100000000, 0),
      remainingBalance: clampNumber(record.remainingBalance, -100000000, 100000000, 0),
      status: VALID_ADVANCE_STATUS.has(record.status) ? record.status : 'open',
      purpose: sanitizeStr(record.purpose, 300, 'Staff Expense Advance'),
      updatedAt: serverTimestamp(),
    });
  } else {
    await setDoc(advRef, {
      id: safeAdvId,
      ownerId: uid,
      date: normalizeDateStr(record.date),
      staffName: sanitizeStr(record.staffName, 120, 'Unassigned Staff'),
      register: record.register,
      sourceAccount: sanitizeStr(record.sourceAccount, 120, 'Ticket Counter Cash'),
      amount: clampNumber(record.amount, 0, 100000000, 0),
      settledBillsAmount: clampNumber(record.settledBillsAmount, 0, 100000000, 0),
      returnedCashAmount: clampNumber(record.returnedCashAmount, 0, 100000000, 0),
      remainingBalance: clampNumber(record.remainingBalance, -100000000, 100000000, 0),
      status: VALID_ADVANCE_STATUS.has(record.status) ? record.status : 'open',
      purpose: sanitizeStr(record.purpose, 300, 'Staff Expense Advance'),
      linkedTransactionId: sanitizeFirestoreId(record.linkedTransactionId, 'tx'),
      createdBy: sanitizeStr(record.createdBy, 120, 'User'),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
}

async function syncStaffExpenseAdvanceForTx(
  uid: string,
  tx: Transaction
): Promise<void> {
  try {
    if (isAdvanceGivenTx(tx)) {
      await syncAdvanceRecordInFirestore(uid, tx.id);
    } else if (
      (isBillAgainstAdvanceTx(tx) || isAdvanceReturnedTx(tx)) &&
      tx.advanceTransactionId
    ) {
      await syncAdvanceRecordInFirestore(uid, tx.advanceTransactionId);
    } else if (tx.advanceTransactionId) {
      await syncAdvanceRecordInFirestore(uid, tx.advanceTransactionId);
    }
  } catch {
    // Non-blocking sync so transaction ledger stays authoritative if rules deploy is pending
  }
}

export async function batchReverseTransactionsInFirestore(
  uid: string,
  ids: string[],
  reasonLabel = 'Batch reversed'
): Promise<number> {
  if (!ids || ids.length === 0) return 0;
  await ensureUserAccountDoc(uid);
  const allRows = await fetchAllUserTransactions(uid);
  const byId = new Map(allRows.map((t) => [t.id, t]));
  const targets = Array.from(new Set(ids.map((id) => sanitizeFirestoreId(id))))
    .map((id) => byId.get(id))
    .filter((t): t is Transaction => Boolean(t && t.status === 'posted'));

  if (targets.length === 0) return 0;

  const isoNow = new Date().toISOString().slice(0, 64);
  for (let i = 0; i < targets.length; i += WRITE_BATCH_CHUNK_SIZE) {
    const chunk = targets.slice(i, i + WRITE_BATCH_CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const existing of chunk) {
      const nextHistory = [
        ...sanitizeHistoryList(existing.history),
        {
          timestamp: isoNow,
          action: 'reversed',
          changes: sanitizeStr(
            `${reasonLabel} (AED ${existing.amount.toFixed(2)})`,
            300,
            'Reversed'
          ),
        },
      ].slice(-30);
      batch.update(doc(db, 'users', uid, 'transactions', sanitizeFirestoreId(existing.id)), {
        status: 'reversed',
        history: nextHistory,
        updatedAt: serverTimestamp(),
      });
    }
    try {
      await batch.commit();
    } catch (error) {
      if (isConnectivityOrTransientError(error)) throw error;
      handleFirestoreError(error, OperationType.UPDATE, `users/${uid}/transactions`);
    }
  }

  await waitForServerConfirmation();

  // Keep staffExpenseAdvances synchronized for any affected advance/bill/return
  const affectedAdvIds = new Set<string>();
  for (const t of targets) {
    if (isAdvanceGivenTx(t)) affectedAdvIds.add(t.id);
    else if (t.advanceTransactionId) affectedAdvIds.add(t.advanceTransactionId);
  }
  for (const advId of affectedAdvIds) {
    try {
      await syncAdvanceRecordInFirestore(uid, advId);
    } catch {
      // Non-blocking sync
    }
  }

  return targets.length;
}

export interface RestoreBackupResult {
  transactionsAdded: number;
  counterSalesRestored: number;
  staffRestored: number;
  accountsRestored: number;
  advancesRestored: number;
}

async function deleteCollectionDocs(
  uid: string,
  subcollection: 'transactions' | 'counterSales' | 'staff' | 'accounts' | 'staffExpenseAdvances'
): Promise<void> {
  const path = `users/${uid}/${subcollection}`;
  const colRef = collection(db, 'users', uid, subcollection);
  const q = query(colRef, where('ownerId', '==', uid), limit(2000));
  const snap = await getDocs(q);
  const docs = snap.docs;
  for (let i = 0; i < docs.length; i += WRITE_BATCH_CHUNK_SIZE) {
    const chunk = docs.slice(i, i + WRITE_BATCH_CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const d of chunk) {
      batch.delete(d.ref);
    }
    try {
      await batch.commit();
    } catch (error) {
      if (isConnectivityOrTransientError(error)) throw error;
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }
}

export async function restoreBackupToFirestore(
  uid: string,
  payload: BackupPayloadV1,
  options: {
    mode: 'merge' | 'replace';
    modules: BackupModuleSelection;
    onProgress?: (label: string) => void;
  }
): Promise<RestoreBackupResult> {
  await ensureUserAccountDoc(uid);
  const { mode, modules, onProgress } = options;
  const result: RestoreBackupResult = {
    transactionsAdded: 0,
    counterSalesRestored: 0,
    staffRestored: 0,
    accountsRestored: 0,
    advancesRestored: 0,
  };

  if (modules.transactions) {
    onProgress?.(
      mode === 'replace'
        ? 'Replacing transactions...'
        : 'Merging missing transactions...'
    );
    if (mode === 'replace') {
      await deleteCollectionDocs(uid, 'transactions');
    }
    result.transactionsAdded = await batchCreateTransactionsInFirestore(
      uid,
      payload.data.transactions
    );
  }

  if (modules.staffMembers) {
    onProgress?.('Restoring staff directory...');
    if (mode === 'replace') {
      await deleteCollectionDocs(uid, 'staff');
    }
    const existingIds =
      mode === 'merge'
        ? new Set(
            (
              await getDocs(
                query(collection(db, 'users', uid, 'staff'), where('ownerId', '==', uid), limit(1000))
              )
            ).docs.map((d) => d.id)
          )
        : new Set<string>();
    for (const member of payload.data.staffMembers) {
      const safeId = sanitizeFirestoreId(member.id, 'staff');
      if (mode === 'merge' && existingIds.has(safeId)) continue;
      await saveStaffMemberToFirestore(uid, { ...member, id: safeId });
      result.staffRestored += 1;
    }
  }

  if (modules.chartAccounts) {
    onProgress?.('Restoring chart of accounts...');
    if (mode === 'replace') {
      await deleteCollectionDocs(uid, 'accounts');
    }
    const existingIds =
      mode === 'merge'
        ? new Set(
            (
              await getDocs(
                query(
                  collection(db, 'users', uid, 'accounts'),
                  where('ownerId', '==', uid),
                  limit(1000)
                )
              )
            ).docs.map((d) => d.id)
          )
        : new Set<string>();
    for (const account of payload.data.chartAccounts) {
      const safeId = sanitizeFirestoreId(account.id, 'acc');
      if (mode === 'merge' && existingIds.has(safeId)) continue;
      await saveAccountToFirestore(uid, { ...account, id: safeId });
      result.accountsRestored += 1;
    }
  }

  if (modules.counterSales) {
    onProgress?.('Restoring counter sales...');
    if (mode === 'replace') {
      await deleteCollectionDocs(uid, 'counterSales');
    }
    const existingIds =
      mode === 'merge'
        ? new Set(
            (
              await getDocs(
                query(
                  collection(db, 'users', uid, 'counterSales'),
                  where('ownerId', '==', uid),
                  limit(2000)
                )
              )
            ).docs.map((d) => d.id)
          )
        : new Set<string>();
    for (const rec of payload.data.counterSales) {
      const safeId = sanitizeFirestoreId(rec.id, 'cs');
      if (mode === 'merge' && existingIds.has(safeId)) continue;
      await saveCounterSaleToFirestore(uid, { ...rec, id: safeId });
      result.counterSalesRestored += 1;
    }
  }

  if (modules.staffExpenseAdvances) {
    onProgress?.('Syncing staff expense advances...');
    if (mode === 'replace') {
      await deleteCollectionDocs(uid, 'staffExpenseAdvances');
    }
    const allTxs = await fetchAllUserTransactions(uid);
    const txIdSet = new Set(allTxs.filter((t) => t.status === 'posted' && isAdvanceGivenTx(t)).map((t) => t.id));
    for (const adv of payload.data.staffExpenseAdvances) {
      const safeAdvId = sanitizeFirestoreId(adv.linkedTransactionId || adv.id, 'adv');
      if (txIdSet.has(safeAdvId)) {
        try {
          await syncAdvanceRecordInFirestore(uid, safeAdvId);
          result.advancesRestored += 1;
        } catch {
          // Non-blocking sync
        }
      }
    }
  }

  await waitForServerConfirmation();
  return result;
}

