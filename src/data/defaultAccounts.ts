import { Account, TransactionType } from '../types/accounting';
import { CATEGORY_OPTIONS_BY_TYPE } from '../utils/multiEntryParser';

export const DEFAULT_ACCOUNTS = [
  { id: 'acc_ticket_cash', name: 'Ticket Counter Cash', type: 'asset' as const, register: 'ticket_counter' },
  { id: 'acc_super_cash', name: 'Supermarket Cash', type: 'asset' as const, register: 'supermarket' },
  { id: 'acc_bank', name: 'Bank Account', type: 'asset' as const },
  { id: 'acc_staff_exp_advance', name: 'Staff Expense Advance Receivable', type: 'asset' as const, register: 'general' },
  { id: 'acc_cafe_coll', name: 'Café Cash Collections', type: 'revenue' as const, register: 'supermarket' },
  { id: 'acc_photo_coll', name: 'Photo Studio Collections', type: 'revenue' as const, register: 'supermarket' },
  { id: 'acc_popcorn_coll', name: 'Popcorn Collections', type: 'revenue' as const, register: 'supermarket' },
  { id: 'acc_ice_coll', name: 'Ice Cream Collections', type: 'revenue' as const, register: 'supermarket' },
  { id: 'acc_juice_coll', name: 'Juice Collections', type: 'revenue' as const, register: 'supermarket' },
  { id: 'acc_neck_coll', name: 'Necklace Collections', type: 'revenue' as const, register: 'supermarket' },
  { id: 'acc_inter_reg', name: 'Inter-Register Transfer Account', type: 'asset' as const },
  { id: 'acc_equity', name: 'Opening Balance Equity', type: 'equity' as const },
  { id: 'acc_shortage', name: 'Cash Shortage Adjustment', type: 'expense' as const },
  { id: 'acc_surplus', name: 'Cash Surplus Adjustment', type: 'revenue' as const },
  { id: 'acc_exp_general', name: 'General & Grocery Expenses', type: 'expense' as const },
  { id: 'acc_exp_sugar', name: 'Sugar & Supplies Expense', type: 'expense' as const },
  { id: 'acc_exp_water', name: 'Utilities & Water Expense', type: 'expense' as const },
  { id: 'acc_exp_cafe', name: 'Café Operating Expense', type: 'expense' as const },
];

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

export const STAFF_EXPENSE_ADVANCE_CATEGORY = 'Staff Expense Advance Receivable';

