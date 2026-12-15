/**
 * Shared Storage Security & Upload Validation Module
 * --------------------------------------------------
 * Enforces strict server-side upload and path safety identically in Express (`server/*`)
 * and Cloudflare Worker (`worker/*`), while preserving zero-policy `storage.objects`
 * and treating Storage buckets as managed infrastructure prerequisites (NEVER calling `createBucket`).
 */

export const STORAGE_BUCKET_MISSING_CODE = 'STORAGE_BUCKET_MISSING';
export const STORAGE_UPLOAD_FAILED_CODE = 'STORAGE_UPLOAD_FAILED';

export type ManagedImageBucket = 'avatars' | 'post_images' | 'structure_portraits';

export type AllowedImageMime = 'image/jpeg' | 'image/png' | 'image/webp';
export type AllowedImageExtension = 'jpg' | 'png' | 'webp';

export interface ManagedBucketPolicy {
  readonly name: ManagedImageBucket;
  readonly maxBytes: number;
  readonly allowedMimes: readonly AllowedImageMime[];
}

export const MANAGED_STORAGE_BUCKETS: Record<ManagedImageBucket, ManagedBucketPolicy> = {
  avatars: {
    name: 'avatars',
    maxBytes: 5 * 1024 * 1024, // 5 MiB (matches live DEV bucket)
    allowedMimes: ['image/jpeg', 'image/png', 'image/webp'],
  },
  post_images: {
    name: 'post_images',
    maxBytes: 5 * 1024 * 1024, // 5 MiB (matches live DEV bucket)
    allowedMimes: ['image/jpeg', 'image/png', 'image/webp'],
  },
  structure_portraits: {
    name: 'structure_portraits',
    maxBytes: 2 * 1024 * 1024, // 2 MiB (matches live DEV bucket)
    allowedMimes: ['image/jpeg', 'image/png', 'image/webp'],
  },
};

export const VALID_STRUCTURE_MEMBER_KEYS = [
  'monk-1',
  'monk-2',
  'monk-3',
  'monk-5',
  'lay-1',
  'lay-2',
  'lay-3',
  'lay-4',
  'lay-5',
  'lay-6',
  'lay-7',
  'lay-8',
  'lay-9',
  'lay-10',
  'lay-11',
  'lay-12',
] as const;

export type StructureMemberKey = (typeof VALID_STRUCTURE_MEMBER_KEYS)[number];

export function isValidStructureMemberKey(value: unknown): value is StructureMemberKey {
  return (
    typeof value === 'string' &&
    (VALID_STRUCTURE_MEMBER_KEYS as readonly string[]).includes(value)
  );
}

export const STRUCTURE_PORTRAITS_BUCKET: ManagedImageBucket = 'structure_portraits';
export const STRUCTURE_MANIFEST_PATH = '_portraits_manifest.json';

export type StorageValidationErrorCode =
  | 'INVALID_FILE_EMPTY'
  | 'FILE_TOO_LARGE'
  | 'UNSUPPORTED_MIME_TYPE'
  | 'INVALID_IMAGE_CONTENT'
  | 'INVALID_DATA_URL'
  | 'INVALID_STORAGE_PATH';

export interface StorageValidationFailure {
  ok: false;
  status: 400 | 413 | 415;
  code: StorageValidationErrorCode;
  detail: string;
}

export interface StorageImageValidationSuccess {
  ok: true;
  mimeType: AllowedImageMime;
  extension: AllowedImageExtension;
  sizeBytes: number;
  bytes: Uint8Array;
}

export type StorageImageValidationResult =
  | StorageImageValidationSuccess
  | StorageValidationFailure;

export function isStorageValidationFailure(result: {
  ok: boolean;
}): result is StorageValidationFailure {
  return result.ok === false;
}

export function normalizeClaimedImageMime(rawMime: string | null | undefined): AllowedImageMime | null {
  if (!rawMime || typeof rawMime !== 'string') return null;
  const normalized = rawMime.trim().toLowerCase().split(';')[0].trim();
  if (normalized === 'image/jpg' || normalized === 'image/jpeg') return 'image/jpeg';
  if (normalized === 'image/png') return 'image/png';
  if (normalized === 'image/webp') return 'image/webp';
  return null;
}

