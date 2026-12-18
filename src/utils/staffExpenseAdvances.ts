import { StaffMember, Transaction } from '../types/accounting';
import { STAFF_EXPENSE_ADVANCE_CATEGORY, isExpenseAdvanceCategory } from '../data/defaultAccounts';

export function isBillAgainstAdvanceTx(tx: Transaction): boolean {
  if (!tx || tx.status !== 'posted' || tx.type !== 'expense') return false;
  if (tx.advanceAction === 'bill_against_advance') return true;
  if (String(tx.sourceAccount || '').trim().toLowerCase() === 'staff expense advance') return true;
  if (String(tx.subCategory || '').trim().toLowerCase() === 'bills submitted against advance') {
    return true;
  }
  return false;
}

export function isAdvanceReturnedTx(tx: Transaction): boolean {
  if (!tx || tx.status !== 'posted') return false;
  if (tx.advanceAction === 'advance_returned') return true;
  if (
    tx.type === 'receipt' &&
    isExpenseAdvanceCategory(tx.category)
  ) {
    return true;
  }
  if (String(tx.subCategory || '').trim().toLowerCase() === 'unspent advance returned') {
    return true;
  }
  return false;
}

export function isAdvanceGivenTx(tx: Transaction): boolean {
  if (!tx || tx.status !== 'posted' || tx.type !== 'expense') return false;
  if (isBillAgainstAdvanceTx(tx) || isAdvanceReturnedTx(tx)) return false;
  if (tx.advanceAction === 'advance_given') return true;
  if (isExpenseAdvanceCategory(tx.category)) return true;
  const sub = String(tx.subCategory || '').trim().toLowerCase();
  if (sub === 'advance given to staff' || sub === 'excess spent reimbursement') {
    return true;
  }
  return false;
}

export function resolveAdvanceStaffName(
  tx: Transaction,
  staffMembers: StaffMember[] = []
): string {
  const explicitStaff = String(tx.staffName || '').trim();
  if (explicitStaff) return explicitStaff;

  if (isAdvanceGivenTx(tx) || isAdvanceReturnedTx(tx)) {
    const sup = String(tx.supplierName || '').trim();
    if (sup) return sup;
  }

  const descLower = String(tx.description || '').toLowerCase();
  for (const s of staffMembers) {
    const full = String(s.name || '').trim();
    if (!full) continue;
    const first = full.split(/\s+/)[0];
    if (descLower.includes(full.toLowerCase())) return full;
    if (first && first.length >= 4 && descLower.includes(first.toLowerCase())) return full;
  }

  return 'Unassigned Staff';
}

export interface AdvanceRecordStatus {
  tx: Transaction;
  staffName: string;
  advanceAmount: number;
  settledBills: number;
  cashReturned: number;
  remainingBalance: number;
}

export interface StaffAdvanceSummaryRow {
  staffName: string;
  advanceGiven: number;
  billsSubmitted: number;
  cashReturned: number;
  remainingBalance: number;
  advanceCount: number;
  billCount: number;
  returnCount: number;
  lastActivityDate: string;
  advances: AdvanceRecordStatus[];
  bills: Transaction[];
  returns: Transaction[];
}

export interface StaffAdvanceLedgerSummary {
  staffSummaries: StaffAdvanceSummaryRow[];
  openAdvanceRecords: AdvanceRecordStatus[];
  totals: {
    totalAdvanceGiven: number;
    totalBillsSubmitted: number;
    totalCashReturned: number;
    totalRemainingWithStaff: number;
    activeHoldersCount: number;
  };
}

function roundMoney(val: number): number {
  return Math.round((Number(val) || 0) * 100) / 100;
}

