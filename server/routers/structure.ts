import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { supabaseAdmin, getDirectAdminClient } from '../database';
import {
  requireAuth as defaultRequireAuth,
  requireAdmin as defaultRequireAdmin,
} from '../auth/dependencies';
import {
  DB_SERVICE_UNAVAILABLE_CODE,
  DB_SERVICE_UNAVAILABLE_DETAIL,
  isDatabaseInfrastructureError,
  resolveDatabaseErrorResponse,
  sanitizeAdminStructurePortrait,
  sanitizePublicStructurePortrait,
} from '../../shared/dataPrivacy';
import {
  STORAGE_BUCKET_MISSING_CODE,
  STORAGE_UPLOAD_FAILED_CODE,
  STRUCTURE_MANIFEST_PATH,
  STRUCTURE_PORTRAITS_BUCKET,
  VALID_STRUCTURE_MEMBER_KEYS,
  buildSafeStorageFileName,
  isMissingBucketError,
  isStorageValidationFailure,
  validateBase64ImageDataUrl,
  validateStoragePath,
  type StructureMemberKey,
} from '../../shared/storageValidation';

interface StoredPortraitRecord {
  member_key: StructureMemberKey;
  member_name: string;
  role_title: string;
  photo_url: string;
  storage_path: string;
  updated_by?: string;
  updated_at: string;
}

const memberKeySchema = z.enum(VALID_STRUCTURE_MEMBER_KEYS);

const uploadPortraitBodySchema = z.object({
  member_name: z.string().trim().max(120).optional().default(''),
  role_title: z.string().trim().max(120).optional().default(''),
  image_data: z.string().min(32),
});

function isTableNotMigratedError(err: any): boolean {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  const msg = String(err.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('could not find the table') ||
    (msg.includes('relation') && msg.includes('does not exist'))
  );
}

function isObjectNotFoundError(err: any): boolean {
  if (!err) return false;
  const status = Number(err.statusCode || err.status || 0);
  const msg = String(err.message || err.error || '').toLowerCase();
  return (
    status === 404 ||
    status === 400 && msg.includes('not found') ||
    msg.includes('object not found') ||
    msg.includes('the resource was not found') ||
    msg.includes('not found')
  );
}

/**
 * Verifies the managed `structure_portraits` bucket exists without EVER attempting
 * runtime bucket creation (`createBucket`).
 */
async function verifyPortraitsBucketExists(
  client: any
): Promise<{ ok: true } | { ok: false; status: 503; code: string; detail: string }> {
  try {
    const existing = await client.storage.getBucket(STRUCTURE_PORTRAITS_BUCKET);
    if (existing?.error || !existing?.data) {
      if (!existing?.error || isMissingBucketError(existing.error, { fromGetBucket: true })) {
        return {
          ok: false,
          status: 503,
          code: STORAGE_BUCKET_MISSING_CODE,
          detail: `Managed storage bucket "${STRUCTURE_PORTRAITS_BUCKET}" is missing and must be provisioned by infrastructure`,
        };
      }
      return {
        ok: false,
        status: 503,
        code: DB_SERVICE_UNAVAILABLE_CODE,
        detail: DB_SERVICE_UNAVAILABLE_DETAIL,
      };
    }
    return { ok: true };
  } catch (err) {
    if (isMissingBucketError(err, { fromGetBucket: true })) {
      return {
        ok: false,
        status: 503,
        code: STORAGE_BUCKET_MISSING_CODE,
        detail: `Managed storage bucket "${STRUCTURE_PORTRAITS_BUCKET}" is missing and must be provisioned by infrastructure`,
      };
    }
    return {
      ok: false,
      status: 503,
      code: DB_SERVICE_UNAVAILABLE_CODE,
      detail: DB_SERVICE_UNAVAILABLE_DETAIL,
    };
  }
}

async function readStorageManifest(
  client: any
): Promise<
  | { ok: true; manifest: Record<string, StoredPortraitRecord> }
  | { ok: false; status: 503; code: string; detail: string }
