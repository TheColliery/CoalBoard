// R15 item 2 (CWK-160): one red-first mutant per safeguard. Each test removes or breaks ONE part of the contract in
// references/run-safety.md (or the places a model reads it) and asserts the gate names exactly that part.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkRunSafety, parseSafeguardLedger } from './run-safety.mjs';
import { checkSeatRights, parseSeatLedger, parseAgentTools, shellHolders } from './seat-rights.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const skillDir = path.join(root, 'skills', 'coalboard');
const read = (p) => fs.readFileSync(p, 'utf8');
const realFiles = () => [
  { rel: 'skills/coalboard/SKILL.md', text: read(path.join(skillDir, 'SKILL.md')) },
  ...fs.readdirSync(path.join(skillDir, 'references')).filter((f) => f.endsWith('.md')).map((f) => ({ rel: `skills/coalboard/references/${f}`, text: read(path.join(skillDir, 'references', f)) })),
];
const REF = 'skills/coalboard/references/run-safety.md';
const mutate = (rel, from, to) => realFiles().map((f) => {
  if (f.rel !== rel) return f;
  assert.equal(f.text.split(from).length - 1, 1, `fixture anchor must match exactly once: ${from.slice(0, 60)}`);
  return { ...f, text: f.text.replace(from, () => to) };
});
// 28b: an anchor sits in whichever LOAD-SET file holds it now (SKILL.md, references/steps.md, references/rails.md); it must match exactly once across the load set.
const LOAD = ['skills/coalboard/SKILL.md', 'skills/coalboard/references/steps.md', 'skills/coalboard/references/rails.md'];
const mutateLoad = (from, to) => {
  const files = realFiles();
  const count = files.filter((f) => LOAD.includes(f.rel)).reduce((n, f) => n + (f.text.split(from).length - 1), 0);
  assert.equal(count, 1, `fixture anchor must match exactly once in the load set: ${from.slice(0, 60)}`);
  const hit = files.find((f) => LOAD.includes(f.rel) && f.text.includes(from));
  return files.map((f) => (f === hit ? { ...f, text: f.text.replace(from, () => to) } : f));
};
const dropRow = (id) => realFiles().map((f) => (f.rel === REF ? { ...f, text: f.text.split('\n').filter((l) => !l.startsWith(`| **${id}`)).join('\n') } : f));

test('the shipped contract passes', () => {
  assert.deepEqual(checkRunSafety({ files: realFiles() }), []);
});

test('the run-capable actors are DERIVED from SKILL.md: the two shell seats plus main', () => {
  const ledger = parseSeatLedger(read(path.join(skillDir, 'SKILL.md')));
  assert.deepEqual(shellHolders(ledger).sort(), ['adversary', 'feeling']);
});

test('RED-FIRST, the old source set: with no run-safety reference a run has no survey, backup, compare or cleanup', () => {
  const old = realFiles().filter((f) => f.rel !== REF);
  const f = checkRunSafety({ files: old });
  assert.equal(f.length, 1);
  assert.match(f[0], /run-safety\.md is missing/);
});

for (const id of ['S1', 'S2', 'S3', 'S4', 'S5', 'N1', 'N2']) {
  test(`mutant: a ledger without the ${id} row is named`, () => {
    const f = checkRunSafety({ files: dropRow(id) });
    assert.ok(f.some((m) => m.includes(`no ${id} row`)), f.join('\n'));
  });
}

test('S1/S2/S3/S5 bind every run-capable actor: dropping `adversary` from S2 is a finding naming S2 and adversary', () => {
  const ref = realFiles().find((f) => f.rel === REF).text;
  const s2 = ref.split('\n').find((l) => l.startsWith('| **S2'));
  const f = checkRunSafety({ files: mutate(REF, s2, s2.replace('main · feeling · adversary', 'main · feeling')) });
  assert.ok(f.some((m) => /S2 does not bind `adversary`/.test(m)), f.join('\n'));
});

test('a safeguard that states no proof for the return is a finding (S3)', () => {
  const ref = realFiles().find((f) => f.rel === REF).text;
  const s3 = ref.split('\n').find((l) => l.startsWith('| **S3'));
  const cells = s3.split('|');
  cells[4] = ' ';
  const f = checkRunSafety({ files: mutate(REF, s3, cells.join('|')) });
  assert.ok(f.some((m) => /S3 names no proof/.test(m)), f.join('\n'));
});

test('S4 (the box) is OPTIONAL in general by contract: REQUIRED, or no probe, or no fallback to S1-S3, is a finding', () => {
  assert.ok(checkRunSafety({ files: mutate(REF, '**S4 THE BOX** (OPTIONAL; MANDATORY for non-file effects)', '**S4 THE BOX** (REQUIRED)') }).some((m) => /S4 \(the box\) must be marked OPTIONAL/.test(m)));
  const s4 = realFiles().find((f) => f.rel === REF).text.split('\n').find((l) => l.startsWith('| **S4'));
  assert.ok(checkRunSafety({ files: mutate(REF, s4, s4.replace(/probe/gi, 'lookup')) }).some((m) => /S4 names no capability probe/.test(m)));
  assert.ok(checkRunSafety({ files: mutate(REF, 'S1-S3 only, said in one line', 'nothing, said in one line') }).some((m) => /S4 names no fallback to S1-S3/.test(m)));
});

test('N1 must name the environment-variable form of pretend isolation', () => {
  const f = checkRunSafety({ files: mutate(REF, '**Never fake isolation with an environment variable**', '**Never fake isolation**') });
  assert.ok(f.some((m) => /N1 must name the environment-variable form/.test(m)), f.join('\n'));
});

