import { Hono, type MiddlewareHandler } from 'hono';
import { z } from 'zod';
import type { HonoBindings, WorkerEnv } from '../types';
import { getDirectAdminClient, getSupabaseAdmin } from '../lib/supabase';
import {
  requireAdmin as defaultRequireAdmin,
  requireAuth as defaultRequireAuth,
} from '../middleware/auth';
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
    (status === 400 && msg.includes('not found')) ||
    msg.includes('object not found') ||
    msg.includes('the resource was not found') ||
    msg.includes('not found')
  );
}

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

export interface WorkerStructureRouteDeps {
  getAdminClient: (env: WorkerEnv) => any;
  getDirectClient: (env: WorkerEnv) => any;
  requireAuth: MiddlewareHandler<HonoBindings>;
  requireAdmin: MiddlewareHandler<HonoBindings>;
}

function defaultWorkerDeps(): WorkerStructureRouteDeps {
  return {
    getAdminClient: (env) => getSupabaseAdmin(env),
    getDirectClient: (env) => getDirectAdminClient(env),
    requireAuth: defaultRequireAuth,
    requireAdmin: defaultRequireAdmin,
  };
}

export function createWorkerStructureRoutes(
  overrides: Partial<WorkerStructureRouteDeps> = {}
): Hono<HonoBindings> {
  const deps: WorkerStructureRouteDeps = { ...defaultWorkerDeps(), ...overrides };
  const structureRoutes = new Hono<HonoBindings>();

  // GET all saved 4x6 portraits (Public allowlist ONLY: no updated_by email or storage_path; NO MockDB)
  structureRoutes.get('/portraits', async (c) => {
    c.header('Cache-Control', 'no-store');
    const client = deps.getAdminClient(c.env);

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
          return c.json({ portraits, items, source: 'supabase_table' });
        }

        const manifestRes = await readStorageManifest(client);
        if (manifestRes.ok === false) {
          return c.json(
            { detail: manifestRes.detail, code: manifestRes.code },
            manifestRes.status
          );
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
        return c.json({
          portraits,
          items,
          source: items.length > 0 ? 'supabase_storage' : 'supabase_table',
        });
      }

      if (error && isTableNotMigratedError(error)) {
        const manifestRes = await readStorageManifest(client);
        if (manifestRes.ok === false) {
          return c.json(
            { detail: manifestRes.detail, code: manifestRes.code },
            manifestRes.status
          );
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
        return c.json({ portraits, items, source: 'supabase_storage' });
      }

      const mapped = resolveDatabaseErrorResponse(error);
      return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
    }
  });

  // PUT upload/replace a member's 4x6 portrait (Admin only, strict validation, NO createBucket, NO MockDB)
  structureRoutes.put('/portraits/:memberKey', deps.requireAuth, deps.requireAdmin, async (c) => {
    const keyParsed = memberKeySchema.safeParse(c.req.param('memberKey'));
    if (!keyParsed.success) {
      return c.json(
        { detail: 'លេខសម្គាល់សមាជិកមិនត្រឹមត្រូវ', code: 'INVALID_MEMBER_KEY' },
        400
      );
    }
    const memberKey = keyParsed.data;

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json(
        { detail: 'ទិន្នន័យរូបភាពមិនត្រឹមត្រូវ', code: 'INVALID_UPLOAD_PAYLOAD' },
        400
      );
    }

    const bodyParsed = uploadPortraitBodySchema.safeParse(rawBody);
    if (!bodyParsed.success) {
      return c.json(
        {
          detail: bodyParsed.error.issues[0]?.message || 'ទិន្នន័យរូបភាពមិនត្រឹមត្រូវ',
          code: 'INVALID_UPLOAD_PAYLOAD',
        },
        400
      );
    }

    const validatedImage = validateBase64ImageDataUrl({
      bucket: STRUCTURE_PORTRAITS_BUCKET,
      dataUrl: bodyParsed.data.image_data,
    });
    if (isStorageValidationFailure(validatedImage)) {
      return c.json(
        { detail: validatedImage.detail, code: validatedImage.code },
        validatedImage.status
      );
    }

    const storagePath = buildSafeStorageFileName(memberKey, validatedImage.extension);
    const pathCheck = validateStoragePath(storagePath);
    if (isStorageValidationFailure(pathCheck)) {
      return c.json({ detail: pathCheck.detail, code: pathCheck.code }, pathCheck.status);
    }

    const client = deps.getAdminClient(c.env);
    const bucketCheck = await verifyPortraitsBucketExists(client);
    if (bucketCheck.ok === false) {
      return c.json({ detail: bucketCheck.detail, code: bucketCheck.code }, bucketCheck.status);
    }

    const prevManifestRes = await readStorageManifest(client);
    if (prevManifestRes.ok === false) {
      return c.json(
        { detail: prevManifestRes.detail, code: prevManifestRes.code },
        prevManifestRes.status
      );
    }
    const prevManifest = prevManifestRes.manifest;
    const prevPath = prevManifest[memberKey]?.storage_path;

    const { error: uploadError } = await client.storage
      .from(STRUCTURE_PORTRAITS_BUCKET)
      .upload(pathCheck.path, validatedImage.bytes, {
        contentType: validatedImage.mimeType,
        upsert: true,
        cacheControl: '31536000',
      });

    if (uploadError) {
      if (isMissingBucketError(uploadError)) {
        return c.json(
          {
            detail: `Managed storage bucket "${STRUCTURE_PORTRAITS_BUCKET}" is missing`,
            code: STORAGE_BUCKET_MISSING_CODE,
          },
          503
        );
      }
      return c.json(
        { detail: 'Failed to upload portrait image to Storage', code: STORAGE_UPLOAD_FAILED_CODE },
        503
      );
    }

    const { data: urlData } = client.storage
      .from(STRUCTURE_PORTRAITS_BUCKET)
      .getPublicUrl(pathCheck.path);
    const photoUrl = urlData?.publicUrl;
    if (!photoUrl) {
      return c.json(
        {
          detail: 'Failed to resolve public URL for uploaded portrait',
          code: STORAGE_UPLOAD_FAILED_CODE,
        },
        503
      );
    }

    const user = c.get('user');
    const nowIso = new Date().toISOString();
    const record: StoredPortraitRecord = {
      member_key: memberKey,
      member_name: bodyParsed.data.member_name,
      role_title: bodyParsed.data.role_title,
      photo_url: photoUrl,
      storage_path: pathCheck.path,
      updated_by: user?.id || 'admin',
      updated_at: nowIso,
    };

    let tablePersisted = false;
    try {
      let { error } = await client
        .from('monastery_structure_portraits')
        .upsert([record], { onConflict: 'member_key' });

      if (error && (error.code === '42501' || error.message?.includes('row-level security'))) {
        const retry = await deps
          .getDirectClient(c.env)
          .from('monastery_structure_portraits')
          .upsert([record], { onConflict: 'member_key' });
        error = retry.error;
      }

      if (!error) {
        tablePersisted = true;
      } else if (!isTableNotMigratedError(error) && isDatabaseInfrastructureError(error)) {
        return c.json(
          { detail: DB_SERVICE_UNAVAILABLE_DETAIL, code: DB_SERVICE_UNAVAILABLE_CODE },
          503
        );
      }
    } catch (err) {
      if (!isTableNotMigratedError(err)) {
        return c.json(
          { detail: DB_SERVICE_UNAVAILABLE_DETAIL, code: DB_SERVICE_UNAVAILABLE_CODE },
          503
        );
      }
    }

    prevManifest[memberKey] = record;
    const manifestWrite = await writeStorageManifest(client, prevManifest);
    if (manifestWrite.ok === false && !tablePersisted) {
      return c.json(
        { detail: manifestWrite.detail, code: manifestWrite.code },
        manifestWrite.status
      );
    }

    if (prevPath && prevPath !== pathCheck.path) {
      const prevPathCheck = validateStoragePath(prevPath);
      if (prevPathCheck.ok) {
        await client.storage
          .from(STRUCTURE_PORTRAITS_BUCKET)
          .remove([prevPathCheck.path])
          .catch(() => {});
      }
    }

    return c.json(sanitizeAdminStructurePortrait(record));
  });

  // DELETE remove a member's portrait (Admin only, fail closed — NO MockDB or false success)
  structureRoutes.delete('/portraits/:memberKey', deps.requireAuth, deps.requireAdmin, async (c) => {
    const keyParsed = memberKeySchema.safeParse(c.req.param('memberKey'));
    if (!keyParsed.success) {
      return c.json(
        { detail: 'លេខសម្គាល់សមាជិកមិនត្រឹមត្រូវ', code: 'INVALID_MEMBER_KEY' },
        400
      );
    }
    const memberKey = keyParsed.data;
    const client = deps.getAdminClient(c.env);

    const manifestRes = await readStorageManifest(client);
    if (manifestRes.ok === false) {
      return c.json(
        { detail: manifestRes.detail, code: manifestRes.code },
        manifestRes.status
      );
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
          return c.json(
            {
              detail: 'Failed to delete portrait image from Storage',
              code: STORAGE_UPLOAD_FAILED_CODE,
            },
            503
          );
        }
      }
    }

    if (manifest[memberKey]) {
      delete manifest[memberKey];
      const manifestWrite = await writeStorageManifest(client, manifest);
      if (manifestWrite.ok === false) {
        return c.json(
          { detail: manifestWrite.detail, code: manifestWrite.code },
          manifestWrite.status
        );
      }
    }

    try {
      let { error } = await client
        .from('monastery_structure_portraits')
        .delete()
        .eq('member_key', memberKey);

      if (error && (error.code === '42501' || error.message?.includes('row-level security'))) {
        const retry = await deps
          .getDirectClient(c.env)
          .from('monastery_structure_portraits')
          .delete()
          .eq('member_key', memberKey);
        error = retry.error;
      }

      if (error && !isTableNotMigratedError(error)) {
        const mapped = resolveDatabaseErrorResponse(error);
        return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
      }
    } catch (err) {
      if (!isTableNotMigratedError(err)) {
        const mapped = resolveDatabaseErrorResponse(err);
        return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
      }
    }

    return c.json({ success: true, member_key: memberKey });
  });

  return structureRoutes;
}

export default createWorkerStructureRoutes();
