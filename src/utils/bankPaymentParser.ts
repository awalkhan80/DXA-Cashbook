import * as XLSX from 'xlsx';
import { Transaction } from '../types/accounting';

export interface StagedBankPayment {
  tempId: string;
  selected: boolean;
  date: string; // YYYY-MM-DD
  bankAccount: string;
  paymentMethod: string;
  payee: string;
  reference: string;
  category: string;
  description: string;
  vatAmount: number;
  amount: number;
  sourceKind: 'image' | 'excel';
  confidenceNote?: string;
  isDuplicate?: boolean;
}

export interface BankImageRowInput {
  date: string;
  payee?: string;
  reference?: string;
  paymentMethod?: string;
  category?: string;
  description: string;
  vatAmount?: number;
  amount: number;
  confidenceNote?: string;
}

export const BANK_PAYMENT_CATEGORIES = [
  'Supplier & Inventory Payment',
  'Buggy Station Rent',
  'Staff Salary & Payroll',
  'Fuel & Petrol',
  'Repairs & Maintenance',
  'Utilities & Telecom',
  'Marketing & Customer Reviews',
  'VAT & Government Fees',
  'Bank Charges & Fees',
  'Owner Personal Drawings',
  'Supermarket Vendor Payment',
  'Café & Kitchen Supplies',
  'Recovery & Towing Charges',
  'General Bank Payment',
];

export function inferBankPaymentCategory(text: string): string {
  const lower = text.toLowerCase();
  if (lower.includes('salary') || lower.includes('wps') || lower.includes('payroll') || lower.includes('wage')) {
    return 'Staff Salary & Payroll';
  }
  if (lower.includes('rent') || lower.includes('lease') || lower.includes('ejari')) {
    return 'Buggy Station Rent';
  }
  if (lower.includes('petrol') || lower.includes('fuel') || lower.includes('adnoc') || lower.includes('enoc') || lower.includes('emarat') || lower.includes('diesel')) {
    return 'Fuel & Petrol';
  }
  if (lower.includes('dewa') || lower.includes('etisalat') || lower.includes('du ') || lower.includes('water') || lower.includes('electric') || lower.includes('internet')) {
    return 'Utilities & Telecom';
  }
  if (lower.includes('repair') || lower.includes('maint') || lower.includes('spare') || lower.includes('service') || lower.includes('tyre')) {
    return 'Repairs & Maintenance';
  }
  if (lower.includes('vat') || lower.includes('fta') || lower.includes('tax') || lower.includes('license') || lower.includes('municipality') || lower.includes('visa')) {
    return 'VAT & Government Fees';
  }
  if (lower.includes('bank charge') || lower.includes('bank fee') || lower.includes('commission') || lower.includes('swift fee')) {
    return 'Bank Charges & Fees';
  }
  if (lower.includes('supermarket') || lower.includes('grocery') || lower.includes('beverage') || lower.includes('water')) {
    return 'Supermarket Vendor Payment';
  }
  if (lower.includes('cafe') || lower.includes('café') || lower.includes('coffee') || lower.includes('bakery')) {
    return 'Café & Kitchen Supplies';
  }
  if (lower.includes('recover') || lower.includes('tow')) {
    return 'Recovery & Towing Charges';
  }
  if (lower.includes('draw') || lower.includes('faran') || lower.includes('owner')) {
    return 'Owner Personal Drawings';
  }
  if (lower.includes('supplier') || lower.includes('vendor') || lower.includes('trading') || lower.includes('llc') || lower.includes('invoice')) {
    return 'Supplier & Inventory Payment';
  }
  return 'General Bank Payment';
}

