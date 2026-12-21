// r34 CW-017. Tests for scripts/lib/link-check.mjs against CWK-098's measured slug
// oracle (scratchpad/r34/ref/slug-oracle-2026-09.test-vectors.json -- untracked, so the
// 39 vectors are embedded here verbatim, invisible code points as explicit \u escapes
// where a literal character risks silent mis-transcription).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, mkdirSync, existsSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

// testing.md MUST: every spawn in a test has a finite clock.
const CALL_TIMEOUT_MS = 30000; // measured 2026-10-17 on this box: git init max 215 ms, git add max 216 ms, git commit max 429 ms, the link-check engine on one file max 167 ms (n=5 each); ~70x the slowest call, ~180x the engine
const CALL_KILL = 'SIGKILL';
import { fileURLToPath } from 'node:url';
import { slug, renderInline, anchorsFor, checkFile, Anchorer, codeSpanParts, CODE_SPAN_SCAN_MAX } from './link-check.mjs';
import { gitEnv } from './git-env.mjs';
import { removeTree } from './test-teardown.mjs';

// CWK-120 row 5 (CodeRabbit 4045387921): a numeric entity above 0x10FFFF must not crash the
// gate with a RangeError -- it must fall through unchanged (the same "m" fallback the
// unrecognized-named-entity branch already uses).
test('renderInline: a numeric entity above the Unicode maximum does not throw', () => {
  assert.doesNotThrow(() => renderInline('note &#1114112; note'), 'RangeError from String.fromCodePoint must not escape');
  assert.equal(renderInline('note &#1114112; note').includes('&#1114112;'), true, 'an out-of-range entity is left as-is, not silently dropped');
});


const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ENGINE = path.resolve(REPO_ROOT, 'scripts/lib/link-check.mjs');
// CWK-120 row 6 hermetic follow-through: a temp-repo git spawn in these tests must not
// inherit GIT_DIR/GIT_WORK_TREE/GIT_INDEX_FILE from whatever invoked "node --test" --
// e.g. these tests running inside the repo's own pre-commit hook, which sets all three.

// hooks-safety.md section 7 (t170 #2): every child -- the engine and the git it is set up with -- gets HOME/USERPROFILE/TMPDIR/TMP/TEMP inside a sandbox folder that is removed
// with the test. The folder is separate from the test's own repo, so the repo's tracked-file list is unchanged.
// Memoised per test, so a test that spawns several children shares one sandbox. sandboxVars() returns an object literal of named keys over names declared once, which is the shape
// the git spawn census reads whole (verify.mjs).
const SANDBOXES = new WeakMap();
function boxFor(t) {
  if (!SANDBOXES.has(t)) {
    const root = mkdtempSync(path.join(tmpdir(), 'link-check-env-'));
    t.after(() => removeTree(root));
    const homeDir = path.join(root, 'home');
    const tmpDir = path.join(root, 'tmp');
    mkdirSync(homeDir, { recursive: true });
    mkdirSync(tmpDir, { recursive: true });
    SANDBOXES.set(t, { home: homeDir, tmp: tmpDir });
  }
  return SANDBOXES.get(t);
}
function sandboxVars(t) {
  const box = boxFor(t);
  const home = box.home;
  const tmp = box.tmp;
  return { HOME: home, USERPROFILE: home, TMPDIR: tmp, TMP: tmp, TEMP: tmp };
}

