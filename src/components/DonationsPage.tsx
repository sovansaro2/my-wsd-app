import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  X,
  ChevronDown,
  ChevronUp,
  Copy,
  Check,
  User,
  MapPin,
  Calendar,
  Award,
  Layers,
  Loader2,
  Pencil,
  Trash2,
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  ArrowUpDown,
} from 'lucide-react';
import { BiDonateHeart } from 'react-icons/bi';
import { api } from '../lib/apiClient';
import { useLanguage } from '../contexts/LanguageContext';
import { playSuccessSound, playFailSound } from '../lib/sound';
import { LoadingScreen } from './ui/LoadingScreen';
import { EmeraldHeaderBackdrop } from './ui/EmeraldHeaderBackdrop';

interface DonorRecord {
  id: string;
  name: string;
  amount: number;
  source_type: 'seil' | 'category';
  source_name: string;
  source_id: string;
  date: string;
  note: string;
  referrer?: string;
  is_cross_listed?: boolean;
  cross_listed_info?: string;
}

interface DonorGroup {
  name: string;
  total_amount: number;
  contributions_count: number;
  locations: string[];
  records: DonorRecord[];
}

interface SearchResponse {
  total_donors_found: number;
  total_contributions_found: number;
  donors: DonorGroup[];
  recent_items: DonorRecord[];
}

interface HundredKDonor {
  id: string;
  name: string;
  amount: number;
  category_name: string;
  source_type?: 'category' | 'seil';
}

interface ContributionTypeOption {
  key: string;
  label: string;
  sourceType: 'all' | 'seil_all' | 'category' | 'seil';
  donorCount: number;
  recordCount: number;
  totalAmount: number;
}

const toKhmerNum = (num: number | string): string => {
  const khmerNumbers = ['០', '១', '២', '៣', '៤', '៥', '៦', '៧', '៨', '៩'];
  return num
    .toString()
    .split('')
    .map((digit) => (khmerNumbers[parseInt(digit, 10)] !== undefined ? khmerNumbers[parseInt(digit, 10)] : digit))
    .join('');
};

const formatRecordDate = (dateStr: string) => {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr.split('T')[0] || dateStr;
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  return `${day}/${month}/${year}`;
};

