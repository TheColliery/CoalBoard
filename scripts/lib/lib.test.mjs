// Zero-dep unit tests for the CoalBoard core libs (scripts-quality §2): the AND-gate
// detection, the rigor preset, the secret scrubber, and the config validators.
// Run: node --test lib.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectStatic, detectFileWrite, isExcluded, hasNonLatin } from './trigger.mjs';
import { rigorPreset, applyRigor } from './rigor.mjs';
import { scrub, hasSecret } from './secrets.mjs';
import { CONFIG_SCHEMA, validateValue, validateConfig } from './config-schema.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

test('trigger.detectStatic — hits a critical signal, ignores benign', () => {
  assert.equal(detectStatic('fix the auth crypto timing bug').hit, true);
  assert.equal(detectStatic('list the readme files').hit, false);
  // reasons name the matched kinds
  const r = detectStatic('migrate the payment ledger');
  assert.equal(r.hit, true);
  assert.ok(r.reasons.length > 0 && r.reasons.every((x) => typeof x === 'string'), 'fires with string reasons');
});

// CWK-120 row 7 (CodeRabbit 4045387931): a prototype-chain key must not resolve as a preset,
// and must not silently drop the CB-4 applyConsent fail-safe when it does.
test('rigorPreset: an inherited Object.prototype key is NOT a preset -- falls back to standard', () => {
  assert.deepEqual(rigorPreset('constructor'), rigorPreset('standard'), 'constructor must resolve to standard, never Object itself');
  assert.deepEqual(rigorPreset('toString'), rigorPreset('standard'));
  assert.deepEqual(rigorPreset('hasOwnProperty'), rigorPreset('standard'));
});

test('applyRigor: coalboardMode auto + rigor:constructor still forces the CB-4 apply-gate ON', () => {
  const eff = applyRigor({ coalboardMode: 'auto', rigor: 'constructor' });
  assert.equal(eff.applyConsent, true, 'the fail-safe must see applyConsent as false-or-absent and force it true -- it must never stay undefined');
  assert.equal(eff.qaStrictness, 'standard', 'the whole preset bundle must land, not an empty {} from a spread function');
});

// CWK-120 row 8 (CodeRabbit 4045387938): the unquoted branch must not stop at an embedded quote.
test('secrets.scrub: an embedded quote inside an unquoted value is redacted too, not left as a suffix', () => {
  assert.equal(scrub("PASSWORD=abc'def"), 'PASSWORD=[REDACTED]', "the trailing 'def must not survive");
  assert.equal(scrub('PASSWORD=abc"def'), 'PASSWORD=[REDACTED]', 'a double quote too');
});

// CWK-120 row 9 (CodeRabbit 4045387970): an exact file path in excludePaths must exclude
// that file, not only a directory segment of the same name.
test('trigger.isExcluded: an exact FILE path in excludePaths excludes that file', () => {
  assert.equal(isExcluded('src/auth/jwt.ts', ['src/auth/jwt.ts']), true, 'exact file match must exclude');
  assert.equal(isExcluded('src/auth/other.ts', ['src/auth/jwt.ts']), false, 'a sibling file must still fire');
  assert.equal(isExcluded('src/auth/jwt.ts', ['node_modules']), false, 'directory exclusion is unchanged');
});

test('trigger.detectFileWrite — needs BOTH a critical path and a critical import', () => {
  assert.equal(detectFileWrite('src/auth/jwt.ts', 'import jsonwebtoken from "x"').hit, true);
  assert.equal(detectFileWrite('src/auth/jwt.ts', 'const x = 1').hit, false, 'path alone is not enough');
  assert.equal(detectFileWrite('src/util/x.ts', 'import crypto from "x"').hit, false, 'import alone is not enough');
  assert.equal(detectFileWrite('node_modules/auth/x.js', 'import crypto').hit, false, 'excluded dir never fires');
});

test('trigger.isExcluded — vendored/build dirs are excluded', () => {
  assert.equal(isExcluded('node_modules/foo/bar.js'), true);
  assert.equal(isExcluded('src/auth/jwt.ts'), false);
});

