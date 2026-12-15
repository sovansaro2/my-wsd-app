import { scopedStorage } from '../lib/offlineScope';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  X,
  Users,
  BookOpen,
  FolderOpen,
  Calendar,
  MapPin,
  Pencil,
  Trash2,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
} from 'lucide-react';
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

interface FlatBenefactorRow {
  uid: string;
  id: string;
  name: string;
  amount: number;
  source_type: 'seil' | 'category';
  source_name: string;
  source_id: string;
  date: string;
  note: string;
  timestamp: number;
}

const CACHE_KEY = 'cached_benefactors_flat_v1';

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

const parseTimestamp = (dateStr: string): number => {
  if (!dateStr) return 0;
  const t = new Date(dateStr).getTime();
  return isNaN(t) ? 0 : t;
};

const flattenDonors = (donors: DonorGroup[]): FlatBenefactorRow[] => {
  const seen = new Set<string>();
  const rows: FlatBenefactorRow[] = [];

  donors.forEach((group, gIdx) => {
    const records = Array.isArray(group.records) ? group.records : [];
    records.forEach((rec, rIdx) => {
      const uid = `${rec.source_type}:${rec.id || `${gIdx}-${rIdx}`}`;
      if (seen.has(uid)) return;
      seen.add(uid);
      rows.push({
        uid,
        id: rec.id,
        name: (rec.name || group.name || '').trim(),
        amount: Number(rec.amount) || 0,
        source_type: rec.source_type,
        source_name: rec.source_name || '',
        source_id: rec.source_id || '',
        date: rec.date || '',
        note: (rec.note || '').trim(),
        timestamp: parseTimestamp(rec.date || ''),
      });
    });
  });

  rows.sort((a, b) => b.timestamp - a.timestamp);
  return rows;
};

