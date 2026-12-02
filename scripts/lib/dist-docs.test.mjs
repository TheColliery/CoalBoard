// 29bo (CWK3-001): the plugin folder's README. plugin/README.md is generated from plugin-src/README.md by scripts/build-plugin.mjs, and
// the directory reads it. These legs prove the word count (code blocks do not count), the source map, every verify finding, and that a
// build with a missing source refuses BEFORE it removes the old dist. Fixtures are built under os.tmpdir() and removed in a teardown.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DIST_DOCS, DOC_MIN_WORDS, docWords, distDocSource, checkDistDocs } from './dist-docs.mjs';
import { buildDist } from '../build-plugin.mjs';
import { removeTree } from './test-teardown.mjs';

const words = (n, prefix = 'w') => Array.from({ length: n }, (_, i) => `${prefix}${i}`).join(' ');
const good = words(DOC_MIN_WORDS + 5);

function fixture(t, { src = good, dist = good, skipSrc = false, skipDist = false } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-distdocs-'));
  t.after(() => removeTree(tmp));
  const srcRoot = path.join(tmp, 'src');
  const distRoot = path.join(tmp, 'dist');
  fs.mkdirSync(path.join(srcRoot, 'plugin-src'), { recursive: true });
  fs.mkdirSync(distRoot, { recursive: true });
  if (!skipSrc) fs.writeFileSync(path.join(srcRoot, 'plugin-src', 'README.md'), src);
  if (!skipDist) fs.writeFileSync(path.join(distRoot, 'README.md'), dist);
  return { srcRoot, distRoot };
}

test('the map: plugin-src/README.md ships as plugin/README.md, and the directory minimum is 40 words', () => {
  assert.deepEqual(DIST_DOCS, [{ src: 'plugin-src/README.md', dst: 'README.md' }]);
  assert.equal(DOC_MIN_WORDS, 40);
});

test('docWords counts the words outside fenced code blocks only', () => {
  assert.equal(docWords('one two three\n```\na b c d e f g h i j\n```\nfour five'), 5);
});

test('docWords treats a fence that never closes as code, so the rest of the file does not count', () => {
  assert.equal(docWords('one two\n```\nx y z'), 2);
  assert.equal(docWords(''), 0);
});

test('distDocSource names the source of the dist README and nothing else', () => {
  assert.equal(distDocSource('README.md'), 'plugin-src/README.md');
  assert.equal(distDocSource('commands/update.md'), null);
});

test('a fresh copy that is byte-equal and at least 40 words is clean', (t) => {
  const { srcRoot, distRoot } = fixture(t);
  assert.deepEqual(checkDistDocs(distRoot, srcRoot), []);
});

test('a dist README that is missing is a finding naming plugin/README.md', (t) => {
  const { srcRoot, distRoot } = fixture(t, { skipDist: true });
  const f = checkDistDocs(distRoot, srcRoot);
  assert.equal(f.length, 1, f.join('\n'));
  assert.match(f[0], /plugin\/README\.md is missing/);
});

test('a dist README that differs from its source is a stale finding', (t) => {
  const { srcRoot, distRoot } = fixture(t, { dist: good + ' changed' });
  const f = checkDistDocs(distRoot, srcRoot);
  assert.equal(f.length, 1, f.join('\n'));
  assert.match(f[0], /plugin\/README\.md is stale vs plugin-src\/README\.md/);
});

test('a missing source is a finding naming plugin-src/README.md, and no word count is made of it', (t) => {
  const { srcRoot, distRoot } = fixture(t, { skipSrc: true });
  const f = checkDistDocs(distRoot, srcRoot);
  assert.equal(f.length, 1, f.join('\n'));
  assert.match(f[0], /plugin-src\/README\.md is missing/);
});

test('a source under the 40-word minimum is a finding that states the count', (t) => {
  const { srcRoot, distRoot } = fixture(t, { src: words(39), dist: words(39) });
  const f = checkDistDocs(distRoot, srcRoot);
  assert.equal(f.length, 1, f.join('\n'));
  assert.match(f[0], /has 39 words outside code blocks; the directory minimum is 40/);
});

test('code blocks do not satisfy the minimum: 10 prose words plus 100 code words is a finding of 10', (t) => {
  const text = words(10) + '\n```\n' + words(100, 'c') + '\n```\n';
  const { srcRoot, distRoot } = fixture(t, { src: text, dist: text });
  const f = checkDistDocs(distRoot, srcRoot);
  assert.match(f.join('\n'), /has 10 words outside code blocks/);
});

test('buildDist refuses a missing README source BEFORE it removes the old dist, which stays as it was', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-distbuild-'));
  t.after(() => removeTree(tmp));
  const srcRoot = path.join(tmp, 'src');
  const distRoot = path.join(tmp, 'dist');
  fs.mkdirSync(srcRoot, { recursive: true });
  fs.mkdirSync(distRoot, { recursive: true });
  fs.writeFileSync(path.join(distRoot, 'keep.txt'), 'old dist');
  assert.throws(() => buildDist(distRoot, srcRoot), /plugin-src\/README\.md is missing or not a file/);
  assert.equal(fs.readFileSync(path.join(distRoot, 'keep.txt'), 'utf8'), 'old dist');
});

