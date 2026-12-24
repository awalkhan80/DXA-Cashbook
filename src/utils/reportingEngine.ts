import {
  PayrollPaymentSourceKey,
  StaffExpenseAdvanceRecord,
  StaffMember,
  Transaction,
  VatStatus,
} from '../types/accounting';
import { findExistingDuplicateIds, matchesAmountQuery } from './accountingEngine';
import {
  getPayrollPaymentSourceKey,
  isPayrollTransaction,
  PAYROLL_PAYMENT_SOURCES,
} from '../data/defaultStaff';
import { getVisiblePartyLabel } from '../data/defaultAccounts';
import {
  computeStaffAdvanceLedger,
  isAdvanceGivenTx,
  isAdvanceReturnedTx,
  isBillAgainstAdvanceTx,
  isTrackOnlyAdvanceTx,
} from './staffExpenseAdvances';

export type ReportRegisterFilter =
  | 'all'
  | 'ticket_counter'
  | 'supermarket'
  | 'bank_payment'
  | 'general';

export type ReportFlowFilter =
  | 'all'
  | 'receipts'
  | 'payments'
  | 'transfers'
  | 'adjustments'
  | 'advances'
  | 'settled_bills';

export type ReportDatePreset = 'all' | 'today' | 'last_7_days' | 'this_month' | 'last_month';

export type ReportFlowClassification =
  | 'receipt'
  | 'payment'
  | 'bill_against_advance'
  | 'track_only_advance';

export interface ComprehensiveReportFilters {
  startDate?: string;
  endDate?: string;
  selectedCategories?: string[];
  subCategory?: string;
  register?: ReportRegisterFilter;
  flow?: ReportFlowFilter;
  staffName?: string;
  supplierName?: string;
  vatStatus?: 'all' | VatStatus;
  txType?: 'all' | Transaction['type'];
  invoiceFilter?: 'all' | 'has_invoice' | 'missing_invoice';
  dayOfWeek?: 'all' | '0' | '1' | '2' | '3' | '4' | '5' | '6';
  onlyDuplicates?: boolean;
  includeReversed?: boolean;
  search?: string;
  amountQuery?: string;
}

export interface ReportCategoryRow {
  category: string;
  count: number;
  receipts: number;
  payments: number;
  settledBills: number;
  net: number;
  volume: number;
  sharePct: number;
}

export interface ReportDailyRow {
  date: string;
  count: number;
  receipts: number;
  payments: number;
  settledBills: number;
  dailyNet: number;
  runningBalance: number;
}

export interface ReportRegisterRow {
  register: Exclude<ReportRegisterFilter, 'all'>;
  label: string;
  count: number;
  receipts: number;
  payments: number;
  settledBills: number;
  net: number;
}

export interface ComprehensiveReportResult {
  filteredTransactions: Transaction[];
  totals: {
    receipts: number;
    payments: number;
    net: number;
    settledBills: number;
    trackOnlyAdvances: number;
    postedCount: number;
    reversedCount: number;
    averageOutflow: number;
    largestOutflow: Transaction | null;
  };
  categoryRows: ReportCategoryRow[];
  dailyRows: ReportDailyRow[];
  registerRows: ReportRegisterRow[];
  advanceLedger: ReturnType<typeof computeStaffAdvanceLedger>;
}

const REGISTER_LABELS: Record<Exclude<ReportRegisterFilter, 'all'>, string> = {
  ticket_counter: 'Ticket Counter',
  supermarket: 'Supermarket',
  bank_payment: 'Bank Payments',
  general: 'Owner / General',
};

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

/**
 * Classifies a transaction consistently with calculateBalances():
 * - bill_against_advance settles against an advance receivable (does NOT deduct cash drawers again)
 * - track_only_advance tracks staff advance balance without deducting cash or owner capital
 */
export function classifyReportFlow(tx: Transaction): ReportFlowClassification {
  if (isBillAgainstAdvanceTx(tx)) {
    return 'bill_against_advance';
  }
  if (isTrackOnlyAdvanceTx(tx) && isAdvanceGivenTx(tx)) {
    return 'track_only_advance';
  }
  if (
    tx.type === 'opening_balance' ||
    tx.type === 'bank_withdrawal' ||
    tx.type === 'receipt' ||
    tx.type === 'counter_collection' ||
    tx.type === 'surplus' ||
    (tx.type === 'transfer' && tx.register === 'supermarket')
  ) {
    return 'receipt';
  }
  return 'payment';
}

export function isReportReceipt(tx: Transaction): boolean {
  return classifyReportFlow(tx) === 'receipt';
}

export function formatRegisterLabel(register: Transaction['register']): string {
  return REGISTER_LABELS[register] || register;
}

function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getReportDatePresetRange(
  preset: ReportDatePreset,
  referenceDate?: Date
): { startDate: string; endDate: string } {
  const now = referenceDate ? new Date(referenceDate) : new Date();
  if (preset === 'all') {
    return { startDate: '', endDate: '' };
  }
  if (preset === 'today') {
    const today = toIsoDate(now);
    return { startDate: today, endDate: today };
  }
  if (preset === 'last_7_days') {
    const start = new Date(now);
    start.setDate(start.getDate() - 6);
    return { startDate: toIsoDate(start), endDate: toIsoDate(now) };
  }
  if (preset === 'this_month') {
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    return { startDate: toIsoDate(start), endDate: toIsoDate(end) };
  }
  // last_month
  const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const end = new Date(now.getFullYear(), now.getMonth(), 0);
  return { startDate: toIsoDate(start), endDate: toIsoDate(end) };
}