export default function BenefactorsPage({
  userRole,
  onBack,
}: {
  userRole?: 'admin' | 'user' | null;
  onBack?: () => void;
}) {
  const { language } = useLanguage();
  const mirror = scopedStorage();
  const isKm = language === 'km';
  const formatNum = (n: number) => (isKm ? toKhmerNum(n.toLocaleString()) : n.toLocaleString());

  const [records, setRecords] = useState<FlatBenefactorRow[]>(() => {
    try {
      const cached = mirror.getItem(CACHE_KEY);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [];
  });
  const [loading, setLoading] = useState(() => records.length === 0);
  const [error, setError] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [displayLimit, setDisplayLimit] = useState(40);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [editingRecord, setEditingRecord] = useState<FlatBenefactorRow | null>(null);
  const [editName, setEditName] = useState('');
  const [editAmount, setEditAmount] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editNote, setEditNote] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [editError, setEditError] = useState('');

  const [deletingRecord, setDeletingRecord] = useState<FlatBenefactorRow | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [toastMessage, setToastMessage] = useState('');

  const fetchAllRecords = async () => {
    try {
      if (records.length === 0) setLoading(true);
      setError('');
      const res = await api.get<SearchResponse>('/api/name-lists/search-donors?q=');
      const flat = flattenDonors(Array.isArray(res?.donors) ? res.donors : []);
      setRecords(flat);
      try {
        mirror.setItem(CACHE_KEY, JSON.stringify(flat));
      } catch {}
    } catch (err: any) {
      setError(err.message || (isKm ? 'មិនអាចផ្ទុកបញ្ជីសប្បុរសជនបានទេ' : 'Failed to load benefactors'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAllRecords();
    const onRefreshed = () => fetchAllRecords();
    window.addEventListener('wsd-data-refreshed', onRefreshed);
    return () => window.removeEventListener('wsd-data-refreshed', onRefreshed);
  }, []);

  useEffect(() => {
    setDisplayLimit(40);
  }, [searchTerm]);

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

  const filteredRecords = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return records;
    return records.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.source_name.toLowerCase().includes(q) ||
        r.note.toLowerCase().includes(q)
    );
  }, [records, searchTerm]);

  const visibleRecords = useMemo(
    () => filteredRecords.slice(0, displayLimit),
    [filteredRecords, displayLimit]
  );

  const handleOpenEdit = (row: FlatBenefactorRow) => {
    setEditingRecord(row);
    setEditName(row.name);
    setEditAmount(row.amount.toString());
    setEditDate(row.date ? row.date.split('T')[0] : '');
    setEditNote(row.note || '');
    setEditError('');
  };

  const handleSaveEdit = async () => {
    if (!editingRecord) return;
    if (!editName.trim()) {
      setEditError(isKm ? 'សូមបញ្ចូលឈ្មោះសប្បុរសជន' : 'Please enter benefactor name');
      return;
    }
    const amt = parseFloat(editAmount);
    if (isNaN(amt) || amt <= 0) {
      setEditError(isKm ? 'សូមបញ្ចូលចំនួនថវិកាត្រឹមត្រូវ' : 'Please enter a valid amount');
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
        if (editDate) payload.created_at = new Date(editDate).toISOString();
        await api.updateNameListRecord(editingRecord.id, payload);
      } else {
        const payload: any = {
          description: editName.trim(),
          amount: amt,
          note: editNote.trim() || null,
        };
        if (editDate) payload.record_date = editDate;
        await api.updateFinancialRecord(editingRecord.id, payload);
      }
      setEditingRecord(null);
      playSuccessSound();
      setToastMessage(isKm ? 'បានកែប្រែកំណត់ត្រាដោយជោគជ័យ' : 'Record updated successfully');
      setTimeout(() => setToastMessage(''), 3000);
      await fetchAllRecords();
      window.dispatchEvent(new Event('wsd-data-refreshed'));
    } catch (err: any) {
      playFailSound();
      setEditError(err.message || (isKm ? 'មិនអាចកែប្រែបានទេ' : 'Failed to update record'));
    } finally {
      setIsSaving(false);
    }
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
      setTimeout(() => setToastMessage(''), 3000);
      await fetchAllRecords();
      window.dispatchEvent(new Event('wsd-data-refreshed'));
    } catch (err: any) {
      playFailSound();
      setDeleteError(err.message || (isKm ? 'មិនអាចលុបបានទេ' : 'Failed to delete record'));
    } finally {
      setIsDeleting(false);
    }
  };

  if (loading && records.length === 0) {
    return <LoadingScreen />;
  }

  return (
    <div className="w-full max-w-5xl mx-auto flex flex-col pb-10 md:pb-6 font-battambang transition-colors duration-200">
      <div className="w-full space-y-4">
        {/* Mobile Curved Backdrop + Search Header Card */}
        <div className="relative -mx-3.5 -mt-4 px-3.5 pt-2.5 pb-1 md:mx-0 md:mt-0 md:px-0 md:pt-1 md:pb-0">
          <EmeraldHeaderBackdrop heightClassName="h-[calc(64%+18rem)]" />

          {error && (
            <div className="relative z-10 mb-3 bg-red-50 dark:bg-red-950/30 text-[#982B2B] dark:text-red-300 px-4 py-3 rounded-2xl text-sm border border-red-200 dark:border-red-900/50">
              {error}
            </div>
          )}

          <section className="relative z-10 app-card rounded-[20px] p-4 sm:p-6 space-y-3.5">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1 min-w-0">
                {onBack && (
                  <button
                    type="button"
                    onClick={onBack}
                    className="hidden md:inline-flex items-center gap-1 text-xs font-medium text-[#0E7466] dark:text-[#2DD4BF] hover:opacity-80 transition-opacity mb-1 cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    <span>{isKm ? 'ត្រឡប់ទៅទំព័រដើម' : 'Back to Home'}</span>
                  </button>
                )}
                <div className="flex items-center gap-2">
                  <Users className="w-5 h-5 text-[#0E7466] dark:text-[#2DD4BF] stroke-[1.9] shrink-0" />
                  <h2 className="font-title text-lg sm:text-xl text-[#0F1F1B] dark:text-white leading-snug">
                    {isKm ? 'បញ្ជីឈ្មោះសប្បុរសជនទាំងអស់' : 'All Benefactors Directory'}
                  </h2>
                </div>
                <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
                  {isKm
                    ? 'បង្ហាញឈ្មោះ ចំនួនថវិកា និងឈ្មោះបញ្ជីរបស់សប្បុរសជនទាំងអស់រួមគ្នា ដោយអាចវាយស្វែងរកបានភ្លាមៗ'
                    : 'View all benefactor names, amounts, and list sources together with instant search.'}
                </p>
              </div>

              <div className="text-right shrink-0 pt-0.5">
                <div className="font-rajdhani font-bold text-xl sm:text-2xl text-[#0E7466] dark:text-[#2DD4BF] tabular-nums leading-tight">
                  {formatNum(filteredRecords.length)}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  {searchTerm.trim()
                    ? isKm
                      ? 'លទ្ធផលរកឃើញ'
                      : 'Matches'
                    : isKm
                      ? 'កំណត់ត្រាសរុប'
                      : 'Total entries'}
                </div>
              </div>
            </div>

            {/* Instant Search Input */}
            <div className="relative flex items-center">
              <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3.5 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder={
                  isKm
                    ? 'វាយឈ្មោះសប្បុរសជន ឬឈ្មោះបញ្ជីដើម្បីស្វែងរកភ្លាមៗ...'
                    : 'Type benefactor name or list name to search instantly...'
                }
                aria-label={isKm ? 'ស្វែងរកសប្បុរសជន' : 'Search benefactors'}
                className="w-full h-11 pl-10 pr-10 rounded-xl bg-white/80 dark:bg-[#091819]/80 border border-[#0E7466]/20 dark:border-teal-300/20 text-sm text-[#0F1F1B] dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[#0E7466] dark:focus:border-[#2DD4BF] transition-colors"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchTerm('');
                    searchInputRef.current?.focus();
                  }}
                  aria-label={isKm ? 'សម្អាត' : 'Clear search'}
                  className="absolute right-2.5 w-7 h-7 flex items-center justify-center text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </section>
        </div>

        {/* Unified Flat Benefactors List */}
        <section className="app-card rounded-[20px] overflow-hidden">
          {visibleRecords.length === 0 ? (
            <div className="py-14 px-6 text-center space-y-2">
              <Search className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto stroke-[1.6]" />
              <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
                {searchTerm.trim()
                  ? isKm
                    ? `រកមិនឃើញសប្បុរសជនឈ្មោះ "${searchTerm.trim()}" ឡើយ`
                    : `No benefactors found matching "${searchTerm.trim()}"`
                  : isKm
                    ? 'មិនទាន់មានទិន្នន័យសប្បុរសជននៅឡើយទេ'
                    : 'No benefactor records yet'}
              </p>
              {searchTerm.trim() && (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  className="text-xs font-medium text-[#0E7466] dark:text-[#2DD4BF] hover:underline cursor-pointer pt-1"
                >
                  {isKm ? 'បង្ហាញឈ្មោះទាំងអស់វិញ' : 'Show all entries'}
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="divide-y divide-slate-100/90 dark:divide-white/[0.06]">
                {visibleRecords.map((row) => {
                  const formattedDate = formatRecordDate(row.date);
                  return (
                    <div
                      key={row.uid}
                      className="px-4 py-3.5 sm:px-5 sm:py-4 flex items-center justify-between gap-3 hover:bg-teal-50/35 dark:hover:bg-teal-950/20 transition-colors"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        {/* Donor Name */}
                        <div className="text-[14.5px] sm:text-[15.5px] font-semibold text-[#0F1F1B] dark:text-white leading-[1.55] break-words">
                          {row.name || (isKm ? 'សប្បុរសជន' : 'Benefactor')}
                        </div>

                        {/* List Source + Optional Date & Note */}
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[12px] text-slate-500 dark:text-slate-400 leading-[1.55]">
                          <span className="inline-flex items-center gap-1 text-[#0E7466] dark:text-[#2DD4BF] font-medium min-w-0">
                            {row.source_type === 'seil' ? (
                              <BookOpen className="w-3.5 h-3.5 shrink-0 stroke-[1.8]" />
                            ) : (
                              <FolderOpen className="w-3.5 h-3.5 shrink-0 stroke-[1.8]" />
                            )}
                            <span className="truncate">{row.source_name || (isKm ? 'បញ្ជីវត្ត' : 'Monastery list')}</span>
                          </span>

                          {formattedDate && (
                            <span className="inline-flex items-center gap-1 text-slate-400 dark:text-slate-500 font-rajdhani tabular-nums">
                              <Calendar className="w-3 h-3 shrink-0" />
                              <span>{formattedDate}</span>
                            </span>
                          )}

                          {row.note && (
                            <span className="inline-flex items-center gap-1 text-slate-400 dark:text-slate-500 truncate max-w-[220px] sm:max-w-[320px]">
                              <MapPin className="w-3 h-3 shrink-0" />
                              <span className="truncate">{row.note}</span>
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Amount + Optional Admin Actions */}
                      <div className="flex items-center gap-2 sm:gap-3 shrink-0">
                        <div className="text-right">
                          <span className="font-rajdhani font-bold text-[15px] sm:text-base text-[#0E7466] dark:text-[#2DD4BF] tabular-nums whitespace-nowrap">
                            {formatNum(row.amount)} ៛
                          </span>
                        </div>

                        {userRole === 'admin' && (
                          <div className="flex items-center gap-1 pl-1 border-l border-slate-200/70 dark:border-white/[0.08]">
                            <button
                              type="button"
                              onClick={() => handleOpenEdit(row)}
                              aria-label={isKm ? 'កែប្រែ' : 'Edit'}
                              className="w-8 h-8 flex items-center justify-center text-slate-400 hover:text-[#0E7466] dark:hover:text-[#2DD4BF] transition-colors cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeletingRecord(row)}
                              aria-label={isKm ? 'លុប' : 'Delete'}
                              className="w-8 h-8 flex items-center justify-center text-slate-400 hover:text-rose-500 dark:hover:text-rose-400 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {filteredRecords.length > displayLimit && (
                <div className="p-4 border-t border-slate-100 dark:border-white/[0.06] text-center">
                  <button
                    type="button"
                    onClick={() => setDisplayLimit((prev) => prev + 40)}
                    className="inline-flex items-center justify-center px-5 py-2 rounded-xl border border-[#0E7466]/25 dark:border-teal-300/25 text-xs sm:text-sm font-medium text-[#0E7466] dark:text-[#2DD4BF] hover:bg-teal-50/50 dark:hover:bg-teal-950/30 active:scale-[0.98] transition-all cursor-pointer"
                  >
                    {isKm
                      ? `បង្ហាញបន្ថែម (${formatNum(filteredRecords.length - displayLimit)} ទៀត)`
                      : `Show more (${filteredRecords.length - displayLimit} remaining)`}
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      </div>

      {/* Admin Edit Modal */}
      {editingRecord && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/45 backdrop-blur-sm"
          onClick={() => !isSaving && setEditingRecord(null)}
        >
          <div
            className="bg-white dark:bg-[#0F2020] w-full max-w-md rounded-2xl border border-slate-200 dark:border-teal-300/15 shadow-2xl overflow-hidden font-battambang"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-100 dark:border-white/[0.07] flex items-center justify-between">
              <h3 className="font-title text-base text-[#0F1F1B] dark:text-white">
                {isKm ? 'កែប្រែព័ត៌មានសប្បុរសជន' : 'Edit Benefactor Record'}
              </h3>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => setEditingRecord(null)}
                className="w-8 h-8 flex items-center justify-center text-slate-400 hover:text-slate-600 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5">
              <div className="text-xs text-[#0E7466] dark:text-[#2DD4BF] font-medium">
                {isKm ? 'បញ្ជី៖ ' : 'List: '}
                {editingRecord.source_name}
              </div>

              {editError && (
                <div className="text-xs text-rose-600 dark:text-rose-400 flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>{editError}</span>
                </div>
              )}

              <div>
                <label className="block text-xs text-slate-600 dark:text-slate-300 mb-1">
                  {isKm ? 'ឈ្មោះសប្បុរសជន' : 'Name'}
                </label>
                <input
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl bg-white dark:bg-[#091819] border border-slate-200 dark:border-white/10 text-sm text-[#0F1F1B] dark:text-white focus:outline-none focus:border-[#0E7466]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-600 dark:text-slate-300 mb-1">
                    {isKm ? 'ចំនួនថវិកា (រៀល)' : 'Amount (KHR)'}
                  </label>
                  <input
                    type="number"
                    value={editAmount}
                    onChange={(e) => setEditAmount(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-white dark:bg-[#091819] border border-slate-200 dark:border-white/10 text-sm font-rajdhani text-[#0F1F1B] dark:text-white focus:outline-none focus:border-[#0E7466]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-600 dark:text-slate-300 mb-1">
                    {isKm ? 'កាលបរិច្ឆេទ' : 'Date'}
                  </label>
                  <input
                    type="date"
                    value={editDate}
                    onChange={(e) => setEditDate(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-white dark:bg-[#091819] border border-slate-200 dark:border-white/10 text-sm font-rajdhani text-[#0F1F1B] dark:text-white focus:outline-none focus:border-[#0E7466]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-slate-600 dark:text-slate-300 mb-1">
                  {isKm ? 'អាសយដ្ឋាន / កំណត់ចំណាំ' : 'Location / Note'}
                </label>
                <input
                  type="text"
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl bg-white dark:bg-[#091819] border border-slate-200 dark:border-white/10 text-sm text-[#0F1F1B] dark:text-white focus:outline-none focus:border-[#0E7466]"
                />
              </div>

              <div className="flex gap-2.5 pt-2">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => setEditingRecord(null)}
                  className="flex-1 h-10 rounded-xl border border-slate-200 dark:border-white/10 text-sm text-slate-600 dark:text-slate-300 cursor-pointer"
                >
                  {isKm ? 'បោះបង់' : 'Cancel'}
                </button>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={handleSaveEdit}
                  className="flex-1 h-10 rounded-xl bg-[#0E7466] hover:bg-[#0B5E52] text-white text-sm font-medium flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {isSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>{isKm ? 'រក្សាទុក' : 'Save'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Admin Delete Confirmation Modal */}
      {deletingRecord && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/45 backdrop-blur-sm"
          onClick={() => !isDeleting && setDeletingRecord(null)}
        >
          <div
            className="bg-white dark:bg-[#0F2020] w-full max-w-sm rounded-2xl border border-slate-200 dark:border-teal-300/15 shadow-2xl p-5 space-y-4 font-battambang"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1.5">
              <h3 className="font-title text-base text-[#0F1F1B] dark:text-white">
                {isKm ? 'បញ្ជាក់ការលុបកំណត់ត្រា' : 'Confirm Delete'}
              </h3>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {isKm
                  ? `តើអ្នកពិតជាចង់លុប "${deletingRecord.name}" (${formatNum(deletingRecord.amount)} ៛) ពី "${deletingRecord.source_name}" មែនទេ?`
                  : `Delete "${deletingRecord.name}" (${deletingRecord.amount.toLocaleString()} ៛) from "${deletingRecord.source_name}"?`}
              </p>
            </div>

            {deleteError && (
              <div className="text-xs text-rose-600 dark:text-rose-400">{deleteError}</div>
            )}

            <div className="flex gap-2.5">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setDeletingRecord(null)}
                className="flex-1 h-10 rounded-xl border border-slate-200 dark:border-white/10 text-sm text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                {isKm ? 'បោះបង់' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={handleConfirmDelete}
                className="flex-1 h-10 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-medium flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {isDeleting && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{isKm ? 'លុបចេញ' : 'Delete'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Subtle Toast */}
      {toastMessage && (
        <div className="fixed bottom-[calc(5.65rem+env(safe-area-inset-bottom))] md:bottom-6 right-4 sm:right-6 z-50 flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/95 dark:bg-[#0F2020]/95 backdrop-blur-xl shadow-lg border border-[#0E7466]/20 text-xs font-battambang text-[#0F1F1B] dark:text-white">
          <CheckCircle2 className="w-4 h-4 text-[#0E7466] dark:text-[#2DD4BF] shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}
    </div>
  );
}
