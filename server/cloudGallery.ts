import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { galleryLimit, galleryMaxPhotos, validAlbumId } from '../shared/gallery';
import {
  albumReceipt,
  buildAlbum,
  conflict,
  GalleryError,
  media,
  missing,
  type GalleryStore,
  type ImagePair,
} from './galleryStore';
import type { GalleryAlbum } from '../src/components/gallery/galleryPreviewData';

type Entry = { album: GalleryAlbum; receipt: string; archived?: boolean };
type Pending = { album: string; id: string; owner: string };
type Snapshot = { version: number; state: { albums: Entry[]; pending: Pending[] } };
const key = (album: string, id: string, thumb: boolean) =>
  album + '/' + id + (thumb ? '/thumb.webp' : '/full.webp');
const hash = (data: Buffer) => createHash('sha256').update(data).digest('hex');
function current(snapshot: Snapshot, id: string) {
  const entry = snapshot.state.albums.find((e) => e.album.id === id);
  if (entry?.archived) throw missing();
  return entry;
}

// One bounded DEV catalogue. Storage objects are immutable and private. Only the
// metadata compare-and-swap makes a staged pair visible to the editor.
export class CloudGallery {
  constructor(private client: SupabaseClient) {}
  private async read() {
    const { data, error } = await this.client.rpc('wsd05_gallery', {});
    if (error || !data) throw new Error('Catalogue unavailable');
    return data as Snapshot;
  }
  private async write(owner: string, s: Snapshot) {
    const { data, error } = await this.client.rpc('wsd05_gallery', {
      p_actor: owner,
      p_version: s.version,
      p_next: s.state,
    });
    if (error) throw new Error('Catalogue unavailable');
    if (data?.version !== s.version + 1) throw conflict();
  }
  async list(owner?: string) {
    const { state } = await this.read();
    return {
      albums: state.albums
        .filter((e) => !e.archived && (owner || e.album.status === 'published'))
        .map((e) => e.album),
      pending: state.pending
        .filter((p) => owner && p.owner === owner)
        .map((p) => ({ album: p.album, photo: media(p.album, p.id) })),
    };
  }
  private bucket() {
    return this.client.storage.from('wsd-gallery-dev');
  }
  async stage(owner: string, album: string, id: string, pair: ImagePair) {
    if (!validAlbumId(album) || !/^[a-f0-9]{64}$/.test(id)) throw missing();
    const settings = await this.client.storage.getBucket('wsd-gallery-dev');
    const bucket = settings.data;
    if (
      settings.error ||
      bucket?.public !== false ||
      Number(bucket.file_size_limit) !== galleryLimit ||
      bucket.allowed_mime_types?.length !== 1 ||
      bucket.allowed_mime_types[0] !== 'image/webp'
    )
      throw new GalleryError(503, 'PRIVATE_BUCKET_REQUIRED');
    const s = await this.read();
    const pending = s.state.pending.filter((p) => p.album === album && p.owner === owner);
    if (current(s, album)?.album.photos.some((p) => p.id === id) || pending.some((p) => p.id === id))
      return media(album, id);
    if (pending.length >= galleryMaxPhotos) throw new GalleryError(413, 'ALBUM_FULL');
    for (const thumb of [false, true]) {
      const bytes = thumb ? pair.thumb : pair.full;
      if (!bytes.length || bytes.length > galleryLimit) throw new GalleryError(413, 'INVALID_IMAGE');
      const path = key(album, id, thumb);
      const { error } = await this.bucket().upload(path, bytes, { contentType: 'image/webp', upsert: false });
      if (error) {
        // A previous upload may have succeeded despite losing its acknowledgement.
        const prior = await this.bucket().download(path);
        if (prior.error || !prior.data || hash(Buffer.from(await prior.data.arrayBuffer())) !== hash(bytes))
          throw error;
      }
    }
    s.state.pending.push({ owner, album, id });
    await this.write(owner, s);
    return media(album, id);
  }
  async image(owner: string | undefined, album: string, id: string, thumb: boolean) {
    if (!validAlbumId(album) || !/^[a-f0-9]{64}$/.test(id)) throw missing();
    const access = await this.client.rpc('wsd05_gallery', {
      p_actor: owner ?? null,
      p_media: { album, id },
    });
    if (access.error || access.data !== true) throw missing();
    const { data, error } = await this.bucket().download(key(album, id, thumb));
    if (error || !data) throw missing();
    return Buffer.from(await data.arrayBuffer());
  }
  async save(owner: string, input: Parameters<GalleryStore['save']>[1]) {
    const receipt = albumReceipt(owner, input);
    const s = await this.read();
    const old = current(s, input.id);
    if (old?.receipt === receipt) return old.album;
    if ((old?.album.version ?? 0) !== input.version) throw conflict();
    const own = (p: Pending) => p.owner === owner && p.album === input.id;
    const album = buildAlbum(input, old?.album, (id) => s.state.pending.some((p) => own(p) && p.id === id));
    const done = new Set([...album.photos.map((p) => p.id), ...(input.discarded || [])]);
    s.state.pending = s.state.pending.filter((p) => !own(p) || !done.has(p.id));
    if (old) Object.assign(old, { album, receipt });
    else s.state.albums.push({ album, receipt });
    await this.write(owner, s);
    return album;
  }
  async archive(owner: string, id: string, version: number) {
    const s = await this.read();
    const entry = current(s, id);
    if (!entry || entry.album.version !== version) throw conflict();
    entry.archived = true;
    s.state.pending = s.state.pending.filter((p) => p.album !== id);
    await this.write(owner, s);
  }
}
