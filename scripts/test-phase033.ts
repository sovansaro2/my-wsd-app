import assert from 'node:assert/strict';
import { createSupabaseSecurityRpcAdapter } from '../shared/securityRpc';
import { createTimedSupabaseFetch } from '../shared/timedFetch';
import { parseOAuthCallbackParams, parseRootOAuthFallbackError } from '../shared/googleOAuth';
import { evaluateServerPaymentSafety, evaluateFrontendPaymentSafety } from '../shared/paymentSafety';
import { getServerSupabaseDiagnostics } from '../server/config';
import { getWorkerSupabaseDiagnostics } from '../worker/lib/supabase';
import type { WorkerEnv } from '../worker/types';
import worker from '../worker/index';
import { resolveFrontendApiConfig } from '../src/lib/envIsolation';
import { createSessionCoordinator } from '../shared/sessionCoordinator';

let passed = 0;
for (const runtime of ['express', 'worker'] as const) {
  for (const pin of [undefined, null, 'false', 0, true, false]) {
    const rpc = createSupabaseSecurityRpcAdapter(
      {
        rpc: async () => ({
          data: [{ out_is_session_revoked: false, ...(pin === undefined ? {} : { out_has_pin: pin }) }],
          error: null,
        }),
        auth: { admin: { signOut: async () => ({ error: null }) } },
      },
      runtime,
    );
    const result = await rpc.checkSessionSecurity({ userId: 'mock', sessionId: 'mock-session' });
    if (typeof pin === 'boolean') assert.equal(result.state?.has_pin, pin);
    else {
      assert(result.error);
      assert.equal(result.state, null);
    }
    passed++;
  }
}
const forever = async (): Promise<Response> => new Promise(() => {});
await assert.rejects(createTimedSupabaseFetch(30, forever)('https://mock.invalid'), {
  name: 'AbortError',
});
passed++;
const delayed = await createTimedSupabaseFetch(
  30,
  async () => new Response(new ReadableStream()),
)('https://mock.invalid');
await assert.rejects(delayed.text(), { name: 'AbortError' });
passed++;
const abort = new AbortController();
const read = createTimedSupabaseFetch(500, forever)('https://mock.invalid', { signal: abort.signal });
abort.abort();
await assert.rejects(read, { name: 'AbortError' });
passed++;
const ok = await createTimedSupabaseFetch(500, async () => Response.json({ ok: true }))(
  'https://mock.invalid',
);
assert.deepEqual(await ok.json(), { ok: true });
passed++;
assert.equal(getServerSupabaseDiagnostics({ NODE_ENV: 'production' }).environment, 'dev');
assert.equal(getWorkerSupabaseDiagnostics({} as WorkerEnv).environment, 'dev');
assert.equal(resolveFrontendApiConfig({}, { isNative: false }).environment, 'dev');
passed++;
assert(!getServerSupabaseDiagnostics({ WSD_APP_ENV: 'dev', VITE_APP_ENV: 'production' }).ok);
assert(!resolveFrontendApiConfig({ VITE_APP_ENV: 'production', DEV: true }, { isNative: false }).ok);
passed++;
assert(!evaluateFrontendPaymentSafety({ MODE: 'production' }).paymentsEnabled);
assert(!evaluateServerPaymentSafety({ NODE_ENV: 'production' }).paymentsEnabled);
passed++;
const mixed = parseOAuthCallbackParams('?code=mock', '#type=magiclink&access_token=synthetic');
assert.equal(mixed.ok, false);
passed++;
const root = parseRootOAuthFallbackError('/', '?lang=km', '#type=magiclink&refresh_token=synthetic');
assert(root.detected);
assert.equal(root.cleanedUrl, '/?lang=km');
passed++;
const coordinator = createSessionCoordinator({
  getStorage: () => null,
  getApiBaseUrl: () => '',
  fetchFn: forever,
  isOnline: () => false,
  onClearLocalSensitiveState: async () => {},
});
const jwt = (id: string) =>
  Buffer.from(JSON.stringify({ alg: 'HS256' })).toString('base64url') +
  '.' +
  Buffer.from(JSON.stringify({ sub: 'mock', session_id: id })).toString('base64url') +
  '.mock';
assert.equal(
  coordinator.handleCrossTabStorageEvent({
    key: 'access_token',
    oldValue: jwt('a'),
    newValue: jwt('b'),
  }),
  'account_changed',
);
passed++;
const preflight = await worker.fetch(
  new Request('https://worker.test/api/auth/me', {
    method: 'OPTIONS',
    headers: { Origin: 'capacitor://localhost', 'Access-Control-Request-Method': 'GET' },
  }),
  {} as WorkerEnv,
  {} as any,
);
assert.match(preflight.headers.get('access-control-allow-headers') || '', /cache-control/i);
passed++;
console.log('Summary: ' + passed + ' passed');
