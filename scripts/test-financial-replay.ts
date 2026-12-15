import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { createFinancialRouter } from '../server/routers/financial';
import { createWorkerFinancialRoutes } from '../worker/routes/financial';

async function main() {
  let passed = 0;
  for (const platform of ['express', 'worker']) {
    let row: any,
      notifications = 0;
    const fake = {
      from(table: string) {
        return {
          insert([data]: any[]) {
            if (table === 'app_notifications') {
              notifications++;
              return;
            }
            assert.equal(table, 'financial_records');
            return {
              select() {
                if (row && row.id === data.id) return { error: { code: '23505' } };
                row = data;
                return { data: [row] };
              },
            };
          },
          select() {
            return {
              eq(field: string, id: string) {
                assert.equal(field, 'id');
                return { maybeSingle: () => ({ data: row.id === id ? row : null }) };
              },
            };
          },
        };
      },
    };
    const getAdminClient = () => fake;
    const app = express();
    app.use(
      express.json(),
      createFinancialRouter({
        getAdminClient,
        requireAuth: (_req, _res, next) => next(),
        requireAdmin: (_req, _res, next) => next(),
      }),
    );
    const worker = createWorkerFinancialRoutes({
      getAdminClient,
      requireAuth: async (_c, next) => next(),
      requireAdmin: async (_c, next) => next(),
    });
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert(address && typeof address === 'object');
    const id = crypto.randomUUID();
    const send = (changes = {}) => {
      const init = {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_mutation_id: id,
          type: 'income',
          description: 'synthetic',
          amount: 100,
          notify_public: true,
          ...changes,
        }),
      };
      return platform === 'express'
        ? fetch('http://127.0.0.1:' + address.port + '/financial-records', init)
        : worker.request('/financial-records', init);
    };
    try {
      assert.equal((await send({ client_mutation_id: 'invalid' })).status, 400);
      assert.equal(row, undefined);
      passed++;
      assert.equal((await (await send()).json()).id, id);
      const replay = await send();
      assert.equal((await replay.json()).id, id);
      assert.match(replay.headers.get('cache-control') || '', /no-store/);
      assert.equal(notifications, 1);
      passed++;
      assert.equal((await send({ amount: 101 })).status, 409);
      assert.equal(row.amount, 100);
      assert.equal(notifications, 1);
      passed++;
    } finally {
      server.close();
    }
  }
  console.log('Summary: ' + passed + ' passed');
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
