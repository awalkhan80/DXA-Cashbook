import React, { useRef, useState } from 'react';
import { Transaction } from '../types/accounting';
import { parseExcelFile, detectDuplicate } from '../utils/accountingEngine';
import { parseBackupFromExcelArrayBuffer } from '../utils/backupRestore';
import { createClientRequestId } from '../services/firestoreLedger';
import {
  FileSpreadsheet,
  Upload,
  AlertTriangle,
  CheckCircle2,
  Download,
  Loader2,
  RefreshCw,
  HardDriveDownload,
  X,
} from 'lucide-react';

interface ExcelImportExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImportTransactions: (txs: Partial<Transaction>[], batchRequestId: string) => Promise<void>;
  onExportExcel: () => void;
  onOpenBackupRestore?: () => void;
  existingTransactions: Transaction[];
}

export const ExcelImportExportModal: React.FC<ExcelImportExportModalProps> = ({
  isOpen,
  onClose,
  onImportTransactions,
  onExportExcel,
  onOpenBackupRestore,
  existingTransactions,
}) => {
  const [parsedData, setParsedData] = useState<Partial<Transaction>[]>([]);
  const [sheetNames, setSheetNames] = useState<string[]>([]);
  const [fileName, setFileName] = useState('');
  const [duplicateCount, setDuplicateCount] = useState(0);
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [isImported, setIsImported] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [parseError, setParseError] = useState('');
  const [saveError, setSaveError] = useState<string | null>(null);
  const batchRequestIdRef = useRef<string>(createClientRequestId('xls'));
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!isOpen) return null;

  const processFile = async (file: File) => {
    setFileName(file.name);
    setParseError('');
    setSaveError(null);
    setParsedData([]);
    setDuplicateCount(0);
    setIsImported(false);
    setIsParsing(true);

    try {
      let transactions: Partial<Transaction>[] = [];
      let detectedSheets: string[] = [];

      // Try structured CashLedger Backup Excel parser first so exported backup sheets round-trip cleanly
      try {
        const buffer = await file.arrayBuffer();
        const backupParsed = parseBackupFromExcelArrayBuffer(buffer);
        const hasBackupSheet = backupParsed.detectedSheets.some((s) =>
          ['transactions', 'summary', 'all transactions'].includes(s.trim().toLowerCase())
        );
        if (hasBackupSheet && backupParsed.payload.data.transactions.length > 0) {
          transactions = backupParsed.payload.data.transactions;
          detectedSheets = backupParsed.detectedSheets;
        }
      } catch {
        // Fall through to general Excel accounting workbook parser
      }

      if (transactions.length === 0) {
        const general = await parseExcelFile(file);
        transactions = general.transactions;
        detectedSheets = general.sheetNames;
      }

      setSheetNames(detectedSheets);

      if (transactions.length === 0) {
        setParseError(
          `No transactions were detected in "${file.name}". Check that the sheet has Date and Amount/Receipt/Expense columns, or use Full Backup & Restore for multi-module backups.`
        );
        return;
      }

      let dupes = 0;
      const marked = transactions.map((t) => {
        const isDup = detectDuplicate(t, existingTransactions);
        if (isDup) dupes++;
        return { ...t, isDuplicate: isDup };
      });

      batchRequestIdRef.current = createClientRequestId('xls');
      setParsedData(marked);
      setDuplicateCount(dupes);
      setSkipDuplicates(true);
    } catch (err) {
      console.error('Error parsing Excel:', err);
      setParseError(
        err instanceof Error
          ? err.message
          : 'Failed to parse Excel file. Please upload a valid .xlsx, .xls, or .csv workbook.'
      );
    } finally {
      setIsParsing(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await processFile(file);
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    await processFile(file);
  };

  const openFilePicker = () => {
    fileInputRef.current?.click();
  };

  const rowsToImport = skipDuplicates ? parsedData.filter((t) => !t.isDuplicate) : parsedData;

  const handleConfirmImport = async () => {
    if (rowsToImport.length === 0) return;
    setIsSaving(true);
    setSaveError(null);
    try {
      await onImportTransactions(rowsToImport, batchRequestIdRef.current);
      batchRequestIdRef.current = createClientRequestId('xls');
      setIsImported(true);
      setTimeout(() => {
        onClose();
      }, 1000);
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : 'Failed to save imported entries to Cloud Database.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white rounded-t-2xl sm:rounded-2xl max-w-2xl w-full max-h-[90dvh] overflow-y-auto p-5 sm:p-6 shadow-2xl border border-slate-200">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-base sm:text-lg font-bold text-slate-900 flex items-center">
            <FileSpreadsheet className="w-5 h-5 mr-2 text-emerald-600 shrink-0" />
            <span>Excel Import &amp; Export Manager</span>
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-4 text-sm">
          {/* Upload Section with explicit visible buttons + drag & drop */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => void handleDrop(e)}
            className={`rounded-2xl border-2 border-dashed p-5 sm:p-6 text-center transition ${
              isDragging
                ? 'border-emerald-500 bg-emerald-50/70'
                : 'border-slate-300 bg-slate-50'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv"
              onChange={(e) => void handleFileChange(e)}
              className="sr-only"
            />
            <Upload className="w-8 h-8 mx-auto text-slate-500 mb-2" />
            <h4 className="font-bold text-slate-900 mb-1">
              Upload Excel Accounting Workbook
            </h4>
            <p className="text-xs text-slate-500 mb-4">
              Drop a file here or click below to upload <span className="font-semibold text-slate-700">.xlsx</span>,{' '}
              <span className="font-semibold text-slate-700">.xls</span>, or{' '}
              <span className="font-semibold text-slate-700">.csv</span> files (including CashLedger Backup Excel workbooks).
            </p>

            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                disabled={isParsing || isSaving}
                onClick={openFilePicker}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white font-semibold text-xs sm:text-sm cursor-pointer transition shadow-sm"
              >
                {isParsing ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Upload className="w-4 h-4" />
                )}
                <span>{isParsing ? 'Reading Excel File...' : 'Upload Excel File'}</span>
              </button>

              {onOpenBackupRestore && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenBackupRestore();
                  }}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 font-semibold text-xs sm:text-sm transition"
                >
                  <HardDriveDownload className="w-4 h-4 text-emerald-600" />
                  <span>Full Backup Import / Export</span>
                </button>
              )}
            </div>

            {fileName && (
              <div className="mt-3 text-xs font-mono text-slate-600 break-all">
                Selected file: {fileName}
              </div>
            )}
          </div>

          {parseError && (
            <div className="bg-rose-50 border border-rose-200 rounded-xl p-3 text-xs font-semibold text-rose-700 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{parseError}</span>
            </div>
          )}

          {saveError && (
            <div className="bg-rose-50 border border-rose-300 rounded-xl p-3 text-xs text-rose-800 space-y-2">
              <div className="font-bold">{saveError}</div>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => void handleConfirmImport()}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-600 text-white font-bold"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Retry Import (No Duplicates)
              </button>
            </div>
          )}

          {parsedData.length > 0 && (
            <div className="space-y-3">
              <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-emerald-900">
                <div>
                  <span className="font-bold">Parsed {parsedData.length} transactions</span> across sheets:{' '}
                  {sheetNames.join(', ')}.
                  {duplicateCount > 0 && (
                    <div className="text-amber-700 font-semibold mt-1 flex items-center">
                      <AlertTriangle className="w-3.5 h-3.5 mr-1 shrink-0" />
                      {duplicateCount} potential duplicate(s) detected.
                    </div>
                  )}
                </div>
                {duplicateCount > 0 && (
                  <label className="inline-flex items-center gap-1.5 font-semibold text-amber-900 bg-amber-100 border border-amber-300 px-3 py-1.5 rounded-lg cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={skipDuplicates}
                      onChange={(e) => setSkipDuplicates(e.target.checked)}
                      className="rounded border-amber-400 text-amber-600"
                    />
                    <span>Skip {duplicateCount} Duplicates</span>
                  </label>
                )}
              </div>

              <div className="max-h-60 overflow-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-500 uppercase text-[11px] sticky top-0 border-b border-slate-200">
                    <tr>
                      <th className="p-2.5">Date</th>
                      <th className="p-2.5">Register</th>
                      <th className="p-2.5">Description</th>
                      <th className="p-2.5 text-right">Amount</th>
                      <th className="p-2.5 text-center">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {parsedData.map((t, idx) => (
                      <tr key={idx} className={t.isDuplicate ? 'bg-amber-50/60' : 'hover:bg-slate-50'}>
                        <td className="p-2.5 font-mono whitespace-nowrap">{t.date}</td>
                        <td className="p-2.5 capitalize whitespace-nowrap">{t.register?.replace('_', ' ')}</td>
                        <td className="p-2.5 font-medium text-slate-800">{t.description}</td>
                        <td className="p-2.5 text-right font-mono font-semibold tabular-nums whitespace-nowrap">
                          AED {(Number(t.amount) || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </td>
                        <td className="p-2.5 text-center font-semibold">
                          {t.isDuplicate ? (
                            <span className="text-amber-700">Duplicate</span>
                          ) : (
                            <span className="text-emerald-700">New</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {isImported && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-center text-emerald-700 font-bold text-xs flex items-center justify-center">
              <CheckCircle2 className="w-4 h-4 mr-1.5" /> Saved! Transactions imported to shared Cloud Database.
            </div>
          )}

          <div className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2">
            <button
              type="button"
              onClick={onExportExcel}
              className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-medium text-xs flex items-center justify-center transition"
            >
              <Download className="w-4 h-4 mr-1.5" /> Export All to Excel
            </button>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                disabled={isSaving}
                className="px-4 py-2.5 rounded-xl bg-slate-100 text-slate-700 font-medium text-xs hover:bg-slate-200 disabled:opacity-50"
              >
                Cancel
              </button>
              {parsedData.length > 0 && !isImported && (
                <button
                  type="button"
                  onClick={() => void handleConfirmImport()}
                  disabled={rowsToImport.length === 0 || isSaving}
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-emerald-600 disabled:opacity-50 text-white font-semibold text-xs hover:bg-emerald-500 shadow-sm transition"
                >
                  {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {isSaving ? 'Saving...' : `Confirm Import (${rowsToImport.length} items)`}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
