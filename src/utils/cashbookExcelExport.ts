import * as XLSX from 'xlsx';
import { Transaction } from '../types/accounting';
import { getVisibleStaffName } from '../data/defaultAccounts';
import { isBillAgainstAdvanceTx, isTrackOnlyAdvanceTx } from './staffExpenseAdvances';

export interface CashbookExportMeta {
  title: string;
  register: 'ticket_counter' | 'supermarket' | 'all';
  startDate?: string;
  endDate?: string;
  inflow?: number;
  outflow?: number;
  net?: number;
  nonCashAdvCount?: number;
}

function formatRegisterLabel(reg: Transaction['register']): string {
  if (reg === 'ticket_counter') return 'Ticket Counter';
  if (reg === 'bank_payment') return 'Bank Payment';
  if (reg === 'general') return 'Owner / General';
  return 'Supermarket';
}

function isOutflowTx(tx: Transaction): boolean {
  return tx.type === 'expense' || tx.type === 'shortage' || tx.type === 'transfer';
}

export function buildCashbookExportFilename(
  meta: Pick<CashbookExportMeta, 'register' | 'startDate' | 'endDate'>,
  ext: 'xlsx' | 'csv' = 'xlsx'
): string {
  const regSlug =
    meta.register === 'ticket_counter'
      ? 'Ticket_Counter'
      : meta.register === 'supermarket'
        ? 'Supermarket'
        : 'All_Cashbooks';
  const start = (meta.startDate || '').trim();
  const end = (meta.endDate || '').trim();
  const datePart =
    start && end
      ? `${start}_to_${end}`
      : start
        ? `From_${start}`
        : end
          ? `UpTo_${end}`
          : 'All_Dates';
  return `${regSlug}_${datePart}.${ext}`;
}

export function buildCashbookExcelWorkbook(
  rows: Transaction[],
  meta: CashbookExportMeta
): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();

  let computedIn = 0;
  let computedOut = 0;
  let computedNonCash = 0;

  const detailRows: Record<string, string | number>[] = rows.map((tx) => {
    const amt = Math.round((Number(tx.amount) || 0) * 100) / 100;
    const outflow = isOutflowTx(tx);
    const isNonCash = isBillAgainstAdvanceTx(tx) || isTrackOnlyAdvanceTx(tx);
    if (tx.status === 'posted') {
      if (isNonCash) {
        computedNonCash += 1;
      } else if (outflow) {
        computedOut += amt;
      } else {
        computedIn += amt;
      }
    }

    const visibleStaff = getVisibleStaffName(tx);
    const safeSupplier =
      tx.supplierName && (tx.supplierName !== tx.staffName || Boolean(visibleStaff))
        ? tx.supplierName
        : '';

    return {
      Date: tx.date,
      Register: formatRegisterLabel(tx.register),
      Type: String(tx.type || '').replace(/_/g, ' '),
      Category: tx.category || '',
      'Sub-Category': tx.subCategory || '',
      'Staff Member': visibleStaff,
      'Supplier / Vendor': safeSupplier,
      'Invoice #': tx.invoiceNumber || '',
      Reference: tx.referenceId || '',
      Description: tx.description || '',
      'Cash In (AED)': !isNonCash && !outflow ? amt : 0,
      'Cash Out (AED)': !isNonCash && outflow ? amt : 0,
      'Non-Cash Adv/Bill (AED)': isNonCash ? amt : 0,
      Status: tx.status,
    };
  });

  const round2 = (n: number) => Math.round(n * 100) / 100;
  const totalIn = meta.inflow !== undefined ? round2(meta.inflow) : round2(computedIn);
  const totalOut = meta.outflow !== undefined ? round2(meta.outflow) : round2(computedOut);
  const totalNet = meta.net !== undefined ? round2(meta.net) : round2(totalIn - totalOut);
  const nonCashCount =
    meta.nonCashAdvCount !== undefined ? meta.nonCashAdvCount : computedNonCash;

  if (detailRows.length > 0) {
    detailRows.push({
      Date: 'TOTAL',
      Register: meta.title,
      Type: `${rows.length} row(s)`,
      Category: '',
      'Sub-Category': '',
      'Staff Member': '',
      'Supplier / Vendor': '',
      'Invoice #': '',
      Reference: '',
      Description: `Net Cash Flow: AED ${totalNet.toFixed(2)}`,
      'Cash In (AED)': totalIn,
      'Cash Out (AED)': totalOut,
      'Non-Cash Adv/Bill (AED)': 0,
      Status: 'posted totals',
    });
  }

  const wsEntries = XLSX.utils.json_to_sheet(
    detailRows.length > 0
      ? detailRows
      : [
          {
            Date: '',
            Register: meta.title,
            Type: 'No entries match current filters',
            Category: '',
            'Sub-Category': '',
            'Staff Member': '',
            'Supplier / Vendor': '',
            'Invoice #': '',
            Reference: '',
            Description: '',
            'Cash In (AED)': 0,
            'Cash Out (AED)': 0,
            'Non-Cash Adv/Bill (AED)': 0,
            Status: '',
          },
        ]
  );

  wsEntries['!cols'] = [
    { wch: 12 },
    { wch: 16 },
    { wch: 18 },
    { wch: 24 },
    { wch: 24 },
    { wch: 18 },
    { wch: 20 },
    { wch: 14 },
    { wch: 16 },
    { wch: 38 },
    { wch: 15 },
    { wch: 15 },
    { wch: 22 },
    { wch: 12 },
  ];

  XLSX.utils.book_append_sheet(wb, wsEntries, 'Cashbook Entries');

  const dateRangeLabel =
    meta.startDate && meta.endDate
      ? `${meta.startDate} to ${meta.endDate}`
      : meta.startDate
        ? `From ${meta.startDate}`
        : meta.endDate
          ? `Up to ${meta.endDate}`
          : 'All Dates';

  const summaryRows = [
    { Field: 'Cashbook / Counter', Value: meta.title },
    { Field: 'Date Range', Value: dateRangeLabel },
    { Field: 'Exported Entries', Value: rows.length },
    { Field: 'Cash In Total (AED)', Value: totalIn },
    { Field: 'Cash Out Total (AED)', Value: totalOut },
    { Field: 'Net Cash Flow (AED)', Value: totalNet },
    { Field: 'Non-Cash Advance / Bill Rows (excluded from Cash Out)', Value: nonCashCount },
  ];

  const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
  wsSummary['!cols'] = [{ wch: 48 }, { wch: 28 }];
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Summary');

  return wb;
}