export function computeStaffAdvanceLedger(
  transactions: Transaction[],
  staffMembers: StaffMember[] = []
): StaffAdvanceLedgerSummary {
  const posted = (Array.isArray(transactions) ? transactions : []).filter(
    (t) => t && t.status === 'posted'
  );

  const staffMap = new Map<
    string,
    {
      staffName: string;
      advanceTxs: Transaction[];
      billTxs: Transaction[];
      returnTxs: Transaction[];
    }
  >();

  const ensureStaffBucket = (name: string) => {
    const key = name.trim().toLowerCase();
    const existing = staffMap.get(key);
    if (existing) return existing;
    const bucket = {
      staffName: name.trim(),
      advanceTxs: [] as Transaction[],
      billTxs: [] as Transaction[],
      returnTxs: [] as Transaction[],
    };
    staffMap.set(key, bucket);
    return bucket;
  };

  for (const tx of posted) {
    if (isAdvanceGivenTx(tx)) {
      const name = resolveAdvanceStaffName(tx, staffMembers);
      ensureStaffBucket(name).advanceTxs.push(tx);
    } else if (isBillAgainstAdvanceTx(tx)) {
      const name = resolveAdvanceStaffName(tx, staffMembers);
      ensureStaffBucket(name).billTxs.push(tx);
    } else if (isAdvanceReturnedTx(tx)) {
      const name = resolveAdvanceStaffName(tx, staffMembers);
      ensureStaffBucket(name).returnTxs.push(tx);
    }
  }

  const staffSummaries: StaffAdvanceSummaryRow[] = [];
  const openAdvanceRecords: AdvanceRecordStatus[] = [];

  for (const bucket of staffMap.values()) {
    const sortedAdvances = bucket.advanceTxs
      .slice()
      .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
    const sortedBills = bucket.billTxs
      .slice()
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    const sortedReturns = bucket.returnTxs
      .slice()
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));

    const advanceStatuses: AdvanceRecordStatus[] = sortedAdvances.map((adv) => ({
      tx: adv,
      staffName: bucket.staffName,
      advanceAmount: roundMoney(Number(adv.amount) || 0),
      settledBills: 0,
      cashReturned: 0,
      remainingBalance: roundMoney(Number(adv.amount) || 0),
    }));

    const byAdvId = new Map<string, AdvanceRecordStatus>();
    advanceStatuses.forEach((st) => byAdvId.set(st.tx.id, st));

    // Apply explicitly linked bills & returns first
    const unlinkedBills: Transaction[] = [];
    for (const bill of sortedBills) {
      const amt = roundMoney(Number(bill.amount) || 0);
      if (bill.advanceTransactionId && byAdvId.has(bill.advanceTransactionId)) {
        const target = byAdvId.get(bill.advanceTransactionId)!;
        target.settledBills = roundMoney(target.settledBills + amt);
        target.remainingBalance = roundMoney(
          target.advanceAmount - target.settledBills - target.cashReturned
        );
      } else {
        unlinkedBills.push(bill);
      }
    }

    const unlinkedReturns: Transaction[] = [];
    for (const ret of sortedReturns) {
      const amt = roundMoney(Number(ret.amount) || 0);
      if (ret.advanceTransactionId && byAdvId.has(ret.advanceTransactionId)) {
        const target = byAdvId.get(ret.advanceTransactionId)!;
        target.cashReturned = roundMoney(target.cashReturned + amt);
        target.remainingBalance = roundMoney(
          target.advanceAmount - target.settledBills - target.cashReturned
        );
      } else {
        unlinkedReturns.push(ret);
      }
    }

    // Apply unlinked bills/returns FIFO against open advances
    for (const bill of unlinkedBills) {
      let remBill = roundMoney(Number(bill.amount) || 0);
      for (const st of advanceStatuses) {
        if (remBill <= 0) break;
        if (st.remainingBalance <= 0) continue;
        const apply = Math.min(remBill, st.remainingBalance);
        st.settledBills = roundMoney(st.settledBills + apply);
        st.remainingBalance = roundMoney(
          st.advanceAmount - st.settledBills - st.cashReturned
        );
        remBill = roundMoney(remBill - apply);
      }
    }

    for (const ret of unlinkedReturns) {
      let remRet = roundMoney(Number(ret.amount) || 0);
      for (const st of advanceStatuses) {
        if (remRet <= 0) break;
        if (st.remainingBalance <= 0) continue;
        const apply = Math.min(remRet, st.remainingBalance);
        st.cashReturned = roundMoney(st.cashReturned + apply);
        st.remainingBalance = roundMoney(
          st.advanceAmount - st.settledBills - st.cashReturned
        );
        remRet = roundMoney(remRet - apply);
      }
    }

    const advanceGiven = roundMoney(
      sortedAdvances.reduce((s, t) => s + (Number(t.amount) || 0), 0)
    );
    const billsSubmitted = roundMoney(
      sortedBills.reduce((s, t) => s + (Number(t.amount) || 0), 0)
    );
    const cashReturned = roundMoney(
      sortedReturns.reduce((s, t) => s + (Number(t.amount) || 0), 0)
    );
    const remainingBalance = roundMoney(advanceGiven - billsSubmitted - cashReturned);

    const allDates = [...sortedAdvances, ...sortedBills, ...sortedReturns]
      .map((t) => t.date)
      .filter(Boolean)
      .sort()
      .reverse();

    advanceStatuses.forEach((st) => {
      if (st.remainingBalance > 0.005) {
        openAdvanceRecords.push(st);
      }
    });

    staffSummaries.push({
      staffName: bucket.staffName,
      advanceGiven,
      billsSubmitted,
      cashReturned,
      remainingBalance,
      advanceCount: sortedAdvances.length,
      billCount: sortedBills.length,
      returnCount: sortedReturns.length,
      lastActivityDate: allDates[0] || '',
      advances: advanceStatuses.slice().reverse(),
      bills: sortedBills,
      returns: sortedReturns,
    });
  }

  staffSummaries.sort((a, b) => {
    if (Math.abs(b.remainingBalance) !== Math.abs(a.remainingBalance)) {
      return b.remainingBalance - a.remainingBalance;
    }
    return b.advanceGiven - a.advanceGiven;
  });

  const totalAdvanceGiven = roundMoney(
    staffSummaries.reduce((s, r) => s + r.advanceGiven, 0)
  );
  const totalBillsSubmitted = roundMoney(
    staffSummaries.reduce((s, r) => s + r.billsSubmitted, 0)
  );
  const totalCashReturned = roundMoney(
    staffSummaries.reduce((s, r) => s + r.cashReturned, 0)
  );
  const totalRemainingWithStaff = roundMoney(
    totalAdvanceGiven - totalBillsSubmitted - totalCashReturned
  );
  const activeHoldersCount = staffSummaries.filter(
    (r) => Math.abs(r.remainingBalance) >= 0.01
  ).length;

  return {
    staffSummaries,
    openAdvanceRecords,
    totals: {
      totalAdvanceGiven,
      totalBillsSubmitted,
      totalCashReturned,
      totalRemainingWithStaff,
      activeHoldersCount,
    },
  };
}

