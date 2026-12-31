// The room's test runner core (09a). scripts/test.mjs holds the ROSTER and its numbers and calls runSuite(); this file holds how the suite is judged.
//
// THE SUITE IS JUDGED BY THE TAP, NEVER BY AN EXIT CODE ALONE (testing.md, the TAP-names MUST; UMB2-026, measured on Node 24.19): a test file that calls process.exit(0)
// before its tests register prints "# pass 1" and exits 0, byte for byte like a real pass. So each file runs as its own `node --test --test-reporter=tap` child through
// the canon wave-run.mjs (BB-87, adopted by blob id from .github templates/overlay-coal-skill/), the next file admitted only while a FRESH machine reading says BREATHE
// (the first always runs), under the heap cap (NODE_OPTIONS, inherited by every process a test starts), a clock per test, an optional clock per file and a whole-run
// deadline that kills the tree. The EXPECTED NAME of a file is any test name of its own: a file whose only result line names the FILE itself is VACUOUS, its own status
// beside PASS, FAIL, SKIP and NOT-RUN, and the run is RED whatever the exit code was. The one summary line reconciles the five counts against the roster.
// THE FLOORS (09c): scripts/test-expect.json keeps the fewest tests each roster file may report, one per file; runSuite hands them to runWaves (the canon's rule:
// written by --write-floors from a green run only, never lowered). A file that reports fewer ends RED, so a test that exits 0 after another test passed, or a test
// taken out, is seen. Not seen by a floor: a test swapped for another while the file keeps its count; a floors map that does not match the roster is refused by runWaves.
//
// EVERY ROSTER FILE RUNS IN A WAVE, under the whole-run deadline (09b): the canon wave-run.test.mjs used to fail inside a wave (its recorder child inherited the stdout-sync
// preload) and the room ran it SOLO, one at a time after the waves and outside the deadline; the re-adopted canon (K3, .github aea4db7) passes under the runner, so the
// solo path is gone and no file runs outside the deadline.
//
// DRIFT STAYS LOUD IN BOTH DIRECTIONS, before anything runs: a listed file that is missing (node --test would ignore it or fail late), and an on-disk *.test.mjs that the
// roster does not list (it would silently never run). Node builtins plus ./wave-run.mjs only (Phoenix #2).
import fs from 'node:fs';
import path from 'node:path';
import { runWaves, skippedLines, STATUS } from './wave-run.mjs';

// The roster against the disk, both directions. Returns the problems (empty = in sync).
export function driftProblems(repo, tests, dirs = ['scripts', 'scripts/lib']) {
  const problems = [];
  const missing = tests.filter((t) => !fs.existsSync(path.join(repo, t)));
  if (missing.length) problems.push(`${missing.length} listed test file(s) MISSING — ${missing.join(', ')}`);
  const onDisk = [];
  for (const dir of dirs) {
    const full = path.join(repo, dir);
    if (!fs.existsSync(full)) continue;
    for (const f of fs.readdirSync(full)) if (f.endsWith('.test.mjs') || f.endsWith('.test.js')) onDisk.push(`${dir}/${f}`);
  }
  const orphans = onDisk.filter((f) => !tests.includes(f));
  if (orphans.length) problems.push(`${orphans.length} on-disk test(s) NOT in the suite — ${orphans.join(', ')}. Add to scripts/test.mjs.`);
  return problems;
}

// Run the roster. `limits` is { heapMb, fileTimeoutMs, deadlineMs, fileClockMs? }: the room's numbers, never defaulted here. Returns the exit code (0 green, 1 red).
// `floors` (the test-expect.json map, or undefined to judge no floor) goes to runWaves; `onRun(run)`, when given, sees the whole run once it has ended (test.mjs writes the floors from it).
export async function runSuite({ repo, tests, limits, env = process.env, serial = false, floors, onRun, out = console.log, err = console.error }) {
  const problems = driftProblems(repo, tests);
  if (problems.length) {
    for (const p of problems) err(`test runner: ${p}`);
    return 1;
  }
  // Per-file wall time (29is): the canon runWaves reports each file's start and exit; the room times a file here and prints it as the file finishes,
  // so a CI log names the slowest file (a passing file prints no time of its own).
  const started = new Map();
  const onEvent = (ev) => {
    if (ev.type === 'start') started.set(ev.file, Date.now());
    else if (ev.type === 'exit' && started.has(ev.file)) out(`time ${ev.file} ${((Date.now() - started.get(ev.file)) / 1000).toFixed(1)} s`);
  };
  let run;
  try {
    run = await runWaves({ files: tests, cwd: repo, env, serial, onEvent, floors, ...limits });
  } catch (e) {
    err(`test runner: the suite did not run — ${e && e.message ? e.message : 'error'}`);
    return 1;
  }
  if (onRun) onRun(run);
  for (const r of run.results) {
    if (r.status === STATUS.PASS || r.status === STATUS.SKIP) continue;
    out(`${r.status} ${r.name}: ${r.reason}`);
    if (r.stdout || r.stderr) err(`--- ${r.name} (${r.status}) ---\n${r.stdout ?? ''}${r.stderr ?? ''}`);
  }
  for (const line of skippedLines(run.results)) out(line);
  out(run.summary.line);
  return run.exitCode;
}
