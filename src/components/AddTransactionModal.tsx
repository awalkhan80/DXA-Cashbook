import React, { useState, useEffect } from 'react';
import { Transaction, TransactionType } from '../types/accounting';
import { calculateBalances } from '../utils/accountingEngine';
import { PlusCircle, AlertTriangle, Edit3 } from 'lucide-react';

interface AddTransactionModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAddTransaction: (tx: Omit<Transaction, 'id' | 'timestamp' | 'status' | 'journalEntries'>) => void;
  onUpdateTransaction?: (id: string, updated: Partial<Transaction>) => void;
  transactions: Transaction[];
  editingTransaction?: Transaction | null;
}

export const AddTransactionModal: React.FC<AddTransactionModalProps> = ({
  isOpen,
  onClose,
  onAddTransaction,
  onUpdateTransaction,
  transactions,
  editingTransaction
}) => {
  if (!isOpen) return null;

  const [register, setRegister] = useState<'ticket_counter' | 'supermarket'>('ticket_counter');
  const [type, setType] = useState<TransactionType>('receipt');
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('Sales');
  const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
  const [allowNegative, setAllowNegative] = useState(false);

  useEffect(() => {
    if (editingTransaction) {
      setRegister(editingTransaction.register === 'ticket_counter' ? 'ticket_counter' : 'supermarket');
      setType(editingTransaction.type);
      setAmount(String(editingTransaction.amount));
      setDescription(editingTransaction.description);
      setCategory(editingTransaction.category);
      setDate(editingTransaction.date);
    } else {
      setRegister('ticket_counter');
      setType('receipt');
      setAmount('');
      setDescription('');
      setCategory('Sales');
      setDate(new Date().toISOString().split('T')[0]);
    }
  }, [editingTransaction, isOpen]);

  const balances = calculateBalances(transactions);
  const currentCash = register === 'ticket_counter' ? balances.ticketCounterCash : balances.supermarketCash;
  const numAmount = Number(amount) || 0;

  let effectiveCash = currentCash;
  if (editingTransaction && (editingTransaction.type === 'expense' || editingTransaction.type === 'shortage' || editingTransaction.type === 'transfer')) {
    effectiveCash += editingTransaction.amount;
  }

  const willBeNegative = (type === 'expense' || type === 'shortage' || type === 'transfer') && (effectiveCash - numAmount < 0);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (numAmount <= 0) return;
    if (willBeNegative && !allowNegative) return;

    let source = register === 'ticket_counter' ? 'Ticket Counter Cash' : 'Supermarket Cash';
    let target = category;
    if (type === 'bank_withdrawal') {
      source = 'Bank Account';
      target = register === 'ticket_counter' ? 'Ticket Counter Cash' : 'Supermarket Cash';
    } else if (type === 'counter_collection') {
      source = category || 'Café Collections';
      target = register === 'ticket_counter' ? 'Ticket Counter Cash' : 'Supermarket Cash';
    } else if (type === 'transfer') {
      target = register === 'ticket_counter' ? 'Supermarket Cash' : 'Ticket Counter Cash';
    } else if (type === 'opening_balance') {
      source = 'Opening Balance Equity';
      target = register === 'ticket_counter' ? 'Ticket Counter Cash' : 'Supermarket Cash';
    }

    if (editingTransaction && onUpdateTransaction) {
      onUpdateTransaction(editingTransaction.id, {
        date,
        register,
        type,
        sourceAccount: source,
        targetAccount: target,
        amount: numAmount,
        description: description || `${type.replace('_', ' ')} entry`,
        category,
        totalPaid: numAmount,
        vatStatus: 'no_vat',
        vatPercentage: 0,
        vatAmount: 0
      });
    } else {
      onAddTransaction({
        date,
        register,
        type,
        sourceAccount: source,
        targetAccount: target,
        amount: numAmount,
        description: description || `${type.replace('_', ' ')} entry`,
        category,
        vatStatus: 'no_vat',
        vatPercentage: 0,
        vatAmount: 0,
        totalPaid: numAmount,
        createdBy: 'User'
      });
    }

    onClose();
  };

  return (
    <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 animate-in fade-in zoom-in duration-200">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-bold text-slate-900 flex items-center">
            {editingTransaction ? (
              <span className="flex items-center">
                <Edit3 className="w-5 h-5 mr-2 text-indigo-600" /> Edit Financial Transaction
              </span>
            ) : (
              <span className="flex items-center">
                <PlusCircle className="w-5 h-5 mr-2 text-emerald-600" /> Record Financial Transaction
              </span>
            )}
          </h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600 text-lg font-bold">&times;</button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 text-sm">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold uppercase text-slate-500 mb-1">Cash Register</label>
              <select
                value={register}
                onChange={(e) => setRegister(e.target.value as any)}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 font-medium focus:outline-none focus:border-emerald-500"
              >
                <option value="ticket_counter">Ticket Counter Cash</option>
                <option value="supermarket">Supermarket Cash</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase text-slate-500 mb-1">Transaction Type</label>
              <select
                value={type}
                onChange={(e) => setType(e.target.value as any)}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 font-medium focus:outline-none focus:border-emerald-500"
              >
                <option value="receipt">Receipt / Sale</option>
                <option value="expense">Expense</option>
                <option value="bank_withdrawal">Bank Withdrawal</option>
                <option value="counter_collection">Counter Collection</option>
                <option value="transfer">Inter-Register Transfer</option>
                <option value="opening_balance">Opening Balance</option>
                <option value="shortage">Cash Shortage</option>
                <option value="surplus">Cash Surplus</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase text-slate-500 mb-1">Amount (AED)</label>
            <input
              type="number"
              step="0.01"
              placeholder="0.00"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              required
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 font-medium focus:outline-none focus:border-emerald-500"
            />
          </div>

          {willBeNegative && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 flex items-start space-x-2 text-amber-800 text-xs">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <span className="font-bold">Negative Balance Warning:</span> This transaction will result in a negative cash balance for the register.
                <label className="flex items-center mt-2 font-semibold">
                  <input
                    type="checkbox"
                    checked={allowNegative}
                    onChange={(e) => setAllowNegative(e.target.checked)}
                    className="mr-2 rounded border-amber-300 text-emerald-600"
                  />
                  Explicitly approve negative balance
                </label>
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold uppercase text-slate-500 mb-1">Accounting Category / Account</label>
            <input
              type="text"
              placeholder="e.g. Café Expenses, Buggy Petrol, Supermarket Petty Cash..."
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              required
              className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 font-medium focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase text-slate-500 mb-1">Date</label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              required
              className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 font-medium focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase text-slate-500 mb-1">Description / Particulars</label>
            <input
              type="text"
              placeholder="Transaction description..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 font-medium focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div className="pt-4 border-t border-slate-100 flex justify-end space-x-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 font-medium hover:bg-slate-200"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={willBeNegative && !allowNegative}
              className="px-5 py-2 rounded-xl bg-emerald-600 text-white font-semibold hover:bg-emerald-500 disabled:opacity-50"
            >
              {editingTransaction ? 'Save Changes' : 'Post Transaction'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
