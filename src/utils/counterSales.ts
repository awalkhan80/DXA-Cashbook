import { CounterKey, CounterSaleRecord } from '../types/accounting';

export interface CounterDefinition {
  key: CounterKey;
  label: string;
  /** Default staff commission percentage */
  defaultStaffCommissionRate: number;
  /** 'none' = disabled (Supermarket), 'fixed' = 50% default (customizable), 'custom' = 0% default (customizable) */
  staffCommissionMode: 'none' | 'fixed' | 'custom';
}

export type StaffCommissionInputMode = 'none' | 'percent' | 'amount';

export const COUNTER_DEFINITIONS: CounterDefinition[] = [
  { key: 'supermarket', label: 'Supermarket', defaultStaffCommissionRate: 0, staffCommissionMode: 'none' },
  { key: 'photo', label: 'Photo', defaultStaffCommissionRate: 0, staffCommissionMode: 'custom' },
  { key: 'cafe', label: 'Cafe', defaultStaffCommissionRate: 0, staffCommissionMode: 'custom' },
  { key: 'juice', label: 'Juice', defaultStaffCommissionRate: 50, staffCommissionMode: 'fixed' },
  { key: 'popCorn', label: 'Pop Corn', defaultStaffCommissionRate: 50, staffCommissionMode: 'fixed' },
  { key: 'iceCream', label: 'Ice Cream', defaultStaffCommissionRate: 50, staffCommissionMode: 'fixed' },
  { key: 'necklace', label: 'Necklace', defaultStaffCommissionRate: 50, staffCommissionMode: 'fixed' },
  { key: 'sandArt', label: 'Sand Art', defaultStaffCommissionRate: 50, staffCommissionMode: 'fixed' },
];

export const DEFAULT_STAFF_COMMISSION_RATE = 0;

/**
 * Card swipe (MDR) charge rate %.
 * TODO(user-confirm): the actual MDR rate is not recorded anywhere in the
 * code or data, so the default is 0 (no deduction) until the real rate is
 * confirmed and entered per entry. Do not treat 0 as the real rate: with a
 * rate set, the charge is DEDUCTED from net sales (never added).
 */
export const DEFAULT_CARD_CHARGE_RATE = 0;

export function getEffectiveCardChargeRate(requestedRate?: number): number {
  if (requestedRate === undefined || !Number.isFinite(requestedRate)) {
    return DEFAULT_CARD_CHARGE_RATE;
  }
  return Math.min(100, Math.max(0, round2(requestedRate)));
}

export function computeCardCharge(cardSale: number, rate?: number): number {
  return round2((Math.max(0, round2(cardSale)) * getEffectiveCardChargeRate(rate)) / 100);
}

export const STAFF_COMMISSION_PERCENT_PRESETS = [0, 5, 10, 15, 20, 25, 50] as const;

export function getCounterDefinition(key?: CounterKey): CounterDefinition {
  return (
    COUNTER_DEFINITIONS.find((c) => c.key === key) || COUNTER_DEFINITIONS[0]
  );
}

export function getCounterLabel(key?: CounterKey): string {
  if (!key) return 'All Counters';
  return COUNTER_DEFINITIONS.find((c) => c.key === key)?.label || key;
}

export function isSupermarketCounter(key?: CounterKey): boolean {
  return key === 'supermarket';
}

export function hasStaffCommission(key?: CounterKey): boolean {
  return getCounterDefinition(key).staffCommissionMode !== 'none';
}

export function isFixedStaffCommission(key?: CounterKey): boolean {
  return getCounterDefinition(key).staffCommissionMode === 'fixed';
}

export function deductGuideBeforeStaffCommission(key?: CounterKey): boolean {
  return key === 'sandArt' || key === 'necklace' || key === 'juice';
}

