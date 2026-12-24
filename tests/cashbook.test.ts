import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, test } from 'node:test';
import { createCashbookApp } from '../server/app';
import { DIRTY_DOZEN_CASES } from '../firestore.rules.test';
import { INITIAL_TRANSACTIONS } from '../src/data/initialTransactions';
import {
  DEFAULT_STAFF_LIST,
  PAYROLL_PAYMENT_SOURCES,
  getPayrollPaymentSourceKey,
  isPayrollTransaction,
  mergeStaffDirectory,
} from '../src/data/defaultStaff';
import {
  BASE_CHART_OF_ACCOUNTS,
  STAFF_EXPENSE_ADVANCE_CATEGORY,
  getExpenseSubCategoryOptions,
  getMergedCategoryOptions,
  getVisiblePartyLabel,
  getVisibleStaffName,
  isExpenseAdvanceCategory,
  isSalaryOrAdvanceCategory,
  mergeChartOfAccounts,
  shouldShowEmployeeName,
} from '../src/data/defaultAccounts';
import {
  TRACK_ONLY_ADVANCE_SOURCE,
  buildAdvanceReturnPayload,
  buildBillAgainstAdvancePayload,
  buildGiveAdvancePayload,
  buildStaffExpenseAdvanceRecord,
  computeStaffAdvanceLedger,
  isTrackOnlyAdvanceTx,
} from '../src/utils/staffExpenseAdvances';
import {
  COUNTER_DEFINITIONS,
  buildCounterSalesCsv,
  buildCounterSalesSummaryCsv,
  computeCounterSaleTotals,
  computeSingleCounterEntry,
  computeSupermarketCarryForwardMap,
  filterCounterSales,
  hasStaffCommission,
  summarizeCounterSales,
} from '../src/utils/counterSales';
import {
  buildCounterWiseBreakdown,
  createCounterSalesExcelWorkbook,
} from '../src/utils/counterSalesExcelExport';
import {
  calculateBalances,
  filterAndSummarizeCashFlow,
  findDuplicateMatches,
  findExistingDuplicateIds,
  matchesAmountQuery,
} from '../src/utils/accountingEngine';
import {
  buildTransactionsCsv,
  classifyReportFlow,
  computeComprehensiveReport,
  computeDataQualityExceptions,
  computePayrollAndAdvanceReport,
  computeProfitAndLossReport,
  computeSupplierReport,
  computeVatReport,
  getReportDatePresetRange,
} from '../src/utils/reportingEngine';
import {
  buildMasterSheetCreatePayload,
  buildMasterSheetUpdatePatch,
  buildTransactionPayloadFromDraft,
  isMasterRowModified,
  normalizeIsoDate,
  parseFlexibleDateCell,
  parsePastedExcelText,
  sortTransactionsByDate,
  transactionToMasterRow,
} from '../src/utils/multiEntryParser';
import {
  StorageLike,
  applyPendingQueueToTransactions,
  countPendingAffectedRecords,
  enqueuePendingOperation,
  loadVerifiedDeviceCache,
  readOfflineQueue,
  removePendingOperation,
  saveVerifiedDeviceCache,
} from '../src/services/offlineQueue';
import * as XLSX from 'xlsx';
import {
  buildBackupExcelWorkbook,
  buildBackupPayload,
  computeBackupDiff,
  parseAndValidateBackupJson,
  parseBackupFromExcelArrayBuffer,
} from '../src/utils/backupRestore';
import {
  buildExpenseExportFilename,
  buildExpensesExcelWorkbook,
  filterExpensesForExport,
  summarizeExpensesForExport,
} from '../src/utils/expenseExcelExport';
import {
  buildCashbookExcelWorkbook,
  buildCashbookExportFilename,
} from '../src/utils/cashbookExcelExport';
import { Transaction } from '../src/types/accounting';

let server: http.Server;
let baseUrl = '';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => (map.has(key) ? map.get(key)! : null),
    setItem: (key, val) => {
      map.set(key, val);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

before(async () => {
  const app = createCashbookApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });
});

after(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('GET /api/health responds with firebase-firestore status without PostgreSQL', async () => {
  const res = await fetch(`${baseUrl}/api/health`);
  assert.equal(res.status, 200);
  const data = (await res.json()) as { ok: boolean; storage: string };
  assert.equal(data.ok, true);
  assert.equal(data.storage, 'firebase-firestore');
});

test('POST /api/extract-bank-payments enforces CSRF header and image validation', async () => {
  const blocked = await fetch(`${baseUrl}/api/extract-bank-payments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ imageBase64: 'abc' }),
  });
  assert.equal(blocked.status, 403);

  const missingImage = await fetch(`${baseUrl}/api/extract-bank-payments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'CashLedger',
    },
    body: JSON.stringify({}),
  });
  assert.equal(missingImage.status, 400);
});

test('offlineQueue deduplicates, coalesces edits, and clears safely', () => {
  const store = createMemoryStorage();
  enqueuePendingOperation(
    {
      queueId: 'q_1',
      kind: 'create',
      clientRequestId: 'tx_100',
      tempId: 'tx_100',
      payload: {
        id: 'tx_100',
        date: '2026-12-10',
        register: 'ticket_counter',
        type: 'expense',
        amount: 250,
        description: 'Water supply',
        category: 'Utilities',
      },
      createdAt: new Date().toISOString(),
      attempts: 0,
    },
    store
  );

  // Duplicate clientRequestId must be ignored
  enqueuePendingOperation(
    {
      queueId: 'q_dup',
      kind: 'create',
      clientRequestId: 'tx_100',
      tempId: 'tx_100',
      payload: { id: 'tx_100', amount: 250 },
      createdAt: new Date().toISOString(),
      attempts: 0,
    },
    store
  );
  assert.equal(readOfflineQueue(store).length, 1);

  // Offline edit coalesces directly onto queued create
  enqueuePendingOperation(
    {
      queueId: 'q_upd',
      kind: 'update',
      clientRequestId: 'upd_100',
      targetId: 'tx_100',
      expectedVersion: 1,
      patch: { amount: 300, description: 'Water supply updated' },
      createdAt: new Date().toISOString(),
      attempts: 0,
    },
    store
  );
  const queue = readOfflineQueue(store);
  assert.equal(queue.length, 1);
  assert.equal(countPendingAffectedRecords(queue), 1);

  const overlay = applyPendingQueueToTransactions([] as Transaction[], queue);
  assert.equal(overlay.length, 1);
  assert.equal(overlay[0].amount, 300);
  assert.equal(overlay[0].syncStatus, 'pending');

  removePendingOperation('q_1', store);
  assert.equal(readOfflineQueue(store).length, 0);
});

test('offlineQueue caches CloudUserInfo across offline reloads', () => {
  const store = createMemoryStorage();
  saveVerifiedDeviceCache(
    {
      uid: 'user_abc',
      email: 'awalgsm@gmail.com',
      displayName: 'Desert Extreme',
      photoURL: null,
      emailVerified: true,
    },
    store
  );
  const loaded = loadVerifiedDeviceCache(store);
  assert.equal(loaded?.uid, 'user_abc');
  assert.equal(loaded?.email, 'awalgsm@gmail.com');
});

test('INITIAL_TRANSACTIONS conform to Firestore rule field bounds and calculateBalances stays accurate', () => {
  assert.ok(INITIAL_TRANSACTIONS.length > 0);
  for (const tx of INITIAL_TRANSACTIONS) {
    assert.match(tx.id, /^[a-zA-Z0-9_-]+$/);
    assert.ok(tx.id.length >= 1 && tx.id.length <= 128);
    assert.match(tx.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(tx.description.length >= 1 && tx.description.length <= 300);
    assert.ok(tx.category.length >= 1 && tx.category.length <= 120);
    assert.ok(tx.journalEntries.length >= 1 && tx.journalEntries.length <= 10);
  }
  const bal = calculateBalances(INITIAL_TRANSACTIONS);
  assert.ok(Number.isFinite(bal.combinedCash));
  assert.equal(DIRTY_DOZEN_CASES.length, 12);
});

test('filterAndSummarizeCashFlow filters Cash In, Cash Out, register, and date ranges accurately', () => {
  const sample: Transaction[] = [
    {
      ...INITIAL_TRANSACTIONS[0],
      id: 't1',
      date: '2026-12-01',
      register: 'ticket_counter',
      type: 'receipt',
      amount: 1000,
      status: 'posted',
    },
    {
      ...INITIAL_TRANSACTIONS[0],
      id: 't2',
      date: '2026-12-02',
      register: 'ticket_counter',
      type: 'expense',
      amount: 350,
      status: 'posted',
    },
    {
      ...INITIAL_TRANSACTIONS[0],
      id: 't3',
      date: '2026-12-02',
      register: 'supermarket',
      type: 'transfer',
      amount: 200,
      status: 'posted',
    },
    {
      ...INITIAL_TRANSACTIONS[0],
      id: 't4',
      date: '2026-12-02',
      register: 'ticket_counter',
      type: 'expense',
      amount: 999,
      status: 'reversed',
    },
  ];

  const all = filterAndSummarizeCashFlow(sample, { flow: 'all' });
  assert.equal(all.cashInTotal, 1200);
  assert.equal(all.cashOutTotal, 350);
  assert.equal(all.netCashFlow, 850);
  assert.equal(all.filteredTransactions.length, 3);

  const onlyIn = filterAndSummarizeCashFlow(sample, { flow: 'cash_in' });
  assert.equal(onlyIn.cashInTotal, 1200);
  assert.equal(onlyIn.cashOutTotal, 0);
  assert.equal(onlyIn.filteredTransactions.length, 2);

  const onlyOut = filterAndSummarizeCashFlow(sample, { flow: 'cash_out' });
  assert.equal(onlyOut.cashInTotal, 0);
  assert.equal(onlyOut.cashOutTotal, 350);
  assert.equal(onlyOut.filteredTransactions.length, 1);

  const dec2Only = filterAndSummarizeCashFlow(sample, {
    startDate: '2026-12-02',
    endDate: '2026-12-02',
  });
  assert.equal(dec2Only.cashInTotal, 200);
  assert.equal(dec2Only.cashOutTotal, 350);
  assert.equal(dec2Only.netCashFlow, -150);
});

test('parsePastedExcelText and buildTransactionPayloadFromDraft parse Excel TSV rows safely', () => {
  const pasted = [
    'Date\tRegister\tType\tCategory\tDescription\tAmount',
    '10-Dec-26\tSupermarket\tExpense\tCafé Expenses\tMilk & Coffee Beans\tAED 145.50',
    '2026-12-10\tTicket Counter\tReceipt\tBuggy Rent Revenue\tMorning Buggy Tours\t1,200.00',
  ].join('\n');

  const rows = parsePastedExcelText(pasted, {
    date: '2026-12-10',
    register: 'ticket_counter',
    type: 'expense',
  });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].date, '2026-12-10');
  assert.equal(rows[0].register, 'supermarket');
  assert.equal(rows[0].type, 'expense');
  assert.equal(rows[0].amount, '145.5');

  const payload1 = buildTransactionPayloadFromDraft(rows[0]);
  assert.equal(payload1.sourceAccount, 'Supermarket Cash');
  assert.equal(payload1.targetAccount, 'Café Expenses');
  assert.equal(payload1.amount, 145.5);

  const payload2 = buildTransactionPayloadFromDraft(rows[1]);
  assert.equal(payload2.register, 'ticket_counter');
  assert.equal(payload2.type, 'receipt');
  assert.equal(payload2.targetAccount, 'Ticket Counter Cash');
  assert.equal(payload2.amount, 1200);
});

