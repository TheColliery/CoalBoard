// 63b20 Part C: the update-check stamp and the spelled values, observed through the real conductor source (hooks/coalboard-conductor.js).
// Hermetic spawn tests (hooks-safety section 7): a sandboxed HOME and temp, exit 0, stderr empty, and the state effect on the stamp file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { removeTree } from './test-teardown.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const HOOK = path.join(repo, 'hooks', 'coalboard-conductor.js');
const DUE = /self-update due/;
const DAY_MS = 86400000;

function sandbox(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-conductor-stamp-'));
  t.after(() => removeTree(dir));
  const home = path.join(dir, 'home');
  const proj = path.join(dir, 'proj');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(proj, { recursive: true });
  return { dir, home, proj };
}

function env(sb) {
  const e = { ...process.env };
  for (const k of Object.keys(e)) if (k.startsWith('CLAUDE_')) delete e[k];
  Object.assign(e, { HOME: sb.home, USERPROFILE: sb.home, TEMP: sb.dir, TMP: sb.dir, TMPDIR: sb.dir, CLAUDE_PROJECT_DIR: sb.proj });
  return e;
}

function startLine(sb) {
  return spawnSync(process.execPath, [HOOK], {
    cwd: sb.proj, env: env(sb), input: JSON.stringify({ hook_event_name: 'SessionStart' }), encoding: 'utf8', timeout: 30000,
  });
}

function assertClean(r) {
  assert.equal(r.status, 0, `exit 0, got ${r.status}: ${r.stderr}`);
  assert.equal(r.stderr, '', 'no stderr');
}

function stampPath(sb) { return path.join(sb.home, '.claude', 'coal', 'coalboard', 'update-check'); }

function writeGlobal(sb, cfg) {
  fs.mkdirSync(path.join(sb.home, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(sb.home, '.claude', '.coalboard.json'), JSON.stringify(cfg));
}

test('a stamp dated after now is no stamp: the check is due and the stamp is rewritten to now', (t) => {
  const sb = sandbox(t);
  fs.mkdirSync(path.dirname(stampPath(sb)), { recursive: true });
  fs.writeFileSync(stampPath(sb), String(Date.now() + 10 * DAY_MS));
  const before = Date.now();
  const r = startLine(sb);
  assertClean(r);
  assert.match(r.stdout, DUE);
  const written = Number(fs.readFileSync(stampPath(sb), 'utf8').trim());
  assert.ok(written >= before && written <= Date.now(), `stamp rewritten to now, got ${written}`);
});

test('a stamp that cannot be written prints no self-update line', (t) => {
  const sb = sandbox(t);
  // A file where the coal namespace folder must go: the stamp's own folder can never be created.
  fs.mkdirSync(path.join(sb.home, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(sb.home, '.claude', 'coal'), 'not a folder');
  const r = startLine(sb);
  assertClean(r);
  assert.doesNotMatch(r.stdout, DUE);
  assert.doesNotMatch(r.stdout, /the hook only scheduled it/);
});

test('an updateMode written with stray spaces and capitals reads as its word: off', (t) => {
  const sb = sandbox(t);
  writeGlobal(sb, { updateMode: ' Off ' });
  const r = startLine(sb);
  assertClean(r);
  assert.doesNotMatch(r.stdout, DUE);
  assert.equal(fs.existsSync(stampPath(sb)), false, 'no stamp is written when the check is off');
});