export function getEffectiveStaffCommissionRate(
  counter: CounterKey,
  requestedRate?: number
): number {
  const def = getCounterDefinition(counter);
  if (def.staffCommissionMode === 'none') return 0;
  if (requestedRate === undefined || !Number.isFinite(requestedRate)) {
    return def.defaultStaffCommissionRate;
  }
  return Math.min(100, Math.max(0, round2(requestedRate)));
}

export function round2(n: number): number {
  const num = Number(n);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

/**
 * Computes totals for a single counter entry.
 * Rules:
 * - Supermarket:
 *   - Total Sale = Cash Sale + Card Sale (no Staff Commission; 5% removed from Supermarket)
 *   - Cash + Petty Cash = Cash Sale + Petty Cash (TC -> SM)
 *   - Cash Balance in Hand = (Cash Sale + Petty Cash) - Entry Fee - Guide Commission - Emergency Fund
 *   - Carries forward chronologically across Supermarket entries
 * - Photo: 5% Staff Commission (editable).
 * - Cafe: NO Staff Commission (0%).
 * - Juice, Pop Corn, Necklace, Sand Art, Ice Cream: FIXED 50% Staff Commission.
 * - Entry Fee & Ticket Counter -> Supermarket Petty Cash: ONLY Supermarket.
 */
export function computeSingleCounterEntry(input: {
  counter: CounterKey;
  cashSale: number;
  cardSale: number;
  entryFee?: number;
  dailyWages?: number;
  guideCommission: number;
  staffCommissionMode?: StaffCommissionInputMode;
  staffCommissionRate?: number;
  staffCommissionAmount?: number;
  emergencyFund: number;
  pettyCashTicketToSupermarket?: number;
  cardChargeRate?: number;
}): {
  counter: CounterKey;
  cashSale: number;
  cardSale: number;
  cardChargeRate: number;
  cardCharge: number;
  entryFee: number;
  dailyWages: number;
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
  staffCommissionRate: number;
  staffCommission: number;
  emergencyFund: number;
  pettyCashTicketToSupermarket: number;
  netCounterSales: number;
  cashHandoverTotal: number;
} {
  const counter = input.counter;
  const allowEntryFee = isSupermarketCounter(counter);
  const cashSale = Math.max(0, round2(input.cashSale));
  const cardSale = Math.max(0, round2(input.cardSale));
  const entryFee = allowEntryFee ? Math.max(0, round2(input.entryFee || 0)) : 0;
  const dailyWages = allowEntryFee ? Math.max(0, round2(input.dailyWages || 0)) : 0;
  const guideCommission = Math.max(0, round2(input.guideCommission));
  const emergencyFund = Math.max(0, round2(input.emergencyFund));
  const pettyCashTicketToSupermarket = allowEntryFee
    ? Math.max(0, round2(input.pettyCashTicketToSupermarket || 0))
    : 0;

  // Sales Total = Cash Sale + Card Sale
  const grossTotal = round2(cashSale + cardSale);

  // Card swipe (MDR) charge: deducted from net sales, never added.
  // It is not a cash deduction (card money is not cash in hand), so the
  // cash handover below is unchanged; netCounterSales carries the charge.
  const cardChargeRate = getEffectiveCardChargeRate(input.cardChargeRate);
  const cardCharge = computeCardCharge(cardSale, cardChargeRate);

  let staffCommissionRate = 0;
  let staffCommission = 0;

  if (!allowEntryFee) {
    const reqAmount = Math.max(0, round2(input.staffCommissionAmount || 0));
    const hasExplicitRate =
      input.staffCommissionRate !== undefined && Number.isFinite(input.staffCommissionRate);
    const effectiveRate = getEffectiveStaffCommissionRate(counter, input.staffCommissionRate);

    let resolvedMode: StaffCommissionInputMode;
    if (input.staffCommissionMode) {
      resolvedMode = input.staffCommissionMode;
    } else if ((!hasExplicitRate || effectiveRate <= 0) && reqAmount > 0) {
      resolvedMode = 'amount';
    } else if (effectiveRate > 0) {
      resolvedMode = 'percent';
    } else {
      resolvedMode = 'none';
    }

    if (resolvedMode === 'amount') {
      staffCommissionRate = 0;
      staffCommission = reqAmount;
    } else if (resolvedMode === 'percent') {
      staffCommissionRate = effectiveRate;
      const commissionBase = deductGuideBeforeStaffCommission(counter)
        ? Math.max(0, round2(grossTotal - guideCommission))
        : grossTotal;
      staffCommission = round2((commissionBase * staffCommissionRate) / 100);
    }
  }

  // Supermarket Cash Balance in Hand = (Cash Sale + Petty Cash) - Entry Fee - Guide Commission - Daily Wages - Emergency Fund
  // Other counters: Cash Sale - Guide Commission - Staff Commission - Emergency Fund
  const cashHandoverTotal = allowEntryFee
    ? round2(
        cashSale +
          pettyCashTicketToSupermarket -
          entryFee -
          guideCommission -
          dailyWages -
          emergencyFund
      )
    : round2(cashSale - guideCommission - staffCommission - emergencyFund);
  const netCounterSales = allowEntryFee
    ? round2(grossTotal - cardCharge - entryFee - guideCommission - dailyWages - emergencyFund)
    : round2(grossTotal - cardCharge - guideCommission - staffCommission - emergencyFund);

  return {
    counter,
    cashSale,
    cardSale,
    cardChargeRate,
    cardCharge,
    entryFee,
    dailyWages,
    supermarket: counter === 'supermarket' ? grossTotal : 0,
    photo: counter === 'photo' ? grossTotal : 0,
    cafe: counter === 'cafe' ? grossTotal : 0,
    juice: counter === 'juice' ? grossTotal : 0,
    popCorn: counter === 'popCorn' ? grossTotal : 0,
    iceCream: counter === 'iceCream' ? grossTotal : 0,
    necklace: counter === 'necklace' ? grossTotal : 0,
    sandArt: counter === 'sandArt' ? grossTotal : 0,
    grossTotal,
    guideCommission,
    staffCommissionRate,
    staffCommission,
    emergencyFund,
    pettyCashTicketToSupermarket,
    netCounterSales,
    cashHandoverTotal,
  };
}

export interface SupermarketCarryForwardEntry {
  previousCarryForward: number;
  cashPlusPettyCash: number;
  totalDeductions: number;
  dayCashBalanceInHand: number;
  closingCarryForward: number;
}

/**
 * Computes running chronological Carry Forward Cash Balance for all Supermarket entries.
 */
export function computeSupermarketCarryForwardMap(
  records: CounterSaleRecord[]
): Map<string, SupermarketCarryForwardEntry> {
  const smRecords = records
    .filter((r) => getRecordCounterKey(r) === 'supermarket')
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) || a.id.localeCompare(b.id));

  const map = new Map<string, SupermarketCarryForwardEntry>();
  let running = 0;

  for (const r of smRecords) {
    const cashPlusPettyCash = round2(
      (Number(r.cashSale) || 0) + (Number(r.pettyCashTicketToSupermarket) || 0)
    );
    const totalDeductions = round2(
      (Number(r.entryFee) || 0) +
        (Number(r.guideCommission) || 0) +
        (Number(r.dailyWages) || 0) +
        (Number(r.emergencyFund) || 0)
    );
    const dayCashBalanceInHand = round2(cashPlusPettyCash - totalDeductions);
    const hasManualOpening =
      typeof r.openingCarryForward === 'number' && Number.isFinite(r.openingCarryForward);
    const previousCarryForward = hasManualOpening
      ? round2(r.openingCarryForward!)
      : round2(running);
    const closingCarryForward = round2(previousCarryForward + dayCashBalanceInHand);
    running = closingCarryForward;

    map.set(r.id, {
      previousCarryForward,
      cashPlusPettyCash,
      totalDeductions,
      dayCashBalanceInHand,
      closingCarryForward,
    });
  }

  return map;
}

