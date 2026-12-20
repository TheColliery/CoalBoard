#!/usr/bin/env node
// r34 CW-017. Repo-internal link/anchor gate, built against CWK-098's MEASURED slug
// oracle (scratchpad/r34/ref/slug-oracle-2026-09.md -- GitHub's own POST /markdown
// render, 998/998 anchors reproduced). Zero-dep, node builtins only.
//
// Exported pure pieces: slug, renderInline, anchorsFor, checkFile, Anchorer -- tests
// import these directly. `main()` is guarded so importing this file never runs the CLI.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// 30a class (i): the git call here carries a NAMED deadline (node/runtime.md; coding-style item 6). CB_LINK_CHECK_GIT_TIMEOUT_MS may only SHORTEN
// the 30 s default (gitDeadlineMs in git-probes.mjs caps it); it is read inside main, after the helper loads.

// step 2 keep-set, exactly as THE RULE states it: \p{Alphabetic} | \p{M} | \p{Nd} |
// \p{Pc} | \p{Join_Control} | U+0020 SPACE | U+002D HYPHEN-MINUS. Everything else is
// dropped -- including `<` and `>`, which is why the tag-strip in renderInline() below
// needs no fixed-point loop (see the comment on that line).
const DROP = /[^\p{Alphabetic}\p{M}\p{Nd}\p{Pc}\p{Join_Control} -]/gu;

export function slug(text) {
  let s = '';
  for (const ch of String(text)) s += ch.toLowerCase(); // per code point: no final-sigma context
  return s.replace(DROP, '').replace(/ /g, '-'); // each SPACE -> one hyphen; no collapse, no trim
}

const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decodeEntities(s) {
  return s.replace(/&(#[xX][0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]*);/g, (m, e) => {
    if (e[0] === '#') {
      const isHex = e[1] === 'x' || e[1] === 'X';
      const code = isHex ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      // Number.isFinite alone accepts a value above 0x10FFFF; String.fromCodePoint throws
      // RangeError for such a value, and that exception escapes checkFile/main, so a heading
      // like "# &#1114112; note" crashed the whole CLI with a stack trace instead of reporting
      // a finding. CodeRabbit PR 19 comment 4045387921.
      return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    }
    const key = e.toLowerCase();
    // Object.hasOwn is the direct own-key test: the key is entity text from a document, so a name such as "constructor" or "toString" must not resolve through the prototype chain.
    return Object.hasOwn(NAMED_ENTITIES, key) ? NAMED_ENTITIES[key] : m;
  });
}

// Step 0 -- resolve inline markup on a raw heading source, per THE RULE's own list
// (code spans literal, link/image text kept, HTML tags removed, backslash escapes
// resolved, entities decoded, emphasis delimiters removed). Best-effort, the same
// scope the record itself states: no autolinks, no reference-style links, no nested
// brackets, no multi-backtick code spans holding backticks.
// First index in a sorted array whose value is at least x (binary search).
function firstAtLeast(sorted, x) {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < x) lo = mid + 1; else hi = mid;
  }
  return lo;
}

