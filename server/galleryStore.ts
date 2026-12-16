import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { validDay } from '../shared/ledger';
import { galleryMaxPhotos, validAlbumId } from '../shared/gallery';
import {
  createInitialPreviewAlbums,
  type GalleryAlbum,
  type GalleryPhoto,
} from '../src/components/gallery/galleryPreviewData';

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

// Local mock only. Synchronous transactions are short, image processing happens outside them.
export class LocalGallery implements GalleryStore {
  private db: DatabaseSync;
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db
      .exec(`CREATE TABLE IF NOT EXISTS albums(id TEXT PRIMARY KEY,doc TEXT NOT NULL, archived INTEGER DEFAULT 0, receipt TEXT);
    CREATE TABLE IF NOT EXISTS media(album TEXT,id TEXT,owner TEXT,full BLOB,thumb BLOB,pending INTEGER,PRIMARY KEY(album,id,owner));`);
    const seed = this.db.prepare('INSERT OR IGNORE INTO albums(id,doc) VALUES (?,?)');
    for (const a of createInitialPreviewAlbums()) seed.run(a.id, JSON.stringify({ ...a, version: 1 }));
  }
  close() {
    this.db.close();
  }
  private row(id: string) {
    return this.db.prepare('SELECT doc,archived,receipt FROM albums WHERE id=?').get(id);
  }
  private album(id: string): GalleryAlbum | undefined {
    const row = this.row(id);
    if (row?.archived) throw missing();
    return row && JSON.parse(String(row.doc));
  }
  list(owner?: string) {
    const albums = this.db
      .prepare('SELECT doc FROM albums WHERE archived=0')
      .all()
      .map((r) => JSON.parse(String(r.doc)) as GalleryAlbum)
      .filter((a) => a.status === 'published' || owner);
    const pending = owner
      ? this.db
          .prepare('SELECT album,id FROM media WHERE owner=? AND pending=1 ORDER BY rowid')
          .all(owner)
          .map((r) => ({ album: String(r.album), photo: media(String(r.album), String(r.id)) }))
      : [];
    return { albums, pending };
  }
  stage(owner: string, album: string, id: string, pair: ImagePair) {
    if (!validAlbumId(album)) throw missing();
    const a = this.album(album);
    if (a?.photos.some((p) => p.id === id)) return media(album, id);
    const n = this.db
      .prepare('SELECT count(*) AS n FROM media WHERE album=? AND pending=1 AND owner=? AND id<>?')
      .get(album, owner, id);
    if (Number(n?.n) >= galleryMaxPhotos) throw new GalleryError(413, 'ALBUM_FULL');
    this.db
      .prepare(`INSERT INTO media VALUES(?,?,?,?,?,1) ON CONFLICT(album,id,owner) DO UPDATE SET pending=1`)
      .run(album, id, owner, pair.full, pair.thumb);
    return media(album, id);
  }
  image(owner: string | undefined, album: string, id: string, thumbnail: boolean) {
    const a = this.album(album);
    const saved = a?.photos.some((p) => p.id === id) && (owner || a.status === 'published');
    if (!saved && !owner) throw missing();
    const condition = saved ? 'pending=0' : 'pending=1 AND owner=?';
    const row = this.db
      .prepare(
        'SELECT ' +
          (thumbnail ? 'thumb' : 'full') +
          ' AS bytes FROM media WHERE album=? AND id=? AND ' +
          condition,
      )
      .get(album, id, ...(saved ? [] : [owner!]));
    if (!row) throw missing();
    return row.bytes as Uint8Array;
  }
  private transaction<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  save(owner: string, input: GalleryAlbum & { discarded?: string[] }) {
    const receipt = albumReceipt(owner, input);
    const { id } = input;
    return this.transaction(() => {
      const old = this.album(id);
      if (old && this.row(id)?.receipt === receipt) return old;
      if ((old?.version ?? 0) !== input.version) throw conflict();
      const album = buildAlbum(input, old, (photoId) => {
        const result = this.db
          .prepare('UPDATE media SET pending=0 WHERE album=? AND id=? AND owner=? AND pending=1')
          .run(id, photoId, owner);
        return !!result.changes;
      });
      this.db
        .prepare(
          'INSERT INTO albums(id,doc,receipt) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET doc=excluded.doc,receipt=excluded.receipt',
        )
        .run(id, JSON.stringify(album), receipt);
      // A separate tab may have staged photos while this editor was open.
      const discard = this.db.prepare(
        'UPDATE media SET pending=-1 WHERE pending=1 AND owner=? AND album=? AND id=?',
      );
      if (Array.isArray(input.discarded)) for (const key of input.discarded) discard.run(owner, id, key);
      return album;
    });
  }
  archive(_owner: string, id: string, version: number) {
    this.transaction(() => {
      if (!validAlbumId(id) || this.album(id)?.version !== version) throw conflict();
      this.db.prepare('UPDATE albums SET archived=1 WHERE id=?').run(id);
      this.db.prepare('UPDATE media SET pending=-1 WHERE album=?').run(id);
    });
  }
}
export function openMockGallery() {
  const dir = join(homedir(), '.wsd-dev', 'nsneeisugsqdymbadkeh');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return new LocalGallery(join(dir, 'gallery-mock.sqlite'));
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
