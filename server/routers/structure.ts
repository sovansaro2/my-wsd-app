import { Router } from 'express';
import { z } from 'zod';
import { supabaseAdmin, getDirectAdminClient } from '../database';
import { requireAuth, requireAdmin } from '../auth/dependencies';
import { MockDB } from '../mockDb';

const router = Router();

const BUCKET_NAME = 'structure_portraits';
const MANIFEST_PATH = '_portraits_manifest.json';

const VALID_MEMBER_KEYS = [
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

type MemberKey = (typeof VALID_MEMBER_KEYS)[number];

interface PortraitRecord {
  member_key: MemberKey;
  member_name: string;
  role_title: string;
  photo_url: string;
  storage_path: string;
  updated_by: string;
  updated_at: string;
}

const memberKeySchema = z.enum(VALID_MEMBER_KEYS);

const uploadPortraitSchema = z.object({
  member_name: z.string().trim().max(120).optional().default(''),
  role_title: z.string().trim().max(120).optional().default(''),
  image_data: z
    .string()
    .min(32)
    .max(2_200_000)
    .refine(
      (val) => /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(val),
      { message: 'ទម្រង់រូបភាពមិនត្រឹមត្រូវ (គាំទ្រ JPG, PNG, WebP)' }
    ),
});

let bucketVerified = false;

async function ensurePortraitsBucket(): Promise<boolean> {
  if (bucketVerified) return true;
  try {
    const existing = await supabaseAdmin.storage.getBucket(BUCKET_NAME);
    if (existing.data) {
      bucketVerified = true;
      return true;
    }
    const created = await supabaseAdmin.storage.createBucket(BUCKET_NAME, {
      public: true,
      fileSizeLimit: 2_097_152,
      allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp', 'application/json'],
    });
    if (!created.error) {
      bucketVerified = true;
      return true;
    }
  } catch {
    // Fallback gracefully
  }
  return false;
}

async function readStorageManifest(): Promise<Record<string, PortraitRecord>> {
  try {
    const ok = await ensurePortraitsBucket();
    if (!ok) return {};
    const { data, error } = await supabaseAdmin.storage.from(BUCKET_NAME).download(MANIFEST_PATH);
    if (error || !data) return {};
    const text = await data.text();
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, PortraitRecord>;
    }
  } catch {
    // Manifest doesn't exist yet on first run
  }
  return {};
}

async function writeStorageManifest(manifest: Record<string, PortraitRecord>): Promise<void> {
  try {
    const ok = await ensurePortraitsBucket();
    if (!ok) return;
    const buffer = Buffer.from(JSON.stringify(manifest), 'utf-8');
    await supabaseAdmin.storage.from(BUCKET_NAME).upload(MANIFEST_PATH, buffer, {
      contentType: 'application/json',
      upsert: true,
      cacheControl: '0',
    });
  } catch {
    // Non-blocking fallback
  }
}

function readMockManifest(): Record<string, PortraitRecord> {
  const rows: any[] = MockDB.get('monastery_structure_portraits') || [];
  const map: Record<string, PortraitRecord> = {};
  for (const row of rows) {
    if (row?.member_key && row?.photo_url) {
      map[row.member_key] = row;
    }
  }
  return map;
}

function upsertMockRecord(record: PortraitRecord) {
  const existing: any[] = MockDB.get('monastery_structure_portraits') || [];
  const found = existing.find((r) => r.member_key === record.member_key);
  if (found) {
    MockDB.update('monastery_structure_portraits', found.id, record);
  } else {
    MockDB.insert('monastery_structure_portraits', record);
  }
}

function deleteMockRecord(memberKey: string) {
  const existing: any[] = MockDB.get('monastery_structure_portraits') || [];
  const found = existing.find((r) => r.member_key === memberKey);
  if (found) {
    MockDB.delete('monastery_structure_portraits', found.id);
  }
}

// GET all saved 4x6 portraits for the Monastery Structure chart
router.get('/portraits', async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const { data, error } = await supabaseAdmin
      .from('monastery_structure_portraits')
      .select('member_key, member_name, role_title, photo_url, storage_path, updated_by, updated_at');

    if (!error && Array.isArray(data)) {
      const portraits: Record<string, string> = {};
      for (const row of data) {
        if (row.member_key && row.photo_url) {
          portraits[row.member_key] = row.photo_url;
        }
      }
      // Merge any storage manifest entries if table was partially empty
      if (data.length === 0) {
        const storageManifest = await readStorageManifest();
        for (const [k, rec] of Object.entries(storageManifest)) {
          if (rec?.photo_url) portraits[k] = rec.photo_url;
        }
        return res.json({
          portraits,
          items: Object.values(storageManifest),
          source: Object.keys(storageManifest).length > 0 ? 'supabase_storage' : 'supabase_table',
        });
      }
      return res.json({ portraits, items: data, source: 'supabase_table' });
    }
  } catch {
    // Fallback to Supabase Storage manifest or MockDB
  }

  const storageManifest = await readStorageManifest();
  if (Object.keys(storageManifest).length > 0) {
    const portraits: Record<string, string> = {};
    for (const [k, rec] of Object.entries(storageManifest)) {
      if (rec?.photo_url) portraits[k] = rec.photo_url;
    }
    return res.json({ portraits, items: Object.values(storageManifest), source: 'supabase_storage' });
  }

  const mockMap = readMockManifest();
  const portraits: Record<string, string> = {};
  for (const [k, rec] of Object.entries(mockMap)) {
    if (rec?.photo_url) portraits[k] = rec.photo_url;
  }
  return res.json({ portraits, items: Object.values(mockMap), source: 'local_db' });
});

