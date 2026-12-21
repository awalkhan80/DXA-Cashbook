import React, { useMemo, useRef, useState } from 'react';
import {
  Account,
  StaffExpenseAdvanceRecord,
  StaffMember,
  Transaction,
} from '../types/accounting';
import { DEFAULT_STAFF_LIST } from '../data/defaultStaff';
import {
  BASE_CHART_OF_ACCOUNTS,
  STAFF_EXPENSE_ADVANCE_CATEGORY,
  getExpenseSubCategoryOptions,
  getMergedCategoryOptions,
} from '../data/defaultAccounts';
import {
  TRACK_ONLY_ADVANCE_SOURCE,
  buildAdvanceReturnPayload,
  buildBillAgainstAdvancePayload,
  buildGiveAdvancePayload,
  computeStaffAdvanceLedger,
  isTrackOnlyAdvanceTx,
} from '../utils/staffExpenseAdvances';
import { createClientRequestId } from '../services/firestoreLedger';
import {
  AlertTriangle,
  Coins,
  Edit3,
  FileCheck2,
  Loader2,
  Plus,
  RotateCcw,
  Search,
  Ticket,
  Trash2,
  X,
} from 'lucide-react';

interface TicketCounterAdvancePanelProps {
  transactions: Transaction[];
  staffMembers?: StaffMember[];
  chartAccounts?: Account[];
  staffExpenseAdvances?: StaffExpenseAdvanceRecord[];
  onAddTransaction: (
    tx: Omit<Transaction, 'id' | 'timestamp' | 'status' | 'journalEntries'>,
    clientRequestId: string
  ) => Promise<void>;
  onOpenEditModal?: (tx: Transaction) => void;
  onUpdateTransaction?: (
    id: string,
    expectedVersion: number,
    updated: Partial<Transaction>
  ) => Promise<void>;
  onDeleteTransaction?: (id: string) => void;
}

type PanelActionMode = 'none' | 'give_advance' | 'submit_bill' | 'return_cash';

const CUSTOM_CAT_VAL = '__custom_cat__';
const CUSTOM_SUB_VAL = '__custom_sub__';

