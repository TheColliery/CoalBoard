// CoalBoard configurator — edit .coalboard.json from the command line.
// Flags, parsing, validation, and help all come from one table
// (scripts/lib/config-schema.mjs, shared with verify.mjs): a key added there
// is automatically settable, validated, and documented here.
//
// Ported from CoalMine's scripts/configure.mjs (CWK-023, owner-signed ใบ D —
// configure.mjs is now a flock standard: config must be CLI-settable, not
// merely documented, per the 5-standard-systems requirement). Same SHAPE,
// not a re-derivation from description. Adaptations from CM's file, named:
//   - root-finding + read-order candidates are ported from THIS ROOM'S OWN
//     hooks/coalboard-conductor.js (AGENT_DIR_ORDER / projectCandidates /
//     findProjectCfg / parseConfig), not CM's findGitRoot. CM resolves a
//     single git-marker ROOT then checks candidates once at that level;
//     CoalBoard's own conductor has NO root-marker concept — it checks all
//     5 read-order candidates at EVERY directory level from cwd up to home
//     (inside home) or up to the project folder (outside home, hooks/config-
//     levels.js), and the folder list is that module's, shared with the hook
//     (the conductor's own comment: "this room's existing upward walk has
//     no root-marker concept, unlike CoalWash's findProjectRoot"). Porting
//     CM's git-root shape here would give the CLI a DIFFERENT read order
//     than the hook that actually consumes the config — the two must agree,
//     so this file mirrors the conductor's walk, not CoalMine's.
//   - a fresh write with nothing found anywhere targets the first
//     AGENT_DIR_ORDER dir that already exists under CWD, else `.claude`
//     under CWD — CoalBoard's own read order names "the dir of the agent
//     actually executing" as step 1, and cwd is that dir; there is no
//     git-resolved root to prefer instead.
//   - CoalBoard's schema has TWO types CM's does not: 'str' (sastCommand,
//     formalCommand, stagingDir — free-form strings) and 'obj' (lensTiers,
//     rigorLensTiers, verifyGates — nested per-role/per-domain maps). The
//     three 'obj' keys are `noFlag: true` (validated + documented, never a
//     single CLI flag can express a nested map) — printHelp lists them
//     separately, and the flag lookup below never registers them, so
//     `--lensTiers <value>` is correctly "unrecognized", not a silent
//     no-op.
//   - no legacy-key migration block: CoalBoard has never renamed or retired
//     a schema key (checked: `git log -p --follow -- scripts/lib/config-
//     schema.mjs`; callFable was TOMBSTONED — removed with no successor key
//     to migrate TO, per the schema's own "do NOT resurrect" comment — not
//     renamed. A migration block exists to move an old VALUE onto a new
//     KEY; there is no new key here to migrate it onto).
//   - parseJsonc (below) THROWS on a malformed/non-object root where the
//     hook's own parseConfig classifies (a reason) and contributes {} -- deliberate (a CLI fails loud,
//     scripts-quality.md §1, where a hook fails silent, Phoenix #4); the
//     mechanism and reasoning live on the function itself, this line only
//     NAMES the divergence so this list stays the complete "what differs
//     from CM" answer.
//   - findProjectCfg (below) takes a startDir parameter instead of reading
//     process.cwd() internally the way the hook's own findProjectCfg does --
//     needed so the CLI's root-walk is testable against a sandboxed
//     directory without mutating the real process.cwd() per test. Both ask
//     hooks/config-levels.js for the folders, so the CLI and the hook read the
//     same folders; when no config is found, main prints the NOT READ line
//     (the config above the project folder that the hook will not read).
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createRequire } from 'module';
import { spawnSync } from 'child_process';
import { CONFIG_SCHEMA, validateValue, validateConfig } from './lib/config-schema.mjs';
import { gitEnv } from './lib/git-env.mjs';
import { ConfigWriteRefused, mkdirRepoParents, refuseIfReadOnly, refuseLinkedTarget } from './lib/repo-fs.mjs';

// The hook's folder rule, loaded as the hook loads it (CommonJS, from hooks/). One answer, two readers.
const { configLevels, notReadLine } = createRequire(import.meta.url)('../hooks/config-levels.js');
// The user's home folder, or null when it is empty or not an absolute path (63b20 B2): one answer, the hook's own (hooks/user-home.js).
const { userHome } = createRequire(import.meta.url)('../hooks/user-home.js');
// The one strict text decoder (63b20 A2): a config that is not UTF-8 text is refused, never rewritten.
const { decodeText } = createRequire(import.meta.url)('./lib/read-text.cjs');
// The words a refusal gives for each reason decodeText returns (63b20 A2).
const NOT_TEXT = {
  'utf-16': 'it looks like UTF-16, or it holds NUL bytes',
  'nul-byte': 'it holds NUL bytes',
  'not-utf-8': 'it holds a byte that is not valid UTF-8',
};

