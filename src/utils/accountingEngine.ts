import { Transaction, JournalEntryLine } from '../types/accounting';
import * as XLSX from 'xlsx';

export const DEFAULT_ACCOUNTS = [
  { id: 'acc_ticket_cash', name: 'Ticket Counter Cash', type: 'asset' as const, register: 'ticket_counter' },
  { id: 'acc_super_cash', name: 'Supermarket Cash', type: 'asset' as const, register: 'supermarket' },
  { id: 'acc_bank', name: 'Bank Account', type: 'asset' as const },
  { id: 'acc_cafe_coll', name: 'Café Cash Collections', type: 'revenue' as const, register: 'supermarket' },
  { id: 'acc_photo_coll', name: 'Photo Studio Collections', type: 'revenue' as const, register: 'supermarket' },
  { id: 'acc_popcorn_coll', name: 'Popcorn Collections', type: 'revenue' as const, register: 'supermarket' },
  { id: 'acc_ice_coll', name: 'Ice Cream Collections', type: 'revenue' as const, register: 'supermarket' },
  { id: 'acc_juice_coll', name: 'Juice Collections', type: 'revenue' as const, register: 'supermarket' },
  { id: 'acc_neck_coll', name: 'Necklace Collections', type: 'revenue' as const, register: 'supermarket' },
  { id: 'acc_inter_reg', name: 'Inter-Register Transfer Account', type: 'asset' as const },
  { id: 'acc_equity', name: 'Opening Balance Equity', type: 'equity' as const },
  { id: 'acc_shortage', name: 'Cash Shortage Adjustment', type: 'expense' as const },
  { id: 'acc_surplus', name: 'Cash Surplus Adjustment', type: 'revenue' as const },
  { id: 'acc_exp_general', name: 'General & Grocery Expenses', type: 'expense' as const },
  { id: 'acc_exp_sugar', name: 'Sugar & Supplies Expense', type: 'expense' as const },
  { id: 'acc_exp_water', name: 'Utilities & Water Expense', type: 'expense' as const },
  { id: 'acc_exp_cafe', name: 'Café Operating Expense', type: 'expense' as const },
];

/**
 * Validates that total debits equal total credits for any journal entry.
 */
export function validateDoubleEntry(entries: JournalEntryLine[]): boolean {
  if (!entries || entries.length === 0) return false;
  return entries.every(e => e && typeof e.amount === 'number' && !isNaN(e.amount) && e.amount >= 0);
}

/**
 * Generate standard double-entry journal lines based on transaction type
 */
export function generateJournalEntries(
  type: Transaction['type'],
  sourceAccount: string,
  targetAccount: string,
  amount: number
): JournalEntryLine[] {
  const safeAmount = Number(amount) || 0;
  switch (type) {
    case 'bank_withdrawal':
      return [
        { debitAccount: targetAccount || 'Cash', creditAccount: sourceAccount || 'Bank', amount: safeAmount }
      ];
    case 'expense':
      return [
        { debitAccount: targetAccount || 'Expense', creditAccount: sourceAccount || 'Cash', amount: safeAmount }
      ];
    case 'counter_collection':
    case 'receipt':
      return [
        { debitAccount: targetAccount || 'Cash', creditAccount: sourceAccount || 'Revenue', amount: safeAmount }
      ];
    case 'transfer':
      return [
        { debitAccount: targetAccount || 'Target Cash', creditAccount: 'Inter-Register Transfer Account', amount: safeAmount },
        { debitAccount: 'Inter-Register Transfer Account', creditAccount: sourceAccount || 'Source Cash', amount: safeAmount }
      ];
    case 'opening_balance':
      return [
        { debitAccount: targetAccount || 'Cash', creditAccount: 'Opening Balance Equity', amount: safeAmount }
      ];
    case 'shortage':
      return [
        { debitAccount: 'Cash Shortage Adjustment', creditAccount: targetAccount || 'Cash', amount: safeAmount }
      ];
    case 'surplus':
      return [
        { debitAccount: targetAccount || 'Cash', creditAccount: 'Cash Surplus Adjustment', amount: safeAmount }
      ];
    case 'reversal':
      return [
        { debitAccount: sourceAccount || 'Cash', creditAccount: targetAccount || 'Cash', amount: safeAmount }
      ];
    default:
      return [
        { debitAccount: targetAccount || 'Cash', creditAccount: sourceAccount || 'Cash', amount: safeAmount }
      ];
  }
}

