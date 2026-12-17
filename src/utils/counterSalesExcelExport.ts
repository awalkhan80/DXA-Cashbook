import ExcelJS from 'exceljs';
import { CounterKey, CounterSaleRecord } from '../types/accounting';
import {
  COUNTER_DEFINITIONS,
  computeSupermarketCarryForwardMap,
  deductGuideBeforeStaffCommission,
  getCounterLabel,
  getRecordCounterKey,
  isSupermarketCounter,
  round2,
  summarizeCounterSales,
} from './counterSales';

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

function getCommissionRuleLabel(mode: 'none' | 'fixed' | 'custom', key: CounterKey): string {
  if (mode === 'none') return 'No Staff Comm. (0%)';
  if (mode === 'fixed') {
    return deductGuideBeforeStaffCommission(key)
      ? '50% (After Guide Comm.)'
      : '50% Default (Custom)';
  }
  return 'Customizable (AED / %)';
}

export interface CounterSalesExportOptions {
  filterSummary?: string;
}

export interface CounterSummaryRow {
  key: CounterKey;
  label: string;
  ruleLabel: string;
  entries: number;
  cashSale: number;
  cardSale: number;
  entryFee: number;
  dailyWages: number;
  grossTotal: number;
  guideCommission: number;
  staffCommission: number;
  emergencyFund: number;
  pettyCashTicketToSupermarket: number;
  netCounterSales: number;
  cashHandoverTotal: number;
}

export function buildCounterWiseBreakdown(records: CounterSaleRecord[]): CounterSummaryRow[] {
  const map = new Map<CounterKey, CounterSummaryRow>();
  for (const def of COUNTER_DEFINITIONS) {
    map.set(def.key, {
      key: def.key,
      label: def.label,
      ruleLabel: getCommissionRuleLabel(def.staffCommissionMode, def.key),
      entries: 0,
      cashSale: 0,
      cardSale: 0,
      entryFee: 0,
      dailyWages: 0,
      grossTotal: 0,
      guideCommission: 0,
      staffCommission: 0,
      emergencyFund: 0,
      pettyCashTicketToSupermarket: 0,
      netCounterSales: 0,
      cashHandoverTotal: 0,
    });
  }

  for (const r of records) {
    const key = getRecordCounterKey(r);
    if (key && map.has(key)) {
      const row = map.get(key)!;
      row.entries += 1;
      row.cashSale = round2(row.cashSale + (Number(r.cashSale) || 0));
      row.cardSale = round2(row.cardSale + (Number(r.cardSale) || 0));
      row.entryFee = round2(row.entryFee + (Number(r.entryFee) || 0));
      row.dailyWages = round2(row.dailyWages + (Number(r.dailyWages) || 0));
      row.grossTotal = round2(row.grossTotal + (Number(r.grossTotal) || 0));
      row.guideCommission = round2(row.guideCommission + (Number(r.guideCommission) || 0));
      row.staffCommission = round2(row.staffCommission + (Number(r.staffCommission) || 0));
      row.emergencyFund = round2(row.emergencyFund + (Number(r.emergencyFund) || 0));
      row.pettyCashTicketToSupermarket = round2(
        row.pettyCashTicketToSupermarket + (Number(r.pettyCashTicketToSupermarket) || 0)
      );
      row.netCounterSales = round2(row.netCounterSales + (Number(r.netCounterSales) || 0));
      row.cashHandoverTotal = round2(row.cashHandoverTotal + (Number(r.cashHandoverTotal) || 0));
    } else {
      // Legacy multi-counter combined record: distribute gross per counter
      for (const def of COUNTER_DEFINITIONS) {
        const val = Number(r[def.key]) || 0;
        if (val > 0) {
          const row = map.get(def.key)!;
          row.entries += 1;
          row.grossTotal = round2(row.grossTotal + val);
          row.netCounterSales = round2(row.netCounterSales + val);
          row.cashHandoverTotal = round2(row.cashHandoverTotal + val);
        }
      }
    }
  }

  return COUNTER_DEFINITIONS.map((def) => map.get(def.key)!);
}

