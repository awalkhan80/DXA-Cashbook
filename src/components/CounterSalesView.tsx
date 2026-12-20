import React, { useMemo, useState } from 'react';
import { CounterKey, CounterSaleRecord, Transaction } from '../types/accounting';
import {
  COUNTER_DEFINITIONS,
  CounterSaleFilterMode,
  DEFAULT_STAFF_COMMISSION_RATE,
  STAFF_COMMISSION_PERCENT_PRESETS,
  StaffCommissionInputMode,
  buildCounterSalesCsv,
  buildCounterSalesSummaryCsv,
  computeSingleCounterEntry,
  computeSupermarketCarryForwardMap,
  deductGuideBeforeStaffCommission,
  filterCounterSales,
  findDuplicateCounterSaleRecord,
  getCounterDefinition,
  getCounterLabel,
  getRecordCounterKey,
  getRecordTotalDeductions,
  hasStaffCommission,
  isSupermarketCounter,
  round2,
  summarizeCounterSales,
} from '../utils/counterSales';
import {
  CounterSalesReportScope,
  buildCounterWiseBreakdown,
  exportCounterSalesToExcel,
} from '../utils/counterSalesExcelExport';
import { createClientRequestId } from '../services/firestoreLedger';
import { getTodayIsoDate } from '../utils/multiEntryParser';
import {
  AlertTriangle,
  ArrowDownUp,
  ArrowRight,
  Calendar,
  CheckCircle2,
  Download,
  Edit3,
  FileSpreadsheet,
  Filter,
  LayoutList,
  Loader2,
  RotateCcw,
  Save,
  Search,
  Store,
  Table2,
  Trash2,
  X,
} from 'lucide-react';

interface CounterSalesViewProps {
  records: CounterSaleRecord[];
  onSaveRecord: (record: CounterSaleRecord) => Promise<void>;
  onDeleteRecord: (recordId: string) => Promise<void>;
  onAddTransaction?: (
    tx: Omit<Transaction, 'id' | 'timestamp' | 'status' | 'journalEntries'>,
    clientRequestId: string
  ) => Promise<void>;
  isCloudBusy?: boolean;
}

const fmt = (n: number) =>
  (Number(n) || 0).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

