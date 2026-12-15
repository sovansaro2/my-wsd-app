import { useState, lazy, Suspense } from 'react';
import { Database, FileSpreadsheet, FileCode, Download, Upload, Check, X, AlertCircle, Loader2, Trash2 } from 'lucide-react';
import { api, API_BASE_URL } from '../lib/apiClient';
import { useLanguage } from '../contexts/LanguageContext';
import { OverlayPortal } from './ui/ModalOverlay';

const ExcelImportModal = lazy(() => import('./ExcelImportModal'));

interface DataBackupModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function DataBackupModal({ isOpen, onClose }: DataBackupModalProps) {
  const { language } = useLanguage();
  const [downloadingExcel, setDownloadingExcel] = useState(false);
  const [downloadingJson, setDownloadingJson] = useState(false);
  const [showExcelImport, setShowExcelImport] = useState(false);
  const [openWithReset, setOpenWithReset] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  if (showExcelImport) {
    return (
      <Suspense fallback={null}>
        <ExcelImportModal
          isOpen={true}
          initialShowReset={openWithReset}
          onClose={() => {
            setShowExcelImport(false);
            setOpenWithReset(false);
          }}
          defaultTarget="category"
          onImportSuccess={() => {
            window.dispatchEvent(new CustomEvent('wsd-data-refreshed'));
          }}
        />
      </Suspense>
    );
  }

