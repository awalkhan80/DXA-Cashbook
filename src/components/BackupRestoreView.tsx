import React, { useMemo, useRef, useState } from 'react';
import {
  Account,
  CounterSaleRecord,
  StaffExpenseAdvanceRecord,
  StaffMember,
  Transaction,
} from '../types/accounting';
import {
  BackupModuleSelection,
  BackupPayloadV1,
  LastBackupMeta,
  LocalBackupSnapshot,
  ParsedBackupResult,
  buildBackupPayload,
  computeBackupDiff,
  deleteLocalSnapshot,
  exportBackupToExcel,
  loadLastBackupMeta,
  loadLocalSnapshots,
  parseAndValidateBackupJson,
  parseBackupFromExcelArrayBuffer,
  saveLocalSnapshot,
  triggerJsonBackupDownload,
} from '../utils/backupRestore';
import type { RestoreBackupResult } from '../services/firestoreLedger';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Clock,
  Download,
  FileJson,
  FileSpreadsheet,
  HardDriveDownload,
  Loader2,
  RotateCcw,
  Save,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';

interface BackupRestoreViewProps {
  transactions: Transaction[];
  counterSales: CounterSaleRecord[];
  staffMembers: StaffMember[];
  chartAccounts: Account[];
  staffExpenseAdvances: StaffExpenseAdvanceRecord[];
  userEmail: string;
  isCloudBusy?: boolean;
  onBatchReverseTransactions: (ids: string[], label: string) => Promise<number>;
  onRestoreBackup: (
    payload: BackupPayloadV1,
    options: {
      mode: 'merge' | 'replace';
      modules: BackupModuleSelection;
      onProgress?: (label: string) => void;
    }
  ) => Promise<RestoreBackupResult>;
}

type ReverseScopePreset = 'last_1h' | 'today' | 'last_24h' | 'all_posted' | 'custom_date';

const fmt = (n: number): string =>
  (Number(n) || 0).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const fmtRegister = (reg: Transaction['register']): string => {
  if (reg === 'ticket_counter') return 'Ticket Counter';
  if (reg === 'supermarket') return 'Supermarket';
  if (reg === 'bank_payment') return 'Bank Payment';
  return 'Owner / General';
};

const isDamageChargesReceived = (t: Transaction): boolean =>
  String(t.category || '').trim().toLowerCase() === 'damage charges received';

function getTxCreatedMs(t: Transaction): number {
  const ts = Date.parse(t.timestamp || '');
  if (!Number.isNaN(ts)) return ts;
  const dt = Date.parse(`${t.date}T12:00:00Z`);
  return Number.isNaN(dt) ? 0 : dt;
}

