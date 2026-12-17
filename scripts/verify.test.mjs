// Hermetic spawn tests for scripts/verify.mjs (CWK-078) -- the gate has no per-item report
// contract to unit-test in isolation (it operates on THIS repo's own tree, not a parameter),
// so its two new derivation properties are proven the way node/runtime.md's own testing
// convention asks for a gate/CLI entry: spawn the real file, assert exit code and the
// sanctioned-output shape. Every mutation is reverted in a finally block; nothing here
// leaves the tree touched on either the pass or the fail path.
//
// NOT tested here: whether a hidden entry (the `.github` shape) can ever enter ourRoots.
// That property is unobservable through this file's own end-to-end behaviour -- a hidden
// token is dropped by pointerCandidates()'s dot-dir filter BEFORE ourRoots is ever
// consulted (pointer-check.mjs's blind spot 1), so a spawn-and-grep test asserting the gate
// "still passes" with a `.github/...` citation planted would pass identically whether the
// derivation's own hidden-entry filter is correct OR broken -- a vacuous test wearing a
// real one's name (findings-back on CWK-078, self-caught before shipping). The actual
// membership property is unit-tested directly against `deriveRootSets`'s return value in
// `scripts/lib/derive-roots.test.mjs`, which is the only place it is genuinely observable.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deriveRootSets } from './lib/derive-roots.mjs';
import { gitEnv } from './lib/git-env.mjs';
import { removeTree } from './lib/test-teardown.mjs';
import { checkPointers, pointerCandidates, looksPathShaped } from './lib/pointer-check.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// 18e2 (INSPECT 18c L1): the fixture's git child gets HOME/USERPROFILE/TMPDIR/TMP/TEMP under the fixture's own sandbox home, and a finite clock. 18i (T-18h-2): plus XDG_CONFIG_HOME inside it and GIT_CONFIG_NOSYSTEM=1, as derive-roots.mjs childEnv does. The literal is the shape the git spawn census reads.
function sandboxVars(home) {
  const tmpDir = path.join(home, 'tmp');
  const xdg = path.join(home, '.config');
  fs.mkdirSync(tmpDir, { recursive: true });
  fs.mkdirSync(xdg, { recursive: true });
  return { GIT_CONFIG_NOSYSTEM: '1', HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: xdg, TMPDIR: tmpDir, TMP: tmpDir, TEMP: tmpDir };
}
const verifyPath = path.join(root, 'scripts', 'verify.mjs');
// 18f (INSPECT 18e2 V1, testing.md MUST): every spawn in this file has a finite clock. The verify run keeps the 120 s the CWK-136 legs already used; a single git call gets 30 s (git init, add and commit measured at 215 to 429 ms on this box, 17e2).
const VERIFY_TIMEOUT_MS = 120000;
const GIT_TIMEOUT_MS = 30000;
const KILL = 'SIGKILL';
const NL = String.fromCharCode(10);

// 18h (T-18f-1, CodeRabbit t202): every verify child runs with HOME, USERPROFILE, TMPDIR, TMP and TEMP inside the test's own sandbox, so it can neither read the real home nor write the real temp folder.
// 18i (T-18h-2, INSPECT v13 L1): the sandbox also pins XDG_CONFIG_HOME inside it and sets GIT_CONFIG_NOSYSTEM=1, so a host git config or ignore file (user level or system level) cannot reach a git child of the verify run.
// WITNESS: an --import preload, written into the test's own folder, records os.homedir(), os.tmpdir(), XDG_CONFIG_HOME and GIT_CONFIG_NOSYSTEM as the verify child sees them (and, for the quick legs, exits at once so the whole gate does not run).
// A test then asserts both sit under its sandbox home. The query string carries the output file and the exit flag.
const WITNESS_SRC = [
  "import fs from 'node:fs';",
  "import os from 'node:os';",
  'const u = new URL(import.meta.url);',
  "fs.writeFileSync(u.searchParams.get('out'), JSON.stringify({ home: os.homedir(), tmp: os.tmpdir(), xdg: process.env.XDG_CONFIG_HOME, nosystem: process.env.GIT_CONFIG_NOSYSTEM }));",
  "if (u.searchParams.get('exit') === '1') process.exit(0);",
].join(NL);
let witnessCount = 0;
function witness(home, { exit = false } = {}) {
  fs.mkdirSync(home, { recursive: true });
  const file = path.join(home, 'witness-preload.mjs');
  fs.writeFileSync(file, WITNESS_SRC);
  const out = path.join(home, 'witness-' + (witnessCount++) + '.json');
  return { out, args: ['--import', pathToFileURL(file).href + '?out=' + encodeURIComponent(out) + (exit ? '&exit=1' : '')] };
}
const within = (p, dir) => { const rel = path.relative(path.resolve(dir), path.resolve(p)); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); };
function assertSandboxed(w, home, label) {
  const seen = JSON.parse(fs.readFileSync(w.out, 'utf8'));
  assert.ok(within(seen.home, home), `${label}: the verify child saw homedir ${seen.home}, outside its sandbox ${home}`);
  assert.ok(within(seen.tmp, home), `${label}: the verify child saw tmpdir ${seen.tmp}, outside its sandbox ${home}`);
  assert.ok(typeof seen.xdg === 'string' && within(seen.xdg, home), `${label}: the verify child saw XDG_CONFIG_HOME ${seen.xdg}, outside its sandbox ${home}`);
  assert.equal(seen.nosystem, '1', `${label}: the verify child saw GIT_CONFIG_NOSYSTEM ${seen.nosystem}, not 1`);
}