export const TicketCounterAdvancePanel: React.FC<TicketCounterAdvancePanelProps> = ({
  transactions,
  staffMembers = DEFAULT_STAFF_LIST,
  chartAccounts = BASE_CHART_OF_ACCOUNTS,
  staffExpenseAdvances = [],
  onAddTransaction,
  onOpenEditModal,
  onUpdateTransaction,
  onDeleteTransaction,
}) => {
  const activeStaff = useMemo(
    () =>
      (staffMembers.length > 0 ? staffMembers : DEFAULT_STAFF_LIST).filter(
        (s) => s.active !== false
      ),
    [staffMembers]
  );

  const ledger = useMemo(
    () => computeStaffAdvanceLedger(transactions, activeStaff, staffExpenseAdvances),
    [transactions, activeStaff, staffExpenseAdvances]
  );

  const ticketAdvances = useMemo(
    () =>
      ledger.allAdvanceRecords.filter(
        (adv) =>
          adv.tx.register === 'ticket_counter' ||
          adv.tx.sourceAccount === TRACK_ONLY_ADVANCE_SOURCE ||
          adv.tx.referenceId === 'TC-TRACK-ONLY'
      ),
    [ledger.allAdvanceRecords]
  );

  const openTicketAdvances = useMemo(
    () => ticketAdvances.filter((adv) => adv.remainingBalance > 0.005),
    [ticketAdvances]
  );

  const [advSearch, setAdvSearch] = useState('');
  const [advDateFrom, setAdvDateFrom] = useState('');
  const [advDateTo, setAdvDateTo] = useState('');
  const [advStaffFilter, setAdvStaffFilter] = useState('all');
  const [advStatusFilter, setAdvStatusFilter] = useState<'all' | 'open' | 'partially_settled' | 'settled'>('all');

  const advStaffOptions = useMemo(
    () =>
      Array.from(new Set(ticketAdvances.map((a) => a.staffName.trim()).filter(Boolean))).sort((a, b) =>
        a.localeCompare(b)
      ),
    [ticketAdvances]
  );

  const hasAdvFilters =
    Boolean(advSearch.trim()) ||
    Boolean(advDateFrom) ||
    Boolean(advDateTo) ||
    advStaffFilter !== 'all' ||
    advStatusFilter !== 'all';

  const resetAdvFilters = () => {
    setAdvSearch('');
    setAdvDateFrom('');
    setAdvDateTo('');
    setAdvStaffFilter('all');
    setAdvStatusFilter('all');
  };

  const filteredTicketAdvances = useMemo(() => {
    const q = advSearch.trim().toLowerCase().replace(/,/g, '');
    return ticketAdvances.filter((adv) => {
      if (advDateFrom && adv.tx.date < advDateFrom) return false;
      if (advDateTo && adv.tx.date > advDateTo) return false;
      if (
        advStaffFilter !== 'all' &&
        adv.staffName.trim().toLowerCase() !== advStaffFilter.toLowerCase()
      ) {
        return false;
      }
      if (advStatusFilter !== 'all' && adv.status !== advStatusFilter) return false;
      if (q) {
        const hay = `${adv.id} ${adv.tx.date} ${adv.staffName} ${adv.subCategory} ${adv.billSubCategories.join(' ')} ${adv.tx.description || ''} ${adv.advanceAmount} ${adv.remainingBalance}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [ticketAdvances, advSearch, advDateFrom, advDateTo, advStaffFilter, advStatusFilter]);

  const totals = useMemo(() => {
    let issued = 0;
    let bills = 0;
    let returned = 0;
    let remaining = 0;
    for (const adv of filteredTicketAdvances) {
      issued += adv.advanceAmount;
      bills += adv.settledBills;
      returned += adv.cashReturned;
      remaining += adv.remainingBalance;
    }
    return {
      issued: Math.round(issued * 100) / 100,
      bills: Math.round(bills * 100) / 100,
      returned: Math.round(returned * 100) / 100,
      remaining: Math.round(remaining * 100) / 100,
    };
  }, [filteredTicketAdvances]);

  const employeeBalances = useMemo(() => {
    const map = new Map<
      string,
      {
        staffName: string;
        issued: number;
        bills: number;
        returned: number;
        remaining: number;
        openAdvanceId: string;
        advanceCount: number;
        billCount: number;
      }
    >();
    for (const adv of filteredTicketAdvances) {
      const key = adv.staffName.trim().toLowerCase();
      const existing = map.get(key) || {
        staffName: adv.staffName,
        issued: 0,
        bills: 0,
        returned: 0,
        remaining: 0,
        openAdvanceId: '',
        advanceCount: 0,
        billCount: 0,
      };
      existing.issued = Math.round((existing.issued + adv.advanceAmount) * 100) / 100;
      existing.bills = Math.round((existing.bills + adv.settledBills) * 100) / 100;
      existing.returned = Math.round((existing.returned + adv.cashReturned) * 100) / 100;
      existing.remaining = Math.round((existing.remaining + adv.remainingBalance) * 100) / 100;
      existing.advanceCount += 1;
      existing.billCount += adv.bills.length;
      if (!existing.openAdvanceId && adv.remainingBalance > 0.005) {
        existing.openAdvanceId = adv.id;
      }
      map.set(key, existing);
    }
    return Array.from(map.values()).sort((a, b) => b.remaining - a.remaining);
  }, [filteredTicketAdvances]);

  const billCategoryOptions = useMemo(
    () =>
      getMergedCategoryOptions('expense', chartAccounts).filter(
        (c) => c !== STAFF_EXPENSE_ADVANCE_CATEGORY
      ),
    [chartAccounts]
  );

  const advanceSubCategories = useMemo(
    () =>
      getExpenseSubCategoryOptions(STAFF_EXPENSE_ADVANCE_CATEGORY).filter(
        (s) => s.trim().toLowerCase() !== 'unspent advance returned'
      ),
    []
  );

  const [actionMode, setActionMode] = useState<PanelActionMode>('none');
  const [selectedStaffName, setSelectedStaffName] = useState<string>(
    activeStaff[0]?.name || 'Awal Khan'
  );
  const [selectedAdvanceId, setSelectedAdvanceId] = useState<string>('');
  const [advSubCategory, setAdvSubCategory] = useState<string>(
    advanceSubCategories[0] || 'Official Expense Advance'
  );
  const [customAdvSubCategory, setCustomAdvSubCategory] = useState('');
  const [billCategory, setBillCategory] = useState<string>(
    billCategoryOptions[0] || 'Café Expenses'
  );
  const [customBillCategory, setCustomBillCategory] = useState('');
  const [billSubCategory, setBillSubCategory] = useState<string>(
    getExpenseSubCategoryOptions(billCategoryOptions[0] || 'Café Expenses')[0] || ''
  );
  const [customBillSubCategory, setCustomBillSubCategory] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
  const [supplierName, setSupplierName] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [description, setDescription] = useState('');
  const [trackOnlyMode, setTrackOnlyMode] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [togglingTrackOnlyId, setTogglingTrackOnlyId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const matchingExpenseByAdvId = useMemo(() => {
    const map = new Map<string, Transaction>();
    const postedTcExpenses = transactions.filter(
      (t) => t && t.status === 'posted' && t.register === 'ticket_counter' && t.type === 'expense'
    );
    for (const adv of ticketAdvances) {
      if (isTrackOnlyAdvanceTx(adv.tx)) continue;
      const advAmt = Number(adv.advanceAmount) || 0;
      const match = postedTcExpenses.find(
        (t) =>
          t.id !== adv.id &&
          t.date === adv.tx.date &&
          Math.abs((Number(t.amount) || 0) - advAmt) < 0.01
      );
      if (match) map.set(adv.id, match);
    }
    return map;
  }, [transactions, ticketAdvances]);

  const handleConvertToTrackOnly = async (advTx: Transaction) => {
    if (!onUpdateTransaction || togglingTrackOnlyId) return;
    setTogglingTrackOnlyId(advTx.id);
    setFormError(null);
    try {
      await onUpdateTransaction(advTx.id, advTx.version || 1, {
        register: 'general',
        sourceAccount: TRACK_ONLY_ADVANCE_SOURCE,
        referenceId: 'TC-TRACK-ONLY',
      });
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Failed to convert advance to Track Only.'
      );
    } finally {
      setTogglingTrackOnlyId(null);
    }
  };

  const requestIdRef = useRef<string>(createClientRequestId('tcadv'));
  const lockRef = useRef<boolean>(false);

  const resolvedAdvanceId = useMemo(() => {
    if (selectedAdvanceId && openTicketAdvances.some((a) => a.id === selectedAdvanceId)) {
      return selectedAdvanceId;
    }
    return openTicketAdvances[0]?.id || '';
  }, [selectedAdvanceId, openTicketAdvances]);

  const targetAdvance = useMemo(
    () => openTicketAdvances.find((a) => a.id === resolvedAdvanceId) || null,
    [openTicketAdvances, resolvedAdvanceId]
  );

  const resolvedBillCategory =
    billCategory === CUSTOM_CAT_VAL
      ? customBillCategory.trim() || billCategoryOptions[0] || 'General Expenses'
      : billCategory;

  const billSubOptions = useMemo(
    () => getExpenseSubCategoryOptions(resolvedBillCategory),
    [resolvedBillCategory]
  );

  const openMode = (mode: PanelActionMode, advId?: string) => {
    setFormError(null);
    setActionMode(mode);
    requestIdRef.current = createClientRequestId('tcadv');

    if (mode === 'give_advance') {
      setAdvSubCategory(advanceSubCategories[0] || 'Official Expense Advance');
      setCustomAdvSubCategory('');
      setTrackOnlyMode(false);
      setAmount('');
      setDescription('');
      setInvoiceNumber('');
      setSupplierName('');
    } else if (mode === 'submit_bill') {
      const target =
        (advId && openTicketAdvances.find((a) => a.id === advId)) ||
        openTicketAdvances[0];
      if (target) {
        setSelectedAdvanceId(target.id);
      }
      const firstCat = billCategoryOptions[0] || 'Café Expenses';
      setBillCategory(firstCat);
      setCustomBillCategory('');
      setBillSubCategory(getExpenseSubCategoryOptions(firstCat)[0] || '');
      setCustomBillSubCategory('');
      setAmount('');
      setSupplierName('');
      setInvoiceNumber('');
      setDescription('');
    } else if (mode === 'return_cash') {
      const target =
        (advId && openTicketAdvances.find((a) => a.id === advId)) ||
        openTicketAdvances[0];
      if (target) {
        setSelectedAdvanceId(target.id);
        setAmount(String(target.remainingBalance));
      } else {
        setAmount('');
      }
      setDescription('');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (lockRef.current || isSaving) return;
    setFormError(null);

    const numAmt = Number(amount) || 0;
    if (!Number.isFinite(numAmt) || numAmt <= 0) {
      setFormError('Please enter a valid amount greater than 0.');
      return;
    }

    if (actionMode === 'give_advance') {
      const sub =
        advSubCategory === CUSTOM_SUB_VAL
          ? customAdvSubCategory.trim()
          : advSubCategory;
      if (!sub) {
        setFormError('Please select or enter an official expense sub-category.');
        return;
      }
    }

    if (actionMode === 'submit_bill') {
      if (!targetAdvance) {
        setFormError('No open Ticket Counter advance found. Issue an advance first.');
        return;
      }
      if (billCategory === CUSTOM_CAT_VAL && !customBillCategory.trim()) {
        setFormError('Please enter a bill category name.');
        return;
      }
      if (billSubCategory === CUSTOM_SUB_VAL && !customBillSubCategory.trim()) {
        setFormError('Please enter a bill sub-category name.');
        return;
      }
    }

    if (actionMode === 'return_cash' && !targetAdvance) {
      setFormError('No open Ticket Counter advance selected.');
      return;
    }

    lockRef.current = true;
    setIsSaving(true);
    try {
      let payload: Omit<Transaction, 'id' | 'timestamp' | 'status' | 'journalEntries'>;
      if (actionMode === 'give_advance') {
        const sub =
          advSubCategory === CUSTOM_SUB_VAL
            ? customAdvSubCategory.trim()
            : advSubCategory;
        payload = buildGiveAdvancePayload({
          date,
          register: 'ticket_counter',
          amount: numAmt,
          staffName: selectedStaffName,
          subCategory: sub || 'Official Expense Advance',
          description: description.trim(),
          invoiceNumber,
          trackOnly: trackOnlyMode,
        });
      } else if (actionMode === 'submit_bill' && targetAdvance) {
        const sub =
          billSubCategory === CUSTOM_SUB_VAL
            ? customBillSubCategory.trim()
            : billSubCategory || billSubOptions[0] || 'Bills Submitted Against Advance';
        payload = buildBillAgainstAdvancePayload({
          date,
          amount: numAmt,
          staffName: targetAdvance.staffName,
          category: resolvedBillCategory,
          subCategory: sub,
          supplierName,
          invoiceNumber,
          description: description.trim(),
          advanceTransactionId: targetAdvance.id,
        });
      } else if (actionMode === 'return_cash' && targetAdvance) {
        payload = buildAdvanceReturnPayload({
          date,
          register: 'ticket_counter',
          amount: numAmt,
          staffName: targetAdvance.staffName,
          description: description.trim(),
          advanceTransactionId: targetAdvance.id,
        });
      } else {
        return;
      }

      await onAddTransaction(payload, requestIdRef.current);
      requestIdRef.current = createClientRequestId('tcadv');
      setActionMode('none');
      setAmount('');
      setDescription('');
      setSupplierName('');
      setInvoiceNumber('');
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Failed to save entry to cloud ledger.'
      );
    } finally {
      lockRef.current = false;
      setIsSaving(false);
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
            <Coins className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-1.5">
              <span>Ticket Counter Official Expense Advance Accounting</span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 text-[11px] font-semibold">
                <Ticket className="w-3 h-3" /> Linked to Ticket Counter
              </span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Advance paid from Ticket Counter Cash deducts counter cash immediately. Submitted bills are deducted from that Staff Advance balance (no double cash deduction), and unspent cash returns to Ticket Counter Cash.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => openMode(actionMode === 'give_advance' ? 'none' : 'give_advance')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold transition shadow-sm"
          >
            <Plus className="w-3.5 h-3.5" />
            Pay Official Advance
          </button>
          {openTicketAdvances.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => openMode(actionMode === 'submit_bill' ? 'none' : 'submit_bill')}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-500 hover:bg-indigo-600 text-white text-xs font-semibold transition shadow-sm"
              >
                <FileCheck2 className="w-3.5 h-3.5" />
                Deduct Bill from Advance
              </button>
              <button
                type="button"
                onClick={() => openMode(actionMode === 'return_cash' ? 'none' : 'return_cash')}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition shadow-sm"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Return Cash
              </button>
            </>
          )}
        </div>
      </div>

      {/* Inline Entry Form */}
      {actionMode !== 'none' && (
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-700">
              {actionMode === 'give_advance'
                ? 'Pay Official Expense Advance from Ticket Counter Cash'
                : actionMode === 'submit_bill'
                  ? 'Deduct Submitted Bill from Staff Official Advance'
                  : 'Deposit Unspent Cash Returned into Ticket Counter'}
            </div>
            <button
              type="button"
              onClick={() => setActionMode('none')}
              className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {actionMode === 'give_advance' && (() => {
            const sameDayExisting = ticketAdvances.filter(
              (a) =>
                a.tx.date === date &&
                a.staffName.trim().toLowerCase() === selectedStaffName.trim().toLowerCase()
            );
            return (
              <div className="space-y-2">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setTrackOnlyMode(false)}
                    className={`px-3 py-2 rounded-xl border text-left text-xs transition ${
                      !trackOnlyMode
                        ? 'bg-amber-50 border-amber-400 text-amber-950 font-bold'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <div>Deduct from Ticket Counter Cash Now</div>
                    <div className="text-[10px] font-normal opacity-80">
                      Use ONLY when handing out brand-new cash today.
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setTrackOnlyMode(true)}
                    className={`px-3 py-2 rounded-xl border text-left text-xs transition ${
                      trackOnlyMode
                        ? 'bg-sky-50 border-sky-400 text-sky-950 font-bold'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <div>Already Paid in Expenses (Track Only)</div>
                    <div className="text-[10px] font-normal opacity-80">
                      Tracks staff balance without deducting Ticket Counter Cash again.
                    </div>
                  </button>
                </div>
                {sameDayExisting.length > 0 && !trackOnlyMode && (
                  <div className="flex items-start gap-2 bg-amber-50 border border-amber-300 rounded-lg px-3 py-2 text-[11px] text-amber-950">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <span>
                      <strong>{selectedStaffName}</strong> already has {sameDayExisting.length}{' '}
                      advance entry on {date} (AED{' '}
                      {sameDayExisting.reduce((s, a) => s + a.advanceAmount, 0).toFixed(2)}). If
                      this cash was already recorded in your expenses, choose{' '}
                      <strong>Already Paid in Expenses (Track Only)</strong> or edit the existing
                      row to avoid deducting cash twice.
                    </span>
                  </div>
                )}
              </div>
            );
          })()}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {actionMode === 'give_advance' ? (
              <>
                <div>
                  <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">
                    Staff Name *
                  </label>
                  <select
                    value={selectedStaffName}
                    onChange={(e) => setSelectedStaffName(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-semibold text-slate-900"
                  >
                    {activeStaff.map((s) => (
                      <option key={s.id} value={s.name}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">
                    Sub-Category *
                  </label>
                  <select
                    value={advSubCategory}
                    onChange={(e) => {
                      setAdvSubCategory(e.target.value);
                      if (e.target.value !== CUSTOM_SUB_VAL) setCustomAdvSubCategory('');
                    }}
                    className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-medium text-slate-900"
                  >
                    {advanceSubCategories.map((sub) => (
                      <option key={sub} value={sub}>
                        {sub}
                      </option>
                    ))}
                    <option value={CUSTOM_SUB_VAL}>+ Custom Sub-Category...</option>
                  </select>
                  {advSubCategory === CUSTOM_SUB_VAL && (
                    <input
                      type="text"
                      placeholder="Custom sub-category..."
                      value={customAdvSubCategory}
                      onChange={(e) => setCustomAdvSubCategory(e.target.value)}
                      className="mt-1.5 w-full px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs"
                    />
                  )}
                </div>
              </>
            ) : (
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">
                  Ticket Counter Official Advance ID *
                </label>
                <select
                  value={resolvedAdvanceId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setSelectedAdvanceId(nextId);
                    if (actionMode === 'return_cash') {
                      const match = openTicketAdvances.find((a) => a.id === nextId);
                      if (match) setAmount(String(match.remainingBalance));
                    }
                  }}
                  className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-semibold text-slate-900"
                >
                  {openTicketAdvances.map((adv) => (
                    <option key={adv.id} value={adv.id}>
                      [{adv.id}] {adv.staffName} • {adv.subCategory} — Paid AED{' '}
                      {adv.advanceAmount.toFixed(2)} (Balance AED {adv.remainingBalance.toFixed(2)})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {actionMode === 'submit_bill' && (
              <>
                <div>
                  <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">
                    Bill Category *
                  </label>
                  <select
                    value={billCategory}
                    onChange={(e) => {
                      const nextCat = e.target.value;
                      setBillCategory(nextCat);
                      setCustomBillCategory('');
                      const opts = getExpenseSubCategoryOptions(
                        nextCat === CUSTOM_CAT_VAL ? '' : nextCat
                      );
                      setBillSubCategory(opts[0] || '');
                      setCustomBillSubCategory('');
                    }}
                    className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-medium text-slate-900"
                  >
                    {billCategoryOptions.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                    <option value={CUSTOM_CAT_VAL}>+ Custom Category...</option>
                  </select>
                  {billCategory === CUSTOM_CAT_VAL && (
                    <input
                      type="text"
                      placeholder="Custom bill category..."
                      value={customBillCategory}
                      onChange={(e) => setCustomBillCategory(e.target.value)}
                      className="mt-1.5 w-full px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs"
                    />
                  )}
                </div>
                <div>
                  <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">
                    Bill Sub-Category *
                  </label>
                  <select
                    value={billSubCategory}
                    onChange={(e) => {
                      setBillSubCategory(e.target.value);
                      if (e.target.value !== CUSTOM_SUB_VAL) setCustomBillSubCategory('');
                    }}
                    className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-medium text-slate-900"
                  >
                    {billSubOptions.map((sub) => (
                      <option key={sub} value={sub}>
                        {sub}
                      </option>
                    ))}
                    <option value={CUSTOM_SUB_VAL}>+ Custom Sub-Category...</option>
                  </select>
                  {billSubCategory === CUSTOM_SUB_VAL && (
                    <input
                      type="text"
                      placeholder="Custom sub-category..."
                      value={customBillSubCategory}
                      onChange={(e) => setCustomBillSubCategory(e.target.value)}
                      className="mt-1.5 w-full px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs"
                    />
                  )}
                </div>
              </>
            )}

            <div>
              <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">
                {actionMode === 'submit_bill'
                  ? 'Bill Amount (AED) *'
                  : actionMode === 'return_cash'
                    ? 'Returned Cash (AED) *'
                    : 'Advance Paid (AED) *'}
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                placeholder="0.00"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-900 tabular-nums"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">
                Date *
              </label>
              <input
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-medium text-slate-900"
              />
            </div>

            {actionMode === 'submit_bill' && (
              <>
                <div>
                  <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">
                    Supplier / Shop
                  </label>
                  <input
                    type="text"
                    placeholder="Vendor name..."
                    value={supplierName}
                    onChange={(e) => setSupplierName(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">
                    Bill / Invoice #
                  </label>
                  <input
                    type="text"
                    placeholder="INV-001"
                    value={invoiceNumber}
                    onChange={(e) => setInvoiceNumber(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs"
                  />
                </div>
              </>
            )}

            <div className={actionMode === 'give_advance' ? 'sm:col-span-2' : 'sm:col-span-2'}>
              <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">
                Purpose / Notes
              </label>
              <input
                type="text"
                placeholder={
                  actionMode === 'give_advance'
                    ? 'Reason / items to buy...'
                    : actionMode === 'submit_bill'
                      ? 'Bill items details...'
                      : 'Cash return notes...'
                }
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs"
              />
            </div>
          </div>

          {(actionMode === 'submit_bill' || actionMode === 'return_cash') && targetAdvance && (() => {
            const enteredAmt = Math.max(0, Number(amount) || 0);
            const afterBal = Math.round((targetAdvance.remainingBalance - enteredAmt) * 100) / 100;
            const isReturn = actionMode === 'return_cash';
            return (
              <div
                className={`text-[11px] border rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2 ${
                  isReturn
                    ? 'text-emerald-900 bg-emerald-50 border-emerald-200'
                    : 'text-indigo-900 bg-indigo-50 border-indigo-200'
                }`}
              >
                <span>
                  {isReturn ? 'Returning cash against' : 'Deducting from'}{' '}
                  <strong>{targetAdvance.staffName}</strong>&apos;s advance{' '}
                  <span className="font-mono font-semibold">[{targetAdvance.id}]</span>
                  {isReturn ? ' (adds back to Ticket Counter Cash).' : ' (Ticket Counter Cash will NOT be deducted again).'}
                </span>
                <span className="font-mono font-bold tabular-nums">
                  Balance: AED {targetAdvance.remainingBalance.toFixed(2)}
                  {enteredAmt > 0 ? (
                    <>
                      {' '}&minus; AED {enteredAmt.toFixed(2)} ={' '}
                      <span
                        className={
                          afterBal < -0.005
                            ? 'text-rose-700'
                            : afterBal <= 0.005
                              ? 'text-emerald-700'
                              : 'text-amber-800'
                        }
                      >
                        AED {afterBal.toFixed(2)}
                        {afterBal < -0.005 ? ' (Due to Staff)' : afterBal <= 0.005 ? ' (Settled)' : ''}
                      </span>
                    </>
                  ) : null}
                </span>
              </div>
            );
          })()}

          {formError && (
            <div className="text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
              {formError}
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setActionMode('none')}
              className="px-3.5 py-2 rounded-xl bg-white border border-slate-300 text-slate-700 text-xs font-semibold hover:bg-slate-100"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-white text-xs font-bold transition disabled:opacity-60 ${
                actionMode === 'give_advance'
                  ? trackOnlyMode
                    ? 'bg-sky-600 hover:bg-sky-500'
                    : 'bg-amber-600 hover:bg-amber-500'
                  : actionMode === 'submit_bill'
                    ? 'bg-indigo-500 hover:bg-indigo-600'
                    : 'bg-emerald-600 hover:bg-emerald-500'
              }`}
            >
              {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {actionMode === 'give_advance'
                ? trackOnlyMode
                  ? 'Save Track-Only Advance (No Cash Deduction)'
                  : 'Pay Advance from Ticket Counter'
                : actionMode === 'submit_bill'
                  ? 'Deduct Bill from Advance'
                  : 'Deposit Returned Cash'}
            </button>
          </div>
        </form>
      )}

      {/* Summary & Per-Advance Table */}
      {ticketAdvances.length > 0 && (
        <>
          <div className="flex flex-col lg:flex-row lg:items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-xs">
            <div className="relative flex-1 min-w-0">
              <Search className="absolute left-2.5 top-2 w-3.5 h-3.5 text-slate-400" />
              <input
                type="text"
                placeholder="Filter advances by ID, staff, sub-category, date..."
                value={advSearch}
                onChange={(e) => setAdvSearch(e.target.value)}
                className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-white border border-slate-200 text-xs focus:outline-none focus:border-amber-500"
              />
              {advSearch && (
                <button
                  type="button"
                  onClick={() => setAdvSearch('')}
                  aria-label="Clear advance search"
                  className="absolute right-2 top-1.5 text-slate-400 hover:text-slate-700"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                value={advDateFrom}
                onChange={(e) => setAdvDateFrom(e.target.value)}
                aria-label="Advance from date"
                className="px-2 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-mono text-slate-700 focus:outline-none focus:border-amber-500"
              />
              <span className="text-slate-400">to</span>
              <input
                type="date"
                value={advDateTo}
                onChange={(e) => setAdvDateTo(e.target.value)}
                aria-label="Advance to date"
                className="px-2 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-mono text-slate-700 focus:outline-none focus:border-amber-500"
              />
              <select
                value={advStaffFilter}
                onChange={(e) => setAdvStaffFilter(e.target.value)}
                aria-label="Advance staff filter"
                className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-medium text-slate-700 focus:outline-none focus:border-amber-500"
              >
                <option value="all">All Staff</option>
                {advStaffOptions.map((name) => (
                  <option key={name} value={name}>{name}</option>
                ))}
              </select>
              <select
                value={advStatusFilter}
                onChange={(e) =>
                  setAdvStatusFilter(e.target.value as 'all' | 'open' | 'partially_settled' | 'settled')
                }
                aria-label="Advance status filter"
                className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-medium text-slate-700 focus:outline-none focus:border-amber-500"
              >
                <option value="all">All Status</option>
                <option value="open">Open</option>
                <option value="partially_settled">Partial</option>
                <option value="settled">Settled</option>
              </select>
              {hasAdvFilters && (
                <button
                  type="button"
                  onClick={resetAdvFilters}
                  className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-semibold text-rose-600 hover:bg-rose-50 transition"
                >
                  <RotateCcw className="w-3 h-3" /> Reset
                </button>
              )}
              <span className="text-[11px] text-slate-500 tabular-nums whitespace-nowrap">
                {filteredTicketAdvances.length}/{ticketAdvances.length}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5">
              <div className="text-[11px] font-medium text-slate-500">Paid from Ticket Counter</div>
              <div className="text-sm font-bold text-slate-900 mt-0.5 tabular-nums">
                AED {totals.issued.toLocaleString(undefined, { minimumFractionDigits: 2 })}
              </div>
            </div>
            <div className="bg-indigo-50 border border-indigo-200 rounded-xl px-3.5 py-2.5">
              <div className="text-[11px] font-medium text-indigo-700">Bills Deducted</div>
              <div className="text-sm font-bold text-indigo-900 mt-0.5 tabular-nums">
                AED {totals.bills.toLocaleString(undefined, { minimumFractionDigits: 2 })}
              </div>
            </div>
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-3.5 py-2.5">
              <div className="text-[11px] font-medium text-emerald-700">Returned to Counter</div>
              <div className="text-sm font-bold text-emerald-900 mt-0.5 tabular-nums">
                AED {totals.returned.toLocaleString(undefined, { minimumFractionDigits: 2 })}
              </div>
            </div>
            <div
              className={`rounded-xl px-3.5 py-2.5 border ${
                totals.remaining > 0.005
                  ? 'bg-amber-50 border-amber-200'
                  : 'bg-emerald-50 border-emerald-200'
              }`}
            >
              <div className="text-[11px] font-medium text-slate-600">Open Balance With Staff</div>
              <div
                className={`text-sm font-bold mt-0.5 tabular-nums ${
                  totals.remaining > 0.005 ? 'text-amber-800' : 'text-emerald-700'
                }`}
              >
                AED {totals.remaining.toLocaleString(undefined, { minimumFractionDigits: 2 })}
              </div>
            </div>
          </div>

          {/* Per-Employee Combined Balance Summary */}
          {employeeBalances.length > 0 && (
            <div className="overflow-x-auto border border-amber-200 rounded-xl bg-amber-50/20">
              <div className="px-3 py-2 border-b border-amber-100 text-[11px] font-bold uppercase tracking-wider text-amber-900">
                Balance by Employee (Ticket Counter Office Expense Advances)
              </div>
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="bg-amber-50/70 border-b border-amber-100 text-slate-600 font-semibold text-[11px] uppercase">
                    <th className="py-2 px-3">Employee</th>
                    <th className="py-2 px-3 text-right">Total Paid</th>
                    <th className="py-2 px-3 text-right">Bills Deducted</th>
                    <th className="py-2 px-3 text-right">Returned</th>
                    <th className="py-2 px-3 text-right">Balance</th>
                    <th className="py-2 px-3 text-right">Quick Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-amber-100/70">
                  {employeeBalances.map((emp) => (
                    <tr key={emp.staffName} className="hover:bg-amber-50/60">
                      <td className="py-2 px-3 font-bold text-slate-900">
                        {emp.staffName}
                        <span className="ml-1.5 text-[10px] font-normal text-slate-500">
                          ({emp.advanceCount} adv, {emp.billCount} bill{emp.billCount === 1 ? '' : 's'})
                        </span>
                      </td>
                      <td className="py-2 px-3 text-right font-mono text-slate-800 tabular-nums">
                        AED {emp.issued.toFixed(2)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono text-indigo-700 tabular-nums">
                        -AED {emp.bills.toFixed(2)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono text-emerald-700 tabular-nums">
                        -AED {emp.returned.toFixed(2)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono font-bold tabular-nums">
                        <span
                          className={
                            emp.remaining > 0.005
                              ? 'text-amber-700'
                              : emp.remaining < -0.005
                                ? 'text-rose-700'
                                : 'text-emerald-700'
                          }
                        >
                          AED {emp.remaining.toFixed(2)}
                          {emp.remaining < -0.005 ? ' (Due)' : ''}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-right whitespace-nowrap">
                        {emp.openAdvanceId ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openMode('submit_bill', emp.openAdvanceId)}
                              className="px-2 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[10px] font-semibold border border-indigo-200"
                            >
                              + Deduct Bill
                            </button>
                            <button
                              type="button"
                              onClick={() => openMode('return_cash', emp.openAdvanceId)}
                              className="px-2 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-[10px] font-semibold border border-emerald-200"
                            >
                              Return
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] font-semibold text-emerald-700">Cleared</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="overflow-x-auto border border-slate-100 rounded-xl">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-100 text-slate-500 font-semibold text-[11px] uppercase">
                  <th className="py-2.5 px-3">Staff Member</th>
                  <th className="py-2.5 px-3">Sub-Category</th>
                  <th className="py-2.5 px-3">Advance ID</th>
                  <th className="py-2.5 px-3 text-right">Paid (TC)</th>
                  <th className="py-2.5 px-3 text-right">Bills Deducted</th>
                  <th className="py-2.5 px-3 text-right">Returned (TC)</th>
                  <th className="py-2.5 px-3 text-right">Balance</th>
                  <th className="py-2.5 px-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredTicketAdvances.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-400">
                      No office expense advances match the current filters.
                    </td>
                  </tr>
                ) : (
                  filteredTicketAdvances.map((adv) => (
                  <tr key={adv.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3 font-semibold text-slate-900">
                      <div>{adv.staffName}</div>
                      <div className="text-[10px] font-mono text-slate-400">{adv.tx.date}</div>
                    </td>
                    <td className="py-2.5 px-3">
                      <span className="inline-block px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-semibold">
                        {adv.subCategory}
                      </span>
                      {(adv.bills.length > 0 || adv.returns.length > 0) && (
                        <div className="mt-1 space-y-0.5">
                          {adv.bills.map((b) => (
                            <div
                              key={b.id}
                              className="flex items-center gap-1 text-[10px] text-indigo-700 font-medium"
                            >
                              <span>
                                - {b.subCategory || b.category}: AED {(Number(b.amount) || 0).toFixed(2)}
                              </span>
                              {onOpenEditModal && (
                                <button
                                  type="button"
                                  onClick={() => onOpenEditModal(b)}
                                  title="Edit bill entry"
                                  className="p-0.5 rounded hover:bg-indigo-100 text-indigo-600"
                                >
                                  <Edit3 className="w-2.5 h-2.5" />
                                </button>
                              )}
                            </div>
                          ))}
                          {adv.returns.map((r) => (
                            <div
                              key={r.id}
                              className="flex items-center gap-1 text-[10px] text-emerald-700 font-medium"
                            >
                              <span>
                                + Returned: AED {(Number(r.amount) || 0).toFixed(2)}
                              </span>
                              {onOpenEditModal && (
                                <button
                                  type="button"
                                  onClick={() => onOpenEditModal(r)}
                                  title="Edit cash return entry"
                                  className="p-0.5 rounded hover:bg-emerald-100 text-emerald-600"
                                >
                                  <Edit3 className="w-2.5 h-2.5" />
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600">
                      <div>{adv.id}</div>
                      <span
                        className={`inline-block mt-0.5 px-1.5 py-0.5 rounded text-[10px] font-sans font-bold ${
                          adv.status === 'settled'
                            ? 'bg-emerald-50 text-emerald-700'
                            : adv.status === 'partially_settled'
                              ? 'bg-indigo-50 text-indigo-700'
                              : 'bg-amber-50 text-amber-700'
                        }`}
                      >
                        {adv.status === 'settled'
                          ? 'Settled'
                          : adv.status === 'partially_settled'
                            ? 'Partial'
                            : 'Open'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-slate-800">
                      <div>AED {adv.advanceAmount.toFixed(2)}</div>
                      {isTrackOnlyAdvanceTx(adv.tx) ? (
                        <div className="text-[9px] font-sans font-bold text-sky-700">
                          Track Only (No Cash Deducted)
                        </div>
                      ) : matchingExpenseByAdvId.has(adv.id) ? (
                        <div
                          className="text-[9px] font-sans font-bold text-amber-700"
                          title={`Matches ${matchingExpenseByAdvId.get(adv.id)?.description || 'expense'} on ${adv.tx.date}`}
                        >
                          Matches Expense ({matchingExpenseByAdvId.get(adv.id)?.id})
                        </div>
                      ) : null}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-indigo-700">
                      AED {adv.settledBills.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-emerald-700">
                      AED {adv.cashReturned.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-bold">
                      <span
                        className={
                          adv.remainingBalance > 0.005 ? 'text-amber-700' : 'text-emerald-700'
                        }
                      >
                        AED {adv.remainingBalance.toFixed(2)}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        {confirmDeleteId === adv.id ? (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                onDeleteTransaction?.(adv.id);
                                setConfirmDeleteId(null);
                              }}
                              className="px-2 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-bold"
                            >
                              Confirm Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10px] font-semibold"
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <>
                            {onOpenEditModal && transactions.some((t) => t.id === adv.id) && (
                              <button
                                type="button"
                                onClick={() => onOpenEditModal(transactions.find((t) => t.id === adv.id)!)}
                                title="Edit advance entry"
                                className="inline-flex items-center gap-0.5 px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10px] font-semibold border border-slate-200"
                              >
                                <Edit3 className="w-2.5 h-2.5" />
                                Edit
                              </button>
                            )}
                            {onUpdateTransaction &&
                              !isTrackOnlyAdvanceTx(adv.tx) &&
                              transactions.some((t) => t.id === adv.id) && (
                                <button
                                  type="button"
                                  disabled={togglingTrackOnlyId === adv.id}
                                  onClick={() => {
                                    const txMatch = transactions.find((t) => t.id === adv.id);
                                    if (txMatch) void handleConvertToTrackOnly(txMatch);
                                  }}
                                  title="Already paid in expenses — stop deducting Ticket Counter Cash while keeping this advance balance tracked"
                                  className={`inline-flex items-center gap-0.5 px-2 py-1 rounded-lg text-[10px] font-semibold border transition disabled:opacity-60 ${
                                    matchingExpenseByAdvId.has(adv.id)
                                      ? 'bg-sky-600 hover:bg-sky-500 text-white border-sky-700'
                                      : 'bg-sky-50 hover:bg-sky-100 text-sky-700 border-sky-200'
                                  }`}
                                >
                                  {togglingTrackOnlyId === adv.id ? (
                                    <Loader2 className="w-2.5 h-2.5 animate-spin" />
                                  ) : null}
                                  Track Only
                                </button>
                              )}
                            {onDeleteTransaction && transactions.some((t) => t.id === adv.id) && (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(adv.id)}
                                title="Delete advance entry"
                                className="inline-flex items-center p-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            )}
                            {adv.remainingBalance > 0.005 ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openMode('submit_bill', adv.id)}
                                  className="px-2 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[10px] font-semibold border border-indigo-200"
                                >
                                  + Deduct Bill
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openMode('return_cash', adv.id)}
                                  className="px-2 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-[10px] font-semibold border border-emerald-200"
                                >
                                  Return
                                </button>
                              </>
                            ) : (
                              <span className="text-[11px] font-semibold text-emerald-700 ml-1">Cleared</span>
                            )}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
};
