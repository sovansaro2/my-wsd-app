import React, { useState, useEffect, useRef, useCallback, lazy, Suspense } from 'react';
import { api } from '../lib/apiClient';

import { Plus, Pencil, Star, Edit2, Trash2, Loader2, X, Check, Bell, Award, Download, Share2, Lock, Landmark, Printer, Receipt, FileSpreadsheet } from 'lucide-react';
import { IOSFolder } from './ui/IOSFolder';
import { motion, AnimatePresence } from 'motion/react';
import { LoadingScreen } from './ui/LoadingScreen';
import { EmeraldHeaderBackdrop } from './ui/EmeraldHeaderBackdrop';
import { useLanguage } from '../contexts/LanguageContext';
import { toPng } from 'html-to-image';
import { saveCertificate } from '../lib/certificateUtils';
import { getImageDataUrl } from '../lib/utils';
import { logoBase64 } from '../lib/logoBase64';
import { jsPDF } from "jspdf";
import { FONT_EMBED_CSS } from '../lib/fontEmbed';
import { playSuccessSound } from '../lib/sound';
import CeremonyExpenseReportModal from './CeremonyExpenseReportModal';
import { khmerNumberToWords } from '../lib/khmerNumberToWords';
import type { CustomTableColumn } from '../lib/excelImportParser';

const ExcelImportModal = lazy(() => import('./ExcelImportModal'));

const toKhmerNum = (num: number | string) => {
  const khmerNumbers = ['០', '១', '២', '៣', '៤', '៥', '៦', '៧', '៨', '៩'];
  return num.toString().split('').map(digit => khmerNumbers[parseInt(digit)] || digit).join('');
};

const getKhmerDate = () => {
  const d = new Date();
  const day = toKhmerNum(d.getDate().toString().padStart(2, '0'));
  const months = ['មករា', 'កុម្ភៈ', 'មីនា', 'មេសា', 'ឧសភា', 'មិថុនា', 'កក្កដា', 'សីហា', 'កញ្ញា', 'តុលា', 'វិច្ឆិកា', 'ធ្នូ'];
  const month = months[d.getMonth()];
  const year = toKhmerNum(d.getFullYear());
  return `ថ្ងៃទី ${day} ខែ ${month} ឆ្នាំ ${year}`;
};

interface ListCategory {
  id: string;
  name: string;
  description: string;
}

interface NameRecord {
  id: string;
  category_id: string;
  name: string;
  amount: number;
  note: string | null;
  referrer: string | null;
  is_100k_donor?: boolean;
  metadata?: any;
}

interface CategoryCardProps {
  category: ListCategory;
  isAdmin: boolean;
  variant: 'teal' | 'amber' | 'red';
  onClick: (cat: ListCategory) => void;
  onEdit: (cat: ListCategory, e: React.MouseEvent) => void;
}

const CategoryCard = React.memo(function CategoryCard({
  category,
  isAdmin,
  variant,
  onClick,
  onEdit,
}: CategoryCardProps) {
  const isAmber = variant === 'amber';
  const isRed = variant === 'red';

  return (
    <button
      onClick={() => onClick(category)}
      style={{ contentVisibility: 'auto', containIntrinsicSize: '0 140px' }}
      className={`relative flex flex-col items-center justify-between p-2.5 sm:p-4 app-card rounded-[16px] sm:rounded-[20px] ${
        isRed
          ? 'hover:border-[#C23B3B]/40 dark:hover:border-rose-500/50'
          : isAmber 
          ? 'hover:border-[#D99316]/45 dark:hover:border-amber-400/50' 
          : 'hover:border-[#0A7355]/30 dark:hover:border-[#34D399]/40'
      } hover:shadow-md transition-all duration-150 active:scale-[0.95] group text-center overflow-hidden cursor-pointer`}
    >
      {!isAdmin && (
        <div className="absolute inset-0 z-20 bg-slate-950/45 dark:bg-black/60 flex flex-col items-center justify-center pointer-events-none transition-all">
          <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-full bg-black/35 flex items-center justify-center border border-white/35">
            <Lock className="w-4 h-4 sm:w-5 sm:h-5 text-white drop-shadow-md" />
          </div>
        </div>
      )}

      {isAdmin && (
        <div 
          onClick={(e) => onEdit(category, e)}
          className={`absolute top-1.5 right-1.5 sm:top-2.5 sm:right-2.5 p-1 sm:p-1.5 ${
            isRed
              ? 'text-slate-400 hover:text-[#C23B3B] dark:text-slate-500 dark:hover:text-rose-400'
              : isAmber 
              ? 'text-slate-400 hover:text-[#D99316] dark:text-slate-500 dark:hover:text-amber-400' 
              : 'text-slate-400 hover:text-[#0A7355] dark:text-slate-500 dark:hover:text-[#34D399]'
          } rounded-full transition-colors z-10`}
          title="កែប្រែ ឬលុប"
        >
          <Pencil className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
        </div>
      )}

      <div className="pt-2 pb-1 sm:pt-3 sm:pb-2 flex items-center justify-center">
        <IOSFolder 
          className="w-12 h-10 sm:w-20 sm:h-16 transition-transform duration-300 group-hover:scale-105" 
          variant={variant} 
        />
      </div>

      <div className="w-full mt-1.5 sm:mt-2 flex flex-col items-center min-w-0">
        <h4 className={`w-full font-normal ${
          isRed
            ? 'text-[#7E2121] dark:text-rose-300 group-hover:text-[#982B2B] dark:group-hover:text-rose-200'
            : isAmber
            ? 'text-[#7A5E12] dark:text-[#E2BD42] group-hover:text-[#9A7B1C] dark:group-hover:text-[#F0D56E]'
            : 'text-[#12323A] dark:text-slate-100 group-hover:text-[#163F48] dark:group-hover:text-[#E2BD42]'
        } text-center text-[11.5px] sm:text-sm leading-snug font-battambang truncate whitespace-nowrap transition-colors`} title={category.name}>
          {category.name}
        </h4>
      </div>
    </button>
  );
});

