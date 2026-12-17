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
const { configLevels, notReadLine, oneLine } = require(path.join(ROOM, 'hooks', 'config-levels.js'));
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
  // The owner stand-in calls every .git above the runner's own, so a temp folder inside a repository reads as one: the owner cells need the temp root outside one.
  const root = physical(fs.mkdtempSync(path.join(os.tmpdir(), 'cl-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

// The 8.3 alias of a folder, asked of the OS (a capability probe, never the platform name). null where the volume makes none.
// The same probe as conductor.test.mjs's shortAlias (CWK-125).
function shortAlias(dir) {
  try {
    const r = spawnSync('cmd.exe', ['/d', '/c', 'for %I in ("' + dir + '") do @echo %~sI'], { encoding: 'utf8', windowsVerbatimArguments: true, timeout: 20000 });
    const a = r.status === 0 ? String(r.stdout).trim() : '';
    return a && a.toLowerCase() !== dir.toLowerCase() && fs.existsSync(a) ? a : null;
  } catch { return null; }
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

// Runs scripts/configure.mjs with a witness flag. uids: the stand-in owner map (NODE_OPTIONS), or null for none.
function runConfigure({ cwd, home, root, uids = null }) {
  const env = { ...process.env, HOME: home, USERPROFILE: home, TEMP: root, TMP: root, TMPDIR: root };
  delete env.CLAUDE_PROJECT_DIR;
  delete env.NODE_OPTIONS;
  for (const k of Object.keys(env)) if (/^GIT_/i.test(k)) delete env[k];
  let finalEnv = env;
  if (uids) finalEnv = withOptions(env, preloadOptions(mk(path.join(root, 'preload-cfg')), { runner: 1000, uids }));
  return spawnSync(process.execPath, [path.join(ROOM, 'scripts', 'configure.mjs'), '--coalboardMode', 'off'], { cwd, encoding: 'utf8', timeout: 60000, env: finalEnv });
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
  // Leg C: CLAUDE_PROJECT_DIR names a folder ABOVE the start; the config in that folder's own parent is not read.
  test(`${label} cell 8: CLAUDE_PROJECT_DIR naming the opened folder reads its config; one that does not hold cwd is ignored; a parent of the named folder is not read`, (t) => {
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
    const named = mk(path.join(root, 'named'));
    const deepCwd = mk(path.join(named, 'proj', 'sub'));
    putConfig(root, WITNESS); // the parent of the named folder holds a config (off: a read would go silent)
    const c = runHook(hookFile, { cwd: deepCwd, home, event: 'UserPromptSubmit', projectDir: named, root });
    assert.match(c.stdout, /\[CoalBoard\]/, 'leg C: the parent of the named folder holds a config; it is not read');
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
    // the runner's own .git ABOVE home, with the config beside it: a start inside home (no config inside it) reads neither
    const bare = mk(path.join(home, 'bare', 'x'));
    const beside = runHook(hookFile, { cwd: bare, home, event: 'UserPromptSubmit', root, owner: { uids: { [gitKeyAbove]: 1000 } } });
    assert.match(beside.stdout, /\[CoalBoard\]/, 'the config above home beside the runner-owned .git is not read');
  });

  // Cell 10: home reached by another name is still home: a junction, and the 8.3 alias. A start inside home with a config
  // above it inside home is read, and no NOT READ line is printed. A skip is by name where the volume makes no such name.
  test(`${label} cell 10: home given by a junction is still home: a config above a start inside it is read, no NOT READ line`, (t) => {
    const root = fixture(t);
    const realHome = mk(path.join(root, 'realhome'));
    const junc = path.join(root, 'junc-home');
    try { fs.symlinkSync(realHome, junc, 'junction'); } catch { t.skip('this volume makes no junction'); return; }
    const work = mk(path.join(realHome, 'work'));
    putConfig(work, WITNESS);
    const sub = mk(path.join(work, 'sub', 'deeper'));
    const prompt = runHook(hookFile, { cwd: sub, home: junc, event: 'UserPromptSubmit', root });
    assert.equal(prompt.stdout, '', 'inside home (by junction): the config above the start is read: off, silent');
    const start = runHook(hookFile, { cwd: sub, home: junc, root });
    assert.equal(countNotRead(start.stdout), 0, 'no NOT READ line');
  });

  test(`${label} cell 10: home given by its 8.3 name is still home: a config above a start inside it is read, no NOT READ line`, (t) => {
    const root = fixture(t);
    const home = mk(path.join(root, 'a-long-home-directory-name-cl10'));
    const alias = shortAlias(home);
    if (!alias) { t.skip('this volume makes no 8.3 alias (capability probe)'); return; }
    const work = mk(path.join(home, 'work'));
    putConfig(work, WITNESS);
    const sub = mk(path.join(work, 'sub', 'deeper'));
    const prompt = runHook(hookFile, { cwd: sub, home: alias, event: 'UserPromptSubmit', root });
    assert.equal(prompt.stdout, '', 'inside home (by 8.3 name): the config above the start is read: off, silent');
    const start = runHook(hookFile, { cwd: sub, home: alias, root });
    assert.equal(countNotRead(start.stdout), 0, 'no NOT READ line');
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

// Cell 13 (in process only, then a spawn): a folder name holding U+2028, or a line break, makes a notice that is one line.
// Each name is its own leg; a leg is skipped by name where the volume refuses that character in a folder name.
function oneLineCell(t, ch, label) {
  const root = fixture(t);
  const home = mk(path.join(root, 'home'));
  const weird = path.join(root, 'cfg' + ch + 'x');
  let made = true;
  try { mk(weird); } catch { made = false; }
  if (!made) { t.skip(`this volume does not take ${label} in a folder name`); return; }
  const cwd = mk(path.join(weird, 'proj'));
  const cfg = path.join(weird, CANON_REL);
  mk(path.dirname(cfg)); fs.writeFileSync(cfg, LOUD);
  const line = notReadLine(cwd, home, undefined, (d) => fs.existsSync(path.join(d, CANON_REL)), CANON_REL);
  assert.ok(line, 'a notice is produced');
  assert.doesNotMatch(line, /[\p{Cc}\p{Zl}\p{Zp}]/u, 'one line');
  assert.match(line, /cfg\?x/, 'the folder name is in the notice with the character replaced');
}
test('cell 13: a folder name with U+2028 keeps the notice on one line', (t) => oneLineCell(t, String.fromCodePoint(0x2028), 'U+2028'));
test('cell 13: a folder name with a line break keeps the notice on one line', (t) => oneLineCell(t, String.fromCodePoint(10), 'a line break'));

// Cell 13 (direct): oneLine replaces every line break, separator and control character with one '?' each.
test('cell 13: oneLine replaces LF, CR, U+2028, U+2029 and a control character one for one, and nothing else', () => {
  const input = 'a' + String.fromCodePoint(10) + 'b' + String.fromCodePoint(13) + 'c' + String.fromCodePoint(0x2028) + 'd' + String.fromCodePoint(0x2029) + 'e' + String.fromCodePoint(1) + 'f';
  assert.equal(oneLine(input), 'a?b?c?d?e?f');
  assert.equal(oneLine('plain'), 'plain');
});

// Cell 11 (in process only): a start on another volume, with nothing on disk. The walk is the start folder alone.
test('cell 11: a start on another volume, with nothing on disk: levels is the start folder alone, top is the start folder, outside is true', () => {
  const onWin = path.parse(process.cwd()).root !== '/';
  const home = onWin ? 'C:\\Users\\u' : '/home/u';
  const cwd = onWin ? 'Z:\\zz-no-such-root\\proj\\sub' : '/zz-no-such-root/proj/sub';
  const here = path.resolve(cwd);
  const r = configLevels(cwd, home, undefined);
  assert.deepStrictEqual(r.levels, [here]);
  assert.equal(r.top, here);
  assert.equal(r.outside, true);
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

// The room copies of project-root.js (hooks/, scripts/lib/, plugin/hooks/) are one file, and it is the CoalHearth blob.
// CR is removed on each side before every compare, so a CRLF checkout does not read as a different file.
test('project-root.js: the hooks/, scripts/lib/ and plugin/hooks/ copies are equal with CR removed, and hash to the CoalHearth blob 4dadee89', () => {
  const gitBlob = (buf) => {
    const { createHash } = require('node:crypto');
    const clean = Buffer.from(buf.toString('latin1').split('\r\n').join('\n'), 'latin1');
    return createHash('sha1').update(Buffer.concat([Buffer.from(`blob ${clean.length}\0`), clean])).digest('hex');
  };
  const noCr = (f) => fs.readFileSync(f, 'latin1').split('\r').join('');
  const a = noCr(path.join(ROOM, 'hooks', 'project-root.js'));
  const b = noCr(path.join(ROOM, 'scripts', 'lib', 'project-root.js'));
  const c = noCr(path.join(ROOM, 'plugin', 'hooks', 'project-root.js'));
  assert.equal(a, b, 'hooks/ and scripts/lib/ copies are equal with CR removed');
  assert.equal(a, c, 'hooks/ and plugin/hooks/ copies are equal with CR removed');
  assert.equal(gitBlob(Buffer.from(a, 'latin1')), '4dadee89b4af21d5641769d3f355dc790b104814');
});

// Configure (control + new): with a config above cwd, outside home, no .git: the write goes to cwd and NOT READ is printed.
test('configure: outside home with a config above cwd and no .git, the write goes to the start folder and NOT READ is printed before it', (t) => {
  const root = fixture(t);
  const home = mk(path.join(root, 'home'));
  const cfgRoot = mk(path.join(root, 'cfg'));
  putConfig(cfgRoot, LOUD);
  const cwd = mk(path.join(cfgRoot, 'proj'));
  const r = runConfigure({ cwd, home, root });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /NOT READ:/);
  assert.ok(fs.existsSync(path.join(cwd, CANON_REL)), 'the new file is written at the start folder');
  assert.equal(fs.readFileSync(path.join(cfgRoot, CANON_REL), 'utf8'), LOUD, 'the config above is left as it was');
});

// Configure, inside home (control): a runner-owned .git ABOVE home with a config beside it. From a subfolder inside home the
// write goes to the config inside home, as before, and the config above home is untouched.
test('configure: from a subfolder inside home, with a runner-owned .git above home, the write goes to the config inside home', (t) => {
  const root = fixture(t);
  gitDir(root);
  putConfig(root, WITNESS);
  const home = mk(path.join(root, 'home'));
  const work = mk(path.join(home, 'work'));
  putConfig(work, LOUD);
  const sub = mk(path.join(work, 'sub'));
  const gitKey = physical(root).split('\\').join('/') + '/.git';
  const r = runConfigure({ cwd: sub, home, root, uids: { [gitKey]: 1000 } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(fs.readFileSync(path.join(work, CANON_REL), 'utf8')).coalboardMode, 'off', 'the write lands in the config inside home');
  assert.equal(fs.readFileSync(path.join(root, CANON_REL), 'utf8'), WITNESS, 'the config above home is untouched');
  assert.equal(fs.existsSync(path.join(sub, CANON_REL)), false, 'nothing written at the start folder');
});

// Configure, a .git above cwd: the runner's own, the write goes to the config in that folder; another account's, the write
// goes to the start folder and the config in that folder is left as it was.
test('configure: a .git above cwd that the runner owns: the write goes to the config in that folder', (t) => {
  const root = fixture(t);
  const home = mk(path.join(root, 'home'));
  const repo = mk(path.join(root, 'repo'));
  gitDir(repo);
  putConfig(repo, LOUD);
  const proj = mk(path.join(repo, 'proj'));
  const gitKey = physical(repo).split('\\').join('/') + '/.git';
  const r = runConfigure({ cwd: proj, home, root, uids: { [gitKey]: 1000 } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(fs.readFileSync(path.join(repo, CANON_REL), 'utf8')).coalboardMode, 'off', 'the write lands in the config of the runner-owned folder');
  assert.equal(fs.existsSync(path.join(proj, CANON_REL)), false, 'nothing written at the start folder');
});

test('configure: a .git above cwd that is not the runner\'s: the write goes to the start folder', (t) => {
  const root = fixture(t);
  const home = mk(path.join(root, 'home'));
  const repo = mk(path.join(root, 'repo'));
  gitDir(repo);
  putConfig(repo, LOUD);
  const proj = mk(path.join(repo, 'proj'));
  const gitKey = physical(repo).split('\\').join('/') + '/.git';
  const r = runConfigure({ cwd: proj, home, root, uids: { [gitKey]: 2000 } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.readFileSync(path.join(repo, CANON_REL), 'utf8'), LOUD, 'the config of the folder that is not the runner\'s is left as it was');
  assert.equal(JSON.parse(fs.readFileSync(path.join(proj, CANON_REL), 'utf8')).coalboardMode, 'off', 'the write lands in the start folder');
});

const { install } = require('./owner-stand-in.cjs');
const hasCanon = (d) => fs.existsSync(path.join(d, CANON_REL));
function asRunner(t) { t.after(install(fs, {})); } // every path is the runner's

test('CLAUDE_PROJECT_DIR naming the opened folder keeps it in the list when a nearer folder has a .git of its own', (t) => {
  const root = fixture(t); asRunner(t);
  const opened = mk(path.join(root, 'opened')); gitDir(mk(path.join(opened, 'mid')));
  const cwd = mk(path.join(opened, 'mid', 'sub'));
  assert.deepEqual(configLevels(cwd, mk(path.join(root, 'home')), opened).levels, [cwd, path.join(opened, 'mid'), opened]);
});

test('a .git the runner owns above the opened folder marks the project, with CLAUDE_PROJECT_DIR set', (t) => {
  const root = fixture(t); asRunner(t);
  const big = mk(path.join(root, 'big')); gitDir(big);
  const opened = mk(path.join(big, 'opened')); const cwd = mk(path.join(opened, 'sub'));
  assert.equal(configLevels(cwd, mk(path.join(root, 'home')), opened).top, big);
});

test('no notice when the config in the opened folder is read through CLAUDE_PROJECT_DIR', (t) => {
  const root = fixture(t);
  const opened = mk(path.join(root, 'opened')); putConfig(opened);
  assert.equal(notReadLine(mk(path.join(opened, 'sub')), mk(path.join(root, 'home')), opened, hasCanon, CANON_REL), null);
});

test('the notice names the folder that is not read, the project folder, and where the config belongs', (t) => {
  const root = fixture(t);
  const cfg = mk(path.join(root, 'cfg')); putConfig(cfg); const cwd = mk(path.join(cfg, 'proj'));
  assert.equal(notReadLine(cwd, mk(path.join(root, 'home')), undefined, hasCanon, CANON_REL),
    `NOT READ: ${cfg} is outside your home folder, so a config file there is read only by a session that starts in it; the project folder is now ${cwd}. If ${cfg} is your project, start the session in it. Otherwise put the config at ${path.join(cwd, CANON_REL)}.`);
});

test('the notice does not say a folder could not be confirmed as yours when it was: a nearer .git marks the project', (t) => {
  const root = fixture(t); asRunner(t);
  const outer = mk(path.join(root, 'outer')); gitDir(outer); putConfig(outer);
  const inner = mk(path.join(outer, 'inner')); gitDir(inner);
  const line = notReadLine(inner, mk(path.join(root, 'home')), undefined, hasCanon, CANON_REL);
  assert.doesNotMatch(line, /could not be confirmed as yours/);
  assert.equal(line, `NOT READ: ${outer} is above the project folder ${inner}, which has a .git of its own, so no config is read from ${outer}. If ${outer} is your project, start the session in it. Otherwise put the config at ${path.join(inner, CANON_REL)}.`);
});

test('SessionStart prints the NOT READ line before the other config notices', (t) => {
  const root = fixture(t);
  const cfg = mk(path.join(root, 'cfg')); putConfig(cfg); const cwd = mk(path.join(cfg, 'proj'));
  fs.writeFileSync(path.join(cwd, 'coalboard.json'), '{}'); // a near-miss name in the start folder
  const { stdout } = runHook(HOOKS[0][1], { cwd, home: mk(path.join(root, 'home')), root });
  assert.ok(stdout.indexOf('NOT READ: ') !== -1 && stdout.indexOf('NOT READ: ') < stdout.indexOf('IGNORED: '), stdout);
  assert.doesNotMatch(stdout, /IGNORED: NOT READ/);
});

test('configure: CLAUDE_PROJECT_DIR naming the opened folder sends the write to the config the hook reads there', (t) => {
  const root = fixture(t);
  const home = mk(path.join(root, 'home')); const opened = mk(path.join(root, 'opened')); const f = putConfig(opened, LOUD); const cwd = mk(path.join(opened, 'sub'));
  const env = { ...process.env, HOME: home, USERPROFILE: home, TEMP: root, TMP: root, TMPDIR: root, CLAUDE_PROJECT_DIR: opened };
  delete env.NODE_OPTIONS;
  const r = spawnSync(process.execPath, [path.join(ROOM, 'scripts', 'configure.mjs'), '--coalboardMode', 'off'], { cwd, encoding: 'utf8', timeout: 60000, env });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).coalboardMode, 'off');
  assert.ok(!fs.existsSync(path.join(cwd, CANON_REL)), 'no second config in the subfolder');
});

// The search reads at most 40 folders, the working folder first: a config further up was never searched, so no notice names it.
function chainBelow(base, n) { let d = base; for (let i = 0; i < n; i++) d = path.join(d, 'd'); return mk(d); }
test('a notice names a config only within the 40 folders the search reads: none for one 45 folders up, one for one 39 folders up', (t) => {
  const root = fixture(t);
  const home = mk(path.join(root, 'home'));
  const far = mk(path.join(root, 'far')); putConfig(far);
  assert.equal(notReadLine(chainBelow(far, 45), home, undefined, hasCanon, CANON_REL), null, 'a config 45 folders up was never searched: no notice');
  const near = mk(path.join(root, 'near')); putConfig(near);
  assert.match(notReadLine(chainBelow(near, 39), home, undefined, hasCanon, CANON_REL), /^NOT READ: /, 'a config 39 folders up is searched: a notice');
});
