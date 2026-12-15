import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  FileSpreadsheet,
  Upload,
  FolderOpen,
  X,
  Check,
  AlertTriangle,
  Loader2,
  RefreshCw,
  FolderPlus,
  PlusCircle,
  CheckCircle2,
  XCircle,
  ArrowLeft,
  Trash2,
  Download,
  Table2,
  Columns3,
  Grid3X3,
  ArrowRight,
} from 'lucide-react';
import { api, API_BASE_URL } from '../lib/apiClient';
import { useLanguage } from '../contexts/LanguageContext';
import { playSuccessSound, playFailSound } from '../lib/sound';
import { OverlayPortal } from './ui/ModalOverlay';
import {
  parseExcelFilesToDrafts,
  extractRowsFromSheet,
  detectHeaderRowIndex,
  reanalyzeDraftWithHeader,
  buildMappingFromColumns,
  columnIndexToLetter,
  type ParsedSheetDraft,
  type ImportTargetType,
  type ImportMode,
  type ExistingFolderRef,
  type ColumnRole,
  type AnalyzedColumn,
} from '../lib/excelImportParser';

interface ExcelImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultTarget?: ImportTargetType;
  initialShowReset?: boolean;
  onImportSuccess?: () => void;
}

interface ExistingStats {
  loading: boolean;
  count: number;
  totalAmount: number;
}

interface SheetImportResult {
  sheetTitle: string;
  targetType: 'category' | 'seil';
  mode: ImportMode;
  folderId: string;
  folderName: string;
  insertedCount: number;
  skippedDuplicates: number;
  replacedOldCount: number;
  totalAmount: number;
  status: 'success' | 'error';
  error?: string;
}

interface BatchImportResponse {
  success?: boolean;
  detail?: string;
  summary?: {
    totalSheets: number;
    succeededSheets: number;
    failedSheets: number;
    totalInserted: number;
    totalSkippedDuplicates: number;
    totalReplacedOld: number;
  };
  results?: SheetImportResult[];
}

type InspectorTab = 'raw' | 'columns' | 'preview';

const ROLE_OPTIONS: Array<{ value: ColumnRole; km: string; en: string }> = [
  { value: 'name', km: 'ឈ្មោះ / បរិយាយ (ចម្បង)', en: 'Name / Description' },
  { value: 'amount', km: 'ទឹកប្រាក់ / ថវិកា', en: 'Amount' },
  { value: 'income', km: 'ចំណូល', en: 'Income' },
  { value: 'expense', km: 'ចំណាយ', en: 'Expense' },
  { value: 'type', km: 'ប្រភេទ (ចំណូល/ចំណាយ)', en: 'Type (In/Out)' },
  { value: 'date', km: 'កាលបរិច្ឆេទ', en: 'Date' },
  { value: 'referrer', km: 'អ្នកណែនាំ / អ្នកទិញ', en: 'Referrer / Buyer' },
  { value: 'note', km: 'កំណត់ចំណាំ / ទីលំនៅ', en: 'Note / Location' },
  { value: 'custom', km: 'ជួរឈរតាម Sheet (Custom)', en: 'Custom Column' },
  { value: 'ignore', km: 'មិនប្រើ (ល.រ ស្វ័យប្រវត្តិ)', en: 'Ignore (Auto No.)' },
];

function getTypeLabel(col: AnalyzedColumn, isEn: boolean): string {
  if (col.inferredType === 'index') return isEn ? 'Row #' : 'លេខរៀង';
  if (col.inferredType === 'currency') {
    if (col.currencyUnit === 'USD') return isEn ? 'USD ($)' : 'ប្រាក់ដុល្លារ ($)';
    return isEn ? 'Currency (៛)' : 'ទឹកប្រាក់ (៛)';
  }
  if (col.inferredType === 'number') return isEn ? 'Number' : 'តួលេខ';
  if (col.inferredType === 'date') return isEn ? 'Date' : 'កាលបរិច្ឆេទ';
  if (col.inferredType === 'note') return isEn ? 'Note' : 'ចំណាំ/ភូមិ';
  return isEn ? 'Text' : 'អក្សរ';
}