// The 39 canonical vectors (10 census, 29 probe), from slug-oracle-2026-09.test-vectors.json.
const VECTORS = [
  { where: 'CoalMine-README:145', heading: 'Commands', anchor: 'commands', needsHistory: false },
  { where: 'CoalHearth-README:3', heading: '🔥 CoalHearth', anchor: '-coalhearth', needsHistory: false },
  { where: 'CoalMine-README:171', heading: '⚙\uFE0F Configure (.coalmine.json)', anchor: '\uFE0F-configure-coalminejson', needsHistory: false },
  { where: 'CoalHearth-README:83', heading: 'Claude Code — validated', anchor: 'claude-code--validated', needsHistory: false },
  { where: 'CoalHearth-README:118', heading: 'Gemini CLI · Copilot CLI · Devin CLI · Kiro · Augment — works with (config-only ports)', anchor: 'gemini-cli--copilot-cli--devin-cli--kiro--augment--works-with-config-only-ports', needsHistory: false },
  { where: 'CoalMine-README:139', heading: '3. Verify & Uninstall', anchor: '3-verify--uninstall', needsHistory: false },
  { where: 'CoalMine-CHANGELOG:394', heading: '[3.8.4] — 2026-07-02', anchor: '384--2026-07-02', needsHistory: false },
  { where: 'CoalMine-README:119', heading: 'Option A3 — claude.ai (web / desktop app)', anchor: 'option-a3--claudeai-web--desktop-app', needsHistory: false },
  { where: 'CoalBoard-CHANGELOG:98', heading: 'Fixed (carve round 4 — the confirmation-wave REGRESSION, `1e66b4e`\'s own 4 lines)', anchor: 'fixed-carve-round-4--the-confirmation-wave-regression-1e66b4es-own-4-lines', needsHistory: false },
  { where: 'CoalMine-CHANGELOG:30', heading: 'Fixed', anchor: 'fixed-1', needsHistory: true },
  { where: 'PROBE:1', heading: 'tab\tbetween', anchor: 'tabbetween', needsHistory: false },
  { where: 'PROBE:2', heading: 'two  spaces', anchor: 'two--spaces', needsHistory: false },
  { where: 'PROBE:4', heading: 'nbsp\u00A0inside', anchor: 'nbspinside', needsHistory: false },
  { where: 'PROBE2:17', heading: 'ideo\u3000space zs', anchor: 'ideospace-zs', needsHistory: false },
  { where: 'PROBE:5', heading: 'trailing bang !', anchor: 'trailing-bang-', needsHistory: false },
  { where: 'PROBE2:21', heading: 'snake_case_word raw', anchor: 'snake_case_word-raw', needsHistory: false },
  { where: 'PROBE:25', heading: 'an _uemph_ word', anchor: 'an-uemph-word', needsHistory: false },
  { where: 'PROBE:24', heading: 'an *emph* and **strong** word', anchor: 'an-emph-and-strong-word', needsHistory: false },
  { where: 'PROBE:13', heading: 'hyphen--run---kept', anchor: 'hyphen--run---kept', needsHistory: false },
  { where: 'PROBE:11', heading: 'en – dash', anchor: 'en--dash', needsHistory: false },
  { where: 'PROBE:14', heading: 'หัวข้อ การติดตั้ง', anchor: 'หัวข้อ-การติดตั้ง', needsHistory: false },
  { where: 'PROBE:15', heading: '日本語 テスト', anchor: '日本語-テスト', needsHistory: false },
  { where: 'PROBE:16', heading: 'ÉCOLE ΣΟΦ', anchor: 'école-σοφ', needsHistory: false },
  { where: 'PROBE3:4', heading: 'wordΣ end', anchor: 'wordσ-end', needsHistory: false },
  { where: 'PROBE2:19', heading: 'İstanbul case', anchor: 'i̇stanbul-case', needsHistory: false },
  { where: 'PROBE:17', heading: 'x² squared', anchor: 'x-squared', needsHistory: false },
  { where: 'PROBE2:12', heading: 'digit ٣ nd', anchor: 'digit-٣-nd', needsHistory: false },
  { where: 'PROBE3:1', heading: 'circled Ⓐ so', anchor: 'circled-ⓐ-so', needsHistory: false },
  { where: 'PROBE:20', heading: '👨\u200D💻 zwj coder', anchor: '\u200D-zwj-coder', needsHistory: false },
  { where: 'PROBE2:7', heading: 'zw\u200Cnj cf', anchor: 'zw\u200Cnj-cf', needsHistory: false },
  { where: 'PROBE2:6', heading: 'zw\u200Bsp cf', anchor: 'zwsp-cf', needsHistory: false },
  { where: 'PROBE:21', heading: '1\uFE0F\u20E3 keycap one', anchor: '1\uFE0F\u20E3-keycap-one', needsHistory: false },
  { where: 'PROBE:26', heading: 'see [the docs](https://example.com) now', anchor: 'see-the-docs-now', needsHistory: false },
  { where: 'PROBE:27', heading: 'html <code>tag</code> inside', anchor: 'html-tag-inside', needsHistory: false },
  { where: 'PROBE:29', heading: 'amp &amp; entity', anchor: 'amp--entity', needsHistory: false },
  { where: 'PROBE2:23', heading: 'num &#35; entity raw', anchor: 'num--entity-raw', needsHistory: false },
  { where: 'PROBE:28', heading: 'escaped \\* star', anchor: 'escaped--star', needsHistory: false },
  { where: 'PROBE2:15', heading: 'math = < > | ~ sm', anchor: 'math------sm', needsHistory: false },
  { where: 'PROBE:33', heading: 'Duplicate Heading 1', anchor: 'duplicate-heading-1-1', needsHistory: true },
];