// True when a .git entry (a directory, or the file of a linked worktree) sits in the file's directory or any directory above it.
function insideRepoTree(file) {
  for (let dir = path.dirname(path.resolve(file)); ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, '.git'))) return true;
    if (path.dirname(dir) === dir) return false;
  }
}

// BB-533: git's answer about the legacy file, asked BEFORE the move (after it the name is gone). 'tracked' (status 0), 'untracked' (status 1: a repository
// answered), or 'unknown' (any other answer inside a repository tree: git absent, a corrupt index, a broken .git file, a timeout). Outside every repository tree
// an unknown answer is 'untracked': there is nothing to say. It reports only; no file is kept or removed by it. The spawn takes gitEnv() (census).
function trackState(file) {
  const r = spawnSync('git', ['ls-files', '--error-unmatch', '--', path.basename(file)], { cwd: path.dirname(file), stdio: 'ignore', timeout: 20000, env: gitEnv() });
  if (!r.error && r.status === 0) return 'tracked';
  if (!r.error && r.status === 1) return 'untracked';
  return insideRepoTree(file) ? 'unknown' : 'untracked';
}

// BB-533 (M1): one lstat, three answers: 'found' (something sits at the name; a link counts), 'gone' (ENOENT), or the error code of any other failure, where
// the name may still be there. A report must not read a failed lstat as absence. Used to report what a step left behind, never to decide a destroy.
function nameState(p) {
  try { fs.lstatSync(p); return 'found'; } catch (e) { return e.code === 'ENOENT' ? 'gone' : (e.code || 'unknown error'); }
}

// String-aware JSONC strip + prototype-pollution guard — the SAME stripping
// regex and __proto__/constructor/prototype reviver as hooks/coalboard-
// conductor.js's own parseConfig (verified at source before porting, not
// assumed present), but this one THROWS on malformed input instead of
// swallowing to {} — the hook is a fail-silent Phoenix-13 surface, this is
// a fail-loud CLI script (scripts-quality.md §1); the caller below tells
// "malformed, backed up" apart from "parsed to a legitimately empty {}"
// only if a parse failure actually reaches it as an error.
// The comments the strip removes. A `//` inside a string is kept, so the text is unchanged when it has no comment (63b20 d).
function stripJsonComments(text) {
  return String(text).replace(/"(?:\\.|[^"\\])*"|\/\/.*|\/\*[\s\S]*?\*\//g, (m) => (m[0] === '"' ? m : ''));
}
function parseJsonc(text) {
  const clean = stripJsonComments(text);
  const p = JSON.parse(clean, (k, v) => (k === '__proto__' || k === 'constructor' || k === 'prototype' ? undefined : v));
  if (!(p && typeof p === 'object' && !Array.isArray(p))) throw new Error('config root must be a JSON object');
  return p;
}

// `.native` on both sides of the stop-at-home compare (CWK-125, mirrors the hook's physical()): plain
// realpathSync leaves a Windows 8.3 short name unexpanded, so a HOME spelled as its alias never equalled the
// long-spelled cwd and the walk escaped above home onto a foreign config this CLI then REWROTE.
function physical(p) {
  try { return fs.realpathSync.native(p); } catch { return path.resolve(p); }
}

// Read order — IDENTICAL to hooks/coalboard-conductor.js's own AGENT_DIR_ORDER
// + projectCandidates + findProjectCfg (ported verbatim, not re-derived): the
// CLI must agree with the hook on where the config lives, or a value this
// tool writes could land somewhere the hook never reads.
const AGENT_DIR_ORDER = ['.claude', '.agents', '.gemini'];
function projectCandidates(dir) {
  const c = AGENT_DIR_ORDER.map((d) => path.join(dir, d, 'coal', 'coalboard.json'));
  c.push(path.join(dir, '.claude', '.coalboard.json')); // LEGACY 1 (nested), after the canonical three
  c.push(path.join(dir, '.coalboard.json'));            // LEGACY 2 (repo root, UMB-133), always last
  return c;
}
// A home that is not an absolute path is no home (63b20 B2): the walk then stops at the top folder of the disk, and the project config is still read.
function findProjectCfg(startDir) {
  const homeDir = userHome();
  // The folders the hook reads, nearest first (hooks/config-levels.js): the same list, so a write lands where the hook reads.
  for (const dir of configLevels(startDir, homeDir, process.env.CLAUDE_PROJECT_DIR).levels) {
    for (const f of projectCandidates(dir)) {
      if (fs.existsSync(f)) return f;
    }
  }
  return null;
}
function isDir(p) {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
}
// Fresh-default write target when NO config exists anywhere in the walk:
// the first agent dir CWD already has on disk (never a bare `.claude`
// planted ahead of an existing `.agents`/`.gemini`), else `.claude` under
// CWD — mirrors CM/CL's ownDirDefault, parameterized on cwd since this
// room's own walk has no git-resolved root to prefer instead.
function ownDirDefault(cwd) {
  const dir = AGENT_DIR_ORDER.find((d) => isDir(path.join(cwd, d))) ?? AGENT_DIR_ORDER[0];
  return path.join(cwd, dir, 'coal', 'coalboard.json');
}

