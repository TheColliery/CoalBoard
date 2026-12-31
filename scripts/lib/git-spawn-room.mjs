// The room's half of the canon git-spawn census (09a). scripts/lib/git-env-census.mjs (+ .vectors.mjs, .test.mjs) is the CANON, adopted by blob id from
// .github templates/overlay-coal-skill/ and never edited here. This room adds what the canon cannot know: WHICH files it reads (scripts/**/*.mjs through the
// canon walk, plus hooks/*.js) and the PINS.
//
// A pin is { rel, blob, why }: the census skips that file only while its git blob id equals `blob`, so the first edited byte re-arms the census on it, and
// git-spawn-room.test.mjs fails a pin that matches no bytes. The pinned files are byte-equal copies of the org's canon (the secret gate and the link checker),
// so the room cannot route their git spawns through gitEnv() without breaking that parity; the real fix belongs to the canon (the .github deputy).
import fs from 'node:fs';
import path from 'node:path';
import { collectScriptsMjs, scanGitSpawns } from './git-env-census.mjs';

export const PINS = [
  {
    rel: 'scripts/secret-gate.mjs',
    blob: 'b91dc4bcfcaba12c9822b3bbe0e6aaf6d9ba24fb',
    why: 'canon published-code secret gate, byte-equal (blob b91dc4bc at canon 84b6f39): its gitEnv() filters process.env with a GIT_* denylist that keeps GIT_INDEX_FILE and GIT_CEILING_DIRECTORIES for its real-repo reads on purpose, and the census flags its git spawn at secret-gate.mjs:108 as "env: holds process.env without gitEnv()" from the literal name alone, so the name cannot vouch for it (F42).',
  },
  {
    rel: 'scripts/lib/link-check.mjs',
    blob: 'a60133da77e88f755570459f714111c14f222bf7',
    why: 'canon published-code link checker, byte-equal (blob a60133da at canon 84b6f39): its git spawn at link-check.mjs:230 builds an env from process.env with every GIT_* name removed and LC_ALL and LANGUAGE set to C, which the census reads as ambient environment from the literal alone (the census flags it with no pin; F42 applies).',
  },
];

// scripts/**/*.mjs by the canon's own walk, plus hooks/*.js (the conductor is a CJS file that could spawn git).
export function roomSources(repo) {
  const files = collectScriptsMjs(repo);
  const hooksDir = path.join(repo, 'hooks');
  if (fs.existsSync(hooksDir)) {
    for (const n of fs.readdirSync(hooksDir).filter((x) => x.endsWith('.js')).sort()) {
      files.push({ rel: `hooks/${n}`, text: fs.readFileSync(path.join(hooksDir, n), 'utf8') });
    }
  }
  return files.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
}

export function roomCensus(repo) {
  return scanGitSpawns(roomSources(repo), PINS);
}
