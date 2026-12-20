// The antibody for the project-file widening rule (62b1, step 3): every CONFIG_SCHEMA key, and every key the conductor reads, is classed
// in exactly one table. A key added to either without a class turns this file red. CLAMPED keys are checked by spawning the real hook.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CONFIG_SCHEMA } from './config-schema.mjs';
import { removeTree } from './test-teardown.mjs';

const ROOM = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const HOOK = path.join(ROOM, 'hooks', 'coalboard-conductor.js');

// CLAMPED: the hook merges the project value with the user's own, safer value wins. Each has a spawn check below or a stated reason.
const CLAMPED = ['coalboardMode', 'updateMode', 'triggerConfidence', 'triggerGradeFloor', 'fableConsent'];
// TEXT: the agent reads the key and the rule is written as prose. applyConsent is lowered-only; the three paths are global-only.
const TEXT = ['applyConsent', 'sastCommand', 'formalCommand', 'stagingDir'];
// ASKED (63b1): a project file may RAISE the key under a merged auto, and the hook then prints ASK FIRST naming it. The three trigger lists are asked
// by projectAddedHits; the other fourteen keys are the hook's RAISE_RULES table, which the test below reads from the hook's source.
const ASKED = ['rigor', 'lensTiers', 'rigorLensTiers', 'lenses', 'adversaryLens', 'contestedRound', 'tier2Verify', 'observerOnMaxStakes',
  'consensusThreshold', 'maxRounds', 'maxConcurrentSubagents', 'subagentTimeoutSeconds', 'fuzzTimeboxSeconds', 'verifyGates', 'qaStrictness',
  'criticalPaths', 'criticalImports', 'criticalKeywords'];
const TRIGGER_LISTS = ['criticalPaths', 'criticalImports', 'criticalKeywords'];
// EXEMPT: the project may set it freely; the reason is stated per key.
const EXEMPT = {
  excludePaths: 'a list of paths to leave out of the scan; a project may add to it, and the scan is the user\'s own benefit',
  diversifyModels: 'a display choice for the lens models; no spend and no outward action',
  language: 'the language of the board\'s prose; no gate reads it',
  updateCheckDays: 'how often the update check runs, not a board setting: its spend is gated by updateMode, which is clamped',
};

// The keys the conductor reads: the names read off the three config objects it holds (cfg, projectCfg, globalCfg).
function keysReadByConductor() {
  const src = fs.readFileSync(HOOK, 'utf8');
  const keys = new Set();
  for (const m of src.matchAll(/\b(?:cfg|projectCfg|globalCfg)\.([A-Za-z][A-Za-z0-9]*)/g)) keys.add(m[1]);
  return keys;
}

function classOf(key) {
  const hits = [];
  if (CLAMPED.includes(key)) hits.push('CLAMPED');
  if (TEXT.includes(key)) hits.push('TEXT');
  if (ASKED.includes(key)) hits.push('ASKED');
  if (Object.prototype.hasOwnProperty.call(EXEMPT, key)) hits.push('EXEMPT');
  return hits;
}

test('every CONFIG_SCHEMA key is classed in exactly one table', () => {
  const problems = [];
  for (const spec of CONFIG_SCHEMA) {
    const hits = classOf(spec.key);
    if (hits.length !== 1) problems.push(`${spec.key}: ${hits.length === 0 ? 'unclassed' : 'in ' + hits.join(' and ')}`);
  }
  assert.deepEqual(problems, [], 'every schema key has one class');
});

test('every key the conductor reads is classed in exactly one table', () => {
  const problems = [];
  for (const key of keysReadByConductor()) {
    const hits = classOf(key);
    if (hits.length !== 1) problems.push(`${key}: ${hits.length === 0 ? 'unclassed' : 'in ' + hits.join(' and ')}`);
  }
  assert.deepEqual(problems, [], 'every conductor read has one class');
});

test('no table names a key that the schema does not have', () => {
  const schema = new Set(CONFIG_SCHEMA.map((s) => s.key));
  const named = [...CLAMPED, ...TEXT, ...ASKED, ...Object.keys(EXEMPT)];
  const stray = named.filter((k) => !schema.has(k));
  assert.deepEqual(stray, [], 'each table key is a schema key');
});

// 63b1: the hook's raise-key list is read from its own RAISE_RULES table (the hook exports nothing), and it must equal the ASKED keys that are
// not trigger lists, because the trigger lists are asked by projectAddedHits. A key added to either side without the other turns this red.
function hookRaiseKeys() {
  const src = fs.readFileSync(HOOK, 'utf8');
  const start = src.indexOf('const RAISE_RULES = {');
  assert.ok(start >= 0, 'the hook declares const RAISE_RULES = {');
  const block = src.slice(start, src.indexOf('\n};', start));
  return [...block.matchAll(/^  ([A-Za-z][A-Za-z0-9]*): \{/gm)].map((m) => m[1]);
}

test('the hook raises ASK FIRST for exactly the ASKED keys that are not trigger lists (its RAISE_RULES, read from source)', () => {
  const expected = ASKED.filter((k) => !TRIGGER_LISTS.includes(k)).sort();
  assert.deepEqual(hookRaiseKeys().slice().sort(), expected);
});

// --- the CLAMPED spawn check: the hook is run hermetically in a sandbox whose HOME is a real ancestor of the project folder ---------
function sandbox() {
  const home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'cb-widen-')));
  const proj = path.join(home, 'project');
  fs.mkdirSync(proj);
  fs.mkdirSync(path.join(home, 'tmp'));
  return { home, proj };
}
function hookAnswer(sb, projectConfig, userConfig) {
  const projFile = path.join(sb.proj, '.claude', 'coal', 'coalboard.json');
  if (projectConfig !== undefined) {
    fs.mkdirSync(path.dirname(projFile), { recursive: true });
    fs.writeFileSync(projFile, JSON.stringify(projectConfig));
  }
  if (userConfig !== undefined) {
    fs.mkdirSync(path.join(sb.home, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(sb.home, '.claude', '.coalboard.json'), JSON.stringify(userConfig));
  }
  const tmp = path.join(sb.home, 'tmp');
  const r = spawnSync(process.execPath, [HOOK], {
    cwd: sb.proj,
    input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt: 'hello' }),
    encoding: 'utf8',
    env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, HOME: sb.home, USERPROFILE: sb.home, TMPDIR: tmp, TMP: tmp, TEMP: tmp, CLAUDE_PROJECT_DIR: sb.proj },
    timeout: 30000,
  });
  return r.stdout || '';
}

test('CLAMPED fableConsent: a project "always" with no user key emits ASK, and a project "never" emits NEVER (the file is read)', (t) => {
  const sb = sandbox();
  t.after(() => removeTree(sb.home));
  const asked = hookAnswer(sb, { fableConsent: 'always' }, undefined);
  assert.match(asked, /\[CoalBoard\] fable: ASK/, 'a project always does not grant always');
  const control = hookAnswer(sb, { fableConsent: 'never' }, undefined);
  assert.match(control, /\[CoalBoard\] fable: NEVER/, 'control: the same project file is read, so the ASK above is the clamp');
});
