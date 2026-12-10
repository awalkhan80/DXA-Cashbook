import React, { useEffect, useState } from 'react';
import { CloudUpload, Loader2, WifiOff } from 'lucide-react';

interface OfflineIndicatorProps {
  isOnline?: boolean;
  pendingSyncCount?: number;
  isSyncing?: boolean;
  onSyncNow?: () => void;
}

export const OfflineIndicator: React.FC<OfflineIndicatorProps> = ({
  isOnline: externalOnline,
  pendingSyncCount = 0,
  isSyncing = false,
  onSyncNow,
}) => {
  const [internalOnline, setInternalOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setInternalOnline(true);
    const handleOffline = () => setInternalOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const isOnline = externalOnline !== undefined ? externalOnline : internalOnline;

  if (isOnline && pendingSyncCount === 0) return null;

  if (!isOnline) {
    return (
      <div className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white shadow-lg border border-amber-400/50">
        <WifiOff className="w-3.5 h-3.5 shrink-0" />
        <span>
          {pendingSyncCount > 0
            ? `Offline Mode — ${pendingSyncCount} Pending Record${pendingSyncCount === 1 ? '' : 's'} Queued Safely`
            : 'Offline Mode — Changes queue locally and auto-sync when online'}
        </span>
      </div>
    );
  }

  return (
    <div className="fixed bottom-4 left-4 z-50 flex items-center gap-2.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white shadow-lg border border-slate-700">
      {isSyncing ? (
        <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400 shrink-0" />
      ) : (
        <CloudUpload className="w-3.5 h-3.5 text-amber-400 shrink-0" />
      )}
      <span>
        {isSyncing
          ? `Synchronizing ${pendingSyncCount} pending record${pendingSyncCount === 1 ? '' : 's'}...`
          : `${pendingSyncCount} pending record${pendingSyncCount === 1 ? '' : 's'} waiting to sync`}
      </span>
      {!isSyncing && onSyncNow && (
        <button
          type="button"
          onClick={onSyncNow}
          className="ml-1 px-2 py-0.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px] transition"
        >
          Sync Now
        </button>
      )}
    </div>
  );
};
