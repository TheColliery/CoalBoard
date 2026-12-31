#!/usr/bin/env node
// CoalBoard test runner — the canonical gate suite. Enumerates EVERY test file
// explicitly and FAILS LOUD on drift in BOTH directions:
//   listed-but-missing — `node --test` silently ignores missing file args, and
//     the directory form is unreliable on Node 24 (MODULE_NOT_FOUND);
//   on-disk-but-unlisted — an orphan *.test.mjs would silently never run.
// Run by CI + manually alongside verify.mjs. Fail-loud CLI (not a hook).
//
// 09a: the roster runs through scripts/lib/test-suite.mjs and the canon scripts/lib/wave-run.mjs (BB-87): one `node --test --test-reporter=tap` child per file, the next
// admitted only while a fresh machine reading says BREATHE, and the suite is judged by the TAP the files print, never by an exit code alone (testing.md: a file that exits 0
// before its tests registered is VACUOUS and the run is red). The drift checks above live in test-suite.mjs and run first.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// The complete suite — keep in sync when adding a test (the orphan check fails the gate if you forget).
const TESTS = [
  'scripts/lib/lib.test.mjs',
  'scripts/lib/conductor.test.mjs',
  'scripts/lib/conductor-links.test.mjs',
  'scripts/lib/conductor-attended.test.mjs',
  'scripts/lib/no-home.test.mjs',
  'scripts/lib/configure-text.test.mjs',
  'scripts/lib/conductor-update-stamp.test.mjs',
  'scripts/lib/read-text.test.mjs',
  'scripts/lib/conductor-clamp.test.mjs',
  'scripts/lib/apply-target.test.mjs',
  'scripts/lib/shell-slot.test.mjs',
  'scripts/hooks-exec-form.test.mjs',
  'scripts/lib/ladder.test.mjs',
  'scripts/lib/dist-compare.test.mjs',
  'scripts/lib/config-keys.test.mjs',
  'scripts/lib/pointer-check.test.mjs',
  'scripts/lib/derive-roots.test.mjs',
  'scripts/lib/git-env.test.mjs',
  'scripts/lib/git-probes.test.mjs',
  'scripts/lib/git-env-census.test.mjs',
  'scripts/lib/git-spawn-room.test.mjs',
  'scripts/lib/node-options.test.mjs',
  'scripts/lib/clamp-prose.test.mjs',
  'scripts/lib/run-safety.test.mjs',
  'scripts/lib/load-set.test.mjs',
  'scripts/lib/gate3-exception.test.mjs',
  'scripts/lib/reference-inventory.test.mjs',
  'scripts/lib/dist-docs.test.mjs',
  'scripts/lib/ag-hooks.test.mjs',
  'scripts/lib/source-set.test.mjs',
  'scripts/lib/link-check.test.mjs',
  'scripts/lib/link-check-linear.test.mjs',
  'scripts/lib/code-span.test.mjs',
  'scripts/lib/release-shape.test.mjs',
  'scripts/lib/wave-run.test.mjs',
  'scripts/lib/test-suite.test.mjs',
  'scripts/lib/test-teardown.test.mjs',
  'scripts/lib/fable-consent.test.mjs',
  'scripts/lib/fable-consent-hook.test.mjs',
  'scripts/lib/repo-fs.test.mjs',
  'scripts/lib/agy-probe.test.mjs',
  'scripts/agy-validate.test.mjs',
  'scripts/secret-scan.test.mjs',
  'scripts/secret-scan-2.test.mjs',
  'scripts/secret-scan-3.test.mjs',
  'scripts/secret-gate.test.mjs',
  'scripts/secret-gate-2.test.mjs',
  'scripts/secret-gate-3.test.mjs',
  'scripts/secret-gate-4.test.mjs',
  'scripts/secret-gate-5.test.mjs',
  'scripts/release-notes.test.mjs',
  'scripts/verify-release-shape.test.mjs',
  'scripts/front-door-links.test.mjs',
  'scripts/configure.test.mjs',
  'scripts/configure-fable.test.mjs',
  'scripts/lib/project-widening.test.mjs',
  'scripts/lib/configure-migrate.test.mjs',
  'scripts/lib/configure-reader.test.mjs',
  'scripts/lib/configure-toctou.test.mjs',
  'scripts/lib/conductor-toctou.test.mjs',
  'scripts/lib/config-levels.test.mjs',
  'scripts/lib/project-root-owner.test.js',
  'scripts/verify.test.mjs',
];

