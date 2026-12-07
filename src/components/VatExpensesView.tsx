import React, { useState } from 'react';
import { Transaction } from '../types/accounting';
import { ReceiptText, PlusCircle, Building, FileText } from 'lucide-react';

interface VatExpensesViewProps {
  transactions: Transaction[];
  onAddTransaction: (tx: Omit<Transaction, 'id' | 'timestamp' | 'status' | 'journalEntries'>) => void;
}

export const VatExpensesView: React.FC<VatExpensesViewProps> = ({ transactions, onAddTransaction }) => {
  const [register, setRegister] = useState<'ticket_counter' | 'supermarket'>('ticket_counter');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState('Café Expenses');
  const [supplierName, setSupplierName] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [receiptReference, setReceiptReference] = useState('');
  const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
  const [description, setDescription] = useState('');

  const handleExpenseSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!amount || Number(amount) <= 0) return;

    onAddTransaction({
      date,
      register,
      type: 'expense',
      sourceAccount: register === 'ticket_counter' ? 'Ticket Counter Cash' : 'Supermarket Cash',
      targetAccount: category,
      amount: Number(amount),
      description: description || `Expense to ${supplierName || category}`,
      category,
      vatStatus: 'no_vat',
      vatPercentage: 0,
      vatAmount: 0,
      totalPaid: Number(amount),
      supplierName,
      invoiceNumber,
      referenceId: receiptReference,
      createdBy: 'User'
    });

    setAmount('');
    setSupplierName('');
    setInvoiceNumber('');
    setReceiptReference('');
    setDescription('');
  };

  const expenseTxs = transactions.filter(t => t.type === 'expense');

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm flex items-center justify-between">
        <div className="flex items-center space-x-3">
          <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center">
            <ReceiptText className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-slate-900">Expenses Management</h2>
            <p className="text-xs text-slate-500">Record operational expenses and petty cash disbursements with proper categories.</p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Expense Form */}
        <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm">
          <h3 className="text-base font-bold text-slate-900 mb-4">Record New Expense</h3>
          <form onSubmit={handleExpenseSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold uppercase text-slate-500 mb-1.5">Cash Register</label>
              <select
                value={register}
                onChange={(e) => setRegister(e.target.value as any)}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm font-medium focus:outline-none focus:border-emerald-500"
              >
                <option value="ticket_counter">Ticket Counter Cash</option>
                <option value="supermarket">Supermarket Cash</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase text-slate-500 mb-1.5">Accounting Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm font-medium focus:outline-none focus:border-emerald-500"
              >
                <option value="Café Expenses">Café Expenses</option>
                <option value="Supermarket Expense">Supermarket Expense</option>
                <option value="Supermarket Petty Cash">Supermarket Petty Cash</option>
                <option value="Ticket Counter Minus Balance">Ticket Counter Minus Balance</option>
                <option value="Buggy Petrol">Buggy Petrol</option>
                <option value="Buggy Station Rent">Buggy Station Rent</option>
                <option value="Buggy Repair Maintenance">Buggy Repair Maintenance</option>
                <option value="Studio Expense">Studio Expense</option>
                <option value="Review">Review</option>
                <option value="Water">Water</option>
                <option value="Vegetable">Vegetable</option>
                <option value="Printing">Printing</option>
                <option value="Tripa Expense">Tripa Expense</option>
                <option value="Miscellaneous">Miscellaneous</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase text-slate-500 mb-1.5">Expense Amount (AED)</label>
              <input
                type="number"
                step="0.01"
                placeholder="0.00"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                required
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm font-medium focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase text-slate-500 mb-1.5">Supplier Name</label>
              <input
                type="text"
                placeholder="Supplier or vendor..."
                value={supplierName}
                onChange={(e) => setSupplierName(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-500 mb-1.5">Invoice #</label>
                <input
                  type="text"
                  placeholder="INV-001"
                  value={invoiceNumber}
                  onChange={(e) => setInvoiceNumber(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-500 mb-1.5">Receipt Ref</label>
                <input
                  type="text"
                  placeholder="REF-99"
                  value={receiptReference}
                  onChange={(e) => setReceiptReference(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase text-slate-500 mb-1.5">Date</label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                required
                className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase text-slate-500 mb-1.5">Description</label>
              <input
                type="text"
                placeholder="Expense particulars..."
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm focus:outline-none focus:border-emerald-500"
              />
            </div>

            <button
              type="submit"
              className="w-full py-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-semibold text-sm transition shadow-md shadow-rose-900/20"
            >
              Post Expense Entry
            </button>
          </form>
        </div>

        {/* Expense List */}
        <div className="lg:col-span-2 bg-white rounded-2xl p-6 border border-slate-200 shadow-sm">
          <h3 className="text-base font-bold text-slate-900 mb-4">Recorded Expenses</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-slate-400 font-medium text-xs">
                  <th className="pb-3">Date</th>
                  <th className="pb-3">Category</th>
                  <th className="pb-3">Description</th>
                  <th className="pb-3 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {expenseTxs.map(t => (
                  <tr key={t.id} className="hover:bg-slate-50/50">
                    <td className="py-3 font-mono text-xs text-slate-600">{t.date}</td>
                    <td className="py-3 font-medium text-slate-900">{t.category}</td>
                    <td className="py-3 text-slate-600 text-xs">{t.description}</td>
                    <td className="py-3 text-right font-semibold text-rose-600">AED {t.totalPaid.toLocaleString()}</td>
                  </tr>
                ))}
                {expenseTxs.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-slate-400">No expenses recorded yet.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