export default function NameLists({ userRole, onManageNameLists }: { userRole?: 'admin' | 'user' | null, onManageNameLists?: () => void }) {
  const { t, language } = useLanguage();
  const [categories, setCategories] = useState<ListCategory[]>(() => {
    try {
      const cached = localStorage.getItem('cached_name_list_categories');
      return cached ? JSON.parse(cached) : [];
    } catch {
      return [];
    }
  });
  const [selectedCategory, setSelectedCategory] = useState<ListCategory | null>(null);
  const [records, setRecords] = useState<NameRecord[]>([]);
  const [isLoading, setIsLoading] = useState(() => {
    try {
      const cached = localStorage.getItem('cached_name_list_categories');
      return !(cached && JSON.parse(cached).length > 0);
    } catch {
      return true;
    }
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [showSearchInput, setShowSearchInput] = useState(false);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [showLockedModal, setShowLockedModal] = useState(false);

  useEffect(() => {
    if (userRole !== 'admin' && selectedCategory) {
      setSelectedCategory(null);
    }
  }, [userRole]);

  const handleCategoryClick = useCallback((cat: ListCategory) => {
    if (userRole !== 'admin') {
      setShowLockedModal(true);
      return;
    }
    setSelectedCategory(cat);
  }, [userRole]);

  const [isCatModalOpen, setIsCatModalOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<ListCategory | null>(null);
  const [catName, setCatName] = useState('');
  const [catDesc, setCatDesc] = useState('');
  const [isSavingCat, setIsSavingCat] = useState(false);
  const [confirmingRecordDeleteId, setConfirmingRecordDeleteId] = useState<string | null>(null);
  const [confirmingCatDeleteId, setConfirmingCatDeleteId] = useState<string | null>(null);
  const [catErrorMessage, setCatErrorMessage] = useState('');

  const [isRecordModalOpen, setIsRecordModalOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<NameRecord | null>(null);
  const [certificateRecord, setCertificateRecord] = useState<NameRecord | null>(null);
  const [downloadingType, setDownloadingType] = useState<string | null>(null);
  const [showSuccessPopup, setShowSuccessPopup] = useState(false);
  const certificateRef = useRef<HTMLDivElement>(null);
  const printRef = useRef<HTMLDivElement>(null);
  const [showExpenseReportModal, setShowExpenseReportModal] = useState(false);
  const [showExcelImport, setShowExcelImport] = useState(false);
  
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [referrer, setReferrer] = useState('');
  const [traiLiang, setTraiLiang] = useState('');
  const [others, setOthers] = useState('');
  const [customCells, setCustomCells] = useState<Record<string, string>>({});
  const [notifyPublic, setNotifyPublic] = useState(false);
  const [is100kDonor, setIs100kDonor] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const [logoDataUrl, setLogoDataUrl] = useState<string>(logoBase64 || '/logo.png');
  const [signDataUrl, setSignDataUrl] = useState<string>('/Sign.png');

  const selectedCatRef = useRef<ListCategory | null>(null);
  selectedCatRef.current = selectedCategory;

  useEffect(() => {
    fetchCategories();
    getImageDataUrl('/logo.png').then(setLogoDataUrl);
    getImageDataUrl('/Sign.png').then(setSignDataUrl);

    const onDataRefreshed = () => {
      fetchCategories();
      if (selectedCatRef.current) {
        fetchRecords(selectedCatRef.current.id);
      }
    };

    window.addEventListener('wsd-data-refreshed', onDataRefreshed);
    return () => {
      window.removeEventListener('wsd-data-refreshed', onDataRefreshed);
    };
  }, []);

  useEffect(() => {
    if (selectedCategory) {
      setSearchQuery('');
      setShowSearchInput(false);
      fetchRecords(selectedCategory.id);
    }
  }, [selectedCategory]);

  const openAddCatModal = () => {
    setEditingCategory(null);
    setCatName('');
    setCatDesc('');
    setIsCatModalOpen(true);
  };

  const openEditCatModal = useCallback((cat: ListCategory, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingCategory(cat);
    setCatName(cat.name);
    setCatDesc(cat.description || '');
    setConfirmingCatDeleteId(null);
    setCatErrorMessage('');
    setIsCatModalOpen(true);
  }, []);

  const handleDeleteCategory = async () => {
    if (!editingCategory) return;
    if (confirmingCatDeleteId !== editingCategory.id) {
      setConfirmingCatDeleteId(editingCategory.id);
      return;
    }
    
    setIsSavingCat(true);
    setCatErrorMessage('');
    try {
      await api.deleteNameListCategory(editingCategory.id);
      if (selectedCategory?.id === editingCategory.id) {
        setSelectedCategory(null);
      }
      setIsCatModalOpen(false);
      setConfirmingCatDeleteId(null);
      fetchCategories();
    } catch (err: any) {
      console.error('Error deleting category:', err);
      setCatErrorMessage(err.message || 'Error deleting category');
    } finally {
      setIsSavingCat(false);
    }
  };

  const saveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!catName) return;
    setIsSavingCat(true);
    try {
      if (editingCategory) {
        const data = await api.updateNameListCategory(editingCategory.id, { name: catName, description: catDesc });
        if (data && selectedCategory?.id === editingCategory.id) {
          setSelectedCategory(data);
        }
      } else {
        await api.createNameListCategory({ name: catName, description: catDesc });
      }
      setIsCatModalOpen(false);
      fetchCategories();
    } catch (err) {
      console.error('Error saving category:', err);
    } finally {
      setIsSavingCat(false);
    }
  };

  const fetchCategories = async () => {
    try {
      const data = await api.getNameListCategories();
        
      
      
      if (Array.isArray(data)) {
        setCategories(data);
      }
    } catch (e) {
      console.error('Error fetching categories:', e);
    } finally {
      setIsLoading(false);
    }
  };

  const fetchRecords = async (categoryId: string) => {
    try {
      const data = await api.getNameListRecords(categoryId);
        
      
      setRecords(data || []);
    } catch (e) {
      console.error('Error fetching records:', e);
    }
  };

  const formatCurrency = (amount: number) => {
    return new Intl.NumberFormat('km-KH').format(amount) + '៛';
  };

  const openAddModal = () => {
    setEditingRecord(null);
    setName('');
    setAmount('');
    setNote('');
    setReferrer('');
    setTraiLiang('');
    setOthers('');
    setCustomCells({});
    setNotifyPublic(false);
    setIs100kDonor(false);
    setIsRecordModalOpen(true);
  };

  const toggleHighLevel = async (record: NameRecord) => {
    try {
      const newValue = !record.is_100k_donor;
      await api.updateNameListRecord(record.id, { is_100k_donor: newValue });
      setRecords(records.map(r => r.id === record.id ? { ...r, is_100k_donor: newValue } : r));
    } catch (err) {
      console.error('Error toggling high level:', err);
    }
  };

  const openEditModal = (record: NameRecord) => {
    setEditingRecord(record);
    setName(record.name);
    setAmount(record.amount.toString());
    setNote(record.note || '');
    setReferrer(record.referrer || '');
    setTraiLiang(record.metadata?.trai_liang || '');
    setOthers(record.metadata?.others || '');
    const initialCells: Record<string, string> = {};
    if (record.metadata?._cells && typeof record.metadata._cells === 'object') {
      for (const [k, v] of Object.entries(record.metadata._cells)) {
        initialCells[k] = v !== null && v !== undefined ? String(v) : '';
      }
    }
    setCustomCells(initialCells);
    setNotifyPublic(false);
    setIs100kDonor(record.is_100k_donor || false);
    setIsRecordModalOpen(true);
  };

  const handleSaveRecord = async () => {
    const isKathinaList = selectedCategory?.name?.includes('កឋិន');
    const activeDynamicSchema: CustomTableColumn[] | null =
      records.find((r) => Array.isArray(r.metadata?._table_schema) && r.metadata._table_schema.length > 0)
        ?.metadata?._table_schema || null;

    let resolvedName = name.split('\n').map(l => l.trim()).filter(Boolean).join('\n');
    let resolvedAmount = parseFloat(amount) || 0;
    let resolvedNote = note.trim() || null;
    let resolvedReferrer = referrer.trim() || null;
    let metadataPayload: Record<string, any> = {
      trai_liang: traiLiang.trim() || null,
      others: others.trim() || null,
    };

    if (activeDynamicSchema && activeDynamicSchema.length > 0) {
      const nextCells: Record<string, string | number> = {};
      for (const col of activeDynamicSchema) {
        const rawVal = (customCells[col.key] ?? '').trim();
        if (col.type === 'currency' || col.role === 'amount' || col.role === 'income' || col.role === 'expense') {
          const cleanedNum = Number(rawVal.replace(/[,៛\s$]/g, ''));
          if (rawVal && Number.isFinite(cleanedNum) && col.currencyUnit !== 'USD') {
            nextCells[col.key] = cleanedNum;
          } else {
            nextCells[col.key] = rawVal;
          }
          if ((col.role === 'amount' || col.role === 'income' || col.role === 'expense') && Number.isFinite(cleanedNum) && cleanedNum >= 0) {
            resolvedAmount = cleanedNum;
          }
        } else {
          nextCells[col.key] = rawVal;
        }
        if (col.role === 'name' && rawVal) resolvedName = rawVal;
        if (col.role === 'note') resolvedNote = rawVal || null;
        if (col.role === 'referrer') resolvedReferrer = rawVal || null;
      }
      if (!resolvedName) {
        const firstFilled = activeDynamicSchema
          .map((col) => String(nextCells[col.key] ?? '').trim())
          .find(Boolean);
        if (firstFilled) resolvedName = firstFilled;
      }
      metadataPayload = {
        ...metadataPayload,
        _table_schema: activeDynamicSchema,
        _cells: nextCells,
      };
    }

    if (!resolvedName || (!isKathinaList && !activeDynamicSchema && !amount.trim()) || !selectedCategory) return;
    
    setIsSaving(true);
    try {
      const recordData = {
        category_id: selectedCategory.id,
        name: resolvedName,
        amount: resolvedAmount,
        note: resolvedNote,
        referrer: resolvedReferrer,
        is_100k_donor: is100kDonor,
        metadata: metadataPayload,
        ...(notifyPublic && !editingRecord ? { notify_public: true, category_name: selectedCategory.name } : {})
      };

      if (editingRecord) {
        await api.updateNameListRecord(editingRecord.id, recordData);
        
      } else {
        await api.createNameListRecord(recordData);
        
      }

      await fetchRecords(selectedCategory.id);
      setIsRecordModalOpen(false);

      setShowSuccessPopup(true);
      playSuccessSound();
      setTimeout(() => setShowSuccessPopup(false), 3000);
    } catch (error) {
      console.error('Error saving record:', error);
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteRecord = async (id: string) => {
    if (confirmingRecordDeleteId !== id) {
      setConfirmingRecordDeleteId(id);
      return;
    }
    
    try {
      setConfirmingRecordDeleteId(null);
      setRecords(prev => prev.filter(r => r.id !== id));
      await api.deleteNameListRecord(id);
      playSuccessSound();
      if (selectedCategory) fetchRecords(selectedCategory.id);
    } catch (error) {
      console.error('Error deleting record:', error);
      alert(t('list_alert_del_error'));
      if (selectedCategory) fetchRecords(selectedCategory.id);
    }
  };

  const handleDownloadCertificate = async () => {
    if (!certificateRef.current || !certificateRecord) return;
    setDownloadingType('image');
    try {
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
      
      await toPng(certificateRef.current, { backgroundColor: '#ffffff', width: 794, height: 559, pixelRatio: 3, fontEmbedCSS: FONT_EMBED_CSS, style: { transform: 'scale(1)', transformOrigin: 'top left', margin: '0' } }).catch(() => {});
      await toPng(certificateRef.current, { backgroundColor: '#ffffff', width: 794, height: 559, pixelRatio: 3, fontEmbedCSS: FONT_EMBED_CSS, style: { transform: 'scale(1)', transformOrigin: 'top left', margin: '0' } }).catch(() => {});
      const dataUrl = await toPng(certificateRef.current, { 
        backgroundColor: '#ffffff',
        width: 794,
        height: 559,
        pixelRatio: 3,
        fontEmbedCSS: FONT_EMBED_CSS,
        style: {
          transform: "scale(1)",
          transformOrigin: "top left",
          margin: '0',
          
        }
      });
      
      try {
        const blob = await (await fetch(dataUrl)).blob();
        
        await saveCertificate({
          title: certificateRecord.name,
          type: 'image/png',
          blob: blob
        });
        setShowSuccessPopup(true);
        playSuccessSound();
        setTimeout(() => setShowSuccessPopup(false), 3000);
      } catch (e) {
        const link = document.createElement('a');
        link.download = `${certificateRecord.name}.png`;
        link.href = dataUrl;
        link.click();
        setShowSuccessPopup(true);
        playSuccessSound();
        setTimeout(() => setShowSuccessPopup(false), 3000);
      }
    } catch (err) {
      console.error('Error downloading certificate', err);
    } finally {
      setDownloadingType(null);
    }
  };

  
  const handleShareCertificate = async () => {
    if (!certificateRef.current || !certificateRecord) return;
    setDownloadingType('share');
    try {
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
      
      await toPng(certificateRef.current, { backgroundColor: '#ffffff', width: 794, height: 559, pixelRatio: 3, fontEmbedCSS: FONT_EMBED_CSS, style: { transform: 'scale(1)', transformOrigin: 'top left', margin: '0' } }).catch(() => {});
      await toPng(certificateRef.current, { backgroundColor: '#ffffff', width: 794, height: 559, pixelRatio: 3, fontEmbedCSS: FONT_EMBED_CSS, style: { transform: 'scale(1)', transformOrigin: 'top left', margin: '0' } }).catch(() => {});
      const dataUrl = await toPng(certificateRef.current, { 
        backgroundColor: '#ffffff',
        width: 794,
        height: 559,
        pixelRatio: 3,
        fontEmbedCSS: FONT_EMBED_CSS,
        style: {
          transform: "scale(1)",
          transformOrigin: "top left",
          margin: '0',
        }
      });
      
      const blob = await (await fetch(dataUrl)).blob();
      const fileObj = new File([blob], `អនុមោទនាប័ត្រ_${certificateRecord.name}.png`, { type: 'image/png' });
      
      if (navigator.share && navigator.canShare && navigator.canShare({ files: [fileObj] })) {
        try {
          await navigator.share({
            title: 'អនុមោទនាប័ត្រ',
            files: [fileObj]
          });
        } catch (shareErr: any) {
          console.warn('Share failed, falling back to download:', shareErr);
          if (shareErr.name !== 'AbortError') {
             const link = document.createElement('a');
             link.download = `អនុមោទនាប័ត្រ_${certificateRecord.name}.png`;
             link.href = dataUrl;
             link.click();
          }
        }
      } else {
        const link = document.createElement('a');
        link.download = `អនុមោទនាប័ត្រ_${certificateRecord.name}.png`;
        link.href = dataUrl;
        link.click();
      }
    } catch (err) {
      console.error('Error sharing certificate', err);
    } finally {
      setDownloadingType(null);
    }
  };

  const handleDownloadPDF = async () => {
    if (!certificateRef.current || !certificateRecord) return;
    setDownloadingType('pdf');
    try {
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
      
      await toPng(certificateRef.current, { backgroundColor: '#ffffff', width: 794, height: 559, pixelRatio: 3, fontEmbedCSS: FONT_EMBED_CSS, style: { transform: 'scale(1)', transformOrigin: 'top left', margin: '0' } }).catch(() => {});
      await toPng(certificateRef.current, { backgroundColor: '#ffffff', width: 794, height: 559, pixelRatio: 3, fontEmbedCSS: FONT_EMBED_CSS, style: { transform: 'scale(1)', transformOrigin: 'top left', margin: '0' } }).catch(() => {});
      const dataUrl = await toPng(certificateRef.current, { 
        backgroundColor: '#ffffff',
        width: 794,
        height: 559,
        pixelRatio: 3,
        fontEmbedCSS: FONT_EMBED_CSS,
        style: {
          transform: "scale(1)",
          transformOrigin: "top left",
          margin: '0',
        }
      });
      
      const pdf = new jsPDF({
        orientation: 'landscape',
        unit: 'px',
        format: [794, 559]
      });
      pdf.addImage(dataUrl, 'PNG', 0, 0, 794, 559);
      pdf.save(`អនុមោទនាប័ត្រ_${certificateRecord.name}.pdf`);
      
      setShowSuccessPopup(true);
      playSuccessSound();
      setTimeout(() => setShowSuccessPopup(false), 3000);
    } catch (err) {
      console.error('Error generating PDF', err);
    } finally {
      setDownloadingType(null);
    }
  };

  
  const handlePrintDownload = async () => {
    if (!printRef.current) return;
    setDownloadingType('print');
    try {
      const dataUrl = await toPng(printRef.current, {
        quality: 1,
        pixelRatio: 2,
        fontEmbedCSS: FONT_EMBED_CSS,
        style: { opacity: '1', transform: 'none' },
        cacheBust: true,
        backgroundColor: '#ffffff'
      });
      try {
        const blob = await (await fetch(dataUrl)).blob();
        await saveCertificate({
          title: selectedCategory?.name || 'បញ្ជីឈ្មោះ',
          type: 'image/png',
          blob: blob
        });
        setShowSuccessPopup(true);
        playSuccessSound();
        setTimeout(() => setShowSuccessPopup(false), 3000);
      } catch (e) {
        const link = document.createElement('a');
        link.download = `${selectedCategory?.name || 'បញ្ជីឈ្មោះ'}.png`;
        link.href = dataUrl;
        link.click();
        setShowSuccessPopup(true);
        playSuccessSound();
        setTimeout(() => setShowSuccessPopup(false), 3000);
      }
    } catch (err) {
      console.error('Failed to generate image', err);
      alert('មានបញ្ហាក្នុងការទាញយក');
    } finally {
      setDownloadingType(null);
    }
  };

  const filteredRecords = records;

  const totalAmount = records.reduce((sum, record) => sum + record.amount, 0);
  const closedLists = ['បញ្ជីឈ្មោះបុណ្យផ្កា', 'ទិញកណ្ដឹងដាក់ដំបូលព្រះវិហារ', 'ទិញកម្រាលព្រំ (វគ្គ១)'];
  const isListClosed = closedLists.includes(selectedCategory?.name || '');
  const isKathina = selectedCategory?.name?.includes('កឋិន');
  const isExpenseList = selectedCategory?.name?.includes('ចំណាយ') || selectedCategory?.name === 'បញ្ជីថវិការចំណាយក្នុងកម្មវិធីបុណ្យ';
  const dynamicSchema: CustomTableColumn[] | null =
    records.find((r) => Array.isArray(r.metadata?._table_schema) && r.metadata._table_schema.length > 0)
      ?.metadata?._table_schema || null;
  const hasAnyNote = filteredRecords.some(r => r.note || r.metadata?.trai_liang || r.metadata?.others);

  const getCategoryIcon = (name: string) => {
    const isExp = name?.includes('ចំណាយ') || name === 'បញ្ជីថវិការចំណាយក្នុងកម្មវិធីបុណ្យ';
    const isKath = name?.includes('កឋិន');
    return (
      <IOSFolder className="w-8 h-7 transition-transform group-hover:scale-105" variant={isExp ? 'red' : isKath ? 'amber' : 'blue'} />
    );
  };

  const getCategoryStatus = (name: string | undefined) => {
    if (!name) return null;
    let statusText = '';
    let statusClass = '';
    if (name === 'ឈ្មោះអ្នកទិញកម្រាលព្រំ វគ្គ២' || name === 'លុយជាងដក' || name === 'បញ្ជីឈ្មោះកសាងព្រះវិហារ' || name === 'បញ្ជីឈ្មោះកសាងដំបូលព្រះវិហារ') {
      statusText = 'កំពុងបើក';
      statusClass = 'text-emerald-600 dark:text-emerald-400';
    } else if (name === 'ឈ្មោះអ្នកទិញកម្រាលព្រំ វគ្គ១' || name === 'ឈ្មោះអ្នកទិញកណ្ដឹងដាក់ព្រះវិហារ' || name === 'បញ្ជីឈ្មោះបុណ្យផ្កា') {
      statusText = 'បានបិទ';
      statusClass = 'text-gray-500 dark:text-slate-400';
    }
    
    if (statusText) {
      return (
        <span className={`text-xs font-medium shrink-0 whitespace-nowrap ${statusClass}`}>
          {statusText}
        </span>
      );
    }
    return null;
  };

  if (!selectedCategory || userRole !== 'admin') {
    const roofCat = categories.find((c: any) => c.name === 'បញ្ជីឈ្មោះកសាងដំបូលព្រះវិហារ');
    const expenseCats = categories.filter((c: any) => c.name.includes('ចំណាយ') || c.name === 'បញ្ជីថវិការចំណាយក្នុងកម្មវិធីបុណ្យ');
    const kathinaCats = categories.filter((c: any) => c.name.includes('កឋិន'));
    const otherGeneralCats = categories.filter((c: any) => c.name !== 'បញ្ជីឈ្មោះកសាងដំបូលព្រះវិហារ' && !c.name.includes('កឋិន') && !c.name.includes('ចំណាយ') && c.name !== 'បញ្ជីថវិការចំណាយក្នុងកម្មវិធីបុណ្យ');
    const generalCats = [...kathinaCats, ...otherGeneralCats];

    return (
      <>
      <div className="flex flex-col transition-colors duration-200 pb-6 md:pb-4 font-battambang">
        <div className="relative -mx-3.5 -mt-4 px-3.5 pt-2 pb-4 mb-4 md:mx-0 md:mt-0 md:px-0.5 md:pt-0 md:pb-0 md:mb-5">
          <EmeraldHeaderBackdrop heightClassName="h-[calc(100%+18rem)]" roundedClassName="rounded-b-[26px]" />
          <div className="relative z-10 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="hidden md:block text-xl font-title text-[#0F1F1B] dark:text-white leading-tight truncate">{t('lists_main_title')}</h2>
              <p className="text-xs sm:text-[13px] font-medium md:font-normal text-emerald-50/95 md:text-slate-500 md:dark:text-slate-400 md:mt-0.5">សរុប {categories.length} បញ្ជី</p>
            </div>
            {userRole === 'admin' && (
              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={() => setShowExcelImport(true)}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3 py-2 text-xs sm:text-sm font-medium text-white bg-white/15 backdrop-blur-md border border-white/25 hover:bg-white/25 md:text-[#0A7355] md:dark:text-[#34D399] md:bg-white md:dark:bg-[#111F1B] md:backdrop-blur-none md:border-emerald-950/[0.1] md:dark:border-emerald-400/20 md:hover:border-[#0A7355]/50 md:dark:hover:border-[#34D399]/50 rounded-xl transition-all active:scale-95 shadow-xs focus:outline-none cursor-pointer whitespace-nowrap"
                  title={language === 'en' ? 'Import from Excel (.xlsb / .xlsx / .xls / .csv)' : 'នាំចូលទិន្នន័យពី Excel (.xlsb / .xlsx / .xls)'}
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  <span className="hidden sm:inline">{language === 'en' ? 'Import Excel' : 'នាំចូល Excel'}</span>
                </button>
                <button 
                  onClick={openAddCatModal}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3.5 py-2 bg-white/20 backdrop-blur-md hover:bg-white/30 border border-white/25 md:bg-[#0A7355] md:hover:bg-[#065F46] md:border-transparent md:backdrop-blur-none text-white text-xs sm:text-sm font-medium rounded-xl transition-all active:scale-95 shadow-xs focus:outline-none cursor-pointer whitespace-nowrap shrink-0"
                  title={t('lists_add_new_folder')}
                >
                  <Plus className="w-4 h-4" />
                  <span>{language === 'en' ? 'New Folder' : 'បន្ថែមថ្មី'}</span>
                </button>
              </div>
            )}
          </div>
        </div>
        <div className="w-full">
          {roofCat && (
            <div className="mb-5">
              <h3 className="text-[13px] sm:text-sm font-medium text-slate-500 dark:text-slate-400 mb-2.5 px-0.5 font-battambang">
                {t('lists_category_roof')}
              </h3>
              <button 
                onClick={() => handleCategoryClick(roofCat)}
                className="w-full text-left bg-gradient-to-r from-[#066349] via-[#0A7D5C] to-[#109870] hover:brightness-105 rounded-[20px] p-4 sm:p-5 shadow-[0_8px_24px_rgba(6,95,70,0.2)] relative overflow-hidden transition-all active:scale-[0.985] cursor-pointer"
              >
                {userRole !== 'admin' && (
                  <div className="absolute inset-0 z-30 bg-[#0B171B]/50 dark:bg-black/60 flex items-center justify-center pointer-events-none transition-all">
                    <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-full bg-black/35 flex items-center justify-center border border-white/35">
                      <Lock className="w-6 h-6 text-white drop-shadow-md" />
                    </div>
                  </div>
                )}

                {userRole === 'admin' && (
                  <div 
                    onClick={(e) => openEditCatModal(roofCat, e)}
                    className="absolute top-3 right-3 z-20 p-2 text-white/70 hover:text-[#E2BD42] rounded-full transition-colors"
                  >
                    <Pencil className="w-4 h-4" />
                  </div>
                )}
                <div className="relative z-10 flex items-center gap-3.5 sm:gap-4">
                  <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-xl flex items-center justify-center shrink-0 border border-[#E2BD42]/40">
                    <Landmark className="w-6 h-6 sm:w-7 sm:h-7 text-[#E2BD42]" />
                  </div>
                  <div className="min-w-0 pr-6">
                    <h4 className="text-base sm:text-xl font-normal text-white mb-0.5 font-battambang truncate">{roofCat.name}</h4>
                    <p className="text-teal-50/85 text-xs sm:text-sm font-battambang truncate">{roofCat.description || 'បញ្ជីកសាងដំបូលព្រះវិហារ'}</p>
                  </div>
                </div>
              </button>
            </div>
          )}

          {expenseCats.length > 0 && (
            <div className="mb-6">
              <h3 className="text-[13px] sm:text-sm font-medium text-[#4A6369] dark:text-slate-400 mb-3 font-battambang">
                ថវិការចំណាយក្នុងកម្មវិធីបុណ្យ
              </h3>
              <div className="grid grid-cols-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5 sm:gap-4">
                {expenseCats.map(cat => (
                  <CategoryCard
                    key={cat.id}
                    category={cat}
                    isAdmin={userRole === 'admin'}
                    variant="red"
                    onClick={handleCategoryClick}
                    onEdit={openEditCatModal}
                  />
                ))}
              </div>
            </div>
          )}

          <div>
             <h3 className="text-[13px] sm:text-sm font-medium text-[#4A6369] dark:text-slate-400 mb-3 font-battambang">
               {t('lists_category_general')}
             </h3>
             <div className="grid grid-cols-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5 sm:gap-4">
               {generalCats.map(cat => (
                 <CategoryCard
                   key={cat.id}
                   category={cat}
                   isAdmin={userRole === 'admin'}
                   variant={cat.name.includes('កឋិន') ? 'amber' : 'teal'}
                   onClick={handleCategoryClick}
                   onEdit={openEditCatModal}
                 />
               ))}
               {generalCats.length === 0 && (
                 <div className="col-span-full py-8 text-center text-[#7A8F94] dark:text-slate-500 text-sm">
                   {t('lists_no_lists')}
                 </div>
               )}
             </div>
          </div>
        </div>
      </div>

      <>
        {isCatModalOpen && (
          <div>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => {
                setIsCatModalOpen(false);
                setConfirmingCatDeleteId(null);
              }}
              className="fixed inset-0 bg-[#031F18]/55 dark:bg-black/65 backdrop-blur-md z-50"
            />
            <div className="fixed inset-0 flex items-center justify-center p-4 z-50 pointer-events-none">
              <motion.div
                initial={{ opacity: 0, scale: 0.95, y: 10 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95, y: 10 }}
                className="bg-white dark:bg-[#10252C] w-full max-w-md sm:max-w-lg md:max-w-xl rounded-2xl sm:rounded-3xl shadow-2xl overflow-hidden pointer-events-auto border border-[#EAE6DC] dark:border-teal-900/40"
              >
                <div className="flex items-center justify-between p-5 md:p-6 border-b border-[#EAE6DC] dark:border-teal-900/40">
                  <h3 className="text-lg font-battambang font-medium text-[#12323A] dark:text-white">
                    {editingCategory ? 'កែប្រែបញ្ជី' : 'បន្ថែមបញ្ជីថ្មី'}
                  </h3>
                  <button
                    onClick={() => {
                      setIsCatModalOpen(false);
                      setConfirmingCatDeleteId(null);
                    }}
                    className="p-2 text-[#7A8F94] hover:text-[#12323A] dark:hover:text-white rounded-full transition-colors cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
                <form onSubmit={saveCategory} className="p-5 md:p-6 space-y-4">
                  <div>
                    <label className="block text-sm font-medium font-battambang text-[#3B555C] dark:text-slate-300 mb-1.5">
                      ឈ្មោះបញ្ជី <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={catName}
                      onChange={(e) => setCatName(e.target.value)}
                      className="w-full bg-[#F8F6F0] dark:bg-[#0B171B]/60 border border-[#EAE6DC] dark:border-teal-900/50 text-[#12323A] dark:text-white rounded-xl px-4 py-3 focus:outline-none focus:ring-2 focus:ring-[#163F48]/20 focus:border-[#163F48] transition-all text-sm font-battambang"
                      placeholder="បញ្ចូលឈ្មោះបញ្ជី"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium font-battambang text-[#3B555C] dark:text-slate-300 mb-1.5">
                      ការពិពណ៌នា
                    </label>
                    <textarea
                      value={catDesc}
                      onChange={(e) => setCatDesc(e.target.value)}
                      className="w-full bg-[#F8F6F0] dark:bg-[#0B171B]/60 border border-[#EAE6DC] dark:border-teal-900/50 text-[#12323A] dark:text-white rounded-xl px-4 py-3 focus:outline-none focus:ring-2 focus:ring-[#163F48]/20 focus:border-[#163F48] transition-all text-sm h-28 resize-none font-battambang"
                      placeholder="បញ្ចូលការពិពណ៌នាបញ្ជី"
                    />
                  </div>
                  {catErrorMessage && (
                    <div className="text-rose-600 dark:text-rose-400 text-sm font-battambang">
                      {catErrorMessage}
                    </div>
                  )}
                  <div className="pt-2 flex gap-3">
                    {editingCategory && (
                      <button
                        type="button"
                        disabled={isSavingCat}
                        onClick={handleDeleteCategory}
                        className={`flex items-center justify-center py-3 px-4 rounded-xl text-sm sm:text-[15px] font-battambang transition-colors disabled:opacity-70 cursor-pointer ${
                          confirmingCatDeleteId === editingCategory.id 
                            ? 'bg-[#982B2B] text-white hover:bg-[#7E2121] flex-1' 
                            : 'border border-[#E8D2D2] dark:border-rose-900/50 text-[#982B2B] dark:text-rose-400 hover:border-[#982B2B]'
                        }`}
                      >
                        {confirmingCatDeleteId === editingCategory.id ? 'បញ្ជាក់ការលុប?' : <Trash2 className="w-5 h-5" />}
                      </button>
                    )}
                    <button
                      type="submit"
                      disabled={isSavingCat}
                      className="flex-1 flex items-center justify-center bg-[#163F48] hover:bg-[#12323A] text-white py-3 px-4 rounded-xl text-sm sm:text-[15px] font-battambang transition-colors disabled:opacity-70 cursor-pointer"
                    >
                      {isSavingCat ? (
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
            className="fixed inset-0 bg-[#031F18]/55 dark:bg-black/65 backdrop-blur-md z-[100]"
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 16 }}
            className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[90%] max-w-sm z-[101] bg-white dark:bg-[#10252C] rounded-2xl shadow-2xl p-6 border border-[#EAE6DC] dark:border-teal-900/40"
          >
            <div className="flex flex-col items-center text-center font-battambang">
              <div className="flex items-center justify-center mb-3 text-gray-700 dark:text-slate-300">
                <Lock className="w-9 h-9" strokeWidth={1.75} />
              </div>
              <h3 className="text-base font-semibold text-gray-900 dark:text-white mb-1.5">
                {language === 'en' ? 'Admin Only' : 'សម្រាប់តែអ្នកគ្រប់គ្រង'}
              </h3>
              <p className="text-xs sm:text-sm text-gray-500 dark:text-slate-400 mb-5 leading-relaxed">
                {language === 'en'
                  ? 'Only administrators can view this list.'
                  : 'សិទ្ធិបើកមើលបញ្ជីនេះសម្រាប់តែអ្នកគ្រប់គ្រងប៉ុណ្ណោះ។'}
              </p>
              <button
                onClick={() => setShowLockedModal(false)}
                className="w-full py-2.5 px-4 rounded-xl text-sm font-medium text-gray-800 dark:text-slate-200 hover:bg-gray-50 dark:hover:bg-slate-800 border border-gray-200 dark:border-slate-700 transition-colors cursor-pointer"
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
            defaultTarget="category"
            onImportSuccess={fetchCategories}
          />
        </Suspense>
      )}
      </>

    );
  }

  return (
    <div className="flex flex-col md:bg-transparent bg-[#F8F6F0] dark:bg-[#0B171B] transition-colors duration-200 pb-6 md:pb-4 font-battambang relative overflow-x-hidden w-full">
      <div className="bg-white dark:bg-[#10252C] md:rounded-2xl md:border md:border-[#EAE6DC] dark:md:border-teal-900/40 px-4 sm:px-6 py-4 sm:py-5 shadow-none dark:shadow-none border-b border-[#EAE6DC] dark:border-teal-900/40 z-10 sticky top-0 md:static md:mb-5">
        <div className="w-full flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <button 
              onClick={() => setSelectedCategory(null)} 
              className="p-2 -ml-2 text-[#5C7378] hover:text-[#163F48] dark:text-slate-300 dark:hover:text-[#E2BD42] rounded-full transition-colors cursor-pointer"
            >
              <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
              </svg>
            </button>
            <h2 className="text-xl text-[#12323A] dark:text-white flex-1 leading-normal font-battambang">
              {selectedCategory?.name}
            </h2>
            
            <div className="flex items-center gap-2">
              {isExpenseList && (
                <button 
                  onClick={() => setShowExpenseReportModal(true)}
                  className="flex items-center gap-1.5 px-3 py-2 bg-[#982B2B] hover:bg-[#7E2121] text-white rounded-xl text-xs sm:text-sm font-medium font-battambang transition-colors shadow-sm cursor-pointer"
                  title="ចេញរបាយការណ៍ចំណាយ"
                >
                  <Printer className="w-4 h-4" />
                  <span className="hidden sm:inline">ចេញរបាយការណ៍ចំណាយ</span>
                  <span className="sm:hidden">របាយការណ៍</span>
                </button>
              )}
              {userRole === 'admin' && (
                <button 
                  onClick={openAddModal}
                  className={`flex items-center justify-center ${isExpenseList ? 'bg-[#982B2B] hover:bg-[#7E2121]' : 'bg-[#163F48] hover:bg-[#12323A]'} text-white w-10 h-10 rounded-xl shadow-none dark:shadow-none transition-colors focus:outline-none focus:ring-2 focus:ring-[#163F48]/50 flex-shrink-0 cursor-pointer`}
                  title={isExpenseList ? 'កត់ត្រាចំណាយ' : t('list_add_new')}
                >
                  <Plus className="w-5 h-5" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {isLoading ? (
        <div className="flex-1 flex justify-center items-center">
          <LoadingScreen className="h-64 bg-transparent" />
        </div>
      ) : (
        <div className="flex-1 md:overflow-visible overflow-y-auto overflow-x-hidden px-1 sm:px-4 md:px-0 py-2 sm:py-4 md:py-0 w-full space-y-3">
          <div className="flex items-center justify-between mb-3 px-2 sm:px-1 border-b border-gray-200 dark:border-slate-700/60 pb-2.5">
            <div className="text-[13.5px] font-medium text-zinc-600 dark:text-slate-400 font-battambang">
              {selectedCategory?.description ? (
                <>{isExpenseList ? 'ព័ត៌មាន' : t('list_date')}៖ <span className="text-zinc-900 dark:text-white font-medium">{selectedCategory.description}</span></>
              ) : (
                <span>{isExpenseList ? 'ចំនួនមុខចំណាយសរុប' : t('list_total_records')}៖ <span className="text-zinc-900 dark:text-white font-medium">{filteredRecords.length} មុខ</span></span>
              )}
            </div>
            {(selectedCategory?.name === 'លុយចងដៃខ្ចី' || selectedCategory?.name === 'បញ្ជីឈ្មោះបុណ្យផ្កា' || selectedCategory?.name === 'ទិញកណ្ដឹងដាក់ដំបូលព្រះវិហារ' || selectedCategory?.name === 'ទិញកម្រាលព្រំ (វគ្គ១)' || selectedCategory?.name === 'ទិញកម្រាលព្រំ (វគ្គ២)' || isExpenseList || (Boolean(dynamicSchema) && totalAmount > 0)) && (
              <div className="text-[13.5px] font-medium text-zinc-600 dark:text-slate-400 font-battambang">
                {isExpenseList ? 'សរុបការចំណាយ' : t('list_total_amount')}៖ <span className={`font-medium font-rajdhani ${isExpenseList ? 'text-amber-600 dark:text-amber-400 font-bold' : 'text-zinc-900 dark:text-white font-semibold'}`}>{formatCurrency(totalAmount)}</span>
              </div>
            )}
          </div>

          <>
            {filteredRecords.length === 0 ? (
              <motion.div
                key="empty"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="text-center py-12 text-zinc-400 dark:text-slate-500 text-sm font-battambang"
              >
                {t('list_empty')}
              </motion.div>
            ) : (
              <motion.div
                key="table"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="bg-white dark:bg-[#10252C] border border-[#EAE6DC] dark:border-teal-900/40 rounded-xl overflow-hidden mt-1 shadow-sm"
              >
                {(isKathina || (dynamicSchema && dynamicSchema.length > 3)) && (
                  <div className="sm:hidden px-3 py-1.5 bg-[#F8F6F0] dark:bg-[#0B171B]/60 border-b border-[#EAE6DC] dark:border-teal-900/40 flex items-center justify-between text-[11px] text-[#5C7378] dark:text-slate-400 font-battambang">
                    <span>{dynamicSchema ? 'តារាងទិន្នន័យតាម Sheet (អូសឆ្វេង-ស្ដាំដើម្បីមើលពេញ)' : 'តារាងឈ្មោះកឋិន (អាចអូសឆ្វេង-ស្ដាំដើម្បីមើលពេញលេញ)'}</span>
                    <span className="font-rajdhani font-semibold">← →</span>
                  </div>
                )}
                <div className="overflow-x-auto scrollbar-thin">
                  <table className={`w-full text-left border-collapse ${dynamicSchema ? (dynamicSchema.length > 3 ? 'min-w-[640px]' : 'min-w-[460px]') : isKathina ? 'min-w-[620px] sm:min-w-[720px]' : (isExpenseList ? 'min-w-[580px]' : 'min-w-[460px]')}`}>
                    <thead>
                      <tr className="bg-[#F3EFE6] dark:bg-[#0D2026] border-b border-[#EAE6DC] dark:border-teal-900/40 text-[#12323A] dark:text-slate-200 text-[12px] sm:text-[14px] font-battambang font-medium">
                        <th className="px-2 sm:px-3 py-2.5 sm:py-3 w-10 sm:w-12 text-center whitespace-nowrap border-r border-[#EAE6DC] dark:border-teal-900/40">ល.រ</th>
                        {dynamicSchema ? (
                          dynamicSchema.map((col) => (
                            <th
                              key={col.key}
                              className={`px-3 sm:px-4 py-2.5 sm:py-3 whitespace-nowrap border-r border-[#EAE6DC] dark:border-teal-900/40 ${
                                col.align === 'right'
                                  ? 'text-right'
                                  : col.align === 'center'
                                  ? 'text-center'
                                  : 'text-left'
                              } ${col.role === 'name' ? 'min-w-[180px]' : ''}`}
                            >
                              {col.label}
                            </th>
                          ))
                        ) : (
                          <>
                            <th className={`px-3 sm:px-4 py-2.5 sm:py-3 border-r border-[#EAE6DC] dark:border-teal-900/40 ${isKathina ? 'min-w-[240px] sm:min-w-[300px]' : 'w-full min-w-[180px]'}`}>
                              {isExpenseList ? 'មុខទំនិញ / បរិយាយការចំណាយ' : 'ឈ្មោះសប្បុរសជន'}
                            </th>
                            {isExpenseList && (
                              <>
                                <th className="px-2 sm:px-3 py-2.5 sm:py-3 w-24 sm:min-w-[130px] text-center whitespace-nowrap border-r border-[#EAE6DC] dark:border-teal-900/40">អ្នកចាត់ចែង/អ្នកទិញ</th>
                                <th className="px-2.5 sm:px-4 py-2.5 sm:py-3 w-24 sm:w-32 whitespace-nowrap text-right border-r border-[#EAE6DC] dark:border-teal-900/40">ទឹកប្រាក់</th>
                              </>
                            )}
                            {isKathina && (
                              <>
                                <th className="px-2.5 sm:px-3 py-2.5 sm:py-3 w-24 sm:w-28 text-center whitespace-nowrap border-r border-[#EAE6DC] dark:border-teal-900/40">ត្រៃ/លៀង</th>
                                <th className="px-2.5 sm:px-3 py-2.5 sm:py-3 w-24 sm:w-28 text-right whitespace-nowrap border-r border-[#EAE6DC] dark:border-teal-900/40">ថវិកា</th>
                                <th className="px-2.5 sm:px-3 py-2.5 sm:py-3 w-28 sm:min-w-[140px] text-center whitespace-nowrap border-r border-[#EAE6DC] dark:border-teal-900/40">ផ្សេងៗ</th>
                              </>
                            )}
                            {!isKathina && !isExpenseList && (
                              <th className="px-2 sm:px-4 py-2.5 sm:py-3 w-20 sm:w-28 whitespace-nowrap text-right border-r border-gray-200 dark:border-slate-700">ថវិកា</th>
                            )}
                          </>
                        )}
                        <th className="px-1.5 sm:px-3 py-2.5 sm:py-3 w-20 sm:w-24 text-center whitespace-nowrap">សកម្មភាព</th>
                      </tr>
                    </thead>
                    <tbody className="font-battambang">
                      <>
                        {filteredRecords.map((record, index) => (
                          <motion.tr
                            layout
                            initial={{ opacity: 0, y: 10 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, scale: 0.95 }}
                            transition={{ duration: 0.2 }}
                            key={record.id}
                            className="odd:bg-white even:bg-[#F8F6F0]/70 dark:odd:bg-[#10252C] dark:even:bg-[#0D2026]/70 hover:bg-[#F3EFE6]/70 dark:hover:bg-[#15313A]/60 transition-colors group border-b border-[#EAE6DC] dark:border-teal-900/40"
                          >
                            <td className="px-2 sm:px-3 py-2 sm:py-3 text-center align-middle border-r border-[#EAE6DC] dark:border-teal-900/40">
                              <span className="text-[12px] sm:text-[13px] font-medium text-gray-500 dark:text-slate-400 inline-block font-rajdhani">
                                {index + 1}
                              </span>
                            </td>
                            {dynamicSchema ? (
                              dynamicSchema.map((col) => {
                                const cells = record.metadata?._cells || {};
                                let cellVal: any = cells[col.key];
                                if (cellVal === undefined) {
                                  if (col.role === 'name') cellVal = record.name;
                                  else if (col.role === 'amount' || col.role === 'income' || col.role === 'expense') cellVal = record.amount;
                                  else if (col.role === 'note') cellVal = record.note || '';
                                  else if (col.role === 'referrer') cellVal = record.referrer || '';
                                  else cellVal = '';
                                }
                                const isNumericCell = typeof cellVal === 'number';
                                const displayVal = isNumericCell
                                  ? cellVal > 0
                                    ? col.currencyUnit === 'USD'
                                      ? `$${cellVal.toLocaleString()}`
                                      : `${cellVal.toLocaleString()}៛`
                                    : '-'
                                  : String(cellVal ?? '').trim() || '-';

                                return (
                                  <td
                                    key={col.key}
                                    className={`px-3 sm:px-4 py-2 sm:py-3 align-middle border-r border-[#EAE6DC] dark:border-teal-900/40 ${
                                      col.align === 'right'
                                        ? 'text-right whitespace-nowrap'
                                        : col.align === 'center'
                                        ? 'text-center whitespace-nowrap'
                                        : 'text-left'
                                    }`}
                                  >
                                    <span
                                      className={
                                        col.align === 'right' || col.type === 'currency' || col.type === 'number'
                                          ? 'text-[13px] sm:text-[15px] font-semibold text-[#163F48] dark:text-[#E2BD42] font-rajdhani tabular-nums'
                                          : col.type === 'date'
                                          ? 'text-[12.5px] sm:text-[14px] text-gray-600 dark:text-slate-300 font-rajdhani'
                                          : 'text-[13.5px] sm:text-[15px] text-gray-900 dark:text-white leading-relaxed font-battambang break-words'
                                      }
                                    >
                                      {displayVal}
                                    </span>
                                  </td>
                                );
                              })
                            ) : (
                              <>
                                <td className={`px-3 sm:px-4 py-2 sm:py-3 align-middle border-r border-[#EAE6DC] dark:border-teal-900/40 ${isKathina ? 'min-w-[240px] sm:min-w-[300px]' : ''}`}>
                                  <div className="flex flex-col justify-center">
                                    <span className="font-normal text-[14px] sm:text-[15px] text-gray-900 dark:text-white leading-relaxed font-battambang break-words">
                                      {record.name}
                                    </span>
                                    {record.note && (
                                      <span className="text-[11px] sm:text-[12px] text-gray-500 dark:text-slate-400 mt-1 flex items-center gap-1.5 font-battambang">
                                        <span className="w-1 h-1 rounded-full bg-gray-300 dark:bg-slate-600 shrink-0"></span>
                                        <span className="line-clamp-1">{record.note}</span>
                                      </span>
                                    )}
                                  </div>
                                </td>
                                {isExpenseList && (
                                  <>
                                    <td className="px-2 sm:px-3 py-2 sm:py-3 text-center align-middle border-r border-[#EAE6DC] dark:border-teal-900/40">
                                      <span className="text-[12.5px] sm:text-[14px] text-gray-800 dark:text-slate-200 font-battambang whitespace-nowrap">
                                        {record.referrer || '-'}
                                      </span>
                                    </td>
                                    <td className="px-2.5 sm:px-4 py-2 sm:py-3 align-middle text-right border-r border-[#EAE6DC] dark:border-teal-900/40">
                                      <span className="text-[13px] sm:text-[15px] font-semibold text-red-600 dark:text-red-400 whitespace-nowrap font-rajdhani">
                                        {formatCurrency(record.amount)}
                                      </span>
                                    </td>
                                  </>
                                )}
                                {isKathina && (
                                  <>
                                    <td className="px-2.5 sm:px-3 py-2 sm:py-3 text-center align-middle border-r border-[#EAE6DC] dark:border-teal-900/40 whitespace-nowrap">
                                      <span className="text-[13px] sm:text-[14px] text-gray-800 dark:text-slate-200 font-battambang">
                                        {record.metadata?.trai_liang || '-'}
                                      </span>
                                    </td>
                                    <td className="px-2.5 sm:px-3 py-2 sm:py-3 text-right align-middle border-r border-[#EAE6DC] dark:border-teal-900/40 whitespace-nowrap">
                                      <span className="text-[13px] sm:text-[15px] font-semibold text-[#163F48] dark:text-[#E2BD42] font-rajdhani">
                                        {record.amount > 0 ? `${record.amount.toLocaleString()} ៛` : '-'}
                                      </span>
                                    </td>
                                    <td className="px-2.5 sm:px-3 py-2 sm:py-3 text-center align-middle border-r border-[#EAE6DC] dark:border-teal-900/40">
                                      <span className="text-[13px] sm:text-[14px] text-gray-800 dark:text-slate-200 font-battambang">
                                        {record.metadata?.others || '-'}
                                      </span>
                                    </td>
                                  </>
                                )}
                                {!isKathina && !isExpenseList && (
                                  <td className="px-2 sm:px-4 py-2 sm:py-3 align-middle text-right border-r border-[#EAE6DC] dark:border-teal-900/40">
                                    <span className="text-[13px] sm:text-[15px] font-medium text-[#163F48] dark:text-[#E2BD42] whitespace-nowrap font-rajdhani">
                                      {formatCurrency(record.amount)}
                                    </span>
                                  </td>
                                )}
                              </>
                            )}
                            <td className="px-1.5 sm:px-3 py-2 sm:py-3 align-middle text-center w-20 sm:w-24">
                              <div className="flex items-center justify-center gap-1 sm:gap-1.5">
                                {userRole === 'admin' && selectedCategory?.name !== 'លុយជាងដក' && !isExpenseList && (
                                  <button 
                                    onClick={() => setCertificateRecord(record)}
                                    className="p-1 sm:p-1.5 text-[#163F48] hover:text-[#12323A] dark:text-[#E2BD42] dark:hover:text-[#F2D36B] transition-colors focus:outline-none shrink-0"
                                    title="ប័ណ្ណអនុមោទនា"
                                  >
                                    <Award className="w-4 h-4 sm:w-[18px] sm:h-[18px]" />
                                  </button>
                                )}
                                {userRole === 'admin' && (
                                  <button 
                                    onClick={() => openEditModal(record)}
                                    className="p-1 sm:p-1.5 text-[#163F48] hover:text-[#12323A] dark:text-[#E2BD42] dark:hover:text-[#F2D36B] transition-colors focus:outline-none shrink-0"
                                    title="កែប្រែ"
                                  >
                                    <Edit2 className="w-4 h-4 sm:w-[18px] sm:h-[18px]" />
                                  </button>
                                )}
                                {userRole === 'admin' && (
                                  <button 
                                    onClick={() => handleDeleteRecord(record.id)}
                                    className={`p-1 sm:p-1.5 transition-colors focus:outline-none shrink-0 ${
                                      confirmingRecordDeleteId === record.id
                                        ? 'bg-rose-600 text-white hover:bg-rose-700 text-xs rounded-md px-1.5 py-0.5'
                                        : 'text-rose-500 hover:text-rose-700 dark:text-rose-400 dark:hover:text-rose-300'
                                    }`}
                                    title="លុប"
                                  >
                                    {confirmingRecordDeleteId === record.id ? (
                                      <span className="text-xs font-battambang">លុប?</span>
                                    ) : (
                                      <Trash2 className="w-4 h-4 sm:w-[18px] sm:h-[18px]" />
                                    )}
                                  </button>
                                )}
                              </div>
                            </td>
                          </motion.tr>
                        ))}
                      </>
                    </tbody>
                  </table>
                </div>
              </motion.div>
            )}
          </>

          {isExpenseList && filteredRecords.length > 0 && (
            <div className="bg-white dark:bg-[#10252C] rounded-2xl border border-red-200 dark:border-red-900/50 p-4 sm:p-5 shadow-sm mt-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <Receipt className="w-5 h-5 text-red-600 dark:text-red-400" />
                    <span className="text-sm font-medium text-gray-700 dark:text-slate-300 font-battambang">
                      សរុបការចំណាយក្នុងកម្មវិធីបុណ្យទាំងអស់ ({filteredRecords.length} មុខចំណាយ)
                    </span>
                  </div>
                  <div className="text-2xl sm:text-3xl font-rajdhani font-bold text-red-600 dark:text-red-400 mt-1">
                    {formatCurrency(totalAmount)}
                  </div>
                  <p className="text-xs text-gray-500 dark:text-slate-400 font-battambang mt-1">
                    សមមូលជាអក្សរ៖ {khmerNumberToWords(totalAmount)}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setShowExpenseReportModal(true)}
                    className="flex items-center justify-center gap-2 w-full sm:w-auto px-5 py-2.5 bg-red-600 hover:bg-red-700 text-white rounded-xl text-sm font-medium font-battambang transition-colors shadow-sm cursor-pointer"
                  >
                    <Printer className="w-4 h-4" />
                    <span>ចេញរបាយការណ៍ចំណាយផ្លូវការ</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {selectedCategory?.name === 'បញ្ជីឈ្មោះបុណ្យផ្កា' && filteredRecords.length > 0 && (
            <div className="bg-white dark:bg-[#10252C] rounded-xl shadow-none dark:shadow-none border border-[#EAE6DC] dark:border-teal-900/40 overflow-hidden mt-6 mb-8">
              <div className="bg-[#F8F6F0] dark:bg-[#0D2026] p-3 flex justify-between items-center border-b border-[#EAE6DC] dark:border-teal-900/40">
                <span className="text-sm font-medium text-[#3B555C] dark:text-slate-300">បច្ច័យសរុប</span>
                <span className="text-[#163F48] dark:text-[#E2BD42] font-semibold">{formatCurrency(totalAmount)}</span>
              </div>
            </div>
          )}

          {selectedCategory?.name === 'ទិញកណ្ដឹងដាក់ដំបូលព្រះវិហារ' && filteredRecords.length > 0 && (
            <div className="bg-white dark:bg-[#10252C] rounded-xl shadow-none dark:shadow-none border border-[#EAE6DC] dark:border-teal-900/40 overflow-hidden mt-6 mb-8">
              <div className="bg-[#F8F6F0] dark:bg-[#0D2026] p-3 flex justify-between items-center border-b border-[#EAE6DC] dark:border-teal-900/40">
                <span className="text-sm font-medium text-[#3B555C] dark:text-slate-300">បច្ច័យសរុប</span>
                <span className="text-[#163F48] dark:text-[#E2BD42] font-semibold">{formatCurrency(totalAmount)}</span>
              </div>
              <div className="bg-white dark:bg-[#10252C] p-3 flex justify-between items-center border-b border-[#EAE6DC] dark:border-teal-900/40">
                <span className="text-sm font-medium text-[#3B555C] dark:text-slate-300">ចំណាយជាវកណ្ដឹង ៤ (មួយស្មើ 55$) សរុប</span>
                <span className="text-[#982B2B] dark:text-rose-400 font-semibold">890,000៛</span>
              </div>
              <div className="bg-[#F8F6F0] dark:bg-[#0D2026] p-3 flex justify-between items-center">
                <span className="text-sm text-[#12323A] dark:text-slate-200 font-medium">បច្ច័យនៅសល់</span>
                <span className="text-emerald-700 dark:text-emerald-400 font-semibold">{formatCurrency(totalAmount - 890000)}</span>
              </div>
            </div>
          )}

          {selectedCategory?.name === 'ទិញកម្រាលព្រំ (វគ្គ១)' && filteredRecords.length > 0 && (
            <div className="bg-white dark:bg-[#10252C] rounded-xl shadow-none dark:shadow-none border border-[#EAE6DC] dark:border-teal-900/40 overflow-hidden mt-6 mb-8">
              <div className="bg-[#F8F6F0] dark:bg-[#0D2026] p-3 flex justify-between items-center border-b border-[#EAE6DC] dark:border-teal-900/40">
                <span className="text-sm font-medium text-[#3B555C] dark:text-slate-300">បច្ច័យសរុប</span>
                <span className="text-[#163F48] dark:text-[#E2BD42] font-semibold">{formatCurrency(totalAmount)}</span>
              </div>
              <div className="bg-white dark:bg-[#10252C] p-3 flex flex-col gap-1 border-b border-[#EAE6DC] dark:border-teal-900/40">
                <div className="flex justify-between items-center">
                   <span className="text-sm font-medium text-[#3B555C] dark:text-slate-300">ចំណាយទិញព្រំ (១ដុំ 2m x 25m = ៤២ម៉ឺន) ២ដុំ អស់</span>
                   <span className="text-[#982B2B] dark:text-rose-400 font-semibold">840,000៛</span>
                </div>
              </div>
              <div className="bg-[#F8F6F0] dark:bg-[#0D2026] p-3 flex justify-between items-center">
                <span className="text-sm text-[#12323A] dark:text-slate-200 font-medium">បច្ច័យនៅសល់</span>
                <span className="text-emerald-700 dark:text-emerald-400 font-semibold">{formatCurrency(totalAmount - 840000)}</span>
              </div>
            </div>
          )}

          {selectedCategory?.name === 'ទិញកម្រាលព្រំ (វគ្គ២)' && filteredRecords.length > 0 && (
            <div className="bg-white dark:bg-[#10252C] rounded-xl shadow-none dark:shadow-none border border-gray-200 dark:border-slate-700 overflow-hidden mt-6 mb-8">
              <div className="bg-[#F8F6F0] p-3 flex justify-between items-center">
                <span className="text-sm font-medium text-gray-700 dark:text-slate-300">សរុប</span>
                <span className=" text-teal-900">{formatCurrency(totalAmount)}</span>
              </div>
            </div>
          )}
        </div>
      )}

      <>
      {isRecordModalOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={() => setIsRecordModalOpen(false)}
          className="fixed inset-0 bg-[#031F18]/55 dark:bg-black/65 backdrop-blur-md z-[100] flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <motion.div
            initial={{ y: "100%", opacity: 0, scale: 0.95 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: "100%", opacity: 0, scale: 0.95 }}
            transition={{ type: "spring", bounce: 0.25, duration: 0.4 }}
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-[#10252C] rounded-t-3xl sm:rounded-2xl w-full max-w-lg md:max-w-2xl overflow-hidden shadow-2xl flex flex-col max-h-[90vh]"
          >
            <div className="bg-white dark:bg-[#10252C] p-5 flex justify-between items-center border-b border-[#EAE6DC] dark:border-teal-900/40">
              <h3 className="text-lg sm:text-xl font-battambang font-medium text-gray-900 dark:text-white">
                {editingRecord ? `${t('list_edit_title')} - ${selectedCategory?.name}` : `${t('list_add_title')} - ${selectedCategory?.name}`}
              </h3>
              <button 
                onClick={() => setIsRecordModalOpen(false)}
                className="p-2 hover:bg-gray-100 dark:hover:bg-slate-800 text-gray-500 dark:text-slate-400 rounded-full transition-colors focus:outline-none"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            
            <div className="p-5 md:p-6 space-y-4 overflow-y-auto flex-1">
              {isExpenseList && (
                <div>
                  <label className="block text-xs font-medium text-gray-500 dark:text-slate-400 mb-1.5 font-battambang">
                    ជ្រើសរើសមុខចំណាយរហ័ស (ចុចដើម្បីបំពេញស្វ័យប្រវត្តិ)៖
                  </label>
                  <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto pr-1">
                    {[
                      '🎪 ជួលរោង តុ កៅអី',
                      '🍲 ចង្ហាន់ និងម្ហូបអាហារ',
                      '🌸 ផ្កាស្រស់ ទៀន ធូប',
                      '💡 ថ្លៃភ្លើង និងម៉ាស៊ីនភ្លើង',
                      '🥤 ភេសជ្ជៈ និងទឹកសុទ្ធ',
                      '🎶 ថ្លៃភ្លេងពិណពាទ្យ',
                      '📜 បច្ច័យទេសនាគ្រែ២',
                      '🚐 សោហ៊ុយធ្វើដំណើរ',
                      '🧹 សម្អាត និងរៀបចំទីកន្លែង',
                      '🎁 ទេយ្យទាន និងគ្រឿងសក្ការៈ',
                      '📦 ចំណាយផ្សេងៗ',
                    ].map((item) => (
                      <button
                        key={item}
                        type="button"
                        onClick={() => setName(item.replace(/^[^\s]+\s/, ''))}
                        className="text-xs px-2.5 py-1 rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-gray-700 dark:text-slate-300 hover:border-amber-500 hover:text-amber-600 dark:hover:text-amber-400 transition-colors font-battambang cursor-pointer"
                      >
                        {item}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {dynamicSchema ? (
                <div className="space-y-3.5">
                  {dynamicSchema.map((col) => (
                    <div key={col.key}>
                      <label className="block text-sm font-medium text-gray-700 dark:text-slate-300 mb-1.5 font-battambang">
                        {col.label}
                      </label>
                      <input
                        type={col.type === 'currency' && col.currencyUnit !== 'USD' ? 'number' : 'text'}
                        value={customCells[col.key] ?? ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          setCustomCells((prev) => ({ ...prev, [col.key]: val }));
                          if (col.role === 'name') setName(val);
                          if (col.role === 'amount' || col.role === 'income' || col.role === 'expense') {
                            setAmount(val);
                            if (!isExpenseList && Number(val) >= 100000) setIs100kDonor(true);
                          }
                          if (col.role === 'note') setNote(val);
                          if (col.role === 'referrer') setReferrer(val);
                        }}
                        className={`w-full border border-gray-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-gray-900 dark:text-white rounded-xl px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-[#163F48] ${
                          col.type === 'currency' || col.type === 'number'
                            ? 'font-rajdhani font-semibold text-base'
                            : 'font-battambang text-[14.5px]'
                        }`}
                        placeholder={col.label}
                      />
                    </div>
                  ))}
                </div>
              ) : (
                <>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-slate-300 mb-1.5 font-battambang">
                      {isExpenseList ? 'មុខទំនិញ ឬការចំណាយ' : t('list_name')}
                    </label>
                    <textarea
                      rows={2}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className="w-full border border-gray-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-gray-900 dark:text-white rounded-xl px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-[#163F48] font-battambang text-[14.5px] leading-relaxed resize-y min-h-[58px]"
                      placeholder={isExpenseList ? 'ឧ. ជួលរោង តុ កៅអី, ថ្លៃចង្ហាន់...' : t('list_name_ph')}
                    />
                  </div>

                  {isExpenseList && (
                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-slate-300 mb-1.5 font-battambang">
                        អ្នកចាត់ចែង ឬអ្នកទិញ / អ្នកទទួលប្រាក់
                      </label>
                      <input
                        type="text"
                        value={referrer}
                        onChange={(e) => setReferrer(e.target.value)}
                        className="w-full border border-gray-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-gray-900 dark:text-white rounded-xl px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-[#163F48] font-battambang text-[14.5px]"
                        placeholder="ឧ. គណៈកម្មការវត្ត, លោកអាចារ្យ, ជាង..."
                      />
                    </div>
                  )}

                  {isKathina && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-sm font-medium text-gray-700 dark:text-slate-300 mb-1.5 font-battambang">
                          ត្រៃ/លៀង
                        </label>
                        <input
                          type="text"
                          value={traiLiang}
                          onChange={(e) => setTraiLiang(e.target.value)}
                          className="w-full border border-gray-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-gray-900 dark:text-white rounded-xl px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-[#163F48] font-battambang"
                          placeholder="បញ្ជាក់ត្រៃ ឬលៀង..."
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-gray-700 dark:text-slate-300 mb-1.5 font-battambang">
                          ផ្សេងៗ
                        </label>
                        <input
                          type="text"
                          value={others}
                          onChange={(e) => setOthers(e.target.value)}
                          className="w-full border border-gray-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-gray-900 dark:text-white rounded-xl px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-[#163F48] font-battambang"
                          placeholder="កំណត់សម្គាល់ផ្សេងៗ..."
                        />
                      </div>
                    </div>
                  )}
                  
                  <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-slate-300 mb-1.5 font-battambang">
                      {isExpenseList ? 'ចំនួនទឹកប្រាក់ចំណាយ (រៀល)' : (isKathina ? 'ថវិកា / ចំនួនទឹកប្រាក់ (រៀល) - បើមាន' : t('list_amount'))}
                    </label>
                    <input
                      type="number"
                      value={amount}
                      onChange={(e) => {
                        const val = e.target.value;
                        setAmount(val);
                        if (!isExpenseList && Number(val) >= 100000) setIs100kDonor(true);
                      }}
                      className="w-full border border-gray-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-gray-900 dark:text-white rounded-xl px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-[#163F48] font-rajdhani font-semibold text-base"
                      placeholder={t('list_amount_ph')}
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-slate-300 mb-1.5 font-battambang">
                      {isExpenseList ? 'កំណត់សម្គាល់បន្ថែម ឬលេខប័ណ្ណទូទាត់' : 'ចំណាំ ឬទីលំនៅ (ភូមិ/ឃុំ/ស្រុក)'}
                    </label>
                    <input
                      type="text"
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      className="w-full border border-gray-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-gray-900 dark:text-white rounded-xl px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-[#163F48] font-battambang text-[14.5px]"
                      placeholder={isExpenseList ? 'ឧ. បង់ថ្លៃរួច, មានវិក្កយបត្រ...' : 'ឧ. ច្រាត់, ត្រពាំងវិហារ, ភ្នំពេញ...'}
                    />
                  </div>
                </>
              )}

              {!isExpenseList && (
                <div className="flex items-center gap-3 p-3.5 rounded-xl border border-gray-200 dark:border-slate-700 bg-transparent">
                  <input 
                    type="checkbox" 
                    id="is100kDonor" 
                    checked={is100kDonor}
                    onChange={(e) => setIs100kDonor(e.target.checked)}
                    className="w-5 h-5 rounded text-[#163F48] focus:ring-[#163F48] border-gray-300 dark:border-slate-600 bg-white dark:bg-slate-800 cursor-pointer"
                  />
                  <label htmlFor="is100kDonor" className="text-[14px] font-battambang text-gray-700 dark:text-slate-200 select-none cursor-pointer">
                    ថវិកាកម្រិតខ្ពស់
                  </label>
                </div>
              )}

              {!editingRecord && (
                <div className="flex items-center gap-3 p-3.5 rounded-xl border border-gray-200 dark:border-slate-700 bg-transparent">
                  <div className="flex-shrink-0">
                    <Bell className="w-5 h-5 text-gray-500 dark:text-slate-400" />
                  </div>
                  <div className="flex-1">
                    <h4 className="text-sm sm:text-[15px] font-battambang text-gray-900 dark:text-white">ជូនដំណឹងជាសាធារណៈ</h4>
                    <p className="text-[12px] font-battambang text-gray-500 dark:text-slate-400">
                      {isExpenseList ? 'អ្នកគ្រប់គ្នានឹងទទួលបានការជូនដំណឹងពីការចំណាយនេះ' : 'អ្នកគ្រប់គ្នានឹងទទួលបានការជូនដំណឹងពីទិន្នន័យនេះ'}
                    </p>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input 
                      type="checkbox" 
                      className="sr-only peer"
                      checked={notifyPublic}
                      onChange={(e) => setNotifyPublic(e.target.checked)}
                    />
                    <div className="w-11 h-6 bg-gray-200 peer-focus:outline-none rounded-full peer dark:bg-gray-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all dark:border-gray-600 peer-checked:bg-[#163F48]"></div>
                  </label>
                </div>
              )}
            </div>
            
            <div className="p-5 border-t border-[#EAE6DC] dark:border-teal-900/40 bg-gray-50 dark:bg-slate-800/50 flex gap-3">
              <button
                onClick={() => setIsRecordModalOpen(false)}
                className="flex-1 py-3 px-4 bg-white dark:bg-[#10252C] border border-gray-200 dark:border-slate-700 text-gray-700 dark:text-slate-300 rounded-xl text-[15px] font-battambang hover:bg-gray-50 dark:hover:bg-slate-800/50 transition-colors focus:outline-none"
              >
                {t('list_cancel')}
              </button>
              <button
                onClick={handleSaveRecord}
                disabled={
                  isSaving ||
                  (dynamicSchema
                    ? !Object.values(customCells).some((v) => v.trim().length > 0)
                    : !name.trim() || (!isKathina && !amount.trim()))
                }
                className="flex-1 py-3 px-4 bg-[#163F48] text-white rounded-xl text-[15px] font-battambang hover:bg-[#12323A] shadow-md shadow-[#163F48]/20 transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 focus:outline-none cursor-pointer"
              >
                {isSaving ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : (
                  <span>{t('list_save')}</span>
                )}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
      </>

      <>
        {certificateRecord && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[60] flex items-center justify-center bg-[#031F18]/65 dark:bg-black/75 backdrop-blur-md p-3 sm:p-4"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              transition={{ type: 'spring', damping: 25, stiffness: 300 }}
              className="bg-gray-100 rounded-2xl sm:rounded-3xl w-full max-w-4xl flex flex-col max-h-[90vh] shadow-2xl overflow-hidden"
            >
              <div className="flex items-center justify-between p-4 border-b border-gray-200 bg-white sm:rounded-t-3xl rounded-t-2xl shrink-0 z-10 relative">
                <h2 className="text-[16px]  text-gray-900 font-battambang">{isKathina ? 'លិខិតឈ្មោះ' : 'លិខិតថ្លែងអំណរគុណ'}</h2>
                <button
                  onClick={() => setCertificateRecord(null)}
                  className="p-2 text-gray-400 hover:bg-gray-100 rounded-full transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex-1 overflow-auto p-4 sm:p-8 flex justify-center items-start bg-[#f0f2f5]">
                <div className="relative w-[340px] h-[240px] sm:w-[794px] sm:h-[559px] mx-auto shrink-0 transition-all duration-300 flex justify-center">
                  <div className="absolute top-0 left-1/2 -translate-x-1/2 sm:left-0 sm:translate-x-0 origin-top scale-[0.42] sm:scale-100 shadow-none border border-[#EAE6DC]">
                    {isKathina ? (
                      <div 
                        ref={certificateRef}
                        className="w-[794px] h-[559px] bg-[#fdfaf0] flex flex-col pt-[42px] pb-[40px] px-[48px] relative overflow-hidden z-0"
                        style={{
                          backgroundColor: '#fdfaf0'
                        }}
                      >
                        <div className="absolute inset-0 border-[16px] border-[#991b1b] z-10 pointer-events-none shadow-[inset_0_0_12px_rgba(0,0,0,0.4)]"></div>
                        <div className="absolute inset-[16px] border-[4px] border-[#fdfaf0] z-10 pointer-events-none"></div>
                        <div className="absolute inset-[20px] border-[6px] border-[#d4af37] z-10 pointer-events-none shadow-sm"></div>
                        <div className="absolute inset-[26px] border-[3px] border-[#fdfaf0] z-10 pointer-events-none"></div>
                        <div className="absolute inset-[29px] border-[2px] border-[#991b1b] z-10 pointer-events-none"></div>
                        <div className="absolute inset-[36px] border-[1px] border-dashed border-[#d4af37] z-10 pointer-events-none opacity-70"></div>
                        
                        <div className="absolute top-[8px] left-[8px] z-20 pointer-events-none">
                          <svg width="75" height="75" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" className="drop-shadow-md">
                            <path d="M 0 0 L 100 0 Q 80 20 60 40 Q 80 60 40 60 Q 60 80 0 100 Z" fill="#d4af37" stroke="#991b1b" strokeWidth="2"/>
                            <path d="M 0 0 L 80 0 Q 60 15 45 30 Q 60 45 30 45 Q 45 60 0 80 Z" fill="#991b1b"/>
                            <path d="M 0 0 L 55 0 Q 40 10 30 20 Q 40 30 20 30 Q 30 40 0 55 Z" fill="#fdfaf0"/>
                            <circle cx="12" cy="12" r="4" fill="#991b1b"/>
                          </svg>
                        </div>
                        <div className="absolute top-[8px] right-[8px] z-20 pointer-events-none">
                          <svg width="75" height="75" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" className="drop-shadow-md transform scale-x-[-1]">
                            <path d="M 0 0 L 100 0 Q 80 20 60 40 Q 80 60 40 60 Q 60 80 0 100 Z" fill="#d4af37" stroke="#991b1b" strokeWidth="2"/>
                            <path d="M 0 0 L 80 0 Q 60 15 45 30 Q 60 45 30 45 Q 45 60 0 80 Z" fill="#991b1b"/>
                            <path d="M 0 0 L 55 0 Q 40 10 30 20 Q 40 30 20 30 Q 30 40 0 55 Z" fill="#fdfaf0"/>
                            <circle cx="12" cy="12" r="4" fill="#991b1b"/>
                          </svg>
                        </div>
                        <div className="absolute bottom-[8px] left-[8px] z-20 pointer-events-none">
                          <svg width="75" height="75" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" className="drop-shadow-md transform scale-y-[-1]">
                            <path d="M 0 0 L 100 0 Q 80 20 60 40 Q 80 60 40 60 Q 60 80 0 100 Z" fill="#d4af37" stroke="#991b1b" strokeWidth="2"/>
                            <path d="M 0 0 L 80 0 Q 60 15 45 30 Q 60 45 30 45 Q 45 60 0 80 Z" fill="#991b1b"/>
                            <path d="M 0 0 L 55 0 Q 40 10 30 20 Q 40 30 20 30 Q 30 40 0 55 Z" fill="#fdfaf0"/>
                            <circle cx="12" cy="12" r="4" fill="#991b1b"/>
                          </svg>
                        </div>
                        <div className="absolute bottom-[8px] right-[8px] z-20 pointer-events-none">
                          <svg width="75" height="75" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" className="drop-shadow-md transform scale-x-[-1] scale-y-[-1]">
                            <path d="M 0 0 L 100 0 Q 80 20 60 40 Q 80 60 40 60 Q 60 80 0 100 Z" fill="#d4af37" stroke="#991b1b" strokeWidth="2"/>
                            <path d="M 0 0 L 80 0 Q 60 15 45 30 Q 60 45 30 45 Q 45 60 0 80 Z" fill="#991b1b"/>
                            <path d="M 0 0 L 55 0 Q 40 10 30 20 Q 40 30 20 30 Q 30 40 0 55 Z" fill="#fdfaf0"/>
                            <circle cx="12" cy="12" r="4" fill="#991b1b"/>
                          </svg>
                        </div>

                        <div className="absolute top-[8px] left-1/2 -translate-x-1/2 z-20 pointer-events-none">
                          <svg width="45" height="45" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" className="drop-shadow-md">
                            <path d="M50 0 C65 25 75 35 100 50 C75 65 65 75 50 100 C35 75 25 65 0 50 C25 35 35 25 50 0 Z" fill="#d4af37" stroke="#991b1b" strokeWidth="2"/>
                            <path d="M50 15 C60 30 70 40 85 50 C70 60 60 70 50 85 C40 70 30 60 15 50 C30 40 40 30 50 15 Z" fill="#991b1b"/>
                            <circle cx="50" cy="50" r="12" fill="#fdfaf0"/>
                            <circle cx="50" cy="50" r="5" fill="#991b1b"/>
                          </svg>
                        </div>
                        <div className="absolute bottom-[8px] left-1/2 -translate-x-1/2 z-20 pointer-events-none">
                          <svg width="45" height="45" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" className="drop-shadow-md">
                            <path d="M50 0 C65 25 75 35 100 50 C75 65 65 75 50 100 C35 75 25 65 0 50 C25 35 35 25 50 0 Z" fill="#d4af37" stroke="#991b1b" strokeWidth="2"/>
                            <path d="M50 15 C60 30 70 40 85 50 C70 60 60 70 50 85 C40 70 30 60 15 50 C30 40 40 30 50 15 Z" fill="#991b1b"/>
                            <circle cx="50" cy="50" r="12" fill="#fdfaf0"/>
                            <circle cx="50" cy="50" r="5" fill="#991b1b"/>
                          </svg>
                        </div>
                        <div className="absolute top-1/2 left-[8px] -translate-y-1/2 z-20 pointer-events-none">
                          <svg width="45" height="45" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" className="drop-shadow-md">
                            <path d="M50 0 C65 25 75 35 100 50 C75 65 65 75 50 100 C35 75 25 65 0 50 C25 35 35 25 50 0 Z" fill="#d4af37" stroke="#991b1b" strokeWidth="2"/>
                            <path d="M50 15 C60 30 70 40 85 50 C70 60 60 70 50 85 C40 70 30 60 15 50 C30 40 40 30 50 15 Z" fill="#991b1b"/>
                            <circle cx="50" cy="50" r="12" fill="#fdfaf0"/>
                            <circle cx="50" cy="50" r="5" fill="#991b1b"/>
                          </svg>
                        </div>
                        <div className="absolute top-1/2 right-[8px] -translate-y-1/2 z-20 pointer-events-none">
                          <svg width="45" height="45" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" className="drop-shadow-md">
                            <path d="M50 0 C65 25 75 35 100 50 C75 65 65 75 50 100 C35 75 25 65 0 50 C25 35 35 25 50 0 Z" fill="#d4af37" stroke="#991b1b" strokeWidth="2"/>
                            <path d="M50 15 C60 30 70 40 85 50 C70 60 60 70 50 85 C40 70 30 60 15 50 C30 40 40 30 50 15 Z" fill="#991b1b"/>
                            <circle cx="50" cy="50" r="12" fill="#fdfaf0"/>
                            <circle cx="50" cy="50" r="5" fill="#991b1b"/>
                          </svg>
                        </div>

                        <div className="absolute inset-0 flex items-center justify-center opacity-[0.06] pointer-events-none overflow-hidden -z-10">
                          <svg width="450" height="450" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">
                            <g fill="none" stroke="#d4af37" strokeWidth="0.6">
                              <circle cx="50" cy="50" r="48" strokeDasharray="1 2"/>
                              <circle cx="50" cy="50" r="42" />
                              <circle cx="50" cy="50" r="30" />
                              <path d="M50 2 L50 98 M2 50 L98 50 M16 16 L84 84 M16 84 L84 16" opacity="0.5"/>
                              {Array.from({length: 12}).map((_, i) => (
                                <path key={`outer-${i}`} d="M50 2 Q 60 25 50 48 Q 40 25 50 2 Z" transform={`rotate(${i*30} 50 50)`} fill="rgba(212, 175, 55, 0.15)" strokeWidth="0.4" />
                              ))}
                              {Array.from({length: 12}).map((_, i) => (
                                <path key={`inner-${i}`} d="M50 20 Q 56 35 50 50 Q 44 35 50 20 Z" transform={`rotate(${i*30 + 15} 50 50)`} fill="rgba(153, 27, 27, 0.1)" strokeWidth="0.4" />
                              ))}
                            </g>
                            <circle cx="50" cy="50" r="8" fill="#d4af37" opacity="0.2"/>
                          </svg>
                        </div>
                        <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,_#fff8dc_0%,_transparent_80%)] -z-10 pointer-events-none"></div>

                        <img 
                          src="/tevoda.png" 
                          alt="ទេវតា" 
                          className="absolute top-[35px] left-[85px] w-[80px] h-[130px] object-contain z-20 drop-shadow-[0_2px_4px_rgba(0,0,0,0.2)] transform scale-x-[-1]"
                          onError={(e) => { 
                            e.currentTarget.src = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='80' height='130' viewBox='0 0 80 130'%3E%3Crect width='80' height='130' fill='none' rx='8' stroke='%23d4af37' stroke-width='2' stroke-dasharray='4'/%3E%3Ctext x='50%25' y='45%25' dominant-baseline='middle' text-anchor='middle' font-family='sans-serif' font-size='11' fill='%23d4af37'%3EUpload%3C/text%3E%3Ctext x='50%25' y='58%25' dominant-baseline='middle' text-anchor='middle' font-family='sans-serif' font-size='11' fill='%23d4af37'%3Etevoda.png%3C/text%3E%3C/svg%3E";
                            e.currentTarget.className = "absolute top-[35px] left-[85px] w-[80px] h-[130px] object-contain z-20 opacity-60 transform scale-x-[-1]";
                          }}
                        />

                        <img 
                          src="/tevoda.png" 
                          alt="ទេវតា" 
                          className="absolute top-[35px] right-[85px] w-[80px] h-[130px] object-contain z-20 drop-shadow-[0_2px_4px_rgba(0,0,0,0.2)]"
                          onError={(e) => { 
                            e.currentTarget.src = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='80' height='130' viewBox='0 0 80 130'%3E%3Crect width='80' height='130' fill='none' rx='8' stroke='%23d4af37' stroke-width='2' stroke-dasharray='4'/%3E%3Ctext x='50%25' y='45%25' dominant-baseline='middle' text-anchor='middle' font-family='sans-serif' font-size='11' fill='%23d4af37'%3EUpload%3C/text%3E%3Ctext x='50%25' y='58%25' dominant-baseline='middle' text-anchor='middle' font-family='sans-serif' font-size='11' fill='%23d4af37'%3Etevoda.png%3C/text%3E%3C/svg%3E";
                            e.currentTarget.className = "absolute top-[35px] right-[85px] w-[80px] h-[130px] object-contain z-20 opacity-60";
                          }}
                        />

                        <div className="absolute top-[75px] left-[155px] w-[75px] h-[105px] z-20">
                          <img 
                            src="/Tray.png" 
                            alt="ត្រៃលៀង" 
                            className="w-full h-full object-contain transform scale-x-[-1]"
                            style={{ WebkitMaskImage: 'linear-gradient(to bottom, black 70%, transparent 95%)', maskImage: 'linear-gradient(to bottom, black 70%, transparent 95%)' }}
                            onError={(e) => { 
                              e.currentTarget.src = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='75' height='105' viewBox='0 0 75 105'%3E%3Crect width='75' height='105' fill='none' rx='8' stroke='%23d4af37' stroke-width='2' stroke-dasharray='4'/%3E%3Ctext x='50%25' y='45%25' dominant-baseline='middle' text-anchor='middle' font-family='sans-serif' font-size='11' fill='%23d4af37'%3EUpload%3C/text%3E%3Ctext x='50%25' y='58%25' dominant-baseline='middle' text-anchor='middle' font-family='sans-serif' font-size='11' fill='%23d4af37'%3ETray.png%3C/text%3E%3C/svg%3E";
                              e.currentTarget.className = "w-full h-full object-contain transform scale-x-[-1] opacity-60";
                            }}
                          />
                          
                        </div>

                        <div className="absolute top-[75px] right-[155px] w-[75px] h-[105px] z-20">
                          <img 
                            src="/Tray.png" 
                            alt="ត្រៃលៀង" 
                            className="w-full h-full object-contain"
                            style={{ WebkitMaskImage: 'linear-gradient(to bottom, black 70%, transparent 95%)', maskImage: 'linear-gradient(to bottom, black 70%, transparent 95%)' }}
                            onError={(e) => { 
                              e.currentTarget.src = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='75' height='105' viewBox='0 0 75 105'%3E%3Crect width='75' height='105' fill='none' rx='8' stroke='%23d4af37' stroke-width='2' stroke-dasharray='4'/%3E%3Ctext x='50%25' y='45%25' dominant-baseline='middle' text-anchor='middle' font-family='sans-serif' font-size='11' fill='%23d4af37'%3EUpload%3C/text%3E%3Ctext x='50%25' y='58%25' dominant-baseline='middle' text-anchor='middle' font-family='sans-serif' font-size='11' fill='%23d4af37'%3ETray.png%3C/text%3E%3C/svg%3E";
                              e.currentTarget.className = "w-full h-full object-contain opacity-60";
                            }}
                          />
                          
                        </div>

                        <div className="relative z-30 flex flex-col items-center mt-2 mb-0 space-y-1 text-center">
                          <div className="flex items-center justify-center space-x-3 mb-1">
                            <svg width="24" height="12" viewBox="0 0 30 15" fill="none"><path d="M30 7.5 C20 7.5 15 15 15 15 C15 15 10 7.5 0 7.5 C10 7.5 15 0 15 0 C15 0 20 7.5 30 7.5 Z" fill="#d4af37"/></svg>
                            <h2 className="text-[38px] text-[#991b1b] font-normal leading-normal  drop-shadow-sm" style={{ fontFamily: '"Khmer OS Kulen", Koulen, cursive', textShadow: '2px 2px 0px rgba(212, 175, 55, 0.4)' }}>
                              បុណ្យកឋិនទានសាមគ្គី
                            </h2>
                            <svg width="24" height="12" viewBox="0 0 30 15" fill="none" className="transform scale-x-[-1]"><path d="M30 7.5 C20 7.5 15 15 15 15 C15 15 10 7.5 0 7.5 C10 7.5 15 0 15 0 C15 0 20 7.5 30 7.5 Z" fill="#d4af37"/></svg>
                          </div>
                          
                          <h3 className="text-[22px] text-[#1e3a8a] font-moul leading-normal mt-1">
                            វត្តវារីបាការាម ហៅ វត្តស្នាយដួច
                          </h3>
                          
                          <div className="flex items-center justify-center w-full max-w-[250px] my-1 opacity-90">
                            <div className="h-[1px] flex-1 bg-gradient-to-r from-transparent via-[#d4af37] to-[#d4af37]"></div>
                            <div className="mx-2 rotate-45 w-[5px] h-[5px] bg-[#991b1b] border-[1px] border-[#d4af37]"></div>
                            <div className="h-[1px] flex-1 bg-gradient-to-l from-transparent via-[#d4af37] to-[#d4af37]"></div>
                          </div>

                          <p className="text-[15px] text-gray-800 font-battambang font-medium">
                            ភូមិពន្សាំង ឃុំជើងគួន ស្រុកសំរោង ខេត្តតាកែវ
                          </p>
                        </div>

                        <div className="relative z-30 flex-1 flex flex-col items-center justify-center my-1 w-full px-2">
                          <div className="w-full max-w-[98%] bg-gradient-to-b from-[#fffbeb] to-[#fdfaf0] border-[4px] border-double border-[#d4af37] rounded-2xl py-4 px-4 flex flex-col items-center justify-center relative min-h-[135px]">
                            <svg className="absolute top-1.5 left-1.5 w-6 h-6 opacity-70" viewBox="0 0 24 24" fill="none" stroke="#d4af37" strokeWidth="2"><path d="M2 14 Q 14 14 14 2" /><circle cx="4" cy="4" r="1.5" fill="#991b1b" stroke="none"/></svg>
                            <svg className="absolute top-1.5 right-1.5 w-6 h-6 opacity-70 transform scale-x-[-1]" viewBox="0 0 24 24" fill="none" stroke="#d4af37" strokeWidth="2"><path d="M2 14 Q 14 14 14 2" /><circle cx="4" cy="4" r="1.5" fill="#991b1b" stroke="none"/></svg>
                            <svg className="absolute bottom-1.5 left-1.5 w-6 h-6 opacity-70 transform scale-y-[-1]" viewBox="0 0 24 24" fill="none" stroke="#d4af37" strokeWidth="2"><path d="M2 14 Q 14 14 14 2" /><circle cx="4" cy="4" r="1.5" fill="#991b1b" stroke="none"/></svg>
                            <svg className="absolute bottom-1.5 right-1.5 w-6 h-6 opacity-70 transform scale-x-[-1] scale-y-[-1]" viewBox="0 0 24 24" fill="none" stroke="#d4af37" strokeWidth="2"><path d="M2 14 Q 14 14 14 2" /><circle cx="4" cy="4" r="1.5" fill="#991b1b" stroke="none"/></svg>

                            <div className="absolute -top-[14px] bg-[#991b1b] px-6 py-[2px] rounded-full border-2 border-[#d4af37] flex items-center justify-center">
                              <span className="text-[#fdfaf0] font-battambang text-[14px]">ឈ្មោះម្ចាស់ត្រៃលៀង</span>
                            </div>
                            
                            <div className="w-full flex-1 flex items-center justify-center my-auto px-4 py-2">
                              <h1 
                                className="text-[#1e3a8a] leading-[1.7] py-0.5 text-center whitespace-pre-line break-words" 
                                style={{ 
                                  fontFamily: '"Khmer OS Muol Light", "Moul Light", Moul, serif',
                                  fontSize: certificateRecord.name.includes('\n')
                                    ? (certificateRecord.name.length > 50 ? '20px' : certificateRecord.name.length > 30 ? '24px' : '28px')
                                    : (certificateRecord.name.length > 40 ? '24px' : certificateRecord.name.length > 30 ? '30px' : certificateRecord.name.length > 20 ? '36px' : '44px'),
                                  textShadow: '1px 1px 2px rgba(0,0,0,0.12)'
                                }}
                              >
                                {certificateRecord.name}
                              </h1>
                            </div>
                            
                            {(certificateRecord.metadata?.trai_liang || certificateRecord.metadata?.others || (certificateRecord.amount && certificateRecord.amount > 0)) && (
                              <div className="absolute -bottom-[14px] flex justify-center items-center gap-2.5 font-battambang z-20">
                                {certificateRecord.metadata?.trai_liang && (
                                  <div className="bg-[#fdfaf0] px-4 py-[3px] rounded-lg border-2 border-[#d4af37] flex items-center justify-center shadow-none">
                                    <span className="text-[#991b1b] text-[14px] leading-tight font-medium font-battambang">{certificateRecord.metadata.trai_liang}</span>
                                  </div>
                                )}
                                {certificateRecord.amount > 0 && (
                                  <div className="bg-[#fdfaf0] px-3.5 py-[3px] rounded-lg border-2 border-[#d4af37] flex items-center justify-center gap-1 shadow-none">
                                    <span className="text-gray-600 text-[12px] leading-tight font-battambang">ថវិកា៖</span>
                                    <span className="text-[#991b1b] text-[13px] leading-tight font-medium font-battambang">{formatCurrency(certificateRecord.amount)}</span>
                                  </div>
                                )}
                                {certificateRecord.metadata?.others && (
                                  <div className="bg-[#fdfaf0] px-3.5 py-[3px] rounded-lg border-2 border-[#d4af37] flex items-center justify-center gap-1 shadow-none">
                                    <span className="text-gray-600 text-[12px] leading-tight font-battambang">ផ្សេងៗ៖</span>
                                    <span className="text-[#991b1b] text-[13px] leading-tight font-medium font-battambang">{certificateRecord.metadata.others}</span>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="relative z-30 w-full px-12 flex items-center justify-center mt-0 mb-1 opacity-90">
                          <div className="h-[2px] flex-1 bg-gradient-to-r from-transparent via-[#d4af37] to-[#d4af37]"></div>
                          <svg width="40" height="12" viewBox="0 0 40 12" className="mx-2">
                            <path d="M20 0 L40 6 L20 12 L0 6 Z" fill="#d4af37" />
                            <path d="M20 2 L32 6 L20 10 L8 6 Z" fill="#991b1b" />
                            <circle cx="20" cy="6" r="2" fill="#fdfaf0" />
                          </svg>
                          <div className="h-[2px] flex-1 bg-gradient-to-l from-transparent via-[#d4af37] to-[#d4af37]"></div>
                        </div>

                        <div className="relative z-30 flex justify-between items-end pb-0 px-8 font-battambang">
                          <div className="text-left">
                            <h4 className="text-[#991b1b] mb-2 text-[14px] font-moul">កម្មវិធីបុណ្យ</h4>
                            <p className="text-gray-800 text-[14px] leading-[1.6]" style={{ fontFamily: "'Rajdhani', 'Kantumruy', 'Khmer OS Kantumruy', sans-serif" }}>
                              ថ្ងៃសៅរ៍-អាទិត្យ ៥-៦រោច ខែអស្សុជ ឆ្នាំមមី អដ្ឋស័ក ព.ស.២៥៧០<br/>
                              ត្រូវនឹងថ្ងៃទី៣១ ខែតុលា និងថ្ងៃទី០១ ខែវិច្ឆិកា ឆ្នាំ២០២៦
                            </p>
                          </div>
                          <div className="text-right">
                            <h4 className="text-[#991b1b] mb-2 text-[14px] font-moul">ទំនាក់ទំនង</h4>
                            <p className="text-gray-800 text-[14px] leading-[1.6] text-right" style={{ fontFamily: "'Rajdhani', 'Kantumruy', 'Khmer OS Kantumruy', sans-serif" }}>
                              016 759 264<br/>
                              016 407 774
                            </p>
                          </div>
                        </div>
                      </div>
                    ) : (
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
                         <span className="text-xs font-moul text-orange-900 leading-normal mb-[2px]">វត្តវារីបាការាម</span>
                         <span className="text-xs font-moul text-orange-900 leading-normal">ហៅ វត្តស្នាយដួច</span>
                      </div>

                      <div className="flex flex-col items-center pt-3">
                        <h1 className="text-[42px] text-orange-700 mb-2 drop-shadow-none leading-normal " style={{ fontFamily: '"Khmer OS Kulen", Koulen, cursive' }}>លិខិតថ្លែងអំណរគុណ</h1>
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
                          className="text-indigo-900 leading-[1.7] pb-1 text-center whitespace-pre-line break-words" 
                          style={{ 
                            fontFamily: '"Khmer OS Muol Light", "Moul Light", Moul, serif',
                            fontSize: certificateRecord.name.includes('\n')
                              ? (certificateRecord.name.length > 50 ? '18px' : certificateRecord.name.length > 30 ? '22px' : '26px')
                              : (certificateRecord.name.length > 40 ? '22px' : certificateRecord.name.length > 30 ? '26px' : certificateRecord.name.length > 20 ? '32px' : '40px')
                          }}
                        >
                          {certificateRecord.name}
                        </h3>
                      </div>
                      
                      <p className="text-[16px] font-battambang leading-normal max-w-[650px] mx-auto text-gray-700">
                        ដែលបានចូលរួមបរិច្ចាគបច្ច័យចំនួន <span className=" text-orange-700 text-xl mx-1">{formatCurrency(certificateRecord.amount)}</span> 
                        {selectedCategory?.name && (
                          <span> ផ្នែក <span className=" text-indigo-800">"{selectedCategory.name}"</span></span>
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
                        <p className="text-[15px] text-gray-800 font-battambang  mb-1">ព្រះចៅអធិការស្ដីទី</p>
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
                    )}
                </div>
                  </div>
                </div>
              <div className="p-4 sm:p-6 bg-white border-t border-gray-200 shrink-0 flex flex-wrap sm:flex-nowrap gap-2 sm:gap-3 z-10 relative shadow-[0_-4px_15px_rgba(0,0,0,0.03)]">
                <button
                  onClick={handleShareCertificate}
                  disabled={downloadingType !== null}
                  className="flex-1 py-3 px-2 sm:px-4 bg-gray-100 text-gray-700 rounded-xl text-[13px] sm:text-[14px] hover:bg-gray-200 transition-all flex items-center justify-center gap-1.5 sm:gap-2 focus:outline-none disabled:opacity-70"
                >
                  {downloadingType === 'share' ? (
                    <Loader2 className="w-4 h-4 sm:w-[18px] sm:h-[18px] animate-spin text-[#163F48] dark:text-[#E2BD42]" />
                  ) : (
                    <Share2 className="w-4 h-4 sm:w-[18px] sm:h-[18px]" />
                  )}
                  <span className="whitespace-nowrap">ចែករំលែក</span>
                </button>
                <button
                  onClick={handleDownloadPDF}
                  disabled={downloadingType !== null}
                  className="flex-1 py-3 px-2 sm:px-4 bg-gray-100 text-gray-700 rounded-xl text-[13px] sm:text-[14px] hover:bg-gray-200 transition-all flex items-center justify-center gap-1.5 sm:gap-2 focus:outline-none disabled:opacity-70"
                >
                  {downloadingType === 'pdf' ? (
                    <Loader2 className="w-4 h-4 sm:w-[18px] sm:h-[18px] animate-spin text-[#163F48] dark:text-[#E2BD42]" />
                  ) : (
                    <Download className="w-4 h-4 sm:w-[18px] sm:h-[18px]" />
                  )}
                  <span className="whitespace-nowrap">ជា PDF</span>
                </button>
                <button
                  onClick={handleDownloadCertificate}
                  disabled={downloadingType !== null}
                  className="flex-[2] sm:flex-1 py-3 px-2 sm:px-4 bg-[#163F48] text-white rounded-xl text-[13px] sm:text-[14px] hover:bg-[#12323A] shadow-none shadow-[#163F48]/20 transition-all flex items-center justify-center gap-1.5 sm:gap-2 focus:outline-none disabled:opacity-70 w-full sm:w-auto cursor-pointer"
                >
                  {downloadingType === 'image' ? (
                    <Loader2 className="w-4 h-4 sm:w-[18px] sm:h-[18px] animate-spin" />
                  ) : (
                    <Download className="w-4 h-4 sm:w-[18px] sm:h-[18px]" />
                  )}
                  <span className="whitespace-nowrap">ជារូបភាព</span>
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </>

      <>
        {showSuccessPopup && (
          <motion.div
            initial={{ opacity: 0, y: 50, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 50, scale: 0.9 }}
            className="fixed bottom-24 left-1/2 -translate-x-1/2 z-[100] bg-zinc-900 text-white px-5 py-3 rounded-full shadow-2xl flex items-center space-x-3"
          >
            <div className="bg-emerald-500 rounded-full p-1">
              <Check className="w-4 h-4 sm:w-[18px] sm:h-[18px] text-white" />
            </div>
            <span className="font-medium text-sm font-battambang">រក្សាទុកបានជោគជ័យ</span>
          </motion.div>
        )}
      </>

      <div ref={printRef} className="print-section fixed -left-[9999px] top-0 w-[559px] bg-white p-8 opacity-0 pointer-events-none -z-50">
        <div className="text-center font-moul mb-6">
          <h1 className="text-xl">វត្តវារីបាការាម(ហៅស្នាយដួច)</h1>
          <h2 className="text-base mt-2">ភូមិពន្សាំង ឃុំជើងគួន ស្រុកសំរោង ខេត្តតាកែវ</h2>
          <h3 className="text-lg mt-6">
            {selectedCategory?.name === 'ទិញកម្រាលព្រំ (វគ្គ២)' 
              ? 'បញ្ជីឈ្មោះសប្បុរសជនចូលរួមទិញកម្រាលព្រំ វគ្គ២'
              : selectedCategory?.name === 'ទិញកម្រាលព្រំ (វគ្គ១)'
              ? 'បញ្ជីឈ្មោះសប្បុរសជនចូលរួមទិញកម្រាលព្រំ វគ្គ១'
              : selectedCategory?.name}
          </h3>
        </div>

        <table className="w-full border-collapse text-sm mb-8 font-battambang">
          <thead>
            <tr className="border-b-2 border-black font-moul text-[13px]">
              <th className="py-2 px-2 text-left border border-black w-12 text-center">ល.រ</th>
              <th className="py-2 px-4 text-left border border-black min-w-[180px]">ឈ្មោះសប្បុរសជន</th>
              {isKathina && (
                <>
                  <th className="py-2 px-3 text-center border border-black w-24">ត្រៃ/លៀង</th>
                  <th className="py-2 px-3 text-center border border-black w-28">ផ្សេងៗ</th>
                </>
              )}
              <th className="py-2 px-4 text-right border border-black w-28">បច្ច័យ</th>
              {hasAnyNote && <th className="py-2 px-4 text-left border border-black">កំណត់សម្គាល់</th>}
            </tr>
          </thead>
          <tbody>
            {filteredRecords.map((r, i) => (
              <tr key={r.id} className="border-b border-black/50 text-[13px]">
                <td className="py-2 px-2 border border-black text-center">{toKhmerNum(i + 1)}</td>
                <td className="py-2 px-4 border border-black leading-relaxed">{r.name}</td>
                {isKathina && (
                  <>
                    <td className="py-2 px-3 text-center border border-black">{r.metadata?.trai_liang || (r.note?.includes('ត្រៃ') || r.note?.includes('លៀង') ? r.note : '')}</td>
                    <td className="py-2 px-3 text-center border border-black">{r.metadata?.others || (r.note && !r.note.includes('ត្រៃ') && !r.note.includes('លៀង') ? r.note : '')}</td>
                  </>
                )}
                <td className="py-2 px-4 text-right border border-black font-semibold whitespace-nowrap">
                  {r.amount ? `៛ ${r.amount.toLocaleString()}` : ''}
                </td>
                {hasAnyNote && <td className="py-2 px-4 border border-black text-xs">{(!isKathina) ? (r.note || '') : ''}</td>}
              </tr>
            ))}
            <tr className="border-b-2 border-black font-moul text-[13px]">
              <td colSpan={isKathina ? 4 : 2} className="py-2 px-4 text-right border border-black">សរុបរួម៖</td>
              <td className="py-2 px-4 text-right border border-black font-bold text-[15px] whitespace-nowrap">
                ៛ {filteredRecords.reduce((sum, r) => sum + r.amount, 0).toLocaleString()}
              </td>
              {hasAnyNote && <td className="py-2 px-4 border border-black"></td>}
            </tr>
          </tbody>
        </table>

        <div className="text-right text-sm font-battambang mt-10">
          <p>ថ្ងៃខែឆ្នាំទាញយក៖ {getKhmerDate()}</p>
        </div>
      </div>

      {showExpenseReportModal && selectedCategory && (
        <CeremonyExpenseReportModal
          isOpen={showExpenseReportModal}
          onClose={() => setShowExpenseReportModal(false)}
          categoryName={selectedCategory.name}
          records={records as any}
        />
      )}
    </div>
  );
}

