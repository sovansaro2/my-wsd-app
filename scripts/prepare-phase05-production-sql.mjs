// Generate review artifacts only. This script has no database client.
import { readFileSync } from 'node:fs';

const file = (name) => readFileSync(new URL('../db_seeds/dev_repairs/phase05a/' + name, import.meta.url), 'utf8');
const devGuard = "current_setting('wsd.approved_dev_ref',true) is distinct from 'nsneeisugsqdymbadkeh'";
const releaseGuard = "current_setting('wsd.approved_production_ref',true) is distinct from 'vstwhhuqgeimssqxfmij'";
const build = (source) => {
  if (source.split(devGuard).length !== 2) throw Error('Unexpected DEV guard, review the source SQL');
  return source.replace(/^--[^\n]*\n/, '-- REVIEW ONLY. Independently verify Production hostname and authorized recovery point.\n')
    .replace(devGuard, releaseGuard)
    .replace('DEV approval required', 'Production approval required');
};
const verify = file('02_verify.sql').match(/^do \$verify\$[\s\S]+?^\$verify\$;$/m)?.[0];
if (!verify) throw Error('Fresh verification block missing');
const ddl = build(file('01_prepare.sql'));
const ddlEnd = /\bcommit;\s*$/i;
if (!ddlEnd.test(ddl)) throw Error('Migration transaction end missing');

if (process.argv[2] === 'migrate' && process.argv.length === 3) {
  process.stdout.write(ddl.replace(ddlEnd, verify + '\ncommit;\n'));
} else if (process.argv[2] === 'disable' && process.argv.length === 3) {
  process.stdout.write(build(file('03_disable.sql')));
} else {
  throw Error('Choose migrate or disable to generate a review file');
}
