import React, { useMemo, useState } from 'react';
import {
  StaffExpenseAdvanceRecord,
  StaffMember,
  Transaction,
} from '../types/accounting';
import {
  DashboardFlowFilter,
  DashboardRegisterFilter,
  calculateBalances,
  filterAndSummarizeCashFlow,
  isCashInTransaction,
} from '../utils/accountingEngine';
import { computeStaffAdvanceLedger } from '../utils/staffExpenseAdvances';
import {
  Ticket,
  Store,
  Landmark,
  Receipt,
  ShieldAlert,
  CheckCircle2,
  TrendingUp,
  PlusCircle,
  ArrowDownLeft,
  ArrowUpRight,
  Scale,
  RotateCcw,
  Search,
  Table2,
  Filter,
  Coins,
} from 'lucide-react';

interface DashboardViewProps {
  transactions: Transaction[];
  staffMembers?: StaffMember[];
  staffExpenseAdvances?: StaffExpenseAdvanceRecord[];
  setActiveTab: (tab: string) => void;
  onOpenAddModal: () => void;
  onOpenMultiEntryModal?: () => void;
  onOpenMasterSheet?: () => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  transactions,
  staffMembers = [],
  staffExpenseAdvances = [],
  setActiveTab,
  onOpenAddModal,
  onOpenMultiEntryModal,
  onOpenMasterSheet,
}) => {
  const [flowFilter, setFlowFilter] = useState<DashboardFlowFilter>('all');
  const [registerFilter, setRegisterFilter] = useState<DashboardRegisterFilter>('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [amountQuery, setAmountQuery] = useState('');
  const [showAllFiltered, setShowAllFiltered] = useState(false);

  const balances = calculateBalances(transactions);
  const advanceLedger = useMemo(
    () => computeStaffAdvanceLedger(transactions, staffMembers, staffExpenseAdvances),
    [transactions, staffMembers, staffExpenseAdvances]
  );

  const hasActiveFilters =
    flowFilter !== 'all' ||
    registerFilter !== 'all' ||
    Boolean(startDate) ||
    Boolean(endDate) ||
    Boolean(searchTerm.trim()) ||
    Boolean(amountQuery.trim());

  const cashFlowSummary = useMemo(
    () =>
      filterAndSummarizeCashFlow(transactions, {
        flow: flowFilter,
        register: registerFilter,
        startDate,
        endDate,
        search: searchTerm,
        amountQuery,
      }),
    [transactions, flowFilter, registerFilter, startDate, endDate, searchTerm, amountQuery]
  );

  const displayedTransactions = showAllFiltered
    ? cashFlowSummary.filteredTransactions
    : cashFlowSummary.filteredTransactions.slice(0, 12);

  const handleResetFilters = () => {
    setFlowFilter('all');
    setRegisterFilter('all');
    setStartDate('');
    setEndDate('');
    setSearchTerm('');
    setAmountQuery('');
    setShowAllFiltered(false);
  };

  return (
    <div className="space-y-6">
      {/* Welcome Banner */}
      <div className="bg-slate-900 rounded-2xl p-6 md:p-8 text-white border border-slate-800 relative overflow-hidden">
        <div className="relative z-10 max-w-3xl">
          <div className="text-xs font-semibold uppercase tracking-wider text-emerald-400 mb-3 flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>Double-Entry Accounting Engine Active</span>
          </div>
          <h2 className="text-2xl md:text-3xl font-extrabold tracking-tight">
            Multi-Register Cash Management
          </h2>
          <p className="text-slate-300 text-sm md:text-base mt-2">
            Independent ledgers for Ticket Counter Cash and Supermarket Cash with strict accounting controls, Cash In / Cash Out filtering, and Excel-style batch entry.
          </p>
          <div className="flex flex-wrap gap-3 mt-6">
            <button
              type="button"
              onClick={onOpenAddModal}
              className="px-4 py-2.5 rounded-xl bg-indigo-500 hover:bg-indigo-600 text-white font-semibold text-sm transition shadow-lg flex items-center whitespace-nowrap shrink-0"
            >
              <PlusCircle className="w-4 h-4 mr-2 shrink-0" /> Record Transaction
            </button>
            {onOpenMultiEntryModal && (
              <button
                type="button"
                onClick={onOpenMultiEntryModal}
                className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-semibold text-sm border border-slate-600 transition flex items-center whitespace-nowrap shrink-0"
              >
                <Table2 className="w-4 h-4 mr-2 shrink-0 text-emerald-400" /> Excel Sheet Entry
              </button>
            )}
            {onOpenMasterSheet && (
              <button
                type="button"
                onClick={onOpenMasterSheet}
                className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-semibold text-sm border border-slate-600 transition flex items-center whitespace-nowrap shrink-0"
              >
                <Table2 className="w-4 h-4 mr-2 shrink-0" /> Master Sheet (Edit All)
              </button>
            )}
            <button
              type="button"
              onClick={() => setActiveTab('bank_payments')}
              className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-semibold text-sm border border-slate-600 transition flex items-center whitespace-nowrap shrink-0"
            >
              <Landmark className="w-4 h-4 mr-2 shrink-0" /> Bank Payments Module
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('audit_tests')}
              className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-sm border border-slate-700 transition flex items-center whitespace-nowrap shrink-0"
            >
              <ShieldAlert className="w-4 h-4 mr-2 shrink-0 text-emerald-400" /> Audit &amp; Tests
            </button>
          </div>
        </div>
      </div>

      {/* Register Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-slate-500">Ticket Counter Cash</span>
            <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
              <Ticket className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-4">
            <div className="text-2xl font-bold text-slate-900 tabular-nums">
              AED {balances.ticketCounterCash.toLocaleString(undefined, { minimumFractionDigits: 2 })}
            </div>
            <p className="text-xs text-slate-500 mt-1">Independent register ledger</p>
          </div>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-slate-500">Supermarket Cash</span>
            <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
              <Store className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-4">
            <div className="text-2xl font-bold text-slate-900 tabular-nums">
              AED {balances.supermarketCash.toLocaleString(undefined, { minimumFractionDigits: 2 })}
            </div>
            <p className="text-xs text-slate-500 mt-1">Includes counter collections</p>
          </div>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-slate-500">Combined Total Cash</span>
            <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
              <Landmark className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-4">
            <div className="text-2xl font-bold text-blue-600 tabular-nums">
              AED {balances.combinedCash.toLocaleString(undefined, { minimumFractionDigits: 2 })}
            </div>
            <p className="text-xs text-slate-500 mt-1">Ticket + Supermarket</p>
          </div>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-slate-500">Total Expenses</span>
            <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
              <Receipt className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-4">
            <div className="text-2xl font-bold text-rose-600 tabular-nums">
              AED {balances.totalExpenses.toLocaleString(undefined, { minimumFractionDigits: 2 })}
            </div>
            <p className="text-xs text-slate-500 mt-1 tabular-nums">
              Cash expenses{balances.bankPaymentsTotal > 0 ? ` • Bank Paid: AED ${balances.bankPaymentsTotal.toLocaleString(undefined, { minimumFractionDigits: 2 })}` : ''}
            </p>
          </div>
        </div>
      </div>

      {/* Office Expense Advances Held by Staff (Separate from Payroll Salary Advance) */}
      {(advanceLedger.staffSummaries.length > 0 || balances.staffExpenseAdvanceReceivable > 0.005) && (
        <section className="bg-white rounded-2xl border border-amber-200 shadow-sm p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
                <Coins className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Office Expense Advance Balance by Employee
                </h3>
                <p className="text-xs text-slate-500">
                  Operational expense advances only — submitted bills deduct automatically from each employee&apos;s balance (separate from Payroll Salary Advances).
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <div className="bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2 text-right">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-amber-800">
                  Total Open Receivable
                </div>
                <div className="text-base font-extrabold text-amber-700 tabular-nums">
                  AED{' '}
                  {advanceLedger.totals.totalRemainingWithStaff.toLocaleString(undefined, {
                    minimumFractionDigits: 2,
                  })}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('expenses')}
                className="px-3.5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition whitespace-nowrap"
              >
                Manage &amp; Deduct Bills &rarr;
              </button>
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-100 rounded-xl">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-100 text-slate-500 font-semibold text-[11px] uppercase">
                  <th className="py-2.5 px-3">Employee</th>
                  <th className="py-2.5 px-3 text-right">Advance Paid</th>
                  <th className="py-2.5 px-3 text-right">Bills Deducted</th>
                  <th className="py-2.5 px-3 text-right">Cash Returned</th>
                  <th className="py-2.5 px-3 text-right">Remaining Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {advanceLedger.staffSummaries.map((row) => (
                  <tr key={row.staffName} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3 font-semibold text-slate-900">
                      {row.staffName}
                      <span className="ml-1.5 text-[10px] font-normal text-slate-400">
                        ({row.advanceCount} adv, {row.billCount} bill{row.billCount === 1 ? '' : 's'})
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-slate-800 tabular-nums">
                      AED {row.advanceGiven.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-indigo-700 tabular-nums">
                      -AED {row.billsSubmitted.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-emerald-700 tabular-nums">
                      -AED {row.cashReturned.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums">
                      <span
                        className={
                          row.remainingBalance > 0.005
                            ? 'text-amber-700'
                            : row.remainingBalance < -0.005
                              ? 'text-rose-700'
                              : 'text-emerald-700'
                        }
                      >
                        AED {row.remainingBalance.toFixed(2)}
                        {row.remainingBalance < -0.005 ? ' (Due)' : ''}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Cash In & Cash Out Filter Panel */}
      <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-slate-900 text-emerald-400 flex items-center justify-center shrink-0">
              <Filter className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base sm:text-lg font-bold text-slate-900">
                Cash In &amp; Cash Out Filter
              </h3>
              <p className="text-xs text-slate-500">
                Filter Cash In and Cash Out totals across registers, dates, or search terms.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200">
              <button
                type="button"
                onClick={() => setFlowFilter('all')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition whitespace-nowrap shrink-0 ${
                  flowFilter === 'all'
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All Cash Flow
              </button>
              <button
                type="button"
                onClick={() => setFlowFilter('cash_in')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition whitespace-nowrap shrink-0 inline-flex items-center gap-1 ${
                  flowFilter === 'cash_in'
                    ? 'bg-indigo-500 text-white shadow-sm'
                    : 'text-emerald-700 hover:bg-emerald-50'
                }`}
              >
                <ArrowDownLeft className="w-3.5 h-3.5" />
                Cash In
              </button>
              <button
                type="button"
                onClick={() => setFlowFilter('cash_out')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition whitespace-nowrap shrink-0 inline-flex items-center gap-1 ${
                  flowFilter === 'cash_out'
                    ? 'bg-rose-600 text-white shadow-sm'
                    : 'text-rose-700 hover:bg-rose-50'
                }`}
              >
                <ArrowUpRight className="w-3.5 h-3.5" />
                Cash Out
              </button>
            </div>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset
              </button>
            )}
          </div>
        </div>

        {/* Filter Inputs Row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
              Register Scope
            </label>
            <select
              value={registerFilter}
              onChange={(e) => setRegisterFilter(e.target.value as DashboardRegisterFilter)}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm font-medium text-slate-800 focus:outline-none focus:border-emerald-500"
            >
              <option value="all">All Registers</option>
              <option value="ticket_counter">Ticket Counter</option>
              <option value="supermarket">Supermarket</option>
              <option value="bank_payment">Bank Payment</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
              From Date
            </label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm font-medium text-slate-800 focus:outline-none focus:border-emerald-500 tabular-nums"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
              To Date
            </label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm font-medium text-slate-800 focus:outline-none focus:border-emerald-500 tabular-nums"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
              Search Entry
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                placeholder="Description or category..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm font-medium text-slate-800 focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
              Amount (AED)
            </label>
            <div className="relative">
              <span className="absolute left-3 top-2.5 text-[11px] font-bold text-slate-400 pointer-events-none">
                AED
              </span>
              <input
                type="text"
                inputMode="decimal"
                placeholder="e.g. 2200 or 100-500"
                title="Filter by exact amount (2200), range (100-500), or comparison (>500, <200)"
                value={amountQuery}
                onChange={(e) => setAmountQuery(e.target.value)}
                className="w-full pl-11 pr-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm font-medium text-slate-800 tabular-nums focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>
        </div>

        {/* Filtered Cash In / Cash Out / Net Total Breakdown */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div
            className={`rounded-xl p-4 border transition ${
              flowFilter === 'cash_out'
                ? 'bg-slate-50/70 border-slate-200 opacity-60'
                : 'bg-emerald-50/60 border-emerald-200'
            }`}
          >
            <div className="flex items-center justify-between text-xs font-semibold text-emerald-800">
              <span>Filtered Cash In Total</span>
              <ArrowDownLeft className="w-4 h-4 text-emerald-600 shrink-0" />
            </div>
            <div className="mt-2 text-2xl font-extrabold text-emerald-700 tabular-nums">
              +AED {cashFlowSummary.cashInTotal.toLocaleString(undefined, { minimumFractionDigits: 2 })}
            </div>
            <div className="mt-1 text-xs text-emerald-800/80 tabular-nums">
              {cashFlowSummary.cashInCount} {cashFlowSummary.cashInCount === 1 ? 'entry' : 'entries'}
              {flowFilter === 'cash_out' ? ' (hidden by Cash Out filter)' : ''}
            </div>
          </div>

          <div
            className={`rounded-xl p-4 border transition ${
              flowFilter === 'cash_in'
                ? 'bg-slate-50/70 border-slate-200 opacity-60'
                : 'bg-rose-50/60 border-rose-200'
            }`}
          >
            <div className="flex items-center justify-between text-xs font-semibold text-rose-800">
              <span>Filtered Cash Out Total</span>
              <ArrowUpRight className="w-4 h-4 text-rose-600 shrink-0" />
            </div>
            <div className="mt-2 text-2xl font-extrabold text-rose-700 tabular-nums">
              -AED {cashFlowSummary.cashOutTotal.toLocaleString(undefined, { minimumFractionDigits: 2 })}
            </div>
            <div className="mt-1 text-xs text-rose-800/80 tabular-nums">
              {cashFlowSummary.cashOutCount} {cashFlowSummary.cashOutCount === 1 ? 'entry' : 'entries'}
              {flowFilter === 'cash_in' ? ' (hidden by Cash In filter)' : ''}
            </div>
          </div>

          <div className="rounded-xl p-4 border border-slate-200 bg-slate-50">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
              <span>Net Filtered Flow (In &minus; Out)</span>
              <Scale className="w-4 h-4 text-slate-500 shrink-0" />
            </div>
            <div
              className={`mt-2 text-2xl font-extrabold tabular-nums ${
                cashFlowSummary.netCashFlow < 0 ? 'text-rose-700' : 'text-slate-900'
              }`}
            >
              {cashFlowSummary.netCashFlow < 0 ? '-' : '+'}AED{' '}
              {Math.abs(cashFlowSummary.netCashFlow).toLocaleString(undefined, {
                minimumFractionDigits: 2,
              })}
            </div>
            <div className="mt-1 text-xs text-slate-500 tabular-nums">
              {cashFlowSummary.filteredTransactions.length} matching posted{' '}
              {cashFlowSummary.filteredTransactions.length === 1 ? 'entry' : 'entries'}
            </div>
          </div>
        </div>
      </section>

      {/* Filtered Transactions & Double-Entry Reference */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="text-lg font-bold text-slate-900">
                {flowFilter === 'cash_in'
                  ? 'Filtered Cash In Transactions'
                  : flowFilter === 'cash_out'
                    ? 'Filtered Cash Out Transactions'
                    : hasActiveFilters
                      ? 'Filtered Financial Transactions'
                      : 'Recent Financial Transactions'}
              </h3>
              <p className="text-xs text-slate-500 tabular-nums">
                Showing {displayedTransactions.length} of {cashFlowSummary.filteredTransactions.length} matching entries
              </p>
            </div>
            <div className="flex items-center gap-3">
              {cashFlowSummary.filteredTransactions.length > 12 && (
                <button
                  type="button"
                  onClick={() => setShowAllFiltered((prev) => !prev)}
                  className="text-xs font-semibold text-slate-700 hover:text-slate-900 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 transition whitespace-nowrap shrink-0"
                >
                  {showAllFiltered
                    ? 'Show Top 12'
                    : `Show All (${cashFlowSummary.filteredTransactions.length})`}
                </button>
              )}
              <button
                type="button"
                onClick={() => setActiveTab('all_transactions')}
                className="text-xs font-semibold text-emerald-600 hover:text-emerald-700 whitespace-nowrap shrink-0"
              >
                View All Cashbooks &rarr;
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-slate-400 font-medium text-xs uppercase tracking-wider">
                  <th className="pb-3 pr-3">Date</th>
                  <th className="pb-3 pr-3">Register</th>
                  <th className="pb-3 pr-3">Description</th>
                  <th className="pb-3 pr-3">Flow</th>
                  <th className="pb-3 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {displayedTransactions.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-400 text-sm">
                      {hasActiveFilters
                        ? 'No posted entries match the selected Cash In / Cash Out filters.'
                        : 'No transactions recorded yet. Use Record Transaction or Excel Sheet Entry to add entries.'}
                    </td>
                  </tr>
                ) : (
                  displayedTransactions.map((tx) => {
                    const isCashIn = isCashInTransaction(tx);
                    return (
                      <tr key={tx.id} className="hover:bg-slate-50/70">
                        <td className="py-3 pr-3 text-slate-600 font-mono text-xs whitespace-nowrap tabular-nums">
                          {tx.date}
                        </td>
                        <td className="py-3 pr-3 whitespace-nowrap text-xs font-semibold text-slate-700">
                          {tx.register === 'ticket_counter'
                            ? 'Ticket Counter'
                            : tx.register === 'bank_payment'
                              ? 'Bank Payment'
                              : 'Supermarket'}
                        </td>
                        <td className="py-3 pr-3 text-slate-900 font-medium">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span>{tx.description}</span>
                            {tx.syncStatus === 'pending' && (
                              <span className="text-[11px] font-semibold text-amber-700">
                                (Pending Sync)
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-400">{tx.category}</div>
                        </td>
                        <td className="py-3 pr-3 whitespace-nowrap text-xs font-semibold">
                          <span className={isCashIn ? 'text-emerald-700' : 'text-rose-700'}>
                            {isCashIn ? 'Cash In' : 'Cash Out'}
                          </span>
                        </td>
                        <td
                          className={`py-3 text-right font-semibold whitespace-nowrap tabular-nums ${
                            isCashIn ? 'text-emerald-600' : 'text-rose-600'
                          }`}
                        >
                          {isCashIn ? '+' : '-'}AED{' '}
                          {(Number(tx.amount) || 0).toLocaleString(undefined, {
                            minimumFractionDigits: 2,
                          })}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Accounting Rule Reminder Card */}
        <div className="bg-slate-900 text-white rounded-2xl p-6 border border-slate-800 shadow-sm flex flex-col justify-between">
          <div>
            <h3 className="text-base font-bold text-emerald-400 mb-2 flex items-center">
              <TrendingUp className="w-4 h-4 mr-2 shrink-0" /> Double-Entry Principle
            </h3>
            <p className="text-xs text-slate-300 leading-relaxed">
              Cash received from Café, Photo Studio, Popcorn, Ice Cream, Juice, and Necklace counters is recorded against collection clearing accounts, preventing double-counting revenue.
            </p>
            <div className="mt-4 space-y-2 text-xs text-slate-400 border-t border-slate-800 pt-4">
              <div className="flex justify-between gap-2">
                <span>Total Counter Collections:</span>
                <span className="text-white font-mono tabular-nums">
                  AED {balances.totalCounterCollections.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span>Inter-Register Transfers:</span>
                <span className="text-white font-mono tabular-nums">
                  AED {balances.totalTransfers.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </span>
              </div>
            </div>
          </div>
          <div className="mt-6 pt-4 border-t border-slate-800">
            <button
              type="button"
              onClick={() => setActiveTab('reconciliation')}
              className="w-full py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-emerald-400 font-medium text-xs border border-slate-700 transition text-center"
            >
              Perform Daily Cash Reconciliation &rarr;
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

