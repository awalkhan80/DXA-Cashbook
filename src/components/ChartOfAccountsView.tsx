import React, { useMemo, useState } from 'react';
import { Account, Transaction } from '../types/accounting';
import { createClientRequestId } from '../services/firestoreLedger';
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  Edit3,
  Loader2,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';

interface ChartOfAccountsViewProps {
  accounts: Account[];
  transactions: Transaction[];
  onSaveAccount: (account: Account) => Promise<void>;
  onDeleteAccount: (accountId: string) => Promise<void>;
}

const ACCOUNT_TYPES: { key: Account['type']; label: string; colorClass: string }[] = [
  { key: 'asset', label: 'Asset', colorClass: 'text-sky-700' },
  { key: 'liability', label: 'Liability', colorClass: 'text-amber-700' },
  { key: 'equity', label: 'Equity', colorClass: 'text-purple-700' },
  { key: 'revenue', label: 'Revenue', colorClass: 'text-emerald-700' },
  { key: 'expense', label: 'Expense', colorClass: 'text-rose-700' },
];

const REGISTER_OPTIONS = [
  { value: '', label: 'All Modules' },
  { value: 'ticket_counter', label: 'Ticket Counter' },
  { value: 'supermarket', label: 'Supermarket' },
  { value: 'bank_payment', label: 'Bank Payment' },
  { value: 'general', label: 'General / Owner Capital' },
];

function getRegisterLabel(reg?: string): string {
  return REGISTER_OPTIONS.find((r) => r.value === (reg || ''))?.label || 'All Modules';
}

