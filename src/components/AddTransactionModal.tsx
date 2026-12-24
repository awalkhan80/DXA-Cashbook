import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Account,
  StaffExpenseAdvanceRecord,
  StaffMember,
  Transaction,
  TransactionType,
} from '../types/accounting';
import { calculateBalances, findDuplicateMatches } from '../utils/accountingEngine';
import {
  DEFAULT_DESIGNATION_SUGGESTIONS,
  DEFAULT_STAFF_LIST,
} from '../data/defaultStaff';
import {
  BASE_CHART_OF_ACCOUNTS,
  STAFF_EXPENSE_ADVANCE_CATEGORY,
  getExpenseSubCategoryOptions,
  getMergedCategoryOptions,
  isDamageChargeCategory,
  isExpenseAdvanceCategory,
  isSalaryOrAdvanceCategory,
} from '../data/defaultAccounts';
import {
  TRACK_ONLY_ADVANCE_SOURCE,
  computeStaffAdvanceLedger,
  isBillAgainstAdvanceTx,
  isTrackOnlyAdvanceTx,
} from '../utils/staffExpenseAdvances';
import {
  CATEGORY_OPTIONS_BY_TYPE,
  EntryRegister,
  resolveDoubleEntryAccounts,
} from '../utils/multiEntryParser';
import { MultiEntrySheet } from './MultiEntrySheet';
import { createClientRequestId } from '../services/firestoreLedger';
import { PlusCircle, AlertTriangle, Edit3, Trash2, X, Loader2, RefreshCw, Table2, Users, Plus, Check } from 'lucide-react';

interface AddTransactionModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAddTransaction: (
    tx: Omit<Transaction, 'id' | 'timestamp' | 'status' | 'journalEntries'>,
    clientRequestId: string
  ) => Promise<void>;
  onBatchAddTransactions?: (
    txs: Omit<Transaction, 'id' | 'timestamp' | 'status' | 'journalEntries'>[],
    batchRequestId: string
  ) => Promise<void>;
  onUpdateTransaction?: (
    id: string,
    expectedVersion: number,
    updated: Partial<Transaction>
  ) => Promise<void>;
  onDeleteTransaction?: (id: string, expectedVersion?: number) => Promise<void>;
  transactions: Transaction[];
  staffMembers?: StaffMember[];
  chartAccounts?: Account[];
  staffExpenseAdvances?: StaffExpenseAdvanceRecord[];
  onSaveStaffMember?: (member: StaffMember) => Promise<void>;
  editingTransaction?: Transaction | null;
  initialMode?: 'single' | 'multi';
  defaultRegister?: EntryRegister;
}

const DRAFT_STORAGE_KEY = 'cashledger_add_tx_draft_v1';

const CUSTOM_CATEGORY_VALUE = '__custom__';
const CUSTOM_SUBCATEGORY_VALUE = '__custom_sub__';

