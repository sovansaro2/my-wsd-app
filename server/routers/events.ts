import { Router, type Request, type RequestHandler } from 'express';
import { supabaseAdmin, getDirectAdminClient } from '../database';
import {
  requireAuth as defaultRequireAuth,
  requireAdmin as defaultRequireAdmin,
  resolveOptionalAuth as defaultResolveOptionalAuth,
} from '../auth/dependencies';
import {
  ACCESS_SCOPE_HEADER,
  ACCESS_SCOPE_PRIVILEGED,
  ACCESS_SCOPE_PUBLIC,
  DB_SERVICE_UNAVAILABLE_CODE,
  DB_SERVICE_UNAVAILABLE_DETAIL,
  resolveDatabaseErrorResponse,
  sanitizeAdminEvent,
  sanitizePublicEvent,
} from '../../shared/dataPrivacy';
import { isVerifiedAdminSession } from '../../shared/authSecurity';

const PUBLIC_EVENT_COLUMNS =
  'id, title, event_type, host_name, location, event_date, event_time, monks_count, description, is_completed, created_at';
const ADMIN_EVENT_COLUMNS = `${PUBLIC_EVENT_COLUMNS}, phone, updated_at`;

function buildWritableEventPayload(rawBody: Record<string, any>, isInsert: boolean): Record<string, any> {
  const allowedFields = [
    'title',
    'event_type',
    'host_name',
    'phone',
    'location',
    'event_date',
    'event_time',
    'monks_count',
    'description',
    'is_completed',
  ] as const;

  const payload: Record<string, any> = {};
  for (const field of allowedFields) {
    if (Object.prototype.hasOwnProperty.call(rawBody, field) && rawBody[field] !== undefined) {
      payload[field] = rawBody[field];
    }
  }
  if (isInsert) {
    payload.is_completed = payload.is_completed ?? false;
    payload.created_at = rawBody.created_at || new Date().toISOString();
  } else {
    payload.updated_at = new Date().toISOString();
  }
  return payload;
}

export interface EventsRouterDeps {
  getAdminClient: () => any;
  getDirectClient: () => any;
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
  resolveOptionalAuth: (
    req: Request
  ) => Promise<
    | { ok: true; user: { id: string; email?: string; role: string } | null }
    | { ok: false; status: 401 | 403 | 503; code: string; detail: string }
  >;
}

function defaultDeps(): EventsRouterDeps {
  return {
    getAdminClient: () => supabaseAdmin,
    getDirectClient: () => getDirectAdminClient(),
    requireAuth: defaultRequireAuth,
    requireAdmin: defaultRequireAdmin,
    resolveOptionalAuth: defaultResolveOptionalAuth,
  };
}

export function createEventsRouter(overrides: Partial<EventsRouterDeps> = {}): Router {
  const deps: EventsRouterDeps = { ...defaultDeps(), ...overrides };
  const router = Router();

  // GET all events (public response excludes phone/private contact fields; verified admin receives full contact fields)
  router.get('/', async (req, res) => {
    try {
      const authResult = await deps.resolveOptionalAuth(req);
      if (authResult.ok === false) {
        return res.status(authResult.status).json({
          detail: authResult.detail,
          code: authResult.code,
        });
      }

      const isVerifiedAdmin = isVerifiedAdminSession(authResult.user as any);
      const columns = isVerifiedAdmin ? ADMIN_EVENT_COLUMNS : PUBLIC_EVENT_COLUMNS;

      const { data, error } = await deps
        .getAdminClient()
        .from('monastery_events')
        .select(columns)
        .order('event_date', { ascending: true });

      if (error) {
        const mapped = resolveDatabaseErrorResponse(error);
        return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
      }

      const rows = Array.isArray(data) ? data : [];
      if (isVerifiedAdmin) {
        res.setHeader(ACCESS_SCOPE_HEADER, ACCESS_SCOPE_PRIVILEGED);
        res.setHeader('Cache-Control', 'private, no-store');
        return res.json(rows.map((row: Record<string, any>) => sanitizeAdminEvent(row)));
      }

      res.setHeader(ACCESS_SCOPE_HEADER, ACCESS_SCOPE_PUBLIC);
      return res.json(rows.map((row: Record<string, any>) => sanitizePublicEvent(row)));
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
    }
  });

  // POST create event (Admin only, fail closed — NO MockDB fallback or false success)
  router.post('/', deps.requireAuth, deps.requireAdmin, async (req, res) => {
    try {
      const eventData = buildWritableEventPayload(req.body || {}, true);

      let { data, error } = await deps
        .getAdminClient()
        .from('monastery_events')
        .insert([eventData])
        .select(ADMIN_EVENT_COLUMNS);

      if (error && (error.code === '42501' || error.message?.includes('row-level security'))) {
        const retry = await deps
          .getDirectClient()
          .from('monastery_events')
          .insert([eventData])
          .select(ADMIN_EVENT_COLUMNS);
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

      res.setHeader(ACCESS_SCOPE_HEADER, ACCESS_SCOPE_PRIVILEGED);
      res.setHeader('Cache-Control', 'private, no-store');
      return res.json(sanitizeAdminEvent(data[0]));
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
    }
  });

  // PUT update event (Admin only, fail closed — NO MockDB fallback or false success)
  router.put('/:id', deps.requireAuth, deps.requireAdmin, async (req, res) => {
    try {
      const { id } = req.params;
      const updates = buildWritableEventPayload(req.body || {}, false);

      let { data, error } = await deps
        .getAdminClient()
        .from('monastery_events')
        .update(updates)
        .eq('id', id)
        .select(ADMIN_EVENT_COLUMNS);

      if (error && (error.code === '42501' || error.message?.includes('row-level security'))) {
        const retry = await deps
          .getDirectClient()
          .from('monastery_events')
          .update(updates)
          .eq('id', id)
          .select(ADMIN_EVENT_COLUMNS);
        data = retry.data;
        error = retry.error;
      }

      if (error) {
        const mapped = resolveDatabaseErrorResponse(error);
        return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
      }
      if (!data || data.length === 0) {
        return res.status(404).json({ detail: 'Event not found', code: 'NOT_FOUND' });
      }

      res.setHeader(ACCESS_SCOPE_HEADER, ACCESS_SCOPE_PRIVILEGED);
      res.setHeader('Cache-Control', 'private, no-store');
      return res.json(sanitizeAdminEvent(data[0]));
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
    }
  });

  // DELETE event (Admin only, fail closed — NO MockDB fallback or false success)
  router.delete('/:id', deps.requireAuth, deps.requireAdmin, async (req, res) => {
    try {
      const { id } = req.params;

      let { error } = await deps
        .getAdminClient()
        .from('monastery_events')
        .delete()
        .eq('id', id);

      if (error && (error.code === '42501' || error.message?.includes('row-level security'))) {
        const retry = await deps
          .getDirectClient()
          .from('monastery_events')
          .delete()
          .eq('id', id);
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

export default createEventsRouter();
