import React, { useMemo, useState } from 'react';
import {
  Account,
  StaffExpenseAdvanceRecord,
  StaffMember,
  Transaction,
} from '../types/accounting';
import { calculateBalances, findExistingDuplicateIds, matchesAmountQuery } from '../utils/accountingEngine';
import { isAdvanceGivenTx, isBillAgainstAdvanceTx } from '../utils/staffExpenseAdvances';
import { TicketCounterAdvancePanel } from './TicketCounterAdvancePanel';
import { Ticket, Store, PlusCircle, Search, History, RotateCcw, AlertCircle, AlertTriangle, Edit3, Database, Trash2, X, Table2 } from 'lucide-react';

interface CashbookViewProps {
  transactions: Transaction[];
  register: 'ticket_counter' | 'supermarket' | 'all';
  onOpenAddModal: () => void;
  onOpenMultiEntryModal?: () => void;
  onOpenEditModal: (tx: Transaction) => void;
  onReverseTransaction: (id: string) => void;
  onDeleteTransaction?: (id: string) => void;
  onClearTransactions?: (register: 'ticket_counter' | 'supermarket' | 'all') => void;
  onAddTransaction?: (
    tx: Omit<Transaction, 'id' | 'timestamp' | 'status' | 'journalEntries'>,
    clientRequestId: string
  ) => Promise<void>;
  onUpdateTransaction?: (
    id: string,
    expectedVersion: number,
    updated: Partial<Transaction>
  ) => Promise<void>;
  staffMembers?: StaffMember[];
  chartAccounts?: Account[];
  staffExpenseAdvances?: StaffExpenseAdvanceRecord[];
}

