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

export function isLikelyDateCell(raw: string): boolean {
  const s = String(raw || '').trim();
  if (!s) return false;
  if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(s)) return true;
  if (/^\d{1,2}[-/]\d{1,2}[-/]\d{2,4}$/.test(s)) return true;
  if (/^\d{1,2}-[A-Za-z]{3}-\d{2,4}$/.test(s)) return true;
  return false;
}

export function parseFlexibleDateCell(raw: string, fallbackDate: string): string {
  const s = String(raw || '').trim();
  if (!s) return fallbackDate;

  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
  }

  const dMonYMatch = /^(\d{1,2})-([A-Za-z]{3})-(\d{2,4})$/.exec(s);
  if (dMonYMatch) {
    const mon = MONTH_MAP[dMonYMatch[2].toLowerCase()];
    if (mon) {
      const year = dMonYMatch[3].length === 2 ? `20${dMonYMatch[3]}` : dMonYMatch[3];
      return `${year}-${mon}-${dMonYMatch[1].padStart(2, '0')}`;
    }
  }

  const slashOrDash = /^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/.exec(s);
  if (slashOrDash) {
    const p1 = Number(slashOrDash[1]);
    const p2 = Number(slashOrDash[2]);
    const rawYear = slashOrDash[3].length === 2 ? `20${slashOrDash[3]}` : slashOrDash[3];
    // Prefer DD/MM/YYYY unless second part > 12 (MM/DD/YYYY)
    const day = p2 > 12 ? p2 : p1;
    const month = p2 > 12 ? p1 : p2;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${rawYear}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().split('T')[0];
  }

  return fallbackDate;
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
  register: EntryRegister,
  type: TransactionType,
  resolvedCategory: string,
  existingSourceAccount?: string
): { sourceAccount: string; targetAccount: string } {
  const registerCash =
    register === 'ticket_counter'
      ? 'Ticket Counter Cash'
      : register === 'bank_payment'
        ? existingSourceAccount || 'Company Bank Account'
        : 'Supermarket Cash';

  let sourceAccount = registerCash;
  let targetAccount = resolvedCategory;

  if (register === 'bank_payment') {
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
    date: row.date,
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
