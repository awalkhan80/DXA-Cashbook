import { Transaction, JournalEntryLine } from '../types/accounting';
import { DEFAULT_ACCOUNTS, isExpenseAdvanceCategory } from '../data/defaultAccounts';
import * as XLSX from 'xlsx';
import ExcelJS from 'exceljs';

export { DEFAULT_ACCOUNTS };

/**
 * Validates that total debits equal total credits for any journal entry.
 */
export function validateDoubleEntry(entries: JournalEntryLine[]): boolean {
  if (!entries || entries.length === 0) return false;
  return entries.every(e => e && typeof e.amount === 'number' && !isNaN(e.amount) && e.amount >= 0);
}

/**
 * Generate standard double-entry journal lines based on transaction type
 */
export function generateJournalEntries(
  type: Transaction['type'],
  sourceAccount: string,
  targetAccount: string,
  amount: number
): JournalEntryLine[] {
  const safeAmount = Number(amount) || 0;
  switch (type) {
    case 'bank_withdrawal':
      return [
        { debitAccount: targetAccount || 'Cash', creditAccount: sourceAccount || 'Bank', amount: safeAmount }
      ];
    case 'expense':
      return [
        { debitAccount: targetAccount || 'Expense', creditAccount: sourceAccount || 'Cash', amount: safeAmount }
      ];
    case 'counter_collection':
    case 'receipt':
      return [
        { debitAccount: targetAccount || 'Cash', creditAccount: sourceAccount || 'Revenue', amount: safeAmount }
      ];
    case 'transfer':
      return [
        { debitAccount: targetAccount || 'Target Cash', creditAccount: 'Inter-Register Transfer Account', amount: safeAmount },
        { debitAccount: 'Inter-Register Transfer Account', creditAccount: sourceAccount || 'Source Cash', amount: safeAmount }
      ];
    case 'opening_balance':
      return [
        { debitAccount: targetAccount || 'Cash', creditAccount: 'Opening Balance Equity', amount: safeAmount }
      ];
    case 'shortage':
      return [
        { debitAccount: 'Cash Shortage Adjustment', creditAccount: targetAccount || 'Cash', amount: safeAmount }
      ];
    case 'surplus':
      return [
        { debitAccount: targetAccount || 'Cash', creditAccount: 'Cash Surplus Adjustment', amount: safeAmount }
      ];
    case 'reversal':
      return [
        { debitAccount: sourceAccount || 'Cash', creditAccount: targetAccount || 'Cash', amount: safeAmount }
      ];
    default:
      return [
        { debitAccount: targetAccount || 'Cash', creditAccount: sourceAccount || 'Cash', amount: safeAmount }
      ];
  }
}

export type CashRegisterKey = 'ticket_counter' | 'supermarket';

function cashRegisterFromAccountName(account: unknown): CashRegisterKey | null {
  const name = String(account || '').trim().toLowerCase();
  if (name.includes('ticket counter')) return 'ticket_counter';
  if (name.includes('supermarket')) return 'supermarket';
  return null;
}

/**
 * Resolve both legs of an inter-register transfer.
 *
 * A transfer is stored as ONE transaction whose `register` field names the
 * source register, with sourceAccount/targetAccount naming the two cash
 * accounts (e.g. "Ticket Counter Cash" -> "Supermarket Cash"). Both legs
 * must be booked: source register decreases, destination register increases,
 * combined cash is unchanged. Historically only the register-field leg was
 * applied, so TC->SM petty cash destroyed cash and SM-register transfers
 * created it. Account names win; the register field is the fallback source
 * and the other cash register the fallback destination, so existing
 * single-leg historical records are interpreted correctly without rewriting
 * stored history.
 */
export function resolveTransferRegisters(
  t: Pick<Transaction, 'register' | 'sourceAccount' | 'targetAccount'>
): { source: CashRegisterKey; destination: CashRegisterKey } | null {
  const namedSource = cashRegisterFromAccountName(t.sourceAccount);
  const namedDestination = cashRegisterFromAccountName(t.targetAccount);
  const registerSource: CashRegisterKey | null =
    t.register === 'ticket_counter' || t.register === 'supermarket' ? t.register : null;

  const source = namedSource || registerSource;
  if (!source) return null;
  const other: CashRegisterKey = source === 'ticket_counter' ? 'supermarket' : 'ticket_counter';
  const destination =
    namedDestination && namedDestination !== source ? namedDestination : other;
  return { source, destination };
}

/**
 * Calculate account balances or register balances from transactions
 */
