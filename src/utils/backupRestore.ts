import * as XLSX from 'xlsx';
import {
  Account,
  CounterKey,
  CounterSaleRecord,
  JournalEntryLine,
  StaffExpenseAdvanceRecord,
  StaffMember,
  Transaction,
  TransactionType,
  VatStatus,
} from '../types/accounting';
import { generateJournalEntries } from './accountingEngine';
import { normalizeIsoDate, parseFlexibleDateCell } from './multiEntryParser';

export const BACKUP_SCHEMA_VERSION = 1;
export const BACKUP_APP_ID = 'DesertExtremeCashLedger';
const BACKUP_SNAPSHOTS_KEY = 'dxa_cashledger_backup_snapshots_v1';
const LAST_BACKUP_META_KEY = 'dxa_cashledger_last_backup_v1';
const MAX_LOCAL_SNAPSHOTS = 8;

export interface BackupModuleSelection {
  transactions: boolean;
  counterSales: boolean;
  staffMembers: boolean;
  chartAccounts: boolean;
  staffExpenseAdvances: boolean;
}

export interface BackupSummary {
  transactions: number;
  postedTransactions: number;
  reversedTransactions: number;
  counterSales: number;
  staffMembers: number;
  chartAccounts: number;
  staffExpenseAdvances: number;
}

export interface BackupDataSet {
  transactions: Transaction[];
  counterSales: CounterSaleRecord[];
  staffMembers: StaffMember[];
  chartAccounts: Account[];
  staffExpenseAdvances: StaffExpenseAdvanceRecord[];
}

export interface BackupPayloadV1 {
  schemaVersion: 1;
  app: typeof BACKUP_APP_ID;
  createdAt: string;
  exportedBy: string;
  summary: BackupSummary;
  data: BackupDataSet;
}

export interface ParsedBackupResult {
  format: 'json' | 'excel';
  payload: BackupPayloadV1;
  warnings: string[];
  detectedSheets: string[];
  presentModules: BackupModuleSelection;
}

export interface BackupModuleDiff {
  incoming: number;
  newCount: number;
  existingCount: number;
}

export interface BackupDiffReport {
  transactions: BackupModuleDiff;
  counterSales: BackupModuleDiff;
  staffMembers: BackupModuleDiff;
  chartAccounts: BackupModuleDiff;
  staffExpenseAdvances: BackupModuleDiff;
}

export interface LocalBackupSnapshot {
  id: string;
  label: string;
  reason: 'manual' | 'before_reverse' | 'before_restore';
  createdAt: string;
  summary: BackupSummary;
  payload: BackupPayloadV1;
}

export interface LastBackupMeta {
  format: 'json' | 'excel' | 'snapshot';
  createdAt: string;
  totalRecords: number;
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
const VALID_ACCOUNT_TYPES = new Set<Account['type']>([
  'asset',
  'liability',
  'equity',
  'revenue',
  'expense',
]);
const VALID_COUNTERS = new Set<CounterKey>([
  'supermarket',
  'photo',
  'cafe',
  'juice',
  'popCorn',
  'iceCream',
  'necklace',
  'sandArt',
]);
const VALID_ADVANCE_STATUS = new Set<StaffExpenseAdvanceRecord['status']>([
  'open',
  'partially_settled',
  'settled',
]);

function round2(n: unknown, fallback = 0): number {
  const num = Number(n);
  if (!Number.isFinite(num)) return fallback;
  return Math.round(num * 100) / 100;
}

function parseNumCell(val: unknown, fallback = 0): number {
  if (typeof val === 'number' && Number.isFinite(val)) return round2(val, fallback);
  const cleaned = String(val ?? '')
    .replace(/aed/gi, '')
    .replace(/,/g, '')
    .trim();
  if (!cleaned) return fallback;
  const num = Number(cleaned);
  return Number.isFinite(num) ? round2(num, fallback) : fallback;
}

function parseBoolCell(val: unknown, fallback = true): boolean {
  if (typeof val === 'boolean') return val;
  const s = String(val ?? '').trim().toLowerCase();
  if (['true', 'yes', '1', 'active'].includes(s)) return true;
  if (['false', 'no', '0', 'inactive'].includes(s)) return false;
  return fallback;
}

function sanitizeId(raw: unknown, prefix: string, idx: number): string {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 128);
  return cleaned || `${prefix}_${Date.now()}_${idx}`;
}

function safeDate(raw: unknown, fallbackDate: string): string {
  const norm = normalizeIsoDate(raw);
  if (norm) return norm;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 20000 && raw < 80000) {
    // Excel serial date fallback
    const utcDays = Math.floor(raw - 25569);
    const d = new Date(utcDays * 86400 * 1000);
    if (!Number.isNaN(d.getTime())) {
      return d.toISOString().split('T')[0];
    }
  }
  return parseFlexibleDateCell(String(raw ?? ''), fallbackDate);
}

