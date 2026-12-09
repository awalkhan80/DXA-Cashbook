import React, { useState } from 'react';
import { Transaction } from '../types/accounting';
import { ReceiptText, Calendar, Filter, Download, FileSpreadsheet, Tag } from 'lucide-react';
import * as XLSX from 'xlsx';

interface CombinedExpenseReportViewProps {
  transactions: Transaction[];
}

export const CombinedExpenseReportView: React.FC<CombinedExpenseReportViewProps> = ({ transactions }) => {
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [selectedRegister, setSelectedRegister] = useState('all');

  const expenseTransactions = transactions.filter(t => t.type === 'expense' && t.status === 'posted');

  const categories = Array.from(new Set(expenseTransactions.map(t => t.category)));

  const filteredExpenses = expenseTransactions.filter(t => {
    if (selectedCategory !== 'all' && t.category !== selectedCategory) return false;
    if (selectedRegister !== 'all' && t.register !== selectedRegister) return false;
    if (startDate && t.date < startDate) return false;
    if (endDate && t.date > endDate) return false;
    return true;
  });

  const totalExpenseAmount = filteredExpenses.reduce((acc, t) => acc + t.totalPaid, 0);

  // Group by date for Daily Expense Report
  const dailyMap: { [date: string]: { total: number; count: number; items: Transaction[] } } = {};
  filteredExpenses.forEach(t => {
    if (!dailyMap[t.date]) {
      dailyMap[t.date] = { total: 0, count: 0, items: [] };
    }
    dailyMap[t.date].total += t.totalPaid;
    dailyMap[t.date].count += 1;
    dailyMap[t.date].items.push(t);
  });

  const dailySortedDates = Object.keys(dailyMap).sort().reverse();

  // Group by category
  const categoryMap: { [cat: string]: number } = {};
  filteredExpenses.forEach(t => {
    categoryMap[t.category] = (categoryMap[t.category] || 0) + t.totalPaid;
  });

  const handleExportCombinedReport = () => {
    const wb = XLSX.utils.book_new();
    const rows = filteredExpenses.map(t => ({
      Date: t.date,
      Register:
        t.register === 'ticket_counter'
          ? 'Ticket Counter'
          : t.register === 'bank_payment'
            ? 'Bank Payment'
            : 'Supermarket',
      Category: t.category,
      Description: t.description,
      Supplier: t.supplierName || 'N/A',
      'Invoice #': t.invoiceNumber || 'N/A',
      'Total Paid (AED)': t.totalPaid
    }));

    const ws = XLSX.utils.json_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, 'Combined Expenses');
    XLSX.writeFile(wb, `Combined_Expense_Report_${new Date().toISOString().split('T')[0]}.xlsx`);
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
            <h2 className="text-xl font-bold text-slate-900">Combined Expense & Daily Report</h2>
            <p className="text-xs text-slate-500">Comprehensive daily and category-wise expense aggregation across Ticket Counter & Supermarket.</p>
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
      <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div>
          <label className="block text-xs font-semibold uppercase text-slate-400 mb-1">Start Date</label>
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium focus:outline-none focus:border-emerald-500"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold uppercase text-slate-400 mb-1">End Date</label>
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium focus:outline-none focus:border-emerald-500"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold uppercase text-slate-400 mb-1">Category</label>
          <select
            value={selectedCategory}
            onChange={(e) => setSelectedCategory(e.target.value)}
            className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium focus:outline-none focus:border-emerald-500"
          >
            <option value="all">All Categories</option>
            {categories.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>

        <div>
          <label className="block text-xs font-semibold uppercase text-slate-400 mb-1">Register</label>
          <select
            value={selectedRegister}
            onChange={(e) => setSelectedRegister(e.target.value)}
            className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium focus:outline-none focus:border-emerald-500"
          >
            <option value="all">All Registers</option>
            <option value="ticket_counter">Ticket Counter</option>
            <option value="supermarket">Supermarket</option>
            <option value="bank_payment">Bank Payments</option>
          </select>
        </div>
      </div>

      {/* Summary Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm">
          <span className="text-xs font-medium text-slate-500">Total Filtered Expenses</span>
          <div className="text-2xl font-bold text-rose-600 mt-2">AED {totalExpenseAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })}</div>
        </div>
        <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm">
          <span className="text-xs font-medium text-slate-500">Transaction Count</span>
          <div className="text-2xl font-bold text-slate-900 mt-2">{filteredExpenses.length} Entries</div>
        </div>
      </div>

      {/* Daily Expense Breakdown Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-100 flex items-center justify-between">
          <h3 className="text-base font-bold text-slate-900 flex items-center">
            <Calendar className="w-4 h-4 mr-2 text-rose-600" /> Daily Expense Report Summary
          </h3>
          <span className="text-xs text-slate-400 font-mono">{dailySortedDates.length} Active Days</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-100 text-slate-400 font-semibold text-xs uppercase tracking-wider">
                <th className="py-3 px-4">Date</th>
                <th className="py-3 px-4 text-center">Entries</th>
                <th className="py-3 px-4">Particulars / Suppliers</th>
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
                dailySortedDates.map(date => {
                  const day = dailyMap[date];
                  return (
                    <tr key={date} className="hover:bg-slate-50/50">
                      <td className="py-3.5 px-4 font-mono font-bold text-slate-700">{date}</td>
                      <td className="py-3.5 px-4 text-center">
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-xs font-semibold">
                          {day.count}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-600">
                        {day.items.map(i => i.description).join(', ')}
                      </td>
                      <td className="py-3.5 px-4 text-right font-bold text-rose-600 font-mono">
                        AED {day.total.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Category Breakdown Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-100">
          <h3 className="text-base font-bold text-slate-900 flex items-center">
            <Tag className="w-4 h-4 mr-2 text-indigo-600" /> Expense Breakdown by Category
          </h3>
        </div>

        <div className="p-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {Object.entries(categoryMap).map(([cat, amt]) => (
            <div key={cat} className="bg-slate-50 p-4 rounded-xl border border-slate-100 flex items-center justify-between">
              <div>
                <div className="text-xs font-medium text-slate-500">{cat}</div>
                <div className="text-lg font-bold text-slate-900 mt-1">AED {amt.toLocaleString(undefined, { minimumFractionDigits: 2 })}</div>
              </div>
              <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center font-bold text-xs">
                {Math.round((amt / (totalExpenseAmount || 1)) * 100)}%
              </div>
            </div>
          ))}
          {Object.keys(categoryMap).length === 0 && (
            <div className="col-span-full py-6 text-center text-slate-400">No categories found.</div>
          )}
        </div>
      </div>
    </div>
  );
};
