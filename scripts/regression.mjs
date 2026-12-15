import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
let total = 0;
for (const file of readdirSync('scripts')
  .filter((f) => /^test-.*\.ts$/.test(f))
  .sort()) {
  const r = spawnSync(
    process.execPath,
    ['--import', './scripts/mock-only.mjs', '--import', 'tsx', 'scripts/' + file],
    {
      encoding: 'utf8',
      timeout: 90000,
      env: {
        PATH: process.env.PATH,
        NODE_ENV: 'test',
        DOTENV_CONFIG_PATH: '/dev/null',
        WSD_APP_ENV: 'dev',
        VITE_APP_ENV: 'dev',
        WSD_EXPECTED_SUPABASE_REF: 'nsneeisugsqdymbadkeh',
      },
    },
  );
  const n = r.stdout.match(/(?:all |summary: |validation: )(\d+)/i)?.[1];
  if (r.status !== 0 || !n) {
    console.error(
      file,
      'failed',
      r.status,
      r.signal,
      r.stderr
        .split('\n')
        .filter((l) => /FAIL|Error|scripts\/test-/.test(l))
        .map((l) => l.match(/FAIL[^:]{0,12}|\w*Error|scripts\/test-[\w.-]+:\d+/)?.[0])
        .slice(0, 12),
    );
    process.exitCode = 1;
  } else {
    console.log(file, n, 'passed');
    total += Number(n);
  }
}
console.log('Verified cases', total);
