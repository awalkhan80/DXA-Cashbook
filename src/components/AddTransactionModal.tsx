import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Transaction, TransactionType } from '../types/accounting';
import { calculateBalances, findDuplicateMatches } from '../utils/accountingEngine';
import { createClientRequestId } from '../services/firestoreLedger';
import { PlusCircle, AlertTriangle, Edit3, Trash2, X, Loader2, RefreshCw } from 'lucide-react';

interface AddTransactionModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAddTransaction: (
    tx: Omit<Transaction, 'id' | 'timestamp' | 'status' | 'journalEntries'>,
    clientRequestId: string
  ) => Promise<void>;
  onUpdateTransaction?: (
    id: string,
    expectedVersion: number,
    updated: Partial<Transaction>
  ) => Promise<void>;
  onDeleteTransaction?: (id: string, expectedVersion?: number) => Promise<void>;
  transactions: Transaction[];
  editingTransaction?: Transaction | null;
}

const DRAFT_STORAGE_KEY = 'cashledger_add_tx_draft_v1';

const CATEGORY_OPTIONS_BY_TYPE: Record<TransactionType, string[]> = {
  expense: [
    'Café Expenses',
    'Supermarket Operating Expense',
    'Buggy Fuel & Petrol',
    'Buggy Station Rent',
    'Buggy Station Rent (Advance)',
    'Buggy Station Rent (Payback)',
    'Buggy Repairs & Maintenance',
    'Buggy Station Maintenance',
    'Photo Studio Supplies',
    'Utilities & Water',
    'Printing & Stationery',
    'Staff Salary & Advances',
    'Staff Sales Commission',
    'Marketing & Customer Reviews',
    'Recovery & Towing Charges',
    'Tripa Vehicle Expense',
    'Popcorn Counter Settlement',
    'Owner Personal Drawings - Faran',
    'Supermarket Expense',
    'Supermarket Petty Cash',
    'Ticket Counter Minus Balance',
    'General Expenses',
  ],
  receipt: [
    'Buggy Rent Revenue',
    'Ticket Counter Sales Access Amount',
    'Supermarket Sales Revenue',
    'Owner Capital Injection',
    'Owner Cash Advance',
    'Capital & Funding Receipts',
    'Foreign Exchange Surplus',
    'Other Cash Receipt',
  ],
  bank_withdrawal: [
    'Bank Withdrawal',
    'Bank Cash Withdrawal — Main Account',
  ],
  counter_collection: [
    'Counter Collections — Café',
    'Counter Collections — Photo Studio',
    'Counter Collections — Popcorn',
    'Counter Collections — Ice Cream',
    'Counter Collections — Juice',
    'Counter Collections — Necklace',
  ],
  transfer: [
    'Inter-Register Petty Cash Transfer',
    'Supermarket Petty Cash',
    'Ticket Counter Cash Transfer',
  ],
  opening_balance: [
    'Opening Balance',
    'Opening Balance Equity',
  ],
  shortage: [
    'Counter Deficit Settlement',
    'Cash Shortage Adjustment',
  ],
  surplus: [
    'Cash Surplus Adjustment',
    'Foreign Exchange Surplus',
  ],
  reversal: [
    'Audit Reversal Adjustment',
  ],
};

const CUSTOM_CATEGORY_VALUE = '__custom__';

