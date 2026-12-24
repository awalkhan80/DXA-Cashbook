import React, { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  StaffExpenseAdvanceRecord,
  StaffMember,
  Transaction,
  VatStatus,
} from '../types/accounting';
import { exportToExcel } from '../utils/accountingEngine';
import { getVisiblePartyLabel, getVisibleStaffName } from '../data/defaultAccounts';
import {
  ReportDatePreset,
  ReportFlowFilter,
  ReportRegisterFilter,
  buildTransactionsCsv,
  classifyReportFlow,
  computeComprehensiveReport,
  formatRegisterLabel,
  getReportDatePresetRange,
  triggerCsvDownload,
} from '../utils/reportingEngine';
import {
  AlertTriangle,
  ArrowDownUp,
  BarChart3,
  Building2,
  Calendar,
  Coins,
  Download,
  Edit3,
  FileSpreadsheet,
  FileText,
  Layers,
  Printer,
  ReceiptText,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Store,
  Tag,
  TrendingUp,
  Truck,
  Users,
  X,
} from 'lucide-react';

interface ComprehensiveReportViewProps {
  transactions: Transaction[];
  staffMembers?: StaffMember[];
  staffExpenseAdvances?: StaffExpenseAdvanceRecord[];
  onOpenEditModal?: (tx: Transaction) => void;
  onSelectReport?: (tabId: string) => void;
}

type ReportTab = 'category' | 'daily' | 'register_staff' | 'entries';
type SortDir = 'asc' | 'desc';

