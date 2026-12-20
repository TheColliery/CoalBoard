// 62b1: the conductor's fable lines, spawned hermetically (the real hook file, a sandbox HOME and project under os.tmpdir(), the env cleared of
// every CLAUDE_PLUGIN_*, GIT_* and CLAUDE_CONFIG_DIR, CLAUDE_CODE_SESSION_ATTENDED unset). Every folder is made by fs.mkdtempSync and removed in t.after.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HOOK = fileURLToPath(new URL('../../hooks/coalboard-conductor.js', import.meta.url));

function sandbox(t) {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'cb-fable-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = path.join(base, 'home');
  const proj = path.join(base, 'proj');
  fs.mkdirSync(home);
  fs.mkdirSync(proj);
  return { base, home, proj };
}
function env(sb, extra = {}) {
  const e = { ...process.env };
  for (const k of Object.keys(e)) if (k.startsWith('CLAUDE_PLUGIN_') || k.startsWith('GIT_') || k === 'CLAUDE_CONFIG_DIR' || k === 'CLAUDE_CODE_SESSION_ATTENDED') delete e[k];
  return { ...e, HOME: sb.home, USERPROFILE: sb.home, CLAUDE_PROJECT_DIR: sb.proj, ...extra };
}
function run(event, sb, extra = {}, cwd = sb.proj) {
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(event), env: env(sb, extra), cwd, encoding: 'utf8', timeout: 60000, killSignal: 'SIGKILL' });
  return { out: r.stdout || '', err: r.stderr || '', status: r.status };
}
const prompt = (text, extra) => ({ hook_event_name: 'UserPromptSubmit', prompt: text, ...extra });
// the ASK line's own entry and store path, parsed out of the line: the store path is the JSON string that follows 'if ', the entry is the object inside 'folders'.
function parseAsk(line) {
  const store = JSON.parse(line.match(/On \(2\), if (".*?") does not exist yet/)[1]);
  const entry = line.match(/write it whole as \{"schema": 1, "folders": \{(.*?)\}\}; if it exists/)[1];
  return { store, entry };
}
// The project and the user config files the hook reads (the project's own agent dir first; the user's file under the home folder).
function writeProject(sb, cfg) {
  const file = path.join(sb.proj, '.claude', 'coal', 'coalboard.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(cfg));
}
function writeUser(sb, cfg) {
  const file = path.join(sb.home, '.claude', '.coalboard.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(cfg));
}

test('no store and no user file: the prompt line is ASK with the folder and the store path, and the session line says ASK', (t) => {
  const sb = sandbox(t);
  const p = run(prompt('hello'), sb);
  assert.equal(p.status, 0);
  assert.match(p.out, /^\[CoalBoard\] fable: ASK \(decided now: no answer of yours is on record\)\. On \(2\), if ".*" does not exist yet/);
  const s = run({ hook_event_name: 'SessionStart' }, sb);
  assert.match(s.out, /fable \(the top lens rung, real money\): ASK before any fable seat/);
});

// 62b2 LOW-1/LOW-2: the prompt line names the decision's own words, and an answer that cannot take effect in this project says so.
const PROJECT_ASK_NOTE = ' Note: this project file says ask, so you are asked every time here; answers (2) and (3) take effect only once that ask is gone.';
test('62b2 cell 1: a project ask with no user key: the prompt line says this project file decided, and carries the project-ask note', (t) => {
  const sb = sandbox(t);
  writeProject(sb, { fableConsent: 'ask' });
  const p = run(prompt('hello'), sb);
  assert.match(p.out, /^\[CoalBoard\] fable: ASK \(decided now: this project file says ask\)\. On \(2\), if ".*" does not exist yet/);
  assert.ok(p.out.includes(PROJECT_ASK_NOTE), 'the project-ask note is on the line');
});

// 62b3 LOW-5: when the user's own file also says ask, answer (2) still needs that ask gone, and the note says so.
const PROJECT_ASK_NOTE_USER_ASK = ' Note: this project file says ask, so you are asked every time here; answers (2) and (3) take effect only once that ask is gone, and your own file says ask too, so answer (2) also needs that ask gone.';
test('62b3 cell 1: a project ask and your own ask: the prompt line and the session line both say your own ask also blocks answer (2)', (t) => {
  const sb = sandbox(t);
  writeProject(sb, { fableConsent: 'ask' });
  writeUser(sb, { fableConsent: 'ask' });
  const p = run(prompt('hello'), sb);
  assert.match(p.out, /^\[CoalBoard\] fable: ASK \(decided now: this project file says ask\)/);
  assert.ok(p.out.endsWith(PROJECT_ASK_NOTE_USER_ASK), 'the prompt line ends with the user clause');
  const s = run({ hook_event_name: 'SessionStart' }, sb);
  assert.ok(s.out.endsWith(PROJECT_ASK_NOTE_USER_ASK), 'the session line ends with the user clause');
});

test('62b3 cell 2: a project ask with no user key: the line ends at the project-ask note, with no user clause', (t) => {
  const sb = sandbox(t);
  writeProject(sb, { fableConsent: 'ask' });
  const p = run(prompt('hello'), sb);
  assert.ok(p.out.endsWith(PROJECT_ASK_NOTE), 'the line ends with the project-ask note');
  assert.equal(p.out.includes('your own file says ask too'), false, 'no user clause without the user ask');
});

test('62b2 cell 2: a project ask, the user\'s own always, and a store record for the folder: still ASK, with the project-ask note', (t) => {
  const sb = sandbox(t);
  writeProject(sb, { fableConsent: 'ask' });
  writeUser(sb, { fableConsent: 'always' });
  const { store, entry } = parseAsk(run(prompt('hello'), sb).out);
  fs.mkdirSync(path.dirname(store), { recursive: true });
  fs.writeFileSync(store, '{"schema": 1, "folders": {' + entry + '}}');
  const p = run(prompt('hello again'), sb);
  assert.match(p.out, /^\[CoalBoard\] fable: ASK \(decided now: this project file says ask\)/);
  assert.ok(p.out.includes(PROJECT_ASK_NOTE), 'the note says the answer cannot take effect here');
});

test('62b2 cell 3: a project never: the prompt line says this project file decided', (t) => {
  const sb = sandbox(t);
  writeProject(sb, { fableConsent: 'never' });
  const p = run(prompt('hello'), sb);
  assert.match(p.out, /^\[CoalBoard\] fable: NEVER \(decided now: this project file says never\)/);
});

test('62b2 cell 4: a user-file always keeps its own why on the prompt line', (t) => {
  const sb = sandbox(t);
  writeUser(sb, { fableConsent: 'always' });
  const p = run(prompt('hello'), sb);
  assert.match(p.out, /^\[CoalBoard\] fable: ALWAYS \(decided now: your own file says always\)/);
});

test('answer (2) written exactly as the ASK line says is read back by the next prompt as ALWAYS for this folder (cell C)', (t) => {
  const sb = sandbox(t);
  const { store, entry } = parseAsk(run(prompt('hello'), sb).out);
  fs.mkdirSync(path.dirname(store), { recursive: true });
  fs.writeFileSync(store, '{"schema": 1, "folders": {' + entry + '}}');
  const p = run(prompt('hello again'), sb);
  assert.match(p.out, /^\[CoalBoard\] fable: ALWAYS/);
  const s = run({ hook_event_name: 'SessionStart' }, sb);
  assert.match(s.out, /ALWAYS \(your answer for this folder\)/);
});

test('answer (3) written where the ASK line names the global file is read as ALWAYS (cell C3)', (t) => {
  const sb = sandbox(t);
  const line = run(prompt('hello'), sb).out;
  const g = line.match(/in ("[^"]*\.coalboard\.json")/);
  assert.ok(g, 'the ASK line names the global file');
  const globalFile = JSON.parse(g[1]);
  fs.mkdirSync(path.dirname(globalFile), { recursive: true });
  fs.writeFileSync(globalFile, '{"fableConsent": "always"}');
  const s = run({ hook_event_name: 'SessionStart' }, sb);
  assert.match(s.out, /ALWAYS \(your own file says always\)/);
});

test('a project file that says always is not read as always (the project may only lower)', (t) => {
  const sb = sandbox(t);
  fs.writeFileSync(path.join(sb.proj, '.coalboard.json'), '{"fableConsent": "always"}');
  const p = run(prompt('hello'), sb);
  assert.match(p.out, /^\[CoalBoard\] fable: ASK/);
});

test('the consent folder is the process folder, not the payload cwd (cell D)', (t) => {
  const sb = sandbox(t);
  const other = path.join(sb.base, 'other');
  fs.mkdirSync(other);
  const real = fs.realpathSync.native(other);
  const p = run(prompt('hello', { cwd: other }), sb, {}, sb.proj);
  assert.ok(!p.out.includes(JSON.stringify(real)), 'the payload cwd is never the consent folder');
  assert.ok(p.out.includes(JSON.stringify(fs.realpathSync.native(sb.proj))), 'the process folder is the consent folder');
});

test('CLAUDE_PROJECT_DIR that does not hold the working folder is not used for the consent folder (cell D)', (t) => {
  const sb = sandbox(t);
  const elsewhere = path.join(sb.base, 'elsewhere');
  fs.mkdirSync(elsewhere);
  const p = run(prompt('hello'), sb, { CLAUDE_PROJECT_DIR: elsewhere });
  assert.ok(!p.out.includes(JSON.stringify(fs.realpathSync.native(elsewhere))), 'the folder that does not hold the working folder is not named');
  assert.ok(p.out.includes(JSON.stringify(fs.realpathSync.native(sb.proj))), 'the working folder is named');
});

test('CLAUDE_CONFIG_DIR moves the store path, not the global file (cell D)', (t) => {
  const sb = sandbox(t);
  const cfg = path.join(sb.base, 'cfg');
  fs.mkdirSync(cfg);
  const p = run(prompt('hello'), sb, { CLAUDE_CONFIG_DIR: cfg });
  assert.ok(p.out.includes(JSON.stringify(path.join(fs.realpathSync.native(cfg), 'coal', 'coalboard', 'fable-consent.json'))), 'the store path is under CLAUDE_CONFIG_DIR');
  assert.ok(p.out.includes(JSON.stringify(path.join(sb.home, '.claude', '.coalboard.json'))), 'the global file stays under HOME');
});