> {
  const bucketCheck = await verifyPortraitsBucketExists(client);
  if (bucketCheck.ok === false) {
    return bucketCheck;
  }

  try {
    const { data, error } = await client.storage
      .from(STRUCTURE_PORTRAITS_BUCKET)
      .download(STRUCTURE_MANIFEST_PATH);

    if (error) {
      if (isMissingBucketError(error)) {
        return {
          ok: false,
          status: 503,
          code: STORAGE_BUCKET_MISSING_CODE,
          detail: `Managed storage bucket "${STRUCTURE_PORTRAITS_BUCKET}" is missing`,
        };
      }
      if (isObjectNotFoundError(error)) {
        return { ok: true, manifest: {} };
      }
      return {
        ok: false,
        status: 503,
        code: DB_SERVICE_UNAVAILABLE_CODE,
        detail: DB_SERVICE_UNAVAILABLE_DETAIL,
      };
    }

    if (!data) {
      return { ok: true, manifest: {} };
    }

    const text = typeof data.text === 'function' ? await data.text() : String(data);
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { ok: true, manifest: parsed as Record<string, StoredPortraitRecord> };
    }
    return { ok: true, manifest: {} };
  } catch (err) {
    if (isObjectNotFoundError(err)) {
      return { ok: true, manifest: {} };
    }
    return {
      ok: false,
      status: 503,
      code: DB_SERVICE_UNAVAILABLE_CODE,
      detail: DB_SERVICE_UNAVAILABLE_DETAIL,
    };
  }
}

async function writeStorageManifest(
  client: any,
  manifest: Record<string, StoredPortraitRecord>
): Promise<{ ok: true } | { ok: false; status: 503; code: string; detail: string }> {
  const bucketCheck = await verifyPortraitsBucketExists(client);
  if (bucketCheck.ok === false) {
    return bucketCheck;
  }

  try {
    const encoded = new TextEncoder().encode(JSON.stringify(manifest));
    const { error } = await client.storage
      .from(STRUCTURE_PORTRAITS_BUCKET)
      .upload(STRUCTURE_MANIFEST_PATH, encoded, {
        contentType: 'application/json',
        upsert: true,
        cacheControl: '0',
      });

    if (error) {
      if (isMissingBucketError(error)) {
        return {
          ok: false,
          status: 503,
          code: STORAGE_BUCKET_MISSING_CODE,
          detail: `Managed storage bucket "${STRUCTURE_PORTRAITS_BUCKET}" is missing`,
        };
      }
      return {
        ok: false,
        status: 503,
        code: STORAGE_UPLOAD_FAILED_CODE,
        detail: 'Failed to persist portrait manifest in Storage',
      };
    }
    return { ok: true };
  } catch {
    return {
      ok: false,
      status: 503,
      code: STORAGE_UPLOAD_FAILED_CODE,
      detail: 'Failed to persist portrait manifest in Storage',
    };
  }
}

export interface StructureRouterDeps {
  getAdminClient: () => any;
  getDirectClient: () => any;
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
}

function defaultDeps(): StructureRouterDeps {
  return {
    getAdminClient: () => supabaseAdmin,
    getDirectClient: () => getDirectAdminClient(),
    requireAuth: defaultRequireAuth,
    requireAdmin: defaultRequireAdmin,
  };
}