test('MasterExcelSheet helpers detect edits accurately and generate Firestore-compliant create/update payloads across all modules', () => {
  const existingBankTx: Transaction = {
    ...INITIAL_TRANSACTIONS[0],
    id: 'bp_101',
    date: '2026-12-08',
    register: 'bank_payment',
    type: 'expense',
    sourceAccount: 'Company Bank Account',
    targetAccount: 'Utilities & Water',
    amount: 1050,
    totalPaid: 1050,
    vatStatus: 'included',
    vatPercentage: 5,
    vatAmount: 50,
    supplierName: 'DEWA',
    description: 'Electricity bill',
    category: 'Utilities & Water',
    status: 'posted',
  };

  const untouched = transactionToMasterRow(existingBankTx);
  assert.equal(isMasterRowModified(existingBankTx, untouched), false);

  const edited = {
    ...untouched,
    register: 'supermarket' as const,
    amount: '2100',
    vatAmount: '100',
    description: 'Electricity bill corrected',
  };
  assert.equal(isMasterRowModified(existingBankTx, edited), true);

  const patch = buildMasterSheetUpdatePatch(existingBankTx, edited);
  assert.equal(patch.register, 'supermarket');
  assert.equal(patch.sourceAccount, 'Supermarket Cash');
  assert.equal(patch.amount, 2100);
  assert.equal(patch.vatAmount, 100);
  assert.equal(patch.vatPercentage, 5);
  assert.equal(patch.vatStatus, 'included');

  const created = buildMasterSheetCreatePayload(
    {
      rowKey: 'new_1',
      date: '2026-12-10',
      register: 'ticket_counter',
      type: 'receipt',
      category: 'Buggy Rent Revenue',
      description: 'Evening Desert Buggy Tour',
      supplierOrRef: 'INV-909',
      amount: '525',
      vatAmount: '25',
      status: 'posted',
    },
    'ms_test_1'
  );
  assert.equal(created.register, 'ticket_counter');
  assert.equal(created.targetAccount, 'Ticket Counter Cash');
  assert.equal(created.vatPercentage, 5);
  assert.equal(created.supplierName, 'INV-909');
  assert.ok((created.description || '').length <= 300);
});

