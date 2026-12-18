import { PayrollPaymentSourceKey, StaffMember, Transaction } from '../types/accounting';
import { isExpenseAdvanceCategory } from './defaultAccounts';

export interface PayrollPaymentSourceOption {
  key: PayrollPaymentSourceKey;
  label: string;
  shortLabel: string;
  register: Transaction['register'];
  sourceAccount: string;
}

export const PAYROLL_PAYMENT_SOURCES: PayrollPaymentSourceOption[] = [
  {
    key: 'ticket_counter',
    label: 'Ticket Counter Cash',
    shortLabel: 'Ticket Counter',
    register: 'ticket_counter',
    sourceAccount: 'Ticket Counter Cash',
  },
  {
    key: 'supermarket',
    label: 'Supermarket Cash',
    shortLabel: 'Supermarket',
    register: 'supermarket',
    sourceAccount: 'Supermarket Cash',
  },
  {
    key: 'bank_payment',
    label: 'Bank Account',
    shortLabel: 'Bank Account',
    register: 'bank_payment',
    sourceAccount: 'Company Bank Account',
  },
  {
    key: 'owner_capital',
    label: 'Capital From Owner',
    shortLabel: 'Owner Capital',
    register: 'general',
    sourceAccount: 'Capital From Owner',
  },
];

export const DEFAULT_DESIGNATION_SUGGESTIONS: string[] = [
  'Manager',
  'Supervisor',
  'Cashier',
  'Buggy Guide',
  'Mechanic',
  'Driver',
  'Café Staff',
  'Photographer',
  'Supermarket Staff',
  'Cleaner / Helper',
  'Accounts / Admin',
];

export const DEFAULT_STAFF_LIST: StaffMember[] = [
  { id: 'staff_01', name: 'Awal Khan', designation: '', monthlySalary: 0, active: true },
  { id: 'staff_02', name: 'Noman Khan', designation: '', monthlySalary: 0, active: true },
  { id: 'staff_03', name: 'Sajid', designation: '', monthlySalary: 0, active: true },
  { id: 'staff_04', name: 'Sourav', designation: '', monthlySalary: 0, active: true },
  { id: 'staff_05', name: 'Kapil', designation: '', monthlySalary: 0, active: true },
  { id: 'staff_06', name: 'Sami Ullah', designation: '', monthlySalary: 0, active: true },
  { id: 'staff_07', name: 'Baidar Ullah', designation: '', monthlySalary: 0, active: true },
  { id: 'staff_08', name: 'Qasim', designation: '', monthlySalary: 0, active: true },
  { id: 'staff_09', name: 'Naveed', designation: '', monthlySalary: 0, active: true },
  { id: 'staff_10', name: 'Asim', designation: '', monthlySalary: 0, active: true },
  { id: 'staff_11', name: 'Muhammad', designation: '', monthlySalary: 0, active: true },
  { id: 'staff_12', name: 'Sohail', designation: '', monthlySalary: 0, active: true },
  { id: 'staff_13', name: 'Shabir', designation: '', monthlySalary: 0, active: true },
  { id: 'staff_14', name: 'Sachu', designation: '', monthlySalary: 0, active: true },
  { id: 'staff_15', name: 'Muhammad (2)', designation: '', monthlySalary: 0, active: true },
  { id: 'staff_16', name: 'Zahir', designation: '', monthlySalary: 0, active: true },
];

export function isPayrollTransaction(tx: Transaction): boolean {
  if (!tx || tx.type !== 'expense') return false;
  if (tx.advanceAction || tx.advanceTransactionId) return false;
  if (
    isExpenseAdvanceCategory(tx.category) ||
    isExpenseAdvanceCategory(tx.sourceAccount) ||
    isExpenseAdvanceCategory(tx.targetAccount)
  ) {
    return false;
  }
  const cat = String(tx.category || '').trim().toLowerCase();
  if (cat === 'staff advances & withdrawals') return false;
  return (
    cat === 'staff salary' ||
    cat === 'staff advance' ||
    cat === 'staff salary & advances' ||
    cat.includes('salary') ||
    cat.includes('staff advance')
  );
}

export function getPayrollPaymentSourceKey(tx: Transaction): PayrollPaymentSourceKey {
  const src = String(tx.sourceAccount || '').toLowerCase();
  if (src.includes('owner') || src.includes('capital') || tx.register === 'general') {
    return 'owner_capital';
  }
  if (tx.register === 'bank_payment' || src.includes('bank')) {
    return 'bank_payment';
  }
  if (tx.register === 'supermarket') {
    return 'supermarket';
  }
  return 'ticket_counter';
}

export function getPayrollPaymentSourceOption(
  key: PayrollPaymentSourceKey
): PayrollPaymentSourceOption {
  return (
    PAYROLL_PAYMENT_SOURCES.find((s) => s.key === key) || PAYROLL_PAYMENT_SOURCES[0]
  );
}

export function mergeStaffDirectory(savedStaff: StaffMember[]): StaffMember[] {
  const byId = new Map<string, StaffMember>();
  for (const s of DEFAULT_STAFF_LIST) {
    byId.set(s.id, { ...s });
  }
  for (const s of savedStaff) {
    byId.set(s.id, { ...s });
  }
  return Array.from(byId.values());
}