export function exportCashbookToExcel(
  rows: Transaction[],
  meta: CashbookExportMeta
): string {
  const wb = buildCashbookExcelWorkbook(rows, meta);
  const filename = buildCashbookExportFilename(meta, 'xlsx');
  XLSX.writeFile(wb, filename);
  return filename;
}

function escapeCsvCell(value: string | number | undefined | null): string {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportCashbookToCsv(
  rows: Transaction[],
  meta: CashbookExportMeta
): string {
  const headers = [
    'Date',
    'Register',
    'Type',
    'Category',
    'Sub-Category',
    'Staff Member',
    'Supplier / Vendor',
    'Invoice #',
    'Reference',
    'Description',
    'Cash In (AED)',
    'Cash Out (AED)',
    'Non-Cash Adv/Bill (AED)',
    'Status',
  ];

  const lines = [headers.map(escapeCsvCell).join(',')];

  for (const tx of rows) {
    const amt = Math.round((Number(tx.amount) || 0) * 100) / 100;
    const outflow = isOutflowTx(tx);
    const isNonCash = isBillAgainstAdvanceTx(tx) || isTrackOnlyAdvanceTx(tx);
    const visibleStaff = getVisibleStaffName(tx);
    const safeSupplier =
      tx.supplierName && (tx.supplierName !== tx.staffName || Boolean(visibleStaff))
        ? tx.supplierName
        : '';

    lines.push(
      [
        tx.date,
        formatRegisterLabel(tx.register),
        String(tx.type || '').replace(/_/g, ' '),
        tx.category || '',
        tx.subCategory || '',
        visibleStaff,
        safeSupplier,
        tx.invoiceNumber || '',
        tx.referenceId || '',
        tx.description || '',
        !isNonCash && !outflow ? amt.toFixed(2) : '0.00',
        !isNonCash && outflow ? amt.toFixed(2) : '0.00',
        isNonCash ? amt.toFixed(2) : '0.00',
        tx.status,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], {
    type: 'text/csv;charset=utf-8;',
  });
  const filename = buildCashbookExportFilename(meta, 'csv');
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
  return filename;
}
