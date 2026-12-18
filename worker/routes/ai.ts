import { Hono } from 'hono';
import type { HonoBindings } from '../types';
import { requireAuth, requireAdmin } from '../middleware/auth';
import {
  checkAiDraftRateLimit,
  draftInvitationWithGemini,
  type InvitationDraftRequest,
} from '../../shared/invitationAi';

const aiRoutes = new Hono<HonoBindings>();

aiRoutes.post('/draft-invitation', requireAuth, requireAdmin, async (c) => {
  try {
    const userId = String(c.get('user')?.id || 'admin');
    const rate = checkAiDraftRateLimit(userId);
    if (!rate.allowed) {
      if (rate.retryAfterSec) {
        c.header('Retry-After', String(rate.retryAfterSec));
      }
      return c.json(
        {
          code: 'AI_RATE_LIMITED',
          detail: 'អ្នកបានស្នើសុំ AI ច្រើនដងពេកក្នុងពេលខ្លី។ សូមរង់ចាំបន្តិច។',
        },
        429
      );
    }

    const apiKey = (c.env.GEMINI_API_KEY || '').trim();
    if (!apiKey) {
      return c.json(
        {
          code: 'AI_NOT_CONFIGURED',
          detail: 'GEMINI_API_KEY is not configured on the server.',
        },
        503
      );
    }

    let body: InvitationDraftRequest;
    try {
      body = (await c.req.json()) as InvitationDraftRequest;
    } catch {
      return c.json({ code: 'INVALID_JSON', detail: 'Invalid JSON request body.' }, 400);
    }

    const result = await draftInvitationWithGemini(apiKey, body, c.env.GEMINI_MODEL);
    if (!result.ok && 'status' in result) {
      return c.json({ code: result.code, detail: result.detail }, result.status as any);
    }

    c.header('Cache-Control', 'no-store');
    return c.json(result, 200);
  } catch (err: any) {
    console.error('[Worker AI Draft Invitation Error]', err?.message || err);
    return c.json(
      {
        code: 'AI_INTERNAL_ERROR',
        detail: 'មិនអាចព្រាងលិខិតដោយ AI បានទេនៅពេលនេះ។',
      },
      500
    );
  }
});

export default aiRoutes;
