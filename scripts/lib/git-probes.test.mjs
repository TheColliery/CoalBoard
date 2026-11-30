// 30a-rev2 MEDIUM-1 and LOW-1: the git children verify and link-check start, and the deadline that bounds them.
// Every child here runs under a 1 ms deadline, which a git process cannot meet, so the timeout branch is the one exercised.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { gitLsFilesTracked, gitCheckIgnoreStdin, gitDeadlineMs, trackedStateOf, resolveTracked } from './git-probes.mjs';
import { gitEnv } from './git-env.mjs';
import { removeTree } from './test-teardown.mjs';

const NAMED = 30000;

test('30a LOW-1: an override may only shorten the named deadline (1e15 and junk fall back)', () => {
  assert.equal(gitDeadlineMs(undefined), NAMED);
  assert.equal(gitDeadlineMs(''), NAMED);
  assert.equal(gitDeadlineMs('0'), NAMED);
  assert.equal(gitDeadlineMs('-5'), NAMED);
  assert.equal(gitDeadlineMs('abc'), NAMED);
  assert.equal(gitDeadlineMs('1e15'), NAMED, 'a huge value must not lift the deadline');
  assert.equal(gitDeadlineMs('45000'), NAMED, 'a larger value must not lift the deadline');
  assert.equal(gitDeadlineMs('1'), 1, 'a smaller value shortens it');
});

test('30a MEDIUM-1: a failed ls-files is read by its own shape: exit 1 is the only file state; every other failure names itself', () => {
  assert.equal(trackedStateOf({ status: 1 }, true), 'untracked');
  assert.equal(trackedStateOf({ status: 1 }, false), 'missing');
  assert.equal(trackedStateOf({ status: 128 }, true), 'failed', 'a not-a-repository failure is never a file state');
  assert.equal(trackedStateOf({ code: 'ENOENT' }, true), 'failed');
  assert.equal(trackedStateOf({ code: 'ETIMEDOUT', signal: 'SIGKILL' }, true), 'timeout');
  assert.equal(trackedStateOf({ signal: 'SIGTERM', status: null }, true), 'killed', 'a signal kill is named as a kill (LOW-2)');
});

test('30a MEDIUM-1: a tracked file resolves tracked, an untracked one untracked, a missing one missing, and a deadline timeout', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-probes-'));
  t.after(() => removeTree(root));
  const env = { ...gitEnv(path.dirname(root)) };
  execFileSync('git', ['init', '--quiet'], { cwd: root, env, timeout: 20000 });
  fs.writeFileSync(path.join(root, 'a.txt'), 'a\n');
  fs.writeFileSync(path.join(root, 'b.txt'), 'b\n');
  execFileSync('git', ['add', 'a.txt'], { cwd: root, env, timeout: 20000 });
  assert.equal(resolveTracked(root, 'a.txt', NAMED, path.dirname(root)), 'tracked');
  assert.equal(resolveTracked(root, 'b.txt', NAMED, path.dirname(root)), 'untracked');
  assert.equal(resolveTracked(root, 'nope.txt', NAMED, path.dirname(root)), 'missing');
  assert.equal(resolveTracked(root, 'a.txt', 1, path.dirname(root)), 'timeout', 'a deadline is never a file state');
});

test('30a MEDIUM-1 (G1): the ls-files child carries its deadline and throws ETIMEDOUT when it passes', () => {
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-probes-g1-'));
  try {
    assert.throws(() => gitLsFilesTracked(plain, 'x', 1, path.dirname(plain)), (e) => e.code === 'ETIMEDOUT');
  } finally { removeTree(plain); }
});

test('30a MEDIUM-1 (G3): the check-ignore child carries its deadline and reports ETIMEDOUT when it passes', () => {
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-probes-g3-'));
  try {
    const r = gitCheckIgnoreStdin(plain, 'a/.pointer-check-probe\n', 1, path.dirname(plain));
    assert.equal(r.error && r.error.code, 'ETIMEDOUT');
  } finally { removeTree(plain); }
});
