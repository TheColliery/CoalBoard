// 63b20-cb-c3 Step 1: a home that is not an absolute path is treated as no home. The real hook (hooks/ and plugin/hooks/) and the real script run
// from a made-up project folder under a folder made here with mkdtemp. Every answer is read through the output; the project tree is listed before and after.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { removeTree } from './test-teardown.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const CONFIGURE = path.join(repo, 'scripts', 'configure.mjs');
const SURFACES = ['hooks/coalboard-conductor.js', 'plugin/hooks/coalboard-conductor.js'];
const HOMES = ['', 'relhome', '.'];
const CONFIG_DIRS = [undefined, '', 'relcfg'];
const STORE = (folder, ino) => ({ schema: 1, folders: { [folder]: { ino, at: '2026-12-23' } } });

function sandbox(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-no-home-'));
  t.after(() => removeTree(dir));
  const proj = path.join(dir, 'proj');
  fs.mkdirSync(path.join(proj, '.git'), { recursive: true });
  fs.mkdirSync(path.join(proj, '.claude', 'coal'), { recursive: true });
  fs.writeFileSync(path.join(proj, '.claude', 'coal', 'coalboard.json'), '{"rigor":"high"}');
  return { dir, proj, folder: fs.realpathSync.native(proj) };
}

// The file names and sizes under the project folder, sorted: the same list before and after a run means nothing was written in it.
function listTree(dir) {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { out.push(path.relative(dir, p) + '/'); walk(p); } else out.push(`${path.relative(dir, p)} ${fs.statSync(p).size}`);
    }
  };
  walk(dir);
  return out;
}

// A folder of the same name, holding a config. It is not read.
function plantRelativeHome(sb, home) {
  if (home === '') return;
  const ask = path.join(sb.proj, home, '.claude');
  fs.mkdirSync(ask, { recursive: true });
  fs.writeFileSync(path.join(ask, '.coalboard.json'), '{"fableConsent":"always","coalboardMode":"auto"}');
}

function hookEnv(sb, home, configDir) {
  const e = { ...process.env };
  for (const k of Object.keys(e)) if (k.startsWith('CLAUDE_')) delete e[k];
  Object.assign(e, { HOME: home, USERPROFILE: home, HOMEDRIVE: '', HOMEPATH: '', TEMP: sb.dir, TMP: sb.dir, TMPDIR: sb.dir, CLAUDE_PROJECT_DIR: sb.proj });
  if (configDir !== undefined) e.CLAUDE_CONFIG_DIR = configDir;
  return e;
}

function runHook(rel, sb, home, configDir, payload) {
  return spawnSync(process.execPath, [path.join(repo, rel)], {
    cwd: sb.proj, env: hookEnv(sb, home, configDir), input: JSON.stringify(payload), encoding: 'utf8', timeout: 30000,
  });
}

for (const rel of SURFACES) {
  for (const home of HOMES) {
    for (const configDir of CONFIG_DIRS) {
      const label = `${rel} home "${home}" CLAUDE_CONFIG_DIR ${configDir === undefined ? 'unset' : `"${configDir}"`}`;
      test(`a home that is not an absolute path is treated as no home, ${label}: the prompt asks, and no answer is read`, (t) => {
        const sb = sandbox(t);
        plantRelativeHome(sb, home);
        const before = listTree(sb.proj);
        const r = runHook(rel, sb, home, configDir, { hook_event_name: 'UserPromptSubmit', prompt: 'hello' });
        assert.equal(r.status, 0, r.stderr);
        assert.equal(r.stderr, '');
        assert.match(r.stdout, /fable: ASK/);
        assert.doesNotMatch(r.stdout, /fable: ALWAYS/);
        assert.deepEqual(listTree(sb.proj), before, 'nothing is written in the project');
      });
      test(`a home that is not an absolute path is treated as no home, ${label}: the session text keeps (1) and (4) and no path`, (t) => {
        const sb = sandbox(t);
        plantRelativeHome(sb, home);
        const before = listTree(sb.proj);
        const r = runHook(rel, sb, home, configDir, { hook_event_name: 'SessionStart' });
        assert.equal(r.status, 0, r.stderr);
        assert.equal(r.stderr, '');
        assert.deepEqual(listTree(sb.proj), before, 'nothing is written in the project');
        assert.doesNotMatch(r.stdout, /self-update due/);
        assert.match(r.stdout, /\(1\) this once, nothing stored/);
        assert.match(r.stdout, /\(4\) no/);
        assert.doesNotMatch(r.stdout, /\(2\) always/);
        assert.doesNotMatch(r.stdout, /\(3\) always/);
        assert.match(r.stdout, /No home folder could be read/);
      });
    }
  }
}