test('RED-FIRST: a naive [^\\w -]+run-collapse slug fails an oracle vector', () => {
  const naive = (s) => s.toLowerCase().replace(/[^\w -]/g, '').replace(/\s+/g, '-');
  const v = VECTORS.find((x) => x.where === 'CoalHearth-README:83'); // em dash between two spaces
  assert.notEqual(naive(v.heading), v.anchor, 'the naive slug was expected to diverge from GitHub here');
  assert.equal(slug(renderInline(v.heading)), v.anchor, 'the oracle slug must still match');
});

test('oracle vectors: slug(renderInline(heading)) matches GitHub, per CWK-098', () => {
  for (const v of VECTORS) {
    if (v.needsHistory) continue; // the two duplicate-suffix rows, replayed below
    assert.equal(slug(renderInline(v.heading)), v.anchor, v.where);
  }
});

test('oracle vector 10 (needsHistory): a second "Fixed" in one document gets -1', () => {
  const ancr = new Anchorer();
  ancr.anchor(slug(renderInline('Fixed'))); // the earlier ### Fixed already registered
  const v = VECTORS.find((x) => x.where === 'CoalMine-CHANGELOG:30');
  assert.equal(ancr.anchor(slug(renderInline(v.heading))), v.anchor);
});

test('oracle vector 39 (needsHistory): a literal "-1" collides with the counter -> -1-1', () => {
  const ancr = new Anchorer();
  const base = slug(renderInline('Duplicate Heading'));
  ancr.anchor(base);
  ancr.anchor(base);
  ancr.anchor(base); // three "Duplicate Heading" rows already registered
  const v = VECTORS.find((x) => x.where === 'PROBE:33');
  assert.equal(ancr.anchor(slug(renderInline(v.heading))), v.anchor);
});

test('renderInline never leaves < or > in a slug -- CodeQL js/incomplete-multi-character-sanitization dismissal proof (r34)', () => {
  const adversarial = ['<<a>b>', '<scr<script>ipt>', '<<<x>>>', 'a <script b'];
  for (const heading of adversarial) {
    const s = slug(renderInline(heading));
    assert.ok(!s.includes('<') && !s.includes('>'), `slug ${JSON.stringify(s)} from ${JSON.stringify(heading)} contains < or >`);
  }
});

test('anchorsFor: a heading-looking line inside a fenced code block is not a heading (CommonMark 4.5)', () => {
  const anchors = anchorsFor('```\n# not a heading\n```\n\n# Real Heading\n');
  assert.ok(!anchors.has('not-a-heading'));
  assert.ok(anchors.has('real-heading'));
});

test('checkFile: a broken-looking link inside a fenced code block is not checked', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'link-check-fence-'));
  t.after(() => removeTree(dir));
  writeFileSync(path.join(dir, 'doc.md'), '# Doc\n\n```\n[bad](./nope.md)\n```\n');
  assert.deepEqual(checkFile('doc.md', dir), []);
});

test('checkFile: the clean fixture has no findings', () => {
  const findings = checkFile('scripts/fixtures/link-check/clean.md', REPO_ROOT);
  assert.deepEqual(findings, []);
});

test('checkFile: the broken fixture reports both planted defects', () => {
  const findings = checkFile('scripts/fixtures/link-check/broken.md', REPO_ROOT);
  assert.equal(findings.length, 2);
  assert.ok(findings.some((f) => f.reason === 'file target does not exist'));
  assert.ok(findings.some((f) => f.reason === 'anchor not found'));
});