export function calculateBalances(transactions: Transaction[]) {
  let ticketCounterCash = 0;
  let supermarketCash = 0;
  let totalExpenses = 0;
  let totalCounterCollections = 0;
  let totalTransfers = 0;
  let bankPaymentsTotal = 0;
  let ownerCapitalPaidTotal = 0;
  let staffExpenseAdvanceReceivable = 0;

  const activeTransactions = Array.isArray(transactions) ? transactions.filter(t => t && t.status === 'posted') : [];

  for (const t of activeTransactions) {
    const amt = Number(t.amount) || 0;
    const subLower = String(t.subCategory || '').trim().toLowerCase();
    const isAdvBill =
      t.type === 'expense' &&
      (t.advanceAction === 'bill_against_advance' ||
        isExpenseAdvanceCategory(t.sourceAccount) ||
        subLower === 'bills submitted against advance');
    const isAdvReturn =
      t.advanceAction === 'advance_returned' ||
      (t.type === 'receipt' && isExpenseAdvanceCategory(t.category)) ||
      subLower === 'unspent advance returned';
    const isAdvGiven =
      t.type === 'expense' &&
      !isAdvBill &&
      !isAdvReturn &&
      (t.advanceAction === 'advance_given' ||
        isExpenseAdvanceCategory(t.category) ||
        subLower === 'advance given to staff' ||
        subLower === 'excess spent reimbursement');

    if (t.type === 'transfer') {
      // Book BOTH legs: debit destination register, credit source register.
      const legs = resolveTransferRegisters(t);
      if (legs) {
        if (legs.source === 'ticket_counter') ticketCounterCash -= amt;
        else supermarketCash -= amt;
        if (legs.destination === 'ticket_counter') ticketCounterCash += amt;
        else supermarketCash += amt;
      }
    } else if (t.register === 'ticket_counter') {
      if (t.type === 'opening_balance' || t.type === 'bank_withdrawal' || t.type === 'receipt' || t.type === 'counter_collection' || t.type === 'surplus') {
        ticketCounterCash += amt;
      } else if ((t.type === 'expense' && !isAdvBill) || t.type === 'shortage') {
        ticketCounterCash -= amt;
      }
    } else if (t.register === 'supermarket') {
      if (t.type === 'opening_balance' || t.type === 'bank_withdrawal' || t.type === 'receipt' || t.type === 'counter_collection' || t.type === 'surplus') {
        supermarketCash += amt;
      } else if ((t.type === 'expense' && !isAdvBill) || t.type === 'shortage') {
        supermarketCash -= amt;
      }
    } else if (t.register === 'bank_payment') {
      if (t.type === 'expense' && !isAdvBill) {
        bankPaymentsTotal += amt;
      }
    } else if (t.register === 'general') {
      const isTrackOnlyAdv =
        isAdvGiven &&
        (String(t.sourceAccount || '').toLowerCase().includes('no deduction') ||
          String(t.referenceId || '').trim().toUpperCase() === 'TC-TRACK-ONLY');
      if (t.type === 'expense' && !isAdvBill && !isTrackOnlyAdv) {
        ownerCapitalPaidTotal += amt;
      }
    }

    if (isAdvGiven) {
      staffExpenseAdvanceReceivable += amt;
    } else if (isAdvBill || isAdvReturn) {
      staffExpenseAdvanceReceivable -= amt;
    }

    // Operational Staff Expense Advance issuances are Asset Receivables, NOT Expenses.
    // Actual submitted bills against advances ARE Business Expenses.
    if (t.type === 'expense' && t.register !== 'bank_payment' && !isAdvGiven) {
      totalExpenses += amt;
    }
    if (t.type === 'counter_collection') {
      totalCounterCollections += amt;
    }
    if (t.type === 'transfer') {
      totalTransfers += amt;
    }
  }

  return {
    ticketCounterCash: Number(ticketCounterCash) || 0,
    supermarketCash: Number(supermarketCash) || 0,
    combinedCash: (Number(ticketCounterCash) || 0) + (Number(supermarketCash) || 0),
    totalExpenses: Number(totalExpenses) || 0,
    totalCounterCollections: Number(totalCounterCollections) || 0,
    totalTransfers: Number(totalTransfers) || 0,
    bankPaymentsTotal: Number(bankPaymentsTotal) || 0,
    ownerCapitalPaidTotal: Number(ownerCapitalPaidTotal) || 0,
    staffExpenseAdvanceReceivable: Math.round((Number(staffExpenseAdvanceReceivable) || 0) * 100) / 100,
  };
}

export type DashboardFlowFilter = 'all' | 'cash_in' | 'cash_out';
export type DashboardRegisterFilter = 'all' | 'ticket_counter' | 'supermarket' | 'bank_payment';

export interface CashFlowFilterOptions {
  flow?: DashboardFlowFilter;
  register?: DashboardRegisterFilter;
  startDate?: string;
  endDate?: string;
  search?: string;
  amountQuery?: string;
}

/**
 * Matches a transaction amount against a user search query.
 * Supports: exact ("2200", "2,200.50", "AED 150"), ranges ("100-500", "100 to 500"),
 * and comparisons (">500", ">=500", "<200", "<=200").
 */