function computeSummary(data: BackupDataSet): BackupSummary {
  let posted = 0;
  let reversed = 0;
  for (const tx of data.transactions) {
    if (tx.status === 'reversed') reversed += 1;
    else posted += 1;
  }
  return {
    transactions: data.transactions.length,
    postedTransactions: posted,
    reversedTransactions: reversed,
    counterSales: data.counterSales.length,
    staffMembers: data.staffMembers.length,
    chartAccounts: data.chartAccounts.length,
    staffExpenseAdvances: data.staffExpenseAdvances.length,
  };
}

export function buildBackupPayload(
  data: Partial<BackupDataSet>,
  exportedBy = 'User'
): BackupPayloadV1 {
  const normalizedData: BackupDataSet = {
    transactions: Array.isArray(data.transactions) ? data.transactions : [],
    counterSales: Array.isArray(data.counterSales) ? data.counterSales : [],
    staffMembers: Array.isArray(data.staffMembers) ? data.staffMembers : [],
    chartAccounts: Array.isArray(data.chartAccounts) ? data.chartAccounts : [],
    staffExpenseAdvances: Array.isArray(data.staffExpenseAdvances) ? data.staffExpenseAdvances : [],
  };

  return {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    app: BACKUP_APP_ID,
    createdAt: new Date().toISOString(),
    exportedBy: String(exportedBy || 'User').slice(0, 120),
    summary: computeSummary(normalizedData),
    data: normalizedData,
  };
}

function normalizeTransactionRecord(raw: Record<string, unknown>, idx: number, today: string): Transaction | null {
  const rawDesc = String(raw.description ?? '').trim();
  const rawAmount = raw.amount;
  if (!rawDesc && (rawAmount === undefined || rawAmount === '' || rawAmount === null)) {
    return null;
  }

  const id = sanitizeId(raw.id, 'bkp_tx', idx);
  const date = safeDate(raw.date, today);
  const regRaw = String(raw.register ?? 'ticket_counter').trim().toLowerCase().replace(/[\s-]+/g, '_');
  const regMapped =
    regRaw === 'bank' || regRaw === 'bank_payments'
      ? 'bank_payment'
      : regRaw === 'owner' || regRaw === 'owner_capital' || regRaw === 'owner_/_general'
        ? 'general'
        : regRaw;
  const register: Transaction['register'] = VALID_REGISTERS.has(regMapped as Transaction['register'])
    ? (regMapped as Transaction['register'])
    : 'ticket_counter';

  const typeRaw = String(raw.type ?? 'expense').trim().toLowerCase().replace(/[\s-]+/g, '_');
  const type: TransactionType = VALID_TYPES.has(typeRaw as TransactionType)
    ? (typeRaw as TransactionType)
    : 'expense';

  const amount = parseNumCell(raw.amount, 0);
  const vatRaw = String(raw.vatStatus ?? 'no_vat').trim().toLowerCase().replace(/[\s-]+/g, '_');
  const vatStatus: VatStatus = VALID_VAT_STATUS.has(vatRaw as VatStatus)
    ? (vatRaw as VatStatus)
    : 'no_vat';
  const vatPercentage = Math.min(100, Math.max(0, parseNumCell(raw.vatPercentage, 0)));
  const vatAmount = Math.max(0, parseNumCell(raw.vatAmount, 0));
  const totalPaid =
    raw.totalPaid !== undefined && raw.totalPaid !== '' && raw.totalPaid !== null
      ? parseNumCell(raw.totalPaid, amount)
      : amount;

  const sourceAccount = String(raw.sourceAccount || 'Ticket Counter Cash').trim().slice(0, 120) || 'Ticket Counter Cash';
  const targetAccount = String(raw.targetAccount || 'Operating Expense').trim().slice(0, 120) || 'Operating Expense';
  const statusRaw = String(raw.status ?? 'posted').trim().toLowerCase();
  const status: Transaction['status'] = statusRaw === 'reversed' ? 'reversed' : 'posted';

  const advActionRaw = String(raw.advanceAction ?? '').trim().toLowerCase();
  const advanceAction = VALID_ADVANCE_ACTIONS.has(
    advActionRaw as 'advance_given' | 'bill_against_advance' | 'advance_returned'
  )
    ? (advActionRaw as 'advance_given' | 'bill_against_advance' | 'advance_returned')
    : undefined;

  let journalEntries: JournalEntryLine[] = [];
  if (Array.isArray(raw.journalEntries)) {
    journalEntries = raw.journalEntries
      .filter((j): j is Record<string, unknown> => Boolean(j && typeof j === 'object'))
      .map((j) => ({
        debitAccount: String(j.debitAccount || targetAccount).trim().slice(0, 120) || targetAccount,
        creditAccount: String(j.creditAccount || sourceAccount).trim().slice(0, 120) || sourceAccount,
        amount: parseNumCell(j.amount, amount),
      }));
  } else if (typeof raw.journalEntries === 'string' && raw.journalEntries.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(raw.journalEntries) as unknown;
      if (Array.isArray(parsed)) {
        journalEntries = parsed
          .filter((j): j is Record<string, unknown> => Boolean(j && typeof j === 'object'))
          .map((j) => ({
            debitAccount: String(j.debitAccount || targetAccount).trim().slice(0, 120) || targetAccount,
            creditAccount: String(j.creditAccount || sourceAccount).trim().slice(0, 120) || sourceAccount,
            amount: parseNumCell(j.amount, amount),
          }));
      }
    } catch {
      journalEntries = [];
    }
  }
  if (journalEntries.length === 0) {
    journalEntries = generateJournalEntries(type, sourceAccount, targetAccount, amount);
  }

  const category = String(raw.category || 'General').trim().slice(0, 120) || 'General';
  const isDamageChargesReceived = category.toLowerCase() === 'damage charges received';
  const staffName = isDamageChargesReceived
    ? undefined
    : String(raw.staffName || '').trim().slice(0, 120) || undefined;

  return {
    id,
    timestamp: String(raw.timestamp || `${date}T12:00:00.000Z`).trim().slice(0, 64),
    date,
    register,
    type,
    sourceAccount,
    targetAccount,
    amount,
    description: (rawDesc || `${category} (${date})`).slice(0, 300),
    category,
    subCategory: String(raw.subCategory || '').trim().slice(0, 120) || undefined,
    staffName,
    advanceAction,
    advanceTransactionId: String(raw.advanceTransactionId || '').trim().slice(0, 128) || undefined,
    vatStatus,
    vatPercentage,
    vatAmount,
    totalPaid,
    supplierName: String(raw.supplierName || '').trim().slice(0, 120) || undefined,
    invoiceNumber: String(raw.invoiceNumber || '').trim().slice(0, 80) || undefined,
    referenceId: String(raw.referenceId || '').trim().slice(0, 80) || undefined,
    status,
    journalEntries,
    createdBy: String(raw.createdBy || 'Backup Restore').trim().slice(0, 120) || 'Backup Restore',
  };
}

