/**
 * Fail-closed Cloudflare Worker `/api/donations` safety router.
 *
 * Ensures missing Worker donation routes can NEVER fall through to SPA HTML,
 * hardcoded production banking details, or an unsafe payment implementation.
 * - In DEV or unknown/invalid environments:
 *     - `GET /api/donations/config` returns sanitized inactive config (`DEV_PAYMENTS_DISABLED`).
 *     - All other donation endpoints return `403` with `code: "DEV_PAYMENTS_DISABLED"`
 *       BEFORE auth or database operations.
 * - In non-DEV environments where Worker donation handlers are not provisioned:
 *     - Fails closed (`is_active: false`, `503`) with zero hardcoded banking identifiers.
 */

import { Hono } from 'hono';
import type { HonoBindings } from '../types';
import { getWorkerSupabaseDiagnostics } from '../lib/supabase';
import {
  DEV_PAYMENTS_DISABLED_CODE,
  DEV_PAYMENTS_DISABLED_MESSAGE_KM,
  buildPaymentsDisabledErrorPayload,
  evaluateServerPaymentSafety,
  getSanitizedInactivePaymentConfig,
} from '../../shared/paymentSafety';
import type { SupabaseEnvSource } from '../../shared/supabaseIsolation';

const donationsRoutes = new Hono<HonoBindings>();

function getWorkerPaymentSafety(env: HonoBindings['Bindings']) {
  const diag = getWorkerSupabaseDiagnostics(env);
  return evaluateServerPaymentSafety(env as unknown as SupabaseEnvSource, {
    isolationOk: diag.ok,
    resolvedProjectRef: diag.supabaseProjectRef,
  });
}

donationsRoutes.get('/config', (c) => {
  c.header('Cache-Control', 'no-store, no-cache, must-revalidate');
  const safety = getWorkerPaymentSafety(c.env);

  if (!safety.paymentsEnabled) {
    return c.json(getSanitizedInactivePaymentConfig(DEV_PAYMENTS_DISABLED_CODE), 200);
  }

  // Worker runtime does not execute live payment config queries; fail closed safely.
  return c.json(getSanitizedInactivePaymentConfig('PAYMENTS_UNAVAILABLE_ON_WORKER'), 200);
});

donationsRoutes.all('/', (c) => {
  c.header('Cache-Control', 'no-store');
  const safety = getWorkerPaymentSafety(c.env);

  if (!safety.paymentsEnabled) {
    return c.json(buildPaymentsDisabledErrorPayload(), 403);
  }

  return c.json(
    {
      code: 'PAYMENTS_UNAVAILABLE_ON_WORKER',
      detail: DEV_PAYMENTS_DISABLED_MESSAGE_KM,
      message: DEV_PAYMENTS_DISABLED_MESSAGE_KM,
      payments_enabled: false,
    },
    503
  );
});

donationsRoutes.all('/*', (c) => {
  c.header('Cache-Control', 'no-store');
  const safety = getWorkerPaymentSafety(c.env);

  if (!safety.paymentsEnabled) {
    return c.json(buildPaymentsDisabledErrorPayload(), 403);
  }

  return c.json(
    {
      code: 'PAYMENTS_UNAVAILABLE_ON_WORKER',
      detail: DEV_PAYMENTS_DISABLED_MESSAGE_KM,
      message: DEV_PAYMENTS_DISABLED_MESSAGE_KM,
      payments_enabled: false,
    },
    503
  );
});

export default donationsRoutes;
