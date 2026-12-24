import React, { useMemo, useRef, useState } from 'react';
import { Account, StaffExpenseAdvanceRecord, StaffMember, Transaction } from '../types/accounting';
import { findDuplicateMatches } from '../utils/accountingEngine';
import { createClientRequestId } from '../services/firestoreLedger';
import {
  BASE_CHART_OF_ACCOUNTS,
  STAFF_EXPENSE_ADVANCE_CATEGORY,
  getExpenseSubCategoryOptions,
  getMergedCategoryOptions,
  getVisibleStaffName,
} from '../data/defaultAccounts';
import { DEFAULT_STAFF_LIST } from '../data/defaultStaff';
import {
  buildAdvanceReturnPayload,
  buildBillAgainstAdvancePayload,
  buildGiveAdvancePayload,
  computeStaffAdvanceLedger,
  isAdvanceGivenTx,
  isAdvanceReturnedTx,
  isBillAgainstAdvanceTx,
} from '../utils/staffExpenseAdvances';
import {
  ReportDatePreset,
  getReportDatePresetRange,
} from '../utils/reportingEngine';
import {
  exportExpensesToExcel,
  filterExpensesForExport,
  summarizeExpensesForExport,
} from '../utils/expenseExcelExport';
import {
  AlertTriangle,
  Calendar,
  ChevronDown,
  ChevronUp,
  Coins,
  Edit3,
  FileCheck2,
  FileSpreadsheet,
  Loader2,
  ReceiptText,
  RefreshCw,
  RotateCcw,
  Users,
} from 'lucide-react';

interface VatExpensesViewProps {
  transactions: Transaction[];
  onAddTransaction: (
    tx: Omit<Transaction, 'id' | 'timestamp' | 'status' | 'journalEntries'>,
    clientRequestId: string
  ) => Promise<void>;
  onOpenEditModal?: (tx: Transaction) => void;
  chartAccounts?: Account[];
  staffMembers?: StaffMember[];
  staffExpenseAdvances?: StaffExpenseAdvanceRecord[];
}

type ExpenseEntryMode = 'direct' | 'give_advance' | 'settle_advance';
type SettlementSubMode = 'submit_bill' | 'return_cash';
type TableTypeFilter = 'all' | 'direct' | 'advance_given' | 'bill_against_advance' | 'advance_returned';

const CUSTOM_SUBCATEGORY_VALUE = '__custom_sub__';
const CUSTOM_CATEGORY_VALUE = '__custom_cat__';

