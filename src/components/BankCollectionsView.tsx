import React, { useMemo, useRef, useState } from 'react';
import { Transaction } from '../types/accounting';
import { findDuplicateMatches } from '../utils/accountingEngine';
import { createClientRequestId } from '../services/firestoreLedger';
import { Landmark, Coffee, Camera, Popcorn, IceCream, GlassWater, Sparkles, ArrowRight, AlertTriangle, Loader2, RefreshCw } from 'lucide-react';

interface BankCollectionsViewProps {
  transactions: Transaction[];
  onAddTransaction: (
    tx: Omit<Transaction, 'id' | 'timestamp' | 'status' | 'journalEntries'>,
    clientRequestId: string
  ) => Promise<void>;
}

export const BankCollectionsView: React.FC<BankCollectionsViewProps> = ({ transactions, onAddTransaction }) => {
  const [selectedCounter, setSelectedCounter] = useState('Café Collections');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
  const [description, setDescription] = useState('');
  const [allowDuplicate, setAllowDuplicate] = useState(false);
  const [dupError, setDupError] = useState('');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const clientRequestIdRef = useRef<string>(createClientRequestId('col'));
  const submitLockRef = useRef<boolean>(false);

  const counters = [
    { name: 'Café Collections', icon: Coffee, desc: 'Café counter cash transfer', register: 'supermarket' as const },
    { name: 'Photo Studio Collections', icon: Camera, desc: 'Photo studio cash collection', register: 'supermarket' as const },
    { name: 'Popcorn Collections', icon: Popcorn, desc: 'Popcorn counter revenue', register: 'supermarket' as const },
    { name: 'Ice Cream Collections', icon: IceCream, desc: 'Ice cream counter revenue', register: 'supermarket' as const },
    { name: 'Juice Collections', icon: GlassWater, desc: 'Juice bar collections', register: 'supermarket' as const },
    { name: 'Necklace Collections', icon: Sparkles, desc: 'Necklace counter sales transfer', register: 'supermarket' as const },
  ];

  const duplicateMatches = useMemo(() => {
    const amt = Number(amount) || 0;
    if (amt <= 0) return { exact: [], possible: [] };
    const counterObj = counters.find(c => c.name === selectedCounter);
    return findDuplicateMatches(
      {
        date,
        register: counterObj ? counterObj.register : 'supermarket',
        type: 'counter_collection',
        amount: amt,
        category: 'Counter Collections',
        description: description.trim() || `Transfer from ${selectedCounter}`,
      },
      transactions
    );
  }, [date, selectedCounter, amount, description, transactions]);

  const dupList = [...duplicateMatches.exact, ...duplicateMatches.possible];

  const submitCollection = async () => {
    if (submitLockRef.current) return;
    if (!amount || Number(amount) <= 0) return;

    if (dupList.length > 0 && !allowDuplicate) {
      setDupError('Duplicate collection alert: tick "Allow posting this duplicate collection" below to continue.');
      return;
    }

    const counterObj = counters.find(c => c.name === selectedCounter);
    submitLockRef.current = true;
    setIsSaving(true);
    setSaveError(null);
    try {
      await onAddTransaction(
        {
          date,
          register: counterObj ? counterObj.register : 'supermarket',
          type: 'counter_collection',
          sourceAccount: selectedCounter,
          targetAccount: 'Supermarket Cash',
          amount: Number(amount),
          description: description || `Transfer from ${selectedCounter}`,
          category: 'Counter Collections',
          vatStatus: 'no_vat',
          vatPercentage: 0,
          vatAmount: 0,
          totalPaid: Number(amount),
          createdBy: 'User',
        },
        clientRequestIdRef.current
      );

      clientRequestIdRef.current = createClientRequestId('col');
      setAmount('');
      setDescription('');
      setAllowDuplicate(false);
      setDupError('');
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : 'Failed to save collection to database.'
      );
    } finally {
      submitLockRef.current = false;
      setIsSaving(false);
    }
  };

  const handleSubmitCollection = (e: React.FormEvent) => {
    e.preventDefault();
    void submitCollection();
  };

  const collectionTxs = transactions.filter(t => t.type === 'counter_collection' || t.type === 'bank_withdrawal');

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm">
        <div className="flex items-center space-x-3 mb-2">
          <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
            <Landmark className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-slate-900">Bank Withdrawals & Counter Collections</h2>
            <p className="text-xs text-slate-500">
              Treat counter collections as internal clearing transfers to prevent double-counting business revenue.
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Collection Form */}
        <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm">
          <h3 className="text-base font-bold text-slate-900 mb-4">Record Counter Collection</h3>
          <form onSubmit={handleSubmitCollection} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold uppercase text-slate-500 mb-1.5">Select Counter Source</label>
              <select
                value={selectedCounter}
                onChange={(e) => setSelectedCounter(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm font-medium focus:outline-none focus:border-emerald-500"
              >
                {counters.map((c) => (
                  <option key={c.name} value={c.name}>{c.name}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase text-slate-500 mb-1.5">Collection Amount (AED)</label>
              <input
                type="number"
                step="0.01"
                placeholder="0.00"
                value={amount}
                onChange={(e) => { setAmount(e.target.value); setSaveError(null); }}
                required
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm font-medium focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase text-slate-500 mb-1.5">Date</label>
              <input
                type="date"
                value={date}
                onChange={(e) => { setDate(e.target.value); setSaveError(null); }}
                required
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm font-medium focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase text-slate-500 mb-1.5">Description / Reference</label>
              <input
                type="text"
                placeholder="Daily shift collection..."
                value={description}
                onChange={(e) => { setDescription(e.target.value); setSaveError(null); }}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm font-medium focus:outline-none focus:border-emerald-500"
              />
            </div>

            {dupList.length > 0 && (
              <div className="bg-amber-50 border-2 border-amber-300 rounded-xl p-3 text-xs text-amber-950 space-y-2">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div className="flex-1 min-w-0">
                    <div className="font-bold text-amber-900">
                      Duplicate Collection Alert ({dupList.length} match)
                    </div>
                    <div className="text-[11px] text-amber-800 mt-0.5">
                      {dupList[0].date} &bull; {dupList[0].description} &mdash; AED {(Number(dupList[0].amount) || 0).toFixed(2)}
                    </div>
                    <label className="flex items-center mt-2 font-semibold text-amber-900 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={allowDuplicate}
                        onChange={(e) => { setAllowDuplicate(e.target.checked); setDupError(''); }}
                        className="mr-2 w-4 h-4 rounded border-amber-400 text-amber-600"
                      />
                      Allow posting this duplicate collection
                    </label>
                  </div>
                </div>
              </div>
            )}

            {dupError && (
              <div className="bg-rose-50 border border-rose-200 text-rose-700 rounded-xl px-3 py-2 text-xs font-semibold">
                {dupError}
              </div>
            )}

            {saveError && (
              <div className="bg-rose-50 border border-rose-300 text-rose-800 rounded-xl p-3 text-xs space-y-2">
                <div className="font-bold">{saveError}</div>
                <button
                  type="button"
                  onClick={() => void submitCollection()}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-600 text-white font-bold"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Retry Save
                </button>
              </div>
            )}

            <button
              type="submit"
              disabled={isSaving}
              className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-semibold text-sm transition shadow-md shadow-emerald-900/20 inline-flex items-center justify-center gap-2"
            >
              {isSaving && <Loader2 className="w-4 h-4 animate-spin" />}
              {isSaving ? 'Saving...' : 'Post Counter Collection'}
            </button>
          </form>
        </div>

        {/* Counter Grid Options */}
        <div className="lg:col-span-2 space-y-4">
          <h3 className="text-base font-bold text-slate-900">Supported Counter Accounts</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {counters.map((c) => {
              const Icon = c.icon;
              return (
                <div key={c.name} className="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm flex items-center space-x-4">
                  <div className="w-12 h-12 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
                    <Icon className="w-6 h-6" />
                  </div>
                  <div>
                    <h4 className="font-bold text-slate-900 text-sm">{c.name}</h4>
                    <p className="text-xs text-slate-500">{c.desc}</p>
                    <span className="inline-flex items-center text-xs text-emerald-600 font-semibold mt-1">
                      Target: Supermarket Cash <ArrowRight className="w-3 h-3 ml-1" />
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm mt-6">
            <h3 className="text-base font-bold text-slate-900 mb-3">Recent Bank & Counter Transfers</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-slate-400 font-medium text-xs">
                    <th className="pb-2">Date</th>
                    <th className="pb-2">Source</th>
                    <th className="pb-2">Target</th>
                    <th className="pb-2 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-50">
                  {collectionTxs.slice(0, 5).map(t => (
                    <tr key={t.id}>
                      <td className="py-2.5 font-mono text-xs text-slate-600">{t.date}</td>
                      <td className="py-2.5 text-slate-900 font-medium">{t.sourceAccount}</td>
                      <td className="py-2.5 text-slate-600">{t.targetAccount}</td>
                      <td className="py-2.5 text-right font-semibold text-emerald-600">AED {t.amount.toLocaleString()}</td>
                    </tr>
                  ))}
                  {collectionTxs.length === 0 && (
                    <tr>
                      <td colSpan={4} className="py-6 text-center text-slate-400">No bank or collection entries recorded yet.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
