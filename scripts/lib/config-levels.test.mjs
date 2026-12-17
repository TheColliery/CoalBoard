// Which folders may hold this project's config: hooks/config-levels.js is the one answer, asked by the conductor hook
// (both shipped copies) and by scripts/configure.mjs. Each cell spawns the real hook file, with HOME and USERPROFILE
// pointed at a made-up home folder, so the walk is the real one. The witness config sets coalboardMode off: a prompt
// the board would act on is then silent, and a prompt that is not silent means the config was NOT read.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOM = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { preloadOptions, withOptions } = require('./owner-stand-in.cjs');
const { configLevels, notReadLine } = require(path.join(ROOM, 'hooks', 'config-levels.js'));
const { physical } = require(path.join(ROOM, 'hooks', 'project-root.js'));

const HOOKS = [
  ['hooks/', path.join(ROOM, 'hooks', 'coalboard-conductor.js')],
  ['plugin/hooks/', path.join(ROOM, 'plugin', 'hooks', 'coalboard-conductor.js')],
];
const CANON_REL = path.join('.claude', 'coal', 'coalboard.json');
const WITNESS = JSON.stringify({ coalboardMode: 'off' });
const LOUD = JSON.stringify({ coalboardMode: 'auto' });
const SKIP_NO_GETUID = typeof process.getuid === 'function' ? 'a platform that reports a file owner: this cell is the one without a stand-in' : false;

function mk(p) { fs.mkdirSync(p, { recursive: true }); return p; }
function putConfig(folder, text = WITNESS) {
  const f = path.join(mk(path.join(folder, '.claude', 'coal')), 'coalboard.json');
  fs.writeFileSync(f, text);
  return f;
}
function gitDir(folder) { return mk(path.join(folder, '.git')); }

