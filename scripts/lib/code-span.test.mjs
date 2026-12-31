// code-span.test.mjs -- code-span.mjs (the CommonMark code-span scan shell-slots.mjs reads with) against the regex it replaced: the differential over every string
// of length 0 to 8, 2000 seeded strings, and the bound at CODE_SPAN_SCAN_MAX, inside and outside. The tests are the room's link-check.test.mjs as it stood before the port.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codeSpanParts, CODE_SPAN_SCAN_MAX } from './code-span.mjs';

// 63b6: the regex the one-pass scan replaced, kept here as the reference. Its split must equal codeSpanParts on every input below, and
// renderInline is a plain map over those parts, so equal parts give equal rendered output.
function oldCodeSpanParts(raw) {
  const BACKTICK = String.fromCharCode(96);
  const codeSpanRe = new RegExp(`(${BACKTICK}+)([\\s\\S]*?[^${BACKTICK}])\\1(?!${BACKTICK})`, 'g');
  const parts = [];
  let last = 0;
  let m;
  while ((m = codeSpanRe.exec(raw))) {
    parts.push({ code: false, t: raw.slice(last, m.index) });
    let body = m[2];
    if (/^ .* $/.test(body) && body.trim() !== '') body = body.slice(1, -1);
    parts.push({ code: true, t: body });
    last = m.index + m[0].length;
  }
  parts.push({ code: false, t: raw.slice(last) });
  return parts;
}
const BT = String.fromCharCode(96);
function* allStrings(alphabet, maxLen) {
  let level = [''];
  yield '';
  for (let n = 1; n <= maxLen; n += 1) {
    const next = [];
    for (const s of level) for (const ch of alphabet) next.push(s + ch);
    for (const s of next) yield s;
    level = next;
  }
}
// mulberry32: a seeded generator, so the random corpus is the same on every run.
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('codeSpanParts equals the old regex split on every string of length 0 to 8 over backtick, a and space (63b6 differential)', () => {
  let compared = 0;
  for (const s of allStrings([BT, 'a', ' '], 8)) {
    assert.deepEqual(codeSpanParts(s), oldCodeSpanParts(s), `input ${JSON.stringify(s)}`);
    compared += 1;
  }
  assert.equal(compared, 9841);
});

test('codeSpanParts equals the old regex split on 2000 seeded random strings up to length 40 over backtick, a, b, space and newline (63b6 differential)', () => {
  const rnd = seeded(63);
  const alpha = [BT, 'a', 'b', ' ', '\n'];
  let compared = 0;
  for (let i = 0; i < 2000; i += 1) {
    const n = Math.floor(rnd() * 41);
    let s = '';
    for (let j = 0; j < n; j += 1) s += alpha[Math.floor(rnd() * alpha.length)];
    assert.deepEqual(codeSpanParts(s), oldCodeSpanParts(s), `input ${JSON.stringify(s)}`);
    compared += 1;
  }
  assert.equal(compared, 2000);
});


// 63b6 F1 (b): the bound. At exactly CODE_SPAN_SCAN_MAX characters the span is still scanned and agrees with the old regex; one character over, the raw text
// gets no code spans, so the backticks stay literal. (The old file asserted these through renderInline, which this module does not hold; the parts are asserted.)
test('codeSpanParts keeps a code span at exactly CODE_SPAN_SCAN_MAX characters and agrees with the old regex (63b6 F1 bound, inside)', () => {
  const BT = String.fromCharCode(96);
  const s = BT + 'a' + BT + 'b'.repeat(CODE_SPAN_SCAN_MAX - 3);
  assert.equal(s.length, CODE_SPAN_SCAN_MAX);
  assert.deepEqual(codeSpanParts(s), oldCodeSpanParts(s));
  assert.ok(codeSpanParts(s).some((p) => p.code && p.t === 'a'), 'the span is a code part');
});

test('codeSpanParts gives no code spans one character over CODE_SPAN_SCAN_MAX (63b6 F1 bound, outside)', () => {
  const BT = String.fromCharCode(96);
  const s = BT + 'a' + BT + 'b'.repeat(CODE_SPAN_SCAN_MAX - 2);
  assert.equal(s.length, CODE_SPAN_SCAN_MAX + 1);
  assert.deepEqual(codeSpanParts(s), [{ code: false, t: s }]);
});
