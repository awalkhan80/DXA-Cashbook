import React, { useMemo, useState } from 'react';
import { CounterKey, CounterSaleRecord, Transaction } from '../types/accounting';
import {
  COUNTER_DEFINITIONS,
  CounterSaleFilterMode,
  DEFAULT_STAFF_COMMISSION_RATE,
  STAFF_COMMISSION_PERCENT_PRESETS,
  StaffCommissionInputMode,
  buildCounterSalesCsv,
  computeSingleCounterEntry,
  computeSupermarketCarryForwardMap,
  deductGuideBeforeStaffCommission,
  filterCounterSales,
  findDuplicateCounterSaleRecord,
  getCounterDefinition,
  getCounterLabel,
  getRecordCounterKey,
  hasStaffCommission,
  isSupermarketCounter,
  round2,
  summarizeCounterSales,
} from '../utils/counterSales';
import {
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
  Loader2,
  RotateCcw,
  Save,
  Search,
  Store,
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

  // Filter state
  const [filterMonth, setFilterMonth] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [selectedCounter, setSelectedCounter] = useState<'all' | CounterKey>('all');
  const [filterMode, setFilterMode] = useState<CounterSaleFilterMode>('all');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');
  const [search, setSearch] = useState('');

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

  const handleExportCsv = () => {
    const csv = buildCounterSalesCsv(filteredRecords);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `counter_sales_report_${filterMonth || dateFrom || todayStr}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportExcel = async () => {
    if (filteredRecords.length === 0 || isExportingExcel) return;
    setIsExportingExcel(true);
    try {
      const parts: string[] = [];
      if (filterMonth) parts.push(`Month: ${filterMonth}`);
      if (dateFrom || dateTo) parts.push(`Dates: ${dateFrom || '...'} to ${dateTo || '...'}`);
      if (selectedCounter !== 'all') parts.push(`Counter: ${getCounterLabel(selectedCounter)}`);
      if (filterMode !== 'all') parts.push(`Filter: ${filterMode.replace(/_/g, ' ')}`);
      if (search.trim()) parts.push(`Search: "${search.trim()}"`);

      await exportCounterSalesToExcel(filteredRecords, {
        filterSummary: parts.length > 0 ? parts.join(' | ') : 'All Recorded Counter Sales',
      });
    } finally {
      setIsExportingExcel(false);
    }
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
              Supermarket: Cash + Card sale, Cash + Petty Cash minus Entry Fee, Guide Commission &amp; Daily Wages = Cash Balance in Hand (Carry Forward). Sand Art, Necklace &amp; Juice deduct Guide Commission before Staff Commission %; Pop Corn &amp; Ice Cream default to 50% (customizable).
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void handleExportExcel()}
            disabled={filteredRecords.length === 0 || isExportingExcel}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-500 hover:bg-indigo-600 text-white text-xs font-bold shadow-sm transition whitespace-nowrap disabled:opacity-50"
          >
            {isExportingExcel ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <FileSpreadsheet className="w-4 h-4" />
            )}
            {isExportingExcel ? 'Generating Excel...' : 'Export Excel Report (.XLSX)'}
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filteredRecords.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition whitespace-nowrap disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5 text-emerald-400" />
            CSV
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
              <div className="text-[10px] uppercase font-semibold text-slate-500">Net Counter Sales</div>
              <div className="font-bold text-emerald-700 tabular-nums">AED {fmt(liveTotals.netCounterSales)}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase font-semibold text-slate-500">Cash Handover</div>
              <div className="font-bold text-slate-900 tabular-nums">AED {fmt(liveTotals.cashHandoverTotal)}</div>
            </div>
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

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-sm">
          <div className="text-[10px] font-semibold uppercase text-slate-500">Total Counter Sales</div>
          <div className="mt-1 text-base font-bold text-slate-900 tabular-nums">AED {fmt(summary.grossTotal)}</div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-sm">
          <div className="text-[10px] font-semibold uppercase text-slate-500">Cash / Card</div>
          <div className="mt-1 text-xs font-bold text-slate-800 tabular-nums">
            {fmt(summary.cashSale)} / {fmt(summary.cardSale)}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-sm">
          <div className="text-[10px] font-semibold uppercase text-slate-500">Entry Fee (SM)</div>
          <div className="mt-1 text-base font-bold text-emerald-700 tabular-nums">AED {fmt(summary.entryFee)}</div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-sm">
          <div className="text-[10px] font-semibold uppercase text-slate-500">Guide + Staff Comm.</div>
          <div className="mt-1 text-base font-bold text-rose-700 tabular-nums">
            AED {fmt(summary.guideCommission + summary.staffCommission)}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-sm">
          <div className="text-[10px] font-semibold uppercase text-slate-500">Emergency Funds</div>
          <div className="mt-1 text-base font-bold text-amber-700 tabular-nums">AED {fmt(summary.emergencyFund)}</div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-sm">
          <div className="text-[10px] font-semibold uppercase text-slate-500">Cash Handover / SM Carry Fwd</div>
          <div className="mt-1 text-base font-bold text-slate-900 tabular-nums">AED {fmt(summary.cashHandoverTotal)}</div>
          <div className="text-[10px] font-semibold text-emerald-700 tabular-nums">
            SM Carry Fwd: AED {fmt(latestFilteredSmCarryForward)}
          </div>
        </div>
      </div>

      {/* Per-Counter Totals & Easy Breakdown Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-100">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
              All Counters Summary (Click Any Counter to Filter)
            </div>
            <span className="text-[11px] text-slate-400">
              Includes 3 formatted tabs in Excel: Executive Summary, Date-Wise Matrix &amp; Detailed Log
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {COUNTER_DEFINITIONS.map((c) => (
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
                    {c.staffCommissionMode === 'none'
                      ? '0%'
                      : c.staffCommissionMode === 'fixed'
                        ? '50%'
                        : 'Custom'}
                  </span>
                </div>
                <div className="text-sm font-bold text-slate-900 tabular-nums mt-0.5">
                  AED {fmt(summary[c.key])}
                </div>
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[1100px] text-xs border-collapse">
            <thead className="bg-slate-50 text-slate-600 uppercase tracking-wider text-[10px] font-bold">
              <tr>
                <th className="border-b border-slate-200 px-3 py-2 text-left">Counter</th>
                <th className="border-b border-slate-200 px-2.5 py-2 text-left">Staff Rule</th>
                <th className="border-b border-slate-200 px-2.5 py-2 text-center">Entries</th>
                <th className="border-b border-slate-200 px-2.5 py-2 text-right">Cash Sale</th>
                <th className="border-b border-slate-200 px-2.5 py-2 text-right">Card Sale</th>
                <th className="border-b border-slate-200 px-2.5 py-2 text-right">Entry Fee</th>
                <th className="border-b border-slate-200 px-2.5 py-2 text-right">Total Sale</th>
                <th className="border-b border-slate-200 px-2.5 py-2 text-right">Guide Comm.</th>
                <th className="border-b border-slate-200 px-2.5 py-2 text-right">Daily Wages</th>
                <th className="border-b border-slate-200 px-2.5 py-2 text-right">Staff Comm.</th>
                <th className="border-b border-slate-200 px-2.5 py-2 text-right">Emergency</th>
                <th className="border-b border-slate-200 px-2.5 py-2 text-right">Petty (TC→SM)</th>
                <th className="border-b border-slate-200 px-2.5 py-2 text-right">Net Sales</th>
                <th className="border-b border-slate-200 px-2.5 py-2 text-right">Handover</th>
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
                  <td className="px-3 py-2 font-bold text-slate-900 whitespace-nowrap">{row.label}</td>
                  <td className="px-2.5 py-2 text-[11px] text-slate-500 whitespace-nowrap">{row.ruleLabel}</td>
                  <td className="px-2.5 py-2 text-center font-mono text-slate-600 tabular-nums">{row.entries}</td>
                  <td className="px-2.5 py-2 text-right font-mono text-slate-700 tabular-nums">{fmt(row.cashSale)}</td>
                  <td className="px-2.5 py-2 text-right font-mono text-slate-700 tabular-nums">{fmt(row.cardSale)}</td>
                  <td className="px-2.5 py-2 text-right font-mono text-emerald-700 tabular-nums">
                    {row.key === 'supermarket' ? fmt(row.entryFee) : '—'}
                  </td>
                  <td className="px-2.5 py-2 text-right font-mono font-bold text-slate-900 tabular-nums">
                    {fmt(row.grossTotal)}
                  </td>
                  <td className="px-2.5 py-2 text-right font-mono text-rose-700 tabular-nums">{fmt(row.guideCommission)}</td>
                  <td className="px-2.5 py-2 text-right font-mono text-rose-700 tabular-nums">
                    {row.key === 'supermarket' ? fmt(row.dailyWages) : '—'}
                  </td>
                  <td className="px-2.5 py-2 text-right font-mono text-rose-700 tabular-nums">{fmt(row.staffCommission)}</td>
                  <td className="px-2.5 py-2 text-right font-mono text-amber-700 tabular-nums">{fmt(row.emergencyFund)}</td>
                  <td className="px-2.5 py-2 text-right font-mono text-slate-800 tabular-nums">
                    {row.key === 'supermarket' ? fmt(row.pettyCashTicketToSupermarket) : '—'}
                  </td>
                  <td className="px-2.5 py-2 text-right font-mono font-bold text-emerald-700 tabular-nums">
                    {fmt(row.netCounterSales)}
                  </td>
                  <td className="px-2.5 py-2 text-right font-mono font-bold text-slate-900 tabular-nums">
                    {fmt(row.cashHandoverTotal)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Report Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
          <h3 className="text-sm sm:text-base font-bold text-slate-900">
            Counter Sales Report ({filteredRecords.length})
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1260px] text-xs border-collapse">
            <thead className="bg-slate-50 text-slate-600 uppercase tracking-wider text-[10px] font-bold">
              <tr>
                <th className="border-b border-slate-200 px-3 py-2.5 text-left">Date</th>
                <th className="border-b border-slate-200 px-3 py-2.5 text-left">Counter</th>
                <th className="border-b border-slate-200 px-2.5 py-2.5 text-right">Cash Sale</th>
                <th className="border-b border-slate-200 px-2.5 py-2.5 text-right">Card Sale</th>
                <th className="border-b border-slate-200 px-2.5 py-2.5 text-right">Entry Fee</th>
                <th className="border-b border-slate-200 px-2.5 py-2.5 text-right">Total Sale</th>
                <th className="border-b border-slate-200 px-2.5 py-2.5 text-right">Guide Comm.</th>
                <th className="border-b border-slate-200 px-2.5 py-2.5 text-right">Daily Wages</th>
                <th className="border-b border-slate-200 px-2.5 py-2.5 text-right">Staff Comm.</th>
                <th className="border-b border-slate-200 px-2.5 py-2.5 text-right">Emergency</th>
                <th className="border-b border-slate-200 px-2.5 py-2.5 text-right">Petty (TC→SM)</th>
                <th className="border-b border-slate-200 px-2.5 py-2.5 text-right">Net Sales</th>
                <th className="border-b border-slate-200 px-2.5 py-2.5 text-right">Cash in Hand</th>
                <th className="border-b border-slate-200 px-2.5 py-2.5 text-right">SM Carry Fwd</th>
                <th className="border-b border-slate-200 px-2.5 py-2.5 text-left">Notes</th>
                <th className="border-b border-slate-200 px-2.5 py-2.5 text-center w-20">Action</th>
              </tr>
            </thead>
            <tbody key={sortOrder} className="divide-y divide-slate-100">
              {filteredRecords.length === 0 ? (
                <tr>
                  <td colSpan={16} className="py-10 text-center text-slate-400 text-xs">
                    No Counter Sales records found for the selected filters.
                  </td>
                </tr>
              ) : (
                filteredRecords.map((rec) => {
                  const recCounter = getRecordCounterKey(rec);
                  const isSm = isSupermarketCounter(recCounter);
                  const cf = isSm ? smCarryMap.get(rec.id) : undefined;
                  return (
                    <tr key={rec.id} className="hover:bg-slate-50/80">
                      <td className="px-3 py-2 font-mono font-semibold text-slate-800 whitespace-nowrap tabular-nums">
                        {rec.date}
                      </td>
                      <td className="px-3 py-2 font-bold text-slate-900 whitespace-nowrap">
                        {getCounterLabel(recCounter)}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono text-slate-700 tabular-nums">
                        {fmt(rec.cashSale ?? 0)}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono text-slate-700 tabular-nums">
                        {fmt(rec.cardSale ?? 0)}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono tabular-nums text-emerald-700">
                        {isSm ? fmt(rec.entryFee ?? 0) : '—'}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono font-bold text-slate-900 tabular-nums">
                        {fmt(rec.grossTotal)}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono text-rose-700 tabular-nums">
                        {fmt(rec.guideCommission)}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono text-rose-700 tabular-nums">
                        {isSm ? fmt(rec.dailyWages ?? 0) : '—'}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono text-rose-700 tabular-nums whitespace-nowrap">
                        {rec.staffCommission > 0 ? (
                          <span>
                            {fmt(rec.staffCommission)}{' '}
                            <span className="text-[10px] text-slate-400">
                              {rec.staffCommissionRate > 0 ? `(${rec.staffCommissionRate}%)` : '(Fixed AED)'}
                            </span>
                          </span>
                        ) : (
                          <span className="text-slate-300">—</span>
                        )}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono text-amber-700 tabular-nums">
                        {fmt(rec.emergencyFund)}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono text-slate-800 tabular-nums">
                        {isSm || rec.pettyCashTicketToSupermarket > 0
                          ? fmt(rec.pettyCashTicketToSupermarket)
                          : '—'}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono font-bold text-emerald-700 tabular-nums">
                        {fmt(rec.netCounterSales)}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono font-bold text-slate-900 tabular-nums">
                        {fmt(rec.cashHandoverTotal)}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono font-bold text-emerald-700 tabular-nums">
                        {isSm && cf ? fmt(cf.closingCarryForward) : '—'}
                      </td>
                      <td className="px-2.5 py-2 text-slate-600 max-w-[160px] truncate" title={rec.notes}>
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
                    {fmt(summary.entryFee)}
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-emerald-300">
                    {fmt(summary.grossTotal)}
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
                  <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-amber-300">
                    {fmt(summary.emergencyFund)}
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-mono tabular-nums">
                    {fmt(summary.pettyCashTicketToSupermarket)}
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-emerald-300">
                    {fmt(summary.netCounterSales)}
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-mono tabular-nums">
                    {fmt(summary.cashHandoverTotal)}
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-emerald-300">
                    {fmt(latestFilteredSmCarryForward)}
                  </td>
                  <td colSpan={2} />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
};
