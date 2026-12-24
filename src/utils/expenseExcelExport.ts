import * as XLSX from 'xlsx';
import { Transaction } from '../types/accounting';
import {
  isAdvanceGivenTx,
  isAdvanceReturnedTx,
  isBillAgainstAdvanceTx,
} from './staffExpenseAdvances';
import { getVisibleStaffName } from '../data/defaultAccounts';

export type ExpenseEntryFilterType =
  | 'all'
  | 'direct'
  | 'advance_given'
  | 'bill_against_advance'
  | 'advance_returned';

export interface ExpenseExportFilterOptions {
  startDate?: string; // YYYY-MM-DD inclusive
  endDate?: string; // YYYY-MM-DD inclusive
  entryType?: ExpenseEntryFilterType;
  category?: string;
  subCategory?: string;
  register?: string;
}

export interface ExpenseExportMeta {
  startDate?: string;
  endDate?: string;
  entryType?: ExpenseEntryFilterType;
  category?: string;
  subCategory?: string;
}

export interface ExpenseExportSummary {
  count: number;
  directTotal: number;
  billsAgainstAdvanceTotal: number;
  advanceGivenTotal: number;
  advanceReturnedTotal: number;
  businessExpenseTotal: number; // Direct + Bills Against Advance (excludes advance issuances & cash returns)
}

function getEntryTypeLabel(tx: Transaction): string {
  if (isAdvanceGivenTx(tx)) return 'Staff Advance Given';
  if (isBillAgainstAdvanceTx(tx)) return 'Bill Against Advance';
  if (isAdvanceReturnedTx(tx)) return 'Advance Cash Returned';
  return 'Direct Expense';
}

function getRegisterLabel(register: Transaction['register']): string {
  if (register === 'ticket_counter') return 'Ticket Counter Cash';
  if (register === 'bank_payment') return 'Bank Payment';
  if (register === 'general') return 'Advance Settlement (No Cash)';
  return 'Supermarket Cash';
}

function isDamageChargesReceivedTx(tx: Transaction): boolean {
  const cat = String(tx.category || '').trim().toLowerCase();
  const sub = String(tx.subCategory || '').trim().toLowerCase();
  const desc = String(tx.description || '').trim().toLowerCase();
  return (
    cat === 'damage charges received' ||
    sub === 'damage charges received' ||
    desc.includes('damage charges received')
  );
}

/**
 * Filters posted expense and advance-return transactions strictly by
 * inclusive YYYY-MM-DD date bounds and optional type/category/sub-category filters.
 */
export function filterExpensesForExport(
  transactions: Transaction[],
  options: ExpenseExportFilterOptions = {}
): Transaction[] {
  const start = (options.startDate || '').trim();
  const end = (options.endDate || '').trim();
  const entryType = options.entryType || 'all';
  const category = (options.category || 'all').trim();
  const subCategory = (options.subCategory || 'all').trim();
  const register = (options.register || 'all').trim();

  return transactions
    .filter((t) => {
      if (!t || t.status !== 'posted') return false;
      if (t.type !== 'expense' && !isAdvanceReturnedTx(t)) return false;

      const txDate = String(t.date || '').trim();
      if (start && txDate < start) return false;
      if (end && txDate > end) return false;

      if (entryType === 'advance_given' && !isAdvanceGivenTx(t)) return false;
      if (entryType === 'bill_against_advance' && !isBillAgainstAdvanceTx(t)) return false;
      if (entryType === 'advance_returned' && !isAdvanceReturnedTx(t)) return false;
      if (
        entryType === 'direct' &&
        (isAdvanceGivenTx(t) || isBillAgainstAdvanceTx(t) || isAdvanceReturnedTx(t))
      ) {
        return false;
      }

      if (category !== 'all' && t.category !== category) return false;
      if (subCategory !== 'all' && (t.subCategory || '') !== subCategory) return false;
      if (register !== 'all' && t.register !== register) return false;

      return true;
    })
    .sort((a, b) => {
      const cmp = String(a.date || '').localeCompare(String(b.date || ''));
      if (cmp !== 0) return cmp;
      return String(a.timestamp || '').localeCompare(String(b.timestamp || ''));
    });
}

