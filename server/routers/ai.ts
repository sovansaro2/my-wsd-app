import { Router } from 'express';
import { requireAuth, requireAdmin } from '../auth/dependencies';
import {
  checkAiDraftRateLimit,
  draftInvitationWithGemini,
  type InvitationDraftRequest,
} from '../../shared/invitationAi';

const router = Router();

router.post('/draft-invitation', requireAuth, requireAdmin, async (req, res) => {
  try {
    const userId = String((req as any).user?.id || 'admin');
    const rate = checkAiDraftRateLimit(userId);
    if (!rate.allowed) {
      if (rate.retryAfterSec) {
        res.setHeader('Retry-After', String(rate.retryAfterSec));
      }
      return res.status(429).json({
        code: 'AI_RATE_LIMITED',
        detail: 'អ្នកបានស្នើសុំ AI ច្រើនដងពេកក្នុងពេលខ្លី។ សូមរង់ចាំបន្តិច។',
      });
    }

    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey) {
      return res.status(503).json({
        code: 'AI_NOT_CONFIGURED',
        detail: 'GEMINI_API_KEY is not configured on the server.',
      });
    }

    const body = (req.body || {}) as InvitationDraftRequest;
    const result = await draftInvitationWithGemini(apiKey, body, process.env.GEMINI_MODEL);
    if (!result.ok && 'status' in result) {
      return res.status(result.status).json({
        code: result.code,
        detail: result.detail,
      });
    }

    res.setHeader('Cache-Control', 'no-store');
    return res.json(result);
  } catch (err: any) {
    console.error('[AI Draft Invitation Error]', err?.message || err);
    return res.status(500).json({
      code: 'AI_INTERNAL_ERROR',
      detail: 'មិនអាចព្រាងលិខិតដោយ AI បានទេនៅពេលនេះ។',
    });
  }
});

export default router;
