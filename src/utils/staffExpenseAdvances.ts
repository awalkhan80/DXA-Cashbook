import { StaffExpenseAdvanceRecord, StaffMember, Transaction } from '../types/accounting';
import { STAFF_EXPENSE_ADVANCE_CATEGORY, isExpenseAdvanceCategory } from '../data/defaultAccounts';

export function isBillAgainstAdvanceTx(tx: Transaction): boolean {
  if (!tx || tx.status !== 'posted' || tx.type !== 'expense') return false;
  if (tx.advanceAction === 'bill_against_advance') return true;
  if (isExpenseAdvanceCategory(tx.sourceAccount)) return true;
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
  id: string;
  tx: Transaction;
  staffName: string;
  subCategory: string;
  billSubCategories: string[];
  advanceAmount: number;
  settledBills: number;
  cashReturned: number;
  remainingBalance: number;
  status: 'open' | 'partially_settled' | 'settled';
  bills: Transaction[];
  returns: Transaction[];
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
  advanceSubCategories: string[];
  billSubCategories: string[];
  advances: AdvanceRecordStatus[];
  bills: Transaction[];
  returns: Transaction[];
}

export interface StaffAdvanceLedgerSummary {
  staffSummaries: StaffAdvanceSummaryRow[];
  openAdvanceRecords: AdvanceRecordStatus[];
  allAdvanceRecords: AdvanceRecordStatus[];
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

function resolveAdvanceStatus(
  advanceAmount: number,
  settledBills: number,
  cashReturned: number,
  remainingBalance: number
): 'open' | 'partially_settled' | 'settled' {
  if (remainingBalance <= 0.005) return 'settled';
  if (settledBills > 0.005 || cashReturned > 0.005 || remainingBalance < advanceAmount - 0.005) {
    return 'partially_settled';
  }
  return 'open';
}

export function computeStaffAdvanceLedger(
  transactions: Transaction[],
  staffMembers: StaffMember[] = [],
  advanceRecords: StaffExpenseAdvanceRecord[] = []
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

  const seenAdvanceIds = new Set<string>();
  const advanceStaffById = new Map<string, string>();

  for (const tx of posted) {
    if (isAdvanceGivenTx(tx)) {
      const name = resolveAdvanceStaffName(tx, staffMembers);
      ensureStaffBucket(name).advanceTxs.push(tx);
      seenAdvanceIds.add(tx.id);
      advanceStaffById.set(tx.id, name);
    }
  }

  // Merge standalone DB advance records if their linked transaction isn't in the current snapshot
  for (const rec of Array.isArray(advanceRecords) ? advanceRecords : []) {
    if (!rec || !rec.id) continue;
    const linkedId = rec.linkedTransactionId || rec.id;
    if (seenAdvanceIds.has(rec.id) || seenAdvanceIds.has(linkedId)) continue;
    const syntheticTx: Transaction = {
      id: rec.id,
      timestamp: `${rec.date}T00:00:00.000Z`,
      date: rec.date,
      register: rec.register,
      type: 'expense',
      sourceAccount: rec.sourceAccount,
      targetAccount: STAFF_EXPENSE_ADVANCE_CATEGORY,
      amount: roundMoney(rec.amount),
      description: rec.purpose || `Staff Expense Advance — ${rec.staffName}`,
      category: STAFF_EXPENSE_ADVANCE_CATEGORY,
      subCategory: 'Advance Given to Staff',
      staffName: rec.staffName,
      advanceAction: 'advance_given',
      vatStatus: 'no_vat',
      vatPercentage: 0,
      vatAmount: 0,
      totalPaid: roundMoney(rec.amount),
      status: 'posted',
      journalEntries: [],
      createdBy: rec.createdBy || 'User',
    };
    ensureStaffBucket(rec.staffName).advanceTxs.push(syntheticTx);
    seenAdvanceIds.add(rec.id);
    advanceStaffById.set(rec.id, rec.staffName);
  }

  for (const tx of posted) {
    if (isBillAgainstAdvanceTx(tx)) {
      const linkedStaff = tx.advanceTransactionId
        ? advanceStaffById.get(tx.advanceTransactionId)
        : undefined;
      const name = linkedStaff || resolveAdvanceStaffName(tx, staffMembers);
      ensureStaffBucket(name).billTxs.push(tx);
    } else if (isAdvanceReturnedTx(tx)) {
      const linkedStaff = tx.advanceTransactionId
        ? advanceStaffById.get(tx.advanceTransactionId)
        : undefined;
      const name = linkedStaff || resolveAdvanceStaffName(tx, staffMembers);
      ensureStaffBucket(name).returnTxs.push(tx);
    }
  }

  const staffSummaries: StaffAdvanceSummaryRow[] = [];
  const openAdvanceRecords: AdvanceRecordStatus[] = [];
  const allAdvanceRecords: AdvanceRecordStatus[] = [];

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

    const advanceStatuses: AdvanceRecordStatus[] = sortedAdvances.map((adv) => {
      const advAmt = roundMoney(Number(adv.amount) || 0);
      const subCat = String(adv.subCategory || '').trim() || 'Official Expense Advance';
      return {
        id: adv.id,
        tx: adv,
        staffName: bucket.staffName,
        subCategory: subCat,
        billSubCategories: [],
        advanceAmount: advAmt,
        settledBills: 0,
        cashReturned: 0,
        remainingBalance: advAmt,
        status: 'open',
        bills: [],
        returns: [],
      };
    });

    const byAdvId = new Map<string, AdvanceRecordStatus>();
    advanceStatuses.forEach((st) => byAdvId.set(st.id, st));

    // Settle explicitly linked bills against their exact original Advance ID
    const unlinkedBills: Transaction[] = [];
    for (const bill of sortedBills) {
      const amt = roundMoney(Number(bill.amount) || 0);
      if (bill.advanceTransactionId && byAdvId.has(bill.advanceTransactionId)) {
        const target = byAdvId.get(bill.advanceTransactionId)!;
        target.settledBills = roundMoney(target.settledBills + amt);
        target.remainingBalance = roundMoney(
          target.advanceAmount - target.settledBills - target.cashReturned
        );
        target.bills.push(bill);
      } else {
        unlinkedBills.push(bill);
      }
    }

    // Apply explicitly linked cash returns against their exact original Advance ID
    const unlinkedReturns: Transaction[] = [];
    for (const ret of sortedReturns) {
      const amt = roundMoney(Number(ret.amount) || 0);
      if (ret.advanceTransactionId && byAdvId.has(ret.advanceTransactionId)) {
        const target = byAdvId.get(ret.advanceTransactionId)!;
        target.cashReturned = roundMoney(target.cashReturned + amt);
        target.remainingBalance = roundMoney(
          target.advanceAmount - target.settledBills - target.cashReturned
        );
        target.returns.push(ret);
      } else {
        unlinkedReturns.push(ret);
      }
    }

    // Legacy fallback only for historical entries missing advanceTransactionId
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
        st.bills.push(bill);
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
        st.returns.push(ret);
        remRet = roundMoney(remRet - apply);
      }
    }

    advanceStatuses.forEach((st) => {
      st.billSubCategories = Array.from(
        new Set(
          st.bills
            .map((b) => String(b.subCategory || b.category || '').trim())
            .filter(Boolean)
        )
      );
      st.status = resolveAdvanceStatus(
        st.advanceAmount,
        st.settledBills,
        st.cashReturned,
        st.remainingBalance
      );
      allAdvanceRecords.push(st);
      if (st.remainingBalance > 0.005) {
        openAdvanceRecords.push(st);
      }
    });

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

    const advanceSubCategories = Array.from(
      new Set(
        advanceStatuses
          .map((a) => a.subCategory)
          .filter(Boolean)
      )
    );
    const billSubCategories = Array.from(
      new Set(
        sortedBills
          .map((b) => String(b.subCategory || b.category || '').trim())
          .filter(Boolean)
      )
    );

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
      advanceSubCategories,
      billSubCategories,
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

  allAdvanceRecords.sort((a, b) => String(b.tx.date || '').localeCompare(String(a.tx.date || '')));
  openAdvanceRecords.sort((a, b) => String(a.tx.date || '').localeCompare(String(b.tx.date || '')));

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
    allAdvanceRecords,
    totals: {
      totalAdvanceGiven,
      totalBillsSubmitted,
      totalCashReturned,
      totalRemainingWithStaff,
      activeHoldersCount,
    },
  };
}

