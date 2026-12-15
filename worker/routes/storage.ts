import { Hono, type MiddlewareHandler } from 'hono';
import type { HonoBindings, WorkerEnv } from '../types';
import { getSupabaseAdmin } from '../lib/supabase';
import {
  requireAdmin as defaultRequireAdmin,
  requireAuth as defaultRequireAuth,
} from '../middleware/auth';
import {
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

export interface WorkerStorageRouteDeps {
  getAdminClient: (env: WorkerEnv) => any;
  requireAuth: MiddlewareHandler<HonoBindings>;
  requireAdmin: MiddlewareHandler<HonoBindings>;
}

function defaultWorkerDeps(): WorkerStorageRouteDeps {
  return {
    getAdminClient: (env) => getSupabaseAdmin(env),
    requireAuth: defaultRequireAuth,
    requireAdmin: defaultRequireAdmin,
  };
}

export function createWorkerStorageRoutes(
  overrides: Partial<WorkerStorageRouteDeps> = {}
): Hono<HonoBindings> {
  const deps: WorkerStorageRouteDeps = { ...defaultWorkerDeps(), ...overrides };
  const storageRoutes = new Hono<HonoBindings>();

  storageRoutes.post('/avatar', deps.requireAuth, async (c) => {
    try {
      const formData = await c.req.formData();
      const file = formData.get('file');
      if (!file || typeof file === 'string') {
        return c.json({ detail: 'No file uploaded', code: 'INVALID_FILE_EMPTY' }, 400);
      }

      const uploadedFile = file as File;
      const arrayBuffer = await uploadedFile.arrayBuffer();
      const bytes = new Uint8Array(arrayBuffer);

      const validated = validateImageUpload({
        bucket: 'avatars',
        bytes,
        claimedMimeType: uploadedFile.type || undefined,
      });
      if (isStorageValidationFailure(validated)) {
        return c.json({ detail: validated.detail, code: validated.code }, validated.status);
      }

      const user = c.get('user')!;
      const fileName = buildSafeStorageFileName(user.id, validated.extension);
      const pathCheck = validateStoragePath(fileName);
      if (isStorageValidationFailure(pathCheck)) {
        return c.json({ detail: pathCheck.detail, code: pathCheck.code }, pathCheck.status);
      }

      const supabaseAdmin = deps.getAdminClient(c.env);
      const bucketCheck = await assertManagedBucketReady(supabaseAdmin, 'avatars');
      if (bucketCheck.ok === false) {
        return c.json({ detail: bucketCheck.detail, code: bucketCheck.code }, bucketCheck.status);
      }

      const { error: uploadError } = await supabaseAdmin.storage
        .from('avatars')
        .upload(pathCheck.path, bytes, {
          contentType: validated.mimeType,
          upsert: true,
        });

      if (uploadError) {
        if (isMissingBucketError(uploadError)) {
          return c.json(
            { detail: 'Managed storage bucket "avatars" is missing', code: STORAGE_BUCKET_MISSING_CODE },
            503
          );
        }
        return c.json({ detail: 'Avatar upload failed', code: STORAGE_UPLOAD_FAILED_CODE }, 503);
      }

      const { data: publicUrlData } = supabaseAdmin.storage.from('avatars').getPublicUrl(pathCheck.path);
      const publicUrl = publicUrlData?.publicUrl;
      if (!publicUrl) {
        return c.json(
          { detail: 'Failed to resolve uploaded avatar URL', code: STORAGE_UPLOAD_FAILED_CODE },
          503
        );
      }

      const { error: profileError } = await supabaseAdmin
        .from('profiles')
        .update({ avatar_url: publicUrl })
        .eq('id', user.id);

      if (profileError) {
        const mapped = resolveDatabaseErrorResponse(profileError);
        return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
      }

      return c.json({ publicUrl });
    } catch (err) {
      const mapped = resolveDatabaseErrorResponse(err);
      return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
    }
  });

  storageRoutes.post('/post-images', deps.requireAuth, deps.requireAdmin, async (c) => {
    try {
      const formData = await c.req.formData();
      const files = formData.getAll('files').filter((f): f is File => typeof f !== 'string');
      if (files.length === 0) {
        return c.json({ detail: 'No files uploaded', code: 'INVALID_FILE_EMPTY' }, 400);
      }

      const validatedFiles: Array<{ bytes: Uint8Array; mimeType: string; path: string }> = [];
      for (const file of files.slice(0, 10)) {
        const arrayBuffer = await file.arrayBuffer();
        const bytes = new Uint8Array(arrayBuffer);

        const validated = validateImageUpload({
          bucket: 'post_images',
          bytes,
          claimedMimeType: file.type || undefined,
        });
        if (isStorageValidationFailure(validated)) {
          return c.json({ detail: validated.detail, code: validated.code }, validated.status);
        }

        const fileName = buildSafeStorageFileName('post', validated.extension);
        const pathCheck = validateStoragePath(fileName);
        if (isStorageValidationFailure(pathCheck)) {
          return c.json({ detail: pathCheck.detail, code: pathCheck.code }, pathCheck.status);
        }

        validatedFiles.push({
          bytes,
          mimeType: validated.mimeType,
          path: pathCheck.path,
        });
      }

      const supabaseAdmin = deps.getAdminClient(c.env);
      const bucketCheck = await assertManagedBucketReady(supabaseAdmin, 'post_images');
      if (bucketCheck.ok === false) {
        return c.json({ detail: bucketCheck.detail, code: bucketCheck.code }, bucketCheck.status);
      }

      const urls: string[] = [];
      for (const item of validatedFiles) {
        const { error: uploadError } = await supabaseAdmin.storage
          .from('post_images')
          .upload(item.path, item.bytes, {
            contentType: item.mimeType,
            upsert: true,
          });

        if (uploadError) {
          if (isMissingBucketError(uploadError)) {
            return c.json(
              {
                detail: 'Managed storage bucket "post_images" is missing',
                code: STORAGE_BUCKET_MISSING_CODE,
              },
              503
            );
          }
          return c.json(
            { detail: 'Post image upload failed', code: STORAGE_UPLOAD_FAILED_CODE },
            503
          );
        }

        const { data: publicUrlData } = supabaseAdmin.storage
          .from('post_images')
          .getPublicUrl(item.path);
        if (publicUrlData?.publicUrl) {
          urls.push(publicUrlData.publicUrl);
        }
      }

      return c.json({ urls });
    } catch (err) {
      const mapped = resolveDatabaseErrorResponse(err);
      return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
    }
  });

  return storageRoutes;
}

export default createWorkerStorageRoutes();
