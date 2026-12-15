import React, { useRef, useState } from 'react';
import { AnimatePresence } from 'motion/react';
import {
  Upload,
  Star,
  ArrowLeft,
  ArrowRight,
  Trash2,
  AlertCircle,
  Check,
  ImagePlus,
} from 'lucide-react';
import type { GalleryAlbum, GalleryAlbumStatus, GalleryPhoto } from './galleryPreviewData';
import { PrimaryButton, SecondaryButton } from '../ui/LiquidGlass';
import { ModalSheet, ConfirmDialog } from '../ui/ModalOverlay';

interface AlbumEditorSheetProps {
  mode: 'create' | 'edit';
  initialAlbum?: GalleryAlbum | null;
  language: 'km' | 'en';
  onClose: () => void;
  onSave: (album: GalleryAlbum) => void;
  onDelete?: (albumId: string) => void;
}

interface StagingFileItem {
  id: string;
  name: string;
  sizeLabel: string;
  progress: number;
  done: boolean;
}

const formatFileSize = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const FORM_ID = 'wsd-album-editor-form';

export const AlbumEditorSheet: React.FC<AlbumEditorSheetProps> = ({
  mode,
  initialAlbum,
  language,
  onClose,
  onSave,
  onDelete,
}) => {
  const isKm = language === 'km';
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [titleKm, setTitleKm] = useState(initialAlbum?.titleKm || '');
  const [titleEn, setTitleEn] = useState(initialAlbum?.titleEn || '');
  const [descriptionKm, setDescriptionKm] = useState(initialAlbum?.descriptionKm || '');
  const [eventDate, setEventDate] = useState(
    initialAlbum?.eventDate || new Date().toISOString().slice(0, 10)
  );
  const [status, setStatus] = useState<GalleryAlbumStatus>(initialAlbum?.status || 'draft');
  const [photos, setPhotos] = useState<GalleryPhoto[]>(() =>
    initialAlbum ? [...initialAlbum.photos].sort((a, b) => a.sortOrder - b.sortOrder) : []
  );
  const [coverPhotoId, setCoverPhotoId] = useState<string>(
    initialAlbum?.coverPhotoId || initialAlbum?.photos[0]?.id || ''
  );
  const [stagingFiles, setStagingFiles] = useState<StagingFileItem[]>([]);
  const [validationError, setValidationError] = useState('');
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const handleFilesSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []).filter((f) => f.type.startsWith('image/'));
    if (files.length === 0) return;

    setValidationError('');

    const newStaged: StagingFileItem[] = files.map((file, idx) => ({
      id: `stage-${Date.now()}-${idx}`,
      name: file.name,
      sizeLabel: formatFileSize(file.size),
      progress: 15,
      done: false,
    }));
    setStagingFiles((prev) => [...newStaged, ...prev].slice(0, 8));

    // Read local files strictly for browser preview (not persisted to backend)
    files.forEach((file, idx) => {
      const stageId = newStaged[idx].id;
      const reader = new FileReader();
      reader.onprogress = (evt) => {
        if (evt.lengthComputable) {
          const pct = Math.min(95, Math.max(20, Math.round((evt.loaded / evt.total) * 100)));
          setStagingFiles((prev) =>
            prev.map((item) => (item.id === stageId ? { ...item, progress: pct } : item))
          );
        }
      };
      reader.onload = () => {
        const dataUrl = typeof reader.result === 'string' ? reader.result : '';
        if (!dataUrl) return;
        const photoId = `local-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`;
        setPhotos((prev) => {
          const next: GalleryPhoto[] = [
            ...prev,
            {
              id: photoId,
              src: dataUrl,
              captionKm: file.name.replace(/\.[^.]+$/, ''),
              captionEn: file.name.replace(/\.[^.]+$/, ''),
              sortOrder: prev.length,
              isLocalPreview: true,
              fileName: file.name,
              fileSizeLabel: formatFileSize(file.size),
            },
          ];
          if (!coverPhotoId && next.length > 0) {
            setCoverPhotoId(next[0].id);
          }
          return next;
        });
        setStagingFiles((prev) =>
          prev.map((item) =>
            item.id === stageId ? { ...item, progress: 100, done: true } : item
          )
        );
      };
      reader.readAsDataURL(file);
    });

    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const movePhoto = (index: number, direction: -1 | 1) => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= photos.length) return;
    setPhotos((prev) => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(targetIndex, 0, moved);
      return next.map((item, idx) => ({ ...item, sortOrder: idx }));
    });
  };

  const removePhoto = (photoId: string) => {
    setPhotos((prev) => {
      const remaining = prev
        .filter((p) => p.id !== photoId)
        .map((item, idx) => ({ ...item, sortOrder: idx }));
      if (coverPhotoId === photoId) {
        setCoverPhotoId(remaining[0]?.id || '');
      }
      return remaining;
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedKm = titleKm.trim();
    const trimmedEn = titleEn.trim();
    if (!trimmedKm && !trimmedEn) {
      setValidationError(isKm ? 'សូមបញ្ចូលឈ្មោះអាល់ប៊ុម' : 'Enter an album title');
      return;
    }

    const normalizedPhotos = photos.map((p, idx) => ({ ...p, sortOrder: idx }));
    const resolvedCoverId =
      normalizedPhotos.find((p) => p.id === coverPhotoId)?.id ||
      normalizedPhotos[0]?.id ||
      '';

    const album: GalleryAlbum = {
      id: initialAlbum?.id || `alb-preview-${Date.now()}`,
      titleKm: trimmedKm || trimmedEn,
      titleEn: trimmedEn || trimmedKm,
      descriptionKm: descriptionKm.trim(),
      descriptionEn: descriptionKm.trim(),
      eventDate: eventDate || new Date().toISOString().slice(0, 10),
      status,
      coverPhotoId: resolvedCoverId,
      photos: normalizedPhotos,
    };

    onSave(album);
  };

  const sheetTitle =
    mode === 'create'
      ? isKm
        ? 'បង្កើតអាល់ប៊ុម'
        : 'New Album'
      : isKm
        ? 'កែអាល់ប៊ុម'
        : 'Edit Album';

  const canDelete = mode === 'edit' && Boolean(initialAlbum && onDelete);

  return (
    <>
      <ModalSheet
        onClose={onClose}
        ariaLabel={sheetTitle}
        closeLabel={isKm ? 'បិទ' : 'Close'}
        maxWidthClass="sm:max-w-xl"
        zIndexClass="z-[9000]"
        title={
          <h2 className="font-title text-[16px] text-[var(--wsd-text)] leading-[1.55] truncate">
            {sheetTitle}
          </h2>
        }
        bodyClassName="px-4 py-3"
        footer={
          <div className="flex items-center gap-2">
            {canDelete && (
              <button
                type="button"
                onClick={() => setConfirmDeleteOpen(true)}
                aria-label={isKm ? 'លុប' : 'Delete'}
                className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3 rounded-[14px] text-[13.5px] font-medium text-[var(--wsd-danger)] hover:bg-[var(--wsd-danger-soft)] transition-colors cursor-pointer wsd-pressable shrink-0"
              >
                <Trash2 className="w-4 h-4 stroke-[1.85]" />
                <span>{isKm ? 'លុប' : 'Delete'}</span>
              </button>
            )}
            <SecondaryButton onClick={onClose} className="flex-1">
              {isKm ? 'បោះបង់' : 'Cancel'}
            </SecondaryButton>
            <PrimaryButton type="submit" form={FORM_ID} className="flex-1">
              {isKm ? 'រក្សាទុក' : 'Save'}
            </PrimaryButton>
          </div>
        }
      >
        <form id={FORM_ID} onSubmit={handleSubmit} className="space-y-3 pb-1">
          {/* Concise, truthful preview-only notice */}
          <div className="flex items-center gap-2 px-3 py-2 rounded-[12px] bg-[var(--wsd-accent-soft)] border border-[var(--wsd-hairline)] text-[12px] text-[var(--wsd-text-secondary)] leading-[1.5]">
            <AlertCircle className="w-3.5 h-3.5 text-[var(--wsd-accent)] shrink-0 stroke-[1.8]" />
            <span>
              {isKm
                ? 'ទម្រង់សាកល្បង៖ ការកែប្រែរក្សាទុកតែក្នុងអេក្រង់នេះប៉ុណ្ណោះ។'
                : 'Preview only: changes stay in this session.'}
            </span>
          </div>

          {validationError && (
            <div className="text-[12.5px] text-[var(--wsd-danger)] px-3 py-2 rounded-[12px] bg-[var(--wsd-danger-soft)]">
              {validationError}
            </div>
          )}

          {/* Album Title (Khmer) */}
          <div className="space-y-1">
            <label className="block text-[12.5px] text-[var(--wsd-text-secondary)]">
              {isKm ? 'ឈ្មោះអាល់ប៊ុម (ខ្មែរ)' : 'Album Title (Khmer)'}
            </label>
            <input
              type="text"
              value={titleKm}
              onChange={(e) => setTitleKm(e.target.value)}
              placeholder={isKm ? 'បុណ្យកឋិនទានសាមគ្គី...' : 'Kathina Ceremony...'}
              className="w-full min-h-[44px] px-3 rounded-[13px] bg-[var(--wsd-surface)] border border-[var(--wsd-border)] text-[14px] text-[var(--wsd-text)] placeholder:text-[var(--wsd-text-muted)] focus:outline-none focus:border-[var(--wsd-accent)]"
            />
          </div>

          {/* English Title + Event Date */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="block text-[12.5px] text-[var(--wsd-text-secondary)]">
                {isKm ? 'ឈ្មោះ (EN)' : 'Title (EN)'}
              </label>
              <input
                type="text"
                value={titleEn}
                onChange={(e) => setTitleEn(e.target.value)}
                placeholder="English title"
                className="w-full min-h-[44px] px-3 rounded-[13px] bg-[var(--wsd-surface)] border border-[var(--wsd-border)] text-[14px] font-rajdhani text-[var(--wsd-text)] placeholder:text-[var(--wsd-text-muted)] focus:outline-none focus:border-[var(--wsd-accent)]"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-[12.5px] text-[var(--wsd-text-secondary)]">
                {isKm ? 'កាលបរិច្ឆេទ' : 'Date'}
              </label>
              <input
                type="date"
                value={eventDate}
                onChange={(e) => setEventDate(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-[13px] bg-[var(--wsd-surface)] border border-[var(--wsd-border)] text-[14px] font-rajdhani tabular-nums text-[var(--wsd-text)] focus:outline-none focus:border-[var(--wsd-accent)]"
              />
            </div>
          </div>

          {/* Description */}
          <div className="space-y-1">
            <label className="block text-[12.5px] text-[var(--wsd-text-secondary)]">
              {isKm ? 'បរិយាយ' : 'Description'}
            </label>
            <textarea
              rows={2}
              value={descriptionKm}
              onChange={(e) => setDescriptionKm(e.target.value)}
              placeholder={isKm ? 'ព័ត៌មានសង្ខេប...' : 'Short description...'}
              className="w-full px-3 py-2 rounded-[13px] bg-[var(--wsd-surface)] border border-[var(--wsd-border)] text-[14px] text-[var(--wsd-text)] placeholder:text-[var(--wsd-text-muted)] focus:outline-none focus:border-[var(--wsd-accent)] resize-none leading-[1.6]"
            />
          </div>

          {/* Publish Status Segmented Control */}
          <div className="space-y-1">
            <span className="block text-[12.5px] text-[var(--wsd-text-secondary)]">
              {isKm ? 'ស្ថានភាព' : 'Status'}
            </span>
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-[13px] bg-[var(--wsd-surface-secondary)]/70 border border-[var(--wsd-hairline)]">
              <button
                type="button"
                onClick={() => setStatus('published')}
                className={`min-h-[38px] rounded-[10px] text-[13px] transition-all cursor-pointer ${
                  status === 'published'
                    ? 'bg-[var(--wsd-surface)] text-[var(--wsd-accent)] font-semibold shadow-xs'
                    : 'text-[var(--wsd-text-secondary)] hover:text-[var(--wsd-text)]'
                }`}
              >
                {isKm ? 'ផ្សព្វផ្សាយ' : 'Published'}
              </button>
              <button
                type="button"
                onClick={() => setStatus('draft')}
                className={`min-h-[38px] rounded-[10px] text-[13px] transition-all cursor-pointer ${
                  status === 'draft'
                    ? 'bg-[var(--wsd-surface)] text-[var(--wsd-warning)] font-semibold shadow-xs'
                    : 'text-[var(--wsd-text-secondary)] hover:text-[var(--wsd-text)]'
                }`}
              >
                {isKm ? 'ព្រាង' : 'Draft'}
              </button>
            </div>
          </div>

          {/* Multi-Photo Selection & Preparation Progress */}
          <div className="space-y-2 pt-0.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12.5px] text-[var(--wsd-text-secondary)]">
                {isKm ? `រូបភាព (${photos.length})` : `Photos (${photos.length})`}
              </span>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                onChange={handleFilesSelected}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-[12px] wsd-glass-control text-[12.5px] text-[var(--wsd-accent)] font-medium cursor-pointer wsd-pressable"
              >
                <ImagePlus className="w-4 h-4 stroke-[1.8]" />
                <span>{isKm ? 'បន្ថែមរូបភាព' : 'Add Photos'}</span>
              </button>
            </div>

            {/* Staging Progress */}
            {stagingFiles.length > 0 && (
              <div className="space-y-1.5 p-2.5 rounded-[13px] bg-[var(--wsd-surface)] border border-[var(--wsd-border)]">
                <div className="flex items-center justify-between text-[11.5px] text-[var(--wsd-text-secondary)]">
                  <span className="flex items-center gap-1.5">
                    <Upload className="w-3.5 h-3.5 text-[var(--wsd-accent)]" />
                    {isKm ? 'កំពុងរៀបចំ' : 'Preparing'}
                  </span>
                  <span className="font-rajdhani font-semibold">
                    {stagingFiles.filter((f) => f.done).length}/{stagingFiles.length}
                  </span>
                </div>
                {stagingFiles.map((file) => (
                  <div key={file.id} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="truncate text-[var(--wsd-text)] font-rajdhani">
                        {file.name}
                      </span>
                      <span className="shrink-0 font-rajdhani text-[var(--wsd-text-muted)] flex items-center gap-1">
                        <span>{file.sizeLabel}</span>
                        {file.done ? (
                          <Check className="w-3.5 h-3.5 text-[var(--wsd-success)]" />
                        ) : (
                          <span>{file.progress}%</span>
                        )}
                      </span>
                    </div>
                    <div className="h-1 rounded-full bg-[var(--wsd-surface-secondary)] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[var(--wsd-accent)] transition-all duration-200"
                        style={{ width: `${file.progress}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Photo Grid with Cover Selector & Ordering Controls */}
            {photos.length > 0 ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {photos.map((photo, idx) => {
                  const isCover = photo.id === coverPhotoId;
                  return (
                    <div
                      key={photo.id}
                      className={`rounded-[13px] overflow-hidden border bg-[var(--wsd-surface)] transition-colors ${
                        isCover
                          ? 'border-[var(--wsd-accent)] ring-1 ring-[var(--wsd-accent)]/35'
                          : 'border-[var(--wsd-border)]'
                      }`}
                    >
                      <div className="relative aspect-[4/3] bg-[var(--wsd-surface-secondary)]">
                        <img
                          src={photo.src}
                          alt=""
                          className="w-full h-full object-cover"
                        />
                        <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-[7px] bg-black/55 backdrop-blur-md text-[10px] font-rajdhani font-semibold text-white tabular-nums">
                          #{idx + 1}
                        </span>
                      </div>

                      <div className="p-1 flex items-center justify-between gap-1">
                        <button
                          type="button"
                          onClick={() => setCoverPhotoId(photo.id)}
                          title={isKm ? 'គម្រប' : 'Cover'}
                          className={`inline-flex items-center gap-1 px-1.5 h-8 rounded-[8px] text-[11px] cursor-pointer transition-colors ${
                            isCover
                              ? 'text-[var(--wsd-accent)] font-semibold'
                              : 'text-[var(--wsd-text-muted)] hover:text-[var(--wsd-text)]'
                          }`}
                        >
                          <Star
                            className={`w-3.5 h-3.5 ${
                              isCover ? 'fill-current text-[var(--wsd-accent)]' : ''
                            }`}
                          />
                          <span>{isKm ? 'គម្រប' : 'Cover'}</span>
                        </button>

                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => movePhoto(idx, -1)}
                            disabled={idx === 0}
                            aria-label={isKm ? 'រំកិលទៅមុខ' : 'Move earlier'}
                            className="w-7 h-8 rounded-[8px] flex items-center justify-center text-[var(--wsd-text-secondary)] hover:text-[var(--wsd-text)] disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowLeft className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => movePhoto(idx, 1)}
                            disabled={idx === photos.length - 1}
                            aria-label={isKm ? 'រំកិលទៅក្រោយ' : 'Move later'}
                            className="w-7 h-8 rounded-[8px] flex items-center justify-center text-[var(--wsd-text-secondary)] hover:text-[var(--wsd-text)] disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => removePhoto(photo.id)}
                            aria-label={isKm ? 'លុប' : 'Remove'}
                            className="w-7 h-8 rounded-[8px] flex items-center justify-center text-[var(--wsd-text-muted)] hover:text-[var(--wsd-danger)] cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-full py-6 px-4 rounded-[14px] border border-dashed border-[var(--wsd-hairline-strong)] text-center hover:border-[var(--wsd-accent)] transition-colors cursor-pointer"
              >
                <ImagePlus className="w-6 h-6 text-[var(--wsd-accent)] stroke-[1.6] mx-auto mb-1" />
                <p className="text-[13px] text-[var(--wsd-text)]">
                  {isKm ? 'បន្ថែមរូបភាព' : 'Add Photos'}
                </p>
              </button>
            )}
          </div>
        </form>
      </ModalSheet>

      {/* Nested Portal Delete Confirmation layered above AlbumEditorSheet */}
      <AnimatePresence>
        {confirmDeleteOpen && initialAlbum && onDelete && (
          <ConfirmDialog
            title={isKm ? 'លុបអាល់ប៊ុម?' : 'Delete album?'}
            description={
              isKm
                ? `លុប «${initialAlbum.titleKm}» និងរូបភាពទាំងអស់ក្នុងអាល់ប៊ុមនេះ? មិនអាចត្រឡប់វិញបានទេ។`
                : `Delete "${initialAlbum.titleEn}" and all photos in it? This cannot be undone.`
            }
            cancelLabel={isKm ? 'បោះបង់' : 'Cancel'}
            confirmLabel={isKm ? 'លុប' : 'Delete'}
            onCancel={() => setConfirmDeleteOpen(false)}
            onConfirm={() => {
              setConfirmDeleteOpen(false);
              onDelete(initialAlbum.id);
            }}
            zIndexClass="z-[9150]"
          />
        )}
      </AnimatePresence>
    </>
  );
};
