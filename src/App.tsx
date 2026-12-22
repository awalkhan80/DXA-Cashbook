import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { AlertCircle, CheckCircle2, CloudUpload, Loader2, RefreshCw } from 'lucide-react';
import { auth, onAuthStateChanged } from './firebase';
import {
  Account,
  CounterSaleRecord,
  StaffExpenseAdvanceRecord,
  StaffMember,
  Transaction,
} from './types/accounting';
import { generateJournalEntries, exportToExcel } from './utils/accountingEngine';
import { Navbar, CloudSaveStatus } from './components/Navbar';
import { DashboardView } from './components/DashboardView';
import { CashbookView } from './components/CashbookView';
import { BankCollectionsView } from './components/BankCollectionsView';
import { BankPaymentsView } from './components/BankPaymentsView';
import { VatExpensesView } from './components/VatExpensesView';
import { AdditionalReportsView, ExtraReportId } from './components/AdditionalReportsView';
import { CombinedExpenseReportView } from './components/CombinedExpenseReportView';
import { ComprehensiveReportView } from './components/ComprehensiveReportView';
import { ReconciliationView, ReconciliationApprovalPayload } from './components/ReconciliationView';
import { AuditTestReportView } from './components/AuditTestReportView';
import { BackupRestoreView } from './components/BackupRestoreView';
import { TutorialView } from './components/TutorialView';
import { AddTransactionModal } from './components/AddTransactionModal';
import { MasterExcelSheetView, MasterSheetChangesPayload } from './components/MasterExcelSheetView';
import { PayrollView } from './components/PayrollView';
import { ChartOfAccountsView } from './components/ChartOfAccountsView';
import { CounterSalesView } from './components/CounterSalesView';
import {
  findDuplicateCounterSaleRecord,
  getCounterLabel,
  getRecordCounterKey,
} from './utils/counterSales';
import { ExcelImportExportModal } from './components/ExcelImportExportModal';
import { OfflineIndicator } from './components/OfflineIndicator';
import { DeviceAuthScreen } from './components/DeviceAuthScreen';
import { LocalImportModal } from './components/LocalImportModal';
import { ConflictModal, ConflictState } from './components/ConflictModal';
import { INITIAL_TRANSACTIONS } from './data/initialTransactions';
import { mergeStaffDirectory } from './data/defaultStaff';
import { mergeChartOfAccounts } from './data/defaultAccounts';
import {
  CloudUserInfo,
  ConflictError,
  LegacyImportResult,
  RestoreBackupResult,
  applyReconciliationInFirestore,
  batchCreateTransactionsInFirestore,
  batchReverseTransactionsInFirestore,
  clearRegisterInFirestore,
  createClientRequestId,
  createTransactionInFirestore,
  deleteAccountFromFirestore,
  deleteCounterSaleFromFirestore,
  deleteStaffMemberFromFirestore,
  deleteTransactionInFirestore,
  ensureUserAccountDoc,
  fetchAllUserTransactions,
  formatReadableFirestoreError,
  importLegacyTransactionsToFirestore,
  isConnectivityOrTransientError,
  restoreBackupToFirestore,
  reverseTransactionInFirestore,
  sanitizeFirestoreId,
  saveAccountToFirestore,
  saveCounterSaleToFirestore,
  saveStaffMemberToFirestore,
  signOutFromGoogle,
  subscribeToUserAccounts,
  subscribeToUserCounterSales,
  subscribeToUserStaff,
  subscribeToUserStaffExpenseAdvances,
  subscribeToUserTransactions,
  updateTransactionInFirestore,
} from './services/firestoreLedger';
import type { BackupModuleSelection, BackupPayloadV1 } from './utils/backupRestore';
import {
  PendingSyncOperation,
  applyPendingQueueToTransactions,
  clearVerifiedDeviceCache,
  countPendingAffectedRecords,
  createQueueId,
  enqueuePendingOperation,
  loadLedgerReadCache,
  readOfflineQueue,
  removePendingOperation,
  saveLedgerReadCache,
  saveVerifiedDeviceCache,
  updatePendingOperationError,
} from './services/offlineQueue';
import {
  LegacyLocalPreview,
  detectLegacyLocalCashbook,
  isLegacyImportMarkedDoneLocally,
  markLegacyImportDismissedLocally,
} from './utils/legacyLocalDetector';

const SAVED_FLASH_DURATION_MS = 3500;