// CLI-spawn tests -- CoalTipple's HIGH-1 lesson: the exit code is the gate's real
// mechanism, so exit code is asserted, not the exported functions. The exit-1 case below
// needs no companion state assertion: a no-op main() (prints nothing, exits 0) cannot
// produce exit 1, so that assertion alone is already unsatisfiable by a silent gate.
test('CLI: exits 1 on a broken fixture (real spawned process)', (t) => {
  const res = spawnSync(process.execPath, [ENGINE, 'scripts/fixtures/link-check/broken.md'], { cwd: REPO_ROOT, encoding: 'utf8', env: { ...process.env, ...sandboxVars(t) }, timeout: CALL_TIMEOUT_MS, killSignal: CALL_KILL });
  assert.equal(res.status, 1);
});

// CWK-120 MEDIUM-4 (INSPECT rev-p4-prove.mjs, ride-along d): exit-code-only WAS the P4 shape
// here -- a no-op main() (if (true) return; prints nothing, scans nothing) still exits 0, so
// `assert.equal(res.status, 0)` alone passed against a gate that did nothing at all. Assert
// the positive state effect the gate actually produces, matching every other spawning test.
test('CLI: exits 0 on a clean fixture (real spawned process)', (t) => {
  const res = spawnSync(process.execPath, [ENGINE, 'scripts/fixtures/link-check/clean.md'], { cwd: REPO_ROOT, encoding: 'utf8', env: { ...process.env, ...sandboxVars(t) }, timeout: CALL_TIMEOUT_MS, killSignal: CALL_KILL });
  assert.equal(res.status, 0);
  assert.ok(res.stdout.includes('0 finding(s) across 1 file(s)'), `must report it actually scanned the file -- got: ${res.stdout}`);
});

test('CLI: exits 1 on a genuinely empty tracked-.md list -- CoalTipple HIGH-1 lesson (git init, no commits, no walk-exclusion involved)', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'link-check-empty-'));
  t.after(() => removeTree(dir));
  const init = spawnSync('git', ['init', '-q'], { cwd: dir, encoding: 'utf8', env: { ...gitEnv(), ...sandboxVars(t) }, timeout: CALL_TIMEOUT_MS, killSignal: CALL_KILL });
  assert.equal(init.status, 0);
  // Dispatch-transport.md's fixture-safety rule: assert the fixture's OWN .git exists
  // before trusting anything about it (here: before running git ls-files against it).
  assert.ok(existsSync(path.join(dir, '.git')), 'git init must have created .git first');
  const res = spawnSync(process.execPath, [ENGINE], { cwd: dir, encoding: 'utf8', env: { ...process.env, ...sandboxVars(t) }, timeout: CALL_TIMEOUT_MS, killSignal: CALL_KILL });
  assert.equal(res.status, 1);
  assert.ok(res.stdout.includes('0 file(s) to scan'));
});

// r34 FIXBACK 1: the Write/Edit tool layer can silently convert a typed `\u0000`
// escape into a literal 0x00 BYTE in source (this room's own recorded hazard,
// edit-tool-converts-control-escapes) -- git then classifies the file BINARY and
// hides every future diff. Pinned directly on the byte stream, not on behaviour.
for (const f of ['scripts/lib/link-check.mjs', 'scripts/lib/link-check.test.mjs']) {
  test(`${f}: contains zero literal NUL (0x00) bytes`, () => {
    const buf = readFileSync(path.resolve(REPO_ROOT, f));
    let count = 0;
    for (let i = 0; i < buf.length; i++) if (buf[i] === 0) count++;
    assert.equal(count, 0, `${f} has ${count} literal NUL byte(s) -- git will show it as binary`);
  });
}