export function mimeToExtension(mime: AllowedImageMime): AllowedImageExtension {
  switch (mime) {
    case 'image/jpeg':
      return 'jpg';
    case 'image/png':
      return 'png';
    case 'image/webp':
      return 'webp';
  }
}

/**
 * Inspects actual binary magic bytes to verify real image format (JPEG, PNG, or WebP).
 * Prevents spoofed MIME types or disguised HTML/SVG/script uploads.
 */
export function detectImageMimeFromBytes(bytes: Uint8Array): AllowedImageMime | null {
  if (!bytes || bytes.byteLength < 12) return null;

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }

  // WebP: "RIFF" (52 49 46 46) .... "WEBP" (57 45 42 50)
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }

  return null;
}

/**
 * Validates raw binary bytes, size limit, claimed MIME type, and actual magic bytes
 * for an upload targeting one of the managed image buckets.
 */
export function validateImageUpload(params: {
  bucket: ManagedImageBucket;
  bytes: Uint8Array;
  claimedMimeType?: string | null;
}): StorageImageValidationResult {
  const policy = MANAGED_STORAGE_BUCKETS[params.bucket];
  const bytes = params.bytes;

  if (!bytes || bytes.byteLength === 0) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_FILE_EMPTY',
      detail: 'Uploaded image file is empty',
    };
  }

  if (bytes.byteLength > policy.maxBytes) {
    const maxMiB = Math.round((policy.maxBytes / (1024 * 1024)) * 10) / 10;
    return {
      ok: false,
      status: 413,
      code: 'FILE_TOO_LARGE',
      detail: `File exceeds the maximum allowed size of ${maxMiB} MiB for bucket "${policy.name}"`,
    };
  }

  const claimed = normalizeClaimedImageMime(params.claimedMimeType);
  if (params.claimedMimeType && !claimed) {
    return {
      ok: false,
      status: 415,
      code: 'UNSUPPORTED_MIME_TYPE',
      detail: 'Unsupported image MIME type (allowed: JPEG, PNG, WebP)',
    };
  }

  const detected = detectImageMimeFromBytes(bytes);
  if (!detected || !policy.allowedMimes.includes(detected)) {
    return {
      ok: false,
      status: 415,
      code: 'INVALID_IMAGE_CONTENT',
      detail: 'File content does not match an allowed image format (JPEG, PNG, WebP)',
    };
  }

  if (claimed && claimed !== detected) {
    return {
      ok: false,
      status: 415,
      code: 'INVALID_IMAGE_CONTENT',
      detail: 'Declared MIME type does not match the actual image content',
    };
  }

  return {
    ok: true,
    mimeType: detected,
    extension: mimeToExtension(detected),
    sizeBytes: bytes.byteLength,
    bytes,
  };
}

/**
 * Isomorphic Base64 -> Uint8Array decoder (works in both Node.js and Cloudflare Workers).
 */
export function decodeBase64ToBytes(base64: string): Uint8Array | null {
  try {
    const cleaned = base64.trim();
    if (!cleaned || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned) || cleaned.length % 4 !== 0) {
      return null;
    }
    if (typeof Buffer !== 'undefined') {
      const buf = Buffer.from(cleaned, 'base64');
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    }
    const binary = atob(cleaned);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

/**
 * Parses and validates a Base64 image data URL (`data:image/<type>;base64,...`)
 * including decoded size limit, MIME allowlist, and magic-byte verification.
 */
export function validateBase64ImageDataUrl(params: {
  bucket: ManagedImageBucket;
  dataUrl: string;
}): StorageImageValidationResult {
  const policy = MANAGED_STORAGE_BUCKETS[params.bucket];
  const raw = typeof params.dataUrl === 'string' ? params.dataUrl.trim() : '';

  // Quick encoded-length guard before decoding (~1.37x raw size + header)
  const maxEncodedChars = Math.ceil((policy.maxBytes * 4) / 3) + 128;
  if (!raw || raw.length < 32) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_DATA_URL',
      detail: 'ទម្រង់រូបភាពមិនត្រឹមត្រូវ (គាំទ្រ JPG, PNG, WebP)',
    };
  }
  if (raw.length > maxEncodedChars) {
    const maxMiB = Math.round((policy.maxBytes / (1024 * 1024)) * 10) / 10;
    return {
      ok: false,
      status: 413,
      code: 'FILE_TOO_LARGE',
      detail: `File exceeds the maximum allowed size of ${maxMiB} MiB`,
    };
  }

  const match = raw.match(/^data:([a-zA-Z0-9/+.-]+);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_DATA_URL',
      detail: 'ទម្រង់រូបភាពមិនត្រឹមត្រូវ (គាំទ្រ JPG, PNG, WebP)',
    };
  }

  const claimedMime = match[1].toLowerCase();
  const decodedBytes = decodeBase64ToBytes(match[2]);
  if (!decodedBytes) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_DATA_URL',
      detail: 'Invalid Base64 image encoding',
    };
  }

  return validateImageUpload({
    bucket: params.bucket,
    bytes: decodedBytes,
    claimedMimeType: claimedMime,
  });
}

