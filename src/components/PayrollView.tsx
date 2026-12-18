import React, { useMemo, useRef, useState } from 'react';
import {
  PayrollPaymentSourceKey,
  StaffMember,
  Transaction,
} from '../types/accounting';
import {
  DEFAULT_DESIGNATION_SUGGESTIONS,
  PAYROLL_PAYMENT_SOURCES,
  getPayrollPaymentSourceKey,
  getPayrollPaymentSourceOption,
  isPayrollTransaction,
} from '../data/defaultStaff';
import { createClientRequestId } from '../services/firestoreLedger';
import { getTodayIsoDate } from '../utils/multiEntryParser';
import {
  AlertTriangle,
  Banknote,
  Calendar,
  Check,
  CheckCircle2,
  Edit3,
  Loader2,
  Plus,
  Search,
  Trash2,
  Users,
  Wallet,
  X,
} from 'lucide-react';

interface PayrollViewProps {
  transactions: Transaction[];
  staffMembers: StaffMember[];
  onAddTransaction: (
    tx: Omit<Transaction, 'id' | 'timestamp' | 'status' | 'journalEntries'>,
    clientRequestId: string
  ) => Promise<void>;
  onDeleteTransaction: (id: string) => Promise<void>;
  onOpenEditModal?: (tx: Transaction) => void;
  onSaveStaffMember: (member: StaffMember) => Promise<void>;
  onDeleteStaffMember: (staffId: string) => Promise<void>;
  isCloudBusy?: boolean;
}

type PayrollEntryKind = 'salary' | 'advance';