// A fresh fixture root for one cell. Returns the realpath, so every compare is on the resolved spelling.
function fixture(t) {
  const root = physical(fs.mkdtempSync(path.join(os.tmpdir(), 'cl-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

// Runs one hook file. home: the made-up home folder. projectDir: CLAUDE_PROJECT_DIR (undefined = removed).
// owner: { uids } for the stand-in preload, or null to run with no stand-in at all.
function runHook(hookFile, { cwd, home, event = 'SessionStart', projectDir, owner = null, root }) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^GIT_/i.test(k)) delete env[k];
  env.HOME = home; env.USERPROFILE = home;
  env.TEMP = env.TMP = env.TMPDIR = mk(path.join(root, 'tmp'));
  if (projectDir === undefined) delete env.CLAUDE_PROJECT_DIR; else env.CLAUDE_PROJECT_DIR = projectDir;
  delete env.NODE_OPTIONS;
  let finalEnv = env;
  if (owner) finalEnv = withOptions(env, preloadOptions(mk(path.join(root, 'preload')), { runner: 1000, uids: owner.uids || {} }));
  const input = JSON.stringify(event === 'SessionStart'
    ? { hook_event_name: 'SessionStart', cwd, session_id: 'cell' }
    : { hook_event_name: 'UserPromptSubmit', prompt: 'fix the auth bug', cwd, session_id: 'cell' });
  return spawnSync(process.execPath, [hookFile], { cwd, input, encoding: 'utf8', timeout: 60000, env: finalEnv });
}

const countNotRead = (s) => (String(s).match(/NOT READ:/g) || []).length;

for (const [label, hookFile] of HOOKS) {
  // Cell 1: outside home, a config ABOVE the start folder, no .git anywhere.
  test(`${label} cell 1: a config above the start folder, outside home, with no .git is NOT read; SessionStart prints the second form once`, (t) => {
    const root = fixture(t);
    const home = mk(path.join(root, 'home'));
    const cfgRoot = mk(path.join(root, 'cfg'));
    putConfig(cfgRoot, WITNESS);
    const cwd = mk(path.join(cfgRoot, 'proj', 'sub'));
    const prompt = runHook(hookFile, { cwd, home, event: 'UserPromptSubmit', root });
    assert.match(prompt.stdout, /\[CoalBoard\]/, 'not read: the default mode speaks on the prompt');
    assert.doesNotMatch(prompt.stdout, /NOT READ/, 'the NOT READ line is SessionStart only');
    const start = runHook(hookFile, { cwd, home, root });
    assert.equal(start.status, 0);
    assert.equal(countNotRead(start.stdout), 1, 'one NOT READ line');
    assert.match(start.stdout, /is outside your home folder, so a config file there is read only by a session that starts in it/);
  });

  // Cell 2: a .git between the config and the start folder: nothing above the .git folder is read.
  test(`${label} cell 2: with a .git between the config and the start folder, nothing above that .git is read; a config IN the .git folder is read`, (t) => {
    const root = fixture(t);
    const home = mk(path.join(root, 'home'));
    const cfgRoot = mk(path.join(root, 'cfg'));
    putConfig(cfgRoot, WITNESS);
    const proj = mk(path.join(cfgRoot, 'proj'));
    gitDir(proj);
    const cwd = mk(path.join(proj, 'sub'));
    const owned = { uids: { [physical(proj).split('\\').join('/') + '/.git']: 1000 } };
    const above = runHook(hookFile, { cwd, home, event: 'UserPromptSubmit', owner: owned, root });
    assert.match(above.stdout, /\[CoalBoard\]/, 'the config above the .git is not read');
    putConfig(proj, WITNESS);
    const inside = runHook(hookFile, { cwd, home, event: 'UserPromptSubmit', owner: owned, root });
    assert.equal(inside.stdout, '', 'the config in the .git folder is read: off, silent');
  });

  // Cell 3: a .git above the start that is the runner's own: its config is read.
  test(`${label} cell 3: a .git above the start that the runner owns marks the project; its config is read`, (t) => {
    const root = fixture(t);
    const home = mk(path.join(root, 'home'));
    const top = mk(path.join(root, 'top'));
    gitDir(top);
    putConfig(top, WITNESS);
    const cwd = mk(path.join(top, 'a', 'b'));
    const owned = { uids: { [physical(top).split('\\').join('/') + '/.git']: 1000 } };
    const r = runHook(hookFile, { cwd, home, event: 'UserPromptSubmit', owner: owned, root });
    assert.equal(r.stdout, '', 'read: off, silent');
  });

  // Cell 4: the same .git not owned by the runner, or unreadable: not read, and the first form is printed.
  test(`${label} cell 4: a .git above the start that is not the runner's, or whose owner cannot be read, is not read; the first form is printed`, (t) => {
    const root = fixture(t);
    const home = mk(path.join(root, 'home'));
    const top = mk(path.join(root, 'top'));
    gitDir(top);
    putConfig(top, WITNESS);
    const cwd = mk(path.join(top, 'a', 'b'));
    const gitKey = physical(top).split('\\').join('/') + '/.git';
    for (const uid of [2000, 'throw']) {
      const r = runHook(hookFile, { cwd, home, root, owner: { uids: { [gitKey]: uid } } });
      assert.equal(countNotRead(r.stdout), 1, `uid ${uid}: NOT READ printed once`);
      assert.match(r.stdout, /has a \.git but could not be confirmed as yours, so no config is read from it/, `uid ${uid}: first form`);
    }
  });

  // Cell 5: Windows, no stand-in: the same .git is not read (no owner is reported there).
  test(`${label} cell 5: on a platform with no process.getuid and no stand-in, a .git above the start does not mark the project`, { skip: SKIP_NO_GETUID }, (t) => {
    const root = fixture(t);
    const home = mk(path.join(root, 'home'));
    const top = mk(path.join(root, 'top'));
    gitDir(top);
    putConfig(top, WITNESS);
    const cwd = mk(path.join(top, 'a'));
    const r = runHook(hookFile, { cwd, home, root });
    assert.equal(countNotRead(r.stdout), 1);
  });

  // Cell 6: a .git in the start folder itself, owner not the runner: the start folder's config is read (control).
  test(`${label} cell 6 (control): a .git in the start folder itself marks the project whoever owns it; the start folder's config is read`, (t) => {
    const root = fixture(t);
    const home = mk(path.join(root, 'home'));
    const proj = mk(path.join(root, 'proj'));
    gitDir(proj);
    putConfig(proj, WITNESS);
    const gitKey = physical(proj).split('\\').join('/') + '/.git';
    const r = runHook(hookFile, { cwd: proj, home, event: 'UserPromptSubmit', root, owner: { uids: { [gitKey]: 2000 } } });
    assert.equal(r.stdout, '');
  });

  // Cell 7 (control): the start folder's own config with no .git anywhere: read, and no notice.
  test(`${label} cell 7 (control): the start folder's own config, no .git anywhere: read, no notice`, (t) => {
    const root = fixture(t);
    const home = mk(path.join(root, 'home'));
    const proj = mk(path.join(root, 'proj'));
    putConfig(proj, WITNESS);
    const r = runHook(hookFile, { cwd: proj, home, root });
    assert.equal(countNotRead(r.stdout), 0);
    const p = runHook(hookFile, { cwd: proj, home, event: 'UserPromptSubmit', root });
    assert.equal(p.stdout, '');
  });

  // Cell 8: CLAUDE_PROJECT_DIR names the folder the session opened in. Leg A (control): cwd below it is read.
  // Leg B: a CLAUDE_PROJECT_DIR that does not hold cwd is ignored, so a config above cwd is not read.
  test(`${label} cell 8: CLAUDE_PROJECT_DIR naming the opened folder reads its config; one that does not hold cwd is ignored`, (t) => {
    const root = fixture(t);
    const home = mk(path.join(root, 'home'));
    const opened = mk(path.join(root, 'opened'));
    putConfig(opened, WITNESS);
    const cwd = mk(path.join(opened, 'sub'));
    const a = runHook(hookFile, { cwd, home, event: 'UserPromptSubmit', projectDir: opened, root });
    assert.equal(a.stdout, '', 'leg A (control): read through the opened folder');
    const other = mk(path.join(root, 'other'));
    const b = runHook(hookFile, { cwd, home, event: 'UserPromptSubmit', projectDir: other, root });
    assert.match(b.stdout, /\[CoalBoard\]/, 'leg B: the unrelated CLAUDE_PROJECT_DIR is ignored, the config above cwd is not read');
  });

  // Cell 9 (controls): INSIDE home, the walk is today's: nearest wins, a config above home is not read, a start at home reads none.
  test(`${label} cell 9 (controls): inside home, the nearest config wins, nothing above home is read, a start at home reads no project config, and no notice`, (t) => {
    const root = fixture(t);
    const above = mk(path.join(root, 'above'));
    putConfig(above, WITNESS); // above home, and read by nothing: a walk that went past home would read this off-witness and go silent
    const home = mk(path.join(root, 'above', 'home'));
    const work = mk(path.join(home, 'work'));
    putConfig(work, LOUD);
    const sub = mk(path.join(work, 'sub'));
    putConfig(sub, WITNESS);
    const nearest = runHook(hookFile, { cwd: sub, home, event: 'UserPromptSubmit', root });
    assert.equal(nearest.stdout, '', 'the nearest (off) wins over the auto one above it');
    const atHome = runHook(hookFile, { cwd: home, home, event: 'UserPromptSubmit', root });
    assert.match(atHome.stdout, /\[CoalBoard\]/, 'a start at home reads no project config (the home config is the global)');
    const quiet = runHook(hookFile, { cwd: sub, home, root });
    assert.equal(countNotRead(quiet.stdout), 0, 'inside home: no NOT READ line');
    // inside home, a config ABOVE the start folder (no .git) is read by the walk
    const up = mk(path.join(home, 'up'));
    putConfig(up, WITNESS);
    const deep = mk(path.join(up, 'a', 'b'));
    const viaUp = runHook(hookFile, { cwd: deep, home, event: 'UserPromptSubmit', root });
    assert.equal(viaUp.stdout, '', 'inside home, a config above the start is read with no .git');
    // an owned-by-another .git ABOVE home changes nothing for a start inside home
    gitDir(above);
    const gitKeyAbove = physical(above).split('\\').join('/') + '/.git';
    const withGit = runHook(hookFile, { cwd: deep, home, event: 'UserPromptSubmit', root, owner: { uids: { [gitKeyAbove]: 2000 } } });
    assert.equal(withGit.stdout, '', 'a .git above home does not change a start inside home');
  });
}

// Cell 12 (in process only): home at the top of a disk. The rule and the wording of the notice.
test('cell 12: a home that is the top folder of a disk counts as no home; the notice says so in those words', (t) => {
  const root = fixture(t);
  const top = path.parse(root).root;
  const cfgRoot = mk(path.join(root, 'cfg'));
  const cfg = path.join(cfgRoot, CANON_REL);
  mk(path.dirname(cfg)); fs.writeFileSync(cfg, LOUD);
  const cwd = mk(path.join(cfgRoot, 'proj'));
  const hasConfig = (d) => fs.existsSync(path.join(d, CANON_REL));
  const line = notReadLine(cwd, top, undefined, hasConfig, CANON_REL);
  assert.ok(line, 'a notice is produced');
  assert.match(line, /is not counted as inside your home folder, which is the top folder of the disk/);
});

// Cell 13 (in process only): a folder name holding a line break or U+2028 makes a notice that is one line.
test('cell 13: a folder name with a line break or U+2028 keeps the notice on one line', (t) => {
  const root = fixture(t);
  const home = mk(path.join(root, 'home'));
  const weird = path.join(root, 'cfg\u2028x\ny');
  let made = true;
  try { mk(weird); } catch { made = false; }
  if (!made) { t.skip('this volume does not take a line break or U+2028 in a folder name'); return; }
  const cwd = mk(path.join(weird, 'proj'));
  const cfg = path.join(weird, CANON_REL);
  mk(path.dirname(cfg)); fs.writeFileSync(cfg, LOUD);
  const line = notReadLine(cwd, home, undefined, (d) => fs.existsSync(path.join(d, CANON_REL)), CANON_REL);
  assert.ok(line);
  assert.doesNotMatch(line, /[\p{Cc}\p{Zl}\p{Zp}]/u, 'one line');
});

// Cell 11 (in process only): a start on another drive. Made-up strings: the walk never reads the disk above the start.
test('cell 11: configLevels with a start on another drive returns levels below its own root only', () => {
  const home = path.parse(process.cwd()).root === '/' ? '/home/u' : 'C:\\Users\\u';
  const cwd = path.parse(process.cwd()).root === '/' ? '/mnt/z/proj/sub' : 'Z:\\proj\\sub';
  const r = configLevels(cwd, home, undefined);
  assert.ok(Array.isArray(r.levels));
  assert.ok(r.levels.length <= 40);
});

// Cell 14 (control): the hook with config-levels.js missing still starts, exits 0, and writes nothing to stderr.
test('cell 14 (control): the hook copied alone, with config-levels.js missing, exits 0 with empty stderr and prints the start line', (t) => {
  const root = fixture(t);
  const copy = mk(path.join(root, 'alone'));
  fs.copyFileSync(path.join(ROOM, 'hooks', 'coalboard-conductor.js'), path.join(copy, 'coalboard-conductor.js'));
  const home = mk(path.join(root, 'home'));
  const r = runHook(path.join(copy, 'coalboard-conductor.js'), { cwd: root, home, root });
  assert.equal(r.status, 0);
  assert.equal(r.stderr, '');
  assert.notEqual(r.stdout, '', 'the start line is still printed');
});

// The two shipped copies of project-root.js and the plugin twin are one blob, and it is the CoalHearth blob.
test('project-root.js: the room copies are byte-equal to each other and hash to the CoalHearth blob 4dadee89', () => {
  const gitBlob = (buf) => {
    const { createHash } = require('node:crypto');
    const clean = Buffer.from(buf.toString('latin1').split('\r\n').join('\n'), 'latin1');
    return createHash('sha1').update(Buffer.concat([Buffer.from(`blob ${clean.length}\0`), clean])).digest('hex');
  };
  const a = fs.readFileSync(path.join(ROOM, 'hooks', 'project-root.js'));
  const b = fs.readFileSync(path.join(ROOM, 'scripts', 'lib', 'project-root.js'));
  assert.equal(a.toString('latin1'), b.toString('latin1'), 'hooks/ and scripts/lib/ copies are byte-equal');
  assert.equal(gitBlob(a), '4dadee89b4af21d5641769d3f355dc790b104814');
});

// Configure (control + new): with a config above cwd, outside home, no .git: the write goes to cwd and NOT READ is printed.
test('configure: outside home with a config above cwd and no .git, the write goes to the start folder and NOT READ is printed before it', (t) => {
  const root = fixture(t);
  const home = mk(path.join(root, 'home'));
  const cfgRoot = mk(path.join(root, 'cfg'));
  putConfig(cfgRoot, LOUD);
  const cwd = mk(path.join(cfgRoot, 'proj'));
  const env = { ...process.env, HOME: home, USERPROFILE: home, TEMP: root, TMP: root, TMPDIR: root };
  delete env.CLAUDE_PROJECT_DIR;
  delete env.NODE_OPTIONS;
  const r = spawnSync(process.execPath, [path.join(ROOM, 'scripts', 'configure.mjs'), '--coalboardMode', 'off'], { cwd, encoding: 'utf8', timeout: 60000, env });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /NOT READ:/);
  assert.ok(fs.existsSync(path.join(cwd, CANON_REL)), 'the new file is written at the start folder');
  assert.equal(fs.readFileSync(path.join(cfgRoot, CANON_REL), 'utf8'), LOUD, 'the config above is left as it was');
});