export const EXPENSE_SUBCATEGORIES_BY_CATEGORY: Record<string, string[]> = {
  'Staff Expense Advance Receivable': [
    'Official Expense Advance',
    'Operational Purchase Advance',
    'Petty Expense Advance',
    'Buggy Fuel & Workshop Advance',
    'Café & Kitchen Purchase Advance',
    'Camp & Superstore Supplies Advance',
    'Advance Given to Staff',
    'Unspent Advance Returned',
    'Excess Spent Reimbursement',
  ],
  'Staff Expense Advance': [
    'Advance Given to Staff',
    'Unspent Advance Returned',
    'Excess Spent Reimbursement',
  ],
  'Staff Advances & Withdrawals': [
    'Advance Given to Staff',
    'Unspent Advance Returned',
    'Staff Withdrawal (Bill Pending)',
  ],
  'Café Expenses': [
    'Vegetables & Kitchen Items',
    'Milk, Coffee & Tea',
    'Bread, Buns & Snacks',
    'Disposable Cups & Packaging',
    'Café Equipment & Maintenance',
    'Water & Ice',
  ],
  'Supermarket Operating Expense': [
    'Stock & Inventory Purchase',
    'Cleaning Supplies & Tissues',
    'Beverages & Cigarettes',
    'Bags & Packaging',
    'Counter & Display Maintenance',
    'Petty Cash Purchases',
  ],
  'Supermarket Expense': [
    'Stock & Inventory Purchase',
    'Cleaning Supplies & Tissues',
    'Petty Cash Purchases',
    'Other Supermarket Expense',
  ],
  'Supermarket Petty Cash': [
    'Daily Store Supplies',
    'Staff Refreshments',
    'Small Repairs & Misc',
  ],
  'Buggy Fuel & Petrol': [
    'Quad / Buggy Petrol',
    'Diesel Fuel',
    'Engine Oil & Lubricants',
    'Generator Fuel',
  ],
  'Buggy Petrol': [
    'Quad / Buggy Petrol',
    'Diesel Fuel',
    'Engine Oil & Lubricants',
  ],
  'Buggy Repairs & Maintenance': [
    'Spare Parts & Belts',
    'Tyres & Tubes',
    'Workshop Labor & Service',
    'Welding & Chassis Repair',
    'Electrical & Battery',
  ],
  'Buggy Repair Maintenance': [
    'Spare Parts & Belts',
    'Tyres & Tubes',
    'Workshop Labor & Service',
  ],
  'Buggy Station Rent': [
    'Monthly Station Rent',
    'Advance Rent Payment',
    'Rent Balance Payback',
  ],
  'Buggy Station Rent (Advance)': ['Advance Rent Payment'],
  'Buggy Station Rent (Payback)': ['Rent Payback / Settlement'],
  'Buggy Station Maintenance': [
    'Camp & Track Upkeep',
    'Lighting & Generator',
    'Safety Gear & Helmets',
  ],
  'Photo Studio Supplies': [
    'Printer Paper & Ink Rolls',
    'Photo Folders & Frames',
    'Camera & Studio Repairs',
  ],
  'Studio Expense': [
    'Printer Paper & Ink Rolls',
    'Photo Folders & Frames',
    'Studio Upkeep',
  ],
  'Utilities & Water': [
    'Drinking Water',
    'Water Tanker Supply',
    'Electricity / DEWA',
    'Internet & Telecom',
  ],
  'Printing & Stationery': [
    'Ticket & Voucher Books',
    'Signage & Banners',
    'Office Stationery',
  ],
  'Staff Salary': [
    'Monthly Basic Salary',
    'Overtime & Bonus',
    'Settlement Payout',
  ],
  'Staff Advance': [
    'Salary Deduction Advance',
    'Emergency Salary Advance',
  ],
  'Marketing & Customer Reviews': [
    'Customer Review Incentives',
    'Guide & Commission Promo',
    'Social Media & Marketing',
  ],
  'Recovery & Towing Charges': [
    'Desert Buggy Recovery',
    'External Towing Truck',
  ],
  'Tripa Vehicle Expense': [
    'Tripa Car Payment',
    'Tripa Fuel',
    'Tripa Repairs & Service',
  ],
  Water: ['Drinking Water', 'Water Tanker Supply', 'Café / Camp Water'],
  Vegetable: ['Café Vegetables', 'Kitchen & Camp Produce'],
  Printing: ['Tickets & Receipt Books', 'Banners & Flyers', 'Office Printing'],
  Review: ['Customer Review Payout', 'Staff Review Bonus'],
  'Damage Charges': [
    'Advance Given to Staff',
    'Bills Submitted Against Advance',
    'Damage Charge (Paid to Staff)',
    'Damage Repair / Replacement',
    'Unspent Advance Returned',
  ],
  Miscellaneous: ['Advance Pending Bills', 'Petty Sundries', 'Staff Welfare', 'Other Expense'],
  'General Expenses': ['Advance Pending Bills', 'Petty Cash Sundries', 'Camp Maintenance', 'Other Expense'],
};

const DEFAULT_FALLBACK_SUBCATEGORIES = [
  'Direct Purchase / Bill Paid',
  'Advance Given to Staff',
  'Bills Submitted Against Advance',
  'Petty Cash Misc',
];

export function getExpenseSubCategoryOptions(
  category: string,
  extraSubCategories: string[] = []
): string[] {
  const cleanCat = String(category || '').trim();
  const exact = EXPENSE_SUBCATEGORIES_BY_CATEGORY[cleanCat];
  let base: string[] = exact ? [...exact] : [];

  if (base.length === 0 && cleanCat) {
    const lower = cleanCat.toLowerCase();
    const matchedKey = Object.keys(EXPENSE_SUBCATEGORIES_BY_CATEGORY).find(
      (k) => k.toLowerCase() === lower
    );
    if (matchedKey) {
      base = [...EXPENSE_SUBCATEGORIES_BY_CATEGORY[matchedKey]];
    }
  }

  if (base.length === 0) {
    base = [...DEFAULT_FALLBACK_SUBCATEGORIES];
  }

  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of [...base, ...extraSubCategories]) {
    const trimmed = String(item || '').trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(trimmed);
    }
  }
  return result;
}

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
  if (isExpenseAdvanceCategory(category)) return false;
  const c = String(category || '').trim().toLowerCase();
  return (
    c === 'staff salary' ||
    c === 'staff advance' ||
    c === 'staff salary & advances' ||
    c.includes('salary') ||
    c.includes('staff advance')
  );
}