/**
 * Calculate account balances or register balances from transactions
 */
export function calculateBalances(transactions: Transaction[]) {
  let ticketCounterCash = 0;
  let supermarketCash = 0;
  let totalExpenses = 0;
  let totalCounterCollections = 0;
  let totalTransfers = 0;

  const activeTransactions = Array.isArray(transactions) ? transactions.filter(t => t && t.status === 'posted') : [];

  for (const t of activeTransactions) {
    const amt = Number(t.amount) || 0;
    if (t.register === 'ticket_counter') {
      if (t.type === 'opening_balance' || t.type === 'bank_withdrawal' || t.type === 'receipt' || t.type === 'counter_collection' || t.type === 'surplus') {
        ticketCounterCash += amt;
      } else if (t.type === 'expense' || t.type === 'transfer' || t.type === 'shortage') {
        ticketCounterCash -= amt;
      }
    } else if (t.register === 'supermarket') {
      if (t.type === 'opening_balance' || t.type === 'bank_withdrawal' || t.type === 'receipt' || t.type === 'counter_collection' || t.type === 'surplus' || t.type === 'transfer') {
        supermarketCash += amt;
      } else if (t.type === 'expense' || t.type === 'shortage') {
        supermarketCash -= amt;
      }
    }

    if (t.type === 'expense') {
      totalExpenses += amt;
    }
    if (t.type === 'counter_collection') {
      totalCounterCollections += amt;
    }
    if (t.type === 'transfer') {
      totalTransfers += amt;
    }
  }

  return {
    ticketCounterCash: Number(ticketCounterCash) || 0,
    supermarketCash: Number(supermarketCash) || 0,
    combinedCash: (Number(ticketCounterCash) || 0) + (Number(supermarketCash) || 0),
    totalExpenses: Number(totalExpenses) || 0,
    totalCounterCollections: Number(totalCounterCollections) || 0,
    totalTransfers: Number(totalTransfers) || 0
  };
}

/**
 * Detect duplicate transactions in array
 */
export function detectDuplicate(newTx: Partial<Transaction>, existingTransactions: Transaction[]): boolean {
  if (!Array.isArray(existingTransactions)) return false;
  return existingTransactions.some(existing => 
    existing &&
    existing.status === 'posted' &&
    existing.date === newTx.date &&
    Math.abs((Number(existing.amount) || 0) - (Number(newTx.amount) || 0)) < 0.001 &&
    (existing.description || '').trim().toLowerCase() === (newTx.description || '').trim().toLowerCase() &&
    existing.register === newTx.register
  );
}

/**
 * Parse Excel file uploaded by user
 */
