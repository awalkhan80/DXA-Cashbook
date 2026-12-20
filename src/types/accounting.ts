export type RegisterType = 
  | 'ticket_counter' 
  | 'supermarket' 
  | 'bank' 
  | 'cafe' 
  | 'photo_studio' 
  | 'popcorn' 
  | 'ice_cream' 
  | 'juice' 
  | 'necklace' 
  | 'inter_register' 
  | 'expense' 
  | 'equity' 
  | 'shortage' 
  | 'surplus'
  | 'revenue';

export type TransactionType = 
  | 'receipt' 
  | 'expense' 
  | 'bank_withdrawal' 
  | 'counter_collection' 
  | 'transfer' 
  | 'opening_balance' 
  | 'shortage' 
  | 'surplus' 
  | 'reversal';

export type VatStatus = 'included' | 'excluded' | 'no_vat' | 'unknown';

export interface JournalEntryLine {
  debitAccount: string;
  creditAccount: string;
  amount: number;
}

export interface Transaction {
  id: string;
  timestamp: string;
  date: string; // YYYY-MM-DD
  register: 'ticket_counter' | 'supermarket' | 'general' | 'bank_payment';
  type: TransactionType;
  sourceAccount: string;
  targetAccount: string;
  amount: number;
  description: string;
  category: string;
  subCategory?: string;
  staffName?: string;
  advanceAction?: 'advance_given' | 'bill_against_advance' | 'advance_returned';
  advanceTransactionId?: string;
  vatStatus: VatStatus;
  vatPercentage: number;
  vatAmount: number;
  totalPaid: number;
  supplierName?: string;
  invoiceNumber?: string;
  referenceId?: string;
  status: 'posted' | 'reversed';
  journalEntries: JournalEntryLine[];
  createdBy: string;
  isDuplicate?: boolean;
  originalTransactionId?: string;
  version?: number;
  clientRequestId?: string;
  updatedAt?: string;
  updatedByDeviceId?: string;
  updatedByDeviceLabel?: string;
  syncStatus?: 'synced' | 'pending' | 'error';
  history?: {
    timestamp: string;
    action: string;
    changes: string;
  }[];
}

export interface Account {
  id: string;
  name: string;
  type: 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
  register?: string;
  active?: boolean;
}

export interface CashReconciliation {
  id: string;
  date: string;
  register: 'ticket_counter' | 'supermarket';
  expectedCash: number;
  actualCash: number;
  difference: number;
  status: 'shortage' | 'surplus' | 'matched';
  notes: string;
  recordedBy: string;
}

export interface TestResultItem {
  testNumber: number;
  title: string;
  status: 'Pass' | 'Fail' | 'Pending';
  result: string;
}

export type PayrollPaymentSourceKey =
  | 'ticket_counter'
  | 'supermarket'
  | 'bank_payment'
  | 'owner_capital';

export interface StaffMember {
  id: string;
  name: string;
  designation: string;
  monthlySalary: number;
  active: boolean;
}

export type CounterKey =
  | 'supermarket'
  | 'photo'
  | 'cafe'
  | 'juice'
  | 'popCorn'
  | 'iceCream'
  | 'necklace'
  | 'sandArt';

export interface CounterSaleRecord {
  id: string;
  date: string; // YYYY-MM-DD
  counter?: CounterKey; // Per-counter entry selection
  cashSale?: number;
  cardSale?: number;
  cardChargeRate?: number; // Card swipe (MDR) charge % deducted from cardSale; 0/unset = not yet configured
  cardCharge?: number; // Computed AED swipe charge deducted from net sales (never added)
  entryFee?: number; // Strictly Supermarket only (0 for all other counters)
  dailyWages?: number; // Strictly Supermarket only (minus from cash)
  supermarket: number;
  photo: number;
  cafe: number;
  juice: number;
  popCorn: number;
  iceCream: number;
  necklace?: number;
  sandArt?: number;
  grossTotal: number;
  guideCommission: number;
  staffCommissionRate: number;
  staffCommission: number;
  emergencyFund: number;
  pettyCashTicketToSupermarket: number; // Strictly Ticket Counter -> Supermarket Counter
  openingCarryForward?: number; // Optional manual opening/previous carry forward for Supermarket
  netCounterSales: number;
  cashHandoverTotal: number;
  notes: string;
}

export interface StaffExpenseAdvanceRecord {
  id: string;
  date: string; // YYYY-MM-DD
  staffName: string;
  register: 'ticket_counter' | 'supermarket' | 'general' | 'bank_payment';
  sourceAccount: string;
  amount: number;
  settledBillsAmount: number;
  returnedCashAmount: number;
  remainingBalance: number;
  status: 'open' | 'partially_settled' | 'settled';
  purpose: string;
  linkedTransactionId: string;
  createdBy: string;
}

