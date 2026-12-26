import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const routePath = path.join(process.cwd(), 'app', 'api', 'voice', 'transcribe', 'route.ts');
const source = fs.readFileSync(routePath, 'utf8');

const match = source.match(/const\s+SARVAM_KEYTERMS\s*=\s*\[([\s\S]*?)\];/);
assert.ok(match, 'Could not find SARVAM_KEYTERMS array in app/api/voice/transcribe/route.ts');

const rawBody = match[1];
const terms = Array.from(rawBody.matchAll(/'([^']+)'/g)).map((m) => m[1]);

console.log(`SARVAM_KEYTERMS count: ${terms.length}`);
assert.ok(terms.length > 0, 'SARVAM_KEYTERMS must not be empty');
assert.ok(
  terms.length <= 50,
  `SARVAM_KEYTERMS has ${terms.length} entries; Sarvam allows at most 50`
);

const tooLong = terms.filter((t) => t.length > 64);
assert.equal(
  tooLong.length,
  0,
  `SARVAM_KEYTERMS contains entries longer than 64 characters: ${JSON.stringify(tooLong)}`
);

const maxLen = Math.max(...terms.map((t) => t.length));
console.log(`Max keyterm length: ${maxLen} (limit: 64)`);
console.log('PASS: SARVAM_KEYTERMS satisfies both Sarvam limits (<= 50 entries, each <= 64 chars)');
