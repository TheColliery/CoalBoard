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
  assert.equal(p.out, '[CoalBoard] fable: ASK (for this prompt only: no answer of yours is on record)');
  const s = run({ hook_event_name: 'SessionStart' }, sb);
  // 62b8 N-r7-1 (named): the session text names the word as "the fable: word" on the "[CoalBoard] fable:" line; the doubled "[CoalBoard] fable: word" is the defect.
  assert.match(s.out, /fable \(the top lens rung, real money\): the answer is the fable: word on the \[CoalBoard\] fable: line printed at THIS prompt/);
});

// 62b2 LOW-1/LOW-2: the prompt line names the decision's own words, and an answer that cannot take effect in this project says so.
const PROJECT_ASK_NOTE = 'If it says ASK because this project file says ask, answers (2) and (3) take effect only once that ask is gone';
test('62b2 cell 1: a project ask with no user key: the prompt line says this project file decided, and carries the project-ask note', (t) => {
  const sb = sandbox(t);
  writeProject(sb, { fableConsent: 'ask' });
  const p = run(prompt('hello'), sb);
  assert.equal(p.out, '[CoalBoard] fable: ASK (for this prompt only: this project file says ask)');
  assert.ok(run({ hook_event_name: 'SessionStart' }, sb).out.includes(PROJECT_ASK_NOTE), 'the session text carries the project-ask condition');
});

// 62b3 LOW-5: when the user's own file also says ask, answer (2) still needs that ask gone, and the note says so.
const PROJECT_ASK_NOTE_USER_ASK = 'and if your own file also says ask, answer (2) also needs that ask gone.';
test('62b3 cell 1: a project ask and your own ask: the prompt line and the session line both say your own ask also blocks answer (2)', (t) => {
  const sb = sandbox(t);
  writeProject(sb, { fableConsent: 'ask' });
  writeUser(sb, { fableConsent: 'ask' });
  const p = run(prompt('hello'), sb);
  assert.equal(p.out, '[CoalBoard] fable: ASK (for this prompt only: this project file says ask)');
  const s = run({ hook_event_name: 'SessionStart' }, sb);
  assert.ok(s.out.includes(PROJECT_ASK_NOTE_USER_ASK), 'the session text carries the user clause (62b7: moved from the prompt line)');
});

test('62b3 cell 2: a project ask with no user key: the line ends at the project-ask note, with no user clause', (t) => {
  const sb = sandbox(t);
  writeProject(sb, { fableConsent: 'ask' });
  const p = run(prompt('hello'), sb);
  assert.equal(p.out, '[CoalBoard] fable: ASK (for this prompt only: this project file says ask)');
  assert.ok(run({ hook_event_name: 'SessionStart' }, sb).out.includes(PROJECT_ASK_NOTE), 'the session text carries the project-ask condition');
});

test('62b2 cell 2: a project ask, the user\'s own always, and a store record for the folder: still ASK, with the project-ask note', (t) => {
  const sb = sandbox(t);
  writeProject(sb, { fableConsent: 'ask' });
  writeUser(sb, { fableConsent: 'always' });
  const { store, entry } = parseAsk(run({ hook_event_name: 'SessionStart' }, sb).out);
  fs.mkdirSync(path.dirname(store), { recursive: true });
  fs.writeFileSync(store, '{"schema": 1, "folders": {' + entry + '}}');
  const p = run(prompt('hello again'), sb);
  assert.equal(p.out, '[CoalBoard] fable: ASK (for this prompt only: this project file says ask)');
  assert.ok(run({ hook_event_name: 'SessionStart' }, sb).out.includes(PROJECT_ASK_NOTE), 'the session text says the answer cannot take effect here');
});

test('62b2 cell 3: a project never: the prompt line says this project file decided', (t) => {
  const sb = sandbox(t);
  writeProject(sb, { fableConsent: 'never' });
  const p = run(prompt('hello'), sb);
  assert.match(p.out, /^\[CoalBoard\] fable: NEVER \(for this prompt only: this project file says never\)$/);
});

test('62b2 cell 4: a user-file always keeps its own why on the prompt line', (t) => {
  const sb = sandbox(t);
  writeUser(sb, { fableConsent: 'always' });
  const p = run(prompt('hello'), sb);
  assert.match(p.out, /^\[CoalBoard\] fable: ALWAYS \(for this prompt only: your own file says always\)$/);
});

