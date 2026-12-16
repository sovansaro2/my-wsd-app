import { AwsClient } from 'aws4fetch';
import { galleryLimit } from '../shared/gallery';
import { GalleryError } from './galleryStore';
import { galleryBucket, type GalleryObjects } from './galleryObjects';

export function r2GalleryObjects(env: NodeJS.ProcessEnv = process.env): GalleryObjects {
  const account = env.WSD_R2_ACCOUNT_ID;
  const accessKeyId = env.WSD_R2_ACCESS_KEY_ID;
  const secretAccessKey = env.WSD_R2_SECRET_ACCESS_KEY;
  // Missing local config disables object operations without taking down the API.
  const client = account && /^[a-f0-9]{32}$/i.test(account) && accessKeyId && secretAccessKey
    ? new AwsClient({ accessKeyId, secretAccessKey, region: 'auto', service: 's3', retries: 0 })
    : null;
  async function request(path: string, init: Parameters<AwsClient['fetch']>[1]) {
    if (!client) throw new GalleryError(503, 'GALLERY_STORAGE_UNAVAILABLE');
    if (!/^[a-zA-Z0-9_-]{1,90}\/[a-f0-9]{64}\/(full|thumb)\.webp$/.test(path))
      throw new GalleryError(400, 'INVALID_IMAGE');
    return client.fetch('https://' + account + '.r2.cloudflarestorage.com/' + galleryBucket + '/' + path, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
  }
  return {
    provider: 'r2',
    async checkUpload() {
      if (!client) throw new GalleryError(503, 'GALLERY_STORAGE_UNAVAILABLE');
    },
    async putIfAbsent(path, bytes) {
      const response = await request(path, {
        method: 'PUT',
        headers: { 'Content-Type': 'image/webp', 'If-None-Match': '*' },
        body: new Uint8Array(bytes),
        aws: { allHeaders: true },
      });
      await response.body?.cancel();
      if (!response.ok) throw new GalleryError(503, 'GALLERY_STORAGE_UNAVAILABLE');
    },
    async get(path) {
      const response = await request(path, { method: 'GET' });
      const length = Number(response.headers.get('content-length'));
      if (!response.ok || response.headers.get('content-type') !== 'image/webp' ||
          !Number.isSafeInteger(length) || length < 1 || length > galleryLimit) {
        await response.body?.cancel();
        return null;
      }
      const bytes = Buffer.from(await response.arrayBuffer());
      return bytes.length === length ? bytes : null;
    },
  };
}
