import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  Building2,
  CheckCircle2,
  ChevronDown,
  Clock,
  CloudUpload,
  Coins,
  Database,
  Download,
  FileSpreadsheet,
  GitCompare,
  HardDriveDownload,
  HelpCircle,
  KeyRound,
  Landmark,
  LayoutDashboard,
  Loader2,
  LogOut,
  Menu,
  PlusCircle,
  ReceiptText,
  RefreshCw,
  Scale,
  ShieldCheck,
  Store,
  Table2,
  Ticket,
  TrendingUp,
  Truck,
  UserCheck,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { CloudUserInfo } from '../services/firestoreLedger';
import { PWAInstallButton } from './PWAInstallButton';

export type CloudSaveStatus =
  | 'connected'
  | 'saving'
  | 'saved'
  | 'offline'
  | 'pending_sync'
  | 'error';

interface NavbarProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  onOpenAddModal: () => void;
  onOpenImportModal: () => void;
  onExportExcel: () => void;
  isOnline: boolean;
  onRunTests: () => void;
  user: CloudUserInfo | null;
  saveStatus: CloudSaveStatus;
  pendingSyncCount?: number;
  onRetrySave?: () => void;
  onSignOut: () => void;
}

interface NavChildItem {
  id: string;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}

interface NavDropdownGroup {
  groupId: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  items: NavChildItem[];
}

const NAV_GROUPS: NavDropdownGroup[] = [
  {
    groupId: 'cashbooks',
    label: 'Cashbooks',
    icon: Ticket,
    items: [
      {
        id: 'ticket_counter',
        label: 'Ticket Counter',
        description: 'Ticket counter receipts & payments',
        icon: Ticket,
      },
      {
        id: 'supermarket',
        label: 'Supermarket',
        description: 'Supermarket petty cash & collections',
        icon: Store,
      },
      {
        id: 'all_transactions',
        label: 'All Transactions',
        description: 'Master log across all registers',
        icon: Database,
      },
      {
        id: 'master_excel_sheet',
        label: 'Master Excel Sheet',
        description: 'Edit & add entries across all modules in one sheet',
        icon: Table2,
      },
    ],
  },
  {
    groupId: 'operations',
    label: 'Operations',
    icon: Landmark,
    items: [
      {
        id: 'payroll',
        label: 'Staff Payroll',
        description: 'Staff salaries, advances & owner capital',
        icon: Users,
      },
      {
        id: 'counter_sales',
        label: 'Counter Sales',
        description: '6 counters, 5% staff & guide commission, petty cash',
        icon: Store,
      },
      {
        id: 'chart_of_accounts',
        label: 'Chart of Accounts',
        description: 'Create & edit accounting categories',
        icon: BookOpen,
      },
      {
        id: 'bank_payments',
        label: 'Bank Payments',
        description: 'Upload image / bank sheet & export Excel report',
        icon: Building2,
      },
      {
        id: 'collections',
        label: 'Bank & Collections',
        description: 'Bank withdrawals & daily counter sales',
        icon: Landmark,
      },
      {
        id: 'expenses',
        label: 'Expenses (VAT)',
        description: 'Operating expense & VAT tracker',
        icon: ReceiptText,
      },
    ],
  },
  {
    groupId: 'reports',
    label: 'Reports',
    icon: BarChart3,
    items: [
      {
        id: 'comprehensive_report',
        label: 'Comprehensive Report',
        description: 'Category, date, VAT, supplier & audit filters',
        icon: BarChart3,
      },
      {
        id: 'combined_expenses',
        label: 'Combined Expense Report',
        description: 'Daily, category & sub-category breakdown',
        icon: FileSpreadsheet,
      },
      {
        id: 'report_pnl',
        label: 'Profit & Loss Summary',
        description: 'Revenue vs operating expenses by day/week/month',
        icon: TrendingUp,
      },
      {
        id: 'report_counter_sales',
        label: 'Counter Sales & Commission',
        description: 'Counter performance, cash/card & commissions',
        icon: Store,
      },
      {
        id: 'report_payroll_advances',
        label: 'Payroll & Expense Advances',
        description: 'Salaries vs separate office expense advances',
        icon: Users,
      },
      {
        id: 'report_vat',
        label: 'VAT & Tax Summary',
        description: 'Input VAT, tax periods & missing invoices',
        icon: Coins,
      },
      {
        id: 'report_suppliers',
        label: 'Supplier / Payee Spend',
        description: 'Vendor concentration & invoice coverage',
        icon: Truck,
      },
      {
        id: 'report_exceptions',
        label: 'Audit & Exception Check',
        description: 'Duplicates, unlinked bills & data quality flags',
        icon: AlertTriangle,
      },
    ],
  },
  {
    groupId: 'reconcile',
    label: 'Reconcile & Audit',
    icon: Scale,
    items: [
      {
        id: 'reconciliation',
        label: 'Physical Cash Tally',
        description: 'Count AED notes/coins & tally drawer cash',
        icon: Scale,
      },
      {
        id: 'excel_reconciliation',
        label: 'Excel vs Database Sync',
        description: 'Compare Excel sheet & approve DB updates',
        icon: GitCompare,
      },
      {
        id: 'backup_restore',
        label: 'Backup & Restore',
        description: 'Excel/JSON backup, restore & batch reverse',
        icon: HardDriveDownload,
      },
      {
        id: 'audit_tests',
        label: 'Audit & Tests',
        description: 'Accounting integrity checks',
        icon: ShieldCheck,
      },
    ],
  },
];

