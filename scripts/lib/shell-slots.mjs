// 29ck: no value on a command line in shipped text, except a slot that names the skill's own folder. findShellSlots(text) reports each value slot on a
// command span: an inline code span or a fenced line whose first command word is a shell runner. Read-only and zero-dep: it never runs or imports the text it reads.
// Shell variables the shell itself owns ($HOME, %TEMP% and similar) are not slots.
// It sees only the spans and fences the text marks as code: prose that names a command with no code span is not seen.

const RUNNERS = 'node|npx|npm|pnpm|yarn|bun|deno|python3?|pip3?|uvx?|bash|sh|zsh|pwsh|powershell|cmd|git|gh|curl|wget|rtk|claude|agy|cd|cp|mv|rm|mkdir|cat|grep|sed|awk|find|tar|unzip|sui|cargo|go';
// 63b7 G3: the command test reads the FIRST word only, so a runner named by a path (`/usr/bin/node`, `./node`, `C:\...\node.exe`) is that runner.
const RUNNER_FIRST = new RegExp(`^(?:${RUNNERS})$`, 'i');
import { codeSpanParts } from './link-check.mjs';

// The name of a command's first word: a quoted word, else the first whitespace token, else the first `.exe` path (a path with a space in it);
// then the last path segment over `/` and `\`, with a trailing `.exe` stripped.
function wordOf(s0) {
  const s = s0.trim();
  const quoted = /^(["'])(.*?)\1/.exec(s);
  let word = quoted ? quoted[2] : (s.split(/\s+/)[0] || '');
  if (!RUNNER_FIRST.test(baseName(word))) {
    const exe = /^(.*?\.exe)(?=\s|$)/i.exec(s);
    if (exe) word = exe[1];
  }
  return baseName(word);
}
function baseName(w) { return w.split(/[\\/]/).pop().replace(/\.exe$/i, ''); }

// 63b7 G1, G2: the line's own text once its CommonMark container prefix is gone: blockquote markers first (`>`, up to three spaces before
// each and one optional space after), then the indentation (a list item's continuation, or a fence indented inside one).
// 63b7 R2: only the container's own indent is removed (a list item's content column, carried across lines in `st`); what remains is content
// when it is four or more spaces, and a fence opener or closer takes at most three. A list marker sets the column; a line that is not indented
// to it ends the list.
function normalise(raw, st) {
  let s = raw;
  let m;
  while ((m = /^ {0,3}> ?/.exec(s))) s = s.slice(m[0].length);
  const item = /^( *)([-*+]|\d{1,9}[.)])( +)/.exec(s);
  if (item) { st.listCol = item[0].length; return s.slice(item[0].length); }
  const lead = /^ */.exec(s)[0].length;
  if (st.listCol > 0 && s.trim() !== '' && lead < st.listCol) st.listCol = 0;
  if (st.listCol > 0) return s.slice(Math.min(lead, st.listCol));
  return s;
}

// Each slot shape, with the name it carries in group 1. The brace shape skips a `${...}`, which the dollar shape already reads.
const SLOT_SHAPES = [
  { kind: 'angle', re: /<([A-Za-z][^<>`\n]*)>/g },
  { kind: 'brace', re: /(?<!\$)\{\{?([A-Za-z_][\w. -]*)\}?\}/g },
  { kind: 'dollar', re: /\$\{?([A-Za-z_]\w*)\}?/g },
  { kind: 'percent', re: /%([A-Za-z_]\w*)%/g },
  { kind: 'flag', re: /--[\w-]+=([A-Z][A-Z0-9_]{2,})\b/g },
  { kind: 'repeat', re: /\[([A-Za-z][A-Za-z -]*)\.\.\.\]/g },
];
// Names a shell or the platform owns; a `$NAME` or `%NAME%` of these is not a value the agent fills in.
const SHELL_OWN = /^(HOME|PWD|OLDPWD|PATH|TMPDIR|TEMP|TMP|USERPROFILE|APPDATA|LOCALAPPDATA)$/;
// The skill's own folder, named in a slot: the one slot the rule allows.
const SKILL_FOLDER = /skill[\s_-]*(folder|dir|root|base)/i;

// 63b7 R1: a span is split into simple commands on ; && || | & outside quotes. In each, a prompt ($ or >) and the words a shell reads before the
// runner (NAME=value assignments and the closed prefix list) are dropped, then the first-word test applies. The span is scanned if ANY simple command passes.
const PREFIX_WORDS = new Set(['sudo', 'env', 'time', 'nohup', 'exec', 'command', 'builtin', 'xargs', '&', '.']);
function simpleCommands(span) {
  const parts = [];
  let cur = '';
  let quote = null;
  for (const c of span) {
    if (quote) { cur += c; if (c === quote) quote = null; continue; }
    if (c === '"' || c === "'") { quote = c; cur += c; continue; }
    if (c === ';' || c === '|' || c === '&') { parts.push(cur); cur = ''; continue; }
    cur += c;
  }
  parts.push(cur);
  return parts;
}
function commandWordOf(simple) {
  let s = simple.trim().replace(/^[$>]\s+/, '');
  for (;;) {
    const m = /^(\S+)(\s+|$)/.exec(s);
    if (!m) return '';
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(m[1]) || PREFIX_WORDS.has(m[1])) { s = s.slice(m[0].length); continue; }
    return wordOf(s);
  }
}
function scanCommand(span, line, hits) {
  if (!simpleCommands(span).some((simple) => RUNNER_FIRST.test(commandWordOf(simple)))) return;
  for (const { kind, re } of SLOT_SHAPES) {
    for (const m of span.matchAll(re)) {
      const name = m[1] ?? '';
      if ((kind === 'dollar' || kind === 'percent') && SHELL_OWN.test(name)) continue;
      if (SKILL_FOLDER.test(name)) continue;
      hits.push({ line, span: span.trim(), slot: m[0], kind });
    }
  }
}

// Returns one row per value slot on a shell line: { line (1-based), span (the command text), slot (the matched slot), kind }.
export function findShellSlots(text) {
  const hits = [];
  const lines = String(text).split(/\r?\n/);
  let fence = null; // { char, len } while inside a fenced block
  const st = { listCol: 0 };
  lines.forEach((raw, i) => {
    const lineNo = i + 1;
    const line = normalise(raw, st);
    if (fence) {
      const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
      if (close && close[1][0] === fence.char && close[1].length >= fence.len) fence = null;
      else scanCommand(line, lineNo, hits);
      return;
    }
    const open = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (open) { fence = { char: open[1][0], len: open[1].length }; return; }
    // 63b7 G4: a code span by the CommonMark backtick rule (codeSpanParts, shared with the link checker), not a single-backtick regex.
    for (const part of codeSpanParts(line)) if (part.code) scanCommand(part.t, lineNo, hits);
  });
  return hits;
}
