// CoalBoard secret-scrubber — redact credential patterns before ANY log / consent
// display / post-mortem (COALBOARD_BLUEPRINT.md Part A §8, "Security & threat model" --
// the debate history + diff may carry secrets; that file is GITIGNORED and repo-local,
// unreachable from a clone or CI -- cited for the human maintainer, not a ship claim).
// Phoenix-pure, deterministic. Conservative: over-redact rather than leak.
// NOT a vault — a defense-in-depth filter on outbound text; it never guarantees a
// secret is caught, so the staging sandbox + read-only workers remain the real boundary.
// Named limits, not promises (63b7, deferred): a YAML block value written on the line after its key is not redacted (T-63b7-1); a value
// broken across lines is not redacted (T-63b7-2).

const PATTERNS = [
  // PEM private keys (whole block)
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/gi, '[REDACTED:private-key]'],
  // JWTs (three base64url segments; '=' allowed so base64-PADDED segments still match)
  [/\beyJ[A-Za-z0-9_=-]{8,}\.[A-Za-z0-9_=-]{8,}\.[A-Za-z0-9_=-]{8,}/g, '[REDACTED:jwt]'],
  // Authorization-header form: a scheme followed by a SPACE then the credential
  // (the `key=value` pattern below only catches `:`/`=` separators).
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{12,}/gi, '$1 [REDACTED]'],
  // Provider-prefixed API keys: sk-/pk-/rk-… , ghp_/gho_… , xoxb-…
  [/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}\b/g, '[REDACTED:api-key]'],
  [/\bgh[opsur]_[A-Za-z0-9]{20,}\b/g, '[REDACTED:gh-token]'],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, '[REDACTED:slack-token]'],
  // AWS access key id — {16,} so an over-length run (21+ chars) is also fully redacted
  [/\bAKIA[0-9A-Z]{16,}\b/g, '[REDACTED:aws-key]'],
  // Stripe / underscore-prefixed keys (the `sk-` pattern above only catches the hyphen form)
  [/\b(?:sk|pk|rk)_(?:live|test)_[0-9A-Za-z]{10,}\b/g, '[REDACTED:stripe-key]'],
  // Google API key (open-ended {35,} so an over-length run is fully redacted, never leaving a leaked tail)
  [/\bAIza[0-9A-Za-z_-]{35,}/g, '[REDACTED:google-key]'],
  // GitHub fine-grained PAT
  [/\bgithub_pat_[0-9A-Za-z_]{40,}\b/g, '[REDACTED:gh-pat]'],
  // HuggingFace, Replicate, Google OAuth client-secret prefixes
  [/\bhf_[A-Za-z0-9]{20,}\b/g, '[REDACTED:hf-token]'],
  [/\br8_[A-Za-z0-9]{20,}\b/g, '[REDACTED:replicate-token]'],
  [/\bGOCSPX-[A-Za-z0-9_-]{20,}/g, '[REDACTED:google-oauth-secret]'],
  // npm / GitLab / SendGrid / Square tokens; Azure storage AccountKey. Use {N,} (open-ended, like
  // EVERY pattern above) — an exact {N} + trailing \b fails the boundary on an over-length run and
  // would leak the WHOLE token; {N,} redacts it. AccountKey CAPTURES the key so its original casing
  // is preserved (a hardcoded replacement re-cased a lowercase `accountkey=`).
  [/\bnpm_[A-Za-z0-9]{36,}\b/g, '[REDACTED:npm-token]'],
  [/\bglpat-[A-Za-z0-9_-]{20,}\b/g, '[REDACTED:gitlab-token]'],
  [/\bSG\.[A-Za-z0-9_-]{22,}\.[A-Za-z0-9_-]{43,}\b/g, '[REDACTED:sendgrid-key]'],
  [/\bsq0atp-[A-Za-z0-9_-]{22,}\b/g, '[REDACTED:square-token]'],
  [/\b(AccountKey=)[^;\s]+/gi, '$1[REDACTED]'],
  // A credential in a URL userinfo: the password, read by redactUrlUserinfo (a linear scan, below). A regex here was quadratic on a
  // run of `://u:` with no whitespace and no '@' (63b7 claim S7) and missed an empty username and JSON-escaped slashes (S1, S4).
  [redactUrlUserinfo, null],
  // key=value / key: value for a sensitive name — keep the name, drop the value. Fixes
  // over a naive \bsecret\b: (1) a lookbehind + an underscore/hyphen-delimited prefix/suffix
  // so a keyword EMBEDDED in a compound name matches (AWS_SECRET_ACCESS_KEY=, DB_PASSWORD=);
  // (2) the separator tolerates a JSON closing-quote on the key (`"password": "v"`) — a quote
  // between the name and the `:`/`=` used to defeat the whole match (JSON is the dominant
  // diff/config format); (3) the value branch takes a QUOTED multi-word value ("my secret pw")
  // OR an unquoted value to END-OF-LINE, so a multi-word passphrase (PASSWORD=correct horse …)
  // is fully redacted, not leaked after word 1. The {0,8} reps + the [^\n] class stay linear
  // (no catastrophic backtracking). The value branch carries an OPTIONAL auth-scheme prefix
  // (Bearer/Basic/…) so the WHOLE credential is redacted, not just the scheme word.
  // The UNQUOTED branch is `[^\n]+`, not `[^\n"']+`: the old exclusion stopped at the first
  // quote, so scrub("PASSWORD=abc'def") left the suffix ('def) unredacted -- an embedded quote
  // is common in a real password, not an edge case. CodeRabbit PR 19 comment 4045387938.
  // 63b7 S2/S3: a quoted value takes the JSON string grammar (an escaped quote inside is part of the value), with its single-quote twin;
  // the key's closing quote may itself be escaped (JSON nested as a string), so the separator and the value's quotes accept `\"` as well.
  [/(?<![A-Za-z0-9])((?:[A-Za-z][A-Za-z0-9]*[_-]){0,8}(?:authorization|bearer|client[_-]?secret|api[_-]?secret|api[_-]?key|access[_-]?key|access[_-]?token|refresh[_-]?token|oauth[_-]?token|id[_-]?token|token|secret|password|passwd|pwd|credentials?)(?:[_-][A-Za-z0-9]+){0,8})([^\S\n]*(?:\\?["'])?[^\S\n]*[:=][^\S\n]*)(?:(?:bearer|basic|digest|token)[^\S\n]+)?(?:\\?"(?:[^"\\\n]|\\.)*\\?"|\\?'(?:[^'\\\n]|\\.)*\\?'|[^\n]+)/gi, '$1$2[REDACTED]'],
];

// 63b7 S1, S4, S6, S7: the URL userinfo promise as ONE linear scan. Each `://` (or its JSON-escaped form, with a backslash before each slash) opens one maximal non-whitespace run,
// and each run is read once. Inside it the userinfo ':' is the first ':' (its user part holds no '/' and no '@'; an empty user is fine), and the
// password ends at the LAST '@' in the run (lastIndexOf), so a password holding '@' or '/' is redacted whole. A run with no '@' after the ':' has
// its rest redacted: that fails toward redaction on a value broken across the line (the part of S6 this row covers).
function redactUrlUserinfo(text) {
  const s = String(text);
  let out = '';
  let pos = 0;
  let i = 0;
  let runEnd = 0; // the end of the run the current opener sits in; recomputed only past it, so each run is read once
  let at = -1; // the last '@' in that run, or -1
  while (i < s.length) {
    let open = 0;
    if (s.startsWith('://', i)) open = 3;
    else if (s.startsWith(':\\/\\/', i)) open = 5;
    if (!open) { i += 1; continue; }
    const start = i + open;
    if (i >= runEnd) {
      runEnd = start;
      while (runEnd < s.length && !/\s/.test(s[runEnd])) runEnd += 1;
      at = -1;
      for (let k = runEnd - 1; k >= start; k -= 1) if (s[k] === '@') { at = k; break; }
    }
    const colon = s.indexOf(':', start);
    // 63b7 R3: a skip goes on from the next opener in the same run (i = start), not past the run.
    // 63b7 R4: a port after the colon, or an IPv6 host, with no '@' after it is not a secret; it is not redacted.
    const noAt = at < colon;
    const port = noAt && /^\d{1,5}(?:[/?#]|$)/.test(s.slice(colon + 1, runEnd));
    const ipv6 = noAt && s[start] === '[';
    if (colon < 0 || colon >= runEnd || /[/@]/.test(s.slice(start, colon)) || port || ipv6) { i = start; continue; }
    const cut = at > colon ? at : runEnd;
    out += s.slice(pos, colon + 1) + '[REDACTED]';
    pos = cut;
    i = runEnd;
  }
  return out + s.slice(pos);
}

// Redact credential-shaped substrings in `text`. Returns a scrubbed copy.
export function scrub(text) {
  let s = String(text == null ? '' : text);
  for (const [re, rep] of PATTERNS) s = typeof re === 'function' ? re(s) : s.replace(re, rep);
  return s;
}

// True if scrubbing would change the text (i.e. a secret-shaped token was present) —
// useful to flag "output carried a credential pattern" without echoing it.
export function hasSecret(text) {
  return scrub(text) !== String(text == null ? '' : text);
}