// A finite clock (testing.md, Determinism): a hung test would otherwise hold a runner for the 6 h job default. The NUMBERS are this room's own, sized from its measured suite:
// TEST_TIMEOUT_MS is per test on Node 24 and later, but Node 22 applies it to the WHOLE file, and the canon's wave-run row (.github SKILL-REPO-PATTERN.md) asks for at least 120 s:
// its wave-run.test.mjs runs 46 to 57 s whole on a loaded box. The slowest single test here took 4.5 s (measured 2026-10-02). On 2026-11-18 the canon secret-gate test at .github 78c53e6 was cut at 120 s on all three Node 22 CI legs (duration_ms 120026.6 windows, 120109.8 ubuntu, 120026.9 macos); its local time alone is 97.3 s on Node 26, CI run 44299060104 (job 134783692932, windows node 22, commit 7e4ade4): the test step took 294 s and the job 318 s, so the file's own Node 22 time was above 120 s. The per-file print on d0cfb1f measured it (CI run 44311491675): windows node 22 185.4 s (job 134826564128), macos node 22 224.9 s (job 134826563429), ubuntu node 22 220.2 s (job 134826563450); node 24 48.4, 53.4 and 17.7 s. TEST_TIMEOUT_MS is 420000 (1.87x the worst, 224.9 s) and FILE_CLOCK_MS 480000 (2.13x; above the per-test clock, so the per-test clock answers first); SUITE_TIMEOUT_MS 600000 stays above the file clock, and the CI job's timeout-minutes 15 (900 s) stays above the suite deadline plus setup. Same-file siblings, reported by the zone chief (not measured from this room): CoalLedger and CoalMine were cut at 240 s; CoalGob runs it under 400 s and 480 s, CoalWash under 420 s, both green. FILE_CLOCK_MS ends ONE file at its own wall clock (its tree is killed and the file is FAIL; measured 2026-10-09 with 23 files
// in waves: the slowest file, secret-scan.test.mjs, took 51 s and the next, secret-gate.test.mjs, 40 s, measured 2026-10-09; test-suite.mjs prints each file's time since 29is), so a hang
// before the first test, which --test-timeout never reaches, no longer waits for the whole run. SUITE_TIMEOUT_MS 600000 bounds the whole run: about 2.8x the whole test step on windows node 22 (211 s, run 44311491675); every roster file runs inside it.
// The heap cap rides the child's NODE_OPTIONS (scripts/lib/node-options.mjs EXTENDS the caller's, except that a caller's cap above 2048 is replaced by 2048: the zone's ninth
// amendment, a runaway test child once took the box down), so every process a test starts inherits it.
const TEST_TIMEOUT_MS = 420000;
const FILE_CLOCK_MS = 480000;
const SUITE_TIMEOUT_MS = 600000;
// The fewest tests each roster file may report (testing.md; the canon's floors rule). Written by --write-floors from a green run and from no other run.
const FLOORS = path.join(repo, 'scripts', 'test-expect.json');

async function main() {
  // Imported inside main (node/runtime.md section 1): an absent lib is a clean message and a red exit, never a link-time stack.
  let nodeOptionsLib;
  let suite;
  let wave;
  try {
    nodeOptionsLib = await import(pathToFileURL(path.join(repo, 'scripts', 'lib', 'node-options.mjs')).href);
    suite = await import(pathToFileURL(path.join(repo, 'scripts', 'lib', 'test-suite.mjs')).href);
    wave = await import(pathToFileURL(path.join(repo, 'scripts', 'lib', 'wave-run.mjs')).href);
  } catch (e) {
    console.error(`test runner: cannot load its libraries (${e && e.code ? e.code : e.message}). Restore scripts/lib/node-options.mjs, test-suite.mjs and wave-run.mjs from git; the suite is not run without them.`);
    process.exitCode = 1;
    return;
  }
  const nodeOptions = nodeOptionsLib.childNodeOptions(process.env.NODE_OPTIONS);
  if (process.argv.includes('--print-child-options')) { console.log(nodeOptions); return; }
  // The outer clock (testing.md, every test run has a finite clock): this entry runs itself once more as a child and ends its whole tree at the deadline.
  const outer = wave.underOuterClock(import.meta.url, SUITE_TIMEOUT_MS + wave.OUTER_MARGIN_MS);
  if (outer) { process.exitCode = await outer; return; }
  // The floors are written from a green run, and by this flag alone; a run with the flag is judged by no floor (wave-run.mjs writeFloors).
  const writing = process.argv.includes('--write-floors');
  let floors;
  if (!writing) {
    try { floors = wave.readFloors(FLOORS); } catch (e) {
      console.error(`test runner: ${e && e.message ? e.message : 'the floors file cannot be read'}`);
      process.exitCode = 1;
      return;
    }
  }
  let written = null;
  const code = await suite.runSuite({
    repo,
    tests: TESTS,
    env: { ...process.env, NODE_OPTIONS: nodeOptions },
    limits: { heapMb: nodeOptionsLib.HEAP_CAP_MB, fileTimeoutMs: TEST_TIMEOUT_MS, fileClockMs: FILE_CLOCK_MS, deadlineMs: SUITE_TIMEOUT_MS },
    floors,
    onRun: writing ? (run) => { written = wave.writeFloors(FLOORS, run); for (const line of written.lines) console.log(line); } : undefined,
  });
  process.exitCode = written && !written.ok ? 1 : code;
}

main().catch((e) => { console.error(`test runner crashed: ${e && e.message ? e.message : 'error'}`); process.exitCode = 1; });
