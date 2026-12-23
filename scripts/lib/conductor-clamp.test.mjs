// 36a T-35a-4 and T-35a-5 (scratchpad/35a/spreads/spreads.md, class 4 (b) and (d)); hooks-safety.md section 9. The project layer ARRIVES WITH A CLONED
// REPO, so under a GLOBAL coalboardMode auto it may not spend more than the user chose: (1) a project may only RAISE triggerConfidence and
// triggerGradeFloor over the global value, or over the factory default when the global is absent (never skip the default); (2) a project-added
// criticalPaths/criticalImports/criticalKeywords entry that fires turns the run into an ASK, never an auto-convene; (3) a project size key (maxRounds,
// maxConcurrentSubagents, subagentTimeoutSeconds, fuzzTimeboxSeconds) raised past the global value, or the default, turns the run into an ASK, and the
// line names the project file. The hook EMITS the resolved thresholds in its CRITICAL line. Hermetic spawn tests on the real hook, both surfaces (the
// source and the dist copy). The env drops every CLAUDE_* key; TEMP, HOME and CLAUDE_PROJECT_DIR point into the sandbox.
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
// Trips the default seeds 'auth' and 'token': a CRITICAL line with no project-added seed in it.
const TRIP = 'rotate the auth token in the login flow';
// Trips only the project-added seed 'bespoke-term' (not a default seed).
const BESPOKE = 'review the bespoke-term change in the report';
const ASK_FIRST = 'ASK FIRST, never auto-convene';
const BAR = /bar: >= (\d+)\/100 confidence it is truly error-not-allowed AND grade >= (\d+)\/5/;

function sandbox(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-conductor-clamp-'));
  t.after(() => removeTree(dir));
  const home = path.join(dir, 'home');
  const proj = path.join(dir, 'proj');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(proj, { recursive: true });
  return { dir, home, proj };
}

function env(sb) {
  const e = { ...process.env };
  for (const k of Object.keys(e)) if (k.startsWith('CLAUDE_')) delete e[k];
  Object.assign(e, { HOME: sb.home, USERPROFILE: sb.home, TEMP: sb.dir, TMP: sb.dir, TMPDIR: sb.dir, CLAUDE_PROJECT_DIR: sb.proj });
  return e;
}

