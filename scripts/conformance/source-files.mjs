// Which source files a conformance record depends on, and the hash that says whether they changed.
// This is the one definition: the record checker, the evidence commands and the release gate (#432)
// all read it from here.
//
// The files of a gallery section are:
//   - examples/gallery/src/sections/<id>.ts, and the gallery helpers it imports;
//   - the modules of @statebloom/ui and @statebloom/view that define what it imports, and what
//     COMPONENT_MAP says its page documents, followed through their own imports.
// Imports are followed by name through a barrel, so a section that uses the select does not depend on
// the toaster that `@statebloom/view/overlays` also exports. A barrel itself is not a file of the
// section. Type-only imports and test files are left out.
//
// Of the runtime (`defineView`, `render`, the signals and whatever they import) only the modules whose
// code handles roles, ARIA states or focus count (`SEMANTIC`), and only for the sections whose imports
// reach them: `aria-defaults.ts` is a file of the select's section and not of the badge's. The rest is
// left out. Every section stands on the signals and `render`, so a change there would make every record
// stale at once, and nothing in the source says whether a component can notice it. Their own tests and
// `check:gallery` cover them. The stylesheets are left out too: `check:gallery` measures their effects
// (contrast, focus rings, reflow) again on every pull request.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { COMPONENT_MAP } from '../../site/scripts/lib/component-pages.mjs';
import { normaliseSource } from './normalise-source.mjs';

const RUNTIME_ENTRY = 'packages/view/src/index.ts';
const RUNTIME_NAMES = ['computed', 'defineElement', 'defineView', 'effect', 'render', 'signal'];

/**
 * Code that sets or reads what assistive technology is told: a role, an ARIA attribute or its
 * reflected property, the focus, or the `ElementInternals` that hold an element's own semantics. It
 * matches an attribute as code writes it (`'role'`, `role="menu"`), so the text of a diagnostic that
 * names one does not count.
 */
const SEMANTIC = new RegExp(
  [
    /(['"`])(?:role|aria-[a-z]+|tabindex|inert|focus(?:in|out)?|blur)\1/,
    /\b(?:role|tabindex|aria-[a-z]+)=/,
    /\brole:/,
    /\.(?:role|inert|focus|blur)\b/,
    /\b(?:aria[A-Z]|(?:tabIndex|activeElement|attachInternals|ElementInternals)\b)/,
  ]
    .map(({ source }) => source)
    .join('|')
);

const IMPORTS = /(?:^|;|\})\s*(import|export)\s+(type\s+)?(?:([^'";]*?)\s+from\s+)?'([^']+)'/gms;

/** `{ a, type B, c as d }` as `[[imported, local]]`, without the types. */
function namesIn(clause) {
  const braces = /\{([^}]*)\}/.exec(clause)?.[1];
  if (braces === undefined) return null;
  return braces
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '' && !part.startsWith('type '))
    .map((part) => {
      const [imported, local] = part.split(/\s+as\s+/);
      return [imported, local ?? imported];
    });
}

/** Reads the workspace under `root` and answers questions about its modules. */
export function createSourceIndex(root) {
  const modules = new Map();
  const manifests = new Map();

  const manifest = (name) => {
    if (!manifests.has(name)) {
      const path = join(root, 'packages', name, 'package.json');
      manifests.set(name, JSON.parse(readFileSync(path, 'utf8')).exports);
    }
    return manifests.get(name);
  };

  /** The root-relative source file of `specifier` imported by `from`, or null for another package. */
  const resolve = (from, specifier) => {
    if (specifier.startsWith('.')) {
      const file = join(dirname(from), specifier).replace(/\.js$/, '.ts');
      return existsSync(join(root, file)) ? file : null;
    }
    const match = /^@statebloom\/(ui|view)(?:\/(.+))?$/.exec(specifier);
    if (match === null) return null;
    const [, name, subpath] = match;
    const entries = manifest(name);
    const entry =
      entries[subpath === undefined ? '.' : `./${subpath}`]?.default ??
      entries['./*']?.default.replaceAll('*', () => subpath);
    if (typeof entry !== 'string' || !entry.endsWith('.js')) return null;
    return join('packages', name, entry.replace('./dist/', 'src/').replace(/\.js$/, '.ts'));
  };

  const load = (file) => {
    if (!modules.has(file)) {
      const text = readFileSync(join(root, file), 'utf8');
      // Comments hold example imports; the normalised text has none.
      const code = normaliseSource(text, { keepLines: true });
      const imports = [];
      const reexports = [];
      for (const [, keyword, type, clause, specifier] of code.matchAll(IMPORTS)) {
        if (type !== undefined) continue;
        const target = resolve(file, specifier);
        if (target === null) continue;
        const names = clause === undefined ? null : namesIn(clause);
        // `import './x.js'` and `import * as x` take the module whole; `export *` passes names on.
        (keyword === 'export' ? reexports : imports).push({ names, target });
      }
      modules.set(file, { imports, reexports, semantic: SEMANTIC.test(code), text });
    }
    return modules.get(file);
  };

  /** The files that define `name` as exported by `file`: itself, or what it re-exports it from. */
  const definers = (file, name, visited = new Set()) => {
    if (visited.has(file)) return [];
    visited.add(file);
    const { reexports } = load(file);
    for (const { names, target } of reexports) {
      const match = names?.find(([, local]) => local === name);
      if (match) return definers(target, match[0], visited);
    }
    const declared = new RegExp(
      `export\\s+(?:declare\\s+|abstract\\s+|async\\s+)*(?:const|let|function\\*?|class|enum|interface|type)\\s+${name.replaceAll('$', String.raw`\$`)}\\b`
    );
    if (declared.test(load(file).text)) return [file];
    for (const { names, target } of reexports) {
      if (names !== null) continue;
      const found = definers(target, name, visited);
      if (found.length > 0) return found;
    }
    // A name re-exported from another package (`html` from lit-html), or `export { local }`.
    return reexports.length === 0 ? [file] : [];
  };

  const follow = (start) => {
    const seen = new Set();
    const queue = [...start];
    while (queue.length > 0) {
      const file = queue.pop();
      if (seen.has(file)) continue;
      seen.add(file);
      for (const { names, target } of [...load(file).imports, ...load(file).reexports]) {
        if (names === null) queue.push(target);
        else for (const [imported] of names) queue.push(...definers(target, imported));
      }
    }
    return seen;
  };

  let runtime;
  return {
    /** The root-relative files of gallery section `id`, sorted. */
    filesOf(id) {
      runtime ??= follow(RUNTIME_NAMES.flatMap((name) => definers(RUNTIME_ENTRY, name)));
      const section = `examples/gallery/src/sections/${id}.ts`;
      const documented = Object.entries(COMPONENT_MAP[id]?.exports ?? {}).flatMap(
        ([specifier, names]) => {
          const entry = resolve(section, specifier);
          return entry === null ? [] : names.flatMap((name) => definers(entry, name));
        }
      );
      return [...follow([section, ...documented])]
        .filter((file) => !runtime.has(file) || load(file).semantic)
        .toSorted();
    },
  };
}

/** `sha256-<hex>` over the names and normalised contents of the files of section `id`. */
export function sourceHash(root, id, index = createSourceIndex(root)) {
  const hash = createHash('sha256');
  for (const file of index.filesOf(id)) {
    const text = readFileSync(join(root, file), 'utf8');
    hash.update(`${file}\0${normaliseSource(text)}\0`);
  }
  return `sha256-${hash.digest('hex')}`;
}