export async function createCounterSalesExcelWorkbook(
  records: CounterSaleRecord[],
  options?: CounterSalesExportOptions
): Promise<ExcelJS.Workbook> {
  const sorted = [...records].sort(
    (a, b) => String(a.date || '').localeCompare(String(b.date || '')) || a.id.localeCompare(b.id)
  );

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Desert Extreme Adventure';
  workbook.created = new Date();

  const currencyFmt = '#,##0.00';
  const percentFmt = '0.0%';
  const thinBorder: Partial<ExcelJS.Border> = { style: 'thin', color: { argb: 'FFCBD5E1' } };
  const medBorder: Partial<ExcelJS.Border> = { style: 'medium', color: { argb: 'FF1E293B' } };
  const doubleBottom: Partial<ExcelJS.Border> = { style: 'double', color: { argb: 'FF0F172A' } };

  const totals = summarizeCounterSales(sorted);
  const counterRows = buildCounterWiseBreakdown(sorted);
  const smCarryMap = computeSupermarketCarryForwardMap(sorted);
  const smRecords = sorted.filter((r) => getRecordCounterKey(r) === 'supermarket');
  const filterText = options?.filterSummary?.trim() || 'All Recorded Counter Sales';
  const exportedOn = formatExcelDate(new Date().toISOString().split('T')[0]);

  // =========================================================================
  // SHEET 1: EXECUTIVE SUMMARY & COUNTER-WISE BREAKDOWN
  // =========================================================================
  const wsSummary = workbook.addWorksheet('Executive Summary', {
    views: [{ state: 'frozen', ySplit: 9 }],
    pageSetup: {
      paperSize: 9,
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    },
  });

  wsSummary.columns = [
    { width: 20 }, // A: Counter Name
    { width: 18 }, // B: Staff Comm. Rule
    { width: 10 }, // C: Entries
    { width: 11 }, // D: Share %
    { width: 15 }, // E: Cash Sale
    { width: 15 }, // F: Card Sale
    { width: 15 }, // G: Entry Fee (SM)
    { width: 16 }, // H: Gross Sales
    { width: 15 }, // I: Guide Comm.
    { width: 15 }, // J: Daily Wages (SM)
    { width: 15 }, // K: Staff Comm.
    { width: 16 }, // L: Emergency Fund
    { width: 17 }, // M: Petty Cash TC->SM
    { width: 16 }, // N: Net Sales
    { width: 17 }, // O: Cash Handover
  ];

  wsSummary.mergeCells('A1:O1');
  const titleCell = wsSummary.getCell('A1');
  titleCell.value = 'DESERT EXTREME ADVENTURE — COUNTER SALES & COMMISSIONS REPORT';
  titleCell.font = { name: 'Calibri', size: 15, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'center' };
  wsSummary.getRow(1).height = 30;

  wsSummary.mergeCells('A2:O2');
  const subCell = wsSummary.getCell('A2');
  subCell.value = `Filter Scope: ${filterText}   |   Records: ${sorted.length}   |   Currency: AED   |   Exported: ${exportedOn}`;
  subCell.font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FFE2E8F0' } };
  subCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
  subCell.alignment = { vertical: 'middle', horizontal: 'center' };
  wsSummary.getRow(2).height = 20;

  wsSummary.getRow(3).height = 8;

  // KPI Banner (Merged across A:O -> 7 KPI cards)
  wsSummary.mergeCells('A4:O4');
  const kpiBanner = wsSummary.getCell('A4');
  kpiBanner.value = 'EXECUTIVE SUMMARY (AED)';
  kpiBanner.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  kpiBanner.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF047857' } };
  kpiBanner.alignment = { vertical: 'middle', horizontal: 'center' };
  wsSummary.getRow(4).height = 22;

  const kpis: { cols: [string, string]; label: string; value: number; color: string }[] = [
    { cols: ['A', 'B'], label: 'Total Gross Sales', value: totals.grossTotal, color: 'FF0F172A' },
    { cols: ['C', 'D'], label: 'Cash Sales', value: totals.cashSale, color: 'FF047857' },
    { cols: ['E', 'F'], label: 'Card Sales', value: totals.cardSale, color: 'FF1D4ED8' },
    { cols: ['G', 'H'], label: 'Entry Fee & Daily Wages (SM)', value: round2(totals.entryFee + totals.dailyWages), color: 'FF047857' },
    {
      cols: ['I', 'J'],
      label: 'Total Commissions (Guide + Staff)',
      value: round2(totals.guideCommission + totals.staffCommission),
      color: 'FFB91C1C',
    },
    {
      cols: ['K', 'L'],
      label: 'Emergency Fund + Petty Cash',
      value: round2(totals.emergencyFund + totals.pettyCashTicketToSupermarket),
      color: 'FFB45309',
    },
    { cols: ['M', 'O'], label: 'Total Cash Handover', value: totals.cashHandoverTotal, color: 'FF0F172A' },
  ];

  wsSummary.getRow(5).height = 19;
  wsSummary.getRow(6).height = 25;
  kpis.forEach((k) => {
    wsSummary.mergeCells(`${k.cols[0]}5:${k.cols[1]}5`);
    const lc = wsSummary.getCell(`${k.cols[0]}5`);
    lc.value = k.label;
    lc.font = { name: 'Calibri', size: 9, bold: true, color: { argb: 'FF475569' } };
    lc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    lc.alignment = { vertical: 'middle', horizontal: 'center' };
    lc.border = { top: thinBorder, bottom: thinBorder, left: thinBorder, right: thinBorder };

    wsSummary.mergeCells(`${k.cols[0]}6:${k.cols[1]}6`);
    const vc = wsSummary.getCell(`${k.cols[0]}6`);
    vc.value = k.value;
    vc.numFmt = currencyFmt;
    vc.font = { name: 'Calibri', size: 12, bold: true, color: { argb: k.color } };
    vc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
    vc.alignment = { vertical: 'middle', horizontal: 'center' };
    vc.border = { top: thinBorder, bottom: medBorder, left: thinBorder, right: thinBorder };
  });

  wsSummary.getRow(7).height = 10;

  // Counter-Wise Table Banner
  wsSummary.mergeCells('A8:O8');
  const secBanner = wsSummary.getCell('A8');
  secBanner.value = 'ALL COUNTERS BREAKDOWN (8 COUNTERS — SALES, COMMISSIONS, WAGES, SAVINGS & HANDOVER)';
  secBanner.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  secBanner.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  secBanner.alignment = { vertical: 'middle', horizontal: 'center' };
  wsSummary.getRow(8).height = 22;

  const summaryHeaders = [
    'Counter Name',
    'Staff Comm. Rule',
    'Entries',
    'Sales Share',
    'Cash Sale (AED)',
    'Card Sale (AED)',
    'Entry Fee (SM)',
    'Total Sale (AED)',
    'Guide Comm.',
    'Daily Wages (SM)',
    'Staff Comm.',
    'Emergency Fund',
    'Petty Cash (TC→SM)',
    'Net Counter Sales',
    'Cash Handover',
  ];

  const sumHdrRow = wsSummary.getRow(9);
  sumHdrRow.height = 26;
  summaryHeaders.forEach((h, idx) => {
    const col = idx + 1;
    const cell = sumHdrRow.getCell(col);
    cell.value = h;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
    cell.alignment = {
      vertical: 'middle',
      horizontal: col <= 2 ? 'left' : col <= 4 ? 'center' : 'right',
      wrapText: true,
    };
    cell.border = { top: thinBorder, bottom: medBorder, left: thinBorder, right: thinBorder };
  });

  const startRow = 10;
  counterRows.forEach((row, i) => {
    const r = wsSummary.getRow(startRow + i);
    r.height = 21;
    const share = totals.grossTotal > 0 ? row.grossTotal / totals.grossTotal : 0;
    const zebra = i % 2 === 1 ? 'FFF8FAFC' : 'FFFFFFFF';

    const values: (string | number)[] = [
      row.label,
      row.ruleLabel,
      row.entries,
      share,
      row.cashSale,
      row.cardSale,
      row.entryFee,
      row.grossTotal,
      row.guideCommission,
      row.dailyWages,
      row.staffCommission,
      row.emergencyFund,
      row.pettyCashTicketToSupermarket,
      row.netCounterSales,
      row.cashHandoverTotal,
    ];

    values.forEach((val, idx) => {
      const col = idx + 1;
      const c = r.getCell(col);
      c.value = val;
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: zebra } };
      c.border = { top: thinBorder, bottom: thinBorder, left: thinBorder, right: thinBorder };

      if (col === 1) {
        c.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
        c.alignment = { vertical: 'middle', horizontal: 'left' };
      } else if (col === 2) {
        c.font = { name: 'Calibri', size: 9, color: { argb: 'FF475569' } };
        c.alignment = { vertical: 'middle', horizontal: 'left' };
      } else if (col === 3) {
        c.numFmt = '#,##0';
        c.font = { name: 'Calibri', size: 10, color: { argb: 'FF334155' } };
        c.alignment = { vertical: 'middle', horizontal: 'center' };
      } else if (col === 4) {
        c.numFmt = percentFmt;
        c.font = { name: 'Calibri', size: 10, color: { argb: 'FF334155' } };
        c.alignment = { vertical: 'middle', horizontal: 'center' };
      } else {
        c.numFmt = currencyFmt;
        const isDeduction = col === 9 || col === 10 || col === 11 || col === 12;
        const isHighlight = col === 8 || col === 14 || col === 15;
        c.font = {
          name: 'Calibri',
          size: 10,
          bold: isHighlight,
          color: {
            argb: isDeduction
              ? 'FFB91C1C'
              : col === 14
                ? 'FF047857'
                : 'FF0F172A',
          },
        };
        c.alignment = { vertical: 'middle', horizontal: 'right' };
      }
    });
  });

  // Grand Total row for Summary Table
  const endRow = startRow + counterRows.length - 1;
  const totalRow = wsSummary.getRow(endRow + 1);
  totalRow.height = 24;
  const totalValues: (string | number | { formula: string; result: number })[] = [
    'GRAND TOTAL',
    'All 8 Counters',
    { formula: `SUM(C${startRow}:C${endRow})`, result: totals.recordCount },
    totals.grossTotal > 0 ? 1 : 0,
    { formula: `SUM(E${startRow}:E${endRow})`, result: totals.cashSale },
    { formula: `SUM(F${startRow}:F${endRow})`, result: totals.cardSale },
    { formula: `SUM(G${startRow}:G${endRow})`, result: totals.entryFee },
    { formula: `SUM(H${startRow}:H${endRow})`, result: totals.grossTotal },
    { formula: `SUM(I${startRow}:I${endRow})`, result: totals.guideCommission },
    { formula: `SUM(J${startRow}:J${endRow})`, result: totals.dailyWages },
    { formula: `SUM(K${startRow}:K${endRow})`, result: totals.staffCommission },
    { formula: `SUM(L${startRow}:L${endRow})`, result: totals.emergencyFund },
    { formula: `SUM(M${startRow}:M${endRow})`, result: totals.pettyCashTicketToSupermarket },
    { formula: `SUM(N${startRow}:N${endRow})`, result: totals.netCounterSales },
    { formula: `SUM(O${startRow}:O${endRow})`, result: totals.cashHandoverTotal },
  ];

  totalValues.forEach((val, idx) => {
    const col = idx + 1;
    const c = totalRow.getCell(col);
    c.value = val;
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    c.font = {
      name: 'Calibri',
      size: 10,
      bold: true,
      color: { argb: col === 8 || col === 14 ? 'FF6EE7B7' : 'FFFFFFFF' },
    };
    c.border = { top: medBorder, bottom: doubleBottom, left: thinBorder, right: thinBorder };
    if (col <= 2) {
      c.alignment = { vertical: 'middle', horizontal: 'left' };
    } else if (col === 3) {
      c.numFmt = '#,##0';
      c.alignment = { vertical: 'middle', horizontal: 'center' };
    } else if (col === 4) {
      c.numFmt = percentFmt;
      c.alignment = { vertical: 'middle', horizontal: 'center' };
    } else {
      c.numFmt = currencyFmt;
      c.alignment = { vertical: 'middle', horizontal: 'right' };
    }
  });

  // Supermarket Step-by-Step Cash & Carry Forward Section (Row 20+)
  if (smRecords.length > 0) {
    const smTitleRowNum = endRow + 3; // row 20
    wsSummary.getRow(endRow + 2).height = 10;
    wsSummary.mergeCells(`A${smTitleRowNum}:M${smTitleRowNum}`);
    const smBanner = wsSummary.getCell(`A${smTitleRowNum}`);
    smBanner.value =
      'SUPERMARKET CASH FLOW & CARRY FORWARD REGISTER (Cash+Card → Cash+Petty → Less Entry Fee, Guide, Daily Wages & Fund → Balance in Hand)';
    smBanner.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    smBanner.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF047857' } };
    smBanner.alignment = { vertical: 'middle', horizontal: 'center' };
    wsSummary.getRow(smTitleRowNum).height = 22;

    const smHdrRowNum = smTitleRowNum + 1;
    const smHeaders = [
      'Date',
      'Cash Sale',
      'Card Sale',
      'Total Sale (Cash+Card)',
      'Petty Cash (TC→SM)',
      'Cash + Petty Cash',
      'Less: Entry Fee',
      'Less: Guide Comm.',
      'Less: Daily Wages',
      'Less: Emergency Fund',
      'Day Cash Balance in Hand',
      'Prev Carry Forward',
      'Carry Forward Balance',
    ];
    const smHdrRow = wsSummary.getRow(smHdrRowNum);
    smHdrRow.height = 26;
    smHeaders.forEach((h, idx) => {
      const col = idx + 1;
      const cell = smHdrRow.getCell(col);
      cell.value = h;
      cell.font = { name: 'Calibri', size: 9, bold: true, color: { argb: 'FF0F172A' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
      cell.alignment = { vertical: 'middle', horizontal: col === 1 ? 'center' : 'right', wrapText: true };
      cell.border = { top: thinBorder, bottom: medBorder, left: thinBorder, right: thinBorder };
    });

    const smStart = smHdrRowNum + 1;
    smRecords.forEach((rec, i) => {
      const r = wsSummary.getRow(smStart + i);
      r.height = 20;
      const cf = smCarryMap.get(rec.id);
      const zebra = i % 2 === 1 ? 'FFF8FAFC' : 'FFFFFFFF';
      const rowVals: (string | number)[] = [
        formatExcelDate(rec.date),
        round2(rec.cashSale ?? 0),
        round2(rec.cardSale ?? 0),
        round2(rec.grossTotal),
        round2(rec.pettyCashTicketToSupermarket),
        cf?.cashPlusPettyCash ?? round2((rec.cashSale ?? 0) + rec.pettyCashTicketToSupermarket),
        round2(rec.entryFee ?? 0),
        round2(rec.guideCommission),
        round2(rec.dailyWages ?? 0),
        round2(rec.emergencyFund),
        cf?.dayCashBalanceInHand ?? round2(rec.cashHandoverTotal),
        cf?.previousCarryForward ?? 0,
        cf?.closingCarryForward ?? round2(rec.cashHandoverTotal),
      ];

      rowVals.forEach((val, idx) => {
        const col = idx + 1;
        const c = r.getCell(col);
        c.value = val;
        c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: zebra } };
        c.border = { top: thinBorder, bottom: thinBorder, left: thinBorder, right: thinBorder };
        if (col === 1) {
          c.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
          c.alignment = { vertical: 'middle', horizontal: 'center' };
        } else {
          c.numFmt = currencyFmt;
          const isDeduction = col >= 7 && col <= 10;
          const isHighlight = col === 6 || col === 11 || col === 13;
          c.font = {
            name: 'Calibri',
            size: 10,
            bold: isHighlight,
            color: {
              argb: isDeduction ? 'FFB91C1C' : col === 13 ? 'FF047857' : 'FF0F172A',
            },
          };
          c.alignment = { vertical: 'middle', horizontal: 'right' };
        }
      });
    });
  }

  // =========================================================================
  // SHEET 2: DATE-WISE ALL COUNTERS MATRIX (Side-by-Side Comparison)
  // =========================================================================
  const wsMatrix = workbook.addWorksheet('Date-Wise Counter Matrix', {
    views: [{ state: 'frozen', ySplit: 4, xSplit: 1 }],
    pageSetup: {
      paperSize: 9,
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    },
  });

  wsMatrix.columns = [
    { width: 14 }, // Date
    { width: 14 }, // Supermarket
    { width: 13 }, // Photo
    { width: 13 }, // Cafe
    { width: 13 }, // Juice
    { width: 13 }, // Pop Corn
    { width: 13 }, // Ice Cream
    { width: 13 }, // Necklace
    { width: 13 }, // Sand Art
    { width: 16 }, // Total Gross
    { width: 14 }, // Guide Comm
    { width: 14 }, // Daily Wages (SM)
    { width: 14 }, // Staff Comm
    { width: 15 }, // Emergency Fund
    { width: 16 }, // Petty Cash TC->SM
    { width: 16 }, // Net Sales
    { width: 16 }, // Cash Handover
  ];

  wsMatrix.mergeCells('A1:Q1');
  const mTitle = wsMatrix.getCell('A1');
  mTitle.value = 'DATE-WISE ALL COUNTERS COMPARISON MATRIX (AED)';
  mTitle.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
  mTitle.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  mTitle.alignment = { vertical: 'middle', horizontal: 'center' };
  wsMatrix.getRow(1).height = 28;

  wsMatrix.mergeCells('A2:Q2');
  const mSub = wsMatrix.getCell('A2');
  mSub.value = `Side-by-Side Daily Counter Revenue & Handover   |   Scope: ${filterText}`;
  mSub.font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FFE2E8F0' } };
  mSub.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
  mSub.alignment = { vertical: 'middle', horizontal: 'center' };
  wsMatrix.getRow(2).height = 19;

  wsMatrix.getRow(3).height = 6;

  const matrixHeaders = [
    'Date',
    ...COUNTER_DEFINITIONS.map((c) => c.label),
    'Gross Sales',
    'Guide Comm.',
    'Daily Wages (SM)',
    'Staff Comm.',
    'Emergency Fund',
    'Petty Cash (TC→SM)',
    'Net Sales',
    'Cash Handover',
  ];

  const mHdrRow = wsMatrix.getRow(4);
  mHdrRow.height = 25;
  matrixHeaders.forEach((h, idx) => {
    const col = idx + 1;
    const cell = mHdrRow.getCell(col);
    cell.value = h;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
    cell.alignment = { vertical: 'middle', horizontal: col === 1 ? 'center' : 'right', wrapText: true };
    cell.border = { top: thinBorder, bottom: medBorder, left: thinBorder, right: thinBorder };
  });

  // Aggregate by date
  const dateMap = new Map<
    string,
    {
      supermarket: number;
      photo: number;
      cafe: number;
      juice: number;
      popCorn: number;
      iceCream: number;
      necklace: number;
      sandArt: number;
      grossTotal: number;
      guideCommission: number;
      dailyWages: number;
      staffCommission: number;
      emergencyFund: number;
      pettyCashTicketToSupermarket: number;
      netCounterSales: number;
      cashHandoverTotal: number;
    }
  >();

  for (const r of sorted) {
    const prev = dateMap.get(r.date) || {
      supermarket: 0,
      photo: 0,
      cafe: 0,
      juice: 0,
      popCorn: 0,
      iceCream: 0,
      necklace: 0,
      sandArt: 0,
      grossTotal: 0,
      guideCommission: 0,
      dailyWages: 0,
      staffCommission: 0,
      emergencyFund: 0,
      pettyCashTicketToSupermarket: 0,
      netCounterSales: 0,
      cashHandoverTotal: 0,
    };
    prev.supermarket = round2(prev.supermarket + (Number(r.supermarket) || 0));
    prev.photo = round2(prev.photo + (Number(r.photo) || 0));
    prev.cafe = round2(prev.cafe + (Number(r.cafe) || 0));
    prev.juice = round2(prev.juice + (Number(r.juice) || 0));
    prev.popCorn = round2(prev.popCorn + (Number(r.popCorn) || 0));
    prev.iceCream = round2(prev.iceCream + (Number(r.iceCream) || 0));
    prev.necklace = round2(prev.necklace + (Number(r.necklace) || 0));
    prev.sandArt = round2(prev.sandArt + (Number(r.sandArt) || 0));
    prev.grossTotal = round2(prev.grossTotal + (Number(r.grossTotal) || 0));
    prev.guideCommission = round2(prev.guideCommission + (Number(r.guideCommission) || 0));
    prev.dailyWages = round2(prev.dailyWages + (Number(r.dailyWages) || 0));
    prev.staffCommission = round2(prev.staffCommission + (Number(r.staffCommission) || 0));
    prev.emergencyFund = round2(prev.emergencyFund + (Number(r.emergencyFund) || 0));
    prev.pettyCashTicketToSupermarket = round2(
      prev.pettyCashTicketToSupermarket + (Number(r.pettyCashTicketToSupermarket) || 0)
    );
    prev.netCounterSales = round2(prev.netCounterSales + (Number(r.netCounterSales) || 0));
    prev.cashHandoverTotal = round2(prev.cashHandoverTotal + (Number(r.cashHandoverTotal) || 0));
    dateMap.set(r.date, prev);
  }

  const datesSorted = Array.from(dateMap.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  const mStartRow = 5;
  datesSorted.forEach(([dKey, vals], idx) => {
    const r = wsMatrix.getRow(mStartRow + idx);
    r.height = 20;
    const zebra = idx % 2 === 1 ? 'FFF8FAFC' : 'FFFFFFFF';
    const cells: (string | number)[] = [
      formatExcelDate(dKey),
      vals.supermarket,
      vals.photo,
      vals.cafe,
      vals.juice,
      vals.popCorn,
      vals.iceCream,
      vals.necklace,
      vals.sandArt,
      vals.grossTotal,
      vals.guideCommission,
      vals.dailyWages,
      vals.staffCommission,
      vals.emergencyFund,
      vals.pettyCashTicketToSupermarket,
      vals.netCounterSales,
      vals.cashHandoverTotal,
    ];

    cells.forEach((v, cIdx) => {
      const col = cIdx + 1;
      const cell = r.getCell(col);
      cell.value = v;
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: zebra } };
      cell.border = { top: thinBorder, bottom: thinBorder, left: thinBorder, right: thinBorder };
      if (col === 1) {
        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
      } else {
        cell.numFmt = currencyFmt;
        const isZero = typeof v === 'number' && v === 0;
        const isBold = col === 10 || col === 16 || col === 17;
        cell.font = {
          name: 'Calibri',
          size: 10,
          bold: isBold,
          color: {
            argb: isZero
              ? 'FF94A3B8'
              : col === 11 || col === 12 || col === 13
                ? 'FFB91C1C'
                : col === 16
                  ? 'FF047857'
                  : 'FF0F172A',
          },
        };
        cell.alignment = { vertical: 'middle', horizontal: 'right' };
      }
    });
  });

  if (datesSorted.length > 0) {
    const mEndRow = mStartRow + datesSorted.length - 1;
    const mTotRow = wsMatrix.getRow(mEndRow + 1);
    mTotRow.height = 24;
    const cols = ['B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q'];
    const totResults = [
      totals.supermarket,
      totals.photo,
      totals.cafe,
      totals.juice,
      totals.popCorn,
      totals.iceCream,
      totals.necklace,
      totals.sandArt,
      totals.grossTotal,
      totals.guideCommission,
      totals.dailyWages,
      totals.staffCommission,
      totals.emergencyFund,
      totals.pettyCashTicketToSupermarket,
      totals.netCounterSales,
      totals.cashHandoverTotal,
    ];

    const lblCell = mTotRow.getCell(1);
    lblCell.value = 'TOTAL';
    lblCell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    lblCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    lblCell.alignment = { vertical: 'middle', horizontal: 'center' };
    lblCell.border = { top: medBorder, bottom: doubleBottom, left: thinBorder, right: thinBorder };

    cols.forEach((colLetter, idx) => {
      const col = idx + 2;
      const cell = mTotRow.getCell(col);
      cell.value = { formula: `SUM(${colLetter}${mStartRow}:${colLetter}${mEndRow})`, result: totResults[idx] };
      cell.numFmt = currencyFmt;
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
      cell.font = {
        name: 'Calibri',
        size: 10,
        bold: true,
        color: { argb: col === 10 || col === 16 ? 'FF6EE7B7' : 'FFFFFFFF' },
      };
      cell.alignment = { vertical: 'middle', horizontal: 'right' };
      cell.border = { top: medBorder, bottom: doubleBottom, left: thinBorder, right: thinBorder };
    });
  }

  // =========================================================================
  // SHEET 3: DETAILED ENTRY LOG (All Individual Entries with Auto-Filter)
  // =========================================================================
  const wsLog = workbook.addWorksheet('Detailed Entry Log', {
    views: [{ state: 'frozen', ySplit: 4 }],
    pageSetup: {
      paperSize: 9,
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    },
  });

  wsLog.columns = [
    { width: 13 }, // A: Date
    { width: 16 }, // B: Counter
    { width: 14 }, // C: Staff Comm %
    { width: 14 }, // D: Cash Sale
    { width: 14 }, // E: Card Sale
    { width: 14 }, // F: Entry Fee (SM)
    { width: 15 }, // G: Total Sale (Cash+Card)
    { width: 14 }, // H: Guide Comm
    { width: 15 }, // I: Daily Wages (SM)
    { width: 14 }, // J: Staff Comm
    { width: 14 }, // K: Emergency Fund
    { width: 15 }, // L: Petty Cash
    { width: 16 }, // M: Cash + Petty (SM)
    { width: 15 }, // N: Net Sales
    { width: 16 }, // O: Cash in Hand / Handover
    { width: 17 }, // P: Carry Forward (SM)
    { width: 26 }, // Q: Notes
  ];

  wsLog.mergeCells('A1:Q1');
  const lTitle = wsLog.getCell('A1');
  lTitle.value = 'COUNTER SALES — DETAILED ENTRY LOG (AED)';
  lTitle.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
  lTitle.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  lTitle.alignment = { vertical: 'middle', horizontal: 'center' };
  wsLog.getRow(1).height = 28;

  wsLog.mergeCells('A2:Q2');
  const lSub = wsLog.getCell('A2');
  lSub.value = `All Filtered Counter Transactions   |   Records: ${sorted.length}   |   Scope: ${filterText}`;
  lSub.font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FFE2E8F0' } };
  lSub.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
  lSub.alignment = { vertical: 'middle', horizontal: 'center' };
  wsLog.getRow(2).height = 19;

  wsLog.getRow(3).height = 6;

  const logHeaders = [
    'Date',
    'Counter',
    'Staff Comm. %',
    'Cash Sale',
    'Card Sale',
    'Entry Fee (SM)',
    'Total Sale (Cash+Card)',
    'Less: Guide Comm.',
    'Less: Daily Wages (SM)',
    'Less: Staff Comm.',
    'Less: Emergency Fund',
    'Petty Cash (TC→SM)',
    'Cash + Petty (SM)',
    'Net Counter Sales',
    'Cash in Hand / Handover',
    'SM Carry Forward',
    'Notes',
  ];

  const lHdrRow = wsLog.getRow(4);
  lHdrRow.height = 26;
  logHeaders.forEach((h, idx) => {
    const col = idx + 1;
    const cell = lHdrRow.getCell(col);
    cell.value = h;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
    cell.alignment = {
      vertical: 'middle',
      horizontal: col === 1 || col === 3 ? 'center' : col === 2 || col === 17 ? 'left' : 'right',
      wrapText: true,
    };
    cell.border = { top: thinBorder, bottom: medBorder, left: thinBorder, right: thinBorder };
  });

  wsLog.autoFilter = {
    from: { row: 4, column: 1 },
    to: { row: Math.max(4, 4 + sorted.length), column: 17 },
  };

  const lStart = 5;
  sorted.forEach((rec, idx) => {
    const r = wsLog.getRow(lStart + idx);
    r.height = 20;
    const cKey = getRecordCounterKey(rec);
    const isSm = isSupermarketCounter(cKey);
    const cf = isSm ? smCarryMap.get(rec.id) : undefined;
    const zebra = idx % 2 === 1 ? 'FFF8FAFC' : 'FFFFFFFF';

    const rowVals: (string | number)[] = [
      formatExcelDate(rec.date),
      getCounterLabel(cKey),
      rec.staffCommissionRate > 0
        ? `${round2(rec.staffCommissionRate)}%`
        : rec.staffCommission > 0
          ? 'Fixed AED'
          : '0%',
      round2(rec.cashSale ?? 0),
      round2(rec.cardSale ?? 0),
      isSm ? round2(rec.entryFee ?? 0) : 0,
      round2(rec.grossTotal),
      round2(rec.guideCommission),
      isSm ? round2(rec.dailyWages ?? 0) : 0,
      round2(rec.staffCommission),
      round2(rec.emergencyFund),
      round2(rec.pettyCashTicketToSupermarket),
      isSm ? (cf?.cashPlusPettyCash ?? round2((rec.cashSale ?? 0) + rec.pettyCashTicketToSupermarket)) : 0,
      round2(rec.netCounterSales),
      round2(rec.cashHandoverTotal),
      isSm ? (cf?.closingCarryForward ?? round2(rec.cashHandoverTotal)) : 0,
      rec.notes || '',
    ];

    rowVals.forEach((v, cIdx) => {
      const col = cIdx + 1;
      const cell = r.getCell(col);
      cell.value = v;
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: zebra } };
      cell.border = { top: thinBorder, bottom: thinBorder, left: thinBorder, right: thinBorder };
      if (col === 1 || col === 3) {
        cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF334155' } };
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
      } else if (col === 2) {
        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
        cell.alignment = { vertical: 'middle', horizontal: 'left' };
      } else if (col === 17) {
        cell.font = { name: 'Calibri', size: 9, color: { argb: 'FF475569' } };
        cell.alignment = { vertical: 'middle', horizontal: 'left' };
      } else {
        cell.numFmt = currencyFmt;
        cell.font = {
          name: 'Calibri',
          size: 10,
          bold: col === 7 || col === 14 || col === 15 || col === 16,
          color: {
            argb:
              col === 8 || col === 9 || col === 10
                ? 'FFB91C1C'
                : col === 14 || col === 16
                  ? 'FF047857'
                  : 'FF0F172A',
          },
        };
        cell.alignment = { vertical: 'middle', horizontal: 'right' };
      }
    });
  });

  if (sorted.length > 0) {
    const lEnd = lStart + sorted.length - 1;
    const lTot = wsLog.getRow(lEnd + 1);
    lTot.height = 24;
    const logCols = ['D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O'];
    const totalCashPlusPettySm = smRecords.reduce(
      (sum, r) => sum + (smCarryMap.get(r.id)?.cashPlusPettyCash ?? 0),
      0
    );
    const finalCarryForward =
      smRecords.length > 0
        ? (smCarryMap.get(smRecords[smRecords.length - 1].id)?.closingCarryForward ?? 0)
        : 0;
    const logResults = [
      totals.cashSale,
      totals.cardSale,
      totals.entryFee,
      totals.grossTotal,
      totals.guideCommission,
      totals.dailyWages,
      totals.staffCommission,
      totals.emergencyFund,
      totals.pettyCashTicketToSupermarket,
      round2(totalCashPlusPettySm),
      totals.netCounterSales,
      totals.cashHandoverTotal,
    ];

    for (let col = 1; col <= 17; col++) {
      const cell = lTot.getCell(col);
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
      cell.font = {
        name: 'Calibri',
        size: 10,
        bold: true,
        color: { argb: col === 7 || col === 14 || col === 16 ? 'FF6EE7B7' : 'FFFFFFFF' },
      };
      cell.border = { top: medBorder, bottom: doubleBottom, left: thinBorder, right: thinBorder };

      if (col === 1) {
        cell.value = 'TOTAL';
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
      } else if (col === 2) {
        cell.value = `${sorted.length} record(s)`;
        cell.alignment = { vertical: 'middle', horizontal: 'left' };
      } else if (col === 3 || col === 17) {
        cell.value = '';
      } else if (col === 16) {
        cell.value = finalCarryForward;
        cell.numFmt = currencyFmt;
        cell.alignment = { vertical: 'middle', horizontal: 'right' };
      } else {
        const idx = col - 4;
        cell.value = {
          formula: `SUM(${logCols[idx]}${lStart}:${logCols[idx]}${lEnd})`,
          result: logResults[idx],
        };
        cell.numFmt = currencyFmt;
        cell.alignment = { vertical: 'middle', horizontal: 'right' };
      }
    }
  }

  return workbook;
}

export async function exportCounterSalesToExcel(
  records: CounterSaleRecord[],
  options?: CounterSalesExportOptions
): Promise<void> {
  const workbook = await createCounterSalesExcelWorkbook(records, options);
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `Desert_Extreme_Counter_Sales_Report_${new Date().toISOString().split('T')[0]}.xlsx`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
