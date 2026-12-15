import { Hono, type MiddlewareHandler } from 'hono';
import type { HonoBindings, WorkerEnv } from '../types';
import { getSupabaseAdmin } from '../lib/supabase';
import {
  requireAdmin as defaultRequireAdmin,
  requireAuth as defaultRequireAuth,
} from '../middleware/auth';
import {
  resolveDatabaseErrorResponse,
  sanitizePublicNotification,
} from '../../shared/dataPrivacy';

const NOTIFICATION_PUBLIC_COLUMNS = 'id, title, message, type, target_tab, created_at';

let cachedNotifications: any[] = [];
let lastFetchedTime = 0;
const CACHE_TTL_MS = 15000;

export interface WorkerNotificationsRouteDeps {
  getAdminClient: (env: WorkerEnv) => any;
  requireAuth: MiddlewareHandler<HonoBindings>;
  requireAdmin: MiddlewareHandler<HonoBindings>;
  useInMemoryCache?: boolean;
}

function defaultWorkerDeps(): WorkerNotificationsRouteDeps {
  return {
    getAdminClient: (env) => getSupabaseAdmin(env),
    requireAuth: defaultRequireAuth,
    requireAdmin: defaultRequireAdmin,
    useInMemoryCache: true,
  };
}

export function createWorkerNotificationsRoutes(
  overrides: Partial<WorkerNotificationsRouteDeps> = {}
): Hono<HonoBindings> {
  const deps: WorkerNotificationsRouteDeps = { ...defaultWorkerDeps(), ...overrides };
  const notificationsRoutes = new Hono<HonoBindings>();

  notificationsRoutes.get('/', async (c) => {
    const now = Date.now();
    if (deps.useInMemoryCache && now - lastFetchedTime < CACHE_TTL_MS && cachedNotifications.length > 0) {
      return c.json(cachedNotifications);
    }

    try {
      const supabaseAdmin = deps.getAdminClient(c.env);
      const fetchPromise = supabaseAdmin
        .from('app_notifications')
        .select(NOTIFICATION_PUBLIC_COLUMNS)
        .order('created_at', { ascending: false })
        .limit(20);

      const timeoutPromise = new Promise<{ data: any; error: any }>((resolve) =>
        setTimeout(() => resolve({ data: null, error: { message: 'Database timeout' } }), 4000)
      );

      const { data: notifications, error } = await Promise.race([fetchPromise, timeoutPromise]);

      if (error) {
        const mapped = resolveDatabaseErrorResponse(error);
        return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
      }

      const sanitized = (Array.isArray(notifications) ? notifications : []).map(
        (row: Record<string, any>) => sanitizePublicNotification(row)
      );

      if (deps.useInMemoryCache) {
        cachedNotifications = sanitized;
        lastFetchedTime = Date.now();
      }

      return c.json(sanitized);
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
    }
  });

  notificationsRoutes.delete('/', deps.requireAuth, deps.requireAdmin, async (c) => {
    try {
      const supabaseAdmin = deps.getAdminClient(c.env);
      const { error } = await supabaseAdmin
        .from('app_notifications')
        .delete()
        .neq('id', '00000000-0000-0000-0000-000000000000');

      if (error) {
        const mapped = resolveDatabaseErrorResponse(error);
        return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
      }

      cachedNotifications = [];
      lastFetchedTime = 0;

      return c.json({ success: true, message: 'Notifications cleared' });
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
    }
  });

  return notificationsRoutes;
}

export default createWorkerNotificationsRoutes();