test('trigger — config-robustness: additive keywords, empty-array guards, timing-attack space', () => {
  // criticalKeywords is ADDITIVE: a custom keyword fires AND the built-in seed still fires
  assert.equal(detectStatic('process the surgical approval', { criticalKeywords: ['surgical'] }).hit, true, 'custom keyword fires');
  assert.equal(detectStatic('fix the auth bug', { criticalKeywords: ['surgical'] }).hit, true, 'default seed still fires alongside a custom list');
  assert.equal(detectStatic('list the readme files', { criticalKeywords: ['surgical'] }).hit, false, 'benign stays benign');
  // criticalPaths/criticalImports are ADDITIVE too (Board-2 fix — was REPLACE, so a
  // custom list silently DROPPED the built-in auth/payment/crypto seed): a custom entry
  // fires AND the built-in seed still fires.
  assert.equal(detectStatic('edit the billing module', { criticalPaths: ['billing'] }).hit, true, 'custom criticalPath fires');
  assert.equal(detectStatic('touch the auth handler', { criticalPaths: ['billing'] }).hit, true, 'built-in path seed still fires alongside a custom list (union, not replace)');
  assert.equal(detectFileWrite('src/auth/jwt.ts', 'import jsonwebtoken from "x"', { criticalImports: ['stripe'] }).hit, true, 'built-in import seed still fires alongside a custom criticalImports (union, not replace)');
  // excludePaths: [] must NOT disable exclusions (empty -> fall back to defaults)
  assert.equal(detectFileWrite('node_modules/auth/x.js', 'import crypto', { excludePaths: [] }).hit, false, 'empty excludePaths -> defaults, node_modules still excluded');
  // criticalPaths: [''] must NOT disable the gate (empty -> fall back to defaults)
  assert.equal(detectFileWrite('src/auth/jwt.ts', 'import jsonwebtoken from "x"', { criticalPaths: [''] }).hit, true, "empty-string criticalPaths -> defaults, gate still fires");
  // "timing attack" (space form — natural language) now fires
  assert.equal(detectStatic('prevent a timing attack on the login').hit, true, 'space form of timing attack');
});

test('trigger.hasNonLatin — non-Latin LETTERS only (CB-7)', () => {
  assert.equal(hasNonLatin('แก้บั๊กการเข้ารหัส'), true, 'Thai letters');
  assert.equal(hasNonLatin('修复加密漏洞'), true, 'CJK letters');
  assert.equal(hasNonLatin('исправить ошибку'), true, 'Cyrillic letters');
  assert.equal(hasNonLatin('fix the auth crypto bug'), false, 'plain Latin prose');
  assert.equal(hasNonLatin('fix the bug\nin login flow'), false, 'a newline (C0 control) is NOT a letter');
  assert.equal(hasNonLatin('fix the bug ' + String.fromCodePoint(0x1F600)), false, 'an emoji is a SYMBOL, not a letter');
  assert.equal(hasNonLatin('cost is 100% done!'), false, 'digits + punctuation are not letters');
  assert.equal(hasNonLatin(''), false, 'empty string');
  assert.equal(hasNonLatin(null), false, 'null is safe');
});

test('trigger.detectStatic — scriptSignal (opt-in) catches a pure-non-Latin critical prompt (CB-7)', () => {
  // The CB-7 gap: a pure-Thai critical prompt matches NO English seed -> zero reasons.
  assert.equal(detectStatic('แก้บั๊กการเข้ารหัสในระบบยืนยันตัวตน').hit, false, 'without the signal: a pure-Thai prompt produces zero reasons');
  // opts.scriptSignal (the PROMPT path) makes the script presence itself a Layer-1 reason
  const r = detectStatic('แก้บั๊กการเข้ารหัสในระบบยืนยันตัวตน', {}, { scriptSignal: true });
  assert.equal(r.hit, true, 'with the signal: a non-Latin prompt fires');
  assert.ok(r.reasons.some((x) => /non-Latin/.test(x)), 'and names the non-Latin signal');
  // off by default for file scans -> non-Latin file content does NOT false-fire
  assert.equal(detectStatic('// 注释\nconst x = 1', {}, {}).hit, false, 'file content with non-Latin comments does not fire (signal off by default)');
  // plain English never gets a script reason even with the signal on (no over-fire)
  assert.equal(detectStatic('list the readme files', {}, { scriptSignal: true }).hit, false, 'plain English benign stays benign with the signal on');
});

test('rigor — presets + explicit override + unknown falls to standard', () => {
  assert.equal(rigorPreset('nasa').observerOnMaxStakes, true);
  assert.equal(rigorPreset('relaxed').active, false);
  assert.equal(rigorPreset('bogus').qaStrictness, rigorPreset('standard').qaStrictness, 'unknown -> standard');
  // an explicit key overrides the preset
  assert.equal(applyRigor({ rigor: 'nasa', applyConsent: false }).applyConsent, false);
  assert.equal(applyRigor({ rigor: 'nasa' }).applyConsent, true);
});

