import React, { useMemo, useState } from 'react';
import {
  StaffExpenseAdvanceRecord,
  StaffMember,
  Transaction,
} from '../types/accounting';
import { ReceiptText, Calendar, Download, Tag, Layers, Coins, Edit3 } from 'lucide-react';
import * as XLSX from 'xlsx';
import {
  computeStaffAdvanceLedger,
  isAdvanceGivenTx,
  isBillAgainstAdvanceTx,
} from '../utils/staffExpenseAdvances';

interface CombinedExpenseReportViewProps {
  transactions: Transaction[];
  staffMembers?: StaffMember[];
  staffExpenseAdvances?: StaffExpenseAdvanceRecord[];
  onOpenEditModal?: (tx: Transaction) => void;
}

export const CombinedExpenseReportView: React.FC<CombinedExpenseReportViewProps> = ({
  transactions,
  staffMembers = [],
  staffExpenseAdvances = [],
  onOpenEditModal,
}) => {
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [selectedSubCategory, setSelectedSubCategory] = useState('all');
  const [selectedRegister, setSelectedRegister] = useState('all');

  // Business Expenses ONLY (Direct expenses + Actual bills submitted against operational advances).
  // Operational Staff Expense Advance issuances are Asset Receivables, NOT Expenses.
  const expenseTransactions = useMemo(
    () =>
      transactions.filter(
        (t) => t.type === 'expense' && t.status === 'posted' && !isAdvanceGivenTx(t)
      ),
    [transactions]
  );

  const categories = useMemo(
    () => Array.from(new Set(expenseTransactions.map((t) => t.category))).sort(),
    [expenseTransactions]
  );

  const subCategories = useMemo(
    () =>
      Array.from(
        new Set(
          expenseTransactions
            .filter(
              (t) => selectedCategory === 'all' || t.category === selectedCategory
            )
            .map((t) => t.subCategory || '')
            .filter(Boolean)
        )
      ).sort(),
    [expenseTransactions, selectedCategory]
  );

  const filteredExpenses = useMemo(
    () =>
      expenseTransactions.filter((t) => {
        if (selectedCategory !== 'all' && t.category !== selectedCategory) return false;
        if (
          selectedSubCategory !== 'all' &&
          (t.subCategory || '') !== selectedSubCategory
        ) {
          return false;
        }
        if (selectedRegister !== 'all' && t.register !== selectedRegister) return false;
        if (startDate && t.date < startDate) return false;
        if (endDate && t.date > endDate) return false;
        return true;
      }),
    [
      expenseTransactions,
      selectedCategory,
      selectedSubCategory,
      selectedRegister,
      startDate,
      endDate,
    ]
  );

  const directCashAndBankTotal = useMemo(
    () =>
      filteredExpenses
        .filter((t) => !isBillAgainstAdvanceTx(t) && !isAdvanceGivenTx(t))
        .reduce((acc, t) => acc + t.totalPaid, 0),
    [filteredExpenses]
  );

  const advanceGivenTotal = useMemo(
    () =>
      transactions
        .filter((t) => {
          if (t.status !== 'posted' || !isAdvanceGivenTx(t)) return false;
          if (selectedRegister !== 'all' && t.register !== selectedRegister) return false;
          if (startDate && t.date < startDate) return false;
          if (endDate && t.date > endDate) return false;
          return true;
        })
        .reduce((acc, t) => acc + t.totalPaid, 0),
    [transactions, selectedRegister, startDate, endDate]
  );

  const settledBillsTotal = useMemo(
    () =>
      filteredExpenses
        .filter((t) => isBillAgainstAdvanceTx(t))
        .reduce((acc, t) => acc + t.totalPaid, 0),
    [filteredExpenses]
  );

  const advanceLedger = useMemo(
    () => computeStaffAdvanceLedger(transactions, staffMembers, staffExpenseAdvances),
    [transactions, staffMembers, staffExpenseAdvances]
  );

  // Total operational expenses = direct expenses + settled bills against advances
  const totalOperationalExpenseAmount = directCashAndBankTotal + settledBillsTotal;

  // Group by date for Daily Expense Report
  const dailyMap: {
    [date: string]: {
      total: number;
      cashOutTotal: number;
      billSettledTotal: number;
      count: number;
      items: Transaction[];
    };
  } = {};
  filteredExpenses.forEach((t) => {
    if (!dailyMap[t.date]) {
      dailyMap[t.date] = {
        total: 0,
        cashOutTotal: 0,
        billSettledTotal: 0,
        count: 0,
        items: [],
      };
    }
    dailyMap[t.date].total += t.totalPaid;
    if (isBillAgainstAdvanceTx(t)) {
      dailyMap[t.date].billSettledTotal += t.totalPaid;
    } else {
      dailyMap[t.date].cashOutTotal += t.totalPaid;
    }
    dailyMap[t.date].count += 1;
    dailyMap[t.date].items.push(t);
  });

  const dailySortedDates = Object.keys(dailyMap).sort().reverse();

  // Group by category + sub-category
  const categoryMap: { [cat: string]: number } = {};
  const subCategoryMap: {
    [key: string]: { category: string; subCategory: string; amount: number; count: number };
  } = {};

  filteredExpenses.forEach((t) => {
    categoryMap[t.category] = (categoryMap[t.category] || 0) + t.totalPaid;
    const subLabel = t.subCategory || 'General / Unspecified';
    const compositeKey = `${t.category}|||${subLabel}`;
    if (!subCategoryMap[compositeKey]) {
      subCategoryMap[compositeKey] = {
        category: t.category,
        subCategory: subLabel,
        amount: 0,
        count: 0,
      };
    }
    subCategoryMap[compositeKey].amount += t.totalPaid;
    subCategoryMap[compositeKey].count += 1;
  });

  const sortedSubCategoryRows = Object.values(subCategoryMap).sort(
    (a, b) => b.amount - a.amount
  );

  const totalFilteredRaw = filteredExpenses.reduce((acc, t) => acc + t.totalPaid, 0);

  const handleExportCombinedReport = () => {
    const wb = XLSX.utils.book_new();
    const rows = filteredExpenses.map((t) => ({
      Date: t.date,
      Register:
        t.register === 'ticket_counter'
          ? 'Ticket Counter'
          : t.register === 'bank_payment'
            ? 'Bank Payment'
            : t.register === 'general'
              ? isBillAgainstAdvanceTx(t)
                ? 'Settled vs Advance ID'
                : 'General / Owner'
              : 'Supermarket',
      Category: t.category,
      'Sub-Category': t.subCategory || 'General',
      'Advance ID Ref': isBillAgainstAdvanceTx(t)
        ? t.advanceTransactionId || 'Unlinked'
        : 'Direct Expense',
      Description: t.description,
      Supplier: t.supplierName || 'N/A',
      'Invoice #': t.invoiceNumber || 'N/A',
      'Total Paid (AED)': t.totalPaid,
    }));

    const ws = XLSX.utils.json_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, 'Combined Expenses');

    const subRows = sortedSubCategoryRows.map((s) => ({
      Category: s.category,
      'Sub-Category': s.subCategory,
      Entries: s.count,
      'Total Amount (AED)': Number(s.amount.toFixed(2)),
    }));
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(subRows),
      'Sub-Category Summary'
    );

    if (advanceLedger.staffSummaries.length > 0) {
      const empRows = advanceLedger.staffSummaries.map((s) => ({
        'Employee Name': s.staffName,
        'Advance Count': s.advanceCount,
        'Bills Submitted Count': s.billCount,
        'Advance Paid (AED)': s.advanceGiven,
        'Bills Deducted (AED)': s.billsSubmitted,
        'Cash Returned (AED)': s.cashReturned,
        'Remaining Balance (AED)': s.remainingBalance,
        'Last Activity': s.lastActivityDate,
      }));
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(empRows),
        'Advance Balance by Employee'
      );
    }

    if (advanceLedger.allAdvanceRecords.length > 0) {
      const advRows = advanceLedger.allAdvanceRecords.map((a) => ({
        'Advance ID': a.id,
        Date: a.tx.date,
        'Staff Name': a.staffName,
        'Advance Sub-Category': a.subCategory,
        'Bill Sub-Categories': a.billSubCategories.join(', ') || 'Pending',
        'Advance Asset Issued (AED)': a.advanceAmount,
        'Actual Bills Settled (AED)': a.settledBills,
        'Unspent Cash Returned (AED)': a.cashReturned,
        'Open Receivable Balance (AED)': a.remainingBalance,
        Status: a.status,
      }));
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(advRows),
        'Staff Expense Advances'
      );
    }

    XLSX.writeFile(
      wb,
      `Combined_Expense_Report_${new Date().toISOString().split('T')[0]}.xlsx`
    );
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div className="flex items-center space-x-3">
          <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center">
            <ReceiptText className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-slate-900">
              Combined Expense &amp; Sub-Category Report
            </h2>
            <p className="text-xs text-slate-500">
              Daily, category, sub-category, and staff advance bill settlement aggregation across registers.
            </p>
          </div>
        </div>

        <button
          onClick={handleExportCombinedReport}
          className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold text-sm transition shadow-sm flex items-center"
        >
          <Download className="w-4 h-4 mr-2 text-emerald-400" /> Export Combined Report (Excel)
        </button>
      </div>

      {/* Filter Toolbar */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <div>
          <label className="block text-xs font-semibold uppercase text-slate-400 mb-1">
            Start Date
          </label>
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium focus:outline-none focus:border-emerald-500"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold uppercase text-slate-400 mb-1">
            End Date
          </label>
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium focus:outline-none focus:border-emerald-500"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold uppercase text-slate-400 mb-1">
            Category
          </label>
          <select
            value={selectedCategory}
            onChange={(e) => {
              setSelectedCategory(e.target.value);
              setSelectedSubCategory('all');
            }}
            className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium focus:outline-none focus:border-emerald-500"
          >
            <option value="all">All Categories</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-semibold uppercase text-slate-400 mb-1">
            Sub-Category
          </label>
          <select
            value={selectedSubCategory}
            onChange={(e) => setSelectedSubCategory(e.target.value)}
            className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium focus:outline-none focus:border-emerald-500"
          >
            <option value="all">All Sub-Categories</option>
            {subCategories.map((sc) => (
              <option key={sc} value={sc}>
                {sc}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-semibold uppercase text-slate-400 mb-1">
            Source / Register
          </label>
          <select
            value={selectedRegister}
            onChange={(e) => setSelectedRegister(e.target.value)}
            className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium focus:outline-none focus:border-emerald-500"
          >
            <option value="all">All Sources</option>
            <option value="ticket_counter">Ticket Counter</option>
            <option value="supermarket">Supermarket</option>
            <option value="bank_payment">Bank Payments</option>
            <option value="general">Staff Advance Settlements / General</option>
          </select>
        </div>
      </div>

      {/* Summary Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm">
          <span className="text-xs font-medium text-slate-500">
            Actual Business Expenses (Direct + Bills)
          </span>
          <div className="text-2xl font-bold text-rose-600 mt-2">
            AED{' '}
            {totalOperationalExpenseAmount.toLocaleString(undefined, {
              minimumFractionDigits: 2,
            })}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            Direct: {directCashAndBankTotal.toLocaleString(undefined, { minimumFractionDigits: 2 })} + Settled Bills:{' '}
            {settledBillsTotal.toLocaleString(undefined, { minimumFractionDigits: 2 })}
          </div>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm">
          <span className="text-xs font-medium text-slate-500">
            Staff Advance Assets Issued (Filtered)
          </span>
          <div className="text-2xl font-bold text-amber-600 mt-2">
            AED{' '}
            {advanceGivenTotal.toLocaleString(undefined, {
              minimumFractionDigits: 2,
            })}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            Operational receivable (excluded from Expense totals)
          </div>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm">
          <span className="text-xs font-medium text-slate-500">
            Open Staff Advance Receivable
          </span>
          <div className="text-2xl font-bold text-indigo-600 mt-2">
            AED{' '}
            {advanceLedger.totals.totalRemainingWithStaff.toLocaleString(undefined, {
              minimumFractionDigits: 2,
            })}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            {advanceLedger.totals.activeHoldersCount} staff member(s) holding unsettled operational cash
          </div>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm">
          <span className="text-xs font-medium text-slate-500">Business Expense Entries</span>
          <div className="text-2xl font-bold text-slate-900 mt-2">
            {filteredExpenses.length} Entries
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            Total Business Expense: AED{' '}
            {totalFilteredRaw.toLocaleString(undefined, { minimumFractionDigits: 2 })}
          </div>
        </div>
      </div>

      {/* Daily Expense Breakdown Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-100 flex items-center justify-between">
          <h3 className="text-base font-bold text-slate-900 flex items-center">
            <Calendar className="w-4 h-4 mr-2 text-rose-600" /> Daily Expense Report Summary
          </h3>
          <span className="text-xs text-slate-400 font-mono">
            {dailySortedDates.length} Active Days
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-100 text-slate-400 font-semibold text-xs uppercase tracking-wider">
                <th className="py-3 px-4">Date</th>
                <th className="py-3 px-4 text-center">Entries</th>
                <th className="py-3 px-4">Particulars / Sub-Categories</th>
                <th className="py-3 px-4 text-right">Daily Total (AED)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {dailySortedDates.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-12 text-center text-slate-400">
                    No expense records found matching the selected filter criteria.
                  </td>
                </tr>
              ) : (
                dailySortedDates.map((date) => {
                  const day = dailyMap[date];
                  return (
                    <tr key={date} className="hover:bg-slate-50/50">
                      <td className="py-3.5 px-4 font-mono font-bold text-slate-700 whitespace-nowrap">
                        {date}
                      </td>
                      <td className="py-3.5 px-4 text-center">
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-xs font-semibold">
                          {day.count}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-600">
                        {day.items
                          .map((i) =>
                            i.subCategory
                              ? `${i.description} [${i.subCategory}]`
                              : i.description
                          )
                          .join(', ')}
                      </td>
                      <td className="py-3.5 px-4 text-right font-bold text-rose-600 font-mono whitespace-nowrap">
                        AED{' '}
                        {day.total.toLocaleString(undefined, {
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

      {/* Category & Sub-Category Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-4 border-b border-slate-100">
            <h3 className="text-base font-bold text-slate-900 flex items-center">
              <Tag className="w-4 h-4 mr-2 text-indigo-600" /> Expense Breakdown by Category
            </h3>
          </div>

          <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {Object.entries(categoryMap)
              .sort((a, b) => b[1] - a[1])
              .map(([cat, amt]) => (
                <div
                  key={cat}
                  className="bg-slate-50 p-4 rounded-xl border border-slate-100 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-600 truncate">{cat}</div>
                    <div className="text-base font-bold text-slate-900 mt-1">
                      AED {amt.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </div>
                  </div>
                  <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center font-bold text-xs shrink-0">
                    {Math.round((amt / (totalFilteredRaw || 1)) * 100)}%
                  </div>
                </div>
              ))}
            {Object.keys(categoryMap).length === 0 && (
              <div className="col-span-full py-6 text-center text-slate-400">
                No categories found.
              </div>
            )}
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-4 border-b border-slate-100">
            <h3 className="text-base font-bold text-slate-900 flex items-center">
              <Layers className="w-4 h-4 mr-2 text-emerald-600" /> Breakdown by Sub-Category
            </h3>
          </div>

          <div className="overflow-x-auto max-h-96">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-100 text-slate-400 font-semibold text-[11px] uppercase">
                  <th className="py-2.5 px-4">Category</th>
                  <th className="py-2.5 px-4">Sub-Category</th>
                  <th className="py-2.5 px-4 text-center">Count</th>
                  <th className="py-2.5 px-4 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sortedSubCategoryRows.map((row) => (
                  <tr
                    key={`${row.category}-${row.subCategory}`}
                    className="hover:bg-slate-50/70"
                  >
                    <td className="py-2.5 px-4 font-medium text-slate-800">
                      {row.category}
                    </td>
                    <td className="py-2.5 px-4 font-semibold text-indigo-700">
                      {row.subCategory}
                    </td>
                    <td className="py-2.5 px-4 text-center text-slate-500">{row.count}</td>
                    <td className="py-2.5 px-4 text-right font-mono font-bold text-slate-900">
                      AED {row.amount.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </td>
                  </tr>
                ))}
                {sortedSubCategoryRows.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-slate-400">
                      No sub-categories found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Dedicated Staff Expense Advance Receivable Report (Separate from Payroll & Business Expenses) */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center">
              <Coins className="w-4 h-4 mr-2 text-amber-600" /> Office Expense Advance Balance by Employee
            </h3>
            <p className="text-xs text-slate-500">
              Separate operational receivable ledger settled strictly against each Advance ID (excluded from Payroll Salary Deductions).
            </p>
          </div>
          <span className="text-xs font-semibold text-amber-700">
            {advanceLedger.openAdvanceRecords.length} Open Advance ID(s)
          </span>
        </div>

        {advanceLedger.staffSummaries.length > 0 && (
          <div className="overflow-x-auto border-b border-slate-100 bg-amber-50/30">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-amber-100 text-slate-500 font-semibold text-[11px] uppercase">
                  <th className="py-2.5 px-4">Employee</th>
                  <th className="py-2.5 px-4 text-right">Advance Paid</th>
                  <th className="py-2.5 px-4 text-right">Bills Deducted</th>
                  <th className="py-2.5 px-4 text-right">Cash Returned</th>
                  <th className="py-2.5 px-4 text-right">Remaining Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-amber-100/70">
                {advanceLedger.staffSummaries.map((row) => (
                  <tr key={row.staffName} className="hover:bg-amber-50/60">
                    <td className="py-2.5 px-4 font-bold text-slate-900">
                      {row.staffName}
                      <span className="ml-1.5 text-[11px] font-normal text-slate-500">
                        ({row.advanceCount} adv • {row.billCount} bill{row.billCount === 1 ? '' : 's'})
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono text-slate-800">
                      AED {row.advanceGiven.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono text-indigo-700">
                      -AED {row.billsSubmitted.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono text-emerald-700">
                      -AED {row.cashReturned.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono font-bold">
                      <span
                        className={
                          row.remainingBalance > 0.005
                            ? 'text-amber-700'
                            : row.remainingBalance < -0.005
                              ? 'text-rose-700'
                              : 'text-emerald-700'
                        }
                      >
                        AED {row.remainingBalance.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        {row.remainingBalance < -0.005 ? ' (Due)' : ''}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-100 text-slate-400 font-semibold text-[11px] uppercase">
                <th className="py-3 px-4">Advance ID</th>
                <th className="py-3 px-4">Date</th>
                <th className="py-3 px-4">Staff Member</th>
                <th className="py-3 px-4">Sub-Category</th>
                <th className="py-3 px-4 text-right">Issued (Asset)</th>
                <th className="py-3 px-4 text-right">Bills Settled</th>
                <th className="py-3 px-4 text-right">Cash Returned</th>
                <th className="py-3 px-4 text-right">Receivable Bal</th>
                <th className="py-3 px-4 text-center">Status</th>
                {onOpenEditModal && <th className="py-3 px-4 text-center">Edit</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {advanceLedger.allAdvanceRecords.length === 0 ? (
                <tr>
                  <td colSpan={onOpenEditModal ? 10 : 9} className="py-8 text-center text-slate-400 text-xs">
                    No operational Staff Expense Advances recorded yet.
                  </td>
                </tr>
              ) : (
                advanceLedger.allAdvanceRecords.map((adv) => (
                  <tr key={adv.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono text-xs font-bold text-slate-700">
                      {adv.id}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-600">{adv.tx.date}</td>
                    <td className="py-3 px-4 font-semibold text-slate-900">{adv.staffName}</td>
                    <td className="py-3 px-4">
                      <span className="inline-block px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-semibold">
                        {adv.subCategory}
                      </span>
                      {adv.billSubCategories.length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {adv.billSubCategories.map((bSub) => (
                            <span
                              key={bSub}
                              className="inline-block px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px] font-medium"
                            >
                              Bill: {bSub}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-slate-800">
                      AED {adv.advanceAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-indigo-700">
                      AED {adv.settledBills.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-emerald-700">
                      AED {adv.cashReturned.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-bold text-amber-700">
                      AED {adv.remainingBalance.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </td>
                    <td className="py-3 px-4 text-center">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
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
                    {onOpenEditModal && (
                      <td className="py-3 px-4 text-center">
                        {transactions.some((t) => t.id === adv.id) ? (
                          <button
                            type="button"
                            onClick={() =>
                              onOpenEditModal(transactions.find((t) => t.id === adv.id)!)
                            }
                            title="Edit advance entry"
                            className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-indigo-600 transition"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        ) : (
                          <span className="text-slate-300">&mdash;</span>
                        )}
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