// Reading a shipped workflow file in a test is legitimate -- main's ruling for
// CoalHearth (cited per the r34 order's own instruction to name the precedent).
//
// CWK-120 row 2 (CodeRabbit 4045387864): the step used to build `files=$(git ls-files
// ...)` and call `node scripts/lib/link-check.mjs $files` UNQUOTED -- a tracked path
// containing a space (e.g. "docs/release notes.md") word-splits into two argv entries,
// so the CLI reads wrong paths and can fail the workflow on a legitimate filename. Fixed
// by calling the CLI with NO arguments at all: main()'s own no-arg path already
// enumerates tracked markdown (listTrackedMarkdown), applies the identical exclusions
// (isExcluded: 'plugin/' + '/fixtures/link-check/', the same two patterns the removed
// bash `grep -v` used), and refuses an empty result with exit 1 on its own -- the "CLI:
// exits 1 on a genuinely empty tracked-.md list" test above already pins that internal
// guard directly against the real engine, so nothing here needs to re-prove it via bash.
test('.github/workflows/link-check.yml: the engine step is real, unquoted-arg-free, no continue-on-error', () => {
  const yml = readFileSync(path.resolve(REPO_ROOT, '.github/workflows/link-check.yml'), 'utf8');
  assert.ok(yml.includes('node scripts/lib/link-check.mjs'), 'the step must run the real CLI, not a stub');
  assert.ok(!/continue-on-error\s*:/.test(yml), 'this is a real gate, never continue-on-error');
  assert.ok(
    !/node scripts\/lib\/link-check\.mjs[ \t]*\S/m.test(yml),
    'the CLI must be invoked with NO trailing argument -- an unquoted $files expansion ' +
      'word-splits a tracked path containing a space into multiple argv entries'
  );
});

// r34 FIXBACK 2, LOW-1's bash-guard hermetic pin is RETIRED, not merely moved: CWK-120
// row 2 deleted the bash `if [ -z "$files" ]` / `set -e` / `grep -v` machinery it existed
// to protect -- there is no bash-side guard left to prove reachable. The property that
// mattered (an empty tracked-.md list makes the step fail) is unchanged and is already
// pinned at the correct layer by the pre-existing "CLI: exits 1 on a genuinely empty
// tracked-.md list" test above, which spawns the real engine directly. Removed rather
// than repurposed: reusing extractRunBlock() against a fixture repo cannot work here --
// the new one-line body is a bare relative path to scripts/lib/link-check.mjs, which
// only resolves when cwd is this repo's own root, so it cannot be replayed unmodified
// against an empty external fixture the way the old multi-line bash body could.

// r34 FIXBACK 2, MEDIUM-1: the CLI's main-module guard compares process.argv[1] against
// import.meta.url. Node resolves import.meta.url to the file's REALPATH, but a bare
// path.resolve(argv[1]) does not follow a symlink/junction -- invoked through a link
// the two differ and main() silently never runs (exit 0, no output). junction avoids
// the admin/dev-mode requirement a Windows symlink to a FILE would need.
test('CLI: the main-module guard survives being invoked through a symlink/junction (MEDIUM-1)', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'link-check-link-'));
  t.after(() => removeTree(dir));
  const linkDir = path.join(dir, 'lib-link');
  try {
    symlinkSync(path.resolve(REPO_ROOT, 'scripts/lib'), linkDir, 'junction');
  } catch (err) {
    t.skip(`cannot create a junction/symlink on this host (${err.code || err.message})`);
    return;
  }
  const linkedEngine = path.join(linkDir, 'link-check.mjs');
  const res = spawnSync(process.execPath, [linkedEngine, 'scripts/fixtures/link-check/broken.md'], { cwd: REPO_ROOT, encoding: 'utf8', env: { ...process.env, ...sandboxVars(t) }, timeout: CALL_TIMEOUT_MS, killSignal: CALL_KILL });
  assert.equal(res.status, 1, `expected exit 1 through the link, got ${res.status} stdout=${JSON.stringify(res.stdout)}`);
});