function normalizeCounterSaleRecord(raw: Record<string, unknown>, idx: number, today: string): CounterSaleRecord | null {
  if (!raw.date && raw.grossTotal === undefined && raw.cashSale === undefined) return null;
  const counterRaw = String(raw.counter ?? '').trim();
  const counter = VALID_COUNTERS.has(counterRaw as CounterKey) ? (counterRaw as CounterKey) : undefined;
  return {
    id: sanitizeId(raw.id, 'bkp_cs', idx),
    date: safeDate(raw.date, today),
    counter,
    cashSale: raw.cashSale !== undefined && raw.cashSale !== '' ? parseNumCell(raw.cashSale, 0) : undefined,
    cardSale: raw.cardSale !== undefined && raw.cardSale !== '' ? parseNumCell(raw.cardSale, 0) : undefined,
    entryFee: raw.entryFee !== undefined && raw.entryFee !== '' ? parseNumCell(raw.entryFee, 0) : undefined,
    dailyWages: raw.dailyWages !== undefined && raw.dailyWages !== '' ? parseNumCell(raw.dailyWages, 0) : undefined,
    supermarket: Math.max(0, parseNumCell(raw.supermarket, 0)),
    photo: Math.max(0, parseNumCell(raw.photo, 0)),
    cafe: Math.max(0, parseNumCell(raw.cafe, 0)),
    juice: Math.max(0, parseNumCell(raw.juice, 0)),
    popCorn: Math.max(0, parseNumCell(raw.popCorn, 0)),
    iceCream: Math.max(0, parseNumCell(raw.iceCream, 0)),
    necklace: raw.necklace !== undefined && raw.necklace !== '' ? Math.max(0, parseNumCell(raw.necklace, 0)) : undefined,
    sandArt: raw.sandArt !== undefined && raw.sandArt !== '' ? Math.max(0, parseNumCell(raw.sandArt, 0)) : undefined,
    grossTotal: Math.max(0, parseNumCell(raw.grossTotal, 0)),
    guideCommission: Math.max(0, parseNumCell(raw.guideCommission, 0)),
    staffCommissionRate: Math.min(100, Math.max(0, parseNumCell(raw.staffCommissionRate, 0))),
    staffCommission: Math.max(0, parseNumCell(raw.staffCommission, 0)),
    emergencyFund: Math.max(0, parseNumCell(raw.emergencyFund, 0)),
    pettyCashTicketToSupermarket: Math.max(0, parseNumCell(raw.pettyCashTicketToSupermarket, 0)),
    openingCarryForward:
      raw.openingCarryForward !== undefined && raw.openingCarryForward !== ''
        ? parseNumCell(raw.openingCarryForward, 0)
        : undefined,
    netCounterSales: parseNumCell(raw.netCounterSales, 0),
    cashHandoverTotal: parseNumCell(raw.cashHandoverTotal, 0),
    notes: String(raw.notes ?? '').trim().slice(0, 300),
  };
}

