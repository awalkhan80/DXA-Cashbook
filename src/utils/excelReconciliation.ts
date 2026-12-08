import * as XLSX from 'xlsx';
import { Transaction, TransactionType } from '../types/accounting';
import { generateJournalEntries } from './accountingEngine';

export interface ParsedExcelRow {
  rowKey: string;
  sheetName: string;
  rowNumber: number;
  side: 'receipt' | 'payment';
  register: 'ticket_counter' | 'supermarket';
  date: string; // YYYY-MM-DD
  description: string;
  amount: number;
  category: string;
  remark?: string;
  inferredType: TransactionType;
  sourceAccount: string;
  targetAccount: string;
}

export interface ParsedExcelWorkbook {
  fileName: string;
  sheetNames: string[];
  includedSheets: string[];
  skippedSheets: string[];
  detectedRegisters: ('ticket_counter' | 'supermarket')[];
  entries: ParsedExcelRow[];
}

export type DiffStatus = 'matched' | 'modified' | 'missing_in_db' | 'extra_in_db';

export interface ReconciliationDiffItem {
  diffId: string;
  status: DiffStatus;
  register: 'ticket_counter' | 'supermarket' | 'general';
  side: 'receipt' | 'payment';
  excelEntry?: ParsedExcelRow;
  dbTransaction?: Transaction;
  changedFields: ('date' | 'description' | 'amount' | 'category')[];
  amountDelta: number; // excel.amount - db.amount (or +excel / -db)
  summaryReason: string;
}

export interface ReconciliationSummary {
  scopeRegisters: ('ticket_counter' | 'supermarket')[];
  excelReceiptsTotal: number;
  excelPaymentsTotal: number;
  excelNetCash: number;
  dbReceiptsTotal: number;
  dbPaymentsTotal: number;
  dbNetCash: number;
  netCashVariance: number;
  matchedCount: number;
  modifiedCount: number;
  missingInDbCount: number;
  extraInDbCount: number;
  items: ReconciliationDiffItem[];
}