export const CounterSalesView: React.FC<CounterSalesViewProps> = ({
  records,
  onSaveRecord,
  onDeleteRecord,
  onAddTransaction,
  isCloudBusy = false,
}) => {
  const todayStr = getTodayIsoDate();

  // Per-counter entry form state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [date, setDate] = useState(todayStr);
  const [counter, setCounter] = useState<CounterKey>('supermarket');
  const [cashSale, setCashSale] = useState('');
  const [cardSale, setCardSale] = useState('');
  const [cardChargeRate, setCardChargeRate] = useState('');
  const [entryFee, setEntryFee] = useState('');
  const [dailyWages, setDailyWages] = useState('');
  const [guideCommission, setGuideCommission] = useState('');
  const [staffCommissionMode, setStaffCommissionMode] = useState<StaffCommissionInputMode>('none');
  const [staffCommissionRate, setStaffCommissionRate] = useState(
    String(DEFAULT_STAFF_COMMISSION_RATE)
  );
  const [staffCommissionAmount, setStaffCommissionAmount] = useState('');
  const [emergencyFund, setEmergencyFund] = useState('');
  const [pettyCashTicketToSupermarket, setPettyCashTicketToSupermarket] = useState('');
  const [openingCarryForwardInput, setOpeningCarryForwardInput] = useState('');
  const [notes, setNotes] = useState('');
  const [postPettyCashToCashbook, setPostPettyCashToCashbook] = useState(false);

  const [isSaving, setIsSaving] = useState(false);
  const [isExportingExcel, setIsExportingExcel] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Filter & Report view state
  const [filterMonth, setFilterMonth] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [selectedCounter, setSelectedCounter] = useState<'all' | CounterKey>('all');
  const [filterMode, setFilterMode] = useState<CounterSaleFilterMode>('all');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');
  const [search, setSearch] = useState('');
  const [reportViewMode, setReportViewMode] = useState<CounterSalesReportScope>('both');

  // Dedicated Export Modal state (Date-wise, Search, Counter-wise, Summary vs Detail)
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [exportMonth, setExportMonth] = useState('');
  const [exportDateFrom, setExportDateFrom] = useState('');
  const [exportDateTo, setExportDateTo] = useState('');
  const [exportCounters, setExportCounters] = useState<CounterKey[]>([]); // empty = all
  const [exportSearch, setExportSearch] = useState('');
  const [exportScope, setExportScope] = useState<CounterSalesReportScope>('both');

  const showSupermarketFields = isSupermarketCounter(counter);
  const showStaffCommission = hasStaffCommission(counter);

  const duplicateEntry = useMemo(
    () => findDuplicateCounterSaleRecord(records, date, counter, editingId),
    [records, date, counter, editingId]
  );

  const recordedCountersOnDate = useMemo(() => {
    const set = new Set<CounterKey>();
    for (const def of COUNTER_DEFINITIONS) {
      if (findDuplicateCounterSaleRecord(records, date, def.key, editingId)) {
        set.add(def.key);
      }
    }
    return set;
  }, [records, date, editingId]);

  const liveTotals = useMemo(
    () =>
      computeSingleCounterEntry({
        counter,
        cashSale: Number(cashSale) || 0,
        cardSale: Number(cardSale) || 0,
        entryFee: showSupermarketFields ? Number(entryFee) || 0 : 0,
        dailyWages: showSupermarketFields ? Number(dailyWages) || 0 : 0,
        guideCommission: Number(guideCommission) || 0,
        staffCommissionMode: showSupermarketFields ? 'none' : staffCommissionMode,
        staffCommissionRate:
          staffCommissionRate.trim() === '' ? 0 : Number(staffCommissionRate),
        staffCommissionAmount: Number(staffCommissionAmount) || 0,
        emergencyFund: Number(emergencyFund) || 0,
        cardChargeRate: cardChargeRate.trim() === '' ? undefined : Number(cardChargeRate),
        pettyCashTicketToSupermarket: showSupermarketFields
          ? Number(pettyCashTicketToSupermarket) || 0
          : 0,
      }),
    [
      counter,
      cashSale,
      cardSale,
      entryFee,
      dailyWages,
      guideCommission,
      staffCommissionMode,
      staffCommissionRate,
      staffCommissionAmount,
      emergencyFund,
      cardChargeRate,
      pettyCashTicketToSupermarket,
      showSupermarketFields,
    ]
  );

  const deductsGuideFromStaffBase = deductGuideBeforeStaffCommission(counter);
  const liveCommissionBase = deductsGuideFromStaffBase
    ? Math.max(0, round2(liveTotals.grossTotal - liveTotals.guideCommission))
    : liveTotals.grossTotal;

  const filteredRecords = useMemo(
    () =>
      filterCounterSales(records, {
        month: filterMonth,
        dateFrom,
        dateTo,
        selectedCounter,
        mode: filterMode,
        search,
        sortOrder,
      }),
    [records, filterMonth, dateFrom, dateTo, selectedCounter, filterMode, search, sortOrder]
  );

  const summary = useMemo(() => summarizeCounterSales(filteredRecords), [filteredRecords]);
  const counterBreakdown = useMemo(
    () => buildCounterWiseBreakdown(filteredRecords),
    [filteredRecords]
  );

  const smCarryMap = useMemo(() => computeSupermarketCarryForwardMap(records), [records]);

  const autoPreviousSmCarryForward = useMemo(() => {
    const smSorted = records
      .filter((r) => getRecordCounterKey(r) === 'supermarket')
      .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) || a.id.localeCompare(b.id));

    if (editingId) {
      const idx = smSorted.findIndex((r) => r.id === editingId);
      if (idx > 0) {
        return smCarryMap.get(smSorted[idx - 1].id)?.closingCarryForward ?? 0;
      }
      return 0;
    }

    const priorSm = smSorted.filter((r) => String(r.date || '') <= date.trim());
    if (priorSm.length === 0) return 0;
    return smCarryMap.get(priorSm[priorSm.length - 1].id)?.closingCarryForward ?? 0;
  }, [records, smCarryMap, editingId, date]);

  const hasManualOpeningCarryForward =
    showSupermarketFields &&
    openingCarryForwardInput.trim() !== '' &&
    Number.isFinite(Number(openingCarryForwardInput));

  const previousSmCarryForward = hasManualOpeningCarryForward
    ? round2(Number(openingCarryForwardInput))
    : autoPreviousSmCarryForward;

  const liveSmCashPlusPetty = round2(
    liveTotals.cashSale + liveTotals.pettyCashTicketToSupermarket
  );
  const liveSmDeductions = round2(
    liveTotals.entryFee +
      liveTotals.guideCommission +
      liveTotals.dailyWages +
      liveTotals.emergencyFund
  );
  const liveSmClosingCarryForward = round2(previousSmCarryForward + liveTotals.cashHandoverTotal);

  const latestFilteredSmCarryForward = useMemo(() => {
    const smFiltered = filteredRecords
      .filter((r) => getRecordCounterKey(r) === 'supermarket')
      .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) || a.id.localeCompare(b.id));
    if (smFiltered.length === 0) return 0;
    return smCarryMap.get(smFiltered[smFiltered.length - 1].id)?.closingCarryForward ?? 0;
  }, [filteredRecords, smCarryMap]);

  const applyDefaultStaffCommissionForCounter = (targetCounter: CounterKey) => {
    const def = getCounterDefinition(targetCounter);
    if (def.defaultStaffCommissionRate > 0) {
      setStaffCommissionMode('percent');
      setStaffCommissionRate(String(def.defaultStaffCommissionRate));
      setStaffCommissionAmount('');
    } else {
      setStaffCommissionMode('none');
      setStaffCommissionRate('0');
      setStaffCommissionAmount('');
    }
  };

  const handleCounterChange = (next: CounterKey) => {
    setCounter(next);
    applyDefaultStaffCommissionForCounter(next);
    // Clear Supermarket-only fields when switching to another counter
    if (!isSupermarketCounter(next)) {
      setEntryFee('');
      setDailyWages('');
      setPettyCashTicketToSupermarket('');
      setOpeningCarryForwardInput('');
      setPostPettyCashToCashbook(false);
    }
    setFormError(null);
  };

  const resetForm = () => {
    setEditingId(null);
    setDate(todayStr);
    setCashSale('');
    setCardSale('');
    setCardChargeRate('');
    setEntryFee('');
    setDailyWages('');
    setGuideCommission('');
    applyDefaultStaffCommissionForCounter(counter);
    setEmergencyFund('');
    setPettyCashTicketToSupermarket('');
    setOpeningCarryForwardInput('');
    setNotes('');
    setPostPettyCashToCashbook(false);
    setFormError(null);
  };

  const handleEditRow = (rec: CounterSaleRecord) => {
    const recCounter = getRecordCounterKey(rec) || 'supermarket';
    setEditingId(rec.id);
    setDate(rec.date);
    setCounter(recCounter);
    setCashSale(
      rec.cashSale !== undefined && rec.cashSale > 0
        ? String(rec.cashSale)
        : rec.cardSale === undefined && rec.grossTotal > 0
          ? String(rec.grossTotal)
          : ''
    );
    setCardSale(rec.cardSale && rec.cardSale > 0 ? String(rec.cardSale) : '');
    setCardChargeRate(rec.cardChargeRate && rec.cardChargeRate > 0 ? String(rec.cardChargeRate) : '');
    setEntryFee(
      isSupermarketCounter(recCounter) && rec.entryFee && rec.entryFee > 0
        ? String(rec.entryFee)
        : ''
    );
    setDailyWages(
      isSupermarketCounter(recCounter) && rec.dailyWages && rec.dailyWages > 0
        ? String(rec.dailyWages)
        : ''
    );
    setGuideCommission(rec.guideCommission > 0 ? String(rec.guideCommission) : '');
    if (isSupermarketCounter(recCounter)) {
      setStaffCommissionMode('none');
      setStaffCommissionRate('0');
      setStaffCommissionAmount('');
    } else if (rec.staffCommissionRate > 0) {
      setStaffCommissionMode('percent');
      setStaffCommissionRate(String(rec.staffCommissionRate));
      setStaffCommissionAmount('');
    } else if (rec.staffCommission > 0) {
      setStaffCommissionMode('amount');
      setStaffCommissionRate('0');
      setStaffCommissionAmount(String(rec.staffCommission));
    } else {
      setStaffCommissionMode('none');
      setStaffCommissionRate('0');
      setStaffCommissionAmount('');
    }
    setEmergencyFund(rec.emergencyFund > 0 ? String(rec.emergencyFund) : '');
    setPettyCashTicketToSupermarket(
      isSupermarketCounter(recCounter) && rec.pettyCashTicketToSupermarket > 0
        ? String(rec.pettyCashTicketToSupermarket)
        : ''
    );
    setOpeningCarryForwardInput(
      isSupermarketCounter(recCounter) &&
        typeof rec.openingCarryForward === 'number' &&
        Number.isFinite(rec.openingCarryForward)
        ? String(rec.openingCarryForward)
        : ''
    );
    setNotes(rec.notes || '');
    setPostPettyCashToCashbook(false);
    setFormError(null);
    setSuccessMsg(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving || isCloudBusy) return;
    setFormError(null);
    setSuccessMsg(null);

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date.trim())) {
      setFormError('Please select a valid date.');
      return;
    }

    if (duplicateEntry) {
      setFormError(
        `${getCounterLabel(counter)} already has an entry on ${date.trim()}. Double entry on the same date is not allowed — edit the existing entry instead.`
      );
      return;
    }

    const record: CounterSaleRecord = {
      id: editingId || createClientRequestId('cs'),
      date: date.trim(),
      ...liveTotals,
      ...(hasManualOpeningCarryForward
        ? { openingCarryForward: round2(Number(openingCarryForwardInput)) }
        : {}),
      notes: notes.trim().slice(0, 300),
    };

    setIsSaving(true);
    try {
      await onSaveRecord(record);

      if (
        !editingId &&
        showSupermarketFields &&
        postPettyCashToCashbook &&
        onAddTransaction &&
        record.pettyCashTicketToSupermarket > 0
      ) {
        await onAddTransaction(
          {
            date: record.date,
            register: 'ticket_counter',
            type: 'transfer',
            sourceAccount: 'Ticket Counter Cash',
            targetAccount: 'Supermarket Cash',
            amount: record.pettyCashTicketToSupermarket,
            description: `Counter Sales Petty Cash (Ticket Counter to Supermarket)${
              record.notes ? ` — ${record.notes}` : ''
            }`.slice(0, 300),
            category: 'Inter-Register Transfer',
            vatStatus: 'no_vat',
            vatPercentage: 0,
            vatAmount: 0,
            totalPaid: record.pettyCashTicketToSupermarket,
            referenceId: record.id,
            createdBy: 'Counter Sales Module',
          },
          createClientRequestId('cspc')
        );
      }

      const label = getCounterLabel(counter);
      const isZeroEntry =
        record.grossTotal === 0 &&
        (record.entryFee ?? 0) === 0 &&
        (record.dailyWages ?? 0) === 0 &&
        record.guideCommission === 0 &&
        record.staffCommission === 0 &&
        record.emergencyFund === 0 &&
        record.pettyCashTicketToSupermarket === 0 &&
        !hasManualOpeningCarryForward;
      setSuccessMsg(
        editingId
          ? `Updated ${label} entry for ${record.date}.`
          : isZeroEntry
            ? `Saved ${label} Zero Sale entry for ${record.date} (AED 0.00).`
            : showSupermarketFields
              ? `Saved Supermarket entry for ${record.date} — Total Sale AED ${fmt(record.grossTotal)}, Day Cash in Hand AED ${fmt(record.cashHandoverTotal)}, Carry Forward AED ${fmt(round2(previousSmCarryForward + record.cashHandoverTotal))}.`
              : `Saved ${label} entry for ${record.date} — Total AED ${fmt(record.grossTotal)}${
                  record.staffCommissionRate > 0
                    ? `, Staff ${record.staffCommissionRate}% AED ${fmt(record.staffCommission)}`
                    : ''
                }.`
      );
      resetForm();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not save Counter Sales record.');
    } finally {
      setIsSaving(false);
    }
  };

  const exportFilteredRecords = useMemo(
    () =>
      filterCounterSales(records, {
        month: exportMonth,
        dateFrom: exportDateFrom,
        dateTo: exportDateTo,
        selectedCounters: exportCounters,
        search: exportSearch,
        sortOrder: 'asc',
      }),
    [records, exportMonth, exportDateFrom, exportDateTo, exportCounters, exportSearch]
  );

  const exportPreviewSummary = useMemo(
    () => summarizeCounterSales(exportFilteredRecords),
    [exportFilteredRecords]
  );

  const openExportModal = (initialScope?: CounterSalesReportScope) => {
    setExportMonth(filterMonth);
    setExportDateFrom(dateFrom);
    setExportDateTo(dateTo);
    setExportCounters(selectedCounter === 'all' ? [] : [selectedCounter]);
    setExportSearch(search);
    setExportScope(initialScope || reportViewMode || 'both');
    setIsExportModalOpen(true);
  };

  const toggleExportCounter = (key: CounterKey) => {
    setExportCounters((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const buildExportSummaryLabel = () => {
    const parts: string[] = [];
    if (exportMonth) parts.push(`Month: ${exportMonth}`);
    if (exportDateFrom || exportDateTo) {
      parts.push(`Dates: ${exportDateFrom || '...'} to ${exportDateTo || '...'}`);
    }
    if (exportCounters.length > 0) {
      parts.push(`Counters: ${exportCounters.map((c) => getCounterLabel(c)).join(', ')}`);
    } else {
      parts.push('Counters: All Counters');
    }
    if (exportSearch.trim()) parts.push(`Search: "${exportSearch.trim()}"`);
    return parts.join(' | ');
  };

  const handleExportCsv = (targetRecords = exportFilteredRecords, scope = exportScope) => {
    if (targetRecords.length === 0) return;
    const csv =
      scope === 'summary'
        ? buildCounterSalesSummaryCsv(targetRecords)
        : buildCounterSalesCsv(targetRecords);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const prefix = scope === 'summary' ? 'counter_sales_summary' : 'counter_sales_detail';
    a.download = `${prefix}_${exportMonth || exportDateFrom || todayStr}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportExcel = async (
    targetRecords = exportFilteredRecords,
    scope = exportScope,
    customLabel?: string
  ) => {
    if (targetRecords.length === 0 || isExportingExcel) return;
    setIsExportingExcel(true);
    try {
      const scopeSuffix =
        scope === 'summary' ? 'Summary' : scope === 'detail' ? 'Detail' : 'Full';
      await exportCounterSalesToExcel(targetRecords, {
        filterSummary: customLabel ?? buildExportSummaryLabel(),
        reportScope: scope,
        fileSuffix: scopeSuffix,
      });
    } finally {
      setIsExportingExcel(false);
    }
  };

  const handleQuickExportExcel = async () => {
    if (filteredRecords.length === 0 || isExportingExcel) return;
    const parts: string[] = [];
    if (filterMonth) parts.push(`Month: ${filterMonth}`);
    if (dateFrom || dateTo) parts.push(`Dates: ${dateFrom || '...'} to ${dateTo || '...'}`);
    if (selectedCounter !== 'all') parts.push(`Counter: ${getCounterLabel(selectedCounter)}`);
    if (filterMode !== 'all') parts.push(`Filter: ${filterMode.replace(/_/g, ' ')}`);
    if (search.trim()) parts.push(`Search: "${search.trim()}"`);
    await handleExportExcel(
      filteredRecords,
      reportViewMode,
      parts.length > 0 ? parts.join(' | ') : 'All Recorded Counter Sales'
    );
  };

  const resetFilters = () => {
    setFilterMonth('');
    setDateFrom('');
    setDateTo('');
    setSelectedCounter('all');
    setFilterMode('all');
    setSearch('');
  };

  const hasActiveFilters = Boolean(
    filterMonth || dateFrom || dateTo || selectedCounter !== 'all' || filterMode !== 'all' || search
  );

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-start sm:items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-slate-900 text-emerald-400 flex items-center justify-center shrink-0">
            <Store className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-slate-900">
              Counter Sales &amp; Commissions
            </h2>
            <p className="text-xs text-slate-500">
              Report Flow: Cash Sale → Card Sale → Total Sale → Petty Cash → Less Commissions &amp; Deductions → Net Sale. Sand Art, Necklace &amp; Juice deduct Guide Commission before Staff Commission %.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => openExportModal()}
            disabled={records.length === 0}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-500 hover:bg-indigo-600 text-white text-xs font-bold shadow-sm transition whitespace-nowrap disabled:opacity-50"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Export Report (Date / Search / Counter)
          </button>

          <button
            type="button"
            onClick={() => void handleQuickExportExcel()}
            disabled={filteredRecords.length === 0 || isExportingExcel}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition whitespace-nowrap disabled:opacity-50"
            title="Quick export current filtered view to Excel"
          >
            {isExportingExcel ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
            ) : (
              <Download className="w-3.5 h-3.5 text-emerald-400" />
            )}
            Quick Excel
          </button>
        </div>
      </div>

      {/* Per-Counter Entry Form */}
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
            <Calendar className="w-4 h-4 text-emerald-600" />
            {editingId
              ? `Edit ${getCounterLabel(counter)} Entry`
              : `Record Counter Sale — ${getCounterLabel(counter)}`}
          </h3>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold"
            >
              <X className="w-3.5 h-3.5" />
              Cancel Edit
            </button>
          )}
        </div>

        {/* Row 1: Date, Counter Dropdown, Cash Sale, Card Sale, (Entry Fee if Supermarket), Total */}
        <div
          className={`grid grid-cols-1 sm:grid-cols-2 gap-3 ${
            showSupermarketFields ? 'lg:grid-cols-6' : 'lg:grid-cols-5'
          }`}
        >
          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
              Date *
            </label>
            <input
              type="date"
              required
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-sm font-semibold text-slate-900 focus:outline-none focus:bg-white focus:border-emerald-500 tabular-nums"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
              Counter Name *
            </label>
            <select
              value={counter}
              onChange={(e) => handleCounterChange(e.target.value as CounterKey)}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-sm font-bold text-slate-900 focus:outline-none focus:bg-white focus:border-emerald-500"
            >
              {COUNTER_DEFINITIONS.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.label}
                  {recordedCountersOnDate.has(c.key) ? ' (Already Entered)' : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
              Cash Sale (AED)
            </label>
            <input
              type="number"
              inputMode="decimal"
              step="any"
              min="0"
              placeholder="0.00"
              value={cashSale}
              onChange={(e) => setCashSale(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-sm font-semibold text-slate-900 text-right focus:outline-none focus:bg-white focus:border-emerald-500 tabular-nums"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
              Card Sale (AED)
            </label>
            <input
              type="number"
              inputMode="decimal"
              step="any"
              min="0"
              placeholder="0.00"
              value={cardSale}
              onChange={(e) => setCardSale(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-sm font-semibold text-slate-900 text-right focus:outline-none focus:bg-white focus:border-emerald-500 tabular-nums"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
              Card Swipe Charge % (MDR)
            </label>
            <input
              type="number"
              inputMode="decimal"
              step="any"
              min="0"
              max="100"
              placeholder="0 = not set"
              value={cardChargeRate}
              onChange={(e) => setCardChargeRate(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-sm font-semibold text-slate-900 text-right focus:outline-none focus:bg-white focus:border-emerald-500 tabular-nums"
            />
            <p className="text-[11px] text-slate-500 mt-1">
              Deducted from net sale. Leave blank until the bank MDR rate is confirmed.
            </p>
          </div>

          {showSupermarketFields && (
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-emerald-700 mb-1">
                Entry Fee (Supermarket)
              </label>
              <input
                type="number"
                inputMode="decimal"
                step="any"
                min="0"
                placeholder="0.00"
                value={entryFee}
                onChange={(e) => setEntryFee(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-emerald-50/60 border border-emerald-300 text-sm font-semibold text-slate-900 text-right focus:outline-none focus:bg-white focus:border-emerald-500 tabular-nums"
              />
            </div>
          )}

          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
              Total Sale
            </label>
            <div className="w-full px-3 py-2 rounded-xl bg-slate-900 text-emerald-300 text-sm font-bold text-right tabular-nums">
              AED {fmt(liveTotals.grossTotal)}
            </div>
          </div>
        </div>

        {duplicateEntry && (
          <div className="bg-amber-50 border border-amber-300 text-amber-950 rounded-xl px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 font-semibold">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                {getCounterLabel(counter)} already has a saved entry on {date.trim()} (Total: AED{' '}
                {fmt(duplicateEntry.grossTotal)}). Double entry on the same date is not allowed.
              </span>
            </span>
            <button
              type="button"
              onClick={() => handleEditRow(duplicateEntry)}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold transition shrink-0"
            >
              <Edit3 className="w-3.5 h-3.5" />
              Edit Existing Entry
            </button>
          </div>
        )}

        {/* Row 2: Less Commissions, Daily Wages (Supermarket only), Staff Sales Commission (conditional), Emergency Fund, Petty Cash (Supermarket only) */}
        <div
          className={`grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 ${
            showSupermarketFields
              ? 'lg:grid-cols-5'
              : showStaffCommission
                ? 'lg:grid-cols-3'
                : 'lg:grid-cols-2'
          }`}
        >
          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
              Less: Commissions To Guide
            </label>
            <input
              type="number"
              inputMode="decimal"
              step="any"
              min="0"
              placeholder="0.00"
              value={guideCommission}
              onChange={(e) => setGuideCommission(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-sm font-semibold text-slate-900 text-right focus:outline-none focus:bg-white focus:border-emerald-500 tabular-nums"
            />
          </div>

          {showSupermarketFields && (
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-rose-700 mb-1">
                Less: Daily Wages (SM Cash)
              </label>
              <input
                type="number"
                inputMode="decimal"
                step="any"
                min="0"
                placeholder="0.00"
                value={dailyWages}
                onChange={(e) => setDailyWages(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-rose-50/50 border border-rose-300 text-sm font-semibold text-slate-900 text-right focus:outline-none focus:bg-white focus:border-rose-500 tabular-nums"
              />
            </div>
          )}

          {showStaffCommission && (
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                Less: Staff Commission (Customizable)
              </label>
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <select
                    value={staffCommissionMode}
                    onChange={(e) => {
                      const nextMode = e.target.value as StaffCommissionInputMode;
                      setStaffCommissionMode(nextMode);
                      if (nextMode === 'none') {
                        setStaffCommissionRate('0');
                        setStaffCommissionAmount('');
                      } else if (nextMode === 'amount') {
                        setStaffCommissionRate('0');
                        if (!staffCommissionAmount && liveTotals.staffCommission > 0) {
                          setStaffCommissionAmount(String(liveTotals.staffCommission));
                        }
                      } else if (nextMode === 'percent') {
                        setStaffCommissionAmount('');
                        const defRate = getCounterDefinition(counter).defaultStaffCommissionRate;
                        if ((Number(staffCommissionRate) || 0) <= 0 && defRate > 0) {
                          setStaffCommissionRate(String(defRate));
                        }
                      }
                    }}
                    className="flex-1 px-2.5 py-2 rounded-xl bg-slate-50 border border-slate-300 text-xs font-bold text-slate-900 focus:outline-none focus:bg-white focus:border-emerald-500"
                  >
                    <option value="none">No Staff Commission (0)</option>
                    <option value="amount">Custom Amount (AED)</option>
                    <option value="percent">Custom Percentage (%)</option>
                  </select>

                  {staffCommissionMode === 'amount' && (
                    <input
                      type="number"
                      inputMode="decimal"
                      step="any"
                      min="0"
                      placeholder="AED 0.00"
                      value={staffCommissionAmount}
                      onChange={(e) => setStaffCommissionAmount(e.target.value)}
                      className="w-28 px-2.5 py-2 rounded-xl bg-rose-50/70 border border-rose-300 text-sm font-bold text-rose-900 text-right focus:outline-none focus:bg-white focus:border-rose-500 tabular-nums"
                    />
                  )}

                  {staffCommissionMode === 'percent' && (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        step="0.5"
                        min="0"
                        max="100"
                        placeholder="%"
                        title="Custom staff commission %"
                        value={staffCommissionRate}
                        onChange={(e) => setStaffCommissionRate(e.target.value)}
                        className="w-16 px-2 py-2 rounded-xl bg-slate-50 border border-slate-300 text-xs font-bold text-center text-slate-900 focus:outline-none focus:border-emerald-500 tabular-nums"
                      />
                      <span className="px-2.5 py-2 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-800 whitespace-nowrap tabular-nums">
                        AED {fmt(liveTotals.staffCommission)}
                      </span>
                    </div>
                  )}

                  {staffCommissionMode === 'none' && (
                    <div className="px-3 py-2 rounded-xl bg-slate-100 border border-slate-200 text-xs font-semibold text-slate-500 whitespace-nowrap tabular-nums">
                      AED 0.00
                    </div>
                  )}
                </div>

                {staffCommissionMode === 'percent' && (
                  <div className="flex flex-wrap items-center gap-1">
                    {STAFF_COMMISSION_PERCENT_PRESETS.filter((p) => p > 0).map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => setStaffCommissionRate(String(pct))}
                        className={`px-2 py-0.5 rounded-md text-[10px] font-bold border transition ${
                          Number(staffCommissionRate) === pct
                            ? 'bg-slate-900 text-emerald-300 border-slate-900'
                            : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {pct}%
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
              Less: Emergency Funds Saving
            </label>
            <input
              type="number"
              inputMode="decimal"
              step="any"
              min="0"
              placeholder="0.00"
              value={emergencyFund}
              onChange={(e) => setEmergencyFund(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-sm font-semibold text-slate-900 text-right focus:outline-none focus:bg-white focus:border-emerald-500 tabular-nums"
            />
          </div>

          {showSupermarketFields && (
            <>
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1 flex items-center gap-1">
                  <span>Petty Cash</span>
                  <span className="text-[10px] font-bold text-amber-700 inline-flex items-center gap-0.5 normal-case">
                    (Ticket Counter <ArrowRight className="w-2.5 h-2.5" /> Supermarket)
                  </span>
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="0"
                  placeholder="0.00"
                  value={pettyCashTicketToSupermarket}
                  onChange={(e) => setPettyCashTicketToSupermarket(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-amber-50/60 border border-amber-300 text-sm font-semibold text-slate-900 text-right focus:outline-none focus:bg-white focus:border-amber-500 tabular-nums"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-1 mb-1">
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-emerald-700">
                    Prev / Opening Carry Fwd
                  </label>
                  {hasManualOpeningCarryForward ? (
                    <button
                      type="button"
                      onClick={() => setOpeningCarryForwardInput('')}
                      className="text-[10px] font-bold text-emerald-700 hover:underline"
                    >
                      Auto ({fmt(autoPreviousSmCarryForward)})
                    </button>
                  ) : (
                    <span className="text-[10px] font-medium text-slate-400">Auto</span>
                  )}
                </div>
                <input
                  type="number"
                  inputMode="decimal"
                  step="any"
                  placeholder={`Auto: ${fmt(autoPreviousSmCarryForward)}`}
                  value={openingCarryForwardInput}
                  onChange={(e) => setOpeningCarryForwardInput(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-emerald-50/60 border border-emerald-300 text-sm font-semibold text-slate-900 text-right focus:outline-none focus:bg-white focus:border-emerald-500 tabular-nums"
                />
              </div>
            </>
          )}
        </div>

        {/* Live Totals Strip */}
        {showSupermarketFields ? (
          <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
            <div>
              <div className="text-[10px] uppercase font-semibold text-slate-500">
                Total Sale (Cash + Card)
              </div>
              <div className="font-bold text-slate-900 tabular-nums">
                AED {fmt(liveTotals.grossTotal)}
              </div>
              <div className="text-[10px] text-slate-500 tabular-nums">
                {fmt(liveTotals.cashSale)} + {fmt(liveTotals.cardSale)}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase font-semibold text-slate-500">
                Cash + Petty Cash
              </div>
              <div className="font-bold text-amber-800 tabular-nums">
                AED {fmt(liveSmCashPlusPetty)}
              </div>
              <div className="text-[10px] text-slate-500 tabular-nums">
                {fmt(liveTotals.cashSale)} + {fmt(liveTotals.pettyCashTicketToSupermarket)}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase font-semibold text-slate-500">
                Less: Fee, Guide &amp; Wages
              </div>
              <div className="font-bold text-rose-700 tabular-nums">
                - {fmt(liveSmDeductions)}
              </div>
              <div className="text-[10px] text-slate-500 tabular-nums">
                Fee {fmt(liveTotals.entryFee)} + Guide {fmt(liveTotals.guideCommission)}
                {liveTotals.dailyWages > 0 ? ` + Wages ${fmt(liveTotals.dailyWages)}` : ''}
                {liveTotals.emergencyFund > 0 ? ` + Emg ${fmt(liveTotals.emergencyFund)}` : ''}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase font-semibold text-slate-500">
                Day Cash Balance in Hand
              </div>
              <div className="font-bold text-slate-900 tabular-nums">
                AED {fmt(liveTotals.cashHandoverTotal)}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase font-semibold text-slate-500">
                Prev Carry Forward ({hasManualOpeningCarryForward ? 'Manual' : 'Auto'})
              </div>
              <div className="font-semibold text-slate-700 tabular-nums">
                AED {fmt(previousSmCarryForward)}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase font-semibold text-emerald-800">
                Next Carry Forward Balance
              </div>
              <div className="font-bold text-emerald-700 tabular-nums">
                AED {fmt(liveSmClosingCarryForward)}
              </div>
            </div>
          </div>
        ) : (
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
            <div>
              <div className="text-[10px] uppercase font-semibold text-slate-500">Total Sale</div>
              <div className="font-bold text-slate-900 tabular-nums">AED {fmt(liveTotals.grossTotal)}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase font-semibold text-slate-500">Cash + Card</div>
              <div className="font-semibold text-slate-700 tabular-nums">
                {fmt(liveTotals.cashSale)} + {fmt(liveTotals.cardSale)}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase font-semibold text-slate-500">Less: Guide</div>
              <div className="font-bold text-rose-700 tabular-nums">- {fmt(liveTotals.guideCommission)}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase font-semibold text-slate-500">
                Less: Staff{' '}
                {liveTotals.staffCommissionRate > 0
                  ? `(${liveTotals.staffCommissionRate}%)`
                  : liveTotals.staffCommission > 0
                    ? '(Custom AED)'
                    : '(None)'}
              </div>
              <div className="font-bold text-rose-700 tabular-nums">
                {liveTotals.staffCommission > 0 ? `- ${fmt(liveTotals.staffCommission)}` : '—'}
              </div>
              {deductsGuideFromStaffBase && liveTotals.staffCommissionRate > 0 && (
                <div className="text-[10px] text-slate-500 tabular-nums">
                  {liveTotals.staffCommissionRate}% of (Sale - Guide: {fmt(liveCommissionBase)})
                </div>
              )}
            </div>
            <div>
              <div className="text-[10px] uppercase font-semibold text-slate-500">
                Less: Card Swipe {liveTotals.cardChargeRate > 0 ? `(${liveTotals.cardChargeRate}%)` : '(rate not set)'}
              </div>
              <div className="font-bold text-rose-700 tabular-nums">
                {liveTotals.cardCharge > 0 ? `- ${fmt(liveTotals.cardCharge)}` : '—'}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase font-semibold text-slate-500">Net Counter Sales</div>
              <div className="font-bold text-emerald-700 tabular-nums">AED {fmt(liveTotals.netCounterSales)}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase font-semibold text-slate-500">Cash Handover</div>
              <div className="font-bold text-slate-900 tabular-nums">AED {fmt(liveTotals.cashHandoverTotal)}</div>
            </div>
          </div>
        )}

        {liveTotals.cashHandoverTotal < 0 && (
          <div className="bg-rose-50 border border-rose-300 text-rose-950 rounded-xl px-3.5 py-2.5 text-xs font-semibold flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>
              Warning: cash handover is negative (AED {fmt(liveTotals.cashHandoverTotal)}).
              Deductions exceed cash sale — check guide/staff commission and card sale split
              before saving.
            </span>
          </div>
        )}

        {/* Notes + Optional Cashbook Transfer + Submit */}
        <div className="flex flex-col lg:flex-row lg:items-center gap-3">
          <input
            type="text"
            placeholder="Optional report notes (shift remarks, guide name, etc.)..."
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="flex-1 px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-sm text-slate-800 focus:outline-none focus:bg-white focus:border-emerald-500"
          />

          {!editingId &&
            showSupermarketFields &&
            onAddTransaction &&
            liveTotals.pettyCashTicketToSupermarket > 0 && (
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-200 px-3 py-2 rounded-xl cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  checked={postPettyCashToCashbook}
                  onChange={(e) => setPostPettyCashToCashbook(e.target.checked)}
                  className="w-4 h-4 rounded border-amber-400 text-emerald-600"
                />
                Also post Ticket Counter → Supermarket transfer in Cashbook
              </label>
            )}

          <button
            type="submit"
            disabled={isSaving || isCloudBusy || Boolean(duplicateEntry)}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-500 hover:bg-indigo-600 text-white text-sm font-bold shadow-sm transition whitespace-nowrap shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            {isSaving
              ? 'Saving...'
              : editingId
                ? 'Update Entry'
                : `Save ${getCounterLabel(counter)}`}
          </button>
        </div>

        {formError && (
          <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-xl px-3.5 py-2 text-xs font-semibold flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{formError}</span>
          </div>
        )}
        {successMsg && (
          <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl px-3.5 py-2 text-xs font-semibold flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              {successMsg}
            </span>
            <button type="button" onClick={() => setSuccessMsg(null)} className="underline">
              Dismiss
            </button>
          </div>
        )}
      </form>

      {/* Filters Toolbar */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-600">
            <Filter className="w-4 h-4 text-emerald-600" />
            Report Filters ({filteredRecords.length} of {records.length} records)
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold"
            >
              <ArrowDownUp className="w-3.5 h-3.5 text-emerald-600" />
              {sortOrder === 'asc' ? 'Date: Oldest First' : 'Date: Newest First'}
            </button>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
          <div>
            <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">Month</label>
            <input
              type="month"
              value={filterMonth}
              onChange={(e) => setFilterMonth(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900"
            />
          </div>
          <div>
            <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">From Date</label>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900"
            />
          </div>
          <div>
            <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">To Date</label>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900"
            />
          </div>
          <div>
            <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">Counter</label>
            <select
              value={selectedCounter}
              onChange={(e) => setSelectedCounter(e.target.value as 'all' | CounterKey)}
              className="w-full px-2.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-900"
            >
              <option value="all">All Counters</option>
              {COUNTER_DEFINITIONS.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.label} Only
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">Item Filter</label>
            <select
              value={filterMode}
              onChange={(e) => setFilterMode(e.target.value as CounterSaleFilterMode)}
              className="w-full px-2.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-900"
            >
              <option value="all">All Records</option>
              <option value="with_entry_fee">With Entry Fee</option>
              <option value="with_commission">With Commission</option>
              <option value="with_emergency">With Emergency Fund</option>
              <option value="with_petty_cash">With Petty Cash (TC → SM)</option>
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">Search</label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
              <input
                type="text"
                placeholder="Counter, date, notes..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-8 pr-2.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Report View Mode Switcher + KPI Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center bg-white border border-slate-200 rounded-xl p-1 shadow-sm">
          <button
            type="button"
            onClick={() => setReportViewMode('both')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
              reportViewMode === 'both'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Table2 className="w-3.5 h-3.5" />
            Summary &amp; Detail
          </button>
          <button
            type="button"
            onClick={() => setReportViewMode('summary')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
              reportViewMode === 'summary'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Store className="w-3.5 h-3.5" />
            Summary Report
          </button>
          <button
            type="button"
            onClick={() => setReportViewMode('detail')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
              reportViewMode === 'detail'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <LayoutList className="w-3.5 h-3.5" />
            Detail Report
          </button>
        </div>

        <button
          type="button"
          onClick={() => openExportModal(reportViewMode)}
          disabled={records.length === 0}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-indigo-200 hover:bg-indigo-50 text-indigo-700 text-xs font-bold shadow-sm transition disabled:opacity-50"
        >
          <Download className="w-3.5 h-3.5" />
          Custom Export ({reportViewMode === 'summary' ? 'Summary' : reportViewMode === 'detail' ? 'Detail' : 'Summary & Detail'})
        </button>
      </div>

      {/* KPI Summary Cards — Ordered Cash -> Card -> Total Sale -> Petty Cash -> Deductions -> Net Sale */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-sm">
          <div className="text-[10px] font-semibold uppercase text-slate-500">1. Cash Sale</div>
          <div className="mt-1 text-base font-bold text-slate-900 tabular-nums">
            AED {fmt(summary.cashSale)}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-sm">
          <div className="text-[10px] font-semibold uppercase text-slate-500">2. Card Sale</div>
          <div className="mt-1 text-base font-bold text-indigo-700 tabular-nums">
            AED {fmt(summary.cardSale)}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-sm">
          <div className="text-[10px] font-semibold uppercase text-slate-500">3. Total Sale</div>
          <div className="mt-1 text-base font-bold text-slate-900 tabular-nums">
            AED {fmt(summary.grossTotal)}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-amber-200 bg-amber-50/30 p-3.5 shadow-sm">
          <div className="text-[10px] font-semibold uppercase text-amber-800">
            4. Petty Cash (TC→SM)
          </div>
          <div className="mt-1 text-base font-bold text-amber-700 tabular-nums">
            AED {fmt(summary.pettyCashTicketToSupermarket)}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-rose-200 bg-rose-50/30 p-3.5 shadow-sm">
          <div className="text-[10px] font-semibold uppercase text-rose-700">
            5. Less: All Deductions
          </div>
          <div className="mt-1 text-base font-bold text-rose-700 tabular-nums">
            - AED {fmt(summary.totalDeductions)}
          </div>
          <div className="text-[10px] text-rose-600/80 tabular-nums truncate">
            Comm {fmt(summary.guideCommission + summary.staffCommission)} · Fee {fmt(summary.entryFee)} · Wages {fmt(summary.dailyWages)}
          </div>
        </div>
        <div className="bg-emerald-50 rounded-2xl border border-emerald-300 p-3.5 shadow-sm">
          <div className="text-[10px] font-bold uppercase text-emerald-800">6. Net Sale</div>
          <div className="mt-1 text-base font-bold text-emerald-700 tabular-nums">
            AED {fmt(summary.netCounterSales)}
          </div>
          {summary.supermarket > 0 && (
            <div className="text-[10px] font-semibold text-emerald-800 tabular-nums">
              SM Carry Fwd: AED {fmt(latestFilteredSmCarryForward)}
            </div>
          )}
        </div>
      </div>

      {/* SUMMARY REPORT */}
      {(reportViewMode === 'both' || reportViewMode === 'summary') && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-4 border-b border-slate-100">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div>
                <h3 className="text-sm sm:text-base font-bold text-slate-900">
                  Summary Report — Counter-Wise Sales &amp; Net Sale
                </h3>
                <p className="text-[11px] text-slate-500">
                  Click any counter card or row to filter. Flow: Cash Sale → Card Sale → Total Sale → Petty Cash → Less Deductions → Net Sale.
                </p>
              </div>
              <button
                type="button"
                onClick={() => openExportModal('summary')}
                disabled={records.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold transition disabled:opacity-50"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-indigo-600" />
                Export Summary
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {COUNTER_DEFINITIONS.map((c) => {
                const row = counterBreakdown.find((b) => b.key === c.key);
                return (
                  <button
                    key={c.key}
                    type="button"
                    onClick={() => setSelectedCounter((prev) => (prev === c.key ? 'all' : c.key))}
                    className={`text-left p-3 rounded-xl border transition ${
                      selectedCounter === c.key
                        ? 'bg-emerald-50 border-emerald-400'
                        : 'bg-slate-50 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-slate-600">
                      <span>{c.label}</span>
                      <span className="text-[10px] font-mono text-slate-400">
                        {row?.entries || 0} entr{(row?.entries || 0) === 1 ? 'y' : 'ies'}
                      </span>
                    </div>
                    <div className="text-sm font-bold text-slate-900 tabular-nums mt-0.5">
                      Total: AED {fmt(summary[c.key])}
                    </div>
                    <div className="text-[11px] font-semibold text-emerald-700 tabular-nums">
                      Net Sale: AED {fmt(row?.netCounterSales || 0)}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[1120px] text-xs border-collapse">
              <thead className="bg-slate-50 text-slate-600 uppercase tracking-wider text-[10px] font-bold">
                <tr>
                  <th className="border-b border-slate-200 px-3 py-2.5 text-left">Counter</th>
                  <th className="border-b border-slate-200 px-2.5 py-2.5 text-center">Entries</th>
                  <th className="border-b border-slate-200 px-2.5 py-2.5 text-right">Cash Sale</th>
                  <th className="border-b border-slate-200 px-2.5 py-2.5 text-right">Card Sale</th>
                  <th className="border-b border-slate-200 px-2.5 py-2.5 text-right font-extrabold text-slate-900">
                    Total Sale
                  </th>
                  <th className="border-b border-slate-200 px-2.5 py-2.5 text-right text-amber-700">
                    Petty Cash
                  </th>
                  <th className="border-b border-slate-200 px-2.5 py-2.5 text-right text-rose-700">
                    Less: Entry Fee
                  </th>
                  <th className="border-b border-slate-200 px-2.5 py-2.5 text-right text-rose-700">
                    Less: Guide
                  </th>
                  <th className="border-b border-slate-200 px-2.5 py-2.5 text-right text-rose-700">
                    Less: Daily Wages
                  </th>
                  <th className="border-b border-slate-200 px-2.5 py-2.5 text-right text-rose-700">
                    Less: Staff
                  </th>
                  <th className="border-b border-slate-200 px-2.5 py-2.5 text-right text-rose-700">
                    Less: Emergency
                  </th>
                  <th className="border-b border-slate-200 px-2.5 py-2.5 text-right text-rose-800">
                    Total Less
                  </th>
                  <th className="border-b border-slate-200 px-3 py-2.5 text-right bg-emerald-50 text-emerald-800">
                    Net Sale
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {counterBreakdown.map((row) => (
                  <tr
                    key={row.key}
                    onClick={() => setSelectedCounter((prev) => (prev === row.key ? 'all' : row.key))}
                    className={`cursor-pointer transition ${
                      selectedCounter === row.key ? 'bg-emerald-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <div className="font-bold text-slate-900">{row.label}</div>
                      <div className="text-[10px] text-slate-400">{row.ruleLabel}</div>
                    </td>
                    <td className="px-2.5 py-2.5 text-center font-mono text-slate-600 tabular-nums">
                      {row.entries}
                    </td>
                    <td className="px-2.5 py-2.5 text-right font-mono text-slate-700 tabular-nums">
                      {fmt(row.cashSale)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right font-mono text-slate-700 tabular-nums">
                      {fmt(row.cardSale)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right font-mono font-bold text-slate-900 tabular-nums">
                      {fmt(row.grossTotal)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right font-mono text-amber-700 tabular-nums">
                      {row.key === 'supermarket' && row.pettyCashTicketToSupermarket > 0
                        ? fmt(row.pettyCashTicketToSupermarket)
                        : '—'}
                    </td>
                    <td className="px-2.5 py-2.5 text-right font-mono text-rose-700 tabular-nums">
                      {row.key === 'supermarket' && row.entryFee > 0 ? fmt(row.entryFee) : '—'}
                    </td>
                    <td className="px-2.5 py-2.5 text-right font-mono text-rose-700 tabular-nums">
                      {row.guideCommission > 0 ? fmt(row.guideCommission) : '—'}
                    </td>
                    <td className="px-2.5 py-2.5 text-right font-mono text-rose-700 tabular-nums">
                      {row.key === 'supermarket' && row.dailyWages > 0 ? fmt(row.dailyWages) : '—'}
                    </td>
                    <td className="px-2.5 py-2.5 text-right font-mono text-rose-700 tabular-nums">
                      {row.staffCommission > 0 ? fmt(row.staffCommission) : '—'}
                    </td>
                    <td className="px-2.5 py-2.5 text-right font-mono text-rose-700 tabular-nums">
                      {row.emergencyFund > 0 ? fmt(row.emergencyFund) : '—'}
                    </td>
                    <td className="px-2.5 py-2.5 text-right font-mono font-semibold text-rose-800 tabular-nums">
                      {row.totalDeductions > 0 ? fmt(row.totalDeductions) : '—'}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-bold text-emerald-700 bg-emerald-50/50 tabular-nums">
                      {fmt(row.netCounterSales)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-slate-900 text-white font-bold text-xs">
                <tr>
                  <td className="px-3 py-2.5 uppercase">Grand Total</td>
                  <td className="px-2.5 py-2.5 text-center font-mono tabular-nums">
                    {summary.recordCount}
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-mono tabular-nums">
                    {fmt(summary.cashSale)}
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-mono tabular-nums">
                    {fmt(summary.cardSale)}
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-emerald-300">
                    {fmt(summary.grossTotal)}
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-amber-300">
                    {fmt(summary.pettyCashTicketToSupermarket)}
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-rose-300">
                    {fmt(summary.entryFee)}
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-rose-300">
                    {fmt(summary.guideCommission)}
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-rose-300">
                    {fmt(summary.dailyWages)}
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-rose-300">
                    {fmt(summary.staffCommission)}
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-rose-300">
                    {fmt(summary.emergencyFund)}
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-rose-200">
                    {fmt(summary.totalDeductions)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-emerald-300">
                    {fmt(summary.netCounterSales)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* DETAIL REPORT */}
      {(reportViewMode === 'both' || reportViewMode === 'detail') && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm sm:text-base font-bold text-slate-900">
                Detail Report ({filteredRecords.length} entries)
              </h3>
              <p className="text-[11px] text-slate-500">
                Day-by-day entries: Cash Sale → Card Sale → Total Sale → Petty Cash → Less Commissions &amp; Deductions → Net Sale.
              </p>
            </div>
            <button
              type="button"
              onClick={() => openExportModal('detail')}
              disabled={records.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold transition disabled:opacity-50"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-indigo-600" />
              Export Detail
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1200px] text-xs border-collapse">
              <thead className="bg-slate-50 text-slate-600 uppercase tracking-wider text-[10px] font-bold">
                <tr>
                  <th className="border-b border-slate-200 px-3 py-2.5 text-left">Date</th>
                  <th className="border-b border-slate-200 px-3 py-2.5 text-left">Counter</th>
                  <th className="border-b border-slate-200 px-2.5 py-2.5 text-right">Cash Sale</th>
                  <th className="border-b border-slate-200 px-2.5 py-2.5 text-right">Card Sale</th>
                  <th className="border-b border-slate-200 px-2.5 py-2.5 text-right text-slate-900">
                    Total Sale
                  </th>
                  <th className="border-b border-slate-200 px-2.5 py-2.5 text-right text-amber-700">
                    Petty Cash
                  </th>
                  <th className="border-b border-slate-200 px-2.5 py-2.5 text-right text-rose-700">
                    Less: Entry Fee
                  </th>
                  <th className="border-b border-slate-200 px-2.5 py-2.5 text-right text-rose-700">
                    Less: Guide
                  </th>
                  <th className="border-b border-slate-200 px-2.5 py-2.5 text-right text-rose-700">
                    Less: Wages
                  </th>
                  <th className="border-b border-slate-200 px-2.5 py-2.5 text-right text-rose-700">
                    Less: Staff
                  </th>
                  <th className="border-b border-slate-200 px-2.5 py-2.5 text-right text-rose-700">
                    Less: Emergency
                  </th>
                  <th className="border-b border-slate-200 px-2.5 py-2.5 text-right text-rose-800">
                    Total Less
                  </th>
                  <th className="border-b border-slate-200 px-3 py-2.5 text-right bg-emerald-50 text-emerald-800">
                    Net Sale
                  </th>
                  <th className="border-b border-slate-200 px-2.5 py-2.5 text-left">Notes</th>
                  <th className="border-b border-slate-200 px-2.5 py-2.5 text-center w-20">Action</th>
                </tr>
              </thead>
              <tbody key={sortOrder} className="divide-y divide-slate-100">
                {filteredRecords.length === 0 ? (
                  <tr>
                    <td colSpan={15} className="py-10 text-center text-slate-400 text-xs">
                      No Counter Sales records found for the selected filters.
                    </td>
                  </tr>
                ) : (
                  filteredRecords.map((rec) => {
                    const recCounter = getRecordCounterKey(rec);
                    const isSm = isSupermarketCounter(recCounter);
                    const cf = isSm ? smCarryMap.get(rec.id) : undefined;
                    const rowDeductions = getRecordTotalDeductions(rec);
                    return (
                      <tr key={rec.id} className="hover:bg-slate-50/80">
                        <td className="px-3 py-2 font-mono font-semibold text-slate-800 whitespace-nowrap tabular-nums">
                          {rec.date}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          <div className="font-bold text-slate-900">{getCounterLabel(recCounter)}</div>
                          {isSm && cf && (
                            <div className="text-[10px] text-emerald-700 tabular-nums">
                              SM Carry Fwd: {fmt(cf.closingCarryForward)}
                            </div>
                          )}
                        </td>
                        <td className="px-2.5 py-2 text-right font-mono text-slate-700 tabular-nums">
                          {fmt(rec.cashSale ?? 0)}
                        </td>
                        <td className="px-2.5 py-2 text-right font-mono text-slate-700 tabular-nums">
                          {fmt(rec.cardSale ?? 0)}
                        </td>
                        <td className="px-2.5 py-2 text-right font-mono font-bold text-slate-900 tabular-nums">
                          {fmt(rec.grossTotal)}
                        </td>
                        <td className="px-2.5 py-2 text-right font-mono text-amber-700 tabular-nums">
                          {isSm || rec.pettyCashTicketToSupermarket > 0
                            ? fmt(rec.pettyCashTicketToSupermarket)
                            : '—'}
                        </td>
                        <td className="px-2.5 py-2 text-right font-mono tabular-nums text-rose-700">
                          {isSm && (rec.entryFee ?? 0) > 0 ? fmt(rec.entryFee ?? 0) : '—'}
                        </td>
                        <td className="px-2.5 py-2 text-right font-mono text-rose-700 tabular-nums">
                          {rec.guideCommission > 0 ? fmt(rec.guideCommission) : '—'}
                        </td>
                        <td className="px-2.5 py-2 text-right font-mono text-rose-700 tabular-nums">
                          {isSm && (rec.dailyWages ?? 0) > 0 ? fmt(rec.dailyWages ?? 0) : '—'}
                        </td>
                        <td className="px-2.5 py-2 text-right font-mono text-rose-700 tabular-nums whitespace-nowrap">
                          {rec.staffCommission > 0 ? (
                            <span>
                              {fmt(rec.staffCommission)}{' '}
                              <span className="text-[10px] text-slate-400">
                                {rec.staffCommissionRate > 0 ? `(${rec.staffCommissionRate}%)` : '(AED)'}
                              </span>
                            </span>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>
                        <td className="px-2.5 py-2 text-right font-mono text-rose-700 tabular-nums">
                          {rec.emergencyFund > 0 ? fmt(rec.emergencyFund) : '—'}
                        </td>
                        <td className="px-2.5 py-2 text-right font-mono font-semibold text-rose-800 tabular-nums">
                          {rowDeductions > 0 ? fmt(rowDeductions) : '—'}
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-bold text-emerald-700 bg-emerald-50/40 tabular-nums">
                          {fmt(rec.netCounterSales)}
                        </td>
                        <td className="px-2.5 py-2 text-slate-600 max-w-[150px] truncate" title={rec.notes}>
                          {rec.notes || '—'}
                        </td>
                        <td className="px-2.5 py-2 text-center whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleEditRow(rec)}
                            title="Edit entry"
                            className="p-1 rounded hover:bg-slate-200 text-slate-500 hover:text-slate-900"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void onDeleteRecord(rec.id)}
                            title="Delete entry"
                            className="p-1 rounded hover:bg-rose-100 text-slate-400 hover:text-rose-600 ml-1"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
              {filteredRecords.length > 0 && (
                <tfoot className="bg-slate-900 text-white font-bold text-xs">
                  <tr>
                    <td className="px-3 py-2.5 uppercase" colSpan={2}>
                      Total ({summary.recordCount} row(s))
                    </td>
                    <td className="px-2.5 py-2.5 text-right font-mono tabular-nums">
                      {fmt(summary.cashSale)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right font-mono tabular-nums">
                      {fmt(summary.cardSale)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-emerald-300">
                      {fmt(summary.grossTotal)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-amber-300">
                      {fmt(summary.pettyCashTicketToSupermarket)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-rose-300">
                      {fmt(summary.entryFee)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-rose-300">
                      {fmt(summary.guideCommission)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-rose-300">
                      {fmt(summary.dailyWages)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-rose-300">
                      {fmt(summary.staffCommission)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-rose-300">
                      {fmt(summary.emergencyFund)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-rose-200">
                      {fmt(summary.totalDeductions)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-emerald-300">
                      {fmt(summary.netCounterSales)}
                    </td>
                    <td colSpan={2} />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      )}

      {/* EXPORT REPORT MODAL (Date-wise, Search, Counter-wise, Summary vs Detail) */}
      {isExportModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl overflow-hidden">
            <div className="bg-slate-900 text-white px-5 py-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <FileSpreadsheet className="w-5 h-5 text-emerald-400" />
                <div>
                  <h3 className="text-base font-bold">Export Counter Sales &amp; Commissions</h3>
                  <p className="text-[11px] text-slate-300">
                    Filter by Date, Search, Counter, and choose Summary or Detail Report
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsExportModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-300 hover:text-white transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 max-h-[80vh] overflow-y-auto">
              {/* Date-wise & Search row */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    Month (Optional)
                  </label>
                  <input
                    type="month"
                    value={exportMonth}
                    onChange={(e) => setExportMonth(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    From Date
                  </label>
                  <input
                    type="date"
                    value={exportDateFrom}
                    onChange={(e) => setExportDateFrom(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    To Date
                  </label>
                  <input
                    type="date"
                    value={exportDateTo}
                    onChange={(e) => setExportDateTo(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-900"
                  />
                </div>
              </div>

              {/* Search option for Export */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-[10px] font-bold uppercase text-slate-500">
                    Search Filter for Export
                  </label>
                  {(exportMonth || exportDateFrom || exportDateTo || exportSearch || exportCounters.length > 0) && (
                    <button
                      type="button"
                      onClick={() => {
                        setExportMonth('');
                        setExportDateFrom('');
                        setExportDateTo('');
                        setExportCounters([]);
                        setExportSearch('');
                      }}
                      className="text-[11px] font-semibold text-rose-600 hover:underline"
                    >
                      Clear Export Filters
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    placeholder="Search by notes, counter name, date, or amount..."
                    value={exportSearch}
                    onChange={(e) => setExportSearch(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900 focus:outline-none focus:bg-white focus:border-indigo-500"
                  />
                </div>
              </div>

              {/* Counter-wise selection */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-[10px] font-bold uppercase text-slate-500">
                    Counter-Wise Selection
                  </label>
                  <span className="text-[11px] text-slate-500">
                    {exportCounters.length === 0
                      ? 'All 8 Counters Selected'
                      : `${exportCounters.length} counter(s) selected`}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setExportCounters([])}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition ${
                      exportCounters.length === 0
                        ? 'bg-slate-900 text-emerald-300 border-slate-900'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    All Counters
                  </button>
                  {COUNTER_DEFINITIONS.map((c) => {
                    const active = exportCounters.includes(c.key);
                    return (
                      <button
                        key={c.key}
                        type="button"
                        onClick={() => toggleExportCounter(c.key)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${
                          active
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {c.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Report Scope Selection */}
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1.5">
                  Report Format (Simple Summary &amp; Detail)
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'both', label: 'Summary + Detail' },
                      { id: 'summary', label: 'Summary Report Only' },
                      { id: 'detail', label: 'Detail Report Only' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setExportScope(opt.id)}
                      className={`px-3 py-2 rounded-xl text-xs font-bold border transition ${
                        exportScope === opt.id
                          ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Live Export Preview */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2">
                <div className="flex items-center justify-between text-xs font-bold text-slate-800">
                  <span>Export Preview ({exportFilteredRecords.length} matching records)</span>
                  <span className="text-emerald-700 tabular-nums">
                    Net Sale: AED {fmt(exportPreviewSummary.netCounterSales)}
                  </span>
                </div>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-[11px]">
                  <div>
                    <div className="text-slate-400">Cash</div>
                    <div className="font-bold text-slate-800 tabular-nums">
                      {fmt(exportPreviewSummary.cashSale)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400">Card</div>
                    <div className="font-bold text-indigo-700 tabular-nums">
                      {fmt(exportPreviewSummary.cardSale)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400">Total Sale</div>
                    <div className="font-bold text-slate-900 tabular-nums">
                      {fmt(exportPreviewSummary.grossTotal)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400">Petty Cash</div>
                    <div className="font-bold text-amber-700 tabular-nums">
                      {fmt(exportPreviewSummary.pettyCashTicketToSupermarket)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400">Less Total</div>
                    <div className="font-bold text-rose-700 tabular-nums">
                      -{fmt(exportPreviewSummary.totalDeductions)}
                    </div>
                  </div>
                  <div>
                    <div className="text-emerald-700 font-semibold">Net Sale</div>
                    <div className="font-bold text-emerald-700 tabular-nums">
                      {fmt(exportPreviewSummary.netCounterSales)}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsExportModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-white border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => handleExportCsv(exportFilteredRecords, exportScope)}
                disabled={exportFilteredRecords.length === 0}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5 text-emerald-400" />
                Download CSV
              </button>
              <button
                type="button"
                onClick={() => void handleExportExcel(exportFilteredRecords, exportScope)}
                disabled={exportFilteredRecords.length === 0 || isExportingExcel}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-sm transition disabled:opacity-50"
              >
                {isExportingExcel ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <FileSpreadsheet className="w-4 h-4" />
                )}
                {isExportingExcel ? 'Generating...' : 'Download Excel (.XLSX)'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