test('config — validateConfig REJECTS gateless auto-apply, allows each key alone + safe combos (CB-4)', () => {
  // the dangerous PAIR: auto-convene AND no apply-gate = both human gates removed
  assert.ok(validateConfig({ coalboardMode: 'auto', applyConsent: false }), 'auto + applyConsent:false is rejected');
  assert.match(validateConfig({ coalboardMode: 'auto', applyConsent: false }), /gateless auto-apply/);
  assert.ok(validateConfig({ coalboardMode: 'AUTO', applyConsent: false }), 'enum is case-insensitive (AUTO)');
  // each key ALONE is fine (validateValue passes them individually; only the PAIR is dangerous)
  assert.equal(validateConfig({ coalboardMode: 'auto' }), null, 'auto alone (applyConsent defaults true) is fine');
  assert.equal(validateConfig({ applyConsent: false }), null, 'applyConsent:false alone (mode defaults ask) is fine');
  // safe combos
  assert.equal(validateConfig({ coalboardMode: 'auto', applyConsent: true }), null, 'auto + apply-gate ON is fine');
  assert.equal(validateConfig({ coalboardMode: 'ask', applyConsent: false }), null, 'ask + applyConsent:false (still one gate) is fine');
  assert.equal(validateConfig({ coalboardMode: 'off', applyConsent: false }), null, 'off never convenes, so no gateless apply');
  assert.equal(validateConfig({}), null, 'empty config is fine');
  assert.equal(validateConfig(null), null, 'null is safe');
});

test('rigor — applyRigor FAIL-SAFE: auto + inherited/explicit applyConsent:false is forced back ON (CB-4)', () => {
  // rigor:relaxed inherits applyConsent:false — under coalboardMode:auto that would be gateless; force ON
  assert.equal(applyRigor({ coalboardMode: 'auto', rigor: 'relaxed' }).applyConsent, true, 'relaxed-inherited applyConsent:false is forced ON under auto');
  // explicit applyConsent:false under auto -> forced ON
  assert.equal(applyRigor({ coalboardMode: 'auto', applyConsent: false }).applyConsent, true, 'explicit false is forced ON under auto');
  assert.equal(applyRigor({ coalboardMode: 'AUTO', applyConsent: false }).applyConsent, true, 'case-insensitive');
  // NOT auto -> the value is left as configured (relaxed under ask keeps its single gate semantics)
  assert.equal(applyRigor({ coalboardMode: 'ask', applyConsent: false }).applyConsent, false, 'under ask, applyConsent:false is honored (one gate remains)');
  assert.equal(applyRigor({ rigor: 'relaxed' }).applyConsent, false, 'no mode (defaults ask) -> relaxed keeps applyConsent:false');
});

test('rigor — sharpness levers are tiered by preset, explicit key overrides', () => {
  // standard = cheap default: no extra workers/compute
  assert.equal(rigorPreset('standard').adversaryLens, false);
  assert.equal(rigorPreset('standard').tier2Verify, false);
  // high turns on the adversary lens, ground-truth verify, and the contested round
  assert.equal(rigorPreset('high').adversaryLens, true);
  assert.equal(rigorPreset('high').tier2Verify, true);
  assert.equal(rigorPreset('high').contestedRound, true);
  assert.equal(rigorPreset('high').diversifyModels, false, 'generation-spread is nasa-only');
  // nasa = everything, including model-generation diversity
  assert.equal(rigorPreset('nasa').diversifyModels, true);
  assert.equal(rigorPreset('nasa').adversaryLens, true);
  // explicit keys win both ways
  assert.equal(applyRigor({ rigor: 'standard', adversaryLens: true }).adversaryLens, true, 'force a lever ON at standard');
  assert.equal(applyRigor({ rigor: 'nasa', tier2Verify: false }).tier2Verify, false, 'force a lever OFF at nasa');
});

test('rigor — the shipped factory config does NOT neuter the preset (copy + rigor:nasa stays nasa) [audit #1]', () => {
  const factoryPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'platform-configs', '.coalboard.json');
  const raw = fs.readFileSync(factoryPath, 'utf8');
  // strip JSONC comments (strings preserved) — same approach as the conductor's parseConfig
  const factory = JSON.parse(raw.replace(/"(?:\\.|[^"\\])*"|\/\/.*|\/\*[\s\S]*?\*\//g, (m) => (m[0] === '"' ? m : '')));
  const eff = applyRigor({ ...factory, rigor: 'nasa' });
  assert.equal(eff.adversaryLens, true, 'factory + rigor:nasa still enables the adversary lens');
  assert.equal(eff.tier2Verify, true, 'factory + rigor:nasa still enables ground-truth verify');
  assert.equal(eff.observerOnMaxStakes, true, 'factory + rigor:nasa still observer-always');
  assert.equal(eff.diversifyModels, true, 'factory + rigor:nasa still diversifies models');
  assert.equal(eff.contestedRound, true, 'factory + rigor:nasa still runs the contested round');
  assert.equal(eff.qaStrictness, 'strict', 'factory + rigor:nasa still strict verify');
});

