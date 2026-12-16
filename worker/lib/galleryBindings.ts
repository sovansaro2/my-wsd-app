import { Buffer } from 'node:buffer';
import { galleryLimit, galleryMime } from '../../shared/gallery';
import { GalleryError } from '../../server/galleryModel';
import type { GalleryObjects } from '../../server/galleryObjects';
import { boundedBody } from './boundedBody';

export interface GalleryBucketBinding {
  get(key: string): Promise<{
    size: number;
    body: ReadableStream;
    httpMetadata?: { contentType?: string };
    arrayBuffer(): Promise<ArrayBuffer>;
  } | null>;
  put(key: string, bytes: Uint8Array, options: {
    onlyIf: Headers;
    httpMetadata: { contentType: string };
  }): Promise<unknown>;
}

export interface GalleryImagesBinding {
  info(stream: ReadableStream): Promise<{ format: string; width?: number; height?: number }>;
  input(stream: ReadableStream): {
    transform(options: { width: number; height: number; fit: 'scale-down' }): {
      output(options: { format: 'image/webp'; quality: number; anim: false }): Promise<{ response(): Response }>;
    };
  };
}

export function galleryBucketObjects(bucket: GalleryBucketBinding): GalleryObjects {
  return {
    provider: 'r2',
    async checkUpload() {},
    async putIfAbsent(path, bytes) {
      const result = await bucket.put(path, bytes, {
        onlyIf: new Headers({ 'If-None-Match': '*' }),
        httpMetadata: { contentType: 'image/webp' },
      });
      if (!result) throw new GalleryError(409, 'IMAGE_ALREADY_EXISTS');
    },
    async get(path) {
      const object = await bucket.get(path);
      if (!object) return null;
      if (object.size < 1 || object.size > galleryLimit || object.httpMetadata?.contentType !== 'image/webp') {
        await object.body.cancel();
        return null;
      }
      const bytes = Buffer.from(await object.arrayBuffer());
      return bytes.length === object.size ? bytes : null;
    },
  };
}

function animated(bytes: Buffer, mime: string) {
  const png = mime === 'image/png';
  if (!png && mime !== 'image/webp') return false;
  for (let offset = png ? 8 : 12; offset + 8 <= bytes.length;) {
    const tag = bytes.toString('ascii', offset + (png ? 4 : 0), offset + (png ? 8 : 4));
    if (png ? tag === 'acTL' : tag === 'ANIM' || tag === 'ANMF') return true;
    const size = png ? bytes.readUInt32BE(offset) : bytes.readUInt32LE(offset + 4);
    offset += (png ? 12 : 8) + size + (png ? 0 : size % 2);
  }
  return false;
}

export async function encodeGalleryImage(images: GalleryImagesBinding, bytes: Uint8Array, mime: string) {
  const stream = () => new Blob([new Uint8Array(bytes)]).stream();
  let info;
  try {
    info = await images.info(stream());
  } catch {
    throw new GalleryError(415, 'INVALID_IMAGE');
  }
  const { width, height } = info;
  if (
    !galleryMime.includes(mime) || info.format !== mime || !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) || !width || !height || width < 1 || height < 1 ||
    width * height > 32_000_000 || animated(Buffer.from(bytes), mime)
  ) throw new GalleryError(415, 'INVALID_IMAGE');

  const encode = async (size: number, quality: number) => {
    const result = await images.input(stream()).transform({ width: size, height: size, fit: 'scale-down' })
      .output({ format: 'image/webp', quality, anim: false });
    const response = result.response();
    if (!response.ok || response.headers.get('Content-Type') !== 'image/webp') {
      await response.body?.cancel();
      throw new GalleryError(503, 'GALLERY_ENCODING_UNAVAILABLE');
    }
    return Buffer.from(await boundedBody(response, galleryLimit));
  };
  return { full: await encode(2560, 90), thumb: await encode(560, 82) };
}