test('answer (2) written exactly as the ASK line says is read back by the next prompt as ALWAYS for this folder (cell C)', (t) => {
  const sb = sandbox(t);
  const { store, entry } = parseAsk(run({ hook_event_name: 'SessionStart' }, sb).out);
  fs.mkdirSync(path.dirname(store), { recursive: true });
  fs.writeFileSync(store, '{"schema": 1, "folders": {' + entry + '}}');
  const p = run(prompt('hello again'), sb);
  assert.match(p.out, /^\[CoalBoard\] fable: ALWAYS/);
  const s = run({ hook_event_name: 'SessionStart' }, sb);
  assert.equal(/(ALWAYS|NEVER|ASK) \(/.test(s.out), false, 'the session text names no decision word for this folder (62b7 point 2)');
});

test('answer (3) written where the ASK line names the global file is read as ALWAYS (cell C3)', (t) => {
  const sb = sandbox(t);
  const line = run({ hook_event_name: 'SessionStart' }, sb).out;
  const g = line.match(/in ("[^"]*\.coalboard\.json")/);
  assert.ok(g, 'the session text names the global file');
  const globalFile = JSON.parse(g[1]);
  fs.mkdirSync(path.dirname(globalFile), { recursive: true });
  fs.writeFileSync(globalFile, '{"fableConsent": "always"}');
  assert.match(run(prompt('hello'), sb).out, /^\[CoalBoard\] fable: ALWAYS \(for this prompt only: your own file says always\)$/);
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
  const p = run({ hook_event_name: 'SessionStart', cwd: other }, sb, {}, sb.proj);
  assert.ok(!p.out.includes(JSON.stringify(real)), 'the payload cwd is never the consent folder');
  assert.ok(p.out.includes(JSON.stringify(fs.realpathSync.native(sb.proj))), 'the process folder is the consent folder');
});

test('CLAUDE_PROJECT_DIR that does not hold the working folder is not used for the consent folder (cell D)', (t) => {
  const sb = sandbox(t);
  const elsewhere = path.join(sb.base, 'elsewhere');
  fs.mkdirSync(elsewhere);
  const p = run({ hook_event_name: 'SessionStart' }, sb, { CLAUDE_PROJECT_DIR: elsewhere });
  assert.ok(!p.out.includes(JSON.stringify(fs.realpathSync.native(elsewhere))), 'the folder that does not hold the working folder is not named');
  assert.ok(p.out.includes(JSON.stringify(fs.realpathSync.native(sb.proj))), 'the working folder is named');
});

test('CLAUDE_CONFIG_DIR moves the store path, not the global file (cell D)', (t) => {
  const sb = sandbox(t);
  const cfg = path.join(sb.base, 'cfg');
  fs.mkdirSync(cfg);
  const p = run({ hook_event_name: 'SessionStart' }, sb, { CLAUDE_CONFIG_DIR: cfg });
  assert.ok(p.out.includes(JSON.stringify(path.join(fs.realpathSync.native(cfg), 'coal', 'coalboard', 'fable-consent.json'))), 'the store path is under CLAUDE_CONFIG_DIR');
  assert.ok(p.out.includes(JSON.stringify(path.join(sb.home, '.claude', '.coalboard.json'))), 'the global file stays under HOME');
});

// 62b7 point 3: over every decision state and every event the hook prints from, the session text is ONE text (byte-equal across states, naming no decision word
// for this folder), and the only decision word any printed text carries is the per-prompt line's own `[CoalBoard] fable: X (for this prompt only: ...)`.
const DECISION_WORD = /\b(ALWAYS|NEVER|ASK) \(/;
const PER_PROMPT = /\[CoalBoard\] fable: (ALWAYS|NEVER|ASK) \(for this prompt only: [^)]*\)/g;
test('62b7 point 3: the session text is byte-equal across every decision state, and no printed text but the per-prompt line names a decision word', (t) => {
  const states = [
    ['no record', () => {}],
    ['user never', (sb) => writeUser(sb, { fableConsent: 'never' })],
    ['user ask', (sb) => writeUser(sb, { fableConsent: 'ask' })],
    ['user always', (sb) => writeUser(sb, { fableConsent: 'always' })],
    ['project never', (sb) => writeProject(sb, { fableConsent: 'never' })],
    ['project ask', (sb) => writeProject(sb, { fableConsent: 'ask' })],
    ['project always', (sb) => writeProject(sb, { fableConsent: 'always' })],
    ['folder record', (sb) => {
      const { store, entry } = parseAsk(run({ hook_event_name: 'SessionStart' }, sb).out);
      fs.mkdirSync(path.dirname(store), { recursive: true });
      fs.writeFileSync(store, '{"schema": 1, "folders": {' + entry + '}}');
    }],
  ];
  const prompts = ['hello', 'สวัสดี ช่วยดูไฟล์นี้หน่อย', 'please review the auth token handling and the security of the login'];
  const extraEvents = [{}, { hook_event_name: 'PreCompact' }, { hook_event_name: 'SomeFutureEvent' }];
  let firstSession = null;
  // one sandbox for every state, so the folder and its inode are the same; the config is reset before each state.
  const sb = sandbox(t);
  for (const [name, setup] of states) {
    fs.rmSync(path.join(sb.proj, '.claude'), { recursive: true, force: true });
    fs.rmSync(path.join(sb.home, '.claude'), { recursive: true, force: true });
    setup(sb);
    const session = run({ hook_event_name: 'SessionStart' }, sb).out;
    // 62b8 (named turn): the doubled "[CoalBoard] fable: word" pin moved with the N-r7-1 fix, the same words as the cell at line 56.
    assert.match(session, /fable \(the top lens rung, real money\): the answer is the fable: word on the \[CoalBoard\] fable: line/, `${name}: the session text is printed`);
    assert.equal(DECISION_WORD.test(session), false, `${name}: the session text names no decision word for this folder`);
    // the fable sentence is the last part of the SessionStart line; the config-path notice before it legitimately follows the user file, so only the sentence is compared.
    const fablePart = session.slice(session.indexOf('fable (the top lens rung'));
    if (firstSession === null) firstSession = fablePart;
    assert.equal(fablePart, firstSession, `${name}: the session text is byte-equal to the other states`);
    for (const text of prompts) {
      const p = run(prompt(text), sb).out;
      assert.equal(p.includes('fable (the top lens rung'), false, `${name}: the session text never rides the prompt`);
      assert.equal(p.replace(PER_PROMPT, '').match(DECISION_WORD), null, `${name}: a decision word outside the per-prompt line: ${text.slice(0, 20)}`);
    }
    for (const ev of extraEvents) {
      const out = run(ev, sb).out;
      assert.equal(/fable \(the top lens rung/.test(out), false, `${name}: the session text is not printed on ${JSON.stringify(ev)}`);
      assert.equal(DECISION_WORD.test(out), false, `${name}: no decision word on ${JSON.stringify(ev)}`);
    }
  }
});

// 62b7 point 5 (T-63b6-1): the project list bound (PROJECT_LIST_MAX = 500) is proved by the entries it matches, never by a clock. A total
// wall time is the runner's own speed (hooks-safety.md section 2), and the 200,000-entry file this test used to build was read and parsed whole before
// the bound ran, so the old 2000 ms clock measured JSON.parse. A slow Windows Node 22 CI run (50683100980) crossed the clock with the bound intact.
test('62b7 point 5: a project criticalKeywords entry past index 500 is not matched; the same word at index 100 is', (t) => {
  const sb = sandbox(t);
  const kw = Array.from({ length: 700 }, (_, i) => `zzq${i}`);
  kw[600] = 'lazyfoxwitness';
  writeProject(sb, { criticalKeywords: kw });
  const past = run(prompt('please review the lazyfoxwitness now'), sb);
  assert.equal(past.status, 0, 'the hook exits 0');
  assert.ok(!past.out.includes('CRITICAL signal'), 'the entry at index 600 is past the 500 bound, so it matches nothing');
  kw[600] = 'zzq600';
  kw[100] = 'lazyfoxwitness';
  writeProject(sb, { criticalKeywords: kw });
  const near = run(prompt('please review the lazyfoxwitness now'), sb);
  assert.equal(near.status, 0, 'the hook exits 0');
  assert.ok(near.out.includes('CRITICAL signal (keyword:'), 'the same word at index 100 is inside the bound and matches');
});

// 62b7 point 5 (T-63b6-1): the same hook, the same 100,000-character prompt, the same box, a RATIO of the big config's median to the baseline's median,
// never a total. Why a ratio: a total wall clock is the runner's (hooks-safety.md section 2). Why 10: measured 2026-12-21 at about 2.5 to 2.8 bounded and
// about 27.7 with the bound removed, so 10 sits about 3.7x over the bounded ratio (a runner slow for both runs stays green) and about 2.8x under the
// unbounded one (a removed bound goes red).
test('62b7 point 5: a 3 x 34,000-entry project config (under the 1 MiB cap) costs the prompt hook under 10x a baseline run with {}', (t) => {
  const sb = sandbox(t);
  const text = 'The quick brown fox jumps over the lazy dog. '.repeat(2300).slice(0, 100000);
  const med = (a) => a.slice().sort((x, y) => x - y)[1];
  const timeThree = () => [0, 1, 2].map(() => {
    const t0 = process.hrtime.bigint();
    const p = run(prompt(text), sb);
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    assert.equal(p.status, 0, 'the hook exits 0');
    return ms;
  });
  writeProject(sb, {});
  const baseline = timeThree();
  const entries = (tag) => Array.from({ length: 34000 }, (_, i) => `${tag}${i}`);
  writeProject(sb, { criticalKeywords: entries('k'), criticalPaths: entries('p'), criticalImports: entries('m') });
  const bytes = fs.statSync(path.join(sb.proj, '.claude', 'coal', 'coalboard.json')).size;
  assert.ok(bytes < 1048576, `the project config is ${bytes} bytes, which must be under the 1 MiB cap so the bound is what is measured`);
  const big = timeThree();
  const ratio = med(big) / med(baseline);
  assert.ok(ratio < 10, `ratio ${ratio.toFixed(2)}: big median ${med(big).toFixed(0)} ms over baseline median ${med(baseline).toFixed(0)} ms, must be under 10`);
});

// 63b1 (T-62b7-8): the project config is read at most 1 MiB (CoalTipple's cap, hooks/coaltipple-conductor.js MAX_CONFIG_BYTES at commit 6a5cbda). A file over the
// cap is refused with the reason 'too large' (SessionStart prints it as an UNREADABLE line) and nothing from it is used; a file of exactly the cap is read whole.
const CONFIG_CAP = 1024 * 1024;
const OVER_HEAD = '{"coalboardMode":"off","pad":"';
function writeBigProject(sb, bytes, head) {
  const file = path.join(sb.proj, '.claude', 'coal', 'coalboard.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, head + 'x'.repeat(bytes - head.length - 2) + '"}');
}
function spawnHook(sb, event) {
  return spawnSync(process.execPath, [HOOK], { input: JSON.stringify(event), env: env(sb), cwd: sb.proj, encoding: 'utf8', timeout: 60000, killSignal: 'SIGKILL' });
}
test('63b1 (T-62b7-8): a project config over 1 MiB is refused as too large and nothing from it is used: the session line names it and the board stays on', (t) => {
  const sb = sandbox(t);
  writeBigProject(sb, 2 * CONFIG_CAP, OVER_HEAD);
  const r = spawnHook(sb, { hook_event_name: 'SessionStart' });
  assert.equal(r.signal, null, 'the hook exits on its own, never by the timeout');
  assert.equal(r.status, 0);
  assert.match(r.stdout, /UNREADABLE: [^;]+ exists but is not a readable config \(too large\); it was skipped/);
  assert.match(r.stdout, /Consensus board available/, 'the refused file\'s coalboardMode off is not used, so the board is on');
});
test('63b1 (T-62b7-8): a project config of exactly 1 MiB is read whole: its coalboardMode off is honoured (control)', (t) => {
  const sb = sandbox(t);
  writeBigProject(sb, CONFIG_CAP, OVER_HEAD);
  const r = spawnHook(sb, { hook_event_name: 'SessionStart' });
  assert.equal(r.status, 0);
  assert.doesNotMatch(r.stdout, /too large/);
  assert.doesNotMatch(r.stdout, /Consensus board available/, 'coalboardMode off in a file of exactly the cap is honoured');
});
test('63b1 (T-62b7-8): with a 2 MiB project config and a 100,000-character prompt the hook exits on its own and still prints the fable line', (t) => {
  const sb = sandbox(t);
  writeBigProject(sb, 2 * CONFIG_CAP, OVER_HEAD);
  const r = spawnHook(sb, prompt('hello '.repeat(16667)));
  assert.equal(r.signal, null, 'the hook exits on its own, never by the timeout');
  assert.equal(r.status, 0);
  assert.ok(r.stdout.includes('[CoalBoard] fable:'), 'the fable line is printed');
});