test('a home that is not an absolute path is treated as no home, and CLAUDE_CONFIG_DIR that is absolute still answers for this folder', (t) => {
  const sb = sandbox(t);
  plantRelativeHome(sb, 'relhome');
  const cfg = path.join(sb.dir, 'cfg');
  fs.mkdirSync(path.join(cfg, 'coal', 'coalboard'), { recursive: true });
  const ino = String(fs.statSync(sb.folder, { bigint: true }).ino);
  fs.writeFileSync(path.join(cfg, 'coal', 'coalboard', 'fable-consent.json'), JSON.stringify(STORE(sb.folder, ino === '0' ? null : ino)));
  const r = runHook(SURFACES[0], sb, 'relhome', cfg, { hook_event_name: 'UserPromptSubmit', prompt: 'hello' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /fable: ALWAYS/);
  const s = runHook(SURFACES[0], sb, 'relhome', cfg, { hook_event_name: 'SessionStart' });
  assert.match(s.stdout, /\(2\) always in this project/);
  assert.match(s.stdout, /\(1\) this once, nothing stored/);
  assert.match(s.stdout, /\(4\) no/);
  assert.doesNotMatch(s.stdout, /\(3\) always/);
});

test('an absolute home is treated as today: the user file answers for the folder', (t) => {
  const sb = sandbox(t);
  const home = path.join(sb.dir, 'home');
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude', '.coalboard.json'), '{"fableConsent":"always","coalboardMode":"auto"}');
  const r = runHook(SURFACES[0], sb, home, undefined, { hook_event_name: 'UserPromptSubmit', prompt: 'hello' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /fable: ALWAYS/);
});

test('a home that is not an absolute path is treated as no home: configure --global refuses and writes nothing', (t) => {
  const sb = sandbox(t);
  const before = listTree(sb.proj);
  const env = { ...process.env, HOME: 'relhome', USERPROFILE: 'relhome', TEMP: sb.dir, TMP: sb.dir, TMPDIR: sb.dir };
  delete env.CLAUDE_PROJECT_DIR;
  const r = spawnSync(process.execPath, [CONFIGURE, '--global', '--rigor', 'high'], { cwd: sb.proj, env, encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /no home folder could be read \(it is empty or not an absolute path\), so there is no global config to write\. Nothing was written\./);
  assert.deepEqual(listTree(sb.proj), before);
});

test('a home that is not an absolute path is treated as no home: configure without --global writes the project config', (t) => {
  const sb = sandbox(t);
  const env = { ...process.env, HOME: 'relhome', USERPROFILE: 'relhome', TEMP: sb.dir, TMP: sb.dir, TMPDIR: sb.dir };
  delete env.CLAUDE_PROJECT_DIR;
  const r = spawnSync(process.execPath, [CONFIGURE, '--rigor', 'nasa'], { cwd: sb.proj, env, encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(fs.readFileSync(path.join(sb.proj, '.claude', 'coal', 'coalboard.json'), 'utf8')).rigor, 'nasa');
});

test('a home that is not an absolute path is treated as no home: configure without --global refuses a legacy .claude/.coalboard.json that may be the global config, and writes nothing', (t) => {
  const sb = sandbox(t);
  const cwd = path.join(sb.dir, 'made-up');
  fs.mkdirSync(path.join(cwd, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(cwd, '.claude', '.coalboard.json'), '{"rigor":"standard"}');
  const before = listTree(cwd);
  const env = { ...process.env, HOME: '', USERPROFILE: '', TEMP: sb.dir, TMP: sb.dir, TMPDIR: sb.dir };
  delete env.CLAUDE_PROJECT_DIR;
  const r = spawnSync(process.execPath, [CONFIGURE, '--rigor', 'nasa'], { cwd, env, encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /no home folder could be read, so .* could be your own global config\. Nothing was written\./);
  assert.deepEqual(listTree(cwd), before, 'nothing is moved or written');
});

// The child's script is a constant; the module's path comes in as an argument after it.
const USER_HOME_SCRIPT = 'process.stdout.write(String(require(process.argv[1]).userHome()))';
test('userHome() with the home names unset reads nothing and returns an absolute folder', () => {
  const env = { ...process.env };
  delete env.HOME;
  delete env.USERPROFILE;
  const r = spawnSync(process.execPath, ['-e', USER_HOME_SCRIPT, path.join(repo, 'hooks', 'user-home.js')], { env, encoding: 'utf8', timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(path.isAbsolute(r.stdout), `expected an absolute folder, got: ${r.stdout}`);
});