// L3: a CRLF-only checkout of the same text is not stale (dist-compare's filesEqual, the room's content helper).
test('L3: a CRLF-only difference from the source is not stale', (t) => {
  const { srcRoot, distRoot } = fixture(t, { src: good + '\n', dist: good + '\r\n' });
  assert.deepEqual(checkDistDocs(distRoot, srcRoot), []);
});

// CodeQL js/file-system-race (alert #13): each file is read once, inside a try. A directory or a vanished file is the "missing" finding; any other read error
// stays loud. The injected reader proves the mapping, since a real fs cannot be raced from a test.
test('a directory at the source path reads as missing, not as a crash', (t) => {
  const { srcRoot, distRoot } = fixture(t);
  fs.rmSync(path.join(srcRoot, 'plugin-src', 'README.md'));
  fs.mkdirSync(path.join(srcRoot, 'plugin-src', 'README.md'));
  const f = checkDistDocs(distRoot, srcRoot);
  assert.equal(f.length, 1, f.join('\n'));
  assert.match(f[0], /plugin-src\/README\.md is missing/);
});

test('RED-FIRST: a directory at the dist path reads as missing, not as a crash', (t) => {
  const { srcRoot, distRoot } = fixture(t, { skipDist: true });
  fs.mkdirSync(path.join(distRoot, 'README.md'));
  const f = checkDistDocs(distRoot, srcRoot);
  assert.equal(f.length, 1, f.join('\n'));
  assert.match(f[0], /plugin\/README\.md is missing/);
});

test('RED-FIRST: a source read that fails with EISDIR reads as missing', (t) => {
  const { srcRoot, distRoot } = fixture(t);
  const read = () => { const e = new Error('EISDIR: illegal operation on a directory'); e.code = 'EISDIR'; throw e; };
  assert.deepEqual(checkDistDocs(distRoot, srcRoot, { read }), ['plugin-src/README.md is missing; the plugin README has no source']);
});

test('RED-FIRST: a source read that fails with any other code stays loud', (t) => {
  const { srcRoot, distRoot } = fixture(t);
  const read = () => { const e = new Error('EACCES: permission denied'); e.code = 'EACCES'; throw e; };
  assert.throws(() => checkDistDocs(distRoot, srcRoot, { read }), { code: 'EACCES' });
});

// L4: the fence rule follows the markdown spec: a fence closes on the same kind, at least the opener's length, and nothing else on the line.
test('L4: a tilde fence is code, so its words do not count', () => {
  assert.equal(docWords(words(10) + '\n~~~\n' + words(50, 'c') + '\n~~~\n'), 10);
});

test('L4: a fence closes only on a run of its own kind at least as long as its opener', () => {
  assert.equal(docWords('one two three\n````md\n```js\na b c d e f g h i j\n```\n````\nfour five'), 5);
});

test('L4: an info-string line inside a fence does not close it', () => {
  assert.equal(docWords('one\n```\nc1 c2 c3\n```js\nc4 c5\n```\ntwo'), 2);
});