// Code spans, in place of a regex that backtracked for seconds on one long run (63b6, ITEM 211). A span opens at a run of N
// backticks and closes at the first later run of EXACTLY N (a longer or shorter run inside is body); with no close the
// opener is literal. As that regex did, an opener may also be a shorter run that starts inside a longer one. The run index
// is one pass; each opener then looks up its close by binary search, so the worst case is about n^1.5 (see the bound below).
// The differential test in link-check.test.mjs pins the output to the old regex's.
// Raw text longer than this gets no code spans: a heading that size is not real text, and the scan's worst case grows faster than linear.
export const CODE_SPAN_SCAN_MAX = 65536;
export function codeSpanParts(raw) {
  if (raw.length > CODE_SPAN_SCAN_MAX) return [{ code: false, t: raw }];
  const TICK = 96; // the backtick
  const endOf = new Int32Array(raw.length); // for a backtick: the index just past its run
  const startsByLen = new Map(); // run length -> starts of the maximal runs of that length
  for (let i = 0; i < raw.length;) {
    if (raw.charCodeAt(i) !== TICK) { i += 1; continue; }
    let j = i;
    while (j < raw.length && raw.charCodeAt(j) === TICK) j += 1;
    for (let x = i; x < j; x += 1) endOf[x] = j;
    if (!startsByLen.has(j - i)) startsByLen.set(j - i, []);
    startsByLen.get(j - i).push(i);
    i = j;
  }
  const lensAsc = [...startsByLen.keys()].sort((a, b) => a - b); // the run lengths present, ascending
  const startsAsc = lensAsc.map((len) => startsByLen.get(len)); // startsAsc[q] are the starts of the runs of lensAsc[q]
  const parts = [];
  let last = 0;
  let p = 0;
  while (p < raw.length) {
    if (raw.charCodeAt(p) !== TICK) { p += 1; continue; }
    const run = endOf[p] - p;
    let close = -1;
    let k = 0;
    // Start at the largest present length no longer than the opener's run, and step down; the longer lengths are never visited.
    for (let q = firstAtLeast(lensAsc, run + 1) - 1; q >= 0; q -= 1) {
      const len = lensAsc[q];
      const starts = startsAsc[q];
      const need = p + len + 1; // the body keeps at least one character
      if (starts[starts.length - 1] < need) continue; // no run of this length starts late enough to close
      const idx = firstAtLeast(starts, need);
      if (idx < starts.length) { close = starts[idx]; k = len; break; }
    }
    if (close < 0) { p += 1; continue; }
    parts.push({ code: false, t: raw.slice(last, p) });
    let body = raw.slice(p + k, close);
    if (/^ .* $/.test(body) && body.trim() !== '') body = body.slice(1, -1);
    parts.push({ code: true, t: body });
    last = close + k;
    p = last;
  }
  parts.push({ code: false, t: raw.slice(last) });
  return parts;
}

