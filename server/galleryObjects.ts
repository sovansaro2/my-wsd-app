import type { SupabaseClient } from '@supabase/supabase-js';
import { galleryLimit } from '../shared/gallery';
import { GalleryError } from './galleryModel';

export const galleryBucket = 'wsd-gallery-dev';

export interface GalleryObjects {
  readonly provider: 'supabase' | 'r2';
  checkUpload(): Promise<void>;
  putIfAbsent(path: string, bytes: Buffer): Promise<void>;
  get(path: string): Promise<Buffer | null>;
}

export function supabaseGalleryObjects(client: SupabaseClient): GalleryObjects {
  const bucket = () => client.storage.from(galleryBucket);
  return {
    provider: 'supabase',
    async checkUpload() {
      const { data, error } = await client.storage.getBucket(galleryBucket);
      if (
        error || data?.public !== false || Number(data.file_size_limit) !== galleryLimit ||
        data.allowed_mime_types?.length !== 1 || data.allowed_mime_types[0] !== 'image/webp'
      ) throw new GalleryError(503, 'PRIVATE_BUCKET_REQUIRED');
    },
    async putIfAbsent(path, bytes) {
      const { error } = await bucket().upload(path, bytes, { contentType: 'image/webp', upsert: false });
      if (error) throw error;
    },
    async get(path) {
      const { data, error } = await bucket().download(path);
      return error || !data ? null : Buffer.from(await data.arrayBuffer());
    },
  };
}
