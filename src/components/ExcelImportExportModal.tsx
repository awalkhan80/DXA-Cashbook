import React, { useRef, useState } from 'react';
import { Transaction } from '../types/accounting';
import { parseExcelFile, detectDuplicate } from '../utils/accountingEngine';
import { createClientRequestId } from '../services/firestoreLedger';
import { FileSpreadsheet, Upload, AlertTriangle, CheckCircle2, Download, Loader2, RefreshCw } from 'lucide-react';

interface ExcelImportExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImportTransactions: (txs: Partial<Transaction>[], batchRequestId: string) => Promise<void>;
  onExportExcel: () => void;
  existingTransactions: Transaction[];
}

export const ExcelImportExportModal: React.FC<ExcelImportExportModalProps> = ({
  isOpen,
  onClose,
  onImportTransactions,
  onExportExcel,
  existingTransactions
}) => {
  const [parsedData, setParsedData] = useState<Partial<Transaction>[]>([]);
  const [sheetNames, setSheetNames] = useState<string[]>([]);
  const [fileName, setFileName] = useState('');
  const [duplicateCount, setDuplicateCount] = useState(0);
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [isImported, setIsImported] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [parseError, setParseError] = useState('');
  const [saveError, setSaveError] = useState<string | null>(null);
  const batchRequestIdRef = useRef<string>(createClientRequestId('xls'));

  if (!isOpen) return null;

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setParseError('');
    setSaveError(null);

    try {
      const { transactions, sheetNames } = await parseExcelFile(file);
      setSheetNames(sheetNames);

      let dupes = 0;
      const marked = transactions.map(t => {
        const isDup = detectDuplicate(t, existingTransactions);
        if (isDup) dupes++;
        return { ...t, isDuplicate: isDup };
      });

      batchRequestIdRef.current = createClientRequestId('xls');
      setParsedData(marked);
      setDuplicateCount(dupes);
      setSkipDuplicates(true);
      setIsImported(false);
    } catch (err) {
      console.error('Error parsing Excel:', err);
      setParseError('Failed to parse Excel file. Please ensure a valid .xlsx or .xls workbook format.');
    }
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
      <div className="bg-white rounded-t-2xl sm:rounded-2xl max-w-2xl w-full max-h-[90dvh] overflow-y-auto p-5 sm:p-6 shadow-2xl border border-slate-200 animate-in fade-in zoom-in duration-200">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-base sm:text-lg font-bold text-slate-900 flex items-center">
            <FileSpreadsheet className="w-5 h-5 mr-2 text-emerald-600 shrink-0" /> Excel Import &amp; Export Manager
          </h3>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600 text-lg font-bold px-2">&times;</button>
        </div>

        <div className="space-y-5 text-sm">
          {/* Upload Section */}
          <div className="bg-slate-50 border-2 border-dashed border-slate-200 rounded-2xl p-5 sm:p-6 text-center">
            <Upload className="w-8 h-8 mx-auto text-slate-400 mb-2" />
            <h4 className="font-semibold text-slate-800 mb-1">Upload Excel Accounting Workbook</h4>
            <p className="text-xs text-slate-500 mb-4">Supports .xlsx files with monthly tabs, ticket counter &amp; supermarket registers</p>

            <label className="inline-flex items-center px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-xs cursor-pointer transition shadow-sm">
              <span>Choose Excel File</span>
              <input type="file" accept=".xlsx, .xls" onChange={handleFileUpload} className="hidden" />
            </label>
            {fileName && <div className="mt-2 text-xs font-mono text-slate-600 break-all">Selected: {fileName}</div>}
          </div>

          {parseError && (
            <div className="bg-rose-50 border border-rose-200 rounded-xl p-3 text-xs font-semibold text-rose-700">
              {parseError}
            </div>
          )}

          {saveError && (
            <div className="bg-rose-50 border-2 border-rose-300 rounded-xl p-3 text-xs text-rose-800 space-y-2">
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
            <div className="space-y-4">
              <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-emerald-800">
                <div>
                  <span className="font-bold">Successfully Parsed:</span> {parsedData.length} transactions found across sheets: {sheetNames.join(', ')}.
                  {duplicateCount > 0 && (
                    <div className="text-amber-700 font-semibold mt-1 flex items-center">
                      <AlertTriangle className="w-3.5 h-3.5 mr-1 shrink-0" /> Duplicate Entry Alert: {duplicateCount} potential duplicate transactions detected.
                    </div>
                  )}
                </div>
                {duplicateCount > 0 && (
                  <label className="inline-flex items-center gap-1.5 font-semibold text-amber-900 bg-amber-100/80 border border-amber-300 px-3 py-1.5 rounded-lg cursor-pointer shrink-0">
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
                  <thead className="bg-slate-100 text-slate-600 sticky top-0">
                    <tr>
                      <th className="p-2.5">Date</th>
                      <th className="p-2.5">Register</th>
                      <th className="p-2.5">Description</th>
                      <th className="p-2.5 text-right">Amount</th>
                      <th className="p-2.5 text-center">Duplicate?</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {parsedData.map((t, idx) => (
                      <tr key={idx} className={t.isDuplicate ? 'bg-amber-50/60' : ''}>
                        <td className="p-2.5 font-mono whitespace-nowrap">{t.date}</td>
                        <td className="p-2.5 capitalize whitespace-nowrap">{t.register?.replace('_', ' ')}</td>
                        <td className="p-2.5 font-medium">{t.description}</td>
                        <td className="p-2.5 text-right font-semibold whitespace-nowrap">AED {t.amount?.toLocaleString()}</td>
                        <td className="p-2.5 text-center">
                          {t.isDuplicate ? (
                            <span className="text-amber-600 font-bold">Duplicate</span>
                          ) : (
                            <span className="text-emerald-600">New</span>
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
              onClick={onExportExcel}
              className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-medium text-xs flex items-center justify-center transition"
            >
              <Download className="w-4 h-4 mr-1.5" /> Export All to Excel
            </button>

            <div className="flex items-center justify-end space-x-2">
              <button
                onClick={onClose}
                disabled={isSaving}
                className="px-4 py-2.5 rounded-xl bg-slate-100 text-slate-700 font-medium text-xs hover:bg-slate-200 disabled:opacity-50"
              >
                Cancel
              </button>
              {parsedData.length > 0 && !isImported && (
                <button
                  onClick={() => void handleConfirmImport()}
                  disabled={rowsToImport.length === 0 || isSaving}
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-emerald-600 disabled:opacity-50 text-white font-semibold text-xs hover:bg-emerald-500 shadow-sm"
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