export function buildStaffExpenseAdvanceRecord(
  advanceTx: Transaction,
  allTransactions: Transaction[],
  staffMembers: StaffMember[] = []
): StaffExpenseAdvanceRecord {
  const posted = (Array.isArray(allTransactions) ? allTransactions : []).filter(
    (t) => t && t.status === 'posted' && t.advanceTransactionId === advanceTx.id
  );
  const settledBillsAmount = roundMoney(
    posted
      .filter((t) => isBillAgainstAdvanceTx(t))
      .reduce((sum, t) => sum + (Number(t.amount) || 0), 0)
  );
  const returnedCashAmount = roundMoney(
    posted
      .filter((t) => isAdvanceReturnedTx(t))
      .reduce((sum, t) => sum + (Number(t.amount) || 0), 0)
  );
  const amount = roundMoney(Number(advanceTx.amount) || 0);
  const remainingBalance = roundMoney(amount - settledBillsAmount - returnedCashAmount);
  return {
    id: advanceTx.id,
    date: advanceTx.date,
    staffName: resolveAdvanceStaffName(advanceTx, staffMembers).slice(0, 120),
    register: advanceTx.register,
    sourceAccount: String(advanceTx.sourceAccount || 'Ticket Counter Cash').slice(0, 120),
    amount,
    settledBillsAmount,
    returnedCashAmount,
    remainingBalance,
    status: resolveAdvanceStatus(
      amount,
      settledBillsAmount,
      returnedCashAmount,
      remainingBalance
    ),
    purpose: String(advanceTx.description || `Staff Expense Advance — ${advanceTx.staffName || ''}`).slice(0, 300),
    linkedTransactionId: advanceTx.id,
    createdBy: String(advanceTx.createdBy || 'User').slice(0, 120),
  };
}

