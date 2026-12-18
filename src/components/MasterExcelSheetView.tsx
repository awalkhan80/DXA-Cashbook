import React, { useMemo, useRef, useState } from 'react';
import { Transaction, TransactionType } from '../types/accounting';
import { DashboardFlowFilter, isCashInTransaction, exportToExcel, matchesAmountQuery } from '../utils/accountingEngine';
import {
  CATEGORY_OPTIONS_BY_TYPE,
  MasterSheetRow,
  buildMasterSheetCreatePayload,
  buildMasterSheetUpdatePatch,
  createRowKey,
  getTodayIsoDate,
  isMasterRowModified,
  normalizeIsoDate,
  parseFlexibleAmount,
  parseFlexibleDateCell,
  parsePastedExcelText,
  sortTransactionsByDate,
  transactionToMasterRow,
} from '../utils/multiEntryParser';
import { createClientRequestId, sanitizeFirestoreId } from '../services/firestoreLedger';
import {
  AlertTriangle,
  ArrowDown,
  ArrowDownLeft,
  ArrowUp,
  ArrowUpRight,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Download,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Scale,
  Search,
  Table2,
  Trash2,
} from 'lucide-react';

export interface MasterSheetChangesPayload {
  toAdd: Partial<Transaction>[];
  toUpdate: {
    existingTx: Transaction;
    updatedData: Partial<Transaction>;
  }[];
  toDeleteIds: string[];
}

interface MasterExcelSheetViewProps {
  transactions: Transaction[];
  onApplyMasterSheetChanges: (payload: MasterSheetChangesPayload) => Promise<void>;
  isCloudBusy?: boolean;
}

type ModuleTab = 'all' | 'ticket_counter' | 'supermarket' | 'bank_payment' | 'general';
type SheetColKey =
  | 'date'
  | 'register'
  | 'type'
  | 'category'
  | 'description'
  | 'supplierOrRef'
  | 'amount'
  | 'vatAmount';

function makeBlankMasterRow(
  date: string,
  register: Transaction['register'],
  type: TransactionType
): MasterSheetRow {
  const cat = (CATEGORY_OPTIONS_BY_TYPE[type] || CATEGORY_OPTIONS_BY_TYPE.expense)[0];
  return {
    rowKey: createRowKey(),
    date,
    register,
    type,
    category: cat,
    description: '',
    supplierOrRef: '',
    amount: '',
    vatAmount: '0',
    status: 'posted',
  };
}

function isNewMasterRowBlank(row: MasterSheetRow): boolean {
  return (
    !row.existingId &&
    !row.description.trim() &&
    !row.supplierOrRef.trim() &&
    (!row.amount.trim() || parseFlexibleAmount(row.amount) === 0)
  );
}

