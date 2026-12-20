import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BarChart3,
  Building2,
  Calendar,
  CheckCircle2,
  CheckSquare,
  Download,
  Edit3,
  FileSpreadsheet,
  Filter,
  ImagePlus,
  Layers,
  Loader2,
  PlusCircle,
  RotateCcw,
  Search,
  Square,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { Transaction } from '../types/accounting';
import {
  findDuplicateMatches,
  findExistingDuplicateIds,
  generateJournalEntries,
  matchesAmountQuery,
} from '../utils/accountingEngine';
import { createClientRequestId } from '../services/firestoreLedger';
import { readOfflineQueue } from '../services/offlineQueue';
import {
  BANK_PAYMENT_CATEGORIES,
  BankImageRowInput,
  StagedBankPayment,
  markStagedDuplicates,
  parseBankExcelFile,
  stageImageExtractedRows,
} from '../utils/bankPaymentParser';
import { exportBankPaymentsToExcel } from '../utils/bankPaymentExcelExport';

function sanitizeId(raw: string): string {
  return String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '_');
}

interface BankPaymentsViewProps {
  transactions: Transaction[];
  onSaveBankPaymentBatch: (entries: Transaction[], batchRequestId?: string) => Promise<void> | void;
  onOpenEditModal: (tx: Transaction) => void;
  onReverseTransaction: (id: string) => void;
  onDeleteTransaction: (id: string) => void;
  isCloudBusy?: boolean;
}

function fileToBase64DataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });
}

async function compressImageForUpload(
  file: File
): Promise<{ dataUrl: string; mimeType: string }> {
  const originalUrl = await fileToBase64DataUrl(file);
  // Skip compression if already compact (under 900 KB) and supported
  const origMime = (file.type || 'image/png').toLowerCase();
  if (
    file.size <= 900 * 1024 &&
    (origMime === 'image/png' || origMime === 'image/jpeg' || origMime === 'image/webp')
  ) {
    return { dataUrl: originalUrl, mimeType: origMime };
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const MAX_DIM = 1600;
        let { width, height } = img;
        if (width > MAX_DIM || height > MAX_DIM) {
          const scale = Math.min(MAX_DIM / width, MAX_DIM / height);
          width = Math.max(1, Math.round(width * scale));
          height = Math.max(1, Math.round(height * scale));
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({ dataUrl: originalUrl, mimeType: origMime });
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const compressedUrl = canvas.toDataURL('image/jpeg', 0.85);
        resolve({ dataUrl: compressedUrl, mimeType: 'image/jpeg' });
      } catch {
        resolve({ dataUrl: originalUrl, mimeType: origMime });
      }
    };
    img.onerror = () => resolve({ dataUrl: originalUrl, mimeType: origMime });
    img.src = originalUrl;
  });
}

