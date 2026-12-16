import { createHash } from 'node:crypto';
import { supabaseGalleryObjects, type GalleryObjects } from './galleryObjects';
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
} from './galleryModel';
import type { GalleryAlbum } from '../src/components/gallery/galleryPreviewData';

type Entry = { album: GalleryAlbum; receipt: string; archived?: boolean };
type Pending = { album: string; id: string; owner: string };
type Snapshot = { version: number; state: { provider?: GalleryObjects['provider']; albums: Entry[]; pending: Pending[] } };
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
  constructor(private client: SupabaseClient, private objects = supabaseGalleryObjects(client)) {}
  private checkProvider(state: Snapshot['state']) {
    const provider = state.provider ?? (state.albums.length || state.pending.length ? 'supabase' : undefined);
    if (provider && provider !== this.objects.provider) throw new GalleryError(503, 'GALLERY_PROVIDER_MISMATCH');
  }
  private async read() {
    const { data, error } = await this.client.rpc('wsd05_gallery', {});
    if (error || !data) throw new Error('Catalogue unavailable');
    const snapshot = data as Snapshot;
    this.checkProvider(snapshot.state);
    return snapshot;
  }
  private async write(owner: string, s: Snapshot) {
    const { data, error } = await this.client.rpc('wsd05_gallery', {
      p_actor: owner,
      p_version: s.version,
      p_next: { ...s.state, provider: this.objects.provider },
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
  stage(owner: string, album: string, id: string, pair: ImagePair) {
    return this.stageWithImages(owner, album, id, async () => pair);
  }
  async stageWithImages(owner: string, album: string, id: string, encode: () => Promise<ImagePair>) {
    if (!validAlbumId(album) || !/^[a-f0-9]{64}$/.test(id)) throw missing();
    await this.objects.checkUpload();
    const s = await this.read();
    const pending = s.state.pending.filter((p) => p.album === album && p.owner === owner);
    if (current(s, album)?.album.photos.some((p) => p.id === id) || pending.some((p) => p.id === id))
      return media(album, id);
    if (pending.length >= galleryMaxPhotos) throw new GalleryError(413, 'ALBUM_FULL');
    const pair = await encode();
    for (const thumb of [false, true]) {
      const bytes = thumb ? pair.thumb : pair.full;
      if (!bytes.length || bytes.length > galleryLimit) throw new GalleryError(413, 'INVALID_IMAGE');
      const path = key(album, id, thumb);
      try {
        await this.objects.putIfAbsent(path, bytes);
      } catch (error) {
        // A write can commit even if the caller loses the response.
        const prior = await this.objects.get(path);
        if (!prior || hash(prior) !== hash(bytes)) throw error;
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
      p_media: { album, id, provider: this.objects.provider },
    });
    if (access.error || access.data !== true) throw missing();
    const bytes = await this.objects.get(key(album, id, thumb));
    if (!bytes) throw missing();
    return bytes;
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
