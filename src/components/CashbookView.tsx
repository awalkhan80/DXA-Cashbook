import React, { useState } from 'react';
import { Transaction } from '../types/accounting';
import { calculateBalances } from '../utils/accountingEngine';
import { Ticket, Store, PlusCircle, Search, History, RotateCcw, AlertCircle, Edit3, Database, Trash2 } from 'lucide-react';

interface CashbookViewProps {
  transactions: Transaction[];
  register: 'ticket_counter' | 'supermarket' | 'all';
  onOpenAddModal: () => void;
  onOpenEditModal: (tx: Transaction) => void;
  onReverseTransaction: (id: string) => void;
  onClearTransactions?: (register: 'ticket_counter' | 'supermarket' | 'all') => void;
}

export const CashbookView: React.FC<CashbookViewProps> = ({
  transactions,
  register,
  onOpenAddModal,
  onOpenEditModal,
  onReverseTransaction,
  onClearTransactions
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [selectedTxForJournal, setSelectedTxForJournal] = useState<Transaction | null>(null);
  const [isClearConfirmOpen, setIsClearConfirmOpen] = useState(false);

  const safeTransactions = Array.isArray(transactions) ? transactions : [];
  const registerTransactionsCount = register === 'all'
    ? safeTransactions.length
    : safeTransactions.filter(t => t && t.register === register).length;

  const filteredTransactions = safeTransactions.filter(t => {
    if (!t) return false;
    if (register !== 'all' && t.register !== register) return false;
    if (typeFilter !== 'all' && t.type !== typeFilter) return false;
    if (searchTerm && !String(t.description || '').toLowerCase().includes(searchTerm.toLowerCase()) && !String(t.category || '').toLowerCase().includes(searchTerm.toLowerCase())) {
      return false;
    }
    return true;
  });

  const balances = calculateBalances(safeTransactions);
  const currentCash = register === 'ticket_counter' 
    ? balances.ticketCounterCash 
    : register === 'supermarket' 
      ? balances.supermarketCash 
      : balances.combinedCash;

  const title = register === 'ticket_counter' 
    ? 'Ticket Counter Ledger' 
    : register === 'supermarket' 
      ? 'Supermarket Ledger' 
      : 'Master All Transactions Log';

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div className="flex items-center space-x-4">
          <div className={`w-12 h-12 rounded-2xl flex items-center justify-center ${
            register === 'ticket_counter' ? 'bg-indigo-50 text-indigo-600' : register === 'supermarket' ? 'bg-emerald-50 text-emerald-600' : 'bg-blue-50 text-blue-600'
          }`}>
            {register === 'ticket_counter' ? <Ticket className="w-6 h-6" /> : register === 'supermarket' ? <Store className="w-6 h-6" /> : <Database className="w-6 h-6" />}
          </div>
          <div>
            <h2 className="text-xl font-bold text-slate-900 capitalize">
              {title}
            </h2>
            <p className="text-xs text-slate-500">
              Showing {filteredTransactions.length} transactions with complete audit history and running balance recalculation.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="text-right mr-1">
            <div className="text-xs font-medium text-slate-400">Total Net Cash</div>
            <div className={`text-2xl font-extrabold ${currentCash < 0 ? 'text-rose-600' : 'text-slate-900'}`}>
              AED {currentCash.toLocaleString(undefined, { minimumFractionDigits: 2 })}
            </div>
          </div>
          {onClearTransactions && registerTransactionsCount > 0 && (
            <button
              onClick={() => setIsClearConfirmOpen(true)}
              className="px-4 py-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-semibold text-sm transition flex items-center"
            >
              <Trash2 className="w-4 h-4 mr-2" />
              <span>
                {register === 'ticket_counter'
                  ? 'Clear Ticket Counter'
                  : register === 'supermarket'
                    ? 'Clear Supermarket'
                    : 'Clear All'}
              </span>
            </button>
          )}
          <button
            onClick={onOpenAddModal}
            className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-sm transition shadow-sm flex items-center"
          >
            <PlusCircle className="w-4 h-4 mr-2" /> Add Entry
          </button>
        </div>
      </div>

      {/* Filters & Search */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm flex flex-col sm:flex-row items-center justify-between gap-4">
        <div className="relative w-full sm:w-80">
          <Search className="absolute left-3.5 top-3 w-4 h-4 text-slate-400" />
          <input
            type="text"
            placeholder="Search description or category..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-10 pr-4 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm focus:outline-none focus:border-emerald-500"
          />
        </div>

        <div className="flex items-center space-x-2 w-full sm:w-auto">
          <span className="text-xs text-slate-500 font-medium">Filter Type:</span>
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm font-medium text-slate-700 focus:outline-none focus:border-emerald-500"
          >
            <option value="all">All Types</option>
            <option value="receipt">Receipt / Sale</option>
            <option value="expense">Expense</option>
            <option value="bank_withdrawal">Bank Withdrawal</option>
            <option value="counter_collection">Counter Collection</option>
            <option value="transfer">Transfer</option>
            <option value="opening_balance">Opening Balance</option>
            <option value="shortage">Shortage</option>
            <option value="surplus">Surplus</option>
          </select>
        </div>
      </div>

      {/* Transactions Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-100 text-slate-500 font-semibold text-xs uppercase tracking-wider">
                <th className="py-3 px-4">Date</th>
                <th className="py-3 px-4">Register</th>
                <th className="py-3 px-4">Description</th>
                <th className="py-3 px-4">Category</th>
                <th className="py-3 px-4">Type</th>
                <th className="py-3 px-4 text-right">Amount</th>
                <th className="py-3 px-4 text-center">Status</th>
                <th className="py-3 px-4 text-center">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredTransactions.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-slate-400">
                    <AlertCircle className="w-8 h-8 mx-auto text-slate-300 mb-2" />
                    No transactions found matching filter criteria.
                  </td>
                </tr>
              ) : (
                filteredTransactions.map((tx) => (
                  <tr key={tx.id} className={`hover:bg-slate-50/80 transition ${tx.status === 'reversed' ? 'opacity-50 line-through' : ''}`}>
                    <td className="py-3 px-4 font-mono text-xs text-slate-600">{tx.date}</td>
                    <td className="py-3 px-4">
                      <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                        tx.register === 'ticket_counter' ? 'bg-indigo-50 text-indigo-700' : 'bg-emerald-50 text-emerald-700'
                      }`}>
                        {tx.register === 'ticket_counter' ? 'Ticket Counter' : 'Supermarket'}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-medium text-slate-900">{tx.description}</td>
                    <td className="py-3 px-4 text-slate-600">
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-xs font-medium">
                        {tx.category}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-slate-600 capitalize text-xs">{tx.type.replace('_', ' ')}</td>
                    <td className={`py-3 px-4 text-right font-bold ${
                      tx.type === 'expense' || tx.type === 'shortage' || tx.type === 'transfer' ? 'text-rose-600' : 'text-emerald-600'
                    }`}>
                      AED {(tx.amount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </td>
                    <td className="py-3 px-4 text-center">
                      <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                        tx.status === 'posted' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                      }`}>
                        {tx.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-center space-x-1.5">
                      <button
                        onClick={() => setSelectedTxForJournal(tx)}
                        title="View Double-Entry Journal"
                        className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 transition inline-block"
                      >
                        <History className="w-4 h-4" />
                      </button>
                      {tx.status === 'posted' && (
                        <button
                          onClick={() => onOpenEditModal(tx)}
                          title="Edit Transaction"
                          className="p-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-600 transition inline-block"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                      )}
                      {tx.status === 'posted' && (
                        <button
                          onClick={() => onReverseTransaction(tx.id)}
                          title="Reverse Transaction (Audit Safe)"
                          className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 transition inline-block"
                        >
                          <RotateCcw className="w-4 h-4" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Journal Entry Modal */}
      {selectedTxForJournal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 animate-in fade-in zoom-in duration-200">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-slate-900 flex items-center">
                <History className="w-5 h-5 mr-2 text-emerald-600" /> Double-Entry Audit Breakdown
              </h3>
              <button
                onClick={() => setSelectedTxForJournal(null)}
                className="text-slate-400 hover:text-slate-600 text-lg font-bold"
              >
                &times;
              </button>
            </div>

            <div className="space-y-4 text-sm">
              <div className="bg-slate-50 p-4 rounded-xl border border-slate-100 space-y-1">
                <div className="text-xs text-slate-400 font-mono">Transaction ID: {selectedTxForJournal.id}</div>
                <div className="font-semibold text-slate-900">{selectedTxForJournal.description}</div>
                <div className="text-xs text-slate-600">Date: {selectedTxForJournal.date} | Register: {selectedTxForJournal.register}</div>
              </div>

              <div>
                <h4 className="text-xs font-semibold uppercase text-slate-400 mb-2">Journal Entry Lines (Debit = Credit)</h4>
                <div className="space-y-2">
                  {selectedTxForJournal.journalEntries?.map((je, idx) => (
                    <div key={idx} className="bg-slate-900 text-white p-3 rounded-xl font-mono text-xs flex justify-between items-center">
                      <div>
                        <div className="text-emerald-400">Debit: {je.debitAccount}</div>
                        <div className="text-slate-400">Credit: {je.creditAccount}</div>
                      </div>
                      <div className="text-base font-bold text-white">
                        AED {(je.amount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="pt-4 border-t border-slate-100 flex justify-end">
                <button
                  onClick={() => setSelectedTxForJournal(null)}
                  className="px-4 py-2 rounded-xl bg-slate-900 text-white font-medium text-sm hover:bg-slate-800"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Clear Transactions Confirmation Modal */}
      {isClearConfirmOpen && onClearTransactions && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200">
            <div className="flex items-center space-x-3 mb-3">
              <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center">
                <Trash2 className="w-5 h-5" />
              </div>
              <h3 className="text-lg font-bold text-slate-900">
                {register === 'ticket_counter'
                  ? 'Remove Ticket Counter Entries?'
                  : register === 'supermarket'
                    ? 'Remove Supermarket Entries?'
                    : 'Remove All Transactions?'}
              </h3>
            </div>

            <p className="text-sm text-slate-600 mb-6">
              {register === 'all'
                ? `This will permanently remove all ${registerTransactionsCount} transactions across every register.`
                : `This will permanently remove all ${registerTransactionsCount} entries from ${register === 'ticket_counter' ? 'Ticket Counter' : 'Supermarket'}.`}
            </p>

            <div className="flex justify-end space-x-3">
              <button
                onClick={() => setIsClearConfirmOpen(false)}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium text-sm transition"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  onClearTransactions(register);
                  setIsClearConfirmOpen(false);
                }}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-semibold text-sm transition"
              >
                Confirm Remove
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
