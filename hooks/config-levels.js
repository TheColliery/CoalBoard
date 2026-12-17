// The one answer to "which folders may hold this project's config" (CJS, builtins and ./project-root.js only).
// The conductor hook and scripts/configure.mjs both ask it, so a value this tool writes lands where the hook reads.
// It never writes and never throws for a path it cannot read.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { physical, isInside, findMarkedRoot } = require('./project-root.js');

const MAX_LEVELS = 40;

// Every folder name in a notice is one line: a line break or a separator in a name cannot split the line.
const oneLine = (s) => String(s).replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, '?');

// Unlike isInside, this also answers for a project folder that is the top folder of a disk.
function isBelow(dir, root) {
  const rel = path.relative(root, dir);
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}

// levels: the folders whose config may be read, nearest first. top: the outermost one outside home, else null.
// Inside home: today's walk, from the start folder up to (not including) home. Outside home: from the start folder
// up to and including the project root (the nearest folder above it that is marked by a .git the runner owns, or the
// start folder when none is). Nothing above that root is ever read.
function configLevels(cwd, home, projectDir) {
  const here = physical(cwd);
  const homeAbs = physical(home);
  const outside = !isInside(here, homeAbs);
  let top = null;
  if (outside) {
    const named = typeof projectDir === 'string' && projectDir !== '' ? physical(projectDir) : null;
    const start = named !== null && isBelow(here, named) && !isInside(named, homeAbs) ? named : here;
    top = findMarkedRoot(start, home, () => false) ?? start;
  }
  const levels = [];
  for (let dir = here; levels.length < MAX_LEVELS && dir !== homeAbs; dir = path.dirname(dir)) {
    levels.push(dir);
    if (dir === top || path.dirname(dir) === dir) break;
  }
  return { levels, top, outside };
}

// The notice for a config that exists above the project root and is not read. null when nothing is skipped.
// hasConfig(dir) says whether a folder holds a config file; canonicalRel is the path a config belongs at.
function notReadLine(cwd, home, projectDir, hasConfig, canonicalRel) {
  const here = physical(cwd);
  const homeAbs = physical(home);
  if (isInside(here, homeAbs)) return null;
  const { levels, top } = configLevels(cwd, home, projectDir);
  if (levels.some((d) => hasConfig(d))) return null;
  const old = findMarkedRoot(here, home, hasConfig, true);
  if (old === null || old === homeAbs) return null;
  const homeWord = path.dirname(homeAbs) === homeAbs
    ? 'is not counted as inside your home folder, which is the top folder of the disk'
    : 'is outside your home folder';
  const topName = oneLine(top);
  if (fs.existsSync(path.join(old, '.git'))) {
    return `NOT READ: ${oneLine(old)} has a .git but could not be confirmed as yours, so no config is read from it; the project folder is now ${topName}. If ${oneLine(old)} is your project, start the session in it.`;
  }
  return `NOT READ: ${oneLine(old)} ${homeWord}, so a config file there is read only by a session that starts in it; the project folder is now ${topName}. If ${oneLine(old)} is your project, start the session in it. Otherwise put the config at ${oneLine(path.join(top, canonicalRel))}.`;
}

module.exports = { configLevels, notReadLine, oneLine, isBelow, MAX_LEVELS };
