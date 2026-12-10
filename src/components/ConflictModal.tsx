import React from 'react';
import { AlertTriangle, RefreshCw, Save, X } from 'lucide-react';
import { Transaction } from '../types/accounting';

export interface ConflictState {
  entryId: string;
  code: 'VERSION_CONFLICT' | 'ENTRY_DELETED';
  attemptedPatch: Partial<Transaction>;
  serverTransaction: Transaction | null;
}

interface ConflictModalProps {
  conflict: ConflictState | null;
  onUseServerVersion: () => void;
  onOverwriteWithMine: () => void;
  onKeepEditing: () => void;
}

export const ConflictModal: React.FC<ConflictModalProps> = ({
  conflict,
  onUseServerVersion,
  onOverwriteWithMine,
  onKeepEditing,
}) => {
  if (!conflict) return null;

  const isDeleted = conflict.code === 'ENTRY_DELETED' || !conflict.serverTransaction;
  const serverTx = conflict.serverTransaction;

  return (
    <div className="fixed inset-0 bg-slate-900/70 backdrop-blur-sm z-[60] flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl max-w-xl w-full p-5 sm:p-6 shadow-2xl border-2 border-amber-300 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">
                {isDeleted
                  ? 'Entry Was Deleted on Another PC'
                  : 'Concurrent Edit Conflict Detected'}
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                {isDeleted
                  ? 'Another authorized PC deleted this entry before your save completed. Nothing was overwritten silently.'
                  : `Another PC (${serverTx?.updatedByDeviceLabel || 'another browser'}) updated this entry while you were editing it.`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onKeepEditing}
            className="p-1 text-slate-400 hover:text-slate-600 rounded-lg"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="p-3 rounded-xl bg-indigo-50/60 border border-indigo-200 space-y-1">
            <div className="text-[10px] font-bold uppercase text-indigo-700">
              Your Attempted Edit
            </div>
            <div className="font-mono font-semibold text-slate-800">
              {conflict.attemptedPatch.date || serverTx?.date || '—'}
            </div>
            <div className="font-bold text-slate-900">
              AED{' '}
              {(
                Number(conflict.attemptedPatch.amount ?? serverTx?.amount ?? 0) || 0
              ).toFixed(2)}
            </div>
            <div className="text-slate-700 break-words">
              {conflict.attemptedPatch.description || serverTx?.description || '—'}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
            <div className="text-[10px] font-bold uppercase text-slate-600">
              Latest Database Version
            </div>
            {serverTx ? (
              <>
                <div className="font-mono font-semibold text-slate-800">
                  {serverTx.date} (v{serverTx.version || 1})
                </div>
                <div className="font-bold text-slate-900">
                  AED {(Number(serverTx.amount) || 0).toFixed(2)}
                </div>
                <div className="text-slate-700 break-words">{serverTx.description}</div>
              </>
            ) : (
              <div className="italic text-rose-700">Deleted in Cloud Database</div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={onKeepEditing}
            className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs"
          >
            Keep My Draft Open
          </button>
          <button
            type="button"
            onClick={onUseServerVersion}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold text-xs"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Accept Latest DB Version
          </button>
          {!isDeleted && (
            <button
              type="button"
              onClick={onOverwriteWithMine}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs"
            >
              <Save className="w-3.5 h-3.5" />
              Save My Changes Over v{serverTx?.version || 1}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
