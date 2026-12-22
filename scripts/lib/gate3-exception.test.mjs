// 63b12 (ticket T-63b10-7): every shipped text that states the GATE 3 hold must also state its one exception, on the same line.
// The exception is the user's own global config (applyConsent false, or rigor relaxed with no applyConsent key, and no project applyConsent true).
// A line that says "until the GATE 3 apply is answered" with no applyConsent, rigor and relaxed beside it reads as an unconditional hold.
// Each file must carry at least one such line (non-vacuous), and every such line must carry all three words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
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
// The hold itself, in its two wordings (the hook's shared line says "until its GATE 3 apply is answered").
const HOLD = /until (?:its |the )GATE 3 apply is answered/;
const EXCEPTION_WORDS = ['applyConsent', 'rigor', 'relaxed'];

test('gate3-exception: every file that states the GATE 3 hold carries at least one such line', () => {
  for (const rel of FILES) {
    const text = fs.readFileSync(path.join(repo, rel), 'utf8');
    const holds = text.split('\n').filter((l) => HOLD.test(l));
    assert.ok(holds.length >= 1, `${rel} states no "until the GATE 3 apply is answered" line: the test would be vacuous there`);
  }
});

test('gate3-exception: every line that states the GATE 3 hold also states applyConsent, rigor and relaxed', () => {
  const missing = [];
  for (const rel of FILES) {
    const lines = fs.readFileSync(path.join(repo, rel), 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (!HOLD.test(line)) return;
      const absent = EXCEPTION_WORDS.filter((w) => !line.includes(w));
      if (absent.length > 0) missing.push(`${rel}:${i + 1} lacks ${absent.join(', ')}`);
    });
  }
  assert.deepEqual(missing, [], `the GATE 3 hold is stated with no exception beside it:\n  ${missing.join('\n  ')}`);
});

// 63b14 (ticket T-63b10-7, INSPECT G1): a declined board has nothing staged and never reaches GATE 3, so option (ii) keeps the plain hold.
test('gate3-exception: the declined-board option (ii) keeps the plain hold, with no exception (63b14 G1)', () => {
  for (const rel of ['skills/coalboard/references/steps.md', 'plugin/skills/coalboard/references/steps.md']) {
    const line = fs.readFileSync(path.join(repo, rel), 'utf8').split('\n').find((l) => l.includes('(ii) the board is declined'));
    assert.ok(line, `${rel} has no option (ii) line`);
    const start = line.indexOf('(ii) the board is declined');
    const option = line.slice(start, line.indexOf('CANCEL', start) + 'CANCEL'.length);
    assert.ok(option.includes('nothing outside `.coalboard/` is written until a GATE 3 answer or a CANCEL'), `${rel}: option (ii) lost the plain hold words: ${option}`);
    assert.ok(!option.includes('GATE 3 allows it'), `${rel}: option (ii) lets GATE 3 allow it: ${option}`);
    assert.ok(!option.includes('exception'), `${rel}: option (ii) names the exception: ${option}`);
  }
});

// 63b14 (CodeRabbit t642, finding 1): the exception holds under ask only; under auto P3 refuses it, so each line that states the hold says so.
test('gate3-exception: every line that states the GATE 3 hold says the exception holds under ask only', () => {
  const missing = [];
  for (const rel of FILES) {
    const lines = fs.readFileSync(path.join(repo, rel), 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (HOLD.test(line) && !/under `?ask`? only/.test(line)) missing.push(`${rel}:${i + 1}`);
    });
  }
  assert.deepEqual(missing, [], `the GATE 3 hold is stated without "under ask only":\n  ${missing.join('\n  ')}`);
});
