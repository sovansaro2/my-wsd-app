import { Router, type RequestHandler } from 'express';
import { supabaseAdmin } from '../database';
import {
  requireAuth as defaultRequireAuth,
  requireAdmin as defaultRequireAdmin,
} from '../auth/dependencies';
import {
  resolveDatabaseErrorResponse,
  sanitizePublicNotification,
} from '../../shared/dataPrivacy';

const NOTIFICATION_PUBLIC_COLUMNS = 'id, title, message, type, target_tab, created_at';

let cachedNotifications: any[] = [];
let lastFetchedTime = 0;
const CACHE_TTL_MS = 15000;

export const invalidateNotificationsCache = () => {
  lastFetchedTime = 0;
  cachedNotifications = [];
};

export const appendCachedNotification = (notif: any) => {
  cachedNotifications = [sanitizePublicNotification(notif), ...cachedNotifications.slice(0, 19)];
  lastFetchedTime = Date.now();
};

export interface NotificationsRouterDeps {
  getAdminClient: () => any;
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
  useInMemoryCache?: boolean;
}

function defaultDeps(): NotificationsRouterDeps {
  return {
    getAdminClient: () => supabaseAdmin,
    requireAuth: defaultRequireAuth,
    requireAdmin: defaultRequireAdmin,
    useInMemoryCache: true,
  };
}

export function createNotificationsRouter(
  overrides: Partial<NotificationsRouterDeps> = {}
): Router {
  const deps: NotificationsRouterDeps = { ...defaultDeps(), ...overrides };
  const router = Router();

  router.get('/', async (_req, res) => {
    const now = Date.now();
    if (deps.useInMemoryCache && now - lastFetchedTime < CACHE_TTL_MS && cachedNotifications.length > 0) {
      return res.json(cachedNotifications);
    }

    try {
      const fetchPromise = deps
        .getAdminClient()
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
        return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
      }

      const sanitized = (Array.isArray(notifications) ? notifications : []).map(
        (row: Record<string, any>) => sanitizePublicNotification(row)
      );

      if (deps.useInMemoryCache) {
        cachedNotifications = sanitized;
        lastFetchedTime = Date.now();
      }

      return res.json(sanitized);
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
    }
  });

  router.delete('/', deps.requireAuth, deps.requireAdmin, async (_req, res) => {
    try {
      const { error } = await deps
        .getAdminClient()
        .from('app_notifications')
        .delete()
        .neq('id', '00000000-0000-0000-0000-000000000000');

      if (error) {
        const mapped = resolveDatabaseErrorResponse(error);
        return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
      }

      cachedNotifications = [];
      lastFetchedTime = 0;

      return res.json({ success: true, message: 'Notifications cleared' });
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
    }
  });

  return router;
}

export default createNotificationsRouter();