export const ChartOfAccountsView: React.FC<ChartOfAccountsViewProps> = ({
  accounts,
  transactions,
  onSaveAccount,
  onDeleteAccount,
}) => {
  const [typeFilter, setTypeFilter] = useState<'all' | Account['type']>('all');
  const [searchTerm, setSearchTerm] = useState('');

  // Create new account form
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newType, setNewType] = useState<Account['type']>('expense');
  const [newRegister, setNewRegister] = useState('');

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editType, setEditType] = useState<Account['type']>('expense');
  const [editRegister, setEditRegister] = useState('');

  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const activeAccounts = useMemo(
    () => accounts.filter((a) => a.active !== false),
    [accounts]
  );

  // Live transaction count & AED total per account name
  const usageByName = useMemo(() => {
    const map = new Map<string, { count: number; total: number }>();
    for (const tx of transactions) {
      if (!tx || tx.status !== 'posted') continue;
      const amt = Number(tx.amount) || 0;
      const keys = new Set<string>([
        String(tx.category || '').trim().toLowerCase(),
        String(tx.sourceAccount || '').trim().toLowerCase(),
        String(tx.targetAccount || '').trim().toLowerCase(),
      ]);
      for (const k of keys) {
        if (!k) continue;
        const cur = map.get(k) || { count: 0, total: 0 };
        cur.count += 1;
        cur.total += amt;
        map.set(k, cur);
      }
    }
    return map;
  }, [transactions]);

  const typeCounts = useMemo(() => {
    const counts: Record<'all' | Account['type'], number> = {
      all: activeAccounts.length,
      asset: 0,
      liability: 0,
      equity: 0,
      revenue: 0,
      expense: 0,
    };
    for (const a of activeAccounts) {
      counts[a.type] += 1;
    }
    return counts;
  }, [activeAccounts]);

  const filteredAccounts = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return activeAccounts
      .filter((a) => {
        if (typeFilter !== 'all' && a.type !== typeFilter) return false;
        if (!q) return true;
        return `${a.name} ${a.type} ${getRegisterLabel(a.register)}`.toLowerCase().includes(q);
      })
      .sort((a, b) => {
        const typeCmp = a.type.localeCompare(b.type);
        if (typeCmp !== 0) return typeCmp;
        return a.name.localeCompare(b.name);
      });
  }, [activeAccounts, typeFilter, searchTerm]);

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    setErrorMsg(null);
    setSuccessMsg(null);

    const trimmed = newName.trim();
    if (!trimmed) {
      setErrorMsg('Please enter an account name.');
      return;
    }

    const dup = activeAccounts.find(
      (a) => a.name.trim().toLowerCase() === trimmed.toLowerCase()
    );
    if (dup) {
      setErrorMsg(`Account "${dup.name}" already exists.`);
      return;
    }

    setIsSaving(true);
    try {
      const acc: Account = {
        id: createClientRequestId('acc'),
        name: trimmed.slice(0, 120),
        type: newType,
        register: newRegister,
        active: true,
      };
      await onSaveAccount(acc);
      setNewName('');
      setNewType('expense');
      setNewRegister('');
      setShowCreateForm(false);
      setSuccessMsg(`Created new account "${acc.name}".`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create account.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleStartEdit = (acc: Account) => {
    setEditingId(acc.id);
    setEditName(acc.name);
    setEditType(acc.type);
    setEditRegister(acc.register || '');
    setErrorMsg(null);
    setSuccessMsg(null);
  };

  const handleSaveEdit = async (acc: Account) => {
    if (isSaving) return;
    const trimmed = editName.trim();
    if (!trimmed) {
      setErrorMsg('Account name cannot be empty.');
      return;
    }
    setIsSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const updated: Account = {
        ...acc,
        name: trimmed.slice(0, 120),
        type: editType,
        register: editRegister,
        active: true,
      };
      await onSaveAccount(updated);
      setEditingId(null);
      setSuccessMsg(`Updated account "${updated.name}".`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update account.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-start sm:items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-slate-900 text-emerald-400 flex items-center justify-center shrink-0">
            <BookOpen className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-slate-900">
              Chart of Accounts
            </h2>
            <p className="text-xs text-slate-500">
              Create new accounts or edit existing Asset, Liability, Equity, Revenue, and Expense accounts. Changes sync automatically to New Transaction dropdowns and Firebase Firestore.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setShowCreateForm((v) => !v);
            setErrorMsg(null);
            setSuccessMsg(null);
          }}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-bold shadow-sm transition whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          New Account
        </button>
      </div>

      {/* Create New Account Card */}
      {showCreateForm && (
        <form
          onSubmit={(e) => void handleCreateAccount(e)}
          className="bg-slate-50 border border-slate-300 rounded-2xl p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
        >
          <div className="sm:col-span-1">
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-600 mb-1">
              Account Name *
            </label>
            <input
              type="text"
              required
              placeholder="e.g. Staff Uniforms, Visa Fees"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-600 mb-1">
              Account Type *
            </label>
            <select
              value={newType}
              onChange={(e) => setNewType(e.target.value as Account['type'])}
              className="w-full px-3 py-2 rounded-xl bg-white border border-slate-300 text-sm font-semibold text-slate-900 focus:outline-none focus:border-emerald-500"
            >
              {ACCOUNT_TYPES.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-600 mb-1">
              Module / Register
            </label>
            <select
              value={newRegister}
              onChange={(e) => setNewRegister(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:border-emerald-500"
            >
              {REGISTER_OPTIONS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={isSaving}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition disabled:opacity-60"
            >
              {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
              Create Account
            </button>
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="px-3 py-2 rounded-xl bg-white border border-slate-300 text-slate-700 text-xs font-semibold hover:bg-slate-100"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {errorMsg && (
        <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-xl px-4 py-2.5 text-xs font-semibold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {successMsg && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl px-4 py-2.5 text-xs font-semibold flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            {successMsg}
          </span>
          <button type="button" onClick={() => setSuccessMsg(null)} className="underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Filter Bar & Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-100 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5 bg-slate-100 p-1 rounded-xl border border-slate-200">
            <button
              type="button"
              onClick={() => setTypeFilter('all')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition whitespace-nowrap tabular-nums ${
                typeFilter === 'all'
                  ? 'bg-slate-900 text-white shadow-sm'
                  : 'text-slate-700 hover:bg-white/70'
              }`}
            >
              All ({typeCounts.all})
            </button>
            {ACCOUNT_TYPES.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setTypeFilter(t.key)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition whitespace-nowrap tabular-nums ${
                  typeFilter === t.key
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'text-slate-700 hover:bg-white/70'
                }`}
              >
                {t.label} ({typeCounts[t.key]})
              </button>
            ))}
          </div>

          <div className="relative w-full lg:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              placeholder="Search accounts..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs sm:text-sm text-slate-800 focus:outline-none focus:border-emerald-500"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[700px] text-xs border-collapse">
            <thead className="bg-slate-50 text-slate-600 uppercase tracking-wider text-[11px] font-bold">
              <tr>
                <th className="border-b border-slate-200 px-3 py-2.5 w-10 text-center">#</th>
                <th className="border-b border-slate-200 px-3 py-2.5 text-left">Account Name</th>
                <th className="border-b border-slate-200 px-3 py-2.5 text-left w-32">Type</th>
                <th className="border-b border-slate-200 px-3 py-2.5 text-left w-44">Module / Register</th>
                <th className="border-b border-slate-200 px-3 py-2.5 text-right w-24">Entries</th>
                <th className="border-b border-slate-200 px-3 py-2.5 text-right w-32">Total (AED)</th>
                <th className="border-b border-slate-200 px-3 py-2.5 text-center w-28">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredAccounts.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-400 text-xs">
                    No accounts match your filter. Click <strong>New Account</strong> to create one.
                  </td>
                </tr>
              ) : (
                filteredAccounts.map((acc, idx) => {
                  const isEditing = editingId === acc.id;
                  const typeMeta =
                    ACCOUNT_TYPES.find((t) => t.key === acc.type) || ACCOUNT_TYPES[4];
                  const stats = usageByName.get(acc.name.trim().toLowerCase()) || {
                    count: 0,
                    total: 0,
                  };

                  return (
                    <tr key={acc.id} className="hover:bg-slate-50/70">
                      <td className="px-3 py-2.5 text-center text-slate-400 font-mono tabular-nums">
                        {idx + 1}
                      </td>
                      <td className="px-3 py-2.5 font-semibold text-slate-900">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-emerald-400 bg-white text-xs font-semibold"
                          />
                        ) : (
                          acc.name
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        {isEditing ? (
                          <select
                            value={editType}
                            onChange={(e) => setEditType(e.target.value as Account['type'])}
                            className="w-full px-2 py-1.5 rounded-lg border border-emerald-400 bg-white text-xs font-semibold"
                          >
                            {ACCOUNT_TYPES.map((t) => (
                              <option key={t.key} value={t.key}>
                                {t.label}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className={`font-bold ${typeMeta.colorClass}`}>
                            {typeMeta.label}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-slate-600">
                        {isEditing ? (
                          <select
                            value={editRegister}
                            onChange={(e) => setEditRegister(e.target.value)}
                            className="w-full px-2 py-1.5 rounded-lg border border-emerald-400 bg-white text-xs"
                          >
                            {REGISTER_OPTIONS.map((r) => (
                              <option key={r.value} value={r.value}>
                                {r.label}
                              </option>
                            ))}
                          </select>
                        ) : (
                          getRegisterLabel(acc.register)
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-600 tabular-nums">
                        {stats.count}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono font-semibold text-slate-900 tabular-nums">
                        {stats.total > 0
                          ? stats.total.toLocaleString(undefined, { minimumFractionDigits: 2 })
                          : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-center whitespace-nowrap">
                        {isEditing ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={isSaving}
                              onClick={() => void handleSaveEdit(acc)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-bold hover:bg-emerald-500"
                            >
                              <Check className="w-3 h-3" /> Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              className="p-1 rounded-lg bg-slate-100 text-slate-600 hover:bg-slate-200"
                              title="Cancel"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleStartEdit(acc)}
                              title="Edit account"
                              className="p-1.5 rounded-lg hover:bg-slate-200 text-slate-500 hover:text-slate-900"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void onDeleteAccount(acc.id)}
                              title="Remove account"
                              className="p-1.5 rounded-lg hover:bg-rose-100 text-slate-400 hover:text-rose-600"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