export const MasterExcelSheetView: React.FC<MasterExcelSheetViewProps> = ({
  transactions,
  onApplyMasterSheetChanges,
  isCloudBusy = false,
}) => {
  const todayStr = getTodayIsoDate();

  const [moduleFilter, setModuleFilter] = useState<ModuleTab>('all');
  const [flowFilter, setFlowFilter] = useState<DashboardFlowFilter>('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [amountQuery, setAmountQuery] = useState('');
  const [showReversed, setShowReversed] = useState(false);
  const [showChangedOnly, setShowChangedOnly] = useState(false);
  const [dateSortOrder, setDateSortOrder] = useState<'asc' | 'desc'>('asc');
  const [visibleLimit, setVisibleLimit] = useState<number>(150);

  // Separate dirty tracking maps so background Firestore syncs never wipe live edits
  const [editedById, setEditedById] = useState<Record<string, MasterSheetRow>>({});
  const [deletedIds, setDeletedIds] = useState<Set<string>>(() => new Set());
  const [newRows, setNewRows] = useState<MasterSheetRow[]>(() => [
    makeBlankMasterRow(todayStr, 'ticket_counter', 'expense'),
    makeBlankMasterRow(todayStr, 'supermarket', 'expense'),
    makeBlankMasterRow(todayStr, 'bank_payment', 'expense'),
  ]);

  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);
  const [saveSuccessNotice, setSaveSuccessNotice] = useState<string | null>(null);

  const cellRefs = useRef<Record<string, HTMLElement | null>>({});
  const saveLockRef = useRef(false);

  const safeTransactions = useMemo(
    () => (Array.isArray(transactions) ? transactions.filter(Boolean) : []),
    [transactions]
  );

  const txById = useMemo(
    () => new Map(safeTransactions.map((tx) => [tx.id, tx])),
    [safeTransactions]
  );

  // Module counts (active posted + visible existing)
  const moduleCounts = useMemo(() => {
    const counts = {
      all: 0,
      ticket_counter: 0,
      supermarket: 0,
      bank_payment: 0,
      general: 0,
    };
    for (const tx of safeTransactions) {
      if (!showReversed && tx.status === 'reversed') continue;
      counts.all += 1;
      if (tx.register in counts) {
        counts[tx.register] += 1;
      }
    }
    return counts;
  }, [safeTransactions, showReversed]);

  // Unified row projection: in Oldest First ('asc'), earliest dates start at Row 1 with new rows at the bottom like Excel; in Newest First ('desc'), new rows sit at the top
  const allProjectedRows = useMemo(() => {
    const existingFiltered = safeTransactions.filter(
      (tx) => showReversed || tx.status === 'posted'
    );
    const existingProjected = sortTransactionsByDate(existingFiltered, dateSortOrder)
      .map((tx) => {
        const edited = editedById[tx.id];
        const row = edited || transactionToMasterRow(tx);
        const isDeleted = deletedIds.has(tx.id);
        const isModified = Boolean(edited && isMasterRowModified(tx, edited));
        return {
          kind: 'existing' as const,
          tx,
          row,
          isDeleted,
          isModified,
        };
      });

    const newProjected = newRows.map((row) => ({
      kind: 'new' as const,
      tx: undefined,
      row,
      isDeleted: false,
      isModified: !isNewMasterRowBlank(row),
    }));

    return dateSortOrder === 'asc'
      ? [...existingProjected, ...newProjected]
      : [...newProjected, ...existingProjected];
  }, [safeTransactions, showReversed, dateSortOrder, editedById, deletedIds, newRows]);

  // Apply module, flow, date, search, and changed-only filters
  const filteredEntries = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return allProjectedRows.filter((entry) => {
      const r = entry.row;
      const isBlankNew = entry.kind === 'new' && isNewMasterRowBlank(r);

      if (showChangedOnly) {
        if (!entry.isModified && !entry.isDeleted) return false;
      }

      if (moduleFilter !== 'all' && r.register !== moduleFilter) {
        return false;
      }

      if (!isBlankNew) {
        const isIn = isCashInTransaction({ type: r.type, register: r.register });
        if (flowFilter === 'cash_in' && !isIn) return false;
        if (flowFilter === 'cash_out' && isIn) return false;
        if (startDate && r.date < startDate) return false;
        if (endDate && r.date > endDate) return false;
        const rowAmt = Number(String(r.amount || '').replace(/,/g, '')) || 0;
        if (amountQuery.trim() && !matchesAmountQuery(rowAmt, amountQuery)) return false;
        if (q) {
          const hay = `${r.description} ${r.category} ${r.supplierOrRef} ${r.date} ${rowAmt} ${rowAmt.toFixed(2)}`.toLowerCase();
          if (!hay.includes(q.replace(/,/g, ''))) return false;
        }
      }

      return true;
    });
  }, [
    allProjectedRows,
    showChangedOnly,
    moduleFilter,
    flowFilter,
    startDate,
    endDate,
    searchTerm,
    amountQuery,
  ]);

  const displayedEntries = useMemo(
    () => filteredEntries.slice(0, visibleLimit),
    [filteredEntries, visibleLimit]
  );

  // Live totals across currently filtered non-deleted, non-blank posted entries (incorporating edits!)
  const filteredTotals = useMemo(() => {
    let cashIn = 0;
    let cashOut = 0;
    let count = 0;
    for (const entry of filteredEntries) {
      if (entry.isDeleted) continue;
      if (entry.row.status === 'reversed') continue;
      if (entry.kind === 'new' && isNewMasterRowBlank(entry.row)) continue;
      const amt = parseFlexibleAmount(entry.row.amount);
      if (amt <= 0) continue;
      count += 1;
      if (isCashInTransaction({ type: entry.row.type, register: entry.row.register })) {
        cashIn += amt;
      } else {
        cashOut += amt;
      }
    }
    return {
      cashIn: Math.round(cashIn * 100) / 100,
      cashOut: Math.round(cashOut * 100) / 100,
      net: Math.round((cashIn - cashOut) * 100) / 100,
      count,
    };
  }, [filteredEntries]);

  // Diff counters & row validation
  const diffSummary = useMemo(() => {
    const editedEntries: { tx: Transaction; row: MasterSheetRow }[] = [];
    for (const [id, editedRow] of Object.entries(editedById)) {
      if (deletedIds.has(id)) continue;
      const orig = txById.get(id);
      if (orig && isMasterRowModified(orig, editedRow)) {
        editedEntries.push({ tx: orig, row: editedRow });
      }
    }

    const activeNewRows = newRows.filter((r) => !isNewMasterRowBlank(r));
    const deleteIdsList = Array.from(deletedIds).filter((id) => txById.has(id));

    const rowErrors: Record<string, { col: SheetColKey; message: string }> = {};
    for (const r of activeNewRows) {
      if (!normalizeIsoDate(r.date)) {
        rowErrors[r.rowKey] = { col: 'date', message: 'Date must be YYYY-MM-DD' };
        continue;
      }
      const amt = parseFlexibleAmount(r.amount);
      if (!Number.isFinite(amt) || amt <= 0) {
        rowErrors[r.rowKey] = { col: 'amount', message: 'Amount must be > 0' };
        continue;
      }
      const vat = parseFlexibleAmount(r.vatAmount);
      if (vat < 0 || vat > amt) {
        rowErrors[r.rowKey] = { col: 'vatAmount', message: 'VAT must be between 0 and Amount' };
      }
    }
    for (const { row } of editedEntries) {
      if (!normalizeIsoDate(row.date)) {
        rowErrors[row.rowKey] = { col: 'date', message: 'Date must be YYYY-MM-DD' };
        continue;
      }
      const amt = parseFlexibleAmount(row.amount);
      if (!Number.isFinite(amt) || amt <= 0) {
        rowErrors[row.rowKey] = { col: 'amount', message: 'Amount must be > 0' };
        continue;
      }
      const vat = parseFlexibleAmount(row.vatAmount);
      if (vat < 0 || vat > amt) {
        rowErrors[row.rowKey] = { col: 'vatAmount', message: 'VAT must be between 0 and Amount' };
      }
    }

    const totalPendingChanges =
      editedEntries.length + activeNewRows.length + deleteIdsList.length;

    return {
      editedEntries,
      activeNewRows,
      deleteIdsList,
      rowErrors,
      totalPendingChanges,
    };
  }, [editedById, deletedIds, txById, newRows]);

  const setCellRef = (rowKey: string, col: SheetColKey) => (el: HTMLElement | null) => {
    cellRefs.current[`${rowKey}:${col}`] = el;
  };

  const focusRowCell = (indexInDisplayed: number, col: SheetColKey) => {
    const target = displayedEntries[indexInDisplayed];
    if (!target) return;
    window.requestAnimationFrame(() => {
      const el = cellRefs.current[`${target.row.rowKey}:${col}`];
      if (el && typeof el.focus === 'function') {
        el.focus();
        if (el instanceof HTMLInputElement && el.type !== 'date') {
          el.select();
        }
      }
    });
  };

  const getDefaultRegisterForNew = (): Transaction['register'] =>
    moduleFilter === 'all' ? 'ticket_counter' : moduleFilter;

  const updateCell = <K extends keyof MasterSheetRow>(
    entry: (typeof displayedEntries)[number],
    field: K,
    value: MasterSheetRow[K]
  ) => {
    setValidationError(null);
    setSaveError(null);
    setSaveSuccessNotice(null);

    const safeFallbackDate = entry.tx
      ? parseFlexibleDateCell(entry.tx.date, todayStr)
      : todayStr;

    const applyFieldPatch = (row: MasterSheetRow): MasterSheetRow => {
      if (field === 'date') {
        const normalized = normalizeIsoDate(value);
        return {
          ...row,
          date: normalized || normalizeIsoDate(row.date) || safeFallbackDate,
        };
      }
      if (field === 'type') {
        const nextType = value as TransactionType;
        const nextCats = CATEGORY_OPTIONS_BY_TYPE[nextType] || CATEGORY_OPTIONS_BY_TYPE.expense;
        const prevCats = CATEGORY_OPTIONS_BY_TYPE[row.type] || [];
        const switchCat = !row.category.trim() || prevCats.includes(row.category);
        return {
          ...row,
          type: nextType,
          category: switchCat ? nextCats[0] : row.category,
        };
      }
      return { ...row, [field]: value };
    };

    if (entry.kind === 'new') {
      setNewRows((prev) =>
        prev.map((r) => (r.rowKey === entry.row.rowKey ? applyFieldPatch(r) : r))
      );
      return;
    }

    const tx = entry.tx!;
    if (tx.status === 'reversed') return;

    setEditedById((prev) => {
      const base = prev[tx.id] || transactionToMasterRow(tx);
      const updated = applyFieldPatch(base);
      if (!isMasterRowModified(tx, updated)) {
        const next = { ...prev };
        delete next[tx.id];
        return next;
      }
      return { ...prev, [tx.id]: updated };
    });
  };

  const handleDateBlur = (entry: (typeof displayedEntries)[number]) => {
    const safeFallbackDate = entry.tx
      ? parseFlexibleDateCell(entry.tx.date, todayStr)
      : todayStr;
    if (!normalizeIsoDate(entry.row.date)) {
      updateCell(entry, 'date', safeFallbackDate);
    }
  };

  const handleDateCellPaste = (
    e: React.ClipboardEvent<HTMLInputElement>,
    entry: (typeof displayedEntries)[number]
  ) => {
    const text = e.clipboardData.getData('text/plain');
    if (!text) return;
    if (text.includes('\t') || text.includes('\n')) {
      handleCellPaste(e);
      return;
    }
    const parsedSingle = normalizeIsoDate(text);
    if (parsedSingle) {
      e.preventDefault();
      updateCell(entry, 'date', parsedSingle);
    }
  };

  const handleAddNewRows = (count: number) => {
    const reg = getDefaultRegisterForNew();
    const added = Array.from({ length: count }, () =>
      makeBlankMasterRow(todayStr, reg, 'expense')
    );
    setNewRows((prev) =>
      dateSortOrder === 'asc' ? [...prev, ...added] : [...added, ...prev]
    );
    if (dateSortOrder === 'asc') {
      setVisibleLimit((prev) => Math.max(prev, filteredEntries.length + count));
    }
    setSaveSuccessNotice(null);
  };

  const handleDuplicateToNewRow = (row: MasterSheetRow) => {
    const copy: MasterSheetRow = {
      ...row,
      rowKey: createRowKey(),
      existingId: undefined,
      status: 'posted',
    };
    setNewRows((prev) => [copy, ...prev]);
    setSaveSuccessNotice(null);
  };

  const handleUndoExistingRow = (txId: string) => {
    setEditedById((prev) => {
      const next = { ...prev };
      delete next[txId];
      return next;
    });
    setDeletedIds((prev) => {
      if (!prev.has(txId)) return prev;
      const next = new Set(prev);
      next.delete(txId);
      return next;
    });
    setValidationError(null);
  };

  const handleToggleDeleteRow = (entry: (typeof displayedEntries)[number]) => {
    setValidationError(null);
    setSaveError(null);
    setSaveSuccessNotice(null);
    if (entry.kind === 'new') {
      setNewRows((prev) => {
        const remaining = prev.filter((r) => r.rowKey !== entry.row.rowKey);
        return remaining.length > 0
          ? remaining
          : [makeBlankMasterRow(todayStr, getDefaultRegisterForNew(), 'expense')];
      });
      return;
    }
    const id = entry.tx!.id;
    setDeletedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleDiscardAllChanges = () => {
    setEditedById({});
    setDeletedIds(new Set());
    setNewRows([makeBlankMasterRow(todayStr, getDefaultRegisterForNew(), 'expense')]);
    setValidationError(null);
    setSaveError(null);
    setPasteNotice(null);
    setShowChangedOnly(false);
  };

  const handleCellKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement | HTMLSelectElement>,
    displayedIdx: number,
    col: SheetColKey
  ) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (displayedIdx + 1 < displayedEntries.length) {
        focusRowCell(displayedIdx + 1, col);
      } else {
        handleAddNewRows(1);
      }
    }
  };

  const handleCellPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text/plain');
    if (!text) return;
    if (!text.includes('\t') && !text.includes('\n')) return;

    e.preventDefault();
    const defaultReg =
      moduleFilter === 'ticket_counter' ||
      moduleFilter === 'supermarket' ||
      moduleFilter === 'bank_payment'
        ? moduleFilter
        : 'ticket_counter';

    const parsed = parsePastedExcelText(text, {
      date: todayStr,
      register: defaultReg,
      type: 'expense',
    });
    if (parsed.length === 0) return;

    const mapped: MasterSheetRow[] = parsed.map((p) => ({
      rowKey: p.rowKey,
      date: p.date,
      register: p.register,
      type: p.type,
      category: p.category,
      description: p.description,
      supplierOrRef: '',
      amount: p.amount,
      vatAmount: '0',
      status: 'posted',
    }));

    setNewRows((prev) => {
      const existingFilled = prev.filter((r) => !isNewMasterRowBlank(r));
      return [...mapped, ...existingFilled, makeBlankMasterRow(todayStr, defaultReg, 'expense')];
    });
    setPasteNotice(`Added ${mapped.length} pasted ${mapped.length === 1 ? 'row' : 'rows'} at top of sheet.`);
    setValidationError(null);
    setSaveError(null);
    setSaveSuccessNotice(null);
  };

  const handleSaveAllChanges = async () => {
    if (saveLockRef.current || isCloudBusy) return;
    setValidationError(null);
    setSaveError(null);
    setSaveSuccessNotice(null);

    if (diffSummary.totalPendingChanges === 0) {
      setValidationError('No changes to save yet. Edit any cell or fill a new row first.');
      return;
    }

    const firstErrEntry = Object.entries(diffSummary.rowErrors)[0];
    if (firstErrEntry) {
      const [errRowKey, errInfo] = firstErrEntry;
      const badDisplayedIdx = displayedEntries.findIndex((item) => item.row.rowKey === errRowKey);
      const badFilteredIdx = filteredEntries.findIndex((item) => item.row.rowKey === errRowKey);
      const badProjected = allProjectedRows.find((item) => item.row.rowKey === errRowKey);
      const descSnippet = badProjected?.row.description.trim();
      const rowNumText =
        badFilteredIdx >= 0 ? `Row #${badFilteredIdx + 1}` : descSnippet ? `Entry` : 'Highlighted row';
      const detailLabel = descSnippet ? ` ("${descSnippet.slice(0, 32)}")` : '';
      setValidationError(
        `Fix ${rowNumText}${detailLabel}: ${errInfo.message}.`
      );
      if (badFilteredIdx >= visibleLimit) {
        setVisibleLimit(badFilteredIdx + 25);
      } else if (badFilteredIdx < 0) {
        setModuleFilter('all');
        setFlowFilter('all');
        setStartDate('');
        setEndDate('');
        setSearchTerm('');
        setAmountQuery('');
        setShowChangedOnly(true);
      }
      if (badDisplayedIdx >= 0) {
        focusRowCell(badDisplayedIdx, errInfo.col);
      }
      return;
    }

    const batchId = createClientRequestId('ms');
    const toAdd = diffSummary.activeNewRows.map((row, idx) =>
      buildMasterSheetCreatePayload(
        row,
        sanitizeFirestoreId(`${batchId}_${idx}`, 'ms_row')
      )
    );

    const toUpdate = diffSummary.editedEntries.map(({ tx, row }) => ({
      existingTx: tx,
      updatedData: buildMasterSheetUpdatePatch(tx, row),
    }));

    const toDeleteIds = diffSummary.deleteIdsList;

    saveLockRef.current = true;
    setIsSaving(true);
    try {
      await onApplyMasterSheetChanges({
        toAdd,
        toUpdate,
        toDeleteIds,
      });
      setEditedById({});
      setDeletedIds(new Set());
      setNewRows([makeBlankMasterRow(todayStr, getDefaultRegisterForNew(), 'expense')]);
      setShowChangedOnly(false);
      setSaveSuccessNotice(
        `Saved ${toUpdate.length} edited, ${toAdd.length} added, and ${toDeleteIds.length} removed entries to Firebase Firestore.`
      );
    } catch (err) {
      setSaveError(
        err instanceof Error
          ? err.message
          : 'Failed to apply sheet changes to Firebase Firestore.'
      );
    } finally {
      saveLockRef.current = false;
      setIsSaving(false);
    }
  };

  const moduleTabs: { id: ModuleTab; label: string; count: number }[] = [
    { id: 'all', label: 'All Modules', count: moduleCounts.all },
    { id: 'ticket_counter', label: 'Ticket Counter', count: moduleCounts.ticket_counter },
    { id: 'supermarket', label: 'Supermarket', count: moduleCounts.supermarket },
    { id: 'bank_payment', label: 'Bank Payment', count: moduleCounts.bank_payment },
    { id: 'general', label: 'General', count: moduleCounts.general },
  ];

  return (
    <div className="space-y-4">
      {/* Header & Primary Save Strip */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="flex items-start sm:items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-slate-900 text-emerald-400 flex items-center justify-center shrink-0">
              <Table2 className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-lg sm:text-xl font-bold text-slate-900">
                Master Excel Sheet — All Modules
              </h2>
              <p className="text-xs text-slate-500">
                Open every transaction from Ticket Counter, Supermarket, Bank Payments, and General in one spreadsheet to add new entries or fix existing ones inline.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleAddNewRows(1)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4 text-emerald-400" /> Add Row
            </button>
            <button
              type="button"
              onClick={() => handleAddNewRows(5)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-xs font-semibold transition whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" /> +5 Rows
            </button>
            <button
              type="button"
              onClick={() => void exportToExcel(safeTransactions)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 text-xs font-semibold transition whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5 text-blue-600" /> Export .xlsx
            </button>
            {diffSummary.totalPendingChanges > 0 && (
              <button
                type="button"
                disabled={isSaving}
                onClick={handleDiscardAllChanges}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-semibold transition whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Discard ({diffSummary.totalPendingChanges})
              </button>
            )}
            <button
              type="button"
              disabled={isSaving || isCloudBusy || diffSummary.totalPendingChanges === 0}
              onClick={() => void handleSaveAllChanges()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-500 hover:bg-indigo-600 disabled:opacity-50 text-white text-xs sm:text-sm font-bold shadow-sm transition whitespace-nowrap shrink-0"
            >
              {isSaving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Save className="w-4 h-4" />
              )}
              {isSaving
                ? 'Saving to Firestore...'
                : `Save Changes (${diffSummary.totalPendingChanges})`}
            </button>
          </div>
        </div>

        {/* Module Switcher Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-1.5 bg-slate-100 p-1 rounded-xl border border-slate-200">
            {moduleTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setModuleFilter(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition whitespace-nowrap shrink-0 tabular-nums ${
                  moduleFilter === tab.id
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'text-slate-700 hover:text-slate-950 hover:bg-white/70'
                }`}
              >
                {tab.label} ({tab.count})
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200">
              <button
                type="button"
                onClick={() => setFlowFilter('all')}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition whitespace-nowrap shrink-0 ${
                  flowFilter === 'all' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                All Flow
              </button>
              <button
                type="button"
                onClick={() => setFlowFilter('cash_in')}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition whitespace-nowrap shrink-0 inline-flex items-center gap-1 ${
                  flowFilter === 'cash_in'
                    ? 'bg-indigo-500 text-white shadow-sm'
                    : 'text-emerald-700'
                }`}
              >
                <ArrowDownLeft className="w-3 h-3" /> Cash In
              </button>
              <button
                type="button"
                onClick={() => setFlowFilter('cash_out')}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition whitespace-nowrap shrink-0 inline-flex items-center gap-1 ${
                  flowFilter === 'cash_out'
                    ? 'bg-rose-600 text-white shadow-sm'
                    : 'text-rose-700'
                }`}
              >
                <ArrowUpRight className="w-3 h-3" /> Cash Out
              </button>
            </div>

            <button
              type="button"
              onClick={() => setDateSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
              title="Toggle Date sort order"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-xs font-semibold text-slate-800 transition whitespace-nowrap shrink-0"
            >
              {dateSortOrder === 'asc' ? (
                <>
                  <ArrowUp className="w-3.5 h-3.5 text-emerald-700" />
                  Date: Oldest First
                </>
              ) : (
                <>
                  <ArrowDown className="w-3.5 h-3.5 text-slate-700" />
                  Date: Newest First
                </>
              )}
            </button>
          </div>
        </div>

        {/* Filter Inputs & Status Toggles */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
          <div className="lg:col-span-2">
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
              Search Sheet
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                placeholder="Search description, category, supplier, ref..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs sm:text-sm text-slate-800 focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
              Amount (AED)
            </label>
            <div className="relative">
              <span className="absolute left-3 top-2.5 text-[11px] font-bold text-slate-400 pointer-events-none">
                AED
              </span>
              <input
                type="text"
                inputMode="decimal"
                placeholder="2200 / 100-500"
                title="Filter by exact amount (2200), range (100-500), or comparison (>500, <200)"
                value={amountQuery}
                onChange={(e) => setAmountQuery(e.target.value)}
                className="w-full pl-11 pr-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs sm:text-sm text-slate-800 tabular-nums focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
              From Date
            </label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs sm:text-sm text-slate-800 focus:outline-none focus:border-emerald-500 tabular-nums"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
              To Date
            </label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs sm:text-sm text-slate-800 focus:outline-none focus:border-emerald-500 tabular-nums"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3 py-1.5">
            <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer whitespace-nowrap">
              <input
                type="checkbox"
                checked={showChangedOnly}
                onChange={(e) => setShowChangedOnly(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 text-emerald-600"
              />
              Changed Only
            </label>
            <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer whitespace-nowrap">
              <input
                type="checkbox"
                checked={showReversed}
                onChange={(e) => setShowReversed(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 text-emerald-600"
              />
              Show Reversed
            </label>
          </div>
        </div>

        {/* Live Totals + Pending Diff Strip */}
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 pt-3 border-t border-slate-100 text-xs tabular-nums">
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1.5 text-emerald-700 font-bold">
              <ArrowDownLeft className="w-3.5 h-3.5" />
              Cash In: +AED {filteredTotals.cashIn.toLocaleString(undefined, { minimumFractionDigits: 2 })}
            </span>
            <span className="inline-flex items-center gap-1.5 text-rose-700 font-bold">
              <ArrowUpRight className="w-3.5 h-3.5" />
              Cash Out: -AED {filteredTotals.cashOut.toLocaleString(undefined, { minimumFractionDigits: 2 })}
            </span>
            <span className="inline-flex items-center gap-1.5 text-slate-900 font-bold">
              <Scale className="w-3.5 h-3.5 text-slate-500" />
              Net Flow: {filteredTotals.net < 0 ? '-' : '+'}AED{' '}
              {Math.abs(filteredTotals.net).toLocaleString(undefined, { minimumFractionDigits: 2 })}
            </span>
            <span className="text-slate-500">({filteredTotals.count} posted rows)</span>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-slate-600">
            <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
              <ClipboardPaste className="w-3.5 h-3.5 text-emerald-600" />
              Paste Excel rows anywhere (<kbd className="px-1 bg-slate-100 border border-slate-300 rounded">Ctrl+V</kbd>)
            </span>
            <span className="font-semibold text-amber-700">
              Edited: {diffSummary.editedEntries.length}
            </span>
            <span className="font-semibold text-emerald-700">
              New: {diffSummary.activeNewRows.length}
            </span>
            <span className="font-semibold text-rose-700">
              Delete: {diffSummary.deleteIdsList.length}
            </span>
          </div>
        </div>
      </div>

      {/* Notices & Errors */}
      {pasteNotice && (
        <div className="bg-emerald-50 border border-emerald-300 text-emerald-900 rounded-xl px-4 py-2.5 text-xs font-semibold flex items-center justify-between">
          <span>{pasteNotice}</span>
          <button type="button" onClick={() => setPasteNotice(null)} className="underline">
            Dismiss
          </button>
        </div>
      )}

      {saveSuccessNotice && (
        <div className="bg-emerald-50 border border-emerald-300 text-emerald-950 rounded-xl px-4 py-2.5 text-xs font-semibold flex items-center justify-between">
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            {saveSuccessNotice}
          </span>
          <button type="button" onClick={() => setSaveSuccessNotice(null)} className="underline">
            Dismiss
          </button>
        </div>
      )}

      {validationError && (
        <div className="bg-rose-50 border border-rose-300 text-rose-800 rounded-xl px-4 py-2.5 text-xs font-semibold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{validationError}</span>
        </div>
      )}

      {saveError && (
        <div className="bg-rose-50 border-2 border-rose-300 text-rose-900 rounded-xl px-4 py-3 text-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <div className="font-bold">Could Not Save Master Sheet Changes</div>
            <div>{saveError}</div>
          </div>
          <button
            type="button"
            disabled={isSaving}
            onClick={() => void handleSaveAllChanges()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold shrink-0 self-start sm:self-center"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Retry Save
          </button>
        </div>
      )}

      {/* Main Unified Excel Grid */}
      <div className="bg-white rounded-2xl border border-slate-300 shadow-sm overflow-hidden">
        <div className="overflow-x-auto max-h-[68dvh]">
          <table className="w-full min-w-[1140px] border-collapse text-xs">
            <thead className="bg-slate-100 sticky top-0 z-20 text-slate-700 font-bold uppercase tracking-wider text-[11px]">
              <tr>
                <th className="border-b border-r border-slate-300 px-2 py-2.5 w-20 text-center">Row</th>
                <th className="border-b border-r border-slate-300 px-2.5 py-2.5 w-36 text-left">
                  <button
                    type="button"
                    onClick={() => setDateSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
                    className="inline-flex items-center gap-1 uppercase tracking-wider hover:text-slate-950 transition whitespace-nowrap"
                    title="Click to switch date order"
                  >
                    <span>Date</span>
                    {dateSortOrder === 'asc' ? (
                      <ArrowUp className="w-3.5 h-3.5 text-emerald-700" />
                    ) : (
                      <ArrowDown className="w-3.5 h-3.5 text-slate-600" />
                    )}
                  </button>
                </th>
                <th className="border-b border-r border-slate-300 px-2.5 py-2.5 w-36 text-left">Module</th>
                <th className="border-b border-r border-slate-300 px-2.5 py-2.5 w-36 text-left">Type</th>
                <th className="border-b border-r border-slate-300 px-2.5 py-2.5 w-44 text-left">Category</th>
                <th className="border-b border-r border-slate-300 px-2.5 py-2.5 text-left">Description</th>
                <th className="border-b border-r border-slate-300 px-2.5 py-2.5 w-36 text-left">Payee / Ref</th>
                <th className="border-b border-r border-slate-300 px-2.5 py-2.5 w-28 text-right">Amount</th>
                <th className="border-b border-r border-slate-300 px-2.5 py-2.5 w-24 text-right">VAT</th>
                <th className="border-b border-r border-slate-300 px-2 py-2.5 w-20 text-center">Flow</th>
                <th className="border-b border-slate-300 px-2 py-2.5 w-24 text-center">Actions</th>
              </tr>
            </thead>
            <tbody key={dateSortOrder}>
              {displayedEntries.length === 0 ? (
                <tr>
                  <td colSpan={11} className="py-10 text-center text-slate-400 text-sm">
                    No entries match the current filters. Try clearing your filter or click Add Row.
                  </td>
                </tr>
              ) : (
                displayedEntries.map((entry, idx) => {
                  const r = entry.row;
                  const isReversed = r.status === 'reversed';
                  const isLocked = isReversed || entry.isDeleted;
                  const rowError = diffSummary.rowErrors[r.rowKey];
                  const isBlankNew = entry.kind === 'new' && isNewMasterRowBlank(r);
                  const isIn = isCashInTransaction({ type: r.type, register: r.register });
                  const catListId = `ms_cat_${r.rowKey}`;
                  const catOptions =
                    CATEGORY_OPTIONS_BY_TYPE[r.type] || CATEGORY_OPTIONS_BY_TYPE.expense;

                  let rowBg = 'bg-white hover:bg-slate-50/70';
                  if (rowError) rowBg = 'bg-rose-50/90';
                  else if (entry.isDeleted) rowBg = 'bg-rose-50/60 opacity-60 line-through';
                  else if (isReversed) rowBg = 'bg-slate-100/80 opacity-60';
                  else if (entry.kind === 'new')
                    rowBg = isBlankNew
                      ? 'bg-emerald-50/20 hover:bg-emerald-50/40'
                      : 'bg-emerald-50/60';
                  else if (entry.isModified) rowBg = 'bg-amber-50/70';

                  return (
                    <tr key={r.rowKey} className={rowBg}>
                      <td
                        className="border-b border-r border-slate-200 px-2 py-1 text-center font-mono text-[11px] bg-slate-50/80 select-none whitespace-nowrap tabular-nums"
                        title={rowError?.message || undefined}
                      >
                        <div className="flex items-center justify-center gap-1">
                          <span className="text-slate-400">{idx + 1}</span>
                          {rowError ? (
                            <span className="text-rose-600 font-bold" title={rowError.message}>
                              Err
                            </span>
                          ) : entry.isDeleted ? (
                            <span className="text-rose-700 font-bold">Del</span>
                          ) : isReversed ? (
                            <span className="text-slate-500 font-semibold">Rev</span>
                          ) : entry.kind === 'new' ? (
                            <span className="text-emerald-700 font-bold">
                              {isBlankNew ? '+' : 'New'}
                            </span>
                          ) : entry.isModified ? (
                            <span className="text-amber-700 font-bold">Edit</span>
                          ) : null}
                        </div>
                      </td>

                      <td className="border-b border-r border-slate-200 p-0">
                        <input
                          ref={setCellRef(r.rowKey, 'date')}
                          type="date"
                          disabled={isLocked}
                          value={normalizeIsoDate(r.date) || r.date}
                          onChange={(e) => updateCell(entry, 'date', e.target.value)}
                          onBlur={() => handleDateBlur(entry)}
                          onKeyDown={(e) => handleCellKeyDown(e, idx, 'date')}
                          onPaste={(e) => handleDateCellPaste(e, entry)}
                          className={`w-full h-9 px-2 text-xs font-mono focus:outline-none focus:bg-white focus:ring-2 focus:ring-inset focus:ring-indigo-500 disabled:cursor-not-allowed tabular-nums ${
                            rowError?.col === 'date'
                              ? 'bg-rose-100/80 text-rose-800 ring-2 ring-inset ring-rose-500'
                              : 'bg-transparent text-slate-800'
                          }`}
                        />
                      </td>

                      <td className="border-b border-r border-slate-200 p-0">
                        <select
                          ref={setCellRef(r.rowKey, 'register')}
                          disabled={isLocked}
                          value={r.register}
                          onChange={(e) =>
                            updateCell(
                              entry,
                              'register',
                              e.target.value as Transaction['register']
                            )
                          }
                          onKeyDown={(e) => handleCellKeyDown(e, idx, 'register')}
                          className="w-full h-9 px-2 bg-transparent text-xs font-medium text-slate-800 focus:outline-none focus:bg-white focus:ring-2 focus:ring-inset focus:ring-indigo-500 disabled:cursor-not-allowed"
                        >
                          <option value="ticket_counter">Ticket Counter</option>
                          <option value="supermarket">Supermarket</option>
                          <option value="bank_payment">Bank Payment</option>
                          <option value="general">General</option>
                        </select>
                      </td>

                      <td className="border-b border-r border-slate-200 p-0">
                        <select
                          ref={setCellRef(r.rowKey, 'type')}
                          disabled={isLocked}
                          value={r.type}
                          onChange={(e) =>
                            updateCell(entry, 'type', e.target.value as TransactionType)
                          }
                          onKeyDown={(e) => handleCellKeyDown(e, idx, 'type')}
                          className="w-full h-9 px-2 bg-transparent text-xs font-medium text-slate-800 focus:outline-none focus:bg-white focus:ring-2 focus:ring-inset focus:ring-indigo-500 disabled:cursor-not-allowed"
                        >
                          <option value="expense">Expense</option>
                          <option value="receipt">Receipt / Sale</option>
                          <option value="bank_withdrawal">Bank Withdrawal</option>
                          <option value="counter_collection">Counter Collection</option>
                          <option value="transfer">Transfer</option>
                          <option value="opening_balance">Opening Balance</option>
                          <option value="shortage">Shortage</option>
                          <option value="surplus">Surplus</option>
                        </select>
                      </td>

                      <td className="border-b border-r border-slate-200 p-0">
                        <input
                          ref={setCellRef(r.rowKey, 'category')}
                          type="text"
                          list={catListId}
                          disabled={isLocked}
                          placeholder="Category..."
                          value={r.category}
                          onChange={(e) => updateCell(entry, 'category', e.target.value)}
                          onKeyDown={(e) => handleCellKeyDown(e, idx, 'category')}
                          onPaste={handleCellPaste}
                          className="w-full h-9 px-2 bg-transparent text-xs text-slate-800 focus:outline-none focus:bg-white focus:ring-2 focus:ring-inset focus:ring-indigo-500 disabled:cursor-not-allowed"
                        />
                        <datalist id={catListId}>
                          {catOptions.map((c) => (
                            <option key={c} value={c} />
                          ))}
                        </datalist>
                      </td>

                      <td className="border-b border-r border-slate-200 p-0">
                        <input
                          ref={setCellRef(r.rowKey, 'description')}
                          type="text"
                          disabled={isLocked}
                          placeholder={
                            entry.kind === 'new'
                              ? 'New entry description or Ctrl+V paste...'
                              : 'Description...'
                          }
                          value={r.description}
                          onChange={(e) => updateCell(entry, 'description', e.target.value)}
                          onKeyDown={(e) => handleCellKeyDown(e, idx, 'description')}
                          onPaste={handleCellPaste}
                          className="w-full h-9 px-2.5 bg-transparent text-xs font-medium text-slate-900 focus:outline-none focus:bg-white focus:ring-2 focus:ring-inset focus:ring-indigo-500 disabled:cursor-not-allowed"
                        />
                      </td>

                      <td className="border-b border-r border-slate-200 p-0">
                        <input
                          ref={setCellRef(r.rowKey, 'supplierOrRef')}
                          type="text"
                          disabled={isLocked}
                          placeholder="Optional..."
                          value={r.supplierOrRef}
                          onChange={(e) => updateCell(entry, 'supplierOrRef', e.target.value)}
                          onKeyDown={(e) => handleCellKeyDown(e, idx, 'supplierOrRef')}
                          onPaste={handleCellPaste}
                          className="w-full h-9 px-2 bg-transparent text-xs text-slate-700 focus:outline-none focus:bg-white focus:ring-2 focus:ring-inset focus:ring-indigo-500 disabled:cursor-not-allowed"
                        />
                      </td>

                      <td className="border-b border-r border-slate-200 p-0">
                        <input
                          ref={setCellRef(r.rowKey, 'amount')}
                          type="number"
                          inputMode="decimal"
                          step="any"
                          min="0"
                          disabled={isLocked}
                          placeholder="0.00"
                          value={r.amount}
                          onChange={(e) => updateCell(entry, 'amount', e.target.value)}
                          onKeyDown={(e) => handleCellKeyDown(e, idx, 'amount')}
                          onPaste={handleCellPaste}
                          className={`w-full h-9 px-2 text-right text-xs font-mono font-bold focus:outline-none focus:bg-white focus:ring-2 focus:ring-inset focus:ring-indigo-500 disabled:cursor-not-allowed tabular-nums ${
                            rowError?.col === 'amount'
                              ? 'bg-rose-100/80 text-rose-800 ring-2 ring-inset ring-rose-500'
                              : isIn
                                ? 'bg-transparent text-emerald-700'
                                : 'bg-transparent text-slate-900'
                          }`}
                        />
                      </td>

                      <td className="border-b border-r border-slate-200 p-0">
                        <input
                          ref={setCellRef(r.rowKey, 'vatAmount')}
                          type="number"
                          inputMode="decimal"
                          step="any"
                          min="0"
                          disabled={isLocked}
                          placeholder="0"
                          value={r.vatAmount}
                          onChange={(e) => updateCell(entry, 'vatAmount', e.target.value)}
                          onKeyDown={(e) => handleCellKeyDown(e, idx, 'vatAmount')}
                          className={`w-full h-9 px-2 text-right text-xs font-mono focus:outline-none focus:bg-white focus:ring-2 focus:ring-inset focus:ring-indigo-500 disabled:cursor-not-allowed tabular-nums ${
                            rowError?.col === 'vatAmount'
                              ? 'bg-rose-100/80 text-rose-800 ring-2 ring-inset ring-rose-500'
                              : 'bg-transparent text-slate-700'
                          }`}
                        />
                      </td>

                      <td className="border-b border-r border-slate-200 px-2 py-1 text-center whitespace-nowrap">
                        {isBlankNew ? (
                          <span className="text-slate-300">—</span>
                        ) : (
                          <span
                            className={`text-[11px] font-bold ${
                              isIn ? 'text-emerald-700' : 'text-rose-700'
                            }`}
                          >
                            {isIn ? 'Cash In' : 'Cash Out'}
                          </span>
                        )}
                      </td>

                      <td className="border-b border-slate-200 px-1.5 py-1 text-center whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {(entry.isModified || entry.isDeleted) && entry.kind === 'existing' && (
                            <button
                              type="button"
                              onClick={() => handleUndoExistingRow(entry.tx!.id)}
                              title="Undo changes to this row"
                              className="p-1 rounded hover:bg-amber-100 text-amber-700 transition"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {!isBlankNew && (
                            <button
                              type="button"
                              onClick={() => handleDuplicateToNewRow(r)}
                              title="Copy as new row at top"
                              className="p-1 rounded hover:bg-slate-200 text-slate-500 hover:text-slate-900 transition"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {!isReversed && (
                            <button
                              type="button"
                              onClick={() => handleToggleDeleteRow(entry)}
                              title={
                                entry.kind === 'new'
                                  ? 'Remove new row'
                                  : entry.isDeleted
                                    ? 'Restore row'
                                    : 'Mark row for deletion'
                              }
                              className={`p-1 rounded transition ${
                                entry.isDeleted
                                  ? 'bg-rose-600 text-white'
                                  : 'hover:bg-rose-100 text-slate-400 hover:text-rose-600'
                              }`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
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

        {/* Footer Pagination Info */}
        {filteredEntries.length > visibleLimit && (
          <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span className="tabular-nums">
              Showing {displayedEntries.length} of {filteredEntries.length} rows
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setVisibleLimit((prev) => prev + 150)}
                className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 font-semibold text-slate-800 hover:bg-slate-100 transition"
              >
                Load Next 150 Rows
              </button>
              <button
                type="button"
                onClick={() => setVisibleLimit(filteredEntries.length)}
                className="px-3 py-1.5 rounded-lg bg-slate-900 text-white font-semibold hover:bg-slate-800 transition"
              >
                Show All ({filteredEntries.length})
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