export const VatExpensesView: React.FC<VatExpensesViewProps> = ({
  transactions,
  onAddTransaction,
  onOpenEditModal,
  chartAccounts = BASE_CHART_OF_ACCOUNTS,
  staffMembers = DEFAULT_STAFF_LIST,
  staffExpenseAdvances = [],
}) => {
  const activeStaff = useMemo(
    () =>
      (staffMembers.length > 0 ? staffMembers : DEFAULT_STAFF_LIST).filter(
        (s) => s.active !== false
      ),
    [staffMembers]
  );

  const expenseCategoryOptions = useMemo(
    () =>
      getMergedCategoryOptions('expense', chartAccounts).filter(
        (c) => c !== STAFF_EXPENSE_ADVANCE_CATEGORY
      ),
    [chartAccounts]
  );

  const advanceLedger = useMemo(
    () => computeStaffAdvanceLedger(transactions, activeStaff, staffExpenseAdvances),
    [transactions, activeStaff, staffExpenseAdvances]
  );

  const [entryMode, setEntryMode] = useState<ExpenseEntryMode>('direct');
  const [settlementMode, setSettlementMode] = useState<SettlementSubMode>('submit_bill');

  // Form states
  const [register, setRegister] = useState<'ticket_counter' | 'supermarket' | 'bank_payment'>(
    'ticket_counter'
  );
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState(expenseCategoryOptions[0] || 'Café Expenses');
  const [customCategory, setCustomCategory] = useState('');
  const [subCategory, setSubCategory] = useState('');
  const [customSubCategory, setCustomSubCategory] = useState('');
  const [selectedStaffName, setSelectedStaffName] = useState<string>(
    activeStaff[0]?.name || 'Awal Khan'
  );
  const [selectedAdvanceId, setSelectedAdvanceId] = useState<string>('');
  const [supplierName, setSupplierName] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [receiptReference, setReceiptReference] = useState('');
  const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
  const [description, setDescription] = useState('');
  const [allowDuplicate, setAllowDuplicate] = useState(false);
  const [dupError, setDupError] = useState('');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  // Staff tracker & list filters
  const [expandedStaff, setExpandedStaff] = useState<string | null>(null);
  const [tableFilterType, setTableFilterType] = useState<TableTypeFilter>('all');
  const [tableFilterCategory, setTableFilterCategory] = useState<string>('all');
  const [tableFilterSubCategory, setTableFilterSubCategory] = useState<string>('all');
  const [exportPreset, setExportPreset] = useState<ReportDatePreset | 'custom'>('all');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const clientRequestIdRef = useRef<string>(createClientRequestId('exp'));
  const submitLockRef = useRef<boolean>(false);

  const resolvedFormCategory =
    entryMode === 'give_advance' ||
    (entryMode === 'settle_advance' && settlementMode === 'return_cash')
      ? STAFF_EXPENSE_ADVANCE_CATEGORY
      : category === CUSTOM_CATEGORY_VALUE
        ? customCategory.trim() || expenseCategoryOptions[0] || 'General Expenses'
        : category;

  const existingCustomSubCategoriesForCategory = useMemo(() => {
    const out: string[] = [];
    for (const t of transactions) {
      if (!t || t.status !== 'posted' || !t.subCategory) continue;
      if (
        String(t.category || '').trim().toLowerCase() ===
        resolvedFormCategory.trim().toLowerCase()
      ) {
        out.push(t.subCategory);
      }
    }
    return out;
  }, [transactions, resolvedFormCategory]);

  const availableSubCategories = useMemo(() => {
    const base = getExpenseSubCategoryOptions(
      resolvedFormCategory,
      existingCustomSubCategoriesForCategory
    );
    if (entryMode === 'give_advance') {
      return base.filter(
        (sub) => sub.trim().toLowerCase() !== 'unspent advance returned'
      );
    }
    return base;
  }, [resolvedFormCategory, existingCustomSubCategoriesForCategory, entryMode]);

  const effectiveSubCategory =
    subCategory === CUSTOM_SUBCATEGORY_VALUE
      ? customSubCategory.trim()
      : subCategory || availableSubCategories[0] || '';

  const openAdvancesForSelectedStaff = useMemo(() => {
    return advanceLedger.openAdvanceRecords.filter(
      (r) => r.staffName.trim().toLowerCase() === selectedStaffName.trim().toLowerCase()
    );
  }, [advanceLedger.openAdvanceRecords, selectedStaffName]);

  const effectiveSelectedAdvanceId = useMemo(() => {
    if (
      selectedAdvanceId &&
      openAdvancesForSelectedStaff.some((adv) => adv.id === selectedAdvanceId)
    ) {
      return selectedAdvanceId;
    }
    return openAdvancesForSelectedStaff[0]?.id || '';
  }, [selectedAdvanceId, openAdvancesForSelectedStaff]);

  const selectedStaffSummary = useMemo(() => {
    return advanceLedger.staffSummaries.find(
      (s) => s.staffName.trim().toLowerCase() === selectedStaffName.trim().toLowerCase()
    );
  }, [advanceLedger.staffSummaries, selectedStaffName]);

  const staffNameOptions = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const s of activeStaff) {
      const k = s.name.trim().toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        list.push(s.name.trim());
      }
    }
    for (const row of advanceLedger.staffSummaries) {
      const k = row.staffName.trim().toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        list.push(row.staffName.trim());
      }
    }
    return list;
  }, [activeStaff, advanceLedger.staffSummaries]);

  const handleCategoryChange = (nextCat: string) => {
    setCategory(nextCat);
    const nextResolved =
      nextCat === CUSTOM_CATEGORY_VALUE ? customCategory.trim() : nextCat;
    const nextSubs = getExpenseSubCategoryOptions(nextResolved);
    setSubCategory(nextSubs[0] || '');
    setCustomSubCategory('');
    setDupError('');
  };

  const handleSwitchEntryMode = (nextMode: ExpenseEntryMode) => {
    setEntryMode(nextMode);
    setSaveError(null);
    setDupError('');
    setAllowDuplicate(false);
    if (nextMode === 'give_advance') {
      setSubCategory('Official Expense Advance');
      setCustomSubCategory('');
      if (register === 'bank_payment') setRegister('ticket_counter');
    } else if (nextMode === 'settle_advance') {
      setSettlementMode('submit_bill');
      const firstOpen = advanceLedger.staffSummaries.find(
        (s) => s.remainingBalance > 0.01
      );
      if (firstOpen) {
        setSelectedStaffName(firstOpen.staffName);
        const firstOpenAdv = firstOpen.advances.find((a) => a.remainingBalance > 0.005);
        setSelectedAdvanceId(firstOpenAdv?.id || '');
      }
      const nextSubs = getExpenseSubCategoryOptions(resolvedFormCategory);
      setSubCategory(nextSubs[0] || '');
      setCustomSubCategory('');
    } else {
      const nextSubs = getExpenseSubCategoryOptions(resolvedFormCategory);
      setSubCategory(nextSubs[0] || '');
      setCustomSubCategory('');
    }
  };

  const handleQuickActionForStaff = (
    staffName: string,
    mode: SettlementSubMode,
    advanceId?: string
  ) => {
    setEntryMode('settle_advance');
    setSettlementMode(mode);
    setSelectedStaffName(staffName);
    const summary = advanceLedger.staffSummaries.find(
      (s) => s.staffName.toLowerCase() === staffName.toLowerCase()
    );
    const targetAdv =
      (advanceId && summary?.advances.find((a) => a.id === advanceId)) ||
      summary?.advances.find((a) => a.remainingBalance > 0.005);
    setSelectedAdvanceId(targetAdv?.id || advanceId || '');
    setSaveError(null);
    setDupError('');
    if (mode === 'return_cash') {
      if (targetAdv && targetAdv.remainingBalance > 0) {
        setAmount(String(targetAdv.remainingBalance));
      } else if (summary && summary.remainingBalance > 0) {
        setAmount(String(summary.remainingBalance));
      }
      setRegister('ticket_counter');
    } else {
      const nextSubs = getExpenseSubCategoryOptions(
        category === CUSTOM_CATEGORY_VALUE ? customCategory : category
      );
      setSubCategory(nextSubs[0] || '');
    }
  };

  const duplicateMatches = useMemo(() => {
    const amt = Number(amount) || 0;
    if (amt <= 0) return { exact: [], possible: [] };
    const candidateRegister =
      entryMode === 'settle_advance' && settlementMode === 'submit_bill'
        ? 'general'
        : register;
    const candidateType =
      entryMode === 'settle_advance' && settlementMode === 'return_cash'
        ? 'receipt'
        : 'expense';

    return findDuplicateMatches(
      {
        date,
        register: candidateRegister,
        type: candidateType,
        amount: amt,
        category: resolvedFormCategory,
        description:
          description.trim() ||
          `Expense to ${supplierName || selectedStaffName || resolvedFormCategory}`,
        invoiceNumber: invoiceNumber.trim() || undefined,
        referenceId: receiptReference.trim() || undefined,
      },
      transactions
    );
  }, [
    amount,
    entryMode,
    settlementMode,
    register,
    date,
    resolvedFormCategory,
    description,
    supplierName,
    selectedStaffName,
    invoiceNumber,
    receiptReference,
    transactions,
  ]);

  const dupList = [...duplicateMatches.exact, ...duplicateMatches.possible];

  const submitForm = async () => {
    if (submitLockRef.current) return;
    const numAmt = Number(amount) || 0;
    if (numAmt <= 0) return;

    if (
      entryMode === 'direct' &&
      category === CUSTOM_CATEGORY_VALUE &&
      !customCategory.trim()
    ) {
      setSaveError('Please enter a custom expense category name.');
      return;
    }
    if (
      entryMode === 'settle_advance' &&
      settlementMode === 'submit_bill' &&
      category === CUSTOM_CATEGORY_VALUE &&
      !customCategory.trim()
    ) {
      setSaveError('Please enter a custom bill category name.');
      return;
    }
    if (subCategory === CUSTOM_SUBCATEGORY_VALUE && !customSubCategory.trim()) {
      setSaveError('Please enter a custom sub-category name.');
      return;
    }
    if (dupList.length > 0 && !allowDuplicate) {
      setDupError(
        'Duplicate entry alert: tick "Allow posting this duplicate entry" below to proceed.'
      );
      return;
    }

    if (entryMode === 'settle_advance' && !effectiveSelectedAdvanceId) {
      setSaveError(
        `No open Staff Expense Advance ID found for ${selectedStaffName}. First issue an expense advance under Give Advance.`
      );
      return;
    }

    submitLockRef.current = true;
    setIsSaving(true);
    setSaveError(null);

    try {
      let payload: Omit<Transaction, 'id' | 'timestamp' | 'status' | 'journalEntries'>;

      if (entryMode === 'give_advance') {
        payload = buildGiveAdvancePayload({
          date,
          register,
          amount: numAmt,
          staffName: selectedStaffName,
          subCategory: effectiveSubCategory || 'Advance Given to Staff',
          description: description.trim(),
          invoiceNumber,
          referenceId: receiptReference,
        });
      } else if (entryMode === 'settle_advance') {
        if (settlementMode === 'return_cash') {
          payload = buildAdvanceReturnPayload({
            date,
            register: register === 'supermarket' ? 'supermarket' : 'ticket_counter',
            amount: numAmt,
            staffName: selectedStaffName,
            description: description.trim(),
            referenceId: receiptReference,
            advanceTransactionId: effectiveSelectedAdvanceId,
          });
        } else {
          payload = buildBillAgainstAdvancePayload({
            date,
            amount: numAmt,
            staffName: selectedStaffName,
            category: resolvedFormCategory,
            subCategory: effectiveSubCategory || 'Bills Submitted Against Advance',
            supplierName,
            invoiceNumber,
            referenceId: receiptReference,
            description: description.trim(),
            advanceTransactionId: effectiveSelectedAdvanceId,
          });
        }
      } else {
        const srcAccount =
          register === 'ticket_counter'
            ? 'Ticket Counter Cash'
            : register === 'bank_payment'
              ? 'Company Bank Account'
              : 'Supermarket Cash';
        const subText = effectiveSubCategory ? ` (${effectiveSubCategory})` : '';
        payload = {
          date,
          register,
          type: 'expense',
          sourceAccount: srcAccount,
          targetAccount: resolvedFormCategory,
          amount: numAmt,
          description:
            description.trim() ||
            `${resolvedFormCategory}${subText}${supplierName ? ` — ${supplierName}` : ''}`,
          category: resolvedFormCategory,
          subCategory: effectiveSubCategory || undefined,
          vatStatus: 'no_vat',
          vatPercentage: 0,
          vatAmount: 0,
          totalPaid: numAmt,
          supplierName: supplierName.trim() || undefined,
          invoiceNumber: invoiceNumber.trim() || undefined,
          referenceId: receiptReference.trim() || undefined,
          createdBy: 'User',
        };
      }

      await onAddTransaction(payload, clientRequestIdRef.current);

      clientRequestIdRef.current = createClientRequestId('exp');
      setAmount('');
      setSupplierName('');
      setInvoiceNumber('');
      setReceiptReference('');
      setDescription('');
      setAllowDuplicate(false);
      setDupError('');
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : 'Failed to save entry to database.'
      );
    } finally {
      submitLockRef.current = false;
      setIsSaving(false);
    }
  };

  const handleExpenseSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void submitForm();
  };

  const expenseAndAdvanceTxs = useMemo(
    () =>
      transactions.filter(
        (t) =>
          t &&
          t.status === 'posted' &&
          (t.type === 'expense' || isAdvanceReturnedTx(t))
      ),
    [transactions]
  );

  const uniqueUsedCategories = useMemo(
    () =>
      Array.from(new Set(expenseAndAdvanceTxs.map((t) => t.category).filter(Boolean))).sort(),
    [expenseAndAdvanceTxs]
  );

  const uniqueUsedSubCategories = useMemo(
    () =>
      Array.from(
        new Set(expenseAndAdvanceTxs.map((t) => t.subCategory || '').filter(Boolean))
      ).sort(),
    [expenseAndAdvanceTxs]
  );

  const isInvalidDateRange = Boolean(startDate && endDate && startDate > endDate);

  const filteredTableTxs = useMemo(() => {
    if (isInvalidDateRange) return [];
    return filterExpensesForExport(transactions, {
      startDate,
      endDate,
      entryType: tableFilterType,
      category: tableFilterCategory,
      subCategory: tableFilterSubCategory,
    }).reverse(); // newest first for on-screen table
  }, [
    transactions,
    startDate,
    endDate,
    tableFilterType,
    tableFilterCategory,
    tableFilterSubCategory,
    isInvalidDateRange,
  ]);

  const exportRows = useMemo(() => {
    if (isInvalidDateRange) return [];
    return filterExpensesForExport(transactions, {
      startDate,
      endDate,
      entryType: tableFilterType,
      category: tableFilterCategory,
      subCategory: tableFilterSubCategory,
    });
  }, [
    transactions,
    startDate,
    endDate,
    tableFilterType,
    tableFilterCategory,
    tableFilterSubCategory,
    isInvalidDateRange,
  ]);

  const exportSummary = useMemo(
    () => summarizeExpensesForExport(exportRows),
    [exportRows]
  );

  const handleDatePresetClick = (preset: ReportDatePreset) => {
    setExportPreset(preset);
    const range = getReportDatePresetRange(preset);
    setStartDate(range.startDate);
    setEndDate(range.endDate);
    setExportNotice(null);
  };

  const handleClearDateFilter = () => {
    setExportPreset('all');
    setStartDate('');
    setEndDate('');
    setExportNotice(null);
  };

  const handleExportExpensesExcel = () => {
    if (isInvalidDateRange) {
      setExportNotice('From Date cannot be after To Date.');
      return;
    }
    if (exportRows.length === 0) {
      setExportNotice('No expense entries found for the selected dates.');
      return;
    }
    const filename = exportExpensesToExcel(exportRows, {
      startDate,
      endDate,
      entryType: tableFilterType,
      category: tableFilterCategory,
      subCategory: tableFilterSubCategory,
    });
    setExportNotice(`Exported ${exportRows.length} row(s) to ${filename}`);
  };

  const directExpensesTotal = useMemo(
    () =>
      expenseAndAdvanceTxs
        .filter(
          (t) =>
            !isAdvanceGivenTx(t) && !isBillAgainstAdvanceTx(t) && !isAdvanceReturnedTx(t)
        )
        .reduce((s, t) => s + (Number(t.amount) || 0), 0),
    [expenseAndAdvanceTxs]
  );

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex items-center space-x-3">
          <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
            <ReceiptText className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-slate-900">
              Expenses, Sub-Categories &amp; Staff Advance Settlement
            </h2>
            <p className="text-xs text-slate-500">
              Categorize operational expenses with sub-categories, issue cash advances to staff, and record bills submitted against those advances.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3 text-right">
          <div className="bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2">
            <div className="text-[11px] font-medium text-slate-500">Direct Expenses</div>
            <div className="text-sm font-bold text-slate-900">
              AED {directExpensesTotal.toLocaleString(undefined, { minimumFractionDigits: 2 })}
            </div>
          </div>
          <div className="bg-indigo-50 border border-indigo-200 rounded-xl px-3.5 py-2">
            <div className="text-[11px] font-medium text-indigo-700">Bills vs Advance</div>
            <div className="text-sm font-bold text-indigo-900">
              AED{' '}
              {advanceLedger.totals.totalBillsSubmitted.toLocaleString(undefined, {
                minimumFractionDigits: 2,
              })}
            </div>
          </div>
          <div
            className={`rounded-xl px-3.5 py-2 border ${
              advanceLedger.totals.totalRemainingWithStaff > 0
                ? 'bg-amber-50 border-amber-200'
                : 'bg-emerald-50 border-emerald-200'
            }`}
          >
            <div className="text-[11px] font-medium text-slate-600">Open Staff Advance</div>
            <div
              className={`text-sm font-bold ${
                advanceLedger.totals.totalRemainingWithStaff > 0
                  ? 'text-amber-800'
                  : 'text-emerald-700'
              }`}
            >
              AED{' '}
              {advanceLedger.totals.totalRemainingWithStaff.toLocaleString(undefined, {
                minimumFractionDigits: 2,
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Export Expenses to Excel by Date Range */}
      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Calendar className="w-4 h-4 text-emerald-700 shrink-0" />
            <span className="text-sm font-bold text-slate-900">
              Export Expenses to Excel by Date
            </span>
            <span className="text-xs text-slate-500 tabular-nums">
              {exportRows.length} {exportRows.length === 1 ? 'entry' : 'entries'} &middot; Business Expenses AED{' '}
              {exportSummary.businessExpenseTotal.toLocaleString(undefined, {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: 'All Dates' },
                { id: 'today', label: 'Today' },
                { id: 'last_7_days', label: 'Last 7 Days' },
                { id: 'this_month', label: 'This Month' },
                { id: 'last_month', label: 'Last Month' },
              ] as Array<{ id: ReportDatePreset; label: string }>
            ).map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleDatePresetClick(preset.id)}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition whitespace-nowrap ${
                  exportPreset === preset.id
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-end gap-3">
          <div className="flex-1 min-w-[160px]">
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
              From Date
            </label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => {
                setStartDate(e.target.value);
                setExportPreset('custom');
                setExportNotice(null);
              }}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm font-medium text-slate-800 tabular-nums focus:outline-none focus:border-emerald-600"
            />
          </div>
          <div className="flex-1 min-w-[160px]">
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
              To Date
            </label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => {
                setEndDate(e.target.value);
                setExportPreset('custom');
                setExportNotice(null);
              }}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm font-medium text-slate-800 tabular-nums focus:outline-none focus:border-emerald-600"
            />
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {(startDate || endDate) && (
              <button
                type="button"
                onClick={handleClearDateFilter}
                className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Clear
              </button>
            )}
            <button
              type="button"
              onClick={handleExportExpensesExcel}
              disabled={isInvalidDateRange || exportRows.length === 0}
              className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-sm font-semibold transition inline-flex items-center gap-2 whitespace-nowrap"
            >
              <FileSpreadsheet className="w-4 h-4 shrink-0" />
              Export Excel (.xlsx)
            </button>
          </div>
        </div>

        {(isInvalidDateRange || exportNotice) && (
          <div
            className={`text-xs font-medium ${
              isInvalidDateRange || exportNotice?.startsWith('No ')
                ? 'text-rose-700'
                : 'text-emerald-700'
            }`}
          >
            {isInvalidDateRange
              ? 'From Date cannot be later than To Date.'
              : exportNotice}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left: Entry Form */}
        <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm space-y-4">
          {/* 3-Tab Mode Selector */}
          <div className="grid grid-cols-3 gap-1.5 bg-slate-100 p-1 rounded-xl border border-slate-200">
            <button
              type="button"
              onClick={() => handleSwitchEntryMode('direct')}
              className={`px-2.5 py-2 rounded-lg text-xs font-semibold transition text-center ${
                entryMode === 'direct'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Direct Expense
            </button>
            <button
              type="button"
              onClick={() => handleSwitchEntryMode('give_advance')}
              className={`px-2.5 py-2 rounded-lg text-xs font-semibold transition text-center ${
                entryMode === 'give_advance'
                  ? 'bg-amber-500 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Give Advance
            </button>
            <button
              type="button"
              onClick={() => handleSwitchEntryMode('settle_advance')}
              className={`px-2.5 py-2 rounded-lg text-xs font-semibold transition text-center ${
                entryMode === 'settle_advance'
                  ? 'bg-indigo-500 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Submit Bills
            </button>
          </div>

          <form onSubmit={handleExpenseSubmit} className="space-y-3.5">
            {entryMode === 'settle_advance' && (
              <div className="grid grid-cols-2 gap-2 bg-indigo-50/70 p-2 rounded-xl border border-indigo-200">
                <button
                  type="button"
                  onClick={() => setSettlementMode('submit_bill')}
                  className={`py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
                    settlementMode === 'submit_bill'
                      ? 'bg-indigo-500 text-white shadow-sm'
                      : 'bg-white text-slate-700 border border-slate-200'
                  }`}
                >
                  <FileCheck2 className="w-3.5 h-3.5" />
                  Submit Bills
                </button>
                <button
                  type="button"
                  onClick={() => setSettlementMode('return_cash')}
                  className={`py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
                    settlementMode === 'return_cash'
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'bg-white text-slate-700 border border-slate-200'
                  }`}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Return Cash
                </button>
              </div>
            )}

            {/* Staff selector for Give Advance / Submit Bills */}
            {(entryMode === 'give_advance' || entryMode === 'settle_advance') && (
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2.5">
                <div>
                  <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">
                    Staff Member
                  </label>
                  <select
                    value={selectedStaffName}
                    onChange={(e) => {
                      setSelectedStaffName(e.target.value);
                      setSelectedAdvanceId('');
                    }}
                    className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-sm font-semibold text-slate-900 focus:outline-none focus:border-emerald-500"
                  >
                    {staffNameOptions.map((name) => {
                      const row = advanceLedger.staffSummaries.find(
                        (s) => s.staffName.toLowerCase() === name.toLowerCase()
                      );
                      const balText =
                        row && Math.abs(row.remainingBalance) >= 0.01
                          ? ` — Open AED ${row.remainingBalance.toFixed(2)}`
                          : '';
                      return (
                        <option key={name} value={name}>
                          {name}
                          {balText}
                        </option>
                      );
                    })}
                  </select>
                </div>

                {entryMode === 'settle_advance' && selectedStaffSummary && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] bg-white border border-slate-200 rounded-lg px-2.5 py-2">
                    <span className="text-slate-600">
                      Given: <strong className="text-slate-900">AED {selectedStaffSummary.advanceGiven.toFixed(2)}</strong> &bull;
                      Bills: <strong className="text-indigo-700">AED {selectedStaffSummary.billsSubmitted.toFixed(2)}</strong>
                    </span>
                    <span
                      className={`font-bold ${
                        selectedStaffSummary.remainingBalance > 0
                          ? 'text-amber-700'
                          : selectedStaffSummary.remainingBalance < 0
                            ? 'text-rose-700'
                            : 'text-emerald-700'
                      }`}
                    >
                      Balance: AED {selectedStaffSummary.remainingBalance.toFixed(2)}
                    </span>
                  </div>
                )}

                {entryMode === 'settle_advance' && (
                  openAdvancesForSelectedStaff.length > 0 ? (
                    <div>
                      <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">
                        Original Staff Expense Advance ID *
                      </label>
                      <select
                        required
                        value={effectiveSelectedAdvanceId}
                        onChange={(e) => setSelectedAdvanceId(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-medium text-slate-800 focus:outline-none focus:border-emerald-500"
                      >
                        {openAdvancesForSelectedStaff.map((adv) => (
                          <option key={adv.id} value={adv.id}>
                            [{adv.id}] {adv.tx.date} • {adv.subCategory} — Issued AED {adv.advanceAmount.toFixed(2)} (Remaining AED{' '}
                            {adv.remainingBalance.toFixed(2)})
                          </option>
                        ))}
                      </select>
                      {(() => {
                        const targetAdv = openAdvancesForSelectedStaff.find(
                          (a) => a.id === effectiveSelectedAdvanceId
                        );
                        const enteredAmt = Math.max(0, Number(amount) || 0);
                        if (!targetAdv) return null;
                        const afterBal =
                          Math.round((targetAdv.remainingBalance - enteredAmt) * 100) / 100;
                        return (
                          <div className="mt-2 bg-white border border-indigo-200 rounded-lg px-2.5 py-2 text-[11px] flex flex-wrap items-center justify-between gap-1.5">
                            <span className="text-slate-600 font-medium">
                              {settlementMode === 'return_cash'
                                ? 'After cash return:'
                                : 'After bill deduction:'}
                            </span>
                            <span className="font-mono font-bold tabular-nums text-slate-900">
                              AED {targetAdv.remainingBalance.toFixed(2)}
                              {enteredAmt > 0 ? (
                                <>
                                  {' '}&minus; AED {enteredAmt.toFixed(2)} ={' '}
                                  <span
                                    className={
                                      afterBal < -0.005
                                        ? 'text-rose-700'
                                        : afterBal <= 0.005
                                          ? 'text-emerald-700'
                                          : 'text-amber-700'
                                    }
                                  >
                                    AED {afterBal.toFixed(2)}
                                    {afterBal < -0.005
                                      ? ' (Due to Staff)'
                                      : afterBal <= 0.005
                                        ? ' (Settled)'
                                        : ''}
                                  </span>
                                </>
                              ) : null}
                            </span>
                          </div>
                        );
                      })()}
                    </div>
                  ) : (
                    <div className="bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-2 text-[11px] text-amber-900 font-medium">
                      No open Staff Expense Advance ID for <strong>{selectedStaffName}</strong>. Issue an expense advance first via Give Advance.
                    </div>
                  )
                )}
              </div>
            )}

            {entryMode === 'give_advance' && (
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-950">
                <div className="font-bold">Staff Expense Advance Receivable (Operational Asset)</div>
                <div className="text-[11px] text-amber-800 mt-0.5">
                  Exclusively for company purchases &amp; operational bills — never deducted from employee payroll or salary.
                </div>
              </div>
            )}

            {/* Cash Register selector when money physically leaves or re-enters drawer */}
            {(entryMode === 'direct' ||
              entryMode === 'give_advance' ||
              (entryMode === 'settle_advance' && settlementMode === 'return_cash')) && (
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-500 mb-1.5">
                  {entryMode === 'settle_advance' && settlementMode === 'return_cash'
                    ? 'Deposit Returned Cash Into'
                    : 'Cash Register / Source'}
                </label>
                <select
                  value={register}
                  onChange={(e) =>
                    setRegister(
                      e.target.value as 'ticket_counter' | 'supermarket' | 'bank_payment'
                    )
                  }
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm font-medium focus:outline-none focus:border-emerald-500"
                >
                  <option value="ticket_counter">Ticket Counter Cash</option>
                  <option value="supermarket">Supermarket Cash</option>
                  {!(entryMode === 'settle_advance' && settlementMode === 'return_cash') && (
                    <option value="bank_payment">Bank Payment</option>
                  )}
                </select>
              </div>
            )}

            {entryMode === 'settle_advance' && settlementMode === 'submit_bill' && (
              <div className="bg-indigo-50 border border-indigo-200 rounded-xl p-3 text-xs text-indigo-900">
                <div className="font-bold">Paid From Staff Advance (No Double Cash Deduction)</div>
                <div className="text-[11px] text-indigo-700 mt-0.5">
                  Records the actual bill category &amp; sub-category and reduces{' '}
                  <strong>{selectedStaffName}</strong>&apos;s pending advance balance without subtracting from Cash Drawers again.
                </div>
              </div>
            )}

            {/* Category & Sub-Category */}
            {(entryMode === 'direct' ||
              (entryMode === 'settle_advance' && settlementMode === 'submit_bill')) && (
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-500 mb-1.5">
                  {entryMode === 'settle_advance' ? 'Bill Expense Category' : 'Accounting Category'}
                </label>
                <select
                  value={category}
                  onChange={(e) => handleCategoryChange(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm font-medium focus:outline-none focus:border-emerald-500"
                >
                  {expenseCategoryOptions.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                  <option value={CUSTOM_CATEGORY_VALUE}>+ Custom Category...</option>
                </select>
                {category === CUSTOM_CATEGORY_VALUE && (
                  <input
                    type="text"
                    placeholder="Enter custom category name..."
                    value={customCategory}
                    onChange={(e) => setCustomCategory(e.target.value)}
                    className="mt-2 w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm focus:outline-none focus:border-emerald-500"
                  />
                )}
              </div>
            )}

            {!(entryMode === 'settle_advance' && settlementMode === 'return_cash') && (
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-500 mb-1.5">
                  Expense Sub-Category
                </label>
                <select
                  value={subCategory || availableSubCategories[0] || ''}
                  onChange={(e) => {
                    setSubCategory(e.target.value);
                    if (e.target.value !== CUSTOM_SUBCATEGORY_VALUE) {
                      setCustomSubCategory('');
                    }
                  }}
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm font-medium focus:outline-none focus:border-emerald-500"
                >
                  {availableSubCategories.map((sub) => (
                    <option key={sub} value={sub}>
                      {sub}
                    </option>
                  ))}
                  <option value={CUSTOM_SUBCATEGORY_VALUE}>+ Custom Sub-Category...</option>
                </select>
                {subCategory === CUSTOM_SUBCATEGORY_VALUE && (
                  <input
                    type="text"
                    placeholder="Type custom sub-category (e.g. Fuel Advance, Uniform, Generator)..."
                    value={customSubCategory}
                    onChange={(e) => setCustomSubCategory(e.target.value)}
                    className="mt-2 w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm focus:outline-none focus:border-emerald-500"
                  />
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-500 mb-1.5">
                  Amount (AED)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  placeholder="0.00"
                  value={amount}
                  onChange={(e) => {
                    setAmount(e.target.value);
                    setSaveError(null);
                  }}
                  required
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm font-semibold focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-slate-500 mb-1.5">
                  Date
                </label>
                <input
                  type="date"
                  value={date}
                  onChange={(e) => {
                    setDate(e.target.value);
                    setSaveError(null);
                  }}
                  required
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm font-medium focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            {entryMode !== 'give_advance' &&
              !(entryMode === 'settle_advance' && settlementMode === 'return_cash') && (
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-500 mb-1.5">
                    Supplier / Shop Name
                  </label>
                  <input
                    type="text"
                    placeholder="Supplier or vendor on bill..."
                    value={supplierName}
                    onChange={(e) => setSupplierName(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm focus:outline-none focus:border-emerald-500"
                  />
                </div>
              )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-500 mb-1.5">
                  Bill / Invoice #
                </label>
                <input
                  type="text"
                  placeholder="INV-001"
                  value={invoiceNumber}
                  onChange={(e) => setInvoiceNumber(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-500 mb-1.5">
                  Receipt Ref
                </label>
                <input
                  type="text"
                  placeholder="REF-99"
                  value={receiptReference}
                  onChange={(e) => setReceiptReference(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase text-slate-500 mb-1.5">
                Description / Notes
              </label>
              <input
                type="text"
                placeholder={
                  entryMode === 'give_advance'
                    ? 'Purpose of advance (e.g. Fuel & kitchen items)...'
                    : entryMode === 'settle_advance'
                      ? 'Bill items or settlement note...'
                      : 'Expense particulars...'
                }
                value={description}
                onChange={(e) => {
                  setDescription(e.target.value);
                  setSaveError(null);
                }}
                className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm focus:outline-none focus:border-emerald-500"
              />
            </div>

            {dupList.length > 0 && (
              <div className="bg-amber-50 border-2 border-amber-300 rounded-xl p-3 text-xs text-amber-950 space-y-2">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div className="flex-1 min-w-0">
                    <div className="font-bold text-amber-900">
                      Duplicate Alert ({dupList.length} match)
                    </div>
                    <div className="text-[11px] text-amber-800 mt-0.5">
                      {dupList[0].date} &bull; {dupList[0].description} &mdash; AED{' '}
                      {(Number(dupList[0].amount) || 0).toFixed(2)}
                    </div>
                    <label className="flex items-center mt-2 font-semibold text-amber-900 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={allowDuplicate}
                        onChange={(e) => {
                          setAllowDuplicate(e.target.checked);
                          setDupError('');
                        }}
                        className="mr-2 w-4 h-4 rounded border-amber-400 text-amber-600"
                      />
                      Allow posting this duplicate entry
                    </label>
                  </div>
                </div>
              </div>
            )}

            {dupError && (
              <div className="bg-rose-50 border border-rose-200 text-rose-700 rounded-xl px-3 py-2 text-xs font-semibold">
                {dupError}
              </div>
            )}

            {saveError && (
              <div className="bg-rose-50 border border-rose-300 text-rose-800 rounded-xl p-3 text-xs space-y-2">
                <div className="font-bold">{saveError}</div>
                <button
                  type="button"
                  onClick={() => void submitForm()}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-600 text-white font-bold"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Retry Save
                </button>
              </div>
            )}

            <button
              type="submit"
              disabled={isSaving}
              className={`w-full py-3 rounded-xl text-white font-semibold text-sm transition shadow-md inline-flex items-center justify-center gap-2 disabled:opacity-60 ${
                entryMode === 'give_advance'
                  ? 'bg-amber-600 hover:bg-amber-500'
                  : entryMode === 'settle_advance'
                    ? settlementMode === 'return_cash'
                      ? 'bg-emerald-600 hover:bg-emerald-500'
                      : 'bg-indigo-500 hover:bg-indigo-600'
                    : 'bg-rose-600 hover:bg-rose-500'
              }`}
            >
              {isSaving && <Loader2 className="w-4 h-4 animate-spin" />}
              {isSaving
                ? 'Saving...'
                : entryMode === 'give_advance'
                  ? `Issue Advance to ${selectedStaffName}`
                  : entryMode === 'settle_advance'
                    ? settlementMode === 'return_cash'
                      ? `Record Cash Returned by ${selectedStaffName}`
                      : `Post Bill Against ${selectedStaffName}'s Advance`
                    : 'Post Expense Entry'}
            </button>
          </form>
        </div>

        {/* Right: Staff Advance Settlement Tracker + Recorded Expenses Table */}
        <div className="lg:col-span-2 space-y-6">
          {/* Staff Expense Advance Tracker */}
          <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
                  <Coins className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Staff Expense Advance Receivable &amp; Bill Settlement Tracker
                  </h3>
                  <p className="text-xs text-slate-500">
                    Operational Asset Receivable settled strictly against each Advance ID (separate from Payroll/Salary).
                  </p>
                </div>
              </div>
              <div className="text-xs font-semibold text-slate-600">
                {advanceLedger.totals.activeHoldersCount} Open Staff Balance(s)
              </div>
            </div>

            {advanceLedger.staffSummaries.length === 0 ? (
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-5 text-center text-xs text-slate-500">
                No staff expense advances recorded yet. Use <strong>Give Advance</strong> on the left to issue expense cash to a staff member and settle bills later.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs sm:text-sm">
                  <thead>
                    <tr className="border-b border-slate-100 text-slate-400 font-semibold text-[11px] uppercase">
                      <th className="pb-2.5">Staff Member</th>
                      <th className="pb-2.5">Sub-Category</th>
                      <th className="pb-2.5 text-right">Advance Given</th>
                      <th className="pb-2.5 text-right">Bills Submitted</th>
                      <th className="pb-2.5 text-right">Cash Returned</th>
                      <th className="pb-2.5 text-right">Remaining Balance</th>
                      <th className="pb-2.5 text-right">Quick Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {advanceLedger.staffSummaries.map((row) => {
                      const isExpanded = expandedStaff === row.staffName;
                      const isOpen = row.remainingBalance > 0.01;
                      const isOver = row.remainingBalance < -0.01;
                      return (
                        <React.Fragment key={row.staffName}>
                          <tr className="hover:bg-slate-50/70">
                            <td className="py-3 font-semibold text-slate-900">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedStaff(isExpanded ? null : row.staffName)
                                }
                                className="inline-flex items-center gap-1.5 text-left hover:text-indigo-600"
                              >
                                {isExpanded ? (
                                  <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                                ) : (
                                  <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                                )}
                                <Users className="w-3.5 h-3.5 text-slate-400" />
                                <span>{row.staffName}</span>
                              </button>
                            </td>
                            <td className="py-3">
                              <div className="flex flex-wrap items-center gap-1">
                                {row.advanceSubCategories.map((sub) => (
                                  <span
                                    key={sub}
                                    className="inline-block px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-semibold"
                                  >
                                    {sub}
                                  </span>
                                ))}
                                {row.billSubCategories.map((bSub) => (
                                  <span
                                    key={`bill-${bSub}`}
                                    className="inline-block px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px] font-medium"
                                  >
                                    Bill: {bSub}
                                  </span>
                                ))}
                              </div>
                            </td>
                            <td className="py-3 text-right font-mono text-slate-700">
                              AED {row.advanceGiven.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                            </td>
                            <td className="py-3 text-right font-mono text-indigo-700">
                              AED {row.billsSubmitted.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                            </td>
                            <td className="py-3 text-right font-mono text-emerald-700">
                              AED {row.cashReturned.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                            </td>
                            <td className="py-3 text-right font-mono font-bold">
                              <span
                                className={
                                  isOpen
                                    ? 'text-amber-700'
                                    : isOver
                                      ? 'text-rose-600'
                                      : 'text-emerald-700'
                                }
                              >
                                AED {row.remainingBalance.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                              </span>
                            </td>
                            <td className="py-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleQuickActionForStaff(row.staffName, 'submit_bill')
                                  }
                                  className="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[11px] font-semibold border border-indigo-200 transition"
                                >
                                  + Bill
                                </button>
                                {isOpen && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleQuickActionForStaff(row.staffName, 'return_cash')
                                    }
                                    className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-[11px] font-semibold border border-emerald-200 transition"
                                  >
                                    Return Cash
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                          {isExpanded && (
                            <tr>
                              <td colSpan={7} className="bg-slate-50/90 px-4 py-3">
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                                  <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-1.5">
                                    <div className="font-bold text-slate-700 uppercase text-[10px]">
                                      Advances Issued ({row.advances.length})
                                    </div>
                                    {row.advances.map((adv) => (
                                      <div
                                        key={adv.id}
                                        className="flex items-center justify-between gap-2 py-1.5 border-b border-slate-100 last:border-0"
                                      >
                                        <div className="min-w-0">
                                          <div className="flex flex-wrap items-center gap-1.5">
                                            <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-bold">
                                              ID: {adv.id}
                                            </span>
                                            <span
                                              className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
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
                                            <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-semibold">
                                              {adv.subCategory}
                                            </span>
                                            <span className="font-mono text-slate-500">
                                              {adv.tx.date}
                                            </span>
                                          </div>
                                          <div className="text-slate-800 truncate mt-0.5">
                                            {adv.tx.description}
                                          </div>
                                        </div>
                                        <div className="text-right shrink-0 font-mono">
                                          <span className="font-bold text-slate-900">
                                            AED {adv.advanceAmount.toFixed(2)}
                                          </span>
                                          <span className="block text-[10px] text-amber-700">
                                            Rem: AED {adv.remainingBalance.toFixed(2)}
                                          </span>
                                          <div className="inline-flex items-center gap-1 mt-1 font-sans">
                                            {onOpenEditModal && transactions.some((t) => t.id === adv.id) && (
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  onOpenEditModal(transactions.find((t) => t.id === adv.id)!)
                                                }
                                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10px] font-semibold border border-slate-200"
                                              >
                                                <Edit3 className="w-2.5 h-2.5" />
                                                Edit
                                              </button>
                                            )}
                                            {adv.remainingBalance > 0.005 && (
                                              <>
                                                <button
                                                  type="button"
                                                  onClick={() =>
                                                    handleQuickActionForStaff(row.staffName, 'submit_bill', adv.id)
                                                  }
                                                  className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px] font-semibold border border-indigo-200"
                                                >
                                                  + Bill
                                                </button>
                                                <button
                                                  type="button"
                                                  onClick={() =>
                                                    handleQuickActionForStaff(row.staffName, 'return_cash', adv.id)
                                                  }
                                                  className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[10px] font-semibold border border-emerald-200"
                                                >
                                                  Return
                                                </button>
                                              </>
                                            )}
                                          </div>
                                        </div>
                                      </div>
                                    ))}
                                  </div>

                                  <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-1.5">
                                    <div className="font-bold text-slate-700 uppercase text-[10px]">
                                      Submitted Bills &amp; Returns ({row.bills.length + row.returns.length})
                                    </div>
                                    {row.bills.length === 0 && row.returns.length === 0 ? (
                                      <div className="text-slate-400 py-2">
                                        No bills or cash returns recorded yet.
                                      </div>
                                    ) : (
                                      <>
                                        {row.bills.map((b) => (
                                          <div
                                            key={b.id}
                                            className="flex items-center justify-between gap-2 py-1 border-b border-slate-100 last:border-0"
                                          >
                                            <div className="min-w-0">
                                              <span className="font-mono text-slate-500 mr-1.5">
                                                {b.date}
                                              </span>
                                              <span className="font-semibold text-slate-800">
                                                {b.category}
                                              </span>
                                              {b.subCategory && (
                                                <span className="text-indigo-700 ml-1">
                                                  / {b.subCategory}
                                                </span>
                                              )}
                                              {b.invoiceNumber && (
                                                <span className="text-slate-500 ml-1">
                                                  (#{b.invoiceNumber})
                                                </span>
                                              )}
                                            </div>
                                            <div className="flex items-center gap-1.5 shrink-0">
                                              <span className="font-mono font-bold text-indigo-700">
                                                AED {(Number(b.amount) || 0).toFixed(2)}
                                              </span>
                                              {onOpenEditModal && (
                                                <button
                                                  type="button"
                                                  onClick={() => onOpenEditModal(b)}
                                                  title="Edit submitted bill"
                                                  className="p-1 rounded hover:bg-indigo-50 text-indigo-600"
                                                >
                                                  <Edit3 className="w-3 h-3" />
                                                </button>
                                              )}
                                            </div>
                                          </div>
                                        ))}
                                        {row.returns.map((r) => (
                                          <div
                                            key={r.id}
                                            className="flex items-center justify-between gap-2 py-1 border-b border-slate-100 last:border-0"
                                          >
                                            <div className="min-w-0">
                                              <span className="font-mono text-slate-500 mr-1.5">
                                                {r.date}
                                              </span>
                                              <span className="font-semibold text-emerald-700">
                                                Cash Returned ({r.register === 'ticket_counter' ? 'Ticket Counter' : 'Supermarket'})
                                              </span>
                                            </div>
                                            <div className="flex items-center gap-1.5 shrink-0">
                                              <span className="font-mono font-bold text-emerald-700">
                                                AED {(Number(r.amount) || 0).toFixed(2)}
                                              </span>
                                              {onOpenEditModal && (
                                                <button
                                                  type="button"
                                                  onClick={() => onOpenEditModal(r)}
                                                  title="Edit cash return"
                                                  className="p-1 rounded hover:bg-emerald-50 text-emerald-600"
                                                >
                                                  <Edit3 className="w-3 h-3" />
                                                </button>
                                              )}
                                            </div>
                                          </div>
                                        ))}
                                      </>
                                    )}
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Recorded Expenses List */}
          <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <h3 className="text-base font-bold text-slate-900">Recorded Expenses</h3>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={tableFilterType}
                  onChange={(e) => setTableFilterType(e.target.value as TableTypeFilter)}
                  className="px-2.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium text-slate-700"
                >
                  <option value="all">All Entry Types</option>
                  <option value="direct">Direct Cash/Bank Expenses</option>
                  <option value="advance_given">Staff Advances Given</option>
                  <option value="bill_against_advance">Bills Against Advance</option>
                  <option value="advance_returned">Advance Cash Returned</option>
                </select>
                <select
                  value={tableFilterCategory}
                  onChange={(e) => setTableFilterCategory(e.target.value)}
                  className="px-2.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium text-slate-700"
                >
                  <option value="all">All Categories</option>
                  {uniqueUsedCategories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <select
                  value={tableFilterSubCategory}
                  onChange={(e) => setTableFilterSubCategory(e.target.value)}
                  className="px-2.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium text-slate-700"
                >
                  <option value="all">All Sub-Categories</option>
                  {uniqueUsedSubCategories.map((sc) => (
                    <option key={sc} value={sc}>
                      {sc}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleExportExpensesExcel}
                  disabled={isInvalidDateRange || exportRows.length === 0}
                  className="px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-xs font-semibold transition inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  Export ({exportRows.length})
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-slate-400 font-medium text-xs">
                    <th className="pb-3">Date</th>
                    <th className="pb-3">Category / Sub-Category</th>
                    <th className="pb-3">Source / Staff</th>
                    <th className="pb-3">Description</th>
                    <th className="pb-3 text-right">Amount</th>
                    {onOpenEditModal && <th className="pb-3 text-center w-14">Edit</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-50">
                  {filteredTableTxs.map((t) => {
                    const isBillVsAdv = isBillAgainstAdvanceTx(t);
                    const isAdvGiven = isAdvanceGivenTx(t);
                    const isAdvReturn = isAdvanceReturnedTx(t);
                    return (
                      <tr key={t.id} className="hover:bg-slate-50/50">
                        <td className="py-3 font-mono text-xs text-slate-600 whitespace-nowrap">
                          {t.date}
                        </td>
                        <td className="py-3">
                          <div className="font-medium text-slate-900">{t.category}</div>
                          {t.subCategory && (
                            <div className="text-[11px] font-medium text-indigo-700">
                              {t.subCategory}
                            </div>
                          )}
                        </td>
                        <td className="py-3 text-xs">
                          {(() => {
                            const visibleStaff = getVisibleStaffName(t);
                            const safeSupplier =
                              t.supplierName && t.supplierName !== t.staffName
                                ? t.supplierName
                                : '';
                            const labelName = visibleStaff || safeSupplier;
                            if (isBillVsAdv) {
                              return (
                                <span className="inline-block px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 font-semibold border border-indigo-200">
                                  Advance Bill{labelName ? `: ${labelName}` : ''}
                                  {t.advanceTransactionId ? ` [${t.advanceTransactionId}]` : ''}
                                </span>
                              );
                            }
                            if (isAdvGiven) {
                              return (
                                <span className="inline-block px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 font-semibold border border-amber-200">
                                  Advance Asset{labelName ? `: ${labelName}` : ''} [{t.id}]
                                </span>
                              );
                            }
                            if (isAdvReturn) {
                              return (
                                <span className="inline-block px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 font-semibold border border-emerald-200">
                                  Cash Returned{labelName ? `: ${labelName}` : ''}
                                  {t.advanceTransactionId ? ` [${t.advanceTransactionId}]` : ''}
                                </span>
                              );
                            }
                            return (
                              <span className="text-slate-600">
                                {t.register === 'ticket_counter'
                                  ? 'Ticket Counter'
                                  : t.register === 'bank_payment'
                                    ? 'Bank Payment'
                                    : 'Supermarket'}
                              </span>
                            );
                          })()}
                        </td>
                        <td className="py-3 text-slate-600 text-xs">{t.description}</td>
                        <td
                          className={`py-3 text-right font-semibold whitespace-nowrap ${
                            isAdvReturn ? 'text-emerald-600' : 'text-rose-600'
                          }`}
                        >
                          {isAdvReturn ? '+' : ''}AED{' '}
                          {t.totalPaid.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </td>
                        {onOpenEditModal && (
                          <td className="py-3 text-center">
                            <button
                              type="button"
                              onClick={() => onOpenEditModal(t)}
                              title="Edit entry"
                              className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-indigo-600 transition"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                  {filteredTableTxs.length === 0 && (
                    <tr>
                      <td colSpan={onOpenEditModal ? 6 : 5} className="py-8 text-center text-slate-400">
                        No expenses recorded matching filters.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
