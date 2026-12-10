import React from 'react';
import { Transaction } from '../types/accounting';
import { calculateBalances } from '../utils/accountingEngine';
import { Ticket, Store, Landmark, ArrowRightLeft, Receipt, ShieldAlert, CheckCircle2, TrendingUp, PlusCircle } from 'lucide-react';

interface DashboardViewProps {
  transactions: Transaction[];
  setActiveTab: (tab: string) => void;
  onOpenAddModal: () => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({ transactions, setActiveTab, onOpenAddModal }) => {
  const balances = calculateBalances(transactions);
  const recentTransactions = [...transactions].reverse().slice(0, 5);

  return (
    <div className="space-y-6">
      {/* Welcome Banner */}
      <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-slate-900 rounded-2xl p-6 md:p-8 text-white border border-slate-800 shadow-xl relative overflow-hidden">
        <div className="absolute right-0 top-0 w-96 h-96 bg-emerald-500/10 rounded-full blur-3xl pointer-events-none"></div>
        <div className="relative z-10 max-w-2xl">
          <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 mb-4">
            <CheckCircle2 className="w-3.5 h-3.5 mr-1.5" /> Double-Entry Accounting Engine Active
          </span>
          <h2 className="text-2xl md:text-3xl font-extrabold tracking-tight">
            Multi-Register Cash Management
          </h2>
          <p className="text-slate-300 text-sm md:text-base mt-2">
            Independent ledgers for Ticket Counter Cash and Supermarket Cash with strict accounting controls, VAT tracking, audit trails, and offline PWA reliability.
          </p>
          <div className="flex flex-wrap gap-3 mt-6">
            <button
              onClick={onOpenAddModal}
              className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-sm transition shadow-lg shadow-emerald-900/30 flex items-center"
            >
              <PlusCircle className="w-4 h-4 mr-2" /> Record Transaction
            </button>
            <button
              onClick={() => setActiveTab('bank_payments')}
              className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-semibold text-sm transition flex items-center"
            >
              <Landmark className="w-4 h-4 mr-2" /> Bank Payments Module
            </button>
            <button
              onClick={() => setActiveTab('audit_tests')}
              className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-sm border border-slate-700 transition flex items-center"
            >
              <ShieldAlert className="w-4 h-4 mr-2 text-emerald-400" /> Run Phase 6 & 8 Test Suite
            </button>
          </div>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm hover:shadow-md transition">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-slate-500">Ticket Counter Cash</span>
            <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
              <Ticket className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-4">
            <div className="text-2xl font-bold text-slate-900">AED {balances.ticketCounterCash.toLocaleString(undefined, { minimumFractionDigits: 2 })}</div>
            <p className="text-xs text-slate-500 mt-1">Independent register ledger</p>
          </div>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm hover:shadow-md transition">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-slate-500">Supermarket Cash</span>
            <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <Store className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-4">
            <div className="text-2xl font-bold text-slate-900">AED {balances.supermarketCash.toLocaleString(undefined, { minimumFractionDigits: 2 })}</div>
            <p className="text-xs text-slate-500 mt-1">Includes counter collections</p>
          </div>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm hover:shadow-md transition">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-slate-500">Combined Total Cash</span>
            <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
              <Landmark className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-4">
            <div className="text-2xl font-bold text-blue-600">AED {balances.combinedCash.toLocaleString(undefined, { minimumFractionDigits: 2 })}</div>
            <p className="text-xs text-slate-500 mt-1">Ticket + Supermarket</p>
          </div>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm hover:shadow-md transition">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-slate-500">Total Expenses</span>
            <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center">
              <Receipt className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-4">
            <div className="text-2xl font-bold text-rose-600">AED {balances.totalExpenses.toLocaleString(undefined, { minimumFractionDigits: 2 })}</div>
            <p className="text-xs text-slate-500 mt-1">
              Cash expenses{balances.bankPaymentsTotal > 0 ? ` • Bank Paid: AED ${balances.bankPaymentsTotal.toLocaleString(undefined, { minimumFractionDigits: 2 })}` : ''}
            </p>
          </div>
        </div>
      </div>

      {/* Recent Transactions & Quick Rules */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-lg font-bold text-slate-900">Recent Financial Transactions</h3>
            <button
              onClick={() => setActiveTab('ticket_counter')}
              className="text-xs font-semibold text-emerald-600 hover:text-emerald-700"
            >
              View All Cashbooks &rarr;
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-slate-400 font-medium">
                  <th className="pb-3">Date</th>
                  <th className="pb-3">Register</th>
                  <th className="pb-3">Description</th>
                  <th className="pb-3">Type</th>
                  <th className="pb-3 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {recentTransactions.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-slate-400">
                      No transactions recorded yet. Import Excel or add a new transaction.
                    </td>
                  </tr>
                ) : (
                  recentTransactions.map((tx) => (
                    <tr key={tx.id} className="hover:bg-slate-50/50">
                      <td className="py-3 text-slate-600 font-mono text-xs">{tx.date}</td>
                      <td className="py-3">
                        <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-semibold ${
                          tx.register === 'ticket_counter'
                            ? 'bg-indigo-50 text-indigo-700'
                            : tx.register === 'bank_payment'
                              ? 'bg-blue-50 text-blue-700'
                              : 'bg-emerald-50 text-emerald-700'
                        }`}>
                          {tx.register === 'ticket_counter'
                            ? 'Ticket Counter'
                            : tx.register === 'bank_payment'
                              ? 'Bank Payment'
                              : 'Supermarket'}
                        </span>
                      </td>
                      <td className="py-3 text-slate-900 font-medium">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span>{tx.description}</span>
                          {tx.syncStatus === 'pending' && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300 whitespace-nowrap">
                              Pending Sync
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 text-slate-500 capitalize text-xs">{tx.type.replace('_', ' ')}</td>
                      <td className={`py-3 text-right font-semibold ${
                        tx.type === 'expense' || tx.type === 'shortage' || tx.type === 'transfer' ? 'text-rose-600' : 'text-emerald-600'
                      }`}>
                        {tx.type === 'expense' || tx.type === 'shortage' || tx.type === 'transfer' ? '-' : '+'}AED {tx.amount.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Accounting Rule Reminder Card */}
        <div className="bg-slate-900 text-white rounded-2xl p-6 border border-slate-800 shadow-sm flex flex-col justify-between">
          <div>
            <h3 className="text-base font-bold text-emerald-400 mb-2 flex items-center">
              <TrendingUp className="w-4 h-4 mr-2" /> Double-Entry Principle
            </h3>
            <p className="text-xs text-slate-300 leading-relaxed">
              Cash received from Café, Photo Studio, Popcorn, Ice Cream, Juice, and Necklace counters is recorded against collection clearing accounts, preventing double-counting revenue.
            </p>
            <div className="mt-4 space-y-2 text-xs text-slate-400 border-t border-slate-800 pt-4">
              <div className="flex justify-between">
                <span>Total Counter Collections:</span>
                <span className="text-white font-mono">AED {balances.totalCounterCollections.toLocaleString()}</span>
              </div>
              <div className="flex justify-between">
                <span>Inter-Register Transfers:</span>
                <span className="text-white font-mono">AED {balances.totalTransfers.toLocaleString()}</span>
              </div>
            </div>
          </div>
          <div className="mt-6 pt-4 border-t border-slate-800">
            <button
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
