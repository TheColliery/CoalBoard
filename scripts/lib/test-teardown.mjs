// Dev-only test helper (16e, CWK2-041): the TEARDOWN removal of a temp project that ran git. scripts/ never reaches plugin/ (build-plugin.mjs copies skills, hooks,
// commands, agents, plugin.json and the plugin README only), so nothing here ships; the shipped code never imports it.
//
// THE CLASS. Windows refuses to remove a directory a live process holds as its cwd. When spawnSync kills Git for Windows' launcher (cmd\git.exe) on a timeout,
// on ENOBUFS, or on a stdin error, the real git.exe the launcher started lives on with its cwd inside the test project, and spawnSync cannot wait for a
// grandchild. A plain fs.rmSync in the test's teardown then raises EBUSY or EPERM (CI: windows-latest, where the launcher is first on PATH; this box finds the
// real git first and never shows it). The cure is CoalWash's removeTree (v1.12.4, CoalWorks/CoalWash/scripts/lib/test-plan.mjs): fresh rmSync calls, retried
// on a hold code until a budget, then a throw so a real leak stays loud. Its three readings are cited by path, not pasted here:
//   - the witness and the linger time (2.9-7.6 s, n=6): CoalWash scratchpad/14a, e63-witness.out and e63-linger.out, in the "Fire 63" section of
//     CoalWorks/CoalWash/scratchpad/r15/build.return.md;
//   - why node's own { maxRetries, retryDelay } is not the instrument (it waits for one holding shape and not another): e63-retryopt-2.out, e63-rmprobe.out;
//   - the held-cwd red and green: test-plan.test.mjs in CoalWash, and scripts/lib/test-teardown.test.mjs here.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const TEARDOWN_BUDGET_MS = 30000; // about 4x the longest linger CoalWash measured (7,639 ms), inside the per-test clock of scripts/test.mjs
export const TEARDOWN_POLL_MS = 100;
const HELD = new Set(['EBUSY', 'EPERM', 'ENOTEMPTY']);

// rm, now and wait are injectable so the budget and the code split are testable on every platform with no wall time (T-16e-2); the defaults are the real call, the
// real clock and a real synchronous wait, so the helper behaves as before.
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); // a synchronous wait: teardowns run in finally blocks and t.after alike
// 29gl containment, 61b1 rule: THE PATH THAT IS CHECKED IS THE PATH THAT IS DELETED. The target is judged as the system reads it, never through path.resolve,
// which collapses link/.. as text while the system follows the link. An absolute target is used as written; a relative one is joined as text to the working
// folder. fs.realpathSync.native follows a link the target runs through or is, so a link is judged by where it points. Where a folder does not exist the walk
// steps up to the nearest folder that does and re-appends the missing tail. The walk steps up on ENOENT only: a spelling the system refuses because a part
// that must be a folder is a file (ENOTDIR, e.g. a file name with a trailing separator) is refused here too, never reduced to that file. A '..' never
// reaches that tail: assertNoDotDot refuses it first. The real path this returns is the one removeTree deletes. A refusal throws and deletes nothing.
function resolveForContainment(target) {
  let probe = path.isAbsolute(target) ? target : process.cwd() + path.sep + target;
  const rest = [];
  for (;;) {
    try { const real = fs.realpathSync.native(probe); return rest.length ? path.join(real, ...rest) : real; } catch (e) {
      const parent = path.dirname(probe);
      if (e.code !== 'ENOENT' || parent === probe) throw e;
      rest.unshift(path.basename(probe));
      probe = parent;
    }
  }
}
// 61b1: a '..' segment is refused before any path is judged. Measured on this Windows box (2026-12-20): realpath.native of R\missing\..\kept returns R\kept,
// so the spelling would be judged one way there and another way where the system follows a link. A caller names the folder itself; path.join, which every
// caller uses, has already removed a '..' it could collapse.
function assertNoDotDot(dir) {
  if (dir.split(/[\\/]/).includes('..')) throw new Error(`removeTree refused: target "${dir}" has a ".." segment; name the folder itself; nothing was deleted`);
}
// Returns the real path it checked; removeTree deletes that path and no other spelling of it.
function assertInsideRoot(dir, root) {
  if (typeof dir !== 'string' || dir === '') throw new Error(`removeTree refused: target "${dir}" is not a non-empty path (root "${root}"); nothing was deleted`);
  assertNoDotDot(dir);
  let rootReal;
  let targetReal;
  try { rootReal = fs.realpathSync.native(root); } catch (e) { throw new Error(`removeTree refused: root "${root}" cannot be resolved (target "${dir}"); nothing was deleted`, { cause: e }); }
  try { targetReal = resolveForContainment(dir); } catch (e) { throw new Error(`removeTree refused: target "${dir}" cannot be resolved (root "${root}"); nothing was deleted`, { cause: e }); }
  const rel = path.relative(rootReal, targetReal);
  if (rel === '' || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new Error(`removeTree refused: target "${dir}" resolves to "${targetReal}", which is not strictly inside root "${root}"; nothing was deleted`);
  }
  return targetReal;
}

export function removeTree(dir, { budgetMs = TEARDOWN_BUDGET_MS, pollMs = TEARDOWN_POLL_MS, rm = fs.rmSync, now = Date.now, wait = sleepSync, root = os.tmpdir() } = {}) {
  const target = assertInsideRoot(dir, root);
  const until = now() + budgetMs;
  for (;;) {
    try { rm(target, { recursive: true, force: true }); return; } catch (e) {
      if (!(e && HELD.has(e.code)) || now() >= until) throw e; // another code is a real error at once; a hold past the budget is a real leak
      wait(pollMs);
    }
  }
}
