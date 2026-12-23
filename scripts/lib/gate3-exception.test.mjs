// 63b17 (ticket T-63b14-1): the GATE 3 exception is stated WHOLE wherever a text states the hold, or the line points at `rigor` under
// Configure and that row states it whole. "Whole" is five conditions, each one a check that takes the wordings the texts really use.
// The exception is the user's own GLOBAL config only, and it holds under `ask` only: under `auto` P3 refuses it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => fs.readFileSync(path.join(repo, rel), 'utf8');

// ---- option (ii) of a declined board, judged whole (steps.md:36 today; the option runs to option (iii), or to the end of its line) ----
const STEPS = 'skills/coalboard/references/steps.md';
const PLAIN_HOLD = 'nothing outside `.coalboard/` is written until a GATE 3 answer or a CANCEL';
const EXCEPTION_WORD = /\bexception\b|\bexcept\b|allows it/i;

test('option (ii) of a declined board keeps the plain hold, and no exception word appears anywhere in the option', () => {
  const line = read(STEPS).split('\n').find((l) => l.includes('(ii) the board is declined'));
  assert.ok(line, `${STEPS} has no option (ii) line`);
  const start = line.indexOf('(ii) the board is declined');
  const next = line.indexOf('(iii)', start);
  const option = line.slice(start, next === -1 ? line.length : next);
  assert.ok(option.includes(PLAIN_HOLD), `option (ii) lost the plain hold words "${PLAIN_HOLD}":\n  ${option}`);
  assert.doesNotMatch(option, EXCEPTION_WORD, `option (ii) names an exception:\n  ${option}`);
});

// ---- the five conditions of a WHOLE statement ----
const CONDITIONS = [
  ['the user\'s own GLOBAL config', (s) => /\bglobal\b/i.test(s)],
  ['applyConsent: false', (s) => /applyConsent:?\s*`?\s*false/i.test(s)],
  ['rigor relaxed with no applyConsent key', (s) => /relax/i.test(s) && /no\s+(GLOBAL\s+)?`?applyConsent`?\s+key/i.test(s)],
  ['a project applyConsent: true keeps the question', (s) => /project[^.;]{0,40}?applyConsent:?\s*`?true/i.test(s)],
  ['ask only, or never under auto', (s) => /under\s+`?(coalboardMode:\s*)?ask`?\s+only|never under\s+`?auto|refus\w*\s+under\s+`?(coalboardMode:\s*)?auto/i.test(s)],
];
const missingConditions = (s) => CONDITIONS.filter(([, ok]) => !ok(s)).map(([name]) => name);

// ---- public faces: the lines that state the hold, found by these phrases (taken from the real sentences) ----
const FACES = ['README.md', 'plugin-src/README.md', 'plugin/README.md', 'PRIVACY.md', 'platform-configs/.coalboard.json'];
const HOLD_PHRASES = [
  /final apply question/i,
  /until you answer/i,
  /until you approve/i,
  /before anything reaches a live file/i,
  /changes no live file/i,
  /Require the SECOND consent gate/i,
];
const POINTER = /see `rigor` under Configure/;
const RIGOR_ROW = /^\| `rigor` \|/;
// A line whose words match but which is not this rule. Each entry names its file, a quoted phrase of that line, and the reason.
const ALLOW = [];

// A markdown face is judged line by line. A JSON template's `//` comments are judged paragraph by paragraph: a run of consecutive
// comment lines is one statement, so a sentence that runs over two of them is judged whole.
function statementUnits(rel, text) {
  const lines = text.split('\n');
  if (!rel.endsWith('.json')) return lines.map((l, i) => ({ at: `${rel}:${i + 1}`, text: l }));
  const units = [];
  let block = null;
  lines.forEach((raw, i) => {
    const m = raw.match(/^\s*\/\/ ?(.*)$/);
    if (m) {
      if (!block) block = { at: `${rel}:${i + 1}`, parts: [] };
      block.parts.push(m[1]);
    } else if (block) {
      units.push({ at: block.at, text: block.parts.join(' ') });
      block = null;
    }
  });
  if (block) units.push({ at: block.at, text: block.parts.join(' ') });
  return units;
}

test('public faces: each line or comment paragraph that states the GATE 3 hold states the exception whole, or points at `rigor` under Configure and that row states it whole', () => {
  const readme = read('README.md');
  const rigorRow = readme.split('\n').find((l) => RIGOR_ROW.test(l));
  assert.ok(rigorRow, 'README.md has no `rigor` row for a pointer to name');
  const problems = [];
  for (const rel of FACES) {
    const holds = statementUnits(rel, read(rel)).filter((u) => HOLD_PHRASES.some((p) => p.test(u.text)));
    assert.ok(holds.length >= 1, `${rel} states the GATE 3 hold on no line: the test would be vacuous there`);
    for (const u of holds) {
      if (ALLOW.some((a) => a.file === rel && u.text.includes(a.phrase))) continue;
      if (POINTER.test(u.text)) {
        const miss = missingConditions(rigorRow);
        if (miss.length) problems.push(`${u.at} points at \`rigor\` under Configure, and that row lacks: ${miss.join('; ')}`);
        continue;
      }
      const miss = missingConditions(u.text);
      if (miss.length) problems.push(`${u.at} lacks: ${miss.join('; ')}`);
    }
  }
  assert.deepEqual(problems, [], `the GATE 3 hold is stated without the whole exception:\n  ${problems.join('\n  ')}`);
});

// ---- skill and hook texts: the earlier checks, kept (63b12 and 63b14) ----
const FILES = [
  'hooks/coalboard-conductor.js',
  'plugin/hooks/coalboard-conductor.js',
  'skills/coalboard/SKILL.md',
  'skills/coalboard/references/rails.md',
  'skills/coalboard/references/steps.md',
  'plugin/skills/coalboard/SKILL.md',
  'plugin/skills/coalboard/references/rails.md',
  'plugin/skills/coalboard/references/steps.md',
];
const HOLD = /until (?:its |the )GATE 3 apply is answered/;
const EXCEPTION_WORDS = ['applyConsent', 'rigor', 'relaxed'];

test('skill and hook texts: every file states the GATE 3 hold on at least one line (non-vacuous)', () => {
  for (const rel of FILES) {
    const holds = read(rel).split('\n').filter((l) => HOLD.test(l));
    assert.ok(holds.length >= 1, `${rel} states no "until the GATE 3 apply is answered" line: the test would be vacuous there`);
  }
});

test('skill and hook texts: every line that states the GATE 3 hold names applyConsent, rigor and relaxed', () => {
  const missing = [];
  for (const rel of FILES) {
    read(rel).split('\n').forEach((line, i) => {
      if (!HOLD.test(line)) return;
      const absent = EXCEPTION_WORDS.filter((w) => !line.includes(w));
      if (absent.length > 0) missing.push(`${rel}:${i + 1} lacks ${absent.join(', ')}`);
    });
  }
  assert.deepEqual(missing, [], `the GATE 3 hold is stated with no exception beside it:\n  ${missing.join('\n  ')}`);
});

test('skill and hook texts: every line that states the GATE 3 hold says the exception holds under ask only', () => {
  const missing = [];
  for (const rel of FILES) {
    read(rel).split('\n').forEach((line, i) => {
      if (HOLD.test(line) && !/under `?ask`? only/.test(line)) missing.push(`${rel}:${i + 1}`);
    });
  }
  assert.deepEqual(missing, [], `the GATE 3 hold is stated without "under ask only":\n  ${missing.join('\n  ')}`);
});