export default function ExcelImportModal({
  isOpen,
  onClose,
  defaultTarget = 'category',
  initialShowReset = false,
  onImportSuccess,
}: ExcelImportModalProps) {
  const { language } = useLanguage();
  const isEn = language === 'en';

  const [step, setStep] = useState<'upload' | 'configure' | 'result'>('upload');
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('preview');
  const [isDragging, setIsDragging] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [isImporting, setIsImporting] = useState(false);

  const [existingCategories, setExistingCategories] = useState<ExistingFolderRef[]>([]);
  const [existingSeils, setExistingSeils] = useState<ExistingFolderRef[]>([]);
  const [existingStatsCache, setExistingStatsCache] = useState<Record<string, ExistingStats>>({});

  const [drafts, setDrafts] = useState<ParsedSheetDraft[]>([]);
  const [activeSheetId, setActiveSheetId] = useState<string>('');
  const [importedSheetIds, setImportedSheetIds] = useState<string[]>([]);
  const [parseWarnings, setParseWarnings] = useState<string[]>([]);
  const [globalError, setGlobalError] = useState<string>('');
  const [confirmReplaceChecked, setConfirmReplaceChecked] = useState(false);
  const [importResponse, setImportResponse] = useState<BatchImportResponse | null>(null);
  const [showAllRawRows, setShowAllRawRows] = useState(false);
  const [showAllPreviewRows, setShowAllPreviewRows] = useState(false);

  // Clean Slate Reset (Delete All Existing Financial / Name List Data)
  const [showResetPanel, setShowResetPanel] = useState(false);
  const [resetScope, setResetScope] = useState<'all' | 'name_lists' | 'financial_records'>('all');
  const [resetConfirmText, setResetConfirmText] = useState('');
  const [resetUnderstoodChecked, setResetUnderstoodChecked] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [isDownloadingBackup, setIsDownloadingBackup] = useState(false);
  const [resetSuccessInfo, setResetSuccessInfo] = useState<{
    name_list_records: number;
    name_list_categories: number;
    financial_records: number;
    seil_periods: number;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const refreshExistingFolders = async () => {
    try {
      const [cats, seils] = await Promise.all([
        api.getNameListCategories().catch(() => []),
        api.getSeilPeriods().catch(() => []),
      ]);
      if (Array.isArray(cats)) {
        setExistingCategories(cats.map((c: any) => ({ id: c.id, name: c.name })));
      }
      if (Array.isArray(seils)) {
        setExistingSeils(
          seils.map((s: any) => ({
            id: s.id,
            name: s.name,
            date_range_text: s.date_range_text || '',
          }))
        );
      }
    } catch {
      // Non-blocking
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    if (initialShowReset) {
      setShowResetPanel(true);
    }
    refreshExistingFolders();
  }, [isOpen, initialShowReset]);

  const activeDraft = useMemo(
    () => drafts.find((d) => d.id === activeSheetId) || drafts.find((d) => d.selected) || drafts[0] || null,
    [drafts, activeSheetId]
  );

  // Fetch existing record stats whenever an existing target folder is selected
  useEffect(() => {
    if (!activeDraft || activeDraft.mode === 'create_new' || !activeDraft.targetId) return;
    const key = `${activeDraft.targetType}:${activeDraft.targetId}`;
    if (existingStatsCache[key]) return;

    let cancelled = false;
    setExistingStatsCache((prev) => ({
      ...prev,
      [key]: { loading: true, count: 0, totalAmount: 0 },
    }));

    const fetcher =
      activeDraft.targetType === 'category'
        ? api.getNameListRecords(activeDraft.targetId)
        : api.getFinancialRecords(activeDraft.targetId);

    fetcher
      .then((rows: any[]) => {
        if (cancelled) return;
        const list = Array.isArray(rows) ? rows : [];
        const total = list.reduce((sum, r) => sum + (Number(r.amount) || 0), 0);
        setExistingStatsCache((prev) => ({
          ...prev,
          [key]: { loading: false, count: list.length, totalAmount: total },
        }));
      })
      .catch(() => {
        if (cancelled) return;
        setExistingStatsCache((prev) => ({
          ...prev,
          [key]: { loading: false, count: 0, totalAmount: 0 },
        }));
      });

    return () => {
      cancelled = true;
    };
  }, [activeDraft?.targetType, activeDraft?.targetId, activeDraft?.mode]);

  const activeExtracted = useMemo(() => {
    if (!activeDraft) return null;
    return extractRowsFromSheet(activeDraft);
  }, [activeDraft]);

  const handleResetAndClose = () => {
    setStep('upload');
    setInspectorTab('preview');
    setDrafts([]);
    setActiveSheetId('');
    setImportedSheetIds([]);
    setParseWarnings([]);
    setGlobalError('');
    setConfirmReplaceChecked(false);
    setImportResponse(null);
    setShowAllRawRows(false);
    setShowAllPreviewRows(false);
    setShowResetPanel(false);
    setResetConfirmText('');
    setResetUnderstoodChecked(false);
    setResetSuccessInfo(null);
    onClose();
  };

  const handleDownloadQuickBackup = async () => {
    try {
      setIsDownloadingBackup(true);
      setGlobalError('');
      const token = localStorage.getItem('access_token');
      const response = await fetch(`${API_BASE_URL}/api/backup/excel`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) {
        throw new Error(isEn ? 'Failed to download backup' : 'មិនអាចទាញយកឯកសារ Backup បានទេ');
      }
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const today = new Date().toISOString().split('T')[0];
      a.download = `WSD_PreReset_Backup_${today}.xlsx`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
    } catch (err: any) {
      setGlobalError(err?.message || 'Backup error');
    } finally {
      setIsDownloadingBackup(false);
    }
  };

  const isResetConfirmValid =
    resetUnderstoodChecked &&
    ['delete all', 'លុបទាំងអស់'].includes(resetConfirmText.trim().toLowerCase());

  const handleExecuteResetAll = async () => {
    if (!isResetConfirmValid) return;
    setIsResetting(true);
    setGlobalError('');
    try {
      const res = await api.resetFinancialData({
        scope: resetScope,
        confirmText: resetConfirmText.trim(),
        confirmUnderstood: true,
      });
      setResetSuccessInfo(res.deleted);
      setShowResetPanel(false);
      setResetConfirmText('');
      setResetUnderstoodChecked(false);
      setExistingStatsCache({});

      if (resetScope === 'all' || resetScope === 'name_lists') {
        setExistingCategories([]);
      }
      if (resetScope === 'all' || resetScope === 'financial_records') {
        setExistingSeils([]);
      }

      playSuccessSound();
      window.dispatchEvent(new CustomEvent('wsd-data-refreshed'));
      onImportSuccess?.();
    } catch (err: any) {
      setGlobalError(
        err?.message ||
          (isEn ? 'Failed to delete existing data.' : 'បរាជ័យក្នុងការលុបទិន្នន័យចាស់ — សូមពិនិត្យសិទ្ធិ Admin ។')
      );
      playFailSound();
    } finally {
      setIsResetting(false);
    }
  };

  const processFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    setIsParsing(true);
    setGlobalError('');
    setParseWarnings([]);
    setConfirmReplaceChecked(false);
    setImportedSheetIds([]);

    try {
      const { drafts: parsedDrafts, warnings } = await parseExcelFilesToDrafts(
        files,
        defaultTarget,
        existingCategories,
        existingSeils
      );

      setParseWarnings(warnings);

      if (parsedDrafts.length === 0) {
        setGlobalError(
          isEn
            ? 'No readable Excel (.xlsb, .xlsx, .xls) or CSV sheets were found in the selected files.'
            : 'រកមិនឃើញ Sheet ទិន្នន័យដែលអាចអានបានទេ (គាំទ្រ .xlsb, .xlsx, .xlsm, .xls, .ods និង .csv)'
        );
        playFailSound();
        return;
      }

      setDrafts(parsedDrafts);
      const firstSelected = parsedDrafts.find((d) => d.selected) || parsedDrafts[0];
      setActiveSheetId(firstSelected.id);
      setInspectorTab('raw'); // Show Smart Analysis + Raw Sheet inspection FIRST!
      setShowAllRawRows(false);
      setShowAllPreviewRows(false);
      setStep('configure');
    } catch (err: any) {
      setGlobalError(err?.message || (isEn ? 'Failed to read files' : 'មិនអាចអានឯកសារ Excel បានទេ'));
      playFailSound();
    } finally {
      setIsParsing(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (folderInputRef.current) folderInputRef.current.value = '';
    }
  };

  // Single-sheet selection: ticking a sheet switches exclusive focus to that 1 sheet
  const selectSingleSheet = (sheetId: string) => {
    setDrafts((prev) => prev.map((d) => ({ ...d, selected: d.id === sheetId })));
    setActiveSheetId(sheetId);
    setConfirmReplaceChecked(false);
    setGlobalError('');
    setShowAllRawRows(false);
    setShowAllPreviewRows(false);
  };

  const updateActiveDraft = (updater: (draft: ParsedSheetDraft) => ParsedSheetDraft) => {
    if (!activeDraft) return;
    setDrafts((prev) => prev.map((d) => (d.id === activeDraft.id ? updater(d) : d)));
  };

  const handleSetHeaderRow = (newHeaderIdx: number, subHeaderOverride?: number | null) => {
    updateActiveDraft((d) => reanalyzeDraftWithHeader(d, newHeaderIdx, subHeaderOverride));
  };

  const handleToggleColumnIncluded = (colKey: string) => {
    updateActiveDraft((d) => {
      const nextCols = d.columns.map((c) => (c.key === colKey ? { ...c, included: !c.included } : c));
      return { ...d, columns: nextCols, mapping: buildMappingFromColumns(nextCols) };
    });
  };

  const handleRenameColumn = (colKey: string, nextLabel: string) => {
    updateActiveDraft((d) => ({
      ...d,
      columns: d.columns.map((c) => (c.key === colKey ? { ...c, headerLabel: nextLabel } : c)),
    }));
  };

  const handleChangeColumnRole = (colKey: string, nextRole: ColumnRole) => {
    updateActiveDraft((d) => {
      const uniqueRoles: ColumnRole[] = ['name', 'amount', 'income', 'expense', 'type', 'date', 'note', 'referrer'];
      const nextCols = d.columns.map((c) => {
        if (c.key === colKey) {
          const nextAlign =
            nextRole === 'amount' || nextRole === 'income' || nextRole === 'expense'
              ? 'right'
              : nextRole === 'date'
              ? 'center'
              : c.align;
          return {
            ...c,
            role: nextRole,
            included: nextRole !== 'ignore',
            align: nextAlign,
          };
        }
        // Keep singleton semantic roles unique so two columns don't fight over 'name' or 'amount'
        if (uniqueRoles.includes(nextRole) && c.role === nextRole) {
          return { ...c, role: 'custom' as ColumnRole };
        }
        return c;
      });
      return { ...d, columns: nextCols, mapping: buildMappingFromColumns(nextCols) };
    });
  };

  const handleToggleExcludeRow = (rawRowIndex: number) => {
    updateActiveDraft((d) => {
      const set = new Set(d.excludedRawRowIndices || []);
      if (set.has(rawRowIndex)) set.delete(rawRowIndex);
      else set.add(rawRowIndex);
      return { ...d, excludedRawRowIndices: Array.from(set) };
    });
  };

  const handleExecuteSingleSheetImport = async () => {
    if (!activeDraft || !activeExtracted) return;
    setGlobalError('');

    if (activeExtracted.customSchema.length === 0) {
      setGlobalError(
        isEn
          ? 'Please select at least 1 column to build the table.'
          : 'សូមធីកជ្រើសរើសយ៉ាងហោចណាស់ ១ ជួរឈរ ដើម្បីបង្កើតតារាង។'
      );
      return;
    }

    if (activeExtracted.rows.length === 0) {
      setGlobalError(
        isEn
          ? 'No valid data rows found for this Sheet. Please verify the Header Row and Columns.'
          : 'រកមិនឃើញជួរទិន្នន័យត្រឹមត្រូវក្នុង Sheet នេះទេ — សូមពិនិត្យជួរក្បាលតារាង និងជួរឈរឡើងវិញ។'
      );
      return;
    }

    if (activeDraft.mode === 'create_new' && !activeDraft.newFolderName.trim()) {
      setGlobalError(
        isEn ? 'Please enter a folder name.' : 'សូមបញ្ចូលឈ្មោះ Folder ថ្មីសម្រាប់ Sheet នេះ។'
      );
      return;
    }

    if (activeDraft.mode !== 'create_new' && !activeDraft.targetId) {
      setGlobalError(
        isEn ? 'Please choose an existing destination folder.' : 'សូមជ្រើសរើស Folder គោលដៅដែលមានស្រាប់។'
      );
      return;
    }

    if (activeDraft.mode === 'replace_existing' && !confirmReplaceChecked) {
      setGlobalError(
        isEn
          ? 'Please check the confirmation box before replacing existing folder data.'
          : 'សូមធីកយល់ព្រមមុននឹងជំនួសទិន្នន័យចាស់ក្នុង Folder ។'
      );
      return;
    }

    const payload = {
      confirmReplace: activeDraft.mode === 'replace_existing' ? confirmReplaceChecked : false,
      sheets: [
        {
          sheetTitle: activeDraft.sheetName,
          sourceFileName: activeDraft.sourceFileName,
          targetType: activeDraft.targetType,
          mode: activeDraft.mode,
          targetId: activeDraft.mode !== 'create_new' ? activeDraft.targetId : undefined,
          newFolderName: activeDraft.mode === 'create_new' ? activeDraft.newFolderName.trim() : undefined,
          dateRangeText:
            activeDraft.targetType === 'seil' && activeDraft.mode === 'create_new'
              ? activeDraft.dateRangeText.trim()
              : undefined,
          previousBalance:
            activeDraft.targetType === 'seil' && activeDraft.mode === 'create_new'
              ? Number(activeDraft.previousBalance) || 0
              : undefined,
          customSchema: activeDraft.targetType === 'category' ? activeExtracted.customSchema : undefined,
          rows: activeExtracted.rows.map((r) => ({
            name: r.name,
            amount: r.amount,
            note: r.note || null,
            referrer: r.referrer || null,
            type: r.type,
            record_date: r.record_date,
            cells: activeDraft.targetType === 'category' ? r.cells : undefined,
          })),
        },
      ],
    };

    setIsImporting(true);
    try {
      const res: BatchImportResponse = await api.importExcelBatch(payload);
      setImportResponse(res);
      if (res.success) {
        setImportedSheetIds((prev) => (prev.includes(activeDraft.id) ? prev : [...prev, activeDraft.id]));
        playSuccessSound();
        await refreshExistingFolders();
        window.dispatchEvent(new CustomEvent('wsd-data-refreshed'));
        onImportSuccess?.();
      } else {
        playFailSound();
      }
      setStep('result');
    } catch (err: any) {
      setGlobalError(err?.message || (isEn ? 'Import failed' : 'ការនាំចូលបរាជ័យ'));
      playFailSound();
    } finally {
      setIsImporting(false);
    }
  };

  const remainingUnimportedDrafts = useMemo(
    () => drafts.filter((d) => !importedSheetIds.includes(d.id)),
    [drafts, importedSheetIds]
  );

  const handleContinueNextSheet = () => {
    const nextDraft = remainingUnimportedDrafts[0];
    if (nextDraft) {
      selectSingleSheet(nextDraft.id);
      setInspectorTab('raw');
      setStep('configure');
    } else {
      setStep('configure');
    }
  };

  if (!isOpen) return null;

  const activeExistingList = activeDraft?.targetType === 'seil' ? existingSeils : existingCategories;
  const activeStatsKey =
    activeDraft && activeDraft.mode !== 'create_new' && activeDraft.targetId
      ? `${activeDraft.targetType}:${activeDraft.targetId}`
      : '';
  const activeStats = activeStatsKey ? existingStatsCache[activeStatsKey] : undefined;

  const modalWidthClass =
    step === 'configure' ? 'max-w-6xl' : step === 'result' ? 'max-w-2xl' : 'max-w-xl';

  const summaryRowSet = new Set(activeDraft?.analysis.summaryRowIndices || []);
  const bannerRowSet = new Set(activeDraft?.analysis.bannerRowIndices || []);
  const repeatedHeaderSet = new Set(activeDraft?.analysis.repeatedHeaderRowIndices || []);
  const excludedRowSet = new Set(activeDraft?.excludedRawRowIndices || []);

  const visibleRawRowCount = activeDraft
    ? showAllRawRows
      ? activeDraft.rawRows.length
      : Math.min(activeDraft.rawRows.length, 30)
    : 0;

  const canDismiss = !isImporting && !isParsing && !isResetting;

  return (
    <OverlayPortal
      onClose={canDismiss ? handleResetAndClose : undefined}
      closeOnEscape={canDismiss}
      zIndexClass="z-[9020]"
    >
      <div
        onClick={() => canDismiss && handleResetAndClose()}
        className="w-full h-full flex items-center justify-center px-2 sm:px-5 pt-[max(0.5rem,env(safe-area-inset-top))] pb-[max(0.5rem,env(safe-area-inset-bottom))] bg-[#031F18]/60 dark:bg-black/70 backdrop-blur-md font-battambang"
        role="dialog"
        aria-modal="true"
        aria-label={isEn ? 'Import Excel' : 'នាំចូលទិន្នន័យ Excel'}
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className={`w-full ${modalWidthClass} max-h-[calc(var(--wsd-vvh,100dvh)-env(safe-area-inset-top)-env(safe-area-inset-bottom)-1rem)] bg-white dark:bg-[#10252C] rounded-2xl border border-[#EAE6DC] dark:border-teal-900/40 shadow-2xl flex flex-col overflow-hidden transition-[max-width] duration-200`}
        >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-[#F0ECE2] dark:border-teal-900/40 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <FileSpreadsheet className="w-5 h-5 text-[#163F48] dark:text-[#E2BD42] shrink-0" />
            <h2 className="text-base sm:text-lg font-title text-[#12323A] dark:text-white truncate">
              {isEn ? 'Import Excel' : 'នាំចូល Excel'}
            </h2>
            <span className="hidden md:inline text-[11px] font-rajdhani font-semibold text-gray-400 dark:text-slate-500 tracking-wide">
              .xlsb • .xlsx • .xls • .csv
            </span>
          </div>

          <button
            type="button"
            disabled={isImporting || isResetting}
            onClick={handleResetAndClose}
            aria-label={isEn ? 'Close' : 'បិទ'}
            className="p-1.5 text-gray-400 hover:text-gray-700 dark:text-slate-400 dark:hover:text-white rounded-lg transition-colors cursor-pointer disabled:opacity-40"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Compact Step Bar */}
        <div className="px-4 sm:px-5 py-2 border-b border-[#F0ECE2] dark:border-teal-900/40 flex items-center justify-between gap-3 text-xs shrink-0 bg-[#F8F6F0]/70 dark:bg-[#0B171B]/40">
          <div className="flex items-center gap-2.5 sm:gap-3 overflow-x-auto">
            {[
              { id: 'upload', num: '01', labelEn: 'Select File', labelKm: 'ជ្រើសឯកសារ' },
              { id: 'configure', num: '02', labelEn: 'Analyze & Build Table', labelKm: 'វិភាគ និងបង្កើតតារាង' },
              { id: 'result', num: '03', labelEn: 'Done', labelKm: 'រួចរាល់' },
            ].map((item, idx) => {
              const isActive = step === item.id;
              const activeColor =
                item.id === 'result'
                  ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                  : 'text-[#163F48] dark:text-[#E2BD42] font-semibold';
              return (
                <React.Fragment key={item.id}>
                  {idx > 0 && <span className="text-gray-300 dark:text-slate-700">/</span>}
                  <span
                    className={`inline-flex items-center gap-1.5 whitespace-nowrap ${
                      isActive ? activeColor : 'text-gray-400 dark:text-slate-500'
                    }`}
                  >
                    <span className="font-rajdhani font-bold">{item.num}</span>
                    <span>{isEn ? item.labelEn : item.labelKm}</span>
                  </span>
                </React.Fragment>
              );
            })}
          </div>

          {step === 'configure' && drafts.length > 0 && (
            <span className="hidden sm:inline text-[11px] text-[#5C7378] dark:text-slate-400 whitespace-nowrap">
              {isEn
                ? `Single-sheet mode • ${importedSheetIds.length}/${drafts.length} imported`
                : `វិភាគម្ដង ១ Sheet • បាននាំចូល ${importedSheetIds.length}/${drafts.length}`}
            </span>
          )}
        </div>

        {/* Alerts */}
        {(globalError || parseWarnings.length > 0) && (
          <div className="px-4 sm:px-5 pt-3 space-y-2 shrink-0">
            {globalError && (
              <div className="px-3 py-2.5 rounded-xl border border-rose-300 dark:border-rose-900/60 text-xs text-rose-700 dark:text-rose-400 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span className="flex-1">{globalError}</span>
                <button
                  type="button"
                  onClick={() => setGlobalError('')}
                  className="text-rose-400 hover:text-rose-600 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            {parseWarnings.length > 0 && (
              <div className="px-3 py-2 rounded-xl border border-amber-300 dark:border-amber-900/50 text-xs text-amber-800 dark:text-amber-400 space-y-1">
                {parseWarnings.map((w, i) => (
                  <div key={i} className="flex items-start gap-2">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ============================================================ */}
        {/* STEP 1: UPLOAD */}
        {/* ============================================================ */}
        {step === 'upload' && (
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {resetSuccessInfo && (
              <div className="px-3.5 py-2.5 rounded-xl border border-emerald-300 dark:border-emerald-900/60 flex items-center justify-between gap-2 text-xs text-emerald-700 dark:text-emerald-400">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>
                    {isEn
                      ? `Deleted ${resetSuccessInfo.name_list_categories + resetSuccessInfo.seil_periods} folders (${resetSuccessInfo.name_list_records + resetSuccessInfo.financial_records} records).`
                      : `បានលុបទិន្នន័យចាស់រួចរាល់ (${resetSuccessInfo.name_list_categories + resetSuccessInfo.seil_periods} Folder / ${resetSuccessInfo.name_list_records + resetSuccessInfo.financial_records} ជួរ)។`}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setResetSuccessInfo(null)}
                  className="text-emerald-600 hover:text-emerald-800 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Drag & Drop Zone */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                if (e.dataTransfer.files?.length) {
                  processFiles(e.dataTransfer.files);
                }
              }}
              className={`rounded-2xl border-2 border-dashed p-7 sm:p-9 text-center transition-colors ${
                isDragging
                  ? 'border-[#163F48] dark:border-[#E2BD42]'
                  : 'border-[#DDD6C7] dark:border-teal-900/60 hover:border-[#163F48]/60 dark:hover:border-[#E2BD42]/60'
              }`}
            >
              {isParsing ? (
                <div className="flex flex-col items-center gap-2.5 py-4">
                  <Loader2 className="w-8 h-8 animate-spin text-[#163F48] dark:text-[#E2BD42]" />
                  <p className="text-sm font-medium text-[#12323A] dark:text-slate-200">
                    {isEn ? 'Analyzing file structure...' : 'កំពុងអាន និងវិភាគរចនាសម្ព័ន្ធឯកសារ...'}
                  </p>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-3">
                  <Upload className="w-9 h-9 text-[#163F48] dark:text-[#E2BD42]" />
                  <div className="space-y-1">
                    <p className="text-sm sm:text-base font-medium text-[#12323A] dark:text-white">
                      {isEn ? 'Drop Excel / CSV file here' : 'អូសទម្លាក់ឯកសារ Excel ឬ CSV នៅទីនេះ'}
                    </p>
                    <p className="text-xs text-[#5C7378] dark:text-slate-400 max-w-md mx-auto leading-relaxed">
                      {isEn
                        ? 'Smart Analyzer reads rows, columns & headers first, then builds a dynamic table tailored to each selected Sheet (1 Sheet at a time).'
                        : 'ប្រព័ន្ធនឹងវិភាគជួរដេក ជួរឈរ និងក្បាលតារាងជាមុនសិន ទើបបង្កើតតារាងតម្រូវតាមទិន្នន័យជាក់ស្ដែងម្ដង ១ Sheet ។'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#163F48] hover:bg-[#12323A] text-white text-xs sm:text-sm font-medium transition-colors cursor-pointer"
                    >
                      <FileSpreadsheet className="w-4 h-4" />
                      <span>{isEn ? 'Select Excel File' : 'ជ្រើសរើសឯកសារ Excel'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => folderInputRef.current?.click()}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-[#DDD6C7] dark:border-teal-900/50 text-[#12323A] dark:text-slate-200 hover:border-[#163F48] dark:hover:border-[#E2BD42] text-xs sm:text-sm font-medium transition-colors cursor-pointer"
                    >
                      <FolderOpen className="w-4 h-4 text-[#9A7B1C] dark:text-[#E2BD42]" />
                      <span>{isEn ? 'Select Folder' : 'ជ្រើសរើស Folder'}</span>
                    </button>
                  </div>

                  <p className="text-[11px] font-rajdhani font-semibold text-gray-400 dark:text-slate-500 pt-1">
                    .xlsb • .xlsx • .xlsm • .xls • .ods • .csv
                  </p>
                </div>
              )}

              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".xlsb,.xlsx,.xlsm,.xls,.ods,.csv"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.length) processFiles(e.target.files);
                }}
              />
              <input
                ref={folderInputRef}
                type="file"
                multiple
                {...({ webkitdirectory: '', directory: '' } as any)}
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.length) processFiles(e.target.files);
                }}
              />
            </div>

            {/* Clean Slate Reset Bar (Collapsed by default) */}
            <div className="pt-2 border-t border-[#F0ECE2] dark:border-teal-900/40">
              {!showResetPanel ? (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <button
                    type="button"
                    disabled={isDownloadingBackup}
                    onClick={handleDownloadQuickBackup}
                    className="inline-flex items-center gap-1.5 text-[#5C7378] dark:text-slate-400 hover:text-[#163F48] dark:hover:text-[#E2BD42] transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {isDownloadingBackup ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    <span>{isEn ? 'Download Backup (.xlsx)' : 'ទាញយក Backup (.xlsx)'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setShowResetPanel(true);
                      setResetSuccessInfo(null);
                    }}
                    className="inline-flex items-center gap-1.5 text-[#982B2B] dark:text-rose-400 hover:underline transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{isEn ? 'Clear old data' : 'សម្អាតទិន្នន័យចាស់'}</span>
                  </button>
                </div>
              ) : (
                <div className="p-3.5 rounded-xl border border-rose-300 dark:border-rose-900/60 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-[#982B2B] dark:text-rose-400">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>{isEn ? 'Clear Existing Data' : 'លុបទិន្នន័យចាស់ទាំងអស់'}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setShowResetPanel(false);
                        setResetConfirmText('');
                        setResetUnderstoodChecked(false);
                      }}
                      className="text-xs text-gray-500 hover:text-gray-800 dark:hover:text-white cursor-pointer"
                    >
                      {isEn ? 'Cancel' : 'បោះបង់'}
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-1.5">
                    {[
                      { id: 'all' as const, labelEn: 'All', labelKm: 'ទាំងអស់' },
                      { id: 'name_lists' as const, labelEn: 'Name Lists', labelKm: 'បញ្ជីផ្សេងៗ' },
                      { id: 'financial_records' as const, labelEn: 'Financial', labelKm: 'ចំណូល-ចំណាយ' },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setResetScope(opt.id)}
                        className={`py-1.5 px-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                          resetScope === opt.id
                            ? 'border-[#982B2B] text-[#982B2B] dark:text-rose-300 font-semibold'
                            : 'border-[#EAE6DC] dark:border-teal-900/40 text-gray-600 dark:text-slate-400'
                        }`}
                      >
                        {isEn ? opt.labelEn : opt.labelKm}
                      </button>
                    ))}
                  </div>

                  <div className="space-y-2">
                    <input
                      type="text"
                      value={resetConfirmText}
                      onChange={(e) => setResetConfirmText(e.target.value)}
                      placeholder={isEn ? 'Type "DELETE ALL" to confirm' : 'វាយពាក្យ "លុបទាំងអស់" ដើម្បីបញ្ជាក់'}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-rose-300 dark:border-rose-900/60 bg-transparent text-gray-900 dark:text-white focus:outline-none focus:border-[#982B2B]"
                    />

                    <label className="flex items-center gap-2 text-xs text-gray-700 dark:text-slate-300 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={resetUnderstoodChecked}
                        onChange={(e) => setResetUnderstoodChecked(e.target.checked)}
                        className="accent-[#982B2B] w-4 h-4 shrink-0 cursor-pointer"
                      />
                      <span>
                        {isEn
                          ? 'I understand deleted records cannot be restored.'
                          : 'ខ្ញុំយល់ព្រមលុបទិន្នន័យចាស់ជាអចិន្ត្រៃយ៍ (រក្សាទុកគណនី និងកម្មវិធីបុណ្យ)។'}
                      </span>
                    </label>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      disabled={isDownloadingBackup}
                      onClick={handleDownloadQuickBackup}
                      className="inline-flex items-center gap-1.5 text-xs text-[#163F48] dark:text-[#E2BD42] hover:underline cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{isEn ? 'Backup first' : 'ទាញយក Backup សិន'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={!isResetConfirmValid || isResetting}
                      onClick={handleExecuteResetAll}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#982B2B] hover:bg-[#7E2121] text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-40"
                    >
                      {isResetting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                      <span>{isEn ? 'Delete Permanently' : 'លុបចេញទាំងអស់'}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ============================================================ */}
        {/* STEP 2: SINGLE-SHEET SMART ANALYSIS & DYNAMIC TABLE BUILDER */}
        {/* ============================================================ */}
        {step === 'configure' && activeDraft && activeExtracted && (
          <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
            {/* LEFT SIDEBAR: Single-Sheet Selector (Tick 1 Sheet at a Time) */}
            <div className="lg:w-64 shrink-0 border-b lg:border-b-0 lg:border-r border-[#EAE6DC] dark:border-teal-900/40 flex flex-col max-h-44 lg:max-h-none bg-[#F8F6F0]/50 dark:bg-[#0B171B]/30">
              <div className="px-3.5 py-2.5 border-b border-[#EAE6DC] dark:border-teal-900/40 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#12323A] dark:text-slate-200">
                  {isEn ? `Select 1 Sheet (${drafts.length})` : `ធីកយក ១ Sheet (${drafts.length})`}
                </span>
                <span className="text-[11px] font-rajdhani font-semibold text-[#9A7B1C] dark:text-[#E2BD42]">
                  {importedSheetIds.length}/{drafts.length}
                </span>
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-[#EAE6DC]/70 dark:divide-teal-900/30">
                {drafts.map((d) => {
                  const isActive = d.id === activeDraft.id;
                  const isImported = importedSheetIds.includes(d.id);
                  return (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => selectSingleSheet(d.id)}
                      className={`w-full text-left px-3.5 py-2.5 flex items-start gap-2.5 transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-white dark:bg-[#10252C] border-l-2 border-[#163F48] dark:border-[#E2BD42]'
                          : 'hover:bg-white/70 dark:hover:bg-[#10252C]/60'
                      }`}
                    >
                      {/* Radio / single-select tick */}
                      <span
                        className={`mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 transition-colors ${
                          isActive
                            ? 'border-[#163F48] dark:border-[#E2BD42] text-[#163F48] dark:text-[#E2BD42]'
                            : 'border-gray-300 dark:border-slate-600'
                        }`}
                      >
                        {isActive && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                      </span>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1.5">
                          <span
                            className={`text-xs truncate ${
                              isActive
                                ? 'font-semibold text-[#12323A] dark:text-white'
                                : 'text-gray-700 dark:text-slate-300'
                            }`}
                            title={d.sheetName}
                          >
                            {d.sheetName}
                          </span>
                          {isImported && (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                          )}
                        </div>
                        <div className="flex items-center gap-2 mt-0.5 text-[11px] font-rajdhani text-[#5C7378] dark:text-slate-400">
                          <span>
                            {d.analysis.totalRawRows} {isEn ? 'rows' : 'ជួរ'} × {d.analysis.activeColCount}{' '}
                            {isEn ? 'cols' : 'ជួរឈរ'}
                          </span>
                          {isImported && (
                            <span className="font-battambang text-[10px] text-emerald-600 dark:text-emerald-400">
                              {isEn ? 'Imported' : 'រួចរាល់'}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* RIGHT MAIN PANEL: Smart Analysis Report + 3 Inspector Tabs */}
            <div className="flex-1 flex flex-col min-h-0 overflow-y-auto p-4 sm:p-5 space-y-4">
              {/* 1. Smart Pre-Analysis Summary Card */}
              <div className="rounded-xl border border-[#EAE6DC] dark:border-teal-900/40 p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Table2 className="w-4 h-4 text-[#9A7B1C] dark:text-[#E2BD42] shrink-0" />
                    <span className="text-xs sm:text-sm font-semibold text-[#12323A] dark:text-white truncate">
                      {isEn ? 'Structure Analysis:' : 'វិភាគរចនាសម្ព័ន្ធ៖'}{' '}
                      <span className="text-[#163F48] dark:text-[#E2BD42]">{activeDraft.sheetName}</span>
                    </span>
                  </div>
                  <span className="text-[11px] text-[#5C7378] dark:text-slate-400 truncate max-w-[220px]">
                    {activeDraft.sourceFileName}
                  </span>
                </div>

                {/* Clean border-divided metrics strip (No tinted icon boxes) */}
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-1">
                  <div className="px-2.5 py-2 rounded-lg border border-[#EAE6DC] dark:border-teal-900/40">
                    <div className="text-[10.5px] text-[#5C7378] dark:text-slate-400">
                      {isEn ? 'Raw Rows' : 'ជួរដេកដើម'}
                    </div>
                    <div className="font-rajdhani font-bold text-base text-[#12323A] dark:text-white tabular-nums">
                      {activeDraft.analysis.totalRawRows}
                    </div>
                  </div>

                  <div className="px-2.5 py-2 rounded-lg border border-[#EAE6DC] dark:border-teal-900/40">
                    <div className="text-[10.5px] text-[#5C7378] dark:text-slate-400">
                      {isEn ? 'Raw Columns' : 'ជួរឈរដើម'}
                    </div>
                    <div className="font-rajdhani font-bold text-base text-[#12323A] dark:text-white tabular-nums">
                      {activeDraft.analysis.activeColCount}
                    </div>
                  </div>

                  <div className="px-2.5 py-2 rounded-lg border border-[#EAE6DC] dark:border-teal-900/40">
                    <div className="text-[10.5px] text-[#5C7378] dark:text-slate-400">
                      {isEn ? 'Header Row' : 'ក្បាលតារាង'}
                    </div>
                    <div className="font-rajdhani font-bold text-base text-[#163F48] dark:text-[#E2BD42] tabular-nums">
                      {activeDraft.headerRowIndex >= 0
                        ? activeDraft.subHeaderRowIndex >= 0
                          ? `#${activeDraft.rawRowNumbers[activeDraft.headerRowIndex]}+${activeDraft.rawRowNumbers[activeDraft.subHeaderRowIndex]}`
                          : `#${activeDraft.rawRowNumbers[activeDraft.headerRowIndex]}`
                        : isEn
                        ? 'None'
                        : 'គ្មាន'}
                    </div>
                  </div>

                  <div className="px-2.5 py-2 rounded-lg border border-[#EAE6DC] dark:border-teal-900/40">
                    <div className="text-[10.5px] text-[#5C7378] dark:text-slate-400">
                      {isEn ? 'Table Columns' : 'ជួរឈរតារាងថ្មី'}
                    </div>
                    <div className="font-rajdhani font-bold text-base text-[#163F48] dark:text-[#E2BD42] tabular-nums">
                      {activeExtracted.customSchema.length}
                    </div>
                  </div>

                  <div className="px-2.5 py-2 rounded-lg border border-[#EAE6DC] dark:border-teal-900/40 col-span-2 sm:col-span-1">
                    <div className="text-[10.5px] text-[#5C7378] dark:text-slate-400">
                      {isEn ? 'Ready Rows' : 'ជួរត្រៀមបង្កើត'}
                    </div>
                    <div className="font-rajdhani font-bold text-base text-emerald-600 dark:text-emerald-400 tabular-nums">
                      {activeExtracted.rows.length}
                    </div>
                  </div>
                </div>

                {/* Diagnostic findings */}
                {activeDraft.analysis.notices.length > 0 && (
                  <div className="flex flex-wrap gap-x-4 gap-y-1 pt-0.5 text-[11px] text-[#5C7378] dark:text-slate-300">
                    {activeDraft.analysis.notices.map((note, idx) => (
                      <span key={idx} className="inline-flex items-center gap-1">
                        <span className="text-[#9A7B1C] dark:text-[#E2BD42]">•</span>
                        <span>{note}</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* 2. Destination & Folder Settings Bar */}
              <div className="rounded-xl border border-[#EAE6DC] dark:border-teal-900/40 p-3.5 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                  {/* Target Section */}
                  <div className="sm:col-span-4 space-y-1">
                    <label className="block text-[11px] font-medium text-[#5C7378] dark:text-slate-400">
                      {isEn ? 'Destination Section' : 'ទីតាំងរក្សាទុក'}
                    </label>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          updateActiveDraft((d) => ({
                            ...d,
                            targetType: 'category',
                            targetId: '',
                            mode: 'create_new',
                          }))
                        }
                        className={`py-2 px-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                          activeDraft.targetType === 'category'
                            ? 'border-[#163F48] dark:border-[#E2BD42] text-[#163F48] dark:text-[#E2BD42] font-semibold'
                            : 'border-[#EAE6DC] dark:border-teal-900/40 text-gray-500 dark:text-slate-400'
                        }`}
                      >
                        {isEn ? 'Name Lists' : 'បញ្ជីផ្សេងៗ'}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          updateActiveDraft((d) => ({
                            ...d,
                            targetType: 'seil',
                            targetId: '',
                            mode: 'create_new',
                          }))
                        }
                        className={`py-2 px-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                          activeDraft.targetType === 'seil'
                            ? 'border-[#163F48] dark:border-[#E2BD42] text-[#163F48] dark:text-[#E2BD42] font-semibold'
                            : 'border-[#EAE6DC] dark:border-teal-900/40 text-gray-500 dark:text-slate-400'
                        }`}
                      >
                        {isEn ? 'Financial' : 'ចំណូល-ចំណាយ'}
                      </button>
                    </div>
                  </div>

                  {/* Mode */}
                  <div className="sm:col-span-4 space-y-1">
                    <label className="block text-[11px] font-medium text-[#5C7378] dark:text-slate-400">
                      {isEn ? 'Import Mode' : 'វិធីនាំចូល'}
                    </label>
                    <div className="grid grid-cols-3 gap-1">
                      {[
                        { id: 'create_new' as ImportMode, icon: FolderPlus, km: 'Folder ថ្មី', en: 'New' },
                        { id: 'append_new' as ImportMode, icon: PlusCircle, km: 'បន្ថែម', en: 'Append' },
                        { id: 'replace_existing' as ImportMode, icon: RefreshCw, km: 'ជំនួស', en: 'Replace' },
                      ].map((m) => {
                        const Icon = m.icon;
                        const active = activeDraft.mode === m.id;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => {
                              setConfirmReplaceChecked(false);
                              updateActiveDraft((d) => ({
                                ...d,
                                mode: m.id,
                                targetId:
                                  m.id !== 'create_new' && !d.targetId && activeExistingList[0]
                                    ? activeExistingList[0].id
                                    : d.targetId,
                              }));
                            }}
                            className={`py-2 px-1.5 rounded-lg border text-[11px] font-medium inline-flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                              active
                                ? m.id === 'replace_existing'
                                  ? 'border-amber-500 text-amber-700 dark:text-amber-400 font-semibold'
                                  : 'border-[#163F48] dark:border-[#E2BD42] text-[#163F48] dark:text-[#E2BD42] font-semibold'
                                : 'border-[#EAE6DC] dark:border-teal-900/40 text-gray-500 dark:text-slate-400'
                            }`}
                          >
                            <Icon className="w-3 h-3 shrink-0" />
                            <span className="truncate">{isEn ? m.en : m.km}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Folder Name / Existing Selector */}
                  <div className="sm:col-span-4 space-y-1">
                    <label className="block text-[11px] font-medium text-[#5C7378] dark:text-slate-400">
                      {activeDraft.mode === 'create_new'
                        ? isEn
                          ? 'New Folder Name'
                          : 'ឈ្មោះ Folder ថ្មី'
                        : isEn
                        ? 'Target Folder'
                        : 'Folder គោលដៅ'}
                    </label>
                    {activeDraft.mode === 'create_new' ? (
                      <input
                        type="text"
                        value={activeDraft.newFolderName}
                        onChange={(e) =>
                          updateActiveDraft((d) => ({ ...d, newFolderName: e.target.value }))
                        }
                        placeholder={isEn ? 'Enter folder name...' : 'វាយឈ្មោះ Folder...'}
                        className="w-full px-3 py-2 rounded-lg border border-[#DDD6C7] dark:border-teal-900/50 bg-transparent text-xs text-gray-900 dark:text-white focus:outline-none focus:border-[#163F48] dark:focus:border-[#E2BD42]"
                      />
                    ) : (
                      <select
                        value={activeDraft.targetId}
                        onChange={(e) =>
                          updateActiveDraft((d) => ({ ...d, targetId: e.target.value }))
                        }
                        className="w-full px-3 py-2 rounded-lg border border-[#DDD6C7] dark:border-teal-900/50 bg-white dark:bg-[#0B171B] text-xs text-gray-900 dark:text-white focus:outline-none focus:border-[#163F48] dark:focus:border-[#E2BD42]"
                      >
                        <option value="">{isEn ? '-- Select Folder --' : '-- ជ្រើសរើស Folder --'}</option>
                        {activeExistingList.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.date_range_text ? `${f.name} (${f.date_range_text})` : f.name}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>

                {/* Optional Seil fields */}
                {activeDraft.targetType === 'seil' && activeDraft.mode === 'create_new' && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1 border-t border-[#F0ECE2] dark:border-teal-900/30">
                    <div>
                      <label className="block text-[11px] text-[#5C7378] dark:text-slate-400 mb-1">
                        {isEn ? 'Date Range (Optional)' : 'កាលបរិច្ឆេទ (ស្រេចចិត្ត)'}
                      </label>
                      <input
                        type="text"
                        value={activeDraft.dateRangeText}
                        onChange={(e) =>
                          updateActiveDraft((d) => ({ ...d, dateRangeText: e.target.value }))
                        }
                        placeholder="ឧ. ០១-១៥ ឧសភា"
                        className="w-full px-3 py-1.5 rounded-lg border border-[#DDD6C7] dark:border-teal-900/50 bg-transparent text-xs text-gray-900 dark:text-white focus:outline-none focus:border-[#163F48]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#5C7378] dark:text-slate-400 mb-1">
                        {isEn ? 'Previous Balance (៛)' : 'សមតុល្យចាស់ (៛)'}
                      </label>
                      <input
                        type="number"
                        value={activeDraft.previousBalance || ''}
                        onChange={(e) =>
                          updateActiveDraft((d) => ({
                            ...d,
                            previousBalance: Number(e.target.value) || 0,
                          }))
                        }
                        placeholder="0"
                        className="w-full px-3 py-1.5 rounded-lg border border-[#DDD6C7] dark:border-teal-900/50 bg-transparent text-xs font-rajdhani font-semibold text-gray-900 dark:text-white focus:outline-none focus:border-[#163F48]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#5C7378] dark:text-slate-400 mb-1">
                        {isEn ? 'Default Row Type' : 'ប្រភេទលំនាំដើម'}
                      </label>
                      <select
                        value={activeDraft.defaultRecordType}
                        onChange={(e) =>
                          updateActiveDraft((d) => ({
                            ...d,
                            defaultRecordType: e.target.value as 'income' | 'expense',
                          }))
                        }
                        className="w-full px-3 py-1.5 rounded-lg border border-[#DDD6C7] dark:border-teal-900/50 bg-white dark:bg-[#0B171B] text-xs text-gray-900 dark:text-white focus:outline-none focus:border-[#163F48]"
                      >
                        <option value="income">{isEn ? 'Income' : 'ចំណូល'}</option>
                        <option value="expense">{isEn ? 'Expense' : 'ចំណាយ'}</option>
                      </select>
                    </div>
                  </div>
                )}

                {activeStats && !activeStats.loading && activeDraft.mode !== 'create_new' && (
                  <div className="text-[11px] text-[#5C7378] dark:text-slate-400 flex items-center gap-2 pt-1 border-t border-[#F0ECE2] dark:border-teal-900/30">
                    <span>{isEn ? 'Existing in folder:' : 'ទិន្នន័យមានស្រាប់ក្នុង Folder៖'}</span>
                    <strong className="font-rajdhani font-bold text-[#12323A] dark:text-white">
                      {activeStats.count} {isEn ? 'rows' : 'ជួរ'} • {activeStats.totalAmount.toLocaleString()}៛
                    </strong>
                  </div>
                )}
              </div>

              {/* 3. Interactive 3-Tab Smart Inspector */}
              <div className="rounded-xl border border-[#EAE6DC] dark:border-teal-900/40 overflow-hidden flex flex-col">
                {/* Tab Header */}
                <div className="flex items-center border-b border-[#EAE6DC] dark:border-teal-900/40 bg-[#F8F6F0]/70 dark:bg-[#0B171B]/50 overflow-x-auto">
                  {[
                    {
                      id: 'raw' as InspectorTab,
                      icon: Grid3X3,
                      km: `១. ទិន្នន័យដើម (${activeDraft.rawRows.length} ជួរ)`,
                      en: `1. Raw Sheet (${activeDraft.rawRows.length})`,
                    },
                    {
                      id: 'columns' as InspectorTab,
                      icon: Columns3,
                      km: `២. ក្បាលតារាង និងជួរឈរ (${activeExtracted.customSchema.length}/${activeDraft.columns.length})`,
                      en: `2. Columns (${activeExtracted.customSchema.length}/${activeDraft.columns.length})`,
                    },
                    {
                      id: 'preview' as InspectorTab,
                      icon: Table2,
                      km: `៣. តារាងដែលនឹងបង្កើត (${activeExtracted.rows.length} ជួរ)`,
                      en: `3. Generated Table (${activeExtracted.rows.length})`,
                    },
                  ].map((tab) => {
                    const Icon = tab.icon;
                    const active = inspectorTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setInspectorTab(tab.id)}
                        className={`flex items-center gap-1.5 px-3.5 py-2.5 text-xs whitespace-nowrap border-b-2 transition-colors cursor-pointer ${
                          active
                            ? 'border-[#163F48] dark:border-[#E2BD42] text-[#163F48] dark:text-[#E2BD42] font-semibold bg-white dark:bg-[#10252C]'
                            : 'border-transparent text-[#5C7378] dark:text-slate-400 hover:text-[#12323A] dark:hover:text-white'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5 shrink-0" />
                        <span>{isEn ? tab.en : tab.km}</span>
                      </button>
                    );
                  })}
                </div>

                {/* TAB 1: RAW SHEET GRID (Click any row to set Header Row!) */}
                {inspectorTab === 'raw' && (
                  <div className="p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <p className="text-[#5C7378] dark:text-slate-300">
                        {isEn
                          ? 'Click any row below to set it as the Header Row. Columns will auto-reanalyze immediately.'
                          : 'ចុចលើជួរណាមួយខាងក្រោមដើម្បីកំណត់ជា «ជួរក្បាលតារាង» ប្រព័ន្ធនឹងវិភាគជួរឈរឡើងវិញភ្លាមៗ។'}
                      </p>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleSetHeaderRow(-1, -1)}
                          className={`px-2.5 py-1 rounded-lg border text-[11px] transition-colors cursor-pointer ${
                            activeDraft.headerRowIndex === -1
                              ? 'border-[#163F48] dark:border-[#E2BD42] text-[#163F48] dark:text-[#E2BD42] font-semibold'
                              : 'border-[#EAE6DC] dark:border-teal-900/40 text-gray-600 dark:text-slate-400'
                          }`}
                        >
                          {isEn ? 'No Header Row' : 'គ្មានក្បាលតារាង'}
                        </button>

                        {activeDraft.headerRowIndex >= 0 && activeDraft.headerRowIndex + 1 < activeDraft.rawRows.length && (
                          <button
                            type="button"
                            onClick={() =>
                              handleSetHeaderRow(
                                activeDraft.headerRowIndex,
                                activeDraft.subHeaderRowIndex >= 0 ? -1 : activeDraft.headerRowIndex + 1
                              )
                            }
                            className={`px-2.5 py-1 rounded-lg border text-[11px] transition-colors cursor-pointer ${
                              activeDraft.subHeaderRowIndex >= 0
                                ? 'border-[#9A7B1C] dark:border-[#E2BD42] text-[#9A7B1C] dark:text-[#E2BD42] font-semibold'
                                : 'border-[#EAE6DC] dark:border-teal-900/40 text-gray-600 dark:text-slate-400'
                            }`}
                          >
                            {activeDraft.subHeaderRowIndex >= 0
                              ? isEn
                                ? 'Merged 2-Row Header: ON'
                                : 'ក្បាលតារាង ២ ជួរ៖ បើក'
                              : isEn
                              ? 'Merge Next Row as Sub-Header'
                              : 'ផ្គួបជួរបន្ទាប់ជាក្បាលរង'}
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            const autoHeader = detectHeaderRowIndex(activeDraft.rawRows);
                            handleSetHeaderRow(autoHeader, null);
                          }}
                          className="px-2.5 py-1 rounded-lg border border-[#EAE6DC] dark:border-teal-900/40 text-[11px] text-[#5C7378] dark:text-slate-300 hover:border-[#163F48] dark:hover:border-[#E2BD42] transition-colors cursor-pointer"
                        >
                          {isEn ? 'Auto-Detect' : 'វិភាគស្វ័យប្រវត្តិ'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setInspectorTab('columns')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#163F48] dark:border-[#E2BD42] text-[11px] font-medium text-[#163F48] dark:text-[#E2BD42] cursor-pointer"
                        >
                          <span>{isEn ? 'Next: Columns' : 'បន្ទាប់៖ ពិនិត្យជួរឈរ'}</span>
                          <ArrowRight className="w-3 h-3" />
                        </button>
                      </div>
                    </div>

                    <div className="overflow-x-auto max-h-72 border border-[#EAE6DC] dark:border-teal-900/40 rounded-lg">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead className="sticky top-0 z-10 bg-[#F3EFE6] dark:bg-[#0D2026] text-[#5C7378] dark:text-slate-300">
                          <tr className="border-b border-[#EAE6DC] dark:border-teal-900/40">
                            <th className="px-2 py-1.5 text-center font-rajdhani font-bold w-14 border-r border-[#EAE6DC] dark:border-teal-900/40">
                              #
                            </th>
                            <th className="px-2 py-1.5 text-center w-24 whitespace-nowrap border-r border-[#EAE6DC] dark:border-teal-900/40">
                              {isEn ? 'Status' : 'ស្ថានភាព'}
                            </th>
                            {Array.from({ length: activeDraft.maxCols }, (_, cIdx) => (
                              <th
                                key={cIdx}
                                className="px-2.5 py-1.5 text-center font-rajdhani font-bold border-r border-[#EAE6DC] dark:border-teal-900/40 min-w-[90px]"
                              >
                                {columnIndexToLetter(cIdx)}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {activeDraft.rawRows.slice(0, visibleRawRowCount).map((row, rIdx) => {
                            const isHeader = rIdx === activeDraft.headerRowIndex;
                            const isSubHeader = rIdx === activeDraft.subHeaderRowIndex;
                            const isBanner = bannerRowSet.has(rIdx);
                            const isSummary = summaryRowSet.has(rIdx);
                            const isRepeated = repeatedHeaderSet.has(rIdx);
                            const excelRowNo = activeDraft.rawRowNumbers[rIdx] ?? rIdx + 1;

                            let rowClass =
                              'hover:bg-[#F8F6F0] dark:hover:bg-[#15313A]/60 cursor-pointer border-b border-[#EAE6DC]/70 dark:border-teal-900/30 transition-colors';
                            if (isHeader) {
                              rowClass =
                                'bg-[#163F48]/10 dark:bg-[#E2BD42]/15 font-semibold border-b-2 border-[#163F48] dark:border-[#E2BD42] cursor-pointer';
                            } else if (isSubHeader) {
                              rowClass =
                                'bg-[#E2BD42]/10 dark:bg-[#E2BD42]/10 font-medium border-b border-[#9A7B1C]/50 cursor-pointer';
                            } else if (isBanner || isRepeated) {
                              rowClass =
                                'opacity-55 italic hover:opacity-90 cursor-pointer border-b border-[#EAE6DC]/60 dark:border-teal-900/20';
                            } else if (isSummary) {
                              rowClass =
                                'text-amber-700 dark:text-amber-400 border-b border-amber-300/60 dark:border-amber-900/40 cursor-pointer';
                            }

                            return (
                              <tr
                                key={rIdx}
                                onClick={() => handleSetHeaderRow(rIdx)}
                                title={isEn ? 'Click to set as Header Row' : 'ចុចដើម្បីជ្រើសជួរនេះជាក្បាលតារាង'}
                                className={rowClass}
                              >
                                <td className="px-2 py-1.5 text-center font-rajdhani font-bold text-[#5C7378] dark:text-slate-400 border-r border-[#EAE6DC] dark:border-teal-900/40">
                                  {excelRowNo}
                                </td>
                                <td className="px-2 py-1.5 text-center whitespace-nowrap border-r border-[#EAE6DC] dark:border-teal-900/40 text-[10.5px]">
                                  {isHeader ? (
                                    <span className="font-semibold text-[#163F48] dark:text-[#E2BD42]">
                                      {isEn ? 'Header' : 'ក្បាលតារាង'}
                                    </span>
                                  ) : isSubHeader ? (
                                    <span className="font-medium text-[#9A7B1C] dark:text-[#E2BD42]">
                                      {isEn ? 'Sub-Header' : 'ក្បាលរង'}
                                    </span>
                                  ) : isBanner ? (
                                    <span className="text-gray-400 dark:text-slate-500">
                                      {isEn ? 'Title' : 'ចំណងជើង'}
                                    </span>
                                  ) : isRepeated ? (
                                    <span className="text-gray-400 dark:text-slate-500">
                                      {isEn ? 'Repeat' : 'ជាន់ក្បាល'}
                                    </span>
                                  ) : isSummary ? (
                                    <span className="text-amber-700 dark:text-amber-400 font-medium">
                                      {isEn ? 'Total' : 'ជួរសរុប'}
                                    </span>
                                  ) : (
                                    <span className="text-emerald-600 dark:text-emerald-400">
                                      {isEn ? 'Data' : 'ទិន្នន័យ'}
                                    </span>
                                  )}
                                </td>
                                {Array.from({ length: activeDraft.maxCols }, (_, cIdx) => (
                                  <td
                                    key={cIdx}
                                    className="px-2.5 py-1.5 border-r border-[#EAE6DC]/60 dark:border-teal-900/30 max-w-[200px] truncate text-gray-800 dark:text-slate-200"
                                    title={row[cIdx] || ''}
                                  >
                                    {row[cIdx] || <span className="text-gray-300 dark:text-slate-700">—</span>}
                                  </td>
                                ))}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {activeDraft.rawRows.length > 30 && (
                      <div className="flex justify-center">
                        <button
                          type="button"
                          onClick={() => setShowAllRawRows((v) => !v)}
                          className="text-xs text-[#163F48] dark:text-[#E2BD42] hover:underline cursor-pointer"
                        >
                          {showAllRawRows
                            ? isEn
                              ? 'Show first 30 rows'
                              : 'បង្ហាញតែ ៣០ ជួរដំបូង'
                            : isEn
                            ? `Show all ${activeDraft.rawRows.length} rows`
                            : `បង្ហាញទាំងអស់ (${activeDraft.rawRows.length} ជួរ)`}
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* TAB 2: DYNAMIC COLUMN SCHEMA BUILDER */}
                {inspectorTab === 'columns' && (
                  <div className="p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <p className="text-[#5C7378] dark:text-slate-300">
                        {isEn
                          ? 'Toggle which columns to build in the new table, rename headers, or adjust column roles.'
                          : 'ធីកជ្រើសរើសជួរឈរដែលត្រូវបង្កើតក្នុងតារាងថ្មី កែឈ្មោះក្បាលជួរឈរ ឬកំណត់តួនាទីតាមទិន្នន័យជាក់ស្ដែង។'}
                      </p>
                      <button
                        type="button"
                        onClick={() => setInspectorTab('preview')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#163F48] dark:border-[#E2BD42] text-[11px] font-medium text-[#163F48] dark:text-[#E2BD42] cursor-pointer"
                      >
                        <span>{isEn ? 'Next: Preview Table' : 'បន្ទាប់៖ មើលតារាងលទ្ធផល'}</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>

                    <div className="overflow-x-auto border border-[#EAE6DC] dark:border-teal-900/40 rounded-lg">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-[#F3EFE6] dark:bg-[#0D2026] text-[#12323A] dark:text-slate-200 border-b border-[#EAE6DC] dark:border-teal-900/40">
                            <th className="px-2.5 py-2 text-center w-10 border-r border-[#EAE6DC] dark:border-teal-900/40">
                              {isEn ? 'Use' : 'យក'}
                            </th>
                            <th className="px-2.5 py-2 text-center w-12 font-rajdhani font-bold border-r border-[#EAE6DC] dark:border-teal-900/40">
                              Col
                            </th>
                            <th className="px-2.5 py-2 min-w-[160px] border-r border-[#EAE6DC] dark:border-teal-900/40">
                              {isEn ? 'Column Header (Editable)' : 'ឈ្មោះក្បាលជួរឈរ (អាចកែបាន)'}
                            </th>
                            <th className="px-2.5 py-2 min-w-[170px] border-r border-[#EAE6DC] dark:border-teal-900/40">
                              {isEn ? 'Role in System' : 'តួនាទីក្នុងប្រព័ន្ធ'}
                            </th>
                            <th className="px-2.5 py-2 whitespace-nowrap border-r border-[#EAE6DC] dark:border-teal-900/40">
                              {isEn ? 'Detected Type' : 'ប្រភេទទិន្នន័យ'}
                            </th>
                            <th className="px-2.5 py-2 min-w-[180px]">
                              {isEn ? 'Sample Values' : 'ឧទាហរណ៍ទិន្នន័យជាក់ស្ដែង'}
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EAE6DC]/70 dark:divide-teal-900/30">
                          {activeDraft.columns.map((col) => (
                            <tr
                              key={col.key}
                              className={
                                col.included
                                  ? 'bg-white dark:bg-[#10252C]'
                                  : 'bg-[#F8F6F0]/60 dark:bg-[#0B171B]/40 opacity-55'
                              }
                            >
                              <td className="px-2.5 py-2 text-center border-r border-[#EAE6DC] dark:border-teal-900/40">
                                <input
                                  type="checkbox"
                                  checked={col.included}
                                  onChange={() => handleToggleColumnIncluded(col.key)}
                                  className="accent-[#163F48] w-4 h-4 cursor-pointer"
                                />
                              </td>
                              <td className="px-2.5 py-2 text-center font-rajdhani font-bold text-[#163F48] dark:text-[#E2BD42] border-r border-[#EAE6DC] dark:border-teal-900/40">
                                {col.letter}
                              </td>
                              <td className="px-2.5 py-1.5 border-r border-[#EAE6DC] dark:border-teal-900/40">
                                <input
                                  type="text"
                                  value={col.headerLabel}
                                  onChange={(e) => handleRenameColumn(col.key, e.target.value)}
                                  className="w-full px-2 py-1 rounded border border-[#DDD6C7] dark:border-teal-900/50 bg-transparent text-xs text-gray-900 dark:text-white focus:outline-none focus:border-[#163F48] dark:focus:border-[#E2BD42]"
                                />
                              </td>
                              <td className="px-2.5 py-1.5 border-r border-[#EAE6DC] dark:border-teal-900/40">
                                <select
                                  value={col.role}
                                  onChange={(e) =>
                                    handleChangeColumnRole(col.key, e.target.value as ColumnRole)
                                  }
                                  className="w-full px-2 py-1 rounded border border-[#DDD6C7] dark:border-teal-900/50 bg-white dark:bg-[#0B171B] text-xs text-gray-900 dark:text-white focus:outline-none focus:border-[#163F48]"
                                >
                                  {ROLE_OPTIONS.map((opt) => (
                                    <option key={opt.value} value={opt.value}>
                                      {isEn ? opt.en : opt.km}
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td className="px-2.5 py-2 whitespace-nowrap border-r border-[#EAE6DC] dark:border-teal-900/40">
                                <span className="text-[11px] font-medium text-[#163F48] dark:text-[#E2BD42]">
                                  {getTypeLabel(col, isEn)}
                                </span>
                                <span className="ml-1.5 text-[10.5px] font-rajdhani text-gray-400 dark:text-slate-500">
                                  ({col.nonEmptyCount})
                                </span>
                              </td>
                              <td className="px-2.5 py-2 text-[11px] text-[#5C7378] dark:text-slate-400 max-w-[240px] truncate">
                                {col.sampleValues.length > 0 ? col.sampleValues.join(' • ') : '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {/* TAB 3: LIVE GENERATED TABLE PREVIEW */}
                {inspectorTab === 'preview' && (
                  <div className="p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex flex-wrap items-center gap-3">
                        <label className="inline-flex items-center gap-1.5 text-[#12323A] dark:text-slate-200 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={activeDraft.skipSummaryRows}
                            onChange={(e) =>
                              updateActiveDraft((d) => ({ ...d, skipSummaryRows: e.target.checked }))
                            }
                            className="accent-[#163F48] w-3.5 h-3.5 cursor-pointer"
                          />
                          <span>
                            {isEn
                              ? `Skip summary/total rows (${activeExtracted.skippedSummaryRows})`
                              : `រំលងជួរសរុប/Total (${activeExtracted.skippedSummaryRows})`}
                          </span>
                        </label>

                        {activeExtracted.excludedByUserRows > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              updateActiveDraft((d) => ({ ...d, excludedRawRowIndices: [] }))
                            }
                            className="text-[11px] text-[#9A7B1C] dark:text-[#E2BD42] hover:underline cursor-pointer"
                          >
                            {isEn
                              ? `Restore ${activeExtracted.excludedByUserRows} unchecked row(s)`
                              : `យកជួរដែលដកចេញ (${activeExtracted.excludedByUserRows}) ត្រឡប់វិញ`}
                          </button>
                        )}
                      </div>

                      <div className="text-[11px] font-rajdhani font-semibold text-[#163F48] dark:text-[#E2BD42] tabular-nums">
                        {activeExtracted.rows.length} {isEn ? 'rows' : 'ជួរ'} •{' '}
                        {activeExtracted.customSchema.length} {isEn ? 'cols' : 'ជួរឈរ'}
                        {activeExtracted.totalAmount > 0 && (
                          <> • {activeExtracted.totalAmount.toLocaleString()}៛</>
                        )}
                      </div>
                    </div>

                    {activeExtracted.rows.length === 0 ? (
                      <div className="py-8 text-center text-xs text-rose-600 dark:text-rose-400 space-y-2">
                        <AlertTriangle className="w-6 h-6 mx-auto" />
                        <p>
                          {isEn
                            ? 'No valid rows extracted. Switch to Tab 1 (Raw Sheet) to pick the correct Header Row or Tab 2 (Columns) to adjust column roles.'
                            : 'មិនទាន់មានជួរទិន្នន័យត្រឹមត្រូវទេ — សូមចូលទៅផ្ទាំង «១. ទិន្នន័យដើម» ដើម្បីចុចជ្រើសជួរក្បាលតារាង ឬផ្ទាំង «២. ក្បាលតារាង» ដើម្បីពិនិត្យជួរឈរ។'}
                        </p>
                      </div>
                    ) : (
                      <>
                        <div className="overflow-x-auto max-h-72 border border-[#EAE6DC] dark:border-teal-900/40 rounded-lg">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead className="sticky top-0 z-10 bg-[#F3EFE6] dark:bg-[#0D2026] text-[#12323A] dark:text-slate-200">
                              <tr className="border-b border-[#EAE6DC] dark:border-teal-900/40">
                                <th className="px-2 py-2 text-center w-9 border-r border-[#EAE6DC] dark:border-teal-900/40">
                                  ✓
                                </th>
                                <th className="px-2 py-2 text-center w-12 font-rajdhani font-bold border-r border-[#EAE6DC] dark:border-teal-900/40">
                                  ល.រ
                                </th>
                                {activeDraft.targetType === 'seil' ? (
                                  <>
                                    <th className="px-2.5 py-2 whitespace-nowrap border-r border-[#EAE6DC] dark:border-teal-900/40">
                                      {isEn ? 'Type' : 'ប្រភេទ'}
                                    </th>
                                    <th className="px-2.5 py-2 min-w-[180px] border-r border-[#EAE6DC] dark:border-teal-900/40">
                                      {isEn ? 'Description' : 'ឈ្មោះ / បរិយាយ'}
                                    </th>
                                    <th className="px-2.5 py-2 text-right whitespace-nowrap border-r border-[#EAE6DC] dark:border-teal-900/40">
                                      {isEn ? 'Amount' : 'ទឹកប្រាក់'}
                                    </th>
                                    <th className="px-2.5 py-2 whitespace-nowrap border-r border-[#EAE6DC] dark:border-teal-900/40">
                                      {isEn ? 'Date' : 'កាលបរិច្ឆេទ'}
                                    </th>
                                    <th className="px-2.5 py-2 min-w-[140px]">
                                      {isEn ? 'Note / Extra Columns' : 'ចំណាំ / ព័ត៌មានបន្ថែម'}
                                    </th>
                                  </>
                                ) : (
                                  activeExtracted.customSchema.map((col) => (
                                    <th
                                      key={col.key}
                                      className={`px-2.5 py-2 whitespace-nowrap border-r last:border-r-0 border-[#EAE6DC] dark:border-teal-900/40 ${
                                        col.align === 'right'
                                          ? 'text-right'
                                          : col.align === 'center'
                                          ? 'text-center'
                                          : 'text-left'
                                      }`}
                                    >
                                      {col.label}
                                    </th>
                                  ))
                                )}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#EAE6DC]/70 dark:divide-teal-900/30">
                              {(showAllPreviewRows
                                ? activeExtracted.rows
                                : activeExtracted.rows.slice(0, 30)
                              ).map((row, idx) => (
                                <tr
                                  key={`${row.rawRowIndex}-${row.type}-${idx}`}
                                  className="odd:bg-white even:bg-[#F8F6F0]/60 dark:odd:bg-[#10252C] dark:even:bg-[#0D2026]/60"
                                >
                                  <td className="px-2 py-1.5 text-center border-r border-[#EAE6DC] dark:border-teal-900/40">
                                    <input
                                      type="checkbox"
                                      checked={!excludedRowSet.has(row.rawRowIndex)}
                                      onChange={() => handleToggleExcludeRow(row.rawRowIndex)}
                                      title={isEn ? 'Uncheck to exclude this row' : 'ដោះធីកដើម្បីមិននាំចូលជួរនេះ'}
                                      className="accent-[#163F48] w-3.5 h-3.5 cursor-pointer"
                                    />
                                  </td>
                                  <td className="px-2 py-1.5 text-center font-rajdhani font-semibold text-gray-500 dark:text-slate-400 border-r border-[#EAE6DC] dark:border-teal-900/40">
                                    {idx + 1}
                                  </td>

                                  {activeDraft.targetType === 'seil' ? (
                                    <>
                                      <td className="px-2.5 py-1.5 whitespace-nowrap border-r border-[#EAE6DC] dark:border-teal-900/40">
                                        <span
                                          className={
                                            row.type === 'expense'
                                              ? 'text-[#982B2B] dark:text-rose-400 font-medium'
                                              : 'text-emerald-600 dark:text-emerald-400 font-medium'
                                          }
                                        >
                                          {row.type === 'expense'
                                            ? isEn
                                              ? 'Expense'
                                              : 'ចំណាយ'
                                            : isEn
                                            ? 'Income'
                                            : 'ចំណូល'}
                                        </span>
                                      </td>
                                      <td className="px-2.5 py-1.5 text-gray-900 dark:text-white border-r border-[#EAE6DC] dark:border-teal-900/40">
                                        {row.name}
                                      </td>
                                      <td className="px-2.5 py-1.5 text-right font-rajdhani font-bold tabular-nums text-[#163F48] dark:text-[#E2BD42] border-r border-[#EAE6DC] dark:border-teal-900/40">
                                        {row.amount.toLocaleString()}៛
                                      </td>
                                      <td className="px-2.5 py-1.5 font-rajdhani text-gray-500 dark:text-slate-400 whitespace-nowrap border-r border-[#EAE6DC] dark:border-teal-900/40">
                                        {row.record_date || '—'}
                                      </td>
                                      <td className="px-2.5 py-1.5 text-gray-600 dark:text-slate-300 max-w-[220px] truncate">
                                        {row.note || '—'}
                                      </td>
                                    </>
                                  ) : (
                                    activeExtracted.customSchema.map((col) => {
                                      const val = row.cells[col.key];
                                      const isNum = typeof val === 'number';
                                      return (
                                        <td
                                          key={col.key}
                                          className={`px-2.5 py-1.5 border-r last:border-r-0 border-[#EAE6DC] dark:border-teal-900/40 ${
                                            col.align === 'right'
                                              ? 'text-right font-rajdhani font-semibold tabular-nums text-[#163F48] dark:text-[#E2BD42] whitespace-nowrap'
                                              : col.align === 'center'
                                              ? 'text-center text-gray-700 dark:text-slate-300'
                                              : 'text-left text-gray-900 dark:text-white'
                                          }`}
                                        >
                                          {isNum
                                            ? col.currencyUnit === 'USD'
                                              ? `$${val.toLocaleString()}`
                                              : `${val.toLocaleString()}៛`
                                            : val || <span className="text-gray-300 dark:text-slate-700">—</span>}
                                        </td>
                                      );
                                    })
                                  )}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>

                        {activeExtracted.rows.length > 30 && (
                          <div className="flex justify-center">
                            <button
                              type="button"
                              onClick={() => setShowAllPreviewRows((v) => !v)}
                              className="text-xs text-[#163F48] dark:text-[#E2BD42] hover:underline cursor-pointer"
                            >
                              {showAllPreviewRows
                                ? isEn
                                  ? 'Show first 30 rows'
                                  : 'បង្ហាញតែ ៣០ ជួរដំបូង'
                                : isEn
                                ? `Show all ${activeExtracted.rows.length} rows`
                                : `បង្ហាញទាំងអស់ (${activeExtracted.rows.length} ជួរ)`}
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ============================================================ */}
        {/* STEP 3: RESULT */}
        {/* ============================================================ */}
        {step === 'result' && importResponse && (
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            <div className="text-center py-2 space-y-1.5">
              {importResponse.summary && importResponse.summary.failedSheets === 0 ? (
                <CheckCircle2 className="w-11 h-11 text-emerald-500 mx-auto" />
              ) : (
                <AlertTriangle className="w-11 h-11 text-amber-500 mx-auto" />
              )}
              <h3 className="text-lg font-title text-[#12323A] dark:text-white">
                {isEn ? 'Sheet Imported Successfully' : 'បង្កើតតារាង និងនាំចូលរួចរាល់'}
              </h3>
              {importResponse.summary && (
                <div className="flex flex-wrap items-center justify-center gap-3 text-xs text-gray-500 dark:text-slate-400">
                  <span>
                    {isEn ? 'Added:' : 'បញ្ចូលថ្មី៖'}{' '}
                    <strong className="font-rajdhani font-bold text-emerald-600 dark:text-emerald-400">
                      +{importResponse.summary.totalInserted}
                    </strong>
                  </span>
                  {importResponse.summary.totalSkippedDuplicates > 0 && (
                    <span>
                      {isEn ? 'Skipped:' : 'រំលងស្ទួន៖'}{' '}
                      <strong className="font-rajdhani font-bold text-[#163F48] dark:text-[#E2BD42]">
                        {importResponse.summary.totalSkippedDuplicates}
                      </strong>
                    </span>
                  )}
                  {importResponse.summary.totalReplacedOld > 0 && (
                    <span>
                      {isEn ? 'Replaced:' : 'ជំនួស៖'}{' '}
                      <strong className="font-rajdhani font-bold text-amber-600 dark:text-amber-400">
                        {importResponse.summary.totalReplacedOld}
                      </strong>
                    </span>
                  )}
                </div>
              )}
            </div>

            <div className="divide-y divide-gray-100 dark:divide-slate-800 border border-[#EAE6DC] dark:border-teal-900/40 rounded-xl overflow-hidden">
              {(importResponse.results || []).map((r, idx) => (
                <div
                  key={`${r.sheetTitle}-${idx}`}
                  className="px-4 py-3 flex items-center justify-between gap-3 bg-white dark:bg-[#10252C]"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {r.status === 'success' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                    ) : (
                      <XCircle className="w-4 h-4 text-rose-500 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <p className="text-xs sm:text-sm font-medium text-gray-900 dark:text-white truncate">
                        {r.folderName}
                      </p>
                      <p className="text-[11px] text-[#5C7378] dark:text-slate-400 truncate">
                        Sheet: {r.sheetTitle}
                      </p>
                      {r.error && <p className="text-[11px] text-rose-600 dark:text-rose-400">{r.error}</p>}
                    </div>
                  </div>

                  {r.status === 'success' && (
                    <span className="font-rajdhani text-xs font-bold text-emerald-600 dark:text-emerald-400 tabular-nums shrink-0">
                      +{r.insertedCount} {r.totalAmount > 0 ? `• ${r.totalAmount.toLocaleString()}៛` : ''}
                    </span>
                  )}
                </div>
              ))}
            </div>

            {remainingUnimportedDrafts.length > 0 && (
              <div className="p-3.5 rounded-xl border border-[#EAE6DC] dark:border-teal-900/40 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-[#5C7378] dark:text-slate-300">
                  {isEn
                    ? `${remainingUnimportedDrafts.length} more Sheet(s) remaining in this file.`
                    : `នៅសល់ ${remainingUnimportedDrafts.length} Sheet ទៀតក្នុងឯកសារនេះ ដែលអ្នកអាចធីកវិភាគ និងនាំចូលបន្តបាន។`}
                </div>
                <button
                  type="button"
                  onClick={handleContinueNextSheet}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#163F48] dark:border-[#E2BD42] text-xs font-semibold text-[#163F48] dark:text-[#E2BD42] hover:bg-[#163F48] hover:text-white dark:hover:bg-[#E2BD42] dark:hover:text-[#0B171B] transition-colors cursor-pointer"
                >
                  <span>{isEn ? 'Import Next Sheet' : 'ជ្រើសរើស Sheet បន្ទាប់'}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3 border-t border-[#F0ECE2] dark:border-teal-900/40 bg-white dark:bg-[#10252C] shrink-0 space-y-2.5">
          {step === 'configure' && activeDraft?.mode === 'replace_existing' && (
            <label className="flex items-center gap-2 px-3 py-2 rounded-lg border border-amber-300 dark:border-amber-800/70 text-xs text-amber-800 dark:text-amber-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={confirmReplaceChecked}
                onChange={(e) => setConfirmReplaceChecked(e.target.checked)}
                className="accent-amber-600 w-4 h-4 shrink-0 cursor-pointer"
              />
              <span>
                {isEn
                  ? 'Confirm replacing all existing rows in the selected folder'
                  : 'យល់ព្រមជំនួសទិន្នន័យចាស់ទាំងអស់ក្នុង Folder គោលដៅនេះ'}
              </span>
            </label>
          )}

          <div className="flex items-center justify-between gap-3">
            {step === 'configure' && activeDraft && activeExtracted ? (
              <>
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    disabled={isImporting}
                    onClick={() => {
                      setStep('upload');
                      setGlobalError('');
                    }}
                    className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium text-gray-600 dark:text-slate-300 hover:text-gray-900 dark:hover:text-white cursor-pointer shrink-0"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    <span>{isEn ? 'Change File' : 'ប្ដូរ File'}</span>
                  </button>
                  <span className="hidden sm:inline text-xs font-rajdhani font-semibold text-[#5C7378] dark:text-slate-400 truncate tabular-nums">
                    1 Sheet ({activeDraft.sheetName}) • {activeExtracted.rows.length}{' '}
                    {isEn ? 'rows' : 'ជួរ'} × {activeExtracted.customSchema.length}{' '}
                    {isEn ? 'cols' : 'ជួរឈរ'}
                  </span>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={isImporting}
                    onClick={handleResetAndClose}
                    className="px-3 py-2 text-xs sm:text-sm text-gray-500 dark:text-slate-400 hover:text-gray-900 dark:hover:text-white cursor-pointer"
                  >
                    {isEn ? 'Cancel' : 'បោះបង់'}
                  </button>
                  <button
                    type="button"
                    disabled={
                      isImporting ||
                      activeExtracted.rows.length === 0 ||
                      activeExtracted.customSchema.length === 0 ||
                      (activeDraft.mode === 'replace_existing' && !confirmReplaceChecked)
                    }
                    onClick={handleExecuteSingleSheetImport}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#163F48] hover:bg-[#12323A] text-white text-xs sm:text-sm font-semibold transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {isImporting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>{isEn ? 'Creating Table...' : 'កំពុងបង្កើតតារាង...'}</span>
                      </>
                    ) : (
                      <>
                        <Check className="w-4 h-4" />
                        <span>
                          {isEn
                            ? `Create & Import (${activeExtracted.rows.length})`
                            : `បង្កើតតារាង (${activeExtracted.rows.length} ជួរ)`}
                        </span>
                      </>
                    )}
                  </button>
                </div>
              </>
            ) : step === 'result' ? (
              <div className="w-full flex items-center justify-between gap-2">
                {drafts.length > 1 ? (
                  <button
                    type="button"
                    onClick={handleContinueNextSheet}
                    className="px-4 py-2 rounded-xl border border-[#EAE6DC] dark:border-teal-900/50 text-xs sm:text-sm font-medium text-[#12323A] dark:text-slate-200 hover:border-[#163F48] dark:hover:border-[#E2BD42] transition-colors cursor-pointer"
                  >
                    {isEn ? 'Back to Sheets' : 'ត្រឡប់ទៅបញ្ជី Sheet'}
                  </button>
                ) : (
                  <div />
                )}
                <button
                  type="button"
                  onClick={handleResetAndClose}
                  className="px-5 py-2 rounded-xl bg-[#163F48] hover:bg-[#12323A] text-white text-xs sm:text-sm font-semibold transition-colors cursor-pointer"
                >
                  {isEn ? 'Done' : 'រួចរាល់'}
                </button>
              </div>
            ) : (
              <div className="w-full flex justify-end">
                <button
                  type="button"
                  onClick={handleResetAndClose}
                  className="px-4 py-1.5 text-xs sm:text-sm font-medium text-gray-500 dark:text-slate-400 hover:text-gray-900 dark:hover:text-white cursor-pointer"
                >
                  {isEn ? 'Close' : 'បិទ'}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
      </div>
    </OverlayPortal>
  );
}
