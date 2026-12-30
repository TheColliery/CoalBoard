import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { gitEnv } from './git-env.mjs';

function withEnv(patch, fn) {
  const saved = { ...process.env };
  try {
    for (const [k, v] of Object.entries(patch)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    return fn();
  } finally {
    for (const k of Object.keys(process.env)) { if (!(k in saved)) delete process.env[k]; }
    Object.assign(process.env, saved);
  }
}

test('gitEnv: strips every GIT_-prefixed key, whatever the name or case', () => {
  withEnv({ GIT_DIR: '/x/.git', GIT_INDEX_FILE: '/x/.git/index', GIT_WORK_TREE: '/x', GIT_SOME_FUTURE_KEY: '1', git_lower: '1', GIT_CEILING_DIRECTORIES: undefined }, () => {
    const env = gitEnv();
    for (const k of Object.keys(env)) assert.ok(!/^git_/i.test(k), `${k} survived the strip`);
  });
});

test('gitEnv: an explicit ceiling is set; with none given an ambient ceiling survives', () => {
  withEnv({ GIT_CEILING_DIRECTORIES: undefined }, () => assert.equal(gitEnv('/parent').GIT_CEILING_DIRECTORIES, '/parent'));
  withEnv({ GIT_CEILING_DIRECTORIES: '/user/set' }, () => assert.equal(gitEnv().GIT_CEILING_DIRECTORIES, '/user/set'));
  withEnv({ GIT_CEILING_DIRECTORIES: undefined }, () => assert.equal('GIT_CEILING_DIRECTORIES' in gitEnv(), false));
});

test('gitEnv: non-GIT keys pass through, and process.env itself is never mutated', () => {
  withEnv({ CB_GITENV_PROBE: 'kept', GIT_DIR: '/x/.git' }, () => {
    const env = gitEnv('/c');
    assert.equal(env.CB_GITENV_PROBE, 'kept');
    assert.equal(process.env.GIT_DIR, '/x/.git', 'the strip works on a copy');
  });
});

// A home that is not an absolute path is not handed to a child. The rows ask a real child what it got: Node on Windows fills some names in
// again when they are missing, so the object alone does not tell.
const HOME_KEYS = ['HOME', 'USERPROFILE', 'XDG_CONFIG_HOME', 'APPDATA', 'HOMEDRIVE', 'HOMEPATH'];
const NO_HOME = { HOME: '', USERPROFILE: '', XDG_CONFIG_HOME: '', APPDATA: '', HOMEDRIVE: '', HOMEPATH: '' };
const ABS_HOME = path.resolve(os.tmpdir());
// The child's script is a constant; the names it reports come in as arguments after it.
const CHILD_SEES_SCRIPT = 'const names = process.argv.slice(1); console.log(JSON.stringify(Object.fromEntries(Object.entries(process.env).filter(([k]) => names.includes(k.toUpperCase())))))';
function childSees(env) {
  const r = spawnSync(process.execPath, ['-e', CHILD_SEES_SCRIPT, ...HOME_KEYS], { encoding: 'utf8', timeout: 30000, env });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}
const valueOf = (seen, name) => Object.entries(seen).filter(([k, v]) => k.toUpperCase() === name && v).map(([, v]) => v);
// One name, in the given spelling, and no other home. Windows keeps the first spelling of a name, so the usual one is taken away first.
const seenWith = (name, spelled, value) => withEnv({ ...NO_HOME, [spelled]: '' }, () => {
  delete process.env[name];
  process.env[spelled] = value;
  return valueOf(childSees(gitEnv()), name);
});
const mixed = (name) => name[0] + name.slice(1).toLowerCase();

for (const name of ['HOME', 'USERPROFILE', 'XDG_CONFIG_HOME', 'APPDATA']) {
  for (const spelled of [name, mixed(name)]) {
    test(`a home that is not an absolute path is not handed to a child: ${spelled}`, () => {
      for (const value of ['', 'relhome', '.', '~']) {
        assert.deepEqual(seenWith(name, spelled, value), [], `${spelled}=${JSON.stringify(value)}`);
      }
    });
    test(`an absolute home is handed to a child as it is: ${spelled}`, () => {
      assert.deepEqual(seenWith(name, spelled, ABS_HOME), [ABS_HOME]);
    });
  }
}

// A home drive and a home path count only together, as one absolute path. A drive letter makes one on Windows only.
for (const { label, drive, dir, kept } of [
  { label: 'the two make an absolute path', drive: 'C:', dir: '\\Users\\someone', kept: process.platform === 'win32' },
  { label: 'a drive alone', drive: 'C:', dir: '', kept: false },
  { label: 'a path alone', drive: '', dir: '\\Users\\someone', kept: false },
  { label: 'a drive and a relative path', drive: 'C:', dir: 'relhome', kept: false },
]) {
  test(`a home drive and a home path are handed on only as one absolute path: ${label}`, () => {
    const seen = withEnv({ ...NO_HOME, HOMEDRIVE: drive, HOMEPATH: dir }, () => childSees(gitEnv()));
    assert.deepEqual([...valueOf(seen, 'HOMEDRIVE'), ...valueOf(seen, 'HOMEPATH')], kept ? [drive, dir] : []);
  });
}

test('the environment of the process itself keeps its home names', () => {
  const odd = { ...NO_HOME, HOME: 'relhome', USERPROFILE: 'relhome', HOMEPATH: 'relhome' };
  withEnv(odd, () => {
    gitEnv();
    for (const [name, value] of Object.entries(odd)) assert.equal(process.env[name], value, name);
  });
});

// The same two answers from a real git. The raw leg passes the names as they are, by an allowlist of named keys (the census reads it so);
// the settled leg passes gitEnv() itself.
function rawGitName(planted, cwd) {
  return withEnv({ ...NO_HOME, ...planted }, () => spawnSync('git', ['config', '--global', '--get', 'user.name'], {
    cwd,
    encoding: 'utf8',
    timeout: 30000,
    env: {
      PATH: process.env.PATH,
      GIT_CONFIG_NOSYSTEM: '1',
      SystemRoot: process.env.SystemRoot,
      HOME: process.env.HOME ?? '',
      USERPROFILE: process.env.USERPROFILE ?? '',
      HOMEDRIVE: process.env.HOMEDRIVE ?? '',
      HOMEPATH: process.env.HOMEPATH ?? '',
      XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME ?? '',
      APPDATA: process.env.APPDATA ?? '',
    },
  }));
}
function settledGitName(planted, cwd) {
  return withEnv({ ...NO_HOME, ...planted }, () => spawnSync('git', ['config', '--global', '--get', 'user.name'], { cwd, encoding: 'utf8', timeout: 30000, env: gitEnv() }));
}
for (const planted of [{ HOME: 'relhome' }, { USERPROFILE: 'relhome' }, { HOMEPATH: 'relhome' }, { HOME: 'relhome', USERPROFILE: 'relhome' }]) {
  test(`a home that is not an absolute path is not handed to a child: a real git answers without it (${Object.keys(planted).join(', ')})`, (t) => {
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'git-env-home-')));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    fs.mkdirSync(path.join(root, 'relhome'));
    fs.writeFileSync(path.join(root, 'relhome', '.gitconfig'), '[user]\n\tname = FROMHOME\n');
    if (rawGitName(planted, root).stdout?.trim() !== 'FROMHOME') return t.skip('this git does not look there on this system');
    assert.notEqual(settledGitName(planted, root).stdout.trim(), 'FROMHOME');
  });
}
test('an absolute home is handed to a child: git reads the settings in it', (t) => {
  const home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'git-env-abs-')));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  fs.writeFileSync(path.join(home, '.gitconfig'), '[user]\n\tname = FROMHOME\n');
  const r = settledGitName({ HOME: home, USERPROFILE: home }, home);
  if (r.error) return t.skip('git is not available here');
  assert.equal(r.stdout.trim(), 'FROMHOME');
});