export function matchesAmountQuery(amount: number, rawQuery: string): boolean {
  const cleaned = String(rawQuery || '')
    .trim()
    .toLowerCase()
    .replace(/aed/gi, '')
    .replace(/,/g, '')
    .trim();
  if (!cleaned) return true;

  const num = Number(amount) || 0;
  const eps = 0.005;

  // Comparison: >=, <=, >, <
  const cmpMatch = /^(>=|<=|>|<)\s*(\d+(?:\.\d+)?)$/.exec(cleaned);
  if (cmpMatch) {
    const op = cmpMatch[1];
    const target = Number(cmpMatch[2]);
    if (!Number.isFinite(target)) return true;
    if (op === '>=') return num >= target - eps;
    if (op === '<=') return num <= target + eps;
    if (op === '>') return num > target + eps;
    if (op === '<') return num < target - eps;
  }

  // Range: "100-500", "100..500", "100 to 500"
  const rangeMatch = /^(\d+(?:\.\d+)?)\s*(?:-|\.\.|to)\s*(\d+(?:\.\d+)?)$/.exec(cleaned);
  if (rangeMatch) {
    const a = Number(rangeMatch[1]);
    const b = Number(rangeMatch[2]);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return true;
    const min = Math.min(a, b);
    const max = Math.max(a, b);
    return num >= min - eps && num <= max + eps;
  }

  // Exact numeric value
  const exactMatch = /^(\d+(?:\.\d+)?)$/.exec(cleaned);
  if (exactMatch) {
    const target = Number(exactMatch[1]);
    if (!Number.isFinite(target)) return true;
    return Math.abs(num - target) < eps;
  }

  // Ignore incomplete operator/range input while user is mid-typing
  if (/^[><=\-\.\d\s]+$/.test(cleaned)) {
    return true;
  }

  return false;
}

export function isCashInTransaction(
  tx: Pick<Transaction, 'type' | 'register'> &
    Partial<Pick<Transaction, 'sourceAccount' | 'targetAccount'>>
): boolean {
  if (tx.type === 'transfer') {
    // A transfer is cash-in only from the destination register's viewpoint.
    // Without account names, fall back to the legacy register-field meaning.
    const legs = resolveTransferRegisters({
      register: tx.register,
      sourceAccount: tx.sourceAccount || '',
      targetAccount: tx.targetAccount || '',
    });
    return legs ? legs.destination === tx.register : tx.register === 'supermarket';
  }
  return (
    tx.type === 'opening_balance' ||
    tx.type === 'bank_withdrawal' ||
    tx.type === 'receipt' ||
    tx.type === 'counter_collection' ||
    tx.type === 'surplus'
  );
}

export function filterAndSummarizeCashFlow(
  transactions: Transaction[],
  options: CashFlowFilterOptions = {}
): {
  filteredTransactions: Transaction[];
  cashInTotal: number;
  cashOutTotal: number;
  netCashFlow: number;
  cashInCount: number;
  cashOutCount: number;
} {
  const {
    flow = 'all',
    register = 'all',
    startDate = '',
    endDate = '',
    search = '',
    amountQuery = '',
  } = options;

  const q = search.trim().toLowerCase();
  const active = Array.isArray(transactions)
    ? transactions.filter((t) => t && t.status === 'posted')
    : [];

  const scoped = active.filter((t) => {
    const isAdvanceBillSettlement =
      t.advanceAction === 'bill_against_advance' ||
      isExpenseAdvanceCategory(t.sourceAccount);
    if (isAdvanceBillSettlement) return false;
    if (register !== 'all' && t.register !== register) {
      // A transfer touches both registers even though its register field
      // names only the source; include it in the destination view too.
      if (t.type !== 'transfer') return false;
      const legs = resolveTransferRegisters(t);
      if (!legs || (legs.source !== register && legs.destination !== register)) return false;
    }
    if (startDate && t.date < startDate) return false;
    if (endDate && t.date > endDate) return false;
    if (amountQuery && !matchesAmountQuery(Number(t.amount) || 0, amountQuery)) return false;
    if (q) {
      const amtNum = Number(t.amount) || 0;
      const hay = `${t.description || ''} ${t.category || ''} ${t.subCategory || ''} ${t.staffName || ''} ${t.supplierName || ''} ${t.invoiceNumber || ''} ${amtNum} ${amtNum.toFixed(2)}`.toLowerCase();
      if (!hay.includes(q.replace(/,/g, ''))) return false;
    }
    return true;
  });

  let cashInTotal = 0;
  let cashOutTotal = 0;
  let cashInCount = 0;
  let cashOutCount = 0;

  const filteredTransactions: Transaction[] = [];

  for (const t of scoped) {
    const amt = Number(t.amount) || 0;

    if (t.type === 'transfer') {
      const legs = resolveTransferRegisters(t);
      if (legs && register === 'all') {
        // Internal transfer: combined cash unchanged, so it is neither
        // cash-in nor cash-out in the combined view (listed only).
        if (flow !== 'all') continue;
        filteredTransactions.push(t);
        continue;
      }
      const isIn = legs ? legs.destination === register : isCashInTransaction(t);
      if (flow === 'cash_in' && !isIn) continue;
      if (flow === 'cash_out' && isIn) continue;
      filteredTransactions.push(t);
      if (isIn) {
        cashInTotal += amt;
        cashInCount += 1;
      } else {
        cashOutTotal += amt;
        cashOutCount += 1;
      }
      continue;
    }

    const isIn = isCashInTransaction(t);

    if (flow === 'cash_in' && !isIn) continue;
    if (flow === 'cash_out' && isIn) continue;

    filteredTransactions.push(t);
    if (isIn) {
      cashInTotal += amt;
      cashInCount += 1;
    } else {
      cashOutTotal += amt;
      cashOutCount += 1;
    }
  }

  filteredTransactions.sort((a, b) => {
    const d = String(b.date || '').localeCompare(String(a.date || ''));
    if (d !== 0) return d;
    return String(b.timestamp || '').localeCompare(String(a.timestamp || ''));
  });

  return {
    filteredTransactions,
    cashInTotal: Math.round(cashInTotal * 100) / 100,
    cashOutTotal: Math.round(cashOutTotal * 100) / 100,
    netCashFlow: Math.round((cashInTotal - cashOutTotal) * 100) / 100,
    cashInCount,
    cashOutCount,
  };
}