// r34 FIXBACK 2, LOW-3: the malformed-percent-encoding branch (decodeURIComponent
// throwing on a %zz-shaped escape) had no test -- pin it directly.
// CWK-120 row 6 (CodeRabbit 4045387940): git ls-files must scan repoRoot, never a repo
// leaked through GIT_DIR/GIT_WORK_TREE/GIT_INDEX_FILE inherited from the caller's env --
// exactly the environment a git pre-commit/pre-push hook sets (.githooks/pre-commit runs
// "node scripts/test.mjs" as a git hook, so this is a real, not hypothetical, caller shape).
test('CLI: a polluted GIT_DIR/GIT_WORK_TREE/GIT_INDEX_FILE env does not redirect the scan to another repo', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'link-check-envpollute-'));
  t.after(() => removeTree(dir));
  spawnSync('git', ['init', '-q'], { cwd: dir, encoding: 'utf8', env: { ...gitEnv(), ...sandboxVars(t) }, timeout: CALL_TIMEOUT_MS, killSignal: CALL_KILL });
  writeFileSync(path.join(dir, 'unique-row6-marker.md'), '# marker\n\nno links here.\n');
  spawnSync('git', ['add', '.'], { cwd: dir, encoding: 'utf8', env: { ...gitEnv(), ...sandboxVars(t) }, timeout: CALL_TIMEOUT_MS, killSignal: CALL_KILL });
  spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'init'], { cwd: dir, encoding: 'utf8', env: { ...gitEnv(), ...sandboxVars(t) }, timeout: CALL_TIMEOUT_MS, killSignal: CALL_KILL });
  const pollutedEnv = {
    ...process.env,
    ...sandboxVars(t),
    GIT_DIR: path.join(REPO_ROOT, '.git'),
    GIT_WORK_TREE: REPO_ROOT,
    GIT_INDEX_FILE: path.join(REPO_ROOT, '.git', 'index'),
  };
  const res = spawnSync(process.execPath, [ENGINE], { cwd: dir, encoding: 'utf8', env: pollutedEnv, timeout: CALL_TIMEOUT_MS, killSignal: CALL_KILL });
  assert.ok(
    res.stdout.includes('0 finding(s) across 1 file(s)'),
    `must scan exactly the temp repo's own 1 tracked file, not the real repo's -- got: ${res.stdout || res.stderr}`
  );
});

test('checkFile: a malformed percent-encoded anchor is a finding, never a crash (LOW-3)', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'link-check-malformed-'));
  t.after(() => removeTree(dir));
  writeFileSync(path.join(dir, 'doc.md'), '# Doc\n\n[bad](#%zz)\n');
  const findings = checkFile('doc.md', dir);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].reason, 'malformed percent-encoding in anchor');
});
import { copyFileSync as copyFile30a } from 'node:fs';

// 30a class (i) and (ii), red first. (i): a git enumeration that runs past its deadline exits 1 NAMING the timeout. The deadline is the CLI's own env override, read only by this witness (CB_LINK_CHECK_GIT_TIMEOUT_MS).
const LINK_CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), 'link-check.mjs');
test('link-check (30a class i): a git that runs past its deadline exits 1 and names the timeout', () => {
  const r = spawnSync(process.execPath, [LINK_CLI], { cwd: path.resolve(path.dirname(LINK_CLI), '..', '..'), encoding: 'utf8', env: { ...process.env, CB_LINK_CHECK_GIT_TIMEOUT_MS: '1' }, timeout: 120000 });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /timed out/, 'the cause is named: ' + r.stdout);
});

// (ii), red first: a copy of link-check.mjs alone (no git-env.mjs beside it) fails by its own FAIL line and a non-zero exit, never a link-time crash.
test('link-check (30a class ii): a copy alone, with its lib missing, prints a FAIL line and exits 1 with no module-load crash', () => {
  const sb = mkdtempSync(path.join(tmpdir(), 'cb-link-alone-'));
  try {
    const cp = path.join(sb, 'link-check.mjs');
    copyFile30a(LINK_CLI, cp);
    const r = spawnSync(process.execPath, [cp], { cwd: sb, encoding: 'utf8', env: { ...process.env }, timeout: 60000 });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /^link-check: FAIL/m, 'a named FAIL line: ' + r.stdout);
    assert.doesNotMatch(r.stdout + r.stderr, /ERR_MODULE_NOT_FOUND/);
  } finally { removeTree(sb); }
});

