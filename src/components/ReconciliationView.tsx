import React, { useEffect, useMemo, useState } from 'react';
import { Transaction } from '../types/accounting';
import { calculateBalances } from '../utils/accountingEngine';
import {
  buildTransactionFromExcelRow,
  DiffStatus,
  ParsedExcelWorkbook,
  parseExcelForReconciliation,
  reconcileExcelWithDatabase,
  ReconciliationDiffItem,
} from '../utils/excelReconciliation';
import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  Check,
  CheckCircle,
  CheckSquare,
  Cloud,
  FileSpreadsheet,
  GitCompare,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Scale,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';

const AED_DENOMINATIONS = [
  { label: 'AED 1,000', value: 1000, kind: 'note' },
  { label: 'AED 500', value: 500, kind: 'note' },
  { label: 'AED 200', value: 200, kind: 'note' },
  { label: 'AED 100', value: 100, kind: 'note' },
  { label: 'AED 50', value: 50, kind: 'note' },
  { label: 'AED 20', value: 20, kind: 'note' },
  { label: 'AED 10', value: 10, kind: 'note' },
  { label: 'AED 5', value: 5, kind: 'note' },
  { label: 'AED 1', value: 1, kind: 'coin' },
  { label: 'AED 0.50', value: 0.5, kind: 'coin' },
  { label: 'AED 0.25', value: 0.25, kind: 'coin' },
] as const;

export interface ReconciliationApprovalPayload {
  toAdd: Transaction[];
  toUpdate: { existingTx: Transaction; updatedData: Partial<Transaction> }[];
  toDeleteIds: string[];
}

import { createClientRequestId } from '../services/firestoreLedger';
import { readOfflineQueue } from '../services/offlineQueue';

interface ReconciliationViewProps {
  transactions: Transaction[];
  onAddTransaction: (
    tx: Omit<Transaction, 'id' | 'timestamp' | 'status' | 'journalEntries'>,
    clientRequestId?: string
  ) => Promise<void> | void;
  onApplyExcelReconciliation: (payload: ReconciliationApprovalPayload) => Promise<void>;
  isCloudConnected: boolean;
  isCloudBusy: boolean;
  initialMode?: 'physical_cash' | 'excel_db';
}