// Secret-shaped fixtures are ASSEMBLED at runtime: the key, the separator and the value are three separate literals, so the SOURCE
// carries no contiguous `key = value` for the house secret scan (scripts/secret-gate.mjs) to read as an assignment. The strings
// handed to scrub() are exactly the ones the tests always used.
const kv = (key, sep, value) => key + sep + value;

test('secrets.scrub — redacts keys, JWTs, Bearer (space + colon), key=value; leaves prose', () => {
  assert.match(scrub(kv('api_key', ': ', 'sk-abcdefghij0123456789xyz')), /\[REDACTED\]/);
  assert.match(scrub('Authorization: Bearer abcdefghijklmnop1234'), /\[REDACTED\]/);
  assert.match(scrub('password=hunter2secretvalue'), /password=\[REDACTED\]/);
  assert.equal(hasSecret('Bearer abcdefghijklmnop1234'), true);
  assert.equal(hasSecret('use the Bearer pattern from the readme'), false, 'no benign over-match');
  // gaps the pre-release review found:
  assert.match(scrub(kv('STRIPE_KEY', '=', 'sk_live_abcdefghij1234567890')), /\[REDACTED/, 'stripe sk_live_');
  assert.match(scrub('DATABASE_URL=postgres://dbuser:s3cretpass@db:5432/app'), /:\[REDACTED\]@/, 'URL userinfo password');
  assert.equal(hasSecret('AIzaSyA0123456789abcdefghijklmnopqrstuv0'), true, 'google AIza key');
});

test('secrets.scrub — board-audit gaps closed (compound env-var, quoted, token-keys, URL-@, JWT-pad, providers)', () => {
  // CRITICAL: compound underscore env-var names (the \b-boundary miss)
  assert.match(scrub(kv('AWS_SECRET_ACCESS_KEY', '=', 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY')), /AWS_SECRET_ACCESS_KEY=\[REDACTED\]/);
  assert.match(scrub('DB_PASSWORD=hunter2'), /DB_PASSWORD=\[REDACTED\]/);
  assert.match(scrub('API_SECRET=abc123def456'), /API_SECRET=\[REDACTED\]/);
  // HIGH: quoted multi-word value (fully redacted, no inner leak)
  assert.match(scrub('password="my secret password"'), /password=\[REDACTED\]/);
  assert.match(scrub("client_secret='multi word value'"), /client_secret=\[REDACTED\]/);
  assert.ok(!/my secret password/.test(scrub('password="my secret password"')), 'quoted value fully redacted');
  // HIGH: standalone token: / refresh_token: / oauth_token:
  assert.match(scrub(kv('token', ': ', 'ya29.a0AfH6SMBxxxxxxabcdef')), /token: \[REDACTED\]/);
  assert.match(scrub('refresh_token: 1//abcdefghijklmno'), /refresh_token: \[REDACTED\]/);
  assert.match(scrub('oauth_token: ya29.xxxxxxabcdef'), /oauth_token: \[REDACTED\]/);
  // HIGH: URL userinfo password containing a literal '@' (no partial leak)
  assert.match(scrub('postgres://u:pass@word@host/db'), /u:\[REDACTED\]@host/);
  assert.ok(!/pass@word/.test(scrub('postgres://u:pass@word@host/db')), 'no partial password leak');
  // HIGH (fable-nasa board): URL userinfo password containing a literal '/' — the earlier
  // `[^\s/]+` class stopped at the first '/' and leaked the '/'-containing password verbatim.
  assert.match(scrub('postgres://u:pa/ss@host/db'), /u:\[REDACTED\]@host/);
  assert.ok(!/pa\/ss/.test(scrub('postgres://u:pa/ss@host/db')), "no '/'-containing password leak");
  assert.ok(!/aB3\/xYz9Qw==/.test(scrub('postgresql://svc:aB3/xYz9Qw==@db.internal:5432/app')), 'base64/path-shaped DB password fully redacted');
  // control: a password with NO '/' still redacts (guards against an over-narrow fix)
  assert.match(scrub('postgres://u:passWORDnoSLASH@host/db'), /u:\[REDACTED\]@host/);
  // edge: userinfo '@' at end-of-string (degenerate, no host after) still redacts (the
  // host-char lookahead accepts end-of-string, so this isn't lost vs the earlier pattern)
  assert.match(scrub('postgres://u:pw@'), /u:\[REDACTED\]@/);
  // MED: JWT with base64 '=' padding
  assert.match(scrub('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0=.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV'), /\[REDACTED:jwt\]/);
  // MED: missing provider prefixes
  assert.match(scrub('hf_abcdefghijklmnopqrstuvwxyz12345678'), /\[REDACTED:hf-token\]/);
  assert.match(scrub('r8_abcdefghijklmnopqrstuvwxyz1234567890'), /\[REDACTED:replicate-token\]/);
  assert.match(scrub('GOCSPX-abcdefghijklmnopqrstuvwxyz12'), /\[REDACTED:google-oauth-secret\]/);
  // no over-redaction of plain prose (no separator+value)
  assert.equal(hasSecret('the access token rotates daily per policy'), false, 'prose untouched');
  // HIGH: Authorization: Bearer/Basic with a SHORT token (under the standalone 12-char floor) — no leak
  assert.ok(!/abc123/.test(scrub('Authorization: Bearer abc123')), 'short bearer token not leaked');
  assert.match(scrub('Authorization: Bearer abc123'), /Authorization: \[REDACTED\]/);
  assert.ok(!/YTpiYzpk/.test(scrub('Authorization: Basic YTpiYzpk')), 'short basic token not leaked');
});

test('secrets.scrub — JSON quoted-key + unquoted multi-word passphrase (audit #2)', () => {
  // JSON "key": "value" — the dominant diff/config format; the closing key-quote used to defeat the separator
  assert.match(scrub('"password": "Pr0d!Master2026"'), /"password": \[REDACTED\]/);
  assert.ok(!/Pr0d!Master2026/.test(scrub('"password": "Pr0d!Master2026"')), 'JSON value fully redacted');
  assert.equal(hasSecret('"password": "Pr0d!Master2026"'), true, 'hasSecret no longer asserts a JSON secret is clean');
  assert.match(scrub(kv('"apiKey"', ': ', '"live_abc123def456ghi789"')), /"apiKey": \[REDACTED\]/);
  // unquoted multi-word passphrase — used to leak after word 1
  assert.match(scrub('ADMIN_PASSWORD = correct horse battery staple'), /ADMIN_PASSWORD = \[REDACTED\]/);
  assert.ok(!/horse battery staple/.test(scrub('ADMIN_PASSWORD = correct horse battery staple')), 'whole passphrase redacted, no word-2+ leak');
  // regression: a keyword with NO separator stays untouched (the ["']? separator addition must not over-match)
  assert.equal(hasSecret('the password rotates per policy'), false, 'prose without a separator untouched');
});

test('secrets.scrub — no catastrophic backtracking (ReDoS guard: returns, does not hang)', () => {
  assert.equal(typeof scrub('A_'.repeat(20000) + '=value'), 'string');
  assert.equal(typeof scrub('-'.repeat(5) + 'BEGIN X PRIVATE KEY' + '-'.repeat(5) + 'A'.repeat(50000)), 'string');
  assert.equal(typeof scrub('SECRET'.repeat(5000) + '=x'), 'string');
});

test('secrets.scrub — v1.0.11 added formats (npm/gitlab/sendgrid/square/azure) + google over-length fully redacted', () => {
  // secret-shaped fixtures are ASSEMBLED at runtime (prefix split from body) so the SOURCE carries
  // no contiguous token literal — otherwise GitHub push-protection flags the fixture and blocks the push.
  assert.match(scrub('npm' + '_' + 'a'.repeat(36)), /\[REDACTED:npm-token\]/);
  assert.match(scrub('glpat' + '-' + 'a'.repeat(20)), /\[REDACTED:gitlab-token\]/);
  assert.match(scrub('SG' + '.' + 'a'.repeat(22) + '.' + 'b'.repeat(43)), /\[REDACTED:sendgrid-key\]/);
  assert.match(scrub('sq0atp' + '-' + 'a'.repeat(22)), /\[REDACTED:square-token\]/);
  const azure = 'AccountKey' + '=' + 'b'.repeat(24);
  assert.match(scrub(azure), /AccountKey=\[REDACTED\]/);
  assert.ok(!/bbbbbbbb/.test(scrub(azure)), 'azure account key value not leaked');
  // google-key {35,}: an over-length run is FULLY redacted, no leaked tail (was {35} -> leaked the tail)
  const over = scrub('AIza' + 'A'.repeat(50));
  assert.match(over, /\[REDACTED:google-key\]/);
  assert.ok(!/AAAAA/.test(over), 'over-length google key fully redacted, no tail leak');
});

test('secrets.scrub — M2: empty-value key does NOT eat the next line (DB_HOST survives)', () => {
  // "password=\nDB_HOST=localhost" — the separator must not cross the newline; DB_HOST is NOT a secret
  const result = scrub('password=\nDB_HOST=localhost');
  assert.ok(result.includes('DB_HOST=localhost'), 'DB_HOST line is preserved unchanged');
  assert.ok(!result.includes('password=\n[REDACTED]') || result.includes('DB_HOST=localhost'), 'empty-value redaction never consumes the following line');
  // a non-empty value on the same line is still redacted
  assert.match(scrub(kv('password', '=', 'hunter2') + '\nDB_HOST' + '=localhost'), /password=\[REDACTED\]/);
  assert.ok(scrub(kv('password', '=', 'hunter2') + '\nDB_HOST' + '=localhost').includes('DB_HOST=localhost'), 'DB_HOST survives when password has a value');
});

test('secrets.scrub — M3: over-length AWS key (21+ chars) IS redacted; normal 16-char AKIA still redacted', () => {
  // Normal 20-char AKIA (standard format)
  assert.match(scrub('AKIA' + 'A'.repeat(16)), /\[REDACTED:aws-key\]/, '16-char AKIA still redacted');
  // Over-length key (21+ chars) — {16} exact + \b would fail the boundary; {16,} catches it
  const overLength = 'AKIA' + 'IOSFODNN7EXAMPLEX9A';  // 19 chars -> total 23
  assert.match(scrub(overLength), /\[REDACTED:aws-key\]/, 'over-length AKIA key is redacted');
  assert.ok(!/IOSFODNN7EXAMPLEX9A/.test(scrub(overLength)), 'no tail leak from over-length AWS key');
  // The exact over-length example from the bug report
  assert.match(scrub('AKIAIOSFODNN7EXAMPLEX9'), /\[REDACTED:aws-key\]/, '21-char AKIA from bug report is redacted');
});

test('secrets.scrub — v1.0.12: over-length token run fully redacted ({N,}) + AccountKey casing preserved', () => {
  // {N,} not {N}+\b: an over-length token-shaped run is fully redacted, never leaked whole
  const glOver = scrub('glpat' + '-' + 'a'.repeat(40));
  assert.match(glOver, /\[REDACTED:gitlab-token\]/);
  assert.ok(!/aaaaa/.test(glOver), 'over-length gitlab token fully redacted (exact {N} would leak the whole run)');
  // AccountKey replacement preserves the original key casing (no re-case of a lowercase key)
  assert.match(scrub('accountkey' + '=' + 'b'.repeat(24)), /accountkey=\[REDACTED\]/);
});

test('config-schema — validateValue enforces each type/bound; bad input fails loud', () => {
  const byKey = (k) => CONFIG_SCHEMA.find((s) => s.key === k);
  assert.equal(validateValue(byKey('triggerConfidence'), 90), null);
  assert.ok(validateValue(byKey('triggerConfidence'), 200), 'out-of-range int fails');
  assert.ok(validateValue(byKey('triggerConfidence'), 1.5), 'non-integer fails');
  assert.equal(validateValue(byKey('coalboardMode'), 'ask'), null);
  assert.ok(validateValue(byKey('coalboardMode'), 'bogus'), 'bad enum fails');
  assert.equal(validateValue(byKey('criticalPaths'), ['auth', 'crypto']), null);
  assert.ok(validateValue(byKey('criticalPaths'), [1, 2]), 'non-string array fails');
  // lenses is a value-constrained strArr (audit E): only data/truth/feeling
  assert.equal(validateValue(byKey('lenses'), ['data', 'truth']), null);
  assert.ok(validateValue(byKey('lenses'), ['dat']), "a typo'd lens name fails");
  assert.ok(validateValue(byKey('lenses'), ['data', 'bogus']), 'one bad lens in the list fails');
  assert.ok(validateValue(byKey('lenses'), []), 'empty lenses list fails — a value-constrained strArr must be non-empty (no empty board)');
  assert.equal(validateValue(byKey('criticalPaths'), ['anything', 'goes']), null, 'an unconstrained strArr still accepts any string');
  // sharpness-lever keys validate by type/bound
  assert.equal(validateValue(byKey('adversaryLens'), true), null);
  assert.ok(validateValue(byKey('adversaryLens'), 'yes'), 'non-bool fails');
  assert.equal(validateValue(byKey('tier2Verify'), false), null);
  assert.equal(validateValue(byKey('fuzzTimeboxSeconds'), 60), null);
  assert.ok(validateValue(byKey('fuzzTimeboxSeconds'), 4), 'below-min fuzz timebox fails');
  assert.equal(validateValue(byKey('formalCommand'), ''), null);
  assert.ok(validateValue(byKey('formalCommand'), 5), 'non-string formal command fails');
});

test('config-schema — lensTiers + verifyGates validators', () => {
  const lensTiers = CONFIG_SCHEMA.find((s) => s.key === 'lensTiers');
  assert.equal(validateValue(lensTiers, { judge: 'opus', data: ['haiku', 'sonnet'] }), null);
  assert.ok(validateValue(lensTiers, { bogusRole: 'x' }), 'unknown role fails');
  assert.ok(validateValue(lensTiers, { judge: 123 }), 'non-string/array pin fails');
  const verifyGates = CONFIG_SCHEMA.find((s) => s.key === 'verifyGates');
  assert.equal(validateValue(verifyGates, { code: ['compile', 'test'] }), null);
  assert.ok(validateValue(verifyGates, { bogusDomain: ['x'] }), 'unknown domain fails');
  // empty / empty-string entries are NOT usable — must fail loud, not pass as "valid"
  assert.ok(validateValue(lensTiers, { judge: [''] }), 'empty-string chain entry fails');
  assert.ok(validateValue(lensTiers, { judge: '' }), 'empty-string pin fails');
  assert.ok(validateValue(verifyGates, { code: [] }), 'empty gate list fails');
  assert.ok(validateValue(verifyGates, { code: [''] }), 'empty-string gate fails');
});

test('config-schema — rigorLensTiers validator (deterministic rigor->tier map)', () => {
  const spec = CONFIG_SCHEMA.find((s) => s.key === 'rigorLensTiers');
  assert.ok(spec, 'rigorLensTiers key exists in the schema');
  assert.equal(validateValue(spec, { relaxed: 'haiku', standard: 'haiku', high: 'sonnet', nasa: 'opus' }), null, 'the factory default map is valid');
  assert.equal(validateValue(spec, { nasa: ['opus', 'sonnet'] }), null, 'a priority chain is valid');
  assert.ok(validateValue(spec, { bogusRigor: 'opus' }), 'an unknown rigor name fails');
  assert.ok(validateValue(spec, { nasa: 123 }), 'a non-string/array tier fails');
  assert.ok(validateValue(spec, { nasa: '' }), 'an empty-string tier fails');
  assert.ok(validateValue(spec, { high: [''] }), 'an empty-string chain entry fails');
  // the shipped factory config's rigorLensTiers must itself validate (no drift)
  const factoryPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'platform-configs', '.coalboard.json');
  const factory = JSON.parse(fs.readFileSync(factoryPath, 'utf8').replace(/"(?:\\.|[^"\\])*"|\/\/.*|\/\*[\s\S]*?\*\//g, (m) => (m[0] === '"' ? m : '')));
  assert.equal(validateValue(spec, factory.rigorLensTiers), null, 'the shipped factory rigorLensTiers validates');
});

test('config-schema — callFable stays tombstoned (withdrawn 1.6.1 — returns only as the redesigned real-money gate)', () => {
  assert.equal(CONFIG_SCHEMA.find((s) => s.key === 'callFable'), undefined, 'callFable must not be in the schema');
});

// 63b7 part A (claims S1 to S4): ONE promise table, iterated below. Each row is a promise the secrets.mjs header makes, its made-up positive witness
// (the value Zq9fakeVal, never a real token), and what must not survive the scrub. A promise with no row is a promise with no test.
const PROMISES = [
  { promise: 'URL userinfo password, with a username', input: 'postgres://app:Zq9fakeVal@db.example/x', gone: ['Zq9fakeVal'], kept: ['db.example'] },
  { promise: 'URL userinfo password, EMPTY username (S1)', input: 'redis://:Zq9fakeVal@cache.example:6379/0', gone: ['Zq9fakeVal'], kept: ['cache.example'] },
  { promise: 'URL password holding a slash', input: 'postgres://app:Zq9/fakeVal@db.example', gone: ['fakeVal'], kept: ['db.example'] },
  { promise: 'URL password holding an @: the LAST @ ends the userinfo', input: 'postgres://app:Zq9fake@Val@db.example', gone: ['Zq9fake', 'Val'], kept: ['db.example'] },
  { promise: 'URL with JSON-escaped slashes (S4)', input: '{"dsn":"postgres:\\/\\/app:Zq9fakeVal@db.example\\/x"}', gone: ['Zq9fakeVal'], kept: ['db.example'] },
  { promise: 'JSON-quoted value with an escaped quote inside (S2)', input: '{"password": "pre \\"Zq9fakeVal\\" tail"}', gone: ['Zq9fakeVal', 'tail'], kept: ['password'] },
  { promise: 'single-quoted value with an escaped quote inside (S2, the twin)', input: "{'password': 'pre \\'Zq9fakeVal\\' tail'}", gone: ['Zq9fakeVal', 'tail'], kept: ['password'] },
  { promise: 'JSON nested as a string, key wrapped in escaped quotes (S3)', input: '{\\"password\\":\\"Zq9fakeVal\\"}', gone: ['Zq9fakeVal'], kept: ['password'] },
  { promise: 'key=value, unquoted (existing behaviour)', input: 'API_KEY=Zq9fakeVal', gone: ['Zq9fakeVal'], kept: ['API_KEY'] },
  { promise: 'prose that names no secret stays untouched (the negative row)', input: 'The build passed in 12 seconds on main.', gone: [], kept: ['The build passed in 12 seconds on main.'], exact: true },
];
for (const row of PROMISES) {
  test(`secrets.scrub promise: ${row.promise}`, () => {
    const out = scrub(row.input);
    for (const g of row.gone) assert.ok(!out.includes(g), `"${g}" must not survive the scrub: ${out}`);
    for (const k of row.kept) assert.ok(out.includes(k), `"${k}" must survive the scrub: ${out}`);
    if (row.exact) assert.equal(out, row.input);
  });
}

// 63b7 part A (claim S7): linear time, as a RATIO of this run's own prose input of the same length, never a total clock. Each input is about
// 1,000,000 characters. The child has a heap cap, a kill-timeout, and NODE_V8_COVERAGE set to '' (deleting it does not stop coverage).
test('secrets.scrub is linear: 1,000,000 characters of adversarial input cost under 10x the same length of prose', () => {
  const SCRUB = new URL('./secrets.mjs', import.meta.url).href;
  const child = [
    `const { scrub } = await import(${JSON.stringify(SCRUB)});`,
    "const cases = { prose: 'The build passed in 12 seconds on main. '.repeat(25000), url: '://u:'.repeat(200000), quoted: '\"password\": \"'.repeat(76923) };",
    'const ms = {};',
    'for (const [k, s] of Object.entries(cases)) { const t0 = performance.now(); scrub(s); ms[k] = performance.now() - t0; }',
    'process.stdout.write(JSON.stringify(ms));',
  ].join('\n');
  const env = { ...process.env, NODE_V8_COVERAGE: '' };
  const r = spawnSync(process.execPath, ['--max-old-space-size=2048', '--input-type=module', '-e', child], { encoding: 'utf8', env, timeout: 120000, killSignal: 'SIGKILL' });
  assert.equal(r.signal, null, `the scrub was killed by the clock on an adversarial input: ${r.signal}`);
  const ms = JSON.parse(r.stdout);
  const worst = Math.max(ms.url, ms.quoted);
  const ratio = worst / ms.prose;
  assert.ok(ratio < 10, `ratio ${ratio.toFixed(2)}: worst adversarial ${worst.toFixed(0)} ms over prose ${ms.prose.toFixed(0)} ms, must be under 10`);
});

// 63b7 s4 (R3): a second '://' in the same run is still read. (R4): a port, or an IPv6 host, is not a secret; the S6 control still redacts.
const R34_ROWS = [
  { claim: 'R3 A1: a URL inside a query of another URL', input: 'see http://example.com/r?next=https://u:Zq9fakeVal@host.example/x', gone: ['Zq9fakeVal'] },
  { claim: 'R3 A1b: a second scheme later in the same run', input: 'http://a.example/x:y,postgres://u:Zq9fakeVal@db.example', gone: ['Zq9fakeVal'] },
  { claim: 'R4 A5: a localhost URL with a port is unchanged', input: 'http://localhost:8080/path', exact: true },
  { claim: 'R4 A8: an IPv6 host with a port is unchanged', input: 'http://[::1]:8080/x', exact: true },
  { claim: 'S6 first-line control: a password with no @ before the end still redacts', input: 'postgres://app:Zq9fakeVal', gone: ['Zq9fakeVal'] },
];
for (const row of R34_ROWS) {
  test(`secrets.scrub (${row.claim})`, () => {
    const out = scrub(row.input);
    for (const g of row.gone || []) assert.ok(!out.includes(g), `"${g}" must not survive the scrub: ${out}`);
    if (row.exact) {
      assert.equal(out, row.input);
      assert.equal(hasSecret(row.input), false);
    }
  });
}