export function renderInline(raw) {
  const parts = codeSpanParts(raw);
  return parts
    .map((p) => {
      if (p.code) return p.t;
      let t = p.t;
      t = t.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1'); // link / image -> its text
      // CodeQL js/incomplete-multi-character-sanitization would flag this single pass
      // if a re-formed tag (`<<a>b>` -> `<b>`) could survive downstream. It cannot:
      // renderInline()'s only callers are slug()-via-anchorsFor()/checkFile() and this
      // file's own tests, and slug()'s DROP filter above strips every remaining `<`/`>`
      // unconditionally (neither is Alphabetic/Mark/Decimal/Connector/Join_Control) --
      // so no output of this function ever reaches a Set key with `<`/`>` intact,
      // regardless of what a single tag-strip pass leaves behind. Pinned by a red-first
      // test in link-check.test.mjs (mutate DROP to permit `<>`, watch it fail).
      t = t.replace(/<\/?[A-Za-z][^>]*>/g, '');
      t = t.replace(/\\([!-/:-@[-`{-~])/g, (_x, ch) => '\u0000' + ch); // protect escaped ASCII punctuation
      // underscore emphasis: a run of _ that opens (not preceded by a word char) and a
      // matching run that closes (not followed by one); intraword _ stays literal (GFM).
      t = t.replace(/(^|[^\p{L}\p{N}_\u0000])(_+)(?=\S)([\s\S]*?\S)\2(?![\p{L}\p{N}_])/gu, '$1$3');
      t = t.replace(/(^|[^*\u0000])(\*+)(?=\S)([\s\S]*?\S)\2/g, '$1$3');
      t = t.replace(/\u0000/g, '');
      return decodeEntities(t);
    })
    .join('');
}

// github-slugger occurrence counter: every emitted anchor is registered, so a literal
// "x-1" heading after two "x" headings becomes "x-1-1".
export class Anchorer {
  constructor() {
    this.occ = new Map();
  }
  anchor(base) {
    let result = base;
    while (this.occ.has(result)) {
      this.occ.set(base, (this.occ.get(base) ?? 0) + 1);
      result = `${base}-${this.occ.get(base)}`;
    }
    this.occ.set(result, 0);
    return result;
  }
}

// CommonMark 4.5 fenced code blocks: a line of 3+ backticks or tildes (<=3 leading
// spaces) opens a fence; only a line of the SAME character, at least as long, with
// nothing else on it, closes it. Every line strictly between is content; the opening
// and closing fence lines themselves are excluded from heading/link scanning too.
function fenceMask(lines) {
  const mask = new Array(lines.length).fill(false);
  let fenceChar = null;
  let fenceLen = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (fenceChar) {
      mask[i] = true;
      const close = /^ {0,3}(`+|~+)[ \t]*$/.exec(line);
      if (close && close[1][0] === fenceChar && close[1].length >= fenceLen) {
        fenceChar = null;
        fenceLen = 0;
      }
      continue;
    }
    const open = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (open) {
      mask[i] = true;
      fenceChar = open[1][0];
      fenceLen = open[1].length;
    }
  }
  return mask;
}

// ATX headings only (H1-H6), fenced lines excluded. Requires a space/tab (or nothing)
// after the opening #s, per CommonMark -- `#heading` with no space is not a heading.
function walkHeadings(source) {
  const lines = source.split(/\r\n|\n|\r/);
  const mask = fenceMask(lines);
  const headings = [];
  for (let i = 0; i < lines.length; i++) {
    if (mask[i]) continue;
    const m = /^ {0,3}(#{1,6})(?:[ \t]+(.*))?[ \t]*$/.exec(lines[i]);
    if (!m) continue;
    let text = m[2] ?? '';
    text = text.replace(/[ \t]+#+[ \t]*$/, ''); // strip a space-preceded closing #-run
    headings.push({ line: i + 1, text });
  }
  return headings;
}

// The anchor set for one document, computed with THE RULE (occurrence counter per
// document, fenced lines excluded).
export function anchorsFor(source) {
  const ancr = new Anchorer();
  const anchors = new Set();
  for (const h of walkHeadings(source)) {
    anchors.add(ancr.anchor(slug(renderInline(h.text))));
  }
  return anchors;
}

const LINK_RE = /!?\[([^\]]*)\]\(([^)\s]+)(?:[ \t]+"[^"]*")?\)/g;
const EXTERNAL_RE = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i; // a scheme: or a protocol-relative //

// Every markdown link/image target in ONE file, outside fenced code. A relative file
// target must exist on disk; a #anchor (own file or file.md#anchor) must be in that
// document's anchor set. External (any scheme:, incl. http(s)/mailto) is out of scope.
export function checkFile(relPath, repoRoot, anchorCache = new Map()) {
  const absPath = path.resolve(repoRoot, relPath);
  let source;
  try {
    source = readFileSync(absPath, 'utf8');
  } catch (err) {
    return [{ file: relPath, line: 0, target: '', reason: `cannot read file (${err.code || err.message})` }];
  }
  const findings = [];
  const lines = source.split(/\r\n|\n|\r/);
  const mask = fenceMask(lines);
  const dir = path.dirname(absPath);
  for (let i = 0; i < lines.length; i++) {
    if (mask[i]) continue;
    LINK_RE.lastIndex = 0;
    let m;
    while ((m = LINK_RE.exec(lines[i]))) {
      const target = m[2];
      if (EXTERNAL_RE.test(target)) continue;
      const hashIdx = target.indexOf('#');
      const filePart = hashIdx === -1 ? target : target.slice(0, hashIdx);
      const rawAnchor = hashIdx === -1 ? null : target.slice(hashIdx + 1);
      let targetAbs = absPath;
      if (filePart) {
        targetAbs = path.resolve(dir, filePart);
        if (!existsSync(targetAbs)) {
          findings.push({ file: relPath, line: i + 1, target, reason: 'file target does not exist' });
          continue;
        }
      }
      if (rawAnchor === null) continue;
      let anchor;
      try {
        anchor = decodeURIComponent(rawAnchor);
      } catch {
        findings.push({ file: relPath, line: i + 1, target, reason: 'malformed percent-encoding in anchor' });
        continue;
      }
      let anchors = anchorCache.get(targetAbs);
      if (!anchors) {
        let targetSource;
        try {
          targetSource = readFileSync(targetAbs, 'utf8');
        } catch {
          targetSource = '';
        }
        anchors = anchorsFor(targetSource);
        anchorCache.set(targetAbs, anchors);
      }
      if (!anchors.has(anchor)) {
        findings.push({ file: relPath, line: i + 1, target, reason: 'anchor not found' });
      }
    }
  }
  return findings;
}

// Excluded from the WALK (never from a direct check): the generated dist copy, and
// this engine's own planted-defect fixtures (they carry intentional broken links the
// unit tests assert against -- scanning them here would fail this gate by design).
function isExcluded(relPath) {
  const norm = relPath.replace(/\\/g, '/');
  return norm.startsWith('plugin/') || norm.includes('/fixtures/link-check/');
}

// A git pre-commit/pre-push hook sets GIT_DIR/GIT_WORK_TREE/GIT_INDEX_FILE for its own
// child processes -- .githooks/pre-commit runs "node scripts/test.mjs" as a hook, so this
// is a real caller shape, not a hypothetical one. Any of the three OVERRIDES cwd for repo
// discovery, so "git ls-files" would enumerate the HOOK's repository instead of repoRoot.
// Scrubbed here so the scan always targets the directory it was actually asked to scan.
// CodeRabbit PR 19 comment 4045387940.
// The whole GIT_* family is stripped (CWK-133: gitEnv()), not the three keys first named here.
// 30a class (i): WHY git did not list the files, named. node/runtime.md section 1: the git helper is a local lib, imported DYNAMICALLY where it is used.
function describeGitFailure(err, deadlineMs) {
  if (err.code === 'ETIMEDOUT') return `git timed out after ${deadlineMs} ms and was killed`;
  if (err.signal) return `git was killed by signal ${err.signal}`;
  if (err.code === 'ENOENT') return 'git is not installed here (ENOENT)';
  return `git failed${typeof err.status === 'number' ? ` with exit ${err.status}` : ''} (${err.code || err.message})`;
}

export async function main(argv = process.argv.slice(2)) {
  const repoRoot = process.cwd();
  let files;
  if (argv.length > 0) {
    // Explicit args are NOT exclusion-filtered: isExcluded() governs this file's OWN
    // walk, never a caller naming a path directly -- so a test can point the CLI
    // straight at scripts/fixtures/link-check/*.md without them vanishing first.
    files = argv;
  } else {
    let gitProbes;
    try {
      gitProbes = await import(pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), 'git-probes.mjs')).href);
    } catch (err) {
      console.log(`link-check: FAIL git-probes: scripts/lib/git-probes.mjs failed to load (${String(err.message).split('\n')[0]}); no file was scanned`);
      process.exitCode = 1;
      return;
    }
    const deadlineMs = gitProbes.gitDeadlineMs(process.env.CB_LINK_CHECK_GIT_TIMEOUT_MS);
    try {
      files = gitProbes.gitLsTrackedMarkdown(repoRoot, deadlineMs).split(/\r?\n/).filter(Boolean).filter((f) => !isExcluded(f));
    } catch (err) {
      // Degrade VISIBLY -- never a silent green when git is unavailable or does not answer in time (no-external-
      // assumption's own converse: we do not require git, but we never pretend a scan
      // ran when it could not). The cause is named, never a generic "unavailable".
      console.log(`link-check: ${describeGitFailure(err, deadlineMs)}, cannot enumerate tracked markdown files`);
      process.exitCode = 1;
      return;
    }
  }
  if (files.length === 0) {
    console.log('link-check: 0 file(s) to scan -- refusing to report a silent pass');
    process.exitCode = 1;
    return;
  }
  const anchorCache = new Map();
  let total = 0;
  for (const f of files) {
    for (const fnd of checkFile(f, repoRoot, anchorCache)) {
      console.log(`${fnd.file}:${fnd.line} ${fnd.target} ${fnd.reason}`);
      total++;
    }
  }
  console.log(`${total} finding(s) across ${files.length} file(s)`);
  if (total > 0) process.exitCode = 1;
}

// Guard: importing this file (tests do) must never run the CLI. node/runtime.md §4:
// Node resolves import.meta.url to the file's REALPATH, but path.resolve(argv[1]) does
// NOT follow a symlink/junction -- through a link the two differ and a bare compare
// silently never runs main() (exit 0, no output, no signal anything is wrong). Both
// sides go through fs.realpathSync.native; an unresolvable argv falls back to
// not-main rather than crashing on import.
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    const invoked = realpathSync.native(process.argv[1]);
    const self = realpathSync.native(fileURLToPath(import.meta.url));
    return invoked === self;
  } catch {
    return false;
  }
}

if (isMainModule()) {
  main().catch((err) => { // a throw past main's own handling is still a named FAIL, never a stack trace
    console.log(`link-check: FAIL ${err && err.message ? err.message : err}`);
    process.exitCode = 1;
  });
}
