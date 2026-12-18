import { uniqueRows } from '../lib/listRows';
import { getCambodiaDateOffset } from '../../shared/calendarReminders';
import { scopedStorage, offlineScope } from '../lib/offlineScope';
import { scrubLegacySeilStorageKey } from '../lib/offlineStore';
import React, { useState, useEffect, useCallback, useRef, lazy, Suspense } from 'react';
import { api, getInMemoryPinAuthToken } from '../lib/apiClient';
import PinPad from './PinPad';
import { OverlayPortal } from './ui/ModalOverlay';

import { Pencil, Star, ArrowUpCircle, ArrowDownCircle, Plus, X, Check, Download, Loader2, Bell, Award, Share2, CalendarDays, Lock, Trash2, FileSpreadsheet } from 'lucide-react';
import { IOSFolder } from './ui/IOSFolder';
import { toPng } from 'html-to-image';
import { motion } from 'motion/react';
import { LoadingScreen } from './ui/LoadingScreen';
import { useLanguage } from '../contexts/LanguageContext';
import { saveCertificate } from '../lib/certificateUtils';
import { saveReport } from '../lib/reportUtils';
import { getImageDataUrl } from '../lib/utils';
import { logoBase64 } from '../lib/logoBase64';
import { FONT_EMBED_CSS } from '../lib/fontEmbed';
import { playSuccessSound } from '../lib/sound';

const ExcelImportModal = lazy(() => import('./ExcelImportModal'));

const toKhmerNum = (num: number | string) => {
  const khmerNumbers = ['០', '១', '២', '៣', '៤', '៥', '៦', '៧', '៨', '៩'];
  return num.toString().split('').map(digit => khmerNumbers[parseInt(digit)] || digit).join('');
};

const getKhmerDate = () => {
  const d = getCambodiaDateOffset(0).date;
  const day = toKhmerNum(d.getDate().toString().padStart(2, '0'));
  const months = ['មករា', 'កុម្ភៈ', 'មីនា', 'មេសា', 'ឧសភា', 'មិថុនា', 'កក្កដា', 'សីហា', 'កញ្ញា', 'តុលា', 'វិច្ឆិកា', 'ធ្នូ'];
  const month = months[d.getMonth()];
  const year = toKhmerNum(d.getFullYear());
  return `ថ្ងៃទី ${day} ខែ ${month} ឆ្នាំ ${year}`;
};

interface SeilPeriod {
  id: string;
  name: string;
  date_range_text: string;
  previous_balance?: number;
}

interface FinancialRecord {
  id: string;
  seil_id: string;
  type: 'income' | 'expense';
  description: string;
  amount: number;
  record_date: string | null;
  note: string | null;
  is_high_level?: boolean;
}

interface RecordsProps {
  userRole?: 'admin' | 'user' | null;
  onAddRecord?: () => void;
}

interface PeriodCardProps {
  period: SeilPeriod;
  isAdmin: boolean;
  onClick: (period: SeilPeriod) => void;
  onEdit: (period: SeilPeriod, e: React.MouseEvent) => void;
}

const PeriodCard = React.memo(function PeriodCard({
  period,
  isAdmin,
  onClick,
  onEdit,
}: PeriodCardProps) {
  return (
    <div 
      onClick={() => onClick(period)}
      style={{ contentVisibility: 'auto', containIntrinsicSize: '0 140px' }}
      className="relative flex flex-col items-center justify-between p-2.5 sm:p-4 wsd-matte-card rounded-[16px] sm:rounded-[18px] hover:border-[var(--wsd-accent)]/45 transition-all duration-150 active:scale-[0.97] cursor-pointer group text-center overflow-hidden"
    >
      {!isAdmin && (
        <div className="absolute inset-0 z-20 bg-black/45 dark:bg-black/60 flex flex-col items-center justify-center pointer-events-none transition-all">
          <Lock className="w-5 h-5 sm:w-6 sm:h-6 text-white/90" />
        </div>
      )}

      {isAdmin && (
        <button 
          onClick={(e) => {
            e.stopPropagation();
            onEdit(period, e);
          }}
          className="absolute top-1.5 right-1.5 sm:top-2.5 sm:right-2.5 p-1 sm:p-1.5 text-[var(--wsd-text-muted)] hover:text-[var(--wsd-heading)] rounded-lg transition-colors z-10 cursor-pointer"
          title="កែប្រែ ឬលុប"
        >
          <Pencil className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
        </button>
      )}

      <div className="pt-2 pb-1 sm:pt-3 sm:pb-2 flex items-center justify-center">
        <IOSFolder 
          className="w-12 h-10 sm:w-16 sm:h-14 transition-transform duration-300 group-hover:scale-105" 
          variant="stone" 
        />
      </div>

      <div className="w-full mt-1.5 sm:mt-2 flex flex-col items-center min-w-0">
        <h4 className="w-full font-title text-[var(--wsd-heading)] text-[12px] sm:text-sm leading-snug transition-colors text-center truncate whitespace-nowrap" title={period.name}>
          {period.name}
        </h4>
        {period.date_range_text && (
          <div className="w-full flex items-center justify-center gap-1 text-[10px] sm:text-xs text-[var(--wsd-text-muted)] mt-1 min-w-0">
            <CalendarDays className="w-2.5 h-2.5 sm:w-3 sm:h-3 text-[var(--wsd-text-muted)] shrink-0 hidden sm:block" />
            <span className="font-battambang truncate whitespace-nowrap">{period.date_range_text}</span>
          </div>
        )}
      </div>
    </div>
  );
});