function runVerify(env, home, nodeArgs = []) {
  return spawnSync(process.execPath, [...nodeArgs, verifyPath], { cwd: root, env: env === undefined ? { ...process.env, ...sandboxVars(home) } : { ...env, ...sandboxVars(home) }, encoding: 'utf8', timeout: VERIFY_TIMEOUT_MS, killSignal: KILL });
}

test('pointer check root-derivation degrades to a named SKIP, never a FAIL, when git is unavailable', () => {
  // pcResolve(), deriveRootSets(), and the CWK-079 candidateRoots ignore-probe are the only
  // things that shell out to git in this file (grep-confirmed) -- but the candidateRoots
  // probe sits behind `if (!pcRoots.ok)`, so an unreachable git never lets it run in the
  // first place; pointing PATH at an EMPTY directory makes both of the FIRST two unreachable,
  // which is exactly the
  // condition this test exists to exercise, without touching anything else the gate checks.
  //
  // A NAME-FILTER on the real PATH's entries (`.filter(p => !/git/i.test(p))`) was tried
  // first and is WRONG -- a platform-shaped heuristic standing in for a capability probe
  // (node/runtime.md §4's own class). `C:\Program Files\Git\cmd` matches `/git/i` and
  // disappears; POSIX git lives at `/usr/bin/git`, and `/usr/bin` does not match `/git/i` --
  // so the filter hid git on Windows and left it fully reachable on ubuntu/macOS, and this
  // test passed on the one OS it was authored on while failing on the other two in CI
  // (CWK-078 RED round 3). An empty directory has no name to dodge and is unreachable the
  // same way on every OS.
  const box = fs.mkdtempSync(path.join(os.tmpdir(), 'cwk078-empty-path-'));
  const emptyPathDir = path.join(box, 'empty');
  const home = path.join(box, 'home');
  const hostXdg = path.join(box, 'hostxdg');
  fs.mkdirSync(emptyPathDir);
  fs.mkdirSync(path.join(hostXdg, 'git'), { recursive: true });
  fs.writeFileSync(path.join(hostXdg, 'git', 'config'), '[core]' + NL + String.fromCharCode(9) + 'excludesFile = nowhere' + NL);
  try {
    const env = { ...process.env, PATH: emptyPathDir, Path: emptyPathDir, XDG_CONFIG_HOME: hostXdg };
    const w = witness(home);
    const res = runVerify(env, home, w.args);
    assertSandboxed(w, home, 'runVerify with a supplied env');
    assert.match(res.stdout, /pointer check.*(could not derive|SKIPPED)/i, res.stdout);
    assert.doesNotMatch(res.stdout, /FAIL pointer check/);
    assert.equal(res.status, 0, `expected the gate to still PASS overall with git absent -- got:\n${res.stdout}`);
  } finally {
    removeTree(box);
  }
});

test('runVerify with no env supplied also hands the verify child a sandbox home and temp (18h)', () => {
  const box = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-verify-default-'));
  const home = path.join(box, 'home');
  try {
    const w = witness(home, { exit: true });
    const res = runVerify(undefined, home, w.args);
    assert.equal(res.status, 0, res.stderr);
    assertSandboxed(w, home, 'runVerify with the default env');
  } finally {
    removeTree(box);
  }
});