function parseFlexibleDate(raw: unknown): string {
  const fallback = new Date().toISOString().split('T')[0];
  if (raw === null || raw === undefined || raw === '') return fallback;

  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 20000 && raw < 80000) {
    const excelEpoch = new Date(Date.UTC(1899, 11, 30));
    const dt = new Date(excelEpoch.getTime() + raw * 86400000);
    if (!Number.isNaN(dt.getTime())) {
      return dt.toISOString().split('T')[0];
    }
  }

  const str = String(raw).trim();
  if (!str) return fallback;
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;

  // Handle DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/.exec(str);
  if (dmyMatch) {
    const day = dmyMatch[1].padStart(2, '0');
    const month = dmyMatch[2].padStart(2, '0');
    const yearRaw = dmyMatch[3];
    const year = yearRaw.length === 2 ? `20${yearRaw}` : yearRaw;
    if (Number(month) >= 1 && Number(month) <= 12 && Number(day) >= 1 && Number(day) <= 31) {
      return `${year}-${month}-${day}`;
    }
  }

  // Handle DD-MMM-YY or DD-MMM-YYYY
  const dMonY = /^(\d{1,2})[-\s]([A-Za-z]{3})[-\s](\d{2,4})$/.exec(str);
  if (dMonY) {
    const months: Record<string, string> = {
      jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
      jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12',
    };
    const m = months[dMonY[2].toLowerCase()];
    if (m) {
      const day = dMonY[1].padStart(2, '0');
      const y = dMonY[3].length === 2 ? `20${dMonY[3]}` : dMonY[3];
      return `${y}-${m}-${day}`;
    }
  }

  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().split('T')[0];
  }

  return fallback;
}

function parseAmountNumber(raw: unknown): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? Math.round(raw * 100) / 100 : 0;
  }
  const s = String(raw ?? '').trim();
  if (!s) return 0;
  const isParenNegative = s.startsWith('(') && s.endsWith(')');
  const cleaned = s.replace(/,/g, '').replace(/[^\d.-]/g, '');
  const val = Number(cleaned);
  if (!Number.isFinite(val)) return 0;
  const signed = isParenNegative ? -Math.abs(val) : val;
  return Math.round(signed * 100) / 100;
}

export function checkBankPaymentDuplicate(
  candidate: Pick<StagedBankPayment, 'date' | 'amount' | 'reference' | 'description'>,
  existingTransactions: Transaction[]
): boolean {
  const bankTxs = existingTransactions.filter(
    (t) => t && t.status === 'posted' && t.register === 'bank_payment'
  );
  const candRef = candidate.reference.trim().toLowerCase();
  const candDesc = candidate.description.trim().toLowerCase();

  return bankTxs.some((existing) => {
    const amtDiff = Math.abs((Number(existing.amount) || 0) - candidate.amount);
    if (amtDiff >= 0.01) return false;
    if (candRef && existing.referenceId && existing.referenceId.trim().toLowerCase() === candRef) {
      return true;
    }
    return (
      existing.date === candidate.date &&
      (existing.description || '').trim().toLowerCase() === candDesc
    );
  });
}

export function markStagedDuplicates(
  stagedRows: StagedBankPayment[],
  existingTransactions: Transaction[]
): StagedBankPayment[] {
  const seenInBatch = new Set<string>();
  return stagedRows.map((row) => {
    const matchesExisting = checkBankPaymentDuplicate(row, existingTransactions);
    const refKey = row.reference.trim().toLowerCase();
    const descKey = row.description.trim().toLowerCase();
    const amtKey = (Number(row.amount) || 0).toFixed(2);
    const sigKey = `${row.date}|${amtKey}|${descKey}`;
    const refSig = refKey ? `ref|${refKey}|${amtKey}` : '';

    const matchesBatch = seenInBatch.has(sigKey) || (refSig ? seenInBatch.has(refSig) : false);
    seenInBatch.add(sigKey);
    if (refSig) seenInBatch.add(refSig);

    const isDup = matchesExisting || matchesBatch;
    return {
      ...row,
      isDuplicate: isDup,
      selected: isDup ? false : row.selected,
    };
  });
}

