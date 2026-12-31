// scripts/lib/test-suite.mjs is the room's test runner core (09a): scripts/test.mjs enumerates the roster and hands it to the canon wave-run.mjs, and the suite is judged by the
// TAP the files print, never by an exit code alone (testing.md: a gate judges a run by the TAP test names it expects). Hermetic: the roster is a temp repository of fixture files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { driftProblems, runSuite } from './test-suite.mjs';
import { writeFloors } from './wave-run.mjs';

const LIMITS = { heapMb: 512, fileTimeoutMs: 20000, deadlineMs: 60000 };

// A test file started from here gets this process's environment minus every GIT_ name: under a commit hook the
// parent carries GIT_DIR and GIT_INDEX_FILE, and a child that runs git would write into the repository being committed.
function noGitEnv() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^GIT_/i.test(k)) delete env[k];
  return env;
}

test('a test file started from this file gets no GIT_ name, even when this process has one', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ts-gitenv-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const probe = path.join(dir, 'probe.mjs');
  fs.writeFileSync(probe, "process.stdout.write(Object.keys(process.env).filter((k) => /^GIT_/i.test(k)).join(','));\n");
  const prev = process.env.GIT_DIR;
  process.env.GIT_DIR = dir;
  t.after(() => { if (prev === undefined) delete process.env.GIT_DIR; else process.env.GIT_DIR = prev; });
  const r = spawnSync(process.execPath, [probe], { encoding: 'utf8', timeout: 30000, env: noGitEnv() });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '', 'the child was handed no GIT_ name');
});
const FILES = {
  'ok.test.mjs': "import { test } from 'node:test';\ntest('real check', () => {});\n",
  'bad.test.mjs': "import { test } from 'node:test'; import assert from 'node:assert/strict';\ntest('bad one', () => assert.equal(1, 2));\n",
  // exits 0 before a test registers: the runner prints "# pass 1" and exits 0, byte for byte like a pass (Node 24.19, UMB2-026)
  'vacuous.test.mjs': "import { test } from 'node:test';\nprocess.exit(0);\ntest('never registered', () => {});\n",
  // a real pass beside a skipped leg: green, and the skipped leg must be NAMED before the summary (29da, the canon wave-run's skippedLines)
  'skip.test.mjs': "import { test } from 'node:test';\ntest('real check', () => {});\ntest('a skipped leg', { skip: 'capability probe' }, () => {});\n",
};