test('the derived ignoredRoots (git check-ignore, not a hardcoded literal) still FAILs a citation into a non-hidden gitignored dir', () => {
  // `checkPointers` is generic over WHERE `ignoredRoots` came from -- CWK-079 replaced
  // verify.mjs's own SOURCE for the pointer gate (disk-derived here -> citation-derived
  // there), but this test still targets a real, load-bearing property of `deriveRootSets`
  // itself (kept for its own tested invariants, see derive-roots.mjs's own header), not a
  // claim about what the pointer gate currently feeds it.
  //
  // CWK-078 RED: the previous version of this test cited a scratchpad path against THIS
  // repo's own real tree, which only has gitignored top-level entries on a machine that has
  // actually accumulated this room's local-only tooling state. A fresh clone or CI checkout
  // has ZERO of them (`scratchpad`, `MEMORY.md`, `.claude`, ... are all local-only), so
  // `deriveRootSets` legitimately derives an EMPTY `ignoredRoots` there and the planted
  // citation never resolves to a gitignored match -- the test passed on a dev box and
  // failed identically to what CI reported, in every OS/Node leg, because the property
  // being asserted depended on developer machine state rather than the fixture's own
  // construction. Fixed the same way as `scripts/lib/derive-roots.test.mjs`'s
  // `.github`-shape test: build a throwaway git repo, derive its roots for real, and run
  // `checkPointers` directly against that derivation -- never against the real CoalBoard
  // tree, so this passes identically on a dev box, in a fresh clone, and in CI.
  const box = fs.mkdtempSync(path.join(os.tmpdir(), 'cwk078-red-fixture-'));
  const dir = path.join(box, 'repo');
  fs.mkdirSync(dir);
  try {
    execFileSync('git', ['init', '--quiet'], { cwd: dir, env: { ...gitEnv(box), ...sandboxVars(path.join(box, 'home')) }, timeout: 30000, killSignal: 'SIGKILL' });
    fs.writeFileSync(path.join(dir, '.gitignore'), 'ignored-dir/\n');
    fs.mkdirSync(path.join(dir, 'ignored-dir'));
    const roots = deriveRootSets(dir, path.join(box, 'home'));
    assert.equal(roots.ok, true);
    assert.ok(roots.ignoredRoots.has('ignored-dir'), 'the fixture ignored dir must actually derive as ignored');
    const findings = checkPointers({
      surfaces: [{ label: 'fixture.md', text: 'See `ignored-dir/notes.md` for detail.' }],
      ourRoots: roots.ourRoots,
      ignoredRoots: roots.ignoredRoots,
      resolve: () => 'missing',
    });
    assert.equal(findings.length, 1);
    assert.match(findings[0].msg, /gitignored `ignored-dir\//);
  } finally {
    removeTree(box);
  }
});

test('CWK-079 non-locality: a shape-rejected citation under a gitignored root is still CHECKED once another path-shaped citation shares the root -- discovery and judgement are different questions', () => {
  // `looksPathShaped()` gates DISCOVERY only -- which roots verify.mjs's own candidateRoots
  // derivation feeds to `git check-ignore` -- never JUDGEMENT: `checkPointers`' own
  // `ignoredRoots.has(first)` branch judges every token reaching it regardless of shape. So
  // a shape-rejected token (an extensionless path, no trailing slash) is NOT exempt from the
  // check -- it is exempt only from CONTRIBUTING ITS OWN ROOT to the set the check runs
  // against. Proven with a two-plant pair, mirroring verify.mjs's OWN derivation loop
  // (candidateRoots -> one batched `git check-ignore --stdin` call -> ignoredRoots) against
  // a real throwaway git repo, never a hardcoded literal.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cwk079-nonlocal-'));
  try {
    execFileSync('git', ['init', '--quiet'], { cwd: dir, env: { ...gitEnv(path.dirname(dir)), ...sandboxVars(dir + '-home') }, timeout: GIT_TIMEOUT_MS, killSignal: KILL });
    fs.writeFileSync(path.join(dir, '.gitignore'), 'throwaway-build/\n');
    fs.mkdirSync(path.join(dir, 'throwaway-build'));

    // Mirrors verify.mjs's OWN derivation loop exactly, including the CWK-090 fix b
    // injection-site feed (a path UNDER the root, not the bare root + '/') -- kept in
    // sync with the real gate so this test's own claim to mirror it stays true.
    const PROBE_SUFFIX = '/.pointer-check-probe';
    function deriveIgnoredRoots(surfaces) {
      const candidateRoots = new Set();
      for (const s of surfaces) {
        for (const tok of pointerCandidates(s.text)) {
          if (looksPathShaped(tok)) candidateRoots.add(tok.split('/')[0]);
        }
      }
      const ignoredRoots = new Set();
      if (candidateRoots.size) {
        const ci = spawnSync('git', ['check-ignore', '--stdin'],
          { cwd: dir, env: { ...gitEnv(path.dirname(dir)), ...sandboxVars(dir + '-home') }, encoding: 'utf8', timeout: GIT_TIMEOUT_MS, killSignal: KILL, input: [...candidateRoots].map((n) => n + PROBE_SUFFIX).join('\n') + '\n' });
        if (!ci.error && ci.status !== 128 && typeof ci.stdout === 'string') {
          for (const line of ci.stdout.split('\n')) {
            const t = line.trim();
            if (!t) continue;
            ignoredRoots.add(t.endsWith(PROBE_SUFFIX) ? t.slice(0, -PROBE_SUFFIX.length) : t.replace(/\/$/, ''));
          }
        }
      }
      return ignoredRoots;
    }

    // PLANT A alone: an extensionless citation under the gitignored root. Shape-rejected at
    // discovery -- it can never itself put `throwaway-build` into `ignoredRoots`.
    const surfacesAlone = [{ label: 'a', text: 'Notes: `throwaway-build/notes`.' }];
    const ignoredAlone = deriveIgnoredRoots(surfacesAlone);
    assert.equal(ignoredAlone.has('throwaway-build'), false,
      'an extensionless citation alone must never discover its own root');
    const findingsAlone = checkPointers({ surfaces: surfacesAlone, ourRoots: new Set(), ignoredRoots: ignoredAlone, resolve: () => 'missing' });
    assert.equal(findingsAlone.length, 0, 'plant A alone must stay silent -- its root was never discovered');

    // PLANT B, same tree, a SECOND, path-shaped citation under the SAME root. This one alone
    // is enough to discover the root -- and once discovered, `checkPointers` judges EVERY
    // token sharing that root, including plant A's.
    const surfacesBoth = [
      { label: 'a', text: 'Notes: `throwaway-build/notes`.' },
      { label: 'b', text: 'Reference: `throwaway-build/readme.md`.' },
    ];
    const ignoredBoth = deriveIgnoredRoots(surfacesBoth);
    assert.equal(ignoredBoth.has('throwaway-build'), true, 'the path-shaped citation must discover the root');
    const findingsBoth = checkPointers({ surfaces: surfacesBoth, ourRoots: new Set(), ignoredRoots: ignoredBoth, resolve: () => 'missing' });
    assert.equal(findingsBoth.length, 2, JSON.stringify(findingsBoth));
    const findA = findingsBoth.find((f) => f.msg.includes('notes'));
    const findB = findingsBoth.find((f) => f.msg.includes('readme'));
    assert.match(findA.msg, /gitignored/, 'plant A must now FAIL -- it was never exempt from the check, only from discovering its own root');
    assert.match(findB.msg, /gitignored/, 'plant B, the citation that discovered the root, must FAIL too');
  } finally {
    removeTree(dir + '-home');
    removeTree(dir);
  }
});

// CWK-090 fix b -- the bare `first + '/'` feed to `git check-ignore --stdin` can
// FALSE-MATCH a NONEXISTENT, un-patterned root when the `.gitignore` carries a line
// whose entire content is a lone stray CR (CoalFace's finding, ported via CoalMine).
// INDEPENDENTLY RE-MEASURED on THIS box, not assumed: our real `.gitignore` carries zero
// lone-CR lines today (checked: no live false-match on this tree), but a throwaway
// fixture reproduces the class on this exact git binary (2.55.0.windows.5) -- see the
// discriminating pair below, run at the git level first, then the real gate end-to-end.
test('verify.mjs pointer gate FIX 2: a lone-CR .gitignore line false-matches an absent root under the bare feed; the injection-site feed and the real gate are immune', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-pointer-lonecr-'));
  try {
    for (const d of ['scripts', 'skills', 'hooks', 'plugin', 'plugin-src', '.claude-plugin', 'commands', 'agents', 'platform-configs']) {
      const src = path.join(root, d);
      if (fs.existsSync(src)) fs.cpSync(src, path.join(tmp, d), { recursive: true });
    }
    for (const f of ['README.md', 'CONTRIBUTING.md', 'SECURITY.md', 'PRIVACY.md', 'CHANGELOG.md', 'NOTICE']) {
      fs.copyFileSync(path.join(root, f), path.join(tmp, f));
    }
    // A real pattern (this room's own already-gitignored scratchpad root, deliberately
    // not backticked here -- the self-reference trap this file's own scanned-surface
    // status makes real: a backticked example here would itself become a candidate)
    // plus a lone-CR blank line -- the shape that false-matches. Written as raw bytes
    // so the CR survives untouched through core.autocrlf's smudge filter.
    fs.writeFileSync(path.join(tmp, '.gitignore'), Buffer.from('scratchpad/\r\n\r\n', 'binary'));
    // A citation to a root that is ABSENT from disk and named by no pattern -- the
    // shape that reproduces. Under the bug this would be swallowed into a FALSE
    // "gitignored" FAIL instead of the silent out-of-scope skip it correctly gets.
    fs.appendFileSync(path.join(tmp, 'commands', 'stats.md'),
      NL + 'See `totally-fake-root/notes.md` for details.' + NL);

    const git = (args) => {
      const r = spawnSync('git', args, { cwd: tmp, env: { ...gitEnv(path.dirname(tmp)), ...sandboxVars(tmp + '-home') }, encoding: 'utf8', timeout: GIT_TIMEOUT_MS, killSignal: KILL });
      if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr || r.error?.message}`);
      return r.stdout;
    };
    git(['init', '-q', '-b', 'main']);
    git(['config', 'user.email', 'test@test.invalid']);
    git(['config', 'user.name', 'Test']);
    git(['config', 'commit.gpgsign', 'false']);
    git(['config', 'core.autocrlf', 'true']);
    git(['add', '-A']);
    git(['commit', '-q', '-m', 'baseline']);
    assert.ok(fs.readFileSync(path.join(tmp, '.gitignore'), 'utf8').includes('\r\n\r\n'),
      'the working-tree .gitignore must actually carry the lone-CR blank line');
    assert.ok(!fs.existsSync(path.join(tmp, 'totally-fake-root')),
      'the probed root must be genuinely absent -- that absence is what the false match depends on');

    // THE DISCRIMINATING PAIR, at the git level, on this exact fixture.
    const bare = spawnSync('git', ['check-ignore', '--stdin'], { cwd: tmp, env: { ...gitEnv(path.dirname(tmp)), ...sandboxVars(tmp + '-home') }, encoding: 'utf8', timeout: GIT_TIMEOUT_MS, killSignal: KILL, input: 'totally-fake-root/\n' });
    assert.equal(bare.status, 0,
      'RED: the bare feed must reproduce the false match on THIS fixture -- an absent, un-patterned root reported ignored');
    const probed = spawnSync('git', ['check-ignore', '--stdin'], { cwd: tmp, env: { ...gitEnv(path.dirname(tmp)), ...sandboxVars(tmp + '-home') }, encoding: 'utf8', timeout: GIT_TIMEOUT_MS, killSignal: KILL, input: 'totally-fake-root/.pointer-check-probe\n' });
    assert.equal(probed.status, 1, 'the injection-site feed correctly reports the SAME root as NOT ignored');

    // CONTROL: a genuinely-ignored root still matches under BOTH feeds -- the fix loses
    // no true positive.
    assert.equal(spawnSync('git', ['check-ignore', '--stdin'], { cwd: tmp, env: { ...gitEnv(path.dirname(tmp)), ...sandboxVars(tmp + '-home') }, encoding: 'utf8', timeout: GIT_TIMEOUT_MS, killSignal: KILL, input: 'scratchpad/\n' }).status, 0);
    assert.equal(spawnSync('git', ['check-ignore', '--stdin'], { cwd: tmp, env: { ...gitEnv(path.dirname(tmp)), ...sandboxVars(tmp + '-home') }, encoding: 'utf8', timeout: GIT_TIMEOUT_MS, killSignal: KILL, input: 'scratchpad/.pointer-check-probe\n' }).status, 0);

    // END-TO-END: the real gate, driven against this exact fixture, must still catch a
    // genuine gitignored citation and must NOT false-FAIL the absent, un-patterned one.
    fs.appendFileSync(path.join(tmp, 'commands', 'stats.md'), NL + 'Notes: `scratchpad/notes.md`.' + NL);
    const w = witness(tmp + '-home');
    const r = spawnSync(process.execPath, [...w.args, path.join(tmp, 'scripts', 'verify.mjs')], { cwd: tmp, env: { ...process.env, ...sandboxVars(tmp + '-home') }, encoding: 'utf8', timeout: VERIFY_TIMEOUT_MS, killSignal: KILL });
    assertSandboxed(w, tmp + '-home', 'the lone-CR end-to-end verify run');
    assert.match(r.stdout, /FAIL.*cites `scratchpad\/notes\.md`.*gitignored/,
      'the real gate, driven end-to-end against the lone-CR fixture, must still catch the genuinely-ignored citation');
    assert.doesNotMatch(r.stdout, /totally-fake-root/,
      'the real gate must never false-FAIL the absent, un-patterned root under the lone-CR fixture');
  } finally {
    removeTree(tmp + '-home');
    removeTree(tmp);
  }
});

