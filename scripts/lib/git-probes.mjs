// 30a class (i) and (iv): the git children the verify gate and the link gate start. They live in ONE lib, where gitEnv() is a static import the
// git spawn census can read, and each gate loads this file dynamically inside the section that uses it (node/runtime.md section 1). Every call
// carries the deadline its caller passes (a NAMED value there), and a call returns git's answer or THROWS; deciding what a failure means is the
// caller's job, and nothing here turns a failure into a file state or a skip.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { gitEnv } from './git-env.mjs';

// LOW-1 (30a-rev2): an environment override may only SHORTEN the named default. A huge value would lift the deadline in practice, so it is capped.
export function gitDeadlineMs(override, named = 30000) {
  const n = Number(override);
  return Number.isFinite(n) && n > 0 ? Math.min(n, named) : named;
}

// `git ls-files --error-unmatch -- <rel>`: exit 0 = tracked; exit 1 = git's own "not tracked"; anything else throws.
export function gitLsFilesTracked(root, rel, timeoutMs, ceiling) {
  return execFileSync('git', ['ls-files', '--error-unmatch', '--', rel], { cwd: root, stdio: 'pipe', env: gitEnv(ceiling), timeout: timeoutMs, killSignal: 'SIGKILL' });
}

// MEDIUM-1 (30a-rev2): the one place a failed `ls-files` becomes a verdict. Exit 1 is git's "not tracked" and is the only file state; a deadline,
// a kill, a missing git and any other status each name themselves and are never read as a file.
export function trackedStateOf(err, exists) {
  if (err.code === 'ETIMEDOUT') return 'timeout';
  if (err.signal) return 'killed';
  if (err.status === 1) return exists ? 'untracked' : 'missing';
  return 'failed';
}

// The tracked verdict for one path: 'tracked', or the file state (untracked, missing) git answered, or the fault (timeout, killed, failed).
export function resolveTracked(root, rel, timeoutMs, ceiling) {
  try {
    gitLsFilesTracked(root, rel, timeoutMs, ceiling);
    return 'tracked';
  } catch (e) {
    return trackedStateOf(e, existsSync(path.join(root, rel)));
  }
}

// `git ls-files *.md`: the tracked markdown, newline-separated text.
export function gitLsTrackedMarkdown(root, timeoutMs) {
  return execFileSync('git', ['ls-files', '*.md'], { cwd: root, encoding: 'utf8', env: gitEnv(), timeout: timeoutMs, killSignal: 'SIGKILL' });
}

// `git check-ignore --stdin` over the newline-joined `input`: the raw spawn result, for the caller's classifier (pointer-check.mjs).
export function gitCheckIgnoreStdin(root, input, timeoutMs, ceiling) {
  return spawnSync('git', ['check-ignore', '--stdin'], { cwd: root, encoding: 'utf8', input, env: gitEnv(ceiling), timeout: timeoutMs, killSignal: 'SIGKILL' });
}
