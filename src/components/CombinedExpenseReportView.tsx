import React, { useMemo, useState } from 'react';
import {
  StaffExpenseAdvanceRecord,
  StaffMember,
  Transaction,
} from '../types/accounting';
import {
  AlertTriangle,
  BarChart3,
  ReceiptText,
  Calendar,
  Tag,
  Layers,
  Coins,
  Edit3,
  Search,
  RotateCcw,
  Printer,
  FileSpreadsheet,
  FileText,
  ArrowUpDown,
  List,
  Store,
  TrendingUp,
  Truck,
  Users,
  X,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { matchesAmountQuery } from '../utils/accountingEngine';
import { getVisiblePartyLabel } from '../data/defaultAccounts';
import {
  ReportDatePreset,
  formatRegisterLabel,
  getReportDatePresetRange,
  triggerCsvDownload,
} from '../utils/reportingEngine';
import {
  computeStaffAdvanceLedger,
  isAdvanceGivenTx,
  isBillAgainstAdvanceTx,
  isTrackOnlyAdvanceTx,
} from '../utils/staffExpenseAdvances';

interface CombinedExpenseReportViewProps {
  transactions: Transaction[];
  staffMembers?: StaffMember[];
  staffExpenseAdvances?: StaffExpenseAdvanceRecord[];
  onOpenEditModal?: (tx: Transaction) => void;
  onSelectReport?: (tabId: string) => void;
}

type ReportTab = 'summary' | 'daily' | 'entries' | 'advances';
type SortDir = 'asc' | 'desc';

const DATE_PRESETS: Array<{ id: ReportDatePreset; label: string }> = [
  { id: 'all', label: 'All Dates' },
  { id: 'today', label: 'Today' },
  { id: 'last_7_days', label: 'Last 7 Days' },
  { id: 'this_month', label: 'This Month' },
  { id: 'last_month', label: 'Last Month' },
];

const fmtMoney = (n: number): string =>
  (Number(n) || 0).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const escapeCsv = (value: string | number | undefined | null): string => {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
};

export const CombinedExpenseReportView: React.FC<CombinedExpenseReportViewProps> = ({
  transactions,
  staffMembers = [],
  staffExpenseAdvances = [],
  onOpenEditModal,
  onSelectReport,
}) => {
  const [datePreset, setDatePreset] = useState<ReportDatePreset>('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [selectedSubCategory, setSelectedSubCategory] = useState('all');
  const [selectedRegister, setSelectedRegister] = useState('all');
  const [selectedStaff, setSelectedStaff] = useState('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [amountQuery, setAmountQuery] = useState('');
  const [activeTab, setActiveTab] = useState<ReportTab>('summary');

  const [subSort, setSubSort] = useState<{ key: 'category' | 'subCategory' | 'count' | 'amount'; dir: SortDir }>({
    key: 'amount',
    dir: 'desc',
  });
  const [dailySort, setDailySort] = useState<{
    key: 'date' | 'count' | 'cashOutTotal' | 'billSettledTotal' | 'total';
    dir: SortDir;
  }>({ key: 'date', dir: 'desc' });
  const [entrySort, setEntrySort] = useState<{
    key: 'date' | 'register' | 'category' | 'staff' | 'amount';
    dir: SortDir;
  }>({ key: 'date', dir: 'desc' });

  const handlePresetClick = (preset: ReportDatePreset) => {
    setDatePreset(preset);
    const range = getReportDatePresetRange(preset);
    setStartDate(range.startDate);
    setEndDate(range.endDate);
  };

  const handleResetFilters = () => {
    setDatePreset('all');
    setStartDate('');
    setEndDate('');
    setSelectedCategory('all');
    setSelectedSubCategory('all');
    setSelectedRegister('all');
    setSelectedStaff('all');
    setSearchTerm('');
    setAmountQuery('');
  };

  const hasActiveFilters =
    Boolean(startDate) ||
    Boolean(endDate) ||
    selectedCategory !== 'all' ||
    selectedSubCategory !== 'all' ||
    selectedRegister !== 'all' ||
    selectedStaff !== 'all' ||
    Boolean(searchTerm.trim()) ||
    Boolean(amountQuery.trim());

  // Business Expenses ONLY (Direct expenses + Actual bills submitted against operational advances).
  // Operational Staff Expense Advance issuances are Asset Receivables, NOT Expenses.
  const expenseTransactions = useMemo(
    () =>
      transactions.filter(
        (t) => t.type === 'expense' && t.status === 'posted' && !isAdvanceGivenTx(t)
      ),
    [transactions]
  );

  const advanceLedger = useMemo(
    () => computeStaffAdvanceLedger(transactions, staffMembers, staffExpenseAdvances),
    [transactions, staffMembers, staffExpenseAdvances]
  );

  const categories = useMemo(
    () => Array.from(new Set(expenseTransactions.map((t) => t.category))).sort(),
    [expenseTransactions]
  );

  const subCategories = useMemo(
    () =>
      Array.from(
        new Set(
          expenseTransactions
            .filter((t) => selectedCategory === 'all' || t.category === selectedCategory)
            .map((t) => t.subCategory || '')
            .filter(Boolean)
        )
      ).sort(),
    [expenseTransactions, selectedCategory]
  );

  const staffOptions = useMemo(() => {
    const names = new Set<string>();
    staffMembers.forEach((s) => {
      if (s.name?.trim()) names.add(s.name.trim());
    });
    expenseTransactions.forEach((t) => {
      if (t.staffName?.trim()) names.add(t.staffName.trim());
    });
    advanceLedger.staffSummaries.forEach((s) => {
      if (s.staffName?.trim()) names.add(s.staffName.trim());
    });
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [staffMembers, expenseTransactions, advanceLedger.staffSummaries]);

  const txById = useMemo(() => {
    const map = new Map<string, Transaction>();
    transactions.forEach((t) => map.set(t.id, t));
    return map;
  }, [transactions]);

  const filteredExpenses = useMemo(() => {
    const q = searchTerm.trim().toLowerCase().replace(/,/g, '');
    const staffKey = selectedStaff !== 'all' ? selectedStaff.trim().toLowerCase() : '';

    return expenseTransactions.filter((t) => {
      if (selectedCategory !== 'all' && t.category !== selectedCategory) return false;
      if (
        selectedSubCategory !== 'all' &&
        (t.subCategory || '') !== selectedSubCategory
      ) {
        return false;
      }
      if (selectedRegister !== 'all' && t.register !== selectedRegister) return false;
      if (startDate && t.date < startDate) return false;
      if (endDate && t.date > endDate) return false;
      if (staffKey) {
        const txStaff = String(t.staffName || '').trim().toLowerCase();
        const txSup = String(t.supplierName || '').trim().toLowerCase();
        if (txStaff !== staffKey && txSup !== staffKey) return false;
      }
      const amt = Number(t.totalPaid || t.amount) || 0;
      if (amountQuery.trim() && !matchesAmountQuery(amt, amountQuery)) return false;
      if (q) {
        const hay = `${t.description || ''} ${t.category || ''} ${t.subCategory || ''} ${t.staffName || ''} ${t.supplierName || ''} ${t.invoiceNumber || ''} ${t.advanceTransactionId || ''} ${t.referenceId || ''} ${amt} ${amt.toFixed(2)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    expenseTransactions,
    selectedCategory,
    selectedSubCategory,
    selectedRegister,
    selectedStaff,
    startDate,
    endDate,
    searchTerm,
    amountQuery,
  ]);

  const directCashAndBankTotal = useMemo(
    () =>
      filteredExpenses
        .filter((t) => !isBillAgainstAdvanceTx(t))
        .reduce((acc, t) => acc + (Number(t.totalPaid || t.amount) || 0), 0),
    [filteredExpenses]
  );

  const settledBillsTotal = useMemo(
    () =>
      filteredExpenses
        .filter((t) => isBillAgainstAdvanceTx(t))
        .reduce((acc, t) => acc + (Number(t.totalPaid || t.amount) || 0), 0),
    [filteredExpenses]
  );

  // Separate cash-issued operational advances from Track-Only memos
  const { advanceGivenCashTotal, trackOnlyAdvanceTotal } = useMemo(() => {
    const staffKey = selectedStaff !== 'all' ? selectedStaff.trim().toLowerCase() : '';
    let cashTotal = 0;
    let trackTotal = 0;

    transactions.forEach((t) => {
      if (t.status !== 'posted' || !isAdvanceGivenTx(t)) return;
      if (selectedRegister !== 'all' && t.register !== selectedRegister) return;
      if (startDate && t.date < startDate) return;
      if (endDate && t.date > endDate) return;
      if (staffKey && String(t.staffName || '').trim().toLowerCase() !== staffKey) return;
      const amt = Number(t.totalPaid || t.amount) || 0;
      if (amountQuery.trim() && !matchesAmountQuery(amt, amountQuery)) return;
      if (isTrackOnlyAdvanceTx(t)) {
        trackTotal += amt;
      } else {
        cashTotal += amt;
      }
    });

    return { advanceGivenCashTotal: cashTotal, trackOnlyAdvanceTotal: trackTotal };
  }, [transactions, selectedRegister, selectedStaff, startDate, endDate, amountQuery]);

  // Total operational expenses = direct expenses + settled bills against advances
  const totalOperationalExpenseAmount = directCashAndBankTotal + settledBillsTotal;
  const averageExpenseAmount =
    filteredExpenses.length > 0 ? totalOperationalExpenseAmount / filteredExpenses.length : 0;

  // Filtered staff advance summaries and records for the Advance Balances tab
  const filteredStaffSummaries = useMemo(() => {
    if (selectedStaff === 'all') return advanceLedger.staffSummaries;
    const key = selectedStaff.trim().toLowerCase();
    return advanceLedger.staffSummaries.filter(
      (s) => s.staffName.trim().toLowerCase() === key
    );
  }, [advanceLedger.staffSummaries, selectedStaff]);

  const filteredAdvanceRecords = useMemo(() => {
    const staffKey = selectedStaff !== 'all' ? selectedStaff.trim().toLowerCase() : '';
    const q = searchTerm.trim().toLowerCase().replace(/,/g, '');
    return advanceLedger.allAdvanceRecords.filter((adv) => {
      if (staffKey && adv.staffName.trim().toLowerCase() !== staffKey) return false;
      if (selectedRegister !== 'all' && adv.tx.register !== selectedRegister) return false;
      if (startDate && adv.tx.date < startDate) return false;
      if (endDate && adv.tx.date > endDate) return false;
      if (amountQuery.trim() && !matchesAmountQuery(adv.advanceAmount, amountQuery)) {
        return false;
      }
      if (q) {
        const hay = `${adv.id} ${adv.staffName} ${adv.subCategory} ${adv.billSubCategories.join(' ')} ${adv.tx.description || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    advanceLedger.allAdvanceRecords,
    selectedStaff,
    selectedRegister,
    startDate,
    endDate,
    searchTerm,
    amountQuery,
  ]);

  const openReceivableCardTotal = useMemo(() => {
    if (selectedStaff === 'all') return advanceLedger.totals.totalRemainingWithStaff;
    return filteredStaffSummaries.reduce((acc, s) => acc + s.remainingBalance, 0);
  }, [selectedStaff, advanceLedger.totals.totalRemainingWithStaff, filteredStaffSummaries]);

  const openReceivableHolderCount = useMemo(() => {
    if (selectedStaff === 'all') return advanceLedger.totals.activeHoldersCount;
    return filteredStaffSummaries.filter((s) => Math.abs(s.remainingBalance) > 0.005).length;
  }, [selectedStaff, advanceLedger.totals.activeHoldersCount, filteredStaffSummaries]);

  // Group by date for Daily Expense Report
  const dailyRows = useMemo(() => {
    const map: {
      [date: string]: {
        date: string;
        total: number;
        cashOutTotal: number;
        billSettledTotal: number;
        count: number;
        items: Transaction[];
      };
    } = {};

    filteredExpenses.forEach((t) => {
      const amt = Number(t.totalPaid || t.amount) || 0;
      if (!map[t.date]) {
        map[t.date] = {
          date: t.date,
          total: 0,
          cashOutTotal: 0,
          billSettledTotal: 0,
          count: 0,
          items: [],
        };
      }
      map[t.date].total += amt;
      if (isBillAgainstAdvanceTx(t)) {
        map[t.date].billSettledTotal += amt;
      } else {
        map[t.date].cashOutTotal += amt;
      }
      map[t.date].count += 1;
      map[t.date].items.push(t);
    });

    const rows = Object.values(map);
    rows.sort((a, b) => {
      const mul = dailySort.dir === 'asc' ? 1 : -1;
      if (dailySort.key === 'date') return a.date.localeCompare(b.date) * mul;
      return (a[dailySort.key] - b[dailySort.key]) * mul;
    });
    return rows;
  }, [filteredExpenses, dailySort]);

  // Category & Sub-Category aggregations
  const categoryRows = useMemo(() => {
    const map = new Map<string, { category: string; amount: number; count: number }>();
    filteredExpenses.forEach((t) => {
      const amt = Number(t.totalPaid || t.amount) || 0;
      const cur = map.get(t.category) || { category: t.category, amount: 0, count: 0 };
      cur.amount += amt;
      cur.count += 1;
      map.set(t.category, cur);
    });
    return Array.from(map.values()).sort((a, b) => b.amount - a.amount);
  }, [filteredExpenses]);

  const sortedSubCategoryRows = useMemo(() => {
    const map = new Map<
      string,
      { category: string; subCategory: string; amount: number; count: number }
    >();
    filteredExpenses.forEach((t) => {
      const amt = Number(t.totalPaid || t.amount) || 0;
      const subLabel = t.subCategory || 'General / Unspecified';
      const compositeKey = `${t.category}|||${subLabel}`;
      const cur = map.get(compositeKey) || {
        category: t.category,
        subCategory: subLabel,
        amount: 0,
        count: 0,
      };
      cur.amount += amt;
      cur.count += 1;
      map.set(compositeKey, cur);
    });
    const rows = Array.from(map.values());
    rows.sort((a, b) => {
      const mul = subSort.dir === 'asc' ? 1 : -1;
      if (subSort.key === 'category') return a.category.localeCompare(b.category) * mul;
      if (subSort.key === 'subCategory') return a.subCategory.localeCompare(b.subCategory) * mul;
      return (a[subSort.key] - b[subSort.key]) * mul;
    });
    return rows;
  }, [filteredExpenses, subSort]);

  const sortedEntries = useMemo(() => {
    const rows = [...filteredExpenses];
    rows.sort((a, b) => {
      const mul = entrySort.dir === 'asc' ? 1 : -1;
      if (entrySort.key === 'date') {
        const d = a.date.localeCompare(b.date);
        return (d !== 0 ? d : String(a.timestamp || '').localeCompare(String(b.timestamp || ''))) * mul;
      }
      if (entrySort.key === 'register') {
        return formatRegisterLabel(a.register).localeCompare(formatRegisterLabel(b.register)) * mul;
      }
      if (entrySort.key === 'category') {
        return (a.category || '').localeCompare(b.category || '') * mul;
      }
      if (entrySort.key === 'staff') {
        return (a.staffName || a.supplierName || '').localeCompare(b.staffName || b.supplierName || '') * mul;
      }
      const amtA = Number(a.totalPaid || a.amount) || 0;
      const amtB = Number(b.totalPaid || b.amount) || 0;
      return (amtA - amtB) * mul;
    });
    return rows;
  }, [filteredExpenses, entrySort]);

  const toggleSubSort = (key: 'category' | 'subCategory' | 'count' | 'amount') => {
    setSubSort((prev) =>
      prev.key === key ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'category' || key === 'subCategory' ? 'asc' : 'desc' }
    );
  };

  const toggleDailySort = (
    key: 'date' | 'count' | 'cashOutTotal' | 'billSettledTotal' | 'total'
  ) => {
    setDailySort((prev) =>
      prev.key === key ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'desc' }
    );
  };

  const toggleEntrySort = (
    key: 'date' | 'register' | 'category' | 'staff' | 'amount'
  ) => {
    setEntrySort((prev) =>
      prev.key === key ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'date' || key === 'amount' ? 'desc' : 'asc' }
    );
  };

  const handleDrillToDate = (date: string) => {
    setDatePreset('all');
    setStartDate(date);
    setEndDate(date);
    setActiveTab('entries');
  };

  const handleExportCsv = () => {
    const headers = [
      'Date',
      'Register',
      'Category',
      'Sub-Category',
      'Staff / Supplier',
      'Type',
      'Advance ID Ref',
      'Invoice #',
      'Description',
      'Total Paid (AED)',
    ];
    const lines = [headers.map(escapeCsv).join(',')];
    sortedEntries.forEach((t) => {
      const amt = Number(t.totalPaid || t.amount) || 0;
      lines.push(
        [
          t.date,
          isBillAgainstAdvanceTx(t) && t.register === 'general'
            ? 'Settled vs Advance ID'
            : formatRegisterLabel(t.register),
          t.category,
          t.subCategory || 'General',
          getVisiblePartyLabel(t),
          isBillAgainstAdvanceTx(t) ? 'Settled vs Advance' : 'Direct Expense',
          isBillAgainstAdvanceTx(t) ? t.advanceTransactionId || 'Unlinked' : '',
          t.invoiceNumber || '',
          t.description,
          amt.toFixed(2),
        ]
          .map(escapeCsv)
          .join(',')
      );
    });
    const stamp = new Date().toISOString().split('T')[0];
    triggerCsvDownload(lines.join('\r\n'), `Combined_Expense_Report_${stamp}.csv`);
  };

  const handleExportCombinedReport = () => {
    const wb = XLSX.utils.book_new();
    const rows = sortedEntries.map((t) => ({
      Date: t.date,
      Register:
        isBillAgainstAdvanceTx(t) && t.register === 'general'
          ? 'Settled vs Advance ID'
          : formatRegisterLabel(t.register),
      Category: t.category,
      'Sub-Category': t.subCategory || 'General',
      'Staff / Supplier': getVisiblePartyLabel(t) || 'N/A',
      'Advance ID Ref': isBillAgainstAdvanceTx(t)
        ? t.advanceTransactionId || 'Unlinked'
        : 'Direct Expense',
      Description: t.description,
      'Invoice #': t.invoiceNumber || 'N/A',
      'Total Paid (AED)': Number((Number(t.totalPaid || t.amount) || 0).toFixed(2)),
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Combined Expenses');

    const dailyExport = dailyRows.map((d) => ({
      Date: d.date,
      Entries: d.count,
      'Direct Cash & Bank (AED)': Number(d.cashOutTotal.toFixed(2)),
      'Settled vs Advance (AED)': Number(d.billSettledTotal.toFixed(2)),
      'Daily Total (AED)': Number(d.total.toFixed(2)),
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(dailyExport), 'Daily Summary');

    const subRows = sortedSubCategoryRows.map((s) => ({
      Category: s.category,
      'Sub-Category': s.subCategory,
      Entries: s.count,
      'Share %': totalOperationalExpenseAmount > 0 ? Number(((s.amount / totalOperationalExpenseAmount) * 100).toFixed(1)) : 0,
      'Total Amount (AED)': Number(s.amount.toFixed(2)),
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(subRows), 'Sub-Category Summary');

    if (filteredStaffSummaries.length > 0) {
      const empRows = filteredStaffSummaries.map((s) => ({
        'Employee Name': s.staffName,
        'Advance Count': s.advanceCount,
        'Bills Submitted Count': s.billCount,
        'Advance Paid (AED)': s.advanceGiven,
        'Bills Deducted (AED)': s.billsSubmitted,
        'Cash Returned (AED)': s.cashReturned,
        'Remaining Balance (AED)': s.remainingBalance,
        'Last Activity': s.lastActivityDate,
      }));
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(empRows),
        'Advance Balance by Employee'
      );
    }

    if (filteredAdvanceRecords.length > 0) {
      const advRows = filteredAdvanceRecords.map((a) => ({
        'Advance ID': a.id,
        Date: a.tx.date,
        'Staff Name': a.staffName,
        'Advance Sub-Category': a.subCategory,
        'Track Only': isTrackOnlyAdvanceTx(a.tx) ? 'Yes' : 'No',
        'Bill Sub-Categories': a.billSubCategories.join(', ') || 'Pending',
        'Advance Issued (AED)': a.advanceAmount,
        'Actual Bills Settled (AED)': a.settledBills,
        'Unspent Cash Returned (AED)': a.cashReturned,
        'Open Receivable Balance (AED)': a.remainingBalance,
        Status: a.status,
      }));
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(advRows),
        'Staff Expense Advances'
      );
    }

    XLSX.writeFile(
      wb,
      `Combined_Expense_Report_${new Date().toISOString().split('T')[0]}.xlsx`
    );
  };

  const dailyTotals = useMemo(
    () =>
      dailyRows.reduce(
        (acc, d) => ({
          count: acc.count + d.count,
          cashOutTotal: acc.cashOutTotal + d.cashOutTotal,
          billSettledTotal: acc.billSettledTotal + d.billSettledTotal,
          total: acc.total + d.total,
        }),
        { count: 0, cashOutTotal: 0, billSettledTotal: 0, total: 0 }
      ),
    [dailyRows]
  );

  const advanceTotals = useMemo(
    () =>
      filteredAdvanceRecords.reduce(
        (acc, a) => ({
          issued: acc.issued + a.advanceAmount,
          settled: acc.settled + a.settledBills,
          returned: acc.returned + a.cashReturned,
          balance: acc.balance + a.remainingBalance,
        }),
        { issued: 0, settled: 0, returned: 0, balance: 0 }
      ),
    [filteredAdvanceRecords]
  );

  const dateRangeLabel =
    startDate && endDate
      ? startDate === endDate
        ? startDate
        : `${startDate} to ${endDate}`
      : startDate
        ? `From ${startDate}`
        : endDate
          ? `Through ${endDate}`
          : 'All Dates';

  return (
    <div className="space-y-5">
      {onSelectReport && (
        <div className="bg-white rounded-2xl border border-slate-200 p-2 overflow-x-auto print:hidden">
          <div className="flex items-center gap-1 min-w-max">
            {[
              { id: 'comprehensive_report', label: 'Comprehensive', icon: BarChart3 },
              { id: 'combined_expenses', label: 'Combined Expenses', icon: ReceiptText },
              { id: 'report_pnl', label: 'Profit & Loss', icon: TrendingUp },
              { id: 'report_counter_sales', label: 'Counter Sales', icon: Store },
              { id: 'report_payroll_advances', label: 'Payroll & Advances', icon: Users },
              { id: 'report_vat', label: 'VAT & Tax', icon: Coins },
              { id: 'report_suppliers', label: 'Suppliers', icon: Truck },
              { id: 'report_exceptions', label: 'Audit Exceptions', icon: AlertTriangle },
            ].map((link) => {
              const Icon = link.icon;
              const active = link.id === 'combined_expenses';
              return (
                <button
                  key={link.id}
                  type="button"
                  onClick={() => onSelectReport(link.id)}
                  className={`px-3 py-2 rounded-xl text-xs font-semibold transition flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {link.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Print-Only Report Banner */}
      <div className="hidden print:block pb-3 border-b border-slate-300">
        <h1 className="text-xl font-bold text-slate-900">
          Combined Expense &amp; Sub-Category Report
        </h1>
        <p className="text-xs text-slate-600 mt-1">
          Period: {dateRangeLabel} · Register:{' '}
          {selectedRegister === 'all'
            ? 'All Registers'
            : formatRegisterLabel(selectedRegister as Transaction['register'])}{' '}
          {selectedCategory !== 'all' ? `· Category: ${selectedCategory}` : ''}
          {selectedStaff !== 'all' ? ` · Staff: ${selectedStaff}` : ''} · Generated{' '}
          {new Date().toISOString().split('T')[0]}
        </p>
      </div>

      {/* Header */}
      <div className="bg-white rounded-2xl p-5 border border-slate-200 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 print:hidden">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
            <ReceiptText className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-slate-900 truncate">
              Combined Expense &amp; Sub-Category Report
            </h2>
            <p className="text-xs text-slate-500">
              {dateRangeLabel} · {filteredExpenses.length} expense entries · Direct expenses &amp; settled bills (excluding advance issuances)
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => window.print()}
            className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold text-xs transition flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Printer className="w-3.5 h-3.5 text-slate-500" />
            Print
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold text-xs transition flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <FileText className="w-3.5 h-3.5 text-slate-500" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={handleExportCombinedReport}
            className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold text-xs transition flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
            Export Excel
          </button>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200 space-y-3 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {DATE_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => handlePresetClick(preset.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition whitespace-nowrap shrink-0 ${
                  datePreset === preset.id
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-rose-600 hover:bg-rose-50 transition flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Filters
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">
              Start Date
            </label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => {
                setDatePreset('all');
                setStartDate(e.target.value);
              }}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium focus:outline-none focus:border-slate-900"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">
              End Date
            </label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => {
                setDatePreset('all');
                setEndDate(e.target.value);
              }}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium focus:outline-none focus:border-slate-900"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">
              Source / Register
            </label>
            <select
              value={selectedRegister}
              onChange={(e) => setSelectedRegister(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium focus:outline-none focus:border-slate-900"
            >
              <option value="all">All Sources</option>
              <option value="ticket_counter">Ticket Counter</option>
              <option value="supermarket">Supermarket</option>
              <option value="bank_payment">Bank Payments</option>
              <option value="general">Settled Advances / General</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">
              Staff / Employee
            </label>
            <select
              value={selectedStaff}
              onChange={(e) => setSelectedStaff(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium focus:outline-none focus:border-slate-900"
            >
              <option value="all">All Staff / Payees</option>
              {staffOptions.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">
              Category
            </label>
            <select
              value={selectedCategory}
              onChange={(e) => {
                setSelectedCategory(e.target.value);
                setSelectedSubCategory('all');
              }}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium focus:outline-none focus:border-slate-900"
            >
              <option value="all">All Categories</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">
              Sub-Category
            </label>
            <select
              value={selectedSubCategory}
              onChange={(e) => setSelectedSubCategory(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium focus:outline-none focus:border-slate-900"
            >
              <option value="all">All Sub-Categories</option>
              {subCategories.map((sc) => (
                <option key={sc} value={sc}>
                  {sc}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">
              Amount (AED)
            </label>
            <div className="relative">
              <input
                type="text"
                value={amountQuery}
                onChange={(e) => setAmountQuery(e.target.value)}
                placeholder="e.g. 500, 100-500, >200"
                className="w-full px-3 pr-7 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-mono font-medium focus:outline-none focus:border-slate-900"
              />
              {amountQuery && (
                <button
                  type="button"
                  onClick={() => setAmountQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  aria-label="Clear amount filter"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">
              Search
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Description, supplier, invoice..."
                className="w-full pl-8 pr-7 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium focus:outline-none focus:border-slate-900"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  aria-label="Clear search"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl p-5 border border-slate-200">
          <div className="text-xs font-medium text-slate-500">
            Actual Business Expenses
          </div>
          <div className="text-2xl font-bold text-rose-600 mt-1.5 font-mono tabular-nums">
            AED {fmtMoney(totalOperationalExpenseAmount)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
            Direct {fmtMoney(directCashAndBankTotal)} · Settled Bills {fmtMoney(settledBillsTotal)}
          </div>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-200">
          <div className="text-xs font-medium text-slate-500">
            Cash Advances Issued (Filtered)
          </div>
          <div className="text-2xl font-bold text-amber-600 mt-1.5 font-mono tabular-nums">
            AED {fmtMoney(advanceGivenCashTotal)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
            {trackOnlyAdvanceTotal > 0
              ? `Excl. Track-Only ${fmtMoney(trackOnlyAdvanceTotal)}`
              : 'Excluded from Expense totals'}
          </div>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-200">
          <div className="text-xs font-medium text-slate-500">
            Open Office Advance Receivable
          </div>
          <div className="text-2xl font-bold text-indigo-600 mt-1.5 font-mono tabular-nums">
            AED {fmtMoney(openReceivableCardTotal)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
            {selectedStaff !== 'all'
              ? `${selectedStaff} · lifetime open balance`
              : `${openReceivableHolderCount} staff with unsettled balance`}
          </div>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-200">
          <div className="text-xs font-medium text-slate-500">
            Expense Entries
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-1.5 font-mono tabular-nums">
            {filteredExpenses.length}
          </div>
          <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
            Avg AED {fmtMoney(averageExpenseAmount)} · {dailyRows.length} active day{dailyRows.length === 1 ? '' : 's'}
          </div>
        </div>
      </div>

      {/* Tab Navigation */}
      <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 print:hidden">
        {(
          [
            { id: 'summary', label: 'Summary & Breakdown', icon: Tag },
            { id: 'daily', label: `Daily Expenses (${dailyRows.length})`, icon: Calendar },
            { id: 'entries', label: `All Entries (${filteredExpenses.length})`, icon: List },
            { id: 'advances', label: `Advance Balances (${filteredAdvanceRecords.length})`, icon: Coins },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                active
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Tab 1: Summary & Breakdown */}
      {activeTab === 'summary' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Category Share Bars */}
          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Tag className="w-4 h-4 text-slate-500" />
                Expense Share by Category
              </h3>
              <span className="text-[11px] text-slate-400">
                Click category to filter
              </span>
            </div>

            <div className="p-5 space-y-3">
              {categoryRows.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-400">
                  No categories match the current filters.
                </div>
              ) : (
                categoryRows.map((row) => {
                  const pct =
                    totalOperationalExpenseAmount > 0
                      ? (row.amount / totalOperationalExpenseAmount) * 100
                      : 0;
                  const isSelected = selectedCategory === row.category;
                  return (
                    <button
                      key={row.category}
                      type="button"
                      onClick={() => {
                        setSelectedCategory(isSelected ? 'all' : row.category);
                        setSelectedSubCategory('all');
                      }}
                      className={`w-full text-left rounded-xl p-2.5 -mx-2.5 transition ${
                        isSelected ? 'bg-slate-100' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-baseline justify-between gap-3">
                        <div className="text-xs font-semibold text-slate-800 truncate">
                          {row.category}
                          <span className="ml-1.5 font-normal text-slate-400 tabular-nums">
                            · {row.count}
                          </span>
                        </div>
                        <div className="text-xs font-mono font-bold text-slate-900 tabular-nums whitespace-nowrap">
                          AED {fmtMoney(row.amount)}
                          <span className="ml-2 font-normal text-slate-500">
                            {pct.toFixed(1)}%
                          </span>
                        </div>
                      </div>
                      <div className="mt-1.5 h-2 rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-rose-500 transition-all"
                          style={{ width: `${Math.max(pct, row.amount > 0 ? 1.5 : 0)}%` }}
                        />
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Sub-Category Table */}
          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Layers className="w-4 h-4 text-slate-500" />
                Breakdown by Sub-Category
              </h3>
              <span className="text-[11px] text-slate-400 tabular-nums">
                {sortedSubCategoryRows.length} groups
              </span>
            </div>

            <div className="overflow-x-auto max-h-[28rem]">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-slate-50 border-b border-slate-100">
                  <tr className="text-slate-500 font-semibold text-[11px] uppercase">
                    <th className="py-2.5 px-4">
                      <button
                        type="button"
                        onClick={() => toggleSubSort('category')}
                        className="flex items-center gap-1 hover:text-slate-900"
                      >
                        Category <ArrowUpDown className="w-3 h-3" />
                      </button>
                    </th>
                    <th className="py-2.5 px-4">
                      <button
                        type="button"
                        onClick={() => toggleSubSort('subCategory')}
                        className="flex items-center gap-1 hover:text-slate-900"
                      >
                        Sub-Category <ArrowUpDown className="w-3 h-3" />
                      </button>
                    </th>
                    <th className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => toggleSubSort('count')}
                        className="ml-auto flex items-center gap-1 hover:text-slate-900"
                      >
                        Qty <ArrowUpDown className="w-3 h-3" />
                      </button>
                    </th>
                    <th className="py-2.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => toggleSubSort('amount')}
                        className="ml-auto flex items-center gap-1 hover:text-slate-900"
                      >
                        Amount (AED) <ArrowUpDown className="w-3 h-3" />
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sortedSubCategoryRows.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-10 text-center text-slate-400">
                        No sub-categories found.
                      </td>
                    </tr>
                  ) : (
                    sortedSubCategoryRows.map((row) => (
                      <tr
                        key={`${row.category}-${row.subCategory}`}
                        onClick={() => {
                          setSelectedCategory(row.category);
                          setSelectedSubCategory(
                            row.subCategory === 'General / Unspecified'
                              ? 'all'
                              : row.subCategory
                          );
                          setActiveTab('entries');
                        }}
                        className="hover:bg-slate-50 cursor-pointer"
                      >
                        <td className="py-2.5 px-4 font-medium text-slate-700">
                          {row.category}
                        </td>
                        <td className="py-2.5 px-4 font-semibold text-slate-900">
                          {row.subCategory}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-500">
                          {row.count}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums text-slate-900 whitespace-nowrap">
                          {fmtMoney(row.amount)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                {sortedSubCategoryRows.length > 0 && (
                  <tfoot>
                    <tr className="bg-slate-50 border-t border-slate-200 font-bold text-slate-900">
                      <td colSpan={2} className="py-2.5 px-4 text-xs">
                        Total Business Expenses
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {filteredExpenses.length}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                        AED {fmtMoney(totalOperationalExpenseAmount)}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: Daily Expenses */}
      {activeTab === 'daily' && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Calendar className="w-4 h-4 text-slate-500" />
              Daily Expense Summary
            </h3>
            <span className="text-[11px] text-slate-400">
              Click any date to inspect its entries
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-100 text-slate-500 font-semibold text-[11px] uppercase">
                  <th className="py-3 px-4">
                    <button
                      type="button"
                      onClick={() => toggleDailySort('date')}
                      className="flex items-center gap-1 hover:text-slate-900"
                    >
                      Date <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-3 px-3 text-right">
                    <button
                      type="button"
                      onClick={() => toggleDailySort('count')}
                      className="ml-auto flex items-center gap-1 hover:text-slate-900"
                    >
                      Entries <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-3 px-4">Particulars</th>
                  <th className="py-3 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => toggleDailySort('cashOutTotal')}
                      className="ml-auto flex items-center gap-1 hover:text-slate-900"
                    >
                      Direct Cash/Bank <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-3 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => toggleDailySort('billSettledTotal')}
                      className="ml-auto flex items-center gap-1 hover:text-slate-900"
                    >
                      Settled Bills <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-3 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => toggleDailySort('total')}
                      className="ml-auto flex items-center gap-1 hover:text-slate-900"
                    >
                      Daily Total (AED) <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {dailyRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-xs text-slate-400">
                      No expense records found matching the selected filters.
                    </td>
                  </tr>
                ) : (
                  dailyRows.map((day) => (
                    <tr
                      key={day.date}
                      onClick={() => handleDrillToDate(day.date)}
                      className="hover:bg-slate-50 cursor-pointer"
                    >
                      <td className="py-3 px-4 font-mono font-bold text-slate-800 whitespace-nowrap">
                        {day.date}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-600">
                        {day.count}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 max-w-md truncate">
                        {day.items
                          .map((i) =>
                            i.subCategory ? `${i.description} (${i.subCategory})` : i.description
                          )
                          .join(' · ')}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {fmtMoney(day.cashOutTotal)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-indigo-700 whitespace-nowrap">
                        {day.billSettledTotal > 0 ? fmtMoney(day.billSettledTotal) : '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-bold tabular-nums text-rose-600 whitespace-nowrap">
                        AED {fmtMoney(day.total)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {dailyRows.length > 0 && (
                <tfoot>
                  <tr className="bg-slate-50 border-t border-slate-200 font-bold text-slate-900 text-xs">
                    <td className="py-3 px-4">Totals ({dailyRows.length} days)</td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums">
                      {dailyTotals.count}
                    </td>
                    <td className="py-3 px-4 text-slate-400 font-normal">
                      Direct + settled advance bills
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                      {fmtMoney(dailyTotals.cashOutTotal)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-indigo-700 whitespace-nowrap">
                      {fmtMoney(dailyTotals.billSettledTotal)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-rose-600 whitespace-nowrap">
                      AED {fmtMoney(dailyTotals.total)}
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      )}

      {/* Tab 3: All Entries */}
      {activeTab === 'entries' && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <List className="w-4 h-4 text-slate-500" />
              Detailed Expense Entries
            </h3>
            <span className="text-[11px] text-slate-400 font-mono tabular-nums">
              {sortedEntries.length} rows
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-100 text-slate-500 font-semibold text-[11px] uppercase">
                  <th className="py-3 px-4">
                    <button
                      type="button"
                      onClick={() => toggleEntrySort('date')}
                      className="flex items-center gap-1 hover:text-slate-900"
                    >
                      Date <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-3 px-3">
                    <button
                      type="button"
                      onClick={() => toggleEntrySort('register')}
                      className="flex items-center gap-1 hover:text-slate-900"
                    >
                      Source <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-3 px-3">
                    <button
                      type="button"
                      onClick={() => toggleEntrySort('category')}
                      className="flex items-center gap-1 hover:text-slate-900"
                    >
                      Category · Sub <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-3 px-3">
                    <button
                      type="button"
                      onClick={() => toggleEntrySort('staff')}
                      className="flex items-center gap-1 hover:text-slate-900"
                    >
                      Payee / Staff <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-3 px-3">Description &amp; Reference</th>
                  <th className="py-3 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => toggleEntrySort('amount')}
                      className="ml-auto flex items-center gap-1 hover:text-slate-900"
                    >
                      Amount (AED) <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  {onOpenEditModal && (
                    <th className="py-3 px-3 text-center print:hidden">Edit</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sortedEntries.length === 0 ? (
                  <tr>
                    <td
                      colSpan={onOpenEditModal ? 7 : 6}
                      className="py-12 text-center text-slate-400"
                    >
                      No expense entries match the current filters.
                    </td>
                  </tr>
                ) : (
                  sortedEntries.map((t) => {
                    const isBill = isBillAgainstAdvanceTx(t);
                    const amt = Number(t.totalPaid || t.amount) || 0;
                    return (
                      <tr key={t.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 font-mono text-slate-700 whitespace-nowrap">
                          {t.date}
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                          {isBill && t.register === 'general'
                            ? 'Settled vs Advance'
                            : formatRegisterLabel(t.register)}
                        </td>
                        <td className="py-2.5 px-3">
                          <span className="font-semibold text-slate-900">{t.category}</span>
                          {t.subCategory && (
                            <span className="text-slate-500"> · {t.subCategory}</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                          {getVisiblePartyLabel(t) || '—'}
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 max-w-sm">
                          <div className="truncate">{t.description}</div>
                          {(isBill || t.invoiceNumber) && (
                            <div className="text-[10px] text-slate-400 font-mono mt-0.5">
                              {isBill
                                ? `Settled bill · Adv ${t.advanceTransactionId || 'Unlinked'}`
                                : ''}
                              {isBill && t.invoiceNumber ? ' · ' : ''}
                              {t.invoiceNumber ? `Inv ${t.invoiceNumber}` : ''}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums whitespace-nowrap">
                          <span className={isBill ? 'text-indigo-700' : 'text-rose-600'}>
                            {fmtMoney(amt)}
                          </span>
                        </td>
                        {onOpenEditModal && (
                          <td className="py-2.5 px-3 text-center print:hidden">
                            <button
                              type="button"
                              onClick={() => onOpenEditModal(t)}
                              title="Edit transaction"
                              className="p-1.5 rounded-lg hover:bg-slate-200 text-slate-500 hover:text-slate-900 transition"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
              {sortedEntries.length > 0 && (
                <tfoot>
                  <tr className="bg-slate-50 border-t border-slate-200 font-bold text-slate-900">
                    <td colSpan={5} className="py-2.5 px-4">
                      Total ({sortedEntries.length} expense entries)
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-rose-600 whitespace-nowrap">
                      AED {fmtMoney(totalOperationalExpenseAmount)}
                    </td>
                    {onOpenEditModal && <td className="print:hidden" />}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      )}

      {/* Tab 4: Advance Balances (Office Expense Advance — Separate from Payroll Salary Advances) */}
      {activeTab === 'advances' && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Coins className="w-4 h-4 text-amber-600" />
                Office Expense Advance Balance by Employee
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Operational receivable settled against each Advance ID · Separate from Payroll Salary Advances
                {startDate || endDate ? ' · Advance ID balances reflect lifetime settlements' : ''}
              </p>
            </div>
            <span className="text-xs font-semibold text-amber-700 tabular-nums">
              {filteredAdvanceRecords.filter((a) => a.status !== 'settled').length} open ·{' '}
              {filteredAdvanceRecords.length} total
            </span>
          </div>

          {filteredStaffSummaries.length > 0 && (
            <div className="overflow-x-auto border-b border-slate-200 bg-amber-50/30">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-amber-100 text-slate-500 font-semibold text-[11px] uppercase">
                    <th className="py-2.5 px-4">Employee (Lifetime Totals)</th>
                    <th className="py-2.5 px-4 text-right">Advance Paid</th>
                    <th className="py-2.5 px-4 text-right">Bills Deducted</th>
                    <th className="py-2.5 px-4 text-right">Cash Returned</th>
                    <th className="py-2.5 px-4 text-right">Remaining Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-amber-100/70">
                  {filteredStaffSummaries.map((row) => (
                    <tr
                      key={row.staffName}
                      onClick={() =>
                        setSelectedStaff(
                          selectedStaff === row.staffName ? 'all' : row.staffName
                        )
                      }
                      className="hover:bg-amber-50/70 cursor-pointer"
                    >
                      <td className="py-2.5 px-4 font-bold text-slate-900">
                        {row.staffName}
                        <span className="ml-1.5 font-normal text-slate-500 tabular-nums">
                          · {row.advanceCount} adv · {row.billCount} bill{row.billCount === 1 ? '' : 's'}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                        AED {fmtMoney(row.advanceGiven)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-indigo-700 whitespace-nowrap">
                        -{fmtMoney(row.billsSubmitted)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                        -{fmtMoney(row.cashReturned)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums whitespace-nowrap">
                        <span
                          className={
                            row.remainingBalance > 0.005
                              ? 'text-amber-700'
                              : row.remainingBalance < -0.005
                                ? 'text-rose-700'
                                : 'text-emerald-700'
                          }
                        >
                          AED {fmtMoney(row.remainingBalance)}
                          {row.remainingBalance < -0.005 ? ' (Due)' : ''}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-100 text-slate-500 font-semibold text-[11px] uppercase">
                  <th className="py-3 px-4">Advance ID</th>
                  <th className="py-3 px-3">Date</th>
                  <th className="py-3 px-3">Staff Member</th>
                  <th className="py-3 px-3">Sub-Category · Mode</th>
                  <th className="py-3 px-3 text-right">Issued</th>
                  <th className="py-3 px-3 text-right">Bills Settled</th>
                  <th className="py-3 px-3 text-right">Returned</th>
                  <th className="py-3 px-3 text-right">Balance</th>
                  <th className="py-3 px-3 text-center">Status</th>
                  {onOpenEditModal && (
                    <th className="py-3 px-3 text-center print:hidden">Edit</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredAdvanceRecords.length === 0 ? (
                  <tr>
                    <td
                      colSpan={onOpenEditModal ? 10 : 9}
                      className="py-10 text-center text-slate-400"
                    >
                      No operational Staff Expense Advances match the current filters.
                    </td>
                  </tr>
                ) : (
                  filteredAdvanceRecords.map((adv) => {
                    const trackOnly = isTrackOnlyAdvanceTx(adv.tx);
                    const rawTx = txById.get(adv.id);
                    return (
                      <tr key={adv.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 font-mono font-bold text-slate-700 whitespace-nowrap">
                          {adv.id}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">
                          {adv.tx.date}
                        </td>
                        <td className="py-2.5 px-3 font-semibold text-slate-900 whitespace-nowrap">
                          {adv.staffName}
                        </td>
                        <td className="py-2.5 px-3 text-slate-700">
                          <div>
                            {adv.subCategory}
                            {trackOnly && (
                              <span className="text-slate-400"> · Track Only</span>
                            )}
                          </div>
                          {adv.billSubCategories.length > 0 && (
                            <div className="text-[10px] text-indigo-600 mt-0.5">
                              Bills: {adv.billSubCategories.join(', ')}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                          {fmtMoney(adv.advanceAmount)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-indigo-700 whitespace-nowrap">
                          {fmtMoney(adv.settledBills)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                          {fmtMoney(adv.cashReturned)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums text-amber-700 whitespace-nowrap">
                          {fmtMoney(adv.remainingBalance)}
                        </td>
                        <td className="py-2.5 px-3 text-center whitespace-nowrap">
                          <span
                            className={`text-[11px] font-semibold ${
                              adv.status === 'settled'
                                ? 'text-emerald-700'
                                : adv.status === 'partially_settled'
                                  ? 'text-indigo-700'
                                  : 'text-amber-700'
                            }`}
                          >
                            {adv.status === 'settled'
                              ? 'Settled'
                              : adv.status === 'partially_settled'
                                ? 'Partial'
                                : 'Open'}
                          </span>
                        </td>
                        {onOpenEditModal && (
                          <td className="py-2.5 px-3 text-center print:hidden">
                            {rawTx ? (
                              <button
                                type="button"
                                onClick={() => onOpenEditModal(rawTx)}
                                title="Edit advance entry"
                                className="p-1.5 rounded-lg hover:bg-slate-200 text-slate-500 hover:text-slate-900 transition"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                            ) : (
                              <span className="text-slate-300">—</span>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
              {filteredAdvanceRecords.length > 0 && (
                <tfoot>
                  <tr className="bg-slate-50 border-t border-slate-200 font-bold text-slate-900">
                    <td colSpan={4} className="py-2.5 px-4">
                      Filtered Totals ({filteredAdvanceRecords.length} advances)
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      {fmtMoney(advanceTotals.issued)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-indigo-700 whitespace-nowrap">
                      {fmtMoney(advanceTotals.settled)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                      {fmtMoney(advanceTotals.returned)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-700 whitespace-nowrap">
                      {fmtMoney(advanceTotals.balance)}
                    </td>
                    <td colSpan={onOpenEditModal ? 2 : 1} />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