// 17c (T-16f-1), 17e: the config is written to a temp opened O_EXCL in the target's own folder (rename is same-device only), then renamed over the target. A rename replaces the
// file's inode, so the temp is created with the existing target's permission bits (statSync, not lstat: a linked target is refused before this point) and fchmod'ed to them, because
// the umask narrows a mode passed to open; with no target the default stays. A PROCESS crash leaves the old file or the new one, never a torn one (power loss is not covered: no
// fsync, node/runtime.md section 5). Any failure leaves the old file untouched, deletes the temp (only one this run created: a file already at that name is refused by 'wx' and
// left alone), and surfaces the error. Never an in-place fallback.
// data is a string (written as UTF-8) or a Buffer (written byte for byte: the malformed-config backup, 30a class v).
// givenMode (63b20 A5): when given, the temp takes it instead of the target's own mode.
function writeConfigAtomic(target, data, givenMode) {
  const tmp = `${target}.${process.pid}.tmp`;
  let mode = givenMode;
  if (mode === undefined) { try { mode = fs.statSync(target).mode & 0o777; } catch { /* no target yet: the first write takes the default mode */ } }
  let fd = null;
  let created = false; // the finally removes the temp only when this run made it: an EEXIST from 'wx' means the file is someone else's
  try {
    fd = mode === undefined ? fs.openSync(tmp, 'wx') : fs.openSync(tmp, 'wx', mode);
    created = true;
    if (mode !== undefined) fs.fchmodSync(fd, mode);
    fs.writeFileSync(fd, data, 'utf8');
    fs.closeSync(fd);
    fd = null;
    fs.renameSync(tmp, target);
  } finally {
    if (fd !== null) { try { fs.closeSync(fd); } catch {} }
    // 30a class (iv): a temp this run made that the finally cannot remove is NAMED, never left silently beside the config.
    if (created) { try { fs.rmSync(tmp, { force: true }); } catch (e) { console.error(`Warning: could not remove the temp file ${tmp} (${e.code || e.message}); delete it by hand.`); } }
  }
}

// 29nh T: a refusal the reader makes itself. Its message says what happened; main prints it with "nothing was written" and exits 1.
function readRefused(message, code) {
  return Object.assign(new Error(message), { code, refused: true });
}

// 29nh T: the project root a config belongs to: the folder whose candidate list holds the file, walked up from cwd (the walk findProjectCfg makes); cwd when none does.
function projectRootFor(file, cwd) {
  for (let d = cwd; ; d = path.dirname(d)) {
    if (projectCandidates(d).includes(file)) return d;
    if (path.dirname(d) === d) return cwd;
  }
}

// 29nh T: the folders from the project root down to the config's folder, each lstat'ed BEFORE the file is opened. A link or junction in the chain refuses,
// wherever it points, and nothing is opened. A missing folder throws ENOENT (an absent config). The root itself is not walked (a project opened through a
// linked path still works). The walk narrows the window; the handle compare in readConfigFile closes it for the file actually opened.
function refuseChainLinks(file, root) {
  const rel = path.relative(root, path.dirname(file));
  let cur = root;
  for (const part of rel.split(path.sep).filter(Boolean)) {
    cur = path.join(cur, part);
    const st = fs.lstatSync(cur, { bigint: true });
    if (st.isSymbolicLink()) throw readRefused(`a link or junction sits on the path to the config folder, wherever it points: ${cur}`, 'ELINK');
    if (!st.isDirectory()) throw readRefused(`${cur} is on the path to the config and is not a folder`, 'ENOTDIR');
  }
}

