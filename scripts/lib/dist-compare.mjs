// Shared content-equality helper for verify.mjs's two src-vs-dist parity checks
// (board #59). .gitattributes' `* text=auto eol=lf` normalizes line endings ON
// COMMIT, not on every checkout of an already-checked-out tree — so two
// legitimate checkouts of the SAME git blob can carry different CRLF/LF bytes
// on disk while holding identical content. A plain string/byte compare then
// reads that as stale/orphaned when it is not (false FAIL).
//
// Fix: normalize CRLF-only (`\r\n` -> `\n`) on both sides before comparing. A
// lone bare `\r` (old-Mac-style, unpaired with `\n`) is left untouched by the
// regex, so it still counts as a real difference if it's the actual delta.
//
// Assumption, stated because it matters: `textFilesEqual` below is TEXT-only, and it is NOT safe to point at a binary file
// (it corrupts on the utf8 read alone). The gate no longer calls it: the SHIP list was replaced by freshBuildProblems (T-56b1-1),
// which compares every file with `filesEqual`, the binary-safe variant, so a non-text asset (the icon is one) is compared byte for
// byte. textFilesEqual has no user outside its own test and stays for that test only.
import fs from 'node:fs';
import path from 'node:path';

const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

function tryDecodeUtf8(buf) {
  try { return utf8Decoder.decode(buf); } catch { return null; }
}

export function normalizeEOL(text) {
  return text.replace(/\r\n/g, '\n');
}

export function textFilesEqual(pathA, pathB) {
  const a = normalizeEOL(fs.readFileSync(pathA, 'utf8'));
  const b = normalizeEOL(fs.readFileSync(pathB, 'utf8'));
  return a === b;
}

// EOL-tolerant when both sides decode as valid UTF-8 text; falls back to an
// exact byte compare when either side does not (a real binary file, or a text
// file that isn't valid UTF-8) — never masks a genuine binary difference
// behind a lossy decode.
export function filesEqual(pathA, pathB) {
  const bufA = fs.readFileSync(pathA);
  const bufB = fs.readFileSync(pathB);
  const a = tryDecodeUtf8(bufA);
  const b = tryDecodeUtf8(bufB);
  if (a === null || b === null) return Buffer.compare(bufA, bufB) === 0;
  return normalizeEOL(a) === normalizeEOL(b);
}

// T-56b1-1: plugin/ holds exactly the files a fresh build makes, each equal to it (binary safe). One line per missing, stale or extra file.
// The names come from the two folder listings, never from a lookup by name, so a name that differs only in case is a difference on every system.
function listFiles(root) {
  const out = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) walk(abs);
      else out.push(path.relative(root, abs).split(path.sep).join('/'));
    }
  };
  walk(root);
  return out.sort();
}
export function freshBuildProblems(builtRoot, distRoot) {
  if (!fs.existsSync(distRoot)) return ['plugin/ is missing — run scripts/build-plugin.mjs'];
  const dist = new Set(listFiles(distRoot));
  const problems = [];
  for (const rel of listFiles(builtRoot)) {
    if (!dist.delete(rel)) problems.push(`plugin/${rel} is missing — run scripts/build-plugin.mjs`);
    else if (!filesEqual(path.join(builtRoot, rel), path.join(distRoot, rel))) problems.push(`plugin/${rel} is stale vs source — run scripts/build-plugin.mjs`);
  }
  for (const rel of dist) problems.push(`plugin/${rel} is not a file the build makes — run scripts/build-plugin.mjs`);
  return problems;
}