// CWK-136: the gate's git-spawn census must refuse a git spawn whose env is process.env. The planted
// source is BUILT (this file is scanned by the census itself); the control proves the same tree, unplanted,
// passes, so the FAIL below is the plant and nothing else.
function censusTree(plant) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-census-'));
  for (const d of ['scripts', 'skills', 'hooks', 'plugin', 'plugin-src', '.claude-plugin', 'commands', 'agents', 'platform-configs']) {
    const src = path.join(root, d);
    if (fs.existsSync(src)) fs.cpSync(src, path.join(tmp, d), { recursive: true });
  }
  for (const f of ['README.md', 'CONTRIBUTING.md', 'SECURITY.md', 'PRIVACY.md', 'CHANGELOG.md', 'NOTICE']) {
    fs.copyFileSync(path.join(root, f), path.join(tmp, f));
  }
  if (plant) fs.writeFileSync(path.join(tmp, 'scripts', 'lib', 'zz-planted.mjs'), 'spawnSync(' + "'git'" + ", ['status'], { cwd: '.', env: process.env });" + NL);
  fs.copyFileSync(path.join(root, 'icon.png'), path.join(tmp, 'icon.png'));
  fs.cpSync(path.join(root, 'assets'), path.join(tmp, 'assets'), { recursive: true });
  return tmp;
}
// T-56b1-1: the dist is checked against a fresh build of source, file by file. A shipped file that a kept list did not name (an agent, the
// icon, a new reference) was never checked. distTree(plant) is the census tree with one planted defect; the control plants nothing.
function distTree(plant) {
  const tmp = censusTree(false);
  if (plant === 'missing') fs.rmSync(path.join(tmp, 'plugin', 'agents', 'cb-data.md'));
  if (plant === 'new-source') fs.writeFileSync(path.join(tmp, 'skills', 'coalboard', 'references', 'zz-new.md'), 'A new reference, with no build.' + NL);
  if (plant === 'extra') fs.copyFileSync(path.join(root, 'CONTRIBUTING.md'), path.join(tmp, 'plugin', 'CONTRIBUTING.md'));
  if (plant === 'no-build') fs.rmSync(path.join(tmp, 'icon.png'));
  if (plant === 'icon') { const f = path.join(tmp, 'plugin', 'icon.png'); const b = fs.readFileSync(f); b[0] ^= 0xff; fs.writeFileSync(f, b); }
  fs.mkdirSync(tmp + '-home', { recursive: true });
  return tmp;
}
test('T-56b1-1 RED-FIRST: a shipped agent missing from plugin/ makes the verify gate FAIL, naming the file', (t) => {
  const tmp = distTree('missing');
  t.after(() => removeTree(tmp));
  t.after(() => removeTree(tmp + '-home'));
  const r = runVerifyIn(tmp);
  assert.match(r.stdout, /FAIL plugin\/ dist equals a fresh build[^\n]*plugin\/agents\/cb-data\.md is missing/, r.stdout);
  assert.notEqual(r.status, 0, 'a shipped file that plugin/ lacks fails the gate');
});
test('T-56b1-1 RED-FIRST: a new source reference that nothing builds makes the verify gate FAIL, naming the file', (t) => {
  const tmp = distTree('new-source');
  t.after(() => removeTree(tmp));
  t.after(() => removeTree(tmp + '-home'));
  const r = runVerifyIn(tmp);
  assert.match(r.stdout, /FAIL plugin\/ dist equals a fresh build[^\n]*plugin\/skills\/coalboard\/references\/zz-new\.md is missing/, r.stdout);
  assert.notEqual(r.status, 0, 'a source file with no build in plugin/ fails the gate');
});
test('T-56b1-1 CONTROL (the orphan check already names it on the old gate too): plugin/icon.png with one byte changed FAILs, naming the file', (t) => {
  const tmp = distTree('icon');
  t.after(() => removeTree(tmp));
  t.after(() => removeTree(tmp + '-home'));
  const r = runVerifyIn(tmp);
  assert.match(r.stdout, /FAIL [^\n]*plugin\/icon\.png/, r.stdout);
  assert.notEqual(r.status, 0, 'a stale icon fails the gate');
});
test('T-56b1-1: a file in plugin/ that the build does not make FAILs, although the repository root holds the same file', (t) => {
  const tmp = distTree('extra');
  t.after(() => removeTree(tmp));
  t.after(() => removeTree(tmp + '-home'));
  const r = runVerifyIn(tmp);
  assert.match(r.stdout, /FAIL plugin\/ dist equals a fresh build[^\n]*plugin\/CONTRIBUTING\.md is not a file the build makes/, r.stdout);
  assert.notEqual(r.status, 0);
});
test('T-56b1-1: a build that throws is one named FAIL, and the temp folder is gone', (t) => {
  const tmp = distTree('no-build');
  t.after(() => removeTree(tmp));
  t.after(() => removeTree(tmp + '-home'));
  const r = runVerifyIn(tmp);
  assert.match(r.stdout, /FAIL plugin\/ dist equals a fresh build[^\n]*the build threw/, r.stdout);
  assert.notEqual(r.status, 0);
  const left = fs.readdirSync(tmp + '-home', { recursive: true }).map(String).filter((f) => f.includes('cb-dist-'));
  assert.deepEqual(left, [], 'no cb-dist- folder is left behind');
});
test('T-56b1-1 control: an unplanted tree has no finding from the fresh-build check', (t) => {
  const tmp = distTree(null);
  t.after(() => removeTree(tmp));
  t.after(() => removeTree(tmp + '-home'));
  const r = runVerifyIn(tmp);
  assert.doesNotMatch(r.stdout, /FAIL plugin\/ dist equals a fresh build/, r.stdout);
});
// 29bo (CWK3-001): plugin/README.md is the dist copy of plugin-src/README.md. Each RED-FIRST leg plants one defect in a copy of the tree and
// asserts the gate names it; the control proves an unplanted copy has no plugin README finding.
function docTree() {
  const tmp = censusTree(false);
  fs.mkdirSync(tmp + '-home', { recursive: true });
  return tmp;
}
function runVerifyIn(tmp) {
  const w = witness(tmp + '-home');
  const r = spawnSync(process.execPath, [...w.args, path.join(tmp, 'scripts', 'verify.mjs')], { cwd: tmp, env: { ...process.env, ...sandboxVars(tmp + '-home') }, encoding: 'utf8', timeout: VERIFY_TIMEOUT_MS, killSignal: KILL });
  assertSandboxed(w, tmp + '-home', 'the plugin README verify run');
  return r;
}
test('29bo RED-FIRST: a stale plugin/README.md makes the verify gate FAIL, naming the file', (t) => {
  const tmp = docTree();
  t.after(() => removeTree(tmp));
  t.after(() => removeTree(tmp + '-home'));
  fs.appendFileSync(path.join(tmp, 'plugin', 'README.md'), 'a stale line' + NL);
  const r = runVerifyIn(tmp);
  assert.match(r.stdout, /FAIL plugin\/README\.md is in sync.*plugin\/README\.md is stale vs plugin-src\/README\.md/, r.stdout);
  assert.notEqual(r.status, 0, 'a stale dist README fails the gate');
});
test('29bo RED-FIRST: a plugin-src README under 40 words makes the verify gate FAIL, stating the count', (t) => {
  const tmp = docTree();
  t.after(() => removeTree(tmp));
  t.after(() => removeTree(tmp + '-home'));
  const short = 'CoalBoard runs one short consensus board for a single task.' + NL; // 10 words
  fs.writeFileSync(path.join(tmp, 'plugin-src', 'README.md'), short);
  fs.writeFileSync(path.join(tmp, 'plugin', 'README.md'), short);
  const r = runVerifyIn(tmp);
  assert.match(r.stdout, /FAIL plugin\/README\.md is in sync.*plugin-src\/README\.md has 10 words outside code blocks; the directory minimum is 40/, r.stdout);
  assert.notEqual(r.status, 0, 'a thin plugin README fails the gate');
});
test('29bo RED-FIRST: a missing plugin/README.md makes the verify gate FAIL, naming the file', (t) => {
  const tmp = docTree();
  t.after(() => removeTree(tmp));
  t.after(() => removeTree(tmp + '-home'));
  fs.rmSync(path.join(tmp, 'plugin', 'README.md'), { force: true });
  const r = runVerifyIn(tmp);
  assert.match(r.stdout, /FAIL plugin\/README\.md is in sync.*plugin\/README\.md is missing/, r.stdout);
  assert.notEqual(r.status, 0, 'a missing dist README fails the gate');
});
test('29bo control: an unplanted tree has no plugin README finding', (t) => {
  const tmp = docTree();
  t.after(() => removeTree(tmp));
  t.after(() => removeTree(tmp + '-home'));
  const r = runVerifyIn(tmp);
  assert.doesNotMatch(r.stdout, /FAIL plugin\/README\.md/, r.stdout);
  assert.doesNotMatch(r.stdout, /FAIL plugin\/ dist has no orphan.*README/, r.stdout);
});
test('CWK-136 RED-FIRST: planting env: process.env on a git spawn makes the verify gate FAIL, naming the file', (t) => {
  const tmp = censusTree(true);
  t.after(() => removeTree(tmp));
  t.after(() => removeTree(tmp + '-home'));
  const w = witness(tmp + '-home');
  const r = spawnSync(process.execPath, [...w.args, path.join(tmp, 'scripts', 'verify.mjs')], { cwd: tmp, env: { ...process.env, ...sandboxVars(tmp + '-home') }, encoding: 'utf8', timeout: VERIFY_TIMEOUT_MS, killSignal: KILL });
  assertSandboxed(w, tmp + '-home', 'the census verify run');
  assert.match(r.stdout, /FAIL git spawn census: finding 1\/1: scripts\/lib\/zz-planted\.mjs:1 .*process\.env/);
  assert.notEqual(r.status, 0, 'a refused spawn fails the gate');
});
test('CWK-136 control: the same tree with nothing planted passes the census line', (t) => {
  const tmp = censusTree(false);
  t.after(() => removeTree(tmp));
  t.after(() => removeTree(tmp + '-home'));
  const w = witness(tmp + '-home');
  const r = spawnSync(process.execPath, [...w.args, path.join(tmp, 'scripts', 'verify.mjs')], { cwd: tmp, env: { ...process.env, ...sandboxVars(tmp + '-home') }, encoding: 'utf8', timeout: VERIFY_TIMEOUT_MS, killSignal: KILL });
  assertSandboxed(w, tmp + '-home', 'the census verify run');
  assert.match(r.stdout, /ok {3}git spawn census: every one of \d+ git spawn\(s\)/);
  assert.doesNotMatch(r.stdout, /FAIL git spawn census/);
});

