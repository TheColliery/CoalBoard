// 29eh: the conductor decides the session's attended state from the machine, never from a reader. CLAUDE_CODE_SESSION_ATTENDED: only the exact
// value "1" is attended; any other value, and an absent variable, is unattended. The SessionStart line carries the decided sentence; the per-prompt
// line carries no attended state of its own (it is replayed on --resume) and points at the start line. Hermetic spawn tests (hooks-safety section 7)
// on the real hook, both surfaces (the source and the dist copy), every value of the variable. The env is built from every process.env key except
// the CLAUDE_* ones, so a seat's own CLAUDE_CODE_SESSION_ATTENDED is never inherited. The T-29eb-2 leg: the update stamp is written temp-then-rename.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { removeTree } from './test-teardown.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SURFACES = ['hooks/coalboard-conductor.js', 'plugin/hooks/coalboard-conductor.js'];
// The four states the variable can be in: absent, the one attended value, and two unattended values (0 and an odd one).
const STATES = [undefined, '1', '0', 'yes'];
const SESSION_ATTENDED = 'A user can answer this session, so the consent steps run as written; during a board run, nothing outside .coalboard/ is written until the GATE 3 apply is answered (one exception, under ask only: your own global config sets applyConsent false, or rigor relaxed with no applyConsent key, and no project config sets applyConsent true: then the apply question is skipped); CONFIRM at GATE 1 only convenes the board, the task\'s own words never answer GATE 3, and CANCEL releases the task. The skill\'s own writes are excepted, and the change the task asks for is never one of them: it waits for GATE 3. The On-disk output ledger, SKILL.md, names them.';
const SESSION_UNATTENDED = 'No user can answer this session, so the board is not convened';
const PROMPT_POINTER = "act on this session's CoalBoard start line";
const OLD_ASK = 'HALT and ask the user (question-box)';
const OLD_CONSENT = 'then ask whether to convene the board; do not write until consent';
// A prompt that trips two D_KEYWORDS seeds (auth, token), so the per-prompt CRITICAL line is emitted.
const TRIP = 'rotate the auth token in the login flow';

function label(v) { return v === undefined ? 'unset' : `"${v}"`; }

function sandbox(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-conductor-attended-'));
  t.after(() => removeTree(dir));
  const home = path.join(dir, 'home');
  const proj = path.join(dir, 'proj');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(proj, { recursive: true });
  return { dir, home, proj };
}

function env(sb, attended) {
  const e = { ...process.env };
  for (const k of Object.keys(e)) if (k.startsWith('CLAUDE_')) delete e[k];
  Object.assign(e, { HOME: sb.home, USERPROFILE: sb.home, TEMP: sb.dir, TMP: sb.dir, TMPDIR: sb.dir, CLAUDE_PROJECT_DIR: sb.proj });
  if (attended !== undefined) e.CLAUDE_CODE_SESSION_ATTENDED = attended;
  return e;
}

function run(hookRel, sb, attended, payload) {
  return spawnSync(process.execPath, [path.join(repo, hookRel)], {
    cwd: sb.proj, env: env(sb, attended), input: JSON.stringify(payload), encoding: 'utf8', timeout: 30000,
  });
}

function assertClean(r) {
  assert.equal(r.status, 0, `exit 0 on every leg, got ${r.status}: ${r.stderr}`);
  assert.equal(r.stderr, '', 'no stderr on any leg');
}