const SAFE_SEGMENT_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
const ALLOWED_PATH_EXTENSIONS = new Set(['jpg', 'png', 'webp', 'json']);

/**
 * Validates a Supabase Storage object path strictly to prevent path traversal,
 * leading/trailing slashes, backslashes, null bytes, query strings, or disallowed extensions.
 */
export function validateStoragePath(
  path: string,
  options: { allowJsonManifest?: boolean } = {}
): { ok: true; path: string } | StorageValidationFailure {
  if (!path || typeof path !== 'string') {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_STORAGE_PATH',
      detail: 'Storage object path is required',
    };
  }

  const trimmed = path.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > 200 ||
    trimmed.startsWith('/') ||
    trimmed.endsWith('/') ||
    trimmed.includes('..') ||
    trimmed.includes('\\') ||
    trimmed.includes('\0') ||
    trimmed.includes('?') ||
    trimmed.includes('#') ||
    trimmed.includes('//')
  ) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_STORAGE_PATH',
      detail: 'Invalid or unsafe storage path',
    };
  }

  if (options.allowJsonManifest && trimmed === STRUCTURE_MANIFEST_PATH) {
    return { ok: true, path: trimmed };
  }

  const segments = trimmed.split('/');
  for (const seg of segments) {
    if (!SAFE_SEGMENT_RE.test(seg) || seg === '.' || seg === '..') {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_STORAGE_PATH',
        detail: 'Storage path contains disallowed characters or segments',
      };
    }
  }

  const lastSegment = segments[segments.length - 1];
  const dotIdx = lastSegment.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === lastSegment.length - 1) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_STORAGE_PATH',
      detail: 'Storage path must include an allowed file extension',
    };
  }

  const ext = lastSegment.slice(dotIdx + 1).toLowerCase();
  if (!ALLOWED_PATH_EXTENSIONS.has(ext) || (ext === 'json' && !options.allowJsonManifest)) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_STORAGE_PATH',
      detail: 'Storage path extension is not permitted',
    };
  }

  return { ok: true, path: trimmed };
}

/**
 * Generates a strictly sanitized, non-traversal storage filename whose extension
 * comes ONLY from verified magic-byte MIME detection (never from untrusted filenames).
 */
export function buildSafeStorageFileName(
  rawPrefix: string,
  extension: AllowedImageExtension,
  uniqueSuffix?: string
): string {
  const safePrefix = rawPrefix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'file';
  const suffix = (uniqueSuffix || `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`).replace(
    /[^a-zA-Z0-9_-]/g,
    ''
  );
  return `${safePrefix}_${suffix}.${extension}`;
}

/**
 * Classifies whether a Supabase Storage error indicates a missing managed bucket.
 * Pass `fromGetBucket: true` when checking a `storage.getBucket(...)` response so
 * a generic 404 from `download(objectPath)` is never misclassified as a missing bucket.
 */
export function isMissingBucketError(
  err: unknown,
  options: { fromGetBucket?: boolean } = {}
): boolean {
  if (!err) return false;
  const obj = err as Record<string, any>;
  const status = Number(obj.statusCode || obj.status || 0);
  const message = String(obj.message || obj.error || err || '').toLowerCase();
  if (message.includes('bucket not found') || message.includes('no such bucket')) {
    return true;
  }
  if (options.fromGetBucket) {
    return status === 404 || message.includes('the resource was not found') || message.includes('not found');
  }
  return false;
}
