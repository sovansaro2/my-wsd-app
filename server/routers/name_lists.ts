import { Router, type RequestHandler } from 'express';
import { supabaseAdmin, getDirectAdminClient } from '../database';
import {
  requireAuth as defaultRequireAuth,
  requireAdmin as defaultRequireAdmin,
} from '../auth/dependencies';
import {
  normalizeDonorName,
  findCrossListedFinancialRecordIds,
  isHighTierIndividualDonor,
  isNonDonationSource,
} from '../../shared/donorFilter';
import {
  DB_SERVICE_UNAVAILABLE_CODE,
  DB_SERVICE_UNAVAILABLE_DETAIL,
  filterPublicFinancialRecords,
  resolveDatabaseErrorResponse,
  sanitizePublicNameListCategory,
  sanitizePublicNameListRecord,
} from '../../shared/dataPrivacy';

export { normalizeDonorName, findCrossListedFinancialRecordIds, isHighTierIndividualDonor };

const NAME_LIST_CATEGORY_COLUMNS = 'id, name, description, created_at';
const NAME_LIST_RECORD_COLUMNS =
  'id, category_id, name, amount, note, referrer, is_100k_donor, created_at';
const PUBLIC_FINANCIAL_DONOR_COLUMNS =
  'id, seil_id, type, description, amount, record_date, note, notify_public, created_at';

function buildWritableCategoryPayload(rawBody: Record<string, any>): Record<string, any> {
  const payload: Record<string, any> = {};
  if (rawBody.name !== undefined) payload.name = rawBody.name;
  if (rawBody.description !== undefined) payload.description = rawBody.description;
  return payload;
}

function buildWritableRecordPayload(rawBody: Record<string, any>): Record<string, any> {
  const allowedFields = [
    'category_id',
    'name',
    'amount',
    'note',
    'referrer',
    'is_100k_donor',
  ] as const;
  const payload: Record<string, any> = {};
  for (const field of allowedFields) {
    if (Object.prototype.hasOwnProperty.call(rawBody, field) && rawBody[field] !== undefined) {
      payload[field] = rawBody[field];
    }
  }
  return payload;
}

export interface NameListsRouterDeps {
  getAdminClient: () => any;
  getDirectClient: () => any;
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
}

function defaultDeps(): NameListsRouterDeps {
  return {
    getAdminClient: () => supabaseAdmin,
    getDirectClient: () => getDirectAdminClient(),
    requireAuth: defaultRequireAuth,
    requireAdmin: defaultRequireAdmin,
  };
}