function writeGlobal(sb, cfg) {
  fs.mkdirSync(path.join(sb.home, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(sb.home, '.claude', '.coalboard.json'), JSON.stringify(cfg));
}

// 45f C10 (T-36l-1, design §4): the attended line names the staging folder by its rule ("staged under .coalboard/"), not the default
// path, which a global stagingDir can move. Real hook, both copies, attended "1".
for (const hook of SURFACES) {
  test(`${hook}: the attended start line names the staging folder as .coalboard/ and never proposed/ (C10)`, (t) => {
    const sb = sandbox(t);
    const r = run(hook, sb, '1', { hook_event_name: 'SessionStart' });
    assertClean(r);
    assert.ok(!r.stdout.includes('proposed/'), `the attended line must not name the default folder: ${r.stdout}`);
    assert.ok(r.stdout.includes('staged under .coalboard/'), `the attended line names the .coalboard/ rule: ${r.stdout}`);
  });
}

for (const hook of SURFACES) {
  test(`${hook}: attended "1" carries the attended sentence and no unattended one (SessionStart)`, (t) => {
    const sb = sandbox(t);
    const r = run(hook, sb, '1', { hook_event_name: 'SessionStart' });
    assertClean(r);
    assert.ok(r.stdout.includes(SESSION_ATTENDED), `attended sentence missing: ${r.stdout}`);
    assert.ok(!r.stdout.includes(SESSION_UNATTENDED), `unattended sentence leaked into attended: ${r.stdout}`);
  });

  for (const v of STATES.filter((x) => x !== '1')) {
    test(`${hook}: attended ${label(v)} carries the unattended sentence and not the attended one (SessionStart)`, (t) => {
      const sb = sandbox(t);
      const r = run(hook, sb, v, { hook_event_name: 'SessionStart' });
      assertClean(r);
      assert.ok(r.stdout.includes(SESSION_UNATTENDED), `unattended sentence missing for ${label(v)}: ${r.stdout}`);
      assert.ok(!r.stdout.includes(SESSION_ATTENDED), `attended sentence leaked for ${label(v)}: ${r.stdout}`);
    });
  }

  for (const v of STATES) {
    test(`${hook}: the per-prompt CRITICAL line for ${label(v)} points at the start line, with no ask gate and no attended state of its own`, (t) => {
      const sb = sandbox(t);
      const r = run(hook, sb, v, { hook_event_name: 'UserPromptSubmit', prompt: TRIP });
      assertClean(r);
      assert.ok(r.stdout.includes('[CoalBoard] CRITICAL signal'), `the critical line did not fire: ${r.stdout}`);
      assert.ok(r.stdout.includes(PROMPT_POINTER), `the line does not point at the start line: ${r.stdout}`);
      assert.ok(!r.stdout.includes(OLD_ASK), `the old HALT-and-ask clause is still emitted: ${r.stdout}`);
      assert.ok(!r.stdout.includes(OLD_CONSENT), `the old consent clause is still emitted: ${r.stdout}`);
      assert.ok(!r.stdout.includes(SESSION_ATTENDED) && !r.stdout.includes(SESSION_UNATTENDED), `the per-prompt line carries attended state: ${r.stdout}`);
    });
  }

  test(`${hook}: coalboardMode off in the global config keeps the board lines silent in both events, attended or not`, (t) => {
    const sb = sandbox(t);
    writeGlobal(sb, { coalboardMode: 'off', updateMode: 'off' });
    for (const v of ['1', undefined]) {
      const s = run(hook, sb, v, { hook_event_name: 'SessionStart' });
      assertClean(s);
      assert.ok(!s.stdout.includes('Consensus board'), `board line emitted under off (${label(v)}): ${s.stdout}`);
      assert.ok(!s.stdout.includes(SESSION_ATTENDED) && !s.stdout.includes(SESSION_UNATTENDED), `decided line emitted under off (${label(v)}): ${s.stdout}`);
      const p = run(hook, sb, v, { hook_event_name: 'UserPromptSubmit', prompt: TRIP });
      assertClean(p);
      assert.equal(p.stdout, '', `per-prompt line emitted under off (${label(v)}): ${p.stdout}`);
    }
  });

  test(`${hook}: the update stamp is replaced by a rename, never written in place, and no temp file survives (T-29eb-2)`, (t) => {
    const sb = sandbox(t);
    writeGlobal(sb, { updateMode: 'auto' });
    const dir = path.join(sb.home, '.claude', 'coal', 'coalboard');
    fs.mkdirSync(dir, { recursive: true });
    // The stamp is a HARD LINK to a sibling that holds an OLD timestamp. An in-place write goes through the link and changes the sibling;
    // a rename replaces the stamp's directory entry and leaves the sibling alone. The old value also makes the check due.
    const SIBLING_VALUE = '1000';
    const sibling = path.join(dir, 'sibling');
    fs.writeFileSync(sibling, SIBLING_VALUE);
    fs.linkSync(sibling, path.join(dir, 'update-check'));
    const before = Date.now();
    const r = run(hook, sb, '0', { hook_event_name: 'SessionStart' });
    assertClean(r);
    assert.equal(fs.readFileSync(sibling, 'utf8'), SIBLING_VALUE, 'the stamp was written in place through its link (the sibling changed): a rename must replace the entry instead');
    const stamp = Number(fs.readFileSync(path.join(dir, 'update-check'), 'utf8'));
    assert.ok(Number.isFinite(stamp) && stamp >= before && stamp <= Date.now(), `the stamp holds a fresh timestamp: ${stamp}`);
    const names = fs.readdirSync(dir);
    assert.deepEqual(names.filter((n) => n !== 'update-check' && n !== 'sibling'), [], `a temp file survived the stamp write: ${names}`);
  });

  // 29oh-6 (T-29oh-4): a line every session sees states the no-write rule only for the board run it belongs to.
  test(`${hook}: every SessionStart no-write rule names the board run it belongs to (29oh-6)`, (t) => {
    const sb = sandbox(t);
    const RULE = 'outside .coalboard/ until';
    for (const v of STATES) {
      const r = run(hook, sb, v, { hook_event_name: 'SessionStart' });
      assertClean(r);
      if (v === '1') assert.ok(r.stdout.includes(RULE), `the attended line lost its no-write rule: ${r.stdout}`);
      for (let i = r.stdout.indexOf(RULE); i !== -1; i = r.stdout.indexOf(RULE, i + 1)) {
        const before = r.stdout.slice(Math.max(0, i - 60), i);
        assert.ok(before.includes('during a board run'), `the no-write rule is not scoped to a board run (${label(v)}): ${r.stdout}`);
      }
    }
  });
}