test('normalizeIsoDate and parseFlexibleDateCell normalize legacy/Excel dates and reject invalid calendar dates', () => {
  assert.equal(normalizeIsoDate('2026-12-10T18:30:00.000Z'), '2026-12-10');
  assert.equal(normalizeIsoDate('2026/12/10'), '2026-12-10');
  assert.equal(normalizeIsoDate('10/12/2026'), '2026-12-10');
  assert.equal(normalizeIsoDate('12/25/2026'), '2026-12-25');
  assert.equal(normalizeIsoDate('10-Dec-26'), '2026-12-10');
  assert.equal(normalizeIsoDate('10 Dec 2026'), '2026-12-10');
  assert.equal(normalizeIsoDate('46366'), '2026-12-10');
  assert.equal(normalizeIsoDate('2026-02-30'), null);
  assert.equal(normalizeIsoDate(''), null);

  assert.equal(parseFlexibleDateCell('', '2026-12-10'), '2026-12-10');
  assert.equal(parseFlexibleDateCell('invalid-date', '2026-12-10'), '2026-12-10');

  const legacyTx: Transaction = {
    ...INITIAL_TRANSACTIONS[0],
    id: 'legacy_dt',
    date: '08-Dec-26',
    register: 'ticket_counter',
    type: 'expense',
    amount: 45,
    description: 'Legacy format entry',
    status: 'posted',
  };

  const row = transactionToMasterRow(legacyTx);
  assert.equal(row.date, '2026-12-08');
  assert.equal(isMasterRowModified(legacyTx, row), false);

  const edited = { ...row, amount: '55', date: '' };
  assert.equal(isMasterRowModified(legacyTx, edited), true);
  const patch = buildMasterSheetUpdatePatch(legacyTx, edited);
  assert.match(String(patch.date), /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(patch.date, '2026-12-08');
});

test('sortTransactionsByDate sorts strictly in ascending and descending chronological order', () => {
  const sample: Transaction[] = [
    { ...INITIAL_TRANSACTIONS[0], id: 'd9', date: '2026-12-09', timestamp: '2026-12-09T10:00:00Z' },
    { ...INITIAL_TRANSACTIONS[0], id: 'd1b', date: '2026-12-01', timestamp: '2026-12-01T12:00:00Z' },
    { ...INITIAL_TRANSACTIONS[0], id: 'd5', date: '05-Dec-26', timestamp: '2026-12-05T09:00:00Z' },
    { ...INITIAL_TRANSACTIONS[0], id: 'd1a', date: '2026-12-01', timestamp: '2026-12-01T08:00:00Z' },
    { ...INITIAL_TRANSACTIONS[0], id: 'n30', date: '2026-11-30', timestamp: '2026-11-30T09:00:00Z' },
  ];

  const asc = sortTransactionsByDate(sample, 'asc').map((t) => t.id);
  assert.deepEqual(asc, ['n30', 'd1a', 'd1b', 'd5', 'd9']);

  const desc = sortTransactionsByDate(sample, 'desc').map((t) => t.id);
  assert.deepEqual(desc, ['d9', 'd5', 'd1b', 'd1a', 'n30']);
});

test('Staff Payroll defaults include all 16 staff and Capital From Owner tracks separately from cash drawers', () => {
  assert.equal(DEFAULT_STAFF_LIST.length, 16);
  const names = DEFAULT_STAFF_LIST.map((s) => s.name);
  assert.ok(names.includes('Awal Khan'));
  assert.ok(names.includes('Noman Khan'));
  assert.ok(names.includes('Zahir'));

  const ownerSource = PAYROLL_PAYMENT_SOURCES.find((s) => s.key === 'owner_capital');
  assert.equal(ownerSource?.label, 'Capital From Owner');
  assert.equal(ownerSource?.register, 'general');
  assert.equal(ownerSource?.sourceAccount, 'Capital From Owner');

  const merged = mergeStaffDirectory([
    { id: 'staff_01', name: 'Awal Khan', designation: 'Manager', monthlySalary: 4000, active: true },
  ]);
  assert.equal(merged.find((s) => s.id === 'staff_01')?.designation, 'Manager');
  assert.equal(merged.length, 16);

  const salaryTx: Transaction = {
    ...INITIAL_TRANSACTIONS[0],
    id: 'pay_owner_1',
    date: '2026-12-15',
    register: 'general',
    type: 'expense',
    sourceAccount: 'Capital From Owner',
    targetAccount: 'Staff Salary',
    category: 'Staff Salary',
    amount: 2500,
    supplierName: 'Awal Khan',
    referenceId: 'Manager',
    status: 'posted',
  };
  assert.equal(isPayrollTransaction(salaryTx), true);
  assert.equal(getPayrollPaymentSourceKey(salaryTx), 'owner_capital');

  const bal = calculateBalances([salaryTx]);
  assert.equal(bal.ticketCounterCash, 0);
  assert.equal(bal.supermarketCash, 0);
  assert.equal(bal.ownerCapitalPaidTotal, 2500);
});

test('Chart of Accounts merges custom/edited accounts, updates dropdown categories, and detects Salary/Advance condition', () => {
  assert.ok(BASE_CHART_OF_ACCOUNTS.some((a) => a.name === 'Capital From Owner'));
  assert.ok(BASE_CHART_OF_ACCOUNTS.some((a) => a.name === 'Staff Salary'));
  assert.ok(BASE_CHART_OF_ACCOUNTS.some((a) => a.name === 'Staff Advance'));

  const merged = mergeChartOfAccounts([
    {
      id: 'acc_custom_fuel',
      name: 'Desert Fuel Reserve',
      type: 'expense',
      register: 'general',
      active: true,
    },
    {
      id: 'acc_staff_salary',
      name: 'Staff Salary (Monthly)',
      type: 'expense',
      register: 'general',
      active: true,
    },
  ]);

  assert.ok(merged.some((a) => a.name === 'Desert Fuel Reserve'));
  assert.ok(merged.some((a) => a.name === 'Staff Salary (Monthly)'));

  const expenseCategories = getMergedCategoryOptions('expense', merged);
  assert.ok(expenseCategories.includes('Desert Fuel Reserve'));
  assert.ok(expenseCategories.includes('Staff Salary (Monthly)'));

  assert.equal(isSalaryOrAdvanceCategory('Staff Salary'), true);
  assert.equal(isSalaryOrAdvanceCategory('Staff Advance'), true);
  assert.equal(isSalaryOrAdvanceCategory('Staff Salary & Advances'), true);
  assert.equal(isSalaryOrAdvanceCategory('Staff Salary (Monthly)'), true);
  assert.equal(isSalaryOrAdvanceCategory('Café Expenses'), false);
  assert.equal(isSalaryOrAdvanceCategory('Buggy Rent Revenue'), false);
});

test('Counter Sales computes counters, staff commission rules, emergency fund, petty cash handover, filters, and CSV', () => {
  assert.deepEqual(
    COUNTER_DEFINITIONS.map((c) => c.label),
    ['Supermarket', 'Photo', 'Cafe', 'Juice', 'Pop Corn', 'Ice Cream', 'Necklace', 'Sand Art']
  );

  const d1 = computeCounterSaleTotals({
    supermarket: 1000,
    photo: 500,
    cafe: 300,
    juice: 200,
    popCorn: 100,
    iceCream: 400,
    guideCommission: 150,
    staffCommissionRate: 0,
    staffCommissionAmount: 125,
    emergencyFund: 100,
    pettyCashTicketToSupermarket: 250,
  });

  assert.equal(d1.grossTotal, 2500);
  assert.equal(d1.staffCommissionRate, 0);
  assert.equal(d1.staffCommission, 125); // custom fixed AED amount
  assert.equal(d1.netCounterSales, 2125); // 2500 - 150 - 125 - 100
  assert.equal(d1.cashHandoverTotal, 2375); // 2125 + 250

  const d2 = computeCounterSaleTotals({
    supermarket: 800,
    photo: 0,
    cafe: 200,
    juice: 0,
    popCorn: 0,
    iceCream: 0,
    guideCommission: 0,
    emergencyFund: 0,
    pettyCashTicketToSupermarket: 0,
  });
  assert.equal(d2.staffCommissionRate, 0);
  assert.equal(d2.staffCommission, 0);

  const recs = [
    { id: 'cs_1', date: '2026-12-01', ...d1, notes: 'Guide Ali' },
    { id: 'cs_2', date: '2026-12-02', ...d2, notes: 'Quiet day' },
  ];

  const onlyPhoto = filterCounterSales(recs, { selectedCounter: 'photo' });
  assert.equal(onlyPhoto.length, 1);
  assert.equal(onlyPhoto[0].id, 'cs_1');

  const onlyPetty = filterCounterSales(recs, { mode: 'with_petty_cash' });
  assert.equal(onlyPetty.length, 1);
  assert.equal(onlyPetty[0].pettyCashTicketToSupermarket, 250);

  const sum = summarizeCounterSales(recs);
  assert.equal(sum.grossTotal, 3500);
  assert.equal(sum.staffCommission, 125);
  assert.equal(sum.recordCount, 2);

  const csv = buildCounterSalesCsv(recs);
  const csvHeaderLine = csv.split('\n')[0];
  assert.ok(
    csvHeaderLine.includes(
      'Cash Sale,Card Sale,Total Sale,Petty Cash (Ticket Counter to Supermarket),Less: Entry Fee (Supermarket Only),Less: Commission To Guide,Less: Daily Wages (SM),Staff Comm %,Less: Staff Sales Commission,Less: Emergency Funds Saving,Total Deductions,Net Sale,Notes'
    )
  );
  assert.ok(csv.includes('TOTAL'));

  const summaryCsv = buildCounterSalesSummaryCsv(recs);
  const summaryCsvHeader = summaryCsv.split('\n')[0];
  assert.equal(
    summaryCsvHeader,
    'Counter,Entries,Cash Sale,Card Sale,Total Sale,Petty Cash (TC to SM),Less: Entry Fee (SM),Less: Guide Commission,Less: Daily Wages (SM),Less: Staff Commission,Less: Emergency Fund,Total Deductions,Net Sale'
  );
  assert.ok(summaryCsv.includes('GRAND TOTAL'));
});

test('Supermarket uses Cash+Card, Cash+Petty minus Entry Fee & Guide with Carry Forward, and Staff Comm is customizable', () => {
  const sm1 = computeSingleCounterEntry({
    counter: 'supermarket',
    cashSale: 1000,
    cardSale: 500,
    entryFee: 300,
    guideCommission: 100,
    staffCommissionRate: 5, // ignored & removed from Supermarket!
    emergencyFund: 50,
    pettyCashTicketToSupermarket: 200,
  });
  assert.equal(sm1.entryFee, 300);
  assert.equal(sm1.grossTotal, 1500); // Cash (1000) + Card (500)
  assert.equal(sm1.staffCommissionRate, 0);
  assert.equal(sm1.staffCommission, 0);
  assert.equal(hasStaffCommission('supermarket'), false);
  assert.equal(sm1.pettyCashTicketToSupermarket, 200);
  // Day Cash Balance in Hand = (1000 + 200) - 300 - 100 - 50 = 750
  assert.equal(sm1.cashHandoverTotal, 750);
  assert.equal(sm1.netCounterSales, 1050);

  const sm2 = computeSingleCounterEntry({
    counter: 'supermarket',
    cashSale: 400,
    cardSale: 200,
    entryFee: 150,
    guideCommission: 50,
    emergencyFund: 0,
    pettyCashTicketToSupermarket: 100,
  });
  // Day 2 Cash Balance in Hand = (400 + 100) - 150 - 50 = 300
  assert.equal(sm2.cashHandoverTotal, 300);

  const carryMap = computeSupermarketCarryForwardMap([
    { id: 'cs_sm_2', date: '2026-12-16', ...sm2, notes: 'Day 2' },
    { id: 'cs_sm_1', date: '2026-12-15', ...sm1, notes: 'Day 1' },
  ]);
  assert.equal(carryMap.get('cs_sm_1')?.cashPlusPettyCash, 1200);
  assert.equal(carryMap.get('cs_sm_1')?.previousCarryForward, 0);
  assert.equal(carryMap.get('cs_sm_1')?.dayCashBalanceInHand, 750);
  assert.equal(carryMap.get('cs_sm_1')?.closingCarryForward, 750);

  assert.equal(carryMap.get('cs_sm_2')?.cashPlusPettyCash, 500);
  assert.equal(carryMap.get('cs_sm_2')?.previousCarryForward, 750);
  assert.equal(carryMap.get('cs_sm_2')?.dayCashBalanceInHand, 300);
  assert.equal(carryMap.get('cs_sm_2')?.closingCarryForward, 1050);

  const manualCarryMap = computeSupermarketCarryForwardMap([
    { id: 'cs_sm_1', date: '2026-12-15', ...sm1, openingCarryForward: 500, notes: 'Opening 500' },
    { id: 'cs_sm_2', date: '2026-12-16', ...sm2, notes: 'Auto chained' },
  ]);
  assert.equal(manualCarryMap.get('cs_sm_1')?.previousCarryForward, 500);
  assert.equal(manualCarryMap.get('cs_sm_1')?.closingCarryForward, 1250);
  assert.equal(manualCarryMap.get('cs_sm_2')?.previousCarryForward, 1250);
  assert.equal(manualCarryMap.get('cs_sm_2')?.closingCarryForward, 1550);

  // Photo defaults to 0 (no forced 5% calculation) and supports custom AED amount or custom %
  const photoDefault = computeSingleCounterEntry({
    counter: 'photo',
    cashSale: 600,
    cardSale: 400,
    guideCommission: 50,
    emergencyFund: 0,
  });
  assert.equal(hasStaffCommission('photo'), true);
  assert.equal(photoDefault.staffCommissionRate, 0);
  assert.equal(photoDefault.staffCommission, 0);

  const photoCustomAmt = computeSingleCounterEntry({
    counter: 'photo',
    cashSale: 600,
    cardSale: 400,
    guideCommission: 50,
    staffCommissionMode: 'amount',
    staffCommissionAmount: 120,
    emergencyFund: 0,
  });
  assert.equal(photoCustomAmt.staffCommissionRate, 0);
  assert.equal(photoCustomAmt.staffCommission, 120);
  assert.equal(photoCustomAmt.cashHandoverTotal, 430); // 600 - 50 - 120

  const photoCustomPct = computeSingleCounterEntry({
    counter: 'photo',
    cashSale: 600,
    cardSale: 400,
    guideCommission: 50,
    staffCommissionMode: 'percent',
    staffCommissionRate: 12,
    emergencyFund: 0,
  });
  assert.equal(photoCustomPct.staffCommissionRate, 12);
  assert.equal(photoCustomPct.staffCommission, 120); // 12% of 1000

  // Cafe defaults to 0% and can be customized if needed
  const cafeDefault = computeSingleCounterEntry({
    counter: 'cafe',
    cashSale: 500,
    cardSale: 200,
    entryFee: 100, // ignored
    guideCommission: 0,
    emergencyFund: 0,
  });
  assert.equal(cafeDefault.entryFee, 0);
  assert.equal(cafeDefault.staffCommissionRate, 0);
  assert.equal(cafeDefault.staffCommission, 0);

  const smWithWages = computeSingleCounterEntry({
    counter: 'supermarket',
    cashSale: 1000,
    cardSale: 500,
    entryFee: 300,
    dailyWages: 120,
    guideCommission: 100,
    emergencyFund: 50,
    pettyCashTicketToSupermarket: 200,
  });
  assert.equal(smWithWages.dailyWages, 120);
  // (1000 + 200) - 300 - 100 - 120 - 50 = 630
  assert.equal(smWithWages.cashHandoverTotal, 630);
  // 1500 - 300 - 100 - 120 - 50 = 930
  assert.equal(smWithWages.netCounterSales, 930);

  // Daily Wages & Entry Fee are ignored on non-Supermarket counters
  const cafeWithWages = computeSingleCounterEntry({
    counter: 'cafe',
    cashSale: 500,
    cardSale: 200,
    entryFee: 100,
    dailyWages: 80,
    guideCommission: 0,
    emergencyFund: 0,
  });
  assert.equal(cafeWithWages.entryFee, 0);
  assert.equal(cafeWithWages.dailyWages, 0);
  assert.equal(cafeWithWages.cashHandoverTotal, 500);

  // Zero sale counter entry is preserved accurately
  const zeroJuice = computeSingleCounterEntry({
    counter: 'juice',
    cashSale: 0,
    cardSale: 0,
    guideCommission: 0,
    emergencyFund: 0,
  });
  assert.equal(zeroJuice.counter, 'juice');
  assert.equal(zeroJuice.grossTotal, 0);
  assert.equal(zeroJuice.staffCommission, 0);
  assert.equal(zeroJuice.cashHandoverTotal, 0);

  // 5 counters default to 50% when rate is omitted, and also allow custom overrides
  for (const fixedKey of ['juice', 'popCorn', 'necklace', 'sandArt', 'iceCream'] as const) {
    const defaultEntry = computeSingleCounterEntry({
      counter: fixedKey,
      cashSale: 300,
      cardSale: 100,
      guideCommission: 0,
      emergencyFund: 0,
    });
    assert.equal(defaultEntry.staffCommissionRate, 50, `${fixedKey} should default to 50%`);
    assert.equal(defaultEntry.staffCommission, 200);
    assert.equal(defaultEntry.entryFee, 0);
    assert.equal(defaultEntry.dailyWages, 0);
  }

  // Sand Art, Necklace & Juice minus Guide Commission from sale before 50% Staff Commission
  for (const afterGuideKey of ['sandArt', 'necklace', 'juice'] as const) {
    const entryWithGuide = computeSingleCounterEntry({
      counter: afterGuideKey,
      cashSale: 300,
      cardSale: 100,
      guideCommission: 100,
      emergencyFund: 0,
    });
    // Base = (300 + 100) - 100 = 300 -> 50% = 150
    assert.equal(entryWithGuide.staffCommission, 150, `${afterGuideKey} staff comm should be 50% of (400 - 100)`);
    assert.equal(entryWithGuide.netCounterSales, 150); // 400 - 100 - 150
    assert.equal(entryWithGuide.cashHandoverTotal, 50); // 300 - 100 - 150
  }

  // Pop Corn & Ice Cream continue calculating Staff Commission on grossTotal
  for (const grossKey of ['popCorn', 'iceCream'] as const) {
    const entryWithGuide = computeSingleCounterEntry({
      counter: grossKey,
      cashSale: 300,
      cardSale: 100,
      guideCommission: 100,
      emergencyFund: 0,
    });
    assert.equal(entryWithGuide.staffCommission, 200, `${grossKey} staff comm should remain 50% of 400`);
  }
});

test('Counter Sales Excel export creates Summary & Detail sheets ordered Cash -> Card -> Total Sale -> Petty Cash -> Deductions -> Net Sale, plus date/counter/search filtering', async () => {
  const sm = computeSingleCounterEntry({
    counter: 'supermarket',
    cashSale: 1000,
    cardSale: 500,
    entryFee: 300,
    dailyWages: 50,
    guideCommission: 100,
    emergencyFund: 50,
    pettyCashTicketToSupermarket: 200,
  });
  const photo = computeSingleCounterEntry({
    counter: 'photo',
    cashSale: 600,
    cardSale: 400,
    guideCommission: 0,
    staffCommissionMode: 'amount',
    staffCommissionAmount: 140,
    emergencyFund: 0,
  });
  const sandArt = computeSingleCounterEntry({
    counter: 'sandArt',
    cashSale: 300,
    cardSale: 100,
    guideCommission: 0,
    emergencyFund: 0,
  });
  const zeroCafe = computeSingleCounterEntry({
    counter: 'cafe',
    cashSale: 0,
    cardSale: 0,
    guideCommission: 0,
    emergencyFund: 0,
  });

  const recs = [
    { id: 'cs_sm_1', date: '2026-12-15', ...sm, notes: 'Morning shift' },
    { id: 'cs_ph_1', date: '2026-12-15', ...photo, notes: 'Fixed AED staff comm' },
    { id: 'cs_sa_1', date: '2026-12-16', ...sandArt, notes: 'Evening shift' },
    { id: 'cs_cf_0', date: '2026-12-16', ...zeroCafe, notes: 'Zero sale' },
  ];

  // Export filter checks: date-wise + counter-wise + search
  const dateFiltered = filterCounterSales(recs, {
    dateFrom: '2026-12-16',
    dateTo: '2026-12-16',
    selectedCounters: ['sandArt', 'cafe'],
    search: 'evening',
  });
  assert.equal(dateFiltered.length, 1);
  assert.equal(dateFiltered[0].id, 'cs_sa_1');

  const breakdown = buildCounterWiseBreakdown(recs);
  assert.equal(breakdown.length, 8);
  assert.equal(breakdown.find((b) => b.key === 'supermarket')?.grossTotal, 1500);
  assert.equal(breakdown.find((b) => b.key === 'supermarket')?.dailyWages, 50);
  assert.equal(breakdown.find((b) => b.key === 'supermarket')?.staffCommission, 0);
  assert.equal(breakdown.find((b) => b.key === 'photo')?.staffCommission, 140);
  assert.equal(breakdown.find((b) => b.key === 'sandArt')?.staffCommission, 200);
  assert.equal(breakdown.find((b) => b.key === 'cafe')?.entries, 1);
  assert.equal(breakdown.find((b) => b.key === 'cafe')?.grossTotal, 0);

  const wb = await createCounterSalesExcelWorkbook(recs, { filterSummary: 'Dec 2026' });
  assert.deepEqual(
    wb.worksheets.map((ws) => ws.name),
    ['Summary Report', 'Detail Report']
  );

  const summarySheet = wb.getWorksheet('Summary Report')!;
  const summaryHeaders = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13].map((col) =>
    String(summarySheet.getRow(9).getCell(col).value)
  );
  assert.deepEqual(summaryHeaders, [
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
  ]);
  assert.equal(summarySheet.getCell('A10').value, 'Supermarket');
  assert.equal(summarySheet.getCell('M10').value, 1000); // SM Net Sale = 1500 - (300+100+50+50)
  assert.equal(summarySheet.getCell('A17').value, 'Sand Art');
  assert.equal(summarySheet.getCell('A18').value, 'GRAND TOTAL');
  assert.ok(String(summarySheet.getCell('A20').value).includes('CARRY FORWARD'));
  assert.equal(summarySheet.getCell('F22').value, 1200); // Cash + Petty Cash
  assert.equal(summarySheet.getCell('I22').value, 50); // Less: Daily Wages
  assert.equal(summarySheet.getCell('K22').value, 700); // Day Cash Balance in Hand
  assert.equal(summarySheet.getCell('M22').value, 700); // Carry Forward Balance

  const detailSheet = wb.getWorksheet('Detail Report')!;
  const detailHeaders = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15].map((col) =>
    String(detailSheet.getRow(4).getCell(col).value)
  );
  assert.equal(detailHeaders[4], 'Cash Sale');
  assert.equal(detailHeaders[5], 'Card Sale');
  assert.equal(detailHeaders[6], 'Total Sale');
  assert.equal(detailHeaders[7], 'Petty Cash (TC→SM)');
  assert.equal(detailHeaders[13], 'Total Deductions');
  assert.equal(detailHeaders[14], 'Net Sale');

  const logCommBadges = [5, 6, 7, 8].map((r) => detailSheet.getCell(`C${r}`).value);
  assert.ok(logCommBadges.includes('Fixed AED'));

  // Summary-only & Detail-only scopes produce single-sheet workbooks cleanly
  const summaryOnlyWb = await createCounterSalesExcelWorkbook(recs, { reportScope: 'summary' });
  assert.deepEqual(
    summaryOnlyWb.worksheets.map((ws) => ws.name),
    ['Summary Report']
  );
  const detailOnlyWb = await createCounterSalesExcelWorkbook(recs, { reportScope: 'detail' });
  assert.deepEqual(
    detailOnlyWb.worksheets.map((ws) => ws.name),
    ['Detail Report']
  );

  const buf = await wb.xlsx.writeBuffer();
  assert.ok(buf.byteLength > 3000);
});