test('the duty must reach the seat: a lens-prompts FIXED rule missing, or missing an id, is a finding', () => {
  const lensRel = 'skills/coalboard/references/lens-prompts.md';
  const line = realFiles().find((f) => f.rel === lensRel).text.split('\n').find((l) => /run-safety\.md/.test(l) && /^-\s/.test(l));
  assert.ok(checkRunSafety({ files: mutate(lensRel, line, '- (removed)') }).some((m) => /no FIXED rule that points at references\/run-safety\.md/.test(m)));
  // u2: the lens line's closing sentence now also says "S1, S2 or S5", so dropping the S5 clause alone no longer drops the id; both go.
  const noS5 = mutate(lensRel, ' · S5 remove your clone', ' · remove your clone').map((f) => (f.rel === lensRel ? { ...f, text: f.text.replace('You cannot do S1, S2 or S5', 'You cannot do the above') } : f));
  assert.ok(checkRunSafety({ files: noS5 }).some((m) => /lens-prompts\.md FIXED rule does not name S5/.test(m)));
});

test("main's own runs: Step 4.2 must point at the ledger and the references table must list it MANDATORY", () => {
  assert.ok(checkRunSafety({ files: mutateLoad('Isolation = `references/run-safety.md` S1-S5', 'Isolation = ') }).some((m) => /Step 4\.2 \(references\/steps\.md\) does not point at references\/run-safety\.md/.test(m)));
  assert.ok(checkRunSafety({ files: mutateLoad('| **MANDATORY before ANY command is run against a target**', '| on-demand') }).some((m) => /not as MANDATORY/.test(m)));
});

// 45f T-35a-16 (design §2): a verify harness is written inside the run's S3 run directory, named at steps.md Step 4.2 (the Verify
// line) and in SKILL.md's On-disk ledger, in both copies. The S3 rule already forbids the session scratchpad; this pins the place.
test('45f T-35a-16: steps.md Step 4.2 places a verify harness in the run directory, and SKILL.md names it, in both copies', () => {
  for (const pre of ['skills/coalboard/', 'plugin/skills/coalboard/']) {
    const verify = read(path.join(root, pre, 'references', 'steps.md')).split('\n').find((l) => l.startsWith('2. **Verify'));
    assert.ok(verify, `${pre}steps.md carries the Step 4.2 Verify line`);
    assert.ok(verify.includes("goes inside that run's S3 run directory"), `${pre}steps.md Step 4.2: a verify file goes inside the S3 run directory`);
    assert.ok(verify.includes('never into the project or the session scratchpad'), `${pre}steps.md Step 4.2: never the project or the session scratchpad`);
    assert.ok(read(path.join(root, pre, 'SKILL.md')).includes('any verify harness (steps.md Step 4.2)'), `${pre}SKILL.md names the verify harness in the run directory`);
  }
});

test('the ledger parser reads ids, binds and proofs (S1 carries real paths and hashes as its proof)', () => {
  const rows = parseSafeguardLedger(realFiles().find((f) => f.rel === REF).text);
  assert.deepEqual(Object.keys(rows).sort(), ['N1', 'N2', 'S1', 'S2', 'S3', 'S4', 'S5']);
  assert.match(rows.S1.proof, /hashes/);
});