/**
 * Find matching posted duplicate transactions for a candidate entry.
 * Matches exact reference/invoice (same register & amount) or same register + date + amount + description/category.
 */
export function findDuplicateMatches(
  candidate: Partial<Transaction>,
  existingTransactions: Transaction[],
  excludeId?: string
): { exact: Transaction[]; possible: Transaction[] } {
  if (!Array.isArray(existingTransactions)) {
    return { exact: [], possible: [] };
  }

  const candAmount = Number(candidate.amount) || 0;
  const candDate = String(candidate.date || '').trim();
  const candRegister = candidate.register;
  const candDesc = String(candidate.description || '').trim().toLowerCase();
  const candCategory = String(candidate.category || '').trim().toLowerCase();
  const candRef = String(candidate.referenceId || '').trim().toLowerCase();
  const candInv = String(candidate.invoiceNumber || '').trim().toLowerCase();

  if (candAmount <= 0 || !candDate) {
    return { exact: [], possible: [] };
  }

  const exact: Transaction[] = [];
  const possible: Transaction[] = [];

  for (const existing of existingTransactions) {
    if (!existing || existing.status !== 'posted') continue;
    if (excludeId && existing.id === excludeId) continue;
    if (candRegister && existing.register !== candRegister) continue;

    const sameAmount = Math.abs((Number(existing.amount) || 0) - candAmount) < 0.01;
    if (!sameAmount) continue;

    const exRef = String(existing.referenceId || '').trim().toLowerCase();
    const exInv = String(existing.invoiceNumber || '').trim().toLowerCase();
    const isSyntheticRef = (r: string) =>
      r === 'tc-track-only' ||
      r.startsWith('advance bill (') ||
      r.startsWith('advance return (');
    const isRealRefMatch =
      Boolean(candRef && exRef && candRef === exRef) &&
      !isSyntheticRef(candRef) &&
      !(Boolean(candidate.staffName || existing.staffName) && !/\d/.test(candRef));
    if (isRealRefMatch || (candInv && exInv && candInv === exInv)) {
      exact.push(existing);
      continue;
    }

    if (existing.date !== candDate) continue;

    const exDesc = String(existing.description || '').trim().toLowerCase();
    const exCategory = String(existing.category || '').trim().toLowerCase();

    if (candDesc && exDesc && candDesc === exDesc) {
      exact.push(existing);
    } else if (candCategory && exCategory && candCategory === exCategory) {
      possible.push(existing);
    } else if (!candDesc) {
      possible.push(existing);
    }
  }

  return { exact, possible };
}

/**
 * Find IDs of posted transactions that appear more than once (exact duplicate entries in ledger).
 */
export function findExistingDuplicateIds(transactions: Transaction[]): Set<string> {
  const duplicateIds = new Set<string>();
  if (!Array.isArray(transactions)) return duplicateIds;

  const bySignature = new Map<string, string[]>();
  const byRef = new Map<string, string[]>();

  for (const t of transactions) {
    if (!t || t.status !== 'posted') continue;
    const amtKey = (Number(t.amount) || 0).toFixed(2);
    const descKey = String(t.description || '').trim().toLowerCase();
    const sig = `${t.register}|${t.date}|${amtKey}|${descKey}`;
    const list = bySignature.get(sig) || [];
    list.push(t.id);
    bySignature.set(sig, list);

    const refKey = String(t.referenceId || '').trim().toLowerCase();
    const isSyntheticRefMarker =
      refKey === 'tc-track-only' ||
      refKey.startsWith('advance bill (') ||
      refKey.startsWith('advance return (');
    const isStaffDesignationRef = Boolean(t.staffName) && !/\d/.test(refKey);
    if (refKey && !isSyntheticRefMarker && !isStaffDesignationRef) {
      const rSig = `${t.register}|ref:${refKey}|${amtKey}`;
      const rList = byRef.get(rSig) || [];
      rList.push(t.id);
      byRef.set(rSig, rList);
    }

    const invKey = String(t.invoiceNumber || '').trim().toLowerCase();
    if (invKey) {
      const iSig = `${t.register}|inv:${invKey}|${amtKey}`;
      const iList = byRef.get(iSig) || [];
      iList.push(t.id);
      byRef.set(iSig, iList);
    }
  }

  for (const ids of bySignature.values()) {
    if (ids.length > 1) {
      ids.forEach((id) => duplicateIds.add(id));
    }
  }
  for (const ids of byRef.values()) {
    if (ids.length > 1) {
      ids.forEach((id) => duplicateIds.add(id));
    }
  }

  return duplicateIds;
}

/**
 * Detect duplicate transactions in array
 */
export function detectDuplicate(newTx: Partial<Transaction>, existingTransactions: Transaction[]): boolean {
  const { exact } = findDuplicateMatches(newTx, existingTransactions);
  return exact.length > 0;
}

/**
 * Parse Excel file uploaded by user
 */