function fmtAed(amount: number): string {
  return (Number(amount) || 0).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export const ComprehensiveReportView: React.FC<ComprehensiveReportViewProps> = ({
  transactions,
  staffMembers = [],
  staffExpenseAdvances = [],
  onOpenEditModal,
  onSelectReport,
}) => {
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [activePreset, setActivePreset] = useState<ReportDatePreset>('all');
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [selectedSubCategory, setSelectedSubCategory] = useState('all');
  const [selectedRegister, setSelectedRegister] = useState<ReportRegisterFilter>('all');
  const [flowFilter, setFlowFilter] = useState<ReportFlowFilter>('all');
  const [selectedStaff, setSelectedStaff] = useState('all');
  const [selectedSupplier, setSelectedSupplier] = useState('all');
  const [vatStatusFilter, setVatStatusFilter] = useState<'all' | VatStatus>('all');
  const [txTypeFilter, setTxTypeFilter] = useState<'all' | Transaction['type']>('all');
  const [invoiceFilter, setInvoiceFilter] = useState<'all' | 'has_invoice' | 'missing_invoice'>('all');
  const [dayOfWeekFilter, setDayOfWeekFilter] = useState<'all' | '0' | '1' | '2' | '3' | '4' | '5' | '6'>('all');
  const [onlyDuplicates, setOnlyDuplicates] = useState(false);
  const [showMoreFilters, setShowMoreFilters] = useState(false);
  const [includeReversed, setIncludeReversed] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [amountQuery, setAmountQuery] = useState('');
  const [showCategoryChips, setShowCategoryChips] = useState(false);
  const [activeTab, setActiveTab] = useState<ReportTab>('category');

  const [catSort, setCatSort] = useState<{
    key: 'category' | 'count' | 'receipts' | 'payments' | 'settledBills' | 'net' | 'sharePct';
    dir: SortDir;
  }>({ key: 'sharePct', dir: 'desc' });
  const [entrySort, setEntrySort] = useState<{
    key: 'date' | 'amount' | 'category';
    dir: SortDir;
  }>({ key: 'date', dir: 'desc' });

  const safeTransactions = Array.isArray(transactions) ? transactions : [];

  const allCategories = useMemo(() => {
    const set = new Set<string>();
    safeTransactions.forEach((t) => {
      if (t?.category) set.add(t.category);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [safeTransactions]);

  const allSubCategories = useMemo(() => {
    const set = new Set<string>();
    safeTransactions.forEach((t) => {
      if (!t?.subCategory) return;
      if (selectedCategories.length > 0 && !selectedCategories.includes(t.category)) return;
      set.add(t.subCategory);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [safeTransactions, selectedCategories]);

  const allStaffNames = useMemo(() => {
    const set = new Set<string>();
    staffMembers.forEach((s) => {
      if (s?.name) set.add(s.name.trim());
    });
    safeTransactions.forEach((t) => {
      if (t?.staffName) set.add(t.staffName.trim());
    });
    return Array.from(set).filter(Boolean).sort((a, b) => a.localeCompare(b));
  }, [staffMembers, safeTransactions]);

  const allSuppliers = useMemo(() => {
    const set = new Set<string>();
    safeTransactions.forEach((t) => {
      if (t?.supplierName?.trim()) set.add(t.supplierName.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [safeTransactions]);

  const report = useMemo(
    () =>
      computeComprehensiveReport(
        safeTransactions,
        {
          startDate,
          endDate,
          selectedCategories,
          subCategory: selectedSubCategory,
          register: selectedRegister,
          flow: flowFilter,
          staffName: selectedStaff,
          supplierName: selectedSupplier,
          vatStatus: vatStatusFilter,
          txType: txTypeFilter,
          invoiceFilter,
          dayOfWeek: dayOfWeekFilter,
          onlyDuplicates,
          includeReversed,
          search: searchTerm,
          amountQuery,
        },
        staffMembers,
        staffExpenseAdvances
      ),
    [
      safeTransactions,
      startDate,
      endDate,
      selectedCategories,
      selectedSubCategory,
      selectedRegister,
      flowFilter,
      selectedStaff,
      selectedSupplier,
      vatStatusFilter,
      txTypeFilter,
      invoiceFilter,
      dayOfWeekFilter,
      onlyDuplicates,
      includeReversed,
      searchTerm,
      amountQuery,
      staffMembers,
      staffExpenseAdvances,
    ]
  );

  const sortedCategories = useMemo(() => {
    const list = report.categoryRows.slice();
    list.sort((a, b) => {
      const { key, dir } = catSort;
      const mult = dir === 'asc' ? 1 : -1;
      if (key === 'category') return a.category.localeCompare(b.category) * mult;
      return (a[key] - b[key]) * mult;
    });
    return list;
  }, [report.categoryRows, catSort]);

  const sortedEntries = useMemo(() => {
    const list = report.filteredTransactions.slice();
    list.sort((a, b) => {
      const mult = entrySort.dir === 'asc' ? 1 : -1;
      if (entrySort.key === 'amount') {
        return ((Number(a.amount) || 0) - (Number(b.amount) || 0)) * mult;
      }
      if (entrySort.key === 'category') {
        return String(a.category || '').localeCompare(String(b.category || '')) * mult;
      }
      const d = String(a.date || '').localeCompare(String(b.date || ''));
      if (d !== 0) return d * mult;
      return String(a.timestamp || '').localeCompare(String(b.timestamp || '')) * mult;
    });
    return list;
  }, [report.filteredTransactions, entrySort]);

  const maxDailyVolume = useMemo(() => {
    let max = 1;
    for (const d of report.dailyRows) {
      max = Math.max(max, d.receipts, d.payments);
    }
    return max;
  }, [report.dailyRows]);

  const maxRegisterVolume = useMemo(() => {
    let max = 1;
    for (const r of report.registerRows) {
      max = Math.max(max, r.receipts, r.payments);
    }
    return max;
  }, [report.registerRows]);

  const activeFilterCount = useMemo(() => {
    let c = 0;
    if (startDate || endDate) c += 1;
    if (selectedRegister !== 'all') c += 1;
    if (flowFilter !== 'all') c += 1;
    if (selectedCategories.length > 0) c += 1;
    if (selectedSubCategory !== 'all') c += 1;
    if (selectedStaff !== 'all') c += 1;
    if (selectedSupplier !== 'all') c += 1;
    if (vatStatusFilter !== 'all') c += 1;
    if (txTypeFilter !== 'all') c += 1;
    if (invoiceFilter !== 'all') c += 1;
    if (dayOfWeekFilter !== 'all') c += 1;
    if (onlyDuplicates) c += 1;
    if (searchTerm.trim()) c += 1;
    if (amountQuery.trim()) c += 1;
    if (includeReversed) c += 1;
    return c;
  }, [
    startDate,
    endDate,
    selectedRegister,
    flowFilter,
    selectedCategories,
    selectedSubCategory,
    selectedStaff,
    selectedSupplier,
    vatStatusFilter,
    txTypeFilter,
    invoiceFilter,
    dayOfWeekFilter,
    onlyDuplicates,
    searchTerm,
    amountQuery,
    includeReversed,
  ]);

  const toggleCatSort = (key: typeof catSort.key) => {
    setCatSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === 'desc' ? 'asc' : 'desc' }
        : { key, dir: key === 'category' ? 'asc' : 'desc' }
    );
  };

  const toggleEntrySort = (key: typeof entrySort.key) => {
    setEntrySort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === 'desc' ? 'asc' : 'desc' }
        : { key, dir: key === 'category' ? 'asc' : 'desc' }
    );
  };

  const toggleCategoryChip = (cat: string) => {
    setSelectedCategories((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]
    );
    setSelectedSubCategory('all');
  };

  const applyDatePreset = (preset: ReportDatePreset) => {
    const range = getReportDatePresetRange(preset);
    setActivePreset(preset);
    setStartDate(range.startDate);
    setEndDate(range.endDate);
  };

  const resetAllFilters = () => {
    setStartDate('');
    setEndDate('');
    setActivePreset('all');
    setSelectedCategories([]);
    setSelectedSubCategory('all');
    setSelectedRegister('all');
    setFlowFilter('all');
    setSelectedStaff('all');
    setSelectedSupplier('all');
    setVatStatusFilter('all');
    setTxTypeFilter('all');
    setInvoiceFilter('all');
    setDayOfWeekFilter('all');
    setOnlyDuplicates(false);
    setIncludeReversed(false);
    setSearchTerm('');
    setAmountQuery('');
  };

  const scopeSummaryLabel = [
    startDate || endDate ? `${startDate || 'Start'} to ${endDate || 'Present'}` : 'All dates',
    selectedRegister === 'all' ? 'All registers' : formatRegisterLabel(selectedRegister),
    selectedCategories.length > 0
      ? selectedCategories.length === 1
        ? selectedCategories[0]
        : `${selectedCategories.length} categories`
      : 'All categories',
    selectedStaff !== 'all' ? `Staff: ${selectedStaff}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const handleExportSummaryWorkbook = () => {
    const wb = XLSX.utils.book_new();
    const today = new Date().toISOString().split('T')[0];

    const summaryRows = [
      { Metric: 'Report Scope', Value: scopeSummaryLabel },
      { Metric: 'Generated On', Value: today },
      { Metric: 'Cash Receipts (AED)', Value: report.totals.receipts },
      { Metric: 'Cash & Bank Payments (AED)', Value: report.totals.payments },
      { Metric: 'Net Cash Flow (AED)', Value: report.totals.net },
      { Metric: 'Bills Settled vs Advances (No Cash Deduction) (AED)', Value: report.totals.settledBills },
      { Metric: 'Track-Only Advances (No Cash Deduction) (AED)', Value: report.totals.trackOnlyAdvances },
      { Metric: 'Posted Entries', Value: report.totals.postedCount },
      { Metric: 'Average Cash Outflow (AED)', Value: report.totals.averageOutflow },
      {
        Metric: 'Largest Outflow (AED)',
        Value: report.totals.largestOutflow
          ? `${fmtAed(report.totals.largestOutflow.amount)} (${report.totals.largestOutflow.date} - ${report.totals.largestOutflow.description})`
          : '0.00',
      },
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), 'Executive Summary');

    const catRows = report.categoryRows.map((c) => ({
      Category: c.category,
      Entries: c.count,
      'Receipts (AED)': c.receipts,
      'Payments (AED)': c.payments,
      'Bills Settled vs Advance (AED)': c.settledBills,
      'Net Cash Impact (AED)': c.net,
      'Volume Share (%)': c.sharePct,
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(catRows), 'Category Summary');

    const dayRows = report.dailyRows.map((d) => ({
      Date: d.date,
      Entries: d.count,
      'Receipts (AED)': d.receipts,
      'Payments (AED)': d.payments,
      'Bills Settled (AED)': d.settledBills,
      'Daily Net (AED)': d.dailyNet,
      'Running Balance (AED)': d.runningBalance,
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(dayRows), 'Date-Wise Summary');

    const regRows = report.registerRows.map((r) => ({
      Register: r.label,
      Entries: r.count,
      'Receipts (AED)': r.receipts,
      'Payments (AED)': r.payments,
      'Bills Settled (AED)': r.settledBills,
      'Net Cash Flow (AED)': r.net,
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(regRows), 'Register Summary');

    const detailRows = report.filteredTransactions.map((t) => {
      const kind = classifyReportFlow(t);
      const amt = Number(t.amount) || 0;
      return {
        Date: t.date,
        Register: formatRegisterLabel(t.register),
        Type: t.type,
        Category: t.category,
        'Sub-Category': t.subCategory || '',
        'Staff / Payee': getVisiblePartyLabel(t),
        Description: t.description,
        'Receipt (AED)': kind === 'receipt' ? amt : 0,
        'Payment (AED)': kind === 'payment' ? amt : 0,
        'Settled Bill (AED)': kind === 'bill_against_advance' ? amt : 0,
        Status: t.status,
      };
    });
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(detailRows), 'Filtered Entries');

    if (report.advanceLedger.staffSummaries.length > 0) {
      const staffRows = report.advanceLedger.staffSummaries.map((s) => ({
        Employee: s.staffName,
        'Advances Issued (AED)': s.advanceGiven,
        'Bills Deducted (AED)': s.billsSubmitted,
        'Cash Returned (AED)': s.cashReturned,
        'Open Balance (AED)': s.remainingBalance,
        'Last Activity': s.lastActivityDate,
      }));
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(staffRows), 'Staff Advances');
    }

    XLSX.writeFile(wb, `Comprehensive_Financial_Report_${today}.xlsx`);
  };

  const handleExportCsv = () => {
    const today = new Date().toISOString().split('T')[0];
    triggerCsvDownload(
      buildTransactionsCsv(report.filteredTransactions),
      `Financial_Report_${today}.csv`
    );
  };

  const handleExportFormattedLedger = () => {
    void exportToExcel(report.filteredTransactions);
  };

  const visibleDailyChartRows = report.dailyRows.slice(-14);

  return (
    <div className="space-y-5 print:space-y-4">
      {onSelectReport && (
        <div className="bg-white rounded-2xl border border-slate-200 p-2 overflow-x-auto print:hidden">
          <div className="flex items-center gap-1 min-w-max">
            {[
              { id: 'comprehensive_report', label: 'Comprehensive', icon: BarChart3 },
              { id: 'combined_expenses', label: 'Combined Expenses', icon: ReceiptText },
              { id: 'report_pnl', label: 'Profit & Loss', icon: TrendingUp },
              { id: 'report_counter_sales', label: 'Counter Sales', icon: Store },
              { id: 'report_payroll_advances', label: 'Payroll & Advances', icon: Users },
              { id: 'report_vat', label: 'VAT & Tax', icon: Coins },
              { id: 'report_suppliers', label: 'Suppliers', icon: Truck },
              { id: 'report_exceptions', label: 'Audit Exceptions', icon: AlertTriangle },
            ].map((link) => {
              const Icon = link.icon;
              const active = link.id === 'comprehensive_report';
              return (
                <button
                  key={link.id}
                  type="button"
                  onClick={() => onSelectReport(link.id)}
                  className={`px-3 py-2 rounded-xl text-xs font-semibold transition flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {link.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Print-Only Report Banner */}
      <div className="hidden print:block border-b border-slate-300 pb-3 mb-4">
        <h1 className="text-xl font-bold text-slate-900">
          Desert Extreme Adventure — Comprehensive Financial Report
        </h1>
        <p className="text-xs text-slate-600 mt-1">
          {scopeSummaryLabel} · Printed {new Date().toISOString().split('T')[0]}
        </p>
      </div>

      {/* Header */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4 print:hidden">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <BarChart3 className="w-5 h-5 text-slate-700 shrink-0" />
            <h2 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">
              Comprehensive Financial Report
            </h2>
          </div>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            {scopeSummaryLabel}
            {activeFilterCount > 0 ? ` · ${activeFilterCount} active filter${activeFilterCount === 1 ? '' : 's'}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition whitespace-nowrap shrink-0"
          >
            <Printer className="w-3.5 h-3.5" />
            Print
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition whitespace-nowrap shrink-0"
          >
            <FileText className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={handleExportFormattedLedger}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Cashbook Excel
          </button>
          <button
            type="button"
            onClick={handleExportSummaryWorkbook}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5 text-emerald-400" />
            Full Excel Workbook
          </button>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-4 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-xl">
            {(
              [
                ['all', 'All Dates'],
                ['today', 'Today'],
                ['last_7_days', 'Last 7 Days'],
                ['this_month', 'This Month'],
                ['last_month', 'Last Month'],
              ] as const
            ).map(([preset, label]) => (
              <button
                key={preset}
                type="button"
                onClick={() => applyDatePreset(preset)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition whitespace-nowrap shrink-0 ${
                  activePreset === preset
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer whitespace-nowrap">
              <input
                type="checkbox"
                checked={includeReversed}
                onChange={(e) => setIncludeReversed(e.target.checked)}
                className="rounded border-slate-300 text-slate-900"
              />
              <span>Include reversed</span>
            </label>
            <button
              type="button"
              onClick={() => setShowMoreFilters((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition whitespace-nowrap shrink-0 ${
                showMoreFilters ||
                selectedSupplier !== 'all' ||
                vatStatusFilter !== 'all' ||
                txTypeFilter !== 'all' ||
                invoiceFilter !== 'all' ||
                dayOfWeekFilter !== 'all' ||
                onlyDuplicates
                  ? 'bg-indigo-600 text-white border-indigo-600'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              More Filters
            </button>
            <button
              type="button"
              onClick={() => setShowCategoryChips((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition whitespace-nowrap shrink-0 ${
                showCategoryChips || selectedCategories.length > 0
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <Tag className="w-3.5 h-3.5" />
              Categories{selectedCategories.length > 0 ? ` (${selectedCategories.length})` : ''}
            </button>
            {activeFilterCount > 0 && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 transition whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-8 gap-3">
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">From date</label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => {
                setStartDate(e.target.value);
                setActivePreset('all');
              }}
              className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs font-medium text-slate-800 tabular-nums focus:outline-none focus:border-slate-500"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">To date</label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => {
                setEndDate(e.target.value);
                setActivePreset('all');
              }}
              className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs font-medium text-slate-800 tabular-nums focus:outline-none focus:border-slate-500"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Register</label>
            <select
              value={selectedRegister}
              onChange={(e) => setSelectedRegister(e.target.value as ReportRegisterFilter)}
              className="w-full px-2.5 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs font-medium text-slate-800 focus:outline-none focus:border-slate-500"
            >
              <option value="all">All registers</option>
              <option value="ticket_counter">Ticket Counter</option>
              <option value="supermarket">Supermarket</option>
              <option value="bank_payment">Bank Payments</option>
              <option value="general">Owner / General</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Flow type</label>
            <select
              value={flowFilter}
              onChange={(e) => setFlowFilter(e.target.value as ReportFlowFilter)}
              className="w-full px-2.5 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs font-medium text-slate-800 focus:outline-none focus:border-slate-500"
            >
              <option value="all">All flows</option>
              <option value="receipts">Receipts / Inflows</option>
              <option value="payments">Payments / Outflows</option>
              <option value="transfers">Transfers</option>
              <option value="adjustments">Opening / Shortage / Surplus</option>
              <option value="advances">Staff Advances Issued</option>
              <option value="settled_bills">Bills Settled vs Advance</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Category</label>
            <select
              value={
                selectedCategories.length === 0
                  ? 'all'
                  : selectedCategories.length === 1
                    ? selectedCategories[0]
                    : 'multi'
              }
              onChange={(e) => {
                const v = e.target.value;
                if (v === 'all') setSelectedCategories([]);
                else if (v !== 'multi') setSelectedCategories([v]);
                setSelectedSubCategory('all');
              }}
              className="w-full px-2.5 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs font-medium text-slate-800 focus:outline-none focus:border-slate-500"
            >
              <option value="all">All categories ({allCategories.length})</option>
              {selectedCategories.length > 1 && (
                <option value="multi">{selectedCategories.length} selected</option>
              )}
              {allCategories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Sub-category</label>
            <select
              value={selectedSubCategory}
              onChange={(e) => setSelectedSubCategory(e.target.value)}
              className="w-full px-2.5 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs font-medium text-slate-800 focus:outline-none focus:border-slate-500"
            >
              <option value="all">All sub-categories</option>
              {allSubCategories.map((sub) => (
                <option key={sub} value={sub}>
                  {sub}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Staff / Employee</label>
            <select
              value={selectedStaff}
              onChange={(e) => setSelectedStaff(e.target.value)}
              className="w-full px-2.5 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs font-medium text-slate-800 focus:outline-none focus:border-slate-500"
            >
              <option value="all">All staff</option>
              {allStaffNames.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Amount (AED)</label>
            <div className="relative">
              <input
                type="text"
                inputMode="decimal"
                placeholder="2200 or 100-500"
                title="Exact (2200), range (100-500), or comparison (>500, <=200)"
                value={amountQuery}
                onChange={(e) => setAmountQuery(e.target.value)}
                className="w-full pl-3 pr-7 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs font-medium text-slate-800 tabular-nums focus:outline-none focus:border-slate-500"
              />
              {amountQuery && (
                <button
                  type="button"
                  onClick={() => setAmountQuery('')}
                  aria-label="Clear amount filter"
                  className="absolute right-2 top-2 text-slate-400 hover:text-slate-700"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Full-width Search Row */}
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            placeholder="Search description, category, sub-category, staff, supplier, invoice #, or amount..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-9 pr-8 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs sm:text-sm text-slate-800 focus:outline-none focus:border-slate-500"
          />
          {searchTerm && (
            <button
              type="button"
              onClick={() => setSearchTerm('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-700"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Expandable More Filters */}
        {showMoreFilters && (
          <div className="pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">Supplier / Payee</label>
              <select
                value={selectedSupplier}
                onChange={(e) => setSelectedSupplier(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs font-medium text-slate-800"
              >
                <option value="all">All suppliers ({allSuppliers.length})</option>
                {allSuppliers.map((sup) => (
                  <option key={sup} value={sup}>
                    {sup}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">VAT status</label>
              <select
                value={vatStatusFilter}
                onChange={(e) => setVatStatusFilter(e.target.value as 'all' | VatStatus)}
                className="w-full px-2.5 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs font-medium text-slate-800"
              >
                <option value="all">All VAT statuses</option>
                <option value="included">VAT Included</option>
                <option value="excluded">VAT Excluded</option>
                <option value="no_vat">No VAT</option>
                <option value="unknown">Unknown</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">Transaction type</label>
              <select
                value={txTypeFilter}
                onChange={(e) => setTxTypeFilter(e.target.value as 'all' | Transaction['type'])}
                className="w-full px-2.5 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs font-medium text-slate-800"
              >
                <option value="all">All types</option>
                <option value="receipt">Receipt</option>
                <option value="counter_collection">Counter Collection</option>
                <option value="expense">Expense</option>
                <option value="transfer">Transfer</option>
                <option value="bank_withdrawal">Bank Withdrawal</option>
                <option value="opening_balance">Opening Balance</option>
                <option value="shortage">Shortage</option>
                <option value="surplus">Surplus</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">Invoice #</label>
              <select
                value={invoiceFilter}
                onChange={(e) => setInvoiceFilter(e.target.value as typeof invoiceFilter)}
                className="w-full px-2.5 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs font-medium text-slate-800"
              >
                <option value="all">Any invoice status</option>
                <option value="has_invoice">Has Invoice #</option>
                <option value="missing_invoice">Missing Invoice #</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">Day of week</label>
              <select
                value={dayOfWeekFilter}
                onChange={(e) => setDayOfWeekFilter(e.target.value as typeof dayOfWeekFilter)}
                className="w-full px-2.5 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs font-medium text-slate-800"
              >
                <option value="all">All days</option>
                <option value="1">Monday</option>
                <option value="2">Tuesday</option>
                <option value="3">Wednesday</option>
                <option value="4">Thursday</option>
                <option value="5">Friday</option>
                <option value="6">Saturday</option>
                <option value="0">Sunday</option>
              </select>
            </div>

            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 py-2 cursor-pointer whitespace-nowrap">
              <input
                type="checkbox"
                checked={onlyDuplicates}
                onChange={(e) => setOnlyDuplicates(e.target.checked)}
                className="rounded border-slate-300 text-slate-900"
              />
              Duplicates only
            </label>
          </div>
        )}

        {/* Multi-Category Selector (Expanded on Demand) */}
        {showCategoryChips && (
          <div className="pt-3 border-t border-slate-100 space-y-2">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Select multiple categories to compare together:</span>
              {selectedCategories.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedCategories([])}
                  className="text-rose-700 hover:underline font-medium"
                >
                  Clear selection
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto">
              {allCategories.map((cat) => {
                const active = selectedCategories.includes(cat);
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => toggleCategoryChip(cat)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition ${
                      active
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500">Cash receipts</div>
          <div className="text-xl sm:text-2xl font-bold text-emerald-700 mt-1.5 tabular-nums font-mono">
            AED {fmtAed(report.totals.receipts)}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            Inflows across selected scope
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500">Cash &amp; bank payments</div>
          <div className="text-xl sm:text-2xl font-bold text-rose-700 mt-1.5 tabular-nums font-mono">
            AED {fmtAed(report.totals.payments)}
          </div>
          <div className="text-xs text-slate-500 mt-1 tabular-nums">
            Avg AED {fmtAed(report.totals.averageOutflow)} per outflow
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500">Net cash flow</div>
          <div
            className={`text-xl sm:text-2xl font-bold mt-1.5 tabular-nums font-mono ${
              report.totals.net < 0 ? 'text-rose-700' : 'text-slate-900'
            }`}
          >
            AED {fmtAed(report.totals.net)}
          </div>
          <div className="text-xs text-slate-500 mt-1 tabular-nums">
            {report.totals.postedCount} posted · {report.dailyRows.length} days
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500">Settled bills (non-cash)</div>
          <div className="text-xl sm:text-2xl font-bold text-slate-900 mt-1.5 tabular-nums font-mono">
            AED {fmtAed(report.totals.settledBills)}
          </div>
          <div className="text-xs text-slate-500 mt-1 tabular-nums">
            {report.totals.trackOnlyAdvances > 0
              ? `Track-only advances: AED ${fmtAed(report.totals.trackOnlyAdvances)}`
              : 'Excluded from cash deductions'}
          </div>
        </div>
      </div>

      {/* Visual Cash Flow & Register Overview */}
      {report.filteredTransactions.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 print:hidden">
          <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Daily Cash In vs Cash Out
                </h3>
                <p className="text-xs text-slate-500">
                  Showing last {visibleDailyChartRows.length} active day{visibleDailyChartRows.length === 1 ? '' : 's'} · click a day to inspect entries
                </p>
              </div>
              <div className="flex items-center gap-4 text-xs text-slate-600">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-emerald-600" />
                  Receipts
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-rose-500" />
                  Payments
                </span>
              </div>
            </div>

            <div className="h-44 flex items-end gap-2 overflow-x-auto pb-1">
              {visibleDailyChartRows.map((d) => {
                const inH = Math.max((d.receipts / maxDailyVolume) * 100, d.receipts > 0 ? 4 : 0);
                const outH = Math.max((d.payments / maxDailyVolume) * 100, d.payments > 0 ? 4 : 0);
                return (
                  <button
                    key={d.date}
                    type="button"
                    onClick={() => {
                      setStartDate(d.date);
                      setEndDate(d.date);
                      setActivePreset('all');
                      setActiveTab('entries');
                    }}
                    title={`${d.date}\nReceipts: AED ${fmtAed(d.receipts)}\nPayments: AED ${fmtAed(d.payments)}\nNet: AED ${fmtAed(d.dailyNet)}`}
                    className="flex-1 min-w-[38px] h-full flex flex-col justify-end items-center group"
                  >
                    <div className="w-full flex-1 flex items-end justify-center gap-1 border-b border-slate-100 pb-1">
                      <div
                        className="w-2.5 sm:w-3 rounded-t bg-emerald-600 group-hover:bg-emerald-500 transition-colors"
                        style={{ height: `${inH}%` }}
                      />
                      <div
                        className="w-2.5 sm:w-3 rounded-t bg-rose-500 group-hover:bg-rose-400 transition-colors"
                        style={{ height: `${outH}%` }}
                      />
                    </div>
                    <span className="mt-1.5 text-[10px] font-mono text-slate-500 group-hover:text-slate-900 whitespace-nowrap">
                      {d.date.slice(5)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-col justify-between">
            <div>
              <h3 className="text-sm font-bold text-slate-900">By Register</h3>
              <p className="text-xs text-slate-500 mb-4">Click any register to filter the report</p>
              <div className="space-y-3">
                {report.registerRows.map((reg) => {
                  const pctOut = Math.min((reg.payments / maxRegisterVolume) * 100, 100);
                  const pctIn = Math.min((reg.receipts / maxRegisterVolume) * 100, 100);
                  const isActive = selectedRegister === reg.register;
                  return (
                    <button
                      key={reg.register}
                      type="button"
                      onClick={() =>
                        setSelectedRegister((prev) =>
                          prev === reg.register ? 'all' : reg.register
                        )
                      }
                      className={`w-full text-left py-2 px-2.5 rounded-xl transition ${
                        isActive ? 'bg-slate-100' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between text-xs gap-2">
                        <span className="font-semibold text-slate-800">{reg.label}</span>
                        <span
                          className={`font-mono font-bold tabular-nums ${
                            reg.net < 0 ? 'text-rose-700' : 'text-slate-900'
                          }`}
                        >
                          AED {fmtAed(reg.net)}
                        </span>
                      </div>
                      <div className="mt-1.5 space-y-1">
                        <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className="h-full bg-emerald-600 rounded-full"
                            style={{ width: `${pctIn}%` }}
                          />
                        </div>
                        <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className="h-full bg-rose-500 rounded-full"
                            style={{ width: `${pctOut}%` }}
                          />
                        </div>
                      </div>
                      <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                        {reg.count} entries · In {fmtAed(reg.receipts)} · Out {fmtAed(reg.payments)}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Sub-view Switcher */}
      <div className="flex bg-white p-1 rounded-2xl border border-slate-200 gap-1 overflow-x-auto print:hidden">
        {(
          [
            ['category', `Category-Wise (${report.categoryRows.length})`, Tag],
            ['daily', `Date-Wise (${report.dailyRows.length})`, Calendar],
            ['register_staff', 'Register & Staff', Building2],
            ['entries', `Detailed Ledger (${report.filteredTransactions.length})`, Layers],
          ] as const
        ).map(([tabId, label, Icon]) => (
          <button
            key={tabId}
            type="button"
            onClick={() => setActiveTab(tabId)}
            className={`flex-1 min-w-[145px] py-2 px-3 rounded-xl text-xs sm:text-sm font-semibold transition flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 ${
              activeTab === tabId
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <Icon className="w-4 h-4 shrink-0" />
            {label}
          </button>
        ))}
      </div>

      {/* Tab 1: Category-Wise */}
      {activeTab === 'category' && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm sm:text-base font-bold text-slate-900">
                Category-Wise Summary
              </h3>
              <p className="text-xs text-slate-500">
                Click any category row to inspect its transactions · click headers to sort
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-100 text-slate-600 font-semibold text-xs">
                  <th className="py-3 px-4">
                    <button
                      type="button"
                      onClick={() => toggleCatSort('category')}
                      className="inline-flex items-center gap-1 hover:text-slate-900"
                    >
                      Category <ArrowDownUp className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-3 px-4 text-center">
                    <button
                      type="button"
                      onClick={() => toggleCatSort('count')}
                      className="inline-flex items-center gap-1 hover:text-slate-900"
                    >
                      Entries <ArrowDownUp className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-3 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => toggleCatSort('receipts')}
                      className="inline-flex items-center gap-1 hover:text-slate-900"
                    >
                      Receipts (AED) <ArrowDownUp className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-3 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => toggleCatSort('payments')}
                      className="inline-flex items-center gap-1 hover:text-slate-900"
                    >
                      Payments (AED) <ArrowDownUp className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-3 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => toggleCatSort('settledBills')}
                      className="inline-flex items-center gap-1 hover:text-slate-900"
                    >
                      Settled Bills <ArrowDownUp className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-3 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => toggleCatSort('net')}
                      className="inline-flex items-center gap-1 hover:text-slate-900"
                    >
                      Net Cash (AED) <ArrowDownUp className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-3 px-4 text-right w-32">
                    <button
                      type="button"
                      onClick={() => toggleCatSort('sharePct')}
                      className="inline-flex items-center gap-1 hover:text-slate-900"
                    >
                      Share <ArrowDownUp className="w-3 h-3" />
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sortedCategories.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-slate-500">
                      <div>No entries match the current filters.</div>
                      {activeFilterCount > 0 && (
                        <button
                          type="button"
                          onClick={resetAllFilters}
                          className="mt-2 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold"
                        >
                          Clear Filters
                        </button>
                      )}
                    </td>
                  </tr>
                ) : (
                  sortedCategories.map((row) => (
                    <tr
                      key={row.category}
                      onClick={() => {
                        setSelectedCategories([row.category]);
                        setActiveTab('entries');
                      }}
                      className="hover:bg-slate-50 cursor-pointer transition-colors"
                    >
                      <td className="py-3 px-4 font-semibold text-slate-900">{row.category}</td>
                      <td className="py-3 px-4 text-center text-slate-600 tabular-nums font-mono">
                        {row.count}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700 font-medium">
                        {row.receipts > 0 ? fmtAed(row.receipts) : '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-rose-700 font-medium">
                        {row.payments > 0 ? fmtAed(row.payments) : '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600">
                        {row.settledBills > 0 ? fmtAed(row.settledBills) : '—'}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-mono tabular-nums font-bold ${
                          row.net < 0 ? 'text-rose-700' : 'text-slate-900'
                        }`}
                      >
                        {fmtAed(row.net)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <div className="hidden sm:block w-14 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-slate-700 rounded-full"
                              style={{ width: `${Math.min(row.sharePct, 100)}%` }}
                            />
                          </div>
                          <span className="text-xs font-mono tabular-nums text-slate-600 w-9">
                            {row.sharePct}%
                          </span>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {sortedCategories.length > 0 && (
                <tfoot>
                  <tr className="bg-slate-50 border-t border-slate-200 font-bold text-slate-900">
                    <td className="py-3 px-4">Total ({sortedCategories.length} categories)</td>
                    <td className="py-3 px-4 text-center font-mono tabular-nums">
                      {report.filteredTransactions.length}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700">
                      {fmtAed(report.totals.receipts)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-rose-700">
                      {fmtAed(report.totals.payments)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                      {fmtAed(report.totals.settledBills)}
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-mono tabular-nums ${
                        report.totals.net < 0 ? 'text-rose-700' : 'text-slate-900'
                      }`}
                    >
                      {fmtAed(report.totals.net)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">100%</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      )}

      {/* Tab 2: Date-Wise */}
      {activeTab === 'daily' && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100">
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              Date-Wise Daily Cash Movement &amp; Running Balance
            </h3>
            <p className="text-xs text-slate-500">
              Click any date row to view all transactions for that day
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-100 text-slate-600 font-semibold text-xs">
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4 text-center">Entries</th>
                  <th className="py-3 px-4 text-right">Receipts (AED)</th>
                  <th className="py-3 px-4 text-right">Payments (AED)</th>
                  <th className="py-3 px-4 text-right">Settled Bills</th>
                  <th className="py-3 px-4 text-right">Daily Net (AED)</th>
                  <th className="py-3 px-4 text-right">Running Balance (AED)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {report.dailyRows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-slate-500">
                      No entries match the selected date range.
                    </td>
                  </tr>
                ) : (
                  report.dailyRows.map((day) => (
                    <tr
                      key={day.date}
                      onClick={() => {
                        setStartDate(day.date);
                        setEndDate(day.date);
                        setActivePreset('all');
                        setActiveTab('entries');
                      }}
                      className="hover:bg-slate-50 cursor-pointer transition-colors"
                    >
                      <td className="py-3 px-4 font-mono font-semibold text-slate-900 whitespace-nowrap">
                        {day.date}
                      </td>
                      <td className="py-3 px-4 text-center font-mono tabular-nums text-slate-600">
                        {day.count}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700 font-medium">
                        {day.receipts > 0 ? fmtAed(day.receipts) : '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-rose-700 font-medium">
                        {day.payments > 0 ? fmtAed(day.payments) : '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600">
                        {day.settledBills > 0 ? fmtAed(day.settledBills) : '—'}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-mono tabular-nums font-semibold ${
                          day.dailyNet < 0 ? 'text-rose-700' : 'text-emerald-700'
                        }`}
                      >
                        {day.dailyNet >= 0 ? '+' : ''}
                        {fmtAed(day.dailyNet)}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-mono tabular-nums font-bold ${
                          day.runningBalance < 0 ? 'text-rose-700' : 'text-slate-900'
                        }`}
                      >
                        AED {fmtAed(day.runningBalance)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {report.dailyRows.length > 0 && (
                <tfoot>
                  <tr className="bg-slate-50 border-t border-slate-200 font-bold text-slate-900">
                    <td className="py-3 px-4">Total ({report.dailyRows.length} days)</td>
                    <td className="py-3 px-4 text-center font-mono tabular-nums">
                      {report.filteredTransactions.length}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700">
                      {fmtAed(report.totals.receipts)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-rose-700">
                      {fmtAed(report.totals.payments)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                      {fmtAed(report.totals.settledBills)}
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-mono tabular-nums ${
                        report.totals.net < 0 ? 'text-rose-700' : 'text-emerald-700'
                      }`}
                    >
                      {report.totals.net >= 0 ? '+' : ''}
                      {fmtAed(report.totals.net)}
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-mono tabular-nums ${
                        report.totals.net < 0 ? 'text-rose-700' : 'text-slate-900'
                      }`}
                    >
                      AED {fmtAed(report.totals.net)}
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      )}

      {/* Tab 3: Register & Staff */}
      {activeTab === 'register_staff' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100">
              <h3 className="text-sm sm:text-base font-bold text-slate-900">
                Register-by-Register Summary
              </h3>
              <p className="text-xs text-slate-500">
                Breakdown of receipts, direct cash/bank payments, and non-cash settled bills
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-100 text-slate-600 font-semibold text-xs">
                    <th className="py-3 px-4">Register</th>
                    <th className="py-3 px-4 text-center">Entries</th>
                    <th className="py-3 px-4 text-right">Receipts (AED)</th>
                    <th className="py-3 px-4 text-right">Payments (AED)</th>
                    <th className="py-3 px-4 text-right">Settled Bills</th>
                    <th className="py-3 px-4 text-right">Net Cash (AED)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {report.registerRows.map((reg) => (
                    <tr key={reg.register} className="hover:bg-slate-50">
                      <td className="py-3 px-4 font-semibold text-slate-900">{reg.label}</td>
                      <td className="py-3 px-4 text-center font-mono tabular-nums text-slate-600">
                        {reg.count}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700">
                        {fmtAed(reg.receipts)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-rose-700">
                        {fmtAed(reg.payments)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600">
                        {fmtAed(reg.settledBills)}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-mono tabular-nums font-bold ${
                          reg.net < 0 ? 'text-rose-700' : 'text-slate-900'
                        }`}
                      >
                        AED {fmtAed(reg.net)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm sm:text-base font-bold text-slate-900">
                  Office Expense Advance Balance by Employee
                </h3>
                <p className="text-xs text-slate-500">
                  Operational expense advances across all registers · separate from Payroll salary advances
                </p>
              </div>
              <span className="text-xs font-mono font-semibold text-slate-700 tabular-nums">
                Total open: AED {fmtAed(report.advanceLedger.totals.totalRemainingWithStaff)}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-100 text-slate-600 font-semibold text-xs">
                    <th className="py-3 px-4">Employee</th>
                    <th className="py-3 px-4 text-right">Advance Paid</th>
                    <th className="py-3 px-4 text-right">Bills Deducted</th>
                    <th className="py-3 px-4 text-right">Cash Returned</th>
                    <th className="py-3 px-4 text-right">Remaining Balance</th>
                    <th className="py-3 px-4 text-right">Last Activity</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {report.advanceLedger.staffSummaries.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-slate-500 text-xs">
                        No operational office expense advances recorded yet.
                      </td>
                    </tr>
                  ) : (
                    report.advanceLedger.staffSummaries.map((s) => (
                      <tr key={s.staffName} className="hover:bg-slate-50">
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900">{s.staffName}</div>
                          <div className="text-[11px] text-slate-500">
                            {s.advanceCount} advance{s.advanceCount === 1 ? '' : 's'} · {s.billCount} bill{s.billCount === 1 ? '' : 's'}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-800">
                          AED {fmtAed(s.advanceGiven)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                          −AED {fmtAed(s.billsSubmitted)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700">
                          −AED {fmtAed(s.cashReturned)}
                        </td>
                        <td
                          className={`py-3 px-4 text-right font-mono tabular-nums font-bold ${
                            s.remainingBalance > 0.005
                              ? 'text-amber-700'
                              : s.remainingBalance < -0.005
                                ? 'text-rose-700'
                                : 'text-emerald-700'
                          }`}
                        >
                          AED {fmtAed(s.remainingBalance)}
                          {s.remainingBalance < -0.005 ? ' (Due)' : ''}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs text-slate-500 whitespace-nowrap">
                          {s.lastActivityDate || '—'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Tab 4: Detailed Ledger */}
      {activeTab === 'entries' && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              Detailed Ledger ({sortedEntries.length} entries)
            </h3>
            <span className="text-xs text-slate-500 tabular-nums">
              {report.totals.largestOutflow
                ? `Largest outflow: AED ${fmtAed(report.totals.largestOutflow.amount)} on ${report.totals.largestOutflow.date}`
                : 'No outflows in current filter'}
            </span>
          </div>

          <div className="md:hidden divide-y divide-slate-100">
            {sortedEntries.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No entries match your filters.
              </div>
            ) : (
              sortedEntries.map((tx) => {
                const kind = classifyReportFlow(tx);
                const amt = Number(tx.amount) || 0;
                return (
                  <div key={tx.id} className="p-4 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs text-slate-500">
                        {tx.date} · {formatRegisterLabel(tx.register)}
                      </span>
                      <span
                        className={`font-mono font-bold text-sm tabular-nums ${
                          kind === 'receipt'
                            ? 'text-emerald-700'
                            : kind === 'payment'
                              ? 'text-rose-700'
                              : 'text-slate-600'
                        }`}
                      >
                        {kind === 'receipt' ? '+' : kind === 'payment' ? '−' : ''}AED {fmtAed(amt)}
                      </span>
                    </div>
                    <div className="font-semibold text-sm text-slate-900 break-words">
                      {tx.description}
                    </div>
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                      <span>
                        {tx.category}
                        {tx.subCategory ? ` · ${tx.subCategory}` : ''}
                        {(() => {
                          const vs = getVisibleStaffName(tx);
                          return vs ? ` · ${vs}` : '';
                        })()}
                      </span>
                      {onOpenEditModal && (
                        <button
                          type="button"
                          onClick={() => onOpenEditModal(tx)}
                          className="text-slate-700 hover:text-slate-900 font-semibold whitespace-nowrap"
                        >
                          Edit
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-100 text-slate-600 font-semibold text-xs">
                  <th className="py-3 px-4">
                    <button
                      type="button"
                      onClick={() => toggleEntrySort('date')}
                      className="inline-flex items-center gap-1 hover:text-slate-900"
                    >
                      Date <ArrowDownUp className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-3 px-4">Register</th>
                  <th className="py-3 px-4">
                    <button
                      type="button"
                      onClick={() => toggleEntrySort('category')}
                      className="inline-flex items-center gap-1 hover:text-slate-900"
                    >
                      Category <ArrowDownUp className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-3 px-4">Description</th>
                  <th className="py-3 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => toggleEntrySort('amount')}
                      className="inline-flex items-center gap-1 hover:text-slate-900"
                    >
                      Receipt (AED) <ArrowDownUp className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-3 px-4 text-right">Payment (AED)</th>
                  <th className="py-3 px-4 text-right">Non-Cash Note</th>
                  {onOpenEditModal && <th className="py-3 px-4 text-center print:hidden">Edit</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sortedEntries.length === 0 ? (
                  <tr>
                    <td colSpan={onOpenEditModal ? 8 : 7} className="py-12 text-center text-slate-500">
                      No entries match your filters.
                    </td>
                  </tr>
                ) : (
                  sortedEntries.map((tx) => {
                    const kind = classifyReportFlow(tx);
                    const amt = Number(tx.amount) || 0;
                    const isReversed = tx.status === 'reversed';
                    return (
                      <tr
                        key={tx.id}
                        className={`hover:bg-slate-50 ${isReversed ? 'opacity-55 line-through' : ''}`}
                      >
                        <td className="py-3 px-4 font-mono text-xs text-slate-600 whitespace-nowrap">
                          {tx.date}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                          {formatRegisterLabel(tx.register)}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-800">{tx.category}</div>
                          {tx.subCategory && (
                            <div className="text-[11px] text-slate-500">{tx.subCategory}</div>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <div className="text-slate-900 font-medium">{tx.description}</div>
                          {(() => {
                            const party = getVisiblePartyLabel(tx);
                            return party ? (
                              <div className="text-[11px] text-slate-500">{party}</div>
                            ) : null;
                          })()}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700 font-semibold whitespace-nowrap">
                          {kind === 'receipt' ? fmtAed(amt) : '—'}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-rose-700 font-semibold whitespace-nowrap">
                          {kind === 'payment' ? fmtAed(amt) : '—'}
                        </td>
                        <td className="py-3 px-4 text-right text-xs text-slate-500 whitespace-nowrap font-mono tabular-nums">
                          {kind === 'bill_against_advance'
                            ? `Bill ${fmtAed(amt)}`
                            : kind === 'track_only_advance'
                              ? `Track ${fmtAed(amt)}`
                              : isReversed
                                ? 'Reversed'
                                : '—'}
                        </td>
                        {onOpenEditModal && (
                          <td className="py-3 px-4 text-center print:hidden">
                            <button
                              type="button"
                              onClick={() => onOpenEditModal(tx)}
                              title="Edit entry"
                              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