function repoWith(t, names, extraOnDisk = []) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-test-suite-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  fs.mkdirSync(path.join(repo, 'scripts', 'lib'), { recursive: true });
  for (const n of [...names, ...extraOnDisk]) fs.writeFileSync(path.join(repo, 'scripts', n), FILES[n.split('/').pop()] ?? FILES['ok.test.mjs']);
  return repo;
}
async function suite(repo, tests) {
  const out = [];
  const err = [];
  const code = await runSuite({ repo, tests, limits: LIMITS, serial: true, out: (s) => out.push(s), err: (s) => err.push(s) });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

test('each file prints its own wall time, so a CI log shows the slowest file', async (t) => {
  const repo = repoWith(t, ['ok.test.mjs', 'skip.test.mjs']);
  const r = await suite(repo, ['scripts/ok.test.mjs', 'scripts/skip.test.mjs']);
  assert.equal(r.code, 0, r.out + r.err);
  assert.match(r.out, /^time scripts\/ok\.test\.mjs \d+\.\d s$/m);
  assert.match(r.out, /^time scripts\/skip\.test\.mjs \d+\.\d s$/m);
});

test('a roster of passing files is green: exit 0, one summary line reconciled against the roster', async (t) => {
  const repo = repoWith(t, ['ok.test.mjs']);
  const r = await suite(repo, ['scripts/ok.test.mjs']);
  assert.equal(r.code, 0, r.out + r.err);
  assert.match(r.out, /wave-run: 1 file · pass 1 · fail 0 .* reconciled 1 of 1 — GREEN/);
});

test('RED-FIRST 09a: a file that exits 0 before its tests registered is VACUOUS and the suite is RED, whatever its exit code says', async (t) => {
  const repo = repoWith(t, ['ok.test.mjs', 'vacuous.test.mjs']);
  // the premise: run alone, the vacuous file exits 0 and prints a pass line, exactly what an exit-code gate would believe
  const alone = spawnSync(process.execPath, ['--test', 'scripts/vacuous.test.mjs'], { cwd: repo, encoding: 'utf8', timeout: 30000, env: noGitEnv() });
  assert.equal(alone.status, 0, 'precondition: the vacuous fixture exits 0 on its own');
  const r = await suite(repo, ['scripts/ok.test.mjs', 'scripts/vacuous.test.mjs']);
  assert.equal(r.code, 1, 'a vacuous file turns the suite red');
  assert.match(r.out, /VACUOUS scripts\/vacuous\.test\.mjs: /);
  assert.match(r.out, /pass 1 · fail 0 .* vacuous 1 \(scripts\/vacuous\.test\.mjs\) .* RED/);
});

test('29da RED-FIRST: a run with a skipped test prints SKIPPED <file>: <JSON name> before the summary line, and stays green', async (t) => {
  const repo = repoWith(t, ['skip.test.mjs']);
  const r = await suite(repo, ['scripts/skip.test.mjs']);
  assert.equal(r.code, 0, r.out + r.err);
  const lines = r.out.split('\n');
  const named = lines.findIndex((l) => l === 'SKIPPED scripts/skip.test.mjs: "a skipped leg"');
  const summary = lines.findIndex((l) => /^wave-run: /.test(l));
  assert.ok(named >= 0, 'the skipped leg is named: ' + r.out);
  assert.ok(summary > named, 'the SKIPPED line comes before the summary line: ' + r.out);
});

test('a failing file is red and named; the green file beside it is still counted', async (t) => {
  const repo = repoWith(t, ['ok.test.mjs', 'bad.test.mjs']);
  const r = await suite(repo, ['scripts/ok.test.mjs', 'scripts/bad.test.mjs']);
  assert.equal(r.code, 1);
  assert.match(r.out, /FAIL scripts\/bad\.test\.mjs: not ok: bad one/);
  assert.match(r.out, /pass 1 · fail 1 \(scripts\/bad\.test\.mjs\)/);
});

test('drift is loud in BOTH directions and nothing runs: a listed file that is missing, and a test on disk that is not listed', async (t) => {
  const repo = repoWith(t, ['ok.test.mjs'], ['lib/extra.test.mjs']);
  const missing = await suite(repo, ['scripts/ok.test.mjs', 'scripts/gone.test.mjs', 'scripts/lib/extra.test.mjs']);
  assert.equal(missing.code, 1);
  assert.match(missing.err, /test runner: 1 listed test file\(s\) MISSING — scripts\/gone\.test\.mjs/);
  assert.equal(missing.out, '', 'no summary: the suite did not run');
  const orphan = await suite(repo, ['scripts/ok.test.mjs']);
  assert.equal(orphan.code, 1);
  assert.match(orphan.err, /test runner: 1 on-disk test\(s\) NOT in the suite — scripts\/lib\/extra\.test\.mjs\. Add to scripts\/test\.mjs\./);
  assert.deepEqual(driftProblems(repo, ['scripts/ok.test.mjs', 'scripts/lib/extra.test.mjs']), []);
});

test('a file that reports fewer tests than its floor turns the suite RED and names the floor', async (t) => {
  const repo = repoWith(t, ['ok.test.mjs']);
  const out = [];
  const err = [];
  const code = await runSuite({ repo, tests: ['scripts/ok.test.mjs'], limits: LIMITS, serial: true, floors: { 'scripts/ok.test.mjs': 2 }, out: (s) => out.push(s), err: (s) => err.push(s) });
  assert.equal(code, 1, out.join('\n') + err.join('\n'));
  assert.match(out.join('\n'), /^FAIL scripts\/ok\.test\.mjs: reported 1 test\(s\), under its floor of 2: /m);
});

test('a run that is not green writes no floors: the floors file keeps its bytes when the run is red', async (t) => {
  const repo = repoWith(t, ['ok.test.mjs', 'vacuous.test.mjs']);
  const floorsFile = path.join(repo, 'scripts', 'test-expect.json');
  const before = JSON.stringify({ floors: { 'scripts/ok.test.mjs': 1, 'scripts/vacuous.test.mjs': 1 } }) + '\n';
  fs.writeFileSync(floorsFile, before);
  let run = null;
  const code = await runSuite({ repo, tests: ['scripts/ok.test.mjs', 'scripts/vacuous.test.mjs'], limits: LIMITS, serial: true, onRun: (r) => { run = r; }, out: () => {}, err: () => {} });
  assert.equal(code, 1, 'the vacuous file makes the run red');
  assert.ok(run, 'onRun saw the run');
  const w = writeFloors(floorsFile, run);
  assert.equal(w.ok, false);
  assert.equal(fs.readFileSync(floorsFile, 'utf8'), before, 'the floors file is unchanged');
});
