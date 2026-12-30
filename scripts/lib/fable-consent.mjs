// The top-tier (fable) consent, decided by code (62b1, the CoalBoard form of CoalTipple's fable-consent). The question "may a fable seat start
// without asking?" is answered from the user's OWN files and the session folder's answer record; a project file can only lower the answer.
//
//   answer 'never'  : no fable seat; the highest non-fable tier runs
//   answer 'ask'    : ask before any fable seat (the default)
//   answer 'always' : a fable seat starts without a question
//
// DEPARTURE from CoalTipple: this room's key is the enum ask | always | never (case-insensitive; anything else reads as absent), not a boolean.
// `always` takes the place of true and `ask` of false. A project `always` adds nothing: a project file may only set ask or never.
//
// The decision is PURE, so the conductor carries a verbatim copy of the marked block (Phoenix #9: the hook cannot import this file);
// scripts/verify.mjs fails when the two copies differ. Everything that touches the disk (the store, the folder, its inode) lives in each caller.
import fs from 'node:fs';

// <fable-consent-shared: decideFable>
// (the conductor inlines this block verbatim: edit it here, then mirror it there)
function fableValue(v) {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return s === 'ask' || s === 'always' || s === 'never' ? s : undefined; // anything else reads as absent
}
// A folder record counts when the schema is 1, the path matches, and the inode matches: a record with an inode counts only on an equal inode, and a record with none (null) counts only where the folder reports none now (62b7: both directions fall toward asking).
function folderRecordHolds(store, folder, ino) {
  if (!store || typeof store !== 'object' || store.schema !== 1 || !store.folders || typeof store.folders !== 'object' || typeof folder !== 'string') return false;
  if (!Object.prototype.hasOwnProperty.call(store.folders, folder)) return false;
  const rec = store.folders[folder];
  if (!rec || typeof rec !== 'object') return false;
  if (rec.ino == null) return ino == null;
  return typeof rec.ino === 'string' && typeof ino === 'string' && rec.ino === ino;
}
// user, project: the parsed config objects (or null); folder: the session folder's real path; ino: its inode as a decimal string or null; store: the parsed folder store or null.
function decideFable(user, project, folder, ino, store) {
  const u = fableValue(user && user.fableConsent);
  const p = fableValue(project && project.fableConsent);
  if (u === 'never') return { answer: 'never', why: 'your own file says never' };
  if (p === 'never') return { answer: 'never', why: 'this project file says never' };
  if (p === 'ask') return { answer: 'ask', why: 'this project file says ask' };
  if (u === 'ask') return { answer: 'ask', why: 'your own file says ask' };
  if (u === 'always') return { answer: 'always', why: 'your own file says always' };
  if (folderRecordHolds(store, folder, ino)) return { answer: 'always', why: 'your answer for this folder' };
  return { answer: 'ask', why: 'no answer of yours is on record' };
}
// </fable-consent-shared: decideFable>

export { fableValue, folderRecordHolds, decideFable };

// The text between the markers, markers included, or null when a marker is missing. verify.mjs compares the lib's block with the hook's.
export function sharedBlock(text) {
  // The markers are built from parts so that this function's own source never holds a whole marker line, which would count as a block.
  const tag = 'fable-consent-shared: decideFable';
  const open = '// <' + tag + '>';
  const close = '// </' + tag + '>';
  const a = text.indexOf(open);
  const b = text.indexOf(close);
  if (a < 0 || b < 0 || text.indexOf(open, a + 1) >= 0 || b < a) return null;
  return text.slice(a, b + close.length);
}

// Reads a file as the two copies must read it: UTF-8 text with one leading BOM removed, and a read failure is absent (null).
export function readBlockFile(file) {
  try { let t = fs.readFileSync(file, 'utf8'); if (t.charCodeAt(0) === 0xfeff) t = t.slice(1); return t; } catch { return null; }
}
