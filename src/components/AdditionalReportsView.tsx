import React, { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  CounterKey,
  CounterSaleRecord,
  PayrollPaymentSourceKey,
  StaffExpenseAdvanceRecord,
  StaffMember,
  Transaction,
  VatStatus,
} from '../types/accounting';
import {
  COUNTER_DEFINITIONS,
  filterCounterSales,
  getCounterLabel,
  getRecordCounterKey,
  getRecordTotalDeductions,
  summarizeCounterSales,
} from '../utils/counterSales';
import { PAYROLL_PAYMENT_SOURCES } from '../data/defaultStaff';
import {
  ExceptionKind,
  ReportDatePreset,
  ReportRegisterFilter,
  buildGenericCsv,
  computeDataQualityExceptions,
  computePayrollAndAdvanceReport,
  computeProfitAndLossReport,
  computeSupplierReport,
  computeVatReport,
  formatRegisterLabel,
  getReportDatePresetRange,
  triggerCsvDownload,
} from '../utils/reportingEngine';
import { isTrackOnlyAdvanceTx } from '../utils/staffExpenseAdvances';
import {
  AlertTriangle,
  ArrowUpDown,
  BarChart3,
  Coins,
  Edit3,
  FileSpreadsheet,
  FileText,
  Printer,
  ReceiptText,
  RotateCcw,
  Search,
  Store,
  TrendingUp,
  Truck,
  Users,
  X,
} from 'lucide-react';

export type ExtraReportId =
  | 'pnl'
  | 'counter_sales'
  | 'payroll_advances'
  | 'vat'
  | 'suppliers'
  | 'exceptions';

interface AdditionalReportsViewProps {
  activeReport: ExtraReportId;
  onSelectReport: (tabId: string) => void;
  transactions: Transaction[];
  counterSales: CounterSaleRecord[];
  staffMembers: StaffMember[];
  staffExpenseAdvances: StaffExpenseAdvanceRecord[];
  onOpenEditModal?: (tx: Transaction) => void;
}

const fmt = (n: number): string =>
  (Number(n) || 0).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const DATE_PRESETS: Array<{ id: ReportDatePreset; label: string }> = [
  { id: 'all', label: 'All Dates' },
  { id: 'today', label: 'Today' },
  { id: 'last_7_days', label: 'Last 7 Days' },
  { id: 'this_month', label: 'This Month' },
  { id: 'last_month', label: 'Last Month' },
];

const ALL_REPORT_LINKS: Array<{
  tabId: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { tabId: 'comprehensive_report', label: 'Comprehensive', icon: BarChart3 },
  { tabId: 'combined_expenses', label: 'Combined Expenses', icon: ReceiptText },
  { tabId: 'report_pnl', label: 'Profit & Loss', icon: TrendingUp },
  { tabId: 'report_counter_sales', label: 'Counter Sales', icon: Store },
  { tabId: 'report_payroll_advances', label: 'Payroll & Advances', icon: Users },
  { tabId: 'report_vat', label: 'VAT & Tax', icon: Coins },
  { tabId: 'report_suppliers', label: 'Suppliers', icon: Truck },
  { tabId: 'report_exceptions', label: 'Audit Exceptions', icon: AlertTriangle },
];

const VAT_LABELS: Record<VatStatus, string> = {
  included: 'VAT Included',
  excluded: 'VAT Excluded',
  no_vat: 'No VAT',
  unknown: 'Unknown / Unclassified',
};

const EXCEPTION_LABELS: Record<ExceptionKind, string> = {
  duplicate: 'Potential Duplicates',
  missing_invoice_vat: 'VAT Missing Invoice #',
  unknown_vat: 'Unclassified VAT',
  unlinked_advance_bill: 'Unlinked Advance Bills',
  reversed: 'Reversed Entries',
  zero_amount: 'Zero / Negative Amount',
  damage_with_staff: 'Damage Charge w/ Staff',
};

