import { Transaction } from '../types/accounting';
import { calculateBalances } from './accountingEngine';

export const LEGACY_STORAGE_KEY = 'cashledger_transactions_v10';
export const LEGACY_IMPORT_DONE_KEY = 'cashledger_pg_import_completed_v1';

export interface LegacyLocalPreview {
  sourceKey: string;
  transactions: Transaction[];
  recordCount: number;
  ticketCounterCount: number;
  supermarketCount: number;
  bankPaymentCount: number;
  totalReceiptsAed: number;
  totalPaymentsAed: number;
  ticketCounterCashAed: number;
  supermarketCashAed: number;
  combinedCashAed: number;
}

function toFils(amount: unknown): number {
  const n = Number(amount ?? 0);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

function fromFils(fils: number): number {
  return Math.round(fils) / 100;
}

export function markLegacyImportDismissedLocally(): void {
  try {
    localStorage.setItem(LEGACY_IMPORT_DONE_KEY, '1');
  } catch {
    // Ignore storage write error
  }
}

export function isLegacyImportMarkedDoneLocally(): boolean {
  try {
    return Boolean(localStorage.getItem(LEGACY_IMPORT_DONE_KEY));
  } catch {
    return false;
  }
}

/**
 * Safely reads any pre-existing localStorage cashbook without modifying or deleting it.
 * Also inspects legacy IndexedDB stores if present.
 */
export async function detectLegacyLocalCashbook(): Promise<LegacyLocalPreview | null> {
  if (typeof window === 'undefined') return null;

  let rawTransactions: Transaction[] = [];
  let sourceKey = '';

  try {
    const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        rawTransactions = parsed.filter(
          (t): t is Transaction => Boolean(t && typeof t === 'object' && Number(t.amount) > 0)
        );
        sourceKey = `localStorage:${LEGACY_STORAGE_KEY}`;
      }
    }
  } catch {
    // Ignore parse error
  }

  // Fallback inspection of IndexedDB only if localStorage had nothing
  if (rawTransactions.length === 0 && typeof indexedDB !== 'undefined') {
    try {
      const idbAny = indexedDB as unknown as {
        databases?: () => Promise<{ name?: string }[]>;
      };
      if (typeof idbAny.databases === 'function') {
        const dbs = await idbAny.databases();
        for (const info of dbs) {
          if (!info.name || info.name.includes('firebase')) continue;
          const found = await readFirstTxArrayFromIdb(info.name);
          if (found.length > 0) {
            rawTransactions = found;
            sourceKey = `IndexedDB:${info.name}`;
            break;
          }
        }
      }
    } catch {
      // Ignore IDB inspection errors
    }
  }

  if (rawTransactions.length === 0) return null;

  let receiptFils = 0;
  let paymentFils = 0;
  let ticketCounterCount = 0;
  let supermarketCount = 0;
  let bankPaymentCount = 0;

  for (const t of rawTransactions) {
    if (t.register === 'ticket_counter') ticketCounterCount += 1;
    else if (t.register === 'supermarket') supermarketCount += 1;
    else if (t.register === 'bank_payment') bankPaymentCount += 1;

    if (t.status !== 'posted' || t.register === 'bank_payment') continue;
    const f = toFils(t.amount);
    if (
      t.type === 'opening_balance' ||
      t.type === 'bank_withdrawal' ||
      t.type === 'receipt' ||
      t.type === 'counter_collection' ||
      t.type === 'surplus'
    ) {
      receiptFils += f;
    } else if (t.type === 'expense' || t.type === 'shortage') {
      paymentFils += f;
    }
  }

  const balances = calculateBalances(rawTransactions);

  return {
    sourceKey,
    transactions: rawTransactions,
    recordCount: rawTransactions.length,
    ticketCounterCount,
    supermarketCount,
    bankPaymentCount,
    totalReceiptsAed: fromFils(receiptFils),
    totalPaymentsAed: fromFils(paymentFils),
    ticketCounterCashAed: Math.round(balances.ticketCounterCash * 100) / 100,
    supermarketCashAed: Math.round(balances.supermarketCash * 100) / 100,
    combinedCashAed: Math.round(balances.combinedCash * 100) / 100,
  };
}

function readFirstTxArrayFromIdb(dbName: string): Promise<Transaction[]> {
  return new Promise((resolve) => {
    try {
      const openReq = indexedDB.open(dbName);
      openReq.onerror = () => resolve([]);
      openReq.onsuccess = () => {
        const db = openReq.result;
        const storeNames = Array.from(db.objectStoreNames);
        if (storeNames.length === 0) {
          db.close();
          resolve([]);
          return;
        }
        const tx = db.transaction(storeNames, 'readonly');
        let resolved = false;
        for (const sName of storeNames) {
          const store = tx.objectStore(sName);
          const getAllReq = store.getAll();
          getAllReq.onsuccess = () => {
            if (resolved) return;
            const rows = getAllReq.result;
            if (
              Array.isArray(rows) &&
              rows.length > 0 &&
              rows[0] &&
              typeof rows[0] === 'object' &&
              'register' in rows[0] &&
              'amount' in rows[0]
            ) {
              resolved = true;
              db.close();
              resolve(rows as Transaction[]);
            }
          };
        }
        tx.oncomplete = () => {
          if (!resolved) {
            db.close();
            resolve([]);
          }
        };
        tx.onerror = () => {
          db.close();
          resolve([]);
        };
      };
    } catch {
      resolve([]);
    }
  });
}