export const BankPaymentsView: React.FC<BankPaymentsViewProps> = ({
  transactions,
  onSaveBankPaymentBatch,
  onOpenEditModal,
  onReverseTransaction,
  onDeleteTransaction,
  isCloudBusy = false,
}) => {
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const excelInputRef = useRef<HTMLInputElement | null>(null);

  const [defaultBankAccount, setDefaultBankAccount] = useState('Company Bank Account');
  const [stagedRows, setStagedRows] = useState<StagedBankPayment[]>([]);
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [uploadBannerNote, setUploadBannerNote] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isExtractingImage, setIsExtractingImage] = useState(false);
  const [isParsingExcel, setIsParsingExcel] = useState(false);
  const [isSavingBatch, setIsSavingBatch] = useState(false);
  const [saveSuccessNote, setSaveSuccessNote] = useState<string | null>(null);
  const stagedBatchReqIdRef = useRef<string>(createClientRequestId('bp_batch'));
  const manualReqIdRef = useRef<string>(createClientRequestId('bp_man'));

  // Manual Entry Toggle & Fields
  const [showManualForm, setShowManualForm] = useState(false);
  const [mDate, setMDate] = useState(new Date().toISOString().split('T')[0]);
  const [mBank, setMBank] = useState('Company Bank Account');
  const [mPayee, setMPayee] = useState('');
  const [mRef, setMRef] = useState('');
  const [mCategory, setMCategory] = useState(BANK_PAYMENT_CATEGORIES[0]);
  const [mDescription, setMDescription] = useState('');
  const [mVat, setMVat] = useState('');
  const [mAmount, setMAmount] = useState('');
  const [allowManualDuplicate, setAllowManualDuplicate] = useState(false);

  // Report Filters & Sub-tabs
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [bankFilter, setBankFilter] = useState('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [amountQuery, setAmountQuery] = useState('');
  const [includeReversed, setIncludeReversed] = useState(false);
  const [onlyDuplicates, setOnlyDuplicates] = useState(false);
  const [reportTab, setReportTab] = useState<'ledger' | 'category' | 'daily'>('ledger');
  const [txPendingDelete, setTxPendingDelete] = useState<Transaction | null>(null);

  const safeTransactions = Array.isArray(transactions) ? transactions : [];
  const allBankPayments = useMemo(
    () =>
      safeTransactions.filter(
        (t) => t && t.register === 'bank_payment'
      ),
    [safeTransactions]
  );

  const bankCategories = useMemo(() => {
    const s = new Set<string>(BANK_PAYMENT_CATEGORIES);
    allBankPayments.forEach((t) => {
      if (t.category) s.add(t.category);
    });
    return Array.from(s).sort((a, b) => a.localeCompare(b));
  }, [allBankPayments]);

  const bankSources = useMemo(() => {
    const s = new Set<string>();
    allBankPayments.forEach((t) => {
      if (t.sourceAccount) s.add(t.sourceAccount);
    });
    return Array.from(s).sort((a, b) => a.localeCompare(b));
  }, [allBankPayments]);

  const existingDuplicateIds = useMemo(
    () => findExistingDuplicateIds(allBankPayments),
    [allBankPayments]
  );

  const manualDuplicateMatches = useMemo(() => {
    const amt = Math.round(Number(mAmount) * 100) / 100;
    if (!showManualForm || amt <= 0) return { exact: [], possible: [] };
    return findDuplicateMatches(
      {
        date: mDate,
        register: 'bank_payment',
        type: 'expense',
        amount: amt,
        category: mCategory,
        description: mDescription.trim() || mPayee.trim() || `${mCategory} via Bank`,
        referenceId: mRef.trim() || undefined,
      },
      allBankPayments
    );
  }, [showManualForm, mAmount, mDate, mCategory, mDescription, mPayee, mRef, allBankPayments]);

  const manualDuplicateList = [...manualDuplicateMatches.exact, ...manualDuplicateMatches.possible];

  const filteredPayments = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return allBankPayments
      .filter((t) => {
        if (!includeReversed && t.status !== 'posted') return false;
        if (onlyDuplicates && existingDuplicateIds.size > 0 && !existingDuplicateIds.has(t.id)) return false;
        if (startDate && t.date < startDate) return false;
        if (endDate && t.date > endDate) return false;
        if (categoryFilter !== 'all' && t.category !== categoryFilter) return false;
        if (bankFilter !== 'all' && t.sourceAccount !== bankFilter) return false;
        if (amountQuery.trim() && !matchesAmountQuery(Number(t.amount) || 0, amountQuery)) return false;
        if (q) {
          const amtNum = Number(t.amount) || 0;
          const hay = `${t.description || ''} ${t.category || ''} ${t.supplierName || ''} ${t.referenceId || ''} ${t.sourceAccount || ''} ${amtNum} ${amtNum.toFixed(2)}`.toLowerCase();
          if (!hay.includes(q.replace(/,/g, ''))) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const d = String(b.date || '').localeCompare(String(a.date || ''));
        if (d !== 0) return d;
        return String(b.timestamp || '').localeCompare(String(a.timestamp || ''));
      });
  }, [allBankPayments, includeReversed, onlyDuplicates, existingDuplicateIds, startDate, endDate, categoryFilter, bankFilter, searchTerm, amountQuery]);

  const postedFiltered = useMemo(
    () => filteredPayments.filter((t) => t.status === 'posted'),
    [filteredPayments]
  );

  const summary = useMemo(() => {
    let totalPaid = 0;
    let totalVat = 0;
    const catTotals = new Map<string, { category: string; count: number; vat: number; total: number }>();
    const dayTotals = new Map<string, { date: string; count: number; categories: Set<string>; vat: number; total: number }>();

    for (const t of postedFiltered) {
      const amt = Number(t.amount) || 0;
      const vat = Number(t.vatAmount) || 0;
      totalPaid += amt;
      totalVat += vat;

      const cat = t.category || 'General Bank Payment';
      const cEntry = catTotals.get(cat) || { category: cat, count: 0, vat: 0, total: 0 };
      cEntry.count += 1;
      cEntry.vat += vat;
      cEntry.total += amt;
      catTotals.set(cat, cEntry);

      const dKey = t.date || 'Unknown';
      const dEntry = dayTotals.get(dKey) || { date: dKey, count: 0, categories: new Set<string>(), vat: 0, total: 0 };
      dEntry.count += 1;
      dEntry.categories.add(cat);
      dEntry.vat += vat;
      dEntry.total += amt;
      dayTotals.set(dKey, dEntry);
    }

    const categories = Array.from(catTotals.values()).sort((a, b) => b.total - a.total);
    const dailyRaw = Array.from(dayTotals.values()).sort((a, b) => a.date.localeCompare(b.date));
    let cumulative = 0;
    const daily = dailyRaw.map((d) => {
      cumulative += d.total;
      return {
        ...d,
        categoryList: Array.from(d.categories).join(', '),
        cumulative,
      };
    });

    return {
      totalPaid,
      totalVat,
      totalNet: Math.max(0, totalPaid - totalVat),
      count: postedFiltered.length,
      topCategory: categories[0]?.category || '—',
      categories,
      daily,
    };
  }, [postedFiltered]);

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploadError(null);
    setSaveSuccessNote(null);
    setUploadBannerNote(null);
    setIsExtractingImage(true);

    try {
      const { dataUrl, mimeType } = await compressImageForUpload(file);
      setImagePreviewUrl(dataUrl);

      const response = await fetch('/api/extract-bank-payments', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'CashLedger',
        },
        body: JSON.stringify({
          imageBase64: dataUrl,
          mimeType,
          fileName: file.name,
        }),
      });

      const rawText = await response.text();
      let payload: {
        error?: string;
        bankAccount?: string;
        summaryNote?: string;
        rows?: BankImageRowInput[];
      } = {};

      if (rawText) {
        try {
          payload = JSON.parse(rawText);
        } catch {
          const snippet = rawText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
          if (response.status === 413) {
            throw new Error(
              'The uploaded screenshot is too large for the server. Please crop or resize it and try again.'
            );
          }
          if (response.status === 504 || response.status === 408) {
            throw new Error(
              'The server timed out while reading the screenshot. Please try a smaller or cropped image.'
            );
          }
          throw new Error(
            `Server returned an unexpected response (${response.status}): ${snippet || 'Please try again in a moment.'}`
          );
        }
      }

      if (!response.ok) {
        throw new Error(payload.error || `Image extraction failed (${response.status}).`);
      }

      const detectedBank = payload.bankAccount || defaultBankAccount;
      if (detectedBank && defaultBankAccount === 'Company Bank Account') {
        setDefaultBankAccount(detectedBank);
      }

      const rawRows = Array.isArray(payload.rows) ? payload.rows : [];
      if (rawRows.length === 0) {
        setUploadError(
          'No outgoing bank payment lines were detected in this image. Please upload a clearer bank transfer receipt or statement screenshot.'
        );
        return;
      }

      const staged = stageImageExtractedRows(rawRows, detectedBank, allBankPayments);
      stagedBatchReqIdRef.current = createClientRequestId('bp_batch');
      setStagedRows((prev) => [...prev, ...staged]);
      setUploadBannerNote(
        payload.summaryNote
          ? `${payload.summaryNote} (${staged.length} bank payment row${staged.length === 1 ? '' : 's'} ready for review).`
          : `Extracted ${staged.length} bank payment row(s) from "${file.name}". Review and click Approve & Save below.`
      );
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Unable to extract bank payment from image.');
    } finally {
      setIsExtractingImage(false);
    }
  };

  const handleExcelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploadError(null);
    setSaveSuccessNote(null);
    setUploadBannerNote(null);
    setIsParsingExcel(true);

    try {
      const { rows, sheetNames, skippedCreditCount } = await parseBankExcelFile(
        file,
        defaultBankAccount,
        allBankPayments
      );

      if (rows.length === 0) {
        setUploadError(
          `No outgoing bank payment rows found in "${file.name}" (Sheets checked: ${sheetNames.join(', ') || 'None'}). Ensure columns include Date, Description/Payee, and Debit/Withdrawal/Amount.`
        );
        return;
      }

      stagedBatchReqIdRef.current = createClientRequestId('bp_batch');
      setStagedRows((prev) => [...prev, ...rows]);
      setUploadBannerNote(
        `Parsed ${rows.length} bank payment row(s) from "${file.name}"${
          skippedCreditCount > 0 ? ` (${skippedCreditCount} credit/deposit rows ignored)` : ''
        }. Review and approve below.`
      );
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : 'Failed to read bank Excel/CSV sheet.'
      );
    } finally {
      setIsParsingExcel(false);
    }
  };

  const updateStagedRow = (tempId: string, patch: Partial<StagedBankPayment>) => {
    setStagedRows((prev) => {
      const updated = prev.map((row) => (row.tempId === tempId ? { ...row, ...patch } : row));
      if ('selected' in patch && Object.keys(patch).length === 1) {
        return updated;
      }
      return markStagedDuplicates(updated, allBankPayments);
    });
  };

  const removeStagedRow = (tempId: string) => {
    setStagedRows((prev) => markStagedDuplicates(prev.filter((r) => r.tempId !== tempId), allBankPayments));
  };

  const removeAllDuplicateStagedRows = () => {
    setStagedRows((prev) => prev.filter((r) => !r.isDuplicate));
  };

  const stagedDuplicateCount = stagedRows.filter((r) => r.isDuplicate).length;
  const selectedStagedRows = stagedRows.filter((r) => r.selected && r.amount > 0);

  const handleApproveAndSaveStaged = async () => {
    if (selectedStagedRows.length === 0) return;
    setIsSavingBatch(true);
    setUploadError(null);
    try {
      const baseTs = Date.now();
      const newTxs: Transaction[] = selectedStagedRows.map((row, idx) => {
        const sourceAcc = row.bankAccount.trim() || 'Company Bank Account';
        const targetAcc = row.category.trim() || 'General Bank Payment';
        const amt = Math.round(Number(row.amount) * 100) / 100;
        const vat = Math.min(amt, Math.max(0, Math.round(Number(row.vatAmount || 0) * 100) / 100));

        return {
          id: sanitizeId(`bp_${baseTs}_${idx}_${Math.random().toString(36).slice(2, 5)}`),
          timestamp: new Date().toISOString(),
          date: row.date || new Date().toISOString().split('T')[0],
          register: 'bank_payment',
          type: 'expense',
          sourceAccount: sourceAcc,
          targetAccount: targetAcc,
          amount: amt,
          description: row.description.trim() || row.payee.trim() || 'Bank Payment',
          category: targetAcc,
          vatStatus: vat > 0 ? 'included' : 'no_vat',
          vatPercentage: vat > 0 && amt > vat ? Math.round((vat / (amt - vat)) * 1000) / 10 : 0,
          vatAmount: vat,
          totalPaid: amt,
          supplierName: row.payee.trim() || undefined,
          referenceId: row.reference.trim() || undefined,
          status: 'posted',
          journalEntries: generateJournalEntries('expense', sourceAcc, targetAcc, amt),
          createdBy: row.sourceKind === 'image' ? 'Bank Image AI' : 'Bank Excel Import',
        };
      });

      await onSaveBankPaymentBatch(newTxs, stagedBatchReqIdRef.current);
      const isQueuedOffline =
        (typeof navigator !== 'undefined' && navigator.onLine === false) ||
        readOfflineQueue().some((op) => op.kind === 'batch_create' && op.batchRequestId === stagedBatchReqIdRef.current);
      stagedBatchReqIdRef.current = createClientRequestId('bp_batch');

      const savedIds = new Set(selectedStagedRows.map((r) => r.tempId));
      setStagedRows((prev) => prev.filter((r) => !savedIds.has(r.tempId)));
      if (stagedRows.length === selectedStagedRows.length) {
        setImagePreviewUrl(null);
        setUploadBannerNote(null);
      }
      setSaveSuccessNote(
        isQueuedOffline
          ? `Queued ${newTxs.length} bank payment entr${newTxs.length === 1 ? 'y' : 'ies'} as Pending Sync. They will save automatically once connected.`
          : `Saved Successfully: ${newTxs.length} bank payment entr${newTxs.length === 1 ? 'y' : 'ies'} (AED ${newTxs
              .reduce((s, t) => s + t.amount, 0)
              .toLocaleString(undefined, { minimumFractionDigits: 2 })}) stored in Firebase Firestore.`
      );
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : 'Failed to save approved bank payments.'
      );
    } finally {
      setIsSavingBatch(false);
    }
  };

  const handleSaveManualEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Math.round(Number(mAmount) * 100) / 100;
    const vat = Math.min(amt, Math.max(0, Math.round((Number(mVat) || 0) * 100) / 100));
    if (!Number.isFinite(amt) || amt <= 0) {
      setUploadError('Please enter a valid payment amount greater than 0.');
      return;
    }

    if (manualDuplicateList.length > 0 && !allowManualDuplicate) {
      setUploadError('Duplicate bank payment detected. Review the duplicate alert inside the form or check "Allow duplicate bank payment" to proceed.');
      return;
    }

    setUploadError(null);
    setIsSavingBatch(true);
    try {
      const sourceAcc = mBank.trim() || 'Company Bank Account';
      const cat = mCategory.trim() || 'General Bank Payment';
      const tx: Transaction = {
        id: sanitizeId(`bp_man_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`),
        timestamp: new Date().toISOString(),
        date: mDate || new Date().toISOString().split('T')[0],
        register: 'bank_payment',
        type: 'expense',
        sourceAccount: sourceAcc,
        targetAccount: cat,
        amount: amt,
        description: mDescription.trim() || mPayee.trim() || `${cat} via Bank`,
        category: cat,
        vatStatus: vat > 0 ? 'included' : 'no_vat',
        vatPercentage: vat > 0 && amt > vat ? Math.round((vat / (amt - vat)) * 1000) / 10 : 0,
        vatAmount: vat,
        totalPaid: amt,
        supplierName: mPayee.trim() || undefined,
        referenceId: mRef.trim() || undefined,
        status: 'posted',
        journalEntries: generateJournalEntries('expense', sourceAcc, cat, amt),
        createdBy: 'Manual Bank Entry',
      };

      await onSaveBankPaymentBatch([tx], manualReqIdRef.current);
      const isQueuedOffline =
        (typeof navigator !== 'undefined' && navigator.onLine === false) ||
        readOfflineQueue().some((op) => op.kind === 'batch_create' && op.batchRequestId === manualReqIdRef.current);
      manualReqIdRef.current = createClientRequestId('bp_man');
      setMPayee('');
      setMRef('');
      setMDescription('');
      setMVat('');
      setMAmount('');
      setAllowManualDuplicate(false);
      setShowManualForm(false);
      setSaveSuccessNote(
        isQueuedOffline
          ? `Bank payment of AED ${amt.toFixed(2)} queued offline (Pending Sync).`
          : `Saved Successfully: AED ${amt.toFixed(2)} bank payment to ${cat}.`
      );
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Unable to save manual bank payment.');
    } finally {
      setIsSavingBatch(false);
    }
  };

  const handleExportExcelReport = () => {
    const parts: string[] = [];
    if (startDate || endDate) {
      parts.push(`Dates: ${startDate || 'Start'} to ${endDate || 'Present'}`);
    }
    if (categoryFilter !== 'all') parts.push(`Category: ${categoryFilter}`);
    if (bankFilter !== 'all') parts.push(`Bank: ${bankFilter}`);
    if (searchTerm.trim()) parts.push(`Search: "${searchTerm.trim()}"`);
    if (amountQuery.trim()) parts.push(`Amount: ${amountQuery.trim()}`);

    void exportBankPaymentsToExcel(postedFiltered, {
      filterSummary: parts.length > 0 ? parts.join(' | ') : 'All Bank Payments',
    });
  };

  const resetFilters = () => {
    setStartDate('');
    setEndDate('');
    setCategoryFilter('all');
    setBankFilter('all');
    setSearchTerm('');
    setAmountQuery('');
    setIncludeReversed(false);
    setOnlyDuplicates(false);
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Header Banner */}
      <div className="bg-white rounded-2xl p-4 sm:p-6 border border-slate-200 shadow-sm flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex items-start sm:items-center gap-3 sm:gap-4">
          <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
            <Building2 className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-slate-900">
              Bank Payments &amp; Transfer Ledger
            </h2>
            <p className="text-xs text-slate-500">
              Dedicated to payments made directly by bank. Upload receipt images or bank Excel sheets, review &amp; save, and export formatted Excel reports without altering cash drawers.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowManualForm((prev) => !prev)}
            className="flex-1 sm:flex-none inline-flex items-center justify-center px-3.5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-semibold text-xs sm:text-sm transition shadow-sm"
          >
            <PlusCircle className="w-4 h-4 mr-1.5 shrink-0" />
            {showManualForm ? 'Close Manual Form' : 'Add Bank Payment'}
          </button>
          <button
            type="button"
            onClick={handleExportExcelReport}
            disabled={postedFiltered.length === 0}
            className="flex-1 sm:flex-none inline-flex items-center justify-center px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-semibold text-xs sm:text-sm transition shadow-sm"
          >
            <Download className="w-4 h-4 mr-1.5 text-emerald-400 shrink-0" />
            Export Formatted Excel
          </button>
        </div>
      </div>

      {/* Dual Upload Panel (Image + Bank Excel) */}
      <div className="bg-white rounded-2xl p-4 sm:p-6 border border-slate-200 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h3 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
              <Upload className="w-4 h-4 text-blue-600" />
              Import Bank Payments (Image or Bank Excel Sheet)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Supports 2 upload formats: upload bank transfer receipts / screenshots or bank statement Excel/CSV sheets.
            </p>
          </div>

          <div className="w-full sm:w-64">
            <label className="block text-[10px] font-semibold uppercase text-slate-400 mb-1">
              Default Bank Account / Mode
            </label>
            <input
              type="text"
              value={defaultBankAccount}
              onChange={(e) => setDefaultBankAccount(e.target.value)}
              placeholder="e.g. ADCB Main / ENBD Business"
              className="w-full px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium text-slate-800 focus:outline-none focus:border-blue-500"
            />
          </div>
        </div>

        <input
          ref={imageInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          onChange={handleImageUpload}
          className="hidden"
        />
        <input
          ref={excelInputRef}
          type="file"
          accept=".xlsx,.xls,.csv"
          onChange={handleExcelUpload}
          className="hidden"
        />

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Option 1: Upload Image */}
          <button
            type="button"
            disabled={isExtractingImage}
            onClick={() => imageInputRef.current?.click()}
            className="text-left group rounded-2xl border-2 border-dashed border-blue-200 hover:border-blue-500 bg-blue-50/40 hover:bg-blue-50/80 p-4 sm:p-5 transition flex items-start gap-4 disabled:opacity-60"
          >
            <div className="w-12 h-12 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0 shadow-sm group-hover:scale-105 transition-transform">
              {isExtractingImage ? (
                <Loader2 className="w-6 h-6 animate-spin" />
              ) : (
                <ImagePlus className="w-6 h-6" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-bold text-slate-900">
                {isExtractingImage ? 'Reading Bank Receipt Image...' : '1. Upload Bank Receipt / Screenshot (Image)'}
              </div>
              <p className="text-xs text-slate-600 mt-1">
                PNG, JPG, or WebP bank transfer slip, mobile app screenshot, cheque, or statement photo. Auto-extracts date, payee, reference, VAT, and AED amount.
              </p>
              <span className="inline-block mt-2 text-xs font-semibold text-blue-700">
                {isExtractingImage ? 'Analyzing image...' : 'Choose Image File →'}
              </span>
            </div>
          </button>

          {/* Option 2: Upload Bank Excel / CSV */}
          <button
            type="button"
            disabled={isParsingExcel}
            onClick={() => excelInputRef.current?.click()}
            className="text-left group rounded-2xl border-2 border-dashed border-emerald-200 hover:border-emerald-500 bg-emerald-50/40 hover:bg-emerald-50/80 p-4 sm:p-5 transition flex items-start gap-4 disabled:opacity-60"
          >
            <div className="w-12 h-12 rounded-xl bg-indigo-500 text-white flex items-center justify-center shrink-0 shadow-sm group-hover:scale-105 transition-transform">
              {isParsingExcel ? (
                <Loader2 className="w-6 h-6 animate-spin" />
              ) : (
                <FileSpreadsheet className="w-6 h-6" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-bold text-slate-900">
                {isParsingExcel ? 'Parsing Bank Excel Sheet...' : '2. Upload Bank Statement / Sheet (.XLSX / .CSV)'}
              </div>
              <p className="text-xs text-slate-600 mt-1">
                Import bank Excel or CSV statements directly. Automatically detects Debit/Withdrawal/Payment columns and skips incoming deposits.
              </p>
              <span className="inline-block mt-2 text-xs font-semibold text-emerald-700">
                {isParsingExcel ? 'Reading rows...' : 'Choose Excel / CSV File →'}
              </span>
            </div>
          </button>
        </div>

        {/* Status & Errors */}
        {uploadError && (
          <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-xl px-4 py-3 text-xs sm:text-sm flex items-start justify-between gap-3">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{uploadError}</span>
            </div>
            <button
              type="button"
              onClick={() => setUploadError(null)}
              className="text-xs font-semibold text-rose-700 hover:underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {uploadBannerNote && (
          <div className="bg-blue-50 border border-blue-200 text-blue-900 rounded-xl px-4 py-3 text-xs sm:text-sm flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-blue-600 shrink-0" />
              <span className="font-medium">{uploadBannerNote}</span>
            </div>
            {imagePreviewUrl && (
              <a
                href={imagePreviewUrl}
                target="_blank"
                rel="noreferrer"
                className="hidden sm:inline-block text-xs font-semibold text-blue-700 hover:underline shrink-0"
              >
                Preview Upload
              </a>
            )}
          </div>
        )}

        {saveSuccessNote && (
          <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl px-4 py-3 text-xs sm:text-sm flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span className="font-medium">{saveSuccessNote}</span>
            </div>
            <button
              type="button"
              onClick={() => setSaveSuccessNote(null)}
              className="text-xs font-semibold text-emerald-700 hover:underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}
      </div>

      {/* Collapsible Manual Entry Form */}
      {showManualForm && (
        <form
          onSubmit={handleSaveManualEntry}
          className="bg-white rounded-2xl p-4 sm:p-6 border border-blue-200 shadow-sm space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              Record Single Bank Payment Manually
            </h3>
            <button
              type="button"
              onClick={() => setShowManualForm(false)}
              className="p-1 text-slate-400 hover:text-slate-600 rounded-lg"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="block font-semibold uppercase text-slate-500 mb-1">Date</label>
              <input
                type="date"
                value={mDate}
                onChange={(e) => setMDate(e.target.value)}
                required
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 font-medium focus:outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="block font-semibold uppercase text-slate-500 mb-1">Bank / Account</label>
              <input
                type="text"
                value={mBank}
                onChange={(e) => setMBank(e.target.value)}
                placeholder="ADCB / ENBD / Bank Transfer"
                required
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 font-medium focus:outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="block font-semibold uppercase text-slate-500 mb-1">Payee / Supplier</label>
              <input
                type="text"
                value={mPayee}
                onChange={(e) => setMPayee(e.target.value)}
                placeholder="Vendor or recipient name"
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 font-medium focus:outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="block font-semibold uppercase text-slate-500 mb-1">Ref / UTR / Cheque #</label>
              <input
                type="text"
                value={mRef}
                onChange={(e) => setMRef(e.target.value)}
                placeholder="UTR or transfer reference"
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 font-medium focus:outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="block font-semibold uppercase text-slate-500 mb-1">Category</label>
              <select
                value={mCategory}
                onChange={(e) => setMCategory(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 font-medium focus:outline-none focus:border-blue-500"
              >
                {bankCategories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block font-semibold uppercase text-slate-500 mb-1">Description / Narration</label>
              <input
                type="text"
                value={mDescription}
                onChange={(e) => setMDescription(e.target.value)}
                placeholder="Payment description..."
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 font-medium focus:outline-none focus:border-blue-500"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-semibold uppercase text-slate-500 mb-1">VAT (AED)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={mVat}
                  onChange={(e) => setMVat(e.target.value)}
                  placeholder="0.00"
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 font-medium focus:outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block font-semibold uppercase text-slate-500 mb-1">Amount (AED)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={mAmount}
                  onChange={(e) => setMAmount(e.target.value)}
                  placeholder="0.00"
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 font-bold text-slate-900 focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>
          </div>

          {manualDuplicateList.length > 0 && (
            <div className="bg-amber-50 border-2 border-amber-300 rounded-xl p-3.5 text-xs text-amber-950 space-y-2">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div className="flex-1 min-w-0">
                  <div className="font-bold text-amber-900">
                    Duplicate Bank Payment Alert: {manualDuplicateList.length} matching saved entry found!
                  </div>
                  <div className="mt-1 space-y-1 text-[11px] text-amber-800">
                    {manualDuplicateList.slice(0, 2).map((dup) => (
                      <div key={dup.id} className="bg-white/80 rounded-lg px-2.5 py-1 border border-amber-200">
                        <span className="font-mono font-semibold">{dup.date}</span> &bull; {dup.description} ({dup.category}) &mdash; <span className="font-bold">AED {(Number(dup.amount) || 0).toFixed(2)}</span>
                      </div>
                    ))}
                  </div>
                  <label className="flex items-center mt-2 font-semibold text-amber-900 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allowManualDuplicate}
                      onChange={(e) => setAllowManualDuplicate(e.target.checked)}
                      className="mr-2 w-4 h-4 rounded border-amber-400 text-amber-600"
                    />
                    Allow saving this duplicate bank payment
                  </label>
                </div>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowManualForm(false)}
              className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSavingBatch || isCloudBusy}
              className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center"
            >
              {isSavingBatch ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : null}
              Save Bank Payment
            </button>
          </div>
        </form>
      )}

      {/* Staging Review & Approval Queue */}
      {stagedRows.length > 0 && (
        <div className="bg-white rounded-2xl border-2 border-blue-200 shadow-sm overflow-hidden">
          {stagedDuplicateCount > 0 && (
            <div className="bg-amber-50 border-b border-amber-200 px-4 sm:px-5 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-amber-900">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>
                  <span className="font-bold">Duplicate Entry Alert:</span> {stagedDuplicateCount} staged row{stagedDuplicateCount === 1 ? '' : 's'} already exist in your Bank Payments Ledger or repeat inside this upload (unchecked by default).
                </span>
              </div>
              <button
                type="button"
                onClick={removeAllDuplicateStagedRows}
                className="self-start sm:self-auto px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs shrink-0"
              >
                Remove {stagedDuplicateCount} Duplicate{stagedDuplicateCount === 1 ? '' : 's'}
              </button>
            </div>
          )}
          <div className="p-4 sm:p-5 bg-blue-50/70 border-b border-blue-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-start gap-3">
              {imagePreviewUrl && (
                <img
                  src={imagePreviewUrl}
                  alt="Uploaded bank payment preview"
                  className="w-12 h-12 rounded-xl object-cover border border-blue-200 shrink-0"
                />
              )}
              <div>
                <h3 className="text-sm sm:text-base font-bold text-slate-900">
                  Review Extracted Bank Payments ({stagedRows.length} Staged)
                </h3>
                <p className="text-xs text-slate-600">
                  Edit any field, select the rows to import, and click Approve &amp; Save to update your Bank Payments database.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const allChecked = stagedRows.every((r) => r.selected);
                  setStagedRows((prev) => prev.map((r) => ({ ...r, selected: !allChecked })));
                }}
                className="px-3 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold"
              >
                {stagedRows.every((r) => r.selected) ? 'Deselect All' : 'Select All'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setStagedRows([]);
                  setImagePreviewUrl(null);
                  setUploadBannerNote(null);
                }}
                className="px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-semibold"
              >
                Discard Batch
              </button>
              <button
                type="button"
                disabled={selectedStagedRows.length === 0 || isSavingBatch || isCloudBusy}
                onClick={handleApproveAndSaveStaged}
                className="px-4 py-2 rounded-xl bg-indigo-500 hover:bg-indigo-600 disabled:opacity-50 text-white text-xs sm:text-sm font-bold inline-flex items-center shadow-sm"
              >
                {isSavingBatch || isCloudBusy ? (
                  <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 mr-1.5" />
                )}
                Approve &amp; Save {selectedStagedRows.length} (AED{' '}
                {selectedStagedRows
                  .reduce((s, r) => s + r.amount, 0)
                  .toLocaleString(undefined, { minimumFractionDigits: 2 })}
                )
              </button>
            </div>
          </div>

          <datalist id="bank-payment-categories-list">
            {bankCategories.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-semibold uppercase tracking-wider">
                  <th className="py-2.5 px-3 text-center">Use</th>
                  <th className="py-2.5 px-3">Date</th>
                  <th className="py-2.5 px-3">Bank / Mode</th>
                  <th className="py-2.5 px-3">Payee / Vendor</th>
                  <th className="py-2.5 px-3">Ref / UTR</th>
                  <th className="py-2.5 px-3">Category</th>
                  <th className="py-2.5 px-3">Description</th>
                  <th className="py-2.5 px-3 text-right">VAT</th>
                  <th className="py-2.5 px-3 text-right">Amount (AED)</th>
                  <th className="py-2.5 px-3 text-center">Remove</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {stagedRows.map((row) => (
                  <tr
                    key={row.tempId}
                    className={`${row.selected ? 'bg-white' : 'bg-slate-50/70 opacity-65'}`}
                  >
                    <td className="py-2 px-3 text-center">
                      <button
                        type="button"
                        onClick={() => updateStagedRow(row.tempId, { selected: !row.selected })}
                        className="text-blue-600 hover:text-blue-700"
                        title="Toggle include row"
                      >
                        {row.selected ? (
                          <CheckSquare className="w-4 h-4" />
                        ) : (
                          <Square className="w-4 h-4 text-slate-400" />
                        )}
                      </button>
                    </td>
                    <td className="py-2 px-2">
                      <input
                        type="date"
                        value={row.date}
                        onChange={(e) => updateStagedRow(row.tempId, { date: e.target.value })}
                        className="w-32 px-2 py-1.5 rounded-lg border border-slate-200 bg-slate-50 font-mono"
                      />
                    </td>
                    <td className="py-2 px-2">
                      <input
                        type="text"
                        value={row.bankAccount}
                        onChange={(e) =>
                          updateStagedRow(row.tempId, { bankAccount: e.target.value })
                        }
                        className="w-32 px-2 py-1.5 rounded-lg border border-slate-200 bg-slate-50"
                      />
                    </td>
                    <td className="py-2 px-2">
                      <input
                        type="text"
                        value={row.payee}
                        placeholder="Payee"
                        onChange={(e) => updateStagedRow(row.tempId, { payee: e.target.value })}
                        className="w-36 px-2 py-1.5 rounded-lg border border-slate-200 bg-slate-50"
                      />
                    </td>
                    <td className="py-2 px-2">
                      <input
                        type="text"
                        value={row.reference}
                        placeholder="UTR / Ref"
                        onChange={(e) => updateStagedRow(row.tempId, { reference: e.target.value })}
                        className="w-28 px-2 py-1.5 rounded-lg border border-slate-200 bg-slate-50 font-mono"
                      />
                    </td>
                    <td className="py-2 px-2">
                      <input
                        type="text"
                        list="bank-payment-categories-list"
                        value={row.category}
                        onChange={(e) => updateStagedRow(row.tempId, { category: e.target.value })}
                        className="w-40 px-2 py-1.5 rounded-lg border border-slate-200 bg-slate-50"
                      />
                    </td>
                    <td className="py-2 px-2">
                      <div className="space-y-1">
                        <input
                          type="text"
                          value={row.description}
                          onChange={(e) =>
                            updateStagedRow(row.tempId, { description: e.target.value })
                          }
                          className="w-48 px-2 py-1.5 rounded-lg border border-slate-200 bg-slate-50"
                        />
                        {row.isDuplicate && (
                          <span className="inline-block px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">
                            Possible Duplicate
                          </span>
                        )}
                        {row.confidenceNote && (
                          <div className="text-[10px] text-slate-400 truncate max-w-[190px]">
                            {row.confidenceNote}
                          </div>
                        )}
                      </div>
                    </td>
                    <td className="py-2 px-2">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={row.vatAmount}
                        onChange={(e) =>
                          updateStagedRow(row.tempId, {
                            vatAmount: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        className="w-20 px-2 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-right"
                      />
                    </td>
                    <td className="py-2 px-2">
                      <input
                        type="number"
                        step="0.01"
                        min="0.01"
                        value={row.amount}
                        onChange={(e) =>
                          updateStagedRow(row.tempId, {
                            amount: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        className="w-24 px-2 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-right font-bold text-slate-900"
                      />
                    </td>
                    <td className="py-2 px-3 text-center">
                      <button
                        type="button"
                        onClick={() => removeStagedRow(row.tempId)}
                        className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50"
                        title="Remove staged row"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Existing Ledger Duplicate Alert Banner */}
      {existingDuplicateIds.size > 0 && (
        <div className="bg-amber-50 border-2 border-amber-300 rounded-2xl px-4 py-3 text-xs sm:text-sm text-amber-950 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 shadow-sm">
          <div className="flex items-start sm:items-center gap-2.5">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5 sm:mt-0" />
            <div>
              <span className="font-bold">Duplicate Entry Alert:</span> {existingDuplicateIds.size} saved bank payment rows share identical date/amount/description or reference ID.
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setOnlyDuplicates((prev) => !prev);
              setReportTab('ledger');
            }}
            className={`self-start sm:self-auto px-3.5 py-1.5 rounded-xl font-bold text-xs transition shrink-0 ${
              onlyDuplicates
                ? 'bg-amber-700 text-white'
                : 'bg-amber-200 hover:bg-amber-300 text-amber-950'
            }`}
          >
            {onlyDuplicates ? 'Show All Bank Payments' : `View ${existingDuplicateIds.size} Duplicates`}
          </button>
        </div>
      )}

      {/* Report Filters */}
      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <Filter className="w-4 h-4 text-blue-600" />
            <span>Bank Payments Report Filters</span>
          </div>
          <div className="flex items-center gap-3">
            {existingDuplicateIds.size > 0 && (
              <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={onlyDuplicates}
                  onChange={(e) => setOnlyDuplicates(e.target.checked)}
                  className="rounded border-amber-400 text-amber-600 focus:ring-amber-500"
                />
                <span>Duplicates Only ({existingDuplicateIds.size})</span>
              </label>
            )}
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={includeReversed}
                onChange={(e) => setIncludeReversed(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 focus:ring-indigo-500"
              />
              <span>Include Reversed</span>
            </label>
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold"
            >
              <RotateCcw className="w-3 h-3 mr-1" /> Reset
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          <div>
            <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">
              From Date
            </label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium focus:outline-none focus:border-blue-500"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">
              To Date
            </label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium focus:outline-none focus:border-blue-500"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">
              Category
            </label>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium focus:outline-none focus:border-blue-500"
            >
              <option value="all">All Categories</option>
              {bankCategories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">
              Bank / Account
            </label>
            <select
              value={bankFilter}
              onChange={(e) => setBankFilter(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium focus:outline-none focus:border-blue-500"
            >
              <option value="all">All Bank Sources</option>
              {bankSources.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">
              Search
            </label>
            <div className="relative">
              <Search className="absolute left-3 top-2.5 w-3.5 h-3.5 text-slate-400" />
              <input
                type="text"
                placeholder="Payee, UTR, description..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-8 pr-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>
          <div>
            <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">
              Amount (AED)
            </label>
            <div className="relative">
              <span className="absolute left-3 top-2 text-[11px] font-bold text-slate-400 pointer-events-none">
                AED
              </span>
              <input
                type="text"
                inputMode="decimal"
                placeholder="2200 / 100-500"
                title="Filter by exact amount (2200), range (100-500), or comparison (>500, <200)"
                value={amountQuery}
                onChange={(e) => setAmountQuery(e.target.value)}
                className="w-full pl-11 pr-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs tabular-nums focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 shadow-sm">
          <div className="text-xs font-medium text-slate-500">Total Paid by Bank</div>
          <div className="text-lg sm:text-2xl font-extrabold text-blue-700 mt-1">
            AED {summary.totalPaid.toLocaleString(undefined, { minimumFractionDigits: 2 })}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            Net Excl. VAT: AED {summary.totalNet.toLocaleString(undefined, { minimumFractionDigits: 2 })}
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 shadow-sm">
          <div className="text-xs font-medium text-slate-500">Approved Bank Entries</div>
          <div className="text-lg sm:text-2xl font-extrabold text-slate-900 mt-1">
            {summary.count} Entries
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            {summary.daily.length} active payment day(s)
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 shadow-sm">
          <div className="text-xs font-medium text-slate-500">Input VAT (Bank Receipts)</div>
          <div className="text-lg sm:text-2xl font-extrabold text-emerald-600 mt-1">
            AED {summary.totalVat.toLocaleString(undefined, { minimumFractionDigits: 2 })}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">Included in filtered payments</div>
        </div>

        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 shadow-sm">
          <div className="text-xs font-medium text-slate-500">Top Expense Category</div>
          <div className="text-sm sm:text-base font-bold text-slate-900 mt-1.5 truncate">
            {summary.topCategory}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            {summary.categories.length} category group(s)
          </div>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="flex bg-white p-1.5 rounded-2xl border border-slate-200 shadow-sm gap-1.5 overflow-x-auto">
        <button
          type="button"
          onClick={() => setReportTab('ledger')}
          className={`flex-1 min-w-[140px] py-2 px-3 rounded-xl text-xs sm:text-sm font-semibold transition flex items-center justify-center ${
            reportTab === 'ledger'
              ? 'bg-slate-900 text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Layers className="w-4 h-4 mr-1.5 shrink-0" />
          Bank Payments Ledger ({filteredPayments.length})
        </button>
        <button
          type="button"
          onClick={() => setReportTab('category')}
          className={`flex-1 min-w-[140px] py-2 px-3 rounded-xl text-xs sm:text-sm font-semibold transition flex items-center justify-center ${
            reportTab === 'category'
              ? 'bg-slate-900 text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Tag className="w-4 h-4 mr-1.5 shrink-0" />
          Category-Wise Report ({summary.categories.length})
        </button>
        <button
          type="button"
          onClick={() => setReportTab('daily')}
          className={`flex-1 min-w-[140px] py-2 px-3 rounded-xl text-xs sm:text-sm font-semibold transition flex items-center justify-center ${
            reportTab === 'daily'
              ? 'bg-slate-900 text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Calendar className="w-4 h-4 mr-1.5 shrink-0" />
          Date-Wise Report ({summary.daily.length})
        </button>
      </div>

      {/* View 1: Detailed Bank Payments Ledger */}
      {reportTab === 'ledger' && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex items-center justify-between">
            <h3 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-blue-600" />
              Recorded Bank Payments ({filteredPayments.length})
            </h3>
          </div>

          {/* Mobile Cards */}
          <div className="md:hidden divide-y divide-slate-100">
            {filteredPayments.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                No bank payments recorded yet. Upload a receipt image, import a bank Excel sheet, or add an entry manually.
              </div>
            ) : (
              filteredPayments.map((tx) => (
                <div
                  key={tx.id}
                  className={`p-4 space-y-2.5 ${tx.status === 'reversed' ? 'opacity-55' : ''}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 mb-1">
                        <span className="font-mono text-xs text-slate-500">{tx.date}</span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-blue-50 text-blue-700">
                          {tx.sourceAccount}
                        </span>
                        {existingDuplicateIds.has(tx.id) && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
                            Duplicate
                          </span>
                        )}
                        {tx.status === 'reversed' && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-rose-50 text-rose-700">
                            reversed
                          </span>
                        )}
                        {tx.syncStatus === 'pending' && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
                            Pending Sync
                          </span>
                        )}
                      </div>
                      <div className={`font-bold text-sm text-slate-900 break-words ${tx.status === 'reversed' ? 'line-through' : ''}`}>
                        {tx.description}
                      </div>
                      {(tx.supplierName || tx.referenceId) && (
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {tx.supplierName ? `Payee: ${tx.supplierName}` : ''}
                          {tx.supplierName && tx.referenceId ? ' • ' : ''}
                          {tx.referenceId ? `Ref: ${tx.referenceId}` : ''}
                        </div>
                      )}
                    </div>

                    <div className="text-right shrink-0">
                      <div className="font-extrabold text-sm text-blue-700">
                        AED {(Number(tx.amount) || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </div>
                      {(Number(tx.vatAmount) || 0) > 0 && (
                        <div className="text-[10px] text-emerald-700 font-semibold">
                          VAT: AED {Number(tx.vatAmount).toFixed(2)}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-medium">
                      {tx.category}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {tx.status === 'posted' && (
                        <button
                          type="button"
                          onClick={() => onOpenEditModal(tx)}
                          className="p-1.5 rounded-lg bg-indigo-50 text-indigo-600 text-xs font-semibold"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {tx.status === 'posted' && (
                        <button
                          type="button"
                          onClick={() => onReverseTransaction(tx.id)}
                          className="p-1.5 rounded-lg bg-amber-50 text-amber-600 text-xs font-semibold"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setTxPendingDelete(tx)}
                        className="p-1.5 rounded-lg bg-rose-50 text-rose-600 text-xs font-semibold"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Desktop Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-100 text-slate-500 font-semibold text-xs uppercase tracking-wider">
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4">Bank / Mode</th>
                  <th className="py-3 px-4">Payee &amp; Ref</th>
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4">Description</th>
                  <th className="py-3 px-4 text-right">VAT</th>
                  <th className="py-3 px-4 text-right">Paid (AED)</th>
                  <th className="py-3 px-4 text-center">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredPayments.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-slate-400">
                      No bank payments recorded yet. Upload an image or bank Excel sheet above to populate your Bank Payments ledger.
                    </td>
                  </tr>
                ) : (
                  filteredPayments.map((tx) => {
                    const isDupRow = existingDuplicateIds.has(tx.id);
                    return (
                    <tr
                      key={tx.id}
                      className={`hover:bg-slate-50/70 transition ${
                        isDupRow ? 'bg-amber-50/60' : ''
                      } ${
                        tx.status === 'reversed' ? 'opacity-50 line-through' : ''
                      }`}
                    >
                      <td className="py-3 px-4 font-mono text-xs text-slate-600 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span>{tx.date}</span>
                          {isDupRow && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-300 text-[10px] font-sans font-bold">
                              Dup
                            </span>
                          )}
                          {tx.syncStatus === 'pending' && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-300 text-[10px] font-sans font-bold">
                              Pending Sync
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-blue-50 text-blue-700">
                          {tx.sourceAccount}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-xs">
                        <div className="font-semibold text-slate-800">
                          {tx.supplierName || '—'}
                        </div>
                        {tx.referenceId && (
                          <div className="font-mono text-[11px] text-slate-400">
                            {tx.referenceId}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-xs font-medium">
                          {tx.category}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-slate-900 font-medium">{tx.description}</td>
                      <td className="py-3 px-4 text-right text-xs font-mono text-slate-600 whitespace-nowrap">
                        AED {(Number(tx.vatAmount) || 0).toFixed(2)}
                      </td>
                      <td className="py-3 px-4 text-right font-bold text-blue-700 whitespace-nowrap">
                        AED {(Number(tx.amount) || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </td>
                      <td className="py-3 px-4 text-center whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {tx.status === 'posted' && (
                            <button
                              type="button"
                              onClick={() => onOpenEditModal(tx)}
                              title="Edit Bank Payment"
                              className="p-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-600 transition"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                          )}
                          {tx.status === 'posted' && (
                            <button
                              type="button"
                              onClick={() => onReverseTransaction(tx.id)}
                              title="Reverse Bank Payment"
                              className="p-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-600 transition"
                            >
                              <RotateCcw className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setTxPendingDelete(tx)}
                            title="Delete Bank Payment"
                            className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 transition"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* View 2: Category-Wise Report */}
      {reportTab === 'category' && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-4 border-b border-slate-100">
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              Category-Wise Bank Payments Summary (Click any category to filter ledger)
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-100 text-slate-500 font-semibold text-xs uppercase tracking-wider">
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4 text-center">Entries</th>
                  <th className="py-3 px-4 text-right">Share</th>
                  <th className="py-3 px-4 text-right">Net Excl. VAT (AED)</th>
                  <th className="py-3 px-4 text-right">VAT (AED)</th>
                  <th className="py-3 px-4 text-right">Total Paid (AED)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {summary.categories.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-400">
                      No bank payment categories match your current filters.
                    </td>
                  </tr>
                ) : (
                  summary.categories.map((row) => {
                    const share =
                      summary.totalPaid > 0 ? Math.round((row.total / summary.totalPaid) * 100) : 0;
                    const net = Math.max(0, row.total - row.vat);
                    return (
                      <tr
                        key={row.category}
                        onClick={() => {
                          setCategoryFilter(row.category);
                          setReportTab('ledger');
                        }}
                        className="hover:bg-slate-50 cursor-pointer transition"
                      >
                        <td className="py-3 px-4 font-semibold text-slate-900">{row.category}</td>
                        <td className="py-3 px-4 text-center">
                          <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-xs font-semibold">
                            {row.count}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs text-slate-600">
                          {share}%
                        </td>
                        <td className="py-3 px-4 text-right text-slate-700">
                          {net.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </td>
                        <td className="py-3 px-4 text-right text-emerald-700">
                          {row.vat.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </td>
                        <td className="py-3 px-4 text-right font-bold text-blue-700">
                          AED {row.total.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* View 3: Date-Wise Report */}
      {reportTab === 'daily' && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-4 border-b border-slate-100">
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              Date-Wise Bank Payment Totals (Click any date to filter ledger)
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-100 text-slate-500 font-semibold text-xs uppercase tracking-wider">
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4 text-center">Entries</th>
                  <th className="py-3 px-4">Categories Paid</th>
                  <th className="py-3 px-4 text-right">VAT (AED)</th>
                  <th className="py-3 px-4 text-right">Daily Paid (AED)</th>
                  <th className="py-3 px-4 text-right">Cumulative Outflow (AED)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {summary.daily.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-400">
                      No bank payments in the selected date range.
                    </td>
                  </tr>
                ) : (
                  summary.daily.map((day) => (
                    <tr
                      key={day.date}
                      onClick={() => {
                        setStartDate(day.date);
                        setEndDate(day.date);
                        setReportTab('ledger');
                      }}
                      className="hover:bg-slate-50 cursor-pointer transition"
                    >
                      <td className="py-3 px-4 font-mono font-bold text-slate-800 whitespace-nowrap">
                        {day.date}
                      </td>
                      <td className="py-3 px-4 text-center">
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-xs font-semibold">
                          {day.count}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600">{day.categoryList}</td>
                      <td className="py-3 px-4 text-right text-emerald-700 whitespace-nowrap">
                        {day.vat.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </td>
                      <td className="py-3 px-4 text-right font-bold text-blue-700 whitespace-nowrap">
                        AED {day.total.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </td>
                      <td className="py-3 px-4 text-right font-extrabold text-slate-900 whitespace-nowrap">
                        AED {day.cumulative.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {txPendingDelete && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white rounded-t-2xl sm:rounded-2xl max-w-md w-full p-5 sm:p-6 shadow-2xl border border-slate-200">
            <div className="flex items-center space-x-3 mb-3">
              <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <h3 className="text-lg font-bold text-slate-900">Delete Bank Payment?</h3>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-xs space-y-1 mb-4">
              <div className="font-semibold text-slate-900 text-sm">
                {txPendingDelete.description}
              </div>
              <div className="text-slate-600">
                {txPendingDelete.date} &bull; {txPendingDelete.category}
              </div>
              <div className="font-bold text-blue-700 text-sm">
                AED {(Number(txPendingDelete.amount) || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
              </div>
            </div>
            <div className="flex justify-end space-x-3">
              <button
                type="button"
                onClick={() => setTxPendingDelete(null)}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium text-sm"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  onDeleteTransaction(txPendingDelete.id);
                  setTxPendingDelete(null);
                }}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-semibold text-sm"
              >
                Confirm Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
