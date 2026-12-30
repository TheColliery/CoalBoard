// 63b20-cb-c2 Part A (A2, A3, A5): configure reads the config as UTF-8 text or refuses; a blank number is an error; the .bak takes the mode of the file it copies.
// Each leg spawns the REAL scripts/configure.mjs from a project folder made here with mkdtemp; the home is a folder made here too. Nothing is written outside them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { removeTree } from './test-teardown.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CONFIGURE = path.join(HERE, '..', 'configure.mjs');
const HEAP_MB = 2048;
const NOT_TEXT_UTF16 = 'it looks like UTF-16, or it holds NUL bytes';
const NOT_TEXT_NUL = 'it holds NUL bytes';
const NOT_TEXT_UTF8 = 'it holds a byte that is not valid UTF-8';

function sandbox(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-configure-text-'));
  t.after(() => removeTree(dir));
  const home = path.join(dir, 'home');
  const proj = path.join(dir, 'proj');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(path.join(proj, '.claude', 'coal'), { recursive: true });
  return { dir, home, proj, canonical: path.join(proj, '.claude', 'coal', 'coalboard.json') };
}

function run(sb, args) {
  const env = { ...process.env, HOME: sb.home, USERPROFILE: sb.home, TEMP: sb.dir, TMP: sb.dir, TMPDIR: sb.dir };
  delete env.CLAUDE_PROJECT_DIR;
  return spawnSync(process.execPath, [`--max-old-space-size=${HEAP_MB}`, CONFIGURE, ...args], {
    cwd: sb.proj, env, encoding: 'utf8', timeout: 120000,
  });
}

// A config whose bytes are not UTF-8 text: the file is written as the test's own bytes, so the bytes compared afterwards are exact.
function utf16LeWithMark() {
  return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('{"rigor":"high"}', 'utf16le')]);
}

test('a UTF-16 config with a byte order mark is refused: exit 1, the words, the file byte-equal, no backup', (t) => {
  const sb = sandbox(t);
  const bytes = utf16LeWithMark();
  fs.writeFileSync(sb.canonical, bytes);
  const r = run(sb, ['--rigor', 'high']);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /is not UTF-8 text: /);
  assert.ok(r.stderr.includes(NOT_TEXT_UTF16), r.stderr);
  assert.ok(fs.readFileSync(sb.canonical).equals(bytes), 'the config is byte-equal');
  assert.equal(fs.existsSync(sb.canonical + '.bak'), false, 'no backup is made');
});

test('a config that holds a NUL byte is refused with the NUL words', (t) => {
  const sb = sandbox(t);
  const bytes = Buffer.from('{"rigor":"high","x":"a\u0000b"}', 'utf8');
  fs.writeFileSync(sb.canonical, bytes);
  const r = run(sb, ['--rigor', 'high']);
  assert.equal(r.status, 1, r.stderr);
  assert.ok(r.stderr.includes(NOT_TEXT_NUL), r.stderr);
  assert.ok(fs.readFileSync(sb.canonical).equals(bytes), 'the config is byte-equal');
});

test('a config with one byte that is not UTF-8 inside a string value is refused with the UTF-8 words', (t) => {
  const sb = sandbox(t);
  const bytes = Buffer.concat([Buffer.from('{"rigor":"hi'), Buffer.from([0xff]), Buffer.from('gh"}')]);
  fs.writeFileSync(sb.canonical, bytes);
  const r = run(sb, ['--rigor', 'high']);
  assert.equal(r.status, 1, r.stderr);
  assert.ok(r.stderr.includes(NOT_TEXT_UTF8), r.stderr);
  assert.ok(fs.readFileSync(sb.canonical).equals(bytes), 'the config is byte-equal');
  assert.equal(fs.existsSync(sb.canonical + '.bak'), false, 'no backup is made');
});

test('a UTF-8 config with a byte order mark still works: exit 0', (t) => {
  const sb = sandbox(t);
  fs.writeFileSync(sb.canonical, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('{"rigor":"standard"}', 'utf8')]));
  const r = run(sb, ['--rigor', 'high']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(JSON.parse(fs.readFileSync(sb.canonical, 'utf8')).rigor, /high/);
});

test('an int setting given a blank value is an error, never 0, and the config is left as it was', (t) => {
  const sb = sandbox(t);
  const before = Buffer.from('{"maxRounds":3}', 'utf8');
  fs.writeFileSync(sb.canonical, before);
  const r = run(sb, ['--consensusThreshold', '  ']);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /needs a number/);
  assert.ok(fs.readFileSync(sb.canonical).equals(before), 'the config is untouched');
});