export default function Records({ userRole, onAddRecord }: RecordsProps = {}) {
  const { t, language } = useLanguage();
  const mirror = scopedStorage();
  const exportScope = offlineScope();
  const [periods, setPeriods] = useState<SeilPeriod[]>(() => {
    try {
      const cleaned = scrubLegacySeilStorageKey(mirror, 'cached_seils');
      return cleaned ? uniqueRows<SeilPeriod>(cleaned) : [];
    } catch {
      return [];
    }
  });
  const [selectedPeriod, setSelectedPeriod] = useState<SeilPeriod | null>(null);
  const [records, setRecords] = useState<FinancialRecord[]>([]);
  const [unlockedBalancesByPeriodId, setUnlockedBalancesByPeriodId] = useState<Record<string, number>>({});
  const [showBalancePinModal, setShowBalancePinModal] = useState(false);
  const [balancePinError, setBalancePinError] = useState('');
  const [isLoadingPrivateBalances, setIsLoadingPrivateBalances] = useState(false);
  const [isLoading, setIsLoading] = useState(() => {
    try {
      const cleaned = scrubLegacySeilStorageKey(mirror, 'cached_seils');
      return !(cleaned && cleaned.length > 0);
    } catch {
      return true;
    }
  });
  const [activeTab, setActiveTab] = useState<'income' | 'expense'>('income');
  const [showLockedModal, setShowLockedModal] = useState(false);

  const loadPrivateSeilBalances = useCallback(async () => {
    if (userRole !== 'admin') return false;
    setIsLoadingPrivateBalances(true);
    try {
      const privatePeriods = await api.getSeilPeriodsWithBalances();
      if (Array.isArray(privatePeriods)) {
        const nextMap: Record<string, number> = {};
        for (const row of privatePeriods) {
          if (row?.id && typeof row.previous_balance === 'number' && Number.isFinite(row.previous_balance)) {
            nextMap[row.id] = row.previous_balance;
          }
        }
        setUnlockedBalancesByPeriodId(nextMap);
        return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      setIsLoadingPrivateBalances(false);
    }
  }, [userRole]);

  useEffect(() => {
    if (userRole !== 'admin') {
      setUnlockedBalancesByPeriodId({});
      if (selectedPeriod) setSelectedPeriod(null);
    }
  }, [userRole]);

  useEffect(() => {
    const onFinancialAccessEnded = () => {
      setUnlockedBalancesByPeriodId({});
      setShowBalancePinModal(false);
      setBalancePinError('');
    };
    window.addEventListener('financial-access-ended', onFinancialAccessEnded);
    return () => {
      window.removeEventListener('financial-access-ended', onFinancialAccessEnded);
    };
  }, []);

  const handlePeriodClick = useCallback((period: SeilPeriod) => {
    if (userRole !== 'admin') {
      setShowLockedModal(true);
      return;
    }
    setSelectedPeriod(period);
  }, [userRole]);

  const [logoDataUrl, setLogoDataUrl] = useState<string>(logoBase64 || '/logo.png');
  const [signDataUrl, setSignDataUrl] = useState<string>('/Sign.png');

  const [isSeilModalOpen, setIsSeilModalOpen] = useState(false);
  const [showExcelImport, setShowExcelImport] = useState(false);
  const [isEditSeilModalOpen, setIsEditSeilModalOpen] = useState(false);
  const [seilName, setSeilName] = useState('');
  const [seilDateRange, setSeilDateRange] = useState('');
  const [seilPreviousBalance, setSeilPreviousBalance] = useState('');
  const [editingSeil, setEditingSeil] = useState<SeilPeriod | null>(null);
  const [isSavingSeil, setIsSavingSeil] = useState(false);
  const [confirmingSeilDeleteId, setConfirmingSeilDeleteId] = useState<string | null>(null);
  const [seilErrorMessage, setSeilErrorMessage] = useState('');

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  
  const [isEditRecordModalOpen, setIsEditRecordModalOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<FinancialRecord | null>(null);
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);
  const [editErrorMessage, setEditErrorMessage] = useState('');
  const [newRecordType, setNewRecordType] = useState<'income' | 'expense'>('expense');
  const [newDescription, setNewDescription] = useState('');
  const [newAmount, setNewAmount] = useState('');
  const [newDate, setNewDate] = useState(getCambodiaDateOffset(0).dateKey);
  const [newNote, setNewNote] = useState('');
  const [newNotifyPublic, setNewNotifyPublic] = useState(false);
  const [isHighLevel, setIsHighLevel] = useState(false);
  const [addToRoofFund, setAddToRoofFund] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const reportRef = useRef<HTMLDivElement>(null);
  const [isDownloading, setIsDownloading] = useState(false);
  const [showSuccessPopup, setShowSuccessPopup] = useState(false);

  const [certificateRecord, setCertificateRecord] = useState<FinancialRecord | null>(null);
  const certificateRef = useRef<HTMLDivElement>(null);

  const handleDownloadCertificate = async () => {
    if (!certificateRef.current || !certificateRecord) return;
    setIsDownloading(true);
    try {
      await document.fonts.ready;
      const images = Array.from(certificateRef.current.querySelectorAll('img')) as HTMLImageElement[];
      await Promise.all(
        images.map((img) => {
          if (img.complete) return Promise.resolve();
          return new Promise((resolve) => {
            img.onload = resolve;
            img.onerror = resolve;
          });
        })
      );
      
      await new Promise(resolve => setTimeout(resolve, 500));
      
      const dataUrl = await toPng(certificateRef.current, { 
        backgroundColor: '#ffffff',
        width: 794,
        height: 559,
        pixelRatio: 2,
        fontEmbedCSS: FONT_EMBED_CSS,
        style: {
          transform: "scale(1)",
          transformOrigin: "top left", margin: '0' }
      });
      
      try {
        const blob = await (await fetch(dataUrl)).blob();
        if (exportScope !== offlineScope()) return;
        await saveCertificate({
          title: certificateRecord.description,
          type: 'image/png',
          blob: blob
        });
      } catch {
        // The download can still succeed when the local archive is full.
      }
      const link = document.createElement('a');
      link.download = `${certificateRecord.description}.png`;
      link.href = dataUrl;
      if (exportScope !== offlineScope()) return;
      link.click();
      setShowSuccessPopup(true);
      playSuccessSound();
      setTimeout(() => setShowSuccessPopup(false), 3000);
    } catch (err) {
      console.error('Error downloading certificate', err);
    } finally {
      setIsDownloading(false);
    }
  };

  const handleShareCertificate = async () => {
    if (!certificateRef.current || !certificateRecord) return;
    setIsDownloading(true);
    try {
      await document.fonts.ready;
      const images = Array.from(certificateRef.current.querySelectorAll('img')) as HTMLImageElement[];
      await Promise.all(
        images.map((img) => {
          if (img.complete) return Promise.resolve();
          return new Promise((resolve) => {
            img.onload = resolve;
            img.onerror = resolve;
          });
        })
      );
      
      await new Promise(resolve => setTimeout(resolve, 500));
      
      const dataUrl = await toPng(certificateRef.current, { 
        backgroundColor: '#ffffff',
        width: 794,
        height: 559,
        pixelRatio: 2,
        fontEmbedCSS: FONT_EMBED_CSS,
        style: {
          transform: "scale(1)",
          transformOrigin: "top left", margin: '0' }
      });
      
      const blob = await (await fetch(dataUrl)).blob();
      const file = new File([blob], `អនុមោទនាប័ត្រ_${certificateRecord.description}.png`, { type: 'image/png' });
      
      if (navigator.share) {
        if (exportScope !== offlineScope()) return;
        await navigator.share({
          title: 'អនុមោទនាប័ត្រ',
          files: [file]
        });
      } else {
        alert('មុខងារចែករំលែកមិនដំណើរការលើកម្មវិធីរុករកនេះទេ។');
      }
    } catch (err) {
      console.error('Error sharing certificate', err);
    } finally {
      setIsDownloading(false);
    }
  };

  const selectedPeriodRef = useRef<SeilPeriod | null>(null);
  selectedPeriodRef.current = selectedPeriod;

  useEffect(() => {
    fetchPeriods();
    getImageDataUrl('/logo.png').then(setLogoDataUrl);
    getImageDataUrl('/Sign.png').then(setSignDataUrl);

    const onDataRefreshed = () => {
      fetchPeriods();
      if (selectedPeriodRef.current) {
        fetchRecords(selectedPeriodRef.current.id);
      }
    };

    window.addEventListener('wsd-data-refreshed', onDataRefreshed);
    return () => {
      window.removeEventListener('wsd-data-refreshed', onDataRefreshed);
    };
  }, []);

  useEffect(() => {
    if (selectedPeriod) {
      fetchRecords(selectedPeriod.id);
      if (
        userRole === 'admin' &&
        typeof unlockedBalancesByPeriodId[selectedPeriod.id] !== 'number' &&
        getInMemoryPinAuthToken()
      ) {
        void loadPrivateSeilBalances();
      }
    }
  }, [selectedPeriod, userRole, loadPrivateSeilBalances]);

  const fetchPeriods = async () => {
    try {
      const data = await api.getSeilPeriods();
        
      
      
      if (Array.isArray(data)) {
        setPeriods(uniqueRows<SeilPeriod>(data));
      }
    } catch (e) {
      console.error('Error fetching periods:', e);
    } finally {
      setIsLoading(false);
    }
  };

  const fetchRecords = async (seilId: string) => {
    try {
      const data = await api.getFinancialRecords(seilId);
        
      
      setRecords(data || []);
    } catch (e) {
      console.error('Error fetching records:', e);
    }
  };

  
    const handleDownload = async () => {
    if (!reportRef.current || !selectedPeriod) return;
    setIsDownloading(true);
    try {
      const images = Array.from(reportRef.current.querySelectorAll('img')) as HTMLImageElement[];
      await Promise.all(
        images.map((img) => {
          if (img.complete) return Promise.resolve();
          return new Promise((resolve) => {
            img.onload = resolve;
            img.onerror = resolve;
          });
        })
      );
      
      await new Promise(resolve => setTimeout(resolve, 500));
      
      const reportWidth = reportRef.current.scrollWidth || 800;
      const reportHeight = reportRef.current.scrollHeight;
      
      await toPng(reportRef.current, { backgroundColor: '#ffffff', width: reportWidth, height: reportHeight, pixelRatio: 2, fontEmbedCSS: FONT_EMBED_CSS, style: { transform: 'scale(1)', transformOrigin: 'top left', margin: '0' } }).catch(() => {});
      await toPng(reportRef.current, { backgroundColor: '#ffffff', width: reportWidth, height: reportHeight, pixelRatio: 2, fontEmbedCSS: FONT_EMBED_CSS, style: { transform: 'scale(1)', transformOrigin: 'top left', margin: '0' } }).catch(() => {});
      const dataUrl = await toPng(reportRef.current, { 
        backgroundColor: '#ffffff',
        width: reportWidth,
        height: reportHeight,
        pixelRatio: 2,
        fontEmbedCSS: FONT_EMBED_CSS,
        style: {
          transform: "scale(1)",
          transformOrigin: "top left",
          margin: '0',
          width: `${reportWidth}px`
        }
      });
      
      try {
        const blob = await (await fetch(dataUrl)).blob();
        
        if (exportScope !== offlineScope()) return;
        await saveReport({
          title: `របាយការណ៍បច្ច័យ_${selectedPeriod.name}`,
          type: 'image/png',
          blob: blob
        });
      } catch {
        // The download can still succeed when the local archive is full.
      }
      const link = document.createElement('a');
      link.download = `របាយការណ៍បច្ច័យ_${selectedPeriod.name}.png`;
      link.href = dataUrl;
      if (exportScope !== offlineScope()) return;
      link.click();
      setShowSuccessPopup(true);
      playSuccessSound();
      setTimeout(() => setShowSuccessPopup(false), 3000);
    } catch (err) {
      console.error('Error downloading image:', err);
    } finally {
      setIsDownloading(false);
    }
  };

  const openAddSeilModal = () => {
    setSeilName('');
    setSeilDateRange('');
    setSeilPreviousBalance('');
    setEditingSeil(null);
    setIsSeilModalOpen(true);
  };

  const openEditSeilModal = useCallback((seil: SeilPeriod, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingSeil(seil);
    setSeilName(seil.name);
    setSeilDateRange(seil.date_range_text || '');
    const unlockedVal =
      typeof unlockedBalancesByPeriodId[seil.id] === 'number'
        ? unlockedBalancesByPeriodId[seil.id]
        : typeof seil.previous_balance === 'number'
          ? seil.previous_balance
          : undefined;
    setSeilPreviousBalance(unlockedVal !== undefined ? unlockedVal.toString() : '');
    setConfirmingSeilDeleteId(null);
    setSeilErrorMessage('');
    setIsEditSeilModalOpen(true);
    if (unlockedVal === undefined && userRole === 'admin' && getInMemoryPinAuthToken()) {
      void loadPrivateSeilBalances();
    }
  }, [unlockedBalancesByPeriodId, userRole, loadPrivateSeilBalances]);

  const handleBalancePinVerify = async (pin: string) => {
    setBalancePinError('');
    try {
      await api.verifyBalancePin(pin, true);
      const ok = await loadPrivateSeilBalances();
      if (!ok) {
        setBalancePinError(language === 'en' ? 'Unable to load opening balance.' : 'មិនអាចទាញយកសមតុល្យដើមគ្រាបានទេ។');
        return;
      }
      setShowBalancePinModal(false);
      setBalancePinError('');
    } catch (err: any) {
      const msg =
        err?.code === 'PIN_LOCKED'
          ? (language === 'en' ? 'Too many attempts. Please wait and try again.' : 'បញ្ចូលខុសច្រើនដង សូមរង់ចាំបន្តិច។')
          : (language === 'en' ? 'Incorrect PIN.' : 'លេខ PIN មិនត្រឹមត្រូវ។');
      setBalancePinError(msg);
    }
  };

  useEffect(() => {
    if (
      isEditSeilModalOpen &&
      editingSeil &&
      seilPreviousBalance === '' &&
      typeof unlockedBalancesByPeriodId[editingSeil.id] === 'number'
    ) {
      setSeilPreviousBalance(unlockedBalancesByPeriodId[editingSeil.id].toString());
    }
  }, [isEditSeilModalOpen, editingSeil, unlockedBalancesByPeriodId, seilPreviousBalance]);

  const saveSeil = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!seilName) return;
    setIsSavingSeil(true);
    try {
      const data = await api.createSeilPeriod({ name: seilName, date_range_text: seilDateRange || null, previous_balance: parseFloat(seilPreviousBalance || '0') });
      setIsSeilModalOpen(false);
      if (data?.id && typeof data.previous_balance === 'number') {
        setUnlockedBalancesByPeriodId(prev => ({ ...prev, [data.id]: data.previous_balance }));
      }
      await fetchPeriods();
      if (data) setSelectedPeriod(data);
    } catch (error) {
      console.error('Error saving seil:', error);
    } finally {
      setIsSavingSeil(false);
    }
  };

  const handleUpdateSeil = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSeil || !seilName) return;
    setIsSavingSeil(true);
    setSeilErrorMessage('');
    try {
      const payload: Record<string, any> = {
        name: seilName,
        date_range_text: seilDateRange || null,
      };
      if (seilPreviousBalance.trim() !== '') {
        const parsedPrev = parseFloat(seilPreviousBalance);
        if (Number.isFinite(parsedPrev)) {
          payload.previous_balance = parsedPrev;
        }
      }
      const data = await api.updateSeilPeriod(editingSeil.id, payload);
      setIsEditSeilModalOpen(false);
      setConfirmingSeilDeleteId(null);
      if (data?.id && typeof data.previous_balance === 'number') {
        setUnlockedBalancesByPeriodId(prev => ({ ...prev, [data.id]: data.previous_balance }));
      }
      await fetchPeriods();
      if (data && selectedPeriod?.id === editingSeil.id) {
         setSelectedPeriod(data);
      }
    } catch (err: any) {
      console.error('Error updating seil:', err);
      setSeilErrorMessage(err?.message || 'មានបញ្ហាក្នុងការកែប្រែបញ្ជី');
    } finally {
      setIsSavingSeil(false);
    }
  };

  const handleDeleteSeil = async () => {
    if (!editingSeil) return;
    if (confirmingSeilDeleteId !== editingSeil.id) {
      setConfirmingSeilDeleteId(editingSeil.id);
      return;
    }

    setIsSavingSeil(true);
    setSeilErrorMessage('');
    try {
      await api.deleteSeilPeriod(editingSeil.id);
      setPeriods(prev => prev.filter(p => p.id !== editingSeil.id));
      if (selectedPeriod?.id === editingSeil.id) {
        setSelectedPeriod(null);
      }
      setIsEditSeilModalOpen(false);
      setConfirmingSeilDeleteId(null);
      await fetchPeriods();
    } catch (err: any) {
      console.error('Error deleting seil period:', err);
      setSeilErrorMessage(err?.message || 'មានបញ្ហាក្នុងការលុបបញ្ជី');
    } finally {
      setIsSavingSeil(false);
    }
  };

  const toggleHighLevel = async (record: FinancialRecord) => {
    try {
      const newValue = !record.is_high_level;
      await api.updateFinancialRecord(record.id, { is_high_level: newValue });
      setRecords(records.map(r => r.id === record.id ? { ...r, is_high_level: newValue } : r));
    } catch (err) {
      console.error('Error toggling high level:', err);
    }
  };

  const openEditRecordModal = (record: FinancialRecord) => {
    setEditingRecord(record);
    setNewRecordType(record.type);
    setNewDescription(record.description);
    setNewAmount(record.amount.toString());
    setNewDate(record.record_date || getCambodiaDateOffset(0).dateKey);
    setNewNote(record.note || '');
    setIsHighLevel(record.is_high_level || false);
    setIsEditRecordModalOpen(true);
    setIsConfirmingDelete(false);
    setEditErrorMessage('');
  };

  const handleUpdateRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRecord || !newDescription || !newAmount) return;

    setIsSaving(true);
    try {
      const recordData = {
        type: newRecordType,
        description: newDescription,
        amount: Number(newAmount.replace(/,/g, '')),
        record_date: newDate || null,
        note: newNote || null,
        is_high_level: isHighLevel
      };

      await api.updateFinancialRecord(editingRecord.id, recordData);
      
      const updatedData = await api.getFinancialRecords(selectedPeriod!.id);
      setRecords(updatedData);
      
      setIsEditRecordModalOpen(false);
      setEditingRecord(null);

      setShowSuccessPopup(true);
      playSuccessSound();
      setTimeout(() => setShowSuccessPopup(false), 3000);
    } catch (err: any) {
      setEditErrorMessage(err.message || 'Error updating record');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteRecord = async (id: string) => {
    if (!isConfirmingDelete) {
      setIsConfirmingDelete(true);
      return;
    }
    
    setIsSaving(true);
    setEditErrorMessage('');
    try {
      await api.deleteFinancialRecord(id);
      setRecords(records.filter(r => r.id !== id));
      if (isEditRecordModalOpen) {
        setIsEditRecordModalOpen(false);
        setEditingRecord(null);
        setIsConfirmingDelete(false);
      }
    } catch (err: any) {
      setEditErrorMessage(err.message || 'Error deleting record');
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPeriod || !newDescription || !newAmount) return;

    setIsSaving(true);
    try {
      const recordData = {
        seil_id: selectedPeriod.id,
        type: newRecordType,
        description: newDescription,
        amount: Number(newAmount.replace(/,/g, '')),
        record_date: newDate || null,
        note: newNote || null,
        is_high_level: isHighLevel,
        ...(newNotifyPublic ? { notify_public: true, seil_name: selectedPeriod.name } : {})
      };

      await api.createFinancialRecord(recordData);
      
      if (newRecordType === 'income' && addToRoofFund) {
        try {
          const categories = await api.getNameListCategories();
          let roofCategory = categories.find((c: any) => c.name.includes('កសាងដំបូលព្រះវិហារ'));
          if (!roofCategory) {
            roofCategory = await api.createNameListCategory({
              name: 'កសាងដំបូលព្រះវិហារ',
              description: 'បញ្ជីសប្បុរសជនចូលកសាងដំបូលព្រះវិហារ'
            });
          }
          
          if (roofCategory) {
            await api.createNameListRecord({
              category_id: roofCategory.id,
              name: newDescription.trim(),
              amount: Number(newAmount.replace(/,/g, '')),
              note: newNote || null,
              notify_public: newNotifyPublic,
              is_100k_donor: false
            });
          }
        } catch (e) {
          console.error("Failed to add to roof fund", e);
        }
      }

      fetchRecords(selectedPeriod.id);
      setIsAddModalOpen(false);
      
      setNewDescription('');
      setNewAmount('');
      setNewNote('');
      setNewNotifyPublic(false);
      setAddToRoofFund(false);

      setShowSuccessPopup(true);
      playSuccessSound();
      setTimeout(() => setShowSuccessPopup(false), 3000);
    } catch (error) {
      console.error('Error saving record:', error);
      alert('មានបញ្ហាក្នុងការរក្សាទុកទិន្នន័យ: ' + (error.message || ''));
    } finally {
      setIsSaving(false);
    }
  };

  const formatCurrency = (amount: number) => {
    return new Intl.NumberFormat('km-KH').format(amount) + '៛';
  };

  const formatDate = (dateStr: string | null) => {
    if (!dateStr) return '-';
    const date = new Date(dateStr);
    return date.toLocaleDateString('en-GB', {
      timeZone: 'Asia/Phnom_Penh',
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  };

  if (isLoading) {
    return <LoadingScreen className="h-full transition-colors duration-200" />;
  }

  if (!selectedPeriod || userRole !== 'admin') {
    return (
      <>
      <div className="flex flex-col transition-colors duration-200 pb-6 md:pb-4 font-battambang relative">
        <div className="flex items-center justify-between gap-3 border-b border-[var(--wsd-hairline)] pb-3 mb-4">
          <div className="min-w-0">
            <h1 className="hidden md:block text-xl font-title text-[var(--wsd-heading)] leading-tight truncate">{t('records_title')}</h1>
            <p className="text-xs sm:text-[13px] text-[var(--wsd-text-muted)] md:mt-0.5">{t('records_total_periods', { count: periods.length })}</p>
          </div>
          {userRole === 'admin' && (
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={() => setShowExcelImport(true)}
                className="inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3 py-1.5 text-xs sm:text-sm font-medium text-[var(--wsd-heading)] bg-transparent border border-[var(--wsd-border)] hover:bg-black/[0.03] dark:hover:bg-white/[0.04] rounded-xl transition-all active:scale-95 cursor-pointer whitespace-nowrap"
                title={language === 'en' ? 'Import from Excel (.xlsb / .xlsx / .xls / .csv)' : 'នាំចូលទិន្នន័យពី Excel (.xlsb / .xlsx / .xls)'}
              >
                <FileSpreadsheet className="w-4 h-4" />
                <span className="hidden sm:inline">{language === 'en' ? 'Import Excel' : 'នាំចូល Excel'}</span>
              </button>
              <button 
                onClick={openAddSeilModal}
                className="flex items-center justify-center gap-1.5 min-h-[36px] px-3.5 py-1.5 bg-[var(--wsd-accent)] hover:bg-[var(--wsd-accent-strong)] text-[var(--wsd-accent-fg)] text-xs sm:text-sm font-medium rounded-xl transition-all active:scale-95 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>{t('records_btn_add_new')}</span>
              </button>
            </div>
          )}
        </div>

        <div className="flex-1 w-full">
          <div className="w-full">
            <div className="grid grid-cols-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5 sm:gap-4">
              {periods.map(period => (
                <PeriodCard
                  key={period.id}
                  period={period}
                  isAdmin={userRole === 'admin'}
                  onClick={handlePeriodClick}
                  onEdit={openEditSeilModal}
                />
              ))}

              {periods.length === 0 && (
                <div className="col-span-full py-16 text-center text-[var(--wsd-text-muted)] text-sm">
                  មិនទាន់មានទិន្នន័យនៅឡើយទេ
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
      <>
        {isSeilModalOpen && (
          <div>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsSeilModalOpen(false)}
              className="fixed inset-0 bg-black/55 backdrop-blur-sm z-50"
            />
            <div className="fixed inset-0 flex items-center justify-center p-4 z-50 pointer-events-none">
              <motion.div
                initial={{ opacity: 0, scale: 0.95, y: 10 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95, y: 10 }}
                className="bg-[var(--wsd-surface)] w-full max-w-md rounded-2xl overflow-hidden pointer-events-auto border border-[var(--wsd-border)]"
              >
                <div className="flex items-center justify-between p-4 sm:p-5 border-b border-[var(--wsd-hairline)]">
                  <h3 className="text-base sm:text-lg font-title text-[var(--wsd-heading)]">បន្ថែមបញ្ជីហិរញ្ញវត្ថុថ្មី</h3>
                  <button
                    onClick={() => setIsSeilModalOpen(false)}
                    className="p-2 text-[var(--wsd-text-muted)] hover:text-[var(--wsd-heading)] rounded-full transition-colors cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
                <form onSubmit={saveSeil} className="p-4 sm:p-5 space-y-4">
                  <div>
                    <label className="block text-[13px] font-medium text-[var(--wsd-text-secondary)] mb-1">
                      ឈ្មោះបញ្ជី (ឧ. សីលទី១, បុណ្យផ្កា...) <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={seilName}
                      onChange={(e) => setSeilName(e.target.value)}
                      className="w-full bg-transparent border border-[var(--wsd-border)] text-[var(--wsd-heading)] placeholder:text-[var(--wsd-text-muted)] rounded-xl px-4 py-3 focus:outline-none focus:border-[var(--wsd-accent)] transition-colors text-sm"
                      placeholder="បញ្ចូលឈ្មោះបញ្ជី"
                    />
                  </div>
                  <div>
                    <label className="block text-[13px] font-medium text-[var(--wsd-text-secondary)] mb-1">
                      កាលបរិច្ឆេទ (ឧ. ១៣-២១ សីហា)
                    </label>
                    <input
                      type="text"
                      value={seilDateRange}
                      onChange={(e) => setSeilDateRange(e.target.value)}
                      className="w-full bg-transparent border border-[var(--wsd-border)] text-[var(--wsd-heading)] placeholder:text-[var(--wsd-text-muted)] rounded-xl px-4 py-3 focus:outline-none focus:border-[var(--wsd-accent)] transition-colors text-sm"
                      placeholder="បញ្ចូលកាលបរិច្ឆេទ"
                    />
                  </div>
                  <div>
                    <label className="block text-[13px] font-medium text-[var(--wsd-text-secondary)] mb-1">
                      ប្រាក់ប្រតិបត្តិការសល់ពីមុន (៛)
                    </label>
                    <input
                      type="number"
                      value={seilPreviousBalance}
                      onChange={(e) => setSeilPreviousBalance(e.target.value)}
                      className="w-full bg-transparent border border-[var(--wsd-border)] text-[var(--wsd-heading)] placeholder:text-[var(--wsd-text-muted)] rounded-xl px-4 py-3 focus:outline-none focus:border-[var(--wsd-accent)] transition-colors text-sm font-rajdhani tabular-nums"
                      placeholder="0"
                    />
                  </div>
                  <div className="pt-2">
                    <button
                      type="submit"
                      disabled={isSavingSeil}
                      className="w-full flex items-center justify-center bg-[var(--wsd-accent)] hover:bg-[var(--wsd-accent-strong)] text-[var(--wsd-accent-fg)] py-3 sm:py-3.5 rounded-xl text-sm sm:text-[15px] font-medium transition-colors disabled:opacity-70 cursor-pointer"
                    >
                      {isSavingSeil ? (
                        <Loader2 className="w-5 h-5 animate-spin" />
                      ) : (
                        <>
                          <Check className="w-5 h-5 mr-2" />
                          រក្សាទុក
                        </>
                      )}
                    </button>
                  </div>
                </form>
              </motion.div>
            </div>
          </div>
        )}

        {isEditSeilModalOpen && (
          <div>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => {
                setIsEditSeilModalOpen(false);
                setConfirmingSeilDeleteId(null);
              }}
              className="fixed inset-0 bg-black/55 backdrop-blur-sm z-50"
            />
            <div className="fixed inset-0 flex items-center justify-center p-4 z-50 pointer-events-none">
              <motion.div
                initial={{ opacity: 0, scale: 0.95, y: 10 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95, y: 10 }}
                className="bg-[var(--wsd-surface)] w-full max-w-md rounded-2xl overflow-hidden pointer-events-auto border border-[var(--wsd-border)]"
              >
                <div className="flex items-center justify-between p-4 sm:p-5 border-b border-[var(--wsd-hairline)]">
                  <h3 className="text-base sm:text-lg font-title text-[var(--wsd-heading)]">កែប្រែបញ្ជី</h3>
                  <button
                    onClick={() => {
                      setIsEditSeilModalOpen(false);
                      setConfirmingSeilDeleteId(null);
                    }}
                    className="p-2 text-[var(--wsd-text-muted)] hover:text-[var(--wsd-heading)] rounded-full transition-colors cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
                <form onSubmit={handleUpdateSeil} className="p-4 sm:p-5 space-y-4">
                  <div>
                    <label className="block text-[13px] font-medium text-[var(--wsd-text-secondary)] mb-1">
                      ឈ្មោះបញ្ជី <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={seilName}
                      onChange={(e) => setSeilName(e.target.value)}
                      className="w-full bg-transparent border border-[var(--wsd-border)] text-[var(--wsd-heading)] rounded-xl px-4 py-3 focus:outline-none focus:border-[var(--wsd-accent)] transition-colors text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-[13px] font-medium text-[var(--wsd-text-secondary)] mb-1">
                      កាលបរិច្ឆេទ
                    </label>
                    <input
                      type="text"
                      value={seilDateRange}
                      onChange={(e) => setSeilDateRange(e.target.value)}
                      className="w-full bg-transparent border border-[var(--wsd-border)] text-[var(--wsd-heading)] rounded-xl px-4 py-3 focus:outline-none focus:border-[var(--wsd-accent)] transition-colors text-sm"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-[13px] font-medium text-[var(--wsd-text-secondary)]">
                        ប្រាក់ប្រតិបត្តិការសល់ពីមុន (៛)
                      </label>
                      {editingSeil && typeof unlockedBalancesByPeriodId[editingSeil.id] !== 'number' && (
                        <button
                          type="button"
                          onClick={() => {
                            setBalancePinError('');
                            setShowBalancePinModal(true);
                          }}
                          className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--wsd-accent)] hover:underline cursor-pointer"
                        >
                          <Lock className="w-3 h-3" />
                          <span>{language === 'en' ? 'Unlock with PIN' : 'បើកមើលដោយ PIN'}</span>
                        </button>
                      )}
                    </div>
                    <input
                      type="number"
                      value={seilPreviousBalance}
                      onChange={(e) => setSeilPreviousBalance(e.target.value)}
                      placeholder={
                        editingSeil && typeof unlockedBalancesByPeriodId[editingSeil.id] !== 'number'
                          ? (language === 'en' ? 'Protected by PIN (leave blank to keep unchanged)' : 'ការពារដោយ PIN (ទុកទំនេរដើម្បីរក្សាតម្លៃដើម)')
                          : '0'
                      }
                      className="w-full bg-transparent border border-[var(--wsd-border)] text-[var(--wsd-heading)] rounded-xl px-4 py-3 focus:outline-none focus:border-[var(--wsd-accent)] transition-colors text-sm font-rajdhani tabular-nums"
                    />
                  </div>
                  {seilErrorMessage && (
                    <div className="text-rose-600 dark:text-rose-400 text-xs sm:text-sm font-battambang">
                      {seilErrorMessage}
                    </div>
                  )}
                  <div className="pt-2 flex gap-3">
                    {editingSeil && (
                      <button
                        type="button"
                        disabled={isSavingSeil}
                        onClick={handleDeleteSeil}
                        className={`flex items-center justify-center py-3 px-4 rounded-xl text-sm sm:text-[15px] font-battambang transition-colors disabled:opacity-70 cursor-pointer ${
                          confirmingSeilDeleteId === editingSeil.id
                            ? 'bg-rose-600 text-white hover:bg-rose-700 flex-1'
                            : 'border border-rose-500/35 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10'
                        }`}
                        title="លុបបញ្ជី"
                      >
                        {confirmingSeilDeleteId === editingSeil.id ? 'បញ្ជាក់ការលុប?' : <Trash2 className="w-5 h-5" />}
                      </button>
                    )}
                    <button
                      type="submit"
                      disabled={isSavingSeil}
                      className="flex-1 flex items-center justify-center bg-[var(--wsd-accent)] hover:bg-[var(--wsd-accent-strong)] text-[var(--wsd-accent-fg)] py-3 sm:py-3.5 rounded-xl text-sm sm:text-[15px] font-medium transition-colors disabled:opacity-70 cursor-pointer"
                    >
                      {isSavingSeil ? (
                        <Loader2 className="w-5 h-5 animate-spin" />
                      ) : (
                        <>
                          <Check className="w-5 h-5 mr-2" />
                          រក្សាទុក
                        </>
                      )}
                    </button>
                  </div>
                </form>
              </motion.div>
            </div>
          </div>
        )}
      </>

      {showLockedModal && (
        <div>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setShowLockedModal(false)}
            className="fixed inset-0 bg-black/55 backdrop-blur-sm z-[100]"
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 16 }}
            className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[90%] max-w-sm z-[101] bg-[var(--wsd-surface)] rounded-2xl p-6 border border-[var(--wsd-border)]"
          >
            <div className="flex flex-col items-center text-center font-battambang">
              <div className="flex items-center justify-center mb-3 text-[var(--wsd-heading)]">
                <Lock className="w-8 h-8" strokeWidth={1.75} />
              </div>
              <h3 className="text-base font-title text-[var(--wsd-heading)] mb-1.5">
                {language === 'en' ? 'Admin Only' : 'សម្រាប់តែអ្នកគ្រប់គ្រង'}
              </h3>
              <p className="text-xs sm:text-sm text-[var(--wsd-text-muted)] mb-5 leading-relaxed">
                {language === 'en'
                  ? 'Only administrators can view this list.'
                  : 'សិទ្ធិបើកមើលបញ្ជីនេះសម្រាប់តែអ្នកគ្រប់គ្រងប៉ុណ្ណោះ។'}
              </p>
              <button
                onClick={() => setShowLockedModal(false)}
                className="w-full py-2.5 px-4 rounded-xl text-sm font-medium text-[var(--wsd-heading)] hover:bg-black/[0.03] dark:hover:bg-white/[0.04] border border-[var(--wsd-border)] transition-colors cursor-pointer"
              >
                {language === 'en' ? 'Close' : 'បិទ'}
              </button>
            </div>
          </motion.div>
        </div>
      )}

      {showExcelImport && userRole === 'admin' && (
        <Suspense fallback={null}>
          <ExcelImportModal
            isOpen={showExcelImport}
            onClose={() => setShowExcelImport(false)}
            defaultTarget="seil"
            onImportSuccess={fetchPeriods}
          />
        </Suspense>
      )}

      {showBalancePinModal && userRole === 'admin' && (
        <OverlayPortal>
          <div className="fixed inset-0 z-[220] flex items-center justify-center p-4 bg-black/55 backdrop-blur-sm">
            <div className="w-full max-w-sm bg-[var(--wsd-surface)] border border-[var(--wsd-border)] rounded-2xl p-5">
              <PinPad
                title={language === 'en' ? 'Verify Balance PIN' : 'បញ្ជាក់លេខកូដ PIN'}
                subtitle={language === 'en' ? 'Enter your 6-digit PIN to view opening balances.' : 'សូមបញ្ចូលលេខ PIN 6 ខ្ទង់ ដើម្បីមើលសមតុល្យដើមគ្រា។'}
                error={balancePinError}
                isLoading={isLoadingPrivateBalances}
                onComplete={handleBalancePinVerify}
                onCancel={() => {
                  setShowBalancePinModal(false);
                  setBalancePinError('');
                }}
              />
            </div>
          </div>
        </OverlayPortal>
      )}

            </>

    );
  }

  const incomeRecords = records.filter(r => r.type === 'income');
  const expenseRecords = records.filter(r => r.type === 'expense');

  const totalIncome = incomeRecords.reduce((sum, r) => sum + Number(r.amount), 0);
  const totalExpense = expenseRecords.reduce((sum, r) => sum + Number(r.amount), 0);
  const unlockedPreviousBalance =
    selectedPeriod && typeof unlockedBalancesByPeriodId[selectedPeriod.id] === 'number'
      ? unlockedBalancesByPeriodId[selectedPeriod.id]
      : typeof selectedPeriod?.previous_balance === 'number'
        ? selectedPeriod.previous_balance
        : null;
  const hasUnlockedBalance = unlockedPreviousBalance !== null && Number.isFinite(unlockedPreviousBalance);
  const periodNet = totalIncome - totalExpense;
  const currentBalance = hasUnlockedBalance ? unlockedPreviousBalance + periodNet : null;

  return (
    <div className="flex flex-col bg-transparent pb-24 md:pb-6 font-battambang animate-view-enter">
      <div className="bg-[var(--wsd-bg)]/95 backdrop-blur-md md:rounded-2xl md:border md:border-[var(--wsd-border)] px-1 sm:px-4 pt-1 pb-3.5 border-b border-[var(--wsd-hairline)] sticky top-0 md:static z-10 md:mb-4">
        <div className="w-full flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <button 
                onClick={() => setSelectedPeriod(null)}
                className="p-1.5 -ml-1 flex items-center justify-center text-[var(--wsd-text-secondary)] hover:text-[var(--wsd-heading)] transition-colors shrink-0 cursor-pointer"
                aria-label="Back"
              >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
                </svg>
              </button>
              <div className="min-w-0">
                <h2 className="font-title text-[15px] sm:text-base text-[var(--wsd-heading)] truncate leading-snug">
                  {selectedPeriod.name}
                </h2>
                {selectedPeriod.date_range_text && (
                  <p className="text-[11px] text-[var(--wsd-text-muted)] truncate">
                    {selectedPeriod.date_range_text}
                  </p>
                )}
              </div>
            </div>
            
            <div className="flex items-center gap-2 shrink-0">
              {userRole === 'admin' && (
                <button 
                  onClick={handleDownload}
                  disabled={isDownloading || isLoading || records.length === 0}
                  className="p-2 text-[var(--wsd-text-secondary)] hover:text-[var(--wsd-heading)] transition-colors focus:outline-none disabled:opacity-40 cursor-pointer"
                  title="ទាញយកជារូបភាព"
                  aria-label="Download"
                >
                  {isDownloading ? <Loader2 className="w-5 h-5 animate-spin text-[var(--wsd-heading)]" /> : <Download className="w-5 h-5" />}
                </button>
              )}

              {userRole === 'admin' && (
                <button 
                  onClick={() => {
                    setNewRecordType('income');
                    setNewDescription('');
                    setNewAmount('');
                    setNewNote('');
                    setNewDate(getCambodiaDateOffset(0).dateKey);
                    setNewNotifyPublic(false);
                    setAddToRoofFund(false);
                    setIsHighLevel(false);
                    setIsAddModalOpen(true);
                  }}
                  className="flex items-center gap-1 px-3 py-1.5 bg-[var(--wsd-accent)] hover:bg-[var(--wsd-accent-strong)] text-[var(--wsd-accent-fg)] rounded-xl text-xs font-medium transition-colors focus:outline-none cursor-pointer"
                  title={t('records_add_new')}
                >
                  <Plus className="w-4 h-4" />
                  <span>{t('records_btn_add_new')}</span>
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="wsd-matte-card rounded-xl px-3 py-2.5 flex flex-col justify-center">
              <p className="text-[var(--wsd-text-muted)] text-[11px] font-medium mb-0.5">{t('records_prev_balance')}</p>
              {hasUnlockedBalance ? (
                <p className="font-rajdhani font-bold text-base sm:text-lg text-[var(--wsd-heading)] tabular-nums">
                  {formatCurrency(unlockedPreviousBalance)}
                </p>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setBalancePinError('');
                    setShowBalancePinModal(true);
                  }}
                  disabled={isLoadingPrivateBalances}
                  className="inline-flex items-center gap-1.5 text-left text-xs sm:text-[13px] font-medium text-[var(--wsd-accent)] hover:underline cursor-pointer disabled:opacity-50"
                >
                  <Lock className="w-3.5 h-3.5 shrink-0" />
                  <span>{isLoadingPrivateBalances ? '...' : (language === 'en' ? 'Unlock with PIN' : 'បញ្ចូល PIN ដើម្បីមើល')}</span>
                </button>
              )}
            </div>
            
            <div className="wsd-matte-card rounded-xl px-3 py-2.5 flex flex-col justify-center">
              <p className="text-[var(--wsd-text-muted)] text-[11px] font-medium mb-0.5">
                {hasUnlockedBalance ? t('records_current_balance') : (language === 'en' ? 'Period Net' : 'សមតុល្យក្នុងគ្រា')}
              </p>
              <p className="font-rajdhani font-bold text-base sm:text-lg text-[var(--wsd-heading)] tabular-nums">
                {hasUnlockedBalance && currentBalance !== null
                  ? formatCurrency(currentBalance)
                  : `${periodNet >= 0 ? '+' : ''}${formatCurrency(periodNet)}`}
              </p>
            </div>
          </div>
        </div>
      </div>

      <div className="flex border-b border-[var(--wsd-hairline)] pt-2 gap-4 w-full">
        <button 
          onClick={() => setActiveTab('income')}
          className={`flex-1 flex items-center justify-center gap-1.5 pb-2.5 -mb-px border-b-2 font-medium text-xs sm:text-sm transition-colors cursor-pointer ${
            activeTab === 'income' 
              ? 'border-emerald-700 dark:border-emerald-400 text-emerald-700 dark:text-emerald-400' 
              : 'border-transparent text-[var(--wsd-text-muted)] hover:text-[var(--wsd-heading)]'
          }`}
        >
          <ArrowDownCircle className="w-4 h-4 shrink-0" />
          <span className="truncate">{t('records_total_income')} (<span className="font-rajdhani font-semibold tabular-nums">{formatCurrency(totalIncome)}</span>)</span>
        </button>
        <button 
          onClick={() => setActiveTab('expense')}
          className={`flex-1 flex items-center justify-center gap-1.5 pb-2.5 -mb-px border-b-2 font-medium text-xs sm:text-sm transition-colors cursor-pointer ${
            activeTab === 'expense' 
              ? 'border-rose-600 dark:border-rose-400 text-rose-600 dark:text-rose-400' 
              : 'border-transparent text-[var(--wsd-text-muted)] hover:text-[var(--wsd-heading)]'
          }`}
        >
          <ArrowUpCircle className="w-4 h-4 shrink-0" />
          <span className="truncate">{t('records_total_expense')} (<span className="font-rajdhani font-semibold tabular-nums">{formatCurrency(totalExpense)}</span>)</span>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto overflow-x-hidden py-3 sm:py-5 max-w-6xl mx-auto w-full">
        <div className="space-y-3 bg-transparent p-0">
          <div className="hidden" />
          <>
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, x: activeTab === 'income' ? -20 : 20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: activeTab === 'income' ? 20 : -20 }}
              transition={{ duration: 0.2 }}
              className="space-y-2"
            >
              {(activeTab === 'income' ? incomeRecords : expenseRecords).length === 0 ? (
                <div className="text-center py-12 text-[var(--wsd-text-muted)] text-sm font-battambang">
                  {activeTab === 'income' ? t('records_empty_income') : t('records_empty_expense')}
                </div>
              ) : (
                <div className="wsd-matte-card rounded-[16px] overflow-hidden mt-1">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse table-auto">
                      <thead>
                        <tr className="border-b border-[var(--wsd-hairline)] text-[var(--wsd-text-muted)] text-[12px] sm:text-[13px] font-battambang font-medium">
                          <th className="px-2 sm:px-3 py-2.5 sm:py-3 w-8 sm:w-12 text-center whitespace-nowrap">ល.រ</th>
                          <th className="px-2 sm:px-4 py-2.5 sm:py-3 whitespace-nowrap w-full">{activeTab === 'income' ? 'ឈ្មោះ' : 'បរិយាយ'}</th>
                          <th className="px-2 sm:px-4 py-2.5 sm:py-3 whitespace-nowrap text-right w-16 sm:w-28">ថវិកា</th>
                          <th className="px-2 sm:px-3 py-2.5 sm:py-3 w-[72px] sm:w-[96px] text-center whitespace-nowrap">សកម្មភាព</th>
                        </tr>
                      </thead>
                      <tbody className="font-battambang divide-y divide-[var(--wsd-hairline)]">
                        {(activeTab === 'income' ? incomeRecords : expenseRecords).map((record, index) => (
                          <tr
                            key={record.id}
                            className="hover:bg-black/[0.02] dark:hover:bg-white/[0.02] transition-colors group"
                          >
                            <td className="px-2 sm:px-3 py-2.5 text-center align-middle">
                              <span className="font-rajdhani text-[12.5px] sm:text-[13px] font-semibold text-[var(--wsd-text-muted)] inline-block tabular-nums">
                                {index + 1}
                              </span>
                            </td>
                            <td className="px-2 sm:px-4 py-2.5 align-middle whitespace-nowrap">
                              <div className="flex flex-col justify-center">
                                <div className="flex items-start justify-between gap-2">
                                  <span className="font-medium text-[13.5px] sm:text-[15px] text-[var(--wsd-heading)] leading-snug font-battambang">
                                    {record.description}
                                  </span>
                                  {userRole === 'admin' ? (
                                  <button 
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      toggleHighLevel(record);
                                    }}
                                    className={`shrink-0 p-1 transition-colors cursor-pointer ${record.is_high_level ? 'text-amber-600 dark:text-amber-400' : 'text-[var(--wsd-text-muted)]/40 hover:text-[var(--wsd-heading)]'}`}
                                    title="ថវិកាកម្រិតខ្ពស់"
                                  >
                                    <Star className="w-4 h-4" fill={record.is_high_level ? "currentColor" : "none"} />
                                  </button>
                                ) : record.is_high_level ? (
                                  <div className="shrink-0 p-1 text-amber-600 dark:text-amber-400" title="ថវិកាកម្រិតខ្ពស់">
                                    <Star className="w-4 h-4" fill="currentColor" />
                                  </div>
                                ) : null}
                                </div>
                                <span className="text-[11px] text-[var(--wsd-text-muted)] mt-0.5 font-rajdhani">{formatDate(record.record_date)}</span>
                                {record.note && (
                                  <span className="text-[11px] text-[var(--wsd-text-muted)] mt-0.5 flex items-center gap-1.5 font-battambang">
                                    <span className="w-1 h-1 rounded-full bg-[var(--wsd-text-muted)]/50 shrink-0"></span>
                                    <span className="line-clamp-1">{record.note}</span>
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="px-2 sm:px-4 py-2.5 align-middle text-right">
                              <span className={`font-rajdhani text-[13.5px] sm:text-[15px] font-bold tabular-nums whitespace-nowrap ${activeTab === 'income' ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                                {activeTab === 'income' ? '+' : '-'}{formatCurrency(record.amount)}
                              </span>
                            </td>
                            <td className="px-1 sm:px-3 py-2.5 align-middle text-center w-[72px] sm:w-[96px]">
                              {userRole === 'admin' && (
                              <div className="flex items-center justify-center gap-0.5 sm:gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                                <button 
                                  onClick={() => openEditRecordModal(record)}
                                  className="p-1 sm:p-1.5 text-[var(--wsd-text-secondary)] hover:text-[var(--wsd-heading)] rounded-lg transition-colors focus:outline-none shrink-0 cursor-pointer"
                                  title="កែប្រែ"
                                >
                                  <Pencil className="w-4 h-4 sm:w-[18px] sm:h-[18px]" />
                                </button>
                                {activeTab === 'income' && (
                                  <button 
                                    onClick={() => setCertificateRecord(record)}
                                    className="p-1 sm:p-1.5 text-[#163F48] hover:text-[#12323A] rounded-lg transition-colors focus:outline-none shrink-0"
                                    title="ប័ណ្ណអនុមោទនា"
                                  >
                                    <Award className="w-4 h-4 sm:w-[18px] sm:h-[18px]" />
                                  </button>
                                )}
                              </div>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </motion.div>
          </>
        </div>

      <div className="absolute top-0 left-[-9999px] opacity-0 pointer-events-none">
        <div ref={reportRef} className="bg-white p-10 font-battambang text-gray-900 w-[800px] shadow-none">
          <div className="text-center mb-8 border-b-2 border-gray-800 pb-6">
            <h1 className="text-3xl mb-2 text-gray-900" style={{ fontFamily: 'Rajdhani, Moul, serif' }}>វត្តវារីបាការាម (ហៅ វត្តស្នាយដួច)</h1>
            <h2 className="text-3xl font-moul mb-3 text-[#163F48]">របាយការណ៍បច្ច័យ</h2>
            <p className="text-xl ">{selectedPeriod?.name} {selectedPeriod?.date_range_text ? `(${selectedPeriod.date_range_text})` : ''}</p>
          </div>

          {hasUnlockedBalance && (
            <div className="flex justify-between items-center bg-gray-100 p-4 rounded-xl mb-8">
              <span className=" text-xl">បច្ច័យសល់ពីសីលមុន៖</span>
              <span className=" text-xl">{formatCurrency(unlockedPreviousBalance)}</span>
            </div>
          )}

          <div className="grid grid-cols-2 gap-8 mb-8">
            <div className="flex flex-col">
              <h3 className=" text-lg text-emerald-700 border-b-2 border-emerald-200 pb-2 mb-4">ប្រភពចំណូលបញ្ចី (+)</h3>
              <div className="space-y-3 mb-4 min-h-[200px] flex-1">
                {incomeRecords.length > 0 ? incomeRecords.map(r => (
                  <div key={r.id} className="flex justify-between text-[15px] border-b border-gray-200 pb-2">
                    <span className="pr-4">{r.description}</span>
                    <span className="text-emerald-700 font-medium whitespace-nowrap">{formatCurrency(r.amount)}</span>
                  </div>
                )) : <div className="text-gray-400 italic">មិនមានទិន្នន័យចំណូល</div>}
              </div>
              <div className="flex justify-between items-center pt-3 border-t-2 border-emerald-200 bg-emerald-50 p-3 rounded-lg mt-auto">
                <span className=" text-emerald-900">សរុបចំណូល៖</span>
                <span className=" text-emerald-700 text-lg">{formatCurrency(totalIncome)}</span>
              </div>
            </div>

            <div className="flex flex-col">
              <h3 className=" text-lg text-rose-700 border-b-2 border-rose-200 pb-2 mb-4">ប្រភពចំណាយបញ្ចី (-)</h3>
              <div className="space-y-3 mb-4 min-h-[200px] flex-1">
                {expenseRecords.length > 0 ? expenseRecords.map(r => (
                  <div key={r.id} className="flex justify-between text-[15px] border-b border-gray-200 pb-2">
                    <span className="pr-4">{r.description}</span>
                    <span className="text-rose-700 font-medium whitespace-nowrap">{formatCurrency(r.amount)}</span>
                  </div>
                )) : <div className="text-gray-400 italic">មិនមានទិន្នន័យចំណាយ</div>}
              </div>
              <div className="flex justify-between items-center pt-3 border-t-2 border-rose-200 bg-rose-50 p-3 rounded-lg mt-auto">
                <span className=" text-rose-900">សរុបចំណាយ៖</span>
                <span className=" text-rose-700 text-lg">{formatCurrency(totalExpense)}</span>
              </div>
            </div>
          </div>

          <div className="flex justify-between items-center bg-[#F8F6F0] border-2 border-[#163F48] p-6 rounded-2xl">
            <span className=" text-2xl text-[#12323A]">
              {hasUnlockedBalance ? 'បច្ច័យសល់ជាក់ស្ដែង៖' : 'សមតុល្យក្នុងគ្រា (ចំណូល - ចំណាយ)៖'}
            </span>
            <span className=" text-3xl text-[#163F48]">
              {hasUnlockedBalance && currentBalance !== null ? formatCurrency(currentBalance) : formatCurrency(periodNet)}
            </span>
          </div>
          
          <div className="mt-16 flex justify-end px-12 text-center text-gray-900">
            <div className="flex flex-col items-center">
              <p className="mb-4 text-md font-medium">ធ្វើនៅ វត្តស្នាយដួច {getKhmerDate()}</p>
              <p className="mb-2  text-lg font-moul">អ្នកកាន់បញ្ជី</p>
              <div className="h-24 w-40 relative mb-2 flex items-center justify-center">
                <div 
                  className="w-full h-full"
                  style={{
                    backgroundImage: `url(${signDataUrl})`,
                    backgroundSize: 'contain',
                    backgroundPosition: 'center',
                    backgroundRepeat: 'no-repeat'
                  }}
                />
              </div>
              <p className="font-moul text-lg">ភិក្ខុ សុវណ្ណសរោ រីម រ៉ាវី</p>
            </div>
          </div>
        </div>
      </div>

      </div>

      <>
        {isAddModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/55 backdrop-blur-sm"
            onClick={(e) => {
              if (e.target === e.currentTarget) setIsAddModalOpen(false);
            }}
          >
            <motion.div
              initial={{ y: '100%', opacity: 0, scale: 0.96 }}
              animate={{ y: 0, opacity: 1, scale: 1 }}
              exit={{ y: '100%', opacity: 0, scale: 0.96 }}
              transition={{ type: 'spring', damping: 25, stiffness: 300 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-[var(--wsd-surface)] border border-[var(--wsd-border)] rounded-t-[1.75rem] sm:rounded-2xl overflow-hidden w-full max-w-lg md:max-w-2xl lg:max-w-3xl flex flex-col max-h-[90vh]"
            >
              <div className="flex items-center justify-between p-5 border-b border-[var(--wsd-hairline)]">
                <h3 className="text-base sm:text-lg font-title text-[var(--wsd-heading)]">{t('records_add_new_title')}</h3>
                <button
                  onClick={() => setIsAddModalOpen(false)}
                  className="p-2 text-[var(--wsd-text-muted)] hover:text-[var(--wsd-heading)] rounded-full transition-colors focus:outline-none cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-5 md:p-6 overflow-y-auto flex-1">
                <form onSubmit={handleSaveRecord} className="space-y-4">
                  
                  <div className="flex border-b border-[var(--wsd-hairline)] gap-4">
                    <button
                      type="button"
                      onClick={() => setNewRecordType('income')}
                      className={`flex-1 pb-2.5 -mb-px border-b-2 text-sm font-title transition-colors cursor-pointer ${
                        newRecordType === 'income'
                          ? 'border-[var(--wsd-accent)] text-[var(--wsd-heading)]'
                          : 'border-transparent text-[var(--wsd-text-muted)] hover:text-[var(--wsd-heading)]'
                      }`}
                    >
                      {t('records_type_income')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setNewRecordType('expense')}
                      className={`flex-1 pb-2.5 -mb-px border-b-2 text-sm font-title transition-colors cursor-pointer ${
                        newRecordType === 'expense'
                          ? 'border-rose-600 dark:border-rose-400 text-rose-600 dark:text-rose-400'
                          : 'border-transparent text-[var(--wsd-text-muted)] hover:text-[var(--wsd-heading)]'
                      }`}
                    >
                      {t('records_type_expense')}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-medium text-[var(--wsd-text-secondary)] mb-1.5 font-battambang">
                        {newRecordType === 'income' ? (t('records_description_income') || 'ឈ្មោះសប្បុរសជន') : (t('records_description_expense') || 'បរិយាយ (មុខទំនិញ)')}
                      </label>
                      <input
                        type="text"
                        required
                        value={newDescription}
                        onChange={(e) => setNewDescription(e.target.value)}
                        placeholder={newRecordType === 'income' ? (t('records_description_income_ph') || 'សូមបញ្ជូលឈ្មោះ') : (t('records_description_expense_ph') || 'ទិញទឹកសុទ្ធ ឬសម្ភារ...')}
                        className="w-full rounded-xl border border-[var(--wsd-border)] bg-transparent px-4 py-3 text-[15px] text-[var(--wsd-heading)] focus:border-[var(--wsd-accent)] focus:outline-none transition-colors placeholder:text-[var(--wsd-text-muted)] font-battambang"
                      />
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-[var(--wsd-text-secondary)] mb-1.5 font-battambang">{t('records_amount')}</label>
                      <input
                        type="text"
                        required
                        value={newAmount}
                        onChange={(e) => {
                          const val = e.target.value.replace(/\D/g, '');
                          setNewAmount(val ? parseInt(val, 10).toLocaleString('en-US') : '');
                        }}
                        placeholder={t('records_amount_ph')}
                        className="w-full rounded-xl border border-[var(--wsd-border)] bg-transparent px-4 py-3 text-[15px] text-[var(--wsd-heading)] focus:border-[var(--wsd-accent)] focus:outline-none transition-colors placeholder:text-[var(--wsd-text-muted)] font-rajdhani font-semibold text-lg tabular-nums"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-medium text-[var(--wsd-text-secondary)] mb-1.5 font-battambang">{t('records_date')}</label>
                      <input
                        type="date"
                        required
                        value={newDate}
                        onChange={(e) => setNewDate(e.target.value)}
                        className="w-full rounded-xl border border-[var(--wsd-border)] bg-transparent px-4 py-3 text-[15px] text-[var(--wsd-heading)] focus:border-[var(--wsd-accent)] focus:outline-none transition-colors appearance-none font-rajdhani"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-[var(--wsd-text-secondary)] mb-1.5 font-battambang">{t('records_note')}</label>
                      <input
                        type="text"
                        value={newNote}
                        onChange={(e) => setNewNote(e.target.value)}
                        placeholder={t('records_note_ph')}
                        className="w-full rounded-xl border border-[var(--wsd-border)] bg-transparent px-4 py-3 text-[15px] text-[var(--wsd-heading)] focus:border-[var(--wsd-accent)] focus:outline-none transition-colors placeholder:text-[var(--wsd-text-muted)] font-battambang"
                      />
                    </div>
                  </div>

                  {newRecordType === 'income' && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-2">
                      <div className="flex items-center gap-3 p-3.5 rounded-xl border border-[var(--wsd-border)] bg-transparent">
                        <input 
                          type="checkbox" 
                          id="isHighLevel" 
                          checked={isHighLevel}
                          onChange={(e) => setIsHighLevel(e.target.checked)}
                          className="w-5 h-5 rounded accent-[var(--wsd-accent)] cursor-pointer"
                        />
                        <label htmlFor="isHighLevel" className="text-[14px] font-battambang text-[var(--wsd-heading)] select-none cursor-pointer">
                          ថវិកាកម្រិតខ្ពស់
                        </label>
                      </div>

                      <div className="flex items-center gap-3 p-3.5 rounded-xl border border-[var(--wsd-border)] bg-transparent">
                        <input 
                          type="checkbox" 
                          id="addToRoofFund" 
                          checked={addToRoofFund}
                          onChange={(e) => setAddToRoofFund(e.target.checked)}
                          className="w-5 h-5 rounded accent-[var(--wsd-accent)] cursor-pointer"
                        />
                        <label htmlFor="addToRoofFund" className="text-[14px] font-battambang text-[var(--wsd-heading)] select-none cursor-pointer">
                          បន្ថែមចូលបញ្ជីកសាងដំបូលព្រះវិហារ
                        </label>
                      </div>
                    </div>
                  )}

                  <div className="flex items-center gap-3 p-3.5 mt-2 rounded-xl border border-[var(--wsd-border)] bg-transparent">
                    <div className="flex-shrink-0">
                      <Bell className="w-5 h-5 text-[var(--wsd-text-muted)]" />
                    </div>
                    <div className="flex-1">
                      <h4 className="text-sm sm:text-[15px] font-battambang text-[var(--wsd-heading)]">ជូនដំណឹងជាសាធារណៈ</h4>
                      <p className="text-[12px] font-battambang text-[var(--wsd-text-muted)]">អ្នកគ្រប់គ្នានឹងទទួលបានការជូនដំណឹងពីទិន្នន័យនេះ</p>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer">
                      <input 
                        type="checkbox" 
                        className="sr-only peer"
                        checked={newNotifyPublic}
                        onChange={(e) => setNewNotifyPublic(e.target.checked)}
                      />
                      <div className="w-11 h-6 bg-black/15 dark:bg-white/15 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white dark:after:bg-[#111514] after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[var(--wsd-accent)]"></div>
                    </label>
                  </div>

                  <button
                    type="submit"
                    disabled={isSaving}
                    className="w-full mt-3 py-3.5 rounded-xl bg-[var(--wsd-accent)] hover:bg-[var(--wsd-accent-strong)] text-[var(--wsd-accent-fg)] text-[15px] font-medium font-battambang transition-colors focus:outline-none disabled:opacity-70 flex justify-center items-center cursor-pointer"
                  >
                    {isSaving ? (
                      <Loader2 className="w-5 h-5 animate-spin" />
                    ) : (
                      t('records_save')
                    )}
                  </button>
                </form>
              </div>
            </motion.div>
          </motion.div>
        )}
      </>

      <>
        {isEditRecordModalOpen && editingRecord && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/55 backdrop-blur-sm z-[100] flex items-center justify-center p-4 sm:p-0"
            onClick={(e) => {
              if (e.target === e.currentTarget) setIsEditRecordModalOpen(false);
            }}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0, y: 20 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.95, opacity: 0, y: 20 }}
              className="bg-[var(--wsd-surface)] border border-[var(--wsd-border)] rounded-2xl w-full max-w-lg md:max-w-2xl lg:max-w-3xl overflow-hidden flex flex-col max-h-[90vh]"
            >
              <div className="flex items-center justify-between px-6 py-4 border-b border-[var(--wsd-hairline)]">
                <h3 className="text-base sm:text-lg font-title text-[var(--wsd-heading)]">កែប្រែទិន្នន័យ</h3>
                <button 
                  onClick={() => setIsEditRecordModalOpen(false)}
                  className="p-2 text-[var(--wsd-text-muted)] hover:text-[var(--wsd-heading)] rounded-full transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="overflow-y-auto flex-1 p-6">
                <form id="editRecordForm" onSubmit={handleUpdateRecord} className="space-y-5">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-medium text-[var(--wsd-text-secondary)] mb-1.5 font-battambang">
                        {newRecordType === 'income' ? (t('records_description_income') || 'ឈ្មោះសប្បុរសជន') : (t('records_description_expense') || 'បរិយាយ (មុខទំនិញ)')}
                      </label>
                      <input
                        type="text"
                        required
                        value={newDescription}
                        onChange={(e) => setNewDescription(e.target.value)}
                        placeholder={newRecordType === 'income' ? (t('records_description_income_ph') || 'សូមបញ្ជូលឈ្មោះ') : (t('records_description_expense_ph') || 'ទិញទឹកសុទ្ធ ឬសម្ភារ...')}
                        className="w-full rounded-xl border border-[var(--wsd-border)] bg-transparent px-4 py-3 text-[15px] text-[var(--wsd-heading)] focus:border-[var(--wsd-accent)] focus:outline-none transition-colors placeholder:text-[var(--wsd-text-muted)] font-battambang"
                      />
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-[var(--wsd-text-secondary)] mb-1.5 font-battambang">{t('records_amount')}</label>
                      <div className="relative">
                        <span className="absolute left-4 top-1/2 -translate-y-1/2 text-[var(--wsd-text-muted)] font-battambang">៛</span>
                        <input
                          type="text"
                          required
                          value={newAmount}
                          onChange={(e) => {
                            const val = e.target.value.replace(/\D/g, '');
                            setNewAmount(val ? parseInt(val).toLocaleString() : '');
                          }}
                          placeholder={t('records_amount_ph')}
                          className="w-full rounded-xl border border-[var(--wsd-border)] bg-transparent pl-10 pr-4 py-3 text-[15px] text-[var(--wsd-heading)] focus:border-[var(--wsd-accent)] focus:outline-none transition-colors placeholder:text-[var(--wsd-text-muted)] font-rajdhani font-semibold text-lg tabular-nums"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-medium text-[var(--wsd-text-secondary)] mb-1.5 font-battambang">{t('records_date')}</label>
                      <div className="relative">
                        <input
                          type="date"
                          required
                          value={newDate}
                          onChange={(e) => setNewDate(e.target.value)}
                          className="w-full rounded-xl border border-[var(--wsd-border)] bg-transparent px-4 py-3 text-[15px] text-[var(--wsd-heading)] focus:border-[var(--wsd-accent)] focus:outline-none transition-colors font-rajdhani appearance-none"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-[var(--wsd-text-secondary)] mb-1.5 font-battambang">{t('records_note')}</label>
                      <input
                        type="text"
                        value={newNote}
                        onChange={(e) => setNewNote(e.target.value)}
                        placeholder={t('records_note_ph')}
                        className="w-full rounded-xl border border-[var(--wsd-border)] bg-transparent px-4 py-3 text-[15px] text-[var(--wsd-heading)] focus:border-[var(--wsd-accent)] focus:outline-none transition-colors placeholder:text-[var(--wsd-text-muted)] font-battambang"
                      />
                    </div>
                  </div>

                  {newRecordType === 'income' && (
                    <div className="flex items-center gap-3 p-3.5 rounded-xl border border-[var(--wsd-border)] bg-transparent">
                      <input 
                        type="checkbox" 
                        id="editIsHighLevel" 
                        checked={isHighLevel}
                        onChange={(e) => setIsHighLevel(e.target.checked)}
                        className="w-5 h-5 rounded accent-[var(--wsd-accent)] cursor-pointer"
                      />
                      <label htmlFor="editIsHighLevel" className="text-[14px] font-battambang text-[var(--wsd-heading)] select-none cursor-pointer">
                        ថវិកាកម្រិតខ្ពស់
                      </label>
                    </div>
                  )}

                </form>
              </div>

              {editErrorMessage && (
                <div className="px-6 pb-2">
                  <div className="border border-rose-500/35 text-rose-600 dark:text-rose-400 p-3 rounded-xl text-sm font-battambang">
                    {editErrorMessage}
                  </div>
                </div>
              )}
              <div className="p-5 border-t border-[var(--wsd-hairline)] flex flex-col sm:flex-row gap-3">
                <button
                  type="button"
                  onClick={() => handleDeleteRecord(editingRecord.id)}
                  disabled={isSaving}
                  className={`px-6 py-3 rounded-xl font-battambang text-[15px] transition-all focus:outline-none flex items-center justify-center gap-2 disabled:opacity-70 disabled:cursor-not-allowed cursor-pointer ${
                    isConfirmingDelete 
                      ? 'bg-rose-600 text-white hover:bg-rose-700' 
                      : 'border border-rose-500/35 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10'
                  }`}
                >
                  <Trash2 className="w-4 h-4" />
                  <span>{isConfirmingDelete ? 'បញ្ជាក់ការលុប?' : 'លុប'}</span>
                </button>
                <button
                  type="submit"
                  form="editRecordForm"
                  disabled={isSaving}
                  className="flex-1 px-6 py-3 rounded-xl font-battambang font-medium text-[15px] transition-all bg-[var(--wsd-accent)] hover:bg-[var(--wsd-accent-strong)] text-[var(--wsd-accent-fg)] focus:outline-none flex items-center justify-center gap-2 disabled:opacity-70 disabled:cursor-not-allowed cursor-pointer"
                >
                  {isSaving ? (
                    <>
                      <Loader2 className="w-5 h-5 animate-spin" />
                      <span>កំពុងរក្សាទុក...</span>
                    </>
                  ) : (
                    <>
                      <Check className="w-5 h-5" />
                      <span>រក្សាទុកការកែប្រែ</span>
                    </>
                  )}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </>

      <>
        {certificateRecord && (
          <div className="fixed inset-0 z-[150] flex items-center justify-center p-4 sm:p-6 bg-[#031F18]/65 dark:bg-black/75 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              transition={{ type: 'spring', damping: 25, stiffness: 300 }}
              className="bg-gray-100 rounded-2xl sm:rounded-3xl w-full max-w-4xl flex flex-col max-h-[90vh] shadow-2xl overflow-hidden"
            >
              <div className="flex items-center justify-between p-4 border-b border-gray-200 bg-white sm:rounded-t-3xl rounded-t-2xl shrink-0 z-10 relative">
                <h2 className="text-[16px]  text-gray-900 font-battambang">លិខិតថ្លែងអំណរគុណ</h2>
                <button
                  onClick={() => setCertificateRecord(null)}
                  className="p-2 text-gray-400 hover:bg-gray-100 rounded-full transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex-1 overflow-auto p-4 sm:p-8 flex justify-center items-start bg-[#f0f2f5]">
                <div className="relative w-[340px] h-[240px] sm:w-[794px] sm:h-[559px] mx-auto shrink-0 transition-all duration-300 flex justify-center">
                  <div className="absolute top-0 left-1/2 -translate-x-1/2 sm:left-0 sm:translate-x-0 origin-top scale-[0.42] sm:scale-100 shadow-xl">
                    <div 
                      ref={certificateRef}
                      className="w-[794px] h-[559px] bg-white flex flex-col p-6 sm:p-8 border-[12px] border-orange-50/50 relative"
                      style={{
                        backgroundColor: '#ffffff'
                      }}
                    >
                  <div className="absolute top-2 left-2 right-2 bottom-2 border-2 border-orange-500/80"></div>
                  <div className="absolute top-[12px] left-[12px] right-[12px] bottom-[12px] border border-orange-300/60"></div>
                  
                  <div className="absolute top-1 left-1 w-10 h-10 border-t-4 border-l-4 border-orange-600"></div>
                  <div className="absolute top-1 right-1 w-10 h-10 border-t-4 border-r-4 border-orange-600"></div>
                  <div className="absolute bottom-1 left-1 w-10 h-10 border-b-4 border-l-4 border-orange-600"></div>
                  <div className="absolute bottom-1 right-1 w-10 h-10 border-b-4 border-r-4 border-orange-600"></div>

                  <div className="relative z-10 flex flex-col h-full text-center px-4 py-0 justify-between">
                    <div className="relative mb-2 mt-2 w-full flex justify-center">
                      <div className="absolute left-2 -top-1 flex flex-col items-center">
                         <div 
                           className="w-[65px] h-[65px] mb-1 drop-shadow-none"
                           style={{
                             backgroundImage: `url(${logoDataUrl})`,
                             backgroundSize: 'contain',
                             backgroundPosition: 'center',
                             backgroundRepeat: 'no-repeat'
                           }}
                         />
                         <span className="text-[11px] font-moul text-orange-900 leading-normal mb-[2px]">វត្តវារីបាការាម</span>
                         <span className="text-[11px] font-moul text-orange-900 leading-normal">ហៅ វត្តស្នាយដួច</span>
                      </div>

                      <div className="flex flex-col items-center pt-3">
                        <h1 className="text-[42px] text-orange-700 mb-2 drop-shadow-none leading-normal " style={{ fontFamily: 'Rajdhani, Moul, serif' }}>លិខិតថ្លែងអំណរគុណ</h1>
                        <div className="flex items-center justify-center space-x-3">
                          <div className="h-[2px] bg-orange-400/50 w-20 rounded-full"></div>
                          <span className="text-orange-500 text-xl font-moul">៙ ៚</span>
                          <div className="h-[2px] bg-orange-400/50 w-20 rounded-full"></div>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-col items-center justify-center flex-1 w-full text-gray-800 my-1">
                      <p className="text-[17px] font-battambang leading-normal mb-2 mt-4 text-orange-900">
                        អាត្មាភាព សូមថ្លែងអំណរគុណយ៉ាងជ្រាលជ្រោះចំពោះញោមម្ចាស់សទ្ធា៖
                      </p>
                      
                      <div className="px-6 py-1 mb-2 border-b border-dashed border-orange-400 min-w-[350px] max-w-[700px] flex justify-center">
                        <h3 
                          className="text-indigo-900 leading-[1.7] pb-1 text-center whitespace-pre-line wrap-anywhere"
                          style={{ 
                            fontFamily: 'Rajdhani, Moul, serif',
                            fontSize: certificateRecord.description.length > 40 ? '22px' : certificateRecord.description.length > 30 ? '26px' : certificateRecord.description.length > 20 ? '32px' : '40px'
                          }}
                        >
                          {certificateRecord.description}
                        </h3>
                      </div>
                      
                      <p className="text-[16px] font-battambang leading-normal max-w-[650px] mx-auto text-gray-700">
                        ដែលបានចូលរួមបរិច្ចាគបច្ច័យចំនួន <span className=" text-orange-700 text-xl mx-1">{formatCurrency(certificateRecord.amount)}</span> 
                        {certificateRecord.note ? (
                          <span> ផ្នែក <span className=" text-indigo-800">"{certificateRecord.note}"</span></span>
                        ) : (
                          <span> ផ្នែក <span className=" text-indigo-800">"ចំណូល"</span></span>
                        )}
                        <br/>ដើម្បីចូលរួមកសាងទីអារាម និងទ្រទ្រង់វិស័យព្រះពុទ្ធសាសនា។
                      </p>

                      <p className="text-[14px] font-battambang italic leading-normal max-w-[700px] mx-auto text-gray-600 mt-3 px-4">
                        សូមបួងសួងដល់គុណព្រះរតនត្រ័យ និងវត្ថុស័ក្តិសិទ្ធិក្នុងលោក សូមជួយប្រោះព្រំសព្ទសាធុការពរជ័យ បវរសួស្ដី សិរីមង្គល វិបុលសុខ មហាប្រសើរ ជូនដល់ម្ចាស់ទាន ព្រមទាំងក្រុមគ្រួសារ សូមប្រកបដោយពុទ្ធពរទាំង ៤ ប្រការគឺ អាយុ វណ្ណៈ សុខៈ និងពលៈ កុំបីឃ្លៀងឃ្លាតឡើយ។
                      </p>
                    </div>

                    <div className="w-full flex justify-between items-end px-8 mb-2">
                      <div className="text-left pb-2">
                        <p className="text-[15px] font-medium text-gray-800 font-battambang">{getKhmerDate()}</p>
                      </div>
                      <div className="text-center flex flex-col items-center">
                        <p className="text-[15px] text-gray-800 font-battambang  mb-1">គណៈគ្រប់គ្រងសង្ឃ</p>
                        <div className="h-[60px] w-[140px] flex items-center justify-center opacity-95 mix-blend-multiply border-b border-gray-200 border-dotted pb-1">
                          <div 
                            className="w-full h-full"
                            style={{
                              backgroundImage: `url(${signDataUrl})`,
                              backgroundSize: 'contain',
                              backgroundPosition: 'center',
                              backgroundRepeat: 'no-repeat'
                            }}
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
                  </div>
                </div>
              </div>

              <div className="p-4 sm:p-5 border-t border-[var(--wsd-hairline)] bg-[var(--wsd-surface)] sm:rounded-b-3xl rounded-b-2xl flex flex-col sm:flex-row gap-3 justify-end relative z-10 shrink-0">
                <button
                  onClick={handleShareCertificate}
                  disabled={isDownloading}
                  className="flex items-center justify-center gap-2 px-6 py-2.5 bg-transparent border border-[var(--wsd-border)] text-[var(--wsd-heading)] hover:bg-black/[0.03] dark:hover:bg-white/[0.04] rounded-xl transition-colors font-battambang disabled:opacity-70 cursor-pointer"
                >
                  {isDownloading ? <Loader2 className="w-5 h-5 animate-spin" /> : <Share2 className="w-5 h-5" />}
                  ចែករំលែក
                </button>
                <button
                  onClick={handleDownloadCertificate}
                  disabled={isDownloading}
                  className="flex items-center justify-center gap-2 px-6 py-2.5 bg-[var(--wsd-accent)] hover:bg-[var(--wsd-accent-strong)] text-[var(--wsd-accent-fg)] rounded-xl transition-colors font-battambang font-medium disabled:opacity-70 cursor-pointer"
                >
                  {isDownloading ? <Loader2 className="w-5 h-5 animate-spin" /> : <Download className="w-5 h-5" />}
                  ទាញយក
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </>
      <>
        {showSuccessPopup && (
          <motion.div
            initial={{ opacity: 0, y: -50, scale: 0.9 }}
            animate={{ opacity: 1, y: 20, scale: 1 }}
            exit={{ opacity: 0, y: -20, scale: 0.9 }}
            className="fixed top-4 left-1/2 -translate-x-1/2 z-[200] bg-[var(--wsd-bg)]/95 backdrop-blur-xl rounded-2xl border border-[var(--wsd-border)] p-4 flex items-center gap-3 min-w-[300px] pointer-events-none"
          >
            <Check className="w-5 h-5 text-[var(--wsd-accent)] shrink-0" />
            <div>
              <p className="font-title text-[var(--wsd-heading)] text-[14px]">ជោគជ័យ!</p>
              <p className="text-[var(--wsd-text-muted)] text-[12.5px] leading-normal">បានរៀបចំរូបភាពសម្រាប់ទាញយក។</p>
            </div>
          </motion.div>
        )}
      </>
      {showBalancePinModal && userRole === 'admin' && (
        <OverlayPortal>
          <div className="fixed inset-0 z-[220] flex items-center justify-center p-4 bg-black/55 backdrop-blur-sm">
            <div className="w-full max-w-sm bg-[var(--wsd-surface)] border border-[var(--wsd-border)] rounded-2xl p-5">
              <PinPad
                title={language === 'en' ? 'Verify Balance PIN' : 'បញ្ជាក់លេខកូដ PIN'}
                subtitle={language === 'en' ? 'Enter your 6-digit PIN to view opening balances.' : 'សូមបញ្ចូលលេខ PIN 6 ខ្ទង់ ដើម្បីមើលសមតុល្យដើមគ្រា។'}
                error={balancePinError}
                isLoading={isLoadingPrivateBalances}
                onComplete={handleBalancePinVerify}
                onCancel={() => {
                  setShowBalancePinModal(false);
                  setBalancePinError('');
                }}
              />
            </div>
          </div>
        </OverlayPortal>
      )}
    </div>
  );
}

