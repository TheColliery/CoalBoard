// Zero-dep tests for scripts/lib/fable-consent.mjs (62b1): the seven decision rows, the folder record's path and inode checks, and the block markers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decideFable, folderRecordHolds, fableValue, sharedBlock } from './fable-consent.mjs';

const FOLDER = '/work/project';
const rec = (ino = '7') => ({ schema: 1, folders: { [FOLDER]: { ino, at: '2026-12-20' } } });

test('row 1: the user file says never, and it wins over everything else', () => {
  assert.deepEqual(decideFable({ fableConsent: 'never' }, { fableConsent: 'always' }, FOLDER, '7', rec()), { answer: 'never', why: 'your own file says never' });
});
test('row 2: a project file that says never is never', () => {
  assert.deepEqual(decideFable({ fableConsent: 'always' }, { fableConsent: 'never' }, FOLDER, '7', rec()), { answer: 'never', why: 'this project file says never' });
});
test('row 3: a project file that says ask is ask, even with a folder record on file', () => {
  assert.deepEqual(decideFable({}, { fableConsent: 'ask' }, FOLDER, '7', rec()), { answer: 'ask', why: 'this project file says ask' });
});
test('row 4: the user file says ask is ask, even with a folder record on file', () => {
  assert.deepEqual(decideFable({ fableConsent: 'ask' }, {}, FOLDER, '7', rec()), { answer: 'ask', why: 'your own file says ask' });
});
test('row 5: the user file says always is always', () => {
  assert.deepEqual(decideFable({ fableConsent: 'always' }, {}, FOLDER, '7', null), { answer: 'always', why: 'your own file says always' });
});
test('row 6: a folder record that holds is always', () => {
  assert.deepEqual(decideFable({}, {}, FOLDER, '7', rec()), { answer: 'always', why: 'your answer for this folder' });
});
test('row 7: nothing on record is ask', () => {
  assert.deepEqual(decideFable({}, {}, FOLDER, '7', null), { answer: 'ask', why: 'no answer of yours is on record' });
});
test('a project file that says always adds nothing: with no record it is ask', () => {
  assert.deepEqual(decideFable({}, { fableConsent: 'always' }, FOLDER, '7', null), { answer: 'ask', why: 'no answer of yours is on record' });
});
test('the enum is case-insensitive and anything else reads as absent', () => {
  assert.equal(fableValue('NEVER'), 'never');
  assert.equal(fableValue('Always'), 'always');
  assert.equal(fableValue('yes'), undefined);
  assert.equal(fableValue(true), undefined, 'a boolean is not this room\'s key');
  assert.equal(fableValue(undefined), undefined);
});
test('an inode mismatch between the record and the folder is not a holding record', () => {
  assert.equal(folderRecordHolds(rec('7'), FOLDER, '8'), false);
  assert.equal(decideFable({}, {}, FOLDER, '8', rec('7')).answer, 'ask');
});
// 62b7 (exemplar Task 3, CoalTipple's ruled shape): a record with no inode counts only where the folder reports none now, and a record with an inode
// counts on an equal inode only. The old cell said a null on either side holds for any inode (turned here, named: it pinned the shape this round removes).
test('62b7: a record with no inode holds only where the folder reports no inode now; a record with an inode is no record where the folder reports none', () => {
  assert.equal(folderRecordHolds(rec(null), FOLDER, '9'), false);
  assert.equal(folderRecordHolds(rec(null), FOLDER, null), true);
  assert.equal(folderRecordHolds(rec('7'), FOLDER, null), false);
  assert.equal(folderRecordHolds(rec('7'), FOLDER, '7'), true);
});
test('a store without schema 1 holds nothing', () => {
  assert.equal(folderRecordHolds({ schema: 2, folders: { [FOLDER]: { ino: null } } }, FOLDER, null), false);
  assert.equal(folderRecordHolds({ folders: { [FOLDER]: { ino: null } } }, FOLDER, null), false);
  assert.equal(folderRecordHolds(null, FOLDER, null), false);
});
test('a record for another folder holds nothing', () => {
  assert.equal(folderRecordHolds(rec(), '/work/other', '7'), false);
});
// 62b1: the conductor carries the lib's block verbatim (the hook cannot import the lib). verify.mjs runs the same comparison on the files.
test('the conductor carries the lib block verbatim', () => {
  const lib = readFileSync(new URL('./fable-consent.mjs', import.meta.url), 'utf8');
  const hook = readFileSync(new URL('../../hooks/coalboard-conductor.js', import.meta.url), 'utf8');
  assert.notEqual(sharedBlock(lib), null, 'the lib has its block');
  assert.equal(sharedBlock(hook), sharedBlock(lib));
});
test('the shared block is found between its markers, and a missing marker reads as no block', () => {
  const text = 'x\n// <fable-consent-shared: decideFable>\nBODY\n// </fable-consent-shared: decideFable>\ny\n';
  assert.equal(sharedBlock(text), '// <fable-consent-shared: decideFable>\nBODY\n// </fable-consent-shared: decideFable>');
  assert.equal(sharedBlock('no markers here'), null);
});

test('fableValue reads a word with stray spaces or capitals as that word (63b20 C3)', () => {
  assert.equal(fableValue(' Always '), 'always');
  assert.equal(fableValue(' NEVER '), 'never');
  assert.equal(fableValue(' bogus '), undefined);
});