export default function App() {
  const [activeTab, setActiveTab] = useState('dashboard');

  // Firebase Auth Readiness Gate
  const [authReady, setAuthReady] = useState(false);
  const [currentUser, setCurrentUser] = useState<CloudUserInfo | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  // Firestore Cloud Ledger state + Persistent Offline Pending Queue
  const [serverTransactions, setServerTransactions] = useState<Transaction[]>(() =>
    loadLedgerReadCache()
  );
  const [firestoreHasPendingWrites, setFirestoreHasPendingWrites] = useState(false);
  const [pendingQueue, setPendingQueue] = useState<PendingSyncOperation[]>(() =>
    readOfflineQueue()
  );
  const [ledgerLoaded, setLedgerLoaded] = useState(false);
  const [legacyImportedInSession, setLegacyImportedInSession] = useState(false);
  const [isMutating, setIsMutating] = useState(false);
  const [isFlushingQueue, setIsFlushingQueue] = useState(false);
  const [savedFlashText, setSavedFlashText] = useState<string | null>(null);
  const [queuedNoticeText, setQueuedNoticeText] = useState<string | null>(null);
  const [saveErrorBanner, setSaveErrorBanner] = useState<string | null>(null);
  const retryFailedMutationRef = useRef<(() => Promise<void>) | null>(null);
  const savedFlashTimerRef = useRef<number | null>(null);
  const queuedNoticeTimerRef = useRef<number | null>(null);

  // Modals & UI controls
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [addModalMode, setAddModalMode] = useState<'single' | 'multi'>('single');
  const [addModalDefaultRegister, setAddModalDefaultRegister] = useState<
    'ticket_counter' | 'supermarket' | 'bank_payment'
  >('ticket_counter');
  const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  // Conflict state for concurrent edits or terminal locks
  const [conflictState, setConflictState] = useState<ConflictState | null>(null);

  // Existing localStorage cashbook migration preview
  const [legacyPreview, setLegacyPreview] = useState<LegacyLocalPreview | null>(null);
  const [legacyBannerDismissed, setLegacyBannerDismissed] = useState(
    isLegacyImportMarkedDoneLocally
  );

  // Merged view: Confirmed DB rows + Local pending sync overlay
  const transactions = useMemo(
    () => applyPendingQueueToTransactions(serverTransactions, pendingQueue),
    [serverTransactions, pendingQueue]
  );

  // Staff directory (preloaded 16 staff merged with saved Firestore profiles)
  const [savedStaff, setSavedStaff] = useState<StaffMember[]>([]);
  const staffMembers = useMemo(
    () => mergeStaffDirectory(savedStaff),
    [savedStaff]
  );

  // Chart of Accounts (default accounts merged with saved/edited Firestore accounts)
  const [savedAccounts, setSavedAccounts] = useState<Account[]>([]);
  const [counterSales, setCounterSales] = useState<CounterSaleRecord[]>([]);
  const [staffExpenseAdvances, setStaffExpenseAdvances] = useState<StaffExpenseAdvanceRecord[]>([]);
  const chartAccounts = useMemo(
    () => mergeChartOfAccounts(savedAccounts),
    [savedAccounts]
  );

  const pendingSyncCount = useMemo(() => {
    const queueCount = countPendingAffectedRecords(pendingQueue);
    const cachePending = serverTransactions.filter((t) => t.syncStatus === 'pending').length;
    return queueCount > 0 ? queueCount : cachePending;
  }, [pendingQueue, serverTransactions]);

  const transactionsRef = useRef<Transaction[]>(transactions);
  transactionsRef.current = transactions;

  const isMutatingRef = useRef(false);
  const isFlushingRef = useRef(false);
  const inFlightKeysRef = useRef<Set<string>>(new Set());

  const showSavedSuccessfullyToast = useCallback((customText = 'Saved Successfully') => {
    setSavedFlashText(customText);
    setQueuedNoticeText(null);
    if (savedFlashTimerRef.current) {
      window.clearTimeout(savedFlashTimerRef.current);
    }
    savedFlashTimerRef.current = window.setTimeout(() => {
      setSavedFlashText(null);
    }, SAVED_FLASH_DURATION_MS);
  }, []);

  const showQueuedNoticeToast = useCallback((text: string) => {
    setQueuedNoticeText(text);
    if (queuedNoticeTimerRef.current) {
      window.clearTimeout(queuedNoticeTimerRef.current);
    }
    queuedNoticeTimerRef.current = window.setTimeout(() => {
      setQueuedNoticeText(null);
    }, 5000);
  }, []);

  useEffect(() => {
    return () => {
      if (savedFlashTimerRef.current) window.clearTimeout(savedFlashTimerRef.current);
      if (queuedNoticeTimerRef.current) window.clearTimeout(queuedNoticeTimerRef.current);
    };
  }, []);

  const enqueueOp = useCallback((op: PendingSyncOperation) => {
    const nextQueue = enqueuePendingOperation(op);
    setPendingQueue(nextQueue);
    return nextQueue;
  }, []);

  // Auth readiness gate
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(
      auth,
      (fbUser) => {
        if (fbUser) {
          const userInfo: CloudUserInfo = {
            uid: fbUser.uid,
            email: fbUser.email,
            displayName: fbUser.displayName,
            photoURL: fbUser.photoURL,
            emailVerified: fbUser.emailVerified,
          };
          saveVerifiedDeviceCache(userInfo);
          setCurrentUser(userInfo);
          setAuthError(null);
        } else {
          setCurrentUser(null);
          setServerTransactions([]);
          setStaffExpenseAdvances([]);
          setLedgerLoaded(false);
          setSavedFlashText(null);
        }
        setAuthReady(true);
      },
      (err) => {
        setAuthError(err instanceof Error ? err.message : 'Firebase authentication error.');
        setAuthReady(true);
      }
    );
    return unsubscribe;
  }, []);

  // Live Firestore subscription gated on authReady && currentUser?.uid
  const uid = currentUser?.uid || null;
  useEffect(() => {
    if (!authReady || !uid) return;

    let cancelled = false;
    let unsubscribeSnapshot: (() => void) | null = null;
    let unsubscribeStaff: (() => void) | null = null;
    let unsubscribeAccounts: (() => void) | null = null;
    let unsubscribeCounterSales: (() => void) | null = null;
    let unsubscribeStaffAdvances: (() => void) | null = null;

    void (async () => {
      try {
        await ensureUserAccountDoc(uid);
        if (cancelled) return;

        unsubscribeSnapshot = subscribeToUserTransactions(
          uid,
          (rows, meta) => {
            if (cancelled) return;
            setServerTransactions(rows);
            saveLedgerReadCache(rows);
            setFirestoreHasPendingWrites(meta.hasPendingWrites);
            setLedgerLoaded(true);
            setSaveErrorBanner(null);
          },
          (err) => {
            if (cancelled) return;
            if (!isConnectivityOrTransientError(err)) {
              setSaveErrorBanner(formatReadableFirestoreError(err));
            }
          }
        );

        unsubscribeStaff = subscribeToUserStaff(
          uid,
          (rows) => {
            if (cancelled) return;
            setSavedStaff(rows);
          },
          () => {
            // Gracefully keep preloaded default staff list if rules deploy is pending
          }
        );

        unsubscribeAccounts = subscribeToUserAccounts(
          uid,
          (rows) => {
            if (cancelled) return;
            setSavedAccounts(rows);
          },
          () => {
            // Gracefully keep default chart of accounts if rules deploy is pending
          }
        );

        unsubscribeCounterSales = subscribeToUserCounterSales(
          uid,
          (rows) => {
            if (cancelled) return;
            setCounterSales(rows);
          },
          () => {
            // Gracefully keep local counter sales if rules deploy is pending
          }
        );

        unsubscribeStaffAdvances = subscribeToUserStaffExpenseAdvances(
          uid,
          (rows) => {
            if (cancelled) return;
            setStaffExpenseAdvances(rows);
          },
          () => {
            // Gracefully derive from ledger transactions if rules deploy is pending
          }
        );
      } catch (err) {
        if (cancelled) return;
        if (isConnectivityOrTransientError(err)) {
          // Offline mode: restore read cache gracefully so user can keep working & queuing
          setServerTransactions(loadLedgerReadCache());
          setLedgerLoaded(true);
        } else {
          setSaveErrorBanner(formatReadableFirestoreError(err));
        }
      }
    })();

    return () => {
      cancelled = true;
      if (unsubscribeSnapshot) {
        unsubscribeSnapshot();
      }
      if (unsubscribeStaff) {
        unsubscribeStaff();
      }
      if (unsubscribeAccounts) {
        unsubscribeAccounts();
      }
      if (unsubscribeCounterSales) {
        unsubscribeCounterSales();
      }
      if (unsubscribeStaffAdvances) {
        unsubscribeStaffAdvances();
      }
    };
  }, [authReady, uid]);

  const handleSaveAccount = useCallback(
    async (account: Account) => {
      setSavedAccounts((prev) => {
        const next = prev.filter((a) => a.id !== account.id);
        return [...next, account];
      });
      if (!uid) return;
      try {
        await saveAccountToFirestore(uid, account);
      } catch (err) {
        if (!isConnectivityOrTransientError(err)) {
          setSaveErrorBanner(formatReadableFirestoreError(err));
        }
      }
    },
    [uid]
  );

  const handleSaveCounterSale = useCallback(
    async (record: CounterSaleRecord) => {
      const targetCounter = getRecordCounterKey(record);
      if (targetCounter) {
        const duplicate = findDuplicateCounterSaleRecord(
          counterSales,
          record.date,
          targetCounter,
          record.id
        );
        if (duplicate) {
          throw new Error(
            `${getCounterLabel(targetCounter)} already has an entry for ${record.date}. Edit the existing entry instead of creating a duplicate.`
          );
        }
      }

      setCounterSales((prev) => {
        const next = prev.filter((r) => r.id !== record.id);
        return [record, ...next].sort((a, b) => b.date.localeCompare(a.date));
      });
      if (!uid) return;
      try {
        await saveCounterSaleToFirestore(uid, record);
      } catch (err) {
        if (!isConnectivityOrTransientError(err)) {
          setSaveErrorBanner(formatReadableFirestoreError(err));
        }
      }
    },
    [uid, counterSales]
  );

  const handleDeleteCounterSale = useCallback(
    async (recordId: string) => {
      setCounterSales((prev) => prev.filter((r) => r.id !== recordId));
      if (!uid) return;
      try {
        await deleteCounterSaleFromFirestore(uid, recordId);
      } catch (err) {
        if (!isConnectivityOrTransientError(err)) {
          setSaveErrorBanner(formatReadableFirestoreError(err));
        }
      }
    },
    [uid]
  );

  const handleDeleteAccount = useCallback(
    async (accountId: string) => {
      setSavedAccounts((prev) => {
        const exists = prev.find((a) => a.id === accountId);
        if (exists) {
          return prev.map((a) => (a.id === accountId ? { ...a, active: false } : a));
        }
        const defaultMatch = mergeChartOfAccounts(prev).find((a) => a.id === accountId);
        if (!defaultMatch) return prev;
        return [...prev, { ...defaultMatch, active: false }];
      });
      if (!uid) return;
      try {
        const existing = mergeChartOfAccounts(savedAccounts).find((a) => a.id === accountId);
        if (existing) {
          await saveAccountToFirestore(uid, { ...existing, active: false });
        } else {
          await deleteAccountFromFirestore(uid, accountId);
        }
      } catch (err) {
        if (!isConnectivityOrTransientError(err)) {
          setSaveErrorBanner(formatReadableFirestoreError(err));
        }
      }
    },
    [uid, savedAccounts]
  );

  const handleSaveStaffMember = useCallback(
    async (member: StaffMember) => {
      setSavedStaff((prev) => {
        const next = prev.filter((s) => s.id !== member.id);
        return [...next, member];
      });
      if (!uid) return;
      try {
        await saveStaffMemberToFirestore(uid, member);
      } catch (err) {
        if (!isConnectivityOrTransientError(err)) {
          setSaveErrorBanner(formatReadableFirestoreError(err));
        }
      }
    },
    [uid]
  );

  const handleDeleteStaffMember = useCallback(
    async (staffId: string) => {
      setSavedStaff((prev) => {
        const exists = prev.find((s) => s.id === staffId);
        if (exists) {
          return prev.map((s) => (s.id === staffId ? { ...s, active: false } : s));
        }
        const defaultMatch = mergeStaffDirectory(prev).find((s) => s.id === staffId);
        if (!defaultMatch) return prev;
        return [...prev, { ...defaultMatch, active: false }];
      });
      if (!uid) return;
      try {
        const existing = mergeStaffDirectory(savedStaff).find((s) => s.id === staffId);
        if (existing) {
          await saveStaffMemberToFirestore(uid, { ...existing, active: false });
        } else {
          await deleteStaffMemberFromFirestore(uid, staffId);
        }
      } catch (err) {
        if (!isConnectivityOrTransientError(err)) {
          setSaveErrorBanner(formatReadableFirestoreError(err));
        }
      }
    },
    [uid, savedStaff]
  );

  const reloadLedgerOnce = useCallback(async (): Promise<boolean> => {
    if (!uid) return false;
    try {
      const rows = await fetchAllUserTransactions(uid);
      setServerTransactions(rows);
      saveLedgerReadCache(rows);
      setLedgerLoaded(true);
      setSaveErrorBanner(null);
      return true;
    } catch (err) {
      if (!isConnectivityOrTransientError(err)) {
        setSaveErrorBanner(formatReadableFirestoreError(err));
      }
      return false;
    }
  }, [uid]);

  // Automatically flush queued offline operations FIFO without creating duplicates
  const flushPendingQueue = useCallback(
    async (opts: { silent?: boolean } = {}): Promise<boolean> => {
      if (isFlushingRef.current || !uid) return false;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;

      const currentQueue = readOfflineQueue();
      if (currentQueue.length === 0) return true;

      isFlushingRef.current = true;
      setIsFlushingQueue(true);

      let syncedCount = 0;
      try {
        for (const op of currentQueue) {
          try {
            if (op.kind === 'create') {
              await createTransactionInFirestore(uid, op.payload, op.clientRequestId);
            } else if (op.kind === 'batch_create') {
              await batchCreateTransactionsInFirestore(uid, op.transactions);
            } else if (op.kind === 'update') {
              await updateTransactionInFirestore(uid, op.targetId, op.patch);
            } else if (op.kind === 'reverse') {
              await reverseTransactionInFirestore(uid, op.targetId);
            } else if (op.kind === 'delete') {
              await deleteTransactionInFirestore(uid, op.targetId);
            } else if (op.kind === 'clear') {
              await clearRegisterInFirestore(uid, op.register);
            } else if (op.kind === 'reconcile') {
              await applyReconciliationInFirestore(uid, op.payload);
            }

            const remaining = removePendingOperation(op.queueId);
            setPendingQueue(remaining);
            syncedCount += 1;
          } catch (opErr) {
            if (opErr instanceof ConflictError) {
              if (op.kind === 'delete') {
                const remaining = removePendingOperation(op.queueId);
                setPendingQueue(remaining);
                continue;
              }
              const remaining = removePendingOperation(op.queueId);
              setPendingQueue(remaining);
              await reloadLedgerOnce();
              setConflictState({
                entryId: op.kind === 'update' || op.kind === 'reverse' ? op.targetId : '',
                code: opErr.code,
                attemptedPatch:
                  op.kind === 'update' ? op.patch : { status: 'reversed' },
                serverTransaction: opErr.serverTransaction,
              });
              return false;
            }
            if (isConnectivityOrTransientError(opErr)) {
              const updated = updatePendingOperationError(
                op.queueId,
                opErr instanceof Error ? opErr.message : 'Connection interrupted.'
              );
              setPendingQueue(updated);
              if (!opts.silent) {
                setSaveErrorBanner(
                  'Firebase Firestore temporarily unreachable. Pending entries stay safely queued and will auto-sync shortly.'
                );
              }
              return false;
            }
            const msg = formatReadableFirestoreError(opErr);
            const updated = updatePendingOperationError(op.queueId, msg);
            setPendingQueue(updated);
            setSaveErrorBanner(msg);
            return false;
          }
        }

        if (syncedCount > 0) {
          setSaveErrorBanner(null);
          showSavedSuccessfullyToast(
            syncedCount === 1
              ? 'Saved Successfully'
              : `Saved Successfully (${syncedCount} synced)`
          );
        }
        return true;
      } catch {
        return false;
      } finally {
        isFlushingRef.current = false;
        setIsFlushingQueue(false);
      }
    },
    [uid, reloadLedgerOnce, showSavedSuccessfullyToast]
  );

  // Network online/offline listeners + automatic reconnect sync
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      setSaveErrorBanner(null);
      if (uid) {
        void flushPendingQueue({ silent: false });
      }
    };
    const handleOffline = () => {
      setIsOnline(false);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [uid, flushPendingQueue]);

  // Flush pending queue automatically when signed in & online
  useEffect(() => {
    if (!uid || !isOnline) return;
    if (readOfflineQueue().length > 0) {
      void flushPendingQueue({ silent: true });
    }
  }, [uid, isOnline, flushPendingQueue]);

  // Flush queue on window focus/visibility return if items are queued
  useEffect(() => {
    if (!uid) return;
    const handleFocus = () => {
      if (
        document.visibilityState === 'visible' &&
        navigator.onLine &&
        readOfflineQueue().length > 0
      ) {
        void flushPendingQueue({ silent: true });
      }
    };
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleFocus);
    return () => {
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleFocus);
    };
  }, [uid, flushPendingQueue]);

  // Non-destructive detection of existing localStorage / IndexedDB entries
  useEffect(() => {
    if (!uid || !ledgerLoaded || legacyImportedInSession || legacyBannerDismissed) {
      return;
    }
    let cancelled = false;
    void (async () => {
      const preview = await detectLegacyLocalCashbook();
      if (!cancelled && preview) {
        setLegacyPreview(preview);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [uid, ledgerLoaded, legacyImportedInSession, legacyBannerDismissed]);

  // Core automatic write executor: queues offline seamlessly, confirms Firestore persistence before "Saved Successfully"
  const executeAutoSave = useCallback(
    async <T,>(
      dedupeKey: string,
      serverOperation: () => Promise<T>,
      buildQueueOp: () => PendingSyncOperation | null,
      retryFn?: () => Promise<void>
    ): Promise<{ confirmedByDb: boolean; result?: T }> => {
      if (inFlightKeysRef.current.has(dedupeKey)) {
        return { confirmedByDb: false };
      }
      inFlightKeysRef.current.add(dedupeKey);
      isMutatingRef.current = true;
      setIsMutating(true);
      setSaveErrorBanner(null);

      try {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          const op = buildQueueOp();
          if (op) {
            enqueueOp(op);
            showQueuedNoticeToast(
              'Offline: Saved to Pending Sync queue. Will sync automatically when internet returns.'
            );
            return { confirmedByDb: false };
          }
          throw new Error('Cannot complete this action while offline.');
        }

        if (readOfflineQueue().length > 0) {
          await flushPendingQueue({ silent: true });
        }

        const result = await serverOperation();
        retryFailedMutationRef.current = null;
        showSavedSuccessfullyToast('Saved Successfully');
        return { confirmedByDb: true, result };
      } catch (err) {
        if (err instanceof ConflictError) {
          await reloadLedgerOnce();
          throw err;
        }
        if (isConnectivityOrTransientError(err)) {
          const op = buildQueueOp();
          if (op) {
            enqueueOp(op);
            showQueuedNoticeToast(
              'Connection interrupted: Entry preserved in Pending Sync queue for automatic retry.'
            );
            return { confirmedByDb: false };
          }
        }
        const msg = formatReadableFirestoreError(err);
        setSaveErrorBanner(msg);
        if (retryFn) {
          retryFailedMutationRef.current = retryFn;
        }
        throw new Error(msg);
      } finally {
        inFlightKeysRef.current.delete(dedupeKey);
        isMutatingRef.current = false;
        setIsMutating(false);
      }
    },
    [
      enqueueOp,
      flushPendingQueue,
      reloadLedgerOnce,
      showQueuedNoticeToast,
      showSavedSuccessfullyToast,
    ]
  );

  // Unified 6-state DB Status Indicator
  const saveStatus: CloudSaveStatus = useMemo(() => {
    if (isMutating || isFlushingQueue) return 'saving';
    if (!isOnline) return 'offline';
    if (saveErrorBanner) return 'error';
    if (pendingSyncCount > 0 || firestoreHasPendingWrites) return 'pending_sync';
    if (savedFlashText) return 'saved';
    return 'connected';
  }, [
    isMutating,
    isFlushingQueue,
    isOnline,
    saveErrorBanner,
    pendingSyncCount,
    firestoreHasPendingWrites,
    savedFlashText,
  ]);

  const handleRetryOrSyncNow = async () => {
    setSaveErrorBanner(null);
    if (readOfflineQueue().length > 0) {
      const ok = await flushPendingQueue({ silent: false });
      if (ok) return;
    }
    const fn = retryFailedMutationRef.current;
    if (fn) {
      await fn();
      return;
    }
    await reloadLedgerOnce();
  };

  const handleCheckConnectionNow = async () => {
    if (!uid) return;
    try {
      await fetchAllUserTransactions(uid);
      setIsOnline(true);
      if (readOfflineQueue().length > 0) {
        await flushPendingQueue({ silent: false });
      } else {
        showSavedSuccessfullyToast('Firebase Firestore Connected');
      }
    } catch (err) {
      setSaveErrorBanner(
        isConnectivityOrTransientError(err)
          ? 'Cannot reach Firebase Firestore right now. New changes will queue locally until online.'
          : formatReadableFirestoreError(err)
      );
    }
  };

  const handleSignOut = async () => {
    try {
      clearVerifiedDeviceCache();
      await signOutFromGoogle();
    } catch (err) {
      setSaveErrorBanner(err instanceof Error ? err.message : 'Unable to sign out cleanly.');
    }
  };

  // Add transaction (deterministic ID prevents duplicates even on rapid retries)
  const handleAddTransaction = async (
    txData: Omit<Transaction, 'id' | 'timestamp' | 'status' | 'journalEntries'>,
    clientRequestId?: string
  ): Promise<void> => {
    if (!uid) throw new Error('Please sign in with Google first.');
    const reqId = clientRequestId || createClientRequestId('tx');
    const txId = sanitizeFirestoreId(reqId, 'tx');
    const payload: Partial<Transaction> = {
      ...txData,
      id: txId,
      timestamp: new Date().toISOString(),
      status: 'posted',
      journalEntries: generateJournalEntries(
        txData.type,
        txData.sourceAccount,
        txData.targetAccount,
        txData.amount
      ),
    };

    const run = async () => {
      await executeAutoSave(
        `add:${txId}`,
        () => createTransactionInFirestore(uid, payload, txId),
        () => ({
          queueId: createQueueId('q_add'),
          kind: 'create',
          clientRequestId: txId,
          tempId: txId,
          payload,
          createdAt: new Date().toISOString(),
          attempts: 0,
        }),
        run
      );
    };
    await run();
  };

  // Batch add from Excel Sheet (Multiple Entry) with deterministic IDs & offline queue support
  const handleBatchAddTransactions = async (
    txList: Omit<Transaction, 'id' | 'timestamp' | 'status' | 'journalEntries'>[],
    batchRequestId: string
  ): Promise<void> => {
    if (!uid) throw new Error('Please sign in with Google first.');
    if (!txList.length) return;
    const reqKey = sanitizeFirestoreId(batchRequestId || createClientRequestId('batch'), 'batch');
    const nowIso = new Date().toISOString();
    const formatted: Partial<Transaction>[] = txList.map((txData, idx) => {
      const txId = sanitizeFirestoreId(`${reqKey}_r${idx}`, 'tx');
      return {
        ...txData,
        id: txId,
        timestamp: nowIso,
        status: 'posted',
        journalEntries: generateJournalEntries(
          txData.type,
          txData.sourceAccount,
          txData.targetAccount,
          txData.amount
        ),
      };
    });

    const run = async () => {
      await executeAutoSave(
        `batch:${reqKey}`,
        () => batchCreateTransactionsInFirestore(uid, formatted),
        () => ({
          queueId: createQueueId('q_batch'),
          kind: 'batch_create',
          batchRequestId: reqKey,
          transactions: formatted,
          createdAt: new Date().toISOString(),
          attempts: 0,
        }),
        run
      );
    };
    await run();
  };

  // Update transaction with conflict protection & offline queue support
  const handleUpdateTransaction = async (
    id: string,
    expectedVersion: number,
    updatedData: Partial<Transaction>
  ): Promise<void> => {
    if (!uid) throw new Error('Please sign in with Google first.');
    const reqId = createClientRequestId('upd');
    const isQueuedPendingNew = pendingQueue.some(
      (op) => op.kind === 'create' && op.tempId === id
    );

    const run = async () => {
      try {
        if (isQueuedPendingNew) {
          enqueueOp({
            queueId: createQueueId('q_upd'),
            kind: 'update',
            clientRequestId: reqId,
            targetId: id,
            expectedVersion,
            patch: updatedData,
            createdAt: new Date().toISOString(),
            attempts: 0,
          });
          if (isOnline) {
            await flushPendingQueue({ silent: false });
          } else {
            showQueuedNoticeToast('Offline edit queued — will sync automatically when connected.');
          }
          return;
        }

        await executeAutoSave(
          `upd:${id}`,
          () => updateTransactionInFirestore(uid, id, updatedData),
          () => ({
            queueId: createQueueId('q_upd'),
            kind: 'update',
            clientRequestId: reqId,
            targetId: id,
            expectedVersion,
            patch: updatedData,
            createdAt: new Date().toISOString(),
            attempts: 0,
          }),
          run
        );
      } catch (err) {
        if (err instanceof ConflictError) {
          setConflictState({
            entryId: id,
            code: err.code,
            attemptedPatch: updatedData,
            serverTransaction: err.serverTransaction,
          });
        }
        throw err;
      }
    };
    await run();
  };

  // Reverse transaction (terminal audit state) with offline queue support
  const handleReverseTransaction = async (id: string): Promise<void> => {
    if (!uid) return;
    const existing = transactionsRef.current.find((t) => t.id === id);
    const reqId = createClientRequestId('rev');
    const isQueuedPendingNew = pendingQueue.some(
      (op) => op.kind === 'create' && op.tempId === id
    );

    const run = async () => {
      try {
        if (isQueuedPendingNew) {
          enqueueOp({
            queueId: createQueueId('q_rev'),
            kind: 'reverse',
            clientRequestId: reqId,
            targetId: id,
            createdAt: new Date().toISOString(),
            attempts: 0,
          });
          if (isOnline) {
            await flushPendingQueue({ silent: false });
          } else {
            showQueuedNoticeToast('Offline reversal queued for automatic sync.');
          }
          return;
        }

        await executeAutoSave(
          `rev:${id}`,
          () => reverseTransactionInFirestore(uid, id),
          () => ({
            queueId: createQueueId('q_rev'),
            kind: 'reverse',
            clientRequestId: reqId,
            targetId: id,
            createdAt: new Date().toISOString(),
            attempts: 0,
          }),
          run
        );
      } catch (err) {
        if (err instanceof ConflictError) {
          setConflictState({
            entryId: id,
            code: err.code,
            attemptedPatch: { status: 'reversed', description: existing?.description },
            serverTransaction: err.serverTransaction,
          });
        }
      }
    };
    await run();
  };

  // Delete transaction with offline queue support
  const handleDeleteTransaction = async (
    id: string,
    expectedVersion?: number
  ): Promise<void> => {
    if (!uid) return;
    const existing = transactionsRef.current.find((t) => t.id === id);
    const reqId = createClientRequestId('del');
    const isQueuedPendingNew = pendingQueue.some(
      (op) => op.kind === 'create' && op.tempId === id
    );

    const run = async () => {
      try {
        if (isQueuedPendingNew) {
          enqueueOp({
            queueId: createQueueId('q_del'),
            kind: 'delete',
            clientRequestId: reqId,
            targetId: id,
            expectedVersion,
            createdAt: new Date().toISOString(),
            attempts: 0,
          });
          showQueuedNoticeToast('Removed unsynced local entry from pending queue.');
          return;
        }

        await executeAutoSave(
          `del:${id}`,
          () => deleteTransactionInFirestore(uid, id),
          () => ({
            queueId: createQueueId('q_del'),
            kind: 'delete',
            clientRequestId: reqId,
            targetId: id,
            expectedVersion,
            createdAt: new Date().toISOString(),
            attempts: 0,
          }),
          run
        );
      } catch (err) {
        if (err instanceof ConflictError) {
          setConflictState({
            entryId: id,
            code: err.code,
            attemptedPatch: { description: existing?.description },
            serverTransaction: err.serverTransaction,
          });
        }
        throw err;
      }
    };
    await run();
  };

  // Clear register in Firestore
  const handleClearTransactions = async (
    targetRegister: 'ticket_counter' | 'supermarket' | 'all'
  ): Promise<void> => {
    if (!uid) return;
    const reqId = createClientRequestId('clr');
    const run = async () => {
      await executeAutoSave(
        `clr:${targetRegister}:${reqId}`,
        () => clearRegisterInFirestore(uid, targetRegister),
        () => ({
          queueId: createQueueId('q_clr'),
          kind: 'clear',
          clientRequestId: reqId,
          register: targetRegister,
          createdAt: new Date().toISOString(),
          attempts: 0,
        }),
        run
      );
    };
    await run();
  };

  // Import parsed Excel rows to Firestore
  const handleImportTransactions = async (
    imported: Partial<Transaction>[],
    batchRequestId: string
  ): Promise<void> => {
    if (!uid) throw new Error('Please sign in with Google first.');
    const baseTime = Date.now();
    const formatted: Partial<Transaction>[] = imported.map((imp, idx) => ({
      id: sanitizeFirestoreId(`imp_${baseTime}_${idx}_${Math.random().toString(36).slice(2, 5)}`),
      timestamp: new Date().toISOString(),
      date: imp.date || new Date().toISOString().split('T')[0],
      register: imp.register || 'supermarket',
      type: imp.type || 'receipt',
      sourceAccount: imp.sourceAccount || 'Excel Import Source',
      targetAccount: imp.targetAccount || 'Supermarket Cash',
      amount: imp.amount || 0,
      description: imp.description || 'Imported Excel Entry',
      category: imp.category || 'General',
      vatStatus: imp.vatStatus || 'no_vat',
      vatPercentage: imp.vatPercentage || 0,
      vatAmount: imp.vatAmount || 0,
      totalPaid: imp.totalPaid || imp.amount || 0,
      status: 'posted',
      journalEntries: generateJournalEntries(
        imp.type || 'receipt',
        imp.sourceAccount || 'Excel',
        imp.targetAccount || 'Cash',
        imp.amount || 0
      ),
      createdBy: 'Excel Import',
    }));

    const run = async () => {
      await executeAutoSave(
        `imp:${batchRequestId}`,
        () => batchCreateTransactionsInFirestore(uid, formatted),
        () => ({
          queueId: createQueueId('q_imp'),
          kind: 'batch_create',
          batchRequestId,
          transactions: formatted,
          createdAt: new Date().toISOString(),
          attempts: 0,
        }),
        run
      );
    };
    await run();
  };

  // Save Bank Payments batch immediately to Firestore (with offline queue support)
  const handleSaveBankPaymentBatch = async (
    entries: Transaction[],
    batchRequestId?: string
  ): Promise<void> => {
    if (!uid || entries.length === 0) return;
    const reqId = batchRequestId || createClientRequestId('bp');
    const normalized = entries.map((tx) => ({
      ...tx,
      id: sanitizeFirestoreId(tx.id || createClientRequestId('bp_row')),
      register: 'bank_payment' as const,
    }));
    const run = async () => {
      await executeAutoSave(
        `bp:${reqId}`,
        () => batchCreateTransactionsInFirestore(uid, normalized),
        () => ({
          queueId: createQueueId('q_bp'),
          kind: 'batch_create',
          batchRequestId: reqId,
          transactions: normalized,
          createdAt: new Date().toISOString(),
          attempts: 0,
        }),
        run
      );
    };
    await run();
  };

  // Apply approved Excel reconciliation diffs to Firestore
  const handleApplyExcelReconciliation = async (
    payload: ReconciliationApprovalPayload
  ): Promise<void> => {
    if (!uid) throw new Error('Please sign in with Google first.');
    const reqId = createClientRequestId('recon');
    const reconPayload = {
      toAdd: payload.toAdd,
      toUpdate: payload.toUpdate.map((u) => ({
        id: u.existingTx.id,
        expectedVersion: u.existingTx.version,
        updatedData: u.updatedData,
      })),
      toDeleteIds: payload.toDeleteIds,
    };
    const run = async () => {
      await executeAutoSave(
        `recon:${reqId}`,
        () => applyReconciliationInFirestore(uid, reconPayload),
        () => ({
          queueId: createQueueId('q_recon'),
          kind: 'reconcile',
          requestId: reqId,
          payload: reconPayload,
          createdAt: new Date().toISOString(),
          attempts: 0,
        }),
        run
      );
    };
    await run();
  };

  // Apply Master Excel Sheet batch edits, additions, and deletions to Firestore
  const handleApplyMasterSheetChanges = async (
    payload: MasterSheetChangesPayload
  ): Promise<void> => {
    if (!uid) throw new Error('Please sign in with Google first.');
    const reqId = createClientRequestId('ms');
    const reconPayload = {
      toAdd: payload.toAdd,
      toUpdate: payload.toUpdate.map((u) => ({
        id: u.existingTx.id,
        expectedVersion: u.existingTx.version,
        updatedData: u.updatedData,
      })),
      toDeleteIds: payload.toDeleteIds,
    };
    const run = async () => {
      await executeAutoSave(
        `ms:${reqId}`,
        () => applyReconciliationInFirestore(uid, reconPayload, 'master_sheet_edit'),
        () => ({
          queueId: createQueueId('q_ms'),
          kind: 'reconcile',
          requestId: reqId,
          payload: reconPayload,
          createdAt: new Date().toISOString(),
          attempts: 0,
        }),
        run
      );
    };
    await run();
  };

  // One-time import of existing localStorage cashbook records (preserves original local copy)
  const handleConfirmLegacyImport = async (): Promise<LegacyImportResult> => {
    if (!uid || !legacyPreview) {
      throw new Error('No local cashbook records detected.');
    }
    const res = await executeAutoSave(
      'legacy_migrate',
      () => importLegacyTransactionsToFirestore(uid, legacyPreview.transactions),
      () => null
    );
    if (!res.result) {
      throw new Error('Migration did not complete.');
    }
    markLegacyImportDismissedLocally();
    setLegacyImportedInSession(true);
    return res.result;
  };

  // Optional one-click baseline seed ONLY if DB has 0 entries and user asks for starter Desert Extreme ledger
  const handleLoadBaselineLedger = async () => {
    if (!uid) return;
    const reqId = createClientRequestId('seed');
    await executeAutoSave(
      `seed:${reqId}`,
      () =>
        batchCreateTransactionsInFirestore(uid, INITIAL_TRANSACTIONS, {
          markSeededFlag: true,
        }),
      () => null
    );
  };

  const handleBatchReverseTransactions = async (
    ids: string[],
    label: string
  ): Promise<number> => {
    if (!uid) throw new Error('Please sign in with Google first.');
    const res = await executeAutoSave(
      `brev:${createClientRequestId('brev')}`,
      () => batchReverseTransactionsInFirestore(uid, ids, label),
      () => null
    );
    return res.result || 0;
  };

  const handleRestoreBackup = async (
    payload: BackupPayloadV1,
    options: {
      mode: 'merge' | 'replace';
      modules: BackupModuleSelection;
      onProgress?: (label: string) => void;
    }
  ): Promise<RestoreBackupResult> => {
    if (!uid) throw new Error('Please sign in with Google first.');
    const res = await executeAutoSave(
      `restore:${createClientRequestId('rst')}`,
      () => restoreBackupToFirestore(uid, payload, options),
      () => null
    );
    if (!res.result) {
      throw new Error('Restore did not complete.');
    }
    return res.result;
  };

  const handleExportExcel = () => {
    void exportToExcel(transactions);
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-200 flex flex-col items-center justify-center gap-3 p-6">
        <Loader2 className="w-8 h-8 animate-spin text-emerald-400" />
        <div className="text-sm font-semibold">Connecting to Firebase Cloud Cashbook...</div>
      </div>
    );
  }

  if (!currentUser) {
    return (
      <DeviceAuthScreen
        authError={authError}
        onSignedIn={(user) => {
          saveVerifiedDeviceCache(user);
          setCurrentUser(user);
          setAuthError(null);
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 font-sans antialiased selection:bg-indigo-500 selection:text-white pb-12 overflow-x-hidden">
      <Navbar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        onOpenAddModal={() => {
          setEditingTransaction(null);
          setAddModalMode('single');
          setAddModalDefaultRegister(
            activeTab === 'supermarket'
              ? 'supermarket'
              : activeTab === 'bank_payments'
                ? 'bank_payment'
                : 'ticket_counter'
          );
          setIsAddModalOpen(true);
        }}
        onOpenImportModal={() => setIsImportModalOpen(true)}
        onExportExcel={handleExportExcel}
        isOnline={isOnline}
        onRunTests={() => setActiveTab('audit_tests')}
        user={currentUser}
        saveStatus={saveStatus}
        pendingSyncCount={pendingSyncCount}
        onRetrySave={() => void handleRetryOrSyncNow()}
        onSignOut={() => void handleSignOut()}
      />

      <main className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 mt-4 sm:mt-6 space-y-4">
        {/* Global Retry Banner if last DB write failed */}
        {saveErrorBanner && (
          <div className="bg-rose-50 border-2 border-rose-300 text-rose-900 rounded-2xl px-4 py-3 text-xs sm:text-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 shadow-sm">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold">Database Connection / Save Notice</div>
                <p className="text-xs text-rose-800">{saveErrorBanner}</p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
              <button
                type="button"
                disabled={isMutating || isFlushingQueue}
                onClick={() => void handleRetryOrSyncNow()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs transition"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry Save
              </button>
              <button
                type="button"
                onClick={() => setSaveErrorBanner(null)}
                className="px-2.5 py-2 rounded-xl text-xs font-semibold text-rose-800 hover:bg-rose-100"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {/* Saved Successfully Toast Banner (shown ONLY after Firestore confirms write) */}
        {savedFlashText && (
          <div
            role="status"
            aria-live="polite"
            className="bg-emerald-50 border border-emerald-300 text-emerald-950 rounded-2xl px-4 py-2.5 text-xs sm:text-sm flex items-center justify-between gap-3 shadow-sm"
          >
            <div className="flex items-center gap-2 font-semibold">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{savedFlashText}</span>
            </div>
            <button
              type="button"
              onClick={() => setSavedFlashText(null)}
              className="text-xs font-semibold text-emerald-800 hover:underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Pending Queue Confirmation Notice */}
        {queuedNoticeText && (
          <div
            role="status"
            aria-live="polite"
            className="bg-amber-50 border border-amber-300 text-amber-950 rounded-2xl px-4 py-2.5 text-xs sm:text-sm flex items-center justify-between gap-3 shadow-sm"
          >
            <div className="flex items-center gap-2 font-semibold">
              <CloudUpload className="w-4 h-4 text-amber-600 shrink-0" />
              <span>{queuedNoticeText}</span>
            </div>
            <button
              type="button"
              onClick={() => setQueuedNoticeText(null)}
              className="text-xs font-semibold text-amber-800 hover:underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* One-Time Existing localStorage Cashbook Import Banner */}
        {legacyPreview && !legacyImportedInSession && !legacyBannerDismissed && (
          <LocalImportModal
            preview={legacyPreview}
            dbRecordCount={transactions.length}
            onConfirmImport={handleConfirmLegacyImport}
            onDismiss={() => {
              markLegacyImportDismissedLocally();
              setLegacyBannerDismissed(true);
            }}
          />
        )}

        {/* Optional Starter Baseline Loader if Shared Firestore DB is Empty */}
        {ledgerLoaded && transactions.length === 0 && !legacyPreview && (
          <div className="bg-slate-900 text-white rounded-2xl p-4 sm:p-5 border border-slate-700 shadow-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-start sm:items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0">
                <CloudUpload className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-white">
                  Firebase Cloud Cashbook Is Ready (0 Entries)
                </h3>
                <p className="text-xs text-slate-300">
                  Start fresh by recording a transaction, or load the Desert Extreme Adventure baseline ledger ({INITIAL_TRANSACTIONS.length} entries).
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={isMutating || isFlushingQueue}
              onClick={() => void handleLoadBaselineLedger()}
              className="inline-flex items-center justify-center px-4 py-2.5 rounded-xl bg-indigo-500 hover:bg-indigo-600 disabled:opacity-60 text-white font-bold text-xs sm:text-sm transition shrink-0"
            >
              {isMutating ? (
                <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
              ) : (
                <CloudUpload className="w-4 h-4 mr-1.5" />
              )}
              Load Desert Extreme Baseline ({INITIAL_TRANSACTIONS.length})
            </button>
          </div>
        )}

        {activeTab === 'dashboard' && (
          <DashboardView
            transactions={transactions}
            staffMembers={staffMembers}
            staffExpenseAdvances={staffExpenseAdvances}
            setActiveTab={setActiveTab}
            onOpenAddModal={() => {
              setEditingTransaction(null);
              setAddModalMode('single');
              setAddModalDefaultRegister('ticket_counter');
              setIsAddModalOpen(true);
            }}
            onOpenMultiEntryModal={() => {
              setEditingTransaction(null);
              setAddModalMode('multi');
              setAddModalDefaultRegister('ticket_counter');
              setIsAddModalOpen(true);
            }}
            onOpenMasterSheet={() => setActiveTab('master_excel_sheet')}
          />
        )}

        {activeTab === 'master_excel_sheet' && (
          <MasterExcelSheetView
            transactions={transactions}
            onApplyMasterSheetChanges={handleApplyMasterSheetChanges}
            isCloudBusy={isMutating || isFlushingQueue}
          />
        )}

        {activeTab === 'ticket_counter' && (
          <CashbookView
            transactions={transactions}
            register="ticket_counter"
            staffMembers={staffMembers}
            chartAccounts={chartAccounts}
            staffExpenseAdvances={staffExpenseAdvances}
            onAddTransaction={handleAddTransaction}
            onUpdateTransaction={handleUpdateTransaction}
            onOpenAddModal={() => {
              setEditingTransaction(null);
              setAddModalMode('single');
              setAddModalDefaultRegister('ticket_counter');
              setIsAddModalOpen(true);
            }}
            onOpenMultiEntryModal={() => {
              setEditingTransaction(null);
              setAddModalMode('multi');
              setAddModalDefaultRegister('ticket_counter');
              setIsAddModalOpen(true);
            }}
            onOpenEditModal={(tx) => {
              setEditingTransaction(tx);
              setAddModalMode('single');
              setIsAddModalOpen(true);
            }}
            onReverseTransaction={handleReverseTransaction}
            onDeleteTransaction={(id) => void handleDeleteTransaction(id)}
            onClearTransactions={(reg) => void handleClearTransactions(reg)}
          />
        )}

        {activeTab === 'supermarket' && (
          <CashbookView
            transactions={transactions}
            register="supermarket"
            onOpenAddModal={() => {
              setEditingTransaction(null);
              setAddModalMode('single');
              setAddModalDefaultRegister('supermarket');
              setIsAddModalOpen(true);
            }}
            onOpenMultiEntryModal={() => {
              setEditingTransaction(null);
              setAddModalMode('multi');
              setAddModalDefaultRegister('supermarket');
              setIsAddModalOpen(true);
            }}
            onOpenEditModal={(tx) => {
              setEditingTransaction(tx);
              setAddModalMode('single');
              setIsAddModalOpen(true);
            }}
            onReverseTransaction={handleReverseTransaction}
            onDeleteTransaction={(id) => void handleDeleteTransaction(id)}
          />
        )}

        {activeTab === 'all_transactions' && (
          <CashbookView
            transactions={transactions}
            register="all"
            onOpenAddModal={() => {
              setEditingTransaction(null);
              setAddModalMode('single');
              setAddModalDefaultRegister('ticket_counter');
              setIsAddModalOpen(true);
            }}
            onOpenMultiEntryModal={() => {
              setEditingTransaction(null);
              setAddModalMode('multi');
              setAddModalDefaultRegister('ticket_counter');
              setIsAddModalOpen(true);
            }}
            onOpenEditModal={(tx) => {
              setEditingTransaction(tx);
              setAddModalMode('single');
              setIsAddModalOpen(true);
            }}
            onReverseTransaction={handleReverseTransaction}
            onDeleteTransaction={(id) => void handleDeleteTransaction(id)}
            onClearTransactions={(reg) => void handleClearTransactions(reg)}
          />
        )}

        {activeTab === 'payroll' && (
          <PayrollView
            transactions={transactions}
            staffMembers={staffMembers}
            onAddTransaction={handleAddTransaction}
            onDeleteTransaction={handleDeleteTransaction}
            onOpenEditModal={(tx) => {
              setEditingTransaction(tx);
              setAddModalMode('single');
              setIsAddModalOpen(true);
            }}
            onSaveStaffMember={handleSaveStaffMember}
            onDeleteStaffMember={handleDeleteStaffMember}
            isCloudBusy={isMutating || isFlushingQueue}
          />
        )}

        {activeTab === 'chart_of_accounts' && (
          <ChartOfAccountsView
            accounts={chartAccounts}
            transactions={transactions}
            onSaveAccount={handleSaveAccount}
            onDeleteAccount={handleDeleteAccount}
          />
        )}

        {activeTab === 'counter_sales' && (
          <CounterSalesView
            records={counterSales}
            onSaveRecord={handleSaveCounterSale}
            onDeleteRecord={handleDeleteCounterSale}
            onAddTransaction={handleAddTransaction}
            isCloudBusy={isMutating || isFlushingQueue}
          />
        )}

        {activeTab === 'bank_payments' && (
          <BankPaymentsView
            transactions={transactions}
            onSaveBankPaymentBatch={handleSaveBankPaymentBatch}
            onOpenEditModal={(tx) => {
              setEditingTransaction(tx);
              setIsAddModalOpen(true);
            }}
            onReverseTransaction={handleReverseTransaction}
            onDeleteTransaction={(id) => void handleDeleteTransaction(id)}
            isCloudBusy={isMutating || isFlushingQueue}
          />
        )}

        {activeTab === 'collections' && (
          <BankCollectionsView
            transactions={transactions}
            onAddTransaction={handleAddTransaction}
          />
        )}

        {activeTab === 'expenses' && (
          <VatExpensesView
            transactions={transactions}
            onAddTransaction={handleAddTransaction}
            onOpenEditModal={(tx) => {
              setEditingTransaction(tx);
              setAddModalMode('single');
              setIsAddModalOpen(true);
            }}
            chartAccounts={chartAccounts}
            staffMembers={staffMembers}
            staffExpenseAdvances={staffExpenseAdvances}
          />
        )}

        {activeTab === 'comprehensive_report' && (
          <ComprehensiveReportView
            transactions={transactions}
            staffMembers={staffMembers}
            staffExpenseAdvances={staffExpenseAdvances}
            onSelectReport={setActiveTab}
            onOpenEditModal={(tx) => {
              setEditingTransaction(tx);
              setAddModalMode('single');
              setIsAddModalOpen(true);
            }}
          />
        )}

        {activeTab === 'combined_expenses' && (
          <CombinedExpenseReportView
            transactions={transactions}
            staffMembers={staffMembers}
            staffExpenseAdvances={staffExpenseAdvances}
            onSelectReport={setActiveTab}
            onOpenEditModal={(tx) => {
              setEditingTransaction(tx);
              setAddModalMode('single');
              setIsAddModalOpen(true);
            }}
          />
        )}

        {activeTab.startsWith('report_') && (
          <AdditionalReportsView
            activeReport={activeTab.replace('report_', '') as ExtraReportId}
            onSelectReport={setActiveTab}
            transactions={transactions}
            counterSales={counterSales}
            staffMembers={staffMembers}
            staffExpenseAdvances={staffExpenseAdvances}
            onOpenEditModal={(tx) => {
              setEditingTransaction(tx);
              setAddModalMode('single');
              setIsAddModalOpen(true);
            }}
          />
        )}

        {(activeTab === 'reconciliation' || activeTab === 'excel_reconciliation') && (
          <ReconciliationView
            transactions={transactions}
            onAddTransaction={handleAddTransaction}
            onApplyExcelReconciliation={handleApplyExcelReconciliation}
            isCloudConnected={Boolean(currentUser) && ledgerLoaded && isOnline}
            isCloudBusy={isMutating || isFlushingQueue}
            initialMode={activeTab === 'excel_reconciliation' ? 'excel_db' : 'physical_cash'}
          />
        )}

        {activeTab === 'backup_restore' && (
          <BackupRestoreView
            transactions={transactions}
            counterSales={counterSales}
            staffMembers={staffMembers}
            chartAccounts={chartAccounts}
            staffExpenseAdvances={staffExpenseAdvances}
            userEmail={currentUser?.email || 'User'}
            isCloudBusy={isMutating || isFlushingQueue}
            onBatchReverseTransactions={handleBatchReverseTransactions}
            onRestoreBackup={handleRestoreBackup}
          />
        )}

        {activeTab === 'audit_tests' && <AuditTestReportView />}

        {activeTab === 'help_tutorial' && (
          <TutorialView
            saveStatus={saveStatus}
            pendingSyncCount={pendingSyncCount}
            isOnline={isOnline}
            onOpenAddModal={() => {
              setEditingTransaction(null);
              setIsAddModalOpen(true);
            }}
            onExportExcel={handleExportExcel}
            onCheckConnection={() => void handleCheckConnectionNow()}
            onSyncNow={() => void handleRetryOrSyncNow()}
            onGoToRegister={(reg) => setActiveTab(reg)}
          />
        )}
      </main>

      <AddTransactionModal
        isOpen={isAddModalOpen}
        onClose={() => {
          setIsAddModalOpen(false);
          setEditingTransaction(null);
        }}
        onAddTransaction={handleAddTransaction}
        onBatchAddTransactions={handleBatchAddTransactions}
        onUpdateTransaction={handleUpdateTransaction}
        onDeleteTransaction={handleDeleteTransaction}
        transactions={transactions}
        staffMembers={staffMembers}
        chartAccounts={chartAccounts}
        staffExpenseAdvances={staffExpenseAdvances}
        onSaveStaffMember={handleSaveStaffMember}
        editingTransaction={editingTransaction}
        initialMode={addModalMode}
        defaultRegister={addModalDefaultRegister}
      />

      <ExcelImportExportModal
        isOpen={isImportModalOpen}
        onClose={() => setIsImportModalOpen(false)}
        onImportTransactions={handleImportTransactions}
        onExportExcel={handleExportExcel}
        onOpenBackupRestore={() => setActiveTab('backup_restore')}
        existingTransactions={transactions}
      />

      <ConflictModal
        conflict={conflictState}
        onUseServerVersion={() => {
          setConflictState(null);
          setIsAddModalOpen(false);
          setEditingTransaction(null);
          void reloadLedgerOnce();
        }}
        onKeepEditing={() => {
          if (conflictState?.serverTransaction) {
            setEditingTransaction(conflictState.serverTransaction);
          }
          setConflictState(null);
        }}
        onOverwriteWithMine={() => {
          if (!conflictState?.serverTransaction) return;
          const srv = conflictState.serverTransaction;
          const patch = conflictState.attemptedPatch;
          setConflictState(null);
          void handleUpdateTransaction(srv.id, srv.version || 1, patch)
            .then(() => {
              setIsAddModalOpen(false);
              setEditingTransaction(null);
            })
            .catch(() => {
              // ConflictModal will re-open if locked/deleted
            });
        }}
      />

      <OfflineIndicator
        isOnline={isOnline}
        pendingSyncCount={pendingSyncCount}
        isSyncing={isFlushingQueue}
        onSyncNow={() => void handleRetryOrSyncNow()}
      />
    </div>
  );
}