// The timing witnesses run their child with NODE_V8_COVERAGE set to an empty value: node:test hands the variable to every child under
// --experimental-test-coverage (CI's coverage leg), which instruments the child and makes the clock measure the instrumentation. Deleting the
// key from the child's env did not stop it (measured 63b6-cb-cs3: the grandchild still saw it set); an empty value reads as off. Everything else is kept.
function witnessChildEnv() {
  const env = { ...process.env };
  env.NODE_V8_COVERAGE = '';
  return env;
}

// 63b8 T-63b7-6: one child with the witness heap cap and env; its wall time, or a kill. A kill is never a number.
function timedChild(src, deadlineMs) {
  const t0 = process.hrtime.bigint();
  const r = spawnSync(process.execPath, ['--max-old-space-size=256', '--input-type=module', '-e', src], { encoding: 'utf8', env: witnessChildEnv(), timeout: deadlineMs, killSignal: 'SIGKILL' });
  return { ms: Number(process.hrtime.bigint() - t0) / 1e6, killed: r.signal !== null, status: r.status, out: String(r.stdout || '') + String(r.stderr || '') };
}
// 63b8 T-63b7-6: three rounds of the baseline, then three of the attack; the medians are compared. A total wall clock belongs to the runner
// (hooks-safety.md section 2), so the claim is this ratio against the same run's own baseline. The deadline only catches a hang: a killed child
// fails at once with a hang, and its time never enters the ratio.
function assertRatio(srcOf, label, deadlineMs) {
  const med3 = (a) => a.slice().sort((x, y) => x - y)[1];
  const rounds = (mode) => {
    const ms = [];
    for (let r = 0; r < 3; r += 1) {
      const c = timedChild(srcOf(mode), deadlineMs);
      assert.equal(c.killed, false, `${label}: the ${mode} child was killed at the ${deadlineMs} ms deadline: a hang, not a speed figure`);
      assert.equal(c.status, 0, c.out);
      ms.push(c.ms);
    }
    return med3(ms);
  };
  const base = rounds('base');
  const attack = rounds('attack');
  const ratio = attack / base;
  assert.ok(ratio < 10, `${label}: median attack ${attack.toFixed(0)} ms over median baseline ${base.toFixed(0)} ms = ${ratio.toFixed(2)}, must be under 10`);
}

// 63b6 (ITEM 211): the code-span regex in renderInline backtracks for seconds on one long backtick run (CoalHearth measured 4096 backticks killed
// at 12 s). The attack is 4096 backticks; the baseline is plain prose of the same length.
test('renderInline and anchorsFor: a 4096-backtick heading costs under 10x the same length of plain prose (63b6 red first, 63b8 ratio)', () => {
  const src = (mode) => [
    'const m = await import(' + JSON.stringify(new URL('./link-check.mjs', import.meta.url).href) + ');',
    'const bt = String.fromCharCode(96);',
    mode === 'attack' ? 'const s = bt.repeat(4096) + "x";' : "const s = 'The quick brown fox jumps over the lazy dog. '.repeat(100).slice(0, 4097);",
    'm.renderInline(s);',
    'm.anchorsFor("# " + s);',
  ].join('\n');
  assertRatio(src, '4096-backtick heading', 120000);
});

// 63b6: the regex the one-pass scan replaced, kept here as the reference. Its split must equal codeSpanParts on every input below, and
// renderInline is a plain map over those parts, so equal parts give equal rendered output.
function oldCodeSpanParts(raw) {
  const BACKTICK = String.fromCharCode(96);
  const codeSpanRe = new RegExp(`(${BACKTICK}+)([\\s\\S]*?[^${BACKTICK}])\\1(?!${BACKTICK})`, 'g');
  const parts = [];
  let last = 0;
  let m;
  while ((m = codeSpanRe.exec(raw))) {
    parts.push({ code: false, t: raw.slice(last, m.index) });
    let body = m[2];
    if (/^ .* $/.test(body) && body.trim() !== '') body = body.slice(1, -1);
    parts.push({ code: true, t: body });
    last = m.index + m[0].length;
  }
  parts.push({ code: false, t: raw.slice(last) });
  return parts;
}
const BT = String.fromCharCode(96);
function* allStrings(alphabet, maxLen) {
  let level = [''];
  yield '';
  for (let n = 1; n <= maxLen; n += 1) {
    const next = [];
    for (const s of level) for (const ch of alphabet) next.push(s + ch);
    for (const s of next) yield s;
    level = next;
  }
}
// mulberry32: a seeded generator, so the random corpus is the same on every run.
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('codeSpanParts equals the old regex split on every string of length 0 to 8 over backtick, a and space (63b6 differential)', () => {
  let compared = 0;
  for (const s of allStrings([BT, 'a', ' '], 8)) {
    assert.deepEqual(codeSpanParts(s), oldCodeSpanParts(s), `input ${JSON.stringify(s)}`);
    compared += 1;
  }
  assert.equal(compared, 9841);
});

