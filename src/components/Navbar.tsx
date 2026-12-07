import React from 'react';
import { 
  LayoutDashboard, 
  Ticket, 
  Store, 
  Database,
  Landmark, 
  ReceiptText, 
  Scale, 
  FileSpreadsheet, 
  ShieldCheck, 
  PlusCircle, 
  Download, 
  Wifi,
  WifiOff
} from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton';

interface NavbarProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  onOpenAddModal: () => void;
  onOpenImportModal: () => void;
  onExportExcel: () => void;
  isOnline: boolean;
  onRunTests: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  activeTab,
  setActiveTab,
  onOpenAddModal,
  onOpenImportModal,
  onExportExcel,
  isOnline,
  onRunTests
}) => {
  const navItems = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'ticket_counter', label: 'Ticket Counter', icon: Ticket },
    { id: 'supermarket', label: 'Supermarket', icon: Store },
    { id: 'all_transactions', label: 'All Transactions', icon: Database },
    { id: 'collections', label: 'Bank & Collections', icon: Landmark },
    { id: 'expenses', label: 'Expenses', icon: ReceiptText },
    { id: 'combined_expenses', label: 'Combined Expense Report', icon: FileSpreadsheet },
    { id: 'reconciliation', label: 'Cash Reconciliation', icon: Scale },
    { id: 'audit_tests', label: 'Audit & Tests', icon: ShieldCheck },
  ];

  return (
    <header className="bg-slate-900 text-white shadow-xl sticky top-0 z-40 border-b border-slate-800">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-14 sm:h-16 gap-2">
          <div className="flex items-center space-x-2.5 sm:space-x-3 min-w-0">
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-gradient-to-tr from-emerald-500 to-teal-400 flex items-center justify-center shadow-lg shadow-emerald-500/30 shrink-0">
              <Store className="w-5 h-5 sm:w-6 sm:h-6 text-slate-950 font-bold" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-bold tracking-tight bg-gradient-to-r from-white via-slate-100 to-slate-300 bg-clip-text text-transparent truncate">
                CashLedger Pro
              </h1>
              <p className="hidden sm:block text-xs text-slate-400">Double-Entry Financial PWA</p>
            </div>
          </div>

          <div className="flex items-center space-x-1.5 sm:space-x-2 shrink-0">
            <div className="flex md:hidden items-center text-[11px] px-2 py-1 rounded-md bg-slate-800/80 border border-slate-700/80">
              {isOnline ? (
                <span className="flex items-center text-emerald-400"><Wifi className="w-3 h-3 mr-1" /> On</span>
              ) : (
                <span className="flex items-center text-amber-400"><WifiOff className="w-3 h-3 mr-1" /> Off</span>
              )}
            </div>
            <PWAInstallButton />
            <div className="hidden md:flex items-center space-x-2">
              <button
                onClick={onOpenAddModal}
                className="inline-flex items-center px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-sm transition shadow-sm shadow-emerald-900/40"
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
              <div className="flex items-center pl-3 border-l border-slate-800 text-xs text-slate-400 space-x-1.5">
                {isOnline ? (
                  <span className="flex items-center text-emerald-400"><Wifi className="w-3.5 h-3.5 mr-1" /> Online</span>
                ) : (
                  <span className="flex items-center text-amber-400"><WifiOff className="w-3.5 h-3.5 mr-1" /> Offline PWA</span>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Mobile Quick Actions (Galaxy S22 Ultra & phones) */}
        <div className="flex md:hidden items-center gap-2 pb-2">
          <button
            onClick={onOpenAddModal}
            className="flex-1 inline-flex items-center justify-center px-2.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs transition shadow-sm"
          >
            <PlusCircle className="w-3.5 h-3.5 mr-1.5 shrink-0" />
            New Entry
          </button>
          <button
            onClick={onOpenImportModal}
            className="inline-flex items-center justify-center px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium text-xs border border-slate-700 transition"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 mr-1 text-emerald-400 shrink-0" />
            Import
          </button>
          <button
            onClick={onExportExcel}
            className="inline-flex items-center justify-center px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium text-xs border border-slate-700 transition"
          >
            <Download className="w-3.5 h-3.5 mr-1 text-blue-400 shrink-0" />
            Export
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="flex space-x-1 overflow-x-auto pb-2 scrollbar-none border-t border-slate-800 pt-2">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`flex items-center px-3 sm:px-3.5 py-2 rounded-lg text-xs sm:text-sm font-medium whitespace-nowrap transition-all ${
                  isActive
                    ? 'bg-emerald-600/20 text-emerald-400 border border-emerald-500/30 shadow-sm'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
                }`}
              >
                <Icon className={`w-4 h-4 mr-1.5 sm:mr-2 shrink-0 ${isActive ? 'text-emerald-400' : 'text-slate-500'}`} />
                {item.label}
              </button>
            );
          })}
        </div>
      </div>
    </header>
  );
};