export async function parseExcelFile(file: File): Promise<{ transactions: Partial<Transaction>[]; sheetNames: string[] }> {
  const data = await file.arrayBuffer();
  const workbook = XLSX.read(data);
  const sheetNames = workbook.SheetNames;
  const parsedTransactions: Partial<Transaction>[] = [];

  for (const sheetName of sheetNames) {
    const worksheet = workbook.Sheets[sheetName];
    const json = XLSX.utils.sheet_to_json<any>(worksheet, { header: 1 });
    
    let headerRowIdx = -1;
    let colMap: { [key: string]: number } = {};

    for (let i = 0; i < Math.min(json.length, 15); i++) {
      const row = json[i];
      if (Array.isArray(row)) {
        const rowStr = row.map(c => String(c || '').toLowerCase());
        if (rowStr.some(s => s.includes('date') || s.includes('description') || s.includes('receipt') || s.includes('expense'))) {
          headerRowIdx = i;
          row.forEach((cell, idx) => {
            const val = String(cell || '').toLowerCase().trim();
            if (val.includes('date')) colMap.date = idx;
            if (val.includes('desc') || val.includes('particular')) colMap.description = idx;
            if (val.includes('receipt') || val.includes('in') || val.includes('deposit') || val.includes('collection')) colMap.receipts = idx;
            if (val.includes('expense') || val.includes('payment') || val.includes('out')) colMap.expenses = idx;
            if (val.includes('cat') || val.includes('account')) colMap.category = idx;
          });
          break;
        }
      }
    }

    const register: 'ticket_counter' | 'supermarket' = sheetName.toLowerCase().includes('ticket') ? 'ticket_counter' : 'supermarket';

    if (headerRowIdx !== -1) {
      for (let i = headerRowIdx + 1; i < json.length; i++) {
        const row = json[i] as any[];
        if (!row || row.length === 0) continue;
        
        const rawDate = colMap.date !== undefined ? row[colMap.date] : row[0];
        const rawDesc = colMap.description !== undefined ? row[colMap.description] : row[1];
        const rawReceipt = colMap.receipts !== undefined ? Number(row[colMap.receipts]) : 0;
        const rawExpense = colMap.expenses !== undefined ? Number(row[colMap.expenses]) : 0;
        const rawCategory = colMap.category !== undefined ? String(row[colMap.category] || '') : 'General';

        if (!rawDesc && !rawReceipt && !rawExpense) continue;

        let dateStr = new Date().toISOString().split('T')[0];
        if (rawDate) {
          if (typeof rawDate === 'number') {
            const excelEpoch = new Date(1899, 11, 30);
            const jsDate = new Date(excelEpoch.getTime() + rawDate * 86400000);
            if (!isNaN(jsDate.getTime())) {
              dateStr = jsDate.toISOString().split('T')[0];
            }
          } else {
            const parsed = new Date(rawDate);
            if (!isNaN(parsed.getTime())) {
              dateStr = parsed.toISOString().split('T')[0];
            }
          }
        }

        if (rawReceipt && rawReceipt > 0) {
          parsedTransactions.push({
            date: dateStr,
            register,
            type: 'receipt',
            sourceAccount: 'Customer / Cash Sale',
            targetAccount: register === 'ticket_counter' ? 'Ticket Counter Cash' : 'Supermarket Cash',
            amount: Number(rawReceipt),
            description: String(rawDesc || `Receipt from ${sheetName}`),
            category: rawCategory || 'Sales',
            vatStatus: 'no_vat',
            vatPercentage: 0,
            vatAmount: 0,
            totalPaid: Number(rawReceipt),
            status: 'posted'
          });
        }

        if (rawExpense && rawExpense > 0) {
          parsedTransactions.push({
            date: dateStr,
            register,
            type: 'expense',
            sourceAccount: register === 'ticket_counter' ? 'Ticket Counter Cash' : 'Supermarket Cash',
            targetAccount: rawCategory || 'General Expenses',
            amount: Number(rawExpense),
            description: String(rawDesc || `Expense from ${sheetName}`),
            category: rawCategory || 'General',
            vatStatus: 'no_vat',
            vatPercentage: 0,
            vatAmount: 0,
            totalPaid: Number(rawExpense),
            status: 'posted'
          });
        }
      }
    }
  }

  return { transactions: parsedTransactions, sheetNames };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatExcelDate(dateStr: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || '').trim());
  if (!match) return dateStr || '';
  const year = match[1].slice(2);
  const monthIdx = Number(match[2]) - 1;
  const day = match[3];
  const monthName = MONTHS[monthIdx] || match[2];
  return `${day}-${monthName}-${year}`;
}

interface ReportLineItem {
  date: string;
  description: string;
  amount: number;
}