export function summarizeExpensesForExport(rows: Transaction[]): ExpenseExportSummary {
  let directTotal = 0;
  let billsAgainstAdvanceTotal = 0;
  let advanceGivenTotal = 0;
  let advanceReturnedTotal = 0;

  for (const t of rows) {
    const amt = Number(t.totalPaid ?? t.amount) || 0;
    if (isAdvanceGivenTx(t)) {
      advanceGivenTotal += amt;
    } else if (isBillAgainstAdvanceTx(t)) {
      billsAgainstAdvanceTotal += amt;
    } else if (isAdvanceReturnedTx(t)) {
      advanceReturnedTotal += amt;
    } else {
      directTotal += amt;
    }
  }

  const round2 = (n: number) => Math.round(n * 100) / 100;
  return {
    count: rows.length,
    directTotal: round2(directTotal),
    billsAgainstAdvanceTotal: round2(billsAgainstAdvanceTotal),
    advanceGivenTotal: round2(advanceGivenTotal),
    advanceReturnedTotal: round2(advanceReturnedTotal),
    businessExpenseTotal: round2(directTotal + billsAgainstAdvanceTotal),
  };
}

export function buildExpenseExportFilename(meta: ExpenseExportMeta = {}): string {
  const start = (meta.startDate || '').trim();
  const end = (meta.endDate || '').trim();
  if (start && end) {
    return `Expenses_${start}_to_${end}.xlsx`;
  }
  if (start) {
    return `Expenses_From_${start}.xlsx`;
  }
  if (end) {
    return `Expenses_UpTo_${end}.xlsx`;
  }
  return 'Expenses_All_Dates.xlsx';
}

