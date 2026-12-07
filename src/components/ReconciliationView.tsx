import React, { useState } from 'react';
import { Transaction } from '../types/accounting';
import { calculateBalances } from '../utils/accountingEngine';
import { Scale, AlertTriangle, CheckCircle, PlusCircle } from 'lucide-react';

interface ReconciliationViewProps {
  transactions: Transaction[];
  onAddTransaction: (tx: Omit<Transaction, 'id' | 'timestamp' | 'status' | 'journalEntries'>) => void;
}

export const ReconciliationView: React.FC<ReconciliationViewProps> = ({ transactions, onAddTransaction }) => {
  const [register, setRegister] = useState<'ticket_counter' | 'supermarket'>('ticket_counter');
  const [actualCashCount, setActualCashCount] = useState('');
  const [notes, setNotes] = useState('');
  const [date, setDate] = useState(new Date().toISOString().split('T')[0]);

  const balances = calculateBalances(transactions);
  const expectedCash = register === 'ticket_counter' ? balances.ticketCounterCash : balances.supermarketCash;
  const actual = Number(actualCashCount) || 0;
  const difference = actual - expectedCash;

  const handleRecordAdjustment = (type: 'shortage' | 'surplus') => {
    if (Math.abs(difference) < 0.01) return;

    onAddTransaction({
      date,
      register,
      type,
      sourceAccount: register === 'ticket_counter' ? 'Ticket Counter Cash' : 'Supermarket Cash',
      targetAccount: type === 'shortage' ? 'Cash Shortage Adjustment' : 'Cash Surplus Adjustment',
      amount: Math.abs(difference),
      description: notes || `Daily cash reconciliation ${type}: Expected ${expectedCash}, Actual ${actual}`,
      category: type === 'shortage' ? 'Cash Shortage' : 'Cash Surplus',
      vatStatus: 'no_vat',
      vatPercentage: 0,
      vatAmount: 0,
      totalPaid: Math.abs(difference),
      createdBy: 'User'
    });

    setActualCashCount('');
    setNotes('');
  };

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm flex items-center justify-between">
        <div className="flex items-center space-x-3">
          <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
            <Scale className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-slate-900">Daily Cash Reconciliation & Count</h2>
            <p className="text-xs text-slate-500">Compare expected ledger cash with physical drawer count and record authorized shortage or surplus adjustments.</p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {/* Input Card */}
        <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm space-y-4 md:col-span-1">
          <h3 className="text-base font-bold text-slate-900">Reconciliation Setup</h3>

          <div>
            <label className="block text-xs font-semibold uppercase text-slate-500 mb-1.5">Register</label>
            <select
              value={register}
              onChange={(e) => setRegister(e.target.value as any)}
              className="w-full px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm font-medium focus:outline-none focus:border-emerald-500"
            >
              <option value="ticket_counter">Ticket Counter Cash</option>
              <option value="supermarket">Supermarket Cash</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase text-slate-500 mb-1.5">Reconciliation Date</label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm font-medium focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase text-slate-500 mb-1.5">Physical Cash Count (AED)</label>
            <input
              type="number"
              step="0.01"
              placeholder="0.00"
              value={actualCashCount}
              onChange={(e) => setActualCashCount(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm font-medium focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase text-slate-500 mb-1.5">Audit Notes / Explanation</label>
            <textarea
              rows={3}
              placeholder="Reason for discrepancy if any..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm font-medium focus:outline-none focus:border-emerald-500"
            ></textarea>
          </div>
        </div>

        {/* Results Analysis */}
        <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm space-y-6 md:col-span-2 flex flex-col justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900 mb-4">Reconciliation Discrepancy Analysis</h3>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="bg-slate-50 p-4 rounded-xl border border-slate-100">
                <span className="text-xs text-slate-500 font-medium">Expected Ledger Cash</span>
                <div className="text-xl font-bold text-slate-900 mt-1">AED {expectedCash.toLocaleString(undefined, { minimumFractionDigits: 2 })}</div>
              </div>

              <div className="bg-slate-50 p-4 rounded-xl border border-slate-100">
                <span className="text-xs text-slate-500 font-medium">Physical Cash Count</span>
                <div className="text-xl font-bold text-blue-600 mt-1">AED {actual.toLocaleString(undefined, { minimumFractionDigits: 2 })}</div>
              </div>

              <div className={`p-4 rounded-xl border ${
                difference < 0 ? 'bg-rose-50 border-rose-100 text-rose-700' : difference > 0 ? 'bg-emerald-50 border-emerald-100 text-emerald-700' : 'bg-slate-50 border-slate-100 text-slate-700'
              }`}>
                <span className="text-xs font-medium opacity-80">Cash Difference</span>
                <div className="text-xl font-extrabold mt-1">
                  {difference > 0 ? `+AED ${difference.toFixed(2)} (Surplus)` : difference < 0 ? `-AED ${Math.abs(difference).toFixed(2)} (Shortage)` : 'AED 0.00 (Matched)'}
                </div>
              </div>
            </div>

            {difference < 0 && (
              <div className="mt-6 bg-rose-50 border border-rose-200 rounded-xl p-4 flex items-start space-x-3 text-rose-800 text-xs">
                <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold">Cash Shortage Detected:</span> Physical count is lower than expected ledger cash by AED {Math.abs(difference).toFixed(2)}. You can record a shortage adjustment to align the ledger after supervisor approval.
                </div>
              </div>
            )}

            {difference > 0 && (
              <div className="mt-6 bg-emerald-50 border border-emerald-200 rounded-xl p-4 flex items-start space-x-3 text-emerald-800 text-xs">
                <CheckCircle className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold">Cash Surplus Detected:</span> Physical count is higher than expected ledger cash by AED {difference.toFixed(2)}. You can record a surplus adjustment.
                </div>
              </div>
            )}
          </div>

          <div className="pt-4 border-t border-slate-100 flex justify-end space-x-3">
            {difference < 0 && (
              <button
                onClick={() => handleRecordAdjustment('shortage')}
                className="px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-semibold text-sm transition shadow-sm"
              >
                Record Cash Shortage Adjustment
              </button>
            )}
            {difference > 0 && (
              <button
                onClick={() => handleRecordAdjustment('surplus')}
                className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-sm transition shadow-sm"
              >
                Record Cash Surplus Adjustment
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