export function createNameListsRouter(overrides: Partial<NameListsRouterDeps> = {}): Router {
  const deps: NameListsRouterDeps = { ...defaultDeps(), ...overrides };
  const router = Router();

  router.get('/donors-100k', async (_req, res) => {
    try {
      const client = deps.getAdminClient();
      const [catRes, seilRes, recRes, finRes] = await Promise.all([
        client.from('name_list_categories').select('id, name'),
        client.from('seil_periods').select('id, name, date_range_text'),
        client.from('name_list_records').select(NAME_LIST_RECORD_COLUMNS).gte('amount', 100000),
        client
          .from('financial_records')
          .select(PUBLIC_FINANCIAL_DONOR_COLUMNS)
          .eq('type', 'income')
          .eq('notify_public', true)
          .gte('amount', 100000),
      ]);

      const queryError = catRes.error || seilRes.error || recRes.error || finRes.error;
      if (queryError) {
        const mapped = resolveDatabaseErrorResponse(queryError);
        return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
      }

      const catMap: Record<string, string> = {};
      (catRes.data || []).forEach((c: any) => {
        catMap[c.id] = c.name;
      });

      const seilMap: Record<string, string> = {};
      (seilRes.data || []).forEach((s: any) => {
        seilMap[s.id] = s.date_range_text ? `${s.name} (${s.date_range_text})` : s.name;
      });

      const records = (recRes.data || []).map((row: Record<string, any>) =>
        sanitizePublicNameListRecord(row)
      );
      const finRecords = filterPublicFinancialRecords(finRes.data || []);

      const { matchedFinIds } = findCrossListedFinancialRecordIds(
        records,
        finRecords,
        catMap,
        seilMap
      );

      const donorsMap = new Map<string, any>();

      for (const r of records) {
        const catName = r.category_id ? catMap[r.category_id] : '';
        if (!catName) continue;
        if (isHighTierIndividualDonor(r.name, catName, r.note)) {
          const norm = normalizeDonorName(r.name) || r.name.trim().toLowerCase();
          const key = (norm + '_' + r.amount).toLowerCase();
          donorsMap.set(key, {
            id: r.id,
            name: r.name.trim(),
            amount: Number(r.amount),
            created_at: r.created_at,
            category_name: catName,
            source_type: 'category',
            note: r.note,
          });
        }
      }

      for (const f of finRecords) {
        if (matchedFinIds.has(f.id)) continue;
        const seilName = seilMap[f.seil_id] || 'ចំណូលទូទៅ';
        if (isHighTierIndividualDonor(f.description, seilName, f.note)) {
          const norm = normalizeDonorName(f.description) || String(f.description || '').trim().toLowerCase();
          const key = (norm + '_' + f.amount).toLowerCase();
          if (!donorsMap.has(key)) {
            donorsMap.set(key, {
              id: f.id,
              name: String(f.description || '').trim(),
              amount: Number(f.amount),
              created_at: f.created_at,
              category_name: seilName,
              source_type: 'seil',
              note: f.note ?? null,
            });
          }
        }
      }

      const result = Array.from(donorsMap.values());
      result.sort((a, b) => b.amount - a.amount);

      return res.json(result);
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
    }
  });

  router.get('/top-benefactors', async (_req, res) => {
    try {
      const client = deps.getAdminClient();
      const [catRes, seilRes, nameRecRes, finRecRes] = await Promise.all([
        client.from('name_list_categories').select('id, name'),
        client.from('seil_periods').select('id, name, date_range_text'),
        client
          .from('name_list_records')
          .select(NAME_LIST_RECORD_COLUMNS)
          .order('created_at', { ascending: false }),
        client
          .from('financial_records')
          .select(PUBLIC_FINANCIAL_DONOR_COLUMNS)
          .eq('type', 'income')
          .eq('notify_public', true)
          .order('created_at', { ascending: false }),
      ]);

      const queryError = catRes.error || seilRes.error || nameRecRes.error || finRecRes.error;
      if (queryError) {
        const mapped = resolveDatabaseErrorResponse(queryError);
        return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
      }

      const catMap: Record<string, string> = {};
      (catRes.data || []).forEach((c: any) => {
        catMap[c.id] = c.name;
      });

      const seilMap: Record<string, string> = {};
      (seilRes.data || []).forEach((s: any) => {
        seilMap[s.id] = s.date_range_text ? `${s.name} (${s.date_range_text})` : s.name;
      });

      const nameRecords = (nameRecRes.data || []).map((row: Record<string, any>) =>
        sanitizePublicNameListRecord(row)
      );
      const finRecords = filterPublicFinancialRecords(finRecRes.data || []);

      const { matchedFinIds, linkedDetails } = findCrossListedFinancialRecordIds(
        nameRecords,
        finRecords,
        catMap,
        seilMap
      );

      const donorsMap = new Map<
        string,
        {
          displayName: string;
          total_amount: number;
          contributions_count: number;
          locations: Set<string>;
          records: Array<{
            id: string;
            recorded_name?: string;
            amount: number;
            source_name: string;
            source_id?: string | null;
            source_type: 'category' | 'seil';
            date: string;
            note: string;
            is_cross_listed?: boolean;
            cross_listed_info?: string;
          }>;
        }
      >();

      function getDonorEntry(rawName: string) {
        const norm = normalizeDonorName(rawName) || rawName.trim().toLowerCase();
        if (!donorsMap.has(norm)) {
          donorsMap.set(norm, {
            displayName: rawName.trim(),
            total_amount: 0,
            contributions_count: 0,
            locations: new Set<string>(),
            records: [],
          });
        }
        const d = donorsMap.get(norm)!;
        if (!rawName.includes('(') && d.displayName.includes('(')) {
          d.displayName = rawName.trim();
        } else if (
          rawName.trim().length > d.displayName.length &&
          (!rawName.includes('(') || d.displayName.includes('('))
        ) {
          d.displayName = rawName.trim();
        }
        return d;
      }

      nameRecords.forEach((r) => {
        const catName = r.category_id ? catMap[r.category_id] : '';
        if (!catName) return;
        const cleanName = (r.name || '').trim().replace(/\s+/g, ' ');
        if (!isHighTierIndividualDonor(cleanName, catName, r.note)) return;
        const amt = Number(r.amount) || 0;
        if (amt <= 0) return;

        const d = getDonorEntry(cleanName);
        d.total_amount += amt;
        d.contributions_count += 1;
        if (r.note && r.note.trim()) {
          d.locations.add(r.note.trim());
        }

        const linked = linkedDetails.get(r.id);
        if (linked?.fr_note) {
          d.locations.add(linked.fr_note.trim());
        }

        d.records.push({
          id: r.id,
          recorded_name: cleanName,
          amount: amt,
          source_name: catName,
          source_id: r.category_id,
          source_type: 'category',
          date: r.created_at || new Date().toISOString(),
          note: r.note ? r.note.trim() : '',
          is_cross_listed: !!linked,
          cross_listed_info: linked ? `មានកត់ត្រាក្នុង ${linked.seil_name} (រាប់តែម្ដង)` : undefined,
        });
      });

      finRecords.forEach((f) => {
        if (matchedFinIds.has(f.id)) return;

        const seilName = seilMap[f.seil_id] || 'ចំណូលទូទៅ';
        const cleanName = String(f.description || '').trim().replace(/\s+/g, ' ');
        if (!isHighTierIndividualDonor(cleanName, seilName, f.note)) return;
        const amt = Number(f.amount) || 0;
        if (amt <= 0) return;

        const d = getDonorEntry(cleanName);
        d.total_amount += amt;
        d.contributions_count += 1;
        if (f.note && String(f.note).trim()) {
          d.locations.add(String(f.note).trim());
        }

        d.records.push({
          id: f.id,
          recorded_name: cleanName,
          amount: amt,
          source_name: seilName,
          source_id: f.seil_id,
          source_type: 'seil',
          date: f.record_date || f.created_at || new Date().toISOString(),
          note: f.note ? String(f.note).trim() : '',
          is_cross_listed: false,
        });
      });

      const donors = Array.from(donorsMap.values()).map((d) => ({
        name: d.displayName,
        total_amount: d.total_amount,
        contributions_count: d.contributions_count,
        locations: Array.from(d.locations),
        records: d.records.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()),
      }));

      donors.sort((a, b) => b.total_amount - a.total_amount);

      return res.json({
        total_donors: donors.length,
        deduplicated_overlapping_count: matchedFinIds.size,
        donors,
      });
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
    }
  });

  router.get('/search-donors', async (req, res) => {
    try {
      const q = ((req.query.q as string) || '').trim().toLowerCase();
      const client = deps.getAdminClient();

      const [catRes, seilRes, nameRecRes, finRecRes] = await Promise.all([
        client.from('name_list_categories').select('id, name'),
        client.from('seil_periods').select('id, name, date_range_text'),
        client
          .from('name_list_records')
          .select(NAME_LIST_RECORD_COLUMNS)
          .order('created_at', { ascending: false }),
        client
          .from('financial_records')
          .select(PUBLIC_FINANCIAL_DONOR_COLUMNS)
          .eq('type', 'income')
          .eq('notify_public', true)
          .order('created_at', { ascending: false }),
      ]);

      const queryError = catRes.error || seilRes.error || nameRecRes.error || finRecRes.error;
      if (queryError) {
        const mapped = resolveDatabaseErrorResponse(queryError);
        return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
      }

      const catMap: Record<string, string> = {};
      (catRes.data || []).forEach((c: any) => {
        catMap[c.id] = c.name;
      });

      const seilMap: Record<string, string> = {};
      (seilRes.data || []).forEach((s: any) => {
        seilMap[s.id] = s.date_range_text ? `${s.name} (${s.date_range_text})` : s.name;
      });

      const nameRecords = (nameRecRes.data || []).map((row: Record<string, any>) =>
        sanitizePublicNameListRecord(row)
      );
      const finRecords = filterPublicFinancialRecords(finRecRes.data || []);

      const { matchedFinIds, linkedDetails } = findCrossListedFinancialRecordIds(
        nameRecords,
        finRecords,
        catMap,
        seilMap
      );

      const allItems: any[] = [];

      nameRecords.forEach((r) => {
        const catName = r.category_id ? catMap[r.category_id] : '';
        if (!catName || isNonDonationSource(catName)) return;
        const name = (r.name || '').trim();
        if (!name) return;
        if (q && !name.toLowerCase().includes(q) && !(r.note || '').toLowerCase().includes(q)) {
          return;
        }
        const linked = linkedDetails.get(r.id);
        allItems.push({
          id: r.id,
          name,
          amount: Number(r.amount) || 0,
          source_type: 'category',
          source_name: catName,
          source_id: r.category_id,
          date: r.created_at,
          note: r.note || '',
          referrer: r.referrer || '',
          is_cross_listed: !!linked,
          cross_listed_info: linked ? `មានកត់ត្រាក្នុង ${linked.seil_name} (រាប់តែម្ដង)` : undefined,
        });
      });

      finRecords.forEach((f) => {
        if (matchedFinIds.has(f.id)) return;
        const seilName = seilMap[f.seil_id] || 'បញ្ជីសីល';
        if (isNonDonationSource(seilName)) return;

        const name = String(f.description || '').trim();
        if (!name) return;
        if (q && !name.toLowerCase().includes(q) && !String(f.note || '').toLowerCase().includes(q)) {
          return;
        }
        allItems.push({
          id: f.id,
          name,
          amount: Number(f.amount) || 0,
          source_type: 'seil',
          source_name: seilName,
          source_id: f.seil_id,
          date: f.record_date || f.created_at,
          note: f.note || '',
          referrer: '',
          is_cross_listed: false,
        });
      });

      const grouped = new Map<string, any>();
      allItems.forEach((item) => {
        const key = normalizeDonorName(item.name) || item.name.toLowerCase();
        if (!grouped.has(key)) {
          grouped.set(key, {
            name: item.name,
            total_amount: 0,
            contributions_count: 0,
            locations: new Set<string>(),
            records: [],
          });
        }
        const entry = grouped.get(key);
        if (!item.name.includes('(') && entry.name.includes('(')) {
          entry.name = item.name;
        } else if (
          item.name.length > entry.name.length &&
          (!item.name.includes('(') || entry.name.includes('('))
        ) {
          entry.name = item.name;
        }
        entry.total_amount += item.amount;
        entry.contributions_count += 1;
        if (item.note) entry.locations.add(item.note);
        entry.records.push(item);
      });

      const donors = Array.from(grouped.values()).map((d) => ({
        ...d,
        locations: Array.from(d.locations),
      }));

      donors.sort((a, b) => b.total_amount - a.total_amount);

      return res.json({
        total_donors_found: donors.length,
        total_contributions_found: allItems.length,
        donors,
        recent_items: allItems.slice(0, 50),
      });
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
    }
  });

  router.get('/categories', async (_req, res) => {
    try {
      const { data, error } = await deps
        .getAdminClient()
        .from('name_list_categories')
        .select(NAME_LIST_CATEGORY_COLUMNS)
        .order('created_at', { ascending: false });
      if (error) {
        const mapped = resolveDatabaseErrorResponse(error);
        return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
      }
      return res.json(
        (data || []).map((row: Record<string, any>) => sanitizePublicNameListCategory(row))
      );
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
    }
  });

  router.post('/categories', deps.requireAuth, deps.requireAdmin, async (req, res) => {
    try {
      const payload = buildWritableCategoryPayload(req.body || {});
      const { data, error } = await deps
        .getAdminClient()
        .from('name_list_categories')
        .insert([payload])
        .select(NAME_LIST_CATEGORY_COLUMNS);
      if (error) {
        const mapped = resolveDatabaseErrorResponse(error);
        return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
      }
      if (!data || data.length === 0) {
        return res.status(503).json({
          detail: DB_SERVICE_UNAVAILABLE_DETAIL,
          code: DB_SERVICE_UNAVAILABLE_CODE,
        });
      }
      return res.json(sanitizePublicNameListCategory(data[0]));
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
    }
  });

  router.put('/categories/:id', deps.requireAuth, deps.requireAdmin, async (req, res) => {
    try {
      const payload = buildWritableCategoryPayload(req.body || {});
      const { data, error } = await deps
        .getAdminClient()
        .from('name_list_categories')
        .update(payload)
        .eq('id', req.params.id)
        .select(NAME_LIST_CATEGORY_COLUMNS);
      if (error) {
        const mapped = resolveDatabaseErrorResponse(error);
        return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
      }
      if (!data || data.length === 0) {
        return res.status(404).json({ detail: 'Category not found', code: 'NOT_FOUND' });
      }
      return res.json(sanitizePublicNameListCategory(data[0]));
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
    }
  });

  router.delete('/categories/:id', deps.requireAuth, deps.requireAdmin, async (req, res) => {
    try {
      const { error } = await deps
        .getAdminClient()
        .from('name_list_categories')
        .delete()
        .eq('id', req.params.id)
        .select('id');
      if (error) {
        const mapped = resolveDatabaseErrorResponse(error);
        return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
      }
      return res.json({ success: true });
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
    }
  });

  router.get('/records', async (req, res) => {
    try {
      const category_id = typeof req.query.category_id === 'string' ? req.query.category_id.trim() : '';
      let query = deps
        .getAdminClient()
        .from('name_list_records')
        .select(NAME_LIST_RECORD_COLUMNS)
        .order('created_at', { ascending: false });
      if (category_id) query = query.eq('category_id', category_id);
      const { data, error } = await query;
      if (error) {
        const mapped = resolveDatabaseErrorResponse(error);
        return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
      }
      return res.json(
        (data || []).map((row: Record<string, any>) => sanitizePublicNameListRecord(row))
      );
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
    }
  });

  router.post('/records', deps.requireAuth, deps.requireAdmin, async (req, res) => {
    try {
      const rawBody = req.body || {};
      const { notify_public, category_name } = rawBody;
      const recordBody = buildWritableRecordPayload(rawBody);
      if (recordBody.is_100k_donor === undefined && recordBody.amount) {
        recordBody.is_100k_donor =
          Number(recordBody.amount) >= 100000 &&
          isHighTierIndividualDonor(recordBody.name, category_name, recordBody.note);
      }
      let { data, error } = await deps
        .getAdminClient()
        .from('name_list_records')
        .insert([recordBody])
        .select(NAME_LIST_RECORD_COLUMNS);

      if (error && (error.code === '42703' || error.message?.includes('is_100k_donor'))) {
        delete recordBody.is_100k_donor;
        const retry = await deps
          .getAdminClient()
          .from('name_list_records')
          .insert([recordBody])
          .select(NAME_LIST_RECORD_COLUMNS);
        data = retry.data;
        error = retry.error;
      }

      if (error && (error.code === '42501' || error.message?.includes('row-level security policy'))) {
        const retry = await deps
          .getDirectClient()
          .from('name_list_records')
          .insert([recordBody])
          .select(NAME_LIST_RECORD_COLUMNS);
        data = retry.data;
        error = retry.error;
      }

      if (error) {
        const mapped = resolveDatabaseErrorResponse(error);
        return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
      }
      if (!data || data.length === 0) {
        return res.status(503).json({
          detail: DB_SERVICE_UNAVAILABLE_DETAIL,
          code: DB_SERVICE_UNAVAILABLE_CODE,
        });
      }

      if (notify_public) {
        try {
          const n = data[0];
          const isExpenseCat = category_name?.includes('ចំណាយ');
          await deps
            .getAdminClient()
            .from('app_notifications')
            .insert([
              {
                title: isExpenseCat ? 'ចំណាយថ្មីក្នុងកម្មវិធីបុណ្យ' : 'ឈ្មោះថ្មីត្រូវបានបន្ថែមក្នុងបញ្ជី',
                message: `${n.name} (${Number(n.amount || 0).toLocaleString()}៛) ក្នុង ${category_name || 'បញ្ជីឈ្មោះ'}`,
                type: 'name_list',
                target_tab: 'manage_name_lists',
              },
            ]);
        } catch (err) {
          console.error('Failed to insert notification:', err);
        }
      }

      return res.json(sanitizePublicNameListRecord(data[0]));
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
    }
  });

  router.put('/records/:id', deps.requireAuth, deps.requireAdmin, async (req, res) => {
    try {
      const rawBody = req.body || {};
      const { category_name } = rawBody;
      const recordBody = buildWritableRecordPayload(rawBody);
      if (recordBody.name && recordBody.amount !== undefined && recordBody.is_100k_donor === undefined) {
        let resolvedCatName = category_name as string | undefined;
        if (!resolvedCatName) {
          let catId = recordBody.category_id;
          if (!catId) {
            const existingRec = await deps
              .getAdminClient()
              .from('name_list_records')
              .select('category_id')
              .eq('id', req.params.id)
              .single();
            catId = existingRec.data?.category_id;
          }
          if (catId) {
            const catRes = await deps
              .getAdminClient()
              .from('name_list_categories')
              .select('name')
              .eq('id', catId)
              .single();
            resolvedCatName = catRes.data?.name;
          }
        }
        recordBody.is_100k_donor =
          Number(recordBody.amount) >= 100000 &&
          !!resolvedCatName &&
          isHighTierIndividualDonor(recordBody.name, resolvedCatName, recordBody.note);
      }

      let { data, error } = await deps
        .getAdminClient()
        .from('name_list_records')
        .update(recordBody)
        .eq('id', req.params.id)
        .select(NAME_LIST_RECORD_COLUMNS);

      if (error && (error.code === '42703' || error.message?.includes('is_100k_donor'))) {
        delete recordBody.is_100k_donor;
        if (Object.keys(recordBody).length === 0) {
          const existing = await deps
            .getAdminClient()
            .from('name_list_records')
            .select(NAME_LIST_RECORD_COLUMNS)
            .eq('id', req.params.id);
          data = existing.data;
          error = existing.error;
        } else {
          const retry = await deps
            .getAdminClient()
            .from('name_list_records')
            .update(recordBody)
            .eq('id', req.params.id)
            .select(NAME_LIST_RECORD_COLUMNS);
          data = retry.data;
          error = retry.error;
        }
      }

      if (error && (error.code === '42501' || error.message?.includes('row-level security policy'))) {
        const retry = await deps
          .getDirectClient()
          .from('name_list_records')
          .update(recordBody)
          .eq('id', req.params.id)
          .select(NAME_LIST_RECORD_COLUMNS);
        data = retry.data;
        error = retry.error;
      }

      if (error) {
        const mapped = resolveDatabaseErrorResponse(error);
        return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
      }
      if (!data || data.length === 0) {
        return res.status(404).json({ detail: 'Name list record not found', code: 'NOT_FOUND' });
      }
      return res.json(sanitizePublicNameListRecord(data[0]));
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
    }
  });

  router.delete('/records/:id', deps.requireAuth, deps.requireAdmin, async (req, res) => {
    try {
      let { error } = await deps
        .getAdminClient()
        .from('name_list_records')
        .delete()
        .eq('id', req.params.id);
      if (error && (error.code === '42501' || error.message?.includes('row-level security policy'))) {
        const retry = await deps
          .getDirectClient()
          .from('name_list_records')
          .delete()
          .eq('id', req.params.id);
        error = retry.error;
      }
      if (error) {
        const mapped = resolveDatabaseErrorResponse(error);
        return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
      }
      return res.json({ success: true });
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
    }
  });

  return router;
}

export default createNameListsRouter();
