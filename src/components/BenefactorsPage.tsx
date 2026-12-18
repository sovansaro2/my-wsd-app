import { compareDonors, matchesDonor } from '../../shared/donorSearch';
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

const formatRecordDate = (dateStr: string) => {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr.split('T')[0] || dateStr;
  return d.toLocaleDateString('en-GB', { timeZone: 'Asia/Phnom_Penh' });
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

  rows.sort((a, b) => b.timestamp - a.timestamp || compareDonors(a, b) || a.uid.localeCompare(b.uid));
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
  const formatNum = (n: number) => n.toLocaleString('en-US');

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
    return records.filter(r => matchesDonor(q, r.name, r.source_name, r.note, r.amount, formatRecordDate(r.date)));
  }, [records, searchTerm]);

  const visibleRecords = useMemo(
    () => filteredRecords.slice(0, displayLimit),
    [filteredRecords, displayLimit]
  );

  const handleOpenEdit = (row: FlatBenefactorRow) => {
    setEditingRecord(row);
    setEditName(row.name);
    setEditAmount(row.amount.toString());
    setEditDate(row.date ? formatRecordDate(row.date).split('/').reverse().join('-') : '');
    setEditNote(row.note || '');
    setEditError('');
  };

  const handleSaveEdit = async () => {
    if (!editingRecord) return;
    if (!editName.trim()) {
      setEditError(isKm ? 'សូមបញ្ចូលឈ្មោះសប្បុរសជន' : 'Please enter benefactor name');
      return;
    }
    const amt = Number(editAmount);
    if (!Number.isSafeInteger(amt) || amt <= 0) {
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
    <div className="w-full max-w-5xl mx-auto flex flex-col pb-6 font-battambang transition-colors duration-200">
      <div className="w-full space-y-3.5">
        {error && (
          <div className="wsd-matte-card text-[var(--wsd-danger)] px-4 py-3 rounded-[14px] text-sm">
            {error}
          </div>
        )}

        {/* Compact V2 Section Header + Search Input */}
        <section className="space-y-2.5 pt-0.5">
          <div className="flex items-baseline justify-between gap-2 px-0.5">
            <div className="flex items-center gap-2 min-w-0">
              {onBack && (
                <button
                  type="button"
                  onClick={onBack}
                  className="hidden md:inline-flex items-center gap-1 text-xs font-medium text-[var(--wsd-accent)] hover:opacity-80 transition-opacity mr-1 cursor-pointer shrink-0"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>{isKm ? 'ទំព័រដើម' : 'Home'}</span>
                </button>
              )}
              <Users className="w-[18px] h-[18px] text-[var(--wsd-accent)] stroke-[1.75] shrink-0" />
              <h2 className="font-title text-[16px] sm:text-lg text-[var(--wsd-heading)] leading-[1.35] truncate">
                {isKm ? 'បញ្ជីឈ្មោះសប្បុរសជន' : 'Benefactors Directory'}
              </h2>
            </div>

            <span className="text-[12.5px] font-rajdhani tabular-nums text-[var(--wsd-text-secondary)] whitespace-nowrap shrink-0">
              <strong className="font-bold text-[14px] text-[var(--wsd-accent)]">
                {formatNum(filteredRecords.length)}
              </strong>{' '}
              {searchTerm.trim()
                ? isKm
                  ? 'លទ្ធផល'
                  : 'matches'
                : isKm
                  ? 'កំណត់ត្រា'
                  : 'entries'}
            </span>
          </div>

          {/* Instant Search Input */}
          <div className="relative flex items-center">
            <Search className="w-4 h-4 text-[var(--wsd-text-muted)] absolute left-3.5 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={
                isKm
                  ? 'ស្វែងរកឈ្មោះសប្បុរសជន ឬឈ្មោះបញ្ជី...'
                  : 'Search benefactor or list name...'
              }
              aria-label={isKm ? 'ស្វែងរកសប្បុរសជន' : 'Search benefactors'}
              className="w-full h-11 pl-10 pr-11 rounded-[14px] bg-transparent wsd-matte-card text-sm text-[var(--wsd-text)] placeholder:text-[var(--wsd-text-muted)] focus:outline-none focus:border-[var(--wsd-accent)] transition-colors"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => {
                  setSearchTerm('');
                  searchInputRef.current?.focus();
                }}
                aria-label={isKm ? 'សម្អាត' : 'Clear search'}
                className="absolute right-0.5 w-10 h-10 flex items-center justify-center text-[var(--wsd-text-muted)] hover:text-[var(--wsd-text)] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </section>

        {/* Clean Transparent Editorial Benefactors List (Direct on Canvas) */}
        <section className="overflow-hidden">
          {visibleRecords.length === 0 ? (
            <div className="py-14 px-6 text-center space-y-2">
              <Search className="w-7 h-7 text-[var(--wsd-text-muted)] mx-auto stroke-[1.6]" />
              <p className="text-sm font-medium text-[var(--wsd-text-secondary)]">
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
                  className="text-xs font-medium text-[var(--wsd-accent)] hover:underline cursor-pointer pt-1"
                >
                  {isKm ? 'បង្ហាញឈ្មោះទាំងអស់វិញ' : 'Show all entries'}
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="divide-y divide-[var(--wsd-hairline)]">
                {visibleRecords.map((row) => {
                  const formattedDate = formatRecordDate(row.date);
                  return (
                    <div
                      key={row.uid}
                      className="px-0.5 py-3 sm:px-1 sm:py-3.5 space-y-1.5 hover:bg-[var(--wsd-accent-soft)]/40 transition-colors"
                    >
                      {/* Line 1: Donor Name + Right-Aligned Amount */}
                      <div className="flex items-baseline justify-between gap-3">
                        <div className="text-[14.5px] font-semibold text-[var(--wsd-text)] leading-[1.45] min-w-0 wrap-anywhere">
                          {row.name || (isKm ? 'សប្បុរសជន' : 'Benefactor')}
                        </div>
                        <span className="font-rajdhani font-bold text-[15.5px] text-[var(--wsd-accent)] tabular-nums whitespace-nowrap shrink-0">
                          {formatNum(row.amount)} ៛
                        </span>
                      </div>

                      {/* Line 2: Source, Date, Note + Admin Actions */}
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[12px] text-[var(--wsd-text-secondary)] leading-[1.45] min-w-0 flex-1">
                          <span className="inline-flex items-center gap-1 text-[var(--wsd-accent)] font-medium min-w-0 max-w-full">
                            {row.source_type === 'seil' ? (
                              <BookOpen className="w-3.5 h-3.5 shrink-0 stroke-[1.75]" />
                            ) : (
                              <FolderOpen className="w-3.5 h-3.5 shrink-0 stroke-[1.75]" />
                            )}
                            <span className="truncate">{row.source_name || (isKm ? 'បញ្ជីវត្ត' : 'Monastery list')}</span>
                          </span>

                          {formattedDate && (
                            <span className="inline-flex items-center gap-1 text-[var(--wsd-text-muted)] font-rajdhani tabular-nums whitespace-nowrap">
                              <Calendar className="w-3 h-3 shrink-0" />
                              <span>{formattedDate}</span>
                            </span>
                          )}

                          {row.note && (
                            <span className="inline-flex items-center gap-1 text-[var(--wsd-text-muted)] truncate max-w-[200px] sm:max-w-[300px]">
                              <MapPin className="w-3 h-3 shrink-0" />
                              <span className="truncate">{row.note}</span>
                            </span>
                          )}
                        </div>

                        {userRole === 'admin' && (
                          <div className="flex items-center gap-0.5 shrink-0 -mr-1.5">
                            <button
                              type="button"
                              onClick={() => handleOpenEdit(row)}
                              aria-label={isKm ? 'កែប្រែ' : 'Edit'}
                              className="w-9 h-9 flex items-center justify-center text-[var(--wsd-text-muted)] hover:text-[var(--wsd-accent)] transition-colors cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeletingRecord(row)}
                              aria-label={isKm ? 'លុប' : 'Delete'}
                              className="w-9 h-9 flex items-center justify-center text-[var(--wsd-text-muted)] hover:text-[var(--wsd-danger)] transition-colors cursor-pointer"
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
                <div className="p-3.5 border-t border-[var(--wsd-hairline)] text-center">
                  <button
                    type="button"
                    onClick={() => setDisplayLimit((prev) => prev + 40)}
                    className="inline-flex items-center justify-center px-5 py-2 min-h-[40px] rounded-[12px] border border-[var(--wsd-border)] text-xs sm:text-sm font-medium text-[var(--wsd-accent)] hover:bg-[var(--wsd-accent-soft)] transition-colors cursor-pointer"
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
            className="bg-[var(--wsd-surface)] w-full max-w-md rounded-[20px] border border-[var(--wsd-border)] shadow-2xl overflow-hidden font-battambang"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-[var(--wsd-hairline)] flex items-center justify-between">
              <h3 className="font-title text-base text-[var(--wsd-text)]">
                {isKm ? 'កែប្រែព័ត៌មានសប្បុរសជន' : 'Edit Benefactor Record'}
              </h3>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => setEditingRecord(null)}
                className="w-9 h-9 flex items-center justify-center text-[var(--wsd-text-muted)] hover:text-[var(--wsd-text)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5">
              <div className="text-xs text-[var(--wsd-accent)] font-medium">
                {isKm ? 'បញ្ជី៖ ' : 'List: '}
                {editingRecord.source_name}
              </div>

              {editError && (
                <div className="text-xs text-[var(--wsd-danger)] flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>{editError}</span>
                </div>
              )}

              <div>
                <label className="block text-xs text-[var(--wsd-text-secondary)] mb-1">
                  {isKm ? 'ឈ្មោះសប្បុរសជន' : 'Name'}
                </label>
                <input
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full h-10 px-3 rounded-[12px] bg-[var(--wsd-surface-elevated)] border border-[var(--wsd-border)] text-sm text-[var(--wsd-text)] focus:outline-none focus:border-[var(--wsd-accent)]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[var(--wsd-text-secondary)] mb-1">
                    {isKm ? 'ចំនួនថវិកា (រៀល)' : 'Amount (KHR)'}
                  </label>
                  <input
                    type="number"
                    value={editAmount}
                    onChange={(e) => setEditAmount(e.target.value)}
                    className="w-full h-10 px-3 rounded-[12px] bg-[var(--wsd-surface-elevated)] border border-[var(--wsd-border)] text-sm font-rajdhani text-[var(--wsd-text)] focus:outline-none focus:border-[var(--wsd-accent)]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[var(--wsd-text-secondary)] mb-1">
                    {isKm ? 'កាលបរិច្ឆេទ' : 'Date'}
                  </label>
                  <input
                    type="date"
                    value={editDate}
                    readOnly={editingRecord.source_type === 'category'}
                    onChange={(e) => setEditDate(e.target.value)}
                    className="w-full h-10 px-3 rounded-[12px] bg-[var(--wsd-surface-elevated)] border border-[var(--wsd-border)] text-sm font-rajdhani text-[var(--wsd-text)] focus:outline-none focus:border-[var(--wsd-accent)]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-[var(--wsd-text-secondary)] mb-1">
                  {isKm ? 'អាសយដ្ឋាន / កំណត់ចំណាំ' : 'Location / Note'}
                </label>
                <input
                  type="text"
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                  className="w-full h-10 px-3 rounded-[12px] bg-[var(--wsd-surface-elevated)] border border-[var(--wsd-border)] text-sm text-[var(--wsd-text)] focus:outline-none focus:border-[var(--wsd-accent)]"
                />
              </div>

              <div className="flex gap-2.5 pt-2">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => setEditingRecord(null)}
                  className="flex-1 h-10 rounded-[12px] border border-[var(--wsd-border)] text-sm text-[var(--wsd-text-secondary)] cursor-pointer"
                >
                  {isKm ? 'បោះបង់' : 'Cancel'}
                </button>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={handleSaveEdit}
                  className="flex-1 h-10 rounded-[12px] bg-[var(--wsd-accent)] hover:bg-[var(--wsd-accent-strong)] text-[var(--wsd-accent-fg)] text-sm font-medium flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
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
            className="bg-[var(--wsd-surface)] w-full max-w-sm rounded-[20px] border border-[var(--wsd-border)] shadow-2xl p-5 space-y-4 font-battambang"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1.5">
              <h3 className="font-title text-base text-[var(--wsd-text)]">
                {isKm ? 'បញ្ជាក់ការលុបកំណត់ត្រា' : 'Confirm Delete'}
              </h3>
              <p className="text-sm text-[var(--wsd-text-secondary)] leading-relaxed">
                {isKm
                  ? `តើអ្នកពិតជាចង់លុប "${deletingRecord.name}" (${formatNum(deletingRecord.amount)} ៛) ពី "${deletingRecord.source_name}" មែនទេ?`
                  : `Delete "${deletingRecord.name}" (${deletingRecord.amount.toLocaleString()} ៛) from "${deletingRecord.source_name}"?`}
              </p>
            </div>

            {deleteError && (
              <div className="text-xs text-[var(--wsd-danger)]">{deleteError}</div>
            )}

            <div className="flex gap-2.5">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setDeletingRecord(null)}
                className="flex-1 h-10 rounded-[12px] border border-[var(--wsd-border)] text-sm text-[var(--wsd-text-secondary)] cursor-pointer"
              >
                {isKm ? 'បោះបង់' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={handleConfirmDelete}
                className="flex-1 h-10 rounded-[12px] bg-[var(--wsd-danger)] hover:opacity-90 text-white text-sm font-medium flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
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
        <div className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] md:bottom-6 right-4 sm:right-6 z-50 flex items-center gap-2 px-4 py-2.5 rounded-[14px] wsd-glass-sheet text-xs font-battambang text-[var(--wsd-text)]">
          <CheckCircle2 className="w-4 h-4 text-[var(--wsd-accent)] shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}
    </div>
  );
}