const MONTH_MAP: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function parseFlexibleExcelDate(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === '') return null;

  if (raw instanceof Date && !isNaN(raw.getTime())) {
    return `${raw.getFullYear()}-${pad2(raw.getMonth() + 1)}-${pad2(raw.getDate())}`;
  }

  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 20000 && raw < 90000) {
    const parsed = XLSX.SSF.parse_date_code(raw);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      return `${parsed.y}-${pad2(parsed.m)}-${pad2(parsed.d)}`;
    }
  }

  const str = String(raw).trim();
  if (!str) return null;

  // YYYY-MM-DD
  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(str);
  if (isoMatch) {
    return `${isoMatch[1]}-${pad2(Number(isoMatch[2]))}-${pad2(Number(isoMatch[3]))}`;
  }

  // DD-MMM-YY or DD-MMM-YYYY (e.g. 01-Dec-26 or 1-Dec-2026)
  const dmyTextMatch = /^(\d{1,2})[-/\s]([a-zA-Z]{3,9})[-/\s](\d{2,4})$/.exec(str);
  if (dmyTextMatch) {
    const day = Number(dmyTextMatch[1]);
    const monthNum = MONTH_MAP[dmyTextMatch[2].toLowerCase()];
    let year = Number(dmyTextMatch[3]);
    if (year < 100) year += 2000;
    if (monthNum && day >= 1 && day <= 31) {
      return `${year}-${pad2(monthNum)}-${pad2(day)}`;
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const dmyNumMatch = /^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/.exec(str);
  if (dmyNumMatch) {
    const day = Number(dmyNumMatch[1]);
    const month = Number(dmyNumMatch[2]);
    let year = Number(dmyNumMatch[3]);
    if (year < 100) year += 2000;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${pad2(month)}-${pad2(day)}`;
    }
  }

  const fallback = new Date(str);
  if (!isNaN(fallback.getTime())) {
    return `${fallback.getFullYear()}-${pad2(fallback.getMonth() + 1)}-${pad2(fallback.getDate())}`;
  }

  return null;
}

function parseAmountCell(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  const cleaned = String(raw).replace(/,/g, '').replace(/aed/gi, '').trim();
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function isSummaryOrFooterText(text: string): boolean {
  const lower = text.trim().toLowerCase();
  if (!lower) return false;
  return (
    lower === 'total' ||
    lower.startsWith('total receipt') ||
    lower.startsWith('total payment') ||
    lower.startsWith('less: total payment') ||
    lower.startsWith('cash balance summary') ||
    lower.startsWith('balance cash') ||
    lower.startsWith('petty cash balance') ||
    lower.startsWith('net cash') ||
    lower.startsWith('combined total')
  );
}

function inferCategoryAndAccounts(
  register: 'ticket_counter' | 'supermarket',
  side: 'receipt' | 'payment',
  description: string,
  explicitCategory: string
): {
  type: TransactionType;
  category: string;
  sourceAccount: string;
  targetAccount: string;
} {
  const descLower = description.toLowerCase();
  const catTrimmed = explicitCategory.trim();
  const cashAccount = register === 'ticket_counter' ? 'Ticket Counter Cash' : 'Supermarket Cash';

  if (side === 'receipt') {
    if (descLower.includes('balance c/f') || descLower.includes('opening')) {
      return {
        type: 'opening_balance',
        category: catTrimmed || 'Opening Balance',
        sourceAccount: 'Opening Balance Equity',
        targetAccount: cashAccount,
      };
    }
    if (descLower.includes('withdrawal') && descLower.includes('bank')) {
      return {
        type: 'bank_withdrawal',
        category: catTrimmed || 'Bank Withdrawal',
        sourceAccount: 'Bank Account',
        targetAccount: cashAccount,
      };
    }
    if (
      register === 'supermarket' &&
      (descLower.includes('café') ||
        descLower.includes('cafe') ||
        descLower.includes('photo') ||
        descLower.includes('pop corn') ||
        descLower.includes('popcorn'))
    ) {
      const cat = descLower.includes('photo')
        ? 'Counter Collections — Photo Studio'
        : descLower.includes('pop')
          ? 'Counter Collections — Popcorn'
          : 'Counter Collections — Café';
      const src = descLower.includes('photo')
        ? 'Photo Studio Collections'
        : descLower.includes('pop')
          ? 'Popcorn Collections'
          : 'Café Collections';
      return {
        type: 'counter_collection',
        category: catTrimmed || cat,
        sourceAccount: src,
        targetAccount: cashAccount,
      };
    }
    return {
      type: 'receipt',
      category: catTrimmed || (descLower.includes('buggy') ? 'Buggy Rent Revenue' : 'Cash Receipt'),
      sourceAccount: catTrimmed || 'Revenue / Receipt',
      targetAccount: cashAccount,
    };
  }

  // Payment side
  if (
    register === 'ticket_counter' &&
    (catTrimmed.toLowerCase() === 'supermarket petty cash' ||
      (descLower.includes('supermarket petty cash') && !descLower.includes('extra pay')))
  ) {
    return {
      type: 'transfer',
      category: 'Inter-Register Petty Cash Transfer',
      sourceAccount: 'Ticket Counter Cash',
      targetAccount: 'Supermarket Cash',
    };
  }

  if (
    descLower.includes('minus balance') ||
    catTrimmed.toLowerCase().includes('minus balance') ||
    descLower.includes('shortage')
  ) {
    return {
      type: 'shortage',
      category: catTrimmed || 'Counter Deficit Settlement',
      sourceAccount: cashAccount,
      targetAccount: cashAccount,
    };
  }

  const finalCat = catTrimmed || 'General Expenses';
  return {
    type: 'expense',
    category: finalCat,
    sourceAccount: cashAccount,
    targetAccount: finalCat,
  };
}

function detectSheetRegister(sheetName: string): 'ticket_counter' | 'supermarket' {
  const lower = sheetName.toLowerCase();
  if (lower.includes('ticket')) return 'ticket_counter';
  if (lower.includes('super') || lower.includes('market') || lower.includes('petty')) {
    return 'supermarket';
  }
  return 'ticket_counter';
}

export async function parseExcelForReconciliation(
  file: File,
  overrideRegister?: 'auto' | 'ticket_counter' | 'supermarket'
): Promise<ParsedExcelWorkbook> {
  const data = await file.arrayBuffer();
  const workbook = XLSX.read(data, { cellDates: false });
  const sheetNames = workbook.SheetNames;

  const hasSeparateRegisterSheets =
    sheetNames.some((s) => s.toLowerCase().includes('ticket')) &&
    sheetNames.some((s) => s.toLowerCase().includes('super'));

  const includedSheets: string[] = [];
  const skippedSheets: string[] = [];
  const entries: ParsedExcelRow[] = [];

  for (const sheetName of sheetNames) {
    if (hasSeparateRegisterSheets && sheetName.toLowerCase().includes('combined')) {
      skippedSheets.push(sheetName);
      continue;
    }

    const worksheet = workbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json<unknown[]>(worksheet, { header: 1, defval: '' });
    if (!rows || rows.length === 0) {
      skippedSheets.push(sheetName);
      continue;
    }

    const register: 'ticket_counter' | 'supermarket' =
      overrideRegister && overrideRegister !== 'auto'
        ? overrideRegister
        : detectSheetRegister(sheetName);

    // Detect header row (scan top 15 rows)
    let headerRowIdx = -1;
    let isSideBySide = false;

    // Columns for side-by-side layout
    let leftDateCol = 0;
    let leftDescCol = 1;
    let leftAmtCol = 2;
    let rightDateCol = 3;
    let rightDescCol = 4;
    let rightAmtCol = 5;
    let rightCatCol = -1;
    let rightRemarkCol = -1;

    // Columns for single-table layout
    let singleDateCol = -1;
    let singleDescCol = -1;
    let singleRecCol = -1;
    let singlePayCol = -1;
    let singleCatCol = -1;

    for (let i = 0; i < Math.min(rows.length, 15); i++) {
      const row = rows[i];
      if (!Array.isArray(row)) continue;
      const lowerCells = row.map((c) => String(c || '').trim().toLowerCase());

      const dateCols = lowerCells
        .map((c, idx) => (c.startsWith('date') ? idx : -1))
        .filter((idx) => idx !== -1);

      const hasReceiptCol = lowerCells.some(
        (c) => c.includes('receipt') || c.includes('reciept') || c.includes('amount received')
      );
      const hasPaymentCol = lowerCells.some(
        (c) => c.includes('payment') || c.includes('amount paid')
      );

      if (dateCols.length >= 2) {
        headerRowIdx = i;
        isSideBySide = true;
        leftDateCol = dateCols[0];
        rightDateCol = dateCols[1];

        // Identify left description & amount between leftDateCol and rightDateCol
        for (let c = leftDateCol + 1; c < rightDateCol; c++) {
          const h = lowerCells[c] || '';
          if (h.includes('amount') || h.includes('received')) {
            leftAmtCol = c;
          } else if (h.includes('desc') || h.includes('receipt') || h.includes('reciept')) {
            leftDescCol = c;
          }
        }
        // Fallback standard positions if exact text wasn't matched
        if (leftAmtCol <= leftDateCol) leftAmtCol = leftDateCol + 2;
        if (leftDescCol <= leftDateCol) leftDescCol = leftDateCol + 1;

        // Identify right description, amount, category/remark after rightDateCol
        for (let c = rightDateCol + 1; c < lowerCells.length; c++) {
          const h = lowerCells[c] || '';
          if (h.includes('amount') || h.includes('paid')) {
            rightAmtCol = c;
          } else if (h.includes('cat') || h.includes('remark')) {
            if (rightCatCol === -1) rightCatCol = c;
            else rightRemarkCol = c;
          } else if (h.includes('column') || h.includes('note')) {
            rightRemarkCol = c;
          } else if (h.includes('desc') || h.includes('payment')) {
            rightDescCol = c;
          }
        }
        break;
      }

      if (dateCols.length === 1 && (hasReceiptCol || hasPaymentCol || lowerCells.some((c) => c.includes('desc')))) {
        headerRowIdx = i;
        isSideBySide = false;
        singleDateCol = dateCols[0];
        lowerCells.forEach((h, idx) => {
          if (h.includes('desc') || h.includes('particular')) singleDescCol = idx;
          else if (h.includes('receipt') || h.includes('in') || h.includes('deposit')) singleRecCol = idx;
          else if (h.includes('expense') || h.includes('payment') || h.includes('out')) singlePayCol = idx;
          else if (h.includes('cat') || h.includes('remark') || h.includes('account')) singleCatCol = idx;
        });
        break;
      }
    }

    if (headerRowIdx === -1) {
      skippedSheets.push(sheetName);
      continue;
    }

    includedSheets.push(sheetName);

    for (let r = headerRowIdx + 1; r < rows.length; r++) {
      const row = rows[r];
      if (!Array.isArray(row) || row.length === 0) continue;

      if (isSideBySide) {
        // Parse LEFT (Receipt)
        const leftDate = parseFlexibleExcelDate(row[leftDateCol]);
        const leftDescRaw = String(row[leftDescCol] ?? '').trim();
        const leftAmt = parseAmountCell(row[leftAmtCol]);

        const leftIsSummary =
          isSummaryOrFooterText(leftDescRaw) ||
          isSummaryOrFooterText(String(row[leftDateCol] ?? ''));

        if (!leftIsSummary && leftDate && leftAmt !== null && leftAmt !== 0) {
          const desc =
            leftDescRaw ||
            (leftDate.endsWith('-11-01') || leftDate.endsWith('-12-01')
              ? 'Opening Petty Cash Balance'
              : 'Receipt');
          const inferred = inferCategoryAndAccounts(register, 'receipt', desc, '');
          entries.push({
            rowKey: `${sheetName}_L_${r}`,
            sheetName,
            rowNumber: r + 1,
            side: 'receipt',
            register,
            date: leftDate,
            description: desc,
            amount: Number(leftAmt.toFixed(2)),
            category: inferred.category,
            inferredType: inferred.type,
            sourceAccount: inferred.sourceAccount,
            targetAccount: inferred.targetAccount,
          });
        }

        // Parse RIGHT (Payment)
        const rightDate = parseFlexibleExcelDate(row[rightDateCol]);
        const rightDescRaw = String(row[rightDescCol] ?? '').trim();
        const rightAmt = parseAmountCell(row[rightAmtCol]);
        const rightCatRaw = rightCatCol !== -1 ? String(row[rightCatCol] ?? '').trim() : '';
        const rightRemarkRaw = rightRemarkCol !== -1 ? String(row[rightRemarkCol] ?? '').trim() : '';

        const rightIsSummary =
          isSummaryOrFooterText(rightDescRaw) ||
          isSummaryOrFooterText(String(row[rightDateCol] ?? ''));

        if (!rightIsSummary && rightDate && rightAmt !== null && rightAmt !== 0) {
          const fullDesc =
            rightRemarkRaw && !rightDescRaw.toLowerCase().includes(rightRemarkRaw.toLowerCase())
              ? `${rightDescRaw} (${rightRemarkRaw})`
              : rightDescRaw || rightCatRaw || 'Payment';
          const inferred = inferCategoryAndAccounts(register, 'payment', fullDesc, rightCatRaw);
          entries.push({
            rowKey: `${sheetName}_R_${r}`,
            sheetName,
            rowNumber: r + 1,
            side: 'payment',
            register,
            date: rightDate,
            description: fullDesc,
            amount: Number(rightAmt.toFixed(2)),
            category: inferred.category,
            remark: rightRemarkRaw || undefined,
            inferredType: inferred.type,
            sourceAccount: inferred.sourceAccount,
            targetAccount: inferred.targetAccount,
          });
        }
      } else {
        // Parse Single-Table Layout
        const dStr = singleDateCol !== -1 ? parseFlexibleExcelDate(row[singleDateCol]) : null;
        const desc = singleDescCol !== -1 ? String(row[singleDescCol] ?? '').trim() : '';
        const recAmt = singleRecCol !== -1 ? parseAmountCell(row[singleRecCol]) : null;
        const payAmt = singlePayCol !== -1 ? parseAmountCell(row[singlePayCol]) : null;
        const cat = singleCatCol !== -1 ? String(row[singleCatCol] ?? '').trim() : '';

        if (!dStr || isSummaryOrFooterText(desc)) continue;

        if (recAmt !== null && recAmt !== 0) {
          const inferred = inferCategoryAndAccounts(register, 'receipt', desc || 'Receipt', cat);
          entries.push({
            rowKey: `${sheetName}_S_R_${r}`,
            sheetName,
            rowNumber: r + 1,
            side: 'receipt',
            register,
            date: dStr,
            description: desc || 'Receipt',
            amount: Number(recAmt.toFixed(2)),
            category: inferred.category,
            inferredType: inferred.type,
            sourceAccount: inferred.sourceAccount,
            targetAccount: inferred.targetAccount,
          });
        }

        if (payAmt !== null && payAmt !== 0) {
          const inferred = inferCategoryAndAccounts(register, 'payment', desc || 'Payment', cat);
          entries.push({
            rowKey: `${sheetName}_S_P_${r}`,
            sheetName,
            rowNumber: r + 1,
            side: 'payment',
            register,
            date: dStr,
            description: desc || 'Payment',
            amount: Number(payAmt.toFixed(2)),
            category: inferred.category,
            inferredType: inferred.type,
            sourceAccount: inferred.sourceAccount,
            targetAccount: inferred.targetAccount,
          });
        }
      }
    }
  }

  const detectedSet = new Set<'ticket_counter' | 'supermarket'>();
  entries.forEach((e) => detectedSet.add(e.register));

  return {
    fileName: file.name,
    sheetNames,
    includedSheets,
    skippedSheets,
    detectedRegisters: Array.from(detectedSet),
    entries,
  };
}

function getTxSide(tx: Transaction): 'receipt' | 'payment' {
  if (
    tx.type === 'opening_balance' ||
    tx.type === 'bank_withdrawal' ||
    tx.type === 'receipt' ||
    tx.type === 'counter_collection' ||
    tx.type === 'surplus' ||
    (tx.type === 'transfer' && tx.register === 'supermarket')
  ) {
    return 'receipt';
  }
  return 'payment';
}

function normalizeDesc(str: string): string {
  return String(str || '')
    .toLowerCase()
    .replace(/[:()\-_/.,+]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function descriptionSimilarity(a: string, b: string): number {
  const na = normalizeDesc(a);
  const nb = normalizeDesc(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.includes(nb) || nb.includes(na)) return 0.9;

  // Handle common Excel shorthand equivalents in CashLedger Pro
  const aliasMatch =
    (na.includes('café') || na.includes('cafe')) && (nb.includes('café') || nb.includes('cafe'))
      ? 0.9
      : na.includes('photo') && nb.includes('photo')
        ? 0.9
        : na.includes('pop') && nb.includes('pop')
          ? 0.9
          : na.includes('balance c f') && (nb.includes('opening') || nb.includes('balance c f'))
            ? 0.9
            : 0;
  if (aliasMatch > 0) return aliasMatch;

  const tokensA = new Set(na.split(' ').filter((w) => w.length > 1));
  const tokensB = new Set(nb.split(' ').filter((w) => w.length > 1));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;

  let overlap = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) overlap++;
  }
  return overlap / Math.max(tokensA.size, tokensB.size);
}

export function reconcileExcelWithDatabase(
  excelEntries: ParsedExcelRow[],
  dbTransactions: Transaction[],
  scopeRegisters: ('ticket_counter' | 'supermarket')[]
): ReconciliationSummary {
  const activeDb = (Array.isArray(dbTransactions) ? dbTransactions : []).filter(
    (t) =>
      t &&
      t.status === 'posted' &&
      (scopeRegisters.includes(t.register as 'ticket_counter' | 'supermarket') ||
        t.register === 'general')
  );

  const scopedExcel = excelEntries.filter((e) => scopeRegisters.includes(e.register));

  const matchedExcelIdx = new Set<number>();
  const matchedDbIds = new Set<string>();
  const items: ReconciliationDiffItem[] = [];

  // Pass 1: Exact match (same register, side, date, amount, exact/high desc similarity)
  scopedExcel.forEach((ex, eIdx) => {
    const matchIdx = activeDb.findIndex((dbTx) => {
      if (matchedDbIds.has(dbTx.id)) return false;
      if (dbTx.register !== ex.register) return false;
      if (getTxSide(dbTx) !== ex.side) return false;
      if (dbTx.date !== ex.date) return false;
      if (Math.abs((Number(dbTx.amount) || 0) - ex.amount) >= 0.01) return false;
      return descriptionSimilarity(ex.description, dbTx.description) >= 0.75;
    });

    if (matchIdx !== -1) {
      const dbTx = activeDb[matchIdx];
      matchedExcelIdx.add(eIdx);
      matchedDbIds.add(dbTx.id);
      items.push({
        diffId: `match_${ex.rowKey}_${dbTx.id}`,
        status: 'matched',
        register: ex.register,
        side: ex.side,
        excelEntry: ex,
        dbTransaction: dbTx,
        changedFields: [],
        amountDelta: 0,
        summaryReason: 'Matched in Excel & Database',
      });
    }
  });

  // Pass 2A: Same register, side, date, description -> Amount (or Category) modified
  scopedExcel.forEach((ex, eIdx) => {
    if (matchedExcelIdx.has(eIdx)) return;

    const matchIdx = activeDb.findIndex((dbTx) => {
      if (matchedDbIds.has(dbTx.id)) return false;
      if (dbTx.register !== ex.register) return false;
      if (getTxSide(dbTx) !== ex.side) return false;
      if (dbTx.date !== ex.date) return false;
      return descriptionSimilarity(ex.description, dbTx.description) >= 0.65;
    });

    if (matchIdx !== -1) {
      const dbTx = activeDb[matchIdx];
      matchedExcelIdx.add(eIdx);
      matchedDbIds.add(dbTx.id);
      const dbAmt = Number(dbTx.amount) || 0;
      const delta = Number((ex.amount - dbAmt).toFixed(2));
      const changedFields: ('date' | 'description' | 'amount' | 'category')[] = [];
      if (Math.abs(delta) >= 0.01) changedFields.push('amount');
      if (normalizeDesc(ex.description) !== normalizeDesc(dbTx.description)) {
        changedFields.push('description');
      }

      items.push({
        diffId: `mod_${ex.rowKey}_${dbTx.id}`,
        status: 'modified',
        register: ex.register,
        side: ex.side,
        excelEntry: ex,
        dbTransaction: dbTx,
        changedFields: changedFields.length > 0 ? changedFields : ['amount'],
        amountDelta: delta,
        summaryReason:
          Math.abs(delta) >= 0.01
            ? `Amount mismatch: DB AED ${dbAmt.toFixed(2)} vs Excel AED ${ex.amount.toFixed(2)}`
            : `Description updated on ${ex.date}`,
      });
    }
  });

  // Pass 2B: Same register, side, date, exact amount -> Description renamed
  scopedExcel.forEach((ex, eIdx) => {
    if (matchedExcelIdx.has(eIdx)) return;

    const matchIdx = activeDb.findIndex((dbTx) => {
      if (matchedDbIds.has(dbTx.id)) return false;
      if (dbTx.register !== ex.register) return false;
      if (getTxSide(dbTx) !== ex.side) return false;
      if (dbTx.date !== ex.date) return false;
      return Math.abs((Number(dbTx.amount) || 0) - ex.amount) < 0.01;
    });

    if (matchIdx !== -1) {
      const dbTx = activeDb[matchIdx];
      matchedExcelIdx.add(eIdx);
      matchedDbIds.add(dbTx.id);
      items.push({
        diffId: `mod_desc_${ex.rowKey}_${dbTx.id}`,
        status: 'modified',
        register: ex.register,
        side: ex.side,
        excelEntry: ex,
        dbTransaction: dbTx,
        changedFields: ['description'],
        amountDelta: 0,
        summaryReason: `Description differs on ${ex.date} (AED ${ex.amount.toFixed(2)})`,
      });
    }
  });

  // Pass 3: Remaining Excel rows -> Missing in Database (Add)
  scopedExcel.forEach((ex, eIdx) => {
    if (matchedExcelIdx.has(eIdx)) return;
    items.push({
      diffId: `add_${ex.rowKey}`,
      status: 'missing_in_db',
      register: ex.register,
      side: ex.side,
      excelEntry: ex,
      changedFields: ['date', 'description', 'amount'],
      amountDelta: ex.amount,
      summaryReason: 'Present in Excel sheet, missing from Database',
    });
  });

  // Pass 4: Remaining Database rows -> Extra in Database (Remove candidate)
  activeDb.forEach((dbTx) => {
    if (matchedDbIds.has(dbTx.id)) return;
    const dbAmt = Number(dbTx.amount) || 0;
    const side = getTxSide(dbTx);
    items.push({
      diffId: `del_${dbTx.id}`,
      status: 'extra_in_db',
      register: dbTx.register,
      side,
      dbTransaction: dbTx,
      changedFields: ['date', 'description', 'amount'],
      amountDelta: -dbAmt,
      summaryReason: 'Present in Database, not found in uploaded Excel sheet',
    });
  });

  const excelReceiptsTotal = scopedExcel
    .filter((e) => e.side === 'receipt')
    .reduce((sum, e) => sum + e.amount, 0);
  const excelPaymentsTotal = scopedExcel
    .filter((e) => e.side === 'payment')
    .reduce((sum, e) => sum + e.amount, 0);
  const excelNetCash = excelReceiptsTotal - excelPaymentsTotal;

  const dbReceiptsTotal = activeDb
    .filter((t) => getTxSide(t) === 'receipt')
    .reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
  const dbPaymentsTotal = activeDb
    .filter((t) => getTxSide(t) === 'payment')
    .reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
  const dbNetCash = dbReceiptsTotal - dbPaymentsTotal;

  // Sort differences first (missing -> modified -> extra -> matched)
  const order: Record<DiffStatus, number> = {
    missing_in_db: 0,
    modified: 1,
    extra_in_db: 2,
    matched: 3,
  };
  items.sort((a, b) => {
    const sCmp = order[a.status] - order[b.status];
    if (sCmp !== 0) return sCmp;
    const dA = a.excelEntry?.date || a.dbTransaction?.date || '';
    const dB = b.excelEntry?.date || b.dbTransaction?.date || '';
    return dA.localeCompare(dB);
  });

  return {
    scopeRegisters,
    excelReceiptsTotal,
    excelPaymentsTotal,
    excelNetCash,
    dbReceiptsTotal,
    dbPaymentsTotal,
    dbNetCash,
    netCashVariance: excelNetCash - dbNetCash,
    matchedCount: items.filter((i) => i.status === 'matched').length,
    modifiedCount: items.filter((i) => i.status === 'modified').length,
    missingInDbCount: items.filter((i) => i.status === 'missing_in_db').length,
    extraInDbCount: items.filter((i) => i.status === 'extra_in_db').length,
    items,
  };
}

export function buildTransactionFromExcelRow(ex: ParsedExcelRow): Transaction {
  const id = `rec_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  return {
    id,
    timestamp: new Date().toISOString(),
    date: ex.date,
    register: ex.register,
    type: ex.inferredType,
    sourceAccount: ex.sourceAccount,
    targetAccount: ex.targetAccount,
    amount: ex.amount,
    description: ex.description,
    category: ex.category,
    vatStatus: 'no_vat',
    vatPercentage: 0,
    vatAmount: 0,
    totalPaid: ex.amount,
    status: 'posted',
    journalEntries: generateJournalEntries(
      ex.inferredType,
      ex.sourceAccount,
      ex.targetAccount,
      ex.amount
    ),
    createdBy: 'Excel Reconciliation',
  };
}