export const PayrollView: React.FC<PayrollViewProps> = ({
  transactions,
  staffMembers,
  onAddTransaction,
  onDeleteTransaction,
  onOpenEditModal,
  onSaveStaffMember,
  onDeleteStaffMember,
  isCloudBusy = false,
}) => {
  const todayStr = getTodayIsoDate();
  const currentMonthStr = todayStr.slice(0, 7);

  const [selectedMonth, setSelectedMonth] = useState(currentMonthStr);
  const [entryKind, setEntryKind] = useState<PayrollEntryKind>('salary');
  const [selectedStaffId, setSelectedStaffId] = useState<string>(
    staffMembers[0]?.id || 'staff_01'
  );
  const [designation, setDesignation] = useState<string>(
    staffMembers[0]?.designation || ''
  );
  const [paymentSource, setPaymentSource] =
    useState<PayrollPaymentSourceKey>('ticket_counter');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayStr);
  const [note, setNote] = useState('');

  const [isSaving, setIsSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Staff directory filter & inline add/edit
  const [sourceFilter, setSourceFilter] = useState<'all' | PayrollPaymentSourceKey>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [editingStaffId, setEditingStaffId] = useState<string | null>(null);
  const [editStaffName, setEditStaffName] = useState('');
  const [editStaffDesignation, setEditStaffDesignation] = useState('');
  const [editStaffSalary, setEditStaffSalary] = useState('');
  const [isSavingStaff, setIsSavingStaff] = useState(false);

  const [showAddStaffForm, setShowAddStaffForm] = useState(false);
  const [newStaffName, setNewStaffName] = useState('');
  const [newStaffDesignation, setNewStaffDesignation] = useState('');
  const [newStaffSalary, setNewStaffSalary] = useState('');

  const [quickStaffMode, setQuickStaffMode] = useState<'none' | 'add' | 'edit'>('none');
  const [quickStaffName, setQuickStaffName] = useState('');
  const [quickStaffDesignation, setQuickStaffDesignation] = useState('');

  const amountInputRef = useRef<HTMLInputElement | null>(null);
  const formRef = useRef<HTMLDivElement | null>(null);

  const activeStaff = useMemo(
    () => staffMembers.filter((s) => s.active !== false),
    [staffMembers]
  );

  const selectedStaff = useMemo(
    () =>
      activeStaff.find((s) => s.id === selectedStaffId) ||
      activeStaff[0] ||
      null,
    [activeStaff, selectedStaffId]
  );

  // All posted payroll entries for the selected month
  const monthPayrollTxs = useMemo(() => {
    const safe = Array.isArray(transactions) ? transactions : [];
    return safe
      .filter(
        (tx) =>
          tx &&
          tx.status === 'posted' &&
          isPayrollTransaction(tx) &&
          String(tx.date || '').startsWith(selectedMonth)
      )
      .sort((a, b) => {
        const d = String(b.date || '').localeCompare(String(a.date || ''));
        if (d !== 0) return d;
        return String(b.timestamp || '').localeCompare(String(a.timestamp || ''));
      });
  }, [transactions, selectedMonth]);

  // Filtered history table
  const filteredHistory = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return monthPayrollTxs.filter((tx) => {
      if (sourceFilter !== 'all' && getPayrollPaymentSourceKey(tx) !== sourceFilter) {
        return false;
      }
      if (!q) return true;
      const hay = `${tx.supplierName || ''} ${tx.referenceId || ''} ${tx.description || ''} ${tx.category || ''} ${tx.sourceAccount || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [monthPayrollTxs, sourceFilter, searchTerm]);

  // Monthly KPI totals
  const summary = useMemo(() => {
    let salaryPaid = 0;
    let advancePaid = 0;
    let ownerCapitalPaid = 0;
    let ticketCounterPaid = 0;
    let supermarketPaid = 0;
    let bankPaid = 0;

    for (const tx of monthPayrollTxs) {
      const amt = Number(tx.amount) || 0;
      const cat = String(tx.category || '').toLowerCase();
      if (cat.includes('advance') && !cat.includes('salary & advance')) {
        advancePaid += amt;
      } else {
        salaryPaid += amt;
      }
      const src = getPayrollPaymentSourceKey(tx);
      if (src === 'owner_capital') ownerCapitalPaid += amt;
      else if (src === 'bank_payment') bankPaid += amt;
      else if (src === 'supermarket') supermarketPaid += amt;
      else ticketCounterPaid += amt;
    }

    return {
      salaryPaid: Math.round(salaryPaid * 100) / 100,
      advancePaid: Math.round(advancePaid * 100) / 100,
      totalPaid: Math.round((salaryPaid + advancePaid) * 100) / 100,
      ownerCapitalPaid: Math.round(ownerCapitalPaid * 100) / 100,
      ticketCounterPaid: Math.round(ticketCounterPaid * 100) / 100,
      supermarketPaid: Math.round(supermarketPaid * 100) / 100,
      bankPaid: Math.round(bankPaid * 100) / 100,
      count: monthPayrollTxs.length,
    };
  }, [monthPayrollTxs]);

  // Per-staff monthly rollup
  const staffTotals = useMemo(() => {
    const map = new Map<string, { salary: number; advance: number; count: number }>();

    for (const tx of monthPayrollTxs) {
      const nameKey = String(tx.supplierName || '').trim().toLowerCase();
      if (!nameKey) continue;
      const prev = map.get(nameKey) || { salary: 0, advance: 0, count: 0 };
      const amt = Number(tx.amount) || 0;
      const cat = String(tx.category || '').toLowerCase();
      if (cat.includes('advance') && !cat.includes('salary & advance')) {
        prev.advance += amt;
      } else {
        prev.salary += amt;
      }
      prev.count += 1;
      map.set(nameKey, prev);
    }

    return map;
  }, [monthPayrollTxs]);

  const handleSelectStaff = (staffId: string) => {
    setSelectedStaffId(staffId);
    const match = activeStaff.find((s) => s.id === staffId);
    setDesignation(match?.designation || '');
    setFormError(null);
    setSuccessMsg(null);
  };

  const handleQuickPay = (member: StaffMember, kind: PayrollEntryKind) => {
    setSelectedStaffId(member.id);
    setDesignation(member.designation || '');
    setEntryKind(kind);
    if (kind === 'salary' && member.monthlySalary > 0) {
      const stats = staffTotals.get(member.name.trim().toLowerCase());
      const remaining = Math.max(
        0,
        member.monthlySalary - ((stats?.salary || 0) + (stats?.advance || 0))
      );
      setAmount(remaining > 0 ? String(Math.round(remaining * 100) / 100) : String(member.monthlySalary));
    } else {
      setAmount('');
    }
    setFormError(null);
    setSuccessMsg(null);
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    window.setTimeout(() => amountInputRef.current?.focus(), 200);
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving || isCloudBusy) return;
    setFormError(null);
    setSuccessMsg(null);

    if (!selectedStaff) {
      setFormError('Please select a staff member.');
      return;
    }

    const numericAmount = Number(amount);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setFormError('Enter a valid amount greater than 0.');
      return;
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date.trim())) {
      setFormError('Please choose a valid payment date.');
      return;
    }

    const sourceOpt = getPayrollPaymentSourceOption(paymentSource);
    const cleanDesignation = designation.trim().slice(0, 80);
    const categoryLabel = entryKind === 'salary' ? 'Staff Salary' : 'Staff Advance';
    const monthLabel = date.slice(0, 7);
    const descParts = [
      `${categoryLabel} — ${selectedStaff.name}`,
      cleanDesignation ? `(${cleanDesignation})` : '',
      note.trim() ? `— ${note.trim()}` : `— ${monthLabel}`,
    ].filter(Boolean);
    const description = descParts.join(' ').slice(0, 300);

    setIsSaving(true);
    try {
      await onAddTransaction(
        {
          date: date.trim(),
          register: sourceOpt.register,
          type: 'expense',
          sourceAccount: sourceOpt.sourceAccount,
          targetAccount: categoryLabel,
          amount: Math.round(numericAmount * 100) / 100,
          description,
          category: categoryLabel,
          vatStatus: 'no_vat',
          vatPercentage: 0,
          vatAmount: 0,
          totalPaid: Math.round(numericAmount * 100) / 100,
          supplierName: selectedStaff.name.slice(0, 120),
          referenceId: cleanDesignation || undefined,
          createdBy: 'Payroll Module',
        },
        createClientRequestId('pay')
      );

      // Keep the staff profile designation in sync automatically if updated
      if (cleanDesignation && cleanDesignation !== (selectedStaff.designation || '').trim()) {
        await onSaveStaffMember({
          ...selectedStaff,
          designation: cleanDesignation,
        });
      }

      setAmount('');
      setNote('');
      setSuccessMsg(
        `Saved ${categoryLabel} of AED ${numericAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })} for ${selectedStaff.name} (${sourceOpt.label}).`
      );
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Could not save payroll entry.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleStartEditStaff = (member: StaffMember) => {
    setEditingStaffId(member.id);
    setEditStaffName(member.name);
    setEditStaffDesignation(member.designation || '');
    setEditStaffSalary(member.monthlySalary > 0 ? String(member.monthlySalary) : '');
  };

  const handleSaveInlineStaff = async (member: StaffMember) => {
    if (isSavingStaff) return;
    const trimmedName = editStaffName.trim();
    if (!trimmedName) return;
    setIsSavingStaff(true);
    try {
      const updated: StaffMember = {
        ...member,
        name: trimmedName.slice(0, 120),
        designation: editStaffDesignation.trim().slice(0, 80),
        monthlySalary: Math.max(0, Math.round((Number(editStaffSalary) || 0) * 100) / 100),
      };
      await onSaveStaffMember(updated);
      if (selectedStaffId === member.id) {
        setDesignation(updated.designation);
      }
      setEditingStaffId(null);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Could not update staff details.'
      );
    } finally {
      setIsSavingStaff(false);
    }
  };

  const handleAddNewStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = newStaffName.trim();
    if (!trimmedName || isSavingStaff) return;
    setIsSavingStaff(true);
    setFormError(null);
    try {
      const id = createClientRequestId('staff');
      const created: StaffMember = {
        id,
        name: trimmedName.slice(0, 120),
        designation: newStaffDesignation.trim().slice(0, 80),
        monthlySalary: Math.max(0, Math.round((Number(newStaffSalary) || 0) * 100) / 100),
        active: true,
      };
      await onSaveStaffMember(created);
      setNewStaffName('');
      setNewStaffDesignation('');
      setNewStaffSalary('');
      setShowAddStaffForm(false);
      setSelectedStaffId(created.id);
      setDesignation(created.designation);
      setSuccessMsg(`Added ${created.name} to Staff List.`);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Could not add staff member.'
      );
    } finally {
      setIsSavingStaff(false);
    }
  };

  const handleSaveQuickStaff = async () => {
    if (isSavingStaff) return;
    const trimmedName = quickStaffName.trim();
    if (!trimmedName) {
      setFormError('Please enter a staff name.');
      return;
    }
    setIsSavingStaff(true);
    setFormError(null);
    setSuccessMsg(null);
    try {
      if (quickStaffMode === 'edit' && selectedStaff) {
        const updated: StaffMember = {
          ...selectedStaff,
          name: trimmedName.slice(0, 120),
          designation: quickStaffDesignation.trim().slice(0, 80),
        };
        await onSaveStaffMember(updated);
        setSelectedStaffId(updated.id);
        setDesignation(updated.designation);
        setSuccessMsg(`Updated staff member to ${updated.name}.`);
      } else {
        const created: StaffMember = {
          id: createClientRequestId('staff'),
          name: trimmedName.slice(0, 120),
          designation: quickStaffDesignation.trim().slice(0, 80),
          monthlySalary: 0,
          active: true,
        };
        await onSaveStaffMember(created);
        setSelectedStaffId(created.id);
        setDesignation(created.designation);
        setSuccessMsg(`Added ${created.name} to Staff List.`);
      }
      setQuickStaffMode('none');
      setQuickStaffName('');
      setQuickStaffDesignation('');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not save staff member.');
    } finally {
      setIsSavingStaff(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header Strip */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-start sm:items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-slate-900 text-emerald-400 flex items-center justify-center shrink-0">
            <Users className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-slate-900">
              Staff Salary &amp; Advance Payroll
            </h2>
            <p className="text-xs text-slate-500">
              Simple payroll for all {activeStaff.length} staff — Salary &amp; Salary Advances only (kept separate from operational Staff Expense Advances).
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-700">
            <Calendar className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>Month</span>
            <input
              type="month"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="bg-transparent text-slate-900 font-bold focus:outline-none tabular-nums"
            />
          </label>
          <button
            type="button"
            onClick={() => setShowAddStaffForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4 text-emerald-400" />
            Add Staff
          </button>
        </div>
      </div>

      {/* Add Staff Inline Form */}
      {showAddStaffForm && (
        <form
          onSubmit={(e) => void handleAddNewStaff(e)}
          className="bg-slate-50 border border-slate-300 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
        >
          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-600 mb-1">
              Staff Name *
            </label>
            <input
              type="text"
              required
              placeholder="e.g. Imran Khan"
              value={newStaffName}
              onChange={(e) => setNewStaffName(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:border-emerald-500"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-600 mb-1">
              Designation
            </label>
            <input
              type="text"
              list="payroll_designations_list"
              placeholder="e.g. Driver, Manager"
              value={newStaffDesignation}
              onChange={(e) => setNewStaffDesignation(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:border-emerald-500"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-600 mb-1">
              Monthly Salary (Optional)
            </label>
            <input
              type="number"
              min="0"
              step="any"
              placeholder="AED 0.00"
              value={newStaffSalary}
              onChange={(e) => setNewStaffSalary(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:border-emerald-500 tabular-nums"
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={isSavingStaff}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-500 hover:bg-indigo-600 text-white text-xs font-bold transition disabled:opacity-60"
            >
              {isSavingStaff ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
              Save Staff
            </button>
            <button
              type="button"
              onClick={() => setShowAddStaffForm(false)}
              className="px-3 py-2 rounded-xl bg-white border border-slate-300 text-slate-700 text-xs font-semibold hover:bg-slate-100"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* 4 Summary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Salaries Paid ({selectedMonth})
          </div>
          <div className="mt-1 text-xl font-bold text-slate-900 tabular-nums">
            AED {summary.salaryPaid.toLocaleString(undefined, { minimumFractionDigits: 2 })}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Advances Paid ({selectedMonth})
          </div>
          <div className="mt-1 text-xl font-bold text-amber-700 tabular-nums">
            AED {summary.advancePaid.toLocaleString(undefined, { minimumFractionDigits: 2 })}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Total Payroll Paid
          </div>
          <div className="mt-1 text-xl font-bold text-emerald-700 tabular-nums">
            AED {summary.totalPaid.toLocaleString(undefined, { minimumFractionDigits: 2 })}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
            {summary.count} payment{summary.count === 1 ? '' : 's'} recorded
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
            <Wallet className="w-3.5 h-3.5 text-slate-600" />
            Capital From Owner
          </div>
          <div className="mt-1 text-xl font-bold text-slate-900 tabular-nums">
            AED {summary.ownerCapitalPaid.toLocaleString(undefined, { minimumFractionDigits: 2 })}
          </div>
        </div>
      </div>

      {/* Simple Quick Pay Form */}
      <div
        ref={formRef}
        className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
            <Banknote className="w-5 h-5 text-emerald-600" />
            Record Staff Salary or Advance
          </h3>

          <div className="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200">
            <button
              type="button"
              onClick={() => setEntryKind('salary')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap ${
                entryKind === 'salary'
                  ? 'bg-slate-900 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Staff Salary
            </button>
            <button
              type="button"
              onClick={() => setEntryKind('advance')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap ${
                entryKind === 'advance'
                  ? 'bg-amber-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Staff Advance
            </button>
          </div>
        </div>

        <form onSubmit={(e) => void handleRecordPayment(e)} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
            <div className="lg:col-span-2">
              <div className="flex items-center justify-between gap-2 mb-1">
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Staff Name *
                </label>
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setQuickStaffMode('add');
                      setQuickStaffName('');
                      setQuickStaffDesignation('');
                      setFormError(null);
                    }}
                    className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-emerald-700 hover:text-emerald-900"
                  >
                    <Plus className="w-3 h-3" />
                    Add New
                  </button>
                  {selectedStaff && (
                    <button
                      type="button"
                      onClick={() => {
                        setQuickStaffMode('edit');
                        setQuickStaffName(selectedStaff.name);
                        setQuickStaffDesignation(designation || selectedStaff.designation || '');
                        setFormError(null);
                      }}
                      className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-slate-600 hover:text-slate-900"
                    >
                      <Edit3 className="w-3 h-3" />
                      Edit
                    </button>
                  )}
                </div>
              </div>
              <select
                value={selectedStaffId}
                onChange={(e) => {
                  handleSelectStaff(e.target.value);
                  setQuickStaffMode('none');
                }}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-sm font-semibold text-slate-900 focus:outline-none focus:bg-white focus:border-emerald-500"
              >
                {activeStaff.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                    {s.designation ? ` — ${s.designation}` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                Designation
              </label>
              <input
                type="text"
                list="payroll_designations_list"
                placeholder="e.g. Driver, Manager"
                value={designation}
                onChange={(e) => setDesignation(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-sm text-slate-900 focus:outline-none focus:bg-white focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                Payment Source *
              </label>
              <select
                value={paymentSource}
                onChange={(e) =>
                  setPaymentSource(e.target.value as PayrollPaymentSourceKey)
                }
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-sm font-semibold text-slate-900 focus:outline-none focus:bg-white focus:border-emerald-500"
              >
                {PAYROLL_PAYMENT_SOURCES.map((opt) => (
                  <option key={opt.key} value={opt.key}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                Amount (AED) *
              </label>
              <input
                ref={amountInputRef}
                type="number"
                inputMode="decimal"
                step="any"
                min="0.01"
                required
                placeholder="0.00"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-sm font-bold text-slate-900 text-right focus:outline-none focus:bg-white focus:border-emerald-500 tabular-nums"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                Date *
              </label>
              <input
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-sm text-slate-900 focus:outline-none focus:bg-white focus:border-emerald-500 tabular-nums"
              />
            </div>
          </div>

          {quickStaffMode !== 'none' && (
            <div className="bg-slate-50 border border-emerald-200 rounded-xl p-3 grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-emerald-800 mb-1">
                  {quickStaffMode === 'add' ? 'New Staff Name *' : 'Edit Staff Name *'}
                </label>
                <input
                  type="text"
                  placeholder="Enter staff name..."
                  value={quickStaffName}
                  onChange={(e) => setQuickStaffName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-white border border-slate-300 text-sm font-semibold text-slate-900 focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-emerald-800 mb-1">
                  Designation
                </label>
                <input
                  type="text"
                  list="payroll_designations_list"
                  placeholder="e.g. Driver, Manager"
                  value={quickStaffDesignation}
                  onChange={(e) => setQuickStaffDesignation(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isSavingStaff}
                  onClick={() => void handleSaveQuickStaff()}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-indigo-500 hover:bg-indigo-600 text-white text-xs font-bold disabled:opacity-60"
                >
                  {isSavingStaff ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                  {quickStaffMode === 'add' ? 'Save New Staff' : 'Save Changes'}
                </button>
                <button
                  type="button"
                  onClick={() => setQuickStaffMode('none')}
                  className="px-3 py-2 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-semibold hover:bg-slate-100"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <input
              type="text"
              placeholder="Optional note (e.g. December salary, urgent advance, half month)..."
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="flex-1 px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-sm text-slate-800 focus:outline-none focus:bg-white focus:border-emerald-500"
            />
            <button
              type="submit"
              disabled={isSaving || isCloudBusy}
              className={`inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-white text-sm font-bold shadow-sm transition whitespace-nowrap shrink-0 disabled:opacity-60 ${
                entryKind === 'salary'
                  ? 'bg-indigo-500 hover:bg-indigo-600'
                  : 'bg-amber-600 hover:bg-amber-500'
              }`}
            >
              {isSaving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <CheckCircle2 className="w-4 h-4" />
              )}
              {isSaving
                ? 'Saving...'
                : entryKind === 'salary'
                  ? 'Save Staff Salary'
                  : 'Save Staff Advance'}
            </button>
          </div>
        </form>

        <datalist id="payroll_designations_list">
          {DEFAULT_DESIGNATION_SUGGESTIONS.map((d) => (
            <option key={d} value={d} />
          ))}
        </datalist>

        {formError && (
          <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-xl px-3.5 py-2 text-xs font-semibold flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{formError}</span>
          </div>
        )}

        {successMsg && (
          <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl px-3.5 py-2 text-xs font-semibold flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              {successMsg}
            </span>
            <button type="button" onClick={() => setSuccessMsg(null)} className="underline">
              Dismiss
            </button>
          </div>
        )}
      </div>

      {/* Staff List & Monthly Summary Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              Staff List ({activeStaff.length}) — {selectedMonth}
            </h3>
            <p className="text-xs text-slate-500">
              Click Edit to set each person&apos;s Designation or Monthly Salary, or click Salary / Advance to pay quickly.
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-xs border-collapse">
            <thead className="bg-slate-50 text-slate-600 uppercase tracking-wider text-[11px] font-bold">
              <tr>
                <th className="border-b border-slate-200 px-3 py-2.5 w-10 text-center">#</th>
                <th className="border-b border-slate-200 px-3 py-2.5 text-left">Staff Name</th>
                <th className="border-b border-slate-200 px-3 py-2.5 text-left">Designation</th>
                <th className="border-b border-slate-200 px-3 py-2.5 text-right">Monthly Salary</th>
                <th className="border-b border-slate-200 px-3 py-2.5 text-right">Salary Paid</th>
                <th className="border-b border-slate-200 px-3 py-2.5 text-right">Advance Paid</th>
                <th className="border-b border-slate-200 px-3 py-2.5 text-right">Total Paid</th>
                <th className="border-b border-slate-200 px-3 py-2.5 text-right">Balance</th>
                <th className="border-b border-slate-200 px-3 py-2.5 text-center w-52">Quick Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {activeStaff.map((member, idx) => {
                const stats = staffTotals.get(member.name.trim().toLowerCase()) || {
                  salary: 0,
                  advance: 0,
                  count: 0,
                };
                const totalPaid = stats.salary + stats.advance;
                const balance =
                  member.monthlySalary > 0 ? member.monthlySalary - totalPaid : null;
                const isEditing = editingStaffId === member.id;

                return (
                  <tr key={member.id} className="hover:bg-slate-50/70">
                    <td className="px-3 py-2 text-center text-slate-400 font-mono tabular-nums">
                      {idx + 1}
                    </td>
                    <td className="px-3 py-2 font-semibold text-slate-900">
                      {isEditing ? (
                        <input
                          type="text"
                          value={editStaffName}
                          onChange={(e) => setEditStaffName(e.target.value)}
                          className="w-full px-2 py-1 rounded-lg border border-emerald-400 bg-white text-xs font-semibold"
                        />
                      ) : (
                        member.name
                      )}
                    </td>
                    <td className="px-3 py-2 text-slate-600">
                      {isEditing ? (
                        <input
                          type="text"
                          list="payroll_designations_list"
                          value={editStaffDesignation}
                          onChange={(e) => setEditStaffDesignation(e.target.value)}
                          placeholder="Add designation..."
                          className="w-full px-2 py-1 rounded-lg border border-emerald-400 bg-white text-xs"
                        />
                      ) : (
                        member.designation || <span className="text-slate-300">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-700">
                      {isEditing ? (
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={editStaffSalary}
                          onChange={(e) => setEditStaffSalary(e.target.value)}
                          placeholder="0"
                          className="w-24 px-2 py-1 rounded-lg border border-emerald-400 bg-white text-xs text-right"
                        />
                      ) : member.monthlySalary > 0 ? (
                        member.monthlySalary.toLocaleString(undefined, { minimumFractionDigits: 2 })
                      ) : (
                        <span className="text-slate-300">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-emerald-700 font-semibold">
                      {stats.salary > 0
                        ? stats.salary.toLocaleString(undefined, { minimumFractionDigits: 2 })
                        : '0.00'}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-amber-700 font-semibold">
                      {stats.advance > 0
                        ? stats.advance.toLocaleString(undefined, { minimumFractionDigits: 2 })
                        : '0.00'}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums font-bold text-slate-900">
                      {totalPaid.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </td>
                    <td
                      className={`px-3 py-2 text-right font-mono tabular-nums font-semibold ${
                        balance === null
                          ? 'text-slate-300'
                          : balance < 0
                            ? 'text-rose-700'
                            : balance === 0
                              ? 'text-emerald-700'
                              : 'text-slate-700'
                      }`}
                    >
                      {balance === null
                        ? '—'
                        : balance.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </td>
                    <td className="px-3 py-2 text-center whitespace-nowrap">
                      {isEditing ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            disabled={isSavingStaff}
                            onClick={() => void handleSaveInlineStaff(member)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-500 text-white text-[11px] font-bold hover:bg-indigo-600"
                          >
                            <Check className="w-3 h-3" /> Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingStaffId(null)}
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
                            onClick={() => handleQuickPay(member, 'salary')}
                            className="px-2 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-[11px] font-semibold transition"
                          >
                            Salary
                          </button>
                          <button
                            type="button"
                            onClick={() => handleQuickPay(member, 'advance')}
                            className="px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-[11px] font-semibold transition"
                          >
                            Advance
                          </button>
                          <button
                            type="button"
                            onClick={() => handleStartEditStaff(member)}
                            title="Edit name, designation, or monthly salary"
                            className="p-1 rounded-lg hover:bg-slate-200 text-slate-500 hover:text-slate-900"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void onDeleteStaffMember(member.id)}
                            title="Remove staff member"
                            className="p-1 rounded-lg hover:bg-rose-100 text-slate-400 hover:text-rose-600"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Monthly Payment History */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <h3 className="text-sm sm:text-base font-bold text-slate-900">
            Payment History ({filteredHistory.length}) — {selectedMonth}
          </h3>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={sourceFilter}
              onChange={(e) =>
                setSourceFilter(e.target.value as 'all' | PayrollPaymentSourceKey)
              }
              className="px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-800"
            >
              <option value="all">All Payment Sources</option>
              {PAYROLL_PAYMENT_SOURCES.map((opt) => (
                <option key={opt.key} value={opt.key}>
                  {opt.label}
                </option>
              ))}
            </select>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
              <input
                type="text"
                placeholder="Search staff or note..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="pl-8 pr-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-800 focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[780px] text-xs border-collapse">
            <thead className="bg-slate-50 text-slate-600 uppercase tracking-wider text-[11px] font-bold">
              <tr>
                <th className="border-b border-slate-200 px-3 py-2.5 text-left">Date</th>
                <th className="border-b border-slate-200 px-3 py-2.5 text-left">Staff Name</th>
                <th className="border-b border-slate-200 px-3 py-2.5 text-left">Designation</th>
                <th className="border-b border-slate-200 px-3 py-2.5 text-left">Type</th>
                <th className="border-b border-slate-200 px-3 py-2.5 text-left">Payment Source</th>
                <th className="border-b border-slate-200 px-3 py-2.5 text-left">Description</th>
                <th className="border-b border-slate-200 px-3 py-2.5 text-right">Amount (AED)</th>
                <th className="border-b border-slate-200 px-3 py-2.5 text-center w-16">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredHistory.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-slate-400 text-xs">
                    No salary or advance payments recorded for {selectedMonth}.
                  </td>
                </tr>
              ) : (
                filteredHistory.map((tx) => {
                  const srcKey = getPayrollPaymentSourceKey(tx);
                  const srcOpt = getPayrollPaymentSourceOption(srcKey);
                  const isAdv =
                    String(tx.category || '').toLowerCase().includes('advance') &&
                    !String(tx.category || '').toLowerCase().includes('salary & advance');
                  return (
                    <tr key={tx.id} className="hover:bg-slate-50/70">
                      <td className="px-3 py-2 font-mono text-slate-700 whitespace-nowrap tabular-nums">
                        {tx.date}
                      </td>
                      <td className="px-3 py-2 font-semibold text-slate-900">
                        {tx.supplierName || '—'}
                      </td>
                      <td className="px-3 py-2 text-slate-600">
                        {tx.referenceId || '—'}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <span
                          className={`text-[11px] font-bold ${
                            isAdv ? 'text-amber-700' : 'text-emerald-700'
                          }`}
                        >
                          {isAdv ? 'Advance' : 'Salary'}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-slate-700 whitespace-nowrap font-medium">
                        {srcOpt.label}
                      </td>
                      <td className="px-3 py-2 text-slate-600 max-w-xs truncate" title={tx.description}>
                        {tx.description}
                      </td>
                      <td className="px-3 py-2 text-right font-mono font-bold text-slate-900 tabular-nums whitespace-nowrap">
                        {Number(tx.amount).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </td>
                      <td className="px-3 py-2 text-center whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {onOpenEditModal && (
                            <button
                              type="button"
                              onClick={() => onOpenEditModal(tx)}
                              title="Edit payment entry"
                              className="p-1 rounded hover:bg-slate-200 text-slate-500 hover:text-indigo-600"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void onDeleteTransaction(tx.id)}
                            title="Delete payment entry"
                            className="p-1 rounded hover:bg-rose-100 text-slate-400 hover:text-rose-600"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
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
    </div>
  );
};
