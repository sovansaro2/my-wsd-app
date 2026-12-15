import { Hono, type MiddlewareHandler } from 'hono';
import type { HonoBindings, WorkerEnv } from '../types';
import { getDirectAdminClient, getSupabaseAdmin } from '../lib/supabase';
import {
  requireAdmin as defaultRequireAdmin,
  requireAuth as defaultRequireAuth,
  resolveOptionalAuth as defaultResolveOptionalAuth,
} from '../middleware/auth';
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

export interface WorkerEventsRouteDeps {
  getAdminClient: (env: WorkerEnv) => any;
  getDirectClient: (env: WorkerEnv) => any;
  requireAuth: MiddlewareHandler<HonoBindings>;
  requireAdmin: MiddlewareHandler<HonoBindings>;
  resolveOptionalAuth: (
    c: Parameters<MiddlewareHandler<HonoBindings>>[0]
  ) => Promise<
    | { ok: true; user: { id: string; email?: string; role: string } | null }
    | { ok: false; status: 401 | 403 | 503; code: string; detail: string }
  >;
}

function defaultWorkerDeps(): WorkerEventsRouteDeps {
  return {
    getAdminClient: (env) => getSupabaseAdmin(env),
    getDirectClient: (env) => getDirectAdminClient(env),
    requireAuth: defaultRequireAuth,
    requireAdmin: defaultRequireAdmin,
    resolveOptionalAuth: defaultResolveOptionalAuth,
  };
}

export function createWorkerEventsRoutes(
  overrides: Partial<WorkerEventsRouteDeps> = {}
): Hono<HonoBindings> {
  const deps: WorkerEventsRouteDeps = { ...defaultWorkerDeps(), ...overrides };
  const eventsRoutes = new Hono<HonoBindings>();

  eventsRoutes.get('/', async (c) => {
    try {
      const authResult = await deps.resolveOptionalAuth(c);
      if (authResult.ok === false) {
        return c.json(
          { detail: authResult.detail, code: authResult.code },
          authResult.status
        );
      }

      const isVerifiedAdmin = isVerifiedAdminSession(authResult.user as any);
      const columns = isVerifiedAdmin ? ADMIN_EVENT_COLUMNS : PUBLIC_EVENT_COLUMNS;

      const supabaseAdmin = deps.getAdminClient(c.env);
      const { data, error } = await supabaseAdmin
        .from('monastery_events')
        .select(columns)
        .order('event_date', { ascending: true });

      if (error) {
        const mapped = resolveDatabaseErrorResponse(error);
        return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
      }

      const rows = Array.isArray(data) ? data : [];
      if (isVerifiedAdmin) {
        c.header(ACCESS_SCOPE_HEADER, ACCESS_SCOPE_PRIVILEGED);
        c.header('Cache-Control', 'private, no-store');
        return c.json(rows.map((row: Record<string, any>) => sanitizeAdminEvent(row)));
      }

      c.header(ACCESS_SCOPE_HEADER, ACCESS_SCOPE_PUBLIC);
      return c.json(rows.map((row: Record<string, any>) => sanitizePublicEvent(row)));
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
    }
  });

  eventsRoutes.post('/', deps.requireAuth, deps.requireAdmin, async (c) => {
    try {
      const eventData = buildWritableEventPayload((await c.req.json()) || {}, true);
      const supabaseAdmin = deps.getAdminClient(c.env);
      let { data, error } = await supabaseAdmin
        .from('monastery_events')
        .insert([eventData])
        .select(ADMIN_EVENT_COLUMNS);

      if (error && (error.code === '42501' || error.message?.includes('row-level security'))) {
        const retry = await deps
          .getDirectClient(c.env)
          .from('monastery_events')
          .insert([eventData])
          .select(ADMIN_EVENT_COLUMNS);
        data = retry.data;
        error = retry.error;
      }

      if (error) {
        const mapped = resolveDatabaseErrorResponse(error);
        return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
      }
      if (!data || data.length === 0) {
        return c.json(
          { detail: DB_SERVICE_UNAVAILABLE_DETAIL, code: DB_SERVICE_UNAVAILABLE_CODE },
          503
        );
      }

      c.header(ACCESS_SCOPE_HEADER, ACCESS_SCOPE_PRIVILEGED);
      c.header('Cache-Control', 'private, no-store');
      return c.json(sanitizeAdminEvent(data[0]));
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
    }
  });

  eventsRoutes.put('/:id', deps.requireAuth, deps.requireAdmin, async (c) => {
    try {
      const id = c.req.param('id');
      const updates = buildWritableEventPayload((await c.req.json()) || {}, false);
      const supabaseAdmin = deps.getAdminClient(c.env);
      let { data, error } = await supabaseAdmin
        .from('monastery_events')
        .update(updates)
        .eq('id', id)
        .select(ADMIN_EVENT_COLUMNS);

      if (error && (error.code === '42501' || error.message?.includes('row-level security'))) {
        const retry = await deps
          .getDirectClient(c.env)
          .from('monastery_events')
          .update(updates)
          .eq('id', id)
          .select(ADMIN_EVENT_COLUMNS);
        data = retry.data;
        error = retry.error;
      }

      if (error) {
        const mapped = resolveDatabaseErrorResponse(error);
        return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
      }
      if (!data || data.length === 0) {
        return c.json({ detail: 'Event not found', code: 'NOT_FOUND' }, 404);
      }

      c.header(ACCESS_SCOPE_HEADER, ACCESS_SCOPE_PRIVILEGED);
      c.header('Cache-Control', 'private, no-store');
      return c.json(sanitizeAdminEvent(data[0]));
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
    }
  });

  eventsRoutes.delete('/:id', deps.requireAuth, deps.requireAdmin, async (c) => {
    try {
      const id = c.req.param('id');
      const supabaseAdmin = deps.getAdminClient(c.env);
      let { error } = await supabaseAdmin.from('monastery_events').delete().eq('id', id);

      if (error && (error.code === '42501' || error.message?.includes('row-level security'))) {
        const retry = await deps.getDirectClient(c.env).from('monastery_events').delete().eq('id', id);
        error = retry.error;
      }

      if (error) {
        const mapped = resolveDatabaseErrorResponse(error);
        return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
      }
      return c.json({ success: true });
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
    }
  });

  return eventsRoutes;
}

export default createWorkerEventsRoutes();