test('findDuplicateCounterSaleRecord blocks same-date double entry per counter while allowing other counters and editing self', async () => {
  const { findDuplicateCounterSaleRecord } = await import('../src/utils/counterSales');
  const recs = [
    {
      id: 'cs_sm_1',
      date: '2026-12-17',
      ...computeSingleCounterEntry({
        counter: 'supermarket',
        cashSale: 100,
        cardSale: 50,
        guideCommission: 0,
        emergencyFund: 0,
      }),
      notes: '',
    },
    {
      id: 'cs_ju_0',
      date: '2026-12-17',
      ...computeSingleCounterEntry({
        counter: 'juice',
        cashSale: 0,
        cardSale: 0,
        guideCommission: 0,
        emergencyFund: 0,
      }),
      notes: 'Zero sale',
    },
  ];

  // Blocks creating a second entry for Supermarket or zero-sale Juice on the same date
  assert.equal(findDuplicateCounterSaleRecord(recs, '2026-12-17', 'supermarket')?.id, 'cs_sm_1');
  assert.equal(findDuplicateCounterSaleRecord(recs, '2026-12-17', 'juice')?.id, 'cs_ju_0');

  // Allows other counters on the same date, or same counter on a different date
  assert.equal(findDuplicateCounterSaleRecord(recs, '2026-12-17', 'photo'), undefined);
  assert.equal(findDuplicateCounterSaleRecord(recs, '2026-12-18', 'supermarket'), undefined);

  // Allows editing the existing record itself, but blocks switching it onto another existing counter on same date
  assert.equal(findDuplicateCounterSaleRecord(recs, '2026-12-17', 'supermarket', 'cs_sm_1'), undefined);
  assert.equal(findDuplicateCounterSaleRecord(recs, '2026-12-17', 'juice', 'cs_sm_1')?.id, 'cs_ju_0');
});

test('Staff Expense Advance is an Operational Asset Receivable strictly separated from Salary Advance and settled by Advance ID', () => {
  // Rule 1 & Accounting Classification: Operational Advance is an asset account, never mixed with Payroll Salary Advance
  const advAccount = BASE_CHART_OF_ACCOUNTS.find((a) => a.name === STAFF_EXPENSE_ADVANCE_CATEGORY);
  assert.ok(advAccount);
  assert.equal(advAccount.type, 'asset');
  assert.equal(STAFF_EXPENSE_ADVANCE_CATEGORY, 'Staff Expense Advance Receivable');
  assert.equal(isExpenseAdvanceCategory(STAFF_EXPENSE_ADVANCE_CATEGORY), true);
  assert.equal(isSalaryOrAdvanceCategory(STAFF_EXPENSE_ADVANCE_CATEGORY), false);
  assert.equal(isSalaryOrAdvanceCategory('Staff Advance'), true);
  assert.equal(isExpenseAdvanceCategory('Staff Advance'), false);

  const fuelSubs = getExpenseSubCategoryOptions('Buggy Fuel & Petrol', ['Desert Tour Petrol']);
  assert.ok(fuelSubs.includes('Quad / Buggy Petrol'));
  assert.ok(fuelSubs.includes('Desert Tour Petrol'));

  const advSubs = getExpenseSubCategoryOptions(STAFF_EXPENSE_ADVANCE_CATEGORY);
  assert.ok(advSubs.includes('Advance Given to Staff'));
  assert.ok(advSubs.includes('Unspent Advance Returned'));

  const makePosted = (
    id: string,
    payload: Omit<Transaction, 'id' | 'timestamp' | 'status' | 'journalEntries'>
  ): Transaction => ({
    ...payload,
    id,
    timestamp: '2026-12-18T10:00:00Z',
    status: 'posted',
    journalEntries: [{ debitAccount: payload.targetAccount, creditAccount: payload.sourceAccount, amount: payload.amount }],
  });

  // Rule 6 & 7: Mandatory settlement against original Staff Expense Advance ID
  assert.throws(
    () =>
      buildBillAgainstAdvancePayload({
        date: '2026-12-19',
        amount: 50,
        staffName: 'Noman Khan',
        category: 'Buggy Fuel & Petrol',
        advanceTransactionId: '',
      }),
    /Advance ID/i
  );
  assert.throws(
    () =>
      buildAdvanceReturnPayload({
        date: '2026-12-20',
        register: 'ticket_counter',
        amount: 50,
        staffName: 'Noman Khan',
        advanceTransactionId: '',
      }),
    /Advance ID/i
  );

  // 1. Opening Ticket Counter Cash = 1000
  const opening: Transaction = {
    ...INITIAL_TRANSACTIONS[0],
    id: 'open_tc_1',
    date: '2026-12-18',
    register: 'ticket_counter',
    type: 'opening_balance',
    amount: 1000,
    totalPaid: 1000,
    status: 'posted',
  };

  // 2. Give AED 500 operational advance to Noman Khan from Ticket Counter Cash -> Asset Receivable, 0 Business Expense
  const advTx = makePosted(
    'adv_1',
    buildGiveAdvancePayload({
      date: '2026-12-18',
      register: 'ticket_counter',
      amount: 500,
      staffName: 'Noman Khan',
      subCategory: 'Official Expense Advance',
    })
  );
  assert.equal(advTx.advanceAction, 'advance_given');
  assert.equal(advTx.category, 'Staff Expense Advance Receivable');
  assert.equal(isPayrollTransaction(advTx), false);

  const afterAdvanceBal = calculateBalances([opening, advTx]);
  assert.equal(afterAdvanceBal.ticketCounterCash, 500);
  assert.equal(afterAdvanceBal.staffExpenseAdvanceReceivable, 500);
  assert.equal(afterAdvanceBal.totalExpenses, 0);

  // 3. Noman submits two bills (AED 180 Fuel + AED 120 Café) settled specifically against adv_1 -> Business Expenses = 300
  const bill1 = makePosted(
    'bill_1',
    buildBillAgainstAdvancePayload({
      date: '2026-12-19',
      amount: 180,
      staffName: 'Noman Khan',
      category: 'Buggy Fuel & Petrol',
      subCategory: 'Quad / Buggy Petrol',
      supplierName: 'ENOC',
      invoiceNumber: 'INV-441',
      advanceTransactionId: 'adv_1',
    })
  );
  assert.equal(isPayrollTransaction(bill1), false);

  const bill2 = makePosted(
    'bill_2',
    buildBillAgainstAdvancePayload({
      date: '2026-12-19',
      amount: 120,
      staffName: 'Noman Khan',
      category: 'Café Expenses',
      subCategory: 'Vegetables & Kitchen Items',
      supplierName: 'Fresh Mart',
      invoiceNumber: 'INV-442',
      advanceTransactionId: 'adv_1',
    })
  );
  assert.equal(isPayrollTransaction(bill2), false);

  const beforeReturnBal = calculateBalances([opening, advTx, bill1, bill2]);
  // Cash remains 500 (no double-deduction), Asset Receivable drops to 200, Actual Business Expenses = 300
  assert.equal(beforeReturnBal.ticketCounterCash, 500);
  assert.equal(beforeReturnBal.ownerCapitalPaidTotal, 0);
  assert.equal(beforeReturnBal.staffExpenseAdvanceReceivable, 200);
  assert.equal(beforeReturnBal.totalExpenses, 300);

  const ledgerMid = computeStaffAdvanceLedger([opening, advTx, bill1, bill2]);
  assert.equal(ledgerMid.staffSummaries.length, 1);
  assert.equal(ledgerMid.staffSummaries[0].staffName, 'Noman Khan');
  assert.equal(ledgerMid.staffSummaries[0].advanceGiven, 500);
  assert.equal(ledgerMid.staffSummaries[0].billsSubmitted, 300);
  assert.equal(ledgerMid.staffSummaries[0].remainingBalance, 200);
  assert.deepEqual(ledgerMid.staffSummaries[0].advanceSubCategories, ['Official Expense Advance']);
  assert.deepEqual(ledgerMid.staffSummaries[0].billSubCategories, ['Quad / Buggy Petrol', 'Vegetables & Kitchen Items']);
  assert.equal(ledgerMid.allAdvanceRecords[0].id, 'adv_1');
  assert.equal(ledgerMid.allAdvanceRecords[0].subCategory, 'Official Expense Advance');
  assert.deepEqual(ledgerMid.allAdvanceRecords[0].billSubCategories, ['Quad / Buggy Petrol', 'Vegetables & Kitchen Items']);
  assert.equal(ledgerMid.allAdvanceRecords[0].status, 'partially_settled');

  // 4. Noman returns remaining AED 200 unspent cash against adv_1 -> Cash = 700, Asset Receivable = 0
  const retTx = makePosted(
    'ret_1',
    buildAdvanceReturnPayload({
      date: '2026-12-20',
      register: 'ticket_counter',
      amount: 200,
      staffName: 'Noman Khan',
      advanceTransactionId: 'adv_1',
    })
  );
  assert.equal(isPayrollTransaction(retTx), false);

  const afterReturnBal = calculateBalances([opening, advTx, bill1, bill2, retTx]);
  assert.equal(afterReturnBal.ticketCounterCash, 700);
  assert.equal(afterReturnBal.staffExpenseAdvanceReceivable, 0);
  assert.equal(afterReturnBal.totalExpenses, 300);

  const ledgerFinal = computeStaffAdvanceLedger([opening, advTx, bill1, bill2, retTx]);
  assert.equal(ledgerFinal.staffSummaries[0].cashReturned, 200);
  assert.equal(ledgerFinal.staffSummaries[0].remainingBalance, 0);
  assert.equal(ledgerFinal.allAdvanceRecords[0].status, 'settled');
  assert.equal(ledgerFinal.totals.totalRemainingWithStaff, 0);
  assert.equal(ledgerFinal.totals.activeHoldersCount, 0);

  const dbRecord = buildStaffExpenseAdvanceRecord(advTx, [opening, advTx, bill1, bill2, retTx]);
  assert.equal(dbRecord.id, 'adv_1');
  assert.equal(dbRecord.settledBillsAmount, 300);
  assert.equal(dbRecord.returnedCashAmount, 200);
  assert.equal(dbRecord.remainingBalance, 0);
  assert.equal(dbRecord.status, 'settled');

  // 5. Rules 2-5 & 8: Separate Payroll Salary Advance must stay strictly isolated from operational advance ledger
  const salaryAdvanceTx: Transaction = {
    id: 'sal_adv_1',
    timestamp: '2026-12-20T12:00:00Z',
    date: '2026-12-20',
    register: 'ticket_counter',
    type: 'expense',
    sourceAccount: 'Ticket Counter Cash',
    targetAccount: 'Staff Advance',
    amount: 400,
    description: 'Salary Advance to Noman Khan',
    category: 'Staff Advance',
    subCategory: 'Salary Deduction Advance',
    staffName: 'Noman Khan',
    vatStatus: 'no_vat',
    vatPercentage: 0,
    vatAmount: 0,
    totalPaid: 400,
    status: 'posted',
    journalEntries: [{ debitAccount: 'Staff Advance', creditAccount: 'Ticket Counter Cash', amount: 400 }],
    createdBy: 'Manager',
  };
  assert.equal(isPayrollTransaction(salaryAdvanceTx), true);
  const isolatedLedger = computeStaffAdvanceLedger([opening, advTx, bill1, bill2, retTx, salaryAdvanceTx]);
  assert.equal(isolatedLedger.staffSummaries.length, 1);
  assert.equal(isolatedLedger.staffSummaries[0].advanceGiven, 500);
  assert.equal(isolatedLedger.staffSummaries[0].remainingBalance, 0);
});