export function buildExpensesExcelWorkbook(
  rows: Transaction[],
  meta: ExpenseExportMeta = {}
): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  const summary = summarizeExpensesForExport(rows);

  const detailRows: Record<string, string | number>[] = rows.map((t) => {
    const amt = Math.round((Number(t.totalPaid ?? t.amount) || 0) * 100) / 100;
    const isReturn = isAdvanceReturnedTx(t);
    const hideStaff = isDamageChargesReceivedTx(t);
    return {
      Date: t.date,
      'Entry Type': getEntryTypeLabel(t),
      'Register / Source': getRegisterLabel(t.register),
      Category: t.category || '',
      'Sub-Category': t.subCategory || '',
      'Staff Member': hideStaff ? '' : getVisibleStaffName(t),
      'Supplier / Vendor':
        t.supplierName && (t.supplierName !== t.staffName || Boolean(getVisibleStaffName(t)))
          ? t.supplierName
          : '',
      'Advance ID': t.advanceTransactionId || (isAdvanceGivenTx(t) ? t.id : ''),
      'Invoice #': t.invoiceNumber || '',
      'Receipt Ref': t.referenceId || '',
      Description: t.description || '',
      'Amount (AED)': isReturn ? -amt : amt,
      'Cash In / Out': isReturn ? 'Cash Returned (+)' : 'Expense / Advance (-)',
    };
  });

  if (detailRows.length > 0) {
    const netOutflow =
      Math.round(
        (summary.directTotal +
          summary.billsAgainstAdvanceTotal +
          summary.advanceGivenTotal -
          summary.advanceReturnedTotal) *
          100
      ) / 100;

    detailRows.push({
      Date: 'TOTAL',
      'Entry Type': `${rows.length} record(s)`,
      'Register / Source': '',
      Category: '',
      'Sub-Category': '',
      'Staff Member': '',
      'Supplier / Vendor': '',
      'Advance ID': '',
      'Invoice #': '',
      'Receipt Ref': '',
      Description: 'Business Expenses (Direct + Bills): AED ' + summary.businessExpenseTotal.toFixed(2),
      'Amount (AED)': netOutflow,
      'Cash In / Out': 'Net Total',
    });
  }

  const wsDetail = XLSX.utils.json_to_sheet(
    detailRows.length > 0
      ? detailRows
      : [
          {
            Date: '',
            'Entry Type': 'No expenses found for selected date range',
            'Register / Source': '',
            Category: '',
            'Sub-Category': '',
            'Staff Member': '',
            'Supplier / Vendor': '',
            'Advance ID': '',
            'Invoice #': '',
            'Receipt Ref': '',
            Description: '',
            'Amount (AED)': 0,
            'Cash In / Out': '',
          },
        ]
  );

  wsDetail['!cols'] = [
    { wch: 12 },
    { wch: 22 },
    { wch: 26 },
    { wch: 24 },
    { wch: 24 },
    { wch: 18 },
    { wch: 20 },
    { wch: 24 },
    { wch: 14 },
    { wch: 14 },
    { wch: 38 },
    { wch: 15 },
    { wch: 22 },
  ];

  XLSX.utils.book_append_sheet(wb, wsDetail, 'Expenses');

  // Category-wise summary (Direct + Bills Against Advance)
  const catMap = new Map<string, { count: number; direct: number; bills: number }>();
  for (const t of rows) {
    if (isAdvanceGivenTx(t) || isAdvanceReturnedTx(t)) continue;
    const cat = t.category || 'Uncategorized';
    const curr = catMap.get(cat) || { count: 0, direct: 0, bills: 0 };
    const amt = Number(t.totalPaid ?? t.amount) || 0;
    curr.count += 1;
    if (isBillAgainstAdvanceTx(t)) curr.bills += amt;
    else curr.direct += amt;
    catMap.set(cat, curr);
  }

  const dateLabel =
    meta.startDate && meta.endDate
      ? `${meta.startDate} to ${meta.endDate}`
      : meta.startDate
        ? `From ${meta.startDate}`
        : meta.endDate
          ? `Up to ${meta.endDate}`
          : 'All Dates';

  const summaryRows: Record<string, string | number>[] = [
    { Metric: 'Report Period', Value: dateLabel },
    { Metric: 'Total Exported Rows', Value: summary.count },
    { Metric: 'Direct Cash / Bank Expenses (AED)', Value: summary.directTotal },
    { Metric: 'Bills Against Advance (AED)', Value: summary.billsAgainstAdvanceTotal },
    {
      Metric: 'Total Business Expenses — Direct + Bills (AED)',
      Value: summary.businessExpenseTotal,
    },
    { Metric: 'Staff Advances Given (AED)', Value: summary.advanceGivenTotal },
    { Metric: 'Advance Cash Returned (AED)', Value: summary.advanceReturnedTotal },
  ];

  if (meta.entryType && meta.entryType !== 'all') {
    summaryRows.push({ Metric: 'Entry Type Filter', Value: meta.entryType });
  }
  if (meta.category && meta.category !== 'all') {
    summaryRows.push({ Metric: 'Category Filter', Value: meta.category });
  }
  if (meta.subCategory && meta.subCategory !== 'all') {
    summaryRows.push({ Metric: 'Sub-Category Filter', Value: meta.subCategory });
  }

  const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
  wsSummary['!cols'] = [{ wch: 46 }, { wch: 24 }];
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Summary');

  const categoryRows = Array.from(catMap.entries())
    .map(([categoryName, vals]) => ({
      Category: categoryName,
      Entries: vals.count,
      'Direct Expenses (AED)': Math.round(vals.direct * 100) / 100,
      'Bills Against Advance (AED)': Math.round(vals.bills * 100) / 100,
      'Total Expense (AED)': Math.round((vals.direct + vals.bills) * 100) / 100,
    }))
    .sort((a, b) => b['Total Expense (AED)'] - a['Total Expense (AED)']);

  if (categoryRows.length > 0) {
    const wsCats = XLSX.utils.json_to_sheet(categoryRows);
    wsCats['!cols'] = [{ wch: 28 }, { wch: 10 }, { wch: 22 }, { wch: 26 }, { wch: 20 }];
    XLSX.utils.book_append_sheet(wb, wsCats, 'By Category');
  }

  return wb;
}

export function exportExpensesToExcel(
  rows: Transaction[],
  meta: ExpenseExportMeta = {}
): string {
  const wb = buildExpensesExcelWorkbook(rows, meta);
  const filename = buildExpenseExportFilename(meta);
  XLSX.writeFile(wb, filename);
  return filename;
}