function normalizeStaffRecord(raw: Record<string, unknown>, idx: number): StaffMember | null {
  const name = String(raw.name ?? '').trim().slice(0, 120);
  if (!name) return null;
  return {
    id: sanitizeId(raw.id, 'bkp_staff', idx),
    name,
    designation: String(raw.designation ?? '').trim().slice(0, 80),
    monthlySalary: Math.max(0, parseNumCell(raw.monthlySalary, 0)),
    active: parseBoolCell(raw.active, true),
  };
}

function normalizeAccountRecord(raw: Record<string, unknown>, idx: number): Account | null {
  const name = String(raw.name ?? '').trim().slice(0, 120);
  if (!name) return null;
  const typeRaw = String(raw.type ?? 'expense').trim().toLowerCase();
  const type: Account['type'] = VALID_ACCOUNT_TYPES.has(typeRaw as Account['type'])
    ? (typeRaw as Account['type'])
    : 'expense';
  return {
    id: sanitizeId(raw.id, 'bkp_acc', idx),
    name,
    type,
    register: String(raw.register ?? 'all').trim().slice(0, 40) || 'all',
    active: parseBoolCell(raw.active, true),
  };
}

function normalizeAdvanceRecord(
  raw: Record<string, unknown>,
  idx: number,
  today: string
): StaffExpenseAdvanceRecord | null {
  const staffName = String(raw.staffName ?? '').trim().slice(0, 120);
  if (!staffName && raw.amount === undefined) return null;
  const id = sanitizeId(raw.id, 'bkp_adv', idx);
  const regRaw = String(raw.register ?? 'ticket_counter').trim().toLowerCase().replace(/[\s-]+/g, '_');
  const register: StaffExpenseAdvanceRecord['register'] = VALID_REGISTERS.has(
    regRaw as Transaction['register']
  )
    ? (regRaw as Transaction['register'])
    : 'ticket_counter';
  const statusRaw = String(raw.status ?? 'open').trim().toLowerCase();
  const status: StaffExpenseAdvanceRecord['status'] = VALID_ADVANCE_STATUS.has(
    statusRaw as StaffExpenseAdvanceRecord['status']
  )
    ? (statusRaw as StaffExpenseAdvanceRecord['status'])
    : 'open';
  return {
    id,
    date: safeDate(raw.date, today),
    staffName: staffName || 'Unassigned Staff',
    register,
    sourceAccount: String(raw.sourceAccount || 'Ticket Counter Cash').trim().slice(0, 120),
    amount: Math.max(0, parseNumCell(raw.amount, 0)),
    settledBillsAmount: Math.max(0, parseNumCell(raw.settledBillsAmount, 0)),
    returnedCashAmount: Math.max(0, parseNumCell(raw.returnedCashAmount, 0)),
    remainingBalance: parseNumCell(raw.remainingBalance, 0),
    status,
    purpose: String(raw.purpose || 'Staff Expense Advance').trim().slice(0, 300),
    linkedTransactionId: sanitizeId(raw.linkedTransactionId || id, 'tx', idx),
    createdBy: String(raw.createdBy || 'Backup Restore').trim().slice(0, 120),
  };
}

export function parseAndValidateBackupJson(rawText: string): ParsedBackupResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Invalid JSON file. Please select a valid CashLedger Pro JSON backup.');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Backup JSON must be an object containing ledger records.');
  }

  const obj = parsed as Record<string, unknown>;
  const root =
    obj.data && typeof obj.data === 'object' ? (obj.data as Record<string, unknown>) : obj;
  const today = new Date().toISOString().split('T')[0];
  const warnings: string[] = [];

  const rawTxs = Array.isArray(root.transactions) ? root.transactions : [];
  const rawCs = Array.isArray(root.counterSales) ? root.counterSales : [];
  const rawStaff = Array.isArray(root.staffMembers)
    ? root.staffMembers
    : Array.isArray(root.staff)
      ? root.staff
      : [];
  const rawAccounts = Array.isArray(root.chartAccounts)
    ? root.chartAccounts
    : Array.isArray(root.accounts)
      ? root.accounts
      : [];
  const rawAdv = Array.isArray(root.staffExpenseAdvances) ? root.staffExpenseAdvances : [];

  const transactions = rawTxs
    .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
    .map((r, i) => normalizeTransactionRecord(r, i, today))
    .filter((x): x is Transaction => x !== null);
  const counterSales = rawCs
    .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
    .map((r, i) => normalizeCounterSaleRecord(r, i, today))
    .filter((x): x is CounterSaleRecord => x !== null);
  const staffMembers = rawStaff
    .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
    .map((r, i) => normalizeStaffRecord(r, i))
    .filter((x): x is StaffMember => x !== null);
  const chartAccounts = rawAccounts
    .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
    .map((r, i) => normalizeAccountRecord(r, i))
    .filter((x): x is Account => x !== null);
  const staffExpenseAdvances = rawAdv
    .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
    .map((r, i) => normalizeAdvanceRecord(r, i, today))
    .filter((x): x is StaffExpenseAdvanceRecord => x !== null);

  if (
    transactions.length === 0 &&
    counterSales.length === 0 &&
    staffMembers.length === 0 &&
    chartAccounts.length === 0 &&
    staffExpenseAdvances.length === 0
  ) {
    throw new Error('No recognizable backup records were found in this JSON file.');
  }

  if (rawTxs.length !== transactions.length) {
    warnings.push(`Skipped ${rawTxs.length - transactions.length} incomplete transaction row(s).`);
  }

  const payload = buildBackupPayload(
    { transactions, counterSales, staffMembers, chartAccounts, staffExpenseAdvances },
    String(obj.exportedBy || 'JSON Backup Import')
  );
  if (typeof obj.createdAt === 'string' && obj.createdAt.trim()) {
    payload.createdAt = obj.createdAt.trim();
  }

  return {
    format: 'json',
    payload,
    warnings,
    detectedSheets: [],
    presentModules: {
      transactions: transactions.length > 0,
      counterSales: counterSales.length > 0,
      staffMembers: staffMembers.length > 0,
      chartAccounts: chartAccounts.length > 0,
      staffExpenseAdvances: staffExpenseAdvances.length > 0,
    },
  };
}