test('Multi-advance per-employee balance aggregates issued advances, deducted bills, and partial returns without double cash deduction', () => {
  const makePosted = (
    id: string,
    payload: Omit<Transaction, 'id' | 'timestamp' | 'status' | 'journalEntries'>
  ): Transaction => ({
    ...payload,
    id,
    timestamp: '2026-12-18T10:00:00Z',
    status: 'posted',
    journalEntries: [{ debitAccount: payload.targetAccount, creditAccount: payload.sourceAccount, amount: payload.amount }],
  });

  const opening: Transaction = {
    ...INITIAL_TRANSACTIONS[0],
    id: 'open_tc_multi',
    date: '2026-12-18',
    register: 'ticket_counter',
    type: 'opening_balance',
    amount: 2000,
    totalPaid: 2000,
    status: 'posted',
  };

  const adv1 = makePosted(
    'adv_emp_1',
    buildGiveAdvancePayload({
      date: '2026-12-18',
      register: 'ticket_counter',
      amount: 600,
      staffName: 'Awal Khan',
      subCategory: 'Official Expense Advance',
    })
  );
  const adv2 = makePosted(
    'adv_emp_2',
    buildGiveAdvancePayload({
      date: '2026-12-19',
      register: 'ticket_counter',
      amount: 400,
      staffName: 'Awal Khan',
      subCategory: 'Fuel Advance',
    })
  );

  // Bill submitted with slightly different casing on staffName still maps to adv_emp_1
  const bill1 = makePosted(
    'bill_emp_1',
    buildBillAgainstAdvancePayload({
      date: '2026-12-19',
      amount: 250,
      staffName: 'awal khan',
      category: 'Office Supplies',
      subCategory: 'Stationery',
      advanceTransactionId: 'adv_emp_1',
    })
  );
  const bill2 = makePosted(
    'bill_emp_2',
    buildBillAgainstAdvancePayload({
      date: '2026-12-20',
      amount: 150,
      staffName: 'Awal Khan',
      category: 'Buggy Fuel & Petrol',
      subCategory: 'Quad / Buggy Petrol',
      advanceTransactionId: 'adv_emp_2',
    })
  );
  const ret1 = makePosted(
    'ret_emp_1',
    buildAdvanceReturnPayload({
      date: '2026-12-20',
      register: 'ticket_counter',
      amount: 100,
      staffName: 'Awal Khan',
      advanceTransactionId: 'adv_emp_1',
    })
  );

  const ledger = computeStaffAdvanceLedger([opening, adv1, adv2, bill1, bill2, ret1]);
  assert.equal(ledger.staffSummaries.length, 1);
  assert.equal(ledger.staffSummaries[0].staffName, 'Awal Khan');
  assert.equal(ledger.staffSummaries[0].advanceGiven, 1000);
  assert.equal(ledger.staffSummaries[0].billsSubmitted, 400);
  assert.equal(ledger.staffSummaries[0].cashReturned, 100);
  assert.equal(ledger.staffSummaries[0].remainingBalance, 500);
  assert.equal(ledger.staffSummaries[0].advanceCount, 2);
  assert.equal(ledger.staffSummaries[0].billCount, 2);

  const bal = calculateBalances([opening, adv1, adv2, bill1, bill2, ret1]);
  // Cash: 2000 - 600 - 400 + 100 = 1100 (bills do NOT double-deduct drawer cash)
  assert.equal(bal.ticketCounterCash, 1100);
  assert.equal(bal.staffExpenseAdvanceReceivable, 500);
  assert.equal(bal.totalExpenses, 400);
});

test('Damage Charges exposes advance sub-categories and triggers staff selection without mixing into Payroll', async () => {
  const { isDamageChargeCategory } = await import('../src/data/defaultAccounts');
  assert.equal(isDamageChargeCategory('Damage Charges'), true);
  assert.equal(isDamageChargeCategory('damage charge'), true);
  assert.equal(isDamageChargeCategory('Damage Charges Received'), false);
  assert.equal(isDamageChargeCategory('Café Expenses'), false);
  assert.equal(isSalaryOrAdvanceCategory('Damage Charges'), false);

  const damageSubs = getExpenseSubCategoryOptions('Damage Charges');
  assert.ok(damageSubs.includes('Advance Given to Staff'));
  assert.ok(damageSubs.includes('Bills Submitted Against Advance'));
});

test('Track-only advance tracks employee balance without deducting Ticket Counter Cash or inflating Owner Capital', () => {
  const opening: Transaction = {
    ...INITIAL_TRANSACTIONS[0],
    id: 'open_tc_track',
    date: '2026-12-18',
    register: 'ticket_counter',
    type: 'opening_balance',
    amount: 1000,
    totalPaid: 1000,
    status: 'posted',
  };

  const trackAdv: Transaction = {
    ...buildGiveAdvancePayload({
      date: '2026-12-18',
      register: 'ticket_counter',
      amount: 2200,
      staffName: 'Noman Khan',
      subCategory: 'Official Expense Advance',
      trackOnly: true,
    }),
    id: 'adv_track_1',
    timestamp: '2026-12-18T10:00:00Z',
    status: 'posted',
    journalEntries: [],
  };

  const bal = calculateBalances([opening, trackAdv]);
  assert.equal(bal.ticketCounterCash, 1000);
  assert.equal(bal.supermarketCash, 0);
  assert.equal(bal.ownerCapitalPaidTotal, 0);
  assert.equal(bal.staffExpenseAdvanceReceivable, 2200);
  assert.equal(bal.totalExpenses, 0);
  assert.equal(isTrackOnlyAdvanceTx(trackAdv), true);
});

test('Converting an existing Ticket Counter advance to Track Only restores cash without losing advance tracking', () => {
  const opening: Transaction = {
    ...INITIAL_TRANSACTIONS[0],
    id: 'open_tc_conv',
    date: '2026-12-01',
    register: 'ticket_counter',
    type: 'opening_balance',
    amount: 2000,
    totalPaid: 2000,
    status: 'posted',
  };
  const existingExpense: Transaction = {
    ...INITIAL_TRANSACTIONS[0],
    id: 'tc_exp_existing',
    date: '2026-12-07',
    register: 'ticket_counter',
    type: 'expense',
    amount: 2200,
    description: 'Belt for buggis & Batteris (No Bill)',
    category: 'Buggy Repairs & Maintenance',
    totalPaid: 2200,
    status: 'posted',
  };
  const dupAdvBefore: Transaction = {
    ...buildGiveAdvancePayload({
      date: '2026-12-07',
      register: 'ticket_counter',
      amount: 2200,
      staffName: 'Noman Khan',
      subCategory: 'Official Expense Advance',
      trackOnly: false,
    }),
    id: 'tcadv_dup_2200',
    timestamp: '2026-12-07T10:00:00Z',
    status: 'posted',
    journalEntries: [],
  };

  const before = calculateBalances([opening, existingExpense, dupAdvBefore]);
  assert.equal(before.ticketCounterCash, -2400);

  const dupAdvAfter: Transaction = {
    ...dupAdvBefore,
    register: 'general',
    sourceAccount: TRACK_ONLY_ADVANCE_SOURCE,
    referenceId: 'TC-TRACK-ONLY',
  };
  const after = calculateBalances([opening, existingExpense, dupAdvAfter]);
  assert.equal(after.ticketCounterCash, -200);
  assert.equal(after.ownerCapitalPaidTotal, 0);
  assert.equal(after.staffExpenseAdvanceReceivable, 2200);
  assert.equal(isTrackOnlyAdvanceTx(dupAdvAfter), true);
});

test('Duplicate detection ignores staff designations and TC-TRACK-ONLY markers on different dates while still catching exact and invoice duplicates', () => {
  const mkAdv = (id: string, date: string, amount: number, desc: string, ref: string, inv?: string): Transaction => ({
    ...INITIAL_TRANSACTIONS[0],
    id,
    date,
    register: 'ticket_counter',
    type: 'expense',
    amount,
    totalPaid: amount,
    description: desc,
    staffName: 'Noman Khan',
    referenceId: ref,
    invoiceNumber: inv,
    status: 'posted',
  });

  const d1 = mkAdv('d1', '2026-12-07', 950, 'Buggy Damage Charges (No Bill)', 'Manager');
  const d2 = mkAdv('d2', '2026-12-13', 950, 'Paid to Noman', 'Manager');
  assert.equal(findExistingDuplicateIds([d1, d2]).size, 0);
  assert.equal(findDuplicateMatches(d2, [d1]).exact.length, 0);

  const t1: Transaction = {
    ...buildGiveAdvancePayload({
      date: '2026-12-07',
      register: 'ticket_counter',
      amount: 100,
      staffName: 'Noman Khan',
      trackOnly: true,
    }),
    id: 't1',
    timestamp: '2026-12-07T09:00:00Z',
    status: 'posted',
    journalEntries: [],
  };
  const t2: Transaction = {
    ...buildGiveAdvancePayload({
      date: '2026-12-10',
      register: 'ticket_counter',
      amount: 100,
      staffName: 'Noman Khan',
      trackOnly: true,
    }),
    id: 't2',
    timestamp: '2026-12-10T09:00:00Z',
    status: 'posted',
    journalEntries: [],
  };
  assert.equal(findExistingDuplicateIds([t1, t2]).size, 0);

  const e1 = mkAdv('e1', '2026-12-08', 500, 'Paid to Noman', 'Manager');
  const e2 = mkAdv('e2', '2026-12-08', 500, 'Paid to Noman', 'Manager');
  assert.equal(findExistingDuplicateIds([e1, e2]).size, 2);

  const i1 = mkAdv('i1', '2026-12-05', 300, 'Parts A', 'Manager', 'INV-900');
  const i2 = mkAdv('i2', '2026-12-09', 300, 'Parts B', 'Manager', 'INV-900');
  assert.equal(findExistingDuplicateIds([i1, i2]).size, 2);
});