  const handleDownloadExcel = async () => {
    try {
      setDownloadingExcel(true);
      setError(null);
      setStatusMessage(null);

      const token = localStorage.getItem('access_token');
      const response = await fetch(`${API_BASE_URL}/api/backup/excel`, {
        headers: {
          'Authorization': `Bearer ${token}`
        }
      });

      if (!response.ok) {
        throw new Error('Failed to generate Excel backup');
      }

      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const today = new Date().toISOString().split('T')[0];
      a.download = `WSD_Full_Backup_${today}.xlsx`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);

      setStatusMessage(language === 'en' ? 'Excel backup downloaded successfully!' : 'បានទាញយកទិន្នន័យ Excel ដោយជោគជ័យ!');
      setTimeout(() => setStatusMessage(null), 4000);
    } catch (err: any) {
      setError(err.message || 'Error downloading Excel backup');
    } finally {
      setDownloadingExcel(false);
    }
  };

  const handleDownloadJson = async () => {
    try {
      setDownloadingJson(true);
      setError(null);
      setStatusMessage(null);

      const data = await api.get<any>('/api/backup/data');
      const jsonString = `data:text/json;charset=utf-8,${encodeURIComponent(JSON.stringify(data, null, 2))}`;
      const a = document.createElement('a');
      a.href = jsonString;
      const today = new Date().toISOString().split('T')[0];
      a.download = `WSD_Raw_Backup_${today}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);

      setStatusMessage(language === 'en' ? 'JSON backup downloaded successfully!' : 'បានទាញយកទិន្នន័យ JSON ដោយជោគជ័យ!');
      setTimeout(() => setStatusMessage(null), 4000);
    } catch (err: any) {
      setError(err.message || 'Error downloading JSON backup');
    } finally {
      setDownloadingJson(false);
    }
  };

  return (
    <OverlayPortal onClose={onClose} zIndexClass="z-[9000]">
      <div
        onClick={onClose}
        className="w-full h-full flex items-center justify-center px-3 sm:px-6 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-[#031F18]/55 dark:bg-black/65 backdrop-blur-md font-battambang"
      >
        <div
          role="dialog"
          aria-modal="true"
          className="w-full max-w-lg max-h-[calc(var(--wsd-vvh,100dvh)-env(safe-area-inset-top)-env(safe-area-inset-bottom)-1.5rem)] bg-white dark:bg-[#10252C] rounded-2xl border border-[#EAE6DC] dark:border-teal-900/40 shadow-2xl overflow-hidden flex flex-col"
          onClick={e => e.stopPropagation()}
        >
          <div className="shrink-0 p-4 sm:p-5 border-b border-[#F0ECE2] dark:border-teal-900/40 flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <Database className="w-5 h-5 text-[#163F48] dark:text-[#E2BD42] shrink-0" />
              <h3 className="text-base sm:text-lg font-semibold text-gray-900 dark:text-white">
                {language === 'en' ? 'System Data Backup' : 'ការបម្រុងទុកទិន្នន័យប្រព័ន្ធ'}
              </h3>
            </div>
            <button
              onClick={onClose}
              className="p-1.5 text-gray-400 hover:text-gray-600 dark:hover:text-slate-200 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain ios-scroll p-4 sm:p-6 space-y-4">
          {statusMessage && (
            <div className="flex items-center gap-2 p-3 text-xs sm:text-sm text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800/50 rounded-xl">
              <Check className="w-4 h-4 shrink-0" />
              <span>{statusMessage}</span>
            </div>
          )}

          {error && (
            <div className="flex items-center gap-2 p-3 text-xs sm:text-sm text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-800/50 rounded-xl">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="space-y-3 pt-2">
            <div className="p-4 rounded-xl border border-[#EAE6DC] dark:border-teal-900/40 hover:border-emerald-500 dark:hover:border-emerald-500 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <FileSpreadsheet className="w-6 h-6 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <div>
                  <h4 className="text-sm sm:text-base font-semibold text-gray-900 dark:text-white">
                    {language === 'en' ? 'Full Excel Backup (.xlsx)' : 'ឯកសារ Excel'}
                  </h4>
                  <p className="text-xs text-gray-500 dark:text-slate-400 mt-0.5">
                    {language === 'en'
                      ? 'Formatted multi-sheet workbook for financial & donor audits'
                      : 'សៀវភៅបញ្ជីពហុផ្ទាំង រៀបចំរួចស្រេចសម្រាប់ពិនិត្យ និងបោះពុម្ព'}
                  </p>
                </div>
              </div>

              <button
                onClick={handleDownloadExcel}
                disabled={downloadingExcel}
                className="flex items-center justify-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-medium text-white bg-emerald-600 hover:bg-emerald-700 active:scale-98 rounded-lg transition-all disabled:opacity-50 cursor-pointer shrink-0"
              >
                {downloadingExcel ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{language === 'en' ? 'Generating...' : 'កំពុងបង្កើត...'}</span>
                  </>
                ) : (
                  <>
                    <Download className="w-4 h-4" />
                    <span>{language === 'en' ? 'Download Excel' : 'ទាញយក Excel'}</span>
                  </>
                )}
              </button>
            </div>

            <div className="p-4 rounded-xl border border-[#EAE6DC] dark:border-teal-900/40 hover:border-blue-500 dark:hover:border-blue-500 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <FileCode className="w-6 h-6 text-[#163F48] dark:text-[#E2BD42] shrink-0 mt-0.5" />
                <div>
                  <h4 className="text-sm sm:text-base font-semibold text-gray-900 dark:text-white">
                    {language === 'en' ? 'Raw Database Backup (.json)' : 'ទិន្នន័យដើម JSON'}
                  </h4>
                  <p className="text-xs text-gray-500 dark:text-slate-400 mt-0.5">
                    {language === 'en'
                      ? 'Complete database snapshot for technical restore & archival'
                      : 'ទិន្នន័យដើមសរុបសម្រាប់រក្សាទុក ឬផ្ទេរចូលប្រព័ន្ធថ្មី'}
                  </p>
                </div>
              </div>

              <button
                onClick={handleDownloadJson}
                disabled={downloadingJson}
                className="flex items-center justify-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-medium text-white bg-[#163F48] hover:bg-[#12323A] active:scale-98 rounded-lg transition-all disabled:opacity-50 cursor-pointer shrink-0"
              >
                {downloadingJson ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{language === 'en' ? 'Exporting...' : 'កំពុងនាំចេញ...'}</span>
                  </>
                ) : (
                  <>
                    <Download className="w-4 h-4" />
                    <span>{language === 'en' ? 'Download JSON' : 'ទាញយក JSON'}</span>
                  </>
                )}
              </button>
            </div>

            <div className="p-3.5 rounded-xl border border-[#EAE6DC] dark:border-teal-900/40 hover:border-[#163F48] dark:hover:border-[#E2BD42]/60 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <Upload className="w-5 h-5 text-[#163F48] dark:text-[#E2BD42] shrink-0" />
                <div className="min-w-0">
                  <h4 className="text-sm font-semibold text-gray-900 dark:text-white">
                    {language === 'en' ? 'Import Excel' : 'នាំចូលពី Excel'}
                  </h4>
                  <p className="text-xs font-rajdhani text-gray-500 dark:text-slate-400">
                    .xlsb • .xlsx • .xls • .csv
                  </p>
                </div>
              </div>

              <button
                onClick={() => {
                  setOpenWithReset(false);
                  setShowExcelImport(true);
                }}
                className="flex items-center justify-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-medium text-white bg-[#163F48] hover:bg-[#12323A] active:scale-98 rounded-lg transition-all cursor-pointer shrink-0"
              >
                <FileSpreadsheet className="w-4 h-4" />
                <span>{language === 'en' ? 'Import' : 'នាំចូល'}</span>
              </button>
            </div>

            <div className="p-3.5 rounded-xl border border-rose-200/80 dark:border-rose-900/50 hover:border-rose-500 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <Trash2 className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0" />
                <div className="min-w-0">
                  <h4 className="text-sm font-semibold text-rose-700 dark:text-rose-400">
                    {language === 'en' ? 'Clear & Re-Import' : 'លុបទិន្នន័យចាស់ & នាំចូលថ្មី'}
                  </h4>
                  <p className="text-xs text-gray-500 dark:text-slate-400">
                    {language === 'en' ? 'Wipe old folders first' : 'សម្អាត Folder ចាស់មុននាំចូលថ្មី'}
                  </p>
                </div>
              </div>

              <button
                onClick={() => {
                  setOpenWithReset(true);
                  setShowExcelImport(true);
                }}
                className="flex items-center justify-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-medium text-rose-700 dark:text-rose-400 border border-rose-300 dark:border-rose-800 hover:bg-rose-600 hover:text-white active:scale-98 rounded-lg transition-all cursor-pointer shrink-0"
              >
                <Trash2 className="w-4 h-4" />
                <span>{language === 'en' ? 'Reset' : 'សម្អាត'}</span>
              </button>
            </div>
          </div>
        </div>

        <div className="shrink-0 p-4 border-t border-[#F0ECE2] dark:border-teal-900/40 flex justify-end">
          <button
            onClick={onClose}
            className="px-4 py-2 text-xs sm:text-sm font-medium text-gray-700 dark:text-slate-300 hover:text-gray-900 dark:hover:text-white cursor-pointer"
          >
            {language === 'en' ? 'Close' : 'បិទ'}
          </button>
        </div>
      </div>
      </div>
    </OverlayPortal>
  );
}