export function computeComprehensiveReport(
  transactions: Transaction[],
  filters: ComprehensiveReportFilters = {},
  staffMembers: StaffMember[] = [],
  staffExpenseAdvances: StaffExpenseAdvanceRecord[] = []
): ComprehensiveReportResult {
  const safeTransactions = Array.isArray(transactions) ? transactions : [];
  const {
    startDate = '',
    endDate = '',
    selectedCategories = [],
    subCategory = 'all',
    register = 'all',
    flow = 'all',
    staffName = 'all',
    supplierName = 'all',
    vatStatus = 'all',
    txType = 'all',
    invoiceFilter = 'all',
    dayOfWeek = 'all',
    onlyDuplicates = false,
    includeReversed = false,
    search = '',
    amountQuery = '',
  } = filters;

  const q = search.trim().toLowerCase().replace(/,/g, '');
  const staffKey = staffName && staffName !== 'all' ? staffName.trim().toLowerCase() : '';
  const supplierKey =
    supplierName && supplierName !== 'all' ? supplierName.trim().toLowerCase() : '';
  const duplicateIds = onlyDuplicates ? findExistingDuplicateIds(safeTransactions) : null;

  const filteredTransactions = safeTransactions
    .filter((t) => {
      if (!t) return false;
      if (!includeReversed && t.status !== 'posted') return false;
      if (register !== 'all' && t.register !== register) return false;
      if (startDate && t.date < startDate) return false;
      if (endDate && t.date > endDate) return false;
      if (selectedCategories.length > 0 && !selectedCategories.includes(t.category)) {
        return false;
      }
      if (subCategory && subCategory !== 'all' && (t.subCategory || '') !== subCategory) {
        return false;
      }
      if (staffKey) {
        const txStaff = String(t.staffName || '').trim().toLowerCase();
        const txSup = String(t.supplierName || '').trim().toLowerCase();
        if (txStaff !== staffKey && txSup !== staffKey) return false;
      }
      if (supplierKey) {
        const txSup = String(t.supplierName || '').trim().toLowerCase();
        if (txSup !== supplierKey) return false;
      }
      if (vatStatus !== 'all' && (t.vatStatus || 'unknown') !== vatStatus) return false;
      if (txType !== 'all' && t.type !== txType) return false;
      if (invoiceFilter === 'has_invoice' && !String(t.invoiceNumber || '').trim()) {
        return false;
      }
      if (invoiceFilter === 'missing_invoice' && String(t.invoiceNumber || '').trim()) {
        return false;
      }
      if (dayOfWeek !== 'all' && t.date) {
        const parts = t.date.split('-').map(Number);
        if (parts.length === 3 && !parts.some(Number.isNaN)) {
          const dow = new Date(parts[0], parts[1] - 1, parts[2]).getDay();
          if (String(dow) !== dayOfWeek) return false;
        }
      }
      if (duplicateIds && !duplicateIds.has(t.id)) return false;

      const flowKind = classifyReportFlow(t);
      if (flow === 'receipts' && flowKind !== 'receipt') return false;
      if (flow === 'payments' && flowKind !== 'payment') return false;
      if (flow === 'transfers' && t.type !== 'transfer') return false;
      if (
        flow === 'adjustments' &&
        t.type !== 'shortage' &&
        t.type !== 'surplus' &&
        t.type !== 'opening_balance'
      ) {
        return false;
      }
      if (flow === 'advances' && !isAdvanceGivenTx(t)) return false;
      if (flow === 'settled_bills' && flowKind !== 'bill_against_advance') return false;

      const amtNum = Number(t.amount) || 0;
      if (amountQuery.trim() && !matchesAmountQuery(amtNum, amountQuery)) return false;

      if (q) {
        const hay = `${t.description || ''} ${t.category || ''} ${t.subCategory || ''} ${t.staffName || ''} ${t.supplierName || ''} ${t.invoiceNumber || ''} ${t.referenceId || ''} ${amtNum} ${amtNum.toFixed(2)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      const d = String(a.date || '').localeCompare(String(b.date || ''));
      if (d !== 0) return d;
      return String(a.timestamp || '').localeCompare(String(b.timestamp || ''));
    });

  let receipts = 0;
  let payments = 0;
  let settledBills = 0;
  let trackOnlyAdvances = 0;
  let postedCount = 0;
  let reversedCount = 0;
  let outflowCount = 0;
  let largestOutflow: Transaction | null = null;

  const categoryMap = new Map<
    string,
    { category: string; count: number; receipts: number; payments: number; settledBills: number }
  >();
  const dailyMap = new Map<
    string,
    { date: string; count: number; receipts: number; payments: number; settledBills: number }
  >();
  const registerMap = new Map<
    Exclude<ReportRegisterFilter, 'all'>,
    {
      register: Exclude<ReportRegisterFilter, 'all'>;
      label: string;
      count: number;
      receipts: number;
      payments: number;
      settledBills: number;
    }
  >();

  (['ticket_counter', 'supermarket', 'bank_payment', 'general'] as const).forEach((reg) => {
    registerMap.set(reg, {
      register: reg,
      label: REGISTER_LABELS[reg],
      count: 0,
      receipts: 0,
      payments: 0,
      settledBills: 0,
    });
  });

  for (const t of filteredTransactions) {
    const cat = t.category || 'Uncategorized';
    const d = t.date || 'Unknown';
    const regKey = (registerMap.has(t.register) ? t.register : 'general') as Exclude<
      ReportRegisterFilter,
      'all'
    >;

    const cRow = categoryMap.get(cat) || {
      category: cat,
      count: 0,
      receipts: 0,
      payments: 0,
      settledBills: 0,
    };
    const dRow = dailyMap.get(d) || {
      date: d,
      count: 0,
      receipts: 0,
      payments: 0,
      settledBills: 0,
    };
    const rRow = registerMap.get(regKey)!;

    cRow.count += 1;
    dRow.count += 1;
    rRow.count += 1;

    if (t.status === 'posted') {
      postedCount += 1;
      const amt = Number(t.amount) || 0;
      const kind = classifyReportFlow(t);
      if (kind === 'receipt') {
        receipts += amt;
        cRow.receipts += amt;
        dRow.receipts += amt;
        rRow.receipts += amt;
      } else if (kind === 'payment') {
        payments += amt;
        outflowCount += 1;
        cRow.payments += amt;
        dRow.payments += amt;
        rRow.payments += amt;
        if (!largestOutflow || amt > (Number(largestOutflow.amount) || 0)) {
          largestOutflow = t;
        }
      } else if (kind === 'bill_against_advance') {
        settledBills += amt;
        cRow.settledBills += amt;
        dRow.settledBills += amt;
        rRow.settledBills += amt;
      } else if (kind === 'track_only_advance') {
        trackOnlyAdvances += amt;
      }
    } else if (t.status === 'reversed') {
      reversedCount += 1;
    }

    categoryMap.set(cat, cRow);
    dailyMap.set(d, dRow);
  }

  const totalFlowVolume = Math.max(receipts + payments + settledBills, 1);

  const categoryRows: ReportCategoryRow[] = Array.from(categoryMap.values())
    .map((c) => {
      const volume = c.receipts + c.payments + c.settledBills;
      return {
        category: c.category,
        count: c.count,
        receipts: round2(c.receipts),
        payments: round2(c.payments),
        settledBills: round2(c.settledBills),
        net: round2(c.receipts - c.payments),
        volume: round2(volume),
        sharePct: Math.round((volume / totalFlowVolume) * 100),
      };
    })
    .sort((a, b) => b.volume - a.volume);

  let running = 0;
  const dailyRows: ReportDailyRow[] = Array.from(dailyMap.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((d) => {
      const dailyNet = d.receipts - d.payments;
      running += dailyNet;
      return {
        date: d.date,
        count: d.count,
        receipts: round2(d.receipts),
        payments: round2(d.payments),
        settledBills: round2(d.settledBills),
        dailyNet: round2(dailyNet),
        runningBalance: round2(running),
      };
    });

  const registerRows: ReportRegisterRow[] = Array.from(registerMap.values()).map((r) => ({
    register: r.register,
    label: r.label,
    count: r.count,
    receipts: round2(r.receipts),
    payments: round2(r.payments),
    settledBills: round2(r.settledBills),
    net: round2(r.receipts - r.payments),
  }));

  const advanceLedger = computeStaffAdvanceLedger(
    safeTransactions,
    staffMembers,
    staffExpenseAdvances
  );

  return {
    filteredTransactions,
    totals: {
      receipts: round2(receipts),
      payments: round2(payments),
      net: round2(receipts - payments),
      settledBills: round2(settledBills),
      trackOnlyAdvances: round2(trackOnlyAdvances),
      postedCount,
      reversedCount,
      averageOutflow: outflowCount > 0 ? round2(payments / outflowCount) : 0,
      largestOutflow,
    },
    categoryRows,
    dailyRows,
    registerRows,
    advanceLedger,
  };
}

function escapeCsvCell(value: string | number | undefined | null): string {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildTransactionsCsv(transactions: Transaction[]): string {
  const headers = [
    'Date',
    'Register',
    'Type',
    'Category',
    'Sub-Category',
    'Staff / Payee',
    'Description',
    'Flow',
    'Receipt (AED)',
    'Payment (AED)',
    'Settled Bill (AED)',
    'Status',
  ];
  const lines = [headers.map(escapeCsvCell).join(',')];

  for (const t of transactions) {
    const kind = classifyReportFlow(t);
    const amt = round2(Number(t.amount) || 0);
    lines.push(
      [
        t.date,
        formatRegisterLabel(t.register),
        t.type,
        t.category,
        t.subCategory || '',
        getVisiblePartyLabel(t),
        t.description,
        kind === 'bill_against_advance'
          ? 'Settled vs Advance'
          : kind === 'track_only_advance'
            ? 'Track Only Advance'
            : kind === 'receipt'
              ? 'Receipt'
              : 'Payment',
        kind === 'receipt' ? amt.toFixed(2) : '0.00',
        kind === 'payment' ? amt.toFixed(2) : '0.00',
        kind === 'bill_against_advance' ? amt.toFixed(2) : '0.00',
        t.status,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }
  return lines.join('\r\n');
}

export function triggerCsvDownload(csvContent: string, filename: string): void {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function buildGenericCsv(
  headers: string[],
  rows: Array<Array<string | number | undefined | null>>
): string {
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(row.map(escapeCsvCell).join(','));
  }
  return lines.join('\r\n');
}

function getPeriodKey(date: string, groupBy: 'daily' | 'weekly' | 'monthly'): string {
  if (!date || date.length < 7) return date || 'Unknown';
  if (groupBy === 'monthly') return date.slice(0, 7);
  if (groupBy === 'weekly') {
    const parts = date.split('-').map(Number);
    if (parts.length !== 3 || parts.some(Number.isNaN)) return date;
    const d = new Date(parts[0], parts[1] - 1, parts[2]);
    const day = d.getDay();
    const diff = day === 0 ? -6 : 1 - day; // Monday start
    d.setDate(d.getDate() + diff);
    return `Wk ${toIsoDate(d)}`;
  }
  return date;
}

// ---------- Profit & Loss Summary Report ----------

export interface PnlReportFilters {
  startDate?: string;
  endDate?: string;
  register?: ReportRegisterFilter;
  groupBy?: 'daily' | 'weekly' | 'monthly';
  excludeDamageCharges?: boolean;
  includeTransfersInSummary?: boolean;
  search?: string;
}

export interface PnlLineItem {
  category: string;
  count: number;
  amount: number;
  sharePct: number;
}

export interface PnlPeriodRow {
  period: string;
  revenue: number;
  expenses: number;
  shortageNet: number;
  netOperating: number;
  transfers: number;
  count: number;
}

export interface ProfitAndLossReportResult {
  totals: {
    revenue: number;
    operatingExpenses: number;
    directExpenses: number;
    settledAdvanceBills: number;
    payrollExpenses: number;
    damageChargesReceived: number;
    surplus: number;
    shortage: number;
    netOperatingResult: number;
    operatingMarginPct: number;
    transfersOut: number;
    transfersIn: number;
    ownerCapital: number;
    advancesIssuedExcluded: number;
    advancesReturnedExcluded: number;
    openingBalancesExcluded: number;
  };
  revenueLines: PnlLineItem[];
  expenseLines: PnlLineItem[];
  periodRows: PnlPeriodRow[];
}

export function computeProfitAndLossReport(
  transactions: Transaction[],
  filters: PnlReportFilters = {}
): ProfitAndLossReportResult {
  const {
    startDate = '',
    endDate = '',
    register = 'all',
    groupBy = 'daily',
    excludeDamageCharges = false,
    search = '',
  } = filters;
  const q = search.trim().toLowerCase();

  let revenue = 0;
  let directExpenses = 0;
  let settledAdvanceBills = 0;
  let payrollExpenses = 0;
  let damageChargesReceived = 0;
  let surplus = 0;
  let shortage = 0;
  let transfersOut = 0;
  let transfersIn = 0;
  let ownerCapital = 0;
  let advancesIssuedExcluded = 0;
  let advancesReturnedExcluded = 0;
  let openingBalancesExcluded = 0;

  const revMap = new Map<string, { count: number; amount: number }>();
  const expMap = new Map<string, { count: number; amount: number }>();
  const periodMap = new Map<string, PnlPeriodRow>();

  for (const t of Array.isArray(transactions) ? transactions : []) {
    if (!t || t.status !== 'posted') continue;
    if (register !== 'all' && t.register !== register) continue;
    if (startDate && t.date < startDate) continue;
    if (endDate && t.date > endDate) continue;
    if (q) {
      const hay = `${t.description || ''} ${t.category || ''} ${t.subCategory || ''} ${t.supplierName || ''} ${t.staffName || ''}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }

    const amt = Number(t.totalPaid || t.amount) || 0;
    const cat = t.category || 'Uncategorized';
    const isDamage = cat.trim().toLowerCase().includes('damage charge');
    const isOwnerCap =
      String(t.sourceAccount || '').toLowerCase().includes('owner') ||
      String(t.sourceAccount || '').toLowerCase().includes('capital') ||
      cat.toLowerCase().includes('owner capital');

    const pKey = getPeriodKey(t.date, groupBy);
    const pRow = periodMap.get(pKey) || {
      period: pKey,
      revenue: 0,
      expenses: 0,
      shortageNet: 0,
      netOperating: 0,
      transfers: 0,
      count: 0,
    };

    if (t.type === 'opening_balance') {
      openingBalancesExcluded += amt;
      continue;
    }

    if (isAdvanceGivenTx(t)) {
      advancesIssuedExcluded += amt;
      if (isOwnerCap) ownerCapital += amt;
      continue;
    }

    if (isAdvanceReturnedTx(t)) {
      advancesReturnedExcluded += amt;
      continue;
    }

    if (t.type === 'transfer') {
      if (t.register === 'supermarket') {
        transfersIn += amt;
      } else {
        transfersOut += amt;
      }
      pRow.transfers += amt;
      pRow.count += 1;
      periodMap.set(pKey, pRow);
      continue;
    }

    if (t.type === 'bank_withdrawal') {
      transfersIn += amt;
      pRow.transfers += amt;
      pRow.count += 1;
      periodMap.set(pKey, pRow);
      continue;
    }

    if (t.type === 'counter_collection' || t.type === 'receipt') {
      if (isOwnerCap && cat.toLowerCase().includes('capital')) {
        ownerCapital += amt;
        continue;
      }
      if (excludeDamageCharges && isDamage) continue;
      if (isDamage) damageChargesReceived += amt;
      revenue += amt;
      const cur = revMap.get(cat) || { count: 0, amount: 0 };
      cur.count += 1;
      cur.amount += amt;
      revMap.set(cat, cur);
      pRow.revenue += amt;
      pRow.count += 1;
      periodMap.set(pKey, pRow);
      continue;
    }

    if (t.type === 'surplus') {
      surplus += amt;
      pRow.shortageNet += amt;
      pRow.count += 1;
      periodMap.set(pKey, pRow);
      continue;
    }

    if (t.type === 'shortage') {
      shortage += amt;
      pRow.shortageNet -= amt;
      pRow.count += 1;
      periodMap.set(pKey, pRow);
      continue;
    }

    if (t.type === 'expense') {
      if (isOwnerCap) ownerCapital += amt;
      if (isBillAgainstAdvanceTx(t)) {
        settledAdvanceBills += amt;
      } else {
        directExpenses += amt;
      }
      if (isPayrollTransaction(t)) payrollExpenses += amt;
      const cur = expMap.get(cat) || { count: 0, amount: 0 };
      cur.count += 1;
      cur.amount += amt;
      expMap.set(cat, cur);
      pRow.expenses += amt;
      pRow.count += 1;
      periodMap.set(pKey, pRow);
    }
  }

  const operatingExpenses = directExpenses + settledAdvanceBills;
  const netOperatingResult = revenue + surplus - operatingExpenses - shortage;
  const operatingMarginPct =
    revenue > 0 ? round2((netOperatingResult / revenue) * 100) : 0;

  const revenueLines: PnlLineItem[] = Array.from(revMap.entries())
    .map(([category, v]) => ({
      category,
      count: v.count,
      amount: round2(v.amount),
      sharePct: revenue > 0 ? round2((v.amount / revenue) * 100) : 0,
    }))
    .sort((a, b) => b.amount - a.amount);

  const expenseLines: PnlLineItem[] = Array.from(expMap.entries())
    .map(([category, v]) => ({
      category,
      count: v.count,
      amount: round2(v.amount),
      sharePct: operatingExpenses > 0 ? round2((v.amount / operatingExpenses) * 100) : 0,
    }))
    .sort((a, b) => b.amount - a.amount);

  const periodRows = Array.from(periodMap.values())
    .map((p) => ({
      ...p,
      revenue: round2(p.revenue),
      expenses: round2(p.expenses),
      shortageNet: round2(p.shortageNet),
      netOperating: round2(p.revenue + p.shortageNet - p.expenses),
      transfers: round2(p.transfers),
    }))
    .sort((a, b) => a.period.localeCompare(b.period));

  return {
    totals: {
      revenue: round2(revenue),
      operatingExpenses: round2(operatingExpenses),
      directExpenses: round2(directExpenses),
      settledAdvanceBills: round2(settledAdvanceBills),
      payrollExpenses: round2(payrollExpenses),
      damageChargesReceived: round2(damageChargesReceived),
      surplus: round2(surplus),
      shortage: round2(shortage),
      netOperatingResult: round2(netOperatingResult),
      operatingMarginPct,
      transfersOut: round2(transfersOut),
      transfersIn: round2(transfersIn),
      ownerCapital: round2(ownerCapital),
      advancesIssuedExcluded: round2(advancesIssuedExcluded),
      advancesReturnedExcluded: round2(advancesReturnedExcluded),
      openingBalancesExcluded: round2(openingBalancesExcluded),
    },
    revenueLines,
    expenseLines,
    periodRows,
  };
}

// ---------- VAT & Tax Summary Report ----------

export interface VatReportFilters {
  startDate?: string;
  endDate?: string;
  register?: ReportRegisterFilter;
  vatStatus?: 'all' | VatStatus;
  vatRate?: 'all' | '0' | '5' | 'other';
  invoiceFilter?: 'all' | 'has_invoice' | 'missing_invoice';
  category?: string;
  supplierName?: string;
  search?: string;
  amountQuery?: string;
}

export interface VatStatusRow {
  status: VatStatus;
  count: number;
  baseAmount: number;
  vatAmount: number;
  grossAmount: number;
}

export interface VatPeriodRow {
  period: string;
  count: number;
  baseAmount: number;
  vatAmount: number;
  grossAmount: number;
  missingInvoiceCount: number;
}

export interface VatReportResult {
  transactions: Transaction[];
  totals: {
    baseAmount: number;
    vatAmount: number;
    grossAmount: number;
    missingInvoiceCount: number;
    unknownVatCount: number;
    vatableCount: number;
  };
  byStatus: VatStatusRow[];
  byPeriod: VatPeriodRow[];
}

export function computeVatReport(
  transactions: Transaction[],
  filters: VatReportFilters = {}
): VatReportResult {
  const {
    startDate = '',
    endDate = '',
    register = 'all',
    vatStatus = 'all',
    vatRate = 'all',
    invoiceFilter = 'all',
    category = 'all',
    supplierName = 'all',
    search = '',
    amountQuery = '',
  } = filters;
  const q = search.trim().toLowerCase().replace(/,/g, '');
  const supKey = supplierName !== 'all' ? supplierName.trim().toLowerCase() : '';

  const matched = (Array.isArray(transactions) ? transactions : []).filter((t) => {
    if (!t || t.status !== 'posted' || t.type !== 'expense') return false;
    if (isAdvanceGivenTx(t)) return false;
    if (register !== 'all' && t.register !== register) return false;
    if (startDate && t.date < startDate) return false;
    if (endDate && t.date > endDate) return false;
    if (vatStatus !== 'all' && (t.vatStatus || 'unknown') !== vatStatus) return false;
    const rate = Number(t.vatPercentage) || 0;
    if (vatRate === '0' && rate !== 0) return false;
    if (vatRate === '5' && Math.abs(rate - 5) > 0.01) return false;
    if (vatRate === 'other' && (rate === 0 || Math.abs(rate - 5) <= 0.01)) return false;
    const hasInv = Boolean(String(t.invoiceNumber || '').trim());
    if (invoiceFilter === 'has_invoice' && !hasInv) return false;
    if (invoiceFilter === 'missing_invoice' && hasInv) return false;
    if (category !== 'all' && t.category !== category) return false;
    if (supKey && String(t.supplierName || '').trim().toLowerCase() !== supKey) return false;
    const gross = Number(t.totalPaid || t.amount) || 0;
    if (amountQuery.trim() && !matchesAmountQuery(gross, amountQuery)) return false;
    if (q) {
      const hay = `${t.description || ''} ${t.category || ''} ${t.supplierName || ''} ${t.invoiceNumber || ''} ${gross}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  let baseAmount = 0;
  let vatAmount = 0;
  let grossAmount = 0;
  let missingInvoiceCount = 0;
  let unknownVatCount = 0;
  let vatableCount = 0;

  const statusMap = new Map<VatStatus, VatStatusRow>();
  (['included', 'excluded', 'no_vat', 'unknown'] as VatStatus[]).forEach((s) =>
    statusMap.set(s, { status: s, count: 0, baseAmount: 0, vatAmount: 0, grossAmount: 0 })
  );
  const periodMap = new Map<string, VatPeriodRow>();

  for (const t of matched) {
    const gross = Number(t.totalPaid || t.amount) || 0;
    const vat = Number(t.vatAmount) || 0;
    const base = Math.max(0, gross - vat);
    const st: VatStatus = t.vatStatus || 'unknown';
    const hasInv = Boolean(String(t.invoiceNumber || '').trim());

    baseAmount += base;
    vatAmount += vat;
    grossAmount += gross;
    if (!hasInv) missingInvoiceCount += 1;
    if (st === 'unknown') unknownVatCount += 1;
    if (vat > 0 || st === 'included' || st === 'excluded') vatableCount += 1;

    const sRow = statusMap.get(st)!;
    sRow.count += 1;
    sRow.baseAmount += base;
    sRow.vatAmount += vat;
    sRow.grossAmount += gross;

    const pKey = t.date ? t.date.slice(0, 7) : 'Unknown';
    const pRow = periodMap.get(pKey) || {
      period: pKey,
      count: 0,
      baseAmount: 0,
      vatAmount: 0,
      grossAmount: 0,
      missingInvoiceCount: 0,
    };
    pRow.count += 1;
    pRow.baseAmount += base;
    pRow.vatAmount += vat;
    pRow.grossAmount += gross;
    if (!hasInv) pRow.missingInvoiceCount += 1;
    periodMap.set(pKey, pRow);
  }

  return {
    transactions: matched.sort((a, b) => b.date.localeCompare(a.date)),
    totals: {
      baseAmount: round2(baseAmount),
      vatAmount: round2(vatAmount),
      grossAmount: round2(grossAmount),
      missingInvoiceCount,
      unknownVatCount,
      vatableCount,
    },
    byStatus: Array.from(statusMap.values()).map((r) => ({
      ...r,
      baseAmount: round2(r.baseAmount),
      vatAmount: round2(r.vatAmount),
      grossAmount: round2(r.grossAmount),
    })),
    byPeriod: Array.from(periodMap.values())
      .map((r) => ({
        ...r,
        baseAmount: round2(r.baseAmount),
        vatAmount: round2(r.vatAmount),
        grossAmount: round2(r.grossAmount),
      }))
      .sort((a, b) => b.period.localeCompare(a.period)),
  };
}

// ---------- Supplier / Payee Spend Report ----------

export interface SupplierReportFilters {
  startDate?: string;
  endDate?: string;
  register?: ReportRegisterFilter;
  category?: string;
  subCategory?: string;
  vatStatus?: 'all' | VatStatus;
  minSpend?: number;
  search?: string;
}

export interface SupplierSummaryRow {
  supplierName: string;
  isUnassigned: boolean;
  count: number;
  totalSpend: number;
  vatTotal: number;
  avgTicket: number;
  invoiceCount: number;
  sharePct: number;
  firstDate: string;
  lastDate: string;
  topCategory: string;
  transactions: Transaction[];
}

export interface SupplierReportResult {
  suppliers: SupplierSummaryRow[];
  totals: {
    supplierCount: number;
    totalSpend: number;
    unassignedCount: number;
    unassignedSpend: number;
    topSupplierSharePct: number;
  };
}

export function computeSupplierReport(
  transactions: Transaction[],
  filters: SupplierReportFilters = {}
): SupplierReportResult {
  const {
    startDate = '',
    endDate = '',
    register = 'all',
    category = 'all',
    subCategory = 'all',
    vatStatus = 'all',
    minSpend = 0,
    search = '',
  } = filters;
  const q = search.trim().toLowerCase();

  const map = new Map<
    string,
    {
      name: string;
      isUnassigned: boolean;
      txs: Transaction[];
      totalSpend: number;
      vatTotal: number;
      invoiceCount: number;
      firstDate: string;
      lastDate: string;
      catCounts: Map<string, number>;
    }
  >();

  for (const t of Array.isArray(transactions) ? transactions : []) {
    if (!t || t.status !== 'posted' || t.type !== 'expense') continue;
    if (isAdvanceGivenTx(t)) continue;
    if (register !== 'all' && t.register !== register) continue;
    if (startDate && t.date < startDate) continue;
    if (endDate && t.date > endDate) continue;
    if (category !== 'all' && t.category !== category) continue;
    if (subCategory !== 'all' && (t.subCategory || '') !== subCategory) continue;
    if (vatStatus !== 'all' && (t.vatStatus || 'unknown') !== vatStatus) continue;

    const rawName = String(t.supplierName || '').trim();
    const isUnassigned = !rawName;
    const displayName = rawName || 'Unassigned Supplier / Payee';

    if (q) {
      const hay = `${displayName} ${t.description || ''} ${t.category || ''} ${t.invoiceNumber || ''}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }

    const key = displayName.toLowerCase();
    const amt = Number(t.totalPaid || t.amount) || 0;
    const vat = Number(t.vatAmount) || 0;
    const cur = map.get(key) || {
      name: displayName,
      isUnassigned,
      txs: [],
      totalSpend: 0,
      vatTotal: 0,
      invoiceCount: 0,
      firstDate: t.date,
      lastDate: t.date,
      catCounts: new Map<string, number>(),
    };
    cur.txs.push(t);
    cur.totalSpend += amt;
    cur.vatTotal += vat;
    if (String(t.invoiceNumber || '').trim()) cur.invoiceCount += 1;
    if (t.date < cur.firstDate) cur.firstDate = t.date;
    if (t.date > cur.lastDate) cur.lastDate = t.date;
    cur.catCounts.set(t.category, (cur.catCounts.get(t.category) || 0) + 1);
    map.set(key, cur);
  }

  let totalSpendAll = 0;
  let unassignedCount = 0;
  let unassignedSpend = 0;

  const rawRows = Array.from(map.values()).filter((r) => r.totalSpend >= (Number(minSpend) || 0));
  rawRows.forEach((r) => {
    totalSpendAll += r.totalSpend;
    if (r.isUnassigned) {
      unassignedCount = r.txs.length;
      unassignedSpend = r.totalSpend;
    }
  });

  const suppliers: SupplierSummaryRow[] = rawRows
    .map((r) => {
      let topCategory = '—';
      let topCount = 0;
      r.catCounts.forEach((cnt, cat) => {
        if (cnt > topCount) {
          topCount = cnt;
          topCategory = cat;
        }
      });
      return {
        supplierName: r.name,
        isUnassigned: r.isUnassigned,
        count: r.txs.length,
        totalSpend: round2(r.totalSpend),
        vatTotal: round2(r.vatTotal),
        avgTicket: r.txs.length > 0 ? round2(r.totalSpend / r.txs.length) : 0,
        invoiceCount: r.invoiceCount,
        sharePct: totalSpendAll > 0 ? round2((r.totalSpend / totalSpendAll) * 100) : 0,
        firstDate: r.firstDate,
        lastDate: r.lastDate,
        topCategory,
        transactions: r.txs.sort((a, b) => b.date.localeCompare(a.date)),
      };
    })
    .sort((a, b) => b.totalSpend - a.totalSpend);

  const topAssigned = suppliers.find((s) => !s.isUnassigned);

  return {
    suppliers,
    totals: {
      supplierCount: suppliers.filter((s) => !s.isUnassigned).length,
      totalSpend: round2(totalSpendAll),
      unassignedCount,
      unassignedSpend: round2(unassignedSpend),
      topSupplierSharePct: topAssigned ? topAssigned.sharePct : 0,
    },
  };
}

// ---------- Staff Payroll vs. Office Expense Advances Report ----------

export interface PayrollAdvanceReportFilters {
  startDate?: string;
  endDate?: string;
  staffName?: string;
  designation?: string;
  source?: 'all' | PayrollPaymentSourceKey;
  scope?: 'all' | 'payroll' | 'office_advance';
  search?: string;
  amountQuery?: string;
}

export interface EmployeeCombinedRow {
  staffName: string;
  designation: string;
  payrollSalary: number;
  payrollSalaryAdvance: number;
  payrollTotal: number;
  payrollCount: number;
  officeAdvanceIssued: number;
  officeAdvanceBillsSettled: number;
  officeAdvanceReturned: number;
  officeAdvanceOpenBalance: number;
  officeAdvanceCount: number;
}

export interface PayrollAdvanceReportResult {
  employees: EmployeeCombinedRow[];
  payrollTransactions: Transaction[];
  filteredAdvanceRecords: ReturnType<typeof computeStaffAdvanceLedger>['allAdvanceRecords'];
  otherStaffTransactions: Transaction[];
  sourceBreakdown: Array<{
    key: PayrollPaymentSourceKey;
    label: string;
    payrollTotal: number;
    count: number;
  }>;
  advanceLedger: ReturnType<typeof computeStaffAdvanceLedger>;
  totals: {
    payrollSalary: number;
    payrollSalaryAdvance: number;
    payrollTotal: number;
    officeAdvanceIssued: number;
    officeAdvanceOpenBalance: number;
    combinedCashDisbursed: number;
    otherStaffTxCount: number;
  };
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchesStaffInText(haystack: string, staffNameLower: string): boolean {
  if (!haystack || !staffNameLower) return false;
  const escaped = escapeRegExp(staffNameLower);
  const re = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i');
  return re.test(haystack);
}

function isDamageChargesReceivedTx(tx: Transaction): boolean {
  return String(tx.category || '').trim().toLowerCase() === 'damage charges received';
}

function resolveTxStaffName(
  tx: Transaction,
  staffMembers: StaffMember[] = []
): string {
  const explicit = String(tx.staffName || '').trim();
  if (explicit) return explicit;
  if (isDamageChargesReceivedTx(tx)) return '';

  const sup = String(tx.supplierName || '').trim();
  const supLower = sup.toLowerCase();
  const descLower = String(tx.description || '').toLowerCase();

  // Prefer longest full-name match across supplierName then description
  const sortedStaff = staffMembers
    .map((s) => String(s.name || '').trim())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);

  for (const name of sortedStaff) {
    const nLower = name.toLowerCase();
    if (supLower && (supLower === nLower || matchesStaffInText(supLower, nLower))) {
      return name;
    }
  }
  for (const name of sortedStaff) {
    const nLower = name.toLowerCase();
    if (matchesStaffInText(descLower, nLower)) {
      return name;
    }
  }
  // Fallback to first-name match only if unique among staff and >= 4 chars
  const firstCounts = new Map<string, string[]>();
  for (const name of sortedStaff) {
    const first = name.split(/\s+/)[0]?.toLowerCase() || '';
    if (first.length >= 4) {
      const list = firstCounts.get(first) || [];
      list.push(name);
      firstCounts.set(first, list);
    }
  }
  for (const [first, names] of firstCounts.entries()) {
    if (names.length === 1 && matchesStaffInText(`${supLower} ${descLower}`, first)) {
      return names[0];
    }
  }
  return '';
}

export function computePayrollAndAdvanceReport(
  transactions: Transaction[],
  staffMembers: StaffMember[] = [],
  staffExpenseAdvances: StaffExpenseAdvanceRecord[] = [],
  filters: PayrollAdvanceReportFilters = {}
): PayrollAdvanceReportResult {
  const {
    startDate = '',
    endDate = '',
    staffName = 'all',
    designation = 'all',
    source = 'all',
    scope = 'all',
    search = '',
    amountQuery = '',
  } = filters;
  const q = search.trim().toLowerCase().replace(/,/g, '');
  const staffKey = staffName !== 'all' ? staffName.trim().toLowerCase() : '';
  const desKey = designation !== 'all' ? designation.trim().toLowerCase() : '';

  const staffMeta = new Map<string, StaffMember>();
  staffMembers.forEach((s) => {
    if (s.name?.trim()) staffMeta.set(s.name.trim().toLowerCase(), s);
  });

  const safeTxs = Array.isArray(transactions) ? transactions : [];
  const advanceLedger = computeStaffAdvanceLedger(
    safeTxs,
    staffMembers,
    staffExpenseAdvances
  );

  const empMap = new Map<string, EmployeeCombinedRow>();
  const ensureEmp = (name: string): EmployeeCombinedRow => {
    const clean = name.trim() || 'Unassigned Staff';
    const key = clean.toLowerCase();
    const existing = empMap.get(key);
    if (existing) return existing;
    const meta = staffMeta.get(key);
    const created: EmployeeCombinedRow = {
      staffName: meta?.name || clean,
      designation: meta?.designation || '',
      payrollSalary: 0,
      payrollSalaryAdvance: 0,
      payrollTotal: 0,
      payrollCount: 0,
      officeAdvanceIssued: 0,
      officeAdvanceBillsSettled: 0,
      officeAdvanceReturned: 0,
      officeAdvanceOpenBalance: 0,
      officeAdvanceCount: 0,
    };
    empMap.set(key, created);
    return created;
  };

  const sourceMap = new Map<
    PayrollPaymentSourceKey,
    { key: PayrollPaymentSourceKey; label: string; payrollTotal: number; count: number }
  >();
  PAYROLL_PAYMENT_SOURCES.forEach((s) =>
    sourceMap.set(s.key, { key: s.key, label: s.label, payrollTotal: 0, count: 0 })
  );

  const payrollTransactions: Transaction[] = [];
  const payrollTxIds = new Set<string>();
  const advanceTxIds = new Set<string>();

  for (const t of safeTxs) {
    if (!t || t.status !== 'posted') continue;
    if (isAdvanceGivenTx(t) || isBillAgainstAdvanceTx(t) || isAdvanceReturnedTx(t)) {
      advanceTxIds.add(t.id);
    }
  }

  if (scope !== 'office_advance') {
    for (const t of safeTxs) {
      if (!t || t.status !== 'posted' || !isPayrollTransaction(t)) continue;
      if (startDate && t.date < startDate) continue;
      if (endDate && t.date > endDate) continue;
      const srcKey = getPayrollPaymentSourceKey(t);
      if (source !== 'all' && srcKey !== source) continue;

      const resolvedName = resolveTxStaffName(t, staffMembers) || 'Unassigned Staff';
      if (staffKey) {
        const directMatch = resolvedName.toLowerCase() === staffKey;
        const textMatch = matchesStaffInText(
          `${t.supplierName || ''} ${t.description || ''}`.toLowerCase(),
          staffKey
        );
        if (!directMatch && !textMatch) continue;
      }
      const meta = staffMeta.get(resolvedName.toLowerCase());
      if (desKey && String(meta?.designation || '').toLowerCase() !== desKey) continue;

      const amt = Number(t.totalPaid || t.amount) || 0;
      if (amountQuery.trim() && !matchesAmountQuery(amt, amountQuery)) continue;
      if (q) {
        const hay = `${resolvedName} ${meta?.designation || ''} ${t.description || ''} ${t.category || ''} ${t.subCategory || ''} ${amt}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }

      payrollTransactions.push(t);
      payrollTxIds.add(t.id);
      const row = ensureEmp(resolvedName);
      const isSalAdv =
        String(t.category || '').toLowerCase().includes('advance') ||
        String(t.subCategory || '').toLowerCase().includes('advance');
      if (isSalAdv) {
        row.payrollSalaryAdvance += amt;
      } else {
        row.payrollSalary += amt;
      }
      row.payrollTotal += amt;
      row.payrollCount += 1;

      const sRow = sourceMap.get(srcKey);
      if (sRow) {
        sRow.payrollTotal += amt;
        sRow.count += 1;
      }
    }
  }

  const filteredAdvanceRecords =
    scope === 'payroll'
      ? []
      : advanceLedger.allAdvanceRecords.filter((adv) => {
          const advName = String(adv.staffName || '').trim();
          const advKey = advName.toLowerCase();
          if (staffKey && advKey !== staffKey) return false;
          const meta = staffMeta.get(advKey);
          if (desKey && String(meta?.designation || '').toLowerCase() !== desKey) return false;
          if (startDate && adv.tx.date < startDate) return false;
          if (endDate && adv.tx.date > endDate) return false;
          if (source !== 'all' && getPayrollPaymentSourceKey(adv.tx) !== source) return false;
          if (amountQuery.trim() && !matchesAmountQuery(adv.advanceAmount, amountQuery)) {
            return false;
          }
          if (q) {
            const hay = `${adv.id} ${advName} ${meta?.designation || ''} ${adv.subCategory} ${adv.billSubCategories.join(' ')} ${adv.tx.description || ''}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        });

  if (scope !== 'payroll') {
    for (const adv of filteredAdvanceRecords) {
      const row = ensureEmp(adv.staffName);
      row.officeAdvanceIssued += adv.advanceAmount;
      row.officeAdvanceBillsSettled += adv.settledBills;
      row.officeAdvanceReturned += adv.cashReturned;
      row.officeAdvanceOpenBalance += adv.remainingBalance;
      row.officeAdvanceCount += 1;
    }
  }

  // Other posted ledger entries referencing the filtered staff (strictly excluding Payroll,
  // Office Expense Advances, and Damage Charges Received so every section stays cleanly separated).
  const otherStaffTransactions: Transaction[] = [];
  if (staffKey || desKey) {
    for (const t of safeTxs) {
      if (!t || t.status !== 'posted') continue;
      if (payrollTxIds.has(t.id) || advanceTxIds.has(t.id)) continue;
      if (isPayrollTransaction(t)) continue;
      if (isDamageChargesReceivedTx(t)) continue;
      if (startDate && t.date < startDate) continue;
      if (endDate && t.date > endDate) continue;
      if (source !== 'all' && getPayrollPaymentSourceKey(t) !== source) continue;

      const resolvedName = resolveTxStaffName(t, staffMembers);
      const meta = resolvedName ? staffMeta.get(resolvedName.toLowerCase()) : undefined;

      if (staffKey) {
        const directMatch = resolvedName.toLowerCase() === staffKey;
        const textMatch = matchesStaffInText(
          `${t.staffName || ''} ${t.supplierName || ''} ${t.description || ''}`.toLowerCase(),
          staffKey
        );
        if (!directMatch && !textMatch) continue;
      }
      if (desKey && String(meta?.designation || '').toLowerCase() !== desKey) continue;

      const amt = Number(t.totalPaid || t.amount) || 0;
      if (amountQuery.trim() && !matchesAmountQuery(amt, amountQuery)) continue;
      if (q) {
        const hay = `${resolvedName} ${t.description || ''} ${t.category || ''} ${t.subCategory || ''} ${t.supplierName || ''} ${amt}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }

      otherStaffTransactions.push(t);
    }
  }

  const employees = Array.from(empMap.values())
    .map((e) => ({
      ...e,
      payrollSalary: round2(e.payrollSalary),
      payrollSalaryAdvance: round2(e.payrollSalaryAdvance),
      payrollTotal: round2(e.payrollTotal),
      officeAdvanceIssued: round2(e.officeAdvanceIssued),
      officeAdvanceBillsSettled: round2(e.officeAdvanceBillsSettled),
      officeAdvanceReturned: round2(e.officeAdvanceReturned),
      officeAdvanceOpenBalance: round2(e.officeAdvanceOpenBalance),
    }))
    .sort((a, b) => b.payrollTotal + b.officeAdvanceOpenBalance - (a.payrollTotal + a.officeAdvanceOpenBalance));

  const totals = employees.reduce(
    (acc, e) => ({
      payrollSalary: acc.payrollSalary + e.payrollSalary,
      payrollSalaryAdvance: acc.payrollSalaryAdvance + e.payrollSalaryAdvance,
      payrollTotal: acc.payrollTotal + e.payrollTotal,
      officeAdvanceIssued: acc.officeAdvanceIssued + e.officeAdvanceIssued,
      officeAdvanceOpenBalance: acc.officeAdvanceOpenBalance + e.officeAdvanceOpenBalance,
      combinedCashDisbursed: acc.combinedCashDisbursed + e.payrollTotal + e.officeAdvanceIssued,
    }),
    {
      payrollSalary: 0,
      payrollSalaryAdvance: 0,
      payrollTotal: 0,
      officeAdvanceIssued: 0,
      officeAdvanceOpenBalance: 0,
      combinedCashDisbursed: 0,
    }
  );

  return {
    employees,
    payrollTransactions: payrollTransactions.sort((a, b) => b.date.localeCompare(a.date)),
    filteredAdvanceRecords: filteredAdvanceRecords
      .slice()
      .sort((a, b) => b.tx.date.localeCompare(a.tx.date)),
    otherStaffTransactions: otherStaffTransactions.sort((a, b) => b.date.localeCompare(a.date)),
    sourceBreakdown: Array.from(sourceMap.values()).map((s) => ({
      ...s,
      payrollTotal: round2(s.payrollTotal),
    })),
    advanceLedger,
    totals: {
      payrollSalary: round2(totals.payrollSalary),
      payrollSalaryAdvance: round2(totals.payrollSalaryAdvance),
      payrollTotal: round2(totals.payrollTotal),
      officeAdvanceIssued: round2(totals.officeAdvanceIssued),
      officeAdvanceOpenBalance: round2(totals.officeAdvanceOpenBalance),
      combinedCashDisbursed: round2(totals.combinedCashDisbursed),
      otherStaffTxCount: otherStaffTransactions.length,
    },
  };
}

// ---------- Data Quality & Audit Exceptions Report ----------

export type ExceptionKind =
  | 'duplicate'
  | 'missing_invoice_vat'
  | 'unknown_vat'
  | 'unlinked_advance_bill'
  | 'reversed'
  | 'zero_amount'
  | 'damage_with_staff';

export interface AuditExceptionItem {
  id: string;
  kind: ExceptionKind;
  severity: 'high' | 'medium' | 'info';
  reason: string;
  transaction: Transaction;
}

export interface AuditExceptionFilters {
  startDate?: string;
  endDate?: string;
  register?: ReportRegisterFilter;
  kind?: 'all' | ExceptionKind;
  search?: string;
}

export function computeDataQualityExceptions(
  transactions: Transaction[],
  filters: AuditExceptionFilters = {}
): {
  items: AuditExceptionItem[];
  counts: Record<ExceptionKind, number>;
} {
  const {
    startDate = '',
    endDate = '',
    register = 'all',
    kind = 'all',
    search = '',
  } = filters;
  const q = search.trim().toLowerCase();
  const safeTxs = Array.isArray(transactions) ? transactions : [];
  const dupIds = findExistingDuplicateIds(safeTxs);

  const counts: Record<ExceptionKind, number> = {
    duplicate: 0,
    missing_invoice_vat: 0,
    unknown_vat: 0,
    unlinked_advance_bill: 0,
    reversed: 0,
    zero_amount: 0,
    damage_with_staff: 0,
  };

  const items: AuditExceptionItem[] = [];

  for (const t of safeTxs) {
    if (!t) continue;
    if (register !== 'all' && t.register !== register) continue;
    if (startDate && t.date < startDate) continue;
    if (endDate && t.date > endDate) continue;
    if (q) {
      const hay = `${t.description || ''} ${t.category || ''} ${t.staffName || ''} ${t.supplierName || ''} ${t.invoiceNumber || ''}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }

    const push = (
      exKind: ExceptionKind,
      severity: 'high' | 'medium' | 'info',
      reason: string
    ) => {
      counts[exKind] += 1;
      if (kind === 'all' || kind === exKind) {
        items.push({ id: `${t.id}_${exKind}`, kind: exKind, severity, reason, transaction: t });
      }
    };

    if (t.status === 'reversed') {
      push('reversed', 'info', 'Entry has been reversed');
      continue;
    }

    if (dupIds.has(t.id)) {
      push('duplicate', 'high', 'Potential duplicate date, amount, description, or invoice #');
    }

    if ((Number(t.amount) || 0) <= 0) {
      push('zero_amount', 'high', 'Amount is zero or negative');
    }

    if (isBillAgainstAdvanceTx(t) && !String(t.advanceTransactionId || '').trim()) {
      push(
        'unlinked_advance_bill',
        'high',
        'Bill marked against advance without a linked Advance ID'
      );
    }

    if (
      t.category.trim().toLowerCase() === 'damage charges received' &&
      String(t.staffName || '').trim()
    ) {
      push(
        'damage_with_staff',
        'medium',
        'Damage Charges Received entry has a staff name attached'
      );
    }

    if (t.type === 'expense' && !isAdvanceGivenTx(t)) {
      const hasVat = (Number(t.vatAmount) || 0) > 0 || t.vatStatus === 'included' || t.vatStatus === 'excluded';
      if (hasVat && !String(t.invoiceNumber || '').trim()) {
        push('missing_invoice_vat', 'medium', 'VAT expense missing supplier invoice number');
      }
      if ((t.vatStatus || 'unknown') === 'unknown') {
        push('unknown_vat', 'info', 'VAT status not classified');
      }
    }
  }

  const order = { high: 0, medium: 1, info: 2 };
  items.sort((a, b) => {
    const s = order[a.severity] - order[b.severity];
    if (s !== 0) return s;
    return b.transaction.date.localeCompare(a.transaction.date);
  });

  return { items, counts };
}