export function createStructureRouter(overrides: Partial<StructureRouterDeps> = {}): Router {
  const deps: StructureRouterDeps = { ...defaultDeps(), ...overrides };
  const router = Router();

  // GET all saved 4x6 portraits (Public allowlist ONLY: never exposes updated_by email or storage_path; NO MockDB)
  router.get('/portraits', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const client = deps.getAdminClient();

    try {
      const { data, error } = await client
        .from('monastery_structure_portraits')
        .select('member_key, member_name, role_title, photo_url, updated_at');

      if (!error && Array.isArray(data)) {
        if (data.length > 0) {
          const items = data.map((row: Record<string, any>) => sanitizePublicStructurePortrait(row));
          const portraits: Record<string, string> = {};
          for (const item of items) {
            if (item.member_key && item.photo_url) {
              portraits[item.member_key] = item.photo_url;
            }
          }
          return res.json({ portraits, items, source: 'supabase_table' });
        }

        // Table exists but has 0 rows: check managed Storage manifest cleanly
        const manifestRes = await readStorageManifest(client);
        if (manifestRes.ok === false) {
          return res.status(manifestRes.status).json({
            detail: manifestRes.detail,
            code: manifestRes.code,
          });
        }
        const items = Object.values(manifestRes.manifest).map((row) =>
          sanitizePublicStructurePortrait(row)
        );
        const portraits: Record<string, string> = {};
        for (const item of items) {
          if (item.member_key && item.photo_url) {
            portraits[item.member_key] = item.photo_url;
          }
        }
        return res.json({
          portraits,
          items,
          source: items.length > 0 ? 'supabase_storage' : 'supabase_table',
        });
      }

      // If table is not yet created, fall back ONLY to managed Supabase Storage manifest (NEVER MockDB)
      if (error && isTableNotMigratedError(error)) {
        const manifestRes = await readStorageManifest(client);
        if (manifestRes.ok === false) {
          return res.status(manifestRes.status).json({
            detail: manifestRes.detail,
            code: manifestRes.code,
          });
        }
        const items = Object.values(manifestRes.manifest).map((row) =>
          sanitizePublicStructurePortrait(row)
        );
        const portraits: Record<string, string> = {};
        for (const item of items) {
          if (item.member_key && item.photo_url) {
            portraits[item.member_key] = item.photo_url;
          }
        }
        return res.json({ portraits, items, source: 'supabase_storage' });
      }

      const mapped = resolveDatabaseErrorResponse(error);
      return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
    }
  });

  // PUT upload/replace a member's 4x6 portrait (Admin only, strict validation, NO createBucket, NO MockDB)
  router.put('/portraits/:memberKey', deps.requireAuth, deps.requireAdmin, async (req, res) => {
    const keyParsed = memberKeySchema.safeParse(req.params.memberKey);
    if (!keyParsed.success) {
      return res.status(400).json({ detail: 'លេខសម្គាល់សមាជិកមិនត្រឹមត្រូវ', code: 'INVALID_MEMBER_KEY' });
    }
    const memberKey = keyParsed.data;

    const bodyParsed = uploadPortraitBodySchema.safeParse(req.body);
    if (!bodyParsed.success) {
      return res.status(400).json({
        detail: bodyParsed.error.issues[0]?.message || 'ទិន្នន័យរូបភាពមិនត្រឹមត្រូវ',
        code: 'INVALID_UPLOAD_PAYLOAD',
      });
    }

    const validatedImage = validateBase64ImageDataUrl({
      bucket: STRUCTURE_PORTRAITS_BUCKET,
      dataUrl: bodyParsed.data.image_data,
    });
    if (isStorageValidationFailure(validatedImage)) {
      return res.status(validatedImage.status).json({
        detail: validatedImage.detail,
        code: validatedImage.code,
      });
    }

    const storagePath = buildSafeStorageFileName(memberKey, validatedImage.extension);
    const pathCheck = validateStoragePath(storagePath);
    if (isStorageValidationFailure(pathCheck)) {
      return res.status(pathCheck.status).json({
        detail: pathCheck.detail,
        code: pathCheck.code,
      });
    }

    const client = deps.getAdminClient();
    const bucketCheck = await verifyPortraitsBucketExists(client);
    if (bucketCheck.ok === false) {
      return res.status(bucketCheck.status).json({
        detail: bucketCheck.detail,
        code: bucketCheck.code,
      });
    }

    const prevManifestRes = await readStorageManifest(client);
    if (prevManifestRes.ok === false) {
      return res.status(prevManifestRes.status).json({
        detail: prevManifestRes.detail,
        code: prevManifestRes.code,
      });
    }
    const prevManifest = prevManifestRes.manifest;
    const prevPath = prevManifest[memberKey]?.storage_path;

    // 1. Upload validated image binary to managed Supabase Storage bucket (fail closed — never store raw data URL)
    const { error: uploadError } = await client.storage
      .from(STRUCTURE_PORTRAITS_BUCKET)
      .upload(pathCheck.path, Buffer.from(validatedImage.bytes), {
        contentType: validatedImage.mimeType,
        upsert: true,
        cacheControl: '31536000',
      });

    if (uploadError) {
      if (isMissingBucketError(uploadError)) {
        return res.status(503).json({
          detail: `Managed storage bucket "${STRUCTURE_PORTRAITS_BUCKET}" is missing`,
          code: STORAGE_BUCKET_MISSING_CODE,
        });
      }
      return res.status(503).json({
        detail: 'Failed to upload portrait image to Storage',
        code: STORAGE_UPLOAD_FAILED_CODE,
      });
    }

    const { data: urlData } = client.storage
      .from(STRUCTURE_PORTRAITS_BUCKET)
      .getPublicUrl(pathCheck.path);
    const photoUrl = urlData?.publicUrl;
    if (!photoUrl) {
      return res.status(503).json({
        detail: 'Failed to resolve public URL for uploaded portrait',
        code: STORAGE_UPLOAD_FAILED_CODE,
      });
    }

    const nowIso = new Date().toISOString();
    const record: StoredPortraitRecord = {
      member_key: memberKey,
      member_name: bodyParsed.data.member_name,
      role_title: bodyParsed.data.role_title,
      photo_url: photoUrl,
      storage_path: pathCheck.path,
      updated_by: req.user?.id || 'admin',
      updated_at: nowIso,
    };

    // 2. Persist metadata to Postgres table (when table exists)
    let tablePersisted = false;
    try {
      let { error } = await client
        .from('monastery_structure_portraits')
        .upsert([record], { onConflict: 'member_key' });

      if (error && (error.code === '42501' || error.message?.includes('row-level security'))) {
        const retry = await deps
          .getDirectClient()
          .from('monastery_structure_portraits')
          .upsert([record], { onConflict: 'member_key' });
        error = retry.error;
      }

      if (!error) {
        tablePersisted = true;
      } else if (!isTableNotMigratedError(error) && isDatabaseInfrastructureError(error)) {
        return res.status(503).json({
          detail: DB_SERVICE_UNAVAILABLE_DETAIL,
          code: DB_SERVICE_UNAVAILABLE_CODE,
        });
      }
    } catch (err) {
      if (!isTableNotMigratedError(err)) {
        return res.status(503).json({
          detail: DB_SERVICE_UNAVAILABLE_DETAIL,
          code: DB_SERVICE_UNAVAILABLE_CODE,
        });
      }
    }

    // 3. Persist manifest inside managed Supabase Storage (fail closed if neither target persisted)
    prevManifest[memberKey] = record;
    const manifestWrite = await writeStorageManifest(client, prevManifest);
    if (manifestWrite.ok === false && !tablePersisted) {
      return res.status(manifestWrite.status).json({
        detail: manifestWrite.detail,
        code: manifestWrite.code,
      });
    }

    // Clean up replaced storage file only if path passes strict validation
    if (prevPath && prevPath !== pathCheck.path) {
      const prevPathCheck = validateStoragePath(prevPath);
      if (prevPathCheck.ok) {
        await client.storage
          .from(STRUCTURE_PORTRAITS_BUCKET)
          .remove([prevPathCheck.path])
          .catch(() => {});
      }
    }

    return res.json(sanitizeAdminStructurePortrait(record));
  });

  // DELETE remove a member's portrait (Admin only, fail closed — NO MockDB or false success)
  router.delete('/portraits/:memberKey', deps.requireAuth, deps.requireAdmin, async (req, res) => {
    const keyParsed = memberKeySchema.safeParse(req.params.memberKey);
    if (!keyParsed.success) {
      return res.status(400).json({ detail: 'លេខសម្គាល់សមាជិកមិនត្រឹមត្រូវ', code: 'INVALID_MEMBER_KEY' });
    }
    const memberKey = keyParsed.data;
    const client = deps.getAdminClient();

    const manifestRes = await readStorageManifest(client);
    if (manifestRes.ok === false) {
      return res.status(manifestRes.status).json({
        detail: manifestRes.detail,
        code: manifestRes.code,
      });
    }

    const manifest = manifestRes.manifest;
    const prevPath = manifest[memberKey]?.storage_path;
    if (prevPath) {
      const prevPathCheck = validateStoragePath(prevPath);
      if (prevPathCheck.ok) {
        const { error: removeError } = await client.storage
          .from(STRUCTURE_PORTRAITS_BUCKET)
          .remove([prevPathCheck.path]);
        if (removeError && !isObjectNotFoundError(removeError)) {
          return res.status(503).json({
            detail: 'Failed to delete portrait image from Storage',
            code: STORAGE_UPLOAD_FAILED_CODE,
          });
        }
      }
    }

    if (manifest[memberKey]) {
      delete manifest[memberKey];
      const manifestWrite = await writeStorageManifest(client, manifest);
      if (manifestWrite.ok === false) {
        return res.status(manifestWrite.status).json({
          detail: manifestWrite.detail,
          code: manifestWrite.code,
        });
      }
    }

    try {
      let { error } = await client
        .from('monastery_structure_portraits')
        .delete()
        .eq('member_key', memberKey);

      if (error && (error.code === '42501' || error.message?.includes('row-level security'))) {
        const retry = await deps
          .getDirectClient()
          .from('monastery_structure_portraits')
          .delete()
          .eq('member_key', memberKey);
        error = retry.error;
      }

      if (error && !isTableNotMigratedError(error)) {
        const mapped = resolveDatabaseErrorResponse(error);
        return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
      }
    } catch (err) {
      if (!isTableNotMigratedError(err)) {
        const mapped = resolveDatabaseErrorResponse(err);
        return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
      }
    }

    return res.json({ success: true, member_key: memberKey });
  });

  return router;
}

export default createStructureRouter();
