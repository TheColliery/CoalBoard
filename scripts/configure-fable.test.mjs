// Hermetic spawn tests for the fableConsent refusal in scripts/configure.mjs (62b1, step 2). The real CLI runs as a child in a sandbox
// HOME that is a real ancestor of the project folder; the temp root is os.tmpdir(), never the live git tree. Every folder here is made
// with mkdtempSync and removed in t.after.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { removeTree } from './lib/test-teardown.mjs';

const ROOM = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOM, 'scripts', 'configure.mjs');
const REFUSAL = 'refused: a project file may only set fableConsent to ask or never';
const GLOBAL_CMD = 'node scripts/configure.mjs --global --fableConsent always';

function sandbox(t) {
  const home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'cb-fable-home-')));
  t.after(() => removeTree(home));
  const proj = path.join(home, 'project');
  fs.mkdirSync(proj);
  fs.mkdirSync(path.join(home, 'tmp'));
  return { home, proj };
}
function env(home) {
  const tmp = path.join(home, 'tmp');
  return { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, HOME: home, USERPROFILE: home, TMPDIR: tmp, TMP: tmp, TEMP: tmp };
}
function run(args, { home, proj }, cwd = proj) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', env: env(home), timeout: 20000 });
}
const PROJECT_FILE = (proj) => path.join(proj, '.claude', 'coal', 'coalboard.json');
const GLOBAL_FILE = (home) => path.join(home, '.claude', '.coalboard.json');

test('fableConsent always in a PROJECT file (--fableConsent): refused, exit 1, the file is byte-unchanged', (t) => {
  const sb = sandbox(t);
  const target = PROJECT_FILE(sb.proj);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, '{"rigor": "standard"}\n');
  const before = fs.readFileSync(target, 'utf8');
  const r = run(['--fableConsent', 'always'], sb);
  assert.equal(r.status, 1);
  assert.ok(r.stderr.includes(REFUSAL), 'the refusal sentence is printed');
  assert.equal(fs.readFileSync(target, 'utf8'), before);
});

test('fableConsent always in a PROJECT file, given as --fable: refused the same way', (t) => {
  const sb = sandbox(t);
  const r = run(['--fable', 'always'], sb);
  assert.equal(r.status, 1);
  assert.ok(r.stderr.includes(REFUSAL));
  assert.equal(fs.existsSync(PROJECT_FILE(sb.proj)), false, 'no project file is created');
});

test('fableConsent ask in a PROJECT file is still written', (t) => {
  const sb = sandbox(t);
  const r = run(['--fableConsent', 'ask'], sb);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(fs.readFileSync(PROJECT_FILE(sb.proj), 'utf8')).fableConsent, 'ask');
});

test('fableConsent never in a PROJECT file is still written', (t) => {
  const sb = sandbox(t);
  const r = run(['--fableConsent', 'never'], sb);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(fs.readFileSync(PROJECT_FILE(sb.proj), 'utf8')).fableConsent, 'never');
});

test('fableConsent always with --global is written to the user file', (t) => {
  const sb = sandbox(t);
  const r = run(['--global', '--fableConsent', 'always'], sb);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(fs.readFileSync(GLOBAL_FILE(sb.home), 'utf8')).fableConsent, 'always');
});

test('the global command the refusal advises, run exactly as printed, writes the user file', (t) => {
  const sb = sandbox(t);
  const refused = run(['--fableConsent', 'always'], sb);
  assert.equal(refused.status, 1);
  // Parse the command out of the printed sentence, so the test runs what the refusal actually prints.
  const m = /node (scripts\/configure\.mjs [^(]*?)\s*\(your own file\)/.exec(refused.stderr);
  assert.ok(m, 'the refusal prints a global command');
  assert.equal(m[1], GLOBAL_CMD.replace(/^node /, ''), 'the printed command is the CLI form');
  const words = m[1].split(' ');
  // Run the printed command as the user would: the same words, from the room root (the folder the printed path is relative to).
  const printed = spawnSync(process.execPath, words, { cwd: ROOM, encoding: 'utf8', env: env(sb.home), timeout: 20000 });
  assert.equal(printed.status, 0, printed.stderr);
  assert.equal(JSON.parse(fs.readFileSync(GLOBAL_FILE(sb.home), 'utf8')).fableConsent, 'always');
});