function splitTransactionsForReport(
  txs: Transaction[],
  registerScope?: CashRegisterKey
): {
  receipts: ReportLineItem[];
  payments: ReportLineItem[];
  totalReceipts: number;
  totalPayments: number;
} {
  const active = (Array.isArray(txs) ? txs : [])
    .filter(
      (t) =>
        t &&
        t.status === 'posted' &&
        t.advanceAction !== 'bill_against_advance' &&
        !isExpenseAdvanceCategory(t.sourceAccount)
    )
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));

  const receipts: ReportLineItem[] = [];
  const payments: ReportLineItem[] = [];

  for (const t of active) {
    const amt = Number(t.amount) || 0;
    if (t.type === 'transfer') {
      // Both legs: payment out of source, receipt into destination.
      // Per-register sheets show only their own leg; the combined sheet
      // shows both, so combined balance cash is unchanged by transfers.
      const legs = resolveTransferRegisters(t);
      if (legs) {
        if (!registerScope || registerScope === legs.destination) {
          receipts.push({
            date: formatExcelDate(t.date),
            description: t.description || t.category || 'Transfer In',
            amount: amt,
          });
        }
        if (!registerScope || registerScope === legs.source) {
          payments.push({
            date: formatExcelDate(t.date),
            description: t.description || t.category || 'Transfer Out',
            amount: amt,
          });
        }
        continue;
      }
    }
    if (
      t.type === 'opening_balance' ||
      t.type === 'bank_withdrawal' ||
      t.type === 'receipt' ||
      t.type === 'counter_collection' ||
      t.type === 'surplus'
    ) {
      receipts.push({
        date: formatExcelDate(t.date),
        description: t.description || t.category || 'Receipt',
        amount: amt,
      });
    } else {
      payments.push({
        date: formatExcelDate(t.date),
        description: t.description || t.category || 'Payment',
        amount: amt,
      });
    }
  }

  const totalReceipts = receipts.reduce((sum, r) => sum + r.amount, 0);
  const totalPayments = payments.reduce((sum, p) => sum + p.amount, 0);

  return { receipts, payments, totalReceipts, totalPayments };
}

