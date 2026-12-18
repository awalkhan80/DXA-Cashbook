import React, { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { Transaction } from '../types/accounting';
import { exportToExcel, matchesAmountQuery } from '../utils/accountingEngine';
import {
  BarChart3,
  Calendar,
  Download,
  FileSpreadsheet,
  Filter,
  Layers,
  RotateCcw,
  Search,
  Tag,
} from 'lucide-react';

interface ComprehensiveReportViewProps {
  transactions: Transaction[];
}

function isReceiptFlow(tx: Transaction): boolean {
  return (
    tx.type === 'opening_balance' ||
    tx.type === 'bank_withdrawal' ||
    tx.type === 'receipt' ||
    tx.type === 'counter_collection' ||
    tx.type === 'surplus' ||
    (tx.type === 'transfer' && tx.register === 'supermarket')
  );
}

export const ComprehensiveReportView: React.FC<ComprehensiveReportViewProps> = ({
  transactions,
}) => {
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [selectedRegister, setSelectedRegister] = useState<'all' | 'ticket_counter' | 'supermarket' | 'bank_payment'>('all');
  const [flowFilter, setFlowFilter] = useState<'all' | 'receipts' | 'payments' | 'transfers' | 'adjustments'>('all');
  const [includeReversed, setIncludeReversed] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [amountQuery, setAmountQuery] = useState('');
  const [activeSubView, setActiveSubView] = useState<'category' | 'daily' | 'entries'>('category');

  const safeTransactions = Array.isArray(transactions) ? transactions : [];

  const allCategories = useMemo(() => {
    const set = new Set<string>();
    safeTransactions.forEach((t) => {
      if (t?.category) set.add(t.category);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [safeTransactions]);

  const filteredTransactions = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return safeTransactions
      .filter((t) => {
        if (!t) return false;
        if (!includeReversed && t.status !== 'posted') return false;
        if (selectedRegister !== 'all' && t.register !== selectedRegister) return false;
        if (startDate && t.date < startDate) return false;
        if (endDate && t.date > endDate) return false;
        if (selectedCategories.length > 0 && !selectedCategories.includes(t.category)) {
          return false;
        }
        if (flowFilter === 'receipts' && !isReceiptFlow(t)) return false;
        if (flowFilter === 'payments' && isReceiptFlow(t)) return false;
        if (flowFilter === 'transfers' && t.type !== 'transfer') return false;
        if (
          flowFilter === 'adjustments' &&
          t.type !== 'shortage' &&
          t.type !== 'surplus' &&
          t.type !== 'opening_balance'
        ) {
          return false;
        }
        if (amountQuery.trim() && !matchesAmountQuery(Number(t.amount) || 0, amountQuery)) {
          return false;
        }
        if (q) {
          const amtNum = Number(t.amount) || 0;
          const hay = `${t.description || ''} ${t.category || ''} ${t.supplierName || ''} ${t.invoiceNumber || ''} ${amtNum} ${amtNum.toFixed(2)}`.toLowerCase();
          if (!hay.includes(q.replace(/,/g, ''))) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const d = String(a.date || '').localeCompare(String(b.date || ''));
        if (d !== 0) return d;
        return String(a.timestamp || '').localeCompare(String(b.timestamp || ''));
      });
  }, [
    safeTransactions,
    includeReversed,
    selectedRegister,
    startDate,
    endDate,
    selectedCategories,
    flowFilter,
    searchTerm,
    amountQuery,
  ]);

  const totals = useMemo(() => {
    let receipts = 0;
    let payments = 0;
    for (const t of filteredTransactions) {
      if (t.status !== 'posted') continue;
      const amt = Number(t.amount) || 0;
      if (isReceiptFlow(t)) receipts += amt;
      else payments += amt;
    }
    return {
      receipts,
      payments,
      net: receipts - payments,
    };
  }, [filteredTransactions]);

  const categoryBreakdown = useMemo(() => {
    const map = new Map<
      string,
      { category: string; count: number; receipts: number; payments: number; net: number }
    >();
    for (const t of filteredTransactions) {
      const cat = t.category || 'Uncategorized';
      const cur = map.get(cat) || {
        category: cat,
        count: 0,
        receipts: 0,
        payments: 0,
        net: 0,
      };
      cur.count += 1;
      if (t.status === 'posted') {
        const amt = Number(t.amount) || 0;
        if (isReceiptFlow(t)) {
          cur.receipts += amt;
          cur.net += amt;
        } else {
          cur.payments += amt;
          cur.net -= amt;
        }
      }
      map.set(cat, cur);
    }
    return Array.from(map.values()).sort(
      (a, b) => Math.max(b.receipts, b.payments) - Math.max(a.receipts, a.payments)
    );
  }, [filteredTransactions]);

  const dailyBreakdown = useMemo(() => {
    const map = new Map<
      string,
      { date: string; count: number; receipts: number; payments: number; dailyNet: number }
    >();
    for (const t of filteredTransactions) {
      const d = t.date || 'Unknown';
      const cur = map.get(d) || { date: d, count: 0, receipts: 0, payments: 0, dailyNet: 0 };
      cur.count += 1;
      if (t.status === 'posted') {
        const amt = Number(t.amount) || 0;
        if (isReceiptFlow(t)) {
          cur.receipts += amt;
          cur.dailyNet += amt;
        } else {
          cur.payments += amt;
          cur.dailyNet -= amt;
        }
      }
      map.set(d, cur);
    }
    const sorted = Array.from(map.values()).sort((a, b) => a.date.localeCompare(b.date));
    let running = 0;
    return sorted.map((row) => {
      running += row.dailyNet;
      return { ...row, runningBalance: running };
    });
  }, [filteredTransactions]);

  const toggleCategoryChip = (cat: string) => {
    setSelectedCategories((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]
    );
  };

  const resetAllFilters = () => {
    setStartDate('');
    setEndDate('');
    setSelectedCategories([]);
    setSelectedRegister('all');
    setFlowFilter('all');
    setIncludeReversed(false);
    setSearchTerm('');
    setAmountQuery('');
  };

  const applyDatePreset = (preset: 'all' | 'dec1_7' | 'today') => {
    if (preset === 'all') {
      setStartDate('');
      setEndDate('');
    } else if (preset === 'dec1_7') {
      setStartDate('2026-12-01');
      setEndDate('2026-12-07');
    } else {
      const today = new Date().toISOString().split('T')[0];
      setStartDate(today);
      setEndDate(today);
    }
  };

  const handleExportSummaryWorkbook = () => {
    const wb = XLSX.utils.book_new();

    const catRows = categoryBreakdown.map((c) => ({
      Category: c.category,
      Entries: c.count,
      'Total Receipts (AED)': Number(c.receipts.toFixed(2)),
      'Total Payments (AED)': Number(c.payments.toFixed(2)),
      'Net Impact (AED)': Number(c.net.toFixed(2)),
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(catRows), 'Category Summary');

    const dayRows = dailyBreakdown.map((d) => ({
      Date: d.date,
      Entries: d.count,
      'Daily Receipts (AED)': Number(d.receipts.toFixed(2)),
      'Daily Payments (AED)': Number(d.payments.toFixed(2)),
      'Daily Net (AED)': Number(d.dailyNet.toFixed(2)),
      'Running Balance (AED)': Number(d.runningBalance.toFixed(2)),
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(dayRows), 'Date Wise Summary');

    const detailRows = filteredTransactions.map((t) => ({
      Date: t.date,
      Register:
        t.register === 'ticket_counter'
          ? 'Ticket Counter'
          : t.register === 'bank_payment'
            ? 'Bank Payment'
            : 'Supermarket',
      Category: t.category,
      Type: t.type,
      Description: t.description,
      'Receipt (AED)': isReceiptFlow(t) ? Number(t.amount) : 0,
      'Payment (AED)': !isReceiptFlow(t) ? Number(t.amount) : 0,
      Status: t.status,
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(detailRows), 'Filtered Entries');

    XLSX.writeFile(
      wb,
      `Desert_Extreme_Comprehensive_Report_${new Date().toISOString().split('T')[0]}.xlsx`
    );
  };

  const handleExportFormattedDesertExtreme = () => {
    void exportToExcel(filteredTransactions);
  };

  const totalFlowVolume = Math.max(totals.receipts + totals.payments, 1);

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Header */}
      <div className="bg-white rounded-2xl p-4 sm:p-6 border border-slate-200 shadow-sm flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex items-start sm:items-center space-x-3">
          <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
            <BarChart3 className="w-5 h-5 sm:w-6 sm:h-6" />
          </div>
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-slate-900">
              Comprehensive Financial Report
            </h2>
            <p className="text-xs text-slate-500">
              Category-wise and date-wise analytics across Ticket Counter &amp; Supermarket registers.
            </p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <button
            type="button"
            onClick={handleExportFormattedDesertExtreme}
            className="px-4 py-2.5 rounded-xl bg-indigo-500 hover:bg-indigo-600 text-white font-semibold text-xs sm:text-sm transition shadow-sm flex items-center justify-center"
          >
            <FileSpreadsheet className="w-4 h-4 mr-1.5 shrink-0" />
            Export Filtered Ledger (AED)
          </button>
          <button
            type="button"
            onClick={handleExportSummaryWorkbook}
            className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold text-xs sm:text-sm transition shadow-sm flex items-center justify-center"
          >
            <Download className="w-4 h-4 mr-1.5 text-emerald-400 shrink-0" />
            Export Category &amp; Date Sheets
          </button>
        </div>
      </div>

      {/* Filters Panel */}
      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <Filter className="w-4 h-4 text-emerald-600" />
            <span>Date-Wise &amp; Category-Wise Filters</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => applyDatePreset('all')}
              className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium"
            >
              All Dates
            </button>
            <button
              type="button"
              onClick={() => applyDatePreset('dec1_7')}
              className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium"
            >
              Dec 1–7, 2026
            </button>
            <button
              type="button"
              onClick={() => applyDatePreset('today')}
              className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium"
            >
              Today
            </button>
            <button
              type="button"
              onClick={resetAllFilters}
              className="inline-flex items-center px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold"
            >
              <RotateCcw className="w-3 h-3 mr-1" /> Reset
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div>
            <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">
              From Date
            </label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">
              To Date
            </label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">
              Register
            </label>
              <select
                value={selectedRegister}
                onChange={(e) =>
                  setSelectedRegister(e.target.value as 'all' | 'ticket_counter' | 'supermarket' | 'bank_payment')
                }
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium focus:outline-none focus:border-emerald-500"
              >
                <option value="all">All Registers</option>
                <option value="ticket_counter">Ticket Counter</option>
                <option value="supermarket">Supermarket</option>
                <option value="bank_payment">Bank Payments</option>
              </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">
              Cash Flow Type
            </label>
            <select
              value={flowFilter}
              onChange={(e) =>
                setFlowFilter(
                  e.target.value as 'all' | 'receipts' | 'payments' | 'transfers' | 'adjustments'
                )
              }
              className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium focus:outline-none focus:border-emerald-500"
            >
              <option value="all">All Receipts &amp; Payments</option>
              <option value="receipts">Receipts / Inflows Only</option>
              <option value="payments">Payments / Expenses Only</option>
              <option value="transfers">Inter-Register Transfers</option>
              <option value="adjustments">Opening / Shortage / Surplus</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">
              Quick Category Select
            </label>
            <select
              value={selectedCategories.length === 1 ? selectedCategories[0] : 'multi'}
              onChange={(e) => {
                const v = e.target.value;
                if (v === 'all') setSelectedCategories([]);
                else if (v !== 'multi') setSelectedCategories([v]);
              }}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium focus:outline-none focus:border-emerald-500"
            >
              <option value="all">All Categories ({allCategories.length})</option>
              {selectedCategories.length > 1 && (
                <option value="multi">{selectedCategories.length} Categories Selected</option>
              )}
              {allCategories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Multi-Category Filter Chips */}
        <div className="space-y-2 pt-1">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase text-slate-500">
              Filter Multiple Categories (Tap to toggle):
            </span>
            <div className="flex items-center gap-3">
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeReversed}
                  onChange={(e) => setIncludeReversed(e.target.checked)}
                  className="rounded border-slate-300 text-emerald-600 focus:ring-indigo-500"
                />
                <span>Include Reversed</span>
              </label>
              <div className="relative w-full sm:w-44">
                <span className="absolute left-2.5 top-1.5 text-[10px] font-bold text-slate-400 pointer-events-none">
                  AED
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="Amount (e.g. 2200)"
                  title="Filter by exact amount (2200), range (100-500), or comparison (>500, <200)"
                  value={amountQuery}
                  onChange={(e) => setAmountQuery(e.target.value)}
                  className="w-full pl-10 pr-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs tabular-nums focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div className="relative w-full sm:w-52">
                <Search className="absolute left-3 top-2 w-3.5 h-3.5 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search description..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto py-0.5">
            {allCategories.map((cat) => {
              const active = selectedCategories.includes(cat);
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => toggleCategoryChip(cat)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition ${
                    active
                      ? 'bg-indigo-500 text-white border-emerald-600 shadow-sm'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {cat}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 shadow-sm">
          <div className="text-xs font-medium text-slate-500">Filtered Receipts</div>
          <div className="text-lg sm:text-2xl font-extrabold text-emerald-600 mt-1">
            AED {totals.receipts.toLocaleString(undefined, { minimumFractionDigits: 2 })}
          </div>
        </div>
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 shadow-sm">
          <div className="text-xs font-medium text-slate-500">Filtered Payments</div>
          <div className="text-lg sm:text-2xl font-extrabold text-rose-600 mt-1">
            AED {totals.payments.toLocaleString(undefined, { minimumFractionDigits: 2 })}
          </div>
        </div>
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 shadow-sm">
          <div className="text-xs font-medium text-slate-500">Net Filtered Cash</div>
          <div
            className={`text-lg sm:text-2xl font-extrabold mt-1 ${
              totals.net < 0 ? 'text-rose-600' : 'text-slate-900'
            }`}
          >
            AED {totals.net.toLocaleString(undefined, { minimumFractionDigits: 2 })}
          </div>
        </div>
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 shadow-sm">
          <div className="text-xs font-medium text-slate-500">Scope Coverage</div>
          <div className="text-lg sm:text-2xl font-extrabold text-indigo-700 mt-1">
            {filteredTransactions.length} Entries
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {categoryBreakdown.length} Categories &bull; {dailyBreakdown.length} Days
          </div>
        </div>
      </div>

      {/* Sub-view Switcher */}
      <div className="flex bg-white p-1.5 rounded-2xl border border-slate-200 shadow-sm gap-1.5 overflow-x-auto">
        <button
          type="button"
          onClick={() => setActiveSubView('category')}
          className={`flex-1 min-w-[140px] py-2 px-3 rounded-xl text-xs sm:text-sm font-semibold transition flex items-center justify-center ${
            activeSubView === 'category'
              ? 'bg-slate-900 text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Tag className="w-4 h-4 mr-1.5 shrink-0" />
          Category-Wise ({categoryBreakdown.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveSubView('daily')}
          className={`flex-1 min-w-[140px] py-2 px-3 rounded-xl text-xs sm:text-sm font-semibold transition flex items-center justify-center ${
            activeSubView === 'daily'
              ? 'bg-slate-900 text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Calendar className="w-4 h-4 mr-1.5 shrink-0" />
          Date-Wise ({dailyBreakdown.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveSubView('entries')}
          className={`flex-1 min-w-[140px] py-2 px-3 rounded-xl text-xs sm:text-sm font-semibold transition flex items-center justify-center ${
            activeSubView === 'entries'
              ? 'bg-slate-900 text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Layers className="w-4 h-4 mr-1.5 shrink-0" />
          Detailed Ledger ({filteredTransactions.length})
        </button>
      </div>

      {/* Sub-view 1: Category-Wise Table & Mobile Cards */}
      {activeSubView === 'category' && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex items-center justify-between">
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              Category-Wise Summary (Tap any category to drill down)
            </h3>
          </div>

          <div className="md:hidden divide-y divide-slate-100">
            {categoryBreakdown.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                No transactions match your category/date filters.
              </div>
            ) : (
              categoryBreakdown.map((row) => {
                const sharePct = Math.round(
                  ((row.receipts + row.payments) / totalFlowVolume) * 100
                );
                return (
                  <button
                    key={row.category}
                    type="button"
                    onClick={() => {
                      setSelectedCategories([row.category]);
                      setActiveSubView('entries');
                    }}
                    className="w-full text-left p-4 hover:bg-slate-50 transition space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-sm text-slate-900">{row.category}</span>
                      <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                        {row.count} entries ({sharePct}%)
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-xs">
                      <div>
                        <span className="text-slate-400 block">Receipts</span>
                        <span className="font-bold text-emerald-600">
                          {row.receipts.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400 block">Payments</span>
                        <span className="font-bold text-rose-600">
                          {row.payments.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="text-slate-400 block">Net</span>
                        <span
                          className={`font-extrabold ${
                            row.net < 0 ? 'text-rose-700' : 'text-slate-900'
                          }`}
                        >
                          {row.net.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-100 text-slate-500 font-semibold text-xs uppercase tracking-wider">
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4 text-center">Entries</th>
                  <th className="py-3 px-4 text-right">Receipts (AED)</th>
                  <th className="py-3 px-4 text-right">Payments (AED)</th>
                  <th className="py-3 px-4 text-right">Net Impact (AED)</th>
                  <th className="py-3 px-4 text-right">Volume Share</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {categoryBreakdown.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-400">
                      No transactions match your category/date filters.
                    </td>
                  </tr>
                ) : (
                  categoryBreakdown.map((row) => {
                    const sharePct = Math.round(
                      ((row.receipts + row.payments) / totalFlowVolume) * 100
                    );
                    return (
                      <tr
                        key={row.category}
                        onClick={() => {
                          setSelectedCategories([row.category]);
                          setActiveSubView('entries');
                        }}
                        className="hover:bg-slate-50 cursor-pointer transition"
                      >
                        <td className="py-3 px-4 font-semibold text-slate-900">{row.category}</td>
                        <td className="py-3 px-4 text-center">
                          <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-xs font-semibold">
                            {row.count}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right font-semibold text-emerald-600">
                          {row.receipts.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </td>
                        <td className="py-3 px-4 text-right font-semibold text-rose-600">
                          {row.payments.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </td>
                        <td
                          className={`py-3 px-4 text-right font-bold ${
                            row.net < 0 ? 'text-rose-700' : 'text-slate-900'
                          }`}
                        >
                          {row.net.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </td>
                        <td className="py-3 px-4 text-right text-xs font-mono text-slate-600">
                          {sharePct}%
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Sub-view 2: Date-Wise Daily Breakdown */}
      {activeSubView === 'daily' && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-4 border-b border-slate-100">
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              Date-Wise Daily Cash Movement &amp; Running Balance (Tap any date to view entries)
            </h3>
          </div>

          <div className="md:hidden divide-y divide-slate-100">
            {dailyBreakdown.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                No entries match your selected date range.
              </div>
            ) : (
              dailyBreakdown.map((day) => (
                <button
                  key={day.date}
                  type="button"
                  onClick={() => {
                    setStartDate(day.date);
                    setEndDate(day.date);
                    setActiveSubView('entries');
                  }}
                  className="w-full text-left p-4 hover:bg-slate-50 transition space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-bold text-sm text-slate-900">{day.date}</span>
                    <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                      {day.count} entries
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <div>
                      <span className="text-slate-400 block">In</span>
                      <span className="font-bold text-emerald-600">
                        +{day.receipts.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 block">Out</span>
                      <span className="font-bold text-rose-600">
                        -{day.payments.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </span>
                    </div>
                    <div className="text-right">
                      <span className="text-slate-400 block">Running Bal</span>
                      <span
                        className={`font-extrabold ${
                          day.runningBalance < 0 ? 'text-rose-700' : 'text-slate-900'
                        }`}
                      >
                        {day.runningBalance.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </span>
                    </div>
                  </div>
                </button>
              ))
            )}
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-100 text-slate-500 font-semibold text-xs uppercase tracking-wider">
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4 text-center">Entries</th>
                  <th className="py-3 px-4 text-right">Receipts (AED)</th>
                  <th className="py-3 px-4 text-right">Payments (AED)</th>
                  <th className="py-3 px-4 text-right">Daily Net (AED)</th>
                  <th className="py-3 px-4 text-right">Running Balance (AED)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {dailyBreakdown.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-400">
                      No entries match your selected date range.
                    </td>
                  </tr>
                ) : (
                  dailyBreakdown.map((day) => (
                    <tr
                      key={day.date}
                      onClick={() => {
                        setStartDate(day.date);
                        setEndDate(day.date);
                        setActiveSubView('entries');
                      }}
                      className="hover:bg-slate-50 cursor-pointer transition"
                    >
                      <td className="py-3 px-4 font-mono font-bold text-slate-800">{day.date}</td>
                      <td className="py-3 px-4 text-center">
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-xs font-semibold">
                          {day.count}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right font-semibold text-emerald-600">
                        {day.receipts.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </td>
                      <td className="py-3 px-4 text-right font-semibold text-rose-600">
                        {day.payments.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-bold ${
                          day.dailyNet < 0 ? 'text-rose-600' : 'text-emerald-700'
                        }`}
                      >
                        {day.dailyNet >= 0 ? '+' : ''}
                        {day.dailyNet.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-extrabold ${
                          day.runningBalance < 0 ? 'text-rose-700' : 'text-slate-900'
                        }`}
                      >
                        AED {day.runningBalance.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Sub-view 3: Detailed Filtered Ledger */}
      {activeSubView === 'entries' && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex items-center justify-between">
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              Filtered Entries ({filteredTransactions.length})
            </h3>
          </div>

          <div className="md:hidden divide-y divide-slate-100">
            {filteredTransactions.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                No entries match your filters.
              </div>
            ) : (
              filteredTransactions.map((tx) => {
                const inflow = isReceiptFlow(tx);
                return (
                  <div key={tx.id} className="p-4 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs text-slate-500">{tx.date}</span>
                      <span
                        className={`font-extrabold text-sm ${
                          inflow ? 'text-emerald-600' : 'text-rose-600'
                        }`}
                      >
                        {inflow ? '+' : '-'}AED{' '}
                        {(Number(tx.amount) || 0).toLocaleString(undefined, {
                          minimumFractionDigits: 2,
                        })}
                      </span>
                    </div>
                    <div className="font-semibold text-sm text-slate-900 break-words">
                      {tx.description}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-medium">
                        {tx.category}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 font-medium capitalize">
                        {tx.register.replace('_', ' ')}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-100 text-slate-500 font-semibold text-xs uppercase tracking-wider">
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4">Register</th>
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4">Description</th>
                  <th className="py-3 px-4 text-right">Receipt (AED)</th>
                  <th className="py-3 px-4 text-right">Payment (AED)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredTransactions.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-400">
                      No entries match your filters.
                    </td>
                  </tr>
                ) : (
                  filteredTransactions.map((tx) => {
                    const inflow = isReceiptFlow(tx);
                    const amt = Number(tx.amount) || 0;
                    return (
                      <tr key={tx.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-mono text-xs text-slate-600 whitespace-nowrap">
                          {tx.date}
                        </td>
                        <td className="py-3 px-4 text-xs capitalize whitespace-nowrap">
                          {tx.register.replace('_', ' ')}
                        </td>
                        <td className="py-3 px-4">
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-xs font-medium">
                            {tx.category}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-slate-900 font-medium">{tx.description}</td>
                        <td className="py-3 px-4 text-right font-semibold text-emerald-600 whitespace-nowrap">
                          {inflow
                            ? amt.toLocaleString(undefined, { minimumFractionDigits: 2 })
                            : '—'}
                        </td>
                        <td className="py-3 px-4 text-right font-semibold text-rose-600 whitespace-nowrap">
                          {!inflow
                            ? amt.toLocaleString(undefined, { minimumFractionDigits: 2 })
                            : '—'}
                        </td>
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