export const BackupRestoreView: React.FC<BackupRestoreViewProps> = ({
  transactions,
  counterSales,
  staffMembers,
  chartAccounts,
  staffExpenseAdvances,
  userEmail,
  isCloudBusy = false,
  onBatchReverseTransactions,
  onRestoreBackup,
}) => {
  const [snapshots, setSnapshots] = useState<LocalBackupSnapshot[]>(() => loadLocalSnapshots());
  const [lastBackup, setLastBackup] = useState<LastBackupMeta | null>(() => loadLastBackupMeta());
  const [snapshotLabel, setSnapshotLabel] = useState('');
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  // Restore state
  const [parsedImport, setParsedImport] = useState<ParsedBackupResult | null>(null);
  const [importFileName, setImportFileName] = useState('');
  const [restoreMode, setRestoreMode] = useState<'merge' | 'replace'>('merge');
  const [restoreModules, setRestoreModules] = useState<BackupModuleSelection>({
    transactions: true,
    counterSales: true,
    staffMembers: true,
    chartAccounts: true,
    staffExpenseAdvances: true,
  });
  const [replaceConfirmText, setReplaceConfirmText] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const [restoreProgress, setRestoreProgress] = useState('');
  const excelInputRef = useRef<HTMLInputElement | null>(null);
  const jsonInputRef = useRef<HTMLInputElement | null>(null);

  // Batch Reverse state
  const [reverseScope, setReverseScope] = useState<ReverseScopePreset>('today');
  const [revDateFrom, setRevDateFrom] = useState('');
  const [revDateTo, setRevDateTo] = useState('');
  const [revRegister, setRevRegister] = useState<'all' | Transaction['register']>('all');
  const [revSearch, setRevSearch] = useState('');
  const [selectedReverseIds, setSelectedReverseIds] = useState<Set<string>>(new Set());
  const [confirmReverseStep, setConfirmReverseStep] = useState(false);
  const [isReversing, setIsReversing] = useState(false);

  const currentPayload = useMemo(
    () =>
      buildBackupPayload(
        {
          transactions,
          counterSales,
          staffMembers,
          chartAccounts,
          staffExpenseAdvances,
        },
        userEmail || 'User'
      ),
    [transactions, counterSales, staffMembers, chartAccounts, staffExpenseAdvances, userEmail]
  );

  const diffReport = useMemo(() => {
    if (!parsedImport) return null;
    return computeBackupDiff(currentPayload.data, parsedImport.payload.data);
  }, [currentPayload.data, parsedImport]);

  const handleExportExcel = () => {
    try {
      exportBackupToExcel(currentPayload);
      setLastBackup(loadLastBackupMeta());
      setNotice({
        kind: 'success',
        text: `Full Excel backup downloaded (${currentPayload.summary.transactions} transactions, ${currentPayload.summary.counterSales} counter sales, ${currentPayload.summary.staffMembers} staff, ${currentPayload.summary.chartAccounts} accounts, ${currentPayload.summary.staffExpenseAdvances} advances).`,
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to generate Excel backup.',
      });
    }
  };

  const handleExportJson = () => {
    try {
      triggerJsonBackupDownload(currentPayload);
      setLastBackup(loadLastBackupMeta());
      setNotice({
        kind: 'success',
        text: 'Full JSON backup downloaded. Keep it safely for instant lossless restore.',
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to generate JSON backup.',
      });
    }
  };

  const handleSaveSnapshot = (labelOverride?: string, reason: LocalBackupSnapshot['reason'] = 'manual') => {
    const label =
      labelOverride ||
      snapshotLabel.trim() ||
      `Restore Point (${new Date().toLocaleString()})`;
    const saved = saveLocalSnapshot(label, currentPayload, reason);
    if (saved) {
      setSnapshots(loadLocalSnapshots());
      setLastBackup(loadLastBackupMeta());
      if (!labelOverride) {
        setSnapshotLabel('');
        setNotice({
          kind: 'success',
          text: `Saved local restore point "${saved.label}".`,
        });
      }
      return saved;
    }
    setNotice({
      kind: 'error',
      text: 'Could not save local restore point (browser storage full). Download Excel or JSON backup instead.',
    });
    return null;
  };

  const processBackupFile = async (file: File) => {
    setNotice(null);
    setImportFileName(file.name);
    setParsedImport(null);
    setReplaceConfirmText('');
    setIsParsing(true);

    try {
      const lower = file.name.toLowerCase();
      let result: ParsedBackupResult;
      if (lower.endsWith('.json')) {
        const text = await file.text();
        result = parseAndValidateBackupJson(text);
      } else if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv')) {
        const buffer = await file.arrayBuffer();
        result = parseBackupFromExcelArrayBuffer(buffer);
      } else {
        throw new Error('Unsupported file format. Please upload an Excel (.xlsx, .xls, .csv) or JSON (.json) backup file.');
      }

      setParsedImport(result);
      setRestoreModules({ ...result.presentModules });
      setRestoreMode('merge');
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to read backup file.',
      });
    } finally {
      setIsParsing(false);
    }
  };

  const handleFileInput = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await processBackupFile(file);
  };

  const handleLoadSnapshotIntoRestore = (snap: LocalBackupSnapshot) => {
    setNotice(null);
    setImportFileName(`Local Snapshot: ${snap.label}`);
    setReplaceConfirmText('');
    setRestoreMode('merge');
    const present: BackupModuleSelection = {
      transactions: snap.payload.data.transactions.length > 0,
      counterSales: snap.payload.data.counterSales.length > 0,
      staffMembers: snap.payload.data.staffMembers.length > 0,
      chartAccounts: snap.payload.data.chartAccounts.length > 0,
      staffExpenseAdvances: snap.payload.data.staffExpenseAdvances.length > 0,
    };
    setRestoreModules(present);
    setParsedImport({
      format: 'json',
      payload: snap.payload,
      warnings: [],
      detectedSheets: ['Local Browser Snapshot'],
      presentModules: present,
    });
  };

  const anyModuleSelected = Object.values(restoreModules).some(Boolean);
  const canExecuteRestore =
    Boolean(parsedImport) &&
    anyModuleSelected &&
    !isRestoring &&
    !isCloudBusy &&
    (restoreMode === 'merge' || replaceConfirmText.trim().toUpperCase() === 'RESTORE');

  const handleExecuteRestore = async () => {
    if (!parsedImport || !canExecuteRestore) return;
    setNotice(null);
    setIsRestoring(true);
    setRestoreProgress('Saving automatic safety restore point...');

    try {
      handleSaveSnapshot(
        `Auto before ${restoreMode === 'replace' ? 'Replace' : 'Merge'} Restore`,
        'before_restore'
      );
      const res = await onRestoreBackup(parsedImport.payload, {
        mode: restoreMode,
        modules: restoreModules,
        onProgress: setRestoreProgress,
      });
      setNotice({
        kind: 'success',
        text: `Restore complete: ${res.transactionsAdded} transactions, ${res.counterSalesRestored} counter sales, ${res.staffRestored} staff, ${res.accountsRestored} accounts, ${res.advancesRestored} expense advances synced.`,
      });
      setParsedImport(null);
      setImportFileName('');
      setReplaceConfirmText('');
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Restore failed.',
      });
    } finally {
      setIsRestoring(false);
      setRestoreProgress('');
    }
  };

  // ---------- Recent Posted Entries (Batch Reverse) ----------
  const todayStr = new Date().toISOString().split('T')[0];

  const candidatePostedEntries = useMemo(() => {
    const nowMs = Date.now();
    const q = revSearch.trim().toLowerCase().replace(/,/g, '');

    return transactions
      .filter((t) => {
        if (!t || t.status !== 'posted') return false;
        if (revRegister !== 'all' && t.register !== revRegister) return false;

        if (reverseScope === 'today') {
          if (t.date !== todayStr) return false;
        } else if (reverseScope === 'last_1h') {
          const ms = getTxCreatedMs(t);
          if (!ms || nowMs - ms > 3600 * 1000) return false;
        } else if (reverseScope === 'last_24h') {
          const ms = getTxCreatedMs(t);
          if (!ms || nowMs - ms > 24 * 3600 * 1000) return false;
        } else if (reverseScope === 'custom_date') {
          if (revDateFrom && t.date < revDateFrom) return false;
          if (revDateTo && t.date > revDateTo) return false;
        }

        if (q) {
          const staffPart = isDamageChargesReceived(t) ? '' : t.staffName || '';
          const hay = `${t.date} ${t.description} ${t.category} ${t.subCategory || ''} ${staffPart} ${t.amount}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort(
        (a, b) =>
          b.date.localeCompare(a.date) || (b.timestamp || '').localeCompare(a.timestamp || '')
      );
  }, [transactions, reverseScope, revDateFrom, revDateTo, revRegister, revSearch, todayStr]);

  const selectedValidIds = useMemo(
    () => candidatePostedEntries.filter((t) => selectedReverseIds.has(t.id)).map((t) => t.id),
    [candidatePostedEntries, selectedReverseIds]
  );

  const selectedTotalAmount = useMemo(() => {
    const idSet = new Set(selectedValidIds);
    return candidatePostedEntries
      .filter((t) => idSet.has(t.id))
      .reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
  }, [candidatePostedEntries, selectedValidIds]);

  const toggleReverseId = (id: string) => {
    setConfirmReverseStep(false);
    setSelectedReverseIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSelectAllVisible = () => {
    setConfirmReverseStep(false);
    setSelectedReverseIds(new Set(candidatePostedEntries.map((t) => t.id)));
  };

  const handleClearSelection = () => {
    setConfirmReverseStep(false);
    setSelectedReverseIds(new Set());
  };

  const handleConfirmBatchReverse = async () => {
    if (selectedValidIds.length === 0 || isReversing || isCloudBusy) return;
    setNotice(null);
    setIsReversing(true);
    try {
      handleSaveSnapshot(
        `Auto before reversing ${selectedValidIds.length} entries`,
        'before_reverse'
      );
      const count = await onBatchReverseTransactions(
        selectedValidIds,
        `Batch reversed (${reverseScope.replace('_', ' ')})`
      );
      setSelectedReverseIds(new Set());
      setConfirmReverseStep(false);
      setNotice({
        kind: 'success',
        text: `Reversed ${count} entries safely and saved an automatic local safety restore point before making the change.`,
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Batch reverse failed.',
      });
    } finally {
      setIsReversing(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="bg-white rounded-2xl p-5 border border-slate-200 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-slate-900 text-emerald-400 flex items-center justify-center shrink-0">
            <HardDriveDownload className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-slate-900">
              Backup, Restore &amp; Batch Reverse
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Export or import full multi-sheet Excel / JSON backups, manage local safety restore points, and reverse recent entries in one step.
            </p>
            {lastBackup && (
              <div className="text-[11px] text-slate-500 mt-1 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-emerald-600" />
                <span>
                  Last backup: {new Date(lastBackup.createdAt).toLocaleString()} ({lastBackup.format.toUpperCase()}, {lastBackup.totalRecords} records)
                </span>
              </div>
            )}
          </div>
        </div>

        <div className="grid grid-cols-3 sm:grid-cols-5 gap-2.5 text-center">
          {[
            { label: 'Transactions', value: currentPayload.summary.transactions },
            { label: 'Counter Sales', value: currentPayload.summary.counterSales },
            { label: 'Staff', value: currentPayload.summary.staffMembers },
            { label: 'Accounts', value: currentPayload.summary.chartAccounts },
            { label: 'Advances', value: currentPayload.summary.staffExpenseAdvances },
          ].map((stat) => (
            <div key={stat.label} className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
              <div className="text-base font-bold font-mono tabular-nums text-slate-900">
                {stat.value}
              </div>
              <div className="text-[10px] font-medium text-slate-500">{stat.label}</div>
            </div>
          ))}
        </div>
      </div>

      {notice && (
        <div
          className={`rounded-2xl border px-4 py-3 text-xs sm:text-sm flex items-start justify-between gap-3 ${
            notice.kind === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {notice.kind === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            )}
            <span className="font-medium">{notice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-slate-400 hover:text-slate-700 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Card 1: Export & Quick Snapshot */}
      <div className="bg-white rounded-2xl p-5 border border-slate-200 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900">1. Export Full Backup</h3>
            <p className="text-xs text-slate-500">
              Both Excel (.xlsx) and JSON (.json) exports include all 5 modules and can be imported right back below.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={handleExportExcel}
            className="flex items-center justify-between gap-3 p-4 rounded-xl border border-slate-200 bg-slate-50 hover:bg-emerald-50 hover:border-emerald-300 transition text-left"
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                <FileSpreadsheet className="w-5 h-5" />
              </div>
              <div>
                <div className="text-sm font-bold text-slate-900">Export Full Backup (Excel .xlsx)</div>
                <div className="text-[11px] text-slate-500">
                  6-sheet workbook: Summary, Transactions, Counter Sales, Staff, Accounts, Advances
                </div>
              </div>
            </div>
            <Download className="w-4 h-4 text-slate-500 shrink-0" />
          </button>

          <button
            type="button"
            onClick={handleExportJson}
            className="flex items-center justify-between gap-3 p-4 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 hover:border-slate-300 transition text-left"
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
                <FileJson className="w-5 h-5" />
              </div>
              <div>
                <div className="text-sm font-bold text-slate-900">Export Full Backup (JSON .json)</div>
                <div className="text-[11px] text-slate-500">
                  Exact lossless snapshot file for archiving or moving between devices
                </div>
              </div>
            </div>
            <Download className="w-4 h-4 text-slate-500 shrink-0" />
          </button>
        </div>

        <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <input
            type="text"
            placeholder="Optional label (e.g. Before monthly close)..."
            value={snapshotLabel}
            onChange={(e) => setSnapshotLabel(e.target.value)}
            className="flex-1 px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs focus:outline-none focus:border-emerald-500"
          />
          <button
            type="button"
            onClick={() => handleSaveSnapshot()}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition whitespace-nowrap"
          >
            <Save className="w-3.5 h-3.5" /> Save Quick Restore Point
          </button>
        </div>
      </div>

      {/* Card 2: Import / Restore from Excel or JSON */}
      <div className="bg-white rounded-2xl p-5 border border-slate-200 space-y-4">
        <div>
          <h3 className="text-sm font-bold text-slate-900">2. Import / Restore Backup from Excel or JSON</h3>
          <p className="text-xs text-slate-500">
            Upload a previously exported CashLedger Excel (.xlsx / .xls / .csv) or JSON (.json) backup to preview and restore records.
          </p>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            const file = e.dataTransfer.files?.[0];
            if (file) void processBackupFile(file);
          }}
          className={`rounded-2xl border-2 border-dashed p-5 text-center transition ${
            isDragging ? 'border-emerald-500 bg-emerald-50/70' : 'border-slate-300 bg-slate-50'
          }`}
        >
          <input
            ref={excelInputRef}
            type="file"
            accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv"
            onChange={(e) => void handleFileInput(e)}
            className="sr-only"
          />
          <input
            ref={jsonInputRef}
            type="file"
            accept=".json,application/json"
            onChange={(e) => void handleFileInput(e)}
            className="sr-only"
          />
          <Upload className="w-7 h-7 mx-auto text-slate-500 mb-2" />
          <div className="text-sm font-bold text-slate-900 mb-1">
            Drop your backup file here or use an upload button
          </div>
          <div className="text-xs text-slate-500 mb-4">
            A safety restore point is saved automatically in this browser before any restore runs.
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              disabled={isParsing || isRestoring}
              onClick={() => excelInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs sm:text-sm font-semibold transition"
            >
              {isParsing ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileSpreadsheet className="w-4 h-4" />}
              <span>Upload Excel Backup (.xlsx)</span>
            </button>
            <button
              type="button"
              disabled={isParsing || isRestoring}
              onClick={() => jsonInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs sm:text-sm font-semibold transition"
            >
              <FileJson className="w-4 h-4" />
              <span>Upload JSON Backup (.json)</span>
            </button>
          </div>

          {importFileName && (
            <div className="mt-3 text-xs font-mono text-slate-600">
              Loaded: {importFileName}
            </div>
          )}
        </div>

        {parsedImport && diffReport && (
          <div className="border border-slate-200 rounded-xl p-4 space-y-4 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-sm font-bold text-slate-900">
                  Restore Preview ({parsedImport.format.toUpperCase()})
                </div>
                {parsedImport.detectedSheets.length > 0 && (
                  <div className="text-[11px] text-slate-500">
                    Sheets detected: {parsedImport.detectedSheets.join(', ')}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setParsedImport(null);
                  setImportFileName('');
                  setReplaceConfirmText('');
                }}
                className="text-xs font-semibold text-slate-500 hover:text-slate-900"
              >
                Clear Preview
              </button>
            </div>

            {parsedImport.warnings.length > 0 && (
              <div className="bg-amber-50 border border-amber-200 rounded-lg p-2.5 text-xs text-amber-800 space-y-0.5">
                {parsedImport.warnings.map((w, idx) => (
                  <div key={idx}>{w}</div>
                ))}
              </div>
            )}

            <div className="overflow-x-auto border border-slate-100 rounded-lg">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 uppercase text-[11px] border-b border-slate-100">
                  <tr>
                    <th className="py-2 px-3">Restore</th>
                    <th className="py-2 px-3">Module</th>
                    <th className="py-2 px-3 text-right">In File</th>
                    <th className="py-2 px-3 text-right">New</th>
                    <th className="py-2 px-3 text-right">Already Exists</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(
                    [
                      { key: 'transactions', label: 'Transactions' },
                      { key: 'counterSales', label: 'Counter Sales' },
                      { key: 'staffMembers', label: 'Staff Directory' },
                      { key: 'chartAccounts', label: 'Chart of Accounts' },
                      { key: 'staffExpenseAdvances', label: 'Expense Advances' },
                    ] as Array<{ key: keyof BackupModuleSelection; label: string }>
                  ).map((mod) => {
                    const stats = diffReport[mod.key];
                    return (
                      <tr key={mod.key} className="hover:bg-slate-50">
                        <td className="py-2 px-3">
                          <input
                            type="checkbox"
                            disabled={stats.incoming === 0}
                            checked={restoreModules[mod.key]}
                            onChange={(e) =>
                              setRestoreModules((prev) => ({ ...prev, [mod.key]: e.target.checked }))
                            }
                            className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                          />
                        </td>
                        <td className="py-2 px-3 font-semibold text-slate-800">{mod.label}</td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">{stats.incoming}</td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-emerald-700 font-semibold">
                          {stats.newCount}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-500">
                          {stats.existingCount}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <label
                className={`p-3 rounded-xl border cursor-pointer flex items-start gap-2.5 ${
                  restoreMode === 'merge'
                    ? 'border-emerald-500 bg-emerald-50/60'
                    : 'border-slate-200 bg-slate-50'
                }`}
              >
                <input
                  type="radio"
                  name="restoreMode"
                  checked={restoreMode === 'merge'}
                  onChange={() => {
                    setRestoreMode('merge');
                    setReplaceConfirmText('');
                  }}
                  className="mt-0.5 text-emerald-600"
                />
                <div>
                  <div className="font-bold text-slate-900">Merge (Safe — Recommended)</div>
                  <div className="text-slate-600 mt-0.5">
                    Adds only missing records and keeps your existing database entries untouched.
                  </div>
                </div>
              </label>

              <label
                className={`p-3 rounded-xl border cursor-pointer flex items-start gap-2.5 ${
                  restoreMode === 'replace'
                    ? 'border-rose-500 bg-rose-50/60'
                    : 'border-slate-200 bg-slate-50'
                }`}
              >
                <input
                  type="radio"
                  name="restoreMode"
                  checked={restoreMode === 'replace'}
                  onChange={() => setRestoreMode('replace')}
                  className="mt-0.5 text-rose-600"
                />
                <div>
                  <div className="font-bold text-rose-900">Replace Selected Modules</div>
                  <div className="text-rose-700 mt-0.5">
                    Clears the checked modules first, then restores everything from this backup file.
                  </div>
                </div>
              </label>
            </div>

            {restoreMode === 'replace' && (
              <div className="flex flex-col sm:flex-row sm:items-center gap-2 bg-rose-50 border border-rose-200 rounded-xl p-3 text-xs">
                <span className="font-semibold text-rose-900">
                  Type <span className="font-mono font-bold">RESTORE</span> to confirm replacing checked modules:
                </span>
                <input
                  type="text"
                  value={replaceConfirmText}
                  onChange={(e) => setReplaceConfirmText(e.target.value)}
                  placeholder="RESTORE"
                  className="px-3 py-1.5 rounded-lg border border-rose-300 bg-white font-mono text-xs w-full sm:w-40 focus:outline-none focus:border-rose-500"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
              <div className="text-xs text-slate-500">
                {restoreProgress || 'Ready to restore selected modules.'}
              </div>
              <button
                type="button"
                disabled={!canExecuteRestore}
                onClick={() => void handleExecuteRestore()}
                className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-white text-xs sm:text-sm font-semibold disabled:opacity-50 transition ${
                  restoreMode === 'replace'
                    ? 'bg-rose-600 hover:bg-rose-500'
                    : 'bg-emerald-600 hover:bg-emerald-500'
                }`}
              >
                {isRestoring && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>
                  {isRestoring
                    ? 'Restoring...'
                    : restoreMode === 'replace'
                      ? 'Confirm Replace Restore'
                      : 'Restore Missing Records'}
                </span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Card 3: Batch Reverse Recent Entries */}
      <div className="bg-white rounded-2xl p-5 border border-slate-200 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              3. Reverse Recent Entries (Batch Undo)
            </h3>
            <p className="text-xs text-slate-500">
              Select entries you made today or recently and reverse them together. Reversed entries are excluded from balances, kept in audit history, and backed up automatically before reversing.
            </p>
          </div>
        </div>

        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'last_1h', label: 'Last 1 Hour' },
                { id: 'today', label: 'Today' },
                { id: 'last_24h', label: 'Last 24 Hours' },
                { id: 'all_posted', label: 'All Posted' },
                { id: 'custom_date', label: 'Custom Dates' },
              ] as Array<{ id: ReverseScopePreset; label: string }>
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setReverseScope(p.id);
                  setConfirmReverseStep(false);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition ${
                  reverseScope === p.id
                    ? 'bg-slate-900 border-slate-900 text-white'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {reverseScope === 'custom_date' && (
              <>
                <input
                  type="date"
                  value={revDateFrom}
                  onChange={(e) => setRevDateFrom(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs font-mono"
                />
                <span className="text-xs text-slate-400">to</span>
                <input
                  type="date"
                  value={revDateTo}
                  onChange={(e) => setRevDateTo(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs font-mono"
                />
              </>
            )}

            <select
              value={revRegister}
              onChange={(e) => setRevRegister(e.target.value as 'all' | Transaction['register'])}
              className="px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs font-medium text-slate-700"
            >
              <option value="all">All Registers</option>
              <option value="ticket_counter">Ticket Counter</option>
              <option value="supermarket">Supermarket</option>
              <option value="bank_payment">Bank Payment</option>
              <option value="general">Owner / General</option>
            </select>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
              <input
                type="text"
                placeholder="Filter entries..."
                value={revSearch}
                onChange={(e) => setRevSearch(e.target.value)}
                className="pl-8 pr-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs w-44 focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={candidatePostedEntries.length === 0}
              onClick={handleSelectAllVisible}
              className="px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 font-semibold text-slate-700 disabled:opacity-50"
            >
              Select All ({candidatePostedEntries.length})
            </button>
            {selectedValidIds.length > 0 && (
              <button
                type="button"
                onClick={handleClearSelection}
                className="px-2.5 py-1.5 rounded-lg text-slate-500 hover:bg-slate-100 font-medium"
              >
                Clear
              </button>
            )}
            <span className="text-slate-500 tabular-nums">
              Selected: <span className="font-bold text-slate-900">{selectedValidIds.length}</span>{' '}
              (AED {fmt(selectedTotalAmount)})
            </span>
          </div>

          <div className="flex items-center gap-2">
            {confirmReverseStep ? (
              <>
                <button
                  type="button"
                  disabled={isReversing || isCloudBusy}
                  onClick={() => void handleConfirmBatchReverse()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-semibold disabled:opacity-50"
                >
                  {isReversing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Confirm Reverse {selectedValidIds.length} Entries
                </button>
                <button
                  type="button"
                  disabled={isReversing}
                  onClick={() => setConfirmReverseStep(false)}
                  className="px-3 py-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 font-medium"
                >
                  Cancel
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={selectedValidIds.length === 0 || isReversing || isCloudBusy}
                onClick={() => setConfirmReverseStep(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-40 text-white font-semibold transition"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reverse Selected ({selectedValidIds.length})
              </button>
            )}
          </div>
        </div>

        <div className="overflow-x-auto max-h-80 border border-slate-200 rounded-xl">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 uppercase text-[11px] sticky top-0 border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-3 w-10">Sel</th>
                <th className="py-2.5 px-3">Date</th>
                <th className="py-2.5 px-3">Register</th>
                <th className="py-2.5 px-3">Category</th>
                <th className="py-2.5 px-3">Description</th>
                <th className="py-2.5 px-4 text-right">Amount (AED)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {candidatePostedEntries.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-400">
                    No posted entries match this time filter. Try &ldquo;Last 24 Hours&rdquo;, &ldquo;Custom Dates&rdquo;, or &ldquo;All Posted&rdquo;.
                  </td>
                </tr>
              ) : (
                candidatePostedEntries.map((t) => {
                  const checked = selectedReverseIds.has(t.id);
                  return (
                    <tr
                      key={t.id}
                      onClick={() => toggleReverseId(t.id)}
                      className={`cursor-pointer transition ${
                        checked ? 'bg-amber-50' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="py-2.5 px-3">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {}}
                          className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                        />
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">
                        {t.date}
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                        {fmtRegister(t.register)}
                      </td>
                      <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                        {t.category}
                        {t.subCategory && (
                          <span className="text-slate-400"> · {t.subCategory}</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 font-medium text-slate-900 max-w-xs truncate" title={t.description}>
                        {t.description}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums text-slate-900 whitespace-nowrap">
                        {fmt(Number(t.amount) || 0)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Card 4: Local Browser Safety Snapshots */}
      <div className="bg-white rounded-2xl p-5 border border-slate-200 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Archive className="w-4 h-4 text-slate-600" />
            <h3 className="text-sm font-bold text-slate-900">
              4. Saved Local Safety Restore Points ({snapshots.length})
            </h3>
          </div>
          <span className="text-[11px] text-slate-500">
            Stored in this browser (up to 8 snapshots)
          </span>
        </div>

        {snapshots.length === 0 ? (
          <div className="border border-dashed border-slate-200 rounded-xl p-6 text-center text-xs text-slate-400">
            No local restore points yet. Save one above or perform a batch reverse / restore (auto-created).
          </div>
        ) : (
          <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
            {snapshots.map((snap) => (
              <div
                key={snap.id}
                className="p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 hover:bg-slate-50 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-bold text-slate-900 truncate">{snap.label}</div>
                  <div className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                    {new Date(snap.createdAt).toLocaleString()} · {snap.summary.transactions} tx · {snap.summary.counterSales} counters · {snap.summary.staffMembers} staff
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => exportBackupToExcel(snap.payload)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 font-semibold text-slate-700"
                  >
                    Excel
                  </button>
                  <button
                    type="button"
                    onClick={() => triggerJsonBackupDownload(snap.payload)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 font-semibold text-slate-700"
                  >
                    JSON
                  </button>
                  <button
                    type="button"
                    onClick={() => handleLoadSnapshotIntoRestore(snap)}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold"
                  >
                    Restore
                  </button>
                  <button
                    type="button"
                    onClick={() => setSnapshots(deleteLocalSnapshot(snap.id))}
                    aria-label="Delete snapshot"
                    className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