// T-29kw-1: read a config through ONE descriptor: lstat, open, fstat, the bytes read through that same descriptor, close. Returns the text, the
// descriptor's identity (device, inode, size, mtime) and its mode. Any failure THROWS with its code: a missing file (ENOENT) is the caller's empty start,
// and anything else (a denied read, a folder, a link, a swapped file, an I/O error) must never read as an empty config (29mn R, T-29mg-D1).
// BB-533: the migration compares the BYTES (the backup read back against the seed); the identity stays for the reader study (item D). The text is decoded by the caller (63b20 A2).
function readConfigFile(p, root = null) {
  // 29nh T: a project root is known, so the folder chain is walked by lstat before anything is opened (a link in it refuses, nothing opened).
  if (root !== null) refuseChainLinks(p, root);
  // The name is lstat'ed as bigint: its dev and ino are the identity the open must match. ENOENT is the caller's empty start.
  const named = fs.lstatSync(p, { bigint: true });
  if (named.isSymbolicLink()) throw readRefused(`a link sits at the config file, wherever it points: ${p}`, 'ELINK');
  if (!named.isFile()) throw Object.assign(new Error(`${p} is not a regular file`), { code: named.isDirectory() ? 'EISDIR' : 'ENOTFILE' });
  let fd;
  try {
    // A stated limit (29ns, T-82): the folders above the file are checked by name, so a local process that can write in the project folder can swap a folder on the path (the project's .claude, .agents or .gemini folder is one of them) for a link after that check and back after the open, and the file compare does not see it. Node's file API on Windows and macOS has no handle-relative open to close it, and a process that can write in the project folder can already write the config itself.
    fd = fs.openSync(p, 'r');
    // The compare closes the window for the file actually opened: a handle whose dev or ino differs from the lstat was swapped in between, so it is refused.
    const st = fs.fstatSync(fd, { bigint: true });
    // ino 0 on either side (a filesystem that reports none) means the compare cannot tell files apart, so it is skipped, as the name check was.
    if (named.ino !== 0n && st.ino !== 0n && (st.dev !== named.dev || st.ino !== named.ino)) {
      throw readRefused(`${p} changed while it was being read`, 'ECHANGED');
    }
    if (!st.isFile()) throw Object.assign(new Error(`${p} is not a regular file`), { code: st.isDirectory() ? 'EISDIR' : 'ENOTFILE' });
    const size = Number(st.size);
    const buf = Buffer.alloc(size);
    let got = 0;
    while (got < size) {
      const n = fs.readSync(fd, buf, got, size - got, got);
      if (n === 0) break;
      got += n;
    }
    // mode is the handle's own mode bits (29mn N reads the write bit from it, before the migration moves the file).
    return {
      bytes: buf.subarray(0, got),
      identity: { dev: Number(st.dev), ino: Number(st.ino), size, mtimeMs: Number(st.mtimeMs) },
      mode: Number(st.mode),
    };
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch {}
    }
  }
}

// The backup read-back's form: null on any failure, and the caller says the backup "could not be read back" (its own line, never an empty start).
function readLegacyWithIdentity(p, root = null) {
  try { return readConfigFile(p, root); } catch { return null; }
}

// 63b20 A4: the file is read again just before the first write. Same bytes as the seed (or still absent when the seed was absent) is unchanged;
// anything else, a file that is gone or one that appeared, is a change. A read that fails for any reason but ENOENT is a change too.
function unchanged(p, root, seed) {
  let now = null;
  try { now = readConfigFile(p, root); } catch (e) { if (e.code !== 'ENOENT') return false; }
  return seed === null ? now === null : now !== null && now.bytes.equals(seed.bytes);
}

function printHelp() {
  const lines = [
    'CoalBoard Configurator Utility',
    'Usage: node scripts/configure.mjs [options]',
    '',
    'Options:',
  ];
  for (const spec of CONFIG_SCHEMA) {
    if (spec.noFlag) continue; // nested obj keys (lensTiers/rigorLensTiers/verifyGates) -- JSON-only, see below
    const flags = [`--${spec.key}`, ...(spec.flags || [])].join(', ');
    lines.push(`  ${flags.padEnd(48)} ${spec.help}`);
  }
  lines.push(`  ${'--global'.padEnd(48)} Write ~/.claude/.coalboard.json (the global layer) instead of the project config`);
  lines.push(`  ${'--help, -h'.padEnd(48)} Show this help message`);
  lines.push('');
  const noFlagKeys = CONFIG_SCHEMA.filter((s) => s.noFlag);
  if (noFlagKeys.length) {
    lines.push(`Not CLI-settable (nested objects — edit the JSON file directly): ${noFlagKeys.map((s) => s.key).join(', ')}`);
    lines.push('');
  }
  lines.push('Examples:');
  lines.push('  node scripts/configure.mjs --rigor high --fableConsent ask');
  lines.push('  node scripts/configure.mjs --lenses data,truth,feeling');
  lines.push('  node scripts/configure.mjs --global --coalboardMode auto');
  console.log(lines.join('\n'));
}