function buildReceiptPaymentWorksheet(
  workbook: ExcelJS.Workbook,
  sheetName: string,
  subtitle: string,
  txs: Transaction[],
  registerScope?: CashRegisterKey
) {
  const ws = workbook.addWorksheet(sheetName, {
    pageSetup: {
      paperSize: 9, // A4
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    },
    views: [{ state: 'frozen', ySplit: 5 }],
  });

  ws.columns = [
    { width: 14 }, // A: Receipt Date
    { width: 44 }, // B: Receipt Description
    { width: 18 }, // C: Receipt Amount
    { width: 14 }, // D: Payment Date
    { width: 44 }, // E: Payment Description
    { width: 18 }, // F: Payment Amount
  ];

  const thinBorder: Partial<ExcelJS.Border> = { style: 'thin', color: { argb: 'FFCBD5E1' } };
  const medDarkBorder: Partial<ExcelJS.Border> = { style: 'medium', color: { argb: 'FF334155' } };
  const doubleBottomBorder: Partial<ExcelJS.Border> = { style: 'double', color: { argb: 'FF0F172A' } };

  // Row 1: Main Title — Desert Extreme Adventure
  ws.mergeCells('A1:F1');
  const titleCell = ws.getCell('A1');
  titleCell.value = 'Desert Extreme Adventure';
  titleCell.font = { name: 'Calibri', size: 16, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'center' };
  ws.getRow(1).height = 30;

  // Row 2: Report Subtitle
  ws.mergeCells('A2:F2');
  const subCell = ws.getCell('A2');
  subCell.value = `${subtitle}   |   Exported: ${formatExcelDate(new Date().toISOString().split('T')[0])}`;
  subCell.font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FFE2E8F0' } };
  subCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
  subCell.alignment = { vertical: 'middle', horizontal: 'center' };
  ws.getRow(2).height = 20;

  // Row 3: Spacer
  ws.getRow(3).height = 8;

  // Row 4: Group Headers (Receipt of Payment | Payment)
  ws.mergeCells('A4:C4');
  const receiptBanner = ws.getCell('A4');
  receiptBanner.value = 'RECEIPT OF PAYMENT';
  receiptBanner.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  receiptBanner.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF065F46' } };
  receiptBanner.alignment = { vertical: 'middle', horizontal: 'center' };

  ws.mergeCells('D4:F4');
  const paymentBanner = ws.getCell('D4');
  paymentBanner.value = 'PAYMENT';
  paymentBanner.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  paymentBanner.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF9F1239' } };
  paymentBanner.alignment = { vertical: 'middle', horizontal: 'center' };
  ws.getRow(4).height = 24;

  for (let col = 1; col <= 6; col++) {
    const cell = ws.getCell(4, col);
    cell.border = {
      top: medDarkBorder,
      bottom: thinBorder,
      left: col === 1 || col === 4 ? medDarkBorder : thinBorder,
      right: col === 3 || col === 6 ? medDarkBorder : thinBorder,
    };
  }

  // Row 5: Column Headers
  const headers = ['Date', 'Description', 'Amount (AED)', 'Date', 'Description', 'Amount (AED)'];
  const headerRow = ws.getRow(5);
  headerRow.height = 22;
  headers.forEach((h, idx) => {
    const col = idx + 1;
    const cell = headerRow.getCell(col);
    cell.value = h;
    const isReceiptSide = col <= 3;
    cell.font = {
      name: 'Calibri',
      size: 10,
      bold: true,
      color: { argb: isReceiptSide ? 'FF064E3B' : 'FF881337' },
    };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: isReceiptSide ? 'FFD1FAE5' : 'FFFFE4E6' },
    };
    cell.alignment = {
      vertical: 'middle',
      horizontal: col === 1 || col === 4 ? 'center' : col === 3 || col === 6 ? 'right' : 'left',
    };
    cell.border = {
      top: thinBorder,
      bottom: medDarkBorder,
      left: col === 1 || col === 4 ? medDarkBorder : thinBorder,
      right: col === 3 || col === 6 ? medDarkBorder : thinBorder,
    };
  });

  // Data Rows
  const { receipts, payments, totalReceipts, totalPayments } = splitTransactionsForReport(txs, registerScope);
  const dataCount = Math.max(receipts.length, payments.length, 1);
  const startDataRow = 6;
  const lastDataRow = startDataRow + dataCount - 1;
  const currencyFmt = '#,##0.00;[Red]-#,##0.00';

  for (let i = 0; i < dataCount; i++) {
    const rowIdx = startDataRow + i;
    const row = ws.getRow(rowIdx);
    const rec = receipts[i];
    const pay = payments[i];
    const isEven = i % 2 === 1;
    const fillColor = isEven ? 'FFF8FAFC' : 'FFFFFFFF';

    row.getCell(1).value = rec ? rec.date : '';
    row.getCell(2).value = rec ? rec.description : '';
    row.getCell(3).value = rec ? rec.amount : null;

    row.getCell(4).value = pay ? pay.date : '';
    row.getCell(5).value = pay ? pay.description : '';
    row.getCell(6).value = pay ? pay.amount : null;

    const maxDescLen = Math.max(rec?.description.length || 0, pay?.description.length || 0);
    row.height = maxDescLen > 44 ? Math.min(48, Math.ceil(maxDescLen / 40) * 16 + 6) : 20;

    for (let col = 1; col <= 6; col++) {
      const cell = row.getCell(col);
      cell.font = {
        name: 'Calibri',
        size: 10,
        color: { argb: 'FF0F172A' },
      };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fillColor } };
      cell.alignment = {
        vertical: 'middle',
        horizontal: col === 1 || col === 4 ? 'center' : col === 3 || col === 6 ? 'right' : 'left',
        wrapText: col === 2 || col === 5,
      };
      if (col === 3 || col === 6) {
        cell.numFmt = currencyFmt;
      }
      cell.border = {
        top: thinBorder,
        bottom: thinBorder,
        left: col === 1 || col === 4 ? medDarkBorder : thinBorder,
        right: col === 3 || col === 6 ? medDarkBorder : thinBorder,
      };
    }
  }

  // Totals Row
  const totRowIdx = lastDataRow + 1;
  const totRow = ws.getRow(totRowIdx);
  totRow.height = 24;

  ws.mergeCells(`A${totRowIdx}:B${totRowIdx}`);
  const recTotLabel = ws.getCell(`A${totRowIdx}`);
  recTotLabel.value = 'Total Receipt of Payment (AED)';
  recTotLabel.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF064E3B' } };
  recTotLabel.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFECFDF5' } };
  recTotLabel.alignment = { vertical: 'middle', horizontal: 'right' };

  const recTotVal = ws.getCell(`C${totRowIdx}`);
  recTotVal.value = { formula: `SUM(C${startDataRow}:C${lastDataRow})`, result: totalReceipts };
  recTotVal.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF065F46' } };
  recTotVal.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFECFDF5' } };
  recTotVal.alignment = { vertical: 'middle', horizontal: 'right' };
  recTotVal.numFmt = currencyFmt;

  ws.mergeCells(`D${totRowIdx}:E${totRowIdx}`);
  const payTotLabel = ws.getCell(`D${totRowIdx}`);
  payTotLabel.value = 'Total Payment (AED)';
  payTotLabel.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF881337' } };
  payTotLabel.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF1F2' } };
  payTotLabel.alignment = { vertical: 'middle', horizontal: 'right' };

  const payTotVal = ws.getCell(`F${totRowIdx}`);
  payTotVal.value = { formula: `SUM(F${startDataRow}:F${lastDataRow})`, result: totalPayments };
  payTotVal.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF9F1239' } };
  payTotVal.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF1F2' } };
  payTotVal.alignment = { vertical: 'middle', horizontal: 'right' };
  payTotVal.numFmt = currencyFmt;

  for (let col = 1; col <= 6; col++) {
    const cell = totRow.getCell(col);
    cell.border = {
      top: medDarkBorder,
      bottom: doubleBottomBorder,
      left: col === 1 || col === 4 ? medDarkBorder : thinBorder,
      right: col === 3 || col === 6 ? medDarkBorder : thinBorder,
    };
  }

  // Spacer before Balance Cash Box
  const spacerIdx = totRowIdx + 1;
  ws.getRow(spacerIdx).height = 12;

  // Balance Cash Summary Table (Well-formatted boxed table below)
  const balHeaderIdx = totRowIdx + 2;
  const balRecIdx = totRowIdx + 3;
  const balPayIdx = totRowIdx + 4;
  const balNetIdx = totRowIdx + 5;
  const balanceCash = totalReceipts - totalPayments;

  ws.mergeCells(`A${balHeaderIdx}:F${balHeaderIdx}`);
  const balHead = ws.getCell(`A${balHeaderIdx}`);
  balHead.value = 'CASH BALANCE SUMMARY';
  balHead.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  balHead.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  balHead.alignment = { vertical: 'middle', horizontal: 'center' };
  ws.getRow(balHeaderIdx).height = 24;
  for (let col = 1; col <= 6; col++) {
    ws.getCell(balHeaderIdx, col).border = {
      top: medDarkBorder,
      bottom: thinBorder,
      left: col === 1 ? medDarkBorder : undefined,
      right: col === 6 ? medDarkBorder : undefined,
    };
  }

  // Summary Row 1: Total Receipt of Payment
  ws.mergeCells(`A${balRecIdx}:E${balRecIdx}`);
  const sumRecLbl = ws.getCell(`A${balRecIdx}`);
  sumRecLbl.value = 'Total Receipt of Payment (AED)';
  sumRecLbl.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF334155' } };
  sumRecLbl.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
  sumRecLbl.alignment = { vertical: 'middle', horizontal: 'right' };

  const sumRecVal = ws.getCell(`F${balRecIdx}`);
  sumRecVal.value = { formula: `C${totRowIdx}`, result: totalReceipts };
  sumRecVal.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF065F46' } };
  sumRecVal.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
  sumRecVal.alignment = { vertical: 'middle', horizontal: 'right' };
  sumRecVal.numFmt = currencyFmt;
  ws.getRow(balRecIdx).height = 22;

  // Summary Row 2: Total Payment
  ws.mergeCells(`A${balPayIdx}:E${balPayIdx}`);
  const sumPayLbl = ws.getCell(`A${balPayIdx}`);
  sumPayLbl.value = 'Less: Total Payment (AED)';
  sumPayLbl.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF334155' } };
  sumPayLbl.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
  sumPayLbl.alignment = { vertical: 'middle', horizontal: 'right' };

  const sumPayVal = ws.getCell(`F${balPayIdx}`);
  sumPayVal.value = { formula: `F${totRowIdx}`, result: totalPayments };
  sumPayVal.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF9F1239' } };
  sumPayVal.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
  sumPayVal.alignment = { vertical: 'middle', horizontal: 'right' };
  sumPayVal.numFmt = currencyFmt;
  ws.getRow(balPayIdx).height = 22;

  // Summary Row 3: Balance Cash
  const isPositive = balanceCash >= 0;
  ws.mergeCells(`A${balNetIdx}:E${balNetIdx}`);
  const netLbl = ws.getCell(`A${balNetIdx}`);
  netLbl.value = 'BALANCE CASH (AED)';
  netLbl.font = { name: 'Calibri', size: 12, bold: true, color: { argb: isPositive ? 'FF064E3B' : 'FF881337' } };
  netLbl.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: isPositive ? 'FFD1FAE5' : 'FFFFE4E6' } };
  netLbl.alignment = { vertical: 'middle', horizontal: 'right' };

  const netVal = ws.getCell(`F${balNetIdx}`);
  netVal.value = { formula: `C${totRowIdx}-F${totRowIdx}`, result: balanceCash };
  netVal.font = { name: 'Calibri', size: 12, bold: true, color: { argb: isPositive ? 'FF065F46' : 'FF9F1239' } };
  netVal.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: isPositive ? 'FFD1FAE5' : 'FFFFE4E6' } };
  netVal.alignment = { vertical: 'middle', horizontal: 'right' };
  netVal.numFmt = currencyFmt;
  ws.getRow(balNetIdx).height = 26;

  // Borders on Summary Table Rows
  for (const rIdx of [balRecIdx, balPayIdx, balNetIdx]) {
    for (let col = 1; col <= 6; col++) {
      ws.getCell(rIdx, col).border = {
        top: rIdx === balNetIdx ? medDarkBorder : thinBorder,
        bottom: rIdx === balNetIdx ? medDarkBorder : thinBorder,
        left: col === 1 ? medDarkBorder : col === 6 ? thinBorder : undefined,
        right: col === 6 ? medDarkBorder : undefined,
      };
    }
  }
}