export function computeCounterSaleTotals(input: {
  supermarket: number;
  photo: number;
  cafe: number;
  juice: number;
  popCorn: number;
  iceCream: number;
  necklace?: number;
  sandArt?: number;
  guideCommission: number;
  staffCommissionRate?: number;
  staffCommissionAmount?: number;
  emergencyFund: number;
  pettyCashTicketToSupermarket: number;
  cardSale?: number;
  cardChargeRate?: number;
}): {
  cardSale: number;
  cardChargeRate: number;
  cardCharge: number;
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
  staffCommissionRate: number;
  staffCommission: number;
  emergencyFund: number;
  pettyCashTicketToSupermarket: number;
  netCounterSales: number;
  cashHandoverTotal: number;
} {
  const supermarket = Math.max(0, round2(input.supermarket));
  const photo = Math.max(0, round2(input.photo));
  const cafe = Math.max(0, round2(input.cafe));
  const juice = Math.max(0, round2(input.juice));
  const popCorn = Math.max(0, round2(input.popCorn));
  const iceCream = Math.max(0, round2(input.iceCream));
  const necklace = Math.max(0, round2(input.necklace || 0));
  const sandArt = Math.max(0, round2(input.sandArt || 0));
  const guideCommission = Math.max(0, round2(input.guideCommission));
  const emergencyFund = Math.max(0, round2(input.emergencyFund));
  const pettyCashTicketToSupermarket = Math.max(0, round2(input.pettyCashTicketToSupermarket));

  const staffCommissionRate =
    input.staffCommissionRate === undefined || !Number.isFinite(input.staffCommissionRate)
      ? DEFAULT_STAFF_COMMISSION_RATE
      : Math.min(100, Math.max(0, round2(input.staffCommissionRate)));

  const grossTotal = round2(
    supermarket + photo + cafe + juice + popCorn + iceCream + necklace + sandArt
  );
  const customAmt = Math.max(0, round2(input.staffCommissionAmount || 0));
  const staffCommission =
    staffCommissionRate > 0 ? round2((grossTotal * staffCommissionRate) / 100) : customAmt;
  const cardSale = Math.max(0, round2(input.cardSale || 0));
  const cardChargeRate = getEffectiveCardChargeRate(input.cardChargeRate);
  const cardCharge = computeCardCharge(cardSale, cardChargeRate);
  const netCounterSales = round2(
    grossTotal - cardCharge - guideCommission - staffCommission - emergencyFund
  );
  // Swipe charge is not cash, so it does not reduce cash handover.
  const cashHandoverTotal = round2(netCounterSales + cardCharge + pettyCashTicketToSupermarket);

  return {
    cardSale,
    cardChargeRate,
    cardCharge,
    supermarket,
    photo,
    cafe,
    juice,
    popCorn,
    iceCream,
    necklace,
    sandArt,
    grossTotal,
    guideCommission,
    staffCommissionRate,
    staffCommission,
    emergencyFund,
    pettyCashTicketToSupermarket,
    netCounterSales,
    cashHandoverTotal,
  };
}