// Parse one raw CLI value against a spec. Returns { value } or { error }.
function parseValue(spec, raw) {
  switch (spec.type) {
    case 'bool': {
      if (raw !== 'true' && raw !== 'false') {
        return { error: `${spec.key} needs true or false` };
      }
      return { value: raw === 'true' };
    }
    case 'int': {
      // a blank value is no number
      if (raw === undefined || raw.trim() === '') return { error: `${spec.key} needs a number` };
      // Number() (not parseInt) so a float like "5.9" or a garbage tail like "50abc"
      // is rejected outright rather than silently truncated. validateValue then
      // enforces the integer + min/max contract -- the SAME check verify.mjs runs
      // on the JSON value, so the CLI parser and the JSON validator cannot drift apart.
      const n = Number(raw);
      const err = validateValue(spec, n);
      if (err) return { error: `${spec.key} ${err}` };
      return { value: n };
    }
    case 'str': {
      if (raw === undefined) return { error: `${spec.key} needs a value` };
      return { value: raw };
    }
    case 'enum': {
      const v = (raw || '').toLowerCase();
      if (!spec.values.includes(v)) {
        return { error: `${spec.key} must be one of: ${spec.values.join(', ')}` };
      }
      return { value: v };
    }
    case 'strArr': {
      if (raw === undefined) {
        return { error: `${spec.key} needs a comma-separated value (pass "" to clear the list)` };
      }
      if (raw === '' || raw === '""') return { value: [] };
      let items = raw.split(',').map((s) => s.trim()).filter(Boolean);
      if (spec.lower) items = items.map((s) => s.toLowerCase());
      return { value: items };
    }
    default:
      return { error: `internal: unknown spec type '${spec.type}' (obj keys are not CLI-settable -- see --help)` };
  }
}