export const AddTransactionModal: React.FC<AddTransactionModalProps> = ({
  isOpen,
  onClose,
  onAddTransaction,
  onUpdateTransaction,
  onDeleteTransaction,
  transactions,
  editingTransaction,
}) => {
  const [register, setRegister] = useState<'ticket_counter' | 'supermarket' | 'bank_payment'>('ticket_counter');
  const [type, setType] = useState<TransactionType>('expense');
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState(CATEGORY_OPTIONS_BY_TYPE.expense[0]);
  const [customCategory, setCustomCategory] = useState('');
  const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
  const [allowNegative, setAllowNegative] = useState(false);
  const [allowDuplicate, setAllowDuplicate] = useState(false);
  const [validationError, setValidationError] = useState('');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const clientRequestIdRef = useRef<string>(createClientRequestId('tx'));
  const initializedKeyRef = useRef<string | null>(null);
  const submitLockRef = useRef<boolean>(false);

  // Initialize ONLY when modal opens or the target edit transaction ID changes (never clobbering active typing on 5s refresh!)
  useEffect(() => {
    if (!isOpen) {
      initializedKeyRef.current = null;
      return;
    }

    const nextInitKey = editingTransaction ? `edit:${editingTransaction.id}` : 'add';
    if (initializedKeyRef.current === nextInitKey) {
      return;
    }
    initializedKeyRef.current = nextInitKey;

    setValidationError('');
    setSaveError(null);
    setConfirmDelete(false);
    setAllowDuplicate(false);
    clientRequestIdRef.current = createClientRequestId('tx');

    if (editingTransaction) {
      const txType = editingTransaction.type || 'expense';
      const validOptions = CATEGORY_OPTIONS_BY_TYPE[txType] || CATEGORY_OPTIONS_BY_TYPE.expense;
      const existingCat = editingTransaction.category || validOptions[0];

      setRegister(
        editingTransaction.register === 'ticket_counter'
          ? 'ticket_counter'
          : editingTransaction.register === 'bank_payment'
            ? 'bank_payment'
            : 'supermarket'
      );
      setType(txType);
      setAmount(
        editingTransaction.amount !== undefined && editingTransaction.amount !== null
          ? String(editingTransaction.amount)
          : ''
      );
      setDescription(editingTransaction.description || '');
      setDate(editingTransaction.date || new Date().toISOString().split('T')[0]);
      setAllowNegative(true);

      if (validOptions.includes(existingCat)) {
        setCategory(existingCat);
        setCustomCategory('');
      } else {
        setCategory(CUSTOM_CATEGORY_VALUE);
        setCustomCategory(existingCat);
      }
    } else {
      // Restore draft if user was interrupted by a refresh or error
      let restored = false;
      try {
        const rawDraft = sessionStorage.getItem(DRAFT_STORAGE_KEY);
        if (rawDraft) {
          const d = JSON.parse(rawDraft) as {
            register?: 'ticket_counter' | 'supermarket' | 'bank_payment';
            type?: TransactionType;
            amount?: string;
            description?: string;
            category?: string;
            customCategory?: string;
            date?: string;
            clientRequestId?: string;
          };
          if (d && typeof d === 'object') {
            setRegister(d.register || 'ticket_counter');
            setType(d.type || 'expense');
            setAmount(d.amount || '');
            setDescription(d.description || '');
            setCategory(d.category || CATEGORY_OPTIONS_BY_TYPE.expense[0]);
            setCustomCategory(d.customCategory || '');
            setDate(d.date || new Date().toISOString().split('T')[0]);
            if (d.clientRequestId) clientRequestIdRef.current = d.clientRequestId;
            restored = true;
          }
        }
      } catch {
        // Ignore draft read errors
      }
      if (!restored) {
        setRegister('ticket_counter');
        setType('expense');
        setAmount('');
        setDescription('');
        setCategory(CATEGORY_OPTIONS_BY_TYPE.expense[0]);
        setCustomCategory('');
        setDate(new Date().toISOString().split('T')[0]);
      }
      setAllowNegative(false);
    }
  }, [editingTransaction, isOpen]);

  // Continuously save New Transaction draft so polling/focus refreshes never lose typed input
  useEffect(() => {
    if (!isOpen || editingTransaction) return;
    try {
      sessionStorage.setItem(
        DRAFT_STORAGE_KEY,
        JSON.stringify({
          register,
          type,
          amount,
          description,
          category,
          customCategory,
          date,
          clientRequestId: clientRequestIdRef.current,
        })
      );
    } catch {
      // Ignore storage error
    }
  }, [isOpen, editingTransaction, register, type, amount, description, category, customCategory, date]);

  const resolvedCategoryPreview =
    category === CUSTOM_CATEGORY_VALUE
      ? customCategory.trim() || (CATEGORY_OPTIONS_BY_TYPE[type] || CATEGORY_OPTIONS_BY_TYPE.expense)[0]
      : category;

  const numAmountPreview = Number(String(amount).replace(/,/g, '.')) || 0;

  const duplicateMatches = useMemo(() => {
    const descPreview = description.trim() || `${resolvedCategoryPreview} entry`;
    return findDuplicateMatches(
      {
        date,
        register,
        type,
        amount: numAmountPreview,
        category: resolvedCategoryPreview,
        description: descPreview,
      },
      transactions,
      editingTransaction?.id
    );
  }, [date, register, type, numAmountPreview, resolvedCategoryPreview, description, transactions, editingTransaction]);

  const allDuplicateCandidates = [...duplicateMatches.exact, ...duplicateMatches.possible];
  const hasDuplicateAlert = allDuplicateCandidates.length > 0;

  useEffect(() => {
    setAllowDuplicate(false);
  }, [date, register, numAmountPreview, resolvedCategoryPreview, description]);

  if (!isOpen) return null;

  const availableCategories = CATEGORY_OPTIONS_BY_TYPE[type] || CATEGORY_OPTIONS_BY_TYPE.expense;
  const resolvedCategory =
    category === CUSTOM_CATEGORY_VALUE
      ? customCategory.trim() || availableCategories[0]
      : category;

  const handleTypeChange = (newType: TransactionType) => {
    setType(newType);
    const nextOptions = CATEGORY_OPTIONS_BY_TYPE[newType] || CATEGORY_OPTIONS_BY_TYPE.expense;
    setCategory(nextOptions[0]);
    setCustomCategory('');
  };

  const balances = calculateBalances(transactions);
  const currentCash = register === 'ticket_counter' ? balances.ticketCounterCash : balances.supermarketCash;
  const numAmount = Number(String(amount).replace(/,/g, '.')) || 0;

  let effectiveCash = currentCash;
  if (editingTransaction && editingTransaction.status === 'posted') {
    const oldAmt = editingTransaction.amount || 0;
    const oldType = editingTransaction.type;
    const isOutflow = oldType === 'expense' || oldType === 'shortage' || oldType === 'transfer';
    const isInflow =
      oldType === 'receipt' ||
      oldType === 'bank_withdrawal' ||
      oldType === 'counter_collection' ||
      oldType === 'surplus' ||
      oldType === 'opening_balance';

    if (editingTransaction.register === register) {
      if (isOutflow) effectiveCash += oldAmt;
      else if (isInflow) effectiveCash -= oldAmt;
    } else if (oldType === 'transfer') {
      effectiveCash -= oldAmt;
    }
  }

  const willBeNegative =
    register !== 'bank_payment' &&
    (type === 'expense' || type === 'shortage' || type === 'transfer') &&
    effectiveCash - numAmount < 0;

  const handleCancelAndDiscard = () => {
    if (!editingTransaction) {
      try {
        sessionStorage.removeItem(DRAFT_STORAGE_KEY);
      } catch {
        // Ignore
      }
    }
    onClose();
  };

  const performSave = async () => {
    if (submitLockRef.current) return;
    setValidationError('');
    setSaveError(null);

    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      setValidationError('Please enter an amount greater than 0.');
      return;
    }

    if (!date) {
      setValidationError('Please select a transaction date.');
      return;
    }

    if (category === CUSTOM_CATEGORY_VALUE && !customCategory.trim()) {
      setValidationError('Please enter a custom accounting category.');
      return;
    }

    if (!editingTransaction && willBeNegative && !allowNegative) {
      setValidationError('Please tick "Explicitly approve negative balance" above to post this entry.');
      return;
    }

    if (hasDuplicateAlert && !allowDuplicate) {
      setValidationError('Duplicate entry detected. Review the alert above or tick "Allow posting this duplicate entry" to continue.');
      return;
    }

    const registerCash =
      register === 'ticket_counter'
        ? 'Ticket Counter Cash'
        : register === 'bank_payment'
          ? editingTransaction?.sourceAccount || 'Company Bank Account'
          : 'Supermarket Cash';
    let source = registerCash;
    let target = resolvedCategory;

    if (register === 'bank_payment') {
      source = editingTransaction?.sourceAccount || 'Company Bank Account';
      target = resolvedCategory;
    } else if (type === 'bank_withdrawal') {
      source = 'Bank Account';
      target = registerCash;
    } else if (type === 'counter_collection' || type === 'receipt' || type === 'surplus') {
      source = resolvedCategory;
      target = registerCash;
    } else if (type === 'transfer') {
      source = registerCash;
      target = register === 'ticket_counter' ? 'Supermarket Cash' : 'Ticket Counter Cash';
    } else if (type === 'opening_balance') {
      source = 'Opening Balance Equity';
      target = registerCash;
    } else if (type === 'shortage') {
      source = registerCash;
      target = registerCash;
    }

    submitLockRef.current = true;
    setIsSaving(true);
    try {
      if (editingTransaction && onUpdateTransaction) {
        await onUpdateTransaction(editingTransaction.id, editingTransaction.version || 1, {
          date,
          register,
          type,
          sourceAccount: source,
          targetAccount: target,
          amount: numAmount,
          description: description.trim() || `${resolvedCategory} entry`,
          category: resolvedCategory,
          totalPaid: numAmount,
          vatStatus: 'no_vat',
          vatPercentage: 0,
          vatAmount: 0,
        });
      } else {
        await onAddTransaction(
          {
            date,
            register,
            type,
            sourceAccount: source,
            targetAccount: target,
            amount: numAmount,
            description: description.trim() || `${resolvedCategory} entry`,
            category: resolvedCategory,
            vatStatus: 'no_vat',
            vatPercentage: 0,
            vatAmount: 0,
            totalPaid: numAmount,
            createdBy: 'User',
          },
          clientRequestIdRef.current
        );
        try {
          sessionStorage.removeItem(DRAFT_STORAGE_KEY);
        } catch {
          // Ignore
        }
      }
      onClose();
    } catch (err) {
      setSaveError(
        err instanceof Error
          ? err.message
          : 'Database write failed. Your inputs were kept safely — click Retry Save.'
      );
    } finally {
      submitLockRef.current = false;
      setIsSaving(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void performSave();
  };

  const handleConfirmDelete = async () => {
    if (submitLockRef.current) return;
    if (editingTransaction && onDeleteTransaction) {
      submitLockRef.current = true;
      setIsSaving(true);
      setSaveError(null);
      try {
        await onDeleteTransaction(editingTransaction.id, editingTransaction.version);
        onClose();
      } catch (err) {
        setSaveError(err instanceof Error ? err.message : 'Failed to delete entry from database.');
      } finally {
        submitLockRef.current = false;
        setIsSaving(false);
      }
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white rounded-t-2xl sm:rounded-2xl max-w-lg w-full max-h-[92dvh] flex flex-col shadow-2xl border border-slate-200 animate-in fade-in zoom-in duration-200">
        {/* Sticky Modal Header */}
        <div className="flex items-center justify-between px-4 sm:px-6 py-4 border-b border-slate-100 shrink-0">
          <h3 className="text-base sm:text-lg font-bold text-slate-900 flex items-center">
            {editingTransaction ? (
              <span className="flex items-center">
                <Edit3 className="w-5 h-5 mr-2 text-indigo-600 shrink-0" /> Edit Transaction
              </span>
            ) : (
              <span className="flex items-center">
                <PlusCircle className="w-5 h-5 mr-2 text-emerald-600 shrink-0" /> Record Transaction
              </span>
            )}
          </h3>
          <button
            type="button"
            onClick={handleCancelAndDiscard}
            aria-label="Close modal"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Form Body */}
        <form id="transaction-modal-form" noValidate onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-4 text-sm">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold uppercase text-slate-500 mb-1">Cash / Bank Register</label>
              <select
                value={register}
                onChange={(e) => setRegister(e.target.value as 'ticket_counter' | 'supermarket' | 'bank_payment')}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 font-medium focus:outline-none focus:border-emerald-500"
              >
                <option value="ticket_counter">Ticket Counter Cash</option>
                <option value="supermarket">Supermarket Cash</option>
                <option value="bank_payment">Bank Payment (Direct Bank)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase text-slate-500 mb-1">Transaction Type</label>
              <select
                value={type}
                onChange={(e) => handleTypeChange(e.target.value as TransactionType)}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 font-medium focus:outline-none focus:border-emerald-500"
              >
                <option value="expense">Expense</option>
                <option value="receipt">Receipt / Sale</option>
                <option value="bank_withdrawal">Bank Withdrawal</option>
                <option value="counter_collection">Counter Collection</option>
                <option value="transfer">Inter-Register Transfer</option>
                <option value="opening_balance">Opening Balance</option>
                <option value="shortage">Cash Shortage</option>
                <option value="surplus">Cash Surplus</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold uppercase text-slate-500 mb-1">Amount (AED)</label>
              <input
                type="number"
                inputMode="decimal"
                step="any"
                min="0.01"
                placeholder="0.00"
                value={amount}
                onChange={(e) => { setAmount(e.target.value); setValidationError(''); setSaveError(null); }}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 font-medium focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase text-slate-500 mb-1">Date</label>
              <input
                type="date"
                value={date}
                onChange={(e) => { setDate(e.target.value); setValidationError(''); setSaveError(null); }}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 font-medium focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          {willBeNegative && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 flex items-start space-x-2 text-amber-800 text-xs">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <span className="font-bold">Negative Balance Warning:</span> Saving this entry puts the register cash balance at AED {(effectiveCash - numAmount).toFixed(2)}.
                {!editingTransaction && (
                  <label className="flex items-center mt-2 font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allowNegative}
                      onChange={(e) => { setAllowNegative(e.target.checked); setValidationError(''); }}
                      className="mr-2 w-4 h-4 rounded border-amber-300 text-emerald-600"
                    />
                    Explicitly approve negative balance
                  </label>
                )}
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold uppercase text-slate-500 mb-1">Accounting Category / Account</label>
            <select
              value={category}
              onChange={(e) => { setCategory(e.target.value); setValidationError(''); setSaveError(null); }}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 font-medium focus:outline-none focus:border-emerald-500"
            >
              {availableCategories.map((cat) => (
                <option key={cat} value={cat}>{cat}</option>
              ))}
              <option value={CUSTOM_CATEGORY_VALUE}>Other / Custom Category...</option>
            </select>

            {category === CUSTOM_CATEGORY_VALUE && (
              <input
                type="text"
                placeholder="Enter custom accounting category or account..."
                value={customCategory}
                onChange={(e) => { setCustomCategory(e.target.value); setValidationError(''); }}
                className="mt-2 w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 font-medium focus:outline-none focus:border-emerald-500"
              />
            )}
          </div>

          {hasDuplicateAlert && (
            <div className="bg-amber-50 border-2 border-amber-300 rounded-xl p-3.5 text-amber-950 text-xs space-y-2">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1">
                  <div className="font-bold text-amber-900">
                    {duplicateMatches.exact.length > 0
                      ? 'Duplicate Entry Alert: Exact matching entry already exists!'
                      : 'Possible Duplicate Entry Alert: Matching date, register & amount found'}
                  </div>
                  <div className="mt-1 space-y-1 text-[11px] text-amber-800">
                    {allDuplicateCandidates.slice(0, 3).map((dup) => (
                      <div key={dup.id} className="bg-white/80 rounded-lg px-2.5 py-1.5 border border-amber-200">
                        <span className="font-mono font-semibold">{dup.date}</span> &bull;{' '}
                        <span className="font-semibold">{dup.description}</span> ({dup.category}) &mdash;{' '}
                        <span className="font-bold">AED {(Number(dup.amount) || 0).toFixed(2)}</span>
                      </div>
                    ))}
                  </div>
                  <label className="flex items-center mt-2.5 font-semibold text-amber-900 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allowDuplicate}
                      onChange={(e) => { setAllowDuplicate(e.target.checked); setValidationError(''); }}
                      className="mr-2 w-4 h-4 rounded border-amber-400 text-amber-600"
                    />
                    Allow posting this duplicate entry anyway
                  </label>
                </div>
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold uppercase text-slate-500 mb-1">Description / Particulars</label>
            <input
              type="text"
              placeholder="Transaction description..."
              value={description}
              onChange={(e) => { setDescription(e.target.value); setSaveError(null); }}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 font-medium focus:outline-none focus:border-emerald-500"
            />
          </div>

          {validationError && (
            <div className="bg-rose-50 border border-rose-200 text-rose-700 rounded-xl px-3.5 py-2.5 text-xs font-semibold">
              {validationError}
            </div>
          )}

          {saveError && (
            <div className="bg-rose-50 border-2 border-rose-300 text-rose-800 rounded-xl p-3 text-xs space-y-2">
              <div className="font-bold">Could Not Save to Cloud Database</div>
              <div>{saveError}</div>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => void performSave()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry Save (No Duplicate Created)
              </button>
            </div>
          )}

          {confirmDelete && editingTransaction && (
            <div className="bg-rose-50 border border-rose-200 rounded-xl p-3 text-xs text-rose-800 space-y-2">
              <div className="font-bold">Delete this entry from Cloud Database permanently?</div>
              <div className="flex items-center justify-end space-x-2">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => setConfirmDelete(false)}
                  className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 font-medium"
                >
                  Keep Entry
                </button>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => void handleConfirmDelete()}
                  className="px-3 py-1.5 rounded-lg bg-rose-600 text-white font-semibold"
                >
                  {isSaving ? 'Deleting...' : 'Yes, Delete Entry'}
                </button>
              </div>
            </div>
          )}
        </form>

        {/* Sticky Modal Footer */}
        <div className="px-4 sm:px-6 py-3.5 border-t border-slate-100 bg-slate-50/70 sm:rounded-b-2xl flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div>
            {editingTransaction && onDeleteTransaction && !confirmDelete && (
              <button
                type="button"
                disabled={isSaving}
                onClick={() => setConfirmDelete(true)}
                className="inline-flex items-center px-3 py-2 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 font-semibold text-xs sm:text-sm hover:bg-rose-100 transition disabled:opacity-50"
              >
                <Trash2 className="w-4 h-4 mr-1.5" />
                Delete
              </button>
            )}
          </div>

          <div className="flex items-center space-x-2 ml-auto">
            <button
              type="button"
              disabled={isSaving}
              onClick={handleCancelAndDiscard}
              className="px-4 py-2 rounded-xl bg-slate-200/70 text-slate-700 font-medium text-xs sm:text-sm hover:bg-slate-200 transition disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              form="transaction-modal-form"
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-emerald-600 text-white font-semibold text-xs sm:text-sm hover:bg-emerald-500 shadow-sm transition disabled:opacity-60"
            >
              {isSaving && <Loader2 className="w-4 h-4 animate-spin" />}
              {isSaving
                ? 'Saving to DB...'
                : editingTransaction
                  ? 'Save Changes'
                  : 'Post Transaction'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