export const ReconciliationView: React.FC<ReconciliationViewProps> = ({
  transactions,
  onAddTransaction,
  onApplyExcelReconciliation,
  isCloudConnected,
  isCloudBusy,
  initialMode = 'physical_cash',
}) => {
  const [mode, setMode] = useState<'physical_cash' | 'excel_db'>(initialMode);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  // --- Excel vs Database Reconciliation State ---
  const [registerOverride, setRegisterOverride] = useState<'auto' | 'ticket_counter' | 'supermarket'>('auto');
  const [parsedWorkbook, setParsedWorkbook] = useState<ParsedExcelWorkbook | null>(null);
  const [scopeChoice, setScopeChoice] = useState<'both' | 'ticket_counter' | 'supermarket'>('both');
  const [diffFilter, setDiffFilter] = useState<'differences' | DiffStatus>('differences');
  const [selectedDiffIds, setSelectedDiffIds] = useState<Record<string, boolean>>({});
  const [parseError, setParseError] = useState<string | null>(null);
  const [isConfirmModalOpen, setIsConfirmModalOpen] = useState(false);
  const [applySuccessMsg, setApplySuccessMsg] = useState<string | null>(null);
  const [lastUploadedFile, setLastUploadedFile] = useState<File | null>(null);

  // --- Physical Cash Drawer State ---
  const [register, setRegister] = useState<'ticket_counter' | 'supermarket'>('ticket_counter');
  const [actualCashCount, setActualCashCount] = useState('');
  const [denominationCounts, setDenominationCounts] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState('');
  const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
  const [cashSavedMsg, setCashSavedMsg] = useState<string | null>(null);

  const effectiveScope = useMemo<('ticket_counter' | 'supermarket')[]>(() => {
    if (scopeChoice === 'ticket_counter') return ['ticket_counter'];
    if (scopeChoice === 'supermarket') return ['supermarket'];
    if (parsedWorkbook && parsedWorkbook.detectedRegisters.length > 0) {
      return parsedWorkbook.detectedRegisters;
    }
    return ['ticket_counter', 'supermarket'];
  }, [scopeChoice, parsedWorkbook]);

  const summary = useMemo(() => {
    if (!parsedWorkbook) return null;
    return reconcileExcelWithDatabase(parsedWorkbook.entries, transactions, effectiveScope);
  }, [parsedWorkbook, transactions, effectiveScope]);

  const initializeDefaultSelections = (
    wb: ParsedExcelWorkbook,
    scope: ('ticket_counter' | 'supermarket')[]
  ) => {
    const initialSummary = reconcileExcelWithDatabase(wb.entries, transactions, scope);
    const defaults: Record<string, boolean> = {};
    initialSummary.items.forEach((item) => {
      if (item.status === 'missing_in_db' || item.status === 'modified') {
        defaults[item.diffId] = true;
      }
    });
    setSelectedDiffIds(defaults);
  };

  const processExcelFile = async (
    file: File,
    override: 'auto' | 'ticket_counter' | 'supermarket'
  ) => {
    setParseError(null);
    setApplySuccessMsg(null);
    try {
      const wb = await parseExcelForReconciliation(file, override);
      if (wb.entries.length === 0) {
        setParseError(
          'No valid Receipt or Payment rows were detected in this Excel file. Please ensure columns include Date, Description/Receipt/Payment, and Amount.'
        );
        setParsedWorkbook(null);
        return;
      }
      setParsedWorkbook(wb);
      const nextScope: ('ticket_counter' | 'supermarket')[] =
        wb.detectedRegisters.length === 1 ? wb.detectedRegisters : ['ticket_counter', 'supermarket'];
      setScopeChoice(
        wb.detectedRegisters.length === 1 ? wb.detectedRegisters[0] : 'both'
      );
      initializeDefaultSelections(wb, nextScope);
    } catch (err) {
      console.error('Excel reconciliation parse error:', err);
      setParseError(
        'Could not read this Excel workbook. Please verify it is a valid .xlsx or .xls file.'
      );
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLastUploadedFile(file);
    await processExcelFile(file, registerOverride);
    e.target.value = '';
  };

  const handleOverrideChange = async (
    nextOverride: 'auto' | 'ticket_counter' | 'supermarket'
  ) => {
    setRegisterOverride(nextOverride);
    if (lastUploadedFile) {
      await processExcelFile(lastUploadedFile, nextOverride);
    }
  };

  const toggleSelectItem = (diffId: string) => {
    setSelectedDiffIds((prev) => ({
      ...prev,
      [diffId]: !prev[diffId],
    }));
  };

  const selectByPreset = (preset: 'add_and_update' | 'all_differences' | 'none') => {
    if (!summary) return;
    if (preset === 'none') {
      setSelectedDiffIds({});
      return;
    }
    const next: Record<string, boolean> = {};
    summary.items.forEach((item) => {
      if (preset === 'add_and_update') {
        if (item.status === 'missing_in_db' || item.status === 'modified') {
          next[item.diffId] = true;
        }
      } else if (preset === 'all_differences') {
        if (item.status !== 'matched') {
          next[item.diffId] = true;
        }
      }
    });
    setSelectedDiffIds(next);
  };

  const visibleItems = useMemo(() => {
    if (!summary) return [];
    if (diffFilter === 'differences') {
      return summary.items.filter((i) => i.status !== 'matched');
    }
    return summary.items.filter((i) => i.status === diffFilter);
  }, [summary, diffFilter]);

  const approvedItems = useMemo(() => {
    if (!summary) return [];
    return summary.items.filter((i) => i.status !== 'matched' && Boolean(selectedDiffIds[i.diffId]));
  }, [summary, selectedDiffIds]);

  const approvedBreakdown = useMemo(() => {
    const toAdd: ReconciliationDiffItem[] = [];
    const toUpdate: ReconciliationDiffItem[] = [];
    const toDelete: ReconciliationDiffItem[] = [];
    for (const item of approvedItems) {
      if (item.status === 'missing_in_db') toAdd.push(item);
      else if (item.status === 'modified') toUpdate.push(item);
      else if (item.status === 'extra_in_db') toDelete.push(item);
    }
    return { toAdd, toUpdate, toDelete };
  }, [approvedItems]);

  const handleConfirmApplyToDatabase = async () => {
    const payload: ReconciliationApprovalPayload = {
      toAdd: approvedBreakdown.toAdd
        .filter((item) => Boolean(item.excelEntry))
        .map((item) => buildTransactionFromExcelRow(item.excelEntry!)),
      toUpdate: approvedBreakdown.toUpdate
        .filter((item) => Boolean(item.excelEntry && item.dbTransaction))
        .map((item) => {
          const ex = item.excelEntry!;
          const dbTx = item.dbTransaction!;
          return {
            existingTx: dbTx,
            updatedData: {
              date: ex.date,
              description: ex.description,
              amount: ex.amount,
              totalPaid: ex.amount,
              category: dbTx.category || ex.category,
              type: dbTx.type,
              sourceAccount: dbTx.sourceAccount,
              targetAccount: dbTx.targetAccount,
            },
          };
        }),
      toDeleteIds: approvedBreakdown.toDelete
        .filter((item) => Boolean(item.dbTransaction))
        .map((item) => item.dbTransaction!.id),
    };

    await onApplyExcelReconciliation(payload);
    setIsConfirmModalOpen(false);
    setSelectedDiffIds({});
    const queuedOffline =
      (typeof navigator !== 'undefined' && navigator.onLine === false) ||
      readOfflineQueue().some((op) => op.kind === 'reconcile');
    setApplySuccessMsg(
      queuedOffline
        ? `Queued Pending Sync: ${payload.toAdd.length} additions, ${payload.toUpdate.length} updates, and ${payload.toDeleteIds.length} removals will sync automatically when connected.`
        : `Saved Successfully! Applied ${payload.toAdd.length} additions, ${payload.toUpdate.length} updates, and ${payload.toDeleteIds.length} removals to Firebase Firestore.`
    );
  };

  // Physical Cash Count & AED Denomination Tally calculations
  const denominationTotal = useMemo(() => {
    return AED_DENOMINATIONS.reduce((sum, denom) => {
      const qty = Number(denominationCounts[String(denom.value)]) || 0;
      return sum + qty * denom.value;
    }, 0);
  }, [denominationCounts]);

  const handleDenominationChange = (denomValue: number, rawQty: string) => {
    const updatedCounts = {
      ...denominationCounts,
      [String(denomValue)]: rawQty,
    };
    setDenominationCounts(updatedCounts);
    const nextTotal = AED_DENOMINATIONS.reduce((sum, d) => {
      const qty = Number(updatedCounts[String(d.value)]) || 0;
      return sum + qty * d.value;
    }, 0);
    setActualCashCount(nextTotal > 0 ? nextTotal.toFixed(2) : '');
    setCashSavedMsg(null);
  };

  const handleClearDenominationTally = () => {
    setDenominationCounts({});
    setActualCashCount('');
    setCashSavedMsg(null);
  };

  const balances = calculateBalances(transactions);
  const expectedCash =
    register === 'ticket_counter' ? balances.ticketCounterCash : balances.supermarketCash;
  const hasManualCountInput = actualCashCount.trim() !== '';
  const actual = hasManualCountInput ? Number(actualCashCount) || 0 : 0;
  const difference = actual - expectedCash;

  const handleRecordAdjustment = async (type: 'shortage' | 'surplus') => {
    if (!hasManualCountInput || Math.abs(difference) < 0.01) return;

    try {
      const reqId = createClientRequestId('adj');
      await onAddTransaction(
        {
          date,
          register,
          type,
          sourceAccount:
            register === 'ticket_counter' ? 'Ticket Counter Cash' : 'Supermarket Cash',
          targetAccount:
            type === 'shortage' ? 'Cash Shortage Adjustment' : 'Cash Surplus Adjustment',
          amount: Math.abs(difference),
          description:
            notes ||
            `Daily cash reconciliation ${type}: Expected ${expectedCash.toFixed(2)}, Actual ${actual.toFixed(2)}`,
          category: type === 'shortage' ? 'Cash Shortage' : 'Cash Surplus',
          vatStatus: 'no_vat',
          vatPercentage: 0,
          vatAmount: 0,
          totalPaid: Math.abs(difference),
          createdBy: 'User',
        },
        reqId
      );

      const queuedOffline =
        (typeof navigator !== 'undefined' && navigator.onLine === false) ||
        readOfflineQueue().some((op) => op.kind === 'create' && op.clientRequestId === reqId);

      setActualCashCount('');
      setDenominationCounts({});
      setNotes('');
      setCashSavedMsg(
        queuedOffline
          ? `Queued AED ${Math.abs(difference).toFixed(2)} ${type} adjustment for Pending Sync.`
          : `Saved Successfully: AED ${Math.abs(difference).toFixed(2)} ${type} adjustment for ${
              register === 'ticket_counter' ? 'Ticket Counter' : 'Supermarket'
            }.`
      );
    } catch (err) {
      setParseError(
        err instanceof Error ? err.message : 'Failed to save adjustment to Cloud Database.'
      );
    }
  };

  const totalDifferenceCount = summary
    ? summary.missingInDbCount + summary.modifiedCount + summary.extraInDbCount
    : 0;

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Header & Mode Switcher */}
      <div className="bg-white rounded-2xl p-4 sm:p-6 border border-slate-200 shadow-sm flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div className="flex items-start sm:items-center space-x-3">
          <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
            <GitCompare className="w-5 h-5 sm:w-6 sm:h-6" />
          </div>
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-slate-900">
              Cash Tally &amp; Excel Reconciliation
            </h2>
            <p className="text-xs text-slate-500">
              Count physical cash by AED denominations to tally your register, or compare your Excel sheet against the database.
            </p>
          </div>
        </div>

        <div className="flex bg-slate-100 p-1 rounded-xl border border-slate-200 self-start md:self-auto w-full md:w-auto">
          <button
            type="button"
            onClick={() => setMode('physical_cash')}
            className={`flex-1 md:flex-none px-3.5 py-2 rounded-lg text-xs font-semibold transition flex items-center justify-center ${
              mode === 'physical_cash'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Scale className="w-3.5 h-3.5 mr-1.5 text-amber-600" />
            Physical Cash Tally
          </button>
          <button
            type="button"
            onClick={() => setMode('excel_db')}
            className={`flex-1 md:flex-none px-3.5 py-2 rounded-lg text-xs font-semibold transition flex items-center justify-center ${
              mode === 'excel_db'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <FileSpreadsheet className="w-3.5 h-3.5 mr-1.5 text-emerald-600" />
            Excel vs Database
          </button>
        </div>
      </div>

      {mode === 'excel_db' ? (
        <div className="space-y-4 sm:space-y-6">
          {/* Upload & Options Card */}
          <div className="bg-white rounded-2xl p-4 sm:p-6 border border-slate-200 shadow-sm space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-1">
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <span>1. Upload Excel Sheet to Compare</span>
                  {isCloudConnected && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[11px] font-semibold border border-emerald-200">
                      <Cloud className="w-3 h-3" /> Cloud Database Connected
                    </span>
                  )}
                </h3>
                <p className="text-xs text-slate-500">
                  Supports Desert Extreme Adventure side-by-side Receipt &amp; Payment workbooks, single-register sheets, or standard tables (.xlsx / .xls).
                </p>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                <select
                  value={registerOverride}
                  onChange={(e) =>
                    void handleOverrideChange(
                      e.target.value as 'auto' | 'ticket_counter' | 'supermarket'
                    )
                  }
                  className="px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-700 focus:outline-none focus:border-emerald-500"
                >
                  <option value="auto">Sheet Register: Auto-Detect</option>
                  <option value="ticket_counter">Force: Ticket Counter</option>
                  <option value="supermarket">Force: Supermarket</option>
                </select>

                <label className="inline-flex items-center justify-center px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs sm:text-sm cursor-pointer transition shadow-sm">
                  <Upload className="w-4 h-4 mr-2 shrink-0" />
                  <span>{parsedWorkbook ? 'Upload Different Sheet' : 'Select Excel Workbook'}</span>
                  <input
                    type="file"
                    accept=".xlsx,.xls"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            {parseError && (
              <div className="bg-rose-50 border border-rose-200 rounded-xl p-3.5 text-xs font-semibold text-rose-700 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{parseError}</span>
              </div>
            )}

            {applySuccessMsg && (
              <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 text-xs sm:text-sm font-semibold text-emerald-800 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>{applySuccessMsg}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setApplySuccessMsg(null)}
                  className="text-xs underline text-emerald-700"
                >
                  Dismiss
                </button>
              </div>
            )}

            {parsedWorkbook && (
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div className="space-y-1">
                  <div className="font-bold text-slate-900 break-all">
                    File: {parsedWorkbook.fileName} &bull; {parsedWorkbook.entries.length} Excel entries parsed
                  </div>
                  <div className="text-slate-600">
                    Included Sheets: <span className="font-semibold">{parsedWorkbook.includedSheets.join(', ')}</span>
                    {parsedWorkbook.skippedSheets.length > 0 && (
                      <span className="text-slate-400">
                        {' '}
                        (Skipped summary/empty: {parsedWorkbook.skippedSheets.join(', ')})
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="text-slate-500 font-medium">Scope:</span>
                  <select
                    value={scopeChoice}
                    onChange={(e) =>
                      setScopeChoice(
                        e.target.value as 'both' | 'ticket_counter' | 'supermarket'
                      )
                    }
                    className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-700"
                  >
                    <option value="both">
                      {parsedWorkbook.detectedRegisters.length === 1
                        ? `Matched Register (${parsedWorkbook.detectedRegisters[0].replace('_', ' ')})`
                        : 'Both Registers'}
                    </option>
                    <option value="ticket_counter">Ticket Counter Only</option>
                    <option value="supermarket">Supermarket Only</option>
                  </select>
                </div>
              </div>
            )}
          </div>

          {summary && (
            <>
              {/* KPI Comparison Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 shadow-sm">
                  <div className="text-xs font-medium text-slate-500">Excel Sheet Net Cash</div>
                  <div className="text-xl font-extrabold text-slate-900 mt-1">
                    AED {summary.excelNetCash.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1.5">
                    In: +{summary.excelReceiptsTotal.toLocaleString(undefined, { minimumFractionDigits: 2 })} &bull; Out: -{summary.excelPaymentsTotal.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </div>
                </div>

                <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 shadow-sm">
                  <div className="text-xs font-medium text-slate-500">Database Ledger Net Cash</div>
                  <div className="text-xl font-extrabold text-indigo-700 mt-1">
                    AED {summary.dbNetCash.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1.5">
                    In: +{summary.dbReceiptsTotal.toLocaleString(undefined, { minimumFractionDigits: 2 })} &bull; Out: -{summary.dbPaymentsTotal.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </div>
                </div>

                <div
                  className={`rounded-2xl p-4 sm:p-5 border shadow-sm ${
                    Math.abs(summary.netCashVariance) < 0.01 && totalDifferenceCount === 0
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-amber-50 border-amber-200 text-amber-900'
                  }`}
                >
                  <div className="text-xs font-semibold opacity-80">Net Cash Difference (Excel - DB)</div>
                  <div className="text-xl font-extrabold mt-1">
                    {summary.netCashVariance >= 0 ? '+' : '-'}AED{' '}
                    {Math.abs(summary.netCashVariance).toLocaleString(undefined, {
                      minimumFractionDigits: 2,
                    })}
                  </div>
                  <div className="text-[11px] mt-1.5 font-medium">
                    {totalDifferenceCount === 0
                      ? '100% Reconciled with Database'
                      : `${totalDifferenceCount} discrepancy item${totalDifferenceCount === 1 ? '' : 's'} found`}
                  </div>
                </div>

                <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 shadow-sm flex flex-col justify-between">
                  <div className="text-xs font-medium text-slate-500">Discrepancy Summary</div>
                  <div className="grid grid-cols-2 gap-1.5 mt-2 text-xs font-semibold">
                    <span className="px-2 py-1 rounded-lg bg-emerald-50 text-emerald-700">
                      +{summary.missingInDbCount} New
                    </span>
                    <span className="px-2 py-1 rounded-lg bg-amber-50 text-amber-700">
                      ~{summary.modifiedCount} Changed
                    </span>
                    <span className="px-2 py-1 rounded-lg bg-rose-50 text-rose-700">
                      -{summary.extraInDbCount} Extra DB
                    </span>
                    <span className="px-2 py-1 rounded-lg bg-slate-100 text-slate-700">
                      ={summary.matchedCount} Matched
                    </span>
                  </div>
                </div>
              </div>

              {/* Differences Review & Approval Panel */}
              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="p-4 sm:p-5 border-b border-slate-200 space-y-3">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setDiffFilter('differences')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                          diffFilter === 'differences'
                            ? 'bg-slate-900 text-white'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        All Differences ({totalDifferenceCount})
                      </button>
                      <button
                        type="button"
                        onClick={() => setDiffFilter('missing_in_db')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                          diffFilter === 'missing_in_db'
                            ? 'bg-emerald-600 text-white'
                            : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                        }`}
                      >
                        Missing in DB ({summary.missingInDbCount})
                      </button>
                      <button
                        type="button"
                        onClick={() => setDiffFilter('modified')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                          diffFilter === 'modified'
                            ? 'bg-amber-600 text-white'
                            : 'bg-amber-50 text-amber-700 hover:bg-amber-100'
                        }`}
                      >
                        Modified ({summary.modifiedCount})
                      </button>
                      <button
                        type="button"
                        onClick={() => setDiffFilter('extra_in_db')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                          diffFilter === 'extra_in_db'
                            ? 'bg-rose-600 text-white'
                            : 'bg-rose-50 text-rose-700 hover:bg-rose-100'
                        }`}
                      >
                        Only in DB ({summary.extraInDbCount})
                      </button>
                      <button
                        type="button"
                        onClick={() => setDiffFilter('matched')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                          diffFilter === 'matched'
                            ? 'bg-slate-700 text-white'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                      >
                        Matched ({summary.matchedCount})
                      </button>
                    </div>

                    {totalDifferenceCount > 0 && (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => selectByPreset('add_and_update')}
                          className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium"
                        >
                          Select Adds &amp; Updates
                        </button>
                        <button
                          type="button"
                          onClick={() => selectByPreset('all_differences')}
                          className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium"
                        >
                          Select All Diffs
                        </button>
                        <button
                          type="button"
                          onClick={() => selectByPreset('none')}
                          className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium"
                        >
                          Clear
                        </button>
                        <button
                          type="button"
                          disabled={approvedItems.length === 0 || isCloudBusy}
                          onClick={() => setIsConfirmModalOpen(true)}
                          className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs sm:text-sm font-bold transition shadow-sm flex items-center"
                        >
                          {isCloudBusy ? (
                            <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                          ) : (
                            <Check className="w-4 h-4 mr-1.5" />
                          )}
                          Approve &amp; Update Database ({approvedItems.length})
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* Differences List */}
                <div className="divide-y divide-slate-100">
                  {visibleItems.length === 0 ? (
                    <div className="p-10 text-center space-y-2">
                      <CheckCircle className="w-10 h-10 text-emerald-500 mx-auto" />
                      <div className="text-sm font-bold text-slate-900">
                        {diffFilter === 'differences'
                          ? 'Zero Differences Found — Excel & Database Match!'
                          : 'No entries in this filter category.'}
                      </div>
                      <p className="text-xs text-slate-500">
                        Switch to the Matched tab to inspect aligned entries or upload another Excel workbook.
                      </p>
                    </div>
                  ) : (
                    visibleItems.map((item) => {
                      const isSelectable = item.status !== 'matched';
                      const isChecked = Boolean(selectedDiffIds[item.diffId]);

                      const badgeStyle =
                        item.status === 'missing_in_db'
                          ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                          : item.status === 'modified'
                            ? 'bg-amber-100 text-amber-800 border-amber-200'
                            : item.status === 'extra_in_db'
                              ? 'bg-rose-100 text-rose-800 border-rose-200'
                              : 'bg-slate-100 text-slate-700 border-slate-200';

                      const badgeLabel =
                        item.status === 'missing_in_db'
                          ? 'NEW IN EXCEL (ADD TO DB)'
                          : item.status === 'modified'
                            ? 'DIFFERENCE (UPDATE DB)'
                            : item.status === 'extra_in_db'
                              ? 'ONLY IN DB (REMOVE?)'
                              : 'MATCHED';

                      return (
                        <div
                          key={item.diffId}
                          className={`p-4 transition ${
                            isChecked ? 'bg-indigo-50/40' : 'hover:bg-slate-50/60'
                          }`}
                        >
                          <div className="flex items-start gap-3">
                            {isSelectable ? (
                              <button
                                type="button"
                                onClick={() => toggleSelectItem(item.diffId)}
                                className="mt-0.5 text-indigo-600 hover:text-indigo-800 shrink-0"
                                aria-label="Approve item"
                              >
                                {isChecked ? (
                                  <CheckSquare className="w-5 h-5" />
                                ) : (
                                  <Square className="w-5 h-5 text-slate-400" />
                                )}
                              </button>
                            ) : (
                              <CheckCircle className="w-5 h-5 text-emerald-500 mt-0.5 shrink-0" />
                            )}

                            <div className="flex-1 min-w-0 space-y-2.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`px-2 py-0.5 rounded-md border text-[11px] font-bold ${badgeStyle}`}
                                  >
                                    {badgeLabel}
                                  </span>
                                  <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-semibold capitalize">
                                    {item.register.replace('_', ' ')} &bull; {item.side}
                                  </span>
                                </div>

                                <span
                                  className={`text-xs font-extrabold ${
                                    item.amountDelta > 0
                                      ? 'text-emerald-700'
                                      : item.amountDelta < 0
                                        ? 'text-rose-700'
                                        : 'text-slate-500'
                                  }`}
                                >
                                  {item.amountDelta === 0
                                    ? 'Δ AED 0.00'
                                    : `Δ ${item.amountDelta > 0 ? '+' : '-'}AED ${Math.abs(item.amountDelta).toFixed(2)}`}
                                </span>
                              </div>

                              <div className="text-xs font-medium text-slate-700">
                                {item.summaryReason}
                              </div>

                              {/* Side-by-side Excel vs Database comparison */}
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
                                <div
                                  className={`p-3 rounded-xl border ${
                                    item.excelEntry
                                      ? 'bg-emerald-50/40 border-emerald-200/80'
                                      : 'bg-slate-50 border-slate-200 text-slate-400'
                                  }`}
                                >
                                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                                    Excel Sheet Value
                                  </div>
                                  {item.excelEntry ? (
                                    <div className="space-y-0.5">
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="font-mono font-semibold text-slate-700">
                                          {item.excelEntry.date}
                                        </span>
                                        <span className="font-extrabold text-slate-900">
                                          AED{' '}
                                          {item.excelEntry.amount.toLocaleString(undefined, {
                                            minimumFractionDigits: 2,
                                          })}
                                        </span>
                                      </div>
                                      <div className="font-medium text-slate-900 break-words">
                                        {item.excelEntry.description}
                                      </div>
                                      <div className="text-[11px] text-slate-500">
                                        Sheet: {item.excelEntry.sheetName} (Row {item.excelEntry.rowNumber}) &bull;{' '}
                                        {item.excelEntry.category}
                                      </div>
                                    </div>
                                  ) : (
                                    <div className="italic">Not present in uploaded Excel sheet</div>
                                  )}
                                </div>

                                <div
                                  className={`p-3 rounded-xl border ${
                                    item.dbTransaction
                                      ? 'bg-slate-50 border-slate-200'
                                      : 'bg-slate-50/60 border-dashed border-slate-200 text-slate-400'
                                  }`}
                                >
                                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                                    Database Record
                                  </div>
                                  {item.dbTransaction ? (
                                    <div className="space-y-0.5">
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="font-mono font-semibold text-slate-700">
                                          {item.dbTransaction.date}
                                        </span>
                                        <span className="font-extrabold text-slate-900">
                                          AED{' '}
                                          {(Number(item.dbTransaction.amount) || 0).toLocaleString(
                                            undefined,
                                            { minimumFractionDigits: 2 }
                                          )}
                                        </span>
                                      </div>
                                      <div className="font-medium text-slate-900 break-words">
                                        {item.dbTransaction.description}
                                      </div>
                                      <div className="text-[11px] text-slate-500">
                                        Category: {item.dbTransaction.category} &bull; ID:{' '}
                                        <span className="font-mono">{item.dbTransaction.id}</span>
                                      </div>
                                    </div>
                                  ) : (
                                    <div className="italic">Not in Database yet</div>
                                  )}
                                </div>
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      ) : (
        /* Physical Cash Drawer Tally & AED Denomination Counter */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6">
          {/* Left Column: Setup + Direct Total Input + Notes */}
          <div className="bg-white rounded-2xl p-4 sm:p-6 border border-slate-200 shadow-sm space-y-4 lg:col-span-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Physical Cash Count</h3>
              <button
                type="button"
                onClick={handleClearDenominationTally}
                className="inline-flex items-center text-xs font-semibold text-slate-500 hover:text-rose-600 transition"
              >
                <RotateCcw className="w-3.5 h-3.5 mr-1" /> Reset
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase text-slate-500 mb-1.5">
                Register
              </label>
              <select
                value={register}
                onChange={(e) => {
                  setRegister(e.target.value as 'ticket_counter' | 'supermarket');
                  setCashSavedMsg(null);
                }}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm font-medium focus:outline-none focus:border-emerald-500"
              >
                <option value="ticket_counter">Ticket Counter Cash</option>
                <option value="supermarket">Supermarket Cash</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase text-slate-500 mb-1.5">
                Reconciliation Date
              </label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm font-medium focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase text-slate-500 mb-1.5">
                Physical Cash Count Total (AED)
              </label>
              <input
                type="number"
                step="0.01"
                placeholder="Enter total or use AED note counter..."
                value={actualCashCount}
                onChange={(e) => {
                  setActualCashCount(e.target.value);
                  setCashSavedMsg(null);
                }}
                className="w-full px-3.5 py-3 rounded-xl bg-emerald-50/40 border-2 border-emerald-200 text-base font-bold text-slate-900 focus:outline-none focus:border-emerald-500"
              />
              {denominationTotal > 0 && (
                <p className="text-[11px] text-emerald-700 font-medium mt-1">
                  Auto-summed from AED denomination tally: AED {denominationTotal.toFixed(2)}
                </p>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase text-slate-500 mb-1.5">
                Audit Notes / Explanation
              </label>
              <textarea
                rows={3}
                placeholder="Reason for discrepancy if any..."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm font-medium focus:outline-none focus:border-emerald-500"
              ></textarea>
            </div>
          </div>

          {/* Right Column: AED Denomination Counter + Discrepancy Analysis */}
          <div className="space-y-4 sm:space-y-6 lg:col-span-8">
            {/* AED Denomination Tally Card */}
            <div className="bg-white rounded-2xl p-4 sm:p-6 border border-slate-200 shadow-sm space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Banknote className="w-5 h-5 text-emerald-600 shrink-0" />
                  <div>
                    <h3 className="text-base font-bold text-slate-900">
                      AED Denomination Cash Counter
                    </h3>
                    <p className="text-xs text-slate-500">
                      Enter note &amp; coin quantities to automatically tally your physical drawer cash.
                    </p>
                  </div>
                </div>
                <div className="px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-bold self-start sm:self-auto">
                  Tallied: AED {denominationTotal.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
                {AED_DENOMINATIONS.map((denom) => {
                  const rawQty = denominationCounts[String(denom.value)] || '';
                  const qty = Number(rawQty) || 0;
                  const sub = qty * denom.value;
                  return (
                    <div
                      key={denom.value}
                      className={`p-2.5 rounded-xl border transition ${
                        qty > 0
                          ? 'bg-emerald-50/60 border-emerald-200'
                          : 'bg-slate-50 border-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-xs font-bold text-slate-800">{denom.label}</span>
                        <span className="text-[10px] uppercase font-semibold text-slate-400">
                          {denom.kind}
                        </span>
                      </div>
                      <input
                        type="number"
                        min="0"
                        step="1"
                        inputMode="numeric"
                        placeholder="0"
                        value={rawQty}
                        onChange={(e) => handleDenominationChange(denom.value, e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-sm font-bold text-slate-900 focus:outline-none focus:border-emerald-500"
                      />
                      <div className="text-[11px] font-semibold text-slate-600 mt-1 text-right">
                        = AED {sub.toFixed(2)}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Results & Approval Card */}
            <div className="bg-white rounded-2xl p-4 sm:p-6 border border-slate-200 shadow-sm space-y-5">
              <h3 className="text-base font-bold text-slate-900">
                Cash Tally &amp; Discrepancy Analysis
              </h3>

              {cashSavedMsg && (
                <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 text-xs sm:text-sm font-semibold text-emerald-800 flex items-center gap-2">
                  <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>{cashSavedMsg}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
                <div className="bg-slate-50 p-4 rounded-xl border border-slate-100">
                  <span className="text-xs text-slate-500 font-medium">
                    Expected Ledger Cash
                  </span>
                  <div className="text-xl font-bold text-slate-900 mt-1">
                    AED {expectedCash.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </div>
                </div>

                <div className="bg-slate-50 p-4 rounded-xl border border-slate-100">
                  <span className="text-xs text-slate-500 font-medium">
                    Physical Cash Count
                  </span>
                  <div className="text-xl font-bold text-blue-600 mt-1">
                    {hasManualCountInput
                      ? `AED ${actual.toLocaleString(undefined, { minimumFractionDigits: 2 })}`
                      : 'Not entered yet'}
                  </div>
                </div>

                <div
                  className={`p-4 rounded-xl border ${
                    !hasManualCountInput
                      ? 'bg-slate-50 border-slate-100 text-slate-500'
                      : difference < -0.005
                        ? 'bg-rose-50 border-rose-100 text-rose-700'
                        : difference > 0.005
                          ? 'bg-emerald-50 border-emerald-100 text-emerald-700'
                          : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  }`}
                >
                  <span className="text-xs font-medium opacity-80">Cash Difference</span>
                  <div className="text-xl font-extrabold mt-1">
                    {!hasManualCountInput
                      ? '—'
                      : difference > 0.005
                        ? `+AED ${difference.toFixed(2)} (Surplus)`
                        : difference < -0.005
                          ? `-AED ${Math.abs(difference).toFixed(2)} (Shortage)`
                          : 'AED 0.00 (Matched)'}
                  </div>
                </div>
              </div>

              {hasManualCountInput && difference < -0.005 && (
                <div className="bg-rose-50 border border-rose-200 rounded-xl p-4 flex items-start space-x-3 text-rose-800 text-xs">
                  <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold">Cash Shortage Detected:</span> Physical count
                    is lower than expected ledger cash by AED{' '}
                    {Math.abs(difference).toFixed(2)}. Record a shortage adjustment to align the ledger.
                  </div>
                </div>
              )}

              {hasManualCountInput && difference > 0.005 && (
                <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 flex items-start space-x-3 text-emerald-800 text-xs">
                  <CheckCircle className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold">Cash Surplus Detected:</span> Physical count
                    is higher than expected ledger cash by AED {difference.toFixed(2)}. Record a surplus adjustment to align the ledger.
                  </div>
                </div>
              )}

              {hasManualCountInput && Math.abs(difference) <= 0.005 && (
                <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 flex items-center space-x-2 text-emerald-800 text-xs font-semibold">
                  <CheckCircle className="w-5 h-5 text-emerald-600 shrink-0" />
                  <span>Physical cash matches the database balance perfectly!</span>
                </div>
              )}

              <div className="pt-3 border-t border-slate-100 flex justify-end space-x-3">
                {hasManualCountInput && difference < -0.005 && (
                  <button
                    type="button"
                    onClick={() => void handleRecordAdjustment('shortage')}
                    className="px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-semibold text-sm transition shadow-sm"
                  >
                    Record Cash Shortage Adjustment
                  </button>
                )}
                {hasManualCountInput && difference > 0.005 && (
                  <button
                    type="button"
                    onClick={() => void handleRecordAdjustment('surplus')}
                    className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-sm transition shadow-sm"
                  >
                    Record Cash Surplus Adjustment
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal Before Writing Approved Reconciliation Changes to Database */}
      {isConfirmModalOpen && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white rounded-t-2xl sm:rounded-2xl max-w-md w-full max-h-[90dvh] overflow-y-auto p-5 sm:p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center space-x-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
                <RefreshCw className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  Approve Database Update?
                </h3>
                <p className="text-xs text-slate-500">
                  {isCloudConnected
                    ? 'Changes will be saved permanently to your shared Firebase Firestore Cloud Database.'
                    : 'Unable to reach Firebase Cloud Database right now.'}
                </p>
              </div>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="flex items-center font-semibold text-emerald-700">
                  <Plus className="w-3.5 h-3.5 mr-1.5" /> New Entries to Add
                </span>
                <span className="font-bold text-slate-900">{approvedBreakdown.toAdd.length}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="flex items-center font-semibold text-amber-700">
                  <ArrowRight className="w-3.5 h-3.5 mr-1.5" /> Existing Entries to Update
                </span>
                <span className="font-bold text-slate-900">
                  {approvedBreakdown.toUpdate.length}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="flex items-center font-semibold text-rose-700">
                  <Trash2 className="w-3.5 h-3.5 mr-1.5" /> Extra DB Entries to Remove
                </span>
                <span className="font-bold text-slate-900">
                  {approvedBreakdown.toDelete.length}
                </span>
              </div>
            </div>

            <div className="flex justify-end space-x-3 pt-2">
              <button
                type="button"
                onClick={() => setIsConfirmModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium text-sm transition"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isCloudBusy}
                onClick={() => void handleConfirmApplyToDatabase()}
                className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-semibold text-sm transition flex items-center"
              >
                {isCloudBusy && <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />}
                Confirm &amp; Update Database
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
