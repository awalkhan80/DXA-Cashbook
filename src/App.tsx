import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  linkWithPopup,
  onAuthStateChanged,
  signInAnonymously,
  signInWithPopup,
  signOut,
  User,
} from 'firebase/auth';
import { CloudUpload, Loader2, CheckCircle2, AlertCircle, Laptop } from 'lucide-react';
import { Transaction } from './types/accounting';
import { generateJournalEntries, exportToExcel, findDuplicateMatches } from './utils/accountingEngine';
import { Navbar } from './components/Navbar';
import { DashboardView } from './components/DashboardView';
import { CashbookView } from './components/CashbookView';
import { BankCollectionsView } from './components/BankCollectionsView';
import { BankPaymentsView } from './components/BankPaymentsView';
import { VatExpensesView } from './components/VatExpensesView';
import { CombinedExpenseReportView } from './components/CombinedExpenseReportView';
import { ComprehensiveReportView } from './components/ComprehensiveReportView';
import { ReconciliationView, ReconciliationApprovalPayload } from './components/ReconciliationView';
import { AuditTestReportView } from './components/AuditTestReportView';
import { AddTransactionModal } from './components/AddTransactionModal';
import { ExcelImportExportModal } from './components/ExcelImportExportModal';
import { OfflineIndicator } from './components/OfflineIndicator';
import { DEC_09_TICKET_COUNTER_ENTRIES, INITIAL_TRANSACTIONS } from './data/initialTransactions';
import { auth, googleProvider } from './firebase';
import {
  batchApplyReconciliationToFirestore,
  batchDeleteTransactionsInFirestore,
  batchSaveTransactionsToFirestore,
  createTransactionInFirestore,
  deleteTransactionInFirestore,
  ensureUserAccountDoc,
  reverseTransactionInFirestore,
  sanitizeId,
  subscribeUserTransactions,
  updateTransactionInFirestore,
} from './services/firestoreLedger';

const STORAGE_KEY = 'cashledger_transactions_v10';
const PENDING_UPSERTS_KEY = 'cashledger_pending_upserts_v1';
const PENDING_DELETES_KEY = 'cashledger_pending_deletes_v1';
const DEVICE_SYNC_DISMISSED_KEY = 'cashledger_device_sync_notice_dismissed_v1';
const INITIAL_ID_SET = new Set(INITIAL_TRANSACTIONS.map((t) => t.id));
const TC_UPDATE_FLAG = 'cashledger_tc_updated_v13';
const TC_DEC09_UPDATE_FLAG = 'cashledger_tc_dec09_v1';
const TC_DEC09_CLOUD_FLAG = 'cashledger_tc_dec09_cloud_v1';
const TC_CLOUD_UPDATE_FLAG = 'cashledger_tc_cloud_updated_v13';
const SM_UPDATE_FLAG = 'cashledger_sm_updated_v12';
const LEGACY_KEYS = [
  'cashledger_transactions_v1',
  'cashledger_transactions_v2',
  'cashledger_transactions_v3',
  'cashledger_transactions_v4',
  'cashledger_transactions_v5',
  'cashledger_transactions_v6',
  'cashledger_transactions_v7',
  'cashledger_transactions_v8',
  'cashledger_transactions_v9',
  'cashledger_november_removed_v1',
  'cashledger_transactions_supermarket_v1',
  'cashledger_transactions_master_v1',
];

function loadPendingIdSet(storageKey: string): Set<string> {
  try {
    const raw = localStorage.getItem(storageKey);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return new Set(parsed.filter((v): v is string => typeof v === 'string' && v.length > 0));
      }
    }
  } catch {
    // Ignore storage read errors
  }
  return new Set();
}

function persistPendingIdSet(storageKey: string, ids: Set<string>): void {
  try {
    if (ids.size === 0) {
      localStorage.removeItem(storageKey);
    } else {
      localStorage.setItem(storageKey, JSON.stringify(Array.from(ids)));
    }
  } catch {
    // Ignore storage write errors
  }
}

function isFatalCloudError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();
  return (
    lower.includes('permission-denied') ||
    lower.includes('missing or insufficient permissions') ||
    lower.includes('quota exceeded') ||
    lower.includes('free daily')
  );
}

function mergeTransactionsWithPending(
  cloudItems: Transaction[],
  localItems: Transaction[],
  pendingUpsertIds: Set<string>,
  pendingDeleteIds: Set<string>
): Transaction[] {
  const localById = new Map<string, Transaction>();
  for (const t of localItems) {
    if (t && t.id) localById.set(t.id, t);
  }

  const mergedMap = new Map<string, Transaction>();
  for (const t of cloudItems) {
    if (!t || !t.id) continue;
    if (pendingDeleteIds.has(t.id)) continue;
    if (pendingUpsertIds.has(t.id) && localById.has(t.id)) {
      mergedMap.set(t.id, localById.get(t.id)!);
    } else {
      mergedMap.set(t.id, t);
    }
  }

  for (const id of pendingUpsertIds) {
    if (pendingDeleteIds.has(id)) continue;
    const localTx = localById.get(id);
    if (localTx && !mergedMap.has(id)) {
      mergedMap.set(id, localTx);
    }
  }

  return Array.from(mergedMap.values()).sort((a, b) => {
    const dateCmp = String(a.date || '').localeCompare(String(b.date || ''));
    if (dateCmp !== 0) return dateCmp;
    const tsCmp = String(a.timestamp || '').localeCompare(String(b.timestamp || ''));
    if (tsCmp !== 0) return tsCmp;
    return String(a.id).localeCompare(String(b.id));
  });
}