test('matchesAmountQuery and filterAndSummarizeCashFlow filter by exact, range, and comparison amounts', () => {
  assert.equal(matchesAmountQuery(2200, ''), true);
  assert.equal(matchesAmountQuery(2200, '2200'), true);
  assert.equal(matchesAmountQuery(2200, '2,200.00'), true);
  assert.equal(matchesAmountQuery(2200, 'AED 2200'), true);
  assert.equal(matchesAmountQuery(22000, '2200'), false);
  assert.equal(matchesAmountQuery(150.5, '150.50'), true);
  assert.equal(matchesAmountQuery(300, '100-500'), true);
  assert.equal(matchesAmountQuery(300, '100 to 500'), true);
  assert.equal(matchesAmountQuery(600, '100-500'), false);
  assert.equal(matchesAmountQuery(950, '>500'), true);
  assert.equal(matchesAmountQuery(500, '>=500'), true);
  assert.equal(matchesAmountQuery(500, '>500'), false);
  assert.equal(matchesAmountQuery(100, '<200'), true);
  assert.equal(matchesAmountQuery(200, '<=200'), true);

  const exactRes = filterAndSummarizeCashFlow(INITIAL_TRANSACTIONS, {
    register: 'ticket_counter',
    amountQuery: '2200',
  });
  assert.equal(exactRes.filteredTransactions.length, 1);
  assert.equal(exactRes.filteredTransactions[0].amount, 2200);

  const rangeRes = filterAndSummarizeCashFlow(INITIAL_TRANSACTIONS, {
    register: 'ticket_counter',
    amountQuery: '950-1000',
  });
  assert.ok(rangeRes.filteredTransactions.length >= 2);
  assert.ok(rangeRes.filteredTransactions.every((t) => t.amount >= 950 && t.amount <= 1000));
});

test('computeComprehensiveReport matches calculateBalances and excludes non-cash advance entries from cash outflows', () => {
  const balances = calculateBalances(INITIAL_TRANSACTIONS);
  const tcReport = computeComprehensiveReport(INITIAL_TRANSACTIONS, {
    register: 'ticket_counter',
  });
  assert.equal(tcReport.totals.net, Math.round(balances.ticketCounterCash * 100) / 100);

  const trackAdv: Transaction = {
    ...buildGiveAdvancePayload({
      date: '2026-12-12',
      register: 'ticket_counter',
      amount: 750,
      staffName: 'Noman Khan',
      trackOnly: true,
    }),
    id: 'rep_track_1',
    timestamp: '2026-12-12T09:00:00Z',
    status: 'posted',
    journalEntries: [],
  };
  const cashAdv: Transaction = {
    ...buildGiveAdvancePayload({
      date: '2026-12-12',
      register: 'ticket_counter',
      amount: 500,
      staffName: 'Noman Khan',
      trackOnly: false,
    }),
    id: 'rep_cash_1',
    timestamp: '2026-12-12T09:05:00Z',
    status: 'posted',
    journalEntries: [],
  };
  const settledBill: Transaction = {
    ...buildBillAgainstAdvancePayload({
      date: '2026-12-13',
      amount: 200,
      category: 'Vehicle Maintenance',
      description: 'Fuel bill against advance',
      advanceTransactionId: 'rep_cash_1',
      staffName: 'Noman Khan',
    }),
    id: 'rep_bill_1',
    timestamp: '2026-12-13T10:00:00Z',
    status: 'posted',
    journalEntries: [],
  };
  const receipt: Transaction = {
    id: 'rep_rec_1',
    date: '2026-12-12',
    timestamp: '2026-12-12T08:00:00Z',
    register: 'ticket_counter',
    type: 'counter_collection',
    category: 'Ticket Counter Sales',
    description: 'Daily sales',
    sourceAccount: 'Counter Cash',
    targetAccount: 'Ticket Counter Cash',
    amount: 1000,
    vatStatus: 'no_vat',
    vatPercentage: 0,
    vatAmount: 0,
    totalPaid: 1000,
    status: 'posted',
    createdBy: 'test',
    journalEntries: [],
  };

  const sample = [receipt, trackAdv, cashAdv, settledBill];
  assert.equal(classifyReportFlow(trackAdv), 'track_only_advance');
  assert.equal(classifyReportFlow(settledBill), 'bill_against_advance');
  assert.equal(classifyReportFlow(cashAdv), 'payment');
  assert.equal(classifyReportFlow(receipt), 'receipt');

  const res = computeComprehensiveReport(sample);
  assert.equal(res.totals.receipts, 1000);
  assert.equal(res.totals.payments, 500);
  assert.equal(res.totals.net, 500);
  assert.equal(res.totals.settledBills, 200);
  assert.equal(res.totals.trackOnlyAdvances, 750);
  assert.equal(res.dailyRows.length, 2);
  assert.equal(res.dailyRows[0].runningBalance, 500);
  assert.equal(res.dailyRows[1].runningBalance, 500);

  const staffFiltered = computeComprehensiveReport(sample, {
    staffName: 'Noman Khan',
    amountQuery: '200-500',
  });
  assert.equal(staffFiltered.filteredTransactions.length, 2);

  const csv = buildTransactionsCsv([
    receipt,
    { ...settledBill, description: 'Fuel, "Shell" Station' },
  ]);
  const lines = csv.split('\r\n');
  assert.equal(lines.length, 3);
  assert.ok(lines[0].includes('Settled Bill (AED)'));
  assert.ok(lines[1].includes(',1000.00,0.00,0.00,posted'));
  assert.ok(lines[2].includes('"Fuel, ""Shell"" Station"'));
  assert.ok(lines[2].includes(',0.00,0.00,200.00,posted'));
});

test('getReportDatePresetRange computes expected ranges from a reference date', () => {
  const ref = new Date(2026, 11, 19); // 2026-12-19
  assert.deepEqual(getReportDatePresetRange('all', ref), { startDate: '', endDate: '' });
  assert.deepEqual(getReportDatePresetRange('today', ref), {
    startDate: '2026-12-19',
    endDate: '2026-12-19',
  });
  assert.deepEqual(getReportDatePresetRange('last_7_days', ref), {
    startDate: '2026-12-13',
    endDate: '2026-12-19',
  });
  assert.deepEqual(getReportDatePresetRange('this_month', ref), {
    startDate: '2026-12-01',
    endDate: '2026-12-31',
  });
  assert.deepEqual(getReportDatePresetRange('last_month', ref), {
    startDate: '2026-11-01',
    endDate: '2026-11-30',
  });
});

test('new report engines (P&L, VAT, Suppliers, Payroll vs Office Advances, Exceptions) compute accurate figures and respect filters', () => {
  const mk = (overrides: Partial<Transaction>): Transaction => ({
    id: overrides.id || 't_id',
    date: overrides.date || '2026-12-10',
    timestamp: overrides.timestamp || '2026-12-10T10:00:00Z',
    register: overrides.register || 'ticket_counter',
    type: overrides.type || 'expense',
    sourceAccount: overrides.sourceAccount || 'Ticket Counter Cash',
    targetAccount: overrides.targetAccount || 'Operating Expense',
    category: overrides.category || 'Fuel & Maintenance',
    subCategory: overrides.subCategory,
    staffName: overrides.staffName,
    supplierName: overrides.supplierName,
    invoiceNumber: overrides.invoiceNumber,
    description: overrides.description || 'Item',
    amount: overrides.amount ?? 100,
    vatStatus: overrides.vatStatus || 'no_vat',
    vatPercentage: overrides.vatPercentage ?? 0,
    vatAmount: overrides.vatAmount ?? 0,
    totalPaid: overrides.totalPaid ?? overrides.amount ?? 100,
    status: overrides.status || 'posted',
    createdBy: 'test',
    journalEntries: [],
    advanceAction: overrides.advanceAction,
    advanceTransactionId: overrides.advanceTransactionId,
  });

  const rev = mk({
    id: 'r1',
    date: '2026-12-10',
    type: 'counter_collection',
    category: 'Ticket Counter Sales',
    amount: 2000,
    totalPaid: 2000,
  });
  const dmg = mk({
    id: 'r2',
    date: '2026-12-11',
    type: 'receipt',
    category: 'Damage Charges Received',
    staffName: 'Awal Khan', // flagged as exception
    amount: 300,
    totalPaid: 300,
  });
  const expVat = mk({
    id: 'e1',
    date: '2026-12-10',
    category: 'Fuel & Maintenance',
    supplierName: 'ADNOC',
    vatStatus: 'included',
    vatPercentage: 5,
    vatAmount: 10,
    amount: 210,
    totalPaid: 210,
    invoiceNumber: '', // missing invoice flag
  });
  const salary = mk({
    id: 'p1',
    date: '2026-12-12',
    category: 'Staff Salary',
    staffName: 'Sajid',
    amount: 1500,
    totalPaid: 1500,
  });
  const officeAdv = mk({
    id: 'a1',
    date: '2026-12-12',
    category: 'Office Expense Advance',
    advanceAction: 'advance_given',
    staffName: 'Sajid',
    amount: 400,
    totalPaid: 400,
  });
  const settledBill = mk({
    id: 'b1',
    date: '2026-12-13',
    register: 'general',
    category: 'Vehicle Maintenance',
    advanceAction: 'bill_against_advance',
    advanceTransactionId: 'a1',
    staffName: 'Sajid',
    supplierName: 'ADNOC',
    amount: 150,
    totalPaid: 150,
  });
  const unlinkedBill = mk({
    id: 'b2',
    date: '2026-12-13',
    register: 'general',
    category: 'Vehicle Maintenance',
    advanceAction: 'bill_against_advance',
    amount: 50,
    totalPaid: 50,
  });

  const all = [rev, dmg, expVat, salary, officeAdv, settledBill, unlinkedBill];

  // P&L excludes advance issuance & counts revenue - operating expenses (direct + settled bills)
  const pnl = computeProfitAndLossReport(all, { groupBy: 'monthly' });
  assert.equal(pnl.totals.revenue, 2300);
  assert.equal(pnl.totals.operatingExpenses, 210 + 1500 + 150 + 50);
  assert.equal(pnl.totals.advancesIssuedExcluded, 400);
  assert.equal(pnl.periodRows.length, 1);
  assert.equal(pnl.periodRows[0].period, '2026-12');

  const pnlNoDmg = computeProfitAndLossReport(all, { excludeDamageCharges: true });
  assert.equal(pnlNoDmg.totals.revenue, 2000);

  // VAT report flags missing invoice on included VAT expense
  const vat = computeVatReport(all, { vatStatus: 'included' });
  assert.equal(vat.transactions.length, 1);
  assert.equal(vat.totals.vatAmount, 10);
  assert.equal(vat.totals.missingInvoiceCount, 1);

  // Supplier report aggregates ADNOC across direct & settled bill
  const sup = computeSupplierReport(all, { minSpend: 100 });
  const adnoc = sup.suppliers.find((s) => s.supplierName === 'ADNOC');
  assert.ok(adnoc);
  assert.equal(adnoc.totalSpend, 360);
  assert.equal(adnoc.count, 2);

  // Payroll vs Office Advances stays strictly separated
  const pr = computePayrollAndAdvanceReport(all, [], [], { staffName: 'Sajid' });
  assert.equal(pr.employees.length, 1);
  assert.equal(pr.employees[0].payrollTotal, 1500);
  assert.equal(pr.employees[0].officeAdvanceIssued, 400);
  assert.equal(pr.employees[0].officeAdvanceBillsSettled, 150);
  assert.equal(pr.employees[0].officeAdvanceOpenBalance, 250);

  // Exceptions report catches damage charge with staff, unlinked advance bill, and missing VAT invoice
  const ex = computeDataQualityExceptions(all);
  assert.equal(ex.counts.damage_with_staff, 1);
  assert.equal(ex.counts.unlinked_advance_bill, 1);
  assert.equal(ex.counts.missing_invoice_vat, 1);

  // Extended filters on ComprehensiveReport work
  const filtered = computeComprehensiveReport(all, {
    supplierName: 'ADNOC',
    vatStatus: 'included',
    invoiceFilter: 'missing_invoice',
  });
  assert.equal(filtered.filteredTransactions.length, 1);
  assert.equal(filtered.filteredTransactions[0].id, 'e1');
});

