import ExcelJS from 'exceljs';
import { CounterKey, CounterSaleRecord } from '../types/accounting';
import {
  COUNTER_DEFINITIONS,
  computeSupermarketCarryForwardMap,
  deductGuideBeforeStaffCommission,
  getCounterLabel,
  getRecordCounterKey,
  getRecordTotalDeductions,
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

export type CounterSalesReportScope = 'both' | 'summary' | 'detail';

export interface CounterSalesExportOptions {
  filterSummary?: string;
  reportScope?: CounterSalesReportScope;
  fileSuffix?: string;
}

export interface CounterSummaryRow {
  key: CounterKey;
  label: string;
  ruleLabel: string;
  entries: number;
  cashSale: number;
  cardSale: number;
  cardCharge: number;
  entryFee: number;
  dailyWages: number;
  grossTotal: number;
  guideCommission: number;
  staffCommission: number;
  emergencyFund: number;
  pettyCashTicketToSupermarket: number;
  totalDeductions: number;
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
      cardCharge: 0,
      entryFee: 0,
      dailyWages: 0,
      grossTotal: 0,
      guideCommission: 0,
      staffCommission: 0,
      emergencyFund: 0,
      pettyCashTicketToSupermarket: 0,
      totalDeductions: 0,
      netCounterSales: 0,
      cashHandoverTotal: 0,
    });
  }

  for (const r of records) {
    const key = getRecordCounterKey(r);
    if (key && map.has(key)) {
      const row = map.get(key)!;
      const isSm = isSupermarketCounter(key);
      row.entries += 1;
      row.cashSale = round2(row.cashSale + (Number(r.cashSale) || 0));
      row.cardSale = round2(row.cardSale + (Number(r.cardSale) || 0));
      row.cardCharge = round2(row.cardCharge + (Number(r.cardCharge) || 0));
      row.entryFee = round2(row.entryFee + (isSm ? Number(r.entryFee) || 0 : 0));
      row.dailyWages = round2(row.dailyWages + (isSm ? Number(r.dailyWages) || 0 : 0));
      row.grossTotal = round2(row.grossTotal + (Number(r.grossTotal) || 0));
      row.guideCommission = round2(row.guideCommission + (Number(r.guideCommission) || 0));
      row.staffCommission = round2(row.staffCommission + (Number(r.staffCommission) || 0));
      row.emergencyFund = round2(row.emergencyFund + (Number(r.emergencyFund) || 0));
      row.pettyCashTicketToSupermarket = round2(
        row.pettyCashTicketToSupermarket + (Number(r.pettyCashTicketToSupermarket) || 0)
      );
      row.totalDeductions = round2(row.totalDeductions + getRecordTotalDeductions(r));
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

  const reportScope: CounterSalesReportScope = options?.reportScope || 'both';
  const includeSummary = reportScope === 'both' || reportScope === 'summary';
  const includeDetail = reportScope === 'both' || reportScope === 'detail';

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Desert Extreme Adventure';
  workbook.created = new Date();

  const currencyFmt = '#,##0.00';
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
  // SHEET 1: SUMMARY REPORT (Cash -> Card -> Total Sale -> Petty Cash -> Deductions -> Net Sale)
  // =========================================================================
  if (includeSummary) {
    const wsSummary = workbook.addWorksheet('Summary Report', {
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
      { width: 20 }, // A: Counter
      { width: 10 }, // B: Entries
      { width: 15 }, // C: Cash Sale
      { width: 15 }, // D: Card Sale
      { width: 16 }, // E: Total Sale
      { width: 16 }, // F: Petty Cash (TC->SM)
      { width: 15 }, // G: Less: Entry Fee (SM)
      { width: 15 }, // H: Less: Guide Comm.
      { width: 15 }, // I: Less: Daily Wages (SM)
      { width: 15 }, // J: Less: Staff Comm.
      { width: 15 }, // K: Less: Emergency Fund
      { width: 16 }, // L: Total Deductions
      { width: 17 }, // M: Net Sale
    ];

    wsSummary.mergeCells('A1:M1');
    const titleCell = wsSummary.getCell('A1');
    titleCell.value = 'DESERT EXTREME ADVENTURE — COUNTER SALES & COMMISSIONS SUMMARY';
    titleCell.font = { name: 'Calibri', size: 15, bold: true, color: { argb: 'FFFFFFFF' } };
    titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    titleCell.alignment = { vertical: 'middle', horizontal: 'center' };
    wsSummary.getRow(1).height = 30;

    wsSummary.mergeCells('A2:M2');
    const subCell = wsSummary.getCell('A2');
    subCell.value = `Scope: ${filterText}   |   Records: ${sorted.length}   |   Currency: AED   |   Exported: ${exportedOn}`;
    subCell.font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FFE2E8F0' } };
    subCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
    subCell.alignment = { vertical: 'middle', horizontal: 'center' };
    wsSummary.getRow(2).height = 20;

    wsSummary.getRow(3).height = 8;

    wsSummary.mergeCells('A4:M4');
    const kpiBanner = wsSummary.getCell('A4');
    kpiBanner.value = 'SALES TO NET SALE OVERVIEW (AED)';
    kpiBanner.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    kpiBanner.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF047857' } };
    kpiBanner.alignment = { vertical: 'middle', horizontal: 'center' };
    wsSummary.getRow(4).height = 22;

    const kpis: { cols: [string, string]; label: string; value: number; color: string }[] = [
      { cols: ['A', 'B'], label: 'Cash Sale', value: totals.cashSale, color: 'FF0F172A' },
      { cols: ['C', 'D'], label: 'Card Sale', value: totals.cardSale, color: 'FF1D4ED8' },
      { cols: ['E', 'F'], label: 'Total Sale (Cash + Card)', value: totals.grossTotal, color: 'FF0F172A' },
      {
        cols: ['G', 'H'],
        label: 'Petty Cash (TC → SM)',
        value: totals.pettyCashTicketToSupermarket,
        color: 'FFB45309',
      },
      {
        cols: ['I', 'K'],
        label: 'Less: All Commissions & Deductions',
        value: totals.totalDeductions,
        color: 'FFB91C1C',
      },
      { cols: ['L', 'M'], label: 'Net Sale', value: totals.netCounterSales, color: 'FF047857' },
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

    wsSummary.mergeCells('A8:M8');
    const secBanner = wsSummary.getCell('A8');
    secBanner.value = 'COUNTER-WISE SUMMARY (CASH → CARD → TOTAL SALE → PETTY CASH → DEDUCTIONS → NET SALE)';
    secBanner.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    secBanner.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    secBanner.alignment = { vertical: 'middle', horizontal: 'center' };
    wsSummary.getRow(8).height = 22;

    const summaryHeaders = [
      'Counter',
      'Entries',
      'Cash Sale',
      'Card Sale',
      'Total Sale',
      'Petty Cash (TC→SM)',
      'Less: Entry Fee (SM)',
      'Less: Guide Comm.',
      'Less: Daily Wages (SM)',
      'Less: Staff Comm.',
      'Less: Emergency Fund',
      'Total Deductions',
      'Net Sale',
    ];

    const sumHdrRow = wsSummary.getRow(9);
    sumHdrRow.height = 28;
    summaryHeaders.forEach((h, idx) => {
      const col = idx + 1;
      const cell = sumHdrRow.getCell(col);
      cell.value = h;
      cell.font = {
        name: 'Calibri',
        size: 10,
        bold: true,
        color: { argb: col === 13 ? 'FF065F46' : 'FF0F172A' },
      };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: col === 13 ? 'FFD1FAE5' : 'FFE2E8F0' },
      };
      cell.alignment = {
        vertical: 'middle',
        horizontal: col === 1 ? 'left' : col === 2 ? 'center' : 'right',
        wrapText: true,
      };
      cell.border = { top: thinBorder, bottom: medBorder, left: thinBorder, right: thinBorder };
    });

    const startRow = 10;
    counterRows.forEach((row, i) => {
      const r = wsSummary.getRow(startRow + i);
      r.height = 21;
      const zebra = i % 2 === 1 ? 'FFF8FAFC' : 'FFFFFFFF';

      const values: (string | number)[] = [
        row.label,
        row.entries,
        row.cashSale,
        row.cardSale,
        row.grossTotal,
        row.pettyCashTicketToSupermarket,
        row.entryFee,
        row.guideCommission,
        row.dailyWages,
        row.staffCommission,
        row.emergencyFund,
        row.totalDeductions,
        row.netCounterSales,
      ];

      values.forEach((val, idx) => {
        const col = idx + 1;
        const c = r.getCell(col);
        c.value = val;
        c.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: col === 13 ? 'FFECFDF5' : zebra },
        };
        c.border = { top: thinBorder, bottom: thinBorder, left: thinBorder, right: thinBorder };

        if (col === 1) {
          c.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
          c.alignment = { vertical: 'middle', horizontal: 'left' };
        } else if (col === 2) {
          c.numFmt = '#,##0';
          c.font = { name: 'Calibri', size: 10, color: { argb: 'FF334155' } };
          c.alignment = { vertical: 'middle', horizontal: 'center' };
        } else {
          c.numFmt = currencyFmt;
          const isDeduction = col >= 7 && col <= 12;
          const isPetty = col === 6;
          const isHighlight = col === 5 || col === 13;
          c.font = {
            name: 'Calibri',
            size: 10,
            bold: isHighlight || col === 12,
            color: {
              argb: isDeduction
                ? 'FFB91C1C'
                : isPetty
                  ? 'FFB45309'
                  : col === 13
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
      { formula: `SUM(B${startRow}:B${endRow})`, result: totals.recordCount },
      { formula: `SUM(C${startRow}:C${endRow})`, result: totals.cashSale },
      { formula: `SUM(D${startRow}:D${endRow})`, result: totals.cardSale },
      { formula: `SUM(E${startRow}:E${endRow})`, result: totals.grossTotal },
      { formula: `SUM(F${startRow}:F${endRow})`, result: totals.pettyCashTicketToSupermarket },
      { formula: `SUM(G${startRow}:G${endRow})`, result: totals.entryFee },
      { formula: `SUM(H${startRow}:H${endRow})`, result: totals.guideCommission },
      { formula: `SUM(I${startRow}:I${endRow})`, result: totals.dailyWages },
      { formula: `SUM(J${startRow}:J${endRow})`, result: totals.staffCommission },
      { formula: `SUM(K${startRow}:K${endRow})`, result: totals.emergencyFund },
      { formula: `SUM(L${startRow}:L${endRow})`, result: totals.totalDeductions },
      { formula: `SUM(M${startRow}:M${endRow})`, result: totals.netCounterSales },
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
        color: { argb: col === 5 || col === 13 ? 'FF6EE7B7' : 'FFFFFFFF' },
      };
      c.border = { top: medBorder, bottom: doubleBottom, left: thinBorder, right: thinBorder };
      if (col === 1) {
        c.alignment = { vertical: 'middle', horizontal: 'left' };
      } else if (col === 2) {
        c.numFmt = '#,##0';
        c.alignment = { vertical: 'middle', horizontal: 'center' };
      } else {
        c.numFmt = currencyFmt;
        c.alignment = { vertical: 'middle', horizontal: 'right' };
      }
    });

    // Supermarket Cash Balance & Carry Forward Register (Row 20+)
    if (smRecords.length > 0) {
      const smTitleRowNum = endRow + 3; // row 20
      wsSummary.getRow(endRow + 2).height = 10;
      wsSummary.mergeCells(`A${smTitleRowNum}:M${smTitleRowNum}`);
      const smBanner = wsSummary.getCell(`A${smTitleRowNum}`);
      smBanner.value =
        'SUPERMARKET CASH FLOW & CARRY FORWARD REGISTER (Cash+Card → Petty Cash → Cash+Petty → Less Entry Fee, Guide, Daily Wages & Fund → Cash Balance)';
      smBanner.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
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
  }

  // =========================================================================
  // SHEET 2: DETAIL REPORT (Cash -> Card -> Total Sale -> Petty Cash -> Deductions -> Net Sale)
  // =========================================================================
  if (includeDetail) {
    const wsDetail = workbook.addWorksheet('Detail Report', {
      views: [{ state: 'frozen', ySplit: 4 }],
      pageSetup: {
        paperSize: 9,
        orientation: 'landscape',
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
      },
    });

    wsDetail.columns = [
      { width: 13 }, // A: Date
      { width: 15 }, // B: Counter
      { width: 12 }, // C: Staff Comm %
      { width: 22 }, // D: Notes
      { width: 14 }, // E: Cash Sale
      { width: 14 }, // F: Card Sale
      { width: 15 }, // G: Total Sale
      { width: 15 }, // H: Petty Cash (TC->SM)
      { width: 14 }, // I: Less: Entry Fee (SM)
      { width: 14 }, // J: Less: Guide Comm.
      { width: 14 }, // K: Less: Daily Wages (SM)
      { width: 14 }, // L: Less: Staff Comm.
      { width: 14 }, // M: Less: Emergency Fund
      { width: 15 }, // N: Total Deductions
      { width: 16 }, // O: Net Sale
    ];

    wsDetail.mergeCells('A1:O1');
    const lTitle = wsDetail.getCell('A1');
    lTitle.value = 'DESERT EXTREME ADVENTURE — COUNTER SALES DETAIL REPORT (AED)';
    lTitle.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
    lTitle.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    lTitle.alignment = { vertical: 'middle', horizontal: 'center' };
    wsDetail.getRow(1).height = 28;

    wsDetail.mergeCells('A2:O2');
    const lSub = wsDetail.getCell('A2');
    lSub.value = `Scope: ${filterText}   |   Entries: ${sorted.length}   |   Exported: ${exportedOn}`;
    lSub.font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FFE2E8F0' } };
    lSub.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
    lSub.alignment = { vertical: 'middle', horizontal: 'center' };
    wsDetail.getRow(2).height = 19;

    wsDetail.getRow(3).height = 6;

    const detailHeaders = [
      'Date',
      'Counter',
      'Staff Comm. %',
      'Notes',
      'Cash Sale',
      'Card Sale',
      'Total Sale',
      'Petty Cash (TC→SM)',
      'Less: Entry Fee (SM)',
      'Less: Guide Comm.',
      'Less: Daily Wages (SM)',
      'Less: Staff Comm.',
      'Less: Emergency Fund',
      'Total Deductions',
      'Net Sale',
    ];

    const lHdrRow = wsDetail.getRow(4);
    lHdrRow.height = 28;
    detailHeaders.forEach((h, idx) => {
      const col = idx + 1;
      const cell = lHdrRow.getCell(col);
      cell.value = h;
      cell.font = {
        name: 'Calibri',
        size: 10,
        bold: true,
        color: { argb: col === 15 ? 'FF065F46' : 'FF0F172A' },
      };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: col === 15 ? 'FFD1FAE5' : 'FFE2E8F0' },
      };
      cell.alignment = {
        vertical: 'middle',
        horizontal: col === 1 || col === 3 ? 'center' : col === 2 || col === 4 ? 'left' : 'right',
        wrapText: true,
      };
      cell.border = { top: thinBorder, bottom: medBorder, left: thinBorder, right: thinBorder };
    });

    wsDetail.autoFilter = {
      from: { row: 4, column: 1 },
      to: { row: Math.max(4, 4 + sorted.length), column: 15 },
    };

    const lStart = 5;
    sorted.forEach((rec, idx) => {
      const r = wsDetail.getRow(lStart + idx);
      r.height = 20;
      const cKey = getRecordCounterKey(rec);
      const isSm = isSupermarketCounter(cKey);
      const totalDed = getRecordTotalDeductions(rec);
      const zebra = idx % 2 === 1 ? 'FFF8FAFC' : 'FFFFFFFF';

      const rowVals: (string | number)[] = [
        formatExcelDate(rec.date),
        getCounterLabel(cKey),
        rec.staffCommissionRate > 0
          ? `${round2(rec.staffCommissionRate)}%`
          : rec.staffCommission > 0
            ? 'Fixed AED'
            : '0%',
        rec.notes || '',
        round2(rec.cashSale ?? 0),
        round2(rec.cardSale ?? 0),
        round2(rec.grossTotal),
        round2(rec.pettyCashTicketToSupermarket),
        isSm ? round2(rec.entryFee ?? 0) : 0,
        round2(rec.guideCommission),
        isSm ? round2(rec.dailyWages ?? 0) : 0,
        round2(rec.staffCommission),
        round2(rec.emergencyFund),
        totalDed,
        round2(rec.netCounterSales),
      ];

      rowVals.forEach((v, cIdx) => {
        const col = cIdx + 1;
        const cell = r.getCell(col);
        cell.value = v;
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: col === 15 ? 'FFECFDF5' : zebra },
        };
        cell.border = { top: thinBorder, bottom: thinBorder, left: thinBorder, right: thinBorder };

        if (col === 1 || col === 3) {
          cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF334155' } };
          cell.alignment = { vertical: 'middle', horizontal: 'center' };
        } else if (col === 2) {
          cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
          cell.alignment = { vertical: 'middle', horizontal: 'left' };
        } else if (col === 4) {
          cell.font = { name: 'Calibri', size: 9, color: { argb: 'FF475569' } };
          cell.alignment = { vertical: 'middle', horizontal: 'left' };
        } else {
          cell.numFmt = currencyFmt;
          const isDeduction = col >= 9 && col <= 14;
          const isPetty = col === 8;
          cell.font = {
            name: 'Calibri',
            size: 10,
            bold: col === 7 || col === 14 || col === 15,
            color: {
              argb: isDeduction
                ? 'FFB91C1C'
                : isPetty
                  ? 'FFB45309'
                  : col === 15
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
      const lTot = wsDetail.getRow(lEnd + 1);
      lTot.height = 24;
      const logCols = ['E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O'];
      const logResults = [
        totals.cashSale,
        totals.cardSale,
        totals.grossTotal,
        totals.pettyCashTicketToSupermarket,
        totals.entryFee,
        totals.guideCommission,
        totals.dailyWages,
        totals.staffCommission,
        totals.emergencyFund,
        totals.totalDeductions,
        totals.netCounterSales,
      ];

      for (let col = 1; col <= 15; col++) {
        const cell = lTot.getCell(col);
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
        cell.font = {
          name: 'Calibri',
          size: 10,
          bold: true,
          color: { argb: col === 7 || col === 15 ? 'FF6EE7B7' : 'FFFFFFFF' },
        };
        cell.border = { top: medBorder, bottom: doubleBottom, left: thinBorder, right: thinBorder };

        if (col === 1) {
          cell.value = 'TOTAL';
          cell.alignment = { vertical: 'middle', horizontal: 'center' };
        } else if (col === 2) {
          cell.value = `${sorted.length} record(s)`;
          cell.alignment = { vertical: 'middle', horizontal: 'left' };
        } else if (col === 3 || col === 4) {
          cell.value = '';
        } else {
          const idx = col - 5;
          cell.value = {
            formula: `SUM(${logCols[idx]}${lStart}:${logCols[idx]}${lEnd})`,
            result: logResults[idx],
          };
          cell.numFmt = currencyFmt;
          cell.alignment = { vertical: 'middle', horizontal: 'right' };
        }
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
  const suffix = options?.fileSuffix ? `_${options.fileSuffix}` : '';
  link.href = url;
  link.download = `Desert_Extreme_Counter_Sales_Report${suffix}_${new Date().toISOString().split('T')[0]}.xlsx`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
