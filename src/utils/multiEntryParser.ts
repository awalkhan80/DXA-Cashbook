import { Transaction, TransactionType } from '../types/accounting';

export type EntryRegister = 'ticket_counter' | 'supermarket' | 'bank_payment';

export interface MultiEntryDraftRow {
  rowKey: string;
  date: string;
  register: EntryRegister;
  type: TransactionType;
  category: string;
  description: string;
  amount: string;
}

export const CATEGORY_OPTIONS_BY_TYPE: Record<TransactionType, string[]> = {
  expense: [
    'Café Expenses',
    'Supermarket Operating Expense',
    'Buggy Fuel & Petrol',
    'Buggy Station Rent',
    'Buggy Station Rent (Advance)',
    'Buggy Station Rent (Payback)',
    'Buggy Repairs & Maintenance',
    'Buggy Station Maintenance',
    'Photo Studio Supplies',
    'Utilities & Water',
    'Printing & Stationery',
    'Staff Salary',
    'Staff Advance',
    'Staff Salary & Advances',
    'Staff Sales Commission',
    'Marketing & Customer Reviews',
    'Recovery & Towing Charges',
    'Tripa Vehicle Expense',
    'Popcorn Counter Settlement',
    'Owner Personal Drawings - Faran',
    'Supermarket Expense',
    'Supermarket Petty Cash',
    'Ticket Counter Minus Balance',
    'General Expenses',
  ],
  receipt: [
    'Buggy Rent Revenue',
    'Ticket Counter Sales Access Amount',
    'Supermarket Sales Revenue',
    'Owner Capital Injection',
    'Owner Cash Advance',
    'Capital & Funding Receipts',
    'Foreign Exchange Surplus',
    'Other Cash Receipt',
  ],
  bank_withdrawal: [
    'Bank Withdrawal',
    'Bank Cash Withdrawal — Main Account',
  ],
  counter_collection: [
    'Counter Collections — Café',
    'Counter Collections — Photo Studio',
    'Counter Collections — Popcorn',
    'Counter Collections — Ice Cream',
    'Counter Collections — Juice',
    'Counter Collections — Necklace',
  ],
  transfer: [
    'Inter-Register Petty Cash Transfer',
    'Supermarket Petty Cash',
    'Ticket Counter Cash Transfer',
  ],
  opening_balance: [
    'Opening Balance',
    'Opening Balance Equity',
  ],
  shortage: [
    'Counter Deficit Settlement',
    'Cash Shortage Adjustment',
  ],
  surplus: [
    'Cash Surplus Adjustment',
    'Foreign Exchange Surplus',
  ],
  reversal: [
    'Audit Reversal Adjustment',
  ],
};

const MONTH_MAP: Record<string, string> = {
  jan: '01',
  feb: '02',
  mar: '03',
  apr: '04',
  may: '05',
  jun: '06',
  jul: '07',
  aug: '08',
  sep: '09',
  oct: '10',
  nov: '11',
  dec: '12',
};