// 30a class (i), red first: verify.mjs's own pointer gate, under a 1 ms git deadline (CB_VERIFY_GIT_TIMEOUT_MS, read only by this witness), must FAIL NAMING the timeout, never print the SKIPPED line as a pass.
const VERIFY_CLI = path.join(root, 'scripts', 'verify.mjs');
test('verify (30a class i): a git that runs past its deadline FAILs the pointer gate naming the timeout, and never reports it SKIPPED', () => {
  const r = spawnSync(process.execPath, [VERIFY_CLI], { cwd: root, encoding: 'utf8', env: { ...process.env, CB_VERIFY_GIT_TIMEOUT_MS: '1' }, timeout: 240000 });
  const out = r.stdout + r.stderr;
  assert.match(out, /FAIL pointer check[^\n]*timed out/, 'the timeout is a named FAIL: ' + out.slice(0, 800));
  assert.doesNotMatch(out, /SKIPPED this run/, 'a timeout is never the named skip');
  assert.match(r.stdout, /VERIFY: FAIL/);
});

// (i) control, passes on main: git ABSENT keeps the named SKIP (the one case the ruling leaves a skip).
test('verify (30a class i control): git absent keeps the named SKIP and the pointer gate does not FAIL', () => {
  const r = spawnSync(process.execPath, [VERIFY_CLI], { cwd: root, encoding: 'utf8', env: { PATH: '', SystemRoot: process.env.SystemRoot || '' }, timeout: 240000 });
  const out = r.stdout + r.stderr;
  assert.match(out, /SKIPPED this run/, out.slice(0, 800));
  assert.doesNotMatch(out, /FAIL pointer check/);
});

// (ii), red first: verify.mjs copied ALONE into an empty tree (no lib beside it) prints its own FAIL lines and the VERIFY summary, never a link-time crash.
test('verify (30a class ii): verify.mjs copied alone (no lib beside it) prints named FAIL lines and the summary, never ERR_MODULE_NOT_FOUND', () => {
  const sb = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-verify-alone-'));
  try {
    fs.mkdirSync(path.join(sb, 'scripts'));
    fs.copyFileSync(VERIFY_CLI, path.join(sb, 'scripts', 'verify.mjs'));
    const r = spawnSync(process.execPath, [path.join(sb, 'scripts', 'verify.mjs')], { cwd: sb, encoding: 'utf8', env: { ...process.env }, timeout: 240000 });
    const out = r.stdout + r.stderr;
    assert.equal(r.status, 1, out.slice(0, 800));
    assert.match(r.stdout, /^FAIL /m, 'a named FAIL line');
    assert.match(r.stdout, /VERIFY: FAIL/, 'the summary prints');
    assert.doesNotMatch(out, /ERR_MODULE_NOT_FOUND/);
  } finally { removeTree(sb); }
});