export function getRecordCounterKey(rec: CounterSaleRecord): CounterKey | undefined {
  if (rec.counter) return rec.counter;
  const nonZero = COUNTER_DEFINITIONS.filter((c) => (Number(rec[c.key]) || 0) > 0);
  if (nonZero.length === 1) return nonZero[0].key;
  return undefined;
}

export function findDuplicateCounterSaleRecord(
  records: CounterSaleRecord[],
  date: string,
  counter: CounterKey,
  excludeId?: string | null
): CounterSaleRecord | undefined {
  const normDate = String(date || '').trim();
  if (!normDate) return undefined;
  return records.find((rec) => {
    if (excludeId && rec.id === excludeId) return false;
    if (String(rec.date || '').trim() !== normDate) return false;
    const recCounter = getRecordCounterKey(rec);
    if (recCounter) return recCounter === counter;
    return (Number(rec[counter]) || 0) > 0;
  });
}

export type CounterSaleFilterMode =
  | 'all'
  | 'with_commission'
  | 'with_entry_fee'
  | 'with_emergency'
  | 'with_petty_cash';

export interface CounterSaleFilters {
  dateFrom?: string;
  dateTo?: string;
  month?: string; // YYYY-MM
  selectedCounter?: 'all' | CounterKey;
  selectedCounters?: CounterKey[];
  mode?: CounterSaleFilterMode;
  search?: string;
  sortOrder?: 'asc' | 'desc';
}