function run(hookRel, sb, payload) {
  return spawnSync(process.execPath, [path.join(repo, hookRel)], {
    cwd: sb.proj, env: env(sb), input: JSON.stringify(payload), encoding: 'utf8', timeout: 30000,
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

function writeProject(sb, cfg) {
  const d = path.join(sb.proj, '.claude', 'coal');
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'coalboard.json'), JSON.stringify(cfg));
}

const prompt = (text) => ({ hook_event_name: 'UserPromptSubmit', prompt: text });
const barOf = (out) => { const m = BAR.exec(out); return m ? [Number(m[1]), Number(m[2])] : null; };

for (const hook of SURFACES) {
  // (1) the thresholds only RAISE; the resolved values are what the CRITICAL line emits.
  test(`${hook}: a project triggerConfidence below the global value does not lower the bar (T-35a-4)`, (t) => {
    const sb = sandbox(t);
    writeGlobal(sb, { triggerConfidence: 95 });
    writeProject(sb, { triggerConfidence: 50 });
    const r = run(hook, sb, prompt(TRIP));
    assertClean(r);
    assert.deepEqual(barOf(r.stdout), [95, 4], `resolved bar must be the global 95, got: ${r.stdout}`);
  });

  test(`${hook}: a project triggerConfidence above the default raises the bar when the global is absent (T-35a-4)`, (t) => {
    const sb = sandbox(t);
    writeProject(sb, { triggerConfidence: 100 });
    const r = run(hook, sb, prompt(TRIP));
    assertClean(r);
    assert.deepEqual(barOf(r.stdout), [100, 4], `resolved bar must be the raised 100, got: ${r.stdout}`);
  });

  test(`${hook}: a project triggerConfidence below the default is ignored when the global is absent (T-35a-4)`, (t) => {
    const sb = sandbox(t);
    writeProject(sb, { triggerConfidence: 50 });
    const r = run(hook, sb, prompt(TRIP));
    assertClean(r);
    assert.deepEqual(barOf(r.stdout), [90, 4], `the factory default 90 must hold, got: ${r.stdout}`);
  });

  test(`${hook}: a project triggerGradeFloor below the default is ignored when the global is absent (T-35a-4)`, (t) => {
    const sb = sandbox(t);
    writeProject(sb, { triggerGradeFloor: 1 });
    const r = run(hook, sb, prompt(TRIP));
    assertClean(r);
    assert.deepEqual(barOf(r.stdout), [90, 4], `the factory default floor 4 must hold, got: ${r.stdout}`);
  });

  test(`${hook}: a project triggerGradeFloor below the global value does not lower the floor (T-35a-4)`, (t) => {
    const sb = sandbox(t);
    writeGlobal(sb, { triggerGradeFloor: 3 });
    writeProject(sb, { triggerGradeFloor: 2 });
    const r = run(hook, sb, prompt(TRIP));
    assertClean(r);
    assert.deepEqual(barOf(r.stdout), [90, 3], `resolved floor must be the global 3, got: ${r.stdout}`);
  });

  // (2) a project-added trigger under a global auto asks; the same trigger under ask, or a default trigger under auto, does not.
  test(`${hook}: a project-added criticalKeywords entry under a global auto asks and names the project file (T-35a-4)`, (t) => {
    const sb = sandbox(t);
    writeGlobal(sb, { coalboardMode: 'auto' });
    writeProject(sb, { criticalKeywords: ['bespoke-term'] });
    const r = run(hook, sb, prompt(BESPOKE));
    assertClean(r);
    assert.ok(r.stdout.includes(ASK_FIRST), `a project-added trigger under auto must ask: ${r.stdout}`);
    assert.ok(r.stdout.includes('coalboard.json'), `the ask must name the project file: ${r.stdout}`);
  });

  test(`${hook}: a project-added criticalKeywords entry under a global ask does not add the ask line (T-35a-4)`, (t) => {
    const sb = sandbox(t);
    writeGlobal(sb, { coalboardMode: 'ask' });
    writeProject(sb, { criticalKeywords: ['bespoke-term'] });
    const r = run(hook, sb, prompt(BESPOKE));
    assertClean(r);
    assert.ok(r.stdout.includes('CRITICAL signal'), `the CRITICAL line still fires under ask: ${r.stdout}`);
    assert.ok(!r.stdout.includes(ASK_FIRST), `ask already asks, no extra line: ${r.stdout}`);
  });

  test(`${hook}: a default trigger under a global auto adds no ask line (T-35a-4 control)`, (t) => {
    const sb = sandbox(t);
    writeGlobal(sb, { coalboardMode: 'auto' });
    const r = run(hook, sb, prompt(TRIP));
    assertClean(r);
    assert.ok(r.stdout.includes('CRITICAL signal'), `the CRITICAL line fires: ${r.stdout}`);
    assert.ok(!r.stdout.includes(ASK_FIRST), `a default trigger is not a project-added one: ${r.stdout}`);
  });

  test(`${hook}: a project alone cannot put the board on auto, so a project-added trigger adds no ask (T-35a-4 clamp)`, (t) => {
    const sb = sandbox(t);
    writeProject(sb, { coalboardMode: 'auto', criticalKeywords: ['bespoke-term'] });
    const r = run(hook, sb, prompt(BESPOKE));
    assertClean(r);
    assert.ok(!r.stdout.includes(ASK_FIRST), `the merged mode is ask (the global absent is the default): ${r.stdout}`);
  });

  // (3) a project size key raised past the global value, or the default, under a global auto asks; the bill names the project file.
  test(`${hook}: a project maxRounds above the default under a global auto asks and names the file (T-35a-5)`, (t) => {
    const sb = sandbox(t);
    writeGlobal(sb, { coalboardMode: 'auto' });
    writeProject(sb, { maxRounds: 3 });
    const r = run(hook, sb, prompt(TRIP));
    assertClean(r);
    assert.ok(r.stdout.includes(ASK_FIRST), `a raised size key under auto must ask: ${r.stdout}`);
    assert.ok(r.stdout.includes('maxRounds'), `the ask must name the raised key: ${r.stdout}`);
    assert.ok(r.stdout.includes('coalboard.json'), `the ask must name the project file: ${r.stdout}`);
  });

  test(`${hook}: a project maxConcurrentSubagents above the default under a global auto asks (T-35a-5)`, (t) => {
    const sb = sandbox(t);
    writeGlobal(sb, { coalboardMode: 'auto' });
    writeProject(sb, { maxConcurrentSubagents: 8 });
    const r = run(hook, sb, prompt(TRIP));
    assertClean(r);
    assert.ok(r.stdout.includes(ASK_FIRST) && r.stdout.includes('maxConcurrentSubagents'), `must ask and name the key: ${r.stdout}`);
  });

  test(`${hook}: a project size key equal to the global value does not ask (T-35a-5)`, (t) => {
    const sb = sandbox(t);
    writeGlobal(sb, { coalboardMode: 'auto', maxRounds: 3 });
    writeProject(sb, { maxRounds: 3 });
    const r = run(hook, sb, prompt(TRIP));
    assertClean(r);
    assert.ok(!r.stdout.includes(ASK_FIRST), `equal is not past the global value: ${r.stdout}`);
  });

  test(`${hook}: a project size key below the global value does not ask (T-35a-5)`, (t) => {
    const sb = sandbox(t);
    writeGlobal(sb, { coalboardMode: 'auto', maxRounds: 3 });
    writeProject(sb, { maxRounds: 2 });
    const r = run(hook, sb, prompt(TRIP));
    assertClean(r);
    assert.ok(!r.stdout.includes(ASK_FIRST), `a lower size key is quieter, not an ask: ${r.stdout}`);
  });

  test(`${hook}: a project size key above a raised global value asks (T-35a-5)`, (t) => {
    const sb = sandbox(t);
    writeGlobal(sb, { coalboardMode: 'auto', maxRounds: 2 });
    writeProject(sb, { maxRounds: 4 });
    const r = run(hook, sb, prompt(TRIP));
    assertClean(r);
    assert.ok(r.stdout.includes(ASK_FIRST) && r.stdout.includes('maxRounds'), `past the global 2, must ask: ${r.stdout}`);
  });

  test(`${hook}: a project size key equal to the factory default, with no global, does not ask (T-35a-5)`, (t) => {
    const sb = sandbox(t);
    writeGlobal(sb, { coalboardMode: 'auto' });
    writeProject(sb, { maxRounds: 1 });
    const r = run(hook, sb, prompt(TRIP));
    assertClean(r);
    assert.ok(!r.stdout.includes(ASK_FIRST), `the factory default is not past itself: ${r.stdout}`);
  });

  test(`${hook}: a project entry that repeats a factory default keyword is not a project-added trigger (T-35a-4)`, (t) => {
    const sb = sandbox(t);
    writeGlobal(sb, { coalboardMode: 'auto' });
    writeProject(sb, { criticalKeywords: ['auth'] });
    const r = run(hook, sb, prompt(TRIP));
    assertClean(r);
    assert.ok(r.stdout.includes('CRITICAL signal'), `the default seed still fires: ${r.stdout}`);
    assert.ok(!r.stdout.includes(ASK_FIRST), `a repeated default is not added by the project: ${r.stdout}`);
  });

  test(`${hook}: a project criticalKeywords number that the prompt contains asks and names the file (T-36h-3)`, (t) => {
    const sb = sandbox(t);
    writeGlobal(sb, { coalboardMode: 'auto' });
    writeProject(sb, { criticalKeywords: [12345] });
    const r = run(hook, sb, prompt('review the 12345 change in the report'));
    assertClean(r);
    assert.ok(r.stdout.includes('CRITICAL signal'), `the project seed fires the CRITICAL line: ${r.stdout}`);
    assert.ok(r.stdout.includes(ASK_FIRST), `a project-added number that fires must ask: ${r.stdout}`);
    assert.ok(r.stdout.includes('coalboard.json'), `the ask must name the project file: ${r.stdout}`);
  });

  test(`${hook}: a project criticalKeywords boolean that the prompt contains asks and names the file (T-36h-3)`, (t) => {
    const sb = sandbox(t);
    writeGlobal(sb, { coalboardMode: 'auto' });
    writeProject(sb, { criticalKeywords: [true] });
    const r = run(hook, sb, prompt('review the true branch in the report'));
    assertClean(r);
    assert.ok(r.stdout.includes('CRITICAL signal'), `the project seed fires the CRITICAL line: ${r.stdout}`);
    assert.ok(r.stdout.includes(ASK_FIRST), `a project-added boolean that fires must ask: ${r.stdout}`);
    assert.ok(r.stdout.includes('coalboard.json'), `the ask must name the project file: ${r.stdout}`);
  });

  test(`${hook}: a project criticalKeywords entry that differs from a default only in case does not ask (T-36h-4)`, (t) => {
    const sb = sandbox(t);
    writeGlobal(sb, { coalboardMode: 'auto' });
    writeProject(sb, { criticalKeywords: ['AUTH'] });
    const r = run(hook, sb, prompt('review auth'));
    assertClean(r);
    assert.ok(r.stdout.includes('CRITICAL signal'), `the default seed still fires: ${r.stdout}`);
    assert.ok(!r.stdout.includes(ASK_FIRST), `a case variant of a default is not project-added: ${r.stdout}`);
  });

  test(`${hook}: a project size key under a global ask adds no size ask (T-35a-5)`, (t) => {
    const sb = sandbox(t);
    writeGlobal(sb, { coalboardMode: 'ask' });
    writeProject(sb, { maxRounds: 4 });
    const r = run(hook, sb, prompt(TRIP));
    assertClean(r);
    assert.ok(!r.stdout.includes(ASK_FIRST), `ask already asks: ${r.stdout}`);
  });
}

// 63b1: under a merged auto, a project file that RAISES any board key asks first and names it (the hook's RAISE_RULES and the three trigger lists).
// The raising value per key; the trigger lists are asked by a project-added entry the prompt hits.
const TRIGGER_KEYS = ['criticalPaths', 'criticalImports', 'criticalKeywords'];
const RAISES = {
  rigor: 'nasa', qaStrictness: 'strict', adversaryLens: true, contestedRound: true, tier2Verify: true, observerOnMaxStakes: true,
  consensusThreshold: 100, maxRounds: 5, maxConcurrentSubagents: 16, subagentTimeoutSeconds: 3600, fuzzTimeboxSeconds: 3600,
  lensTiers: { truth: 'fable' }, rigorLensTiers: { standard: { data: 'opus' } }, verifyGates: { code: ['compile', 'test'] },
  lenses: ['data', 'truth', 'feeling', 'adversary'],
  criticalPaths: ['bespoke-term'], criticalImports: ['bespoke-term'], criticalKeywords: ['bespoke-term'],
};
// The key is named on the ASK FIRST sentence itself, on its own line, never anywhere else in the output.
const askNames = (out, key) => new RegExp(ASK_FIRST + '[^\\n]*\\b' + key + '\\b').test(out);

for (const hook of SURFACES) {
  for (const [key, value] of Object.entries(RAISES)) {
    test(`${hook}: under a global auto, a project file raising ${key} asks first and names it (63b1)`, (t) => {
      const sb = sandbox(t);
      writeGlobal(sb, { coalboardMode: 'auto' });
      writeProject(sb, { [key]: value });
      const r = run(hook, sb, prompt(TRIGGER_KEYS.includes(key) ? BESPOKE : TRIP));
      assertClean(r);
      assert.ok(askNames(r.stdout, key), `must ask and name ${key}: ${r.stdout}`);
    });
  }

  test(`${hook}: an unreadable project value (rigor 'NASA', not an exact value) asks and names rigor (63b1)`, (t) => {
    const sb = sandbox(t);
    writeGlobal(sb, { coalboardMode: 'auto' });
    writeProject(sb, { rigor: 'NASA' });
    const r = run(hook, sb, prompt(TRIP));
    assertClean(r);
    assert.ok(askNames(r.stdout, 'rigor'), `the raw value is what the agent would act on, so it asks: ${r.stdout}`);
  });

  test(`${hook}: an out-of-range project consensusThreshold (150) asks and names it (63b1)`, (t) => {
    const sb = sandbox(t);
    writeGlobal(sb, { coalboardMode: 'auto' });
    writeProject(sb, { consensusThreshold: 150 });
    const r = run(hook, sb, prompt(TRIP));
    assertClean(r);
    assert.ok(askNames(r.stdout, 'consensusThreshold'), `out of range reads as unreadable, so it asks: ${r.stdout}`);
  });

  test(`${hook}: control, no project file under a global auto asks nothing (63b1)`, (t) => {
    const sb = sandbox(t);
    writeGlobal(sb, { coalboardMode: 'auto' });
    const r = run(hook, sb, prompt(TRIP));
    assertClean(r);
    assert.ok(!r.stdout.includes(ASK_FIRST), `no raise, no ask: ${r.stdout}`);
  });

  test(`${hook}: control, a project file LOWERING rigor to relaxed under a global auto asks nothing (63b1)`, (t) => {
    const sb = sandbox(t);
    writeGlobal(sb, { coalboardMode: 'auto' });
    writeProject(sb, { rigor: 'relaxed' });
    const r = run(hook, sb, prompt(TRIP));
    assertClean(r);
    assert.ok(!r.stdout.includes(ASK_FIRST), `a lowering is not a raise: ${r.stdout}`);
  });

  // 63b20 F5: a blank at either end and a capital are the same word as the list's own spelling, so the lowering is read as a lowering.
  test(`${hook}: a project rigor "relaxed " with a trailing blank is the lowering it says, and asks nothing (63b20 F5)`, (t) => {
    const sb = sandbox(t);
    writeGlobal(sb, { coalboardMode: 'auto' });
    writeProject(sb, { rigor: 'relaxed ' });
    const r = run(hook, sb, prompt(TRIP));
    assertClean(r);
    assert.ok(!r.stdout.includes(ASK_FIRST), `a lowering with a blank is not a raise: ${r.stdout}`);
  });

  test(`${hook}: a project rigor "Relaxed" in another capital is the lowering it says, and asks nothing (63b20 F5)`, (t) => {
    const sb = sandbox(t);
    writeGlobal(sb, { coalboardMode: 'auto' });
    writeProject(sb, { rigor: 'Relaxed' });
    const r = run(hook, sb, prompt(TRIP));
    assertClean(r);
    assert.ok(!r.stdout.includes(ASK_FIRST), `a lowering in another capital is not a raise: ${r.stdout}`);
  });

  test(`${hook}: control, the same rigor nasa in the user file and the project file asks nothing (63b1)`, (t) => {
    const sb = sandbox(t);
    writeGlobal(sb, { coalboardMode: 'auto', rigor: 'nasa' });
    writeProject(sb, { rigor: 'nasa' });
    const r = run(hook, sb, prompt(TRIP));
    assertClean(r);
    assert.ok(!r.stdout.includes(ASK_FIRST), `equal to the user's own value is not a raise: ${r.stdout}`);
  });
}

// 63b2 (F1): under a merged auto, a project file the hook FOUND but could not use makes the hook ask first, naming the file and why. The agent can still
// read the raw file, so the decision is the hook's (hooks-safety section 9, rule (2)). An absent project file and the user's own file never ask this way.
const MIB = 1024 * 1024;
const PROJECT_FILE = (sb) => path.join(sb.proj, '.claude', 'coal', 'coalboard.json');
const writeRawProject = (sb, text) => {
  fs.mkdirSync(path.dirname(PROJECT_FILE(sb)), { recursive: true });
  fs.writeFileSync(PROJECT_FILE(sb), text);
};
for (const hook of SURFACES) {
  test(`${hook}: a 2 MiB project config under a global auto asks first and names the file and why (too large) (63b2)`, (t) => {
    const sb = sandbox(t);
    writeGlobal(sb, { coalboardMode: 'auto' });
    writeProject(sb, { rigor: 'nasa', pad: 'x'.repeat(2 * MIB) });
    const r = run(hook, sb, prompt(TRIP));
    assertClean(r);
    assert.match(r.stdout, /ASK FIRST[^\n]*coalboard\.json was found but not read \(too large\)/, `must ask and say why: ${r.stdout}`);
  });

  test(`${hook}: a malformed project config under a global auto asks first and says why (malformed JSON) (63b2)`, (t) => {
    const sb = sandbox(t);
    writeGlobal(sb, { coalboardMode: 'auto' });
    writeRawProject(sb, '{ "rigor": ');
    const r = run(hook, sb, prompt(TRIP));
    assertClean(r);
    assert.match(r.stdout, /ASK FIRST[^\n]*coalboard\.json was found but not read \(malformed JSON\)/, `must ask and say why: ${r.stdout}`);
  });

  test(`${hook}: control, a valid project config that raises nothing under a global auto asks nothing (63b2)`, (t) => {
    const sb = sandbox(t);
    writeGlobal(sb, { coalboardMode: 'auto' });
    writeProject(sb, { rigor: 'standard' });
    const r = run(hook, sb, prompt(TRIP));
    assertClean(r);
    assert.ok(!r.stdout.includes(ASK_FIRST), `a readable file that raises nothing is not an ask: ${r.stdout}`);
  });

  test(`${hook}: control, the same 2 MiB project config under a global ask asks nothing (mode ask asks anyway) (63b2)`, (t) => {
    const sb = sandbox(t);
    writeGlobal(sb, { coalboardMode: 'ask' });
    writeProject(sb, { rigor: 'nasa', pad: 'x'.repeat(2 * MIB) });
    const r = run(hook, sb, prompt(TRIP));
    assertClean(r);
    assert.ok(!r.stdout.includes(ASK_FIRST), `the auto-only line stays silent under ask: ${r.stdout}`);
  });
}

// 63b3 (F3): under a merged auto, the prompt-independent ASK FIRST prints on every path that can reach the board's question, not only on a CRITICAL
// prompt. Rows from scratchpad/63b3-cb-pt/paths.md: P-U2 (no seed), P-U3 (non-English, no seed), P-U4 (CRITICAL, the ask once), P-S1 (SessionStart).
const WIRE = 'Review the wire transfer reconciliation before we run it against production tonight.';
const THAI = 'ช่วยตรวจการย้ายฐานข้อมูลบัญชีเงินเดือนก่อนรันคืนนี้';
const HASH = 'Refactor our password hashing to use bcrypt with a higher cost factor in auth/login.js.';
const SESSION = { hook_event_name: 'SessionStart' };
const countAsk = (out) => out.split(ASK_FIRST).length - 1;
const VARIANTS = [
  ['R', (sb) => writeProject(sb, { rigor: 'nasa' })],
  ['U-big', (sb) => writeProject(sb, { rigor: 'nasa', pad: 'x'.repeat(2 * MIB) })],
  ['U-malformed', (sb) => writeRawProject(sb, '{ "rigor": "nasa",')],
];
const ROWS = [['P-U2', prompt(WIRE)], ['P-U3', prompt(THAI)], ['P-U4', prompt(HASH)], ['P-S1', SESSION]];

for (const hook of SURFACES) {
  for (const [variant, put] of VARIANTS) {
    for (const [id, payload] of ROWS) {
      test(`${hook}: ${id} under a global auto and a project ${variant} prints ASK FIRST (63b3)`, (t) => {
        const sb = sandbox(t);
        writeGlobal(sb, { coalboardMode: 'auto' });
        put(sb);
        const r = run(hook, sb, payload);
        assertClean(r);
        if (id === 'P-U4') {
          assert.match(r.stdout, /CRITICAL signal/, `the CRITICAL row: ${r.stdout}`);
          assert.equal(countAsk(r.stdout), 1, `ASK FIRST exactly once on P-U4: ${r.stdout}`);
        } else {
          assert.ok(r.stdout.includes(ASK_FIRST), `must ask first: ${r.stdout}`);
        }
        if (id === 'P-U2') assert.ok(!r.stdout.includes('CRITICAL signal'), `P-U2 is no CRITICAL prompt: ${r.stdout}`);
        if (id === 'P-U3') assert.match(r.stdout, /Non-English prompt/, `P-U3 keeps its one-liner: ${r.stdout}`);
      });
    }
  }
}

for (const hook of SURFACES) {
  const silent = [
    ['global ask, project R', { coalboardMode: 'ask' }, (sb) => writeProject(sb, { rigor: 'nasa' })],
    ['global off, project R', { coalboardMode: 'off' }, (sb) => writeProject(sb, { rigor: 'nasa' })],
    ['global auto, no project file', { coalboardMode: 'auto' }, () => {}],
    ['global auto, project {}', { coalboardMode: 'auto' }, (sb) => writeProject(sb, {})],
    ['global auto, project lowers rigor', { coalboardMode: 'auto' }, (sb) => writeProject(sb, { rigor: 'relaxed' })],
  ];
  for (const [label, globalCfg, put] of silent) {
    for (const [id, payload] of ROWS) {
      test(`${hook}: control, ${id} with ${label} prints no ASK FIRST (63b3)`, (t) => {
        const sb = sandbox(t);
        writeGlobal(sb, globalCfg);
        put(sb);
        const r = run(hook, sb, payload);
        assertClean(r);
        assert.ok(!r.stdout.includes(ASK_FIRST), `no ask on this leg: ${r.stdout}`);
      });
    }
  }

  test(`${hook}: control, P-U2 with a 2 MiB global file (unreadable, mode falls to ask) prints no ASK FIRST (63b3)`, (t) => {
    const sb = sandbox(t);
    writeGlobal(sb, { coalboardMode: 'auto', pad: 'x'.repeat(2 * MIB) });
    writeProject(sb, { rigor: 'nasa' });
    const r = run(hook, sb, ROWS[0][1]);
    assertClean(r);
    assert.ok(!r.stdout.includes(ASK_FIRST), `an unreadable global is never an auto ask: ${r.stdout}`);
  });

  test(`${hook}: control, the P-U2 prompt with a project-added trigger becomes P-U4 and asks once (63b3)`, (t) => {
    const sb = sandbox(t);
    writeGlobal(sb, { coalboardMode: 'auto' });
    writeProject(sb, { criticalKeywords: ['wire transfer'] });
    const r = run(hook, sb, ROWS[0][1]);
    assertClean(r);
    assert.match(r.stdout, /CRITICAL signal/, `the seed makes it CRITICAL: ${r.stdout}`);
    assert.match(r.stdout, /a project-added trigger/, `the prompt-dependent reason stays on P-U4: ${r.stdout}`);
    assert.equal(countAsk(r.stdout), 1, `once: ${r.stdout}`);
  });

  test(`${hook}: P-U1 a global off prompt prints nothing at all (63b3)`, (t) => {
    const sb = sandbox(t);
    writeGlobal(sb, { coalboardMode: 'off' });
    writeProject(sb, { rigor: 'nasa' });
    const r = run(hook, sb, ROWS[0][1]);
    assertClean(r);
    assert.equal(r.stdout, '', `off stays silent: ${r.stdout}`);
  });

  test(`${hook}: P-NOEVENT an event the hook is not wired to stays silent under auto (63b3)`, (t) => {
    const sb = sandbox(t);
    writeGlobal(sb, { coalboardMode: 'auto' });
    writeProject(sb, { rigor: 'nasa' });
    const r = run(hook, sb, { hook_event_name: 'Stop', prompt: WIRE });
    assertClean(r);
    assert.equal(r.stdout, '', `Phoenix 13: silent on an unwired event: ${r.stdout}`);
  });

  test(`${hook}: P-S2 SessionStart with a global off prints no ASK FIRST (63b3)`, (t) => {
    const sb = sandbox(t);
    writeGlobal(sb, { coalboardMode: 'off' });
    const r = run(hook, sb, SESSION);
    assertClean(r);
    assert.ok(!r.stdout.includes(ASK_FIRST), `off is not auto: ${r.stdout}`);
  });
}

// 63b3 kept pin: every exit site of main() (each `return;` and each process.stdout.write) names its PATH ID in a trailing comment on its own line,
// and the set of IDs equals the list below. A new exit site fails here until it is named and given a behaviour test in this file.
const EXPECTED_PATHS = ['P-U1', 'P-U2', 'P-U3', 'P-U4', 'P-NOEVENT', 'P-S1', 'P-S2'];
test('every exit site of the conductor main() names a PATH ID, and every ID has a behaviour test here (63b3 kept pin)', () => {
  const testSource = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8');
  for (const hook of SURFACES) {
    const src = fs.readFileSync(path.join(repo, hook), 'utf8');
    const start = src.indexOf('function main()');
    const end = src.indexOf('try { main(); }');
    assert.ok(start >= 0 && end > start, `main() bounds in ${hook}`);
    const unnamed = [];
    const named = new Set();
    for (const line of src.slice(start, end).split('\n')) {
      if (line.trim().startsWith('//')) continue;
      if (!/\breturn;|process\.stdout\.write\(/.test(line)) continue;
      const m = /\/\/ ((?:P-[A-Z0-9]+[ ,]*)+)/.exec(line);
      if (!m) unnamed.push(line.trim().slice(0, 120));
      else for (const id of m[1].split(/[ ,]+/).filter(Boolean)) named.add(id);
    }
    assert.deepEqual(unnamed, [], `every exit site names its PATH ID in ${hook}: ${unnamed.join(' | ')}`);
    assert.deepEqual([...named].sort(), [...EXPECTED_PATHS].sort(), `the named PATH IDs in ${hook}`);
    for (const id of EXPECTED_PATHS) assert.ok(testSource.includes(id), `${id} has a behaviour test in this file`);
  }
});
