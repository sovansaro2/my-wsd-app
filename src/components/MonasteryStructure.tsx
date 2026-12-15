import { scopedStorage } from '../lib/offlineScope';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { toPng } from 'html-to-image';
import {
  ChevronLeft,
  Download,
  Camera,
  Trash2,
  Loader2,
  CheckCircle2,
  Network,
  Table2,
  X,
} from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { api } from '../lib/apiClient';
import { EmeraldHeaderBackdrop } from './ui/EmeraldHeaderBackdrop';
import { FONT_EMBED_CSS } from '../lib/fontEmbed';

interface MonkMember {
  key: string;
  no: number;
  name: string;
  idCode: string;
  role: string;
  tier: 'abbot' | 'bhikkhu' | 'samanera';
}

interface LayMember {
  key: string;
  no: number;
  name: string;
  role: string;
  group: 'achar' | 'committee_lead' | 'committee_member';
  deceased?: boolean;
}

const PHOTOS_STORAGE_KEY = 'wsd_structure_portraits_4x6_v1';

const MONK_MEMBERS: MonkMember[] = [
  {
    key: 'monk-1',
    no: 1,
    name: 'សុវណ្ណសរោ រីម រ៉ាវី',
    idCode: '013631',
    role: 'គណៈគ្រប់គ្រងសង្ឃ',
    tier: 'abbot',
  },
  {
    key: 'monk-2',
    no: 2,
    name: 'អគ្គធីរោ សៀវ នួន',
    idCode: '170434',
    role: 'ភិក្ខុ',
    tier: 'bhikkhu',
  },
  {
    key: 'monk-3',
    no: 3,
    name: 'ធម្មវិចិត្តោ ប៉ាត វិចិត្ត',
    idCode: '007596',
    role: 'ភិក្ខុ',
    tier: 'bhikkhu',
  },
  {
    key: 'monk-5',
    no: 4,
    name: 'ឈិន ឈិត',
    idCode: '085611',
    role: 'សាមណេរ',
    tier: 'samanera',
  },
];

const LAY_MEMBERS: LayMember[] = [
  {
    key: 'lay-1',
    no: 1,
    name: 'ចាប សេង',
    role: 'អាចារ្យធំ (មរណៈភាព)',
    group: 'achar',
    deceased: true,
  },
  {
    key: 'lay-2',
    no: 2,
    name: 'នៅ សុជាត',
    role: 'អាចារ្យរងទី១',
    group: 'achar',
  },
  {
    key: 'lay-3',
    no: 3,
    name: 'សូ សែម',
    role: 'អាចារ្យរងទី២',
    group: 'achar',
  },
  {
    key: 'lay-4',
    no: 4,
    name: 'សន លាស់',
    role: 'អាចារ្យរងទី៣',
    group: 'achar',
  },
  {
    key: 'lay-5',
    no: 5,
    name: 'ចាប សល់',
    role: 'ប្រធានគណៈកម្មការ',
    group: 'committee_lead',
  },
  {
    key: 'lay-6',
    no: 6,
    name: 'នៅ ថឹង',
    role: 'អនុប្រធានទី១',
    group: 'committee_lead',
  },
  {
    key: 'lay-7',
    no: 7,
    name: 'សំ ភាស់',
    role: 'សមាជិកគណៈកម្មការ',
    group: 'committee_member',
  },
  {
    key: 'lay-8',
    no: 8,
    name: 'សួន សុផល',
    role: 'សមាជិក',
    group: 'committee_member',
  },
  {
    key: 'lay-9',
    no: 9,
    name: 'ហៃ ប៊ុនលី',
    role: 'សមាជិក',
    group: 'committee_member',
  },
  {
    key: 'lay-10',
    no: 10,
    name: 'នៅ ទ្រី',
    role: 'សមាជិក',
    group: 'committee_member',
  },
  {
    key: 'lay-11',
    no: 11,
    name: 'លី ង៉ែត',
    role: 'សមាជិក',
    group: 'committee_member',
  },
  {
    key: 'lay-12',
    no: 12,
    name: 'ហ៊ឹង ហេង',
    role: 'សមាជិក',
    group: 'committee_member',
  },
];

const toKhmerNum = (num: number | string): string => {
  const digits = ['០', '១', '២', '៣', '៤', '៥', '៦', '៧', '៨', '៩'];
  return num
    .toString()
    .split('')
    .map((ch) => (digits[parseInt(ch, 10)] !== undefined ? digits[parseInt(ch, 10)] : ch))
    .join('');
};

/**
 * Center-crop uploaded photo to clean portrait ratio (240x300) for crisp rendering and PNG export.
 */
