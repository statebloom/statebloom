// scripts/disclosure/lib.mjs — the file list the disclosure checks in this directory read.
//
// A check scans the files a commit tracks, not whatever happens to sit in a working tree: in a
// checkout that is `git ls-files`; in a tree without a repository (a fixture, or a pull request's
// head extracted as data) it is a walk that skips node_modules, dist and .git, or the list the
// caller passes with `--files` (`git ls-tree -r -z --name-only <commit>`).

import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join, normalize, relative, resolve, sep } from 'node:path';
import { UsageError } from '../statebloom-guards/lib.mjs';

const SKIP_DIRS = new Set(['node_modules', 'dist', '.git']);

/** True when `root` is the top level of a git work tree. */
function isGitTopLevel(root) {
  const result = spawnSync('git', ['-C', root, 'rev-parse', '--show-toplevel'], {
    encoding: 'utf8',
  });
  return result.status === 0 && realpathSync(result.stdout.trim()) === realpathSync(root);
}

function walk(root) {
  const found = [];
  const visit = (abs) => {
    for (const name of readdirSync(abs)) {
      if (SKIP_DIRS.has(name)) continue;
      const path = join(abs, name);
      const st = lstatSync(path);
      if (st.isDirectory()) visit(path);
      else if (st.isFile()) found.push(relative(root, path).split(sep).join('/'));
    }
  };
  visit(root);
  return found;
}

/** Splits a file list: NUL-separated when it holds a NUL (`-z` output), else one path per line. */
function parseList(text) {
  return text.split(text.includes('\0') ? '\0' : /\r?\n/).filter((entry) => entry !== '');
}

/**
 * The regular files to scan under `root`, as sorted root-relative paths with `/` separators.
 * Symbolic links are never followed. With `filesList` (a file holding the list) every listed
 * path must be a regular file inside `root`: a missing one means the tree and the list disagree,
 * which is a usage error, never a smaller scan.
 * @param {string} root
 * @param {string} [filesList]
 * @returns {string[]}
 */
export function listFiles(root, filesList) {
  if (!existsSync(root) || !lstatSync(root).isDirectory()) {
    throw new UsageError(`'${root}' is not a directory`);
  }
  let paths;
  if (filesList) {
    paths = [];
    for (const entry of parseList(readFileSync(filesList, 'utf8'))) {
      const rel = normalize(entry).split(sep).join('/');
      if (isAbsolute(rel) || rel === '..' || rel.startsWith('../')) {
        throw new UsageError(`--files lists '${entry}', which is outside the tree`);
      }
      const abs = join(root, rel);
      if (!existsSync(abs) && !isSymlink(abs)) {
        throw new UsageError(`--files lists '${entry}', which the tree does not hold`);
      }
      if (lstatSync(abs).isFile()) paths.push(rel);
    }
  } else if (isGitTopLevel(root)) {
    const result = spawnSync('git', ['-C', root, 'ls-files', '-z'], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    if (result.status !== 0) throw new Error(`git ls-files failed: ${result.stderr}`);
    // A tracked file deleted from the working tree is not there to scan.
    paths = parseList(result.stdout).filter((rel) => {
      const abs = join(root, rel);
      return existsSync(abs) && lstatSync(abs).isFile();
    });
  } else {
    paths = walk(root);
  }
  return [...new Set(paths)].sort();
}

function isSymlink(abs) {
  try {
    return lstatSync(abs).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * Parses an allowlist: `path<TAB><key><TAB>reason` rows, `#` comments and blank lines ignored. A
 * malformed or repeated row is a usage error, never a skipped line.
 * @param {string} text
 * @param {string} name   the file name errors cite
 * @param {string} field  what the second column holds, for messages (`rule id`, `specifier`)
 * @param {RegExp} valid  what a second column must match
 * @returns {{ path: string, key: string, reason: string, line: number }[]}
 */
export function parseAllowlist(text, name, field, valid) {
  const rows = [];
  const seen = new Set();
  for (const [index, raw] of text.split('\n').entries()) {
    const line = raw.replace(/\r$/, '');
    if (line.trim() === '' || line.startsWith('#')) continue;
    const [path = '', key = '', reason = '', ...rest] = line.split('\t');
    if (!path || !valid.test(key) || !reason.trim() || rest.length > 0) {
      throw new UsageError(
        `${name}:${index + 1}: expected three tab-separated fields: path, ${field}, reason`
      );
    }
    const id = `${path}\t${key}`;
    if (seen.has(id)) throw new UsageError(`${name}:${index + 1}: repeats ${path} [${key}]`);
    seen.add(id);
    rows.push({ path, key, reason, line: index + 1 });
  }
  return rows;
}

/**
 * Reads the allowlist `option` names (`--allow`), else `defaultRel` under `root`, which may be
 * absent (no rows). A named file that does not exist is a usage error.
 * @returns {{ name: string, rows: ReturnType<typeof parseAllowlist> }}
 */
export function readAllowlist(root, option, defaultRel, field, valid) {
  const path = option ? resolve(option) : join(root, defaultRel);
  if (option && !existsSync(path)) throw new UsageError(`--allow ${option} does not exist`);
  const name = option ?? defaultRel;
  const rows = existsSync(path)
    ? parseAllowlist(readFileSync(path, 'utf8'), name, field, valid)
    : [];
  return { name, rows };
}

/**
 * Splits `findings` (each with `path` and `key`) into those no row accepts, and reports each row's
 * accepted count. A row that accepts nothing is stale.
 * @template {{ path: string, key: string | null }} F
 * @param {ReturnType<typeof parseAllowlist>} rows
 * @param {F[]} findings
 */
export function applyAllowlist(rows, findings) {
  const hits = new Map(rows.map((row) => [`${row.path}\t${row.key}`, 0]));
  const reported = findings.filter((finding) => {
    const id = `${finding.path}\t${finding.key}`;
    if (!hits.has(id)) return true;
    hits.set(id, (hits.get(id) ?? 0) + 1);
    return false;
  });
  const counted = rows.map((row) => ({ row, count: hits.get(`${row.path}\t${row.key}`) ?? 0 }));
  return {
    reported,
    stale: counted.filter((c) => c.count === 0).map((c) => c.row),
    accepted: counted.filter((c) => c.count > 0),
  };
}

/** True when `target` (absolute) is `root` or inside it. */
export function isInside(root, target) {
  const rootAbs = resolve(root);
  return target === rootAbs || target.startsWith(rootAbs + sep);
}