// M1: the build must run when invoked through a link (junction), not only by its direct path. Fixture under os.tmpdir(), torn down.
const HERE = path.dirname(fileURLToPath(import.meta.url));
function buildFixture(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-buildlink-'));
  t.after(() => removeTree(tmp));
  fs.mkdirSync(path.join(tmp, 'scripts', 'lib'), { recursive: true });
  fs.copyFileSync(path.join(HERE, '..', 'build-plugin.mjs'), path.join(tmp, 'scripts', 'build-plugin.mjs'));
  for (const f of ['dist-docs.mjs', 'dist-compare.mjs']) fs.copyFileSync(path.join(HERE, f), path.join(tmp, 'scripts', 'lib', f));
  for (const d of ['skills', 'hooks', 'commands', 'agents']) { fs.mkdirSync(path.join(tmp, d, 'x'), { recursive: true }); fs.writeFileSync(path.join(tmp, d, 'x', 'f.md'), 'x\n'); }
  fs.mkdirSync(path.join(tmp, '.claude-plugin'), { recursive: true });
  fs.writeFileSync(path.join(tmp, '.claude-plugin', 'plugin.json'), '{}\n');
  fs.writeFileSync(path.join(tmp, 'icon.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47])); // 29mn I: the icon sits at the plugin root, never inside .claude-plugin/
  fs.mkdirSync(path.join(tmp, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'assets', 'logo.svg'), '<svg/>\n');
  fs.mkdirSync(path.join(tmp, 'plugin-src'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'plugin-src', 'README.md'), good + '\n');
  // 35a: the plugin-root sources build-plugin now requires (DIST_ROOT_FILES). The fixture carries them so the build is the thing under test.
  fs.writeFileSync(path.join(tmp, 'plugin-src', 'plugin.json'), '{"name":"coalboard","displayName":"CoalBoard"}\n');
  fs.writeFileSync(path.join(tmp, 'plugin-src', 'hooks.json'), '{ "coalboard": {} }\n');
  fs.mkdirSync(path.join(tmp, 'home'), { recursive: true });
  return tmp;
}

// CodeRabbit t284: the build CLI runs with HOME and the temp variables inside the fixture, never the real profile. The smallest local equivalent of
// verify.test.mjs's sandboxVars, which is not exported.
const sandboxEnv = (home) => ({ ...process.env, HOME: home, USERPROFILE: home, TMPDIR: home, TMP: home, TEMP: home });

test('M1 control: the build run by its direct path writes plugin/README.md', (t) => {
  const tmp = buildFixture(t);
  const r = spawnSync(process.execPath, [path.join(tmp, 'scripts', 'build-plugin.mjs')], { encoding: 'utf8', timeout: 120000, env: sandboxEnv(path.join(tmp, 'home')) });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.readFileSync(path.join(tmp, 'plugin', 'README.md'), 'utf8'), good + '\n');
  // The plugin icon and assets/ ship with the dist: a build that drops either one stays silent otherwise (verify's orphan walk only sees what is there).
  assert.ok(fs.existsSync(path.join(tmp, 'plugin', 'icon.png')), 'the plugin icon is at the dist root (29mn I)');
  assert.ok(!fs.existsSync(path.join(tmp, 'plugin', '.claude-plugin', 'icon.png')), 'the old dist path inside .claude-plugin/ is gone (29mn I)');
  assert.ok(fs.existsSync(path.join(tmp, 'plugin', 'assets', 'logo.svg')), 'the assets/ logo is in the dist');
});

// 35a LOW-6 (INSPECT bounce): the build copies the two plugin-root files to the dist root, byte-equal to their sources. Nothing else pinned this, so a
// build that dropped the copy left verify's orphan walk with nothing to see. Red on the reviewer's mutant that copies only DIST_DOCS.
test('35a LOW-6: the build copies plugin-src/plugin.json and plugin-src/hooks.json to the dist root, byte-equal', (t) => {
  const tmp = buildFixture(t);
  const r = spawnSync(process.execPath, [path.join(tmp, 'scripts', 'build-plugin.mjs')], { encoding: 'utf8', timeout: 120000, env: sandboxEnv(path.join(tmp, 'home')) });
  assert.equal(r.status, 0, r.stderr);
  for (const f of ['plugin.json', 'hooks.json']) {
    assert.equal(fs.readFileSync(path.join(tmp, 'plugin', f), 'utf8'), fs.readFileSync(path.join(tmp, 'plugin-src', f), 'utf8'), `plugin/${f} is the source copy`);
  }
});

test('35a: a missing plugin-root source (plugin-src/hooks.json) makes the build refuse and keep the old dist', (t) => {
  const tmp = buildFixture(t);
  fs.rmSync(path.join(tmp, 'plugin-src', 'hooks.json'));
  fs.mkdirSync(path.join(tmp, 'plugin'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'plugin', 'old.txt'), 'kept\n');
  const r = spawnSync(process.execPath, [path.join(tmp, 'scripts', 'build-plugin.mjs')], { encoding: 'utf8', timeout: 120000, env: sandboxEnv(path.join(tmp, 'home')) });
  assert.notEqual(r.status, 0, 'the build must refuse');
  assert.match(r.stderr, /plugin-src\/hooks\.json is missing/);
  assert.equal(fs.readFileSync(path.join(tmp, 'plugin', 'old.txt'), 'utf8'), 'kept\n', 'the old dist is kept');
});

test('M1 RED-FIRST: the build run through a junction still builds, given an absolute argv', (t) => {
  const tmp = buildFixture(t);
  const link = path.join(tmp, 'linked');
  try { fs.symlinkSync(path.join(tmp, 'scripts'), link, 'junction'); } catch (e) { t.skip(`no junction on this volume (${e.code})`); return; }
  const r = spawnSync(process.execPath, [path.join(link, 'build-plugin.mjs')], { encoding: 'utf8', timeout: 120000, env: sandboxEnv(path.join(tmp, 'home')) });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(path.join(tmp, 'plugin', 'README.md')), 'the build through a junction did nothing: ' + r.stdout);
});

test('M1 RED-FIRST: the build run with a relative argv from inside the junction still builds', (t) => {
  const tmp = buildFixture(t);
  const link = path.join(tmp, 'linked');
  try { fs.symlinkSync(path.join(tmp, 'scripts'), link, 'junction'); } catch (e) { t.skip(`no junction on this volume (${e.code})`); return; }
  const r = spawnSync(process.execPath, ['build-plugin.mjs'], { cwd: link, encoding: 'utf8', timeout: 120000, env: sandboxEnv(path.join(tmp, 'home')) });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(path.join(tmp, 'plugin', 'README.md')), 'the relative build through a junction did nothing: ' + r.stdout);
});