test('the .bak takes the mode of the file it copies, not the mode of an older .bak', (t) => {
  if (process.platform === 'win32') {
    t.skip('POSIX file modes: skipped by name on Windows (the mode bits do not carry there)');
    return;
  }
  const sb = sandbox(t);
  fs.writeFileSync(sb.canonical, '{"rigor": nope');
  fs.chmodSync(sb.canonical, 0o600);
  fs.writeFileSync(sb.canonical + '.bak', 'old backup');
  fs.chmodSync(sb.canonical + '.bak', 0o644);
  const r = run(sb, ['--rigor', 'high']);
  assert.equal(r.status, 1, r.stderr);
  assert.equal(fs.statSync(sb.canonical + '.bak').mode & 0o777, 0o600);
});

// 63b20 A4: a preload that makes another program write the config at the moment between the read and the first write (the second lstat of the
// config path is the check that refuseIfReadOnly makes, after the read). No seam in shipped code: the real script runs with the preload.
const A4_PRELOAD = [
  "import fs from 'node:fs';",
  'const SUFFIX = process.env.CB_A4_SUFFIX;',
  'const other = process.env.CB_A4_OTHER;',
  'const realOpen = fs.openSync;',
  'const realClose = fs.closeSync;',
  'const realLstat = fs.lstatSync;',
  'const fds = new Set();',
  'let armed = false;',
  'let done = false;',
  'fs.openSync = function (p, ...rest) { const fd = realOpen.call(fs, p, ...rest); if (String(p).endsWith(SUFFIX)) fds.add(fd); return fd; };',
  'fs.closeSync = function (fd) { const r = realClose.call(fs, fd); if (fds.has(fd)) { fds.delete(fd); armed = true; } return r; };',
  'fs.lstatSync = function (p, ...rest) {',
  '  if (armed && !done && String(p).endsWith(SUFFIX)) { done = true; fs.writeFileSync(process.env.CB_A4_WRITE || String(p), other); }',
  '  return realLstat.call(fs, p, ...rest);',
  '};',
].join(String.fromCharCode(10));

test('a config another program writes between the read and the first write is not overwritten: exit 1, nothing written', (t) => {
  const sb = sandbox(t);
  const other = '{"rigor":"nasa"}';
  fs.writeFileSync(sb.canonical, '{"rigor":"standard"}');
  const preload = path.join(sb.dir, 'a4-preload.mjs');
  fs.writeFileSync(preload, A4_PRELOAD);
  const env = { ...process.env, HOME: sb.home, USERPROFILE: sb.home, TEMP: sb.dir, TMP: sb.dir, TMPDIR: sb.dir, CB_A4_SUFFIX: path.join('.claude', 'coal', 'coalboard.json'), CB_A4_OTHER: other };
  delete env.CLAUDE_PROJECT_DIR;
  const r = spawnSync(process.execPath, [`--max-old-space-size=${HEAP_MB}`, '--import', pathToFileURL(preload).href, CONFIGURE, '--rigor', 'high'], {
    cwd: sb.proj, env, encoding: 'utf8', timeout: 120000,
  });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /changed while this ran; re-run; nothing was written/);
  assert.equal(fs.readFileSync(sb.canonical, 'utf8'), other, "the other program's bytes are kept");
  assert.equal(fs.existsSync(sb.canonical + '.bak'), false, 'no backup is made');
});

test('a canonical config another program creates after the legacy one is read is not overwritten: exit 1, the legacy file kept', (t) => {
  const sb = sandbox(t);
  const legacy = path.join(sb.proj, '.claude', '.coalboard.json');
  fs.mkdirSync(path.dirname(legacy), { recursive: true });
  fs.writeFileSync(legacy, '{"rigor":"standard"}');
  const other = '{"rigor":"nasa"}';
  const preload = path.join(sb.dir, 'a4-preload-legacy.mjs');
  fs.writeFileSync(preload, A4_PRELOAD);
  const env = { ...process.env, HOME: sb.home, USERPROFILE: sb.home, TEMP: sb.dir, TMP: sb.dir, TMPDIR: sb.dir, CB_A4_SUFFIX: path.join('.claude', '.coalboard.json'), CB_A4_OTHER: other, CB_A4_WRITE: sb.canonical };
  delete env.CLAUDE_PROJECT_DIR;
  const r = spawnSync(process.execPath, [`--max-old-space-size=${HEAP_MB}`, '--import', pathToFileURL(preload).href, CONFIGURE, '--rigor', 'high'], {
    cwd: sb.proj, env, encoding: 'utf8', timeout: 120000,
  });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /changed while this ran; re-run; nothing was written/);
  assert.equal(fs.readFileSync(sb.canonical, 'utf8'), other, "the other program's bytes are kept");
  assert.equal(fs.readFileSync(legacy, 'utf8'), '{"rigor":"standard"}', 'the legacy file is kept');
});