export function buildBackupExcelWorkbook(payload: BackupPayloadV1): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet([
      { Field: 'Application', Value: payload.app },
      { Field: 'Schema Version', Value: payload.schemaVersion },
      { Field: 'Exported At (ISO)', Value: payload.createdAt },
      { Field: 'Exported By', Value: payload.exportedBy },
      { Field: 'Transactions (Total)', Value: payload.summary.transactions },
      { Field: 'Transactions (Posted)', Value: payload.summary.postedTransactions },
      { Field: 'Transactions (Reversed)', Value: payload.summary.reversedTransactions },
      { Field: 'Counter Sales Records', Value: payload.summary.counterSales },
      { Field: 'Staff Directory Records', Value: payload.summary.staffMembers },
      { Field: 'Chart of Accounts Records', Value: payload.summary.chartAccounts },
      { Field: 'Expense Advance Records', Value: payload.summary.staffExpenseAdvances },
    ]),
    'Summary'
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      payload.data.transactions.map((t) => ({
        ID: t.id,
        Date: t.date,
        Timestamp: t.timestamp,
        Register: t.register,
        Type: t.type,
        'Source Account': t.sourceAccount,
        'Target Account': t.targetAccount,
        Category: t.category,
        'Sub-Category': t.subCategory || '',
        'Staff Name': t.staffName || '',
        'Advance Action': t.advanceAction || '',
        'Advance Transaction ID': t.advanceTransactionId || '',
        'Supplier Name': t.supplierName || '',
        'Invoice Number': t.invoiceNumber || '',
        'Reference ID': t.referenceId || '',
        Description: t.description,
        Amount: Number(t.amount) || 0,
        'VAT Status': t.vatStatus,
        'VAT Percentage': Number(t.vatPercentage) || 0,
        'VAT Amount': Number(t.vatAmount) || 0,
        'Total Paid': Number(t.totalPaid) || 0,
        Status: t.status,
        'Created By': t.createdBy || '',
        'Journal Entries': JSON.stringify(t.journalEntries || []),
      }))
    ),
    'Transactions'
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      payload.data.counterSales.map((r) => ({
        ID: r.id,
        Date: r.date,
        Counter: r.counter || '',
        'Cash Sale': Number(r.cashSale) || 0,
        'Card Sale': Number(r.cardSale) || 0,
        'Entry Fee': Number(r.entryFee) || 0,
        'Daily Wages': Number(r.dailyWages) || 0,
        Supermarket: Number(r.supermarket) || 0,
        Photo: Number(r.photo) || 0,
        Cafe: Number(r.cafe) || 0,
        Juice: Number(r.juice) || 0,
        'Pop Corn': Number(r.popCorn) || 0,
        'Ice Cream': Number(r.iceCream) || 0,
        Necklace: Number(r.necklace) || 0,
        'Sand Art': Number(r.sandArt) || 0,
        'Gross Total': Number(r.grossTotal) || 0,
        'Guide Commission': Number(r.guideCommission) || 0,
        'Staff Commission Rate': Number(r.staffCommissionRate) || 0,
        'Staff Commission': Number(r.staffCommission) || 0,
        'Emergency Fund': Number(r.emergencyFund) || 0,
        'Petty Cash TC to SM': Number(r.pettyCashTicketToSupermarket) || 0,
        'Opening Carry Forward': r.openingCarryForward ?? '',
        'Net Counter Sales': Number(r.netCounterSales) || 0,
        'Cash Handover Total': Number(r.cashHandoverTotal) || 0,
        Notes: r.notes || '',
      }))
    ),
    'Counter Sales'
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      payload.data.staffMembers.map((s) => ({
        ID: s.id,
        Name: s.name,
        Designation: s.designation || '',
        'Monthly Salary': Number(s.monthlySalary) || 0,
        Active: s.active !== false ? 'Yes' : 'No',
      }))
    ),
    'Staff Directory'
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      payload.data.chartAccounts.map((a) => ({
        ID: a.id,
        Name: a.name,
        Type: a.type,
        Register: a.register || 'all',
        Active: a.active !== false ? 'Yes' : 'No',
      }))
    ),
    'Chart of Accounts'
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      payload.data.staffExpenseAdvances.map((a) => ({
        ID: a.id,
        Date: a.date,
        'Staff Name': a.staffName,
        Register: a.register,
        'Source Account': a.sourceAccount,
        Amount: Number(a.amount) || 0,
        'Settled Bills Amount': Number(a.settledBillsAmount) || 0,
        'Returned Cash Amount': Number(a.returnedCashAmount) || 0,
        'Remaining Balance': Number(a.remainingBalance) || 0,
        Status: a.status,
        Purpose: a.purpose,
        'Linked Transaction ID': a.linkedTransactionId,
        'Created By': a.createdBy,
      }))
    ),
    'Expense Advances'
  );

  return wb;
}

function normKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function mapRowByAliases(row: Record<string, unknown>, aliases: Record<string, string[]>): Record<string, unknown> {
  const byNorm = new Map<string, unknown>();
  for (const [k, v] of Object.entries(row)) {
    byNorm.set(normKey(k), v);
  }
  const out: Record<string, unknown> = {};
  for (const [target, keys] of Object.entries(aliases)) {
    for (const candidate of keys) {
      const val = byNorm.get(normKey(candidate));
      if (val !== undefined && val !== null) {
        out[target] = val;
        break;
      }
    }
  }
  return out;
}

const TX_HEADER_ALIASES: Record<string, string[]> = {
  id: ['id', 'txid', 'transactionid'],
  date: ['date', 'txdate', 'transactiondate'],
  timestamp: ['timestamp', 'createdat', 'datetime'],
  register: ['register', 'cashbook', 'source'],
  type: ['type', 'transactiontype', 'entrytype'],
  sourceAccount: ['sourceaccount', 'fromaccount', 'paidfrom'],
  targetAccount: ['targetaccount', 'toaccount'],
  category: ['category', 'account', 'accountingcategory'],
  subCategory: ['subcategory', 'sub_category'],
  staffName: ['staffname', 'staff', 'employee', 'employeename'],
  advanceAction: ['advanceaction'],
  advanceTransactionId: ['advancetransactionid', 'advanceid'],
  supplierName: ['suppliername', 'supplier', 'vendor', 'payee'],
  invoiceNumber: ['invoicenumber', 'invoice', 'invno', 'invoiceno'],
  referenceId: ['referenceid', 'reference', 'refid', 'ref'],
  description: ['description', 'particulars', 'details', 'memo', 'notes'],
  amount: ['amount', 'amountaed', 'total', 'value'],
  vatStatus: ['vatstatus'],
  vatPercentage: ['vatpercentage', 'vatpercent', 'vatrate'],
  vatAmount: ['vatamount', 'vat', 'vataed'],
  totalPaid: ['totalpaid', 'gross', 'grossamount'],
  status: ['status', 'entrystatus'],
  createdBy: ['createdby'],
  journalEntries: ['journalentries', 'journal'],
};

const CS_HEADER_ALIASES: Record<string, string[]> = {
  id: ['id', 'recordid'],
  date: ['date'],
  counter: ['counter'],
  cashSale: ['cashsale', 'cash'],
  cardSale: ['cardsale', 'card'],
  entryFee: ['entryfee'],
  dailyWages: ['dailywages'],
  supermarket: ['supermarket'],
  photo: ['photo'],
  cafe: ['cafe'],
  juice: ['juice'],
  popCorn: ['popcorn'],
  iceCream: ['icecream'],
  necklace: ['necklace'],
  sandArt: ['sandart'],
  grossTotal: ['grosstotal', 'totalsale', 'gross'],
  guideCommission: ['guidecommission', 'guidecomm'],
  staffCommissionRate: ['staffcommissionrate', 'staffcommrate'],
  staffCommission: ['staffcommission', 'staffcomm'],
  emergencyFund: ['emergencyfund'],
  pettyCashTicketToSupermarket: ['pettycashtctosm', 'pettycashtickettosupermarket', 'pettyhandover'],
  openingCarryForward: ['openingcarryforward', 'carryforward'],
  netCounterSales: ['netcountersales', 'netsale'],
  cashHandoverTotal: ['cashhandovertotal', 'cashhandover'],
  notes: ['notes'],
};

