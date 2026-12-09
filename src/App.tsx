import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  linkWithPopup,
  onAuthStateChanged,
  signInAnonymously,
  signInWithPopup,
  signOut,
  User,
} from 'firebase/auth';
import { CloudUpload, Loader2, CheckCircle2, AlertCircle } from 'lucide-react';
import { Transaction } from './types/accounting';
import { generateJournalEntries, exportToExcel } from './utils/accountingEngine';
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
import { INITIAL_TRANSACTIONS } from './data/initialTransactions';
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
const TC_UPDATE_FLAG = 'cashledger_tc_updated_v13';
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
        return result;
      }
      return parsed;
    }
    localStorage.setItem(TC_UPDATE_FLAG, '1');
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

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [isOnline, setIsOnline] = useState(navigator.onLine);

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
        setSeededDefaultLedger(alreadySeeded);
        setAccountReady(true);

        unsubscribeSnapshot = subscribeUserTransactions(
          uid,
          (items) => {
            if (!active) return;
            setCloudTransactions(items);
            setCloudSyncedOnce(true);
            setIsCloudBusy(false);
            if (items.length > 0) {
              setLocalTransactions(items);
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
  }, [authReady, uid]);

  const handleSignIn = useCallback(async () => {
    setAuthNotice(null);
    try {
      if (auth.currentUser && auth.currentUser.isAnonymous) {
        try {
          await linkWithPopup(auth.currentUser, googleProvider);
          setSyncMessage('Linked your Google Account for cross-device Cloud sync.');
          return;
        } catch (linkErr) {
          const linkCode = (linkErr as { code?: string })?.code || '';
          if (linkCode !== 'auth/credential-already-in-use') {
            throw linkErr;
          }
        }
      }
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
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
    const sourceToUpload = localTransactions.length > 0 ? localTransactions : INITIAL_TRANSACTIONS;
    setIsCloudBusy(true);
    try {
      await batchSaveTransactionsToFirestore(uid, sourceToUpload, !seededDefaultLedger);
      setSeededDefaultLedger(true);
      try {
        localStorage.setItem(TC_CLOUD_UPDATE_FLAG, '1');
      } catch {
        // Ignore storage errors
      }
      setTcCloudUpdated(true);
      setSyncMessage(`Saved ${sourceToUpload.length} entries to Cloud Database.`);
    } catch (err) {
      setFatalError(err instanceof Error ? err : new Error(String(err)));
    } finally {
      setIsCloudBusy(false);
    }
  }, [uid, accountReady, localTransactions, seededDefaultLedger]);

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
      setFatalError(err instanceof Error ? err : new Error(String(err)));
    } finally {
      setIsCloudBusy(false);
    }
  }, [uid, accountReady, cloudTransactions]);

  // Active dataset: Cloud Firestore once cloud data exists or initial ledger is marked seeded; otherwise local ledger
  const transactions =
    user && cloudSyncedOnce && (cloudTransactions.length > 0 || seededDefaultLedger)
      ? cloudTransactions
      : localTransactions;

  const cloudHasOutdatedTicketCounter =
    Boolean(user && accountReady && cloudSyncedOnce) &&
    !tcCloudUpdated &&
    cloudTransactions.some((t) => t.register === 'ticket_counter') &&
    !cloudTransactions.some((t) => t.id === 'tc_pay_68');

  const handleClearTransactions = async (targetRegister: 'ticket_counter' | 'supermarket' | 'all') => {
    const idsToDelete = transactions
      .filter((t) => targetRegister === 'all' || t.register === targetRegister)
      .map((t) => t.id);

    if (targetRegister === 'all') {
      setLocalTransactions([]);
    } else {
      setLocalTransactions((prev) => prev.filter((t) => t.register !== targetRegister));
    }

    if (uid && accountReady && idsToDelete.length > 0) {
      setIsCloudBusy(true);
      try {
        await batchDeleteTransactionsInFirestore(uid, idsToDelete);
      } catch (err) {
        setFatalError(err instanceof Error ? err : new Error(String(err)));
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

    setLocalTransactions((prev) => [...prev, newTx]);

    if (uid && accountReady) {
      setIsCloudBusy(true);
      try {
        await createTransactionInFirestore(uid, newTx);
      } catch (err) {
        setFatalError(err instanceof Error ? err : new Error(String(err)));
      } finally {
        setIsCloudBusy(false);
      }
    }
  };

  const handleUpdateTransaction = async (id: string, updatedData: Partial<Transaction>) => {
    const existingTx = transactions.find((t) => t.id === id);

    setLocalTransactions((prev) =>
      prev.map((t) => {
        if (t.id === id) {
          return {
            ...t,
            ...updatedData,
            journalEntries: generateJournalEntries(
              updatedData.type || t.type,
              updatedData.sourceAccount || t.sourceAccount,
              updatedData.targetAccount || t.targetAccount,
              updatedData.amount !== undefined ? updatedData.amount : t.amount
            ),
            history: [
              ...(t.history || []),
              { timestamp: new Date().toISOString(), action: 'EDITED', changes: 'Transaction fields updated' },
            ],
          };
        }
        return t;
      })
    );

    if (uid && accountReady && existingTx) {
      setIsCloudBusy(true);
      try {
        await updateTransactionInFirestore(uid, existingTx, updatedData);
      } catch (err) {
        setFatalError(err instanceof Error ? err : new Error(String(err)));
      } finally {
        setIsCloudBusy(false);
      }
    }
  };

  const handleReverseTransaction = async (id: string) => {
    const existingTx = transactions.find((t) => t.id === id);

    setLocalTransactions((prev) =>
      prev.map((t) => {
        if (t.id === id) {
          return {
            ...t,
            status: 'reversed',
            history: [
              ...(t.history || []),
              {
                timestamp: new Date().toISOString(),
                action: 'REVERSED',
                changes: 'Transaction reversed for audit correctness',
              },
            ],
          };
        }
        return t;
      })
    );

    if (uid && accountReady && existingTx) {
      setIsCloudBusy(true);
      try {
        await reverseTransactionInFirestore(uid, existingTx);
      } catch (err) {
        setFatalError(err instanceof Error ? err : new Error(String(err)));
      } finally {
        setIsCloudBusy(false);
      }
    }
  };

  const handleDeleteTransaction = async (id: string) => {
    setLocalTransactions((prev) => prev.filter((t) => t.id !== id));

    if (uid && accountReady) {
      setIsCloudBusy(true);
      try {
        await deleteTransactionInFirestore(uid, id);
      } catch (err) {
        setFatalError(err instanceof Error ? err : new Error(String(err)));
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

    setLocalTransactions((prev) => [...prev, ...formatted]);

    if (uid && accountReady && formatted.length > 0) {
      setIsCloudBusy(true);
      try {
        await batchSaveTransactionsToFirestore(uid, formatted, false);
      } catch (err) {
        setFatalError(err instanceof Error ? err : new Error(String(err)));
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

    const needsInitialSeed =
      Boolean(uid && accountReady && cloudSyncedOnce && !seededDefaultLedger && cloudTransactions.length === 0);

    const baseLocal = localTransactions.length > 0 ? localTransactions : INITIAL_TRANSACTIONS;
    const mergedWithLocal = [...baseLocal, ...sanitizedEntries];

    setLocalTransactions((prev) => [...prev, ...sanitizedEntries]);

    if (uid && accountReady) {
      setIsCloudBusy(true);
      try {
        if (needsInitialSeed) {
          await batchSaveTransactionsToFirestore(uid, mergedWithLocal, true);
          setSeededDefaultLedger(true);
        } else {
          await batchSaveTransactionsToFirestore(uid, sanitizedEntries, false);
        }
      } catch (err) {
        setFatalError(err instanceof Error ? err : new Error(String(err)));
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

    setLocalTransactions((prev) => {
      const updated = prev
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
      return [...updated, ...sanitizedAdds];
    });

    if (uid && accountReady) {
      setIsCloudBusy(true);
      try {
        await batchApplyReconciliationToFirestore(uid, {
          toAdd: sanitizedAdds,
          toUpdate: payload.toUpdate,
          toDeleteIds: payload.toDeleteIds,
        });
      } catch (err) {
        setFatalError(err instanceof Error ? err : new Error(String(err)));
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
