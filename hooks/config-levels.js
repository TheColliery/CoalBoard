// The one answer to "which folders may hold this project's config" (CJS, builtins and ./project-root.js only).
// The conductor hook and scripts/configure.mjs both ask it, so a value this tool writes lands where the hook reads.
// It never writes and never throws for a path it cannot read.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { physical, isInside, findMarkedRoot, ownedByRunner } = require('./project-root.js');
// A home that is not an absolute path is no home: the walk then stops at the top folder of the disk (user-home.js).
const { userHome, walkHome } = require('./user-home.js');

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
// up to and including the project root: the opened folder (CLAUDE_PROJECT_DIR when it holds the working folder, else the working folder) when a .git sits in it, else the nearest folder above it that a .git the runner owns marks, else the opened folder; and never above that folder.
// Nothing above that root is ever read.
function configLevels(cwd, home, projectDir) {
  const stop = walkHome(home, cwd);
  const here = physical(cwd);
  const homeAbs = physical(stop);
  const outside = !isInside(here, homeAbs);
  let top = null;
  if (outside) {
    const named = typeof projectDir === 'string' && projectDir !== '' ? physical(projectDir) : null;
    const start = named !== null && isBelow(here, named) && !isInside(named, homeAbs) ? named : here;
    top = findMarkedRoot(start, stop, () => false) ?? start;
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
  const stop = walkHome(home, cwd);
  const here = physical(cwd);
  const homeAbs = physical(stop);
  if (isInside(here, homeAbs)) return null;
  const { levels, top } = configLevels(cwd, home, projectDir);
  if (levels.some((d) => hasConfig(d))) return null;
  const old = findMarkedRoot(here, stop, hasConfig, true);
  if (old === null || old === homeAbs) return null;
  // The search reads at most MAX_LEVELS folders, the working folder first: a config further up was never searched, so no notice names it.
  let depth = 0;
  for (let dir = here; dir !== old && depth < MAX_LEVELS; dir = path.dirname(dir)) depth++;
  if (depth >= MAX_LEVELS) return null;
  const homeWord = userHome(home) === null
    ? 'is not counted as inside your home folder, because no home folder could be read'
    : path.dirname(homeAbs) === homeAbs
      ? 'is not counted as inside your home folder, which is the top folder of the disk'
      : 'is outside your home folder';
  const topName = oneLine(top);
  const oldGit = path.join(old, '.git');
  if (ownedByRunner(old, oldGit)) { // confirmed as the runner's: the project folder below it has a .git, so that one marks the project
    return `NOT READ: ${oneLine(old)} is above the project folder ${topName}, which has a .git of its own, so no config is read from ${oneLine(old)}. If ${oneLine(old)} is your project, start the session in it. Otherwise put the config at ${oneLine(path.join(top, canonicalRel))}.`;
  }
  if (fs.existsSync(oldGit)) {
    return `NOT READ: ${oneLine(old)} has a .git but could not be confirmed as yours, so no config is read from it; the project folder is now ${topName}. If ${oneLine(old)} is your project, start the session in it.`;
  }
  return `NOT READ: ${oneLine(old)} ${homeWord}, so a config file there is read only by a session that starts in it; the project folder is now ${topName}. If ${oneLine(old)} is your project, start the session in it. Otherwise put the config at ${oneLine(path.join(top, canonicalRel))}.`;
}

// 62b1: the folder the fable consent is keyed on. It takes the same two inputs as the project-config walk: the physical projectDir when it is set
// and holds the working folder, else the physical working folder. The payload's cwd is never an input. null when the working folder cannot be resolved.
// (The walk itself is unchanged: configLevels keeps its results, and the 2,628-layout differential stays green.)
function sessionFolder(cwd, projectDir) {
  let here;
  try { here = fs.realpathSync.native(cwd); } catch { return null; }
  if (typeof projectDir === 'string' && projectDir !== '') {
    try {
      const named = fs.realpathSync.native(projectDir);
      if (isBelow(here, named)) return named;
    } catch { /* a projectDir that does not resolve is not used */ }
  }
  return here;
}

module.exports = { configLevels, notReadLine, oneLine, isBelow, MAX_LEVELS, sessionFolder };