test('codeSpanParts equals the old regex split on 2000 seeded random strings up to length 40 over backtick, a, b, space and newline (63b6 differential)', () => {
  const rnd = seeded(63);
  const alpha = [BT, 'a', 'b', ' ', '\n'];
  let compared = 0;
  for (let i = 0; i < 2000; i += 1) {
    const n = Math.floor(rnd() * 41);
    let s = '';
    for (let j = 0; j < n; j += 1) s += alpha[Math.floor(rnd() * alpha.length)];
    assert.deepEqual(codeSpanParts(s), oldCodeSpanParts(s), `input ${JSON.stringify(s)}`);
    compared += 1;
  }
  assert.equal(compared, 2000);
});

// 63b6 F1 (verdict.md, bounce 1): the scan is superlinear on the `asc` shape (runs of 1, 2, 3 ... backticks, each followed by `a`).
// 63b8 T-63b7-6: the witness is a RATIO, not a total clock: 64 headings of 60,000 characters and one 4 MB heading, in the asc attack and in plain
// prose of the same sizes, 3 rounds each. On d566132 the 4 MB heading alone ran past 120 s, so that scan is killed here and fails at once.
test('anchorsFor: 64 asc headings of 60,000 characters and one 4 MB asc heading cost under 10x the same sizes of plain prose (63b6 F1 red first, 63b8 ratio)', () => {
  const src = (mode) => {
    const mk = mode === 'attack'
      ? "const mk = (n) => { let s = ''; for (let k = 1; s.length < n; k += 1) s += bt.repeat(k) + 'a'; return s.slice(0, n); };"
      : "const mk = (n) => 'The quick brown fox jumps over the lazy dog. '.repeat(Math.ceil(n / 45)).slice(0, n);";
    return [
      'const m = await import(' + JSON.stringify(new URL('./link-check.mjs', import.meta.url).href) + ');',
      'const bt = String.fromCharCode(96);',
      mk,
      'const lines = [];',
      'for (let i = 0; i < 64; i += 1) lines.push("# " + mk(60000));',
      'lines.push("# " + mk(4 * 1024 * 1024));',
      'm.anchorsFor(lines.join("\\n"));',
    ].join('\n');
  };
  assertRatio(src, 'asc headings', 120000);
});

// 63b6 F1 (b): the bound. At exactly CODE_SPAN_SCAN_MAX characters the span is still scanned and agrees with the old regex; one character
// over, the raw text gets no code spans, so the backticks stay literal.
test('renderInline keeps a code span at exactly CODE_SPAN_SCAN_MAX characters and agrees with the old regex (63b6 F1 bound, inside)', () => {
  const BT = String.fromCharCode(96);
  const s = BT + 'a' + BT + 'b'.repeat(CODE_SPAN_SCAN_MAX - 3);
  assert.equal(s.length, CODE_SPAN_SCAN_MAX);
  assert.deepEqual(codeSpanParts(s), oldCodeSpanParts(s));
  assert.ok(renderInline(s).startsWith('a'), 'the span is rendered as code text');
});

test('renderInline gives no code spans one character over CODE_SPAN_SCAN_MAX (63b6 F1 bound, outside)', () => {
  const BT = String.fromCharCode(96);
  const s = BT + 'a' + BT + 'b'.repeat(CODE_SPAN_SCAN_MAX - 2);
  assert.equal(s.length, CODE_SPAN_SCAN_MAX + 1);
  assert.deepEqual(codeSpanParts(s), [{ code: false, t: s }]);
  assert.ok(renderInline(s).startsWith(BT + 'a' + BT), 'the backticks stay literal');
});