export function stageImageExtractedRows(
  rows: BankImageRowInput[],
  bankAccount: string,
  existingTransactions: Transaction[]
): StagedBankPayment[] {
  const ts = Date.now();
  const mapped = rows
    .filter((r) => Number(r.amount) > 0)
    .map((r, idx) => {
      const amount = Math.round(Number(r.amount) * 100) / 100;
      const vatAmount = Math.min(amount, Math.max(0, Math.round((Number(r.vatAmount) || 0) * 100) / 100));
      const payee = (r.payee || '').trim();
      const description = (r.description || payee || 'Bank Payment').trim();
      const category = (r.category || '').trim() || inferBankPaymentCategory(`${payee} ${description}`);
      const reference = (r.reference || '').trim();
      const date = parseFlexibleDate(r.date);

      const staged: StagedBankPayment = {
        tempId: `img_bp_${ts}_${idx}`,
        selected: true,
        date,
        bankAccount: bankAccount || 'Company Bank Account',
        paymentMethod: (r.paymentMethod || 'Bank Transfer').trim(),
        payee,
        reference,
        category,
        description,
        vatAmount,
        amount,
        sourceKind: 'image',
        confidenceNote: r.confidenceNote,
      };
      return staged;
    });

  return markStagedDuplicates(mapped, existingTransactions);
}