function loadInitialLocalTransactions(): Transaction[] {
  try {
    LEGACY_KEYS.forEach((key) => localStorage.removeItem(key));
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const parsed: Transaction[] = JSON.parse(saved);
      if (Array.isArray(parsed)) {
        let result = parsed;
        if (!localStorage.getItem(TC_UPDATE_FLAG)) {
          localStorage.setItem(TC_UPDATE_FLAG, '1');
          const updatedTC = INITIAL_TRANSACTIONS.filter((t) => t.register === 'ticket_counter');
          result = [...updatedTC, ...result.filter((t) => t && t.register !== 'ticket_counter')];
        }
        if (!localStorage.getItem(SM_UPDATE_FLAG)) {
          localStorage.setItem(SM_UPDATE_FLAG, '1');
          const updatedSM = INITIAL_TRANSACTIONS.filter((t) => t.register === 'supermarket');
          result = [...result.filter((t) => t && t.register !== 'supermarket'), ...updatedSM];
        }
        if (!localStorage.getItem(TC_DEC09_UPDATE_FLAG)) {
          localStorage.setItem(TC_DEC09_UPDATE_FLAG, '1');
          const existingIds = new Set(result.map((t) => t?.id));
          const toAdd = DEC_09_TICKET_COUNTER_ENTRIES.filter((entry) => {
            if (existingIds.has(entry.id)) return false;
            const dup = findDuplicateMatches(entry, result);
            return dup.exact.length === 0 && dup.possible.length === 0;
          });
          if (toAdd.length > 0) {
            result = [...result, ...toAdd];
          }
        }
        return result;
      }
      return parsed;
    }
    localStorage.setItem(TC_UPDATE_FLAG, '1');
    localStorage.setItem(TC_DEC09_UPDATE_FLAG, '1');
    localStorage.setItem(SM_UPDATE_FLAG, '1');
  } catch (e) {
    console.error('Error loading saved transactions:', e);
  }
  return INITIAL_TRANSACTIONS;
}

