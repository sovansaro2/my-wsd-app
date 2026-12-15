import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
const banned =
  /wsd_(?:begin_pin_attempt|check_session_security|set_user_pin)|BALANCE_PIN_PEPPER|pbkdf2_hmac_sha256_v1|sb_secret_[a-zA-Z0-9_-]{20,}|-----BEGIN (?:RSA |EC )?PRIVATE KEY|eyJ[\w-]+\.eyJ[\w-]+\.[\w-]{16,}/;
const scan = (root) => {
  const hashes = new Map();
  for (const name of fs.readdirSync(root, { recursive: true })) {
    const file = path.join(root, name);
    if (!fs.statSync(file).isFile()) continue;
    assert(!/server\.cjs|\.map$|\.env$/.test(name), 'Unexpected server artifact');
    const bytes = fs.readFileSync(file);
    if (/\.(js|html|json|css|webmanifest|svg)$/.test(name))
      assert(!banned.test(bytes.toString()), 'Unexpected sensitive marker in ' + name);
    hashes.set(name, createHash('sha256').update(bytes).digest('hex'));
  }
  assert(hashes.has('sw.js') && hashes.has('index.html'));
  console.log(root, hashes.size, 'files passed asset checks');
  return hashes;
};
const web = scan('dist');
if (process.argv.includes('--ios')) {
  const ios = scan('ios/App/App/public');
  for (const [name, digest] of web) assert.equal(ios.get(name), digest, name);
  console.log('All web assets match iOS');
}
