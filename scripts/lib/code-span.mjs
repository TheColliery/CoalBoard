// code-span.mjs -- the CommonMark code-span scan that shell-slots.mjs reads its command spans with.
// A copy of the scan the room's old link-check.mjs held, moved here when the link checker became the canon's (.github 84b6f39),
// which exports no such function. Zero-dep and pure: a string in, the parts out, nothing read or written.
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