export function filterCounterSales(
  records: CounterSaleRecord[],
  filters: CounterSaleFilters
): CounterSaleRecord[] {
  const from = (filters.dateFrom || '').trim();
  const to = (filters.dateTo || '').trim();
  const month = (filters.month || '').trim();
  const counter = filters.selectedCounter || 'all';
  const countersList =
    filters.selectedCounters && filters.selectedCounters.length > 0
      ? filters.selectedCounters
      : null;
  const mode = filters.mode || 'all';
  const q = (filters.search || '').trim().toLowerCase();
  const sortOrder = filters.sortOrder || 'desc';

  const filtered = records.filter((rec) => {
    if (month && !String(rec.date || '').startsWith(month)) return false;
    if (from && String(rec.date || '') < from) return false;
    if (to && String(rec.date || '') > to) return false;
    if (countersList) {
      const recKey = getRecordCounterKey(rec);
      if (recKey) {
        if (!countersList.includes(recKey)) return false;
      } else if (!countersList.some((k) => (Number(rec[k]) || 0) > 0)) {
        return false;
      }
    } else if (counter !== 'all') {
      if (rec.counter) {
        if (rec.counter !== counter) return false;
      } else if ((Number(rec[counter]) || 0) <= 0) {
        return false;
      }
    }
    if (mode === 'with_commission' && rec.guideCommission <= 0 && rec.staffCommission <= 0) {
      return false;
    }
    if (mode === 'with_entry_fee' && (Number(rec.entryFee) || 0) <= 0) {
      return false;
    }
    if (mode === 'with_emergency' && rec.emergencyFund <= 0) return false;
    if (mode === 'with_petty_cash' && rec.pettyCashTicketToSupermarket <= 0) return false;
    if (q) {
      const recKey = getRecordCounterKey(rec);
      const counterName = getCounterLabel(recKey);
      const hay = `${rec.date} ${recKey || ''} ${counterName} ${rec.notes || ''} ${round2(
        rec.grossTotal
      )} ${round2(rec.netCounterSales)}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    const cmp = String(a.date || '').localeCompare(String(b.date || ''));
    if (cmp !== 0) return sortOrder === 'asc' ? cmp : -cmp;
    return sortOrder === 'asc' ? a.id.localeCompare(b.id) : b.id.localeCompare(a.id);
  });

  return filtered;
}

export function getRecordTotalDeductions(rec: CounterSaleRecord): number {
  const isSm = isSupermarketCounter(getRecordCounterKey(rec));
  return round2(
    (Number(rec.cardCharge) || 0) +
      (isSm ? Number(rec.entryFee) || 0 : 0) +
      (Number(rec.guideCommission) || 0) +
      (isSm ? Number(rec.dailyWages) || 0 : 0) +
      (Number(rec.staffCommission) || 0) +
      (Number(rec.emergencyFund) || 0)
  );
}

export function summarizeCounterSales(records: CounterSaleRecord[]) {
  const totals = {
    cashSale: 0,
    cardSale: 0,
    cardCharge: 0,
    entryFee: 0,
    dailyWages: 0,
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
    staffCommission: 0,
    emergencyFund: 0,
    pettyCashTicketToSupermarket: 0,
    totalDeductions: 0,
    netCounterSales: 0,
    cashHandoverTotal: 0,
    recordCount: records.length,
  };

  for (const r of records) {
    totals.cashSale += Number(r.cashSale) || 0;
    totals.cardSale += Number(r.cardSale) || 0;
    totals.cardCharge += Number(r.cardCharge) || 0;
    totals.entryFee += Number(r.entryFee) || 0;
    totals.dailyWages += Number(r.dailyWages) || 0;
    totals.supermarket += Number(r.supermarket) || 0;
    totals.photo += Number(r.photo) || 0;
    totals.cafe += Number(r.cafe) || 0;
    totals.juice += Number(r.juice) || 0;
    totals.popCorn += Number(r.popCorn) || 0;
    totals.iceCream += Number(r.iceCream) || 0;
    totals.necklace += Number(r.necklace) || 0;
    totals.sandArt += Number(r.sandArt) || 0;
    totals.grossTotal += Number(r.grossTotal) || 0;
    totals.guideCommission += Number(r.guideCommission) || 0;
    totals.staffCommission += Number(r.staffCommission) || 0;
    totals.emergencyFund += Number(r.emergencyFund) || 0;
    totals.pettyCashTicketToSupermarket += Number(r.pettyCashTicketToSupermarket) || 0;
    totals.totalDeductions += getRecordTotalDeductions(r);
    totals.netCounterSales += Number(r.netCounterSales) || 0;
    totals.cashHandoverTotal += Number(r.cashHandoverTotal) || 0;
  }

  return {
    cashSale: round2(totals.cashSale),
    cardSale: round2(totals.cardSale),
    cardCharge: round2(totals.cardCharge),
    entryFee: round2(totals.entryFee),
    dailyWages: round2(totals.dailyWages),
    supermarket: round2(totals.supermarket),
    photo: round2(totals.photo),
    cafe: round2(totals.cafe),
    juice: round2(totals.juice),
    popCorn: round2(totals.popCorn),
    iceCream: round2(totals.iceCream),
    necklace: round2(totals.necklace),
    sandArt: round2(totals.sandArt),
    grossTotal: round2(totals.grossTotal),
    guideCommission: round2(totals.guideCommission),
    staffCommission: round2(totals.staffCommission),
    emergencyFund: round2(totals.emergencyFund),
    pettyCashTicketToSupermarket: round2(totals.pettyCashTicketToSupermarket),
    totalDeductions: round2(totals.totalDeductions),
    netCounterSales: round2(totals.netCounterSales),
    cashHandoverTotal: round2(totals.cashHandoverTotal),
    recordCount: totals.recordCount,
  };
}

function escapeCsvCell(val: string | number): string {
  const s = String(val ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildCounterSalesCsv(records: CounterSaleRecord[]): string {
  const headers = [
    'Date',
    'Counter',
    'Cash Sale',
    'Card Sale',
    'Total Sale',
    'Less: Card Swipe Charge',
    'Petty Cash (Ticket Counter to Supermarket)',
    'Less: Entry Fee (Supermarket Only)',
    'Less: Commission To Guide',
    'Less: Daily Wages (SM)',
    'Staff Comm %',
    'Less: Staff Sales Commission',
    'Less: Emergency Funds Saving',
    'Total Deductions',
    'Net Sale',
    'Notes',
  ];

  const rows = records.map((r) => {
    const isSm = isSupermarketCounter(getRecordCounterKey(r));
    const totalDed = getRecordTotalDeductions(r);
    return [
      r.date,
      getCounterLabel(getRecordCounterKey(r)),
      round2(r.cashSale ?? 0).toFixed(2),
      round2(r.cardSale ?? 0).toFixed(2),
      round2(r.grossTotal).toFixed(2),
      round2(r.cardCharge ?? 0).toFixed(2),
      round2(r.pettyCashTicketToSupermarket).toFixed(2),
      isSm ? round2(r.entryFee ?? 0).toFixed(2) : '0.00',
      round2(r.guideCommission).toFixed(2),
      isSm ? round2(r.dailyWages ?? 0).toFixed(2) : '0.00',
      `${round2(r.staffCommissionRate)}%`,
      round2(r.staffCommission).toFixed(2),
      round2(r.emergencyFund).toFixed(2),
      totalDed.toFixed(2),
      round2(r.netCounterSales).toFixed(2),
      r.notes || '',
    ];
  });

  const summary = summarizeCounterSales(records);
  rows.push([
    'TOTAL',
    `${summary.recordCount} record(s)`,
    summary.cashSale.toFixed(2),
    summary.cardSale.toFixed(2),
    summary.grossTotal.toFixed(2),
    summary.cardCharge.toFixed(2),
    summary.pettyCashTicketToSupermarket.toFixed(2),
    summary.entryFee.toFixed(2),
    summary.guideCommission.toFixed(2),
    summary.dailyWages.toFixed(2),
    '',
    summary.staffCommission.toFixed(2),
    summary.emergencyFund.toFixed(2),
    summary.totalDeductions.toFixed(2),
    summary.netCounterSales.toFixed(2),
    '',
  ]);

  return [headers.map(escapeCsvCell).join(','), ...rows.map((r) => r.map(escapeCsvCell).join(','))].join(
    '\n'
  );
}

export function buildCounterSalesSummaryCsv(records: CounterSaleRecord[]): string {
  const headers = [
    'Counter',
    'Entries',
    'Cash Sale',
    'Card Sale',
    'Total Sale',
    'Less: Card Swipe Charge',
    'Petty Cash (TC to SM)',
    'Less: Entry Fee (SM)',
    'Less: Guide Commission',
    'Less: Daily Wages (SM)',
    'Less: Staff Commission',
    'Less: Emergency Fund',
    'Total Deductions',
    'Net Sale',
  ];

  const rows: (string | number)[][] = [];
  for (const def of COUNTER_DEFINITIONS) {
    const matched = records.filter((r) => {
      const k = getRecordCounterKey(r);
      if (k) return k === def.key;
      return (Number(r[def.key]) || 0) > 0;
    });
    const s = summarizeCounterSales(matched);
    const isSm = isSupermarketCounter(def.key);
    rows.push([
      def.label,
      s.recordCount,
      s.cashSale.toFixed(2),
      s.cardSale.toFixed(2),
      s.grossTotal.toFixed(2),
      s.cardCharge.toFixed(2),
      isSm ? s.pettyCashTicketToSupermarket.toFixed(2) : '0.00',
      isSm ? s.entryFee.toFixed(2) : '0.00',
      s.guideCommission.toFixed(2),
      isSm ? s.dailyWages.toFixed(2) : '0.00',
      s.staffCommission.toFixed(2),
      s.emergencyFund.toFixed(2),
      s.totalDeductions.toFixed(2),
      s.netCounterSales.toFixed(2),
    ]);
  }

  const grand = summarizeCounterSales(records);
  rows.push([
    'GRAND TOTAL',
    grand.recordCount,
    grand.cashSale.toFixed(2),
    grand.cardSale.toFixed(2),
    grand.grossTotal.toFixed(2),
    grand.cardCharge.toFixed(2),
    grand.pettyCashTicketToSupermarket.toFixed(2),
    grand.entryFee.toFixed(2),
    grand.guideCommission.toFixed(2),
    grand.dailyWages.toFixed(2),
    grand.staffCommission.toFixed(2),
    grand.emergencyFund.toFixed(2),
    grand.totalDeductions.toFixed(2),
    grand.netCounterSales.toFixed(2),
  ]);

  return [headers.map(escapeCsvCell).join(','), ...rows.map((r) => r.map(escapeCsvCell).join(','))].join(
    '\n'
  );
}