export default function App() {
  const [activeTab, setActiveTab] = useState('dashboard');
  const [localTransactions, setLocalTransactions] = useState<Transaction[]>(loadInitialLocalTransactions);
  const [cloudTransactions, setCloudTransactions] = useState<Transaction[]>([]);

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [accountReady, setAccountReady] = useState(false);
  const [seededDefaultLedger, setSeededDefaultLedger] = useState<boolean>(true);
  const [cloudSyncedOnce, setCloudSyncedOnce] = useState(false);
  const [isCloudBusy, setIsCloudBusy] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [fatalError, setFatalError] = useState<Error | null>(null);
  const [pendingSyncVersion, setPendingSyncVersion] = useState(0);

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [isOnline, setIsOnline] = useState(navigator.onLine);

  const [deviceSyncDismissed, setDeviceSyncDismissed] = useState<boolean>(() => {
    try {
      return Boolean(sessionStorage.getItem(DEVICE_SYNC_DISMISSED_KEY));
    } catch {
      return false;
    }
  });

  const localTransactionsRef = useRef<Transaction[]>(localTransactions);
  localTransactionsRef.current = localTransactions;

  const cloudTransactionsRef = useRef<Transaction[]>(cloudTransactions);
  cloudTransactionsRef.current = cloudTransactions;

  const seededDefaultLedgerRef = useRef<boolean>(seededDefaultLedger);
  seededDefaultLedgerRef.current = seededDefaultLedger;

  const pendingUpsertsRef = useRef<Set<string>>(loadPendingIdSet(PENDING_UPSERTS_KEY));
  const pendingDeletesRef = useRef<Set<string>>(loadPendingIdSet(PENDING_DELETES_KEY));
  const pendingSwitchExtrasRef = useRef<Transaction[]>([]);
  const isFlushingPendingRef = useRef(false);

  const commitLocalTransactions = useCallback((next: Transaction[]) => {
    localTransactionsRef.current = next;
    setLocalTransactions(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch (e) {
      console.error('Error saving transactions locally:', e);
    }
  }, []);

  const markPendingUpserts = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    for (const id of ids) {
      pendingUpsertsRef.current.add(id);
      pendingDeletesRef.current.delete(id);
    }
    persistPendingIdSet(PENDING_UPSERTS_KEY, pendingUpsertsRef.current);
    persistPendingIdSet(PENDING_DELETES_KEY, pendingDeletesRef.current);
    setPendingSyncVersion((v) => v + 1);
  }, []);

  const clearPendingUpserts = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    let changed = false;
    for (const id of ids) {
      if (pendingUpsertsRef.current.delete(id)) changed = true;
    }
    if (changed) {
      persistPendingIdSet(PENDING_UPSERTS_KEY, pendingUpsertsRef.current);
      setPendingSyncVersion((v) => v + 1);
    }
  }, []);

  const markPendingDeletes = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    for (const id of ids) {
      pendingDeletesRef.current.add(id);
      pendingUpsertsRef.current.delete(id);
    }
    persistPendingIdSet(PENDING_UPSERTS_KEY, pendingUpsertsRef.current);
    persistPendingIdSet(PENDING_DELETES_KEY, pendingDeletesRef.current);
    setPendingSyncVersion((v) => v + 1);
  }, []);

  const clearPendingDeletes = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    let changed = false;
    for (const id of ids) {
      if (pendingDeletesRef.current.delete(id)) changed = true;
    }
    if (changed) {
      persistPendingIdSet(PENDING_DELETES_KEY, pendingDeletesRef.current);
      setPendingSyncVersion((v) => v + 1);
    }
  }, []);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(localTransactions));
    } catch (e) {
      console.error('Error saving transactions locally:', e);
    }
  }, [localTransactions]);

  const autoAuthAttemptedRef = useRef(false);

  // Firebase Auth listener with silent automatic anonymous connection
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (!firebaseUser) {
        setAccountReady(false);
        setCloudTransactions([]);
        setCloudSyncedOnce(false);
        setSeededDefaultLedger(true);

        if (!autoAuthAttemptedRef.current) {
          autoAuthAttemptedRef.current = true;
          void signInAnonymously(auth).catch((err) => {
            const code = (err as { code?: string })?.code || '';
            if (
              code !== 'auth/operation-not-allowed' &&
              code !== 'auth/admin-restricted-operation'
            ) {
              console.warn('Auto cloud auth skipped:', code || err);
            }
          });
        }
      }
    });
    return unsubscribe;
  }, []);

  // Ensure /users/{uid} account sentinel document exists, then attach live onSnapshot
  const uid = user?.uid;
  useEffect(() => {
    if (!authReady || !uid) return;
    let active = true;
    let unsubscribeSnapshot: (() => void) | undefined;

    (async () => {
      try {
        setIsCloudBusy(true);
        const { seededDefaultLedger: alreadySeeded } = await ensureUserAccountDoc(uid);
        if (!active) return;
        seededDefaultLedgerRef.current = alreadySeeded;
        setSeededDefaultLedger(alreadySeeded);
        setAccountReady(true);

        unsubscribeSnapshot = subscribeUserTransactions(
          uid,
          (items) => {
            if (!active) return;
            setCloudTransactions(items);
            cloudTransactionsRef.current = items;
            setCloudSyncedOnce(true);
            setIsCloudBusy(false);

            let currentLocal = localTransactionsRef.current;

            // Merge any custom local entries carried over when switching from anonymous session to Google account
            if (pendingSwitchExtrasRef.current.length > 0) {
              const cloudIds = new Set(items.map((t) => t.id));
              const extrasToKeep = pendingSwitchExtrasRef.current.filter((t) => t && t.id && !cloudIds.has(t.id));
              pendingSwitchExtrasRef.current = [];
              if (extrasToKeep.length > 0) {
                currentLocal = [...currentLocal, ...extrasToKeep];
                markPendingUpserts(extrasToKeep.map((t) => t.id));
              }
            }

            // If the account was not marked seeded yet and Firestore only has partial/no rows
            // (e.g., an entry was saved before initial seed), preserve existing local rows and mark them to sync
            if (!seededDefaultLedgerRef.current && items.length > 0 && currentLocal.length > items.length) {
              const cloudIdSet = new Set(items.map((t) => t.id));
              const missingLocalIds = currentLocal
                .filter((t) => t && t.id && !cloudIdSet.has(t.id) && !pendingDeletesRef.current.has(t.id))
                .map((t) => t.id);
              if (missingLocalIds.length > 0) {
                markPendingUpserts(missingLocalIds);
              }
              const merged = mergeTransactionsWithPending(
                items,
                currentLocal,
                pendingUpsertsRef.current,
                pendingDeletesRef.current
              );
              commitLocalTransactions(merged);
              return;
            }

            if (items.length > 0 || seededDefaultLedgerRef.current) {
              const merged = mergeTransactionsWithPending(
                items,
                currentLocal,
                pendingUpsertsRef.current,
                pendingDeletesRef.current
              );
              commitLocalTransactions(merged);
            }
          },
          (err) => {
            if (!active) return;
            setIsCloudBusy(false);
            setFatalError(err);
          }
        );
      } catch (err) {
        if (!active) return;
        setIsCloudBusy(false);
        setFatalError(err instanceof Error ? err : new Error(String(err)));
      }
    })();

    return () => {
      active = false;
      if (unsubscribeSnapshot) {
        unsubscribeSnapshot();
      }
    };
  }, [authReady, uid, commitLocalTransactions, markPendingUpserts]);

  // Automatically flush any pending local upserts/deletes once Cloud Firestore is ready
  useEffect(() => {
    if (!uid || !accountReady || !cloudSyncedOnce || !isOnline) return;
    if (isFlushingPendingRef.current) return;

    const pendingUps = Array.from(pendingUpsertsRef.current);
    const pendingDels = Array.from(pendingDeletesRef.current);
    if (pendingUps.length === 0 && pendingDels.length === 0) return;

    let cancelled = false;
    isFlushingPendingRef.current = true;

    (async () => {
      setIsCloudBusy(true);
      try {
        const currentLocal = localTransactionsRef.current;
        const needsInitialSeed = !seededDefaultLedgerRef.current && cloudTransactionsRef.current.length === 0;

        if (needsInitialSeed && currentLocal.length > 0) {
          const allLocalClean = currentLocal.filter((t) => t && !pendingDeletesRef.current.has(t.id));
          await batchSaveTransactionsToFirestore(uid, allLocalClean, true);
          if (cancelled) return;
          seededDefaultLedgerRef.current = true;
          setSeededDefaultLedger(true);
          clearPendingUpserts(allLocalClean.map((t) => t.id));
        } else if (pendingUps.length > 0) {
          const localMap = new Map(currentLocal.map((t) => [t.id, t]));
          const txsToUpload = pendingUps
            .map((id) => localMap.get(id))
            .filter((t): t is Transaction => Boolean(t));

          const shouldMarkSeeded = !seededDefaultLedgerRef.current;
          if (txsToUpload.length > 0) {
            await batchSaveTransactionsToFirestore(uid, txsToUpload, shouldMarkSeeded);
            if (cancelled) return;
            if (shouldMarkSeeded) {
              seededDefaultLedgerRef.current = true;
              setSeededDefaultLedger(true);
            }
            clearPendingUpserts(txsToUpload.map((t) => t.id));
          } else {
            clearPendingUpserts(pendingUps);
          }
        }

        if (pendingDels.length > 0) {
          await batchDeleteTransactionsInFirestore(uid, pendingDels);
          if (cancelled) return;
          clearPendingDeletes(pendingDels);
        }

        setAuthNotice(null);
      } catch (err) {
        if (isFatalCloudError(err)) {
          setFatalError(err instanceof Error ? err : new Error(String(err)));
        } else {
          setAuthNotice('Changes saved locally and will automatically sync to Cloud Database when connection stabilizes.');
        }
      } finally {
        isFlushingPendingRef.current = false;
        if (!cancelled) setIsCloudBusy(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [uid, accountReady, cloudSyncedOnce, isOnline, pendingSyncVersion, clearPendingUpserts, clearPendingDeletes]);

  // One-time backfill of Dec 09 Ticket Counter entries for already-seeded Cloud accounts
  const dec09CloudSyncStartedRef = useRef(false);
  useEffect(() => {
    if (!uid || !accountReady || !cloudSyncedOnce || !seededDefaultLedger || !isOnline) return;
    if (dec09CloudSyncStartedRef.current) return;
    if (cloudTransactions.length === 0) return;

    let alreadyRan = false;
    try {
      alreadyRan = Boolean(localStorage.getItem(TC_DEC09_CLOUD_FLAG));
    } catch {
      alreadyRan = false;
    }
    if (alreadyRan) return;

    const cloudIds = new Set(cloudTransactions.map((t) => t.id));
    const missingEntries = DEC_09_TICKET_COUNTER_ENTRIES.filter((entry) => {
      if (cloudIds.has(entry.id)) return false;
      const dup = findDuplicateMatches(entry, cloudTransactions);
      return dup.exact.length === 0 && dup.possible.length === 0;
    });

    try {
      localStorage.setItem(TC_DEC09_CLOUD_FLAG, '1');
    } catch {
      // Ignore storage errors
    }

    if (missingEntries.length === 0) return;
    dec09CloudSyncStartedRef.current = true;

    (async () => {
      setIsCloudBusy(true);
      try {
        await batchSaveTransactionsToFirestore(uid, missingEntries, false);
        setSyncMessage(`Updated ${missingEntries.length} Ticket Counter entries (09-Dec-26) in Cloud Database.`);
      } catch (err) {
        dec09CloudSyncStartedRef.current = false;
        try {
          localStorage.removeItem(TC_DEC09_CLOUD_FLAG);
        } catch {
          // Ignore
        }
        if (isFatalCloudError(err)) {
          setFatalError(err instanceof Error ? err : new Error(String(err)));
        }
      } finally {
        setIsCloudBusy(false);
      }
    })();
  }, [uid, accountReady, cloudSyncedOnce, seededDefaultLedger, isOnline, cloudTransactions]);

  const handleSignIn = useCallback(async () => {
    setAuthNotice(null);
    try {
      if (auth.currentUser && auth.currentUser.isAnonymous) {
        try {
          await linkWithPopup(auth.currentUser, googleProvider);
          setSyncMessage('Linked your Google Account for live cross-PC Cloud sync.');
          return;
        } catch (linkErr) {
          const linkCode = (linkErr as { code?: string })?.code || '';
          if (linkCode !== 'auth/credential-already-in-use') {
            throw linkErr;
          }
          // Preserve custom entries added on this PC while anonymous before switching to the existing Google account
          pendingSwitchExtrasRef.current = localTransactionsRef.current.filter(
            (t) => t && t.id && !INITIAL_ID_SET.has(t.id)
          );
        }
      }
      await signInWithPopup(auth, googleProvider);
      setSyncMessage('Signed in to Google Account — live cross-PC sync is now active.');
    } catch (err) {
      pendingSwitchExtrasRef.current = [];
      const code = (err as { code?: string })?.code || '';
      const msg = err instanceof Error ? err.message : 'Unable to sign in with Google.';
      if (code === 'auth/popup-closed-by-user' || msg.includes('popup-closed-by-user')) {
        return;
      }
      if (code === 'auth/unauthorized-domain' || msg.includes('unauthorized-domain')) {
        const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
        setAuthNotice(
          `Add "${host}" under Firebase Console → Authentication → Settings → Authorized domains to enable Google Sign-In here (or enable Anonymous sign-in for automatic zero-login sync).`
        );
        return;
      }
      setAuthNotice(msg);
    }
  }, []);

  const handleSignOut = useCallback(async () => {
    setAuthNotice(null);
    setSyncMessage(null);
    await signOut(auth);
  }, []);

  const [tcCloudUpdated, setTcCloudUpdated] = useState<boolean>(() => {
    try {
      return Boolean(localStorage.getItem(TC_CLOUD_UPDATE_FLAG));
    } catch {
      return false;
    }
  });

  const handleSyncLocalLedgerToCloud = useCallback(async () => {
    if (!uid || !accountReady) return;
    const sourceToUpload = localTransactionsRef.current.length > 0 ? localTransactionsRef.current : INITIAL_TRANSACTIONS;
    setIsCloudBusy(true);
    try {
      await batchSaveTransactionsToFirestore(uid, sourceToUpload, !seededDefaultLedgerRef.current);
      seededDefaultLedgerRef.current = true;
      setSeededDefaultLedger(true);
      clearPendingUpserts(sourceToUpload.map((t) => t.id));
      try {
        localStorage.setItem(TC_CLOUD_UPDATE_FLAG, '1');
      } catch {
        // Ignore storage errors
      }
      setTcCloudUpdated(true);
      setSyncMessage(`Saved ${sourceToUpload.length} entries to Cloud Database.`);
    } catch (err) {
      if (isFatalCloudError(err)) {
        setFatalError(err instanceof Error ? err : new Error(String(err)));
      } else {
        setAuthNotice(err instanceof Error ? err.message : 'Failed to sync entries to Cloud Database.');
      }
    } finally {
      setIsCloudBusy(false);
    }
  }, [uid, accountReady, clearPendingUpserts]);

  const handleReplaceTicketCounterInCloud = useCallback(async () => {
    if (!uid || !accountReady) return;
    const oldCloudTcIds = cloudTransactions
      .filter((t) => t.register === 'ticket_counter')
      .map((t) => t.id);
    const updatedTcEntries = INITIAL_TRANSACTIONS.filter((t) => t.register === 'ticket_counter');
    setIsCloudBusy(true);
    try {
      if (oldCloudTcIds.length > 0) {
        await batchDeleteTransactionsInFirestore(uid, oldCloudTcIds);
      }
      await batchSaveTransactionsToFirestore(uid, updatedTcEntries, false);
      try {
        localStorage.setItem(TC_CLOUD_UPDATE_FLAG, '1');
      } catch {
        // Ignore storage errors
      }
      setTcCloudUpdated(true);
      setSyncMessage(
        `Replaced all old Ticket Counter entries with ${updatedTcEntries.length} updated Dec 1–8 entries (+799.89 AED balance).`
      );
    } catch (err) {
      if (isFatalCloudError(err)) {
        setFatalError(err instanceof Error ? err : new Error(String(err)));
      } else {
        setAuthNotice(err instanceof Error ? err.message : 'Unable to update Ticket Counter entries in Cloud Database.');
      }
    } finally {
      setIsCloudBusy(false);
    }
  }, [uid, accountReady, cloudTransactions]);

  // Active dataset: merge Cloud Firestore with any pending local mutations so entries never vanish
  const transactions =
    user && cloudSyncedOnce && (cloudTransactions.length > 0 || seededDefaultLedger)
      ? mergeTransactionsWithPending(
          cloudTransactions,
          localTransactions,
          pendingUpsertsRef.current,
          pendingDeletesRef.current
        )
      : localTransactions;

  const cloudHasOutdatedTicketCounter =
    Boolean(user && accountReady && cloudSyncedOnce) &&
    !tcCloudUpdated &&
    cloudTransactions.some((t) => t.register === 'ticket_counter') &&
    !cloudTransactions.some((t) => t.id === 'tc_pay_68');

  const handleClearTransactions = async (targetRegister: 'ticket_counter' | 'supermarket' | 'all') => {
    const base = targetRegister === 'all' ? transactions : localTransactionsRef.current;
    const idsToDelete = transactions
      .filter((t) => targetRegister === 'all' || t.register === targetRegister)
      .map((t) => t.id);

    const remaining =
      targetRegister === 'all'
        ? []
        : base.filter((t) => t.register !== targetRegister);

    commitLocalTransactions(remaining);
    markPendingDeletes(idsToDelete);

    if (uid && accountReady && cloudSyncedOnce) {
      setIsCloudBusy(true);
      try {
        const needsInitialSeed = !seededDefaultLedgerRef.current && cloudTransactionsRef.current.length === 0;
        if (needsInitialSeed) {
          await batchSaveTransactionsToFirestore(uid, remaining, true);
          seededDefaultLedgerRef.current = true;
          setSeededDefaultLedger(true);
        }
        if (idsToDelete.length > 0) {
          await batchDeleteTransactionsInFirestore(uid, idsToDelete);
        }
        clearPendingDeletes(idsToDelete);
      } catch (err) {
        if (isFatalCloudError(err)) {
          setFatalError(err instanceof Error ? err : new Error(String(err)));
        } else {
          setAuthNotice('Cleared locally; Cloud deletion queued until connection stabilizes.');
        }
      } finally {
        setIsCloudBusy(false);
      }
    }
  };

  const handleAddTransaction = async (
    txData: Omit<Transaction, 'id' | 'timestamp' | 'status' | 'journalEntries'>
  ) => {
    const newTx: Transaction = {
      ...txData,
      id: sanitizeId(`tx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`),
      timestamp: new Date().toISOString(),
      status: 'posted',
      journalEntries: generateJournalEntries(
        txData.type,
        txData.sourceAccount,
        txData.targetAccount,
        txData.amount
      ),
    };

    const nextLocal = [...localTransactionsRef.current, newTx];
    commitLocalTransactions(nextLocal);
    markPendingUpserts([newTx.id]);

    if (uid && accountReady && cloudSyncedOnce) {
      setIsCloudBusy(true);
      try {
        const needsInitialSeed =
          !seededDefaultLedgerRef.current && cloudTransactionsRef.current.length === 0;
        if (needsInitialSeed) {
          await batchSaveTransactionsToFirestore(uid, nextLocal, true);
          seededDefaultLedgerRef.current = true;
          setSeededDefaultLedger(true);
          clearPendingUpserts(nextLocal.map((t) => t.id));
        } else {
          await createTransactionInFirestore(uid, newTx);
          clearPendingUpserts([newTx.id]);
        }
      } catch (err) {
        if (isFatalCloudError(err)) {
          setFatalError(err instanceof Error ? err : new Error(String(err)));
        } else {
          setAuthNotice('Entry saved locally and queued to sync with Cloud Database.');
        }
      } finally {
        setIsCloudBusy(false);
      }
    }
  };

  const handleUpdateTransaction = async (id: string, updatedData: Partial<Transaction>) => {
    const existingTx = transactions.find((t) => t.id === id) || localTransactionsRef.current.find((t) => t.id === id);
    if (!existingTx) return;

    const updatedTx: Transaction = {
      ...existingTx,
      ...updatedData,
      journalEntries: generateJournalEntries(
        updatedData.type || existingTx.type,
        updatedData.sourceAccount || existingTx.sourceAccount,
        updatedData.targetAccount || existingTx.targetAccount,
        updatedData.amount !== undefined ? updatedData.amount : existingTx.amount
      ),
      history: [
        ...(existingTx.history || []),
        { timestamp: new Date().toISOString(), action: 'EDITED', changes: 'Transaction fields updated' },
      ],
    };

    const nextLocal = localTransactionsRef.current.some((t) => t.id === id)
      ? localTransactionsRef.current.map((t) => (t.id === id ? updatedTx : t))
      : [...localTransactionsRef.current, updatedTx];

    commitLocalTransactions(nextLocal);
    markPendingUpserts([id]);

    if (uid && accountReady && cloudSyncedOnce) {
      setIsCloudBusy(true);
      try {
        const needsInitialSeed =
          !seededDefaultLedgerRef.current && cloudTransactionsRef.current.length === 0;
        if (needsInitialSeed) {
          await batchSaveTransactionsToFirestore(uid, nextLocal, true);
          seededDefaultLedgerRef.current = true;
          setSeededDefaultLedger(true);
          clearPendingUpserts(nextLocal.map((t) => t.id));
        } else {
          await updateTransactionInFirestore(uid, existingTx, updatedData);
          clearPendingUpserts([id]);
        }
      } catch (err) {
        if (isFatalCloudError(err)) {
          setFatalError(err instanceof Error ? err : new Error(String(err)));
        } else {
          setAuthNotice('Edit saved locally and queued to sync with Cloud Database.');
        }
      } finally {
        setIsCloudBusy(false);
      }
    }
  };

  const handleReverseTransaction = async (id: string) => {
    const existingTx = transactions.find((t) => t.id === id) || localTransactionsRef.current.find((t) => t.id === id);
    if (!existingTx) return;

    const reversedTx: Transaction = {
      ...existingTx,
      status: 'reversed',
      history: [
        ...(existingTx.history || []),
        {
          timestamp: new Date().toISOString(),
          action: 'REVERSED',
          changes: 'Transaction reversed for audit correctness',
        },
      ],
    };

    const nextLocal = localTransactionsRef.current.some((t) => t.id === id)
      ? localTransactionsRef.current.map((t) => (t.id === id ? reversedTx : t))
      : [...localTransactionsRef.current, reversedTx];

    commitLocalTransactions(nextLocal);
    markPendingUpserts([id]);

    if (uid && accountReady && cloudSyncedOnce) {
      setIsCloudBusy(true);
      try {
        const needsInitialSeed =
          !seededDefaultLedgerRef.current && cloudTransactionsRef.current.length === 0;
        if (needsInitialSeed) {
          await batchSaveTransactionsToFirestore(
            uid,
            nextLocal.map((t) => (t.id === id ? { ...t, status: 'posted' as const } : t)),
            true
          );
          await reverseTransactionInFirestore(uid, existingTx);
          seededDefaultLedgerRef.current = true;
          setSeededDefaultLedger(true);
          clearPendingUpserts(nextLocal.map((t) => t.id));
        } else {
          await reverseTransactionInFirestore(uid, existingTx);
          clearPendingUpserts([id]);
        }
      } catch (err) {
        if (isFatalCloudError(err)) {
          setFatalError(err instanceof Error ? err : new Error(String(err)));
        } else {
          setAuthNotice('Reversal saved locally and queued to sync with Cloud Database.');
        }
      } finally {
        setIsCloudBusy(false);
      }
    }
  };

  const handleDeleteTransaction = async (id: string) => {
    const nextLocal = localTransactionsRef.current.filter((t) => t.id !== id);
    commitLocalTransactions(nextLocal);
    markPendingDeletes([id]);

    if (uid && accountReady && cloudSyncedOnce) {
      setIsCloudBusy(true);
      try {
        const needsInitialSeed =
          !seededDefaultLedgerRef.current && cloudTransactionsRef.current.length === 0;
        if (needsInitialSeed) {
          await batchSaveTransactionsToFirestore(uid, nextLocal, true);
          seededDefaultLedgerRef.current = true;
          setSeededDefaultLedger(true);
        } else {
          await deleteTransactionInFirestore(uid, id);
        }
        clearPendingDeletes([id]);
      } catch (err) {
        if (isFatalCloudError(err)) {
          setFatalError(err instanceof Error ? err : new Error(String(err)));
        } else {
          setAuthNotice('Delete queued to sync with Cloud Database.');
        }
      } finally {
        setIsCloudBusy(false);
      }
    }
  };

  const handleImportTransactions = async (imported: Partial<Transaction>[]) => {
    const baseTime = Date.now();
    const formatted: Transaction[] = imported.map((imp, idx) => ({
      id: sanitizeId(`imp_${baseTime}_${idx}`),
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

    const nextLocal = [...localTransactionsRef.current, ...formatted];
    commitLocalTransactions(nextLocal);
    markPendingUpserts(formatted.map((t) => t.id));

    if (uid && accountReady && cloudSyncedOnce && formatted.length > 0) {
      setIsCloudBusy(true);
      try {
        const needsInitialSeed =
          !seededDefaultLedgerRef.current && cloudTransactionsRef.current.length === 0;
        if (needsInitialSeed) {
          await batchSaveTransactionsToFirestore(uid, nextLocal, true);
          seededDefaultLedgerRef.current = true;
          setSeededDefaultLedger(true);
          clearPendingUpserts(nextLocal.map((t) => t.id));
        } else {
          await batchSaveTransactionsToFirestore(uid, formatted, false);
          clearPendingUpserts(formatted.map((t) => t.id));
        }
      } catch (err) {
        if (isFatalCloudError(err)) {
          setFatalError(err instanceof Error ? err : new Error(String(err)));
        } else {
          setAuthNotice('Imported entries saved locally and queued to sync with Cloud Database.');
        }
      } finally {
        setIsCloudBusy(false);
      }
    }
  };

  const handleExportExcel = () => {
    void exportToExcel(transactions);
  };

  const handleSaveBankPaymentBatch = async (entries: Transaction[]) => {
    if (entries.length === 0) return;
    const sanitizedEntries = entries.map((tx) => ({
      ...tx,
      id: sanitizeId(tx.id),
      register: 'bank_payment' as const,
    }));

    const baseLocal = localTransactionsRef.current.length > 0 ? localTransactionsRef.current : INITIAL_TRANSACTIONS;
    const mergedWithLocal = [...baseLocal, ...sanitizedEntries];

    commitLocalTransactions(mergedWithLocal);
    markPendingUpserts(sanitizedEntries.map((t) => t.id));

    if (uid && accountReady && cloudSyncedOnce) {
      setIsCloudBusy(true);
      try {
        const needsInitialSeed =
          !seededDefaultLedgerRef.current && cloudTransactionsRef.current.length === 0;
        if (needsInitialSeed) {
          await batchSaveTransactionsToFirestore(uid, mergedWithLocal, true);
          seededDefaultLedgerRef.current = true;
          setSeededDefaultLedger(true);
          clearPendingUpserts(mergedWithLocal.map((t) => t.id));
        } else {
          await batchSaveTransactionsToFirestore(uid, sanitizedEntries, false);
          clearPendingUpserts(sanitizedEntries.map((t) => t.id));
        }
      } catch (err) {
        if (isFatalCloudError(err)) {
          setFatalError(err instanceof Error ? err : new Error(String(err)));
        } else {
          setAuthNotice('Bank payments saved locally and queued to sync with Cloud Database.');
        }
      } finally {
        setIsCloudBusy(false);
      }
    }
  };

  const handleApplyExcelReconciliation = async (payload: ReconciliationApprovalPayload) => {
    const sanitizedAdds = payload.toAdd.map((tx) => ({
      ...tx,
      id: sanitizeId(tx.id),
    }));
    const updateMap = new Map(
      payload.toUpdate.map((u) => [u.existingTx.id, u.updatedData])
    );
    const deleteSet = new Set(payload.toDeleteIds);

    const baseList = localTransactionsRef.current;
    const updated = baseList
      .filter((t) => !deleteSet.has(t.id))
      .map((t) => {
        const patch = updateMap.get(t.id);
        if (!patch) return t;
        return {
          ...t,
          ...patch,
          journalEntries: generateJournalEntries(
            patch.type || t.type,
            patch.sourceAccount || t.sourceAccount,
            patch.targetAccount || t.targetAccount,
            patch.amount !== undefined ? patch.amount : t.amount
          ),
          history: [
            ...(t.history || []),
            {
              timestamp: new Date().toISOString(),
              action: 'RECONCILED',
              changes: 'Approved update from Excel reconciliation',
            },
          ],
        };
      });
    const nextLocal = [...updated, ...sanitizedAdds];

    commitLocalTransactions(nextLocal);
    markPendingUpserts([
      ...sanitizedAdds.map((t) => t.id),
      ...payload.toUpdate.map((u) => u.existingTx.id),
    ]);
    markPendingDeletes(payload.toDeleteIds);

    if (uid && accountReady && cloudSyncedOnce) {
      setIsCloudBusy(true);
      try {
        const needsInitialSeed =
          !seededDefaultLedgerRef.current && cloudTransactionsRef.current.length === 0;
        if (needsInitialSeed) {
          await batchSaveTransactionsToFirestore(uid, nextLocal, true);
          seededDefaultLedgerRef.current = true;
          setSeededDefaultLedger(true);
          clearPendingUpserts(nextLocal.map((t) => t.id));
          clearPendingDeletes(payload.toDeleteIds);
        } else {
          await batchApplyReconciliationToFirestore(uid, {
            toAdd: sanitizedAdds,
            toUpdate: payload.toUpdate,
            toDeleteIds: payload.toDeleteIds,
          });
          clearPendingUpserts([
            ...sanitizedAdds.map((t) => t.id),
            ...payload.toUpdate.map((u) => u.existingTx.id),
          ]);
          clearPendingDeletes(payload.toDeleteIds);
        }
      } catch (err) {
        if (isFatalCloudError(err)) {
          setFatalError(err instanceof Error ? err : new Error(String(err)));
        } else {
          setAuthNotice('Reconciliation changes saved locally and queued to sync with Cloud Database.');
        }
      } finally {
        setIsCloudBusy(false);
      }
    }
  };

  if (fatalError) {
    throw fatalError;
  }

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 font-sans antialiased selection:bg-emerald-500 selection:text-white pb-12 overflow-x-hidden">
      <Navbar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        onOpenAddModal={() => {
          setEditingTransaction(null);
          setIsAddModalOpen(true);
        }}
        onOpenImportModal={() => setIsImportModalOpen(true)}
        onExportExcel={handleExportExcel}
        isOnline={isOnline}
        onRunTests={() => setActiveTab('audit_tests')}
        user={user}
        authReady={authReady}
        isCloudBusy={isCloudBusy}
        onSignIn={handleSignIn}
        onSignOut={handleSignOut}
      />

      <main className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 mt-4 sm:mt-6 space-y-4">
        {/* Device-Only vs Cross-PC Sync clarity banner for Anonymous sessions */}
        {authReady && user?.isAnonymous && !deviceSyncDismissed && (
          <div className="bg-amber-50 border border-amber-200 text-amber-950 rounded-2xl px-4 py-3 text-xs sm:text-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 shadow-sm">
            <div className="flex items-start gap-2.5">
              <Laptop className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold text-amber-950">
                  This PC is in Device-Only Cloud Mode (not synced with your other PC)
                </div>
                <p className="text-xs text-amber-800 mt-0.5">
                  Automatic zero-login sync keeps a separate database per browser. To see entries made on your other PC, connect the <strong>same Google Account</strong> on both PCs.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
              <button
                type="button"
                onClick={handleSignIn}
                className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs transition shadow-sm"
              >
                Sync Across PCs (Google)
              </button>
              <button
                type="button"
                onClick={() => {
                  setDeviceSyncDismissed(true);
                  try {
                    sessionStorage.setItem(DEVICE_SYNC_DISMISSED_KEY, '1');
                  } catch {
                    // Ignore storage error
                  }
                }}
                className="px-2.5 py-2 rounded-xl text-xs font-semibold text-amber-800 hover:bg-amber-100 transition"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {/* Dismissible Cloud Auth notice shown only if user manually triggers Google Sync and hits an error */}
        {authNotice && (
          <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-xl px-4 py-3 text-xs sm:text-sm flex items-start justify-between gap-3">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>{authNotice}</span>
            </div>
            <button
              type="button"
              onClick={() => setAuthNotice(null)}
              className="text-xs font-semibold text-amber-800 hover:underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {cloudHasOutdatedTicketCounter && (
          <div className="bg-amber-950 text-white rounded-2xl p-4 sm:p-5 border border-amber-700 shadow-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-start sm:items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-300 flex items-center justify-center shrink-0">
                <CloudUpload className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-white">
                  Updated Dec 1–8 Ticket Counter Data Ready (+799.89 AED Positive Balance)
                </h3>
                <p className="text-xs text-amber-200">
                  Your Cloud Database still has the previous Dec 1–7 Ticket Counter entries (-436.66 AED). Tap to remove all old Ticket Counter entries and load the 88 updated entries while keeping Supermarket intact.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={isCloudBusy}
              onClick={handleReplaceTicketCounterInCloud}
              className="inline-flex items-center justify-center px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-60 text-slate-950 font-bold text-xs sm:text-sm transition shrink-0"
            >
              {isCloudBusy ? (
                <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
              ) : (
                <CloudUpload className="w-4 h-4 mr-1.5" />
              )}
              Update Cloud Ticket Counter
            </button>
          </div>
        )}

        {authReady && user && cloudSyncedOnce && cloudTransactions.length === 0 && !seededDefaultLedger && (
          <div className="bg-emerald-950 text-white rounded-2xl p-4 sm:p-5 border border-emerald-800 shadow-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-start sm:items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0">
                <CloudUpload className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-white">
                  Save Your {localTransactions.length || INITIAL_TRANSACTIONS.length} Desert Extreme Entries to Cloud Database
                </h3>
                <p className="text-xs text-emerald-200">
                  Your cloud database is connected. Tap once to upload your Ticket Counter and Supermarket ledger entries into Firestore.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={isCloudBusy}
              onClick={handleSyncLocalLedgerToCloud}
              className="inline-flex items-center justify-center px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 font-bold text-xs sm:text-sm transition shrink-0"
            >
              {isCloudBusy ? (
                <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
              ) : (
                <CloudUpload className="w-4 h-4 mr-1.5" />
              )}
              Save All Entries to Database
            </button>
          </div>
        )}

        {syncMessage && (
          <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl px-4 py-2.5 text-xs sm:text-sm flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span className="font-medium">{syncMessage}</span>
            </div>
            <button
              type="button"
              onClick={() => setSyncMessage(null)}
              className="text-xs font-semibold text-emerald-700 hover:underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {activeTab === 'dashboard' && (
          <DashboardView
            transactions={transactions}
            setActiveTab={setActiveTab}
            onOpenAddModal={() => {
              setEditingTransaction(null);
              setIsAddModalOpen(true);
            }}
          />
        )}

        {activeTab === 'ticket_counter' && (
          <CashbookView
            transactions={transactions}
            register="ticket_counter"
            onOpenAddModal={() => {
              setEditingTransaction(null);
              setIsAddModalOpen(true);
            }}
            onOpenEditModal={(tx) => {
              setEditingTransaction(tx);
              setIsAddModalOpen(true);
            }}
            onReverseTransaction={handleReverseTransaction}
            onDeleteTransaction={handleDeleteTransaction}
            onClearTransactions={handleClearTransactions}
          />
        )}

        {activeTab === 'supermarket' && (
          <CashbookView
            transactions={transactions}
            register="supermarket"
            onOpenAddModal={() => {
              setEditingTransaction(null);
              setIsAddModalOpen(true);
            }}
            onOpenEditModal={(tx) => {
              setEditingTransaction(tx);
              setIsAddModalOpen(true);
            }}
            onReverseTransaction={handleReverseTransaction}
            onDeleteTransaction={handleDeleteTransaction}
            onClearTransactions={handleClearTransactions}
          />
        )}

        {activeTab === 'all_transactions' && (
          <CashbookView
            transactions={transactions}
            register="all"
            onOpenAddModal={() => {
              setEditingTransaction(null);
              setIsAddModalOpen(true);
            }}
            onOpenEditModal={(tx) => {
              setEditingTransaction(tx);
              setIsAddModalOpen(true);
            }}
            onReverseTransaction={handleReverseTransaction}
            onDeleteTransaction={handleDeleteTransaction}
            onClearTransactions={handleClearTransactions}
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
            onDeleteTransaction={handleDeleteTransaction}
            isCloudBusy={isCloudBusy}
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
          />
        )}

        {activeTab === 'comprehensive_report' && (
          <ComprehensiveReportView transactions={transactions} />
        )}

        {activeTab === 'combined_expenses' && (
          <CombinedExpenseReportView transactions={transactions} />
        )}

        {(activeTab === 'reconciliation' || activeTab === 'excel_reconciliation') && (
          <ReconciliationView
            transactions={transactions}
            onAddTransaction={handleAddTransaction}
            onApplyExcelReconciliation={handleApplyExcelReconciliation}
            isCloudConnected={Boolean(user && accountReady)}
            isCloudBusy={isCloudBusy}
            initialMode={activeTab === 'excel_reconciliation' ? 'excel_db' : 'physical_cash'}
          />
        )}

        {activeTab === 'audit_tests' && <AuditTestReportView />}
      </main>

      <AddTransactionModal
        isOpen={isAddModalOpen}
        onClose={() => {
          setIsAddModalOpen(false);
          setEditingTransaction(null);
        }}
        onAddTransaction={handleAddTransaction}
        onUpdateTransaction={handleUpdateTransaction}
        onDeleteTransaction={handleDeleteTransaction}
        transactions={transactions}
        editingTransaction={editingTransaction}
      />

      <ExcelImportExportModal
        isOpen={isImportModalOpen}
        onClose={() => setIsImportModalOpen(false)}
        onImportTransactions={handleImportTransactions}
        onExportExcel={handleExportExcel}
        existingTransactions={transactions}
      />

      <OfflineIndicator />
    </div>
  );
}