// The duty adds no RIGHT: the seats' tool rights stay exactly the ledger's (P19), agent defs agree.
const agentDefs = () => fs.readdirSync(path.join(root, 'agents')).filter((f) => f.endsWith('.md')).map((f) => ({ rel: `agents/${f}`, text: read(path.join(root, 'agents', f)) }));
// 27b: the agent defs carry `tools:` as a YAML block list (agy's loader requires it) or a comma string. The mutation
// reads the seat's CURRENT rights through the same parser the gate uses, then writes them back in the comma form, so a
// widened right is judged the same whatever spelling the file carries.
// 27b bounce 1: the mutation rewrites the seat's rights in the FRONTMATTER only, and its field pattern spans every line the
// fixed parser reads for the field (a blank or comment line inside the list included), so no item is left dangling.
const FRONTMATTER = /^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/;
const TOOLS_FIELD = /^tools:(?:[ \t]*(?:#[^\n]*)?\r?\n(?:[ \t]*(?:#[^\n]*)?\r?\n|[ \t]+-[ \t]+[^\n]*\n)*|[^\n]*\n)/m;
const withTools = (seat, fn) => agentDefs().map((d) => {
  if (d.rel !== `agents/cb-${seat}.md`) return d;
  const current = parseAgentTools([d])[seat];
  const rewrite = (block) => block.replace(TOOLS_FIELD, `tools: ${fn(current).join(', ')}\n`);
  return { ...d, text: d.text.replace(FRONTMATTER, rewrite) };
});
const skillText = () => read(path.join(skillDir, 'SKILL.md'));

test('the real agent defs match the Seat-permissions ledger exactly', () => {
  assert.deepEqual(checkSeatRights({ skillText: skillText(), agentDefs: agentDefs() }), []);
  assert.deepEqual(parseAgentTools(agentDefs()).data, ['Read', 'Grep', 'Glob', 'WebFetch', 'WebSearch']);
});

test('a widened right is a finding: a shell on cb-truth, fetch on cb-feeling, a write tool anywhere, a missing fetch pair', () => {
  const f1 = checkSeatRights({ skillText: skillText(), agentDefs: withTools('truth', (t) => [...t, 'Bash']) });
  assert.ok(f1.some((m) => /cb-truth: grants Bash but the ledger row says no run/.test(m)), f1.join('\n'));
  const f2 = checkSeatRights({ skillText: skillText(), agentDefs: withTools('feeling', (t) => [...t, 'WebFetch']) });
  assert.ok(f2.some((m) => /cb-feeling: grants WebFetch but the ledger row says no fetch/.test(m)), f2.join('\n'));
  const f3 = checkSeatRights({ skillText: skillText(), agentDefs: withTools('adversary', (t) => [...t, 'Write']) });
  assert.ok(f3.some((m) => /cb-adversary: grants Write, which NO seat is ever granted/.test(m)), f3.join('\n'));
  const f4 = checkSeatRights({ skillText: skillText(), agentDefs: withTools('data', (t) => t.filter((x) => x !== 'WebSearch')) });
  assert.ok(f4.some((m) => /cb-data: the ledger row says fetch but WebSearch is not granted/.test(m)), f4.join('\n'));
});

// 27b bounce 1 (H1): three legal YAML spellings that hid a widened right from the gate. Each must report the shell.
test('H1: a shell under a comment line or a blank line inside the block list, or a body tools: line, is a finding (not a green read)', () => {
  const head = '---\nname: cb-truth\ndescription: x\n';
  const spellings = {
    'a comment line inside the list, then Bash': head + 'tools:\n  - Read\n  - Grep\n  - Glob\n  # shell below\n  - Bash\n---\n\nBody.\n',
    'a blank line inside the list, then Bash': head + 'tools:\n  - Read\n  - Grep\n  - Glob\n\n  - Bash\n---\n\nBody.\n',
    'a frontmatter list with Bash, and a body line tools: Read, Grep, Glob': head + 'tools:\n  - Read\n  - Grep\n  - Glob\n  - Bash\n---\n\ntools: Read, Grep, Glob\n',
  };
  for (const [name, text] of Object.entries(spellings)) {
    const defs = agentDefs().map((d) => (d.rel === 'agents/cb-truth.md' ? { ...d, text } : d));
    const f = checkSeatRights({ skillText: skillText(), agentDefs: defs });
    assert.ok(f.some((m) => /cb-truth: grants Bash but the ledger row says no run/.test(m)), `${name} read green:\n${f.join('\n')}`);
  }
});

test('H1: an indented line that is not a "- item" inside the list makes the field unreadable, a finding, never a partial read', () => {
  const text = '---\nname: cb-truth\ndescription: x\ntools:\n  - Read\n  - Grep\n  - Glob\n  model: sonnet\n  - Bash\n---\n\nBody.\n';
  const defs = agentDefs().map((d) => (d.rel === 'agents/cb-truth.md' ? { ...d, text } : d));
  const f = checkSeatRights({ skillText: skillText(), agentDefs: defs });
  assert.ok(f.some((m) => /cb-truth/.test(m)), `an unreadable field read green:\n${f.join('\n')}`);
});

// 27b bounce 2 (M1, reviewer round 2): two more spellings that hid a granted Bash. Each must be a finding, never a green read.
test('M1: a duplicate column-0 tools: key, or an inline value folded onto an indented line, is unreadable: a finding, never a green read', () => {
  const head = '---\nname: cb-truth\ndescription: x\n';
  const spellings = {
    'a duplicate tools: key where the LAST grants Bash': head + 'tools:\n  - Read\n  - Grep\n  - Glob\ntools:\n  - Read\n  - Grep\n  - Glob\n  - Bash\n---\n\nBody.\n',
    'an inline value wrapped onto an indented Bash line': head + 'tools: Read, Grep, Glob,\n  Bash\n---\n\nBody.\n',
    'an inline value with an indented continuation line, , Bash': head + 'tools: Read, Grep, Glob\n  , Bash\n---\n\nBody.\n',
  };
  for (const [name, text] of Object.entries(spellings)) {
    const defs = agentDefs().map((d) => (d.rel === 'agents/cb-truth.md' ? { ...d, text } : d));
    const f = checkSeatRights({ skillText: skillText(), agentDefs: defs });
    assert.ok(f.some((m) => /cb-truth/.test(m)), `${name} read green:\n${f.join('\n')}`);
  }
});

// 27c bounce 1 (H1, CodeRabbit t213 CR-2): a tool item must be a bare tool name. A comment, quotes or a trailing comment on
// an item grant the tool in YAML, while the parser recorded raw text that no rights list matches, so the gate read green.
test('27c H1: a tool item that is not a bare tool name makes the field unreadable, a finding, never a green read', () => {
  const head = '---\nname: cb-truth\ndescription: x\ntools:\n  - Read\n  - Grep\n  - Glob\n';
  const spellings = {
    'a block item with a trailing comment, Bash # reason': head + '  - Bash # reason\n---\n\nBody.\n',
    'a double-quoted block item, "Bash"': head + '  - "Bash"\n---\n\nBody.\n',
    "a single-quoted block item, 'Bash'": head + "  - 'Bash'\n---\n\nBody.\n",
    'a WebFetch item with a trailing comment': head + '  - WebFetch # fetch\n---\n\nBody.\n',
    'a double-quoted Edit item': head + '  - "Edit"\n---\n\nBody.\n',
    'an inline value with a trailing comment on Bash': '---\nname: cb-truth\ndescription: x\ntools: Read, Grep, Glob, Bash # x\n---\n\nBody.\n',
    'an inline value with a double-quoted Bash': '---\nname: cb-truth\ndescription: x\ntools: Read, Grep, Glob, "Bash"\n---\n\nBody.\n',
  };
  for (const [name, text] of Object.entries(spellings)) {
    const defs = agentDefs().map((d) => (d.rel === 'agents/cb-truth.md' ? { ...d, text } : d));
    const f = checkSeatRights({ skillText: skillText(), agentDefs: defs });
    assert.ok(f.some((m) => /cb-truth/.test(m)), `${name} read green:\n${f.join('\n')}`);
  }
});

// 27c bounce 1 (L1, reviewer round 3): the duplicate-key check counts a `tools` key spelled with a space or quotes, and a
// column-0 quoted continuation is refused by the same tool-name rule as H1.
test('27c L1: a second tools key spelled with a space or quotes, or a quoted inline value split at column 0, is unreadable', () => {
  const head = '---\nname: cb-truth\ndescription: x\ntools:\n  - Read\n  - Grep\n  - Glob\n';
  const tail = '  - Read\n  - Grep\n  - Glob\n  - Bash\n---\n\nBody.\n';
  const spellings = {
    'a second key spelled `tools :`, the LAST grants Bash': head + 'tools :\n' + tail,
    'a second key spelled `"tools":`, the LAST grants Bash': head + '"tools":\n' + tail,
    "a second key spelled `'tools':`, the LAST grants Bash": head + "'tools':\n" + tail,
    'a quoted inline value continued at column 0 by Bash"': '---\nname: cb-truth\ndescription: x\ntools: "WebFetchX, Read, Grep, Glob,\nBash"\n---\n\nBody.\n',
  };
  for (const [name, text] of Object.entries(spellings)) {
    const defs = agentDefs().map((d) => (d.rel === 'agents/cb-truth.md' ? { ...d, text } : d));
    const f = checkSeatRights({ skillText: skillText(), agentDefs: defs });
    assert.ok(f.some((m) => /cb-truth/.test(m)), `${name} read green:\n${f.join('\n')}`);
  }
});

test('a ledger row edited without its agent def is a finding (a data seat given a shell in the ledger only)', () => {
  const widened = skillText().replace('| **data** (sub1 empirical) | ✔ | ✖ | ✔ |', '| **data** (sub1 empirical) | ✔ | ✔ | ✔ |');
  assert.notEqual(widened, skillText());
  const f = checkSeatRights({ skillText: widened, agentDefs: agentDefs() });
  assert.ok(f.some((m) => /cb-data: the ledger row says run but no shell tool is granted/.test(m)), f.join('\n'));
});

// R15 findings-back round 1 (MEDIUM-2, LOW-1): content anchors, one red mutant per row of the reviewer's table.
const sentenceCases = [
  ['S1', "Record each one's mtime and SHA-256. ", '', /S1 must say to record each real file's mtime and SHA-256/],
  ['S2', 'RESTORE the file from the backup and report it', 'report it', /S2 must say a changed real file is RESTORED/],
  ['S3', 'Never in the session scratchpad.', 'The session scratchpad is fine.', /S3 must keep the clone outside the home tree/],
  ['S5', 'a NARROW delete: exactly the directory this run created', 'a recursive delete of the whole lab root', /S5 must keep the NARROW delete/],
];
for (const [id, from, to, expect] of sentenceCases) {
  test(`MEDIUM-2: reversing the ${id} sentence is a finding (the owner's amendment is bound, not just the row)`, () => {
    const f = checkRunSafety({ files: mutate(REF, from, to) });
    assert.ok(f.some((m) => expect.test(m)), `${id}: ${f.join(' | ')}`);
  });
}

test('MEDIUM-2: N2 must keep "HOME stays real unless a real box is in use"', () => {
  const f = checkRunSafety({ files: mutate(REF, 'stays real unless a real box (S4) is in use', 'may point at a temp directory when no box exists') });
  assert.ok(f.some((m) => /N2 must keep "HOME stays real"/.test(m)), f.join(' | '));
});

// A page is CITED when it appears as a whole link token, never as a substring of a longer URL (a substring test also
// passes "https://other.example/<url>", the shape CodeQL's js/incomplete-url-substring-sanitization names).
const urlTokens = (text) => text.match(/https?:\/\/[^\s)\],;`'"<>]+/g) || [];
const cites = (text, url) => urlTokens(text).some((tok) => tok.replace(/\/+$/, '') === url);

test('cites(): a whole link token passes; a removed, extended or host-prefixed URL does not', () => {
  const url = 'https://learn.microsoft.com/en-us/windows/wsl/wsl-config';
  assert.ok(cites(`Microsoft Learn (${url}), read`, url));
  assert.ok(!cites('no link here', url), 'removed');
  assert.ok(!cites(`${url}-evil`, url), 'altered: a longer path');
  assert.ok(!cites(`https://evil.example/${url}`, url), 'a substring of another host\'s URL');
});

test('LOW-1: the S4 probe section asks BOTH ways out of a WSL box: launched Windows processes and the drives (manual and fstab mounts)', () => {
  const noInterop = checkRunSafety({ files: mutate(REF, '`[interop] enabled`', '`[interop-removed] enabled`') });
  assert.ok(noInterop.some((m) => /\[interop\]/.test(m)), noInterop.join(' | '));
  const noFstab = checkRunSafety({ files: realFiles().map((f) => (f.rel === REF ? { ...f, text: f.text.replace(/fstab/g, 'a table') } : f)) });
  assert.ok(noFstab.some((m) => /\[automount\]/.test(m)), noFstab.join(' | '));
  const text = realFiles().find((f) => f.rel === REF).text;
  assert.ok(cites(text, 'https://learn.microsoft.com/en-us/windows/wsl/wsl-config'), 'the wsl.conf page is cited as a whole link');
  assert.ok(/no probe command is fixed here/.test(text), 'no probe command is invented');
});

// UMB2-008 (owner 2026-10-07, verbatim: "ถ้างั้นอยู่ที่ไหนก็ได้ แต่ต้องลบ clone ทั้งหมด เมื่อรันจบ"): the clone may live anywhere, the
// whole clone is removed when the run ends, and the one class S2 cannot restore (non-file effects) never runs outside a box.
// One red mutant per NEW anchor: each edits ONE cell of ONE row (or the lens line) and the gate must name exactly that part.
const refText = () => realFiles().find((f) => f.rel === REF).text;
const mutateCell = (id, cell, from, to, all = false) => {
  const line = refText().split('\n').find((l) => l.startsWith(`| **${id}`));
  const cells = line.split('|');
  const n = cells[cell].split(from).length - 1;
  assert.ok(all ? n >= 1 : n === 1, `${id} cell ${cell} must hold "${from}" ${all ? 'at least' : 'exactly'} once`);
  cells[cell] = cells[cell].split(from).join(to);
  return mutate(REF, line, cells.join('|'));
};
const LENS = 'skills/coalboard/references/lens-prompts.md';
const lensLineText = () => realFiles().find((f) => f.rel === LENS).text.split('\n').find((l) => /run-safety\.md/.test(l) && /^-\s/.test(l));
// These two index the RAW row.split('|') used by mutateCell, where cell 0 is the empty text before the leading pipe and cell 1 the id. They sit one
// off from parseSafeguardLedger's cells (it takes slice(1, -1), so its safeguard is cells[1] and its proof cells[3]): a swap to the parser's cells
// would shift every mutant by one without a failure (t24 #3).
const SAFEGUARD = 2;
const PROOF = 4;
const LEARN = 'https://learn.microsoft.com/en-us/windows-server/administration/windows-commands/icacls';
const newAnchors = [
  // UMB2-008 round 2
  ['S2 inside the run directory', () => mutateCell('S2', SAFEGUARD, 'inside the run directory', 'somewhere the run cannot reach'), /S2 must put the backup inside the run directory/],
  ['S2 SIBLING of the clone', () => mutateCell('S2', SAFEGUARD, 'SIBLING of the clone', 'child of the clone'), /S2 must put the backup beside the clone as a SIBLING/],
  ['S2 never an ancestor', () => mutateCell('S2', SAFEGUARD, 'never an ancestor of the clone', 'sometimes above the clone'), /S2 must say the backup is never an ancestor of the clone/],
  ['S2 manifest.txt', () => mutateCell('S2', SAFEGUARD, 'manifest.txt', 'notes', true), /S2 must name backup files by SHA-256 and keep the original paths in one manifest\.txt/],
  ['S3 RUN DIRECTORY', () => mutateCell('S3', SAFEGUARD, 'RUN DIRECTORY', 'folder'), /S3 must name the RUN DIRECTORY/],
  ['S3 restrict to the current user', () => mutateCell('S3', SAFEGUARD, 'restrict the run directory to the current user', 'leave the run directory as it is'), /S3 must advise restricting the run directory to the current user/],
  ['S3 icacls', () => mutateCell('S3', SAFEGUARD, 'icacls', 'attrib', true), /S3 must give the icacls form/],
  ['S3 /inheritancelevel:r', () => mutateCell('S3', SAFEGUARD, '/inheritancelevel:r', '/inheritance:r', true), /S3 must give the icacls form/],
  ['S5 together with its backup', () => mutateCell('S5', SAFEGUARD, 'together with its backup', 'alone'), /S5 must remove the backup together with the clone/],
  ['S5 AFTER the restore', () => mutateCell('S5', SAFEGUARD, "AFTER S2's restore", 'at any time'), /S5 must run AFTER S2's restore/],
  ['S5 proof backup gone', () => mutateCell('S5', PROOF, 'the clone and the backup are gone', 'the clone is gone'), /S5 proof must state the backup is gone too/],
  ['S5 proof run directory', () => mutateCell('S5', PROOF, 'run directory', 'folder'), /S5 proof must name the run directory path/],
  ['lens: backup never above the clone', () => mutate(LENS, 'never above the clone', 'anywhere'), /lens-prompts\.md FIXED rule must put the S2 backup beside the clone/],
  ['lens: backup removed with the clone', () => mutate(LENS, 'clone and S2 backup together', 'the clone'), /lens-prompts\.md FIXED rule must remove the S2 backup with the clone/],
  ['S3 RECOMMENDED roots', () => mutateCell('S3', SAFEGUARD, 'RECOMMENDED roots', 'optional roots'), /S3 must name RECOMMENDED lab roots/],
  ['S3 %ProgramData%', () => mutateCell('S3', SAFEGUARD, '%ProgramData%', '%CommonProgramFiles%', true), /S3 must name RECOMMENDED lab roots/],
  ['S3 mktemp -d', () => mutateCell('S3', SAFEGUARD, 'mktemp -d', 'a temp folder'), /S3 must name RECOMMENDED lab roots/],
  ['S3 MAY use another place', () => mutateCell('S3', SAFEGUARD, 'MAY use another place', 'must use one of these'), /S3 must say a run MAY use another place/],
  ['S3 the drive-root instruction is back', () => mutateCell('S3', SAFEGUARD, 'MAY use another place', 'MAY use another place, but use a directory off the drive root'), /S3 must not tell Windows to use a directory off the drive root/],
  ['S3 proof names the path', () => mutateCell('S3', PROOF, 'NAMES the path the run used', 'states a path'), /S3 proof must have the return name the path the run used/],
  ['S4 label hides the mandatory class', () => mutate(REF, '(OPTIONAL; MANDATORY for non-file effects)', '(OPTIONAL)'), /S4 \(the box\) label must say MANDATORY/],
  ['S4 OPTIONAL in general', () => mutateCell('S4', SAFEGUARD, 'OPTIONAL in general', 'a nicety'), /S4 must say it is OPTIONAL in general/],
  ['S4 effects are not files', () => mutateCell('S4', SAFEGUARD, 'effects are not files', 'effects are unusual'), /S4 must name the non-file-effects class/],
  ['S4 registry', () => mutateCell('S4', SAFEGUARD, 'registry writes', 'config writes'), /S4 must name the non-file-effects class/],
  ['S4 Appx', () => mutateCell('S4', SAFEGUARD, 'Appx', 'app'), /S4 must name the non-file-effects class/],
  ['S4 NEVER executed outside a real S4 box', () => mutateCell('S4', SAFEGUARD, 'NEVER executed outside a real S4 box', 'executed wherever the seat likes'), /S4 must say the non-file-effects class is NEVER executed outside a real S4 box/],
  ['S4 read statically', () => mutateCell('S4', SAFEGUARD, 'read statically', 'skimmed', true), /S4 must say that class is read statically/],
  ['S5 WHOLE clone', () => mutateCell('S5', SAFEGUARD, 'WHOLE clone', 'lab files'), /S5 must remove the WHOLE clone/],
  ['S5 EVERY run', () => mutateCell('S5', SAFEGUARD, 'EVERY run', 'a failed run'), /S5 must apply to EVERY run/],
  ['S5 root it was created in', () => mutateCell('S5', SAFEGUARD, 'under the root it was created in', 'under the lab root'), /S5 must assert the real path under the root the clone was created in/],
  ['S5 never forced', () => mutateCell('S5', SAFEGUARD, 'never forced', 'forced when needed'), /S5 must say a refused delete is reported, never forced/],
  ['S5 NOT met done-criteria', () => mutateCell('S5', SAFEGUARD, 'has NOT met its own done-criteria', 'is fine'), /S5 must say a run that leaves its clone has NOT met its own done-criteria/],
  ['S5 proof clone removed', () => mutateCell('S5', PROOF, 'clone removed', 'cleaned up'), /S5 proof must be `clone removed`/],
  ['S5 proof gone', () => mutateCell('S5', PROOF, 'gone', 'absent'), /S5 proof must state the path is gone/],
  ['lens: NEVER run outside a real box', () => mutate(LENS, 'NEVER run outside a real box', 'run anywhere'), /lens-prompts\.md FIXED rule must say the non-file-effects class is NEVER run outside a real box/],
  ['lens: read statically', () => mutate(LENS, 'only read statically', 'only skimmed'), /lens-prompts\.md FIXED rule must say that class is read statically/],
  ['lens: clone removed', () => mutate(LENS, 'and say `clone removed`', 'and say it is clean'), /lens-prompts\.md FIXED rule must carry the clone-removal proof/],
  ['lens: gone', () => mutate(LENS, 'and that it is gone', 'and nothing more'), /lens-prompts\.md FIXED rule must say the removal proof includes that the path is gone/],
];
for (const [name, build, expect] of newAnchors) {
  test(`UMB2-008 red mutant: ${name}`, () => {
    const f = checkRunSafety({ files: build() });
    assert.ok(f.some((m) => expect.test(m)), `${name}: ${f.join(' | ')}`);
  });
}

test('UMB2-008 round 2: the Learn page is cited as a whole link with the date read, and the shipped S3 icacls form is the one the page documents', () => {
  const text = refText();
  assert.ok(cites(text, LEARN), 'the icacls Learn page is cited as a whole link token');
  assert.ok(!cites(text.replace(LEARN, LEARN + '-evil'), LEARN), 'an extended URL is not the citation');
  const s3 = parseSafeguardLedger(text).S3.safeguard;
  assert.match(s3, /read 2026-10-08/);
  assert.ok(!/\/inheritance:r/.test(s3), 'the page documents /inheritancelevel:r, never the short form');
});

test('UMB2-008: the shipped text carries the owner ruling (no drive-root instruction, the S4 label names the mandatory class, S5 is the hard rule)', () => {
  const rows = parseSafeguardLedger(refText());
  assert.ok(!/off the drive root/.test(rows.S3.safeguard), 'S3 must not carry the drive-root instruction');
  assert.match(rows.S4.first, /OPTIONAL; MANDATORY for non-file effects/);
  for (const re of [/WHOLE clone/, /EVERY run/, /NOT met its own done-criteria/]) assert.match(rows.S5.safeguard, re);
  assert.match(lensLineText(), /NEVER run outside a real box/);
});

// u2 (CodeRabbit t24 #6 and #7, 08b R2-MEDIUM-1 and R2-LOW-2, the S8 walk note): the lens line is all a shell seat reads, so every S3 clause the
// ledger carries reaches it; S3 asserts the run directory's real path is outside the home tree before the copy; S4's class line says a box the
// probe passes is used. One red mutant per NEW anchor, as above.
const u2Anchors = [
  ['S3 real path asserted before the copy', () => mutateCell('S3', SAFEGUARD, 'outside the home tree BEFORE anything is copied in', 'outside the home tree sometime'), /S3 must assert the run directory's real path is outside the home tree BEFORE anything is copied in/],
  ['S3 says real path', () => mutateCell('S3', SAFEGUARD, 'real path', 'location', true), /S3 must assert the run directory's real path is outside the home tree BEFORE anything is copied in/],
  ['S3 a TMPDIR inside home falls back to /tmp', () => mutateCell('S3', SAFEGUARD, 'so then use `/tmp`', 'so carry on'), /S3 must say a TMPDIR inside the home tree falls back to \/tmp/],
  ['S3 no outside place: S2 carries the weight', () => mutateCell('S3', SAFEGUARD, 'let S2 carry the weight', 'carry on'), /S3 must say, with no outside place, to say so and let S2 carry the weight/],
  ['S4 a box the probe passes is used', () => mutateCell('S4', SAFEGUARD, 'with a box the probe passes, run it inside that box', 'use a box if you like'), /S4 must say that with a box the probe passes the non-file class runs inside that box/],
  ['lens: ONE run directory', () => mutate(LENS, 'S3 make ONE run directory holding', 'S3 make a folder holding'), /lens-prompts\.md FIXED rule must name the ONE run directory that holds clone\/ and backup\//],
  ['lens: real path asserted before the copy', () => mutate(LENS, 'assert its real path is outside the home tree BEFORE anything is copied in', 'check it later'), /lens-prompts\.md FIXED rule must assert the run directory's real path is outside the home tree BEFORE anything is copied in/],
  ['lens: a TMPDIR inside home falls back to /tmp (t29 #4)', () => mutate(LENS, 'then use `/tmp`, or state why not', 'carry on'), /lens-prompts\.md FIXED rule must say a TMPDIR inside the home tree falls back to \/tmp/],
  ['lens: Windows restrict step', () => mutate(LENS, '/inheritancelevel:r', '/inheritance:r'), /lens-prompts\.md FIXED rule must carry the Windows restrict-to-your-user step \(icacls \/inheritancelevel:r\)/],
  ['lens: no outside place', () => mutate(LENS, 'let S2 carry the weight', 'carry on'), /lens-prompts\.md FIXED rule must say, with no outside place, to say so and let S2 carry the weight/],
  ['lens: NOT-CHECKED covers S5', () => mutate(LENS, 'You cannot do S1, S2 or S5', 'You cannot do S1-S2'), /lens-prompts\.md FIXED rule must say a seat that cannot do S1, S2 or S5 does not run/],
  ['lens: a box the probe passes is used', () => mutate(LENS, 'with a box the probe passes, run it inside that box', 'use a box if you like'), /lens-prompts\.md FIXED rule must say that with a box the probe passes the non-file class runs inside that box/],
];
for (const [name, build, expect] of u2Anchors) {
  test(`u2 red mutant: ${name}`, () => {
    const f = checkRunSafety({ files: build() });
    assert.ok(f.some((m) => expect.test(m)), `${name}: ${f.join(' | ')}`);
  });
}

// T-16e-1 (16f item B, vehicle thread T11; round 2 after INSPECT H1, M1, M2): before S2 restores a file the run changed, the post-run version is SAVED into a private
// POST-RUN FOLDER, <run-id>.post-run/, a sibling of the run directory under the lab root (never in the run directory, the project or .coalboard/), restricted to the
// user, copies named by SHA-256 with one manifest.txt, kept by S5, naming only the folder path because it may hold a secret. Both homes move together (the ledger row
// and the lens line a shell seat reads) and SKILL.md's On-disk ledger carries the one-line note. One red mutant per anchor.
const SKILLREL = 'skills/coalboard/SKILL.md';
const t161Anchors = [
  ['S2 saves the post-run version', () => mutateCell('S2', SAFEGUARD, 'post-run version', 'result'), /S2 must SAVE the post-run version of a changed real file before the restore/],
  ['S2 the post-run folder is a sibling of the run directory', () => mutateCell('S2', SAFEGUARD, 'a private sibling of the run directory under the same lab root', 'somewhere'), /S2 must put the post-run folder in a private sibling of the run directory under the lab root/],
  ['S2 the post-run folder name', () => mutateCell('S2', SAFEGUARD, 'POST-RUN FOLDER', 'copy'), /S2 must name the POST-RUN FOLDER/],
  ['S2 never in the run directory', () => mutateCell('S2', SAFEGUARD, 'never in the run directory', 'sometimes in the run directory'), /S2 must keep the post-run folder out of the run directory, which S5 deletes/],
  ['S2 never in the project', () => mutateCell('S2', SAFEGUARD, 'never inside the project', 'sometimes inside the project'), /S2 must keep the post-run folder out of the project and the board folder/],
  ['S2 restricted to the user before writing', () => mutateCell('S2', SAFEGUARD, 'Restrict the folder to the current user BEFORE writing into it', 'Leave the folder as it is'), /S2 must restrict the post-run folder to the current user before writing into it/],
  ['S2 SHA-256 names and a manifest', () => mutateCell('S2', SAFEGUARD, 'Name each copy by its SHA-256', 'Name each copy by its original name'), /S2 must name each post-run copy by its SHA-256 and keep one manifest/],
  ['S2 may contain a secret', () => mutateCell('S2', SAFEGUARD, 'MAY CONTAIN A SECRET', 'is harmless'), /S2 must say the post-run folder may contain a secret/],
  ['S2 names only the folder path', () => mutateCell('S2', SAFEGUARD, 'name only the folder path, never the content', 'quote the content'), /S2 must say the finding and the report name only the folder path, never the content/],
  ['S2 no place outside the home tree', () => mutateCell('S2', SAFEGUARD, 'beside the run directory wherever that is', 'in the home tree'), /S2 must say what the post-run folder does when S3 found no place outside the home tree/],
  ['S2 proof says saved', () => mutateCell('S2', PROOF, '`saved`', '`kept`'), /S2 proof must state each changed file was `saved` before it was `restored`/],
  ['S5 keeps the post-run folder', () => mutateCell('S5', SAFEGUARD, 'is NOT part of this delete, and stays for the user to reconcile and delete', 'goes with the rest'), /S5 must keep the post-run folder: not part of the delete, left for the user to reconcile and delete/],
  ['lens: saves the post-run version into the sibling folder', () => mutate(LENS, 'SAVE its post-run version into', 'note its result in'), /lens-prompts\.md FIXED rule must SAVE the post-run version into the post-run folder before the restore/],
  ['lens: a private sibling of the run directory', () => mutate(LENS, 'a private sibling folder of your run directory', 'a folder'), /lens-prompts\.md FIXED rule must put the post-run folder in a private sibling of the run directory/],
  ['lens: never in the run directory or the project', () => mutate(LENS, 'never in the run directory or the project', 'anywhere'), /lens-prompts\.md FIXED rule must keep the post-run folder out of the run directory and the project/],
  ['lens: locked to your user', () => mutate(LENS, 'lock it to your user before writing into it', 'leave it open'), /lens-prompts\.md FIXED rule must lock the post-run folder to your user before writing into it/],
  ['lens: SHA-256 names and a manifest', () => mutate(LENS, 'name each copy by its SHA-256 beside one `manifest.txt`', 'name each copy as you like'), /lens-prompts\.md FIXED rule must name each post-run copy by its SHA-256 beside one manifest/],
  ['lens: may hold a secret, name only the folder path', () => mutate(LENS, 'it may hold a secret so name only the folder path', 'quote what it holds'), /lens-prompts\.md FIXED rule must say the post-run folder may hold a secret and the report names only its path/],
  ['lens: not removed with the clone', () => mutate(LENS, 'it is NOT removed with the clone', 'it goes with the clone'), /lens-prompts\.md FIXED rule must say the post-run folder is not removed with the clone/],
  ['SKILL.md ledger: the private post-run folder note', () => mutate(SKILLREL, 'may keep ONE private post-run folder under the lab root', 'writes nothing else'), /SKILL\.md On-disk ledger must note that run safety may keep one private post-run folder under the lab root/],
  ['SKILL.md ledger: not one of the 5 writes, not a work product', () => mutate(SKILLREL, 'not one of the 5 writes and not a work product', 'one more write'), /SKILL\.md On-disk ledger must say the post-run folder is not one of the 5 writes and not a work product/],
  ['S2 POSIX form of the user restriction', () => mutateCell('S2', SAFEGUARD, 'on POSIX create it with `mkdir -m 700`, or `mktemp -d`', 'on POSIX create it however you like'), /S2 must name the POSIX form of the user restriction: mkdir -m 700 or mktemp -d, before anything is written/],
  ['lens: POSIX form of the user restriction', () => mutate(LENS, 'on POSIX create it with `mkdir -m 700` or `mktemp -d`', 'on POSIX create it however you like'), /lens-prompts\.md FIXED rule must name the POSIX form of the user restriction: mkdir -m 700 or mktemp -d/],
  ['SKILL.md ledger heading points at the post-run folder', () => mutate(SKILLREL, 'everything else is chat, bar the post-run folder the last bullet names', 'everything else is chat'), /SKILL\.md On-disk ledger heading must point at the post-run folder its last bullet names/],
  ['SKILL.md ledger: a stop does not remove it', () => mutate(SKILLREL, 'the one thing a `stop` does not remove', 'removed by a `stop`'), /SKILL\.md On-disk ledger must say a stop does not remove the post-run folder/],
];
for (const [name, build, expect] of t161Anchors) {
  test(`T-16e-1 red mutant: ${name}`, () => {
    const f = checkRunSafety({ files: build() });
    assert.ok(f.some((m) => expect.test(m)), `${name}: ${f.join(' | ')}`);
  });
}

test('u2 (R2-LOW-2): the icacls page is a WRAPPED link in S3 (angle brackets), still one whole link token', () => {
  const s3 = parseSafeguardLedger(refText()).S3.safeguard;
  assert.ok(s3.includes('(<' + LEARN + '>,'), 'the bare URL is wrapped as <...>');
  assert.ok(cites(s3, LEARN), 'the wrapped link is still cited as a whole link token');
});

// 29e T-29e-2 (n8): the execute row's grant cell narrowed to Read. The row's first cell still reads "execute", so the old first-cell test kept main as a shell actor.
test('T-29e-2: a narrowed execute grant cell is a finding: main counts as a shell actor only when the grant cell names Bash or PowerShell', () => {
  const narrowed = mutateLoad('| `Bash`/`PowerShell` | denied → no domain', '| `Read` | denied → no domain');
  const f = checkRunSafety({ files: narrowed });
  assert.ok(f.some((m) => /the Grants table \(references\/rails\.md\) has no `execute` grant class for main/.test(m)), f.join('\n'));
  assert.deepEqual(checkRunSafety({ files: realFiles() }), []);
});