/**
 * Export transactions to formatted Excel workbook (Receipt vs Payment side-by-side table + Balance Cash)
 */
export async function exportToExcel(transactions: Transaction[]) {
  const validTxs = Array.isArray(transactions) ? transactions : [];
  const touchesRegister = (t: Transaction, register: CashRegisterKey) =>
    t.register === register ||
    (t.type === 'transfer' &&
      (() => {
        const legs = resolveTransferRegisters(t);
        return Boolean(legs && (legs.source === register || legs.destination === register));
      })());
  const ticketTx = validTxs.filter((t) => t && touchesRegister(t, 'ticket_counter'));
  const superTx = validTxs.filter((t) => t && touchesRegister(t, 'supermarket'));
  const cashRegisterTxs = validTxs.filter((t) => t && t.register !== 'bank_payment');

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Desert Extreme Adventure';
  workbook.created = new Date();

  buildReceiptPaymentWorksheet(
    workbook,
    'Ticket Counter',
    'Ticket Counter Cashbook — Receipt & Payment Report',
    ticketTx,
    'ticket_counter'
  );

  buildReceiptPaymentWorksheet(
    workbook,
    'Supermarket',
    'Supermarket Cashbook — Receipt & Payment Report',
    superTx,
    'supermarket'
  );

  buildReceiptPaymentWorksheet(
    workbook,
    'Combined Report',
    'Combined Cash Registers — Receipt & Payment Report',
    cashRegisterTxs
  );

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `Desert_Extreme_Adventure_Cash_Report_${new Date().toISOString().split('T')[0]}.xlsx`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