export const TRACK_ONLY_ADVANCE_SOURCE = 'Already Paid in Cashbook (No Deduction)';

export function isTrackOnlyAdvanceTx(tx: Partial<Transaction> | null | undefined): boolean {
  if (!tx) return false;
  return (
    tx.register === 'general' &&
    (String(tx.sourceAccount || '').toLowerCase().includes('no deduction') ||
      String(tx.referenceId || '').trim().toUpperCase() === 'TC-TRACK-ONLY')
  );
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
  trackOnly?: boolean;
}): Omit<Transaction, 'id' | 'timestamp' | 'status' | 'journalEntries'> {
  const amt = roundMoney(params.amount);
  const cleanStaff = params.staffName.trim().slice(0, 120);
  const cleanSub = (params.subCategory || 'Advance Given to Staff').trim().slice(0, 120);
  const effectiveRegister: Transaction['register'] = params.trackOnly ? 'general' : params.register;
  const sourceAccount = params.trackOnly
    ? TRACK_ONLY_ADVANCE_SOURCE
    : params.register === 'ticket_counter'
      ? 'Ticket Counter Cash'
      : params.register === 'bank_payment'
        ? 'Company Bank Account'
        : params.register === 'general'
          ? 'Capital From Owner'
          : 'Supermarket Cash';

  return {
    date: params.date,
    register: effectiveRegister,
    type: 'expense',
    sourceAccount,
    targetAccount: STAFF_EXPENSE_ADVANCE_CATEGORY,
    amount: amt,
    description: (
      params.description?.trim() ||
      `${cleanSub} — ${cleanStaff}${params.trackOnly ? ' (Track Only)' : ''}`
    ).slice(0, 300),
    category: STAFF_EXPENSE_ADVANCE_CATEGORY,
    subCategory: cleanSub,
    staffName: cleanStaff,
    advanceAction: 'advance_given',
    supplierName: cleanStaff,
    invoiceNumber: params.invoiceNumber?.trim() || undefined,
    referenceId:
      params.referenceId?.trim() ||
      (params.trackOnly ? 'TC-TRACK-ONLY' : undefined),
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
  advanceTransactionId: string;
}): Omit<Transaction, 'id' | 'timestamp' | 'status' | 'journalEntries'> {
  const cleanAdvId = String(params.advanceTransactionId || '').trim();
  if (!cleanAdvId) {
    throw new Error(
      'Original Staff Expense Advance ID is required when settling bills against an advance.'
    );
  }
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
      `Bill by ${cleanStaff} [${cleanAdvId}]: ${cleanCategory}${cleanSub ? ` (${cleanSub})` : ''}${cleanSupplier ? ` — ${cleanSupplier}` : ''}`
    ).slice(0, 300),
    category: cleanCategory,
    subCategory: cleanSub,
    staffName: cleanStaff,
    advanceAction: 'bill_against_advance',
    advanceTransactionId: cleanAdvId,
    supplierName: cleanSupplier || cleanStaff,
    invoiceNumber: params.invoiceNumber?.trim() || undefined,
    referenceId: params.referenceId?.trim() || `Advance Bill (${cleanAdvId})`,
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
  advanceTransactionId: string;
}): Omit<Transaction, 'id' | 'timestamp' | 'status' | 'journalEntries'> {
  const cleanAdvId = String(params.advanceTransactionId || '').trim();
  if (!cleanAdvId) {
    throw new Error(
      'Original Staff Expense Advance ID is required when recording unspent cash returned against an advance.'
    );
  }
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
      params.description?.trim() ||
      `Unspent Expense Advance Returned by ${cleanStaff} [${cleanAdvId}]`
    ).slice(0, 300),
    category: STAFF_EXPENSE_ADVANCE_CATEGORY,
    subCategory: 'Unspent Advance Returned',
    staffName: cleanStaff,
    advanceAction: 'advance_returned',
    advanceTransactionId: cleanAdvId,
    supplierName: cleanStaff,
    referenceId: params.referenceId?.trim() || `Advance Return (${cleanAdvId})`,
    vatStatus: 'no_vat',
    vatPercentage: 0,
    vatAmount: 0,
    totalPaid: amt,
    createdBy: 'User',
  };
}