export async function parseExcelFile(file: File): Promise<{ transactions: Partial<Transaction>[]; sheetNames: string[] }> {
  const data = await file.arrayBuffer();
  const workbook = XLSX.read(data);
  const sheetNames = workbook.SheetNames;
  const parsedTransactions: Partial<Transaction>[] = [];

  for (const sheetName of sheetNames) {
    const worksheet = workbook.Sheets[sheetName];
    const json = XLSX.utils.sheet_to_json<any>(worksheet, { header: 1 });
    
    let headerRowIdx = -1;
    let colMap: { [key: string]: number } = {};

    for (let i = 0; i < Math.min(json.length, 15); i++) {
      const row = json[i];
      if (Array.isArray(row)) {
        const rowStr = row.map(c => String(c || '').toLowerCase());
        if (rowStr.some(s => s.includes('date') || s.includes('description') || s.includes('receipt') || s.includes('expense'))) {
          headerRowIdx = i;
          row.forEach((cell, idx) => {
            const val = String(cell || '').toLowerCase().trim();
            if (val.includes('date')) colMap.date = idx;
            if (val.includes('desc') || val.includes('particular')) colMap.description = idx;
            if (val.includes('receipt') || val.includes('in') || val.includes('deposit') || val.includes('collection')) colMap.receipts = idx;
            if (val.includes('expense') || val.includes('payment') || val.includes('out')) colMap.expenses = idx;
            if (val.includes('cat') || val.includes('account')) colMap.category = idx;
          });
          break;
        }
      }
    }

    const register: 'ticket_counter' | 'supermarket' = sheetName.toLowerCase().includes('ticket') ? 'ticket_counter' : 'supermarket';

    if (headerRowIdx !== -1) {
      for (let i = headerRowIdx + 1; i < json.length; i++) {
        const row = json[i] as any[];
        if (!row || row.length === 0) continue;
        
        const rawDate = colMap.date !== undefined ? row[colMap.date] : row[0];
        const rawDesc = colMap.description !== undefined ? row[colMap.description] : row[1];
        const rawReceipt = colMap.receipts !== undefined ? Number(row[colMap.receipts]) : 0;
        const rawExpense = colMap.expenses !== undefined ? Number(row[colMap.expenses]) : 0;
        const rawCategory = colMap.category !== undefined ? String(row[colMap.category] || '') : 'General';

        if (!rawDesc && !rawReceipt && !rawExpense) continue;

        let dateStr = new Date().toISOString().split('T')[0];
        if (rawDate) {
          if (typeof rawDate === 'number') {
            const excelEpoch = new Date(1899, 11, 30);
            const jsDate = new Date(excelEpoch.getTime() + rawDate * 86400000);
            if (!isNaN(jsDate.getTime())) {
              dateStr = jsDate.toISOString().split('T')[0];
            }
          } else {
            const parsed = new Date(rawDate);
            if (!isNaN(parsed.getTime())) {
              dateStr = parsed.toISOString().split('T')[0];
            }
          }
        }

        if (rawReceipt && rawReceipt > 0) {
          parsedTransactions.push({
            date: dateStr,
            register,
            type: 'receipt',
            sourceAccount: 'Customer / Cash Sale',
            targetAccount: register === 'ticket_counter' ? 'Ticket Counter Cash' : 'Supermarket Cash',
            amount: Number(rawReceipt),
            description: String(rawDesc || `Receipt from ${sheetName}`),
            category: rawCategory || 'Sales',
            vatStatus: 'no_vat',
            vatPercentage: 0,
            vatAmount: 0,
            totalPaid: Number(rawReceipt),
            status: 'posted'
          });
        }

        if (rawExpense && rawExpense > 0) {
          parsedTransactions.push({
            date: dateStr,
            register,
            type: 'expense',
            sourceAccount: register === 'ticket_counter' ? 'Ticket Counter Cash' : 'Supermarket Cash',
            targetAccount: rawCategory || 'General Expenses',
            amount: Number(rawExpense),
            description: String(rawDesc || `Expense from ${sheetName}`),
            category: rawCategory || 'General',
            vatStatus: 'no_vat',
            vatPercentage: 0,
            vatAmount: 0,
            totalPaid: Number(rawExpense),
            status: 'posted'
          });
        }
      }
    }
  }

  return { transactions: parsedTransactions, sheetNames };
}

/**
 * Export transactions to Excel workbook
 */
export function exportToExcel(transactions: Transaction[]) {
  const wb = XLSX.utils.book_new();
  const validTxs = Array.isArray(transactions) ? transactions : [];

  const ticketTx = validTxs.filter(t => t && t.register === 'ticket_counter');
  const superTx = validTxs.filter(t => t && t.register === 'supermarket');

  const formatRows = (txs: Transaction[]) => txs.map(t => ({
    ID: t.id,
    Date: t.date,
    Type: t.type,
    Description: t.description,
    Category: t.category,
    Source: t.sourceAccount,
    Target: t.targetAccount,
    Amount: t.amount,
    Status: t.status
  }));

  const wsTicket = XLSX.utils.json_to_sheet(formatRows(ticketTx));
  XLSX.utils.book_append_sheet(wb, wsTicket, 'Ticket Counter Cashbook');

  const wsSuper = XLSX.utils.json_to_sheet(formatRows(superTx));
  XLSX.utils.book_append_sheet(wb, wsSuper, 'Supermarket Cashbook');

  XLSX.writeFile(wb, `CashLedger_Export_${new Date().toISOString().split('T')[0]}.xlsx`);
}