export function isExpenseAdvanceCategory(category: string): boolean {
  const c = String(category || '').trim().toLowerCase();
  return (
    c === 'staff expense advance receivable' ||
    c === 'staff expense advance' ||
    c === 'staff advances & withdrawals' ||
    c.includes('expense advance')
  );
}

export function isDamageChargeCategory(category: string): boolean {
  const c = String(category || '').trim().toLowerCase();
  if (
    c.includes('received') ||
    c.includes('income') ||
    c.includes('revenue') ||
    c.includes('collection')
  ) {
    return false;
  }
  return c.includes('damage charge') || c.includes('damage fee') || c === 'damage';
}

/**
 * Returns true ONLY when an employee name should be displayed on a transaction:
 *  - Official Expense Advance (`subCategory` contains "official expense advance",
 *    or `category` is "Official Expense Advance", or `Staff Expense Advance Receivable`
 *    / `Staff Expense Advance` with an empty/Official Expense Advance/Unspent Advance Returned sub-category)
 *  - Staff Salary & Advances / Staff Salary / Staff Advance
 *
 * All other advances (e.g. `Advance Given to Staff` under Buggy Damage Charges,
 * `Petty Expense Advance`, general expenses, bills, or Damage Charges Received)
 * do not display an employee name.
 */
export function shouldShowEmployeeName(tx: {
  category?: string;
  subCategory?: string;
  sourceAccount?: string;
  targetAccount?: string;
}): boolean {
  const cat = String(tx.category || '').trim().toLowerCase();
  const sub = String(tx.subCategory || '').trim().toLowerCase();

  if (
    cat.includes('damage charges received') ||
    sub.includes('damage charges received') ||
    (cat.includes('damage') &&
      (cat.includes('received') ||
        cat.includes('income') ||
        cat.includes('revenue') ||
        cat.includes('collection')))
  ) {
    return false;
  }

  // Staff Salary & Advances / Staff Salary / Staff Advance
  if (isSalaryOrAdvanceCategory(cat)) {
    return true;
  }

  // Official Expense Advance only
  if (sub.includes('official expense advance') || cat === 'official expense advance') {
    return true;
  }

  if (
    (cat === 'staff expense advance receivable' || cat === 'staff expense advance') &&
    (!sub || sub === 'official expense advance' || sub === 'unspent advance returned')
  ) {
    return true;
  }

  return false;
}

/**
 * Returns the displayable employee name for a transaction, or '' when hidden.
 */
export function getVisibleStaffName(tx: {
  staffName?: string;
  category?: string;
  subCategory?: string;
  sourceAccount?: string;
  targetAccount?: string;
}): string {
  const name = String(tx.staffName || '').trim();
  if (!name) return '';
  return shouldShowEmployeeName(tx) ? name : '';
}

/**
 * Returns the displayable staff/vendor label for reports & exports without leaking
 * hidden employee names via mirrored `supplierName`.
 */
export function getVisiblePartyLabel(tx: {
  staffName?: string;
  supplierName?: string;
  category?: string;
  subCategory?: string;
  sourceAccount?: string;
  targetAccount?: string;
}): string {
  const visibleStaff = getVisibleStaffName(tx);
  const rawStaff = String(tx.staffName || '').trim();
  const rawSupplier = String(tx.supplierName || '').trim();
  const safeSupplier =
    rawSupplier && rawSupplier !== rawStaff
      ? rawSupplier
      : visibleStaff
        ? rawSupplier
        : '';
  return [visibleStaff, safeSupplier !== visibleStaff ? safeSupplier : '']
    .filter(Boolean)
    .join(' · ');
}
