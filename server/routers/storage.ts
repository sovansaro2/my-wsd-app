import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import multer from 'multer';
import { supabaseAdmin } from '../database';
import {
  requireAuth as defaultRequireAuth,
  requireAdmin as defaultRequireAdmin,
} from '../auth/dependencies';
import {
  MANAGED_STORAGE_BUCKETS,
  STORAGE_BUCKET_MISSING_CODE,
  STORAGE_UPLOAD_FAILED_CODE,
  buildSafeStorageFileName,
  isMissingBucketError,
  isStorageValidationFailure,
  validateImageUpload,
  validateStoragePath,
  type ManagedImageBucket,
} from '../../shared/storageValidation';
import { resolveDatabaseErrorResponse } from '../../shared/dataPrivacy';

const MAX_MULTIPART_FILE_BYTES = Math.max(
  MANAGED_STORAGE_BUCKETS.avatars.maxBytes,
  MANAGED_STORAGE_BUCKETS.post_images.maxBytes
);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_MULTIPART_FILE_BYTES,
    files: 10,
  },
});

function wrapMulterMiddleware(mw: RequestHandler): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    mw(req, res, (err: any) => {
      if (!err) return next();
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(413).json({
            detail: 'Uploaded file exceeds the maximum allowed size (5 MiB)',
            code: 'FILE_TOO_LARGE',
          });
        }
        return res.status(400).json({
          detail: err.message || 'Invalid multipart upload',
          code: 'INVALID_UPLOAD',
        });
      }
      return res.status(400).json({
        detail: err?.message || 'Upload processing failed',
        code: 'INVALID_UPLOAD',
      });
    });
  };
}

async function assertManagedBucketReady(
  client: any,
  bucket: ManagedImageBucket
): Promise<{ ok: true } | { ok: false; status: 503; code: string; detail: string }> {
  try {
    const res = await client.storage.getBucket(bucket);
    if (res?.error || !res?.data) {
      if (!res?.error || isMissingBucketError(res.error, { fromGetBucket: true })) {
        return {
          ok: false,
          status: 503,
          code: STORAGE_BUCKET_MISSING_CODE,
          detail: `Managed storage bucket "${bucket}" is missing and must be provisioned by infrastructure`,
        };
      }
      return {
        ok: false,
        status: 503,
        code: STORAGE_UPLOAD_FAILED_CODE,
        detail: `Storage service error while verifying bucket "${bucket}"`,
      };
    }
    return { ok: true };
  } catch (err) {
    if (isMissingBucketError(err, { fromGetBucket: true })) {
      return {
        ok: false,
        status: 503,
        code: STORAGE_BUCKET_MISSING_CODE,
        detail: `Managed storage bucket "${bucket}" is missing and must be provisioned by infrastructure`,
      };
    }
    return {
      ok: false,
      status: 503,
      code: STORAGE_UPLOAD_FAILED_CODE,
      detail: `Storage service unavailable for bucket "${bucket}"`,
    };
  }
}

export interface StorageRouterDeps {
  getAdminClient: () => any;
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
}

function defaultDeps(): StorageRouterDeps {
  return {
    getAdminClient: () => supabaseAdmin,
    requireAuth: defaultRequireAuth,
    requireAdmin: defaultRequireAdmin,
  };
}

