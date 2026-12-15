import { Account, TransactionType } from '../types/accounting';
import { DEFAULT_ACCOUNTS } from '../utils/accountingEngine';
import { CATEGORY_OPTIONS_BY_TYPE } from '../utils/multiEntryParser';

export const BASE_CHART_OF_ACCOUNTS: Account[] = [
  ...DEFAULT_ACCOUNTS.map((a) => ({ ...a, active: true })),
  { id: 'acc_owner_capital', name: 'Capital From Owner', type: 'equity', register: 'general', active: true },
  { id: 'acc_company_bank', name: 'Company Bank Account', type: 'asset', register: 'bank_payment', active: true },
  { id: 'acc_staff_salary', name: 'Staff Salary', type: 'expense', register: 'general', active: true },
  { id: 'acc_staff_advance', name: 'Staff Advance', type: 'expense', register: 'general', active: true },
  { id: 'acc_buggy_fuel', name: 'Buggy Fuel & Petrol', type: 'expense', register: 'ticket_counter', active: true },
  { id: 'acc_buggy_rent', name: 'Buggy Station Rent', type: 'expense', register: 'ticket_counter', active: true },
  { id: 'acc_buggy_rev', name: 'Buggy Rent Revenue', type: 'revenue', register: 'ticket_counter', active: true },
  { id: 'acc_sm_sales', name: 'Supermarket Sales Revenue', type: 'revenue', register: 'supermarket', active: true },
  { id: 'acc_sm_op_exp', name: 'Supermarket Operating Expense', type: 'expense', register: 'supermarket', active: true },
  { id: 'acc_owner_draw', name: 'Owner Personal Drawings - Faran', type: 'equity', register: 'ticket_counter', active: true },
];

export function mergeChartOfAccounts(savedAccounts: Account[]): Account[] {
  const byId = new Map<string, Account>();
  for (const acc of BASE_CHART_OF_ACCOUNTS) {
    byId.set(acc.id, { ...acc, active: acc.active !== false });
  }
  for (const acc of savedAccounts) {
    byId.set(acc.id, { ...acc, active: acc.active !== false });
  }
  return Array.from(byId.values());
}

export function getMergedCategoryOptions(
  txType: TransactionType,
  chartAccounts: Account[]
): string[] {
  const base = CATEGORY_OPTIONS_BY_TYPE[txType] || CATEGORY_OPTIONS_BY_TYPE.expense;
  const activeAccounts = chartAccounts.filter((a) => a.active !== false);

  const extra = activeAccounts
    .filter((a) => {
      if (txType === 'expense' || txType === 'shortage') return a.type === 'expense';
      if (txType === 'receipt' || txType === 'counter_collection' || txType === 'surplus') {
        return a.type === 'revenue' || a.type === 'equity';
      }
      if (txType === 'opening_balance') return a.type === 'equity';
      return true;
    })
    .map((a) => a.name.trim())
    .filter(Boolean);

  const seen = new Set<string>();
  const merged: string[] = [];
  for (const name of [...base, ...extra]) {
    const key = name.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(name);
    }
  }
  return merged;
}

export function isSalaryOrAdvanceCategory(category: string): boolean {
  const c = String(category || '').trim().toLowerCase();
  return (
    c === 'staff salary' ||
    c === 'staff advance' ||
    c === 'staff salary & advances' ||
    c.includes('salary') ||
    c.includes('staff advance')
  );
}