const STAFF_HEADER_ALIASES: Record<string, string[]> = {
  id: ['id', 'staffid'],
  name: ['name', 'staffname', 'employeename'],
  designation: ['designation', 'role', 'position'],
  monthlySalary: ['monthlysalary', 'salary'],
  active: ['active', 'isactive'],
};

const ACCOUNT_HEADER_ALIASES: Record<string, string[]> = {
  id: ['id', 'accountid'],
  name: ['name', 'accountname', 'category'],
  type: ['type', 'accounttype'],
  register: ['register'],
  active: ['active', 'isactive'],
};

const ADV_HEADER_ALIASES: Record<string, string[]> = {
  id: ['id', 'advanceid'],
  date: ['date'],
  staffName: ['staffname', 'staff', 'employee'],
  register: ['register'],
  sourceAccount: ['sourceaccount'],
  amount: ['amount', 'issued'],
  settledBillsAmount: ['settledbillsamount', 'settledbills', 'billssettled'],
  returnedCashAmount: ['returnedcashamount', 'returnedcash', 'cashreturned'],
  remainingBalance: ['remainingbalance', 'openbalance', 'balance'],
  status: ['status'],
  purpose: ['purpose', 'notes', 'description'],
  linkedTransactionId: ['linkedtransactionid', 'txid'],
  createdBy: ['createdby'],
};

export function parseBackupFromExcelArrayBuffer(buffer: ArrayBuffer): ParsedBackupResult {
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(buffer, { type: 'array' });
  } catch {
    throw new Error('Could not read Excel file. Please upload a valid .xlsx or .xls backup file.');
  }

  const sheetNames = wb.SheetNames || [];
  if (sheetNames.length === 0) {
    throw new Error('The uploaded Excel file contains no sheets.');
  }

  const findSheet = (candidates: string[]): string | undefined =>
    sheetNames.find((name) => candidates.includes(normKey(name)));

  const today = new Date().toISOString().split('T')[0];
  const warnings: string[] = [];

  const readSheetObjects = (sheetName: string): Record<string, unknown>[] => {
    const ws = wb.Sheets[sheetName];
    if (!ws) return [];
    return XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });
  };

  let txSheet = findSheet(['transactions', 'alltransactions', 'ledger', 'mastertransactions']);
  const csSheet = findSheet(['countersales', 'countersalesreport']);
  const staffSheet = findSheet(['staffdirectory', 'staff', 'employees']);
  const accSheet = findSheet(['chartofaccounts', 'accounts']);
  const advSheet = findSheet(['expenseadvances', 'staffexpenseadvances', 'advances']);

  // Fallback for single-sheet transaction Excel imports
  if (!txSheet && !csSheet && !staffSheet && !accSheet && !advSheet) {
    txSheet = sheetNames.find((s) => normKey(s) !== 'summary') || sheetNames[0];
    warnings.push(`No standard backup sheet names found; reading "${txSheet}" as Transactions.`);
  }

  const transactions: Transaction[] = [];
  if (txSheet) {
    const rows = readSheetObjects(txSheet);
    rows.forEach((row, idx) => {
      const mapped = mapRowByAliases(row, TX_HEADER_ALIASES);
      const norm = normalizeTransactionRecord(mapped, idx, today);
      if (norm) transactions.push(norm);
    });
  }

  const counterSales: CounterSaleRecord[] = [];
  if (csSheet) {
    const rows = readSheetObjects(csSheet);
    rows.forEach((row, idx) => {
      const mapped = mapRowByAliases(row, CS_HEADER_ALIASES);
      const norm = normalizeCounterSaleRecord(mapped, idx, today);
      if (norm) counterSales.push(norm);
    });
  }

  const staffMembers: StaffMember[] = [];
  if (staffSheet) {
    const rows = readSheetObjects(staffSheet);
    rows.forEach((row, idx) => {
      const mapped = mapRowByAliases(row, STAFF_HEADER_ALIASES);
      const norm = normalizeStaffRecord(mapped, idx);
      if (norm) staffMembers.push(norm);
    });
  }

  const chartAccounts: Account[] = [];
  if (accSheet) {
    const rows = readSheetObjects(accSheet);
    rows.forEach((row, idx) => {
      const mapped = mapRowByAliases(row, ACCOUNT_HEADER_ALIASES);
      const norm = normalizeAccountRecord(mapped, idx);
      if (norm) chartAccounts.push(norm);
    });
  }

  const staffExpenseAdvances: StaffExpenseAdvanceRecord[] = [];
  if (advSheet) {
    const rows = readSheetObjects(advSheet);
    rows.forEach((row, idx) => {
      const mapped = mapRowByAliases(row, ADV_HEADER_ALIASES);
      const norm = normalizeAdvanceRecord(mapped, idx, today);
      if (norm) staffExpenseAdvances.push(norm);
    });
  }

  if (
    transactions.length === 0 &&
    counterSales.length === 0 &&
    staffMembers.length === 0 &&
    chartAccounts.length === 0 &&
    staffExpenseAdvances.length === 0
  ) {
    throw new Error('No valid backup records were found in the uploaded Excel workbook.');
  }

  const payload = buildBackupPayload(
    { transactions, counterSales, staffMembers, chartAccounts, staffExpenseAdvances },
    'Excel Backup Import'
  );

  return {
    format: 'excel',
    payload,
    warnings,
    detectedSheets: sheetNames,
    presentModules: {
      transactions: transactions.length > 0,
      counterSales: counterSales.length > 0,
      staffMembers: staffMembers.length > 0,
      chartAccounts: chartAccounts.length > 0,
      staffExpenseAdvances: staffExpenseAdvances.length > 0,
    },
  };
}