function main() {
  const args = process.argv.slice(2);
  if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
    printHelp();
    process.exit(0);
  }

  // --global targets the global layer (~/.claude/.coalboard.json); default targets
  // the project config. The hook merges the two per key, project wins (mergeSafety
  // clamps two consent-bearing keys -- coalboardMode/updateMode -- toward the safer
  // of the two; every other key is plain project-wins, per hooks-safety.md §9).
  const globalIdx = args.indexOf('--global');
  const isGlobal = globalIdx !== -1;
  if (isGlobal) args.splice(globalIdx, 1);
  // The ONE spelling of cwd for this whole run: findProjectCfg returns paths built from physical(startDir)
  // (CWK-125), and legacyPaths.includes(readPath) below is a STRING compare, so a raw process.cwd() spelled as a
  // Windows 8.3 alias (C:\Users\RUNNER~1\...) never matched the expanded readPath -- a legacy config was then
  // written back IN PLACE and never migrated (CI red on 396cabb: the two configure legacy-migration tests).
  const cwd = physical(process.cwd());
  // UMB-133: BOTH legacy shapes at CWD migrate on write (the same two the hook's projectCandidates lists).
  const legacyPaths = [path.join(cwd, '.claude', '.coalboard.json'), path.join(cwd, '.coalboard.json')];
  let foundCfg = null;
  let globalCfg = null;
  try {
    if (isGlobal) {
      // 63b20 B2: no home folder, no global config. Named and refused before anything is read or written.
      const globalHome = userHome();
      if (globalHome === null) {
        console.error('Error: no home folder could be read (it is empty or not an absolute path), so there is no global config to write. Nothing was written.');
        process.exitCode = 1;
        return;
      }
      globalCfg = path.join(globalHome, '.claude', '.coalboard.json'); // LOW-3 (30a-rev2): --global reads the home folder too, so it refuses by name as well
    }
    else {
      foundCfg = findProjectCfg(cwd);
      // No config in the folders the hook reads: say what it will NOT read (a config above the project folder), before the new file is written.
      if (foundCfg === null) {
        const notRead = notReadLine(cwd, userHome(), process.env.CLAUDE_PROJECT_DIR, (d) => projectCandidates(d).some((f) => fs.existsSync(f)), path.join('.claude', 'coal', 'coalboard.json'));
        if (notRead) console.error(notRead);
      }
    }
  } catch (e) { console.error(`Error: ${e.message}. Nothing was written.`); process.exitCode = 1; return; } // 30a class (iv): refused by name
  const readPath = isGlobal ? globalCfg : (foundCfg ?? ownDirDefault(cwd));
  // With no home folder this name could be the user's own global config: it is never moved or rewritten on a guess.
  if (!isGlobal && userHome() === null && path.basename(readPath) === '.coalboard.json' && path.basename(path.dirname(readPath)) === '.claude') {
    console.error(`Error: no home folder could be read, so ${readPath} could be your own global config. Nothing was written.`);
    process.exitCode = 1;
    return;
  }
  const writePath = isGlobal
    ? readPath
    : (legacyPaths.includes(readPath) ? ownDirDefault(cwd) : readPath);

  // 63b20 A3: every argument is judged here, before the config file is read. The values are applied to the parsed config after the parse (below).
  // Flag lookup: --<key> plus every alias in the table. noFlag (obj) keys are
  // deliberately excluded -- a nested map cannot be expressed by one CLI value,
  // so --lensTiers must read as "unrecognized option", never as a silent no-op
  // or a broken single-value assignment.
  const GLOBAL_ONLY_KEYS = new Set(['sastCommand', 'formalCommand', 'stagingDir']);
  const flagMap = new Map();
  for (const spec of CONFIG_SCHEMA) {
    if (spec.noFlag) continue;
    flagMap.set(`--${spec.key}`, spec);
    for (const f of spec.flags || []) flagMap.set(f, spec);
  }
  const updates = [];
  for (let i = 0; i < args.length; i++) {
    const spec = flagMap.get(args[i]);
    if (!spec) {
      console.error(`Error: Unrecognized option '${args[i]}'`);
      printHelp();
      process.exit(1);
    }
    // 29cx: the command and path keys are read from the global config only, so a project write of one is refused before anything is written.
    if (!isGlobal && GLOBAL_ONLY_KEYS.has(spec.key)) {
      console.error(`Error: ${spec.key} is read from the global config only; write it with --global`);
      process.exit(1);
    }
    const parsed = parseValue(spec, args[++i]);
    if (parsed.error) {
      console.error(`Error: ${parsed.error}`);
      process.exit(1);
    }
    // 62b1: `always` is the user's own answer. A project file may only set ask or never, because a clone could write `always` into it.
    if (!isGlobal && spec.key === 'fableConsent' && parsed.value === 'always') {
      console.error(`refused: a project file may only set fableConsent to ask or never; "always in this folder" is answer (2) of the board's question, and "always in every project" is: node scripts/configure.mjs --global --fableConsent always (your own file).`);
      process.exit(1);
    }
    updates.push([spec.key, parsed.value]);
  }

  let cfg = {};
  let hadComments = false;
  let malformed = false;
  // Read once (no existsSync precheck, no check-to-use gap): one descriptor gives the text and the identity the migration's
  // delete is judged against (T-29kw-1). 29mn R (T-29mg-D1): only a missing file is an empty start. Any other read failure stops
  // the run here, before anything is written, so the bytes it could not read are never replaced.
  // A link at the read source is refused by name before any read follows it (17a M1): the same check that runs with the write refusals below, moved up
  // so the reader never opens a link's target and fails on it with a read error instead.
  try { refuseLinkedTarget(readPath); } catch (e) {
    if (e instanceof ConfigWriteRefused) { console.error(`Error: ${e.message}`); process.exit(1); }
    throw e;
  }
  // 29nh T: a project config is read through its folder chain, from the root it belongs to (a global config has none, so no chain walk).
  const seedRoot = isGlobal ? null : projectRootFor(readPath, cwd);
  let legacySeed = null;
  try {
    legacySeed = readConfigFile(readPath, seedRoot);
  } catch (e) {
    if (e.code !== 'ENOENT') {
      console.error(e.refused
        ? `Error: ${e.message}; nothing was written.`
        : `Error: ${readPath} could not be read (${e.code || e.message}); nothing was written.`);
      process.exit(1);
    }
  }
  // 63b20 A2: the bytes are decoded once, here. A config that is not UTF-8 text ends the run before anything is written: no backup, no new file.
  let rawConfig = null;
  if (legacySeed !== null) {
    const decoded = decodeText(legacySeed.bytes);
    if (decoded.why !== null) {
      console.error(`Error: the existing config ${readPath} is not UTF-8 text: ${NOT_TEXT[decoded.why]} -- save it as UTF-8 text with no NUL byte in it, or move it away to start a new config, and re-run; nothing was written.`);
      process.exit(1);
    }
    rawConfig = decoded.text;
  }
  if (rawConfig !== null) {
    try {
      hadComments = stripJsonComments(rawConfig) !== rawConfig;
      cfg = parseJsonc(rawConfig); // proto-pollution-guarded parse
    } catch (e) {
      // Fail loud (scripts-quality §1): a malformed config we silently overwrite is a
      // partial failure the user must notice -- flag the non-zero exit even though the
      // run continues from defaults. The backup waits until the cross-key check below has
      // passed (R16e L1): a refused write must leave no .bak behind.
      malformed = true;
    }
  }

  // R16e T3: each flag passed validateValue alone, but a PAIR can still remove both human gates (coalboardMode auto + applyConsent false). The cross-key check runs on the
  // final object before any write; a refusal writes nothing and leaves an existing file byte-equal. A pair split across the global and project files is not visible here.
  for (const [key, value] of updates) cfg[key] = value; // the arguments, judged above, win over the file's own values
  const crossErr = validateConfig(cfg);
  if (crossErr) {
    console.error(`Error: ${crossErr}`);
    process.exit(1);
  }

  // 29mn Z: whether this run migrates the legacy file (defined here, before the first write, because the read-only checks below need it).
  const migrating = legacyPaths.includes(readPath) && writePath !== readPath;
  // 16f wave 2 (CWK2-042): the parent folder is made only after the chain from the project root is judged (a link or junction at any component is refused wherever it points), and
  // the target file is never written through a link; both run BEFORE the malformed-config backup so a refusal leaves nothing behind (R16e L1). The project root is the folder whose
  // candidate list holds writePath (projectCandidates, walked from cwd exactly as findProjectCfg walks it), so it is right for a write at cwd, for a canonical config found above cwd
  // and for a LEGACY config found above cwd (written in place: .claude/.coalboard.json or .coalboard.json, one or two levels from its root, not three; 17a L1).
  // The global config has no project root (null: the plain recursive make, a dotfile manager may link ~/.claude).
  // The three file-level checks go beyond the exemplar (CoalLedger's mkdirRepoParents + writeRepoFile): its write is a contained temp-then-rename and ours is a temp-then-rename in the target's own folder
  // (17c, T-16f-1), so the link refusal at the config file is the check made BEFORE the write. They cover every name the run reads or writes through: the write target, the read source (a legacy file
  // that is a link would be read into the project, 17a M1) and the .bak copy's destination (copyFileSync follows a link there, 17a H1).
  // What the rename buys (node/runtime.md section 5): it replaces a directory entry, so a link planted at the target name AFTER these checks is replaced, never written through, and a crash
  // leaves the old file or the new one, never a torn one. What it does NOT close: the folder-swap window (a checked folder swapped for a junction before the temp is made): the temp and the
  // rename land inside whatever the folder then is.
  // (projectRootFor: cwd when no candidate holds the file, so a path outside it is refused, fail closed)
  const projectRootOf = (file) => projectRootFor(file, cwd);
  try {
    // 29mn Z (T-29mg-D2): every target this run would write is judged BEFORE the first write (the folders, the new home, the malformed copy, the move).
    // A read-only target is refused by name and nothing is chmodded or replaced. Stated limit: a file made read-only after this check is still replaced on POSIX.
    refuseIfReadOnly(writePath);
    if (malformed || migrating) refuseIfReadOnly(readPath + '.bak');
    // 63b20 A4: judged before the first write, which is the folders, the backup and the config. Nothing is written on a change.
    if (!unchanged(readPath, seedRoot, legacySeed)) {
      console.error(`Error: ${readPath} changed while this ran; re-run; nothing was written.`);
      process.exit(1);
    }
    if (writePath !== readPath && fs.existsSync(writePath)) {
      console.error(`Error: ${writePath} changed while this ran; re-run; nothing was written.`);
      process.exit(1);
    }
    mkdirRepoParents(path.dirname(writePath), isGlobal ? null : projectRootOf(writePath));
    refuseLinkedTarget(writePath);
    refuseLinkedTarget(readPath);
    if (malformed) refuseLinkedTarget(readPath + '.bak'); // only a malformed config is copied
  } catch (e) {
    if (e instanceof ConfigWriteRefused) { console.error(`Error: ${e.message}`); process.exit(1); }
    throw e;
  }

  // BB-533: whether a backup already sits at <legacy>.bak, read before the malformed copy below (which makes one itself) and before the rename. It reports
  // only: a backup another process makes after this check is not seen (a stated limit, CoalFace F2).
  const bakBefore = migrating ? nameState(readPath + '.bak') : null;
  if (malformed) {
    process.exitCode = 1;
    try {
      // 29se T-29mg-1: say whether this copy replaces an earlier backup. nameState reports a throwing lstat as a state, never as absence.
      const bakOld = nameState(readPath + '.bak');
      const replaced = bakOld === 'found' ? ' (replaced an earlier backup)' : bakOld === 'gone' ? '' : ` (could not check for an earlier backup: ${bakOld})`;
      // 30a class (v): the backup goes through the same temp-then-rename writer as the config itself (a per-pid wx temp, renamed over the target), never an
      // in-place copy onto the live .bak name, so a failed backup leaves any earlier one untouched. The bytes are copied as they are (a Buffer).
      // 63b20 A5: the .bak takes the mode of the file it copies, and the bytes HELD by the read are written (no third read).
      writeConfigAtomic(readPath + '.bak', legacySeed.bytes, legacySeed.mode & 0o777);
      console.warn(`Warning: existing config is malformed — backed it up to ${readPath}.bak and rebuilding${replaced}.`);
    } catch (e) {
      // 29mn Z: the malformed bytes are the user's only copy. A backup that cannot be made refuses the run before anything is rebuilt over them.
      console.error(`Error: the malformed config ${readPath} could not be backed up (${e.code || e.message}); nothing was written.`);
      process.exit(1);
    }
  }

  try {
    writeConfigAtomic(writePath, JSON.stringify(cfg, null, 2) + '\n');
    // BB-533 (signed 2026-11-21): the migration MOVES the legacy file aside and removes nothing. ONE rename, after the new home is written. The backup's
    // bytes are read back and compared with the text the seed read (before the BOM strip): a difference names both files; a backup that cannot be read
    // is said to be unchecked. Every step that cannot be done says so and exits 1; no step is retried.
    if (migrating) {
      if (legacySeed === null) {
        // 29mn R: absent when read, so there is nothing to move (every other read failure stopped the run before the write).
      } else {
        const bak = readPath + '.bak';
        // Asked before the move: after it the name is gone. An answer git cannot give is said as such, never guessed; nothing is gitignored for the user.
        const tracked = trackState(readPath);
        let moveErr = null;
        try { fs.renameSync(readPath, bak); } catch (e) { moveErr = e; }
        if (moveErr) {
          process.exitCode = 1;
          const code = moveErr.code || moveErr.message;
          const now = nameState(readPath);
          if (now === 'found') {
            console.error(`Error: could not move the legacy config ${readPath} aside (${code}); it is kept at ${readPath}. The new config at ${writePath} was already written: compare the two, then move ${readPath} by hand.`);
          } else if (now === 'gone') {
            console.error(`Error: could not move the legacy config ${readPath} aside (${code}), and it is no longer at that path. The new config at ${writePath} was already written: find the moved bytes, then compare them with it.`);
          } else {
            console.error(`Error: could not move the legacy config ${readPath} aside (${code}), and its state could not be checked (${now}): it may still be at ${readPath}. The new config at ${writePath} was already written: check ${readPath} by hand, then compare it with the new config.`);
          }
        } else {
          const back = readLegacyWithIdentity(bak, seedRoot);
          if (back === null) {
            process.exitCode = 1;
            console.error(`Error: the backup ${bak} could not be read back, so it could not be checked against the migrated config ${writePath}. The moved bytes are in ${bak}.`);
          } else if (!back.bytes.equals(legacySeed.bytes)) {
            process.exitCode = 1;
            console.error(`Warning: the backup ${bak} holds a change the new config ${writePath} does not have: the legacy file changed after this migration read it (before the move, or through the backup after it). Merge it by hand; the backup is yours to keep or delete.`);
          } else {
            const earlier = bakBefore === 'found' ? ' (replaced an earlier backup)' : bakBefore === 'gone' ? ' (no earlier backup)' : ` (could not check for an earlier backup: ${bakBefore})`;
            // 29nh N: the mode is the seed's own handle's (read before the move). A read-only old file says so in the one line; the rename keeps its mode in the backup.
            const roNote = (legacySeed.mode & 0o222) === 0 ? ' The old file was read-only when it was read, and it is kept with that mode.' : '';
            console.log(`Migrated the project config to ${writePath}; the old file is kept as ${bak}${earlier}.${roNote}`);
          }
          if (tracked === 'tracked') console.log(`${readPath} is tracked by git: commit its removal (git add -A -- ${readPath}). ${bak} is untracked and yours to keep or delete.`);
          if (tracked === 'unknown') console.log(`git could not say whether ${readPath} is tracked; if it is, commit its removal (git add -A -- ${readPath}). ${bak} is yours to keep or delete.`);
        }
      }
    }
    if (hadComments) {
      console.warn('Note: inline comments were stripped (this tool writes plain JSON). Every key stays documented in platform-configs/.coalboard.json.');
    }
    console.log(`Successfully updated configuration in: ${writePath}`);
    console.log(JSON.stringify(cfg, null, 2));
  } catch (e) {
    console.error(`Error: Failed to write to config file: ${e.message}`);
    process.exit(1);
  }
}

main();