export const AddTransactionModal: React.FC<AddTransactionModalProps> = ({
  isOpen,
  onClose,
  onAddTransaction,
  onBatchAddTransactions,
  onUpdateTransaction,
  onDeleteTransaction,
  transactions,
  staffMembers = DEFAULT_STAFF_LIST,
  chartAccounts = BASE_CHART_OF_ACCOUNTS,
  staffExpenseAdvances = [],
  onSaveStaffMember,
  editingTransaction,
  initialMode = 'single',
  defaultRegister = 'ticket_counter',
}) => {
  const activeStaff = useMemo(
    () => (staffMembers.length > 0 ? staffMembers : DEFAULT_STAFF_LIST).filter((s) => s.active !== false),
    [staffMembers]
  );

  const [entryMode, setEntryMode] = useState<'single' | 'multi'>(initialMode);
  const [register, setRegister] = useState<Transaction['register']>(defaultRegister);
  const [type, setType] = useState<TransactionType>('expense');
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState(CATEGORY_OPTIONS_BY_TYPE.expense[0]);
  const [customCategory, setCustomCategory] = useState('');
  const [subCategory, setSubCategory] = useState('');
  const [customSubCategory, setCustomSubCategory] = useState('');
  const [settledAgainstAdvance, setSettledAgainstAdvance] = useState(false);
  const [trackOnlyAdvance, setTrackOnlyAdvance] = useState(false);
  const [selectedAdvanceId, setSelectedAdvanceId] = useState('');
  const [selectedStaffId, setSelectedStaffId] = useState<string>(activeStaff[0]?.id || 'staff_01');
  const [staffDesignation, setStaffDesignation] = useState<string>(activeStaff[0]?.designation || '');
  const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
  const [allowNegative, setAllowNegative] = useState(false);
  const [allowDuplicate, setAllowDuplicate] = useState(false);
  const [validationError, setValidationError] = useState('');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [staffActionMode, setStaffActionMode] = useState<'none' | 'add' | 'edit'>('none');
  const [staffDraftName, setStaffDraftName] = useState('');
  const [staffDraftDesignation, setStaffDraftDesignation] = useState('');
  const [staffDraftError, setStaffDraftError] = useState('');
  const [isSavingStaffDraft, setIsSavingStaffDraft] = useState(false);

  const clientRequestIdRef = useRef<string>(createClientRequestId('tx'));
  const initializedKeyRef = useRef<string | null>(null);
  const submitLockRef = useRef<boolean>(false);
  const multiDiscardRef = useRef<(() => void) | null>(null);

  // Initialize ONLY when modal opens or the target edit transaction ID changes (never clobbering active typing on 5s refresh!)
  useEffect(() => {
    if (!isOpen) {
      initializedKeyRef.current = null;
      return;
    }

    const nextInitKey = editingTransaction
      ? `edit:${editingTransaction.id}`
      : `add:${initialMode}:${defaultRegister}`;
    if (initializedKeyRef.current === nextInitKey) {
      return;
    }
    initializedKeyRef.current = nextInitKey;

    setEntryMode(editingTransaction ? 'single' : initialMode);
    setValidationError('');
    setSaveError(null);
    setConfirmDelete(false);
    setAllowDuplicate(false);
    setStaffActionMode('none');
    setStaffDraftName('');
    setStaffDraftDesignation('');
    setStaffDraftError('');
    clientRequestIdRef.current = createClientRequestId('tx');

    if (editingTransaction) {
      const txType = editingTransaction.type || 'expense';
      const validOptions = getMergedCategoryOptions(txType, chartAccounts);
      const existingCat = editingTransaction.category || validOptions[0];

      setRegister(
        editingTransaction.register === 'ticket_counter'
          ? 'ticket_counter'
          : editingTransaction.register === 'bank_payment'
            ? 'bank_payment'
            : editingTransaction.register === 'general'
              ? 'general'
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

      const explicitStaffKey = String(
        editingTransaction.staffName || editingTransaction.supplierName || ''
      )
        .trim()
        .toLowerCase();
      const descLower = String(editingTransaction.description || '').toLowerCase();
      const matchedStaff =
        (explicitStaffKey
          ? activeStaff.find((s) => s.name.trim().toLowerCase() === explicitStaffKey)
          : undefined) ||
        activeStaff.find((s) => {
          const full = s.name.trim().toLowerCase();
          return Boolean(full) && descLower.includes(full);
        }) ||
        activeStaff.find((s) => {
          const first = s.name.trim().split(/\s+/)[0]?.toLowerCase() || '';
          return first.length >= 4 && descLower.includes(first);
        });
      if (matchedStaff) {
        setSelectedStaffId(matchedStaff.id);
        setStaffDesignation(editingTransaction.referenceId || matchedStaff.designation || '');
      } else {
        setSelectedStaffId(activeStaff[0]?.id || 'staff_01');
        setStaffDesignation(editingTransaction.referenceId || activeStaff[0]?.designation || '');
      }

      if (validOptions.includes(existingCat)) {
        setCategory(existingCat);
        setCustomCategory('');
      } else {
        setCategory(CUSTOM_CATEGORY_VALUE);
        setCustomCategory(existingCat);
      }

      const existingSub = String(editingTransaction.subCategory || '').trim();
      const subOpts = getExpenseSubCategoryOptions(existingCat);
      if (!existingSub) {
        setSubCategory('');
        setCustomSubCategory('');
      } else if (subOpts.includes(existingSub)) {
        setSubCategory(existingSub);
        setCustomSubCategory('');
      } else {
        setSubCategory(CUSTOM_SUBCATEGORY_VALUE);
        setCustomSubCategory(existingSub);
      }
      setSettledAgainstAdvance(
        editingTransaction.advanceAction === 'bill_against_advance' ||
          isExpenseAdvanceCategory(editingTransaction.sourceAccount)
      );
      setTrackOnlyAdvance(isTrackOnlyAdvanceTx(editingTransaction));
      setSelectedAdvanceId(editingTransaction.advanceTransactionId || '');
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
            subCategory?: string;
            customSubCategory?: string;
            settledAgainstAdvance?: boolean;
            selectedAdvanceId?: string;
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
            setSubCategory(d.subCategory || '');
            setCustomSubCategory(d.customSubCategory || '');
            setSettledAgainstAdvance(Boolean(d.settledAgainstAdvance));
            setSelectedAdvanceId(d.selectedAdvanceId || '');
            setDate(d.date || new Date().toISOString().split('T')[0]);
            if (d.clientRequestId) clientRequestIdRef.current = d.clientRequestId;
            restored = true;
          }
        }
      } catch {
        // Ignore draft read errors
      }
      if (!restored) {
        setRegister(defaultRegister);
        setType('expense');
        setAmount('');
        setDescription('');
        setCategory(CATEGORY_OPTIONS_BY_TYPE.expense[0]);
        setCustomCategory('');
        setSubCategory('');
        setCustomSubCategory('');
        setSettledAgainstAdvance(false);
        setTrackOnlyAdvance(false);
        setSelectedAdvanceId('');
        setDate(new Date().toISOString().split('T')[0]);
      }
      setAllowNegative(false);
    }
  }, [editingTransaction, isOpen, initialMode, defaultRegister]);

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
          subCategory,
          customSubCategory,
          settledAgainstAdvance,
          selectedAdvanceId,
          date,
          clientRequestId: clientRequestIdRef.current,
        })
      );
    } catch {
      // Ignore storage error
    }
  }, [
    isOpen,
    editingTransaction,
    register,
    type,
    amount,
    description,
    category,
    customCategory,
    subCategory,
    customSubCategory,
    settledAgainstAdvance,
    selectedAdvanceId,
    date,
  ]);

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

  const availableCategories = getMergedCategoryOptions(type, chartAccounts);
  const resolvedCategory =
    category === CUSTOM_CATEGORY_VALUE
      ? customCategory.trim() || availableCategories[0]
      : category;
  const availableSubCategories = getExpenseSubCategoryOptions(resolvedCategory);
  const resolvedSubCategory =
    type === 'expense' || Boolean(subCategory)
      ? subCategory === CUSTOM_SUBCATEGORY_VALUE
        ? customSubCategory.trim()
        : subCategory
      : '';
  const isStaffExpAdvCat = isExpenseAdvanceCategory(resolvedCategory);
  const isDamageChargeCat =
    type === 'expense' && isDamageChargeCategory(resolvedCategory);
  const resolvedSubLower = resolvedSubCategory.trim().toLowerCase();
  const isAdvSubGiven =
    type === 'expense' &&
    (resolvedSubLower === 'advance given to staff' ||
      resolvedSubLower === 'excess spent reimbursement');
  const isAdvSubBill =
    type === 'expense' && resolvedSubLower === 'bills submitted against advance';
  const isAdvSubReturn = resolvedSubLower === 'unspent advance returned';
  const isOfficialExpenseAdvanceSub =
    resolvedSubLower.includes('official expense advance') ||
    resolvedCategory.trim().toLowerCase() === 'official expense advance';
  const isOfficialExpenseAdvanceCat =
    isStaffExpAdvCat &&
    (!resolvedSubLower ||
      resolvedSubLower.includes('official expense advance') ||
      resolvedSubLower === 'unspent advance returned');
  const isStaffExpAdvFlow =
    isOfficialExpenseAdvanceSub ||
    isOfficialExpenseAdvanceCat ||
    isAdvSubBill ||
    isAdvSubReturn;
  const showEmployeeDesignation =
    isSalaryOrAdvanceCategory(resolvedCategory) ||
    isStaffExpAdvFlow ||
    (type === 'expense' && settledAgainstAdvance);
  const selectedStaff =
    activeStaff.find((s) => s.id === selectedStaffId) || activeStaff[0] || null;
  const advanceLedger = useMemo(
    () => computeStaffAdvanceLedger(transactions, activeStaff, staffExpenseAdvances),
    [transactions, activeStaff, staffExpenseAdvances]
  );
  const staffOpenAdvances = useMemo(() => {
    if (!selectedStaff) return [];
    return advanceLedger.openAdvanceRecords.filter(
      (adv) => adv.staffName.trim().toLowerCase() === selectedStaff.name.trim().toLowerCase()
    );
  }, [advanceLedger.openAdvanceRecords, selectedStaff]);
  const requiresAdvanceId =
    (type === 'expense' && (settledAgainstAdvance || isAdvSubBill)) ||
    isAdvSubReturn ||
    (type === 'receipt' && isStaffExpAdvCat);
  const effectiveAdvanceId = useMemo(() => {
    if (!requiresAdvanceId) return '';
    if (selectedAdvanceId && staffOpenAdvances.some((a) => a.id === selectedAdvanceId)) {
      return selectedAdvanceId;
    }
    if (editingTransaction?.advanceTransactionId && selectedAdvanceId === editingTransaction.advanceTransactionId) {
      return editingTransaction.advanceTransactionId;
    }
    return staffOpenAdvances[0]?.id || '';
  }, [requiresAdvanceId, selectedAdvanceId, staffOpenAdvances, editingTransaction]);

  if (!isOpen) return null;

  const handleTypeChange = (newType: TransactionType) => {
    setType(newType);
    const nextOptions = getMergedCategoryOptions(newType, chartAccounts);
    setCategory(nextOptions[0]);
    setCustomCategory('');
    setSubCategory('');
    setCustomSubCategory('');
    if (newType !== 'expense') {
      setSettledAgainstAdvance(false);
    }
  };

  const handleOpenAddStaff = () => {
    setStaffActionMode('add');
    setStaffDraftName('');
    setStaffDraftDesignation('');
    setStaffDraftError('');
  };

  const handleOpenEditStaff = () => {
    if (!selectedStaff) return;
    setStaffActionMode('edit');
    setStaffDraftName(selectedStaff.name);
    setStaffDraftDesignation(staffDesignation || selectedStaff.designation || '');
    setStaffDraftError('');
  };

  const handleSaveStaffDraft = async () => {
    if (!onSaveStaffMember || isSavingStaffDraft) return;
    const cleanName = staffDraftName.trim().slice(0, 120);
    const cleanDesig = staffDraftDesignation.trim().slice(0, 80);
    if (!cleanName) {
      setStaffDraftError('Please enter a staff name.');
      return;
    }

    setIsSavingStaffDraft(true);
    setStaffDraftError('');
    try {
      if (staffActionMode === 'edit' && selectedStaff) {
        const updated: StaffMember = {
          ...selectedStaff,
          name: cleanName,
          designation: cleanDesig,
        };
        await onSaveStaffMember(updated);
        setSelectedStaffId(updated.id);
        setStaffDesignation(updated.designation);
      } else {
        const created: StaffMember = {
          id: createClientRequestId('staff'),
          name: cleanName,
          designation: cleanDesig,
          monthlySalary: 0,
          active: true,
        };
        await onSaveStaffMember(created);
        setSelectedStaffId(created.id);
        setStaffDesignation(created.designation);
      }
      setStaffActionMode('none');
      setStaffDraftName('');
      setStaffDraftDesignation('');
    } catch (err) {
      setStaffDraftError(err instanceof Error ? err.message : 'Could not save staff member.');
    } finally {
      setIsSavingStaffDraft(false);
    }
  };

  const balances = calculateBalances(transactions);
  const currentCash = register === 'ticket_counter' ? balances.ticketCounterCash : balances.supermarketCash;
  const numAmount = Number(String(amount).replace(/,/g, '.')) || 0;

  let effectiveCash = currentCash;
  if (editingTransaction && editingTransaction.status === 'posted') {
    const oldAmt = editingTransaction.amount || 0;
    const oldType = editingTransaction.type;
    const oldDidNotDeductCash =
      isBillAgainstAdvanceTx(editingTransaction) || isTrackOnlyAdvanceTx(editingTransaction);
    const isOutflow =
      !oldDidNotDeductCash &&
      (oldType === 'expense' || oldType === 'shortage' || oldType === 'transfer');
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

  const isTrackOnlyModeSave =
    type === 'expense' &&
    !settledAgainstAdvance &&
    !isAdvSubBill &&
    (isStaffExpAdvCat || isAdvSubGiven) &&
    trackOnlyAdvance;

  const willBeNegative =
    !settledAgainstAdvance &&
    !isTrackOnlyModeSave &&
    register !== 'bank_payment' &&
    register !== 'general' &&
    (type === 'expense' || type === 'shortage' || type === 'transfer') &&
    effectiveCash - numAmount < 0;

  const handleCancelAndDiscard = () => {
    if (!editingTransaction) {
      try {
        sessionStorage.removeItem(DRAFT_STORAGE_KEY);
      } catch {
        // Ignore
      }
      if (multiDiscardRef.current) {
        multiDiscardRef.current();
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

    if (subCategory === CUSTOM_SUBCATEGORY_VALUE && !customSubCategory.trim()) {
      setValidationError('Please enter a custom expense sub-category.');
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

    if (requiresAdvanceId && !effectiveAdvanceId) {
      setValidationError(
        `Original Staff Expense Advance ID is required. No open expense advance ID found for ${selectedStaff?.name || 'selected staff'}.`
      );
      return;
    }

    const isBillSettleMode = type === 'expense' && (settledAgainstAdvance || isAdvSubBill);
    const isTrackOnlyAdvSave =
      !isBillSettleMode &&
      type === 'expense' &&
      (isStaffExpAdvCat || isAdvSubGiven) &&
      trackOnlyAdvance;
    const effectiveRegister = isBillSettleMode || isTrackOnlyAdvSave ? 'general' : register;

    const resolvedAccounts = resolveDoubleEntryAccounts(
      effectiveRegister,
      type,
      resolvedCategory,
      isBillSettleMode
        ? STAFF_EXPENSE_ADVANCE_CATEGORY
        : isTrackOnlyAdvSave
          ? TRACK_ONLY_ADVANCE_SOURCE
          : effectiveRegister === 'general'
            ? 'Capital From Owner'
            : editingTransaction?.sourceAccount
    );
    const source = isTrackOnlyAdvSave ? TRACK_ONLY_ADVANCE_SOURCE : resolvedAccounts.sourceAccount;
    const target = resolvedAccounts.targetAccount;

    const cleanDesignation = staffDesignation.trim().slice(0, 80);
    const cleanSub = resolvedSubCategory.trim().slice(0, 120);
    const advanceAction: Transaction['advanceAction'] | undefined =
      isBillSettleMode
        ? 'bill_against_advance'
        : type === 'expense' && (isStaffExpAdvCat || isAdvSubGiven)
          ? cleanSub.toLowerCase() === 'bills submitted against advance'
            ? 'bill_against_advance'
            : 'advance_given'
          : isAdvSubReturn || (type === 'receipt' && isStaffExpAdvCat)
            ? 'advance_returned'
            : undefined;

    const isDamageReceived =
      resolvedCategory.toLowerCase().includes('damage') &&
      (resolvedCategory.toLowerCase().includes('received') || type !== 'expense');
    const staffMeta =
      showEmployeeDesignation && selectedStaff
        ? {
            staffName: selectedStaff.name.slice(0, 120),
            supplierName:
              settledAgainstAdvance &&
              editingTransaction?.supplierName &&
              editingTransaction.supplierName !== editingTransaction.staffName
                ? editingTransaction.supplierName.slice(0, 120)
                : selectedStaff.name.slice(0, 120),
            referenceId: isTrackOnlyAdvSave
              ? 'TC-TRACK-ONLY'
              : cleanDesignation && cleanDesignation.toUpperCase() !== 'TC-TRACK-ONLY'
                ? cleanDesignation
                : settledAgainstAdvance
                  ? `Advance Bill (${effectiveAdvanceId})`
                  : undefined,
          }
        : isDamageReceived && editingTransaction
          ? {
              staffName: '',
              supplierName: '',
              referenceId: '',
            }
          : {};
    const subAndAdvMeta = {
      subCategory: cleanSub || undefined,
      advanceAction,
      advanceTransactionId:
        (advanceAction === 'bill_against_advance' || advanceAction === 'advance_returned') &&
        effectiveAdvanceId
          ? effectiveAdvanceId
          : undefined,
    };
    const autoDescription =
      description.trim() ||
      (showEmployeeDesignation && selectedStaff
        ? `${resolvedCategory}${cleanSub ? ` (${cleanSub})` : ''} — ${selectedStaff.name}${cleanDesignation ? ` (${cleanDesignation})` : ''}`
        : `${resolvedCategory}${cleanSub ? ` (${cleanSub})` : ''} entry`);

    submitLockRef.current = true;
    setIsSaving(true);
    try {
      if (editingTransaction && onUpdateTransaction) {
        await onUpdateTransaction(editingTransaction.id, editingTransaction.version || 1, {
          date,
          register: effectiveRegister,
          type,
          sourceAccount: source,
          targetAccount: target,
          amount: numAmount,
          description: autoDescription,
          category: resolvedCategory,
          totalPaid: numAmount,
          vatStatus: 'no_vat',
          vatPercentage: 0,
          vatAmount: 0,
          ...staffMeta,
          ...subAndAdvMeta,
        });
      } else {
        await onAddTransaction(
          {
            date,
            register: effectiveRegister,
            type,
            sourceAccount: source,
            targetAccount: target,
            amount: numAmount,
            description: autoDescription,
            category: resolvedCategory,
            vatStatus: 'no_vat',
            vatPercentage: 0,
            vatAmount: 0,
            totalPaid: numAmount,
            createdBy: 'User',
            ...staffMeta,
            ...subAndAdvMeta,
          },
          clientRequestIdRef.current
        );
        try {
          sessionStorage.removeItem(DRAFT_STORAGE_KEY);
        } catch {
          // Ignore
        }
      }
      if (
        showEmployeeDesignation &&
        selectedStaff &&
        onSaveStaffMember &&
        cleanDesignation &&
        cleanDesignation !== (selectedStaff.designation || '').trim()
      ) {
        await onSaveStaffMember({
          ...selectedStaff,
          designation: cleanDesignation,
        });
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

  const isMultiMode = !editingTransaction && entryMode === 'multi' && Boolean(onBatchAddTransactions);

  return (
    <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div
        className={`bg-white rounded-t-2xl sm:rounded-2xl w-full max-h-[94dvh] flex flex-col shadow-2xl border border-slate-200 animate-in fade-in zoom-in duration-200 ${
          isMultiMode ? 'max-w-6xl' : 'max-w-lg'
        }`}
      >
        {/* Sticky Modal Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-4 border-b border-slate-100 shrink-0">
          <h3 className="text-base sm:text-lg font-bold text-slate-900 flex items-center">
            {editingTransaction ? (
              <span className="flex items-center">
                <Edit3 className="w-5 h-5 mr-2 text-indigo-600 shrink-0" /> Edit Transaction
              </span>
            ) : isMultiMode ? (
              <span className="flex items-center">
                <Table2 className="w-5 h-5 mr-2 text-emerald-600 shrink-0" /> Multiple Entry Sheet (Excel Mode)
              </span>
            ) : (
              <span className="flex items-center">
                <PlusCircle className="w-5 h-5 mr-2 text-emerald-600 shrink-0" /> Record Transaction
              </span>
            )}
          </h3>

          <div className="flex items-center gap-2 ml-auto">
            {!editingTransaction && onBatchAddTransactions && (
              <div className="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200">
                <button
                  type="button"
                  onClick={() => setEntryMode('single')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition whitespace-nowrap shrink-0 ${
                    entryMode === 'single'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Single Entry
                </button>
                <button
                  type="button"
                  onClick={() => setEntryMode('multi')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                    entryMode === 'multi'
                      ? 'bg-slate-900 text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Table2 className="w-3.5 h-3.5 text-emerald-400" />
                  Excel Sheet (Multi-Entry)
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={handleCancelAndDiscard}
              aria-label="Close modal"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {isMultiMode && onBatchAddTransactions ? (
          <MultiEntrySheet
            transactions={transactions}
            defaultRegister={defaultRegister}
            onBatchAddTransactions={onBatchAddTransactions}
            onClose={onClose}
            onRegisterDiscardHandler={(fn) => {
              multiDiscardRef.current = fn;
            }}
          />
        ) : (
        <>
        {/* Scrollable Form Body */}
        <form id="transaction-modal-form" noValidate onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-4 text-sm">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold uppercase text-slate-500 mb-1">Payment Source / Register</label>
              <select
                value={register}
                onChange={(e) => setRegister(e.target.value as Transaction['register'])}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 font-medium focus:outline-none focus:border-emerald-500"
              >
                <option value="ticket_counter">Ticket Counter Cash</option>
                <option value="supermarket">Supermarket Cash</option>
                <option value="bank_payment">Bank Payment (Direct Bank)</option>
                <option value="general">Capital From Owner</option>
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
              onChange={(e) => {
                const nextCat = e.target.value;
                setCategory(nextCat);
                if (isExpenseAdvanceCategory(nextCat)) {
                  const defaultSubs = getExpenseSubCategoryOptions(nextCat);
                  setSubCategory(defaultSubs[0] || '');
                } else {
                  setSubCategory('');
                }
                setCustomSubCategory('');
                setValidationError('');
                setSaveError(null);
              }}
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

          {type === 'expense' && (
            <div className="space-y-2.5">
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-500 mb-1">
                  Expense Sub-Category (Optional)
                </label>
                <select
                  value={subCategory}
                  onChange={(e) => {
                    setSubCategory(e.target.value);
                    if (e.target.value !== CUSTOM_SUBCATEGORY_VALUE) {
                      setCustomSubCategory('');
                    }
                    setValidationError('');
                  }}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 font-medium focus:outline-none focus:border-emerald-500"
                >
                  <option value="">-- General / No Sub-Category --</option>
                  {availableSubCategories.map((sub) => (
                    <option key={sub} value={sub}>
                      {sub}
                    </option>
                  ))}
                  <option value={CUSTOM_SUBCATEGORY_VALUE}>+ Custom Sub-Category...</option>
                </select>
                {subCategory === CUSTOM_SUBCATEGORY_VALUE && (
                  <input
                    type="text"
                    placeholder="Enter custom sub-category..."
                    value={customSubCategory}
                    onChange={(e) => {
                      setCustomSubCategory(e.target.value);
                      setValidationError('');
                    }}
                    className="mt-2 w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 font-medium focus:outline-none focus:border-emerald-500"
                  />
                )}
              </div>

              {!isStaffExpAdvCat && !isAdvSubGiven && !isAdvSubBill && !isAdvSubReturn && (
                <label className="flex items-start gap-2.5 bg-indigo-50/70 border border-indigo-200 rounded-xl px-3.5 py-2.5 cursor-pointer text-xs">
                  <input
                    type="checkbox"
                    checked={settledAgainstAdvance}
                    onChange={(e) => setSettledAgainstAdvance(e.target.checked)}
                    className="mt-0.5 w-4 h-4 rounded border-indigo-300 text-indigo-600"
                  />
                  <div>
                    <span className="font-bold text-indigo-900">
                      Bill Submitted Against Operational Staff Expense Advance ID
                    </span>
                    <span className="block text-[11px] text-indigo-700 mt-0.5">
                      Settles an actual operational bill against an existing Staff Expense Advance ID without deducting cash drawers or employee salary.
                    </span>
                  </div>
                </label>
              )}

              {(isStaffExpAdvCat || isAdvSubGiven) && !isAdvSubBill && !isAdvSubReturn && (
                <label className="flex items-start gap-2.5 bg-sky-50 border border-sky-200 rounded-xl px-3.5 py-2.5 cursor-pointer text-xs">
                  <input
                    type="checkbox"
                    checked={trackOnlyAdvance}
                    onChange={(e) => setTrackOnlyAdvance(e.target.checked)}
                    className="mt-0.5 w-4 h-4 rounded border-sky-300 text-sky-600"
                  />
                  <div>
                    <span className="font-bold text-sky-900">
                      Already Paid in Expenses — Track Only (Do Not Deduct Cash Again)
                    </span>
                    <span className="block text-[11px] text-sky-700 mt-0.5">
                      Keeps this entry in the staff advance balance without deducting Ticket Counter Cash or Supermarket Cash a second time.
                    </span>
                  </div>
                </label>
              )}
            </div>
          )}

          {showEmployeeDesignation && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-800 uppercase tracking-wider">
                  <Users className="w-4 h-4 text-emerald-600" />
                  {settledAgainstAdvance || isAdvSubBill
                    ? 'Staff Member Submitting Bill Against Advance'
                    : isDamageChargeCat && !isStaffExpAdvFlow
                      ? 'Employee Details (Damage Charge)'
                      : isStaffExpAdvFlow
                        ? 'Employee Details (Office Expense Advance)'
                        : 'Employee Details (Staff Salary / Advance)'}
                </div>
                {onSaveStaffMember && staffActionMode === 'none' && (
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleOpenAddStaff}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold transition"
                    >
                      <Plus className="w-3 h-3 text-emerald-400" />
                      Add New
                    </button>
                    {selectedStaff && (
                      <button
                        type="button"
                        onClick={handleOpenEditStaff}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 text-[11px] font-semibold transition"
                      >
                        <Edit3 className="w-3 h-3 text-slate-500" />
                        Edit
                      </button>
                    )}
                  </div>
                )}
              </div>

              {staffActionMode !== 'none' && onSaveStaffMember && (
                <div className="bg-white border border-emerald-200 rounded-xl p-3 space-y-2.5">
                  <div className="text-[11px] font-bold text-emerald-800 uppercase tracking-wider">
                    {staffActionMode === 'add' ? 'Add New Staff Member' : 'Edit Staff Member'}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      placeholder="Staff Name *"
                      value={staffDraftName}
                      onChange={(e) => {
                        setStaffDraftName(e.target.value);
                        setStaffDraftError('');
                      }}
                      className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-sm font-semibold text-slate-900 focus:outline-none focus:bg-white focus:border-emerald-500"
                    />
                    <input
                      type="text"
                      list="modal_employee_designations"
                      placeholder="Designation (optional)"
                      value={staffDraftDesignation}
                      onChange={(e) => setStaffDraftDesignation(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-sm text-slate-900 focus:outline-none focus:bg-white focus:border-emerald-500"
                    />
                  </div>
                  {staffDraftError && (
                    <div className="text-[11px] font-semibold text-rose-600">{staffDraftError}</div>
                  )}
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      disabled={isSavingStaffDraft}
                      onClick={() => {
                        setStaffActionMode('none');
                        setStaffDraftError('');
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={isSavingStaffDraft}
                      onClick={() => void handleSaveStaffDraft()}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-indigo-500 hover:bg-indigo-600 text-white text-[11px] font-bold disabled:opacity-60"
                    >
                      {isSavingStaffDraft ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Check className="w-3 h-3" />
                      )}
                      {staffActionMode === 'add' ? 'Save New Staff' : 'Save Changes'}
                    </button>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">
                    Staff Name
                  </label>
                  <select
                    value={selectedStaffId}
                    onChange={(e) => {
                      const id = e.target.value;
                      setSelectedStaffId(id);
                      setSelectedAdvanceId('');
                      const match = activeStaff.find((s) => s.id === id);
                      setStaffDesignation(match?.designation || '');
                      setStaffActionMode('none');
                    }}
                    className="w-full px-3 py-2 rounded-xl bg-white border border-slate-300 text-sm font-semibold text-slate-900 focus:outline-none focus:border-emerald-500"
                  >
                    {activeStaff.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">
                    Designation of Employee
                  </label>
                  <input
                    type="text"
                    list="modal_employee_designations"
                    placeholder="e.g. Manager, Driver, Cashier"
                    value={staffDesignation}
                    onChange={(e) => setStaffDesignation(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:border-emerald-500"
                  />
                  <datalist id="modal_employee_designations">
                    {DEFAULT_DESIGNATION_SUGGESTIONS.map((d) => (
                      <option key={d} value={d} />
                    ))}
                  </datalist>
                </div>
              </div>

              {requiresAdvanceId && (
                <div className="pt-1">
                  <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">
                    Original Staff Expense Advance ID *
                  </label>
                  {staffOpenAdvances.length > 0 ? (
                    <>
                      <select
                        required
                        value={effectiveAdvanceId}
                        onChange={(e) => {
                          setSelectedAdvanceId(e.target.value);
                          setValidationError('');
                        }}
                        className="w-full px-3 py-2 rounded-xl bg-white border border-slate-300 text-xs font-medium text-slate-900 focus:outline-none focus:border-emerald-500"
                      >
                        {staffOpenAdvances.map((adv) => (
                          <option key={adv.id} value={adv.id}>
                            [{adv.id}] {adv.tx.date} • {adv.subCategory} — Issued AED {adv.advanceAmount.toFixed(2)} (Remaining AED{' '}
                            {adv.remainingBalance.toFixed(2)})
                          </option>
                        ))}
                      </select>
                      {(() => {
                        const targetAdv = staffOpenAdvances.find((a) => a.id === effectiveAdvanceId);
                        if (!targetAdv) return null;
                        const enteredAmt = Math.max(0, numAmountPreview || 0);
                        const afterBal =
                          Math.round((targetAdv.remainingBalance - enteredAmt) * 100) / 100;
                        return (
                          <div className="mt-2 bg-indigo-50 border border-indigo-200 rounded-lg px-2.5 py-2 text-[11px] flex flex-wrap items-center justify-between gap-1.5">
                            <span className="text-indigo-900 font-medium">
                              {type === 'receipt' ? 'After cash return:' : 'After bill deduction:'}
                            </span>
                            <span className="font-mono font-bold tabular-nums text-indigo-950">
                              AED {targetAdv.remainingBalance.toFixed(2)}
                              {enteredAmt > 0 ? (
                                <>
                                  {' '}&minus; AED {enteredAmt.toFixed(2)} ={' '}
                                  <span
                                    className={
                                      afterBal < -0.005
                                        ? 'text-rose-700'
                                        : afterBal <= 0.005
                                          ? 'text-emerald-700'
                                          : 'text-amber-700'
                                    }
                                  >
                                    AED {afterBal.toFixed(2)}
                                    {afterBal < -0.005
                                      ? ' (Due to Staff)'
                                      : afterBal <= 0.005
                                        ? ' (Settled)'
                                        : ''}
                                  </span>
                                </>
                              ) : null}
                            </span>
                          </div>
                        );
                      })()}
                    </>
                  ) : (
                    <div className="bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-2 text-[11px] text-amber-900 font-medium">
                      No open Staff Expense Advance ID for {selectedStaff?.name}. Issue an operational expense advance first (separate from Payroll Salary Advance).
                    </div>
                  )}
                </div>
              )}

              {!requiresAdvanceId && (isStaffExpAdvFlow || isDamageChargeCat) && selectedStaff && (() => {
                const empSummary = advanceLedger.staffSummaries.find(
                  (s) => s.staffName.trim().toLowerCase() === selectedStaff.name.trim().toLowerCase()
                );
                if (!isStaffExpAdvFlow && !empSummary) return null;
                const advPaid = empSummary?.advanceGiven || 0;
                const billsDed = empSummary?.billsSubmitted || 0;
                const returned = empSummary?.cashReturned || 0;
                const currentBal = empSummary?.remainingBalance || 0;
                const enteredAmt = Math.max(0, numAmountPreview || 0);
                const isEditingSameAdvance = Boolean(
                  editingTransaction &&
                    empSummary?.advances.some((a) => a.id === editingTransaction.id)
                );
                const prevAmt = isEditingSameAdvance ? Number(editingTransaction?.amount) || 0 : 0;
                const previewNextBal = isEditingSameAdvance
                  ? Math.round((currentBal - prevAmt + enteredAmt) * 100) / 100
                  : Math.round((currentBal + enteredAmt) * 100) / 100;
                return (
                  <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-[11px] space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="font-bold text-amber-950">
                        {selectedStaff.name}&apos;s Office Expense Advance Balance
                      </span>
                      <span className="font-mono font-extrabold text-amber-900 tabular-nums">
                        {isStaffExpAdvFlow &&
                        enteredAmt > 0 &&
                        type === 'expense' &&
                        (!isEditingSameAdvance || Math.abs(enteredAmt - prevAmt) > 0.005) ? (
                          <>
                            AED {currentBal.toFixed(2)} &rarr; AED {previewNextBal.toFixed(2)}
                          </>
                        ) : (
                          <>Balance: AED {currentBal.toFixed(2)}</>
                        )}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-center">
                      <div className="bg-white/80 border border-amber-100 rounded-lg py-1.5 px-2">
                        <div className="text-[10px] text-slate-500">Advance Paid</div>
                        <div className="font-mono font-bold text-slate-900 tabular-nums">
                          AED {advPaid.toFixed(2)}
                        </div>
                      </div>
                      <div className="bg-white/80 border border-amber-100 rounded-lg py-1.5 px-2">
                        <div className="text-[10px] text-indigo-600">Bills Deducted</div>
                        <div className="font-mono font-bold text-indigo-700 tabular-nums">
                          -AED {billsDed.toFixed(2)}
                        </div>
                      </div>
                      <div className="bg-white/80 border border-amber-100 rounded-lg py-1.5 px-2">
                        <div className="text-[10px] text-emerald-600">Cash Returned</div>
                        <div className="font-mono font-bold text-emerald-700 tabular-nums">
                          -AED {returned.toFixed(2)}
                        </div>
                      </div>
                    </div>
                    <div className="text-[10px] text-amber-800">
                      Tracked as an operational Staff Expense Advance (separate from Payroll Salary Advance). Submitted bills deduct from this balance.
                    </div>
                  </div>
                );
              })()}
            </div>
          )}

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
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-indigo-500 text-white font-semibold text-xs sm:text-sm hover:bg-indigo-600 shadow-sm transition disabled:opacity-60"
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
        </>
        )}
      </div>
    </div>
  );
};
