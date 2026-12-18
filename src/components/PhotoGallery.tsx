import { GalleryImage } from './gallery/GalleryImage';
import { api } from '../lib/apiClient';
import { lazy,Suspense } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Images,
  Calendar,
  ChevronLeft,
  Plus,
  Pencil,
  Trash2,
  RefreshCw,
  AlertCircle,
  EyeOff,
  MoreHorizontal,
} from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { haptic } from '../lib/haptics';
import { SearchInput, Skeleton, PrimaryButton, SecondaryButton } from './ui/LiquidGlass';
import { ConfirmDialog } from './ui/ModalOverlay';
import {
  createInitialPreviewAlbums,
  formatAlbumDate,
  getAlbumYear,
  getCoverPhoto,
  type GalleryAlbum,
} from './gallery/galleryPreviewData';
const PhotoLightbox = lazy(() => import('./gallery/PhotoLightbox').then(m => ({default:m.PhotoLightbox})));
const AlbumEditorSheet = lazy(() => import('./gallery/AlbumEditorSheet').then(m => ({default:m.AlbumEditorSheet})));

export interface GalleryHeaderOverride {
  title: string;
  onBack: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
}

interface PhotoGalleryProps {
  userRole?: 'admin' | 'user' | null;
  isActive?: boolean;
  onBack?: () => void;
  onHeaderOverrideChange?: (override: GalleryHeaderOverride | null) => void;
  onLightboxOpenChange?: (open: boolean) => void;
}

