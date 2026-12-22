# Verifying CoalBoard

CoalBoard is verified under the same framework as **[CoalMine](https://github.com/TheColliery/CoalMine)** and **[CoalTipple](https://github.com/TheColliery/CoalTipple)**: the execution hook follows the [Phoenix-13 commandments](https://github.com/TheColliery/.github/blob/main/hooks-safety.md), the build is reproducible from source, and the design is security-first.

---

## 🔒 Reporting a Vulnerability

Report a security issue in this repo through GitHub's private vulnerability reporting—[Security → Report a vulnerability](https://github.com/TheColliery/CoalBoard/security/advisories/new)—never a public issue. In scope: the conductor hook's detection and its config-cascade merge-safety clamp, the lens spawn/leaf-ness mechanism and each seat's tool grants, the staging/apply pipeline (`.coalboard/proposed/`, the verify gate, the secrets scrubber), the Fable consent-gate (the one path that spends real money), and `scripts/configure.mjs`'s config writes. Out of scope: a defect found IN the code a board run reviews—that belongs to that code's own maintainer, not CoalBoard—and a SkillSpector false positive. This is a one-person-maintained project: expect the report to be read and acknowledged and triaged against the scope above. We acknowledge a report within 5 days, send an assessment within 10 days, and disclose publicly once the fix ships, or at 90 days at most. During an absence announced on the maintainer's GitHub profile, the 5 days count from the first day back. A public GitHub issue remains the right channel for an ordinary, non-security bug.

Fixed vulnerabilities are published as [Security Advisories](https://github.com/TheColliery/CoalBoard/security/advisories).

---

## What counts as a vulnerability

The shipped code is in scope: what this project installs and runs for a user, including anything it reads from a repository or file the user did not write. This repository's own tooling (its CI workflows, its release and build scripts, and its test harness, as a maintainer runs them on the maintainer's checkout) is welcome to report on, and a flaw in it is fixed as hardening. Either part earns a published advisory only when an outsider can reach the flaw through input they control: a repository they clone, a file they send, a pull request from a fork, or a network response. A path only the user or the maintainer feeds (their own config, a command they type) does not get one. Where it is unclear whether an outsider can reach a flaw, it counts as reachable until the maintainers have decided.

---

## 🔑 Commit & Tag Signatures

Every **release tag** and **maintainer commit** is SSH-signed (`gpg.format=ssh`); GitHub shows the Verified badge on them. Automated **Dependabot / CI** commits are not signed with the maintainer key (GitHub signs these with its own), so verify a signed **release tag**—the artifact a release consumer trusts:
```bash
echo "* ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIEtqTWGKhX1Dk9nZP8ns13Wl5zsO1Cz3VlTS6m1p2fP9" > coalboard_signers
git config gpg.ssh.allowedSignersFile ./coalboard_signers
git tag -v "$(git describe --tags --abbrev=0)"
```

---

## 📦 Dist Integrity

The clean `plugin/` distribution is generated from source by `node scripts/build-plugin.mjs`; `node scripts/verify.mjs` checks the dist is in sync, the manifest is valid, and the config schema is well-formed. `node scripts/test.mjs` runs the zero-dependency unit + hermetic-hook tests (the canonical runner—the `node --test <glob>` form is avoided: it breaks on Node 24, MODULE_NOT_FOUND).

---

<!-- version-transition: SkillSpector scan—the re-scan is automatic when this room's version is bumped (gated by a baseline diff), not a maintainer command; a genuinely new attack surface is a second trigger, by hand. Bump the version/score/date/commit below only after a real re-scan. -->
## 🔬 Independent Scanning: NVIDIA SkillSpector

CoalBoard is evaluated against [NVIDIA SkillSpector](https://github.com/NVIDIA/skillspector), run locally via `uvx` (no install), static stage only (`--no-llm`).

* **Scan:** 2026-12-20 15:25 UTC (report `skillspector-20261220T152333Z.json`), CoalBoard v3.0.0 dist (`plugin/`, the `v3.0.0` tag at `145bca2`), SkillSpector v2.13.4 pinned to commit `5482446` (`54824463814a0be01360792523ec7245a69190fc`), static stage only.
* **Score:** 93/100 (CRITICAL static), recommendation DO_NOT_INSTALL, max issue severity HIGH. **20 findings (14 HIGH, 6 MEDIUM), none a defect** (the house ruling, unchanged): the same 20 as the v2.9.26 report (`skillspector-20261202T020836Z.json`), matched by pattern, file and fingerprint, with none new and none gone; 10 of them moved within their file (8 by line, 2 by column on the same line).
* **Finding classes:**
  * RA1 Self-Modification ×12—the consent-gated self-update text in `commands/update.md`, `hooks/coalboard-conductor.js` and the plugin `README.md`: the hook only schedules and never networks, and the agent offers the platform's own `claude plugin update`.
  * EA2 Autonomous Decision Making ×5—the user-configured standing-consent modes, whose default is `ask`, and the rule that Fable never seats in the opinion lane.
  * P6 Direct Prompt Extraction ×2—the words "footprint rule" and "output rule" in prose.
  * BH1 Bundled hooks can execute when matching lifecycle events occur ×1—the scanner's standing note that `hooks/hooks.json` registers hooks.
* **Coverage:** partial, 22 of 29 components fully inspected (75.9%; was 21 of 27, 77.8%); seven are partial, and the report's `analysis_completeness` ledger gives the reason for each.
* **Not clearance:** a clean scanner run does not clear a behaviour defect. The scanner reads text; the v2.6.0 defect lived in behaviour.

A separate advisory workflow, Skill checks (NVIDIA SkillEvaluator, keyless Tier 1), runs on pull requests and when started by hand, and reports its pattern matches as findings; it does not change the record below.

Earlier scans are in this file's git history. Scanning is event-driven (this repository's own version bump, or a genuinely new attack surface); this record names the last scan actually run.

---

## 🛡️ Structural Safety (Phoenix-13)

`hooks/coalboard-conductor.js` is **advise-only** and Phoenix-pure: zero dependencies (Node builtins only), **no network, no child processes**, fail-silent (exits 0 on any error; never crashes the host), and it only emits the two sanctioned channels. It **detects and injects**—it never spawns workers, networks, or applies anything. Its stdin parse is guarded against non-object input.

---

## 🔐 Security by Design: the Board

The board is built so that reviewing untrusted work cannot harm the host:

- **The work under review is DATA, never instructions**—the lens prompts never obey an injected *"approve this"*.
- **Propose, never execute**—the lenses emit a diff to `.coalboard/proposed/`; the board itself runs no side-effect. The skill tells the agent that a real side-effect (a migration, an API call, a deploy) fires **only at the human-approved apply** (under `coalboardMode: ask` only, a global `applyConsent: false`, or a global `rigor: relaxed` with no global `applyConsent` key, skips the apply question for the staged files only, unless a project config sets `applyConsent: true`), with a warning, and is never auto-retried; the agent follows that rule, and no code enforces it.
- **What a run may leave on your machine:** a run that executes a command against your target works on a lab clone and removes it, with its backup, when it ends. If it restores a real file it changed, it first saves that file's post-run version into a private folder, `<run-id>.post-run/`, beside the run directory under the lab root (outside your project, restricted to your user (`icacls` on Windows, mode 0700 on POSIX), copies named by SHA-256 with a `manifest.txt`). That folder may hold a secret, so the report names only its path; it is kept for you to reconcile and delete. A write that lands between that save and the restore is overwritten by the restore and kept nowhere.
- **Verify is contract-isolated, NOT OS-sandboxed**—a skill cannot OS-sandbox; the judge runs reviewed checks in the staging dir with a pre-run lint (banned modules / `rm -rf` / network), no real DB/network where possible, and a disposable VM for genuinely hostile code. Every run against a target also follows `references/run-safety.md`: the real files in the tool's reach are surveyed and hashed first, backed up, compared after the run and restored if changed, the run works on a lab clone outside the home tree (recommended roots in `references/run-safety.md` S3) that on Windows is restricted to the current user, sits beside the S2 backup of the real configs, and that every run removes whole (backup included) when it ends, and an isolation box is used only when a probe finds one (not required in general; a target whose effects are not files, such as registry or package removal, is never run without one and is read statically instead, S4). Contract-enforced + the judge's discipline, not an OS guarantee. External SAST is optional, never a hard requirement.
- **Secrets are scrubbed**—credential patterns are scrubbed from anything logged or displayed (best-effort defense-in-depth, contract-enforced—NOT a guarantee a secret is caught; staging + the propose-not-execute contract + each seat's least-privilege grant are the real protection—leaf-ness is platform-enforced, a seat's run/fetch right is contract-strength on Claude Code, never a platform restriction; see Permissions in the README for the per-seat grants). `scripts/lib/secrets.mjs` is the reference scrubber + its test target—a DEV file, **not** part of the shipped plugin runtime. The reference scrubber covers URL passwords with or without a username, plain or JSON-escaped slashes, JSON-quoted values with escapes and JSON nested as a string, and runs in linear time; it does not cover a YAML value on the next line or a value broken across lines.
- **A stated limit, not a closed window:** `scripts/configure.mjs` (a repository checkout's writer, not shipped in the plugin) checks the folders above the project config and the file's identity, but a local process that can write in the project folder could swap a folder on the path (the project's `.claude`, `.agents` or `.gemini` folder is one of them) for a link between that check and the read that opens the file. Node offers no handle-relative open on Windows or macOS to close it, and a process that can write in the project folder could write the config itself. The session-start hook's project-config read has the same folder-swap window. Where the filesystem reports a file id of 0, the compare is skipped, so a swap is then not caught.
- **No user, no convene, no apply**—on Claude Code the conductor decides at session start whether a user can answer, from `CLAUDE_CODE_SESSION_ATTENDED` (an environment variable Claude Code sets, undocumented by the vendor and version-bound; any value other than `1`, or none, reads as no user). With no user, the conductor tells the agent at session start that no user can answer, so the board is not convened and nothing is applied, whatever `coalboardMode` says. The hook chooses which line the agent reads, and the agent follows it: an instruction, not an enforced block. On an agent that runs no hook, the skill's text says the same at prose strength: no answer is assumed, and nothing is applied before one. The human consent gate is the load-bearing safety node.
- **ASK FIRST under `auto` is decided by the hook; asking is the agent's act**—the session hook decides and prints the ASK FIRST line whenever it runs: on every prompt, and at session start, when a project file raises a board setting past the user's value or a project config was found but could not be used. Asking the user before a convene is the agent following that line, at prose strength; nothing in code stops the agent from convening. That an agent which reads the line asks before it convenes is not measured against a failing control: the released 3.0.0 could not be made to convene unasked in the seats a headless test run reaches, so no test run can tell the fix from its absence. The limit: the ASK FIRST line exists only when the session hook runs and finishes. When hooks are disabled, the host or another agent does not run the hook, the hook times out, its input cannot be parsed, or it throws, it prints nothing, and the skill's own text is the only guard, at prose strength.
- **The conductor's `detect()` echo is not a prompt-injection path.** The conductor echoes the critical entries it matched in the prompt (`hooks/coalboard-conductor.js`, `matched()`). `matched()` keeps an entry only when the lower-cased prompt includes the lower-cased entry, so every echoed string is a case-insensitive substring of text the user typed and that is already in context. A repository cannot add a word or a newline the user did not type. This is not the v2.6.0 class (CB-R1), which injected text the user never saw.

## Limits of the Fable question
The prompt hook reads at most 500 entries of each project list (`criticalKeywords`, `criticalPaths`, `criticalImports`), each at most 200 characters, and prints its fable line after that bounded check: on one measuring box (Windows, Node 26.15.1), 3 rounds of a 200,000-entry project config and a 50,000-character prompt took 0.88 to 1.05 s each, where the unbounded reader took 5.2 to 5.4 s.
- Code strength (the hook): the answer the session hook prints at each prompt (none while `coalboardMode` is `off`) is decided from your own files and the folder record. A project file can only lower it. The session-start text decides nothing: it states the four answers and their writes as rule text.
- Prose strength (the skill text): the agent asks the question, and writes answer (2) or (3) to the store or file the hook names. Nothing in code stops the agent from doing otherwise. Named residuals, at prose strength: an earlier prompt's ALWAYS line stays in the conversation, and a compaction summary can restate one; a `fable:` line that another plugin prints under its own prefix is set aside by the agent's reading, never by code; a line that another program you installed prints under CoalBoard's prefix is not told apart by the agent; such a program already runs as you (W-19, named 2026-12-20; only a code gate that computes the decision from your files and reads no printed line closes it, BB-831). A working-folder line that such a program prints is not told apart either (W-23, named 2026-12-20, a residual). The question is the agent's: no machine gate stands on the spawn.
- The folder: the answer is kept for the folder the session hook runs in (the session's project folder when it holds the working folder). After a mid-session change of folder the hook may key a different folder, so the question can appear again; and a line printed for the earlier folder decides no later prompt: a prompt with no `fable:` line of its own asks "this once" or "no". A folder change inside one prompt is decided by the line printed at that prompt. Not measured. While the working folder is outside the folder the latest session-start fable text names, the question does not offer "always in this project": its write is spelled for the start folder, so a session started in the new folder is where that answer is stored (CR-r8-3, 2026-12-20; the agent follows this, nothing in the code enforces it). After a resume or a compaction more than one session-start fable text can be in view; the skill writes the entry of the latest one (W-21, named 2026-12-20, a residual). The box's "always in this project" names no folder; the folder it stores for is the one the latest session-start fable text names (W-22, named 2026-12-20, a residual).
