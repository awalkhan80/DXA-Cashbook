import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Clock,
  CloudUpload,
  Database,
  Download,
  Edit3,
  Loader2,
  PlusCircle,
  RefreshCw,
  Search,
  ShieldCheck,
  WifiOff,
} from 'lucide-react';
import { CloudSaveStatus } from './Navbar';

interface TutorialViewProps {
  saveStatus: CloudSaveStatus;
  pendingSyncCount: number;
  isOnline: boolean;
  onOpenAddModal: () => void;
  onExportExcel: () => void;
  onCheckConnection: () => void;
  onSyncNow: () => void;
  onGoToRegister: (tab: string) => void;
}

interface GuideSection {
  id: string;
  number: string;
  title: string;
  shortLabel: string;
  summary: string;
  steps: string[];
  tip: string;
  visualType:
    | 'auto_save'
    | 'add_record'
    | 'edit_record'
    | 'confirm_saved'
    | 'offline_save'
    | 'auto_sync'
    | 'pending_badge'
    | 'error_recovery'
    | 'status_guide'
    | 'backup_export';
}

const GUIDE_SECTIONS: GuideSection[] = [
  {
    id: 'auto-saving',
    number: '01.',
    title: 'How Automatic Database Saving Works',
    shortLabel: 'Automatic Saving',
    summary:
      'Every entry you create, change, reverse, or delete saves automatically in the background to your shared Firebase Firestore cloud database. You never need to press a manual Sync button.',
    steps: [
      'Sign in once with your Google account on each computer—your browser stays signed in and reconnects automatically.',
      'As soon as you post a transaction, import a sheet, or finish an edit, the app immediately saves it to Firebase Firestore.',
      'Each save carries a unique transaction ID so clicking twice or losing signal mid-save never creates a duplicate entry.',
      'Other PCs signed in with the same Google account receive live updates in real time through Firebase Firestore.',
    ],
    tip: 'If internet drops while saving, your entry is never lost—it moves safely into the local Pending Sync queue until signal returns.',
    visualType: 'auto_save',
  },
  {
    id: 'add-record',
    number: '02.',
    title: 'How to Add a New Record',
    shortLabel: 'Add a Record',
    summary:
      'Record Ticket Counter receipts, Supermarket cash expenses, Counter Collections, or Bank Payments from any screen in a few seconds.',
    steps: [
      'Click the green "New Transaction" button at the top right (or "+ Add Entry" inside any Cashbook page).',
      'Choose the Register (Ticket Counter Cash, Supermarket Cash, or Bank Payment) and Transaction Type (Expense, Receipt, Transfer, etc.).',
      'Enter the Amount (AED), Date, Category, and a short Description.',
      'If a matching date, amount, and description already exists, a yellow Duplicate Entry Alert appears so you can double-check before posting.',
      'Click "Post Transaction" once. Wait briefly for the green "Saved Successfully" message to confirm database storage.',
    ],
    tip: 'You can also add specialized entries directly from "Bank & Collections", "Expenses (VAT)", or "Bank Payments" tabs—all save automatically.',
    visualType: 'add_record',
  },
  {
    id: 'edit-record',
    number: '03.',
    title: 'How to Edit an Existing Record',
    shortLabel: 'Edit a Record',
    summary:
      'Mistakes can be fixed directly in the ledger while keeping a full audit history of every change.',
    steps: [
      'Open "Cashbooks" and choose Ticket Counter, Supermarket, or All Transactions (or open "Bank Payments" for bank transfers).',
      'Find the row you want to change and click the blue Pencil (Edit) icon.',
      'Update the date, amount, category, or description, then click "Save Changes".',
      'If another PC edited that exact same row seconds earlier, the app alerts you with both versions so neither person’s edit is overwritten silently.',
    ],
    tip: 'For audit safety, you can also click the yellow Reverse arrow icon to mark a posted entry as reversed instead of deleting history.',
    visualType: 'edit_record',
  },
  {
    id: 'confirm-saved',
    number: '04.',
    title: 'How to Confirm That Information Has Been Saved',
    shortLabel: 'Confirm Saved',
    summary:
      'The application never shows a success message until Firebase Firestore actually confirms your record was stored on the server.',
    steps: [
      'While writing, the top status pill briefly displays "Saving..." with a spinner.',
      'As soon as the database confirms storage, a green "Saved Successfully" badge and confirmation banner appear.',
      'The new entry immediately shows up in the table without a "Pending Sync" tag, and the cash balance updates automatically.',
      'If you see "Pending Sync" instead of "Saved Successfully", your work is stored locally on your PC and still waiting to upload.',
    ],
    tip: 'Always look for "Saved Successfully" or "Connected" (with no "Pending Sync" tag on the row) before closing a shared PC during busy shifts.',
    visualType: 'confirm_saved',
  },
  {
    id: 'offline-saving',
    number: '05.',
    title: 'How Offline Saving Works',
    shortLabel: 'Offline Saving',
    summary:
      'If Wi-Fi or mobile internet disconnects, you can keep recording cash entries normally without stopping counter operations.',
    steps: [
      'When internet disconnects, the header indicator automatically switches to amber "Offline".',
      'Continue adding, editing, or deleting entries as usual using the same forms.',
      'Instead of discarding your work or blocking the screen, the app stores every change safely in a persistent local Pending Sync queue inside your browser.',
      'Even if you refresh the page or close the browser while offline, your queued entries remain safely stored on that computer.',
    ],
    tip: 'Balances shown on screen update immediately to include your offline entries so cashiers know the true drawer total right away.',
    visualType: 'offline_save',
  },
  {
    id: 'auto-sync',
    number: '06.',
    title: 'How Automatic Synchronization Works',
    shortLabel: 'Auto-Sync',
    summary:
      'When internet returns or a temporary server pause clears, pending entries upload automatically in order without creating duplicates.',
    steps: [
      'The moment internet reconnects, the app detects the active network and starts flushing your Pending Sync queue in order.',
      'It also checks every 5 seconds and whenever you switch back to the CashLedger tab.',
      'Unique request IDs ensure that even if internet flickers during sync, the database only accepts each entry once.',
      'Once every queued item is confirmed by Firebase Firestore, the banner turns green with "Saved Successfully" and "Pending Sync" badges disappear.',
    ],
    tip: 'You do not need to press Sync manually, though you can click the "Pending Sync" pill anytime to trigger an immediate check.',
    visualType: 'auto_sync',
  },
  {
    id: 'identify-pending',
    number: '07.',
    title: 'How to Identify Pending Records',
    shortLabel: 'Pending Records',
    summary:
      'Unsynchronized entries are clearly highlighted so you always know what is stored on your PC vs already saved in the shared database.',
    steps: [
      'Look at the top navigation bar: an amber pill saying "Pending Sync (N)" or "Offline · N Pending" shows how many changes are waiting.',
      'Look at the bottom-left floating bar: it displays the live count of queued operations waiting to upload.',
      'In Cashbook tables, mobile cards, Dashboard Recent Transactions, and Bank Payments, every unsaved row carries an amber "Pending Sync" label.',
      'Rows without an amber "Pending Sync" label are already confirmed inside Firebase Firestore.',
    ],
    tip: 'If you added a record on PC A while offline, PC B will not see it until PC A reconnects and that row loses its "Pending Sync" badge.',
    visualType: 'pending_badge',
  },
  {
    id: 'error-recovery',
    number: '08.',
    title: 'How to Recover from Connection Errors',
    shortLabel: 'Error Recovery',
    summary:
      'Temporary database pauses, expired sessions, or network drops are handled safely without losing what you typed.',
    steps: [
      'If a network pause happens mid-save, your entry stays preserved in the local Pending Sync queue automatically.',
      'If a red "Database Connection / Save Notice" banner or "Error · Retry" button appears, your typed entry is still preserved—click "Retry Save".',
      'If you signed out while entries were queued offline, sign back in with the same Google account and your pending entries sync automatically.',
    ],
    tip: 'Never re-submit a form with a brand-new entry if the retry button is available; using Retry reuses the same ID so no duplicate happens.',
    visualType: 'error_recovery',
  },
  {
    id: 'connection-status',
    number: '09.',
    title: 'How to Check Database Connection Status',
    shortLabel: 'Connection Status',
    summary:
      'Check the small status indicator at the top-right of the dark header bar anytime to know the exact health of your database connection.',
    steps: [
      'Connected (Green Database): Healthy connection to Firebase Firestore; all changes save live.',
      'Saving... (Spinner): Actively sending data to Firebase Firestore—wait a moment before closing.',
      'Saved Successfully (Green Check): Firebase Firestore confirmed your latest record was stored.',
      'Offline (Amber Wi-Fi Off): No internet; new entries save locally until connection returns.',
      'Pending Sync (N) (Amber Cloud): Internet is back and N records are waiting to finish syncing.',
      'Error · Retry (Red Triangle): A save hit a problem; click the button to retry immediately.',
    ],
    tip: 'Use the "Check Connection Now" button in this section to test live Firebase Firestore reachability right away.',
    visualType: 'status_guide',
  },
  {
    id: 'backup-export',
    number: '10.',
    title: 'How to Back Up and Export Application Data',
    shortLabel: 'Backup & Export',
    summary:
      'Download complete, formatted Excel workbooks of your Ticket Counter, Supermarket, Expenses, and Bank Payments at any time for offline archives or accountants.',
    steps: [
      'Click "Export" in the top navigation bar from any page to download a full multi-sheet Excel backup (.xlsx) of the entire cashbook.',
      'For bank transfer reports only, go to "Operations -> Bank Payments", filter by date/category if needed, and click "Export Formatted Excel".',
      'Save weekly Excel backups to your office folder or cloud drive for additional peace of mind alongside Firebase Firestore.',
    ],
    tip: 'Exporting works even while offline because it includes both synced database records and any pending local entries.',
    visualType: 'backup_export',
  },
];