export function createStorageRouter(overrides: Partial<StorageRouterDeps> = {}): Router {
  const deps: StorageRouterDeps = { ...defaultDeps(), ...overrides };
  const router = Router();

  router.post(
    '/avatar',
    deps.requireAuth,
    wrapMulterMiddleware(upload.single('file')),
    async (req, res) => {
      try {
        if (!req.file) {
          return res.status(400).json({ detail: 'No file uploaded', code: 'INVALID_FILE_EMPTY' });
        }

        const bytes = new Uint8Array(
          req.file.buffer.buffer,
          req.file.buffer.byteOffset,
          req.file.buffer.byteLength
        );
        const validated = validateImageUpload({
          bucket: 'avatars',
          bytes,
          claimedMimeType: req.file.mimetype,
        });
        if (isStorageValidationFailure(validated)) {
          return res.status(validated.status).json({
            detail: validated.detail,
            code: validated.code,
          });
        }

        const fileName = buildSafeStorageFileName(req.user!.id, validated.extension);
        const pathCheck = validateStoragePath(fileName);
        if (isStorageValidationFailure(pathCheck)) {
          return res.status(pathCheck.status).json({
            detail: pathCheck.detail,
            code: pathCheck.code,
          });
        }

        const client = deps.getAdminClient();
        const bucketCheck = await assertManagedBucketReady(client, 'avatars');
        if (bucketCheck.ok === false) {
          return res.status(bucketCheck.status).json({
            detail: bucketCheck.detail,
            code: bucketCheck.code,
          });
        }

        const { error: uploadError } = await client.storage
          .from('avatars')
          .upload(pathCheck.path, req.file.buffer, {
            contentType: validated.mimeType,
            upsert: true,
          });

        if (uploadError) {
          if (isMissingBucketError(uploadError)) {
            return res.status(503).json({
              detail: 'Managed storage bucket "avatars" is missing',
              code: STORAGE_BUCKET_MISSING_CODE,
            });
          }
          return res.status(503).json({
            detail: 'Avatar upload failed',
            code: STORAGE_UPLOAD_FAILED_CODE,
          });
        }

        const { data: publicUrlData } = client.storage.from('avatars').getPublicUrl(pathCheck.path);
        const publicUrl = publicUrlData?.publicUrl;
        if (!publicUrl) {
          return res.status(503).json({
            detail: 'Failed to resolve uploaded avatar URL',
            code: STORAGE_UPLOAD_FAILED_CODE,
          });
        }

        const { error: profileError } = await client
          .from('profiles')
          .update({ avatar_url: publicUrl })
          .eq('id', req.user!.id);

        if (profileError) {
          const mapped = resolveDatabaseErrorResponse(profileError);
          return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
        }

        return res.json({ publicUrl });
      } catch (err) {
        const mapped = resolveDatabaseErrorResponse(err);
        return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
      }
    }
  );

  router.post(
    '/post-images',
    deps.requireAuth,
    deps.requireAdmin,
    wrapMulterMiddleware(upload.array('files', 10)),
    async (req, res) => {
      try {
        if (!req.files || !Array.isArray(req.files) || req.files.length === 0) {
          return res.status(400).json({ detail: 'No files uploaded', code: 'INVALID_FILE_EMPTY' });
        }

        const validatedFiles: Array<{ buffer: Buffer; mimeType: string; path: string }> = [];
        for (const file of req.files) {
          const bytes = new Uint8Array(
            file.buffer.buffer,
            file.buffer.byteOffset,
            file.buffer.byteLength
          );
          const validated = validateImageUpload({
            bucket: 'post_images',
            bytes,
            claimedMimeType: file.mimetype,
          });
          if (isStorageValidationFailure(validated)) {
            return res.status(validated.status).json({
              detail: validated.detail,
              code: validated.code,
            });
          }

          const fileName = buildSafeStorageFileName('post', validated.extension);
          const pathCheck = validateStoragePath(fileName);
          if (isStorageValidationFailure(pathCheck)) {
            return res.status(pathCheck.status).json({
              detail: pathCheck.detail,
              code: pathCheck.code,
            });
          }

          validatedFiles.push({
            buffer: file.buffer,
            mimeType: validated.mimeType,
            path: pathCheck.path,
          });
        }

        const client = deps.getAdminClient();
        const bucketCheck = await assertManagedBucketReady(client, 'post_images');
        if (bucketCheck.ok === false) {
          return res.status(bucketCheck.status).json({
            detail: bucketCheck.detail,
            code: bucketCheck.code,
          });
        }

        const urls: string[] = [];
        for (const item of validatedFiles) {
          const { error: uploadError } = await client.storage
            .from('post_images')
            .upload(item.path, item.buffer, {
              contentType: item.mimeType,
              upsert: true,
            });

          if (uploadError) {
            if (isMissingBucketError(uploadError)) {
              return res.status(503).json({
                detail: 'Managed storage bucket "post_images" is missing',
                code: STORAGE_BUCKET_MISSING_CODE,
              });
            }
            return res.status(503).json({
              detail: 'Post image upload failed',
              code: STORAGE_UPLOAD_FAILED_CODE,
            });
          }

          const { data: publicUrlData } = client.storage.from('post_images').getPublicUrl(item.path);
          if (publicUrlData?.publicUrl) {
            urls.push(publicUrlData.publicUrl);
          }
        }

        return res.json({ urls });
      } catch (err) {
        const mapped = resolveDatabaseErrorResponse(err);
        return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
      }
    }
  );

  return router;
}

export default createStorageRouter();