// PUT upload/replace a member's 4x6 portrait (Admin only)
router.put('/portraits/:memberKey', requireAuth, requireAdmin, async (req, res) => {
  const keyParsed = memberKeySchema.safeParse(req.params.memberKey);
  if (!keyParsed.success) {
    return res.status(400).json({ detail: 'លេខសម្គាល់សមាជិកមិនត្រឹមត្រូវ' });
  }
  const memberKey = keyParsed.data;

  const bodyParsed = uploadPortraitSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    return res.status(400).json({ detail: bodyParsed.error.issues[0]?.message || 'ទិន្នន័យរូបភាពមិនត្រឹមត្រូវ' });
  }

  const match = bodyParsed.data.image_data.match(/^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    return res.status(400).json({ detail: 'ទម្រង់រូបភាពមិនត្រឹមត្រូវ' });
  }

  const rawExt = match[1].toLowerCase();
  const ext = rawExt === 'jpeg' ? 'jpg' : rawExt;
  const contentType = `image/${rawExt === 'jpg' ? 'jpeg' : rawExt}`;
  const buffer = Buffer.from(match[2], 'base64');
  const nowIso = new Date().toISOString();
  const storagePath = `${memberKey}_${Date.now()}.${ext}`;

  let photoUrl = bodyParsed.data.image_data;
  let savedStoragePath = '';

  // 1. Upload image binary to Supabase Storage bucket (`structure_portraits`)
  try {
    const bucketReady = await ensurePortraitsBucket();
    if (bucketReady) {
      // Clean up previous file for this member if present in manifest
      const prevManifest = await readStorageManifest();
      const prevPath = prevManifest[memberKey]?.storage_path;

      const { error: uploadError } = await supabaseAdmin.storage
        .from(BUCKET_NAME)
        .upload(storagePath, buffer, {
          contentType,
          upsert: true,
          cacheControl: '31536000',
        });

      if (!uploadError) {
        const { data: urlData } = supabaseAdmin.storage.from(BUCKET_NAME).getPublicUrl(storagePath);
        if (urlData?.publicUrl) {
          photoUrl = urlData.publicUrl;
          savedStoragePath = storagePath;
          if (prevPath && prevPath !== storagePath) {
            await supabaseAdmin.storage.from(BUCKET_NAME).remove([prevPath]).catch(() => {});
          }
        }
      }
    }
  } catch {
    // Keep compressed data URL fallback if Storage upload fails
  }

  const record: PortraitRecord = {
    member_key: memberKey,
    member_name: bodyParsed.data.member_name,
    role_title: bodyParsed.data.role_title,
    photo_url: photoUrl,
    storage_path: savedStoragePath,
    updated_by: req.user?.email || 'admin',
    updated_at: nowIso,
  };

  // 2. Persist metadata to Supabase Postgres table (if created)
  try {
    let { error } = await supabaseAdmin
      .from('monastery_structure_portraits')
      .upsert([record], { onConflict: 'member_key' });

    if (error && (error.code === '42501' || error.message?.includes('row-level security'))) {
      const retry = await getDirectAdminClient()
        .from('monastery_structure_portraits')
        .upsert([record], { onConflict: 'member_key' });
      error = retry.error;
    }
  } catch {
    // Table may not be migrated yet; manifest + MockDB remain authoritative
  }

  // 3. Persist manifest inside Supabase Storage + local MockDB
  const manifest = await readStorageManifest();
  manifest[memberKey] = record;
  await writeStorageManifest(manifest);
  upsertMockRecord(record);

  return res.json(record);
});

// DELETE remove a member's portrait (Admin only)
router.delete('/portraits/:memberKey', requireAuth, requireAdmin, async (req, res) => {
  const keyParsed = memberKeySchema.safeParse(req.params.memberKey);
  if (!keyParsed.success) {
    return res.status(400).json({ detail: 'លេខសម្គាល់សមាជិកមិនត្រឹមត្រូវ' });
  }
  const memberKey = keyParsed.data;

  // 1. Delete from Storage manifest & remove image object
  const manifest = await readStorageManifest();
  const prevPath = manifest[memberKey]?.storage_path;
  if (prevPath) {
    await supabaseAdmin.storage.from(BUCKET_NAME).remove([prevPath]).catch(() => {});
  }
  if (manifest[memberKey]) {
    delete manifest[memberKey];
    await writeStorageManifest(manifest);
  }

  // 2. Delete from Postgres table (if migrated)
  try {
    let { error } = await supabaseAdmin
      .from('monastery_structure_portraits')
      .delete()
      .eq('member_key', memberKey);

    if (error && (error.code === '42501' || error.message?.includes('row-level security'))) {
      await getDirectAdminClient()
        .from('monastery_structure_portraits')
        .delete()
        .eq('member_key', memberKey);
    }
  } catch {
    // Non-blocking if table not yet migrated
  }

  // 3. Delete from MockDB
  deleteMockRecord(memberKey);

  return res.json({ success: true, member_key: memberKey });
});

export default router;
