import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Transaction, TransactionType } from '../types/accounting';
import {
  calculateBalances,
  findDuplicateMatches,
  isCashInTransaction,
} from '../utils/accountingEngine';
import {
  CATEGORY_OPTIONS_BY_TYPE,
  EntryRegister,
  MultiEntryDraftRow,
  buildTransactionPayloadFromDraft,
  createEmptyDraftRow,
  createRowKey,
  getTodayIsoDate,
  normalizeIsoDate,
  parseFlexibleAmount,
  parseFlexibleDateCell,
  parsePastedExcelText,
} from '../utils/multiEntryParser';
import { createClientRequestId } from '../services/firestoreLedger';
import {
  AlertTriangle,
  ClipboardPaste,
  Copy,
  Eraser,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';

interface MultiEntrySheetProps {
  transactions: Transaction[];
  defaultRegister?: EntryRegister;
  onBatchAddTransactions: (
    txs: Omit<Transaction, 'id' | 'timestamp' | 'status' | 'journalEntries'>[],
    batchRequestId: string
  ) => Promise<void>;
  onClose: () => void;
  onRegisterDiscardHandler?: (fn: () => void) => void;
}

const MULTI_DRAFT_KEY = 'cashledger_multi_entry_draft_v1';
const INITIAL_ROW_COUNT = 5;

type GridColField = 'date' | 'register' | 'type' | 'category' | 'description' | 'amount';

function makeInitialRows(
  date: string,
  register: EntryRegister,
  type: TransactionType
): MultiEntryDraftRow[] {
  return Array.from({ length: INITIAL_ROW_COUNT }, () =>
    createEmptyDraftRow({ date, register, type })
  );
}

function isRowCompletelyBlank(row: MultiEntryDraftRow): boolean {
  return !row.description.trim() && !row.amount.trim();
}

export const MultiEntrySheet: React.FC<MultiEntrySheetProps> = ({
  transactions,
  defaultRegister = 'ticket_counter',
  onBatchAddTransactions,
  onClose,
  onRegisterDiscardHandler,
}) => {
  const todayStr = getTodayIsoDate();

  const [defaultDate, setDefaultDate] = useState(todayStr);
  const [sheetRegister, setSheetRegister] = useState<EntryRegister>(defaultRegister);
  const [sheetType, setSheetType] = useState<TransactionType>('expense');

  const [rows, setRows] = useState<MultiEntryDraftRow[]>(() => {
    try {
      const raw = sessionStorage.getItem(MULTI_DRAFT_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { rows?: MultiEntryDraftRow[] };
        if (Array.isArray(parsed?.rows) && parsed.rows.length > 0) {
          return parsed.rows.map((r) => ({
            ...r,
            date: parseFlexibleDateCell(r.date, todayStr),
          }));
        }
      }
    } catch {
      // Ignore draft restore errors
    }
    return makeInitialRows(todayStr, defaultRegister, 'expense');
  });

  const [allowDuplicate, setAllowDuplicate] = useState(false);
  const [allowNegative, setAllowNegative] = useState(false);
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);
  const [validationError, setValidationError] = useState('');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const batchRequestIdRef = useRef<string>(createClientRequestId('batch'));
  const submitLockRef = useRef(false);
  const cellRefs = useRef<Record<string, HTMLElement | null>>({});

  useEffect(() => {
    setSheetRegister(defaultRegister);
  }, [defaultRegister]);

  useEffect(() => {
    if (!onRegisterDiscardHandler) return;
    onRegisterDiscardHandler(() => {
      try {
        sessionStorage.removeItem(MULTI_DRAFT_KEY);
      } catch {
        // Ignore
      }
    });
  }, [onRegisterDiscardHandler]);

  useEffect(() => {
    try {
      sessionStorage.setItem(MULTI_DRAFT_KEY, JSON.stringify({ rows }));
    } catch {
      // Ignore storage error
    }
  }, [rows]);

  const activeRows = useMemo(
    () => rows.filter((r) => !isRowCompletelyBlank(r)),
    [rows]
  );

  const rowErrors = useMemo(() => {
    const errors: Record<string, { col: GridColField; message: string }> = {};
    for (const r of rows) {
      if (isRowCompletelyBlank(r)) continue;
      if (!normalizeIsoDate(r.date)) {
        errors[r.rowKey] = { col: 'date', message: 'Date must be YYYY-MM-DD' };
        continue;
      }
      const amt = parseFlexibleAmount(r.amount);
      if (!Number.isFinite(amt) || amt <= 0) {
        errors[r.rowKey] = { col: 'amount', message: 'Amount must be > 0' };
        continue;
      }
    }
    return errors;
  }, [rows]);

  const validPayloads = useMemo(() => {
    return activeRows
      .filter((r) => !rowErrors[r.rowKey])
      .map((r) => ({ rowKey: r.rowKey, payload: buildTransactionPayloadFromDraft(r) }));
  }, [activeRows, rowErrors]);

  const duplicateAlerts = useMemo(() => {
    const flagged: { rowNumber: number; description: string; amount: number; reason: string }[] = [];
    const seenKeys = new Set<string>();

    rows.forEach((r, idx) => {
      if (isRowCompletelyBlank(r) || rowErrors[r.rowKey]) return;
      const p = buildTransactionPayloadFromDraft(r);
      const existingDup = findDuplicateMatches(p, transactions);
      if (existingDup.exact.length > 0 || existingDup.possible.length > 0) {
        flagged.push({
          rowNumber: idx + 1,
          description: p.description,
          amount: p.amount,
          reason:
            existingDup.exact.length > 0
              ? 'Matches existing ledger entry'
              : 'Possible match with existing date/register/amount',
        });
      }
      const intraKey = `${p.register}|${p.date}|${p.amount.toFixed(2)}|${p.description.toLowerCase()}`;
      if (seenKeys.has(intraKey)) {
        flagged.push({
          rowNumber: idx + 1,
          description: p.description,
          amount: p.amount,
          reason: 'Duplicate of an earlier row in this sheet',
        });
      }
      seenKeys.add(intraKey);
    });

    return flagged;
  }, [rows, rowErrors, transactions]);

  const totals = useMemo(() => {
    let cashIn = 0;
    let cashOut = 0;
    let ticketDelta = 0;
    let marketDelta = 0;

    for (const item of validPayloads) {
      const p = item.payload;
      const amt = Number(p.amount) || 0;
      const isIn = isCashInTransaction({ type: p.type, register: p.register });
      if (isIn) cashIn += amt;
      else cashOut += amt;

      if (p.register === 'ticket_counter') {
        ticketDelta += isIn ? amt : -amt;
      } else if (p.register === 'supermarket') {
        marketDelta += isIn ? amt : -amt;
      }
    }

    const cur = calculateBalances(transactions);
    const projectedTicket = cur.ticketCounterCash + ticketDelta;
    const projectedMarket = cur.supermarketCash + marketDelta;

    return {
      cashIn: Math.round(cashIn * 100) / 100,
      cashOut: Math.round(cashOut * 100) / 100,
      net: Math.round((cashIn - cashOut) * 100) / 100,
      projectedTicket: Math.round(projectedTicket * 100) / 100,
      projectedMarket: Math.round(projectedMarket * 100) / 100,
      willBeNegative:
        (ticketDelta < 0 && projectedTicket < 0) ||
        (marketDelta < 0 && projectedMarket < 0),
    };
  }, [validPayloads, transactions]);

  useEffect(() => {
    setAllowDuplicate(false);
  }, [rows]);

  const setCellRef = (rowKey: string, col: GridColField) => (el: HTMLElement | null) => {
    cellRefs.current[`${rowKey}:${col}`] = el;
  };

  const focusCell = (rowIndex: number, col: GridColField, sourceRows: MultiEntryDraftRow[]) => {
    const target = sourceRows[rowIndex];
    if (!target) return;
    window.requestAnimationFrame(() => {
      const el = cellRefs.current[`${target.rowKey}:${col}`];
      if (el && typeof el.focus === 'function') {
        el.focus();
        if (el instanceof HTMLInputElement && el.type !== 'date') {
          el.select();
        }
      }
    });
  };

  const updateRowField = <K extends keyof MultiEntryDraftRow>(
    rowKey: string,
    field: K,
    value: MultiEntryDraftRow[K]
  ) => {
    setValidationError('');
    setSaveError(null);
    setRows((prev) =>
      prev.map((r) => {
        if (r.rowKey !== rowKey) return r;
        if (field === 'date') {
          const normalized = normalizeIsoDate(value);
          return {
            ...r,
            date: normalized || normalizeIsoDate(r.date) || defaultDate || todayStr,
          };
        }
        if (field === 'type') {
          const nextType = value as TransactionType;
          const nextCats = CATEGORY_OPTIONS_BY_TYPE[nextType] || CATEGORY_OPTIONS_BY_TYPE.expense;
          const currentCats = CATEGORY_OPTIONS_BY_TYPE[r.type] || [];
          const shouldSwitchCat = !r.category.trim() || currentCats.includes(r.category);
          return {
            ...r,
            type: nextType,
            category: shouldSwitchCat ? nextCats[0] : r.category,
          };
        }
        return { ...r, [field]: value };
      })
    );
  };

  const handleDateCellPaste = (
    e: React.ClipboardEvent<HTMLInputElement>,
    rowKey: string,
    rowIndex: number
  ) => {
    const text = e.clipboardData.getData('text/plain');
    if (!text) return;
    if (text.includes('\t') || text.includes('\n')) {
      handleCellPaste(e, rowIndex);
      return;
    }
    const parsedSingle = normalizeIsoDate(text);
    if (parsedSingle) {
      e.preventDefault();
      updateRowField(rowKey, 'date', parsedSingle);
    }
  };

  const handleAddRows = (count: number) => {
    setRows((prev) => [
      ...prev,
      ...Array.from({ length: count }, () =>
        createEmptyDraftRow({
          date: defaultDate,
          register: sheetRegister,
          type: sheetType,
        })
      ),
    ]);
  };

  const handleDuplicateRow = (rowIndex: number) => {
    setRows((prev) => {
      const src = prev[rowIndex];
      if (!src) return prev;
      const copy: MultiEntryDraftRow = {
        ...src,
        rowKey: createRowKey(),
      };
      const next = [...prev];
      next.splice(rowIndex + 1, 0, copy);
      return next;
    });
  };

  const handleDeleteRow = (rowKey: string) => {
    setRows((prev) => {
      const remaining = prev.filter((r) => r.rowKey !== rowKey);
      if (remaining.length === 0) {
        return makeInitialRows(defaultDate, sheetRegister, sheetType);
      }
      return remaining;
    });
  };

  const handleClearEmptyRows = () => {
    setRows((prev) => {
      const nonEmpty = prev.filter((r) => !isRowCompletelyBlank(r));
      if (nonEmpty.length === 0) {
        return makeInitialRows(defaultDate, sheetRegister, sheetType);
      }
      return nonEmpty;
    });
  };

  const handleApplyDefaultsToBlankRows = () => {
    const defaultCat = (
      CATEGORY_OPTIONS_BY_TYPE[sheetType] || CATEGORY_OPTIONS_BY_TYPE.expense
    )[0];
    setRows((prev) =>
      prev.map((r) =>
        isRowCompletelyBlank(r)
          ? {
              ...r,
              date: defaultDate,
              register: sheetRegister,
              type: sheetType,
              category: defaultCat,
            }
          : r
      )
    );
  };

  const handleResetSheet = () => {
    setRows(makeInitialRows(defaultDate, sheetRegister, sheetType));
    setValidationError('');
    setSaveError(null);
    setPasteNotice(null);
    setAllowDuplicate(false);
    setAllowNegative(false);
    batchRequestIdRef.current = createClientRequestId('batch');
  };

  const handleCellKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement | HTMLSelectElement>,
    rowIndex: number,
    col: GridColField
  ) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (rowIndex === rows.length - 1) {
        const newRow = createEmptyDraftRow({
          date: rows[rowIndex]?.date || defaultDate,
          register: rows[rowIndex]?.register || sheetRegister,
          type: rows[rowIndex]?.type || sheetType,
          category: rows[rowIndex]?.category,
        });
        const nextRows = [...rows, newRow];
        setRows(nextRows);
        focusCell(rowIndex + 1, col, nextRows);
      } else {
        focusCell(rowIndex + 1, col, rows);
      }
    }
  };

  const handleCellPaste = (
    e: React.ClipboardEvent<HTMLInputElement>,
    rowIndex: number
  ) => {
    const text = e.clipboardData.getData('text/plain');
    if (!text) return;
    const isTabularOrMultiLine = text.includes('\t') || text.includes('\n');
    if (!isTabularOrMultiLine) return;

    e.preventDefault();
    const parsedRows = parsePastedExcelText(text, {
      date: defaultDate,
      register: sheetRegister,
      type: sheetType,
    });
    if (parsedRows.length === 0) return;

    setRows((prev) => {
      const next = [...prev];
      const targetStart = isRowCompletelyBlank(next[rowIndex]) ? rowIndex : next.length;
      for (let i = 0; i < parsedRows.length; i += 1) {
        const destIdx = targetStart + i;
        if (destIdx < next.length && isRowCompletelyBlank(next[destIdx])) {
          next[destIdx] = parsedRows[i];
        } else if (destIdx < next.length && targetStart === rowIndex) {
          next[destIdx] = parsedRows[i];
        } else {
          next.push(parsedRows[i]);
        }
      }
      // Ensure at least one spare blank row at bottom for rapid typing
      next.push(
        createEmptyDraftRow({
          date: defaultDate,
          register: sheetRegister,
          type: sheetType,
        })
      );
      return next;
    });

    setPasteNotice(`Pasted ${parsedRows.length} ${parsedRows.length === 1 ? 'row' : 'rows'} from clipboard.`);
    setValidationError('');
    setSaveError(null);
  };

  const performBatchSave = async () => {
    if (submitLockRef.current) return;
    setValidationError('');
    setSaveError(null);

    if (activeRows.length === 0) {
      setValidationError('Enter at least one transaction row (Description and Amount > 0) before posting.');
      return;
    }

    const firstBadEntry = Object.entries(rowErrors)[0];
    if (firstBadEntry) {
      const badRowIdx = rows.findIndex((r) => r.rowKey === firstBadEntry[0]);
      setValidationError(
        `Row ${badRowIdx + 1}: ${firstBadEntry[1].message}. Fix the highlighted cell or remove the row.`
      );
      if (badRowIdx >= 0) {
        focusCell(badRowIdx, firstBadEntry[1].col, rows);
      }
      return;
    }

    if (totals.willBeNegative && !allowNegative) {
      setValidationError(
        'Please tick "Explicitly approve negative balance" below before posting.'
      );
      return;
    }

    if (duplicateAlerts.length > 0 && !allowDuplicate) {
      setValidationError(
        'Duplicate rows detected. Review the duplicate warning below or tick "Allow posting duplicate rows".'
      );
      return;
    }

    const prepared = validPayloads.map((v) => v.payload);

    submitLockRef.current = true;
    setIsSaving(true);
    try {
      await onBatchAddTransactions(prepared, batchRequestIdRef.current);
      try {
        sessionStorage.removeItem(MULTI_DRAFT_KEY);
      } catch {
        // Ignore
      }
      onClose();
    } catch (err) {
      setSaveError(
        err instanceof Error
          ? err.message
          : 'Failed to save spreadsheet entries. Click Retry Save (no duplicates created).'
      );
    } finally {
      submitLockRef.current = false;
      setIsSaving(false);
    }
  };

  return (
    <div className="flex flex-col flex-1 min-h-0">
      {/* Spreadsheet Toolbar */}
      <div className="px-4 sm:px-6 py-3 bg-slate-50 border-b border-slate-200 space-y-3 shrink-0">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap items-end gap-2.5">
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                Default Date
              </label>
              <input
                type="date"
                value={defaultDate}
                onChange={(e) =>
                  setDefaultDate(normalizeIsoDate(e.target.value) || defaultDate || todayStr)
                }
                className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-medium text-slate-800 focus:outline-none focus:border-emerald-500 tabular-nums"
              />
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                Default Register
              </label>
              <select
                value={sheetRegister}
                onChange={(e) => setSheetRegister(e.target.value as EntryRegister)}
                className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-medium text-slate-800 focus:outline-none focus:border-emerald-500"
              >
                <option value="ticket_counter">Ticket Counter Cash</option>
                <option value="supermarket">Supermarket Cash</option>
                <option value="bank_payment">Bank Payment</option>
              </select>
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                Default Type
              </label>
              <select
                value={sheetType}
                onChange={(e) => setSheetType(e.target.value as TransactionType)}
                className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-medium text-slate-800 focus:outline-none focus:border-emerald-500"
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

            <button
              type="button"
              onClick={handleApplyDefaultsToBlankRows}
              className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-xs font-semibold text-slate-700 transition whitespace-nowrap shrink-0"
            >
              Apply to Blank Rows
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleAddRows(1)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" /> Add Row
            </button>
            <button
              type="button"
              onClick={() => handleAddRows(5)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold transition whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" /> +5 Rows
            </button>
            <button
              type="button"
              onClick={handleClearEmptyRows}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-xs font-semibold transition whitespace-nowrap shrink-0"
            >
              <Eraser className="w-3.5 h-3.5" /> Trim Blank
            </button>
            <button
              type="button"
              onClick={handleResetSheet}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white hover:bg-rose-50 border border-slate-300 text-rose-700 text-xs font-semibold transition whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" /> Clear Sheet
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
          <div className="flex items-center gap-1.5">
            <ClipboardPaste className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <span>
              <strong>Excel Sheet Mode:</strong> Type across cells, press <kbd className="px-1 py-0.5 bg-white border border-slate-300 rounded text-[10px]">Tab</kbd> / <kbd className="px-1 py-0.5 bg-white border border-slate-300 rounded text-[10px]">Enter</kbd> to move down, or copy rows directly from Excel and paste (<kbd className="px-1 py-0.5 bg-white border border-slate-300 rounded text-[10px]">Ctrl+V</kbd>) into any cell.
            </span>
          </div>
          {pasteNotice && (
            <span className="font-semibold text-emerald-700">{pasteNotice}</span>
          )}
        </div>
      </div>

      {/* Spreadsheet Grid Body */}
      <div className="flex-1 overflow-auto px-4 sm:px-6 py-4 space-y-4">
        <div className="border border-slate-300 rounded-xl overflow-x-auto bg-white shadow-sm">
          <table className="w-full min-w-[920px] border-collapse text-xs">
            <thead className="bg-slate-100 sticky top-0 z-10 text-slate-700 font-bold uppercase tracking-wider text-[11px]">
              <tr>
                <th className="border-b border-r border-slate-300 px-2 py-2.5 w-10 text-center">#</th>
                <th className="border-b border-r border-slate-300 px-2.5 py-2.5 w-36 text-left">Date</th>
                <th className="border-b border-r border-slate-300 px-2.5 py-2.5 w-36 text-left">Register</th>
                <th className="border-b border-r border-slate-300 px-2.5 py-2.5 w-36 text-left">Type</th>
                <th className="border-b border-r border-slate-300 px-2.5 py-2.5 w-48 text-left">Category</th>
                <th className="border-b border-r border-slate-300 px-2.5 py-2.5 text-left">Description</th>
                <th className="border-b border-r border-slate-300 px-2.5 py-2.5 w-32 text-right">Amount (AED)</th>
                <th className="border-b border-r border-slate-300 px-2 py-2.5 w-20 text-center">Flow</th>
                <th className="border-b border-slate-300 px-2 py-2.5 w-20 text-center">Row</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rowIndex) => {
                const err = rowErrors[row.rowKey];
                const isBlank = isRowCompletelyBlank(row);
                const isCashIn = isCashInTransaction({
                  type: row.type,
                  register: row.register,
                });
                const catListId = `multi_cat_${row.rowKey}`;
                const catOptions =
                  CATEGORY_OPTIONS_BY_TYPE[row.type] || CATEGORY_OPTIONS_BY_TYPE.expense;

                return (
                  <tr
                    key={row.rowKey}
                    className={`group ${
                      err
                        ? 'bg-rose-50/70'
                        : isBlank
                          ? 'bg-white hover:bg-slate-50/60'
                          : 'bg-emerald-50/20 hover:bg-emerald-50/40'
                    }`}
                  >
                    <td
                      className="border-b border-r border-slate-200 px-2 py-1 text-center font-mono text-[11px] text-slate-500 select-none bg-slate-50/80 tabular-nums"
                      title={err?.message || undefined}
                    >
                      {err ? (
                        <span className="text-rose-600 font-bold" title={err.message}>
                          !
                        </span>
                      ) : (
                        rowIndex + 1
                      )}
                    </td>

                    <td className="border-b border-r border-slate-200 p-0">
                      <input
                        ref={setCellRef(row.rowKey, 'date')}
                        type="date"
                        aria-label={`Row ${rowIndex + 1} date`}
                        value={normalizeIsoDate(row.date) || row.date}
                        onChange={(e) => updateRowField(row.rowKey, 'date', e.target.value)}
                        onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 'date')}
                        onPaste={(e) => handleDateCellPaste(e, row.rowKey, rowIndex)}
                        className={`w-full h-9 px-2 text-xs font-mono focus:outline-none focus:bg-white focus:ring-2 focus:ring-inset focus:ring-emerald-500 tabular-nums ${
                          err?.col === 'date'
                            ? 'bg-rose-100/80 text-rose-800 ring-2 ring-inset ring-rose-500'
                            : 'bg-transparent text-slate-800'
                        }`}
                      />
                    </td>

                    <td className="border-b border-r border-slate-200 p-0">
                      <select
                        ref={setCellRef(row.rowKey, 'register')}
                        aria-label={`Row ${rowIndex + 1} register`}
                        value={row.register}
                        onChange={(e) =>
                          updateRowField(row.rowKey, 'register', e.target.value as EntryRegister)
                        }
                        onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 'register')}
                        className="w-full h-9 px-2 bg-transparent text-xs font-medium text-slate-800 focus:outline-none focus:bg-white focus:ring-2 focus:ring-inset focus:ring-emerald-500"
                      >
                        <option value="ticket_counter">Ticket Counter</option>
                        <option value="supermarket">Supermarket</option>
                        <option value="bank_payment">Bank Payment</option>
                      </select>
                    </td>

                    <td className="border-b border-r border-slate-200 p-0">
                      <select
                        ref={setCellRef(row.rowKey, 'type')}
                        aria-label={`Row ${rowIndex + 1} type`}
                        value={row.type}
                        onChange={(e) =>
                          updateRowField(row.rowKey, 'type', e.target.value as TransactionType)
                        }
                        onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 'type')}
                        className="w-full h-9 px-2 bg-transparent text-xs font-medium text-slate-800 focus:outline-none focus:bg-white focus:ring-2 focus:ring-inset focus:ring-emerald-500"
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
                        ref={setCellRef(row.rowKey, 'category')}
                        type="text"
                        list={catListId}
                        aria-label={`Row ${rowIndex + 1} category`}
                        placeholder="Category..."
                        value={row.category}
                        onChange={(e) => updateRowField(row.rowKey, 'category', e.target.value)}
                        onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 'category')}
                        onPaste={(e) => handleCellPaste(e, rowIndex)}
                        className="w-full h-9 px-2 bg-transparent text-xs text-slate-800 focus:outline-none focus:bg-white focus:ring-2 focus:ring-inset focus:ring-emerald-500"
                      />
                      <datalist id={catListId}>
                        {catOptions.map((cat) => (
                          <option key={cat} value={cat} />
                        ))}
                      </datalist>
                    </td>

                    <td className="border-b border-r border-slate-200 p-0">
                      <input
                        ref={setCellRef(row.rowKey, 'description')}
                        type="text"
                        aria-label={`Row ${rowIndex + 1} description`}
                        placeholder="Enter description or paste Excel rows..."
                        value={row.description}
                        onChange={(e) => updateRowField(row.rowKey, 'description', e.target.value)}
                        onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 'description')}
                        onPaste={(e) => handleCellPaste(e, rowIndex)}
                        className="w-full h-9 px-2.5 bg-transparent text-xs text-slate-900 font-medium focus:outline-none focus:bg-white focus:ring-2 focus:ring-inset focus:ring-emerald-500"
                      />
                    </td>

                    <td className="border-b border-r border-slate-200 p-0">
                      <input
                        ref={setCellRef(row.rowKey, 'amount')}
                        type="number"
                        inputMode="decimal"
                        step="any"
                        min="0"
                        aria-label={`Row ${rowIndex + 1} amount`}
                        placeholder="0.00"
                        value={row.amount}
                        onChange={(e) => updateRowField(row.rowKey, 'amount', e.target.value)}
                        onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 'amount')}
                        onPaste={(e) => handleCellPaste(e, rowIndex)}
                        className={`w-full h-9 px-2.5 text-right text-xs font-mono font-semibold focus:outline-none focus:bg-white focus:ring-2 focus:ring-inset focus:ring-emerald-500 tabular-nums ${
                          err?.col === 'amount'
                            ? 'bg-rose-100/80 text-rose-800 ring-2 ring-inset ring-rose-500'
                            : isCashIn
                              ? 'bg-transparent text-emerald-700'
                              : 'bg-transparent text-slate-900'
                        }`}
                      />
                    </td>

                    <td className="border-b border-r border-slate-200 px-2 py-1 text-center whitespace-nowrap">
                      {isBlank ? (
                        <span className="text-slate-300">—</span>
                      ) : (
                        <span
                          className={`text-[11px] font-bold ${
                            isCashIn ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {isCashIn ? 'Cash In' : 'Cash Out'}
                        </span>
                      )}
                    </td>

                    <td className="border-b border-slate-200 px-1.5 py-1 text-center whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleDuplicateRow(rowIndex)}
                          title="Duplicate this row below"
                          className="p-1 rounded hover:bg-slate-200 text-slate-500 hover:text-slate-800 transition"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteRow(row.rowKey)}
                          title="Delete row"
                          className="p-1 rounded hover:bg-rose-100 text-slate-400 hover:text-rose-600 transition"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Negative Balance Warning */}
        {totals.willBeNegative && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 flex items-start space-x-2 text-amber-900 text-xs">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold">
                Negative Register Balance Warning (Projected Ticket Counter: AED {totals.projectedTicket.toFixed(2)}, Supermarket: AED {totals.projectedMarket.toFixed(2)})
              </div>
              <label className="flex items-center mt-1.5 font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowNegative}
                  onChange={(e) => {
                    setAllowNegative(e.target.checked);
                    setValidationError('');
                  }}
                  className="mr-2 w-4 h-4 rounded border-amber-400 text-emerald-600"
                />
                Explicitly approve negative balance for this batch
              </label>
            </div>
          </div>
        )}

        {/* Duplicate Warning */}
        {duplicateAlerts.length > 0 && (
          <div className="bg-amber-50 border-2 border-amber-300 rounded-xl p-3.5 text-amber-950 text-xs space-y-2">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1">
                <div className="font-bold text-amber-900">
                  Duplicate Entry Alert ({duplicateAlerts.length} flagged {duplicateAlerts.length === 1 ? 'row' : 'rows'})
                </div>
                <div className="mt-1 space-y-1 text-[11px] text-amber-800">
                  {duplicateAlerts.slice(0, 4).map((d, i) => (
                    <div key={`${d.rowNumber}_${i}`} className="bg-white/80 rounded-lg px-2.5 py-1 border border-amber-200">
                      <span className="font-bold">Row {d.rowNumber}:</span> {d.description} — AED{' '}
                      {d.amount.toFixed(2)} ({d.reason})
                    </div>
                  ))}
                </div>
                <label className="flex items-center mt-2 font-semibold text-amber-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allowDuplicate}
                    onChange={(e) => {
                      setAllowDuplicate(e.target.checked);
                      setValidationError('');
                    }}
                    className="mr-2 w-4 h-4 rounded border-amber-400 text-amber-600"
                  />
                  Allow posting duplicate rows anyway
                </label>
              </div>
            </div>
          </div>
        )}

        {validationError && (
          <div className="bg-rose-50 border border-rose-200 text-rose-700 rounded-xl px-3.5 py-2.5 text-xs font-semibold">
            {validationError}
          </div>
        )}

        {saveError && (
          <div className="bg-rose-50 border-2 border-rose-300 text-rose-800 rounded-xl p-3 text-xs space-y-2">
            <div className="font-bold">Could Not Save Batch to Cloud Database</div>
            <div>{saveError}</div>
            <button
              type="button"
              disabled={isSaving}
              onClick={() => void performBatchSave()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Retry Save (No Duplicates Created)
            </button>
          </div>
        )}
      </div>

      {/* Live Sheet Summary & Submit Footer */}
      <div className="px-4 sm:px-6 py-3.5 border-t border-slate-200 bg-slate-50 sm:rounded-b-2xl flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 shrink-0">
        <div className="flex flex-wrap items-center gap-4 text-xs tabular-nums">
          <div>
            <span className="text-slate-500">Ready Rows:</span>{' '}
            <strong className="text-slate-900">{validPayloads.length}</strong>
          </div>
          <div>
            <span className="text-slate-500">Cash In:</span>{' '}
            <strong className="text-emerald-700">
              +AED {totals.cashIn.toLocaleString(undefined, { minimumFractionDigits: 2 })}
            </strong>
          </div>
          <div>
            <span className="text-slate-500">Cash Out:</span>{' '}
            <strong className="text-rose-700">
              -AED {totals.cashOut.toLocaleString(undefined, { minimumFractionDigits: 2 })}
            </strong>
          </div>
          <div>
            <span className="text-slate-500">Net Impact:</span>{' '}
            <strong className={totals.net < 0 ? 'text-rose-700' : 'text-slate-900'}>
              {totals.net < 0 ? '-' : '+'}AED{' '}
              {Math.abs(totals.net).toLocaleString(undefined, { minimumFractionDigits: 2 })}
            </strong>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={isSaving}
            onClick={() => {
              try {
                sessionStorage.removeItem(MULTI_DRAFT_KEY);
              } catch {
                // Ignore
              }
              onClose();
            }}
            className="px-4 py-2 rounded-xl bg-slate-200/80 text-slate-700 font-medium text-xs sm:text-sm hover:bg-slate-200 transition disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isSaving}
            onClick={() => void performBatchSave()}
            className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-emerald-600 text-white font-semibold text-xs sm:text-sm hover:bg-emerald-500 shadow-sm transition disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            {isSaving && <Loader2 className="w-4 h-4 animate-spin" />}
            {isSaving
              ? 'Saving Sheet to DB...'
              : `Post ${validPayloads.length || ''} ${validPayloads.length === 1 ? 'Entry' : 'Entries'}`}
          </button>
        </div>
      </div>
    </div>
  );
};