export function buildGiveAdvancePayload(params: {
  date: string;
  register: Transaction['register'];
  amount: number;
  staffName: string;
  subCategory?: string;
  description?: string;
  invoiceNumber?: string;
  referenceId?: string;
}): Omit<Transaction, 'id' | 'timestamp' | 'status' | 'journalEntries'> {
  const amt = roundMoney(params.amount);
  const cleanStaff = params.staffName.trim().slice(0, 120);
  const cleanSub = (params.subCategory || 'Advance Given to Staff').trim().slice(0, 120);
  const sourceAccount =
    params.register === 'ticket_counter'
      ? 'Ticket Counter Cash'
      : params.register === 'bank_payment'
        ? 'Company Bank Account'
        : params.register === 'general'
          ? 'Capital From Owner'
          : 'Supermarket Cash';

  return {
    date: params.date,
    register: params.register,
    type: 'expense',
    sourceAccount,
    targetAccount: STAFF_EXPENSE_ADVANCE_CATEGORY,
    amount: amt,
    description: (
      params.description?.trim() || `${cleanSub} — ${cleanStaff}`
    ).slice(0, 300),
    category: STAFF_EXPENSE_ADVANCE_CATEGORY,
    subCategory: cleanSub,
    staffName: cleanStaff,
    advanceAction: 'advance_given',
    supplierName: cleanStaff,
    invoiceNumber: params.invoiceNumber?.trim() || undefined,
    referenceId: params.referenceId?.trim() || undefined,
    vatStatus: 'no_vat',
    vatPercentage: 0,
    vatAmount: 0,
    totalPaid: amt,
    createdBy: 'User',
  };
}

