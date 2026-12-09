import ExcelJS from 'exceljs';
import { Transaction } from '../types/accounting';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatExcelDate(dateStr: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || '').trim());
  if (!match) return dateStr || '';
  const year = match[1].slice(2);
  const monthIdx = Number(match[2]) - 1;
  const day = match[3];
  const monthName = MONTHS[monthIdx] || match[2];
  return `${day}-${monthName}-${year}`;
}

export interface BankPaymentExportOptions {
  filterSummary: string;
}

export async function exportBankPaymentsToExcel(
  payments: Transaction[],
  options?: BankPaymentExportOptions
) {
  const sorted = [...payments]
    .filter((t) => t && t.status === 'posted')
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Desert Extreme Adventure';
  workbook.created = new Date();

  const currencyFmt = '#,##0.00';
  const percentFmt = '0.0%';
  const thinBorder: Partial<ExcelJS.Border> = { style: 'thin', color: { argb: 'FFCBD5E1' } };
  const medBorder: Partial<ExcelJS.Border> = { style: 'medium', color: { argb: 'FF1E293B' } };
  const doubleBottom: Partial<ExcelJS.Border> = { style: 'double', color: { argb: 'FF0F172A' } };

  const totalAmount = sorted.reduce((s, t) => s + (Number(t.amount) || 0), 0);
  const totalVat = sorted.reduce((s, t) => s + (Number(t.vatAmount) || 0), 0);
  const totalNet = Math.max(0, totalAmount - totalVat);
  const avgPayment = sorted.length > 0 ? totalAmount / sorted.length : 0;

  const filterText = options?.filterSummary || 'All Recorded Bank Payments';
  const exportedOn = formatExcelDate(new Date().toISOString().split('T')[0]);

  // =========================================================================
  // SHEET 1: SUMMARY & CATEGORY BREAKDOWN
  // =========================================================================
  const wsSummary = workbook.addWorksheet('Summary & Categories', {
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });
  wsSummary.columns = [
    { width: 32 }, // A: Category / Metric
    { width: 14 }, // B: Entries
    { width: 14 }, // C: Share %
    { width: 18 }, // D: Net Excl VAT
    { width: 16 }, // E: VAT (AED)
    { width: 20 }, // F: Total Paid (AED)
  ];

  wsSummary.mergeCells('A1:F1');
  const sTitle = wsSummary.getCell('A1');
  sTitle.value = 'Desert Extreme Adventure — Bank Payments Report';
  sTitle.font = { name: 'Calibri', size: 16, bold: true, color: { argb: 'FFFFFFFF' } };
  sTitle.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  sTitle.alignment = { vertical: 'middle', horizontal: 'center' };
  wsSummary.getRow(1).height = 30;

  wsSummary.mergeCells('A2:F2');
  const sSub = wsSummary.getCell('A2');
  sSub.value = `Scope: ${filterText}   |   Exported: ${exportedOn}`;
  sSub.font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FFE2E8F0' } };
  sSub.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
  sSub.alignment = { vertical: 'middle', horizontal: 'center' };
  wsSummary.getRow(2).height = 20;

  wsSummary.getRow(3).height = 10;

  // KPI Header Banner
  wsSummary.mergeCells('A4:F4');
  const kpiHead = wsSummary.getCell('A4');
  kpiHead.value = 'EXECUTIVE BANK PAYMENTS SUMMARY';
  kpiHead.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  kpiHead.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D4ED8' } };
  kpiHead.alignment = { vertical: 'middle', horizontal: 'center' };
  wsSummary.getRow(4).height = 24;

  const kpiLabels = [
    'Total Paid by Bank (AED)',
    'Transactions',
    'Net Amount (Excl. VAT)',
    'Total Input VAT (AED)',
    'Average Payment (AED)',
    'Categories Active',
  ];

  // Aggregate categories & banks
  const catMap = new Map<string, { count: number; amount: number; vat: number }>();
  const bankMap = new Map<string, { count: number; amount: number; vat: number }>();

  for (const t of sorted) {
    const amt = Number(t.amount) || 0;
    const vat = Number(t.vatAmount) || 0;
    const cat = t.category || 'General Bank Payment';
    const bank = t.sourceAccount || 'Company Bank Account';

    const existingCat = catMap.get(cat) || { count: 0, amount: 0, vat: 0 };
    existingCat.count += 1;
    existingCat.amount += amt;
    existingCat.vat += vat;
    catMap.set(cat, existingCat);

    const existingBank = bankMap.get(bank) || { count: 0, amount: 0, vat: 0 };
    existingBank.count += 1;
    existingBank.amount += amt;
    existingBank.vat += vat;
    bankMap.set(bank, existingBank);
  }

  const kpiValues: (number | string)[] = [
    totalAmount,
    sorted.length,
    totalNet,
    totalVat,
    avgPayment,
    catMap.size,
  ];

  const kpiLblRow = wsSummary.getRow(5);
  kpiLblRow.height = 20;
  const kpiValRow = wsSummary.getRow(6);
  kpiValRow.height = 26;

  kpiLabels.forEach((lbl, idx) => {
    const col = idx + 1;
    const lc = kpiLblRow.getCell(col);
    lc.value = lbl;
    lc.font = { name: 'Calibri', size: 9, bold: true, color: { argb: 'FF475569' } };
    lc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEFF6FF' } };
    lc.alignment = { vertical: 'middle', horizontal: 'center' };
    lc.border = { top: thinBorder, bottom: thinBorder, left: thinBorder, right: thinBorder };

    const vc = kpiValRow.getCell(col);
    vc.value = kpiValues[idx];
    vc.font = { name: 'Calibri', size: 12, bold: true, color: { argb: col === 1 ? 'FF1E3A8A' : 'FF0F172A' } };
    vc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
    vc.alignment = { vertical: 'middle', horizontal: 'center' };
    if (col === 1 || col === 3 || col === 4 || col === 5) {
      vc.numFmt = currencyFmt;
    } else {
      vc.numFmt = '#,##0';
    }
    vc.border = { top: thinBorder, bottom: medBorder, left: thinBorder, right: thinBorder };
  });

  wsSummary.getRow(7).height = 12;

  // Category-Wise Table
  wsSummary.mergeCells('A8:F8');
  const catSectionHead = wsSummary.getCell('A8');
  catSectionHead.value = 'CATEGORY-WISE BANK PAYMENTS BREAKDOWN';
  catSectionHead.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  catSectionHead.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  catSectionHead.alignment = { vertical: 'middle', horizontal: 'center' };
  wsSummary.getRow(8).height = 24;

  const catHeaders = ['Category', 'Entries', 'Share (%)', 'Net Amount (AED)', 'VAT (AED)', 'Total Paid (AED)'];
  const catHdrRow = wsSummary.getRow(9);
  catHdrRow.height = 22;
  catHeaders.forEach((h, idx) => {
    const col = idx + 1;
    const cell = catHdrRow.getCell(col);
    cell.value = h;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF1E293B' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
    cell.alignment = { vertical: 'middle', horizontal: col === 1 ? 'left' : col <= 3 ? 'center' : 'right' };
    cell.border = { top: thinBorder, bottom: medBorder, left: thinBorder, right: thinBorder };
  });

  const catRows = Array.from(catMap.entries()).sort((a, b) => b[1].amount - a[1].amount);
  const catStartRow = 10;
  const catCount = Math.max(catRows.length, 1);
  const catEndRow = catStartRow + catCount - 1;
  const catTotalRowIdx = catEndRow + 1;

  for (let i = 0; i < catCount; i++) {
    const rIdx = catStartRow + i;
    const row = wsSummary.getRow(rIdx);
    row.height = 20;
    const entry = catRows[i];
    const fillHex = i % 2 === 1 ? 'FFF8FAFC' : 'FFFFFFFF';

    if (entry) {
      const [catName, stats] = entry;
      const netVal = Math.max(0, stats.amount - stats.vat);
      row.getCell(1).value = catName;
      row.getCell(2).value = stats.count;
      row.getCell(3).value = {
        formula: `IF($F$${catTotalRowIdx}>0,F${rIdx}/$F$${catTotalRowIdx},0)`,
        result: totalAmount > 0 ? stats.amount / totalAmount : 0,
      };
      row.getCell(4).value = netVal;
      row.getCell(5).value = stats.vat;
      row.getCell(6).value = stats.amount;
    } else {
      row.getCell(1).value = 'No bank payments recorded';
      row.getCell(2).value = 0;
      row.getCell(3).value = 0;
      row.getCell(4).value = 0;
      row.getCell(5).value = 0;
      row.getCell(6).value = 0;
    }

    for (let col = 1; col <= 6; col++) {
      const cell = row.getCell(col);
      cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF0F172A' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fillHex } };
      cell.alignment = { vertical: 'middle', horizontal: col === 1 ? 'left' : col <= 3 ? 'center' : 'right' };
      if (col === 2) cell.numFmt = '#,##0';
      if (col === 3) cell.numFmt = percentFmt;
      if (col >= 4) cell.numFmt = currencyFmt;
      cell.border = { top: thinBorder, bottom: thinBorder, left: thinBorder, right: thinBorder };
    }
  }

  // Category Totals Row
  const catTotRow = wsSummary.getRow(catTotalRowIdx);
  catTotRow.height = 24;
  catTotRow.getCell(1).value = 'TOTAL BANK PAYMENTS';
  catTotRow.getCell(2).value = { formula: `SUM(B${catStartRow}:B${catEndRow})`, result: sorted.length };
  catTotRow.getCell(3).value = sorted.length > 0 ? 1 : 0;
  catTotRow.getCell(4).value = { formula: `SUM(D${catStartRow}:D${catEndRow})`, result: totalNet };
  catTotRow.getCell(5).value = { formula: `SUM(E${catStartRow}:E${catEndRow})`, result: totalVat };
  catTotRow.getCell(6).value = { formula: `SUM(F${catStartRow}:F${catEndRow})`, result: totalAmount };

  for (let col = 1; col <= 6; col++) {
    const cell = catTotRow.getCell(col);
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF1E3A8A' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDBEAFE' } };
    cell.alignment = { vertical: 'middle', horizontal: col === 1 ? 'left' : col <= 3 ? 'center' : 'right' };
    if (col === 2) cell.numFmt = '#,##0';
    if (col === 3) cell.numFmt = percentFmt;
    if (col >= 4) cell.numFmt = currencyFmt;
    cell.border = { top: medBorder, bottom: doubleBottom, left: thinBorder, right: thinBorder };
  }

  // Bank Account Breakdown on Sheet 1
  const bankTitleIdx = catTotalRowIdx + 2;
  wsSummary.getRow(catTotalRowIdx + 1).height = 12;
  wsSummary.mergeCells(`A${bankTitleIdx}:F${bankTitleIdx}`);
  const bankHead = wsSummary.getCell(`A${bankTitleIdx}`);
  bankHead.value = 'BANK ACCOUNT / SOURCE BREAKDOWN';
  bankHead.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  bankHead.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF334155' } };
  bankHead.alignment = { vertical: 'middle', horizontal: 'center' };
  wsSummary.getRow(bankTitleIdx).height = 24;

  const bankHdrIdx = bankTitleIdx + 1;
  const bankHdrRow = wsSummary.getRow(bankHdrIdx);
  bankHdrRow.height = 22;
  ['Bank Account / Source', 'Entries', 'Share (%)', 'Net Amount (AED)', 'VAT (AED)', 'Total Paid (AED)'].forEach((h, idx) => {
    const col = idx + 1;
    const cell = bankHdrRow.getCell(col);
    cell.value = h;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF1E293B' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
    cell.alignment = { vertical: 'middle', horizontal: col === 1 ? 'left' : col <= 3 ? 'center' : 'right' };
    cell.border = { top: thinBorder, bottom: medBorder, left: thinBorder, right: thinBorder };
  });

  const bankRows = Array.from(bankMap.entries()).sort((a, b) => b[1].amount - a[1].amount);
  const bankStartRow = bankHdrIdx + 1;
  const bankCount = Math.max(bankRows.length, 1);

  for (let i = 0; i < bankCount; i++) {
    const rIdx = bankStartRow + i;
    const row = wsSummary.getRow(rIdx);
    row.height = 20;
    const entry = bankRows[i];
    const fillHex = i % 2 === 1 ? 'FFF8FAFC' : 'FFFFFFFF';
    if (entry) {
      const [bName, stats] = entry;
      row.getCell(1).value = bName;
      row.getCell(2).value = stats.count;
      row.getCell(3).value = totalAmount > 0 ? stats.amount / totalAmount : 0;
      row.getCell(4).value = Math.max(0, stats.amount - stats.vat);
      row.getCell(5).value = stats.vat;
      row.getCell(6).value = stats.amount;
    } else {
      row.getCell(1).value = 'No bank sources';
      row.getCell(2).value = 0;
      row.getCell(3).value = 0;
      row.getCell(4).value = 0;
      row.getCell(5).value = 0;
      row.getCell(6).value = 0;
    }
    for (let col = 1; col <= 6; col++) {
      const cell = row.getCell(col);
      cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF0F172A' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fillHex } };
      cell.alignment = { vertical: 'middle', horizontal: col === 1 ? 'left' : col <= 3 ? 'center' : 'right' };
      if (col === 2) cell.numFmt = '#,##0';
      if (col === 3) cell.numFmt = percentFmt;
      if (col >= 4) cell.numFmt = currencyFmt;
      cell.border = { top: thinBorder, bottom: thinBorder, left: thinBorder, right: thinBorder };
    }
  }

  // =========================================================================
  // SHEET 2: DATE-WISE SUMMARY
  // =========================================================================
  const wsDaily = workbook.addWorksheet('Date-Wise Summary', {
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    views: [{ state: 'frozen', ySplit: 4 }],
  });
  wsDaily.columns = [
    { width: 16 }, // A: Date
    { width: 14 }, // B: Entries
    { width: 38 }, // C: Categories
    { width: 18 }, // D: Net Amount
    { width: 16 }, // E: VAT
    { width: 18 }, // F: Daily Total Paid
    { width: 20 }, // G: Cumulative Paid
  ];

  wsDaily.mergeCells('A1:G1');
  const dTitle = wsDaily.getCell('A1');
  dTitle.value = 'Desert Extreme Adventure — Date-Wise Bank Payments';
  dTitle.font = { name: 'Calibri', size: 15, bold: true, color: { argb: 'FFFFFFFF' } };
  dTitle.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  dTitle.alignment = { vertical: 'middle', horizontal: 'center' };
  wsDaily.getRow(1).height = 28;

  wsDaily.mergeCells('A2:G2');
  const dSub = wsDaily.getCell('A2');
  dSub.value = `${filterText}   |   Exported: ${exportedOn}`;
  dSub.font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FFE2E8F0' } };
  dSub.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
  dSub.alignment = { vertical: 'middle', horizontal: 'center' };
  wsDaily.getRow(2).height = 20;

  wsDaily.getRow(3).height = 8;

  const dailyHeaders = [
    'Date',
    'Entries',
    'Categories Paid',
    'Net Amount (AED)',
    'VAT (AED)',
    'Daily Paid (AED)',
    'Cumulative Paid (AED)',
  ];
  const dHdrRow = wsDaily.getRow(4);
  dHdrRow.height = 22;
  dailyHeaders.forEach((h, idx) => {
    const col = idx + 1;
    const cell = dHdrRow.getCell(col);
    cell.value = h;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF1E293B' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDBEAFE' } };
    cell.alignment = { vertical: 'middle', horizontal: col <= 2 ? 'center' : col === 3 ? 'left' : 'right' };
    cell.border = { top: thinBorder, bottom: medBorder, left: thinBorder, right: thinBorder };
  });

  const dateMap = new Map<string, { count: number; cats: Set<string>; amount: number; vat: number }>();
  for (const t of sorted) {
    const d = t.date || 'Unknown';
    const existing = dateMap.get(d) || { count: 0, cats: new Set<string>(), amount: 0, vat: 0 };
    existing.count += 1;
    existing.cats.add(t.category || 'General');
    existing.amount += Number(t.amount) || 0;
    existing.vat += Number(t.vatAmount) || 0;
    dateMap.set(d, existing);
  }

  const dailyEntries = Array.from(dateMap.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  const dStartRow = 5;
  const dCount = Math.max(dailyEntries.length, 1);
  const dEndRow = dStartRow + dCount - 1;
  let runningTotal = 0;

  for (let i = 0; i < dCount; i++) {
    const rIdx = dStartRow + i;
    const row = wsDaily.getRow(rIdx);
    const item = dailyEntries[i];
    const fillHex = i % 2 === 1 ? 'FFF8FAFC' : 'FFFFFFFF';

    if (item) {
      const [dateIso, stats] = item;
      const catsStr = Array.from(stats.cats).join(', ');
      runningTotal += stats.amount;
      row.height = catsStr.length > 38 ? 32 : 20;
      row.getCell(1).value = formatExcelDate(dateIso);
      row.getCell(2).value = stats.count;
      row.getCell(3).value = catsStr;
      row.getCell(4).value = Math.max(0, stats.amount - stats.vat);
      row.getCell(5).value = stats.vat;
      row.getCell(6).value = stats.amount;
      row.getCell(7).value = {
        formula: `SUM($F$${dStartRow}:F${rIdx})`,
        result: runningTotal,
      };
    } else {
      row.height = 20;
      row.getCell(1).value = '-';
      row.getCell(2).value = 0;
      row.getCell(3).value = 'No bank payments in selected period';
      row.getCell(4).value = 0;
      row.getCell(5).value = 0;
      row.getCell(6).value = 0;
      row.getCell(7).value = 0;
    }

    for (let col = 1; col <= 7; col++) {
      const cell = row.getCell(col);
      cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF0F172A' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fillHex } };
      cell.alignment = {
        vertical: 'middle',
        horizontal: col <= 2 ? 'center' : col === 3 ? 'left' : 'right',
        wrapText: col === 3,
      };
      if (col === 2) cell.numFmt = '#,##0';
      if (col >= 4) cell.numFmt = currencyFmt;
      cell.border = { top: thinBorder, bottom: thinBorder, left: thinBorder, right: thinBorder };
    }
  }

  const dTotIdx = dEndRow + 1;
  const dTotRow = wsDaily.getRow(dTotIdx);
  dTotRow.height = 24;
  dTotRow.getCell(1).value = 'TOTAL';
  dTotRow.getCell(2).value = { formula: `SUM(B${dStartRow}:B${dEndRow})`, result: sorted.length };
  dTotRow.getCell(3).value = `${dailyEntries.length} Payment Day(s)`;
  dTotRow.getCell(4).value = { formula: `SUM(D${dStartRow}:D${dEndRow})`, result: totalNet };
  dTotRow.getCell(5).value = { formula: `SUM(E${dStartRow}:E${dEndRow})`, result: totalVat };
  dTotRow.getCell(6).value = { formula: `SUM(F${dStartRow}:F${dEndRow})`, result: totalAmount };
  dTotRow.getCell(7).value = totalAmount;

  for (let col = 1; col <= 7; col++) {
    const cell = dTotRow.getCell(col);
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF1E3A8A' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDBEAFE' } };
    cell.alignment = { vertical: 'middle', horizontal: col <= 2 ? 'center' : col === 3 ? 'left' : 'right' };
    if (col === 2) cell.numFmt = '#,##0';
    if (col >= 4) cell.numFmt = currencyFmt;
    cell.border = { top: medBorder, bottom: doubleBottom, left: thinBorder, right: thinBorder };
  }

  // =========================================================================
  // SHEET 3: DETAILED BANK PAYMENTS LEDGER
  // =========================================================================
  const wsLedger = workbook.addWorksheet('Bank Payments Ledger', {
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    views: [{ state: 'frozen', ySplit: 4 }],
  });
  wsLedger.columns = [
    { width: 6 },  // A: #
    { width: 13 }, // B: Date
    { width: 18 }, // C: Reference / UTR
    { width: 22 }, // D: Bank / Mode
    { width: 24 }, // E: Payee / Supplier
    { width: 24 }, // F: Category
    { width: 38 }, // G: Description
    { width: 14 }, // H: VAT (AED)
    { width: 18 }, // I: Amount Paid (AED)
  ];

  wsLedger.mergeCells('A1:I1');
  const lTitle = wsLedger.getCell('A1');
  lTitle.value = 'Desert Extreme Adventure — Detailed Bank Payments Ledger';
  lTitle.font = { name: 'Calibri', size: 15, bold: true, color: { argb: 'FFFFFFFF' } };
  lTitle.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  lTitle.alignment = { vertical: 'middle', horizontal: 'center' };
  wsLedger.getRow(1).height = 28;

  wsLedger.mergeCells('A2:I2');
  const lSub = wsLedger.getCell('A2');
  lSub.value = `${filterText}   |   Entries: ${sorted.length}   |   Exported: ${exportedOn}`;
  lSub.font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FFE2E8F0' } };
  lSub.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
  lSub.alignment = { vertical: 'middle', horizontal: 'center' };
  wsLedger.getRow(2).height = 20;

  wsLedger.getRow(3).height = 8;

  const ledgerHeaders = [
    '#',
    'Date',
    'Ref / UTR',
    'Bank / Payment Mode',
    'Payee / Supplier',
    'Category',
    'Description / Particulars',
    'VAT (AED)',
    'Total Paid (AED)',
  ];
  const lHdrRow = wsLedger.getRow(4);
  lHdrRow.height = 22;
  ledgerHeaders.forEach((h, idx) => {
    const col = idx + 1;
    const cell = lHdrRow.getCell(col);
    cell.value = h;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF1E293B' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
    cell.alignment = { vertical: 'middle', horizontal: col <= 2 ? 'center' : col >= 8 ? 'right' : 'left' };
    cell.border = { top: thinBorder, bottom: medBorder, left: thinBorder, right: thinBorder };
  });

  const lStartRow = 5;
  const lCount = Math.max(sorted.length, 1);
  const lEndRow = lStartRow + lCount - 1;

  for (let i = 0; i < lCount; i++) {
    const rIdx = lStartRow + i;
    const row = wsLedger.getRow(rIdx);
    const tx = sorted[i];
    const fillHex = i % 2 === 1 ? 'FFF8FAFC' : 'FFFFFFFF';

    if (tx) {
      const desc = tx.description || '';
      const payee = tx.supplierName || '-';
      row.height = desc.length > 38 || payee.length > 24 ? 32 : 20;

      row.getCell(1).value = i + 1;
      row.getCell(2).value = formatExcelDate(tx.date);
      row.getCell(3).value = tx.referenceId || tx.invoiceNumber || '-';
      row.getCell(4).value = tx.sourceAccount || 'Company Bank Account';
      row.getCell(5).value = payee;
      row.getCell(6).value = tx.category || 'General Bank Payment';
      row.getCell(7).value = desc;
      row.getCell(8).value = Number(tx.vatAmount) || 0;
      row.getCell(9).value = Number(tx.amount) || 0;
    } else {
      row.height = 22;
      row.getCell(1).value = '-';
      row.getCell(2).value = '-';
      row.getCell(3).value = '-';
      row.getCell(4).value = '-';
      row.getCell(5).value = '-';
      row.getCell(6).value = '-';
      row.getCell(7).value = 'No bank payment entries match the selected filters';
      row.getCell(8).value = 0;
      row.getCell(9).value = 0;
    }

    for (let col = 1; col <= 9; col++) {
      const cell = row.getCell(col);
      cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF0F172A' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fillHex } };
      cell.alignment = {
        vertical: 'middle',
        horizontal: col <= 2 ? 'center' : col >= 8 ? 'right' : 'left',
        wrapText: col === 5 || col === 7,
      };
      if (col >= 8) cell.numFmt = currencyFmt;
      cell.border = { top: thinBorder, bottom: thinBorder, left: thinBorder, right: thinBorder };
    }
  }

  const lTotIdx = lEndRow + 1;
  const lTotRow = wsLedger.getRow(lTotIdx);
  lTotRow.height = 24;
  wsLedger.mergeCells(`A${lTotIdx}:G${lTotIdx}`);
  lTotRow.getCell(1).value = 'TOTAL BANK PAYMENTS (AED)';
  lTotRow.getCell(8).value = { formula: `SUM(H${lStartRow}:H${lEndRow})`, result: totalVat };
  lTotRow.getCell(9).value = { formula: `SUM(I${lStartRow}:I${lEndRow})`, result: totalAmount };

  for (let col = 1; col <= 9; col++) {
    const cell = lTotRow.getCell(col);
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF1E3A8A' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDBEAFE' } };
    cell.alignment = { vertical: 'middle', horizontal: col >= 8 ? 'right' : 'right' };
    if (col >= 8) cell.numFmt = currencyFmt;
    cell.border = { top: medBorder, bottom: doubleBottom, left: thinBorder, right: thinBorder };
  }

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `Desert_Extreme_Bank_Payments_Report_${new Date().toISOString().split('T')[0]}.xlsx`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
