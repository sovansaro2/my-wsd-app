import { createHash } from 'node:crypto';
import { validDay } from '../shared/ledger';
import { galleryMaxPhotos, validAlbumId } from '../shared/gallery';
import type { GalleryAlbum, GalleryPhoto } from '../src/components/gallery/galleryPreviewData';

export class GalleryError extends Error {
  constructor(
    public status: number,
    code: string,
  ) {
    super(code);
  }
}
export type ImagePair = { full: Buffer; thumb: Buffer };
export type PendingPhoto = { album: string; photo: GalleryPhoto };
export interface GalleryStore {
  list(owner?: string): { albums: GalleryAlbum[]; pending: PendingPhoto[] };
  stage(owner: string, album: string, id: string, pair: ImagePair): GalleryPhoto;
  image(owner: string | undefined, album: string, id: string, thumbnail: boolean): Uint8Array;
  save(owner: string, input: GalleryAlbum & { discarded?: string[] }): GalleryAlbum;
  archive(owner: string, id: string, version: number): void;
}

export function media(album: string, id: string): GalleryPhoto {
  const src = '/api/gallery/media/' + album + '/' + id;
  return { id, src, thumbnail: src + '/thumb', captionKm: '', captionEn: '', sortOrder: 0 };
}
export const conflict = () => new GalleryError(409, 'ALBUM_CHANGED');
export const missing = () => new GalleryError(404, 'NOT_FOUND');
function clean(value: unknown, max = 2000) {
  if (typeof value !== 'string' || value.length > max) throw new GalleryError(400, 'INVALID_TEXT');
  return value.trim();
}

type Edit = Parameters<GalleryStore['save']>[1];
export function albumReceipt(owner: string, input: Edit) {
  if (
    !validAlbumId(input?.id) ||
    !validDay(input.eventDate) ||
    !['draft', 'published'].includes(input.status) ||
    !Array.isArray(input.photos) ||
    input.photos.length > galleryMaxPhotos ||
    (input.discarded !== undefined &&
      (!Array.isArray(input.discarded) || !input.discarded.every(validAlbumId))) ||
    (!clean(input.titleKm, 200) && !clean(input.titleEn, 200))
  )
    throw new GalleryError(400, 'INVALID_ALBUM');

  return createHash('sha256')
    .update(JSON.stringify([owner, input]))
    .digest('hex');
}
export function buildAlbum(input: Edit, old: GalleryAlbum | undefined, staged: (id: string) => boolean) {
  const { id } = input;
  const seen = new Set<string>();
  const photos = input.photos.map((p, i) => {
    if (!validAlbumId(p?.id) || seen.has(p.id)) throw new GalleryError(409, 'DUPLICATE_PHOTO');
    seen.add(p.id);
    const existing = old?.photos.find((item) => item.id === p.id);
    if (!existing && !staged(p.id)) throw missing();
    return {
      ...(existing || media(id, p.id)),
      sortOrder: i,
      captionKm: clean(p.captionKm, 300),
      captionEn: clean(p.captionEn, 300),
    };
  });
  if (photos.length && !seen.has(input.coverPhotoId)) throw new GalleryError(400, 'INVALID_COVER');
  const album: GalleryAlbum = {
    id,
    version: input.version! + 1,
    titleKm: clean(input.titleKm, 200),
    titleEn: clean(input.titleEn, 200),
    descriptionKm: clean(input.descriptionKm),
    descriptionEn: clean(input.descriptionEn),
    status: input.status,
    eventDate: input.eventDate,
    coverPhotoId: photos.length ? input.coverPhotoId : '',
    photos,
  };
  return album;
}