export const CashbookView: React.FC<CashbookViewProps> = ({
  transactions,
  register,
  onOpenAddModal,
  onOpenMultiEntryModal,
  onOpenEditModal,
  onReverseTransaction,
  onDeleteTransaction,
  onClearTransactions,
  onAddTransaction,
  onUpdateTransaction,
  staffMembers,
  chartAccounts,
  staffExpenseAdvances,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [amountQuery, setAmountQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [selectedTxForJournal, setSelectedTxForJournal] = useState<Transaction | null>(null);
  const [isClearConfirmOpen, setIsClearConfirmOpen] = useState(false);
  const [txPendingDelete, setTxPendingDelete] = useState<Transaction | null>(null);
  const [onlyDuplicates, setOnlyDuplicates] = useState(false);

  const safeTransactions = Array.isArray(transactions) ? transactions : [];
  const ticketAdvanceIds = useMemo(() => {
    const ids = new Set<string>();
    for (const t of safeTransactions) {
      if (t && t.register === 'ticket_counter' && isAdvanceGivenTx(t)) {
        ids.add(t.id);
      }
    }
    return ids;
  }, [safeTransactions]);

  const registerScoped = useMemo(() => {
    if (register === 'all') return safeTransactions;
    if (register === 'ticket_counter') {
      return safeTransactions.filter(
        (t) =>
          t &&
          (t.register === 'ticket_counter' ||
            (isBillAgainstAdvanceTx(t) &&
              Boolean(t.advanceTransactionId && ticketAdvanceIds.has(t.advanceTransactionId))))
      );
    }
    return safeTransactions.filter((t) => t && t.register === register);
  }, [safeTransactions, register, ticketAdvanceIds]);

  const duplicateIds = useMemo(
    () => findExistingDuplicateIds(registerScoped),
    [registerScoped]
  );

  const registerTransactionsCount = registerScoped.length;

  const filteredTransactions = registerScoped.filter(t => {
    if (!t) return false;
    if (onlyDuplicates && duplicateIds.size > 0 && !duplicateIds.has(t.id)) return false;
    if (typeFilter !== 'all' && t.type !== typeFilter) return false;
    if (amountQuery.trim() && !matchesAmountQuery(Number(t.amount) || 0, amountQuery)) return false;
    if (searchTerm) {
      const q = searchTerm.trim().toLowerCase().replace(/,/g, '');
      const amtNum = Number(t.amount) || 0;
      const hay = `${t.description || ''} ${t.category || ''} ${t.subCategory || ''} ${t.staffName || ''} ${t.supplierName || ''} ${amtNum} ${amtNum.toFixed(2)}`.toLowerCase();
      if (!hay.includes(q)) return false;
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
    <div className="space-y-4 sm:space-y-6">
      {/* Header Banner */}
      <div className="bg-white rounded-2xl p-4 sm:p-6 border border-slate-200 shadow-sm flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div className="flex items-start sm:items-center space-x-3 sm:space-x-4">
          <div className={`w-11 h-11 sm:w-12 sm:h-12 rounded-2xl flex items-center justify-center shrink-0 ${
            register === 'ticket_counter' ? 'bg-indigo-50 text-indigo-600' : register === 'supermarket' ? 'bg-emerald-50 text-emerald-600' : 'bg-blue-50 text-blue-600'
          }`}>
            {register === 'ticket_counter' ? <Ticket className="w-6 h-6" /> : register === 'supermarket' ? <Store className="w-6 h-6" /> : <Database className="w-6 h-6" />}
          </div>
          <div className="min-w-0">
            <h2 className="text-lg sm:text-xl font-bold text-slate-900 capitalize truncate">
              {title}
            </h2>
            <p className="text-xs text-slate-500">
              {filteredTransactions.length} entries with audit history &amp; live balance calculation.
            </p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between md:justify-end gap-3 pt-2 md:pt-0 border-t border-slate-100 md:border-t-0">
          <div className="sm:text-right">
            <div className="text-xs font-medium text-slate-400">Total Net Cash</div>
            <div className={`text-xl sm:text-2xl font-extrabold ${currentCash < 0 ? 'text-rose-600' : 'text-slate-900'}`}>
              AED {currentCash.toLocaleString(undefined, { minimumFractionDigits: 2 })}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onClearTransactions && register !== 'supermarket' && registerTransactionsCount > 0 && (
              <button
                onClick={() => setIsClearConfirmOpen(true)}
                className="flex-1 sm:flex-none justify-center px-3.5 py-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-semibold text-xs sm:text-sm transition flex items-center whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-4 h-4 mr-1.5 shrink-0" />
                <span>
                  {register === 'ticket_counter' ? 'Clear Counter' : 'Clear All'}
                </span>
              </button>
            )}
            {onOpenMultiEntryModal && (
              <button
                type="button"
                onClick={onOpenMultiEntryModal}
                className="flex-1 sm:flex-none justify-center px-3.5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold text-xs sm:text-sm transition shadow-sm flex items-center whitespace-nowrap shrink-0"
              >
                <Table2 className="w-4 h-4 mr-1.5 shrink-0 text-emerald-400" /> Excel Sheet Entry
              </button>
            )}
            <button
              onClick={onOpenAddModal}
              className="flex-1 sm:flex-none justify-center px-4 py-2.5 rounded-xl bg-indigo-500 hover:bg-indigo-600 text-white font-semibold text-xs sm:text-sm transition shadow-sm flex items-center whitespace-nowrap shrink-0"
            >
              <PlusCircle className="w-4 h-4 mr-1.5 shrink-0" /> Add Entry
            </button>
          </div>
        </div>
      </div>

      {register === 'ticket_counter' && onAddTransaction && (
        <TicketCounterAdvancePanel
          transactions={safeTransactions}
          staffMembers={staffMembers}
          chartAccounts={chartAccounts}
          staffExpenseAdvances={staffExpenseAdvances}
          onAddTransaction={onAddTransaction}
          onUpdateTransaction={onUpdateTransaction}
          onOpenEditModal={onOpenEditModal}
          onDeleteTransaction={onDeleteTransaction}
        />
      )}

      {/* Duplicate Entry Alert Banner */}
      {duplicateIds.size > 0 && (
        <div className="bg-amber-50 border-2 border-amber-300 rounded-2xl px-4 py-3 text-xs sm:text-sm text-amber-950 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 shadow-sm">
          <div className="flex items-start sm:items-center gap-2.5">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5 sm:mt-0" />
            <div>
              <span className="font-bold">Duplicate Entry Alert:</span> {duplicateIds.size} entries in {register === 'all' ? 'the ledger' : title} have matching date, amount, and description.
            </div>
          </div>
          <button
            type="button"
            onClick={() => setOnlyDuplicates((prev) => !prev)}
            className={`self-start sm:self-auto px-3.5 py-1.5 rounded-xl font-bold text-xs transition shrink-0 ${
              onlyDuplicates
                ? 'bg-amber-700 text-white'
                : 'bg-amber-200 hover:bg-amber-300 text-amber-950'
            }`}
          >
            {onlyDuplicates ? 'Show All Entries' : `Show ${duplicateIds.size} Duplicates`}
          </button>
        </div>
      )}

      {/* Filters & Search */}
      <div className="bg-white rounded-2xl p-3.5 sm:p-4 border border-slate-200 shadow-sm flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 flex-1">
          <div className="relative w-full sm:w-80">
            <Search className="absolute left-3.5 top-3 w-4 h-4 text-slate-400" />
            <input
              type="text"
              placeholder="Search description, category, or amount..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-10 pr-8 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm focus:outline-none focus:border-emerald-500"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-2.5 p-0.5 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="relative w-full sm:w-52">
            <span className="absolute left-3 top-2.5 text-[11px] font-bold text-slate-400 pointer-events-none">
              AED
            </span>
            <input
              type="text"
              inputMode="decimal"
              placeholder="Amount (e.g. 2200, 100-500)"
              title="Filter by exact amount (2200), range (100-500), or comparison (>500, <200)"
              value={amountQuery}
              onChange={(e) => setAmountQuery(e.target.value)}
              className="w-full pl-11 pr-8 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm tabular-nums focus:outline-none focus:border-emerald-500"
            />
            {amountQuery && (
              <button
                type="button"
                onClick={() => setAmountQuery('')}
                aria-label="Clear amount filter"
                className="absolute right-2.5 top-2.5 p-0.5 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center space-x-2 w-full lg:w-auto">
          <span className="text-xs text-slate-500 font-medium whitespace-nowrap">Type:</span>
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="w-full lg:w-auto px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm font-medium text-slate-700 focus:outline-none focus:border-emerald-500"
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

      {/* Mobile Cards View (Galaxy S22 Ultra & phones) */}
      <div className="md:hidden space-y-3">
        {filteredTransactions.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-slate-400">
            <AlertCircle className="w-8 h-8 mx-auto text-slate-300 mb-2" />
            No transactions found matching filter criteria.
          </div>
        ) : (
          filteredTransactions.map((tx) => {
            const isOutflow = tx.type === 'expense' || tx.type === 'shortage' || tx.type === 'transfer';
            return (
              <div
                key={tx.id}
                className={`bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3 ${tx.status === 'reversed' ? 'opacity-60' : ''}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 mb-1">
                      <span className="font-mono text-xs text-slate-500">{tx.date}</span>
                      <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                        tx.advanceAction === 'advance_given'
                          ? 'bg-sky-50 text-sky-700'
                          : tx.advanceAction === 'bill_against_advance'
                            ? 'bg-violet-50 text-violet-700'
                            : tx.advanceAction === 'advance_returned'
                              ? 'bg-emerald-50 text-emerald-700'
                              : tx.register === 'ticket_counter'
                                ? 'bg-indigo-50 text-indigo-700'
                                : tx.register === 'bank_payment'
                                  ? 'bg-blue-50 text-blue-700'
                                  : tx.register === 'general'
                                    ? 'bg-amber-50 text-amber-800'
                                    : 'bg-emerald-50 text-emerald-700'
                      }`}>
                        {tx.advanceAction === 'advance_given'
                          ? 'Advance Asset'
                          : tx.advanceAction === 'bill_against_advance'
                            ? 'Advance Bill'
                            : tx.advanceAction === 'advance_returned'
                              ? 'Advance Return'
                              : tx.register === 'ticket_counter'
                                ? 'Ticket Counter'
                                : tx.register === 'bank_payment'
                                  ? 'Bank Payment'
                                  : tx.register === 'general'
                                    ? 'Owner / General'
                                    : 'Supermarket'}
                      </span>
                      {duplicateIds.has(tx.id) && (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
                          Duplicate
                        </span>
                      )}
                      {tx.status === 'reversed' && (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-50 text-rose-700">
                          reversed
                        </span>
                      )}
                      {tx.syncStatus === 'pending' && (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
                          Pending Sync
                        </span>
                      )}
                    </div>
                    <h3 className={`font-semibold text-sm text-slate-900 break-words ${tx.status === 'reversed' ? 'line-through' : ''}`}>
                      {tx.description}
                    </h3>
                  </div>

                  <div className={`text-right font-extrabold text-sm whitespace-nowrap shrink-0 ${
                    isOutflow ? 'text-rose-600' : 'text-emerald-600'
                  }`}>
                    {isOutflow ? '-' : '+'}AED {(tx.amount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-medium">
                      {tx.category}
                    </span>
                    {tx.subCategory && (
                      <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 font-medium">
                        {tx.subCategory}
                      </span>
                    )}
                    {tx.staffName && (
                      <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200 font-medium">
                        Staff: {tx.staffName}
                      </span>
                    )}
                    {tx.advanceTransactionId && (tx.advanceAction === 'bill_against_advance' || tx.advanceAction === 'advance_returned') && (
                      <span className="px-2 py-0.5 rounded-md bg-sky-50 text-sky-700 font-mono text-[10px] font-semibold">
                        vs {tx.advanceTransactionId}
                      </span>
                    )}
                  </div>
                  <span className="text-slate-500 capitalize">{tx.type.replace('_', ' ')}</span>
                </div>

                <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedTxForJournal(tx)}
                    className="flex-1 min-w-[70px] inline-flex items-center justify-center py-2 px-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition"
                  >
                    <History className="w-3.5 h-3.5 mr-1" /> Journal
                  </button>

                  {tx.status === 'posted' && (
                    <button
                      type="button"
                      onClick={() => onOpenEditModal(tx)}
                      className="flex-1 min-w-[70px] inline-flex items-center justify-center py-2 px-2.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-semibold transition"
                    >
                      <Edit3 className="w-3.5 h-3.5 mr-1" /> Edit
                    </button>
                  )}

                  {tx.status === 'posted' && (
                    <button
                      type="button"
                      onClick={() => onReverseTransaction(tx.id)}
                      className="flex-1 min-w-[75px] inline-flex items-center justify-center py-2 px-2.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-700 text-xs font-semibold transition"
                    >
                      <RotateCcw className="w-3.5 h-3.5 mr-1" /> Reverse
                    </button>
                  )}

                  {onDeleteTransaction && (
                    <button
                      type="button"
                      onClick={() => setTxPendingDelete(tx)}
                      className="flex-1 min-w-[70px] inline-flex items-center justify-center py-2 px-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold transition"
                    >
                      <Trash2 className="w-3.5 h-3.5 mr-1" /> Delete
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Desktop Transactions Table */}
      <div className="hidden md:block bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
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
                filteredTransactions.map((tx) => {
                  const isDupRow = duplicateIds.has(tx.id);
                  return (
                  <tr key={tx.id} className={`hover:bg-slate-50/80 transition ${isDupRow ? 'bg-amber-50/60' : ''} ${tx.status === 'reversed' ? 'opacity-50 line-through' : ''}`}>
                    <td className="py-3 px-4 font-mono text-xs text-slate-600 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <span>{tx.date}</span>
                        {isDupRow && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-300 text-[10px] font-sans font-bold">
                            Dup
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                        tx.advanceAction === 'advance_given'
                          ? 'bg-sky-50 text-sky-700'
                          : tx.advanceAction === 'bill_against_advance'
                            ? 'bg-violet-50 text-violet-700'
                            : tx.advanceAction === 'advance_returned'
                              ? 'bg-emerald-50 text-emerald-700'
                              : tx.register === 'ticket_counter'
                                ? 'bg-indigo-50 text-indigo-700'
                                : tx.register === 'bank_payment'
                                  ? 'bg-blue-50 text-blue-700'
                                  : tx.register === 'general'
                                    ? 'bg-amber-50 text-amber-800'
                                    : 'bg-emerald-50 text-emerald-700'
                      }`}>
                        {tx.advanceAction === 'advance_given'
                          ? 'Advance Asset'
                          : tx.advanceAction === 'bill_against_advance'
                            ? 'Advance Bill'
                            : tx.advanceAction === 'advance_returned'
                              ? 'Advance Return'
                              : tx.register === 'ticket_counter'
                                ? 'Ticket Counter'
                                : tx.register === 'bank_payment'
                                  ? 'Bank Payment'
                                  : tx.register === 'general'
                                    ? 'Owner / General'
                                    : 'Supermarket'}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-medium text-slate-900">{tx.description}</td>
                    <td className="py-3 px-4 text-slate-600">
                      <div className="flex flex-col items-start gap-1">
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-xs font-medium">
                          {tx.category}
                        </span>
                        {tx.subCategory && (
                          <span className="text-[11px] font-medium text-indigo-700">
                            {tx.subCategory}
                          </span>
                        )}
                        {tx.staffName && (
                          <span className="text-[11px] font-medium text-amber-800">
                            Staff: {tx.staffName}
                          </span>
                        )}
                        {tx.advanceTransactionId && (tx.advanceAction === 'bill_against_advance' || tx.advanceAction === 'advance_returned') && (
                          <span className="text-[10px] font-mono font-semibold text-sky-700">
                            Settled vs {tx.advanceTransactionId}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-slate-600 capitalize text-xs">{tx.type.replace('_', ' ')}</td>
                    <td className={`py-3 px-4 text-right font-bold whitespace-nowrap ${
                      tx.type === 'expense' || tx.type === 'shortage' || tx.type === 'transfer' ? 'text-rose-600' : 'text-emerald-600'
                    }`}>
                      AED {(tx.amount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </td>
                    <td className="py-3 px-4 text-center">
                      <div className="inline-flex flex-col items-center gap-1">
                        <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                          tx.status === 'posted' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                        }`}>
                          {tx.status}
                        </span>
                        {tx.syncStatus === 'pending' && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300 whitespace-nowrap">
                            Pending Sync
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-center whitespace-nowrap">
                      <div className="inline-flex items-center space-x-1.5">
                        <button
                          onClick={() => setSelectedTxForJournal(tx)}
                          title="View Double-Entry Journal"
                          className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 transition"
                        >
                          <History className="w-4 h-4" />
                        </button>
                        {tx.status === 'posted' && (
                          <button
                            onClick={() => onOpenEditModal(tx)}
                            title="Edit Transaction"
                            className="p-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-600 transition"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                        )}
                        {tx.status === 'posted' && (
                          <button
                            onClick={() => onReverseTransaction(tx.id)}
                            title="Reverse Transaction (Audit Safe)"
                            className="p-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-600 transition"
                          >
                            <RotateCcw className="w-4 h-4" />
                          </button>
                        )}
                        {onDeleteTransaction && (
                          <button
                            onClick={() => setTxPendingDelete(tx)}
                            title="Delete Entry"
                            className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 transition"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Journal Entry Modal */}
      {selectedTxForJournal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white rounded-t-2xl sm:rounded-2xl max-w-lg w-full max-h-[90dvh] overflow-y-auto p-5 sm:p-6 shadow-2xl border border-slate-200 animate-in fade-in zoom-in duration-200">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base sm:text-lg font-bold text-slate-900 flex items-center">
                <History className="w-5 h-5 mr-2 text-emerald-600 shrink-0" /> Double-Entry Audit Breakdown
              </h3>
              <button
                onClick={() => setSelectedTxForJournal(null)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4 text-sm">
              <div className="bg-slate-50 p-4 rounded-xl border border-slate-100 space-y-1">
                <div className="text-xs text-slate-400 font-mono break-all">Transaction ID: {selectedTxForJournal.id}</div>
                <div className="font-semibold text-slate-900">{selectedTxForJournal.description}</div>
                <div className="text-xs text-slate-600">Date: {selectedTxForJournal.date} | Register: {selectedTxForJournal.register}</div>
              </div>

              <div>
                <h4 className="text-xs font-semibold uppercase text-slate-400 mb-2">Journal Entry Lines (Debit = Credit)</h4>
                <div className="space-y-2">
                  {selectedTxForJournal.journalEntries?.map((je, idx) => (
                    <div key={idx} className="bg-slate-900 text-white p-3 rounded-xl font-mono text-xs flex justify-between items-center gap-2">
                      <div className="min-w-0">
                        <div className="text-emerald-400 break-words">Debit: {je.debitAccount}</div>
                        <div className="text-slate-400 break-words">Credit: {je.creditAccount}</div>
                      </div>
                      <div className="text-sm sm:text-base font-bold text-white whitespace-nowrap shrink-0">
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

      {/* Single Entry Delete Confirmation Modal */}
      {txPendingDelete && onDeleteTransaction && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white rounded-t-2xl sm:rounded-2xl max-w-md w-full max-h-[90dvh] overflow-y-auto p-5 sm:p-6 shadow-2xl border border-slate-200">
            <div className="flex items-center space-x-3 mb-3">
              <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <h3 className="text-lg font-bold text-slate-900">Delete This Entry?</h3>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-xs space-y-1 mb-4">
              <div className="font-semibold text-slate-900 text-sm">{txPendingDelete.description}</div>
              <div className="text-slate-600">
                {txPendingDelete.date} &bull; {txPendingDelete.category}
              </div>
              <div className="font-bold text-rose-600 text-sm">
                AED {(txPendingDelete.amount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
              </div>
            </div>

            <p className="text-xs text-slate-500 mb-5">
              This will permanently remove this transaction from the ledger and recalculate register balances.
            </p>

            <div className="flex justify-end space-x-3">
              <button
                type="button"
                onClick={() => setTxPendingDelete(null)}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium text-sm transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  onDeleteTransaction(txPendingDelete.id);
                  setTxPendingDelete(null);
                }}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-semibold text-sm transition"
              >
                Confirm Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Clear Transactions Confirmation Modal */}
      {isClearConfirmOpen && onClearTransactions && register !== 'supermarket' && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white rounded-t-2xl sm:rounded-2xl max-w-md w-full max-h-[90dvh] overflow-y-auto p-5 sm:p-6 shadow-2xl border border-slate-200">
            <div className="flex items-center space-x-3 mb-3">
              <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <h3 className="text-lg font-bold text-slate-900">
                {register === 'ticket_counter'
                  ? 'Remove Ticket Counter Entries?'
                  : 'Remove All Transactions?'}
              </h3>
            </div>

            <p className="text-sm text-slate-600 mb-6">
              {register === 'all'
                ? `This will permanently remove all ${registerTransactionsCount} transactions across every register.`
                : `This will permanently remove all ${registerTransactionsCount} entries from Ticket Counter.`}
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