export default function PhotoGallery({
  userRole,
  isActive = true,
  onBack,
  onHeaderOverrideChange,
  onLightboxOpenChange,
}: PhotoGalleryProps) {
  const { language } = useLanguage();
  const isKm = language === 'km';
  const [cloud,setCloud]=useState(false);
  const [manage,setManage]=useState(false);
  const isAdmin=userRole==='admin' && manage;
  const [pending,setPending]=useState<Array<{album:string,photo:GalleryAlbum['photos'][number]}>>([]);
  const revision=useRef(0);

  const [albums, setAlbums] = useState<GalleryAlbum[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedYear, setSelectedYear] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'published' | 'draft'>('all');

  const [selectedAlbumId, setSelectedAlbumId] = useState<string | null>(null);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  // Admin overflow menu (Library cards & Desktop detail header)
  const [openMenuAlbumId, setOpenMenuAlbumId] = useState<string | null>(null);
  const [desktopDetailMenuOpen, setDesktopDetailMenuOpen] = useState(false);
  const libraryScrollYRef = useRef<number>(0);

  // Admin editor & delete confirmation states (strictly guarded by isAdmin)
  const [editorState, setEditorState] = useState<{
    open: boolean;
    mode: 'create' | 'edit';
    album: GalleryAlbum | null;
  }>({ open: false, mode: 'create', album: null });
  const [pendingDeleteAlbum, setPendingDeleteAlbum] = useState<GalleryAlbum | null>(null);

  const loadAlbums = async () => {
    const request=++revision.current;
    setError('');
    setLoading(true);
    try {
      const data=await api.gallery('/api/gallery/library');
      if (request!==revision.current) return;
      const enabled=data?.enabled===true;
      if(enabled && !Array.isArray(data.albums))throw Error();
      setCloud(data?.provider==='supabase'||data?.provider==='r2');
      setManage(enabled && data.manage===true);
      setPending(enabled && data.manage ? data.pending : []);
      setAlbums(enabled ? data.albums : createInitialPreviewAlbums().filter(a=>a.status==='published'));
    } catch {
      if(request!==revision.current)return;
      setManage(false);
      setPending([]);
      // Offline fallback includes only the public slides already bundled with the application.
      setAlbums(navigator.onLine ? [] : createInitialPreviewAlbums().filter(a=>a.status==='published'));
      if(navigator.onLine)setError(isKm?'មិនអាចផ្ទុកកម្រងរូបភាពបានទេ។':'Unable to load albums.');
    } finally {
      if(request===revision.current)setLoading(false);
    }
  };

  useEffect(()=>{
    if(!isActive || editorState.open)return;
    void loadAlbums();
    const online=()=>void loadAlbums();
    window.addEventListener('online',online);
    return ()=>{revision.current++;window.removeEventListener('online',online)};
  },[isActive,userRole,editorState.open]);

  // Dismiss any open overflow popover on outside click or Escape
  useEffect(() => {
    if (!openMenuAlbumId && !desktopDetailMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if ((e.target as HTMLElement).closest('[data-gallery-menu="true"]')) return;
      setOpenMenuAlbumId(null);
      setDesktopDetailMenuOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenMenuAlbumId(null);
        setDesktopDetailMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [openMenuAlbumId, desktopDetailMenuOpen]);

  // Normal users strictly see published albums only
  const visibleAlbums = useMemo(() => {
    return albums.filter((album) => (isAdmin ? true : album.status === 'published'));
  }, [albums, isAdmin]);

  // Available years derived dynamically from available album dates (descending)
  const availableYears = useMemo(() => {
    const set = new Set<string>();
    visibleAlbums.forEach((a) => {
      const year = getAlbumYear(a.eventDate);
      if (/^\d{4}$/.test(year)) {
        set.add(year);
      }
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [visibleAlbums]);

  // Reset selected year gracefully if album edits/deletions remove that year
  useEffect(() => {
    if (selectedYear !== 'all' && !availableYears.includes(selectedYear)) {
      setSelectedYear('all');
    }
  }, [availableYears, selectedYear]);

  // Apply search, year, and admin-only status filters
  const filteredAlbums = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return visibleAlbums
      .filter((album) => {
        if (selectedYear !== 'all' && getAlbumYear(album.eventDate) !== selectedYear) {
          return false;
        }
        if (isAdmin && statusFilter !== 'all' && album.status !== statusFilter) {
          return false;
        }
        if (!q) return true;
        return (
          album.titleKm.toLowerCase().includes(q) ||
          album.titleEn.toLowerCase().includes(q) ||
          album.descriptionKm.toLowerCase().includes(q) ||
          album.descriptionEn.toLowerCase().includes(q) ||
          album.eventDate.includes(q)
        );
      })
      .sort((a, b) => b.eventDate.localeCompare(a.eventDate));
  }, [visibleAlbums, searchQuery, selectedYear, statusFilter, isAdmin]);

  const selectedAlbum = useMemo(
    () => visibleAlbums.find((a) => a.id === selectedAlbumId) || null,
    [visibleAlbums, selectedAlbumId]
  );

  const selectedAlbumPhotos = useMemo(() => {
    if (!selectedAlbum) return [];
    return [...selectedAlbum.photos].sort((a, b) => a.sortOrder - b.sortOrder);
  }, [selectedAlbum]);

  const closeAlbumDetail = () => {
    haptic.selection();
    setSelectedAlbumId(null);
    setLightboxIndex(null);
    setDesktopDetailMenuOpen(false);
    const targetY = libraryScrollYRef.current;
    window.requestAnimationFrame(() => {
      window.scrollTo(0, targetY);
    });
  };

  // Sync single unified mobile header with App Shell when viewing Album Detail
  useEffect(() => {
    if (!isActive || !selectedAlbum) {
      onHeaderOverrideChange?.(null);
      return;
    }

    onHeaderOverrideChange?.({
      title: isKm ? selectedAlbum.titleKm : selectedAlbum.titleEn,
      onBack: closeAlbumDetail,
      ...(isAdmin
        ? {
            onEdit: () =>
              setEditorState({ open: true, mode: 'edit', album: selectedAlbum }),
            onDelete: () => setPendingDeleteAlbum(selectedAlbum),
          }
        : {}),
    });

    return () => {
      onHeaderOverrideChange?.(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive, selectedAlbum, isKm, isAdmin]);

  const resumeAlbumId = editorState.album?.id || pending.find(p=>!albums.some(a=>a.id===p.album))?.album;
  const handleSaveAlbum = async (input: GalleryAlbum) => {
    if (!isAdmin) throw Error('Admin required');
    const saved:GalleryAlbum=await api.gallery('/api/gallery/albums',{method:'PUT',body:JSON.stringify(input)});
    if(saved?.id!==input.id || saved.version!==(input.version??0)+1)throw Error('Unconfirmed save');
    haptic.success();
    setEditorState({ open: false, mode: 'create', album: null });

  };

  const handleDeleteAlbum = async (albumId: string) => {
    if (!isAdmin) return;
    const album=editorState.album || pendingDeleteAlbum;
    if(!album || album.id!==albumId)return;
    try{
      const result=await api.gallery('/api/gallery/albums/'+albumId+'?version='+album?.version,{method:'DELETE'});
      if(!result?.archived)throw Error();
    } catch {
      setPendingDeleteAlbum(null);
      setEditorState({open:false,mode:'create',album:null});
      setSelectedAlbumId(null);
      setError(isKm?'មិនអាចលុបបាន។ សូមផ្ទុកឡើងវិញ។':'Cannot archive. Refresh and retry.');
      return;
    }
    setPending(prev=>prev.filter(p=>p.album!==albumId));
    setAlbums((prev) => prev.filter((a) => a.id !== albumId));
    if (selectedAlbumId === albumId) {
      setSelectedAlbumId(null);
      setLightboxIndex(null);
    }
    setPendingDeleteAlbum(null);
    setOpenMenuAlbumId(null);
    setDesktopDetailMenuOpen(false);
    setEditorState({ open: false, mode: 'create', album: null });
    haptic.light();
  };

  const resetFilters = () => {
    setSearchQuery('');
    setSelectedYear('all');
    setStatusFilter('all');
  };

  const openAlbumDetail = (album: GalleryAlbum) => {
    haptic.selection();
    libraryScrollYRef.current = window.scrollY;
    setOpenMenuAlbumId(null);
    setSelectedAlbumId(album.id);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  return (
    <div className="flex flex-col space-y-3.5 pb-4">
      <AnimatePresence mode="wait" initial={false}>
        {selectedAlbum ? (
          /* ============================================================= */
          /* ALBUM DETAIL VIEW (Single Header: Mobile uses App Shell,      */
          /* Desktop renders one compact inline header bar)                */
          /* ============================================================= */
          <motion.section
            key={`detail-${selectedAlbum.id}`}
            initial={{ opacity: 0, x: 14 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -10 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            aria-label={isKm ? selectedAlbum.titleKm : selectedAlbum.titleEn}
            className="space-y-3"
          >
            {/* Desktop Single Compact Navigation Header (Hidden on Mobile to prevent duplicate header) */}
            <div className="hidden md:flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={closeAlbumDetail}
                  aria-label={isKm ? 'ត្រឡប់ទៅអាល់ប៊ុមទាំងអស់' : 'Back to Albums'}
                  className="w-10 h-10 rounded-full wsd-glass-control flex items-center justify-center text-[var(--wsd-text)] hover:text-[var(--wsd-accent)] cursor-pointer wsd-pressable shrink-0"
                >
                  <ChevronLeft className="w-5 h-5 stroke-[2]" />
                </button>
                <h2 className="font-title text-[20px] text-[var(--wsd-text)] leading-[1.55] line-clamp-2 break-words py-0.5">
                  {isKm ? selectedAlbum.titleKm : selectedAlbum.titleEn}
                </h2>
              </div>

              {isAdmin && (
                <div className="relative shrink-0" data-gallery-menu="true">
                  <button
                    type="button"
                    onClick={() => setDesktopDetailMenuOpen((prev) => !prev)}
                    aria-label={isKm ? 'ជម្រើសអាល់ប៊ុម' : 'Album actions'}
                    aria-expanded={desktopDetailMenuOpen}
                    className="w-10 h-10 rounded-full wsd-glass-control flex items-center justify-center text-[var(--wsd-text)] hover:text-[var(--wsd-accent)] cursor-pointer wsd-pressable"
                  >
                    <MoreHorizontal className="w-5 h-5 stroke-[1.9]" />
                  </button>

                  <AnimatePresence>
                    {desktopDetailMenuOpen && (
                      <motion.div
                        role="menu"
                        initial={{ opacity: 0, y: 6, scale: 0.96 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: 4, scale: 0.96 }}
                        transition={{ duration: 0.14 }}
                        className="absolute right-0 mt-1.5 w-48 wsd-glass-sheet rounded-[16px] py-1 z-40 overflow-hidden"
                      >
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setDesktopDetailMenuOpen(false);
                            setEditorState({ open: true, mode: 'edit', album: selectedAlbum });
                          }}
                          className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-[13px] text-left text-[var(--wsd-text)] hover:bg-[var(--wsd-accent-soft)] cursor-pointer"
                        >
                          <Pencil className="w-4 h-4 text-[var(--wsd-accent)] stroke-[1.8]" />
                          <span>{isKm ? 'កែអាល់ប៊ុម' : 'Edit Album'}</span>
                        </button>
                        <div className="my-0.5 h-px bg-[var(--wsd-hairline)]" />
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setDesktopDetailMenuOpen(false);
                            setPendingDeleteAlbum(selectedAlbum);
                          }}
                          className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-[13px] text-left text-[var(--wsd-danger)] hover:bg-[var(--wsd-danger-soft)] cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4 stroke-[1.8]" />
                          <span>{isKm ? 'លុប' : 'Delete'}</span>
                        </button>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              )}
            </div>

            {/* Full Multi-Line Title on Mobile (for long Khmer titles) + Single Compact Metadata Strip */}
            <div className="px-0.5 space-y-1.5">
              <h2 className="md:hidden font-title text-[17px] text-[var(--wsd-heading)] leading-[1.58] break-words">
                {isKm ? selectedAlbum.titleKm : selectedAlbum.titleEn}
              </h2>
              <div className="flex items-center flex-wrap gap-x-2.5 gap-y-1 text-[12px] text-[var(--wsd-text-secondary)]">
                <span className="inline-flex items-center gap-1.5 font-rajdhani font-medium tabular-nums">
                  <Calendar className="w-3.5 h-3.5 text-[var(--wsd-accent)] stroke-[1.8]" />
                  {formatAlbumDate(selectedAlbum.eventDate, language)}
                </span>
                <span className="text-[var(--wsd-text-muted)]" aria-hidden="true">
                  ·
                </span>
                <span className="inline-flex items-center gap-1.5 font-rajdhani font-medium tabular-nums">
                  <Images className="w-3.5 h-3.5 text-[var(--wsd-accent)] stroke-[1.8]" />
                  {selectedAlbumPhotos.length} {isKm ? 'រូបភាព' : 'photos'}
                </span>
                {isAdmin && (
                  <>
                    <span className="text-[var(--wsd-text-muted)]" aria-hidden="true">
                      ·
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 font-medium ${
                        selectedAlbum.status === 'draft'
                          ? 'text-[var(--wsd-warning)]'
                          : 'text-[var(--wsd-accent)]'
                      }`}
                    >
                      {selectedAlbum.status === 'draft' && (
                        <EyeOff className="w-3.5 h-3.5 stroke-[1.8]" />
                      )}
                      {selectedAlbum.status === 'draft'
                        ? isKm
                          ? 'ព្រាង'
                          : 'Draft'
                        : isKm
                          ? 'ផ្សព្វផ្សាយ'
                          : 'Published'}
                    </span>
                  </>
                )}
              </div>

              {(isKm ? selectedAlbum.descriptionKm : selectedAlbum.descriptionEn) && (
                <p className="text-[13px] text-[var(--wsd-text-secondary)] leading-[1.6] max-w-2xl">
                  {isKm ? selectedAlbum.descriptionKm : selectedAlbum.descriptionEn}
                </p>
              )}
            </div>

            {/* Pure Editorial Photography Thumbnail Grid (No Sequence Number Badges) */}
            {selectedAlbumPhotos.length > 0 ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 sm:gap-2.5">
                {selectedAlbumPhotos.map((photo, idx) => (
                  <button
                    key={photo.id}
                    type="button"
                    onClick={() => {
                      haptic.selection();
                      setLightboxIndex(idx);
                    }}
                    className="group relative aspect-[4/3] rounded-[14px] overflow-hidden bg-[var(--wsd-surface-secondary)] border border-[var(--wsd-border)] cursor-pointer wsd-pressable focus-visible:outline-2"
                  >
                    <GalleryImage small
                      src={photo.thumbnail || photo.src}
                      alt={isKm ? photo.captionKm : photo.captionEn}
                      loading="lazy"
                      decoding="async"
                      className="w-full h-full object-cover object-center transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                  </button>
                ))}
              </div>
            ) : (
              <div className="wsd-matte-card rounded-[16px] py-12 px-5 text-center space-y-2.5">
                <Images className="w-8 h-8 text-[var(--wsd-text-muted)] stroke-[1.5] mx-auto" />
                <p className="text-[14px] text-[var(--wsd-text-secondary)]">
                  {isKm ? 'មិនទាន់មានរូបភាពក្នុងអាល់ប៊ុមនេះនៅឡើយទេ' : 'No photos in this album yet'}
                </p>
                {isAdmin && (
                  <div className="pt-1">
                    <SecondaryButton
                      onClick={() =>
                        setEditorState({ open: true, mode: 'edit', album: selectedAlbum })
                      }
                    >
                      <Plus className="w-4 h-4" />
                      <span>{isKm ? 'បន្ថែមរូបភាព' : 'Add Photos'}</span>
                    </SecondaryButton>
                  </div>
                )}
              </div>
            )}
          </motion.section>
        ) : (
          /* ============================================================= */
          /* ALBUM LIBRARY VIEW                                            */
          /* ============================================================= */
          <motion.section
            key="albums-list"
            initial={{ opacity: 0, x: -8 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -10 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            aria-label={isKm ? 'កម្រងរូបភាព' : 'Photo Gallery'}
            className="space-y-3.5"
          >
            {/* Desktop Header Row (Mobile uses floating shell header) */}
            <div className="hidden md:flex items-center justify-between gap-4">
              <div className="flex items-center gap-2.5">
                {onBack && (
                  <button
                    type="button"
                    onClick={onBack}
                    aria-label={isKm ? 'ត្រឡប់ក្រោយ' : 'Back'}
                    className="w-10 h-10 rounded-full wsd-matte-card flex items-center justify-center text-[var(--wsd-text)] hover:text-[var(--wsd-accent)] cursor-pointer wsd-pressable"
                  >
                    <ChevronLeft className="w-5 h-5 stroke-[2]" />
                  </button>
                )}
                <h2 className="font-title text-[20px] text-[var(--wsd-heading)] leading-[1.45]">
                  {isKm ? 'កម្រងរូបភាព' : 'Photo Gallery'}
                </h2>
              </div>

              {isAdmin && (
                <PrimaryButton
                  onClick={() =>
                    setEditorState({ open: true, mode: 'create', album: null })
                  }
                >
                  <Plus className="w-4 h-4 stroke-[2]" />
                  <span>{isKm ? 'បង្កើតអាល់ប៊ុម' : 'New Album'}</span>
                </PrimaryButton>
              )}
            </div>

            {/* Search + Clearly Separated Filter Controls (Zero Clipping on 320px–430px) */}
            <div className="space-y-2.5">
              <div className="flex items-center gap-2">
                <SearchInput
                  value={searchQuery}
                  onChange={setSearchQuery}
                  placeholder={isKm ? 'ស្វែងរក...' : 'Search...'}
                  clearLabel={isKm ? 'សម្អាត' : 'Clear'}
                  className="flex-1"
                />
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() =>
                      setEditorState({ open: true, mode: 'create', album: null })
                    }
                    aria-label={isKm ? 'បង្កើតអាល់ប៊ុមថ្មី' : 'New Album'}
                    className="md:hidden shrink-0 inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3.5 rounded-[14px] bg-[var(--wsd-accent)] hover:bg-[var(--wsd-accent-strong)] text-[var(--wsd-accent-fg)] text-[13px] font-medium cursor-pointer wsd-pressable"
                  >
                    <Plus className="w-4 h-4 stroke-[2.2]" />
                    <span>{isKm ? 'បង្កើត' : 'New'}</span>
                  </button>
                )}
              </div>

              {/* Row 1: Year Filters (Wrap naturally — never clipped on 320px) */}
              <div
                role="group"
                aria-label={isKm ? 'តម្រងតាមឆ្នាំ' : 'Filter by year'}
                className="flex flex-wrap items-center gap-1.5"
              >
                {(['all', ...availableYears] as string[]).map((year) => {
                  const active = selectedYear === year;
                  return (
                    <button
                      key={year}
                      type="button"
                      onClick={() => {
                        haptic.selection();
                        setSelectedYear(year);
                      }}
                      className={`min-h-[36px] px-3.5 rounded-full text-[12.5px] transition-all cursor-pointer wsd-pressable whitespace-nowrap ${
                        active
                          ? 'bg-[var(--wsd-accent)] text-[var(--wsd-accent-fg)] font-semibold'
                          : 'wsd-matte-card text-[var(--wsd-text-secondary)] hover:text-[var(--wsd-text)]'
                      } ${year !== 'all' ? 'font-rajdhani tabular-nums' : ''}`}
                    >
                      {year === 'all' ? (isKm ? 'ទាំងអស់' : 'All Years') : year}
                    </button>
                  );
                })}
              </div>

              {/* Row 2 (Admin Only): Clean Underline Status Filter (Zero White Boxes) */}
              {isAdmin && (
                <div
                  role="group"
                  aria-label={isKm ? 'ស្ថានភាពការផ្សព្វផ្សាយ' : 'Publication status'}
                  className="grid grid-cols-3 border-b border-[var(--wsd-hairline)] sm:max-w-xs"
                >
                  {(
                    [
                      { id: 'all', label: isKm ? 'ទាំងអស់' : 'All' },
                      { id: 'published', label: isKm ? 'ផ្សព្វផ្សាយ' : 'Published' },
                      { id: 'draft', label: isKm ? 'ព្រាង' : 'Draft' },
                    ] as const
                  ).map((opt) => {
                    const active = statusFilter === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          haptic.selection();
                          setStatusFilter(opt.id);
                        }}
                        className={`min-h-[38px] px-2 pb-1.5 text-[12.5px] border-b-2 transition-colors cursor-pointer truncate ${
                          active
                            ? 'border-[var(--wsd-accent)] text-[var(--wsd-heading)] font-semibold'
                            : 'border-transparent text-[var(--wsd-text-muted)] hover:text-[var(--wsd-text)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Error State */}
            {error && (
              <div className="wsd-matte-card rounded-[16px] p-5 text-center space-y-3">
                <AlertCircle className="w-7 h-7 text-[var(--wsd-danger)] stroke-[1.7] mx-auto" />
                <p className="text-[13.5px] text-[var(--wsd-text)]">{error}</p>
                <SecondaryButton onClick={loadAlbums}>
                  <RefreshCw className="w-4 h-4 stroke-[1.8]" />
                  <span>{isKm ? 'ព្យាយាមម្តងទៀត' : 'Try Again'}</span>
                </SecondaryButton>
              </div>
            )}

            {/* Loading Skeleton Grid */}
            {loading && !error && (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
                {[0, 1, 2, 3].map((idx) => (
                  <div
                    key={idx}
                    className="wsd-matte-card rounded-[16px] overflow-hidden"
                  >
                    <Skeleton className="w-full aspect-[4/3] rounded-none" />
                    <div className="p-3 space-y-2">
                      <Skeleton className="h-4 w-4/5" />
                      <Skeleton className="h-3 w-1/2" />
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Responsive 2-Column Editorial Album Grid */}
            {!loading && !error && filteredAlbums.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
                {filteredAlbums.map((album,index) => {
                  const cover = getCoverPhoto(album);
                  const photoCount = album.photos.length;
                  const menuOpen = openMenuAlbumId === album.id;

                  return (
                    <article
                      key={album.id}
                      className="group relative wsd-matte-card rounded-[16px] flex flex-col"
                    >
                      <button
                        type="button"
                        onClick={() => openAlbumDetail(album)}
                        className="flex-1 flex flex-col text-left cursor-pointer wsd-pressable rounded-[16px] overflow-hidden"
                      >
                        {/* Prominent Unobstructed Album Cover */}
                        <div className="relative w-full aspect-[4/3] bg-[var(--wsd-surface-secondary)] overflow-hidden">
                          {cover ? (
                            <GalleryImage small
                              src={cover.thumbnail || cover.src}
                              alt={isKm ? album.titleKm : album.titleEn}
                              loading={index<2?"eager":"lazy"}
                              decoding="async"
                              className="w-full h-full object-cover object-center transition-transform duration-300 group-hover:scale-[1.03]"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center">
                              <Images className="w-7 h-7 text-[var(--wsd-text-muted)] stroke-[1.5]" />
                            </div>
                          )}

                          {/* Subtle Admin-Only Draft Tag */}
                          {isAdmin && album.status === 'draft' && (
                            <span className="absolute top-2 left-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/58 backdrop-blur-md border border-white/18 text-[10.5px] text-amber-200 font-medium">
                              <EyeOff className="w-3 h-3 stroke-[1.8]" />
                              <span>{isKm ? 'ព្រាង' : 'Draft'}</span>
                            </span>
                          )}
                        </div>

                        {/* Clean Editorial Title & Single-Display Metadata Row */}
                        <div className="p-2.5 sm:p-3 flex-1 flex flex-col justify-between gap-1.5">
                          <h3 className="text-[13.5px] sm:text-[14.5px] font-medium text-[var(--wsd-text)] leading-[1.6] py-0.5 line-clamp-2 break-words">
                            {isKm ? album.titleKm : album.titleEn}
                          </h3>
                          <div className="flex items-center justify-between gap-1.5 text-[11px] sm:text-[11.5px] text-[var(--wsd-text-muted)] font-rajdhani tabular-nums">
                            <span className="truncate">
                              {formatAlbumDate(album.eventDate, language)}
                            </span>
                            <span className="shrink-0 font-medium text-[var(--wsd-text-secondary)]">
                              {photoCount} {isKm ? 'រូប' : 'photos'}
                            </span>
                          </div>
                        </div>
                      </button>

                      {/* Compact Admin-Only Overflow Menu Trigger (Replaces Repeated Card Footers) */}
                      {isAdmin && (
                        <div
                          className="absolute top-1.5 right-1.5 z-20"
                          data-gallery-menu="true"
                        >
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              haptic.selection();
                              setOpenMenuAlbumId((prev) =>
                                prev === album.id ? null : album.id
                              );
                            }}
                            aria-label={isKm ? 'ជម្រើសគ្រប់គ្រងអាល់ប៊ុម' : 'Album actions'}
                            aria-expanded={menuOpen}
                            className="w-8 h-8 rounded-full bg-black/46 hover:bg-black/62 backdrop-blur-md border border-white/20 text-white flex items-center justify-center cursor-pointer wsd-pressable"
                          >
                            <MoreHorizontal className="w-4 h-4 stroke-[2]" />
                          </button>

                          <AnimatePresence>
                            {menuOpen && (
                              <motion.div
                                role="menu"
                                initial={{ opacity: 0, y: 4, scale: 0.96 }}
                                animate={{ opacity: 1, y: 0, scale: 1 }}
                                exit={{ opacity: 0, y: 2, scale: 0.96 }}
                                transition={{ duration: 0.14 }}
                                className="absolute right-0 mt-1.5 w-40 bg-[var(--wsd-bg)]/95 backdrop-blur-xl border border-[var(--wsd-border)] shadow-[0_0_20px_0_rgba(22,28,26,0.14)] dark:shadow-[0_0_24px_0_rgba(0,0,0,0.58)] rounded-[14px] py-1 z-30 overflow-hidden"
                              >
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setOpenMenuAlbumId(null);
                                    setEditorState({ open: true, mode: 'edit', album });
                                  }}
                                  className="w-full flex items-center gap-2 px-3 py-2 text-[12.5px] text-left text-[var(--wsd-text)] hover:bg-[var(--wsd-accent-soft)] cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5 text-[var(--wsd-accent)] stroke-[1.8]" />
                                  <span>{isKm ? 'កែអាល់ប៊ុម' : 'Edit'}</span>
                                </button>
                                <div className="my-0.5 h-px bg-[var(--wsd-hairline)]" />
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setOpenMenuAlbumId(null);
                                    setPendingDeleteAlbum(album);
                                  }}
                                  className="w-full flex items-center gap-2 px-3 py-2 text-[12.5px] text-left text-[var(--wsd-danger)] hover:bg-[var(--wsd-danger-soft)] cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5 stroke-[1.8]" />
                                  <span>{isKm ? 'លុប' : 'Delete'}</span>
                                </button>
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}

            {/* Empty State */}
            {!loading && !error && filteredAlbums.length === 0 && (
              <div className="wsd-matte-card rounded-[16px] py-12 px-5 text-center space-y-2.5">
                <Images className="w-8 h-8 text-[var(--wsd-text-muted)] stroke-[1.5] mx-auto" />
                <p className="text-[14px] text-[var(--wsd-text)]">
                  {searchQuery || selectedYear !== 'all' || statusFilter !== 'all'
                    ? isKm
                      ? 'មិនមានអាល់ប៊ុមត្រូវតាមការស្វែងរកទេ'
                      : 'No albums match your filter'
                    : isKm
                      ? 'មិនទាន់មានកម្រងរូបភាពនៅឡើយទេ'
                      : 'No photo albums available yet'}
                </p>
                {(searchQuery || selectedYear !== 'all' || statusFilter !== 'all') && (
                  <div className="pt-1">
                    <SecondaryButton onClick={resetFilters}>
                      {isKm ? 'សម្អាតតម្រង' : 'Reset Filters'}
                    </SecondaryButton>
                  </div>
                )}
              </div>
            )}
          </motion.section>
        )}
      </AnimatePresence>

      <Suspense fallback={null}>
      {/* Full-Screen Portal Photo Viewer (Renders Above Entire App Shell) */}
      <AnimatePresence>
        {selectedAlbum && lightboxIndex !== null && (
          <PhotoLightbox
            photos={selectedAlbumPhotos}
            initialIndex={lightboxIndex}
            albumTitle={isKm ? selectedAlbum.titleKm : selectedAlbum.titleEn}
            language={language}
            onClose={() => setLightboxIndex(null)}
            onVisibilityChange={onLightboxOpenChange}
          />
        )}
      </AnimatePresence>

      {/* Admin Create / Edit Album Sheet (Strictly Admin-Only) */}
      <AnimatePresence>
        {isAdmin && editorState.open && (
          <AlbumEditorSheet
            cloud={cloud}
            mode={editorState.mode}
            initialAlbum={editorState.album}
            language={language}
            onClose={() => setEditorState({ open: false, mode: 'create', album: null })}
            pending={pending.filter(item=>item.album===resumeAlbumId)}
            onSave={handleSaveAlbum}
            onDelete={handleDeleteAlbum}
          />
        )}
      </AnimatePresence>

      {/* Admin Delete Confirmation Dialog (Portal above entire App Shell) */}
      <AnimatePresence>
        {isAdmin && pendingDeleteAlbum && (
          <ConfirmDialog
            title={isKm ? 'លុបអាល់ប៊ុម?' : 'Delete album?'}
            description={
              isKm
                ? `លុប «${pendingDeleteAlbum.titleKm}» និងរូបភាពទាំងអស់ក្នុងអាល់ប៊ុមនេះ? មិនអាចត្រឡប់វិញបានទេ។`
                : `Delete "${pendingDeleteAlbum.titleEn}" and all photos in it? This cannot be undone.`
            }
            cancelLabel={isKm ? 'បោះបង់' : 'Cancel'}
            confirmLabel={isKm ? 'លុប' : 'Delete'}
            onCancel={() => setPendingDeleteAlbum(null)}
            onConfirm={() => handleDeleteAlbum(pendingDeleteAlbum.id)}
            zIndexClass="z-[9100]"
          />
        )}
      </AnimatePresence>
      </Suspense>
    </div>
  );
}