const compressPortrait4x6 = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Cannot read file'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image'));
      img.onload = () => {
        const targetW = 320;
        const targetH = 400;
        const targetRatio = targetW / targetH;
        const srcRatio = img.width / img.height;

        let sx = 0;
        let sy = 0;
        let sw = img.width;
        let sh = img.height;

        if (srcRatio > targetRatio) {
          sw = img.height * targetRatio;
          sx = (img.width - sw) / 2;
        } else {
          sh = img.width / targetRatio;
          sy = Math.max(0, (img.height - sh) / 4);
        }

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(reader.result as string);
          return;
        }
        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, targetW, targetH);
        resolve(canvas.toDataURL('image/jpeg', 0.88));
      };
      img.src = reader.result as string;
    };
    reader.readAsDataURL(file);
  });

/**
 * Minimal, restrained monochrome portrait placeholder silhouette.
 */
function PortraitPlaceholder4x6({ isMonk }: { isMonk?: boolean }) {
  return (
    <svg
      viewBox="0 0 120 150"
      fill="none"
      aria-hidden="true"
      className="w-full h-full"
    >
      <rect width="120" height="150" className="fill-[#F3F6F5] dark:fill-[#132626]" />
      {/* Subtle head */}
      <circle cx="60" cy="54" r="20" className="fill-[#B7C9C5] dark:fill-[#2D4F4C]" />
      {/* Shoulders */}
      <path
        d="M18 150C21 108 37 88 60 88C83 88 99 108 102 150H18Z"
        className="fill-[#A5BDB8] dark:fill-[#264643]"
      />
      {isMonk ? (
        <path
          d="M40 94L84 150H102C99 118 86 97 68 90L40 94Z"
          className="fill-[#90ADA7] dark:fill-[#2F5753]"
        />
      ) : (
        <path
          d="M50 89L60 104L70 89"
          stroke="white"
          strokeOpacity="0.65"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
}

interface PortraitCard4x6Props {
  memberKey: string;
  photoUrl?: string;
  name: string;
  role: string;
  isMonk?: boolean;
  isLead?: boolean;
  deceased?: boolean;
  canEdit: boolean;
  onEditClick: (key: string, name: string) => void;
}

function PortraitCard4x6({
  memberKey,
  photoUrl,
  name,
  role,
  isMonk,
  isLead,
  deceased,
  canEdit,
  onEditClick,
}: PortraitCard4x6Props) {
  const widthClass = isLead
    ? 'w-[100px] sm:w-[120px]'
    : isMonk
      ? 'w-[86px] sm:w-[104px]'
      : 'w-[76px] sm:w-[94px]';

  return (
    <div className={`flex flex-col items-center text-center ${deceased ? 'opacity-75' : ''}`}>
      {/* Classic Compact Portrait Photo Frame */}
      <div className={`relative ${widthClass} group`}>
        <div
          className={`w-full aspect-[4/5] rounded-[10px] overflow-hidden border bg-white dark:bg-[#102222] shadow-[0_3px_12px_rgba(15,31,27,0.06)] ${
            isLead
              ? 'border-[#0E7466]/45 dark:border-teal-300/45'
              : deceased
                ? 'border-slate-300 dark:border-slate-600'
                : 'border-slate-300/80 dark:border-teal-200/20'
          }`}
        >
          {photoUrl ? (
            <img
              src={photoUrl}
              alt={name}
              crossOrigin={photoUrl.startsWith('http') ? 'anonymous' : undefined}
              className={`w-full h-full object-cover object-top ${deceased ? 'grayscale' : ''}`}
            />
          ) : (
            <PortraitPlaceholder4x6 isMonk={isMonk} />
          )}
        </div>

        {/* Admin Photo Upload Trigger (excluded from PNG export) */}
        {canEdit && (
          <button
            type="button"
            data-export-hide="true"
            onClick={() => onEditClick(memberKey, name)}
            aria-label={`ប្ដូររូបថត ${name}`}
            className="absolute bottom-1.5 right-1.5 w-6 h-6 rounded-full bg-[#0E7466]/90 hover:bg-[#0B5E52] text-white border border-white flex items-center justify-center shadow-sm active:scale-90 transition-all cursor-pointer"
          >
            <Camera className="w-3 h-3" />
          </button>
        )}
      </div>

      {/* Name & Concise Role Below Photo */}
      <div className="mt-2 max-w-[132px] sm:max-w-[160px] px-0.5">
        <div
          className={`${
            isMonk ? 'font-title' : 'font-semibold'
          } ${
            isLead
              ? 'text-[14px] sm:text-[16px]'
              : isMonk
                ? 'text-[12.5px] sm:text-[14.5px]'
                : 'text-[12px] sm:text-[13.5px]'
          } text-[#0F1F1B] dark:text-white leading-[1.5]`}
        >
          {name}
        </div>
        <div className="text-[10.5px] sm:text-[11.5px] text-slate-500 dark:text-slate-400 leading-[1.45] mt-0.5">
          {role}
        </div>
      </div>
    </div>
  );
}

export default function MonasteryStructure({
  userRole,
  isActive = true,
  onBack,
}: {
  userRole?: 'admin' | 'user' | null;
  isActive?: boolean;
  onBack?: () => void;
}) {
  const { language } = useLanguage();
  const mirror = scopedStorage();
  const isKm = language === 'km';
  const isAdmin = userRole === 'admin';

  const [viewMode, setViewMode] = useState<'poster' | 'table'>('poster');
  const [exporting, setExporting] = useState(false);
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);
  const [toast, setToast] = useState('');
  const [portraits, setPortraits] = useState<Record<string, string>>(() => {
    try {
      const saved = mirror.getItem(PHOTOS_STORAGE_KEY);
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });
  const [editingMember, setEditingMember] = useState<{ key: string; name: string } | null>(null);
  const [savingPortrait, setSavingPortrait] = useState(false);

  const posterRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const migratedLegacyRef = useRef(false);

  const saveLocalCache = (next: Record<string, string>) => {
    setPortraits(next);
    try {
      mirror.setItem(PHOTOS_STORAGE_KEY, JSON.stringify(next));
    } catch {}
  };

  const getMemberMeta = (key: string) => {
    const monk = MONK_MEMBERS.find((m) => m.key === key);
    if (monk) return { name: monk.name, role: monk.role };
    const lay = LAY_MEMBERS.find((m) => m.key === key);
    if (lay) return { name: lay.name, role: lay.role };
    return { name: '', role: '' };
  };

  // Load portraits from Database on mount / when tab activates
  useEffect(() => {
    if (!isActive) return;
    let cancelled = false;

    const loadPortraitsFromDb = async () => {
      try {
        const res = await api.getStructurePortraits();
        if (cancelled) return;

        const serverPortraits: Record<string, string> =
          res?.portraits && typeof res.portraits === 'object' ? res.portraits : {};

        // Read any legacy localStorage base64 portraits so previously uploaded local photos aren't lost
        let localSnapshot: Record<string, string> = {};
        try {
          const raw = mirror.getItem(PHOTOS_STORAGE_KEY);
          if (raw) localSnapshot = JSON.parse(raw) || {};
        } catch {}

        const legacyEntries = Object.entries(localSnapshot).filter(
          ([key, val]) =>
            typeof val === 'string' &&
            val.startsWith('data:image/') &&
            !serverPortraits[key]
        );

        // If admin has legacy local-only portraits not yet stored in DB, migrate them automatically
        if (
          isAdmin &&
          !migratedLegacyRef.current &&
          legacyEntries.length > 0 &&
          localStorage.getItem('access_token')
        ) {
          migratedLegacyRef.current = true;
          const syncedMap = { ...serverPortraits };
          for (const [key, dataUrl] of legacyEntries) {
            try {
              const meta = getMemberMeta(key);
              const saved = await api.uploadStructurePortrait(key, {
                member_name: meta.name,
                role_title: meta.role,
                image_data: dataUrl,
              });
              if (saved?.photo_url) {
                syncedMap[key] = saved.photo_url;
              }
            } catch {
              syncedMap[key] = dataUrl;
            }
          }
          if (!cancelled) saveLocalCache(syncedMap);
          return;
        }

        // Otherwise, server database is the authoritative source of truth
        if (Object.keys(serverPortraits).length > 0) {
          saveLocalCache(serverPortraits);
        } else if (legacyEntries.length === 0) {
          saveLocalCache({});
        }
      } catch {
        // Keep cached portraits if offline
      }
    };

    loadPortraitsFromDb();
    return () => {
      cancelled = true;
    };
  }, [isActive, isAdmin]);

  // Close open modals whenever user navigates away from this keep-alive tab
  useEffect(() => {
    if (!isActive) {
      setPreviewImageUrl(null);
      setEditingMember(null);
    }
  }, [isActive]);

  // Support Escape key to dismiss preview/edit modals
  useEffect(() => {
    if (!previewImageUrl && !editingMember) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !savingPortrait) {
        setPreviewImageUrl(null);
        setEditingMember(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewImageUrl, editingMember, savingPortrait]);

  const abbot = MONK_MEMBERS.find((m) => m.tier === 'abbot')!;
  const bhikkhus = MONK_MEMBERS.filter((m) => m.tier === 'bhikkhu');
  const samaneras = MONK_MEMBERS.filter((m) => m.tier === 'samanera');

  const deceasedAchar = LAY_MEMBERS.find((m) => m.deceased);
  const activeAchars = LAY_MEMBERS.filter((m) => m.group === 'achar' && !m.deceased);
  const committeeLeads = LAY_MEMBERS.filter((m) => m.group === 'committee_lead');
  const committeeMembers = LAY_MEMBERS.filter((m) => m.group === 'committee_member');

  const handleOpenPhotoModal = (key: string, name: string) => {
    setEditingMember({ key, name });
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !editingMember) return;

    const targetKey = editingMember.key;
    const meta = getMemberMeta(targetKey);

    try {
      setSavingPortrait(true);
      const compressed = await compressPortrait4x6(file);
      const saved = await api.uploadStructurePortrait(targetKey, {
        member_name: meta.name || editingMember.name,
        role_title: meta.role,
        image_data: compressed,
      });

      const finalUrl = saved?.photo_url || compressed;
      saveLocalCache({ ...portraits, [targetKey]: finalUrl });
      setEditingMember(null);
      setToast(isKm ? 'បានរក្សាទុករូបថតទៅក្នុង Database រួចរាល់' : 'Portrait saved to database');
      setTimeout(() => setToast(''), 2600);
    } catch (err: any) {
      setToast(
        err?.message || (isKm ? 'មិនអាចរក្សាទុករូបភាពបានទេ' : 'Failed to save portrait')
      );
      setTimeout(() => setToast(''), 2800);
    } finally {
      setSavingPortrait(false);
    }
  };

  const handleRemovePhoto = async () => {
    if (!editingMember || savingPortrait) return;
    const targetKey = editingMember.key;
    try {
      setSavingPortrait(true);
      await api.deleteStructurePortrait(targetKey);
      const next = { ...portraits };
      delete next[targetKey];
      saveLocalCache(next);
      setEditingMember(null);
      setToast(isKm ? 'បានលុបរូបថតចេញពី Database រួចរាល់' : 'Portrait removed');
      setTimeout(() => setToast(''), 2500);
    } catch (err: any) {
      setToast(err?.message || (isKm ? 'មិនអាចលុបរូបថតបានទេ' : 'Failed to remove portrait'));
      setTimeout(() => setToast(''), 2600);
    } finally {
      setSavingPortrait(false);
    }
  };

  const generatePosterPng = async (): Promise<string | null> => {
    if (!posterRef.current) return null;
    try {
      setExporting(true);
      await document.fonts?.ready;
      const isDark = document.documentElement.classList.contains('dark');
      const dataUrl = await toPng(posterRef.current, {
        cacheBust: true,
        pixelRatio: 2.5,
        backgroundColor: isDark ? '#0D1E1F' : '#FFFFFF',
        fontEmbedCSS: FONT_EMBED_CSS,
        filter: (node) => {
          if (node instanceof HTMLElement && node.dataset.exportHide === 'true') {
            return false;
          }
          return true;
        },
      });
      return dataUrl;
    } catch {
      setToast(isKm ? 'មិនអាចបង្កើតរូបភាពបានទេ' : 'Could not export image');
      setTimeout(() => setToast(''), 2800);
      return null;
    } finally {
      setExporting(false);
    }
  };

  const handleDownloadPoster = async () => {
    const dataUrl = await generatePosterPng();
    if (!dataUrl) return;
    const link = document.createElement('a');
    link.download = 'រចនាសម្ព័ន្ធ-វត្តស្នាយដួច.png';
    link.href = dataUrl;
    link.click();
    setToast(isKm ? 'បានទាញយករូបភាពរួចរាល់' : 'Image downloaded');
    setTimeout(() => setToast(''), 2800);
  };

  const handleOpenImagePreview = async () => {
    const dataUrl = await generatePosterPng();
    if (dataUrl) setPreviewImageUrl(dataUrl);
  };

  return (
    <div className="w-full max-w-4xl mx-auto flex flex-col pb-10 md:pb-6 font-battambang transition-colors duration-200">
      <div className="w-full space-y-4">
        {/* Top Curved Backdrop + Main Content */}
        <div className="relative -mx-3.5 -mt-4 px-3.5 pt-2.5 md:mx-0 md:mt-0 md:px-0 md:pt-1">
          <EmeraldHeaderBackdrop heightClassName="h-[11rem]" />

          <div className="relative z-10 space-y-3">
            {onBack && (
              <div className="hidden md:flex items-center">
                <button
                  type="button"
                  onClick={onBack}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#0E7466] dark:text-[#2DD4BF] hover:opacity-80 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>{isKm ? 'ត្រឡប់ក្រោយ' : 'Back'}</span>
                </button>
              </div>
            )}

            {viewMode === 'poster' ? (
              /* =====================================================================
                 MINIMALIST CLEAN 4x6 PHOTO ORG-CHART POSTER
                 ===================================================================== */
              <div className="animate-view-enter">
                <div
                  ref={posterRef}
                  className="rounded-[22px] border border-slate-200/90 dark:border-teal-300/18 bg-white dark:bg-[#0D1E1F] shadow-[0_8px_30px_-8px_rgba(15,31,27,0.08)] px-4 py-7 sm:px-9 sm:py-10"
                >
                  {/* Clean Minimal 3-Line Header */}
                  <header className="text-center space-y-1.5 pb-6 mb-7 border-b border-slate-200/80 dark:border-white/[0.08]">
                    <img
                      src="/logo.png"
                      alt="វត្តស្នាយដួច"
                      className="w-12 h-12 sm:w-14 sm:h-14 object-contain mx-auto mb-2.5"
                    />
                    <h2 className="font-moul text-[14.5px] sm:text-[18px] text-[#0F1F1B] dark:text-white leading-[1.85]">
                      រចនាសម្ព័ន្ធព្រះសង្ឃ និងអាចារ្យគណៈកម្មការ
                    </h2>
                    <p className="font-title text-[14px] sm:text-[16px] text-[#0E7466] dark:text-[#2DD4BF] leading-[1.6]">
                      វត្តវារីបាការាម ហៅវត្តស្នាយដួច
                    </p>
                    <p className="text-[11.5px] sm:text-[13px] text-slate-500 dark:text-slate-400 leading-[1.6]">
                      ភូមិពន្សាំង ឃុំជើងគួន ស្រុកសំរោង ខេត្តតាកែវ
                    </p>
                  </header>

                  {/* ================= 1. ព្រះសង្ឃ (ON TOP) ================= */}
                  <section className="flex flex-col items-center">
                    {/* Acting Abbot */}
                    <PortraitCard4x6
                      memberKey={abbot.key}
                      photoUrl={portraits[abbot.key]}
                      name={abbot.name}
                      role={abbot.role}
                      isMonk
                      isLead
                      canEdit={isAdmin}
                      onEditClick={handleOpenPhotoModal}
                    />

                    {/* Clean Thin Tree Connector -> Bhikkhus */}
                    <div className="w-px h-6 bg-slate-300 dark:bg-teal-200/25 mt-2" aria-hidden="true" />
                    <div
                      className="w-[54%] max-w-[260px] h-4 border-t border-l border-r border-slate-300 dark:border-teal-200/25"
                      aria-hidden="true"
                    />

                    {/* 2 Bhikkhus */}
                    <div className="w-full max-w-[440px] grid grid-cols-2 gap-4 sm:gap-10 justify-items-center">
                      {bhikkhus.map((monk) => (
                        <PortraitCard4x6
                          key={monk.key}
                          memberKey={monk.key}
                          photoUrl={portraits[monk.key]}
                          name={monk.name}
                          role={monk.role}
                          isMonk
                          canEdit={isAdmin}
                          onEditClick={handleOpenPhotoModal}
                        />
                      ))}
                    </div>

                    {/* Clean Thin Tree Connector -> Samanera(s) */}
                    {samaneras.length > 0 && (
                      <>
                        <div className="w-px h-7 bg-slate-300 dark:bg-teal-200/25 mt-2.5" aria-hidden="true" />
                        {samaneras.length > 1 ? (
                          <>
                            <div
                              className="w-[54%] max-w-[260px] h-4 border-t border-l border-r border-slate-300 dark:border-teal-200/25"
                              aria-hidden="true"
                            />
                            <div className="w-full max-w-[440px] grid grid-cols-2 gap-4 sm:gap-10 justify-items-center">
                              {samaneras.map((monk) => (
                                <PortraitCard4x6
                                  key={monk.key}
                                  memberKey={monk.key}
                                  photoUrl={portraits[monk.key]}
                                  name={monk.name}
                                  role={monk.role}
                                  isMonk
                                  canEdit={isAdmin}
                                  onEditClick={handleOpenPhotoModal}
                                />
                              ))}
                            </div>
                          </>
                        ) : (
                          <div className="flex justify-center">
                            {samaneras.map((monk) => (
                              <PortraitCard4x6
                                key={monk.key}
                                memberKey={monk.key}
                                photoUrl={portraits[monk.key]}
                                name={monk.name}
                                role={monk.role}
                                isMonk
                                canEdit={isAdmin}
                                onEditClick={handleOpenPhotoModal}
                              />
                            ))}
                          </div>
                        )}
                      </>
                    )}
                  </section>

                  {/* Minimal Section Separator */}
                  <div className="my-8 flex items-center gap-4" aria-hidden="true">
                    <span className="flex-1 h-px bg-slate-200 dark:bg-white/[0.08]" />
                    <span className="text-[11.5px] font-semibold text-[#0E7466] dark:text-[#2DD4BF]">
                      អាចារ្យ និងគណៈកម្មការវត្ត
                    </span>
                    <span className="flex-1 h-px bg-slate-200 dark:bg-white/[0.08]" />
                  </div>

                  {/* ================= 2. អាចារ្យ និងគណៈកម្មការ (BELOW MONKS) ================= */}
                  <section className="flex flex-col items-center">
                    {/* Head Achar (Memorial) */}
                    {deceasedAchar && (
                      <>
                        <PortraitCard4x6
                          memberKey={deceasedAchar.key}
                          photoUrl={portraits[deceasedAchar.key]}
                          name={deceasedAchar.name}
                          role={deceasedAchar.role}
                          deceased
                          canEdit={isAdmin}
                          onEditClick={handleOpenPhotoModal}
                        />
                        <div className="w-px h-5 bg-slate-300 dark:bg-teal-200/25 mt-2" aria-hidden="true" />
                      </>
                    )}

                    {/* Branch to 3 Deputy Achars */}
                    <div
                      className="w-[70%] max-w-[420px] h-4 border-t border-l border-r border-slate-300 dark:border-teal-200/25"
                      aria-hidden="true"
                    />
                    <div className="w-full max-w-[580px] grid grid-cols-3 gap-3 sm:gap-6 justify-items-center">
                      {activeAchars.map((member) => (
                        <PortraitCard4x6
                          key={member.key}
                          memberKey={member.key}
                          photoUrl={portraits[member.key]}
                          name={member.name}
                          role={member.role}
                          canEdit={isAdmin}
                          onEditClick={handleOpenPhotoModal}
                        />
                      ))}
                    </div>

                    {/* Branch to Chairman & Vice Chairman */}
                    <div className="w-px h-6 bg-slate-300 dark:bg-teal-200/25 mt-3" aria-hidden="true" />
                    <div
                      className="w-[54%] max-w-[260px] h-4 border-t border-l border-r border-slate-300 dark:border-teal-200/25"
                      aria-hidden="true"
                    />
                    <div className="w-full max-w-[440px] grid grid-cols-2 gap-4 sm:gap-10 justify-items-center">
                      {committeeLeads.map((leader) => (
                        <PortraitCard4x6
                          key={leader.key}
                          memberKey={leader.key}
                          photoUrl={portraits[leader.key]}
                          name={leader.name}
                          role={leader.role}
                          canEdit={isAdmin}
                          onEditClick={handleOpenPhotoModal}
                        />
                      ))}
                    </div>

                    {/* Branch to 6 Committee Members */}
                    <div className="w-px h-6 bg-slate-300 dark:bg-teal-200/25 mt-3" aria-hidden="true" />
                    <div
                      className="w-[70%] max-w-[420px] h-4 border-t border-l border-r border-slate-300 dark:border-teal-200/25"
                      aria-hidden="true"
                    />
                    <div className="w-full max-w-[580px] grid grid-cols-3 gap-x-3 gap-y-5 sm:gap-x-6 sm:gap-y-7 justify-items-center">
                      {committeeMembers.map((member) => (
                        <PortraitCard4x6
                          key={member.key}
                          memberKey={member.key}
                          photoUrl={portraits[member.key]}
                          name={member.name}
                          role={member.role}
                          canEdit={isAdmin}
                          onEditClick={handleOpenPhotoModal}
                        />
                      ))}
                    </div>
                  </section>
                </div>
              </div>
            ) : (
              /* =====================================================================
                 OFFICIAL ROSTER TABLES VIEW
                 ===================================================================== */
              <div className="space-y-5 animate-view-enter">
                <section className="app-card rounded-[20px] overflow-hidden">
                  <div className="px-4 py-3.5 sm:px-6 sm:py-4 border-b border-slate-100 dark:border-white/[0.07]">
                    <h3 className="font-title text-[15.5px] sm:text-base text-[#0F1F1B] dark:text-white">
                      ១. តារាងស្ថិតិព្រះសង្ឃ (០៤ អង្គ)
                    </h3>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs sm:text-sm">
                      <thead>
                        <tr className="border-b border-slate-200/80 dark:border-white/[0.08] text-slate-500 dark:text-slate-400">
                          <th className="py-3 px-3 sm:px-5 font-semibold w-12 text-center">ល.រ</th>
                          <th className="py-3 px-3 sm:px-5 font-semibold">គោត្តនាម/នាម</th>
                          <th className="py-3 px-3 sm:px-5 font-semibold text-center">អត្តលេខឆាយា/សង្ឃដីកា</th>
                          <th className="py-3 px-3 sm:px-5 font-semibold">តួនាទី</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-white/[0.06]">
                        {MONK_MEMBERS.map((m) => (
                          <tr key={m.idCode} className="hover:bg-teal-50/30 dark:hover:bg-teal-950/20 transition-colors">
                            <td className="py-3 px-3 sm:px-5 text-center font-rajdhani font-semibold text-slate-500 dark:text-slate-400">
                              {isKm ? toKhmerNum(m.no) : m.no}
                            </td>
                            <td className="py-3 px-3 sm:px-5 font-semibold text-[#0F1F1B] dark:text-white whitespace-nowrap">
                              {m.name}
                            </td>
                            <td className="py-3 px-3 sm:px-5 text-center font-rajdhani font-semibold text-[#0E7466] dark:text-[#2DD4BF] tracking-wider">
                              {m.idCode}
                            </td>
                            <td className="py-3 px-3 sm:px-5 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                              {m.role}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>

                <section className="app-card rounded-[20px] overflow-hidden">
                  <div className="px-4 py-3.5 sm:px-6 sm:py-4 border-b border-slate-100 dark:border-white/[0.07]">
                    <h3 className="font-title text-[15.5px] sm:text-base text-[#0F1F1B] dark:text-white">
                      ២. តារាងស្ថិតិ អាចារ្យ និងគណៈកម្មការវត្ត (១១ នាក់)
                    </h3>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs sm:text-sm">
                      <thead>
                        <tr className="border-b border-slate-200/80 dark:border-white/[0.08] text-slate-500 dark:text-slate-400">
                          <th className="py-3 px-3 sm:px-5 font-semibold w-12 text-center">ល.រ</th>
                          <th className="py-3 px-3 sm:px-5 font-semibold">គោត្តនាម/នាម</th>
                          <th className="py-3 px-3 sm:px-5 font-semibold">តួនាទី</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-white/[0.06]">
                        {LAY_MEMBERS.map((m) => (
                          <tr
                            key={m.no}
                            className={`hover:bg-teal-50/30 dark:hover:bg-teal-950/20 transition-colors ${
                              m.deceased ? 'opacity-70' : ''
                            }`}
                          >
                            <td className="py-3 px-3 sm:px-5 text-center font-rajdhani font-semibold text-slate-500 dark:text-slate-400">
                              {isKm ? toKhmerNum(m.no) : m.no}
                            </td>
                            <td className="py-3 px-3 sm:px-5 font-semibold text-[#0F1F1B] dark:text-white whitespace-nowrap">
                              {m.name}
                            </td>
                            <td className="py-3 px-3 sm:px-5 text-slate-700 dark:text-slate-300">
                              {m.role}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              </div>
            )}
          </div>
        </div>

        {/* Bottom Single-Row Action Bar */}
        <div className="app-card rounded-[20px] px-3 py-2.5 sm:px-5 sm:py-3 overflow-x-auto no-scrollbar">
          <div className="flex flex-nowrap items-center justify-between gap-2.5 sm:gap-4 min-w-max sm:min-w-0">
            <div className="flex flex-nowrap items-center gap-3 sm:gap-5 shrink-0">
              <button
                type="button"
                onClick={() => setViewMode('poster')}
                className={`py-1 inline-flex items-center gap-1 text-[11.5px] sm:text-sm font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  viewMode === 'poster'
                    ? 'border-[#0E7466] text-[#0E7466] dark:border-[#2DD4BF] dark:text-[#2DD4BF]'
                    : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-[#0F1F1B] dark:hover:text-slate-200'
                }`}
              >
                <Network className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                <span>{isKm ? 'រចនាសម្ព័ន្ធ' : 'Chart'}</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('table')}
                className={`py-1 inline-flex items-center gap-1 text-[11.5px] sm:text-sm font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  viewMode === 'table'
                    ? 'border-[#0E7466] text-[#0E7466] dark:border-[#2DD4BF] dark:text-[#2DD4BF]'
                    : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-[#0F1F1B] dark:hover:text-slate-200'
                }`}
              >
                <Table2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                <span>{isKm ? 'តារាងស្ថិតិ' : 'Table'}</span>
              </button>
            </div>

            {viewMode === 'poster' && (
              <div className="flex flex-nowrap items-center gap-2.5 sm:gap-3.5 shrink-0 ml-auto">
                <button
                  type="button"
                  disabled={exporting}
                  onClick={handleOpenImagePreview}
                  className="text-[11.5px] sm:text-xs font-semibold text-[#0E7466] dark:text-[#2DD4BF] hover:opacity-80 active:scale-95 transition-all cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {isKm ? 'មើលជារូបភាព' : 'Preview'}
                </button>
                <button
                  type="button"
                  disabled={exporting}
                  onClick={handleDownloadPoster}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 sm:px-3.5 rounded-xl bg-[#2B8E81] hover:bg-[#23776C] text-white text-[11.5px] sm:text-xs font-semibold shadow-sm active:scale-95 transition-all cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
                >
                  {exporting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  ) : (
                    <Download className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>{isKm ? 'ទាញយករូបភាព' : 'Save PNG'}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Hidden File Input for Admin 4x6 Portrait Upload */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={handleFileChange}
        className="hidden"
      />

      {/* Admin Portrait Upload / Remove Modal (Portaled above app header & dock) */}
      {isActive &&
        editingMember &&
        createPortal(
          <div
            className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/55 backdrop-blur-sm"
            onClick={() => setEditingMember(null)}
          >
            <div
              className="bg-white dark:bg-[#0F2020] w-full max-w-xs rounded-2xl border border-slate-200 dark:border-teal-300/15 shadow-2xl p-5 space-y-4 font-battambang"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <h4 className="font-title text-base text-[#0F1F1B] dark:text-white truncate pr-2">
                  {editingMember.name}
                </h4>
                <button
                  type="button"
                  onClick={() => setEditingMember(null)}
                  className="w-7 h-7 flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-2.5">
                <button
                  type="button"
                  disabled={savingPortrait}
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full h-10 rounded-xl bg-[#2B8E81] hover:bg-[#23776C] text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  {savingPortrait ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Camera className="w-4 h-4" />
                  )}
                  <span>
                    {savingPortrait
                      ? isKm
                        ? 'កំពុងផ្ទុកទៅ Database...'
                        : 'Saving...'
                      : isKm
                        ? 'ជ្រើសរើសរូបថត (4x6)'
                        : 'Choose Photo (4x6)'}
                  </span>
                </button>

                {portraits[editingMember.key] && (
                  <button
                    type="button"
                    disabled={savingPortrait}
                    onClick={handleRemovePhoto}
                    className="w-full h-10 rounded-xl border border-rose-200 dark:border-rose-500/30 text-rose-600 dark:text-rose-400 text-sm font-medium flex items-center justify-center gap-2 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer disabled:opacity-60"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>{isKm ? 'លុបរូបថតចេញ' : 'Remove Photo'}</span>
                  </button>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Fullscreen Generated Image Preview Modal (Portaled above app header & bottom dock) */}
      {isActive &&
        previewImageUrl &&
        createPortal(
          <div
            className="fixed inset-0 z-[9999] flex flex-col bg-black/85 backdrop-blur-md pt-safe pb-safe font-battambang"
            onClick={() => setPreviewImageUrl(null)}
          >
            {/* Sticky Top Bar clearly visible above all app UI */}
            <div
              className="shrink-0 flex items-center justify-between gap-3 px-4 py-3 border-b border-white/10 text-white"
              onClick={(e) => e.stopPropagation()}
            >
              <span className="font-title text-sm sm:text-base truncate">
                {isKm ? 'រូបភាពរចនាសម្ព័ន្ធវត្តស្នាយដួច' : 'Wat Snay Duoc Structure'}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={previewImageUrl}
                  download="រចនាសម្ព័ន្ធ-វត្តស្នាយដួច.png"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#2B8E81] hover:bg-[#23776C] text-white text-xs font-semibold"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{isKm ? 'ទាញយក PNG' : 'Download PNG'}</span>
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewImageUrl(null)}
                  aria-label="Close"
                  className="w-9 h-9 rounded-full bg-white/20 hover:bg-white/30 text-white flex items-center justify-center cursor-pointer active:scale-90 transition-all"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Scrollable Preview Canvas */}
            <div className="flex-1 overflow-auto p-3 sm:p-6 flex items-start justify-center">
              <div
                className="w-full max-w-3xl rounded-2xl overflow-hidden bg-white shadow-2xl"
                onClick={(e) => e.stopPropagation()}
              >
                <img
                  src={previewImageUrl}
                  alt="រចនាសម្ព័ន្ធវត្តស្នាយដួច"
                  className="w-full h-auto block"
                />
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Toast Notification */}
      {isActive &&
        toast &&
        createPortal(
          <div className="fixed bottom-[calc(5.65rem+env(safe-area-inset-bottom))] md:bottom-6 right-4 sm:right-6 z-[9998] flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/95 dark:bg-[#0F2020]/95 backdrop-blur-xl shadow-lg border border-[#0E7466]/20 text-xs font-battambang text-[#0F1F1B] dark:text-white">
            <CheckCircle2 className="w-4 h-4 text-[#0E7466] dark:text-[#2DD4BF] shrink-0" />
            <span>{toast}</span>
          </div>,
          document.body
        )}
    </div>
  );
}