export async function parseBankExcelFile(
  file: File,
  defaultBankAccount: string,
  existingTransactions: Transaction[]
): Promise<{ rows: StagedBankPayment[]; sheetNames: string[]; skippedCreditCount: number }> {
  const data = await file.arrayBuffer();
  const workbook = XLSX.read(data, { type: 'array' });
  const sheetNames = workbook.SheetNames;
  const stagedRows: StagedBankPayment[] = [];
  let skippedCreditCount = 0;
  const ts = Date.now();

  for (const sheetName of sheetNames) {
    const ws = workbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
    if (!rows || rows.length === 0) continue;

    let headerIdx = -1;
    const col: Record<string, number> = {};

    for (let i = 0; i < Math.min(rows.length, 20); i++) {
      const r = rows[i];
      if (!Array.isArray(r)) continue;
      const lowerCells = r.map((c) => String(c || '').toLowerCase().trim());
      const matchesHeader = lowerCells.some(
        (c) =>
          c.includes('date') ||
          c.includes('debit') ||
          c.includes('withdrawal') ||
          c.includes('payment') ||
          c.includes('narration') ||
          c.includes('particular') ||
          c.includes('description') ||
          c.includes('amount')
      );
      if (matchesHeader) {
        headerIdx = i;
        lowerCells.forEach((h, idx) => {
          if (!h) return;
          if (col.date === undefined && (h.includes('date') || h.includes('value dt'))) col.date = idx;
          if (col.description === undefined && (h.includes('desc') || h.includes('narration') || h.includes('particular') || h.includes('detail') || h.includes('remark') || h.includes('memo'))) col.description = idx;
          if (col.payee === undefined && (h.includes('payee') || h.includes('beneficiar') || h.includes('vendor') || h.includes('supplier') || h.includes('party') || h.includes('paid to'))) col.payee = idx;
          if (col.reference === undefined && (h.includes('ref') || h.includes('utr') || h.includes('cheque') || h.includes('chq') || h.includes('tran id') || h.includes('voucher'))) col.reference = idx;
          if (col.category === undefined && (h.includes('category') || h.includes('account head') || h.includes('head') || h.includes('expense type'))) col.category = idx;
          if (col.bank === undefined && (h.includes('bank') || h.includes('mode') || h.includes('method'))) col.bank = idx;
          if (col.vat === undefined && h.includes('vat')) col.vat = idx;
          if (col.debit === undefined && (h.includes('debit') || h.includes('withdrawal') || h.includes('paid') || h.includes('outflow') || h === 'dr')) col.debit = idx;
          if (col.credit === undefined && (h.includes('credit') || h.includes('deposit') || h.includes('receipt') || h === 'cr')) col.credit = idx;
          if (col.drcr === undefined && (h === 'dr/cr' || h === 'type' || h === 'd/c')) col.drcr = idx;
          if (col.amount === undefined && (h === 'amount' || h.includes('amount (aed') || h.includes('aed') || h.includes('value'))) col.amount = idx;
        });
        break;
      }
    }

    if (headerIdx === -1) continue;

    for (let rIdx = headerIdx + 1; rIdx < rows.length; rIdx++) {
      const row = rows[rIdx];
      if (!Array.isArray(row)) continue;

      const joinedLower = row.map((c) => String(c || '').toLowerCase()).join(' ');
      if (
        joinedLower.includes('opening balance') ||
        joinedLower.includes('closing balance') ||
        joinedLower.startsWith('total') ||
        /\btotal\b/.test(joinedLower.trim().slice(0, 12))
      ) {
        continue;
      }

      const rawDate = col.date !== undefined ? row[col.date] : row[0];
      const rawDesc = col.description !== undefined ? String(row[col.description] || '').trim() : '';
      const rawPayee = col.payee !== undefined ? String(row[col.payee] || '').trim() : '';
      const rawRef = col.reference !== undefined ? String(row[col.reference] || '').trim() : '';
      const rawCat = col.category !== undefined ? String(row[col.category] || '').trim() : '';
      const rawBank = col.bank !== undefined ? String(row[col.bank] || '').trim() : '';
      const rawVat = col.vat !== undefined ? Math.max(0, parseAmountNumber(row[col.vat])) : 0;

      let paymentAmount = 0;

      if (col.debit !== undefined) {
        const debitVal = Math.abs(parseAmountNumber(row[col.debit]));
        const creditVal = col.credit !== undefined ? Math.abs(parseAmountNumber(row[col.credit])) : 0;
        if (debitVal > 0) {
          paymentAmount = debitVal;
        } else if (creditVal > 0) {
          skippedCreditCount += 1;
          continue;
        }
      } else if (col.amount !== undefined) {
        const rawAmt = parseAmountNumber(row[col.amount]);
        const drcr = col.drcr !== undefined ? String(row[col.drcr] || '').toLowerCase().trim() : '';
        if (drcr && (drcr === 'cr' || drcr.includes('credit') || drcr.includes('deposit'))) {
          skippedCreditCount += 1;
          continue;
        }
        if (drcr && (drcr === 'dr' || drcr.includes('debit') || drcr.includes('withdraw'))) {
          paymentAmount = Math.abs(rawAmt);
        } else if (rawAmt < 0) {
          paymentAmount = Math.abs(rawAmt);
        } else if (rawAmt > 0 && col.credit === undefined) {
          // Single positive Amount sheet (dedicated Bank Payments export/sheet)
          paymentAmount = rawAmt;
        }
      }

      if (paymentAmount <= 0) continue;
      if (!rawDesc && !rawPayee && !rawRef) continue;

      const date = parseFlexibleDate(rawDate);
      const description = rawDesc || rawPayee || `Bank Payment (${rawRef || sheetName})`;
      const category = rawCat || inferBankPaymentCategory(`${rawPayee} ${description}`);

      const staged: StagedBankPayment = {
        tempId: `xls_bp_${ts}_${stagedRows.length}`,
        selected: true,
        date,
        bankAccount: rawBank || defaultBankAccount || 'Company Bank Account',
        paymentMethod: rawBank || 'Bank Transfer',
        payee: rawPayee,
        reference: rawRef,
        category,
        description,
        vatAmount: Math.min(paymentAmount, rawVat),
        amount: paymentAmount,
        sourceKind: 'excel',
      };
      stagedRows.push(staged);
    }
  }

  return {
    rows: markStagedDuplicates(stagedRows, existingTransactions),
    sheetNames,
    skippedCreditCount,
  };
}