export const TutorialView: React.FC<TutorialViewProps> = ({
  saveStatus,
  pendingSyncCount,
  isOnline,
  onOpenAddModal,
  onExportExcel,
  onCheckConnection,
  onSyncNow,
  onGoToRegister,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTopicId, setActiveTopicId] = useState<string>('all');

  const filteredSections = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return GUIDE_SECTIONS.filter((sec) => {
      if (activeTopicId !== 'all' && sec.id !== activeTopicId) return false;
      if (!q) return true;
      const hay = `${sec.title} ${sec.summary} ${sec.steps.join(' ')} ${sec.tip}`.toLowerCase();
      return hay.includes(q);
    });
  }, [searchQuery, activeTopicId]);

  const statusSummaryLabel =
    saveStatus === 'saving'
      ? 'Saving...'
      : saveStatus === 'saved'
        ? 'Saved Successfully'
        : saveStatus === 'offline'
          ? 'Offline'
          : saveStatus === 'pending_sync'
            ? `Pending Sync (${pendingSyncCount})`
            : saveStatus === 'error'
              ? 'Error'
              : 'Connected';

  const renderVisualPreview = (type: GuideSection['visualType']) => {
    switch (type) {
      case 'auto_save':
        return (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
            <div className="text-xs font-semibold text-slate-600">
              Automatic Save Flow
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
              <div className="bg-white rounded-lg border border-slate-200 p-3">
                <div className="font-bold text-slate-900">1. Enter &amp; Submit</div>
                <div className="text-slate-500 mt-0.5">Unique ID assigned automatically</div>
              </div>
              <div className="bg-white rounded-lg border border-slate-200 p-3">
                <div className="font-bold text-slate-900">2. Firestore Write</div>
                <div className="text-slate-500 mt-0.5">Saves to your Google cloud ledger</div>
              </div>
              <div className="bg-emerald-50 rounded-lg border border-emerald-200 p-3">
                <div className="font-bold text-emerald-900">3. Saved Successfully</div>
                <div className="text-emerald-700 mt-0.5">Live sync across signed-in PCs</div>
              </div>
            </div>
          </div>
        );

      case 'add_record':
        return (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-slate-600">
              <div className="font-bold text-slate-900 mb-0.5">Try Adding a Record Now</div>
              <span>Opens the Transaction form with automatic duplicate checking and background save.</span>
            </div>
            <button
              type="button"
              onClick={onOpenAddModal}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition whitespace-nowrap shrink-0"
            >
              <PlusCircle className="w-4 h-4" />
              New Transaction
            </button>
          </div>
        );

      case 'edit_record':
        return (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3 text-xs">
              <span className="p-2 rounded-lg bg-indigo-50 text-indigo-600 border border-indigo-200">
                <Edit3 className="w-4 h-4" />
              </span>
              <div>
                <div className="font-bold text-slate-900">Look for the Pencil Icon on Any Row</div>
                <div className="text-slate-500">Version checks protect against two PCs overwriting each other.</div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onGoToRegister('ticket_counter')}
              className="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-800 text-xs font-semibold transition whitespace-nowrap shrink-0"
            >
              Open Ticket Counter Ledger
            </button>
          </div>
        );

      case 'confirm_saved':
        return (
          <div className="rounded-xl border border-slate-200 bg-slate-900 text-white p-4 space-y-2">
            <div className="text-xs text-slate-400 font-medium">
              Confirmation Progression in the Header
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-800 border border-slate-700 text-slate-200 font-semibold">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
                Saving...
              </span>
              <span className="text-slate-500">&rarr;</span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-bold">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                Saved Successfully
              </span>
              <span className="text-slate-500">&rarr;</span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-800 border border-slate-700 text-slate-300 font-medium">
                <Database className="w-3.5 h-3.5 text-emerald-400" />
                Connected
              </span>
            </div>
          </div>
        );

      case 'offline_save':
        return (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-950">
            <div className="flex items-start gap-2.5">
              <WifiOff className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold">Safe Offline Queueing Active</div>
                <div className="text-amber-800">
                  Entries created while offline stay in your browser’s local Pending Sync queue across page refreshes until uploaded.
                </div>
              </div>
            </div>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-600 text-white font-bold whitespace-nowrap shrink-0">
              <WifiOff className="w-3.5 h-3.5" />
              Offline
            </span>
          </div>
        );

      case 'auto_sync':
        return (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <div className="text-slate-700">
              <span className="font-bold text-slate-900">Automatic Sync Triggers:</span>{' '}
              Real-time Firestore listener &middot; Network reconnect event &middot; Switching tabs.
            </div>
            {pendingSyncCount > 0 && (
              <button
                type="button"
                onClick={onSyncNow}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold whitespace-nowrap shrink-0"
              >
                <CloudUpload className="w-3.5 h-3.5" />
                Sync {pendingSyncCount} Now
              </button>
            )}
          </div>
        );

      case 'pending_badge':
        return (
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="bg-slate-50 px-4 py-2 border-b border-slate-200 text-xs font-semibold text-slate-500">
              Example Row Comparison
            </div>
            <div className="divide-y divide-slate-100 text-xs">
              <div className="px-4 py-3 flex items-center justify-between gap-3">
                <div>
                  <span className="font-mono text-slate-500 mr-2">2026-12-09</span>
                  <span className="font-semibold text-slate-900">Water Delivery (Added Offline)</span>
                </div>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-300 whitespace-nowrap">
                  Pending Sync
                </span>
              </div>
              <div className="px-4 py-3 flex items-center justify-between gap-3">
                <div>
                  <span className="font-mono text-slate-500 mr-2">2026-12-09</span>
                  <span className="font-semibold text-slate-900">Buggy Fuel (Confirmed in DB)</span>
                </div>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 whitespace-nowrap">
                  posted
                </span>
              </div>
            </div>
          </div>
        );

      case 'error_recovery':
        return (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-rose-900">
            <div>
              <div className="font-bold">If a Red Save Error Appears</div>
              <div className="text-rose-800 mt-0.5">
                Your entry stays preserved with its original request ID. Click Retry Save or Check Connection without re-entering the record.
              </div>
            </div>
            <button
              type="button"
              onClick={onCheckConnection}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold whitespace-nowrap shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Test &amp; Reconnect
            </button>
          </div>
        );

      case 'status_guide':
        return (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
              <div className="rounded-xl border border-slate-200 bg-slate-900 text-white p-3 space-y-1.5">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-800 border border-slate-700 text-slate-200 font-medium">
                  <Database className="w-3.5 h-3.5 text-emerald-400" />
                  Connected
                </span>
                <p className="text-slate-300">Database reachable; everything is up to date.</p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-900 text-white p-3 space-y-1.5">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-800 border border-slate-700 text-slate-200 font-semibold">
                  <Loader2 className="w-3.5 h-3.5 text-emerald-400" />
                  Saving...
                </span>
                <p className="text-slate-300">Writing your entry to Firebase Firestore right now.</p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-900 text-white p-3 space-y-1.5">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-bold">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                  Saved Successfully
                </span>
                <p className="text-slate-300">Firebase Firestore confirmed the record was saved.</p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-900 text-white p-3 space-y-1.5">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/20 border border-amber-500/40 text-amber-300 font-bold">
                  <WifiOff className="w-3.5 h-3.5 text-amber-400" />
                  Offline
                </span>
                <p className="text-slate-300">No internet; entries save to local queue safely.</p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-900 text-white p-3 space-y-1.5">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/20 border border-amber-500/40 text-amber-200 font-bold">
                  <Clock className="w-3.5 h-3.5 text-amber-400" />
                  Pending Sync (1)
                </span>
                <p className="text-slate-300">Queued items ready to sync automatically.</p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-900 text-white p-3 space-y-1.5">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-600 text-white font-bold">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  Error &middot; Retry
                </span>
                <p className="text-slate-300">Database write paused; click to retry save.</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs">
              <div>
                <span className="font-bold text-slate-900">Your Current Live Status:</span>{' '}
                <span className="font-semibold text-slate-700">
                  {statusSummaryLabel} ({isOnline ? 'Internet Online' : 'Internet Offline'})
                </span>
              </div>
              <button
                type="button"
                onClick={onCheckConnection}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold transition whitespace-nowrap"
              >
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                Check Connection Now
              </button>
            </div>
          </div>
        );

      case 'backup_export':
        return (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-slate-600">
              <div className="font-bold text-slate-900 mb-0.5">Download Complete Excel Workbook</div>
              <span>Exports all registers, VAT breakdowns, and audit totals to a formatted .xlsx file.</span>
            </div>
            <button
              type="button"
              onClick={onExportExcel}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition whitespace-nowrap shrink-0"
            >
              <Download className="w-4 h-4 text-blue-400" />
              Export Excel Backup
            </button>
          </div>
        );
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-200 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start sm:items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
            <BookOpen className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-slate-900">
              DX Cashbook User Guide &amp; Help Tutorial
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
              Plain-English instructions for automatic database saving, offline queueing, multi-PC sync, and Excel backups.
            </p>
          </div>
        </div>

        <div className="relative w-full lg:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search help topics (e.g. offline, edit)..."
            className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm focus:outline-none focus:border-emerald-500"
          />
        </div>
      </div>

      {/* Topic Filter Tabs */}
      <div className="bg-white rounded-2xl p-2 border border-slate-200 shadow-sm flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={() => setActiveTopicId('all')}
          className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition whitespace-nowrap ${
            activeTopicId === 'all'
              ? 'bg-slate-900 text-white'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          All 10 Guides
        </button>
        {GUIDE_SECTIONS.map((sec) => (
          <button
            key={sec.id}
            type="button"
            onClick={() => setActiveTopicId(sec.id)}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition whitespace-nowrap ${
              activeTopicId === sec.id
                ? 'bg-emerald-600 text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {sec.number} {sec.shortLabel}
          </button>
        ))}
      </div>

      {/* Tutorial Cards */}
      <div className="space-y-4">
        {filteredSections.length === 0 ? (
          <div className="bg-white rounded-2xl p-10 border border-slate-200 text-center space-y-3">
            <div className="text-sm font-bold text-slate-900">No matching tutorial topics found</div>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setActiveTopicId('all');
              }}
              className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold"
            >
              Show All 10 Topics
            </button>
          </div>
        ) : (
          filteredSections.map((section) => (
            <section
              key={section.id}
              id={section.id}
              className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-200 shadow-sm space-y-4"
            >
              <div className="space-y-1">
                <h3 className="text-base sm:text-lg font-bold text-slate-900">
                  <span className="text-emerald-700 font-mono mr-2">{section.number}</span>
                  {section.title}
                </h3>
                <p className="text-sm text-slate-600 leading-relaxed">{section.summary}</p>
              </div>

              <ol className="space-y-2 text-sm text-slate-700 list-decimal list-inside">
                {section.steps.map((step, idx) => (
                  <li key={idx} className="leading-relaxed">
                    {step}
                  </li>
                ))}
              </ol>

              {renderVisualPreview(section.visualType)}

              <div className="text-xs text-slate-600 pt-2 border-t border-slate-100">
                <span className="font-bold text-slate-900">Tip:</span> {section.tip}
              </div>
            </section>
          ))
        )}
      </div>
    </div>
  );
};
