import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Database,
  Loader2,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { LegacyLocalPreview } from '../utils/legacyLocalDetector';
import { LegacyImportResult } from '../services/firestoreLedger';

interface LocalImportModalProps {
  preview: LegacyLocalPreview;
  dbRecordCount: number;
  onConfirmImport: () => Promise<LegacyImportResult>;
  onDismiss: () => void;
}

export const LocalImportModal: React.FC<LocalImportModalProps> = ({
  preview,
  dbRecordCount,
  onConfirmImport,
  onDismiss,
}) => {
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<LegacyImportResult | null>(null);

  const handleImport = async () => {
    setImporting(true);
    setError(null);
    try {
      const res = await onConfirmImport();
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to import local records.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="bg-emerald-950 text-white rounded-2xl p-4 sm:p-5 border border-emerald-700 shadow-lg space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-300 flex items-center justify-center shrink-0">
            <Database className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm sm:text-base font-bold text-white">
              Existing Browser Cashbook Detected ({preview.recordCount} entries)
            </h3>
            <p className="text-xs text-emerald-200 mt-0.5">
              Source: <span className="font-mono">{preview.sourceKey}</span>. Review the totals below and import safely into your shared Firebase Firestore database without duplicates. Your original browser copy stays preserved.
            </p>
          </div>
        </div>
        {!result && (
          <button
            type="button"
            onClick={onDismiss}
            className="self-start text-xs font-semibold text-emerald-300 hover:text-white underline shrink-0"
          >
            Skip For Now
          </button>
        )}
      </div>

      {/* Totals Preview */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
        <div className="bg-emerald-900/60 border border-emerald-700/70 rounded-xl p-3">
          <div className="text-emerald-300 text-[11px]">Records Found</div>
          <div className="text-base font-extrabold text-white mt-0.5">
            {preview.recordCount}
          </div>
          <div className="text-[10px] text-emerald-200">
            TC {preview.ticketCounterCount} &bull; SM {preview.supermarketCount} &bull; Bank {preview.bankPaymentCount}
          </div>
        </div>

        <div className="bg-emerald-900/60 border border-emerald-700/70 rounded-xl p-3">
          <div className="text-emerald-300 text-[11px]">Total Cash Receipts</div>
          <div className="text-base font-extrabold text-white mt-0.5">
            AED {preview.totalReceiptsAed.toLocaleString(undefined, { minimumFractionDigits: 2 })}
          </div>
        </div>

        <div className="bg-emerald-900/60 border border-emerald-700/70 rounded-xl p-3">
          <div className="text-emerald-300 text-[11px]">Total Cash Outflows</div>
          <div className="text-base font-extrabold text-white mt-0.5">
            AED {preview.totalPaymentsAed.toLocaleString(undefined, { minimumFractionDigits: 2 })}
          </div>
        </div>

        <div className="bg-emerald-900/60 border border-emerald-700/70 rounded-xl p-3">
          <div className="text-emerald-300 text-[11px]">Combined Cash</div>
          <div className="text-base font-extrabold text-emerald-300 mt-0.5">
            AED {preview.combinedCashAed.toLocaleString(undefined, { minimumFractionDigits: 2 })}
          </div>
          <div className="text-[10px] text-emerald-200">
            Cloud DB currently has {dbRecordCount} rows
          </div>
        </div>
      </div>

      {error && (
        <div className="bg-rose-950/70 border border-rose-700 rounded-xl p-3 text-xs text-rose-200 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
          <span>{error}</span>
        </div>
      )}

      {result ? (
        <div className="bg-emerald-900/80 border border-emerald-500/60 rounded-xl p-3.5 text-xs space-y-1.5">
          <div className="font-bold text-emerald-200 flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            Import Verified in Firebase Firestore &mdash; Original Local Copy Preserved
          </div>
          <div className="text-emerald-100">
            Inserted <strong>{result.insertedCount}</strong> new entries, skipped{' '}
            <strong>{result.skippedDuplicateCount}</strong> duplicates. Cloud Database total:{' '}
            <strong>{result.dbTotalCount}</strong> entries &bull; Verified Combined Cash:{' '}
            <strong>
              AED{' '}
              {result.verifiedCombinedCashAed.toLocaleString(undefined, {
                minimumFractionDigits: 2,
              })}
            </strong>
            .
          </div>
          <button
            type="button"
            onClick={onDismiss}
            className="mt-1 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold"
          >
            Done
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[11px] text-emerald-200 flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
            Deduplicates by ID, reference, and signature. Safe if Cloud DB already has entries.
          </div>
          <button
            type="button"
            disabled={importing}
            onClick={handleImport}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-60 text-slate-950 font-bold text-xs sm:text-sm transition"
          >
            {importing ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Upload className="w-4 h-4" />
            )}
            {importing ? 'Importing & Verifying...' : `Import ${preview.recordCount} Records to Cloud DB`}
          </button>
        </div>
      )}
    </div>
  );
};