export function buildBillAgainstAdvancePayload(params: {
  date: string;
  amount: number;
  staffName: string;
  category: string;
  subCategory?: string;
  supplierName?: string;
  invoiceNumber?: string;
  referenceId?: string;
  description?: string;
  advanceTransactionId?: string;
}): Omit<Transaction, 'id' | 'timestamp' | 'status' | 'journalEntries'> {
  const amt = roundMoney(params.amount);
  const cleanStaff = params.staffName.trim().slice(0, 120);
  const cleanCategory = (params.category || 'General Expenses').trim().slice(0, 120);
  const cleanSub = (params.subCategory || 'Bills Submitted Against Advance').trim().slice(0, 120);
  const cleanSupplier = params.supplierName?.trim().slice(0, 120);

  return {
    date: params.date,
    register: 'general',
    type: 'expense',
    sourceAccount: STAFF_EXPENSE_ADVANCE_CATEGORY,
    targetAccount: cleanCategory,
    amount: amt,
    description: (
      params.description?.trim() ||
      `Bill by ${cleanStaff}: ${cleanCategory}${cleanSub ? ` (${cleanSub})` : ''}${cleanSupplier ? ` — ${cleanSupplier}` : ''}`
    ).slice(0, 300),
    category: cleanCategory,
    subCategory: cleanSub,
    staffName: cleanStaff,
    advanceAction: 'bill_against_advance',
    advanceTransactionId: params.advanceTransactionId?.trim() || undefined,
    supplierName: cleanSupplier || cleanStaff,
    invoiceNumber: params.invoiceNumber?.trim() || undefined,
    referenceId: params.referenceId?.trim() || `Advance Bill (${cleanStaff})`,
    vatStatus: 'no_vat',
    vatPercentage: 0,
    vatAmount: 0,
    totalPaid: amt,
    createdBy: 'User',
  };
}

export function buildAdvanceReturnPayload(params: {
  date: string;
  register: 'ticket_counter' | 'supermarket';
  amount: number;
  staffName: string;
  description?: string;
  referenceId?: string;
  advanceTransactionId?: string;
}): Omit<Transaction, 'id' | 'timestamp' | 'status' | 'journalEntries'> {
  const amt = roundMoney(params.amount);
  const cleanStaff = params.staffName.trim().slice(0, 120);
  const targetAccount =
    params.register === 'ticket_counter' ? 'Ticket Counter Cash' : 'Supermarket Cash';

  return {
    date: params.date,
    register: params.register,
    type: 'receipt',
    sourceAccount: STAFF_EXPENSE_ADVANCE_CATEGORY,
    targetAccount,
    amount: amt,
    description: (
      params.description?.trim() || `Unspent Expense Advance Returned by ${cleanStaff}`
    ).slice(0, 300),
    category: STAFF_EXPENSE_ADVANCE_CATEGORY,
    subCategory: 'Unspent Advance Returned',
    staffName: cleanStaff,
    advanceAction: 'advance_returned',
    advanceTransactionId: params.advanceTransactionId?.trim() || undefined,
    supplierName: cleanStaff,
    referenceId: params.referenceId?.trim() || undefined,
    vatStatus: 'no_vat',
    vatPercentage: 0,
    vatAmount: 0,
    totalPaid: amt,
    createdBy: 'User',
  };
}
