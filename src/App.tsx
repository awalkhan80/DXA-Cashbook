import React, { useState, useEffect } from 'react';
import { Transaction } from './types/accounting';
import { generateJournalEntries, exportToExcel } from './utils/accountingEngine';
import { Navbar } from './components/Navbar';
import { DashboardView } from './components/DashboardView';
import { CashbookView } from './components/CashbookView';
import { BankCollectionsView } from './components/BankCollectionsView';
import { VatExpensesView } from './components/VatExpensesView';
import { CombinedExpenseReportView } from './components/CombinedExpenseReportView';
import { ReconciliationView } from './components/ReconciliationView';
import { AuditTestReportView } from './components/AuditTestReportView';
import { AddTransactionModal } from './components/AddTransactionModal';
import { ExcelImportExportModal } from './components/ExcelImportExportModal';
import { OfflineIndicator } from './components/OfflineIndicator';

import { INITIAL_TRANSACTIONS } from './data/initialTransactions';

const STORAGE_KEY = 'cashledger_transactions_v10';
const TC_UPDATE_FLAG = 'cashledger_tc_updated_v11';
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
  'cashledger_transactions_master_v1'
];

export default function App() {
  const [activeTab, setActiveTab] = useState('dashboard');
  const [transactions, setTransactions] = useState<Transaction[]>(() => {
    try {
      LEGACY_KEYS.forEach((key) => localStorage.removeItem(key));
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed: Transaction[] = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          let result = parsed;
          if (!localStorage.getItem(TC_UPDATE_FLAG)) {
            localStorage.setItem(TC_UPDATE_FLAG, '1');
            const updatedTC = INITIAL_TRANSACTIONS.filter(t => t.register === 'ticket_counter');
            result = [...updatedTC, ...result.filter(t => t && t.register !== 'ticket_counter')];
          }
          if (!localStorage.getItem(SM_UPDATE_FLAG)) {
            localStorage.setItem(SM_UPDATE_FLAG, '1');
            const updatedSM = INITIAL_TRANSACTIONS.filter(t => t.register === 'supermarket');
            result = [...result.filter(t => t && t.register !== 'supermarket'), ...updatedSM];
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
  });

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
      localStorage.setItem(STORAGE_KEY, JSON.stringify(transactions));
    } catch (e) {
      console.error('Error saving transactions:', e);
    }
  }, [transactions]);

  const handleClearTransactions = (targetRegister: 'ticket_counter' | 'supermarket' | 'all') => {
    if (targetRegister === 'all') {
      setTransactions([]);
    } else {
      setTransactions(prev => prev.filter(t => t.register !== targetRegister));
    }
  };

  const handleAddTransaction = (txData: Omit<Transaction, 'id' | 'timestamp' | 'status' | 'journalEntries'>) => {
    const newTx: Transaction = {
      ...txData,
      id: `tx_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
      timestamp: new Date().toISOString(),
      status: 'posted',
      journalEntries: generateJournalEntries(txData.type, txData.sourceAccount, txData.targetAccount, txData.amount)
    };

    setTransactions(prev => [...prev, newTx]);
  };

  const handleUpdateTransaction = (id: string, updatedData: Partial<Transaction>) => {
    setTransactions(prev => prev.map(t => {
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
            { timestamp: new Date().toISOString(), action: 'EDITED', changes: 'Transaction fields updated' }
          ]
        };
      }
      return t;
    }));
  };

  const handleReverseTransaction = (id: string) => {
    setTransactions(prev => prev.map(t => {
      if (t.id === id) {
        return {
          ...t,
          status: 'reversed',
          history: [
            ...(t.history || []),
            { timestamp: new Date().toISOString(), action: 'REVERSED', changes: 'Transaction reversed for audit correctness' }
          ]
        };
      }
      return t;
    }));
  };

  const handleDeleteTransaction = (id: string) => {
    setTransactions(prev => prev.filter(t => t.id !== id));
  };

  const handleImportTransactions = (imported: Partial<Transaction>[]) => {
    const formatted: Transaction[] = imported.map((imp, idx) => ({
      id: `imp_${Date.now()}_${idx}`,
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
      journalEntries: generateJournalEntries(imp.type || 'receipt', imp.sourceAccount || 'Excel', imp.targetAccount || 'Cash', imp.amount || 0),
      createdBy: 'Excel Import'
    }));

    setTransactions(prev => [...prev, ...formatted]);
  };

  const handleExportExcel = () => {
    void exportToExcel(transactions);
  };

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 font-sans antialiased selection:bg-emerald-500 selection:text-white pb-12 overflow-x-hidden">
      <Navbar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        onOpenAddModal={() => { setEditingTransaction(null); setIsAddModalOpen(true); }}
        onOpenImportModal={() => setIsImportModalOpen(true)}
        onExportExcel={handleExportExcel}
        isOnline={isOnline}
        onRunTests={() => setActiveTab('audit_tests')}
      />

      <main className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 mt-4 sm:mt-6">
        {activeTab === 'dashboard' && (
          <DashboardView
            transactions={transactions}
            setActiveTab={setActiveTab}
            onOpenAddModal={() => { setEditingTransaction(null); setIsAddModalOpen(true); }}
          />
        )}

        {activeTab === 'ticket_counter' && (
          <CashbookView
            transactions={transactions}
            register="ticket_counter"
            onOpenAddModal={() => { setEditingTransaction(null); setIsAddModalOpen(true); }}
            onOpenEditModal={(tx) => { setEditingTransaction(tx); setIsAddModalOpen(true); }}
            onReverseTransaction={handleReverseTransaction}
            onDeleteTransaction={handleDeleteTransaction}
            onClearTransactions={handleClearTransactions}
          />
        )}

        {activeTab === 'supermarket' && (
          <CashbookView
            transactions={transactions}
            register="supermarket"
            onOpenAddModal={() => { setEditingTransaction(null); setIsAddModalOpen(true); }}
            onOpenEditModal={(tx) => { setEditingTransaction(tx); setIsAddModalOpen(true); }}
            onReverseTransaction={handleReverseTransaction}
            onDeleteTransaction={handleDeleteTransaction}
            onClearTransactions={handleClearTransactions}
          />
        )}

        {activeTab === 'all_transactions' && (
          <CashbookView
            transactions={transactions}
            register="all"
            onOpenAddModal={() => { setEditingTransaction(null); setIsAddModalOpen(true); }}
            onOpenEditModal={(tx) => { setEditingTransaction(tx); setIsAddModalOpen(true); }}
            onReverseTransaction={handleReverseTransaction}
            onDeleteTransaction={handleDeleteTransaction}
            onClearTransactions={handleClearTransactions}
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

        {activeTab === 'combined_expenses' && (
          <CombinedExpenseReportView
            transactions={transactions}
          />
        )}

        {activeTab === 'reconciliation' && (
          <ReconciliationView
            transactions={transactions}
            onAddTransaction={handleAddTransaction}
          />
        )}

        {activeTab === 'audit_tests' && (
          <AuditTestReportView />
        )}
      </main>

      <AddTransactionModal
        isOpen={isAddModalOpen}
        onClose={() => { setIsAddModalOpen(false); setEditingTransaction(null); }}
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