export default function DonationsPage({
  userRole,
  onNavigateTab,
}: {
  userRole?: 'admin' | 'user' | null;
  onNavigateTab?: (tab: 'records' | 'categories' | 'account') => void;
}) {
  const { language, t } = useLanguage();
  const isKm = language === 'km';
  const formatNum = (n: number) => (isKm ? toKhmerNum(n.toLocaleString()) : n.toLocaleString());

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [allDonors, setAllDonors] = useState<DonorGroup[]>([]);
  const [totalRecordsCount, setTotalRecordsCount] = useState(0);
  const [highTierDonors, setHighTierDonors] = useState<HundredKDonor[]>([]);

  const [searchTerm, setSearchTerm] = useState('');
  const [activeView, setActiveView] = useState<'by_type' | 'top_benefactors' | 'high_tier'>('by_type');
  const [selectedTypeKey, setSelectedTypeKey] = useState<string>('all');
  const [sortBy, setSortBy] = useState<'amount' | 'count'>('amount');
  const [expandedDonors, setExpandedDonors] = useState<Record<string, boolean>>({});
  const [displayLimit, setDisplayLimit] = useState(25);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [editingRecord, setEditingRecord] = useState<{
    id: string;
    donor_name: string;
    recorded_name: string;
    amount: number;
    date: string;
    note: string;
    source_name: string;
    source_type: 'category' | 'seil';
  } | null>(null);
  const [editName, setEditName] = useState('');
  const [editAmount, setEditAmount] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editNote, setEditNote] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [editError, setEditError] = useState('');

  const [deletingRecord, setDeletingRecord] = useState<{
    id: string;
    name: string;
    amount: number;
    source_name: string;
    source_type: 'category' | 'seil';
  } | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [toastMessage, setToastMessage] = useState('');

  const fetchAllData = async () => {
    try {
      setLoading(true);
      setError('');
      const [searchRes, hundredKRes] = await Promise.all([
        api.get<SearchResponse>('/api/name-lists/search-donors?q=').catch(() => ({
          total_donors_found: 0,
          total_contributions_found: 0,
          donors: [],
          recent_items: [],
        })),
        api.get100kDonors().catch(() => []),
      ]);
      setAllDonors(Array.isArray(searchRes?.donors) ? searchRes.donors : []);
      setTotalRecordsCount(searchRes?.total_contributions_found || 0);
      setHighTierDonors(Array.isArray(hundredKRes) ? hundredKRes : []);
    } catch (err: any) {
      setError(err.message || (isKm ? 'មិនអាចផ្ទុកទិន្នន័យសប្បុរសជនបានទេ' : 'Failed to load donors'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAllData();
    const onRefreshed = () => fetchAllData();
    window.addEventListener('wsd-data-refreshed', onRefreshed);
    return () => window.removeEventListener('wsd-data-refreshed', onRefreshed);
  }, []);

  useEffect(() => {
    setDisplayLimit(25);
  }, [searchTerm, activeView, selectedTypeKey, sortBy]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (editingRecord && !isSaving) setEditingRecord(null);
        if (deletingRecord && !isDeleting) setDeletingRecord(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editingRecord, deletingRecord, isSaving, isDeleting]);

  const contributionTypes = useMemo<ContributionTypeOption[]>(() => {
    const categoryMap = new Map<string, { label: string; donors: Set<string>; records: number; total: number }>();
    const seilDonors = new Set<string>();
    let seilRecords = 0;
    let seilTotal = 0;
    let grandTotal = 0;

    allDonors.forEach((donor) => {
      grandTotal += donor.total_amount;
      donor.records.forEach((rec) => {
        if (rec.source_type === 'seil') {
          seilDonors.add(donor.name);
          seilRecords += 1;
          seilTotal += rec.amount;
        } else {
          const catKey = `cat:${rec.source_id || rec.source_name}`;
          const existing = categoryMap.get(catKey);
          if (existing) {
            existing.donors.add(donor.name);
            existing.records += 1;
            existing.total += rec.amount;
          } else {
            categoryMap.set(catKey, {
              label: rec.source_name,
              donors: new Set([donor.name]),
              records: 1,
              total: rec.amount,
            });
          }
        }
      });
    });

    const list: ContributionTypeOption[] = [
      {
        key: 'all',
        label: isKm ? 'ប្រភេទទាំងអស់' : 'All Categories',
        sourceType: 'all',
        donorCount: allDonors.length,
        recordCount: totalRecordsCount,
        totalAmount: grandTotal,
      },
    ];

    if (seilRecords > 0) {
      list.push({
        key: 'seil_all',
        label: isKm ? 'បច្ច័យវេនសីល' : 'Seil Offerings',
        sourceType: 'seil_all',
        donorCount: seilDonors.size,
        recordCount: seilRecords,
        totalAmount: seilTotal,
      });
    }

    const sortedCategories = Array.from(categoryMap.entries())
      .map(([key, val]) => ({
        key,
        label: val.label,
        sourceType: 'category' as const,
        donorCount: val.donors.size,
        recordCount: val.records,
        totalAmount: val.total,
      }))
      .sort((a, b) => b.donorCount - a.donorCount || b.totalAmount - a.totalAmount);

    return [...list, ...sortedCategories];
  }, [allDonors, totalRecordsCount, isKm]);

  const selectedTypeMeta = useMemo(
    () => contributionTypes.find((c) => c.key === selectedTypeKey) || contributionTypes[0],
    [contributionTypes, selectedTypeKey]
  );

  const displayedDonors = useMemo<DonorGroup[]>(() => {
    const q = searchTerm.trim().toLowerCase();

    const scoped = allDonors
      .map((donor) => {
        let matchedRecords = donor.records;
        if (activeView === 'by_type' && selectedTypeKey !== 'all') {
          if (selectedTypeKey === 'seil_all') {
            matchedRecords = donor.records.filter((r) => r.source_type === 'seil');
          } else if (selectedTypeKey.startsWith('cat:')) {
            const target = selectedTypeKey.slice(4);
            matchedRecords = donor.records.filter(
              (r) => r.source_type === 'category' && (r.source_id === target || r.source_name === target)
            );
          }
        }

        if (matchedRecords.length === 0) return null;

        if (q) {
          const donorMatch =
            donor.name.toLowerCase().includes(q) ||
            donor.locations.some((loc) => loc.toLowerCase().includes(q));
          const recordMatch = matchedRecords.some(
            (r) =>
              (r.name || '').toLowerCase().includes(q) ||
              (r.note || '').toLowerCase().includes(q) ||
              (r.source_name || '').toLowerCase().includes(q)
          );
          if (!donorMatch && !recordMatch) return null;
        }

        const scopedTotal = matchedRecords.reduce((sum, r) => sum + (Number(r.amount) || 0), 0);
        const scopedLocations = Array.from(new Set(matchedRecords.map((r) => r.note).filter(Boolean)));

        return {
          name: donor.name,
          total_amount: scopedTotal,
          contributions_count: matchedRecords.length,
          locations: scopedLocations.length > 0 ? scopedLocations : donor.locations,
          records: matchedRecords,
        } as DonorGroup;
      })
      .filter((d): d is DonorGroup => d !== null);

    scoped.sort((a, b) => {
      if (sortBy === 'count') {
        if (b.contributions_count !== a.contributions_count) {
          return b.contributions_count - a.contributions_count;
        }
        return b.total_amount - a.total_amount;
      }
      if (b.total_amount !== a.total_amount) {
        return b.total_amount - a.total_amount;
      }
      return b.contributions_count - a.contributions_count;
    });

    return scoped;
  }, [allDonors, activeView, selectedTypeKey, searchTerm, sortBy]);

  const filteredHighTier = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return highTierDonors;
    return highTierDonors.filter(
      (d) =>
        (d.name || '').toLowerCase().includes(q) ||
        (d.category_name || '').toLowerCase().includes(q)
    );
  }, [highTierDonors, searchTerm]);

  const displayedTotalAmount = useMemo(
    () => displayedDonors.reduce((sum, d) => sum + d.total_amount, 0),
    [displayedDonors]
  );

  const highTierTotalAmount = useMemo(
    () => filteredHighTier.reduce((sum, d) => sum + (Number(d.amount) || 0), 0),
    [filteredHighTier]
  );

  const toggleDonorExpand = (name: string) => {
    setExpandedDonors((prev) => ({
      ...prev,
      [name]: !prev[name],
    }));
  };

  const handleCopyDonor = (donor: DonorGroup) => {
    const lines = [
      `វត្តស្នាយដួច - ព័ត៌មានសប្បុរសជន`,
      `ឈ្មោះ៖ ${donor.name}`,
      donor.locations.length > 0 ? `ទីកន្លែង៖ ${donor.locations.join(', ')}` : '',
      `បច្ច័យសរុប៖ ${donor.total_amount.toLocaleString()} ៛ (${donor.contributions_count} លើក)`,
      `--- កំណត់ត្រាលម្អិត ---`,
      ...donor.records.map((r) => {
        const d = r.date ? r.date.split('T')[0] : '';
        return `• ${d} | ${r.source_name}៖ ${r.amount.toLocaleString()} ៛ ${r.note ? `(${r.note})` : ''}`;
      }),
    ].filter(Boolean);

    navigator.clipboard.writeText(lines.join('\n')).catch(() => {});
    setCopiedKey(donor.name);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const handleOpenEdit = (
    rec: {
      id: string;
      name?: string;
      amount: number;
      date?: string;
      note?: string;
      source_name: string;
      source_type: 'category' | 'seil';
    },
    donorName: string
  ) => {
    const effectiveName = rec.name || donorName;
    setEditingRecord({
      id: rec.id,
      donor_name: donorName,
      recorded_name: effectiveName,
      amount: rec.amount,
      date: rec.date ? rec.date.split('T')[0] : '',
      note: rec.note || '',
      source_name: rec.source_name,
      source_type: rec.source_type,
    });
    setEditName(effectiveName);
    setEditAmount(rec.amount.toString());
    setEditDate(rec.date ? rec.date.split('T')[0] : '');
    setEditNote(rec.note || '');
    setEditError('');
  };

  const handleSaveEdit = async () => {
    if (!editingRecord) return;
    if (!editName.trim()) {
      setEditError(isKm ? 'សូមបញ្ចូលឈ្មោះសប្បុរសជន' : 'Please enter donor name');
      return;
    }
    const amt = parseFloat(editAmount);
    if (isNaN(amt) || amt <= 0) {
      setEditError(isKm ? 'សូមបញ្ចូលចំនួនបច្ច័យត្រឹមត្រូវ' : 'Please enter a valid amount');
      return;
    }

    setIsSaving(true);
    setEditError('');

    try {
      if (editingRecord.source_type === 'category') {
        const payload: any = {
          name: editName.trim(),
          amount: amt,
          note: editNote.trim() || null,
        };
        if (editDate) {
          payload.created_at = new Date(editDate).toISOString();
        }
        await api.updateNameListRecord(editingRecord.id, payload);
      } else {
        const payload: any = {
          description: editName.trim(),
          amount: amt,
          note: editNote.trim() || null,
        };
        if (editDate) {
          payload.record_date = editDate;
        }
        await api.updateFinancialRecord(editingRecord.id, payload);
      }

      setEditingRecord(null);
      playSuccessSound();
      setToastMessage(isKm ? 'បានកែប្រែកំណត់ត្រាដោយជោគជ័យ' : 'Record updated successfully');
      setTimeout(() => setToastMessage(''), 3500);
      await fetchAllData();
      window.dispatchEvent(new Event('wsd-data-refreshed'));
    } catch (err: any) {
      playFailSound();
      setEditError(err.message || (isKm ? 'មិនអាចកែប្រែបានទេ' : 'Failed to update record.'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleOpenDelete = (
    rec: {
      id: string;
      name?: string;
      amount: number;
      source_name: string;
      source_type: 'category' | 'seil';
    },
    donorName: string
  ) => {
    setDeletingRecord({
      id: rec.id,
      name: rec.name || donorName,
      amount: rec.amount,
      source_name: rec.source_name,
      source_type: rec.source_type,
    });
    setDeleteError('');
  };

  const handleConfirmDelete = async () => {
    if (!deletingRecord) return;
    setIsDeleting(true);
    setDeleteError('');
    try {
      if (deletingRecord.source_type === 'category') {
        await api.deleteNameListRecord(deletingRecord.id);
      } else {
        await api.deleteFinancialRecord(deletingRecord.id);
      }
      setDeletingRecord(null);
      playSuccessSound();
      setToastMessage(isKm ? 'បានលុបកំណត់ត្រាដោយជោគជ័យ' : 'Record deleted successfully');
      setTimeout(() => setToastMessage(''), 3500);
      await fetchAllData();
      window.dispatchEvent(new Event('wsd-data-refreshed'));
    } catch (err: any) {
      playFailSound();
      setDeleteError(err.message || (isKm ? 'មិនអាចលុបបានទេ' : 'Failed to delete record.'));
    } finally {
      setIsDeleting(false);
    }
  };

  if (loading && allDonors.length === 0) {
    return <LoadingScreen />;
  }

  const showCategorySidebar = activeView === 'by_type' && contributionTypes.length > 1;

  return (
    <div className="w-full max-w-6xl mx-auto flex flex-col pb-10 md:pb-6 font-battambang transition-colors duration-200">
      <div className="w-full space-y-5">
        {/* 1. Curved Emerald Mobile Backdrop + Floating Summary Card */}
        <div className="relative -mx-3.5 -mt-4 px-3.5 pt-2.5 pb-1 md:mx-0 md:mt-0 md:px-0 md:pt-1 md:pb-0">
          <EmeraldHeaderBackdrop heightClassName="h-[calc(62%+18rem)]" />

          {error && (
            <div className="relative z-10 mb-3 bg-red-50 dark:bg-red-950/30 text-[#982B2B] dark:text-red-300 px-4 py-3 rounded-2xl text-sm border border-red-200 dark:border-red-900/50">
              {error}
            </div>
          )}

          <section className="relative z-10 app-card rounded-[20px] p-4 sm:p-6">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div className="space-y-1 max-w-2xl">
              <p className="text-[11.5px] font-semibold text-[#0A7355] dark:text-[#34D399]">
                {isKm ? 'បញ្ជីកិត្តិយសសប្បុរសជន · វត្តស្នាយដួច' : 'Benefactor Honor Roll · Wat Snay Duoc'}
              </p>
              <h2 className="hidden md:block font-title text-xl sm:text-2xl text-[#0F1F1B] dark:text-white leading-snug text-balance">
                {isKm ? 'សប្បុរសជន និងការចូលរួមបរិច្ចាគ' : 'Monastery Benefactors & Donations'}
              </h2>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
                {isKm
                  ? 'សូមអនុមោទនាចំពោះសទ្ធាជ្រះថ្លារបស់សប្បុរសជនទាំងអស់ ដែលបានរួមចំណែកក្នុងកិច្ចការបុណ្យ និងការកសាងវត្ត'
                  : 'Honoring benefactors across ceremonies, Seil offerings, and monastery development projects.'}
              </p>
            </div>

            <div className="grid grid-cols-3 divide-x divide-slate-100 dark:divide-white/[0.06] pt-3.5 lg:pt-0 border-t lg:border-t-0 border-slate-100 dark:border-white/[0.06] lg:min-w-[330px] text-center">
              <div className="px-2.5">
                <div className="font-rajdhani font-bold text-xl sm:text-2xl text-[#0F1F1B] dark:text-white tabular-nums leading-tight">
                  {formatNum(allDonors.length)}
                </div>
                <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5 whitespace-nowrap">
                  {isKm ? 'សប្បុរសជន' : 'Donors'}
                </div>
              </div>
              <div className="px-2.5">
                <div className="font-rajdhani font-bold text-xl sm:text-2xl text-[#0A7355] dark:text-[#34D399] tabular-nums leading-tight">
                  {formatNum(Math.max(0, contributionTypes.length - 1))}
                </div>
                <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5 whitespace-nowrap">
                  {isKm ? 'ប្រភេទបរិច្ចាគ' : 'Categories'}
                </div>
              </div>
              <div className="px-2.5">
                <div className="font-rajdhani font-bold text-xl sm:text-2xl text-[#0F1F1B] dark:text-white tabular-nums leading-tight">
                  {formatNum(totalRecordsCount)}
                </div>
                <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5 whitespace-nowrap">
                  {isKm ? 'កំណត់ត្រាសរុប' : 'Records'}
                </div>
              </div>
            </div>
          </div>
          </section>
        </div>

        {/* 2. Unified Directory Container */}
        <section className="app-card rounded-[20px] overflow-hidden">
          {/* Primary Navigation Tabs */}
          <div className="border-b border-slate-100 dark:border-white/[0.07] px-4 sm:px-6 flex items-center gap-5 sm:gap-7 overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => {
                setActiveView('by_type');
                setSortBy('amount');
              }}
              className={`min-h-[48px] flex items-center gap-2 text-sm font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                activeView === 'by_type'
                  ? 'border-[#0A7355] text-[#0A7355] dark:border-[#34D399] dark:text-[#34D399]'
                  : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-[#0F1F1B] dark:hover:text-slate-200'
              }`}
            >
              <Layers className="w-4 h-4 shrink-0" />
              <span>{isKm ? 'បញ្ជីសប្បុរសជន' : 'Benefactors'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveView('top_benefactors');
                setSortBy('count');
              }}
              className={`min-h-[48px] flex items-center gap-2 text-sm font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                activeView === 'top_benefactors'
                  ? 'border-[#0A7355] text-[#0A7355] dark:border-[#34D399] dark:text-[#34D399]'
                  : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-[#0F1F1B] dark:hover:text-slate-200'
              }`}
            >
              <Award className="w-4 h-4 shrink-0" />
              <span>{t('dashboard_top_benefactors')}</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveView('high_tier')}
              className={`min-h-[48px] flex items-center gap-2 text-sm font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                activeView === 'high_tier'
                  ? 'border-[#0A7355] text-[#0A7355] dark:border-[#34D399] dark:text-[#34D399]'
                  : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-[#0F1F1B] dark:hover:text-slate-200'
              }`}
            >
              <BiDonateHeart className="w-[18px] h-[18px] stroke-none stroke-0 shrink-0" />
              <span>{t('dashboard_high_donors')}</span>
              <span className="text-xs font-rajdhani font-semibold opacity-70 tabular-nums">
                ({isKm ? toKhmerNum(highTierDonors.length) : highTierDonors.length})
              </span>
            </button>
          </div>

          {/* Streamlined Search + Filter + Sort Toolbar */}
          <div className="p-4 sm:px-6 sm:py-4 border-b border-slate-100 dark:border-white/[0.07] space-y-3">
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
              {/* Search Field */}
              <div className="relative flex-1 flex items-center">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder={
                    isKm
                      ? 'ស្វែងរកឈ្មោះសប្បុរសជន ទីកន្លែង ឬឈ្មោះបញ្ជី...'
                      : 'Search donor name, location, or project...'
                  }
                  className="w-full h-11 pl-10 pr-10 text-sm bg-[#F2F6F5] dark:bg-[#0A1311] border border-emerald-950/[0.08] dark:border-white/[0.08] rounded-xl text-[#0F1F1B] dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-[#0A7355] dark:focus:border-[#34D399] transition-colors font-battambang"
                />
                {searchTerm && (
                  <button
                    type="button"
                    onClick={() => setSearchTerm('')}
                    aria-label={isKm ? 'សម្អាត' : 'Clear'}
                    className="absolute right-2 min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-400 hover:text-[#0F1F1B] dark:hover:text-white cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              {/* Mobile Category Selector (hidden on lg where desktop sidebar handles it) */}
              {showCategorySidebar && (
                <div className="lg:hidden relative">
                  <select
                    aria-label={isKm ? 'ប្រភេទនៃការចូលរួមបរិច្ចាគ' : 'Contribution type'}
                    value={selectedTypeKey}
                    onChange={(e) => setSelectedTypeKey(e.target.value)}
                    className="w-full sm:w-56 h-11 px-3.5 text-sm bg-[#F2F6F5] dark:bg-[#0A1311] border border-emerald-950/[0.08] dark:border-white/[0.08] rounded-xl text-[#0F1F1B] dark:text-white focus:outline-none focus:border-[#0A7355] dark:focus:border-[#34D399] cursor-pointer font-battambang"
                  >
                    {contributionTypes.map((opt) => (
                      <option key={opt.key} value={opt.key}>
                        {opt.label} ({isKm ? toKhmerNum(opt.donorCount) : opt.donorCount})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Sort Segmented Control */}
              {activeView !== 'high_tier' && (
                <div className="inline-flex items-center h-11 p-1 rounded-xl bg-[#F2F6F5] dark:bg-[#0A1311] border border-emerald-950/[0.08] dark:border-white/[0.08] shrink-0">
                  <button
                    type="button"
                    onClick={() => setSortBy('amount')}
                    className={`h-full px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                      sortBy === 'amount'
                        ? 'bg-white dark:bg-[#192F28] text-[#0F1F1B] dark:text-white shadow-xs'
                        : 'text-slate-500 dark:text-slate-400 hover:text-[#0F1F1B] dark:hover:text-slate-200'
                    }`}
                  >
                    <ArrowUpDown className="w-3.5 h-3.5 shrink-0 opacity-75" />
                    <span>{t('dashboard_sort_amount')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSortBy('count')}
                    className={`h-full px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      sortBy === 'count'
                        ? 'bg-white dark:bg-[#192F28] text-[#0F1F1B] dark:text-white shadow-xs'
                        : 'text-slate-500 dark:text-slate-400 hover:text-[#0F1F1B] dark:hover:text-slate-200'
                    }`}
                  >
                    {t('dashboard_sort_count')}
                  </button>
                </div>
              )}
            </div>

            {/* Quiet Contextual Summary Strip */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                {activeView === 'high_tier' ? (
                  <>
                    <span>
                      {isKm ? 'បង្ហាញ ' : 'Showing '}
                      <strong className="font-rajdhani tabular-nums text-[#0F1F1B] dark:text-white">
                        {formatNum(filteredHighTier.length)}
                      </strong>
                      {isKm ? ' នាក់' : ' donors'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {isKm ? 'បច្ច័យសរុប ' : 'Total '}
                      <strong className="font-rajdhani tabular-nums text-[#0A7355] dark:text-[#34D399]">
                        ៛ {formatNum(highTierTotalAmount)}
                      </strong>
                    </span>
                  </>
                ) : (
                  <>
                    {activeView === 'by_type' && selectedTypeMeta && selectedTypeMeta.key !== 'all' && (
                      <>
                        <span className="font-semibold text-[#0F1F1B] dark:text-white">
                          {selectedTypeMeta.label}
                        </span>
                        <span aria-hidden="true">·</span>
                      </>
                    )}
                    <span>
                      <strong className="font-rajdhani tabular-nums text-[#0F1F1B] dark:text-white">
                        {formatNum(displayedDonors.length)}
                      </strong>{' '}
                      {isKm ? 'នាក់' : 'donors'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {isKm ? 'បច្ច័យសរុប ' : 'Total '}
                      <strong className="font-rajdhani tabular-nums text-[#0A7355] dark:text-[#34D399]">
                        ៛ {formatNum(displayedTotalAmount)}
                      </strong>
                    </span>
                  </>
                )}
              </div>

              {(searchTerm || (activeView === 'by_type' && selectedTypeKey !== 'all')) && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchTerm('');
                    setSelectedTypeKey('all');
                  }}
                  className="text-xs font-semibold text-[#0A7355] dark:text-[#34D399] hover:underline cursor-pointer"
                >
                  {isKm ? 'បង្ហាញទាំងអស់' : 'Reset filters'}
                </button>
              )}
            </div>
          </div>

          {/* Main Content Body */}
          {activeView !== 'high_tier' ? (
            <div className={showCategorySidebar ? 'grid grid-cols-1 lg:grid-cols-12' : 'w-full'}>
              {/* Desktop Category Index Sidebar */}
              {showCategorySidebar && (
                <aside className="hidden lg:block lg:col-span-4 border-r border-slate-100 dark:border-white/[0.07] bg-emerald-50/25 dark:bg-[#0A1311]/30">
                  <div className="px-5 py-3 border-b border-slate-100 dark:border-white/[0.07]">
                    <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                      {isKm ? 'ប្រភេទនៃការចូលរួមបរិច្ចាគ' : 'Contribution Categories'}
                    </h3>
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-white/[0.05] max-h-[640px] overflow-y-auto">
                    {contributionTypes.map((opt) => {
                      const isSelected = selectedTypeKey === opt.key;
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => setSelectedTypeKey(opt.key)}
                          className={`w-full text-left px-5 py-3 transition-colors cursor-pointer flex items-center justify-between gap-3 ${
                            isSelected
                              ? 'bg-white dark:bg-[#111F1B] text-[#0A7355] dark:text-[#34D399] font-semibold'
                              : 'text-slate-600 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-[#111F1B]/60'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="text-[13.5px] truncate leading-snug">{opt.label}</div>
                            <div className="text-[11px] text-slate-400 dark:text-slate-400 font-rajdhani tabular-nums mt-0.5">
                              ៛ {formatNum(opt.totalAmount)}
                            </div>
                          </div>
                          <span
                            className={`text-xs font-rajdhani font-semibold tabular-nums shrink-0 ${
                              isSelected
                                ? 'text-[#0A7355] dark:text-[#34D399]'
                                : 'text-slate-400 dark:text-slate-500'
                            }`}
                          >
                            {isKm ? toKhmerNum(opt.donorCount) : opt.donorCount}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </aside>
              )}

              {/* Benefactor Ledger List */}
              <div className={showCategorySidebar ? 'lg:col-span-8' : 'w-full'}>
                {displayedDonors.length === 0 ? (
                  <div className="py-16 px-6 text-center">
                    <User className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto mb-2.5" />
                    <p className="text-sm text-slate-500 dark:text-slate-400">
                      {searchTerm
                        ? isKm
                          ? `រកមិនឃើញសប្បុរសជនឈ្មោះ «${searchTerm}» ឡើយ`
                          : `No donors found matching "${searchTerm}".`
                        : t('common_no_data')}
                    </p>
                    {(searchTerm || selectedTypeKey !== 'all') && (
                      <button
                        type="button"
                        onClick={() => {
                          setSearchTerm('');
                          setSelectedTypeKey('all');
                        }}
                        className="mt-3 text-xs sm:text-sm font-semibold text-[#0A7355] dark:text-[#34D399] hover:underline cursor-pointer"
                      >
                        {isKm ? 'បង្ហាញសប្បុរសជនទាំងអស់' : 'Show all donors'}
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-white/[0.06]">
                    {displayedDonors.slice(0, displayLimit).map((donor, index) => {
                      const isExpanded = !!expandedDonors[donor.name];
                      const isCopied = copiedKey === donor.name;
                      const uniqueSources = Array.from(new Set(donor.records.map((r) => r.source_name)));
                      const rankColor =
                        index === 0
                          ? 'text-[#D99316] dark:text-[#FBBF24] font-bold'
                          : index === 1
                          ? 'text-[#0A7355] dark:text-[#34D399] font-bold'
                          : index === 2
                          ? 'text-slate-700 dark:text-slate-300 font-semibold'
                          : 'text-slate-400 dark:text-slate-500 font-medium';

                      return (
                        <div key={donor.name}>
                          <div
                            onClick={() => toggleDonorExpand(donor.name)}
                            role="button"
                            tabIndex={0}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                toggleDonorExpand(donor.name);
                              }
                            }}
                            className="min-h-[64px] flex items-center justify-between gap-3 px-4 sm:px-6 py-3.5 hover:bg-slate-50/80 dark:hover:bg-white/[0.03] transition-colors cursor-pointer select-none"
                          >
                            <div className="flex items-start gap-3 min-w-0 flex-1">
                              <span
                                className={`w-6 shrink-0 text-right text-sm font-rajdhani tabular-nums pt-0.5 ${rankColor}`}
                              >
                                {isKm ? toKhmerNum(index + 1) : index + 1}
                              </span>

                              <div className="min-w-0 flex-1">
                                <div className="font-semibold text-[15px] text-[#12323A] dark:text-white leading-snug truncate">
                                  {donor.name}
                                </div>

                                <div className="flex items-center gap-1.5 mt-0.5 text-xs text-[#6B7477] dark:text-slate-400 flex-wrap">
                                  <span className="whitespace-nowrap">
                                    <span className="font-rajdhani font-semibold tabular-nums text-[#163F48] dark:text-[#E2BD42]">
                                      {isKm ? toKhmerNum(donor.contributions_count) : donor.contributions_count}
                                    </span>{' '}
                                    {isKm ? 'លើក' : 'times'}
                                  </span>

                                  {uniqueSources.length > 0 && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span className="truncate max-w-[180px] sm:max-w-[300px]">
                                        {uniqueSources[0]}
                                        {uniqueSources.length > 1
                                          ? isKm
                                            ? ` +${toKhmerNum(uniqueSources.length - 1)}`
                                            : ` +${uniqueSources.length - 1}`
                                          : ''}
                                      </span>
                                    </>
                                  )}

                                  {donor.locations.length > 0 && (
                                    <>
                                      <span aria-hidden="true" className="hidden sm:inline">
                                        ·
                                      </span>
                                      <span className="hidden sm:inline-flex items-center gap-1 truncate max-w-[180px]">
                                        <MapPin className="w-3 h-3 shrink-0 opacity-75" />
                                        <span className="truncate">{donor.locations[0]}</span>
                                      </span>
                                    </>
                                  )}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <span className="text-[15px] font-bold text-[#163F48] dark:text-[#E2BD42] font-rajdhani tabular-nums whitespace-nowrap">
                                ៛ {formatNum(donor.total_amount)}
                              </span>
                              <span className="w-7 h-7 flex items-center justify-center text-[#8A9497] dark:text-slate-500">
                                {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                              </span>
                            </div>
                          </div>

                          {/* Expandable Contribution Details */}
                          {isExpanded && (
                            <div className="px-4 sm:px-6 pb-4 pt-3 border-t border-[#EFECE4] dark:border-teal-900/40 bg-[#FAF8F4]/70 dark:bg-[#0B171B]/40">
                              <div className="flex items-center justify-between gap-2 mb-2.5 pl-9">
                                <div className="flex flex-wrap items-center gap-2 text-xs text-[#6B7477] dark:text-slate-400">
                                  <span className="font-semibold text-[#12323A] dark:text-slate-200">
                                    {isKm ? 'ប្រវត្តិចូលរួមលម្អិត' : 'Contribution Details'}
                                  </span>
                                  {donor.locations.length > 0 && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span className="inline-flex items-center gap-1">
                                        <MapPin className="w-3 h-3 shrink-0" />
                                        <span>{donor.locations.join(', ')}</span>
                                      </span>
                                    </>
                                  )}
                                </div>

                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleCopyDonor(donor);
                                  }}
                                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#163F48] dark:text-[#E2BD42] hover:underline cursor-pointer shrink-0 py-1"
                                >
                                  {isCopied ? (
                                    <>
                                      <Check className="w-3.5 h-3.5" />
                                      <span>{isKm ? 'បានចម្លង' : 'Copied'}</span>
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="w-3.5 h-3.5" />
                                      <span>{isKm ? 'ចម្លង' : 'Copy'}</span>
                                    </>
                                  )}
                                </button>
                              </div>

                              <div className="divide-y divide-dashed divide-[#E5E0D5] dark:divide-teal-900/40 pl-9">
                                {donor.records.map((rec, rIdx) => (
                                  <div
                                    key={rec.id || rIdx}
                                    className="flex items-center justify-between gap-3 py-2.5 text-xs sm:text-sm"
                                  >
                                    <div className="min-w-0 flex-1">
                                      <p className="font-medium text-[#12323A] dark:text-slate-100 truncate">
                                        {rec.source_name}
                                        {rec.name && rec.name !== donor.name && (
                                          <span className="ml-1.5 text-xs text-[#6B7477] dark:text-slate-400 font-normal">
                                            ({rec.name})
                                          </span>
                                        )}
                                      </p>
                                      <div className="flex items-center gap-2 text-[11.5px] text-[#7D878A] dark:text-slate-400 mt-0.5 flex-wrap">
                                        <span className="inline-flex items-center gap-1 font-rajdhani tabular-nums">
                                          <Calendar className="w-3 h-3 shrink-0" />
                                          <span>{formatRecordDate(rec.date) || '—'}</span>
                                        </span>
                                        {rec.note && (
                                          <>
                                            <span aria-hidden="true">·</span>
                                            <span className="truncate max-w-[200px] sm:max-w-xs">{rec.note}</span>
                                          </>
                                        )}
                                        {rec.is_cross_listed && (
                                          <>
                                            <span aria-hidden="true">·</span>
                                            <span className="text-[#9A7B1C] dark:text-[#E2BD42]">
                                              {rec.cross_listed_info ||
                                                (isKm
                                                  ? 'កត់ត្រាស្ទួន (រាប់តែម្ដង)'
                                                  : 'Cross-listed (counted once)')}
                                            </span>
                                          </>
                                        )}
                                      </div>
                                    </div>

                                    <div className="shrink-0 flex items-center gap-2">
                                      <span className="font-semibold text-[#163F48] dark:text-[#E2BD42] font-rajdhani tabular-nums whitespace-nowrap">
                                        ៛ {formatNum(rec.amount)}
                                      </span>
                                      {userRole === 'admin' && (
                                        <div className="flex items-center gap-0.5 pl-2 border-l border-[#E5E0D5] dark:border-teal-900/50">
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              handleOpenEdit(rec, donor.name);
                                            }}
                                            className="min-w-[34px] min-h-[34px] flex items-center justify-center text-[#163F48] dark:text-[#E2BD42] hover:opacity-70 cursor-pointer"
                                            title={isKm ? 'កែប្រែ' : 'Edit'}
                                          >
                                            <Pencil className="w-3.5 h-3.5" />
                                          </button>
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              handleOpenDelete(rec, donor.name);
                                            }}
                                            className="min-w-[34px] min-h-[34px] flex items-center justify-center text-[#982B2B] dark:text-red-400 hover:opacity-70 cursor-pointer"
                                            title={isKm ? 'លុប' : 'Delete'}
                                          >
                                            <Trash2 className="w-3.5 h-3.5" />
                                          </button>
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {displayedDonors.length > displayLimit && (
                  <div className="py-4 px-6 text-center border-t border-[#EFECE4] dark:border-teal-900/40">
                    <button
                      type="button"
                      onClick={() => setDisplayLimit((prev) => prev + 30)}
                      className="min-h-[40px] px-5 text-xs sm:text-sm font-semibold text-[#163F48] dark:text-[#E2BD42] hover:underline cursor-pointer"
                    >
                      {isKm
                        ? `បង្ហាញបន្ថែម (${toKhmerNum(displayedDonors.length - displayLimit)} នាក់ទៀត)`
                        : `Show More (${displayedDonors.length - displayLimit} remaining)`}
                    </button>
                  </div>
                )}
              </div>
            </div>
          ) : (
            /* High-Tier Donors Ledger (Public & Transparent — amounts always visible) */
            <div>
              {filteredHighTier.length === 0 ? (
                <div className="py-16 px-6 text-center text-[#7D878A] dark:text-slate-500 text-sm">
                  {t('common_no_data')}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2">
                  {filteredHighTier.slice(0, displayLimit).map((donor, index) => (
                    <div
                      key={donor.id || index}
                      className="min-h-[64px] flex items-center justify-between gap-3 px-4 sm:px-6 py-3.5 hover:bg-[#FAF8F4] dark:hover:bg-teal-950/30 transition-colors border-b border-[#EFECE4] dark:border-teal-900/40 md:odd:border-r"
                    >
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <span
                          className={`w-6 shrink-0 text-right text-sm font-rajdhani tabular-nums pt-0.5 ${
                            index < 3
                              ? 'text-[#9A7B1C] dark:text-[#E2BD42] font-bold'
                              : 'text-[#8A9497] dark:text-slate-500 font-medium'
                          }`}
                        >
                          {isKm ? toKhmerNum(index + 1) : index + 1}
                        </span>
                        <div className="min-w-0 flex-1">
                          <span className="font-semibold text-[15px] text-[#12323A] dark:text-white block leading-snug truncate">
                            {donor.name}
                          </span>
                          <span className="text-xs text-[#6B7477] dark:text-slate-400 block mt-0.5 truncate">
                            {donor.category_name}
                          </span>
                        </div>
                      </div>

                      <div className="shrink-0 flex items-center gap-2">
                        <span className="text-[15px] font-bold text-[#163F48] dark:text-[#E2BD42] font-rajdhani tabular-nums whitespace-nowrap">
                          ៛ {formatNum(donor.amount)}
                        </span>
                        {userRole === 'admin' && (
                          <div className="flex items-center gap-0.5 pl-2 border-l border-[#E5E0D5] dark:border-teal-900/50">
                            <button
                              type="button"
                              onClick={() =>
                                handleOpenEdit(
                                  {
                                    id: donor.id,
                                    name: donor.name,
                                    amount: donor.amount,
                                    source_name: donor.category_name,
                                    source_type: donor.source_type || 'category',
                                  },
                                  donor.name
                                )
                              }
                              className="min-w-[34px] min-h-[34px] flex items-center justify-center text-[#163F48] dark:text-[#E2BD42] hover:opacity-70 cursor-pointer"
                              title={isKm ? 'កែប្រែ' : 'Edit'}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                handleOpenDelete(
                                  {
                                    id: donor.id,
                                    name: donor.name,
                                    amount: donor.amount,
                                    source_name: donor.category_name,
                                    source_type: donor.source_type || 'category',
                                  },
                                  donor.name
                                )
                              }
                              className="min-w-[34px] min-h-[34px] flex items-center justify-center text-[#982B2B] dark:text-red-400 hover:opacity-70 cursor-pointer"
                              title={isKm ? 'លុប' : 'Delete'}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {filteredHighTier.length > displayLimit && (
                <div className="py-4 px-6 text-center border-t border-[#EFECE4] dark:border-teal-900/40">
                  <button
                    type="button"
                    onClick={() => setDisplayLimit((prev) => prev + 30)}
                    className="min-h-[40px] px-5 text-xs sm:text-sm font-semibold text-[#163F48] dark:text-[#E2BD42] hover:underline cursor-pointer"
                  >
                    {isKm
                      ? `បង្ហាញបន្ថែម (${toKhmerNum(filteredHighTier.length - displayLimit)} នាក់ទៀត)`
                      : `Show More (${filteredHighTier.length - displayLimit} remaining)`}
                  </button>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Admin Edit Record Modal (Native Bottom Sheet on mobile) */}
        {editingRecord && (
          <div
            onClick={() => !isSaving && setEditingRecord(null)}
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-[#031F18]/55 dark:bg-black/65 backdrop-blur-md"
          >
            <div
              className="bg-white/98 dark:bg-[#111F1B]/98 backdrop-blur-xl border-t sm:border border-emerald-950/[0.08] dark:border-emerald-400/15 rounded-t-[28px] sm:rounded-[24px] w-full sm:max-w-lg shadow-2xl overflow-hidden pb-[env(safe-area-inset-bottom)]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="sm:hidden flex justify-center pt-2.5 pb-1">
                <span className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-600" />
              </div>
              <div className="px-5 py-3.5 sm:py-4 border-b border-[#EFECE4] dark:border-white/[0.07] flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Pencil className="w-4 h-4 text-[#163F48] dark:text-[#E2BD42]" />
                  <h3 className="text-base font-semibold text-[#12323A] dark:text-white">
                    {isKm ? 'កែប្រែកំណត់ត្រាបច្ច័យ' : 'Edit Contribution Record'}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingRecord(null)}
                  className="min-w-[36px] min-h-[36px] flex items-center justify-center text-gray-400 hover:text-[#12323A] dark:hover:text-slate-200 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-5 space-y-4">
                <div className="text-xs text-[#5C6669] dark:text-slate-300 flex items-center justify-between pb-2.5 border-b border-[#EFECE4] dark:border-teal-900/40">
                  <span className="truncate pr-2">
                    {isKm ? 'ប្រភពបញ្ជី៖ ' : 'Source: '}
                    <strong className="text-[#12323A] dark:text-white font-medium">{editingRecord.source_name}</strong>
                  </span>
                  {onNavigateTab && (
                    <button
                      type="button"
                      onClick={() => {
                        const dest = editingRecord.source_type === 'category' ? 'categories' : 'records';
                        setEditingRecord(null);
                        onNavigateTab(dest);
                      }}
                      className="inline-flex items-center gap-1 text-[#163F48] dark:text-[#E2BD42] hover:underline cursor-pointer shrink-0"
                    >
                      <span>{isKm ? 'បើកបញ្ជីដើម' : 'Open List'}</span>
                      <ExternalLink className="w-3 h-3" />
                    </button>
                  )}
                </div>

                {editError && (
                  <div className="p-3 text-xs text-[#982B2B] dark:text-red-400 border border-red-200 dark:border-red-900/50 rounded-xl flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{editError}</span>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-[#12323A] dark:text-slate-300 mb-1.5">
                    {isKm ? 'ឈ្មោះសប្បុរសជន / អ្នកចូលរួម' : 'Donor Name'} <span className="text-[#982B2B]">*</span>
                  </label>
                  <input
                    type="text"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-[#0B171B] border border-[#EAE6DC] dark:border-teal-900/50 rounded-xl focus:outline-none focus:border-[#163F48] dark:focus:border-[#E2BD42] text-[#12323A] dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#12323A] dark:text-slate-300 mb-1.5">
                    {isKm ? 'ចំនួនបច្ច័យ (ប្រាក់រៀល ៛)' : 'Amount (KHR ៛)'} <span className="text-[#982B2B]">*</span>
                  </label>
                  <div className="relative">
                    <input
                      type="number"
                      min="0"
                      step="100"
                      value={editAmount}
                      onChange={(e) => setEditAmount(e.target.value)}
                      className="w-full pl-3.5 pr-10 py-2.5 text-sm bg-white dark:bg-[#0B171B] border border-[#EAE6DC] dark:border-teal-900/50 rounded-xl focus:outline-none focus:border-[#163F48] dark:focus:border-[#E2BD42] font-rajdhani font-semibold text-[#12323A] dark:text-white"
                    />
                    <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-bold text-[#7D878A]">
                      ៛
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-semibold text-[#12323A] dark:text-slate-300 mb-1.5">
                      {isKm ? 'កាលបរិច្ឆេទ' : 'Date'}
                    </label>
                    <input
                      type="date"
                      value={editDate}
                      onChange={(e) => setEditDate(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-[#0B171B] border border-[#EAE6DC] dark:border-teal-900/50 rounded-xl focus:outline-none focus:border-[#163F48] dark:focus:border-[#E2BD42] font-rajdhani text-[#12323A] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#12323A] dark:text-slate-300 mb-1.5">
                      {isKm ? 'កំណត់ចំណាំ / ទីលំនៅ' : 'Note / Location'}
                    </label>
                    <input
                      type="text"
                      value={editNote}
                      onChange={(e) => setEditNote(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-[#0B171B] border border-[#EAE6DC] dark:border-teal-900/50 rounded-xl focus:outline-none focus:border-[#163F48] dark:focus:border-[#E2BD42] text-[#12323A] dark:text-white"
                    />
                  </div>
                </div>
              </div>

              <div className="px-5 py-3.5 border-t border-[#EFECE4] dark:border-teal-900/40 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setEditingRecord(null)}
                  disabled={isSaving}
                  className="px-4 py-2 text-sm font-medium text-[#6B7477] dark:text-slate-300 hover:text-[#12323A] dark:hover:text-white cursor-pointer"
                >
                  {isKm ? 'បោះបង់' : 'Cancel'}
                </button>
                <button
                  type="button"
                  onClick={handleSaveEdit}
                  disabled={isSaving}
                  className="px-5 py-2 text-sm font-medium text-white bg-[#163F48] hover:bg-[#12323A] transition-colors rounded-xl flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {isSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>{isKm ? 'រក្សាទុក' : 'Save'}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Admin Delete Record Modal (Native Bottom Sheet on mobile) */}
        {deletingRecord && (
          <div
            onClick={() => !isDeleting && setDeletingRecord(null)}
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-[#031F18]/55 dark:bg-black/65 backdrop-blur-md"
          >
            <div
              className="bg-white/98 dark:bg-[#111F1B]/98 backdrop-blur-xl border-t sm:border border-emerald-950/[0.08] dark:border-emerald-400/15 rounded-t-[28px] sm:rounded-[24px] w-full sm:max-w-md shadow-2xl overflow-hidden p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] text-center"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="sm:hidden flex justify-center -mt-3 mb-4">
                <span className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-600" />
              </div>
              <div className="flex justify-center mb-3">
                <AlertTriangle className="w-9 h-9 text-[#982B2B] dark:text-red-400" />
              </div>

              <h3 className="text-base sm:text-lg font-bold text-[#12323A] dark:text-white mb-2">
                {isKm ? 'បញ្ជាក់ការលុបកំណត់ត្រា' : 'Confirm Delete Record'}
              </h3>

              <p className="text-xs sm:text-sm text-[#5C6669] dark:text-slate-300 mb-3 leading-relaxed">
                {isKm ? (
                  <>
                    តើលោកអ្នកពិតជាចង់លុបកំណត់ត្រារបស់{' '}
                    <strong className="text-[#12323A] dark:text-white">{deletingRecord.name}</strong> ចំនួន{' '}
                    <strong className="text-[#163F48] dark:text-[#E2BD42] font-rajdhani font-bold">
                      {deletingRecord.amount.toLocaleString()} ៛
                    </strong>{' '}
                    ពី «<span className="font-semibold">{deletingRecord.source_name}</span>» មែនទេ?
                  </>
                ) : (
                  <>
                    Delete record for <strong className="text-[#12323A] dark:text-white">{deletingRecord.name}</strong> (
                    <strong className="text-[#163F48] dark:text-[#E2BD42] font-rajdhani font-bold">
                      {deletingRecord.amount.toLocaleString()} KHR
                    </strong>
                    ) from "{deletingRecord.source_name}"?
                  </>
                )}
              </p>

              <p className="text-xs text-[#982B2B] dark:text-red-400 mb-5">
                {isKm
                  ? 'សកម្មភាពនេះនឹងលុបចេញពីមូលដ្ឋានទិន្នន័យជាអចិន្ត្រៃយ៍។'
                  : 'This action is permanent and cannot be undone.'}
              </p>

              {deleteError && (
                <div className="mb-4 p-2.5 text-xs text-[#982B2B] dark:text-red-400 border border-red-200 dark:border-red-900/50 rounded-xl">
                  {deleteError}
                </div>
              )}

              <div className="flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setDeletingRecord(null)}
                  disabled={isDeleting}
                  className="px-4 py-2 text-sm font-medium text-[#6B7477] dark:text-slate-300 hover:text-[#12323A] dark:hover:text-white cursor-pointer"
                >
                  {isKm ? 'បោះបង់' : 'Cancel'}
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDelete}
                  disabled={isDeleting}
                  className="px-5 py-2 text-sm font-medium text-white bg-[#982B2B] hover:bg-[#7E2222] transition-colors rounded-xl flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {isDeleting && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>{isKm ? 'លុបកំណត់ត្រា' : 'Delete Record'}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Toast Notification */}
        {toastMessage && (
          <div className="fixed bottom-20 md:bottom-6 right-6 z-50 flex items-center gap-2.5 px-4 py-2.5 bg-[#12323A] text-white rounded-2xl shadow-lg text-xs sm:text-sm">
            <CheckCircle2 className="w-4 h-4 text-[#E2BD42] shrink-0" />
            <span>{toastMessage}</span>
          </div>
        )}
      </div>
    </div>
  );
}
