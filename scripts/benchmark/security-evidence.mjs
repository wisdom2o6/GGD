import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

const evidence = resolve(process.argv[2] ?? 'benchmarks/results/phase37c');
const secretKeys = ['DATABASE_URL', 'MIGRATION_DATABASE_URL', 'TEST_DATABASE_URL', 'JWT_SECRET', 'AUTH_TRUSTED_PROXY_KEY'];
const secrets = new Set();
for (const key of secretKeys) {
  const value = process.env[key];
  if (!value) continue;
  secrets.add(value);
  if (key.endsWith('DATABASE_URL')) {
    try {
      const password = new URL(value).password;
      secrets.add(password);
      secrets.add(decodeURIComponent(password));
    } catch { /* The health/configuration checks report malformed settings. */ }
  }
}
secrets.delete('');
const literals = [...secrets].filter(secret => secret.length >= 4);
const credentialPatterns = [
  /postgres(?:ql)?:\/\/[^/\s:]+:[^/\s@]+@/i,
  /(?:Bearer\s+)?eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/,
  /ggd_refresh=[\da-f-]{36}\.[A-Za-z0-9_-]{30,}/i,
];
const extensions = new Set(['.html', '.js', '.css', '.map', '.json', '.log', '.txt', '.csv', '.png']);

async function scan(directory, totals) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = join(directory, entry.name);
    if (entry.isDirectory()) await scan(file, totals);
    else if (entry.isFile() && extensions.has(extname(entry.name)) && entry.name !== 'secret-summary.json') {
      const bytes = await readFile(file);
      const value = bytes[0] === 0xff && bytes[1] === 0xfe ? bytes.toString('utf16le') : bytes.toString();
      totals.files++;
      if (literals.some(secret => value.includes(secret))) totals.literalMatches++;
      if (extname(entry.name) !== '.png' && credentialPatterns.some(pattern => pattern.test(value))) totals.patternMatches++;
    }
  }
  return totals;
}

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
}

const empty = () => ({ files: 0, literalMatches: 0, patternMatches: 0 });
const example = await readFile('.env.example', 'utf8');
const result = {
  distinctConfiguredValues: literals.length,
  exampleUsesPlaceholders: secretKeys.every(key => {
    const line = example.split(/\r?\n/).find(value => value.startsWith(key + '=') || value.startsWith('# ' + key + '='));
    return line?.includes('REPLACE_') && !literals.some(secret => line.includes(secret));
  }),
  localIgnored: git(['check-ignore', '.env.local']) === '.env.local',
  localUntracked: git(['ls-files', '--', '.env.local']) === '',
  frontend: await scan(resolve('dist'), empty()),
  evidence: await scan(evidence, empty()),
};
await mkdir(evidence, { recursive: true });
await writeFile(join(evidence, 'secret-summary.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result));
if (!result.exampleUsesPlaceholders || !result.localIgnored || !result.localUntracked ||
    result.frontend.literalMatches || result.frontend.patternMatches || result.evidence.literalMatches ||
    result.evidence.patternMatches) process.exitCode = 1;
