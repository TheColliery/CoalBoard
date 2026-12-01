// 35a (CW-128): the shipped plugin's Antigravity hook file names no bare interpreter. The house updater imported CoalBoard into Antigravity
// and wrote a hooks file whose only entry was `"command": "node"` with no script: Antigravity started a bare node, read the hook payload as a
// program, and failed. Two shapes of hook file are checked here: the Claude Code exec form (hooks/hooks.json, `command` plus `args`, the script
// under ${CLAUDE_PLUGIN_ROOT}) and the Antigravity string form (plugin/hooks.json, `command` naming its script after the interpreter, keyed by the
// plugin name). The event names below are Antigravity's own set as a sibling's shipped file uses them (CoalMine's plugin hooks.json), read from
// that file, not measured here. The room's Antigravity file carries no entry today (the conductor answers neither Antigravity event), so the
// hermetic spawn of each entry has nothing to start: with zero entries this file spawns no child process, and the fixtures below prove the checker
// rejects the dead shapes and accepts a good one, so the empty file is judged by the same checker and not by trust.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { removeTree } from './test-teardown.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PLUGIN = path.join(REPO, 'plugin');
const PLACEHOLDER = '${CLAUDE_PLUGIN_ROOT}/';
const AG_EVENTS = new Set(['PreInvocation', 'PostToolUse', 'Stop', 'PreToolUse', 'PostInvocation']);
const INTERPRETERS = new Set(['node']);

// The script a hook names, relative to the plugin root, or null when it names none. Exec form: command node + args[0]. Antigravity form: the
// second token of the command string, after the interpreter.
function scriptRel(h) {
  if (Array.isArray(h.args)) {
    if (h.command !== 'node' || h.args.length === 0) return null;
    return String(h.args[0]).replace(PLACEHOLDER, '');
  }
  const [interp, script] = String(h.command ?? '').trim().split(/\s+/);
  if (!INTERPRETERS.has(interp) || !script) return null;
  return script;
}

// Empty when the script is a file inside the plugin root; otherwise the reason it is not.
function scriptProblem(rel, root) {
  if (rel === null) return 'names no script (a bare interpreter)';
  if (path.isAbsolute(rel) || rel.includes('..') || rel.includes('\\')) return `script "${rel}" must be a relative path inside the plugin, with no .. and no backslash`;
  const abs = path.join(root, rel);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return `script "${rel}" is not a file in the plugin`;
  return null;
}

// Every problem in one hook file. shape is 'claude' (hooks.{event}[].hooks[]) or 'antigravity' ({plugin}.{event}[], direct or matcher-nested).
function hookProblems(file, root, shape) {
  const out = [];
  const check = (event, h) => {
    if (h.type !== 'command') out.push(`${event}: type must be "command"`);
    const p = scriptProblem(scriptRel(h), root);
    if (p) out.push(`${event}: ${p}`);
  };
  if (shape === 'claude') {
    for (const [event, groups] of Object.entries(file.hooks ?? {})) {
      for (const g of groups) for (const h of g.hooks ?? []) check(event, h);
    }
    return out;
  }
  const events = file.coalboard ?? {};
  for (const [event, groups] of Object.entries(events)) {
    if (!AG_EVENTS.has(event)) out.push(`${event}: not an Antigravity event`);
    for (const g of groups) {
      if (Array.isArray(g.hooks)) for (const h of g.hooks) check(event, h);
      else check(event, g);
    }
  }
  return out;
}

const read = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

test('plugin/plugin.json exists at the plugin root and names the plugin coalboard (the native Antigravity route reads it there)', () => {
  const manifest = read(path.join(PLUGIN, 'plugin.json'));
  assert.equal(manifest.name, 'coalboard');
});

test('plugin/hooks.json exists, is keyed by exactly the plugin name, uses only Antigravity events, and names a script for every entry', () => {
  const file = read(path.join(PLUGIN, 'hooks.json'));
  assert.deepEqual(Object.keys(file), ['coalboard'], 'exactly one key, the plugin name');
  assert.equal(typeof file.coalboard, 'object');
  assert.deepEqual(hookProblems(file, PLUGIN, 'antigravity'), []);
});

test('the Claude Code hook file (hooks/hooks.json, exec form) passes the same checker, in source and in the dist', () => {
  assert.deepEqual(hookProblems(read(path.join(REPO, 'hooks', 'hooks.json')), REPO, 'claude'), []);
  assert.deepEqual(hookProblems(read(path.join(PLUGIN, 'hooks', 'hooks.json')), PLUGIN, 'claude'), []);
});

test('the checker rejects the dead shapes and accepts a good one (both shapes proven both ways)', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-ag-hooks-'));
  t.after(() => removeTree(root));
  fs.mkdirSync(path.join(root, 'hooks'));
  fs.writeFileSync(path.join(root, 'hooks', 'ok.js'), '// a real script\n');

  // The parked dead file, verbatim from scratchpad/dispatch/ag-settings-2026-12-01/parked-hooks/coalboard.hooks.json.
  const parked = JSON.parse(`{
  "coalboard": {
    "SessionStart": [
      {
        "type": "command",
        "command": "node",
        "timeout": 60
      }
    ]
  }
}`);
  assert.ok(hookProblems(parked, root, 'antigravity').length > 0, 'the parked dead file is rejected');

  const bareKnownEvent = { coalboard: { PreInvocation: [{ type: 'command', command: 'node', timeout: 10 }] } };
  assert.deepEqual(hookProblems(bareKnownEvent, root, 'antigravity'), ['PreInvocation: names no script (a bare interpreter)'], 'a bare node on a valid event is still rejected');

  const bareClaude = { hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'node' }] }] } };
  assert.ok(hookProblems(bareClaude, root, 'claude').length > 0, 'exec form with no args is rejected');
  const emptyArgs = { hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'node', args: [] }] }] } };
  assert.ok(hookProblems(emptyArgs, root, 'claude').length > 0, 'exec form with an empty args list is rejected');

  const escaping = { coalboard: { Stop: [{ type: 'command', command: 'node ../outside.js' }] } };
  assert.ok(hookProblems(escaping, root, 'antigravity').length > 0, 'a script that climbs out of the plugin is rejected');

  const good = { coalboard: { PreInvocation: [{ type: 'command', command: 'node hooks/ok.js PreInvocation', timeout: 10 }] } };
  assert.deepEqual(hookProblems(good, root, 'antigravity'), [], 'a named script inside the plugin is accepted');
  const goodClaude = { hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/hooks/ok.js'] }] }] } };
  assert.deepEqual(hookProblems(goodClaude, root, 'claude'), [], 'the exec form with its script under the plugin root is accepted');
});