test('computePayrollAndAdvanceReport returns complete staff-filtered data and excludes Damage Charges Received', () => {
  const mkTx = (overrides: Partial<Transaction>): Transaction => ({
    id: overrides.id || 't_x',
    date: overrides.date || '2026-12-15',
    timestamp: overrides.timestamp || '2026-12-15T10:00:00Z',
    register: overrides.register || 'general',
    type: overrides.type || 'expense',
    category: overrides.category || 'Other',
    subCategory: overrides.subCategory || '',
    sourceAccount: overrides.sourceAccount || 'Cash',
    targetAccount: overrides.targetAccount || 'Expense',
    amount: overrides.amount ?? 0,
    totalPaid: overrides.totalPaid ?? overrides.amount ?? 0,
    vatStatus: overrides.vatStatus || 'no_vat',
    vatPercentage: overrides.vatPercentage ?? 0,
    vatAmount: overrides.vatAmount ?? 0,
    description: overrides.description || '',
    status: overrides.status || 'posted',
    createdBy: overrides.createdBy || 'tester',
    journalEntries: overrides.journalEntries || [],
    staffName: overrides.staffName,
    supplierName: overrides.supplierName,
    invoiceNumber: overrides.invoiceNumber,
    advanceAction: overrides.advanceAction,
    advanceTransactionId: overrides.advanceTransactionId,
  });

  const staff = [
    { id: 's1', name: 'Sajid', designation: 'Manager', monthlySalary: 2000, active: true },
    { id: 's2', name: 'Noman Khan', designation: 'Supervisor', monthlySalary: 2500, active: true },
  ];

  const txs: Transaction[] = [
    mkTx({
      id: 'pay_sajid',
      date: '2026-12-10',
      category: 'Staff Salary',
      description: 'December salary paid to Sajid',
      amount: 2000,
    }),
    mkTx({
      id: 'adv_open_sajid',
      date: '2026-12-19',
      register: 'ticket_counter',
      category: 'Staff Expense Advance',
      subCategory: 'Official Expense Advance',
      advanceAction: 'advance_given',
      staffName: 'Sajid',
      amount: 1000,
    }),
    mkTx({
      id: 'adv_settled_sajid',
      date: '2026-12-11',
      register: 'ticket_counter',
      category: 'Staff Expense Advance',
      subCategory: 'Official Expense Advance',
      advanceAction: 'advance_given',
      staffName: 'Sajid',
      amount: 500,
    }),
    mkTx({
      id: 'bill_sajid',
      date: '2026-12-12',
      category: 'Fuel',
      advanceAction: 'bill_against_advance',
      advanceTransactionId: 'adv_settled_sajid',
      staffName: 'Sajid',
      amount: 500,
    }),
    mkTx({
      id: 'adv_noman',
      date: '2026-12-14',
      register: 'ticket_counter',
      category: 'Staff Expense Advance',
      advanceAction: 'advance_given',
      staffName: 'Noman Khan',
      amount: 750,
    }),
    mkTx({
      id: 'other_sajid',
      date: '2026-12-16',
      register: 'bank_payment',
      category: 'Bank Withdrawal',
      description: 'Cash withdrawn by Sajid for counter float',
      amount: 300,
    }),
    mkTx({
      id: 'dmg_sajid',
      date: '2026-12-17',
      type: 'receipt',
      category: 'Damage Charges Received',
      description: 'Damage Charges collected - Sajid shift',
      staffName: 'Sajid',
      amount: 150,
    }),
  ];

  const allReport = computePayrollAndAdvanceReport(txs, staff, [], { staffName: 'Sajid' });
  assert.equal(allReport.payrollTransactions.length, 1);
  assert.equal(allReport.payrollTransactions[0].id, 'pay_sajid');
  assert.equal(allReport.filteredAdvanceRecords.length, 2);
  assert.equal(allReport.employees[0].officeAdvanceIssued, 1500);
  assert.equal(allReport.employees[0].officeAdvanceBillsSettled, 500);
  assert.equal(allReport.employees[0].officeAdvanceOpenBalance, 1000);
  assert.equal(allReport.otherStaffTransactions.length, 1);
  assert.equal(allReport.otherStaffTransactions[0].id, 'other_sajid');
  assert.equal(allReport.totals.otherStaffTxCount, 1);

  const dateFiltered = computePayrollAndAdvanceReport(txs, staff, [], {
    staffName: 'Sajid',
    startDate: '2026-12-15',
  });
  assert.equal(dateFiltered.payrollTransactions.length, 0);
  assert.equal(dateFiltered.filteredAdvanceRecords.length, 1);
  assert.equal(dateFiltered.filteredAdvanceRecords[0].id, 'adv_open_sajid');
  assert.equal(dateFiltered.otherStaffTransactions.length, 1);
  assert.equal(dateFiltered.otherStaffTransactions[0].id, 'other_sajid');

  const amtFiltered = computePayrollAndAdvanceReport(txs, staff, [], {
    staffName: 'Sajid',
    amountQuery: '500',
  });
  assert.equal(amtFiltered.filteredAdvanceRecords.length, 1);
  assert.equal(amtFiltered.filteredAdvanceRecords[0].id, 'adv_settled_sajid');
  assert.equal(amtFiltered.otherStaffTransactions.length, 0);
});

test('28. backup module round-trips JSON and 6-sheet Excel backups and strips staffName from Damage Charges Received', () => {
  const txPosted: Transaction = {
    id: 'bk_tx_posted',
    date: '2026-12-20',
    timestamp: '2026-12-20T10:00:00.000Z',
    register: 'ticket_counter',
    type: 'expense',
    sourceAccount: 'Ticket Counter Cash',
    targetAccount: 'Fuel',
    description: 'Fuel refill',
    category: 'Fuel',
    subCategory: 'Buggy Fuel',
    amount: 320,
    vatStatus: 'included',
    vatPercentage: 5,
    vatAmount: 15.24,
    totalPaid: 320,
    status: 'posted',
    journalEntries: [
      {
        debitAccount: 'Fuel',
        creditAccount: 'Ticket Counter Cash',
        amount: 320,
      },
    ],
    createdBy: 'Tester',
    updatedAt: '2026-12-20T10:00:00.000Z',
    history: [],
  };

  const txReversed: Transaction = {
    ...txPosted,
    id: 'bk_tx_reversed',
    description: 'Mistaken duplicate fuel',
    amount: 100,
    status: 'reversed',
  };

  const txDamageWithBadStaff: Transaction = {
    ...txPosted,
    id: 'bk_tx_damage',
    type: 'counter_collection',
    description: 'Damage Charges Received entry',
    category: 'Damage Charges Received',
    subCategory: 'Damage Charges Received',
    staffName: 'Noman Khan',
    amount: 950,
    status: 'posted',
  };

  const counterSales = [
    {
      id: 'bk_cs_1',
      date: '2026-12-20',
      counter: 'supermarket' as const,
      cashSale: 1000,
      cardSale: 500,
      entryFee: 100,
      dailyWages: 50,
      supermarket: 1500,
      photo: 0,
      cafe: 0,
      juice: 0,
      popCorn: 0,
      iceCream: 0,
      grossTotal: 1500,
      guideCommission: 0,
      staffCommissionRate: 0,
      staffCommission: 0,
      emergencyFund: 0,
      pettyCashTicketToSupermarket: 200,
      netCounterSales: 1500,
      cashHandoverTotal: 1250,
      notes: 'Evening close',
    },
  ];

  const staffMembers = [
    {
      id: 'bk_staff_1',
      name: 'Sajid',
      designation: 'Manager',
      monthlySalary: 5000,
      active: true,
    },
  ];

  const chartAccounts = [
    {
      id: 'bk_acc_1',
      name: 'Custom Maintenance',
      type: 'expense' as const,
      active: true,
    },
  ];

  const staffExpenseAdvances = [
    {
      id: 'bk_adv_1',
      date: '2026-12-20',
      staffName: 'Sajid',
      register: 'ticket_counter' as const,
      sourceAccount: 'Ticket Counter Cash',
      amount: 1000,
      settledBillsAmount: 250,
      returnedCashAmount: 0,
      remainingBalance: 750,
      status: 'partially_settled' as const,
      purpose: 'Site spares',
      linkedTransactionId: 'bk_tx_posted',
      createdBy: 'Tester',
    },
  ];

  const payload = buildBackupPayload(
    {
      transactions: [txPosted, txReversed, txDamageWithBadStaff],
      counterSales,
      staffMembers,
      chartAccounts,
      staffExpenseAdvances,
    },
    'Tester'
  );

  assert.equal(payload.summary.transactions, 3);
  assert.equal(payload.summary.postedTransactions, 2);
  assert.equal(payload.summary.reversedTransactions, 1);
  assert.equal(payload.summary.counterSales, 1);
  assert.equal(payload.summary.staffMembers, 1);
  assert.equal(payload.summary.chartAccounts, 1);
  assert.equal(payload.summary.staffExpenseAdvances, 1);

  // JSON round-trip
  const jsonParsed = parseAndValidateBackupJson(JSON.stringify(payload));
  assert.equal(jsonParsed.format, 'json');
  assert.equal(jsonParsed.payload.data.transactions.length, 3);
  assert.equal(jsonParsed.payload.data.counterSales.length, 1);
  assert.equal(jsonParsed.payload.data.staffMembers.length, 1);
  assert.equal(jsonParsed.payload.data.chartAccounts.length, 1);
  assert.equal(jsonParsed.payload.data.staffExpenseAdvances.length, 1);
  const jsonDamage = jsonParsed.payload.data.transactions.find((t) => t.id === 'bk_tx_damage');
  assert.ok(jsonDamage);
  assert.equal(jsonDamage.staffName, undefined);

  // 6-sheet Excel round-trip
  const wb = buildBackupExcelWorkbook(payload);
  assert.equal(wb.SheetNames.length, 6);
  const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  const excelParsed = parseBackupFromExcelArrayBuffer(buf);
  assert.equal(excelParsed.format, 'excel');
  assert.equal(excelParsed.payload.data.transactions.length, 3);
  assert.equal(excelParsed.payload.data.counterSales.length, 1);
  assert.equal(excelParsed.payload.data.staffMembers.length, 1);
  assert.equal(excelParsed.payload.data.chartAccounts.length, 1);
  assert.equal(excelParsed.payload.data.staffExpenseAdvances.length, 1);
  const excelReversed = excelParsed.payload.data.transactions.find((t) => t.id === 'bk_tx_reversed');
  assert.ok(excelReversed);
  assert.equal(excelReversed.status, 'reversed');
  const excelDamage = excelParsed.payload.data.transactions.find((t) => t.id === 'bk_tx_damage');
  assert.ok(excelDamage);
  assert.equal(excelDamage.staffName, undefined);

  // Diff calculation
  const diff = computeBackupDiff(
    {
      transactions: [txPosted],
      counterSales: [],
      staffMembers,
      chartAccounts: [],
      staffExpenseAdvances: [],
    },
    excelParsed.payload.data
  );
  assert.equal(diff.transactions.incoming, 3);
  assert.equal(diff.transactions.existingCount, 1);
  assert.equal(diff.transactions.newCount, 2);
  assert.equal(diff.counterSales.newCount, 1);
  assert.equal(diff.staffMembers.existingCount, 1);
  assert.equal(diff.staffMembers.newCount, 0);
  assert.equal(diff.chartAccounts.newCount, 1);
  assert.equal(diff.staffExpenseAdvances.newCount, 1);
});