export const AdditionalReportsView: React.FC<AdditionalReportsViewProps> = ({
  activeReport,
  onSelectReport,
  transactions,
  counterSales,
  staffMembers,
  staffExpenseAdvances,
  onOpenEditModal,
}) => {
  // Shared date/search/register filters
  const [datePreset, setDatePreset] = useState<ReportDatePreset>('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [register, setRegister] = useState<ReportRegisterFilter>('all');
  const [search, setSearch] = useState('');
  const [amountQuery, setAmountQuery] = useState('');

  // P&L filters
  const [pnlGroupBy, setPnlGroupBy] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [excludeDamageCharges, setExcludeDamageCharges] = useState(false);

  // Counter Sales filters
  const [selectedCounters, setSelectedCounters] = useState<CounterKey[]>([]);
  const [counterCommFilter, setCounterCommFilter] = useState<'all' | 'with_comm' | 'no_comm'>('all');
  const [counterPayMode, setCounterPayMode] = useState<'all' | 'cash' | 'card'>('all');

  // Payroll & Advances filters
  const [selectedStaff, setSelectedStaff] = useState('all');
  const [selectedDesignation, setSelectedDesignation] = useState('all');
  const [payrollSource, setPayrollSource] = useState<'all' | PayrollPaymentSourceKey>('all');
  const [payrollScope, setPayrollScope] = useState<'all' | 'payroll' | 'office_advance'>('all');
  const [showOpenAdvancesOnly, setShowOpenAdvancesOnly] = useState(false);

  // VAT & Supplier shared filters
  const [vatStatusFilter, setVatStatusFilter] = useState<'all' | VatStatus>('all');
  const [vatRateFilter, setVatRateFilter] = useState<'all' | '0' | '5' | 'other'>('all');
  const [invoiceFilter, setInvoiceFilter] = useState<'all' | 'has_invoice' | 'missing_invoice'>('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [subCategoryFilter, setSubCategoryFilter] = useState('all');
  const [supplierFilter, setSupplierFilter] = useState('all');
  const [minSpend, setMinSpend] = useState('');
  const [expandedSupplier, setExpandedSupplier] = useState<string | null>(null);
  const [supplierSort, setSupplierSort] = useState<{
    key: 'supplierName' | 'count' | 'totalSpend' | 'avgTicket' | 'lastDate';
    dir: 'asc' | 'desc';
  }>({ key: 'totalSpend', dir: 'desc' });

  // Exceptions filter
  const [exceptionKind, setExceptionKind] = useState<'all' | ExceptionKind>('all');

  const applyPreset = (preset: ReportDatePreset) => {
    setDatePreset(preset);
    const range = getReportDatePresetRange(preset);
    setStartDate(range.startDate);
    setEndDate(range.endDate);
  };

  const resetFilters = () => {
    setDatePreset('all');
    setStartDate('');
    setEndDate('');
    setRegister('all');
    setSearch('');
    setAmountQuery('');
    setPnlGroupBy('daily');
    setExcludeDamageCharges(false);
    setSelectedCounters([]);
    setCounterCommFilter('all');
    setCounterPayMode('all');
    setSelectedStaff('all');
    setSelectedDesignation('all');
    setPayrollSource('all');
    setPayrollScope('all');
    setShowOpenAdvancesOnly(false);
    setVatStatusFilter('all');
    setVatRateFilter('all');
    setInvoiceFilter('all');
    setCategoryFilter('all');
    setSubCategoryFilter('all');
    setSupplierFilter('all');
    setMinSpend('');
    setExpandedSupplier(null);
    setExceptionKind('all');
  };

  const categories = useMemo(
    () => Array.from(new Set(transactions.map((t) => t.category).filter(Boolean))).sort(),
    [transactions]
  );

  const subCategories = useMemo(
    () =>
      Array.from(
        new Set(
          transactions
            .filter((t) => categoryFilter === 'all' || t.category === categoryFilter)
            .map((t) => t.subCategory || '')
            .filter(Boolean)
        )
      ).sort(),
    [transactions, categoryFilter]
  );

  const suppliersList = useMemo(
    () =>
      Array.from(
        new Set(transactions.map((t) => String(t.supplierName || '').trim()).filter(Boolean))
      ).sort(),
    [transactions]
  );

  const staffOptions = useMemo(() => {
    const names = new Set<string>();
    staffMembers.forEach((s) => s.name?.trim() && names.add(s.name.trim()));
    transactions.forEach((t) => t.staffName?.trim() && names.add(t.staffName.trim()));
    return Array.from(names).sort();
  }, [staffMembers, transactions]);

  const designations = useMemo(
    () =>
      Array.from(
        new Set(staffMembers.map((s) => String(s.designation || '').trim()).filter(Boolean))
      ).sort(),
    [staffMembers]
  );

  const txById = useMemo(() => {
    const m = new Map<string, Transaction>();
    transactions.forEach((t) => m.set(t.id, t));
    return m;
  }, [transactions]);

  // --- Computed Reports ---
  const pnl = useMemo(
    () =>
      computeProfitAndLossReport(transactions, {
        startDate,
        endDate,
        register,
        groupBy: pnlGroupBy,
        excludeDamageCharges,
        search,
      }),
    [transactions, startDate, endDate, register, pnlGroupBy, excludeDamageCharges, search]
  );

  const filteredCounters = useMemo(() => {
    const base = filterCounterSales(counterSales, {
      dateFrom: startDate,
      dateTo: endDate,
      selectedCounters,
      search,
    });
    return base.filter((rec) => {
      const totalComm = (Number(rec.guideCommission) || 0) + (Number(rec.staffCommission) || 0);
      if (counterCommFilter === 'with_comm' && totalComm <= 0) return false;
      if (counterCommFilter === 'no_comm' && totalComm > 0) return false;
      const cash = Number(rec.cashSale) || 0;
      const card = Number(rec.cardSale) || 0;
      if (counterPayMode === 'cash' && cash <= 0) return false;
      if (counterPayMode === 'card' && card <= 0) return false;
      return true;
    });
  }, [counterSales, startDate, endDate, search, selectedCounters, counterCommFilter, counterPayMode]);

  const counterSummary = useMemo(
    () => summarizeCounterSales(filteredCounters),
    [filteredCounters]
  );

  const counterBreakdown = useMemo(() => {
    const map = new Map<
      CounterKey,
      {
        key: CounterKey;
        label: string;
        count: number;
        cashSale: number;
        cardSale: number;
        gross: number;
        deductions: number;
        pettyHandover: number;
        net: number;
      }
    >();
    filteredCounters.forEach((rec) => {
      const key = getRecordCounterKey(rec) || 'supermarket';
      const cur = map.get(key) || {
        key,
        label: getCounterLabel(key),
        count: 0,
        cashSale: 0,
        cardSale: 0,
        gross: 0,
        deductions: 0,
        pettyHandover: 0,
        net: 0,
      };
      cur.count += 1;
      cur.cashSale += Number(rec.cashSale) || 0;
      cur.cardSale += Number(rec.cardSale) || 0;
      cur.gross += Number(rec.grossTotal) || 0;
      cur.deductions += getRecordTotalDeductions(rec);
      cur.pettyHandover += Number(rec.pettyCashTicketToSupermarket) || 0;
      cur.net += Number(rec.netCounterSales) || 0;
      map.set(key, cur);
    });
    return Array.from(map.values()).sort((a, b) => b.gross - a.gross);
  }, [filteredCounters]);

  const payrollReport = useMemo(
    () =>
      computePayrollAndAdvanceReport(transactions, staffMembers, staffExpenseAdvances, {
        startDate,
        endDate,
        staffName: selectedStaff,
        designation: selectedDesignation,
        source: payrollSource,
        scope: payrollScope,
        search,
        amountQuery,
      }),
    [
      transactions,
      staffMembers,
      staffExpenseAdvances,
      startDate,
      endDate,
      selectedStaff,
      selectedDesignation,
      payrollSource,
      payrollScope,
      search,
      amountQuery,
    ]
  );

  const displayedAdvanceRecords = useMemo(
    () =>
      showOpenAdvancesOnly
        ? payrollReport.filteredAdvanceRecords.filter((a) => a.remainingBalance > 0.005)
        : payrollReport.filteredAdvanceRecords,
    [payrollReport.filteredAdvanceRecords, showOpenAdvancesOnly]
  );

  const openFilteredAdvancesCount = useMemo(
    () => payrollReport.filteredAdvanceRecords.filter((a) => a.remainingBalance > 0.005).length,
    [payrollReport.filteredAdvanceRecords]
  );

  const vatReport = useMemo(
    () =>
      computeVatReport(transactions, {
        startDate,
        endDate,
        register,
        vatStatus: vatStatusFilter,
        vatRate: vatRateFilter,
        invoiceFilter,
        category: categoryFilter,
        supplierName: supplierFilter,
        search,
        amountQuery,
      }),
    [
      transactions,
      startDate,
      endDate,
      register,
      vatStatusFilter,
      vatRateFilter,
      invoiceFilter,
      categoryFilter,
      supplierFilter,
      search,
      amountQuery,
    ]
  );

  const supplierReport = useMemo(
    () =>
      computeSupplierReport(transactions, {
        startDate,
        endDate,
        register,
        category: categoryFilter,
        subCategory: subCategoryFilter,
        vatStatus: vatStatusFilter,
        minSpend: Number(minSpend) || 0,
        search,
      }),
    [
      transactions,
      startDate,
      endDate,
      register,
      categoryFilter,
      subCategoryFilter,
      vatStatusFilter,
      minSpend,
      search,
    ]
  );

  const sortedSuppliers = useMemo(() => {
    const list = [...supplierReport.suppliers];
    const mul = supplierSort.dir === 'asc' ? 1 : -1;
    list.sort((a, b) => {
      if (supplierSort.key === 'supplierName') {
        return a.supplierName.localeCompare(b.supplierName) * mul;
      }
      if (supplierSort.key === 'lastDate') {
        return a.lastDate.localeCompare(b.lastDate) * mul;
      }
      return (a[supplierSort.key] - b[supplierSort.key]) * mul;
    });
    return list;
  }, [supplierReport.suppliers, supplierSort]);

  const exceptionsReport = useMemo(
    () =>
      computeDataQualityExceptions(transactions, {
        startDate,
        endDate,
        register,
        kind: exceptionKind,
        search,
      }),
    [transactions, startDate, endDate, register, exceptionKind, search]
  );

  const totalExceptionsCount = Object.values(exceptionsReport.counts).reduce((a, b) => a + b, 0);

  const toggleCounterChip = (key: CounterKey) => {
    setSelectedCounters((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const toggleSupplierSort = (key: typeof supplierSort.key) => {
    setSupplierSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === 'desc' ? 'asc' : 'desc' }
        : { key, dir: key === 'supplierName' ? 'asc' : 'desc' }
    );
  };

  const reportMeta: Record<ExtraReportId, { title: string; subtitle: string }> = {
    pnl: {
      title: 'Profit & Loss Summary',
      subtitle:
        'Operating revenue vs expenses (direct + settled bills), excluding advance issuances and inter-register transfers.',
    },
    counter_sales: {
      title: 'Counter Sales & Commission Report',
      subtitle:
        'Cash, card, deductions, staff/guide commissions, petty cash handovers, and net counter sales.',
    },
    payroll_advances: {
      title: 'Staff Payroll vs. Office Expense Advances',
      subtitle:
        'Side-by-side employee view keeping Payroll Salaries & Salary Advances strictly separated from Office Expense Advances.',
    },
    vat: {
      title: 'VAT & Tax Summary Report',
      subtitle:
        'Input VAT breakdown by classification, tax period, rate, and missing invoice audit flags.',
    },
    suppliers: {
      title: 'Supplier / Payee Spend Report',
      subtitle:
        'Vendor concentration, spend shares, average ticket size, and invoice coverage across expenses.',
    },
    exceptions: {
      title: 'Audit & Data Quality Exceptions',
      subtitle:
        'Flags potential duplicates, unlinked advance bills, missing VAT invoices, reversed entries, and anomalies.',
    },
  };

  const handleExportCsv = () => {
    const stamp = new Date().toISOString().split('T')[0];
    if (activeReport === 'pnl') {
      const csv = buildGenericCsv(
        ['Period', 'Entries', 'Revenue (AED)', 'Expenses (AED)', 'Surplus/Shortage (AED)', 'Net Operating (AED)', 'Transfers (AED)'],
        pnl.periodRows.map((p) => [p.period, p.count, p.revenue.toFixed(2), p.expenses.toFixed(2), p.shortageNet.toFixed(2), p.netOperating.toFixed(2), p.transfers.toFixed(2)])
      );
      triggerCsvDownload(csv, `PnL_Summary_${stamp}.csv`);
    } else if (activeReport === 'counter_sales') {
      const csv = buildGenericCsv(
        ['Date', 'Counter', 'Cash Sale (AED)', 'Card Sale (AED)', 'Gross Total (AED)', 'Deductions (AED)', 'Petty Handover (AED)', 'Net Sale (AED)', 'Notes'],
        filteredCounters.map((r) => [
          r.date,
          getCounterLabel(getRecordCounterKey(r)),
          (Number(r.cashSale) || 0).toFixed(2),
          (Number(r.cardSale) || 0).toFixed(2),
          (Number(r.grossTotal) || 0).toFixed(2),
          getRecordTotalDeductions(r).toFixed(2),
          (Number(r.pettyCashTicketToSupermarket) || 0).toFixed(2),
          (Number(r.netCounterSales) || 0).toFixed(2),
          r.notes || '',
        ])
      );
      triggerCsvDownload(csv, `Counter_Sales_Report_${stamp}.csv`);
    } else if (activeReport === 'payroll_advances') {
      const csv = buildGenericCsv(
        ['Employee', 'Designation', 'Payroll Entries', 'Payroll Salary (AED)', 'Salary Advance (AED)', 'Payroll Total (AED)', 'Office Adv. Count', 'Office Advance Issued (AED)', 'Bills Settled (AED)', 'Cash Returned (AED)', 'Open Office Balance (AED)'],
        payrollReport.employees.map((e) => [
          e.staffName,
          e.designation,
          e.payrollCount,
          e.payrollSalary.toFixed(2),
          e.payrollSalaryAdvance.toFixed(2),
          e.payrollTotal.toFixed(2),
          e.officeAdvanceCount,
          e.officeAdvanceIssued.toFixed(2),
          e.officeAdvanceBillsSettled.toFixed(2),
          e.officeAdvanceReturned.toFixed(2),
          e.officeAdvanceOpenBalance.toFixed(2),
        ])
      );
      triggerCsvDownload(csv, `Payroll_vs_Expense_Advances_${stamp}.csv`);
    } else if (activeReport === 'vat') {
      const csv = buildGenericCsv(
        ['Date', 'Register', 'Category', 'Supplier', 'Invoice #', 'VAT Status', 'VAT %', 'Base (AED)', 'VAT (AED)', 'Gross (AED)'],
        vatReport.transactions.map((t) => {
          const gross = Number(t.totalPaid || t.amount) || 0;
          const vat = Number(t.vatAmount) || 0;
          return [
            t.date,
            formatRegisterLabel(t.register),
            t.category,
            t.supplierName || '',
            t.invoiceNumber || '',
            t.vatStatus || 'unknown',
            Number(t.vatPercentage) || 0,
            Math.max(0, gross - vat).toFixed(2),
            vat.toFixed(2),
            gross.toFixed(2),
          ];
        })
      );
      triggerCsvDownload(csv, `VAT_Tax_Report_${stamp}.csv`);
    } else if (activeReport === 'suppliers') {
      const csv = buildGenericCsv(
        ['Supplier / Payee', 'Entries', 'Total Spend (AED)', 'VAT (AED)', 'Avg Ticket (AED)', 'Share %', 'Invoices', 'Top Category', 'First Date', 'Last Date'],
        sortedSuppliers.map((s) => [
          s.supplierName,
          s.count,
          s.totalSpend.toFixed(2),
          s.vatTotal.toFixed(2),
          s.avgTicket.toFixed(2),
          s.sharePct,
          s.invoiceCount,
          s.topCategory,
          s.firstDate,
          s.lastDate,
        ])
      );
      triggerCsvDownload(csv, `Supplier_Spend_Report_${stamp}.csv`);
    } else {
      const csv = buildGenericCsv(
        ['Severity', 'Type', 'Date', 'Register', 'Category', 'Amount (AED)', 'Description', 'Reason'],
        exceptionsReport.items.map((item) => [
          item.severity,
          EXCEPTION_LABELS[item.kind],
          item.transaction.date,
          formatRegisterLabel(item.transaction.register),
          item.transaction.category,
          (Number(item.transaction.amount) || 0).toFixed(2),
          item.transaction.description,
          item.reason,
        ])
      );
      triggerCsvDownload(csv, `Audit_Exceptions_${stamp}.csv`);
    }
  };

  const handleExportExcel = () => {
    const wb = XLSX.utils.book_new();
    const stamp = new Date().toISOString().split('T')[0];

    if (activeReport === 'pnl') {
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet([
          { Line: 'Operating Revenue', 'Amount (AED)': pnl.totals.revenue },
          { Line: 'Damage Charges Received (incl. in Revenue)', 'Amount (AED)': pnl.totals.damageChargesReceived },
          { Line: 'Cash Surplus', 'Amount (AED)': pnl.totals.surplus },
          { Line: 'Direct Operating Expenses', 'Amount (AED)': pnl.totals.directExpenses },
          { Line: 'Settled Bills vs Advance', 'Amount (AED)': pnl.totals.settledAdvanceBills },
          { Line: 'Total Operating Expenses', 'Amount (AED)': pnl.totals.operatingExpenses },
          { Line: 'Cash Shortage', 'Amount (AED)': pnl.totals.shortage },
          { Line: 'Net Operating Result', 'Amount (AED)': pnl.totals.netOperatingResult },
          { Line: 'Operating Margin (%)', 'Amount (AED)': pnl.totals.operatingMarginPct },
          { Line: 'Excluded: Advances Issued (Receivable)', 'Amount (AED)': pnl.totals.advancesIssuedExcluded },
          { Line: 'Excluded: Transfers Out', 'Amount (AED)': pnl.totals.transfersOut },
          { Line: 'Excluded: Transfers In / Bank Withdrawals', 'Amount (AED)': pnl.totals.transfersIn },
        ]),
        'P&L Summary'
      );
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(
          pnl.periodRows.map((p) => ({
            Period: p.period,
            Entries: p.count,
            'Revenue (AED)': p.revenue,
            'Expenses (AED)': p.expenses,
            'Surplus/Shortage (AED)': p.shortageNet,
            'Net Operating (AED)': p.netOperating,
            'Transfers (AED)': p.transfers,
          }))
        ),
        'By Period'
      );
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(
          pnl.expenseLines.map((e) => ({
            Category: e.category,
            Entries: e.count,
            'Amount (AED)': e.amount,
            'Share (%)': e.sharePct,
          }))
        ),
        'Expense Categories'
      );
      XLSX.writeFile(wb, `PnL_Report_${stamp}.xlsx`);
    } else if (activeReport === 'counter_sales') {
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(
          counterBreakdown.map((c) => ({
            Counter: c.label,
            Entries: c.count,
            'Cash Sale (AED)': c.cashSale,
            'Card Sale (AED)': c.cardSale,
            'Gross (AED)': c.gross,
            'Deductions (AED)': c.deductions,
            'Petty Handover (AED)': c.pettyHandover,
            'Net Sale (AED)': c.net,
          }))
        ),
        'By Counter'
      );
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(
          filteredCounters.map((r) => ({
            Date: r.date,
            Counter: getCounterLabel(getRecordCounterKey(r)),
            'Cash Sale (AED)': Number(r.cashSale) || 0,
            'Card Sale (AED)': Number(r.cardSale) || 0,
            'Gross Total (AED)': Number(r.grossTotal) || 0,
            'Guide Comm (AED)': Number(r.guideCommission) || 0,
            'Staff Comm (AED)': Number(r.staffCommission) || 0,
            'Emergency Fund (AED)': Number(r.emergencyFund) || 0,
            'Petty Handover (AED)': Number(r.pettyCashTicketToSupermarket) || 0,
            'Net Sale (AED)': Number(r.netCounterSales) || 0,
            Notes: r.notes || '',
          }))
        ),
        'Detailed Entries'
      );
      XLSX.writeFile(wb, `Counter_Sales_Report_${stamp}.xlsx`);
    } else if (activeReport === 'payroll_advances') {
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(
          payrollReport.employees.map((e) => ({
            Employee: e.staffName,
            Designation: e.designation,
            'Payroll Salary (AED)': e.payrollSalary,
            'Salary Advance (AED)': e.payrollSalaryAdvance,
            'Payroll Total (AED)': e.payrollTotal,
            'Office Advance Issued (AED)': e.officeAdvanceIssued,
            'Bills Settled (AED)': e.officeAdvanceBillsSettled,
            'Cash Returned (AED)': e.officeAdvanceReturned,
            'Open Office Receivable (AED)': e.officeAdvanceOpenBalance,
          }))
        ),
        'Employee Summary'
      );
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(
          payrollReport.payrollTransactions.map((t) => ({
            Date: t.date,
            Employee: t.staffName || '',
            Category: t.category,
            'Sub-Category': t.subCategory || '',
            Source: formatRegisterLabel(t.register),
            Description: t.description,
            'Amount (AED)': Number(t.totalPaid || t.amount) || 0,
          }))
        ),
        'Payroll Entries'
      );
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(
          payrollReport.filteredAdvanceRecords.map((adv) => ({
            'Advance ID': adv.id,
            Date: adv.tx.date,
            Employee: adv.staffName,
            'Sub-Category': adv.subCategory,
            'Bill Sub-Categories': adv.billSubCategories.join(', '),
            Status: adv.status === 'partially_settled' ? 'Partial' : adv.status === 'settled' ? 'Settled' : 'Open',
            'Issued (AED)': adv.advanceAmount,
            'Bills Settled (AED)': adv.settledBills,
            'Cash Returned (AED)': adv.cashReturned,
            'Open Balance (AED)': adv.remainingBalance,
            'Track Only': isTrackOnlyAdvanceTx(adv.tx) ? 'Yes' : 'No',
          }))
        ),
        'Office Advance IDs'
      );
      if (payrollReport.otherStaffTransactions.length > 0) {
        XLSX.utils.book_append_sheet(
          wb,
          XLSX.utils.json_to_sheet(
            payrollReport.otherStaffTransactions.map((t) => ({
              Date: t.date,
              Register: formatRegisterLabel(t.register),
              Type: t.type,
              Category: t.category,
              'Sub-Category': t.subCategory || '',
              Description: t.description,
              'Amount (AED)': Number(t.totalPaid || t.amount) || 0,
            }))
          ),
          'Other Staff Entries'
        );
      }
      XLSX.writeFile(wb, `Payroll_vs_Advances_${stamp}.xlsx`);
    } else if (activeReport === 'vat') {
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(
          vatReport.byPeriod.map((p) => ({
            Period: p.period,
            Entries: p.count,
            'Base (AED)': p.baseAmount,
            'VAT (AED)': p.vatAmount,
            'Gross (AED)': p.grossAmount,
            'Missing Invoice Count': p.missingInvoiceCount,
          }))
        ),
        'By Period'
      );
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(
          vatReport.transactions.map((t) => ({
            Date: t.date,
            Register: formatRegisterLabel(t.register),
            Category: t.category,
            Supplier: t.supplierName || '',
            'Invoice #': t.invoiceNumber || '',
            'VAT Status': t.vatStatus,
            'VAT %': Number(t.vatPercentage) || 0,
            'VAT Amount (AED)': Number(t.vatAmount) || 0,
            'Gross (AED)': Number(t.totalPaid || t.amount) || 0,
          }))
        ),
        'VAT Register'
      );
      XLSX.writeFile(wb, `VAT_Report_${stamp}.xlsx`);
    } else if (activeReport === 'suppliers') {
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(
          sortedSuppliers.map((s) => ({
            Supplier: s.supplierName,
            Entries: s.count,
            'Total Spend (AED)': s.totalSpend,
            'VAT (AED)': s.vatTotal,
            'Avg Ticket (AED)': s.avgTicket,
            'Share (%)': s.sharePct,
            Invoices: s.invoiceCount,
            'Top Category': s.topCategory,
            'First Date': s.firstDate,
            'Last Date': s.lastDate,
          }))
        ),
        'Supplier Spend'
      );
      XLSX.writeFile(wb, `Supplier_Spend_Report_${stamp}.xlsx`);
    } else {
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(
          exceptionsReport.items.map((item) => ({
            Severity: item.severity,
            Exception: EXCEPTION_LABELS[item.kind],
            Date: item.transaction.date,
            Register: formatRegisterLabel(item.transaction.register),
            Category: item.transaction.category,
            'Amount (AED)': Number(item.transaction.amount) || 0,
            Description: item.transaction.description,
            Reason: item.reason,
          }))
        ),
        'Exceptions'
      );
      XLSX.writeFile(wb, `Audit_Exceptions_${stamp}.xlsx`);
    }
  };

  const currentTabId = `report_${activeReport}`;
  const info = reportMeta[activeReport];

  return (
    <div className="space-y-5">
      {/* Unified Reports Navigation Bar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-2 overflow-x-auto print:hidden">
        <div className="flex items-center gap-1 min-w-max">
          {ALL_REPORT_LINKS.map((link) => {
            const Icon = link.icon;
            const active = currentTabId === link.tabId;
            return (
              <button
                key={link.tabId}
                type="button"
                onClick={() => onSelectReport(link.tabId)}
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

      {/* Print Banner */}
      <div className="hidden print:block pb-3 border-b border-slate-300">
        <h1 className="text-xl font-bold text-slate-900">{info.title}</h1>
        <p className="text-xs text-slate-600 mt-1">
          {startDate || endDate ? `${startDate || 'Start'} to ${endDate || 'Present'}` : 'All Dates'} · Generated {new Date().toISOString().split('T')[0]}
        </p>
      </div>

      {/* Header */}
      <div className="bg-white rounded-2xl p-5 border border-slate-200 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 print:hidden">
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-slate-900">{info.title}</h2>
          <p className="text-xs text-slate-500 mt-0.5">{info.subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => window.print()}
            className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold text-xs transition flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Printer className="w-3.5 h-3.5" />
            Print
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold text-xs transition flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <FileText className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={handleExportExcel}
            className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold text-xs transition flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
            Export Excel
          </button>
        </div>
      </div>

      {/* Filter Toolbar (Adapts per Report) */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200 space-y-3 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {DATE_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => applyPreset(p.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition whitespace-nowrap shrink-0 ${
                  datePreset === p.id
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={resetFilters}
            className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-rose-600 hover:bg-rose-50 transition flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Filters
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">
              From Date
            </label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => {
                setDatePreset('all');
                setStartDate(e.target.value);
              }}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">
              To Date
            </label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => {
                setDatePreset('all');
                setEndDate(e.target.value);
              }}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium"
            />
          </div>

          {activeReport !== 'counter_sales' && activeReport !== 'payroll_advances' && (
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">
                Register
              </label>
              <select
                value={register}
                onChange={(e) => setRegister(e.target.value as ReportRegisterFilter)}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium"
              >
                <option value="all">All Registers</option>
                <option value="ticket_counter">Ticket Counter</option>
                <option value="supermarket">Supermarket</option>
                <option value="bank_payment">Bank Payments</option>
                <option value="general">Owner / General</option>
              </select>
            </div>
          )}

          {activeReport === 'pnl' && (
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">
                Group By
              </label>
              <select
                value={pnlGroupBy}
                onChange={(e) => setPnlGroupBy(e.target.value as 'daily' | 'weekly' | 'monthly')}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium"
              >
                <option value="daily">Daily</option>
                <option value="weekly">Weekly (Mon–Sun)</option>
                <option value="monthly">Monthly</option>
              </select>
            </div>
          )}

          {activeReport === 'counter_sales' && (
            <>
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">
                  Commission Filter
                </label>
                <select
                  value={counterCommFilter}
                  onChange={(e) => setCounterCommFilter(e.target.value as typeof counterCommFilter)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium"
                >
                  <option value="all">All Entries</option>
                  <option value="with_comm">With Staff/Guide Comm</option>
                  <option value="no_comm">No Commission</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">
                  Payment Mode
                </label>
                <select
                  value={counterPayMode}
                  onChange={(e) => setCounterPayMode(e.target.value as typeof counterPayMode)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium"
                >
                  <option value="all">Cash &amp; Card</option>
                  <option value="cash">Has Cash Sale</option>
                  <option value="card">Has Card Sale</option>
                </select>
              </div>
            </>
          )}

          {activeReport === 'payroll_advances' && (
            <>
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">
                  Staff Member
                </label>
                <select
                  value={selectedStaff}
                  onChange={(e) => setSelectedStaff(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium"
                >
                  <option value="all">All Staff</option>
                  {staffOptions.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">
                  Designation
                </label>
                <select
                  value={selectedDesignation}
                  onChange={(e) => setSelectedDesignation(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium"
                >
                  <option value="all">All Designations</option>
                  {designations.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">
                  Payment Source
                </label>
                <select
                  value={payrollSource}
                  onChange={(e) => setPayrollSource(e.target.value as typeof payrollSource)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium"
                >
                  <option value="all">All Sources</option>
                  {PAYROLL_PAYMENT_SOURCES.map((s) => (
                    <option key={s.key} value={s.key}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">
                  Scope
                </label>
                <select
                  value={payrollScope}
                  onChange={(e) => setPayrollScope(e.target.value as typeof payrollScope)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium"
                >
                  <option value="all">Payroll + Office Advances</option>
                  <option value="payroll">Payroll Only</option>
                  <option value="office_advance">Office Expense Advances Only</option>
                </select>
              </div>
            </>
          )}

          {(activeReport === 'vat' || activeReport === 'suppliers') && (
            <>
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">
                  Category
                </label>
                <select
                  value={categoryFilter}
                  onChange={(e) => {
                    setCategoryFilter(e.target.value);
                    setSubCategoryFilter('all');
                  }}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium"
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
                  VAT Status
                </label>
                <select
                  value={vatStatusFilter}
                  onChange={(e) => setVatStatusFilter(e.target.value as typeof vatStatusFilter)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium"
                >
                  <option value="all">All VAT Statuses</option>
                  <option value="included">VAT Included</option>
                  <option value="excluded">VAT Excluded</option>
                  <option value="no_vat">No VAT</option>
                  <option value="unknown">Unknown</option>
                </select>
              </div>
            </>
          )}

          {activeReport === 'vat' && (
            <>
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">
                  VAT Rate
                </label>
                <select
                  value={vatRateFilter}
                  onChange={(e) => setVatRateFilter(e.target.value as typeof vatRateFilter)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium"
                >
                  <option value="all">All Rates</option>
                  <option value="5">5% Standard</option>
                  <option value="0">0% Zero-rated</option>
                  <option value="other">Other Rate</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">
                  Invoice #
                </label>
                <select
                  value={invoiceFilter}
                  onChange={(e) => setInvoiceFilter(e.target.value as typeof invoiceFilter)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium"
                >
                  <option value="all">All Entries</option>
                  <option value="has_invoice">Has Invoice #</option>
                  <option value="missing_invoice">Missing Invoice #</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">
                  Supplier
                </label>
                <select
                  value={supplierFilter}
                  onChange={(e) => setSupplierFilter(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium"
                >
                  <option value="all">All Suppliers</option>
                  {suppliersList.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}

          {activeReport === 'suppliers' && (
            <>
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">
                  Sub-Category
                </label>
                <select
                  value={subCategoryFilter}
                  onChange={(e) => setSubCategoryFilter(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium"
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
                  Min Spend (AED)
                </label>
                <input
                  type="number"
                  min={0}
                  value={minSpend}
                  onChange={(e) => setMinSpend(e.target.value)}
                  placeholder="0"
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-mono font-medium"
                />
              </div>
            </>
          )}

          {activeReport === 'exceptions' && (
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">
                Exception Type
              </label>
              <select
                value={exceptionKind}
                onChange={(e) => setExceptionKind(e.target.value as typeof exceptionKind)}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium"
              >
                <option value="all">All Exceptions ({totalExceptionsCount})</option>
                {(Object.keys(EXCEPTION_LABELS) as ExceptionKind[]).map((k) => (
                  <option key={k} value={k}>
                    {EXCEPTION_LABELS[k]} ({exceptionsReport.counts[k]})
                  </option>
                ))}
              </select>
            </div>
          )}

          {(activeReport === 'payroll_advances' || activeReport === 'vat') && (
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">
                Amount (AED)
              </label>
              <input
                type="text"
                value={amountQuery}
                onChange={(e) => setAmountQuery(e.target.value)}
                placeholder="500, 100-500, >200"
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-mono font-medium"
              />
            </div>
          )}

          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">
              Search
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Keyword, invoice, payee..."
                className="w-full pl-8 pr-7 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Extra Row Controls */}
        {activeReport === 'pnl' && (
          <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={excludeDamageCharges}
              onChange={(e) => setExcludeDamageCharges(e.target.checked)}
              className="rounded border-slate-300"
            />
            Exclude Damage Charges Received from Operating Revenue
          </label>
        )}

        {activeReport === 'counter_sales' && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <span className="text-[11px] font-semibold text-slate-400 uppercase mr-1">
              Counters:
            </span>
            {COUNTER_DEFINITIONS.map((c) => {
              const active = selectedCounters.includes(c.key);
              return (
                <button
                  key={c.key}
                  type="button"
                  onClick={() => toggleCounterChip(c.key)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {c.label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* ================= REPORT 1: PROFIT & LOSS ================= */}
      {activeReport === 'pnl' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-2xl p-5 border border-slate-200">
              <div className="text-xs font-medium text-slate-500">Operating Revenue</div>
              <div className="text-2xl font-bold text-emerald-700 mt-1.5 font-mono tabular-nums">
                AED {fmt(pnl.totals.revenue)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                Incl. Damage Charges {fmt(pnl.totals.damageChargesReceived)}
              </div>
            </div>
            <div className="bg-white rounded-2xl p-5 border border-slate-200">
              <div className="text-xs font-medium text-slate-500">Operating Expenses</div>
              <div className="text-2xl font-bold text-rose-600 mt-1.5 font-mono tabular-nums">
                AED {fmt(pnl.totals.operatingExpenses)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                Direct {fmt(pnl.totals.directExpenses)} · Bills {fmt(pnl.totals.settledAdvanceBills)}
              </div>
            </div>
            <div className="bg-white rounded-2xl p-5 border border-slate-200">
              <div className="text-xs font-medium text-slate-500">Net Operating Result</div>
              <div
                className={`text-2xl font-bold mt-1.5 font-mono tabular-nums ${
                  pnl.totals.netOperatingResult >= 0 ? 'text-slate-900' : 'text-rose-700'
                }`}
              >
                AED {fmt(pnl.totals.netOperatingResult)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                Margin {pnl.totals.operatingMarginPct.toFixed(1)}% · Short/Surplus {fmt(pnl.totals.surplus - pnl.totals.shortage)}
              </div>
            </div>
            <div className="bg-white rounded-2xl p-5 border border-slate-200">
              <div className="text-xs font-medium text-slate-500">Excluded Non-P&amp;L Flows</div>
              <div className="text-2xl font-bold text-slate-700 mt-1.5 font-mono tabular-nums">
                AED {fmt(pnl.totals.advancesIssuedExcluded + pnl.totals.transfersOut)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                Advances {fmt(pnl.totals.advancesIssuedExcluded)} · Transfers {fmt(pnl.totals.transfersOut)}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-100 text-sm font-bold text-slate-900">
                Revenue Breakdown
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-100 text-slate-500 uppercase text-[11px]">
                      <th className="py-2.5 px-4">Category</th>
                      <th className="py-2.5 px-3 text-right">Qty</th>
                      <th className="py-2.5 px-3 text-right">Share</th>
                      <th className="py-2.5 px-4 text-right">Amount (AED)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {pnl.revenueLines.length === 0 ? (
                      <tr><td colSpan={4} className="py-8 text-center text-slate-400">No revenue entries.</td></tr>
                    ) : (
                      pnl.revenueLines.map((line) => (
                        <tr key={line.category} className="hover:bg-slate-50">
                          <td className="py-2.5 px-4 font-semibold text-slate-800">{line.category}</td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-500">{line.count}</td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-500">{line.sharePct.toFixed(1)}%</td>
                          <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums text-emerald-700">{fmt(line.amount)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-100 text-sm font-bold text-slate-900">
                Expense Breakdown
              </div>
              <div className="overflow-x-auto max-h-96">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-100">
                    <tr className="text-slate-500 uppercase text-[11px]">
                      <th className="py-2.5 px-4">Category</th>
                      <th className="py-2.5 px-3 text-right">Qty</th>
                      <th className="py-2.5 px-3 text-right">Share</th>
                      <th className="py-2.5 px-4 text-right">Amount (AED)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {pnl.expenseLines.length === 0 ? (
                      <tr><td colSpan={4} className="py-8 text-center text-slate-400">No expense entries.</td></tr>
                    ) : (
                      pnl.expenseLines.map((line) => (
                        <tr key={line.category} className="hover:bg-slate-50">
                          <td className="py-2.5 px-4 font-semibold text-slate-800">{line.category}</td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-500">{line.count}</td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-500">{line.sharePct.toFixed(1)}%</td>
                          <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums text-rose-600">{fmt(line.amount)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
              <span className="text-sm font-bold text-slate-900">
                Profit &amp; Loss by {pnlGroupBy === 'monthly' ? 'Month' : pnlGroupBy === 'weekly' ? 'Week' : 'Day'}
              </span>
              <span className="text-xs text-slate-400 tabular-nums">{pnl.periodRows.length} periods</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-100 text-slate-500 uppercase text-[11px]">
                    <th className="py-2.5 px-4">Period</th>
                    <th className="py-2.5 px-3 text-right">Entries</th>
                    <th className="py-2.5 px-3 text-right">Revenue</th>
                    <th className="py-2.5 px-3 text-right">Expenses</th>
                    <th className="py-2.5 px-3 text-right">Surplus / Short</th>
                    <th className="py-2.5 px-4 text-right">Net Operating</th>
                    <th className="py-2.5 px-4 text-right">Transfers (Excl.)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pnl.periodRows.length === 0 ? (
                    <tr><td colSpan={7} className="py-10 text-center text-slate-400">No data matches filters.</td></tr>
                  ) : (
                    pnl.periodRows.map((p) => (
                      <tr key={p.period} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 font-mono font-bold text-slate-800 whitespace-nowrap">{p.period}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-500">{p.count}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">{fmt(p.revenue)}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-rose-600 whitespace-nowrap">{fmt(p.expenses)}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">{fmt(p.shortageNet)}</td>
                        <td className={`py-2.5 px-4 text-right font-mono font-bold tabular-nums whitespace-nowrap ${p.netOperating >= 0 ? 'text-slate-900' : 'text-rose-700'}`}>
                          {fmt(p.netOperating)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-400 whitespace-nowrap">{fmt(p.transfers)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================= REPORT 2: COUNTER SALES ================= */}
      {activeReport === 'counter_sales' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-2xl p-5 border border-slate-200">
              <div className="text-xs font-medium text-slate-500">Gross Counter Sales</div>
              <div className="text-2xl font-bold text-slate-900 mt-1.5 font-mono tabular-nums">
                AED {fmt(counterSummary.grossTotal)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                Cash {fmt(counterSummary.cashSale)} · Card {fmt(counterSummary.cardSale)}
              </div>
            </div>
            <div className="bg-white rounded-2xl p-5 border border-slate-200">
              <div className="text-xs font-medium text-slate-500">Total Commissions &amp; Deductions</div>
              <div className="text-2xl font-bold text-rose-600 mt-1.5 font-mono tabular-nums">
                AED {fmt(counterSummary.totalDeductions)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                Guide {fmt(counterSummary.guideCommission)} · Staff {fmt(counterSummary.staffCommission)}
              </div>
            </div>
            <div className="bg-white rounded-2xl p-5 border border-slate-200">
              <div className="text-xs font-medium text-slate-500">Petty Cash Handover</div>
              <div className="text-2xl font-bold text-amber-600 mt-1.5 font-mono tabular-nums">
                AED {fmt(counterSummary.pettyCashTicketToSupermarket)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                Emergency fund {fmt(counterSummary.emergencyFund)}
              </div>
            </div>
            <div className="bg-white rounded-2xl p-5 border border-slate-200">
              <div className="text-xs font-medium text-slate-500">Net Counter Sales</div>
              <div className="text-2xl font-bold text-emerald-700 mt-1.5 font-mono tabular-nums">
                AED {fmt(counterSummary.netCounterSales)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                {filteredCounters.length} counter entries
              </div>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 text-sm font-bold text-slate-900">
              Performance by Counter
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-100 text-slate-500 uppercase text-[11px]">
                    <th className="py-2.5 px-4">Counter</th>
                    <th className="py-2.5 px-3 text-right">Entries</th>
                    <th className="py-2.5 px-3 text-right">Cash Sale</th>
                    <th className="py-2.5 px-3 text-right">Card Sale</th>
                    <th className="py-2.5 px-3 text-right">Gross</th>
                    <th className="py-2.5 px-3 text-right">Deductions</th>
                    <th className="py-2.5 px-3 text-right">Petty</th>
                    <th className="py-2.5 px-4 text-right">Net Sale</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {counterBreakdown.length === 0 ? (
                    <tr><td colSpan={8} className="py-10 text-center text-slate-400">No counter sales match filters.</td></tr>
                  ) : (
                    counterBreakdown.map((c) => (
                      <tr key={c.key} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 font-semibold text-slate-900">{c.label}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-500">{c.count}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">{fmt(c.cashSale)}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">{fmt(c.cardSale)}</td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums text-slate-900">{fmt(c.gross)}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-rose-600">{fmt(c.deductions)}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-700">{fmt(c.pettyHandover)}</td>
                        <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums text-emerald-700">{fmt(c.net)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 text-sm font-bold text-slate-900">
              Filtered Counter Sale Entries ({filteredCounters.length})
            </div>
            <div className="overflow-x-auto max-h-96">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-slate-50 border-b border-slate-100">
                  <tr className="text-slate-500 uppercase text-[11px]">
                    <th className="py-2.5 px-4">Date</th>
                    <th className="py-2.5 px-3">Counter</th>
                    <th className="py-2.5 px-3 text-right">Cash</th>
                    <th className="py-2.5 px-3 text-right">Card</th>
                    <th className="py-2.5 px-3 text-right">Gross</th>
                    <th className="py-2.5 px-3 text-right">Staff Comm</th>
                    <th className="py-2.5 px-3 text-right">Guide Comm</th>
                    <th className="py-2.5 px-4 text-right">Net Sale</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredCounters.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 font-mono text-slate-700 whitespace-nowrap">{r.date}</td>
                      <td className="py-2.5 px-3 font-medium text-slate-900 whitespace-nowrap">
                        {getCounterLabel(getRecordCounterKey(r))}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{fmt(Number(r.cashSale) || 0)}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{fmt(Number(r.cardSale) || 0)}</td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums">{fmt(Number(r.grossTotal) || 0)}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-rose-600">{fmt(Number(r.staffCommission) || 0)}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-rose-600">{fmt(Number(r.guideCommission) || 0)}</td>
                      <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums text-emerald-700">{fmt(Number(r.netCounterSales) || 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================= REPORT 3: PAYROLL VS OFFICE EXPENSE ADVANCES ================= */}
      {activeReport === 'payroll_advances' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-2xl p-5 border border-slate-200">
              <div className="text-xs font-medium text-slate-500">Payroll Paid (Filtered)</div>
              <div className="text-2xl font-bold text-slate-900 mt-1.5 font-mono tabular-nums">
                AED {fmt(payrollReport.totals.payrollTotal)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                Salaries {fmt(payrollReport.totals.payrollSalary)} · Sal. Adv {fmt(payrollReport.totals.payrollSalaryAdvance)}
              </div>
            </div>
            <div className="bg-white rounded-2xl p-5 border border-slate-200">
              <div className="text-xs font-medium text-slate-500">Office Expense Advances Issued</div>
              <div className="text-2xl font-bold text-amber-600 mt-1.5 font-mono tabular-nums">
                AED {fmt(payrollReport.totals.officeAdvanceIssued)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                Separate operational receivable
              </div>
            </div>
            <div className="bg-white rounded-2xl p-5 border border-slate-200">
              <div className="text-xs font-medium text-slate-500">Open Office Receivable Balance</div>
              <div className="text-2xl font-bold text-indigo-600 mt-1.5 font-mono tabular-nums">
                AED {fmt(payrollReport.totals.officeAdvanceOpenBalance)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                Not deducted from payroll salaries
              </div>
            </div>
            <div className="bg-white rounded-2xl p-5 border border-slate-200">
              <div className="text-xs font-medium text-slate-500">Active Employees Shown</div>
              <div className="text-2xl font-bold text-slate-900 mt-1.5 font-mono tabular-nums">
                {payrollReport.employees.length}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                {payrollReport.payrollTransactions.length} payroll · {payrollReport.filteredAdvanceRecords.length} adv · {payrollReport.totals.otherStaffTxCount} other
              </div>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 text-sm font-bold text-slate-900">
              Employee Summary — Payroll vs. Office Expense Advances
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-100 text-slate-500 uppercase text-[11px]">
                    <th className="py-2.5 px-4">Employee</th>
                    <th className="py-2.5 px-3 text-right">Salary Paid</th>
                    <th className="py-2.5 px-3 text-right">Salary Adv.</th>
                    <th className="py-2.5 px-3 text-right">Payroll Total</th>
                    <th className="py-2.5 px-3 text-right border-l border-slate-200">Office Adv. Issued</th>
                    <th className="py-2.5 px-3 text-right">Bills Settled</th>
                    <th className="py-2.5 px-3 text-right">Returned</th>
                    <th className="py-2.5 px-4 text-right">Open Office Bal</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {payrollReport.employees.length === 0 ? (
                    <tr><td colSpan={8} className="py-10 text-center text-slate-400">No staff entries match filters.</td></tr>
                  ) : (
                    payrollReport.employees.map((e) => (
                      <tr key={e.staffName} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4">
                          <span className="font-semibold text-slate-900">{e.staffName}</span>
                          {e.designation && (
                            <span className="ml-1.5 text-slate-400">· {e.designation}</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">{fmt(e.payrollSalary)}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">{fmt(e.payrollSalaryAdvance)}</td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums text-slate-900">{fmt(e.payrollTotal)}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-700 border-l border-slate-100">{fmt(e.officeAdvanceIssued)}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-indigo-700">{fmt(e.officeAdvanceBillsSettled)}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700">{fmt(e.officeAdvanceReturned)}</td>
                        <td className={`py-2.5 px-4 text-right font-mono font-bold tabular-nums ${e.officeAdvanceOpenBalance > 0.005 ? 'text-amber-700' : 'text-emerald-700'}`}>
                          {fmt(e.officeAdvanceOpenBalance)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 text-sm font-bold text-slate-900">
              Payroll Disbursements by Source
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-100">
              {payrollReport.sourceBreakdown.map((s) => (
                <div key={s.key} className="p-4">
                  <div className="text-xs text-slate-500">{s.label}</div>
                  <div className="text-lg font-bold text-slate-900 font-mono tabular-nums mt-1">
                    AED {fmt(s.payrollTotal)}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5 tabular-nums">{s.count} entries</div>
                </div>
              ))}
            </div>
          </div>

          {payrollScope !== 'office_advance' && payrollReport.payrollTransactions.length > 0 && (
            <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-100 text-sm font-bold text-slate-900">
                Payroll Entries Detail ({payrollReport.payrollTransactions.length})
              </div>
              <div className="overflow-x-auto max-h-80">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-100">
                    <tr className="text-slate-500 uppercase text-[11px]">
                      <th className="py-2.5 px-4">Date</th>
                      <th className="py-2.5 px-3">Employee</th>
                      <th className="py-2.5 px-3">Category · Sub-Category</th>
                      <th className="py-2.5 px-3">Source</th>
                      <th className="py-2.5 px-3">Description</th>
                      <th className="py-2.5 px-4 text-right">Amount (AED)</th>
                      {onOpenEditModal && <th className="py-2.5 px-3 text-center print:hidden">Edit</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {payrollReport.payrollTransactions.map((t) => (
                      <tr key={t.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 font-mono text-slate-600 whitespace-nowrap">{t.date}</td>
                        <td className="py-2.5 px-3 font-semibold text-slate-900 whitespace-nowrap">
                          {t.staffName || t.supplierName || 'Unassigned Staff'}
                        </td>
                        <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                          {t.category}
                          {t.subCategory && <span className="text-slate-400"> · {t.subCategory}</span>}
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                          {formatRegisterLabel(t.register)}
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 max-w-xs truncate" title={t.description}>
                          {t.description || '—'}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums text-slate-900 whitespace-nowrap">
                          {fmt(Number(t.totalPaid || t.amount) || 0)}
                        </td>
                        {onOpenEditModal && (
                          <td className="py-2.5 px-3 text-center print:hidden">
                            <button
                              type="button"
                              onClick={() => onOpenEditModal(t)}
                              className="p-1.5 rounded-lg hover:bg-slate-200 text-slate-500 hover:text-slate-900"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {payrollScope !== 'payroll' && payrollReport.filteredAdvanceRecords.length > 0 && (
            <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-bold text-slate-900">
                  {showOpenAdvancesOnly ? 'Open Office Expense Advance IDs' : 'Office Expense Advance IDs'} ({displayedAdvanceRecords.length})
                </div>
                <div className="flex items-center rounded-lg border border-slate-200 overflow-hidden text-xs font-medium print:hidden">
                  <button
                    type="button"
                    onClick={() => setShowOpenAdvancesOnly(false)}
                    className={`px-3 py-1 transition-colors ${!showOpenAdvancesOnly ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}
                  >
                    All ({payrollReport.filteredAdvanceRecords.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowOpenAdvancesOnly(true)}
                    className={`px-3 py-1 transition-colors border-l border-slate-200 ${showOpenAdvancesOnly ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}
                  >
                    Open Only ({openFilteredAdvancesCount})
                  </button>
                </div>
              </div>
              <div className="overflow-x-auto max-h-96">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-100">
                    <tr className="text-slate-500 uppercase text-[11px]">
                      <th className="py-2.5 px-4">Advance ID</th>
                      <th className="py-2.5 px-3">Date</th>
                      <th className="py-2.5 px-3">Employee</th>
                      <th className="py-2.5 px-3">Sub-Category</th>
                      <th className="py-2.5 px-3 text-right">Issued</th>
                      <th className="py-2.5 px-3 text-right">Settled</th>
                      <th className="py-2.5 px-3 text-right">Returned</th>
                      <th className="py-2.5 px-3 text-right">Open Bal</th>
                      <th className="py-2.5 px-3">Status</th>
                      {onOpenEditModal && <th className="py-2.5 px-3 text-center print:hidden">Edit</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {displayedAdvanceRecords.length === 0 ? (
                      <tr>
                        <td colSpan={onOpenEditModal ? 10 : 9} className="py-8 text-center text-slate-400">
                          No open office expense advances match the current filters.
                        </td>
                      </tr>
                    ) : (
                      displayedAdvanceRecords.map((adv) => {
                        const raw = txById.get(adv.id);
                        const statusLabel =
                          adv.status === 'settled'
                            ? 'Settled'
                            : adv.status === 'partially_settled'
                            ? 'Partial'
                            : 'Open';
                        const statusClass =
                          adv.status === 'settled'
                            ? 'text-emerald-700'
                            : adv.status === 'partially_settled'
                            ? 'text-indigo-700'
                            : 'text-amber-700';
                        return (
                          <tr key={adv.id} className="hover:bg-slate-50">
                            <td className="py-2.5 px-4 font-mono text-slate-700">
                              {adv.id}
                              {isTrackOnlyAdvanceTx(adv.tx) && (
                                <span className="ml-1.5 text-slate-400">· Track Only</span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">{adv.tx.date}</td>
                            <td className="py-2.5 px-3 font-semibold text-slate-900 whitespace-nowrap">{adv.staffName}</td>
                            <td className="py-2.5 px-3 text-slate-600">
                              <span>{adv.subCategory || '—'}</span>
                              {adv.billSubCategories.length > 0 && (
                                <span className="block text-[11px] text-slate-400">
                                  Bills: {adv.billSubCategories.join(', ')}
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">{fmt(adv.advanceAmount)}</td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-indigo-700 whitespace-nowrap">{fmt(adv.settledBills)}</td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">{fmt(adv.cashReturned)}</td>
                            <td className={`py-2.5 px-3 text-right font-mono font-bold tabular-nums whitespace-nowrap ${adv.remainingBalance > 0.005 ? 'text-amber-700' : 'text-emerald-700'}`}>
                              {fmt(adv.remainingBalance)}
                            </td>
                            <td className={`py-2.5 px-3 font-medium whitespace-nowrap ${statusClass}`}>
                              {statusLabel}
                            </td>
                            {onOpenEditModal && (
                              <td className="py-2.5 px-3 text-center print:hidden">
                                {raw && (
                                  <button
                                    type="button"
                                    onClick={() => onOpenEditModal(raw)}
                                    className="p-1.5 rounded-lg hover:bg-slate-200 text-slate-500 hover:text-slate-900"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </td>
                            )}
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {(selectedStaff !== 'all' || selectedDesignation !== 'all') &&
            payrollReport.otherStaffTransactions.length > 0 && (
              <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-100">
                  <div className="text-sm font-bold text-slate-900">
                    Other Ledger Entries for Selected Staff ({payrollReport.otherStaffTransactions.length})
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Separate from Payroll &amp; Office Expense Advances. Damage Charges Received are never linked to staff.
                  </div>
                </div>
                <div className="overflow-x-auto max-h-80">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-slate-50 border-b border-slate-100">
                      <tr className="text-slate-500 uppercase text-[11px]">
                        <th className="py-2.5 px-4">Date</th>
                        <th className="py-2.5 px-3">Register</th>
                        <th className="py-2.5 px-3">Type</th>
                        <th className="py-2.5 px-3">Category · Sub-Category</th>
                        <th className="py-2.5 px-3">Description</th>
                        <th className="py-2.5 px-4 text-right">Amount (AED)</th>
                        {onOpenEditModal && <th className="py-2.5 px-3 text-center print:hidden">Edit</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {payrollReport.otherStaffTransactions.map((t) => (
                        <tr key={t.id} className="hover:bg-slate-50">
                          <td className="py-2.5 px-4 font-mono text-slate-600 whitespace-nowrap">{t.date}</td>
                          <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">{formatRegisterLabel(t.register)}</td>
                          <td className="py-2.5 px-3 capitalize text-slate-600 whitespace-nowrap">{t.type}</td>
                          <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                            {t.category}
                            {t.subCategory && <span className="text-slate-400"> · {t.subCategory}</span>}
                          </td>
                          <td className="py-2.5 px-3 text-slate-600 max-w-xs truncate" title={t.description}>
                            {t.description || '—'}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums text-slate-900 whitespace-nowrap">
                            {fmt(Number(t.totalPaid || t.amount) || 0)}
                          </td>
                          {onOpenEditModal && (
                            <td className="py-2.5 px-3 text-center print:hidden">
                              <button
                                type="button"
                                onClick={() => onOpenEditModal(t)}
                                className="p-1.5 rounded-lg hover:bg-slate-200 text-slate-500 hover:text-slate-900"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
        </div>
      )}

      {/* ================= REPORT 4: VAT & TAX ================= */}
      {activeReport === 'vat' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-2xl p-5 border border-slate-200">
              <div className="text-xs font-medium text-slate-500">Taxable Base (Ex-VAT)</div>
              <div className="text-2xl font-bold text-slate-900 mt-1.5 font-mono tabular-nums">
                AED {fmt(vatReport.totals.baseAmount)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                {vatReport.transactions.length} expense entries
              </div>
            </div>
            <div className="bg-white rounded-2xl p-5 border border-slate-200">
              <div className="text-xs font-medium text-slate-500">Input VAT Claimable</div>
              <div className="text-2xl font-bold text-indigo-700 mt-1.5 font-mono tabular-nums">
                AED {fmt(vatReport.totals.vatAmount)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                {vatReport.totals.vatableCount} vatable entries
              </div>
            </div>
            <div className="bg-white rounded-2xl p-5 border border-slate-200">
              <div className="text-xs font-medium text-slate-500">Gross Total Paid</div>
              <div className="text-2xl font-bold text-rose-600 mt-1.5 font-mono tabular-nums">
                AED {fmt(vatReport.totals.grossAmount)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">Excludes staff advance issuances</div>
            </div>
            <div className="bg-white rounded-2xl p-5 border border-slate-200">
              <div className="text-xs font-medium text-slate-500">Compliance Flags</div>
              <div className="text-2xl font-bold text-amber-700 mt-1.5 font-mono tabular-nums">
                {vatReport.totals.missingInvoiceCount}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                Missing invoice # · {vatReport.totals.unknownVatCount} unknown VAT
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-100 text-sm font-bold text-slate-900">
                By VAT Classification
              </div>
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-100 text-slate-500 uppercase text-[11px]">
                    <th className="py-2.5 px-4">Classification</th>
                    <th className="py-2.5 px-3 text-right">Qty</th>
                    <th className="py-2.5 px-3 text-right">Base</th>
                    <th className="py-2.5 px-3 text-right">VAT</th>
                    <th className="py-2.5 px-4 text-right">Gross</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {vatReport.byStatus.map((r) => (
                    <tr key={r.status} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 font-semibold text-slate-800">{VAT_LABELS[r.status]}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-500">{r.count}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{fmt(r.baseAmount)}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-indigo-700">{fmt(r.vatAmount)}</td>
                      <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums">{fmt(r.grossAmount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-100 text-sm font-bold text-slate-900">
                By Month (VAT Period)
              </div>
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-100 text-slate-500 uppercase text-[11px]">
                    <th className="py-2.5 px-4">Month</th>
                    <th className="py-2.5 px-3 text-right">Qty</th>
                    <th className="py-2.5 px-3 text-right">VAT (AED)</th>
                    <th className="py-2.5 px-3 text-right">Gross</th>
                    <th className="py-2.5 px-4 text-right">No Inv #</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {vatReport.byPeriod.length === 0 ? (
                    <tr><td colSpan={5} className="py-8 text-center text-slate-400">No entries match filters.</td></tr>
                  ) : (
                    vatReport.byPeriod.map((p) => (
                      <tr key={p.period} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 font-mono font-bold text-slate-800">{p.period}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-500">{p.count}</td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums text-indigo-700">{fmt(p.vatAmount)}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">{fmt(p.grossAmount)}</td>
                        <td className={`py-2.5 px-4 text-right font-mono tabular-nums ${p.missingInvoiceCount > 0 ? 'text-amber-700 font-bold' : 'text-slate-400'}`}>
                          {p.missingInvoiceCount}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 text-sm font-bold text-slate-900">
              VAT Register Entries ({vatReport.transactions.length})
            </div>
            <div className="overflow-x-auto max-h-96">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-slate-50 border-b border-slate-100">
                  <tr className="text-slate-500 uppercase text-[11px]">
                    <th className="py-2.5 px-4">Date</th>
                    <th className="py-2.5 px-3">Category</th>
                    <th className="py-2.5 px-3">Supplier</th>
                    <th className="py-2.5 px-3">Invoice #</th>
                    <th className="py-2.5 px-3">VAT Status</th>
                    <th className="py-2.5 px-3 text-right">VAT</th>
                    <th className="py-2.5 px-4 text-right">Gross</th>
                    {onOpenEditModal && <th className="py-2.5 px-3 text-center print:hidden">Edit</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {vatReport.transactions.map((t) => (
                    <tr key={t.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 font-mono whitespace-nowrap">{t.date}</td>
                      <td className="py-2.5 px-3 font-medium text-slate-800">{t.category}</td>
                      <td className="py-2.5 px-3 text-slate-600">{t.supplierName || '—'}</td>
                      <td className={`py-2.5 px-3 font-mono ${t.invoiceNumber ? 'text-slate-700' : 'text-amber-600'}`}>
                        {t.invoiceNumber || 'Missing'}
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                        {VAT_LABELS[t.vatStatus || 'unknown']}
                        {t.vatPercentage ? ` (${t.vatPercentage}%)` : ''}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-indigo-700">{fmt(Number(t.vatAmount) || 0)}</td>
                      <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums">{fmt(Number(t.totalPaid || t.amount) || 0)}</td>
                      {onOpenEditModal && (
                        <td className="py-2.5 px-3 text-center print:hidden">
                          <button
                            type="button"
                            onClick={() => onOpenEditModal(t)}
                            className="p-1.5 rounded-lg hover:bg-slate-200 text-slate-500 hover:text-slate-900"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================= REPORT 5: SUPPLIER SPEND ================= */}
      {activeReport === 'suppliers' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-2xl p-5 border border-slate-200">
              <div className="text-xs font-medium text-slate-500">Named Suppliers</div>
              <div className="text-2xl font-bold text-slate-900 mt-1.5 font-mono tabular-nums">
                {supplierReport.totals.supplierCount}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">Matching current filters</div>
            </div>
            <div className="bg-white rounded-2xl p-5 border border-slate-200">
              <div className="text-xs font-medium text-slate-500">Total Filtered Spend</div>
              <div className="text-2xl font-bold text-rose-600 mt-1.5 font-mono tabular-nums">
                AED {fmt(supplierReport.totals.totalSpend)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">Direct + settled bills</div>
            </div>
            <div className="bg-white rounded-2xl p-5 border border-slate-200">
              <div className="text-xs font-medium text-slate-500">Top Supplier Share</div>
              <div className="text-2xl font-bold text-indigo-700 mt-1.5 font-mono tabular-nums">
                {supplierReport.totals.topSupplierSharePct.toFixed(1)}%
              </div>
              <div className="text-[11px] text-slate-500 mt-1">Spend concentration</div>
            </div>
            <div className="bg-white rounded-2xl p-5 border border-slate-200">
              <div className="text-xs font-medium text-slate-500">Unassigned Payees</div>
              <div className="text-2xl font-bold text-amber-700 mt-1.5 font-mono tabular-nums">
                {supplierReport.totals.unassignedCount}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                AED {fmt(supplierReport.totals.unassignedSpend)} without supplier name
              </div>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
              <span className="text-sm font-bold text-slate-900">Supplier Spend Leaderboard</span>
              <span className="text-xs text-slate-400">Click any row to view entries</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-100 text-slate-500 uppercase text-[11px]">
                    <th className="py-2.5 px-4">
                      <button type="button" onClick={() => toggleSupplierSort('supplierName')} className="flex items-center gap-1 hover:text-slate-900">
                        Supplier <ArrowUpDown className="w-3 h-3" />
                      </button>
                    </th>
                    <th className="py-2.5 px-3">Top Category</th>
                    <th className="py-2.5 px-3 text-right">
                      <button type="button" onClick={() => toggleSupplierSort('count')} className="ml-auto flex items-center gap-1 hover:text-slate-900">
                        Qty <ArrowUpDown className="w-3 h-3" />
                      </button>
                    </th>
                    <th className="py-2.5 px-3 text-right">
                      <button type="button" onClick={() => toggleSupplierSort('avgTicket')} className="ml-auto flex items-center gap-1 hover:text-slate-900">
                        Avg Ticket <ArrowUpDown className="w-3 h-3" />
                      </button>
                    </th>
                    <th className="py-2.5 px-3 text-right">Invoices</th>
                    <th className="py-2.5 px-3 text-right">
                      <button type="button" onClick={() => toggleSupplierSort('lastDate')} className="ml-auto flex items-center gap-1 hover:text-slate-900">
                        Last Date <ArrowUpDown className="w-3 h-3" />
                      </button>
                    </th>
                    <th className="py-2.5 px-4 text-right">
                      <button type="button" onClick={() => toggleSupplierSort('totalSpend')} className="ml-auto flex items-center gap-1 hover:text-slate-900">
                        Total Spend <ArrowUpDown className="w-3 h-3" />
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sortedSuppliers.length === 0 ? (
                    <tr><td colSpan={7} className="py-10 text-center text-slate-400">No suppliers match filters.</td></tr>
                  ) : (
                    sortedSuppliers.map((s) => {
                      const isOpen = expandedSupplier === s.supplierName;
                      return (
                        <React.Fragment key={s.supplierName}>
                          <tr
                            onClick={() => setExpandedSupplier(isOpen ? null : s.supplierName)}
                            className={`hover:bg-slate-50 cursor-pointer ${isOpen ? 'bg-slate-50' : ''}`}
                          >
                            <td className="py-2.5 px-4">
                              <div className="font-semibold text-slate-900">
                                {s.supplierName}
                                <span className="ml-2 text-slate-400 font-normal tabular-nums">{s.sharePct.toFixed(1)}%</span>
                              </div>
                              <div className="mt-1 h-1.5 w-32 rounded-full bg-slate-100 overflow-hidden">
                                <div className="h-full rounded-full bg-rose-500" style={{ width: `${Math.max(s.sharePct, 2)}%` }} />
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-slate-600">{s.topCategory}</td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">{s.count}</td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">{fmt(s.avgTicket)}</td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">{s.invoiceCount}/{s.count}</td>
                            <td className="py-2.5 px-3 text-right font-mono text-slate-600 whitespace-nowrap">{s.lastDate}</td>
                            <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums text-rose-600 whitespace-nowrap">
                              AED {fmt(s.totalSpend)}
                            </td>
                          </tr>
                          {isOpen && (
                            <tr className="bg-slate-50/70">
                              <td colSpan={7} className="px-6 py-3">
                                <div className="space-y-1.5">
                                  {s.transactions.slice(0, 20).map((tx) => (
                                    <div key={tx.id} className="flex items-center justify-between gap-3 text-xs py-1 border-b border-slate-200/70 last:border-0">
                                      <div className="min-w-0">
                                        <span className="font-mono text-slate-500 mr-2">{tx.date}</span>
                                        <span className="font-medium text-slate-800">{tx.description}</span>
                                        {tx.invoiceNumber && <span className="ml-2 font-mono text-slate-400">Inv {tx.invoiceNumber}</span>}
                                      </div>
                                      <div className="flex items-center gap-3 shrink-0">
                                        <span className="font-mono font-bold tabular-nums text-slate-900">
                                          AED {fmt(Number(tx.totalPaid || tx.amount) || 0)}
                                        </span>
                                        {onOpenEditModal && (
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              onOpenEditModal(tx);
                                            }}
                                            className="p-1 rounded hover:bg-slate-200 text-slate-500 hover:text-slate-900 print:hidden"
                                          >
                                            <Edit3 className="w-3.5 h-3.5" />
                                          </button>
                                        )}
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================= REPORT 6: AUDIT EXCEPTIONS ================= */}
      {activeReport === 'exceptions' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
            {(Object.keys(EXCEPTION_LABELS) as ExceptionKind[]).map((k) => {
              const count = exceptionsReport.counts[k];
              const active = exceptionKind === k;
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => setExceptionKind(active ? 'all' : k)}
                  className={`text-left rounded-2xl p-3.5 border transition ${
                    active ? 'bg-slate-900 text-white border-slate-900' : 'bg-white border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className={`text-[11px] font-medium leading-tight ${active ? 'text-slate-300' : 'text-slate-500'}`}>
                    {EXCEPTION_LABELS[k]}
                  </div>
                  <div className={`text-xl font-bold font-mono tabular-nums mt-1 ${active ? 'text-white' : count > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                    {count}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
              <span className="text-sm font-bold text-slate-900">
                Flagged Entries ({exceptionsReport.items.length})
              </span>
              <span className="text-xs text-slate-400">
                Review and edit directly to resolve
              </span>
            </div>
            <div className="overflow-x-auto max-h-[32rem]">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-slate-50 border-b border-slate-100">
                  <tr className="text-slate-500 uppercase text-[11px]">
                    <th className="py-2.5 px-4">Severity</th>
                    <th className="py-2.5 px-3">Date</th>
                    <th className="py-2.5 px-3">Register</th>
                    <th className="py-2.5 px-3">Category · Description</th>
                    <th className="py-2.5 px-3">Issue</th>
                    <th className="py-2.5 px-3 text-right">Amount</th>
                    {onOpenEditModal && <th className="py-2.5 px-3 text-center print:hidden">Fix</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {exceptionsReport.items.length === 0 ? (
                    <tr><td colSpan={onOpenEditModal ? 7 : 6} className="py-12 text-center text-emerald-700 font-semibold">No exceptions found matching the current filters.</td></tr>
                  ) : (
                    exceptionsReport.items.map((item) => (
                      <tr key={item.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 whitespace-nowrap font-semibold">
                          <span
                            className={
                              item.severity === 'high'
                                ? 'text-rose-700'
                                : item.severity === 'medium'
                                  ? 'text-amber-700'
                                  : 'text-slate-500'
                            }
                          >
                            {item.severity.toUpperCase()}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-mono whitespace-nowrap text-slate-700">{item.transaction.date}</td>
                        <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">{formatRegisterLabel(item.transaction.register)}</td>
                        <td className="py-2.5 px-3 max-w-xs">
                          <div className="font-semibold text-slate-900 truncate">{item.transaction.category}</div>
                          <div className="text-slate-500 truncate">{item.transaction.description}</div>
                        </td>
                        <td className="py-2.5 px-3 text-slate-700">{item.reason}</td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums whitespace-nowrap">
                          {fmt(Number(item.transaction.amount) || 0)}
                        </td>
                        {onOpenEditModal && (
                          <td className="py-2.5 px-3 text-center print:hidden">
                            <button
                              type="button"
                              onClick={() => onOpenEditModal(item.transaction)}
                              className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-900 hover:text-white text-slate-700 font-semibold transition inline-flex items-center gap-1"
                            >
                              <Edit3 className="w-3 h-3" />
                              Edit
                            </button>
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