export function exportBackupToExcel(payload: BackupPayloadV1, filename?: string): void {
  const wb = buildBackupExcelWorkbook(payload);
  const stamp = payload.createdAt.split('T')[0] || new Date().toISOString().split('T')[0];
  XLSX.writeFile(wb, filename || `CashLedger_Full_Backup_${stamp}.xlsx`);
  recordLastBackupExport('excel', payload.summary);
}

export function triggerJsonBackupDownload(payload: BackupPayloadV1, filename?: string): void {
  const stamp = payload.createdAt.split('T')[0] || new Date().toISOString().split('T')[0];
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename || `CashLedger_Full_Backup_${stamp}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
  recordLastBackupExport('json', payload.summary);
}

function diffById<T extends { id: string }>(existing: T[], incoming: T[]): BackupModuleDiff {
  const existingSet = new Set(existing.map((item) => item.id));
  let newCount = 0;
  let existingCount = 0;
  for (const item of incoming) {
    if (existingSet.has(item.id)) existingCount += 1;
    else newCount += 1;
  }
  return { incoming: incoming.length, newCount, existingCount };
}

export function computeBackupDiff(
  existing: BackupDataSet,
  incoming: BackupDataSet
): BackupDiffReport {
  return {
    transactions: diffById(existing.transactions, incoming.transactions),
    counterSales: diffById(existing.counterSales, incoming.counterSales),
    staffMembers: diffById(existing.staffMembers, incoming.staffMembers),
    chartAccounts: diffById(existing.chartAccounts, incoming.chartAccounts),
    staffExpenseAdvances: diffById(existing.staffExpenseAdvances, incoming.staffExpenseAdvances),
  };
}

// ---------- Local Browser Safety Snapshots (localStorage) ----------

export function recordLastBackupExport(
  format: LastBackupMeta['format'],
  summary: BackupSummary
): void {
  try {
    const meta: LastBackupMeta = {
      format,
      createdAt: new Date().toISOString(),
      totalRecords:
        summary.transactions +
        summary.counterSales +
        summary.staffMembers +
        summary.chartAccounts +
        summary.staffExpenseAdvances,
    };
    localStorage.setItem(LAST_BACKUP_META_KEY, JSON.stringify(meta));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadLastBackupMeta(): LastBackupMeta | null {
  try {
    const raw = localStorage.getItem(LAST_BACKUP_META_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LastBackupMeta;
    return parsed && typeof parsed.createdAt === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

export function loadLocalSnapshots(): LocalBackupSnapshot[] {
  try {
    const raw = localStorage.getItem(BACKUP_SNAPSHOTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as LocalBackupSnapshot[]) : [];
  } catch {
    return [];
  }
}

export function saveLocalSnapshot(
  label: string,
  payload: BackupPayloadV1,
  reason: LocalBackupSnapshot['reason'] = 'manual'
): LocalBackupSnapshot | null {
  const snapshot: LocalBackupSnapshot = {
    id: `snap_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    label: String(label || 'Manual Restore Point').trim().slice(0, 100),
    reason,
    createdAt: new Date().toISOString(),
    summary: payload.summary,
    payload,
  };

  let existing = loadLocalSnapshots();
  existing = [snapshot, ...existing].slice(0, MAX_LOCAL_SNAPSHOTS);

  while (existing.length > 0) {
    try {
      localStorage.setItem(BACKUP_SNAPSHOTS_KEY, JSON.stringify(existing));
      recordLastBackupExport('snapshot', payload.summary);
      return snapshot;
    } catch {
      // Prune oldest snapshot if localStorage is full
      existing = existing.slice(0, existing.length - 1);
    }
  }
  return null;
}

export function deleteLocalSnapshot(id: string): LocalBackupSnapshot[] {
  const next = loadLocalSnapshots().filter((s) => s.id !== id);
  try {
    localStorage.setItem(BACKUP_SNAPSHOTS_KEY, JSON.stringify(next));
  } catch {
    // Ignore
  }
  return next;
}