const ALL_FLAT_ITEMS: NavChildItem[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    description: 'Overview & net balances',
    icon: LayoutDashboard,
  },
  ...NAV_GROUPS.flatMap((g) => g.items),
  {
    id: 'help_tutorial',
    label: 'Help & Tutorial',
    description: 'Step-by-step user guide',
    icon: HelpCircle,
  },
];

export const Navbar: React.FC<NavbarProps> = ({
  activeTab,
  setActiveTab,
  onOpenAddModal,
  onOpenImportModal,
  onExportExcel,
  isOnline,
  user,
  saveStatus,
  pendingSyncCount = 0,
  onRetrySave,
  onSignOut,
}) => {
  const [openDropdown, setOpenDropdown] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const navContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleOutside = (event: MouseEvent | TouchEvent) => {
      if (
        navContainerRef.current &&
        !navContainerRef.current.contains(event.target as Node)
      ) {
        setOpenDropdown(null);
        setMobileMenuOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpenDropdown(null);
        setMobileMenuOpen(false);
      }
    };

    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, []);

  const currentItem =
    ALL_FLAT_ITEMS.find((item) => item.id === activeTab) || ALL_FLAT_ITEMS[0];
  const CurrentIcon = currentItem.icon;

  const handleSelectTab = (tabId: string) => {
    setActiveTab(tabId);
    setOpenDropdown(null);
    setMobileMenuOpen(false);
  };

  const renderSavePill = (compact = false) => {
    if (saveStatus === 'saving') {
      return (
        <span
          title="Saving changes to Firebase Firestore..."
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-800 border border-slate-700 text-slate-200 text-xs font-semibold whitespace-nowrap"
        >
          <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
          <span>{compact ? 'Saving' : 'Saving...'}</span>
        </span>
      );
    }
    if (saveStatus === 'error') {
      return (
        <button
          type="button"
          onClick={onRetrySave}
          title="Database save error — click to retry"
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold transition shadow-sm whitespace-nowrap"
        >
          <AlertTriangle className="w-3.5 h-3.5" />
          <span>{compact ? 'Error' : 'Error · Retry'}</span>
          <RefreshCw className="w-3 h-3" />
        </button>
      );
    }
    if (saveStatus === 'offline') {
      return (
        <span
          title="Internet offline — entries save locally to Pending Sync queue"
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/20 border border-amber-500/40 text-amber-300 text-xs font-bold whitespace-nowrap"
        >
          <WifiOff className="w-3.5 h-3.5 text-amber-400" />
          <span>
            {compact
              ? pendingSyncCount > 0
                ? `Off (${pendingSyncCount})`
                : 'Offline'
              : pendingSyncCount > 0
                ? `Offline · ${pendingSyncCount} Pending`
                : 'Offline'}
          </span>
        </span>
      );
    }
    if (saveStatus === 'pending_sync') {
      return (
        <button
          type="button"
          onClick={onRetrySave}
          title="Pending records waiting to synchronize with database — click to sync now"
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 text-xs font-bold transition whitespace-nowrap"
        >
          {compact ? (
            <Clock className="w-3.5 h-3.5 text-amber-400" />
          ) : (
            <CloudUpload className="w-3.5 h-3.5 text-amber-400" />
          )}
          <span>
            {compact
              ? `Pending (${pendingSyncCount})`
              : `Pending Sync (${pendingSyncCount})`}
          </span>
        </button>
      );
    }
    if (saveStatus === 'saved') {
      return (
        <span
          title="Database confirmed your changes"
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-bold whitespace-nowrap"
        >
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
          <span>{compact ? 'Saved' : 'Saved Successfully'}</span>
        </span>
      );
    }
    return (
      <span
        title="Connected to shared Firebase Firestore database"
        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-800/80 border border-slate-700/80 text-slate-300 text-xs font-medium whitespace-nowrap"
      >
        <Database className="w-3.5 h-3.5 text-emerald-400" />
        <span>Connected</span>
      </span>
    );
  };

  return (
    <header
      ref={navContainerRef}
      className="bg-slate-900 text-white sticky top-0 z-40 border-b border-slate-800"
    >
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
        {/* Top Row: Brand, Device Status, Save Confirmation & Actions */}
        <div className="flex items-center justify-between h-14 sm:h-16 gap-2">
          <button
            type="button"
            onClick={() => handleSelectTab('dashboard')}
            className="flex items-center space-x-2.5 sm:space-x-3 min-w-0 text-left"
          >
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-indigo-500 flex items-center justify-center shadow-lg shrink-0">
              <Store className="w-5 h-5 sm:w-6 sm:h-6 text-slate-950 font-bold" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-bold tracking-tight text-white truncate">
                CashLedger Pro
              </h1>
              <p className="hidden sm:block text-xs text-slate-400">
                Desert Extreme Adventure &bull; Shared Multi-PC Firebase Cloud Ledger
              </p>
            </div>
          </button>

          <div className="flex items-center space-x-1.5 sm:space-x-2 shrink-0">
            {/* Mobile Save & Account */}
            <div className="flex md:hidden items-center gap-1.5">
              {renderSavePill(true)}
              <button
                type="button"
                onClick={onSignOut}
                title={user?.email ? `Signed in as ${user.email} — Click to sign out` : 'Sign out'}
                className="inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-medium transition"
              >
                <KeyRound className="w-3 h-3 text-emerald-400" />
                <span className="max-w-[72px] truncate">
                  {user?.email?.split('@')[0] || 'Account'}
                </span>
                <LogOut className="w-3 h-3 text-slate-400" />
              </button>
              <div className="flex items-center text-[11px] px-2 py-1 rounded-md bg-slate-800/80 border border-slate-700/80">
                {isOnline ? (
                  <span className="flex items-center text-emerald-400">
                    <Wifi className="w-3 h-3 mr-1" /> On
                  </span>
                ) : (
                  <span className="flex items-center text-amber-400">
                    <WifiOff className="w-3 h-3 mr-1" /> Off
                  </span>
                )}
              </div>
            </div>

            <PWAInstallButton />

            <div className="hidden md:flex items-center space-x-2">
              <button
                onClick={onOpenAddModal}
                className="inline-flex items-center px-3.5 py-2 rounded-lg bg-indigo-500 hover:bg-indigo-600 text-white font-medium text-sm transition shadow-sm"
              >
                <PlusCircle className="w-4 h-4 mr-2" />
                New Transaction
              </button>
              <button
                onClick={onOpenImportModal}
                className="inline-flex items-center px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium text-sm border border-slate-700 transition"
              >
                <FileSpreadsheet className="w-4 h-4 mr-2 text-emerald-400" />
                Import Excel
              </button>
              <button
                onClick={onExportExcel}
                className="inline-flex items-center px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium text-sm border border-slate-700 transition"
              >
                <Download className="w-4 h-4 mr-2 text-blue-400" />
                Export
              </button>

              <div className="pl-2 border-l border-slate-800 flex items-center gap-2">
                {renderSavePill(false)}

                <div
                  title={user?.email || 'Signed in with Google'}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 text-slate-200 border border-slate-700 text-xs font-semibold"
                >
                  <UserCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span className="max-w-[140px] truncate">
                    {user?.email || user?.displayName || 'Google Sync'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={onSignOut}
                  title="Sign out of Google Cloud Sync"
                  className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700 text-xs font-medium transition"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex items-center pl-2 border-l border-slate-800 text-xs text-slate-400 space-x-1.5">
                {isOnline ? (
                  <span className="flex items-center text-emerald-400">
                    <Wifi className="w-3.5 h-3.5 mr-1" /> Online
                  </span>
                ) : (
                  <span className="flex items-center text-amber-400">
                    <WifiOff className="w-3.5 h-3.5 mr-1" /> Offline
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Mobile Quick Actions + Menu Dropdown Trigger */}
        <div className="flex md:hidden items-center gap-2 pb-2.5">
          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            className="flex-1 inline-flex items-center justify-between px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-semibold text-xs border border-slate-700 transition min-w-0"
          >
            <span className="flex items-center gap-1.5 min-w-0">
              {mobileMenuOpen ? (
                <X className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : (
                <Menu className="w-4 h-4 text-emerald-400 shrink-0" />
              )}
              <CurrentIcon className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span className="truncate">{currentItem.label}</span>
            </span>
            <ChevronDown
              className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                mobileMenuOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          <button
            onClick={onOpenAddModal}
            className="inline-flex items-center justify-center px-3 py-2 rounded-lg bg-indigo-500 hover:bg-indigo-600 text-white font-semibold text-xs transition shadow-sm shrink-0"
          >
            <PlusCircle className="w-3.5 h-3.5 mr-1 shrink-0" />
            New
          </button>
          <button
            onClick={onOpenImportModal}
            title="Import Excel"
            className="inline-flex items-center justify-center px-2.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium text-xs border border-slate-700 transition shrink-0"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          </button>
          <button
            onClick={onExportExcel}
            title="Export Excel"
            className="inline-flex items-center justify-center px-2.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium text-xs border border-slate-700 transition shrink-0"
          >
            <Download className="w-3.5 h-3.5 text-blue-400 shrink-0" />
          </button>
        </div>

        {/* Mobile Dropdown Navigation Drawer */}
        {mobileMenuOpen && (
          <div className="md:hidden pb-3 pt-1 border-t border-slate-800 max-h-[70dvh] overflow-y-auto space-y-2">
            <button
              type="button"
              onClick={() => handleSelectTab('dashboard')}
              className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-left text-xs font-semibold transition ${
                activeTab === 'dashboard'
                  ? 'bg-emerald-600/20 text-emerald-400 border border-emerald-500/30'
                  : 'bg-slate-800/60 text-slate-200 hover:bg-slate-800'
              }`}
            >
              <LayoutDashboard className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>Dashboard</span>
            </button>

            {NAV_GROUPS.map((group) => (
              <div
                key={group.groupId}
                className="bg-slate-800/40 rounded-xl p-2 border border-slate-800 space-y-1"
              >
                <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  {group.label}
                </div>
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleSelectTab(item.id)}
                      className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left transition ${
                        isActive
                          ? 'bg-emerald-600/20 text-emerald-400 border border-emerald-500/30'
                          : 'text-slate-200 hover:bg-slate-800'
                      }`}
                    >
                      <Icon
                        className={`w-4 h-4 shrink-0 ${
                          isActive ? 'text-emerald-400' : 'text-slate-400'
                        }`}
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold">{item.label}</div>
                        <div className="text-[11px] text-slate-400 truncate">
                          {item.description}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            ))}

            <button
              type="button"
              onClick={() => handleSelectTab('help_tutorial')}
              className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-left text-xs font-semibold transition ${
                activeTab === 'help_tutorial'
                  ? 'bg-emerald-600/20 text-emerald-400 border border-emerald-500/30'
                  : 'bg-slate-800/60 text-slate-200 hover:bg-slate-800'
              }`}
            >
              <HelpCircle className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>Help &amp; User Tutorial</span>
            </button>
          </div>
        )}

        {/* Desktop Grouped Dropdown Menu Bar */}
        <nav className="hidden md:flex items-center space-x-1.5 border-t border-slate-800 py-2">
          <button
            type="button"
            onClick={() => handleSelectTab('dashboard')}
            className={`flex items-center px-3.5 py-2 rounded-lg text-sm font-medium transition-all ${
              activeTab === 'dashboard'
                ? 'bg-emerald-600/20 text-emerald-400 border border-emerald-500/30 shadow-sm'
                : 'text-slate-300 hover:text-white hover:bg-slate-800/70'
            }`}
          >
            <LayoutDashboard
              className={`w-4 h-4 mr-2 shrink-0 ${
                activeTab === 'dashboard' ? 'text-emerald-400' : 'text-slate-500'
              }`}
            />
            Dashboard
          </button>

          {NAV_GROUPS.map((group) => {
            const GroupIcon = group.icon;
            const hasActiveChild = group.items.some((i) => i.id === activeTab);
            const isOpen = openDropdown === group.groupId;

            return (
              <div key={group.groupId} className="relative">
                <button
                  type="button"
                  onClick={() =>
                    setOpenDropdown((prev) =>
                      prev === group.groupId ? null : group.groupId
                    )
                  }
                  className={`flex items-center px-3.5 py-2 rounded-lg text-sm font-medium transition-all ${
                    hasActiveChild
                      ? 'bg-emerald-600/20 text-emerald-400 border border-emerald-500/30 shadow-sm'
                      : isOpen
                        ? 'bg-slate-800 text-white'
                        : 'text-slate-300 hover:text-white hover:bg-slate-800/70'
                  }`}
                >
                  <GroupIcon
                    className={`w-4 h-4 mr-2 shrink-0 ${
                      hasActiveChild ? 'text-emerald-400' : 'text-slate-500'
                    }`}
                  />
                  <span>{group.label}</span>
                  <ChevronDown
                    className={`w-4 h-4 ml-1.5 transition-transform ${
                      isOpen ? 'rotate-180 text-emerald-400' : 'text-slate-400'
                    }`}
                  />
                </button>

                {isOpen && (
                  <div className="absolute left-0 mt-2 w-72 rounded-2xl bg-slate-900 border border-slate-700/90 shadow-2xl p-2 z-50 space-y-1">
                    {group.items.map((item) => {
                      const ItemIcon = item.icon;
                      const isActive = activeTab === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleSelectTab(item.id)}
                          className={`w-full flex items-start gap-3 p-2.5 rounded-xl text-left transition ${
                            isActive
                              ? 'bg-emerald-600/20 text-emerald-400 border border-emerald-500/30'
                              : 'text-slate-200 hover:bg-slate-800'
                          }`}
                        >
                          <div
                            className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                              isActive
                                ? 'bg-emerald-500/20 text-emerald-400'
                                : 'bg-slate-800 text-slate-400'
                            }`}
                          >
                            <ItemIcon className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <div className="text-sm font-semibold">{item.label}</div>
                            <div className="text-xs text-slate-400">{item.description}</div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}

          <button
            type="button"
            onClick={() => handleSelectTab('help_tutorial')}
            className={`ml-auto flex items-center px-3.5 py-2 rounded-lg text-sm font-medium transition-all ${
              activeTab === 'help_tutorial'
                ? 'bg-emerald-600/20 text-emerald-400 border border-emerald-500/30 shadow-sm'
                : 'text-slate-300 hover:text-white hover:bg-slate-800/70'
            }`}
          >
            <HelpCircle
              className={`w-4 h-4 mr-2 shrink-0 ${
                activeTab === 'help_tutorial' ? 'text-emerald-400' : 'text-slate-400'
              }`}
            />
            Help &amp; Tutorial
          </button>
        </nav>
      </div>
    </header>
  );
};