export function createRowKey(): string {
  return `row_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function createEmptyDraftRow(defaults: {
  date: string;
  register: EntryRegister;
  type: TransactionType;
  category?: string;
}): MultiEntryDraftRow {
  const catList = CATEGORY_OPTIONS_BY_TYPE[defaults.type] || CATEGORY_OPTIONS_BY_TYPE.expense;
  return {
    rowKey: createRowKey(),
    date: defaults.date,
    register: defaults.register,
    type: defaults.type,
    category: defaults.category || catList[0] || 'General Expenses',
    description: '',
    amount: '',
  };
}

export function parseFlexibleAmount(raw: string): number {
  const cleaned = String(raw || '')
    .replace(/AED/gi, '')
    .replace(/[,\s]/g, '')
    .trim();
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

function isValidCalendarYMD(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return false;
  }
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

function formatYMD(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function getTodayIsoDate(): string {
  const now = new Date();
  return formatYMD(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

export function normalizeIsoDate(raw: unknown): string | null {
  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) return null;
    const y = raw.getFullYear();
    const m = raw.getMonth() + 1;
    const d = raw.getDate();
    return isValidCalendarYMD(y, m, d) ? formatYMD(y, m, d) : null;
  }

  const s = String(raw ?? '').trim();
  if (!s) return null;

  // 1. YYYY-MM-DD, YYYY/MM/DD, YYYY.MM.DD (with optional ISO time suffix like T00:00:00Z)
  const isoPrefix = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/.exec(s);
  if (isoPrefix) {
    const y = Number(isoPrefix[1]);
    const m = Number(isoPrefix[2]);
    const d = Number(isoPrefix[3]);
    return isValidCalendarYMD(y, m, d) ? formatYMD(y, m, d) : null;
  }

  // 2. DD-MMM-YY(YY), DD MMM YY(YY), DD/MMM/YY(YY)
  const dMonY = /^(\d{1,2})[-\s/]([A-Za-z]{3,9})[-\s/,]+(\d{2,4})$/.exec(s);
  if (dMonY) {
    const monStr = MONTH_MAP[dMonY[2].slice(0, 3).toLowerCase()];
    if (monStr) {
      const y = dMonY[3].length === 2 ? Number(`20${dMonY[3]}`) : Number(dMonY[3]);
      const m = Number(monStr);
      const d = Number(dMonY[1]);
      return isValidCalendarYMD(y, m, d) ? formatYMD(y, m, d) : null;
    }
  }

  // 3. DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY or MM/DD/YYYY (when middle > 12)
  const slashOrDash = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/.exec(s);
  if (slashOrDash) {
    const p1 = Number(slashOrDash[1]);
    const p2 = Number(slashOrDash[2]);
    const y =
      slashOrDash[3].length === 2 ? Number(`20${slashOrDash[3]}`) : Number(slashOrDash[3]);
    const day = p2 > 12 ? p2 : p1;
    const month = p2 > 12 ? p1 : p2;
    return isValidCalendarYMD(y, month, day) ? formatYMD(y, month, day) : null;
  }

  // 4. Excel serial date number (e.g. 46366 -> 2026-12-10)
  if (/^\d{5}(?:\.\d+)?$/.test(s)) {
    const serial = Math.floor(Number(s));
    if (serial >= 20000 && serial <= 70000) {
      const excelEpochUtc = Date.UTC(1899, 11, 30);
      const dt = new Date(excelEpochUtc + serial * 86400000);
      const y = dt.getUTCFullYear();
      const m = dt.getUTCMonth() + 1;
      const d = dt.getUTCDate();
      if (isValidCalendarYMD(y, m, d)) return formatYMD(y, m, d);
    }
  }

  // 5. Month-name strings (e.g. "Dec 10, 2026")
  if (/[A-Za-z]{3}/.test(s)) {
    const parsed = new Date(s);
    if (!Number.isNaN(parsed.getTime())) {
      const y = parsed.getFullYear();
      const m = parsed.getMonth() + 1;
      const d = parsed.getDate();
      if (isValidCalendarYMD(y, m, d)) return formatYMD(y, m, d);
    }
  }

  return null;
}

export function isLikelyDateCell(raw: string): boolean {
  const s = String(raw || '').trim();
  if (!s) return false;
  if (/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}(?:[T\s].*)?$/.test(s)) return true;
  if (/^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}$/.test(s)) return true;
  if (/^\d{1,2}[-\s/][A-Za-z]{3,9}[-\s/,]+\d{2,4}$/.test(s)) return true;
  return false;
}

export function parseFlexibleDateCell(raw: string, fallbackDate: string): string {
  const safeFallback = normalizeIsoDate(fallbackDate) || getTodayIsoDate();
  return normalizeIsoDate(raw) || safeFallback;
}

export function parseRegisterCell(raw: string, fallback: EntryRegister): EntryRegister {
  const v = String(raw || '').trim().toLowerCase();
  if (!v) return fallback;
  if (v.includes('ticket') || v === 'tc') return 'ticket_counter';
  if (v.includes('super') || v.includes('market') || v === 'sm') return 'supermarket';
  if (v.includes('bank')) return 'bank_payment';
  return fallback;
}

export function parseTypeCell(raw: string, fallback: TransactionType): TransactionType {
  const v = String(raw || '').trim().toLowerCase();
  if (!v) return fallback;
  if (v.includes('receipt') || v.includes('sale') || v === 'in' || v === 'cash in') {
    return 'receipt';
  }
  if (v.includes('expense') || v.includes('payment') || v === 'out' || v === 'cash out') {
    return 'expense';
  }
  if (v.includes('withdraw')) return 'bank_withdrawal';
  if (v.includes('collection')) return 'counter_collection';
  if (v.includes('transfer')) return 'transfer';
  if (v.includes('opening')) return 'opening_balance';
  if (v.includes('short')) return 'shortage';
  if (v.includes('surplus')) return 'surplus';
  return fallback;
}

export function parsePastedExcelText(
  clipboardText: string,
  defaults: {
    date: string;
    register: EntryRegister;
    type: TransactionType;
  }
): MultiEntryDraftRow[] {
  const rawLines = String(clipboardText || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0);

  if (rawLines.length === 0) return [];

  const rows: MultiEntryDraftRow[] = [];

  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i];
    const cells = (line.includes('\t') ? line.split('\t') : line.split(',')).map((c) =>
      c.trim()
    );

    // Skip pasted header rows
    if (i === 0) {
      const joined = cells.join(' ').toLowerCase();
      if (
        (joined.includes('date') || joined.includes('particular')) &&
        (joined.includes('amount') || joined.includes('description'))
      ) {
        continue;
      }
    }

    let date = defaults.date;
    let register = defaults.register;
    let type = defaults.type;
    let category = (CATEGORY_OPTIONS_BY_TYPE[type] || CATEGORY_OPTIONS_BY_TYPE.expense)[0];
    let description = '';
    let amount = '';

    if (cells.length === 1) {
      const amt = parseFlexibleAmount(cells[0]);
      if (amt > 0) {
        amount = String(amt);
      } else {
        description = cells[0];
      }
    } else if (cells.length === 2) {
      const amt1 = parseFlexibleAmount(cells[1]);
      const amt0 = parseFlexibleAmount(cells[0]);
      if (amt1 > 0) {
        description = cells[0];
        amount = String(amt1);
      } else if (amt0 > 0) {
        amount = String(amt0);
        description = cells[1];
      } else {
        description = cells[0];
      }
    } else if (cells.length === 3) {
      if (isLikelyDateCell(cells[0])) {
        date = parseFlexibleDateCell(cells[0], defaults.date);
        description = cells[1];
        const amt = parseFlexibleAmount(cells[2]);
        amount = amt > 0 ? String(amt) : cells[2];
      } else {
        category = cells[0] || category;
        description = cells[1];
        const amt = parseFlexibleAmount(cells[2]);
        amount = amt > 0 ? String(amt) : cells[2];
      }
    } else if (cells.length === 4) {
      date = parseFlexibleDateCell(cells[0], defaults.date);
      category = cells[1] || category;
      description = cells[2];
      const amt = parseFlexibleAmount(cells[3]);
      amount = amt > 0 ? String(amt) : cells[3];
    } else if (cells.length === 5) {
      date = parseFlexibleDateCell(cells[0], defaults.date);
      type = parseTypeCell(cells[1], defaults.type);
      category = cells[2] || (CATEGORY_OPTIONS_BY_TYPE[type] || CATEGORY_OPTIONS_BY_TYPE.expense)[0];
      description = cells[3];
      const amt = parseFlexibleAmount(cells[4]);
      amount = amt > 0 ? String(amt) : cells[4];
    } else {
      date = parseFlexibleDateCell(cells[0], defaults.date);
      register = parseRegisterCell(cells[1], defaults.register);
      type = parseTypeCell(cells[2], defaults.type);
      category = cells[3] || (CATEGORY_OPTIONS_BY_TYPE[type] || CATEGORY_OPTIONS_BY_TYPE.expense)[0];
      description = cells[4];
      const amt = parseFlexibleAmount(cells[5]);
      amount = amt > 0 ? String(amt) : cells[5];
    }

    rows.push({
      rowKey: createRowKey(),
      date,
      register,
      type,
      category: category.slice(0, 120),
      description: description.slice(0, 300),
      amount,
    });
  }

  return rows;
}

export function resolveDoubleEntryAccounts(
  register: Transaction['register'],
  type: TransactionType,
  resolvedCategory: string,
  existingSourceAccount?: string
): { sourceAccount: string; targetAccount: string } {
  const registerCash =
    register === 'ticket_counter'
      ? 'Ticket Counter Cash'
      : register === 'bank_payment'
        ? existingSourceAccount || 'Company Bank Account'
        : register === 'general'
          ? existingSourceAccount || 'Capital From Owner'
          : 'Supermarket Cash';

  let sourceAccount = registerCash;
  let targetAccount = resolvedCategory;

  const existingSourceLower = String(existingSourceAccount || '').trim().toLowerCase();
  if (
    type === 'expense' &&
    (existingSourceLower === 'staff expense advance receivable' ||
      existingSourceLower === 'staff expense advance')
  ) {
    sourceAccount = 'Staff Expense Advance Receivable';
    targetAccount = resolvedCategory;
  } else if (register === 'bank_payment') {
    sourceAccount = existingSourceAccount || 'Company Bank Account';
    targetAccount = resolvedCategory;
  } else if (type === 'bank_withdrawal') {
    sourceAccount = 'Bank Account';
    targetAccount = registerCash;
  } else if (type === 'counter_collection' || type === 'receipt' || type === 'surplus') {
    sourceAccount = resolvedCategory;
    targetAccount = registerCash;
  } else if (type === 'transfer') {
    sourceAccount = registerCash;
    targetAccount =
      register === 'ticket_counter' ? 'Supermarket Cash' : 'Ticket Counter Cash';
  } else if (type === 'opening_balance') {
    sourceAccount = 'Opening Balance Equity';
    targetAccount = registerCash;
  } else if (type === 'shortage') {
    sourceAccount = registerCash;
    targetAccount = registerCash;
  }

  return { sourceAccount, targetAccount };
}

export function buildTransactionPayloadFromDraft(
  row: MultiEntryDraftRow
): Omit<Transaction, 'id' | 'timestamp' | 'status' | 'journalEntries'> {
  const amount = parseFlexibleAmount(row.amount);
  const available = CATEGORY_OPTIONS_BY_TYPE[row.type] || CATEGORY_OPTIONS_BY_TYPE.expense;
  const resolvedCategory = (row.category.trim() || available[0] || 'General Expenses').slice(0, 120);
  const { sourceAccount, targetAccount } = resolveDoubleEntryAccounts(
    row.register,
    row.type,
    resolvedCategory
  );

  return {
    date: parseFlexibleDateCell(row.date, getTodayIsoDate()),
    register: row.register,
    type: row.type,
    sourceAccount,
    targetAccount,
    amount,
    description: (row.description.trim() || `${resolvedCategory} entry`).slice(0, 300),
    category: resolvedCategory,
    vatStatus: 'no_vat',
    vatPercentage: 0,
    vatAmount: 0,
    totalPaid: amount,
    createdBy: 'User',
  };
}

export interface MasterSheetRow {
  rowKey: string;
  existingId?: string;
  date: string;
  register: Transaction['register'];
  type: TransactionType;
  category: string;
  description: string;
  supplierOrRef: string;
  amount: string;
  vatAmount: string;
  status: 'posted' | 'reversed';
}

export function transactionToMasterRow(tx: Transaction): MasterSheetRow {
  return {
    rowKey: `tx:${tx.id}`,
    existingId: tx.id,
    date: parseFlexibleDateCell(tx.date, getTodayIsoDate()),
    register: tx.register || 'supermarket',
    type: tx.type || 'expense',
    category: tx.category || 'General Expenses',
    description: tx.description || '',
    supplierOrRef: tx.supplierName || tx.referenceId || '',
    amount: String(Number(tx.amount) || 0),
    vatAmount: String(Number(tx.vatAmount) || 0),
    status: tx.status === 'reversed' ? 'reversed' : 'posted',
  };
}

export function isMasterRowModified(orig: Transaction, edited: MasterSheetRow): boolean {
  if (orig.status === 'reversed') return false;
  const origDate = normalizeIsoDate(orig.date) || String(orig.date || '').trim();
  const editDate = normalizeIsoDate(edited.date) || String(edited.date || '').trim();
  const origAmt = Math.round((Number(orig.amount) || 0) * 100) / 100;
  const editAmt = parseFlexibleAmount(edited.amount);
  const origVat = Math.round((Number(orig.vatAmount) || 0) * 100) / 100;
  const editVat = Math.max(0, parseFlexibleAmount(edited.vatAmount));
  const origRef = (orig.supplierName || orig.referenceId || '').trim();
  const editRef = edited.supplierOrRef.trim();

  return (
    origDate !== editDate ||
    orig.register !== edited.register ||
    orig.type !== edited.type ||
    (orig.category || '').trim() !== edited.category.trim() ||
    (orig.description || '').trim() !== edited.description.trim() ||
    origRef !== editRef ||
    Math.abs(origAmt - editAmt) >= 0.005 ||
    Math.abs(origVat - editVat) >= 0.005
  );
}

export function buildMasterSheetUpdatePatch(
  orig: Transaction,
  edited: MasterSheetRow
): Partial<Transaction> {
  const amount = parseFlexibleAmount(edited.amount);
  const available = CATEGORY_OPTIONS_BY_TYPE[edited.type] || CATEGORY_OPTIONS_BY_TYPE.expense;
  const category = (edited.category.trim() || available[0] || 'General Expenses').slice(0, 120);
  const description = (edited.description.trim() || `${category} entry`).slice(0, 300);
  const rawVat = Math.max(0, parseFlexibleAmount(edited.vatAmount));
  const vatAmount = Math.min(Math.max(0, amount), rawVat);
  const baseAmt = amount - vatAmount;
  const vatPercentage =
    vatAmount > 0 && baseAmt > 0
      ? Math.min(100, Math.max(0, Math.round((vatAmount / baseAmt) * 10000) / 100))
      : vatAmount > 0 && amount > 0
        ? Math.min(100, Math.max(0, Math.round((vatAmount / amount) * 10000) / 100))
        : 0;

  const { sourceAccount, targetAccount } = resolveDoubleEntryAccounts(
    edited.register,
    edited.type,
    category,
    edited.register === orig.register ? orig.sourceAccount : undefined
  );

  const refClean = edited.supplierOrRef.trim();
  const normalizedOrigDate = parseFlexibleDateCell(orig.date, getTodayIsoDate());
  const patch: Partial<Transaction> = {
    date: parseFlexibleDateCell(edited.date, normalizedOrigDate),
    register: edited.register,
    type: edited.type,
    category,
    description,
    sourceAccount,
    targetAccount,
    amount,
    totalPaid: amount,
    vatStatus: vatAmount > 0 ? 'included' : 'no_vat',
    vatPercentage,
    vatAmount,
  };

  if (orig.supplierName !== undefined || edited.register === 'bank_payment') {
    patch.supplierName = refClean.slice(0, 120);
  } else if (orig.referenceId !== undefined) {
    patch.referenceId = refClean.slice(0, 80);
  } else if (refClean) {
    patch.supplierName = refClean.slice(0, 120);
  }

  return patch;
}

export function buildMasterSheetCreatePayload(
  row: MasterSheetRow,
  id: string
): Partial<Transaction> {
  const amount = parseFlexibleAmount(row.amount);
  const available = CATEGORY_OPTIONS_BY_TYPE[row.type] || CATEGORY_OPTIONS_BY_TYPE.expense;
  const category = (row.category.trim() || available[0] || 'General Expenses').slice(0, 120);
  const description = (row.description.trim() || `${category} entry`).slice(0, 300);
  const rawVat = Math.max(0, parseFlexibleAmount(row.vatAmount));
  const vatAmount = Math.min(Math.max(0, amount), rawVat);
  const baseAmt = amount - vatAmount;
  const vatPercentage =
    vatAmount > 0 && baseAmt > 0
      ? Math.min(100, Math.max(0, Math.round((vatAmount / baseAmt) * 10000) / 100))
      : vatAmount > 0 && amount > 0
        ? Math.min(100, Math.max(0, Math.round((vatAmount / amount) * 10000) / 100))
        : 0;

  const { sourceAccount, targetAccount } = resolveDoubleEntryAccounts(
    row.register,
    row.type,
    category
  );

  const payload: Partial<Transaction> = {
    id,
    timestamp: new Date().toISOString(),
    date: parseFlexibleDateCell(row.date, getTodayIsoDate()),
    register: row.register,
    type: row.type,
    sourceAccount,
    targetAccount,
    amount,
    description,
    category,
    vatStatus: vatAmount > 0 ? 'included' : 'no_vat',
    vatPercentage,
    vatAmount,
    totalPaid: amount,
    status: 'posted',
    createdBy: 'Master Excel Sheet',
  };

  const refClean = row.supplierOrRef.trim();
  if (refClean) {
    payload.supplierName = refClean.slice(0, 120);
  }

  return payload;
}

export function sortTransactionsByDate(
  txs: Transaction[],
  order: 'asc' | 'desc' = 'asc'
): Transaction[] {
  const dir = order === 'asc' ? 1 : -1;
  const toUtcDayMs = (raw: string): number | null => {
    const iso = normalizeIsoDate(raw);
    if (!iso) return null;
    const [y, m, d] = iso.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };

  return txs.slice().sort((a, b) => {
    const msA = toUtcDayMs(a.date);
    const msB = toUtcDayMs(b.date);

    if (msA !== null && msB !== null) {
      if (msA !== msB) return (msA - msB) * dir;
    } else if (msA === null && msB !== null) {
      return 1; // push invalid/blank dates to bottom in both orders
    } else if (msA !== null && msB === null) {
      return -1;
    } else {
      const fallbackCmp = String(a.date || '').localeCompare(String(b.date || ''));
      if (fallbackCmp !== 0) return fallbackCmp * dir;
    }

    const tsA = Date.parse(String(a.timestamp || ''));
    const tsB = Date.parse(String(b.timestamp || ''));
    if (Number.isFinite(tsA) && Number.isFinite(tsB) && tsA !== tsB) {
      return (tsA - tsB) * dir;
    }

    const idA = String(a.id || '');
    const idB = String(b.id || '');
    if (idA === idB) return 0;
    return (idA < idB ? -1 : 1) * dir;
  });
}
