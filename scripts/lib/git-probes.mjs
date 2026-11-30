// 30a class (i) and (iv): the git children the verify gate and the link gate start. They live in ONE lib, where gitEnv() is a static import the
// git spawn census can read, and each gate loads this file dynamically inside the section that uses it (node/runtime.md section 1). Every call
// carries the deadline its caller passes (a NAMED value there), and a call returns git's answer or THROWS; deciding what a failure means is the
// caller's job, and nothing here turns a failure into a file state or a skip.
import { execFileSync, spawnSync } from 'node:child_process';
import { gitEnv } from './git-env.mjs';

// `git ls-files --error-unmatch -- <rel>`: exit 0 = tracked; exit 1 = git's own "not tracked"; anything else throws.
export function gitLsFilesTracked(root, rel, timeoutMs, ceiling) {
  return execFileSync('git', ['ls-files', '--error-unmatch', '--', rel], { cwd: root, stdio: 'pipe', env: gitEnv(ceiling), timeout: timeoutMs, killSignal: 'SIGKILL' });
}

// `git ls-files *.md`: the tracked markdown, newline-separated text.
export function gitLsTrackedMarkdown(root, timeoutMs) {
  return execFileSync('git', ['ls-files', '*.md'], { cwd: root, encoding: 'utf8', env: gitEnv(), timeout: timeoutMs, killSignal: 'SIGKILL' });
}

// `git check-ignore --stdin` over the newline-joined `input`: the raw spawn result, for the caller's classifier (pointer-check.mjs).
export function gitCheckIgnoreStdin(root, input, timeoutMs, ceiling) {
  return spawnSync('git', ['check-ignore', '--stdin'], { cwd: root, encoding: 'utf8', input, env: gitEnv(ceiling), timeout: timeoutMs, killSignal: 'SIGKILL' });
}