test('29. expense Excel export filters strictly by inclusive date range and builds Expenses/Summary/By Category sheets', () => {
  const mkTx = (overrides: Partial<Transaction>): Transaction => ({
    id: overrides.id || 'exp_tx',
    date: overrides.date || '2026-12-01',
    timestamp: `${overrides.date || '2026-12-01'}T10:00:00.000Z`,
    register: 'ticket_counter',
    type: 'expense',
    sourceAccount: 'Ticket Counter Cash',
    targetAccount: 'Fuel',
    description: 'Expense entry',
    category: 'Fuel',
    subCategory: 'Buggy Fuel',
    amount: 100,
    vatStatus: 'no_vat',
    vatPercentage: 0,
    vatAmount: 0,
    totalPaid: 100,
    status: 'posted',
    journalEntries: [{ debitAccount: 'Fuel', creditAccount: 'Ticket Counter Cash', amount: 100 }],
    createdBy: 'Tester',
    history: [],
    ...overrides,
  });

  const rows: Transaction[] = [
    mkTx({ id: 'before_range', date: '2026-11-30', amount: 50, totalPaid: 50 }),
    mkTx({ id: 'in_day1', date: '2026-12-01', amount: 120, totalPaid: 120, category: 'Fuel' }),
    mkTx({ id: 'in_day3', date: '2026-12-03', amount: 300, totalPaid: 300, category: 'Café Expenses' }),
    mkTx({
      id: 'in_day4_reversed',
      date: '2026-12-04',
      amount: 999,
      totalPaid: 999,
      status: 'reversed',
    }),
    mkTx({
      id: 'in_day5_adv',
      date: '2026-12-05',
      amount: 500,
      totalPaid: 500,
      category: 'Staff Expense Advance Receivable',
      subCategory: 'Official Expense Advance',
      staffName: 'Sajid',
      advanceAction: 'advance_given',
    }),
    mkTx({
      id: 'in_day5_receipt',
      date: '2026-12-05',
      type: 'receipt',
      amount: 400,
      totalPaid: 400,
      category: 'Ticket Sales',
    }),
    mkTx({ id: 'after_range', date: '2026-12-06', amount: 75, totalPaid: 75 }),
  ];

  const filtered = filterExpensesForExport(rows, {
    startDate: '2026-12-01',
    endDate: '2026-12-05',
  });
  assert.deepEqual(
    filtered.map((t) => t.id),
    ['in_day1', 'in_day3', 'in_day5_adv']
  );

  const summary = summarizeExpensesForExport(filtered);
  assert.equal(summary.count, 3);
  assert.equal(summary.directTotal, 420);
  assert.equal(summary.advanceGivenTotal, 500);
  assert.equal(summary.businessExpenseTotal, 420);

  assert.equal(
    buildExpenseExportFilename({ startDate: '2026-12-01', endDate: '2026-12-05' }),
    'Expenses_2026-12-01_to_2026-12-05.xlsx'
  );

  const wb = buildExpensesExcelWorkbook(filtered, {
    startDate: '2026-12-01',
    endDate: '2026-12-05',
  });
  assert.deepEqual(wb.SheetNames, ['Expenses', 'Summary', 'By Category']);
  const exportedDetail = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets.Expenses);
  // 3 entries + 1 TOTAL row
  assert.equal(exportedDetail.length, 4);
  assert.equal(exportedDetail[0].Date, '2026-12-01');
  assert.equal(exportedDetail[2].Date, '2026-12-05');
  assert.equal(exportedDetail[3].Date, 'TOTAL');
});

test('30. employee name displays ONLY on Official Expense Advance and Staff Salary & Advances / Staff Advance', () => {
  // Allowed: Official Expense Advance
  assert.equal(
    shouldShowEmployeeName({
      category: 'Staff Expense Advance Receivable',
      subCategory: 'Official Expense Advance',
    }),
    true
  );
  assert.equal(
    shouldShowEmployeeName({
      category: 'Damage Charges',
      subCategory: 'Official Expense Advance',
    }),
    true
  );
  assert.equal(
    shouldShowEmployeeName({
      category: 'Staff Expense Advance Receivable',
      subCategory: '',
    }),
    true
  );

  // Allowed: Staff Salary & Advances / Staff Salary / Staff Advance
  assert.equal(shouldShowEmployeeName({ category: 'Staff Advance' }), true);
  assert.equal(shouldShowEmployeeName({ category: 'Staff Salary & Advances' }), true);
  assert.equal(shouldShowEmployeeName({ category: 'Staff Salary' }), true);

  // Hidden: other advances & Damage Charges Received & regular expenses
  assert.equal(
    shouldShowEmployeeName({
      category: 'Buggy Damage Charges',
      subCategory: 'Advance Given to Staff',
    }),
    false
  );
  assert.equal(
    shouldShowEmployeeName({
      category: 'Staff Expense Advance Receivable',
      subCategory: 'Petty Expense Advance',
    }),
    false
  );
  assert.equal(
    shouldShowEmployeeName({
      category: 'Staff Expense Advance Receivable',
      subCategory: 'Advance Given to Staff',
    }),
    false
  );
  assert.equal(
    shouldShowEmployeeName({
      category: 'Damage Charges Received',
      subCategory: 'Damage Charges Received',
    }),
    false
  );
  assert.equal(
    shouldShowEmployeeName({
      category: 'Fuel',
      subCategory: 'Buggy Fuel',
    }),
    false
  );

  // Helpers strip hidden staff name and mirrored supplierName while preserving real vendor names
  assert.equal(
    getVisibleStaffName({
      staffName: 'Noman Khan',
      category: 'Buggy Damage Charges',
      subCategory: 'Advance Given to Staff',
    }),
    ''
  );
  assert.equal(
    getVisibleStaffName({
      staffName: 'Noman Khan',
      category: 'Staff Expense Advance Receivable',
      subCategory: 'Official Expense Advance',
    }),
    'Noman Khan'
  );
  assert.equal(
    getVisiblePartyLabel({
      staffName: 'Noman Khan',
      supplierName: 'Noman Khan',
      category: 'Buggy Damage Charges',
      subCategory: 'Advance Given to Staff',
    }),
    ''
  );
  assert.equal(
    getVisiblePartyLabel({
      staffName: 'Noman Khan',
      supplierName: 'ADNOC',
      category: 'Fuel',
      subCategory: 'Buggy Fuel',
    }),
    'ADNOC'
  );
});

test('31. cashbook Excel export builds Cashbook Entries & Summary sheets for any counter and hides unauthorized employee names', () => {
  assert.equal(
    buildCashbookExportFilename(
      { register: 'ticket_counter', startDate: '2026-12-18', endDate: '2026-12-24' },
      'xlsx'
    ),
    'Ticket_Counter_2026-12-18_to_2026-12-24.xlsx'
  );
  assert.equal(
    buildCashbookExportFilename(
      { register: 'supermarket', startDate: '2026-12-01', endDate: '2026-12-05' },
      'csv'
    ),
    'Supermarket_2026-12-01_to_2026-12-05.csv'
  );
  assert.equal(
    buildCashbookExportFilename({ register: 'all' }, 'xlsx'),
    'All_Cashbooks_All_Dates.xlsx'
  );

  const sample: Transaction[] = [
    {
      id: 'cb_1',
      date: '2026-12-23',
      timestamp: '2026-12-23T09:00:00.000Z',
      register: 'ticket_counter',
      type: 'receipt',
      sourceAccount: 'Ticket Sales',
      targetAccount: 'Ticket Counter Cash',
      description: 'Ticket sales',
      category: 'Ticket Sales',
      amount: 1000,
      vatStatus: 'no_vat',
      vatPercentage: 0,
      vatAmount: 0,
      totalPaid: 1000,
      status: 'posted',
      journalEntries: [],
      createdBy: 'Tester',
    },
    {
      id: 'cb_2',
      date: '2026-12-23',
      timestamp: '2026-12-23T10:00:00.000Z',
      register: 'ticket_counter',
      type: 'expense',
      sourceAccount: 'Ticket Counter Cash',
      targetAccount: 'Staff Salary & Advances',
      description: 'Staff Salary & Advances — Bakht',
      category: 'Staff Salary & Advances',
      staffName: 'Bakht-i-Rehman',
      supplierName: 'Bakht-i-Rehman',
      amount: 50,
      vatStatus: 'no_vat',
      vatPercentage: 0,
      vatAmount: 0,
      totalPaid: 50,
      status: 'posted',
      journalEntries: [],
      createdBy: 'Tester',
    },
    {
      id: 'cb_3',
      date: '2026-12-23',
      timestamp: '2026-12-23T11:00:00.000Z',
      register: 'ticket_counter',
      type: 'expense',
      sourceAccount: 'Ticket Counter Cash',
      targetAccount: 'Buggy Damage Charges',
      description: 'Buggy Damage Charges (No Bill)',
      category: 'Buggy Damage Charges',
      subCategory: 'Advance Given to Staff',
      staffName: 'Noman Khan',
      supplierName: 'Noman Khan',
      amount: 200,
      vatStatus: 'no_vat',
      vatPercentage: 0,
      vatAmount: 0,
      totalPaid: 200,
      status: 'posted',
      journalEntries: [],
      createdBy: 'Tester',
    },
  ];

  const wb = buildCashbookExcelWorkbook(sample, {
    title: 'Ticket Counter Ledger',
    register: 'ticket_counter',
    startDate: '2026-12-18',
    endDate: '2026-12-24',
  });
  assert.deepEqual(wb.SheetNames, ['Cashbook Entries', 'Summary']);
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['Cashbook Entries']);
  assert.equal(rows.length, 4); // 3 entries + TOTAL
  assert.equal(rows[1]['Staff Member'], 'Bakht-i-Rehman'); // Staff Salary & Advances -> visible
  assert.equal(rows[2]['Staff Member'], ''); // Buggy Damage Charges / Advance Given to Staff -> hidden
  assert.equal(rows[2]['Supplier / Vendor'], ''); // mirrored hidden staffName stripped
  assert.equal(rows[3].Date, 'TOTAL');
  assert.equal(rows[3]['Cash In (AED)'], 1000);
  assert.equal(rows[3]['Cash Out (AED)'], 250);
});
