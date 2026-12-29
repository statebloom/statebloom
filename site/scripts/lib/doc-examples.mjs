// doc-examples.mjs: the example-sourcing mechanism for the generated API reference.
//
// A generated API reference page is only trustworthy if every code sample on it either compiles or
// is extracted verbatim from a file that does; otherwise the sample goes stale as soon as the real
// API moves. The site's generators already prevent that drift for prose and exports; this module
// does the same for examples.
//
// The mechanism: a real, tested source file (`hello-counter.ts` is a compiled library file
// exercised by its own `.test.ts`) wraps a self-contained usage block in a pair of full-line marker
// comments:
//
//   // docgen-example:start <id>
//   ... real, working code ...
//   // docgen-example:end <id>
//
// This script scans an explicit, small registry of source files (`EXAMPLE_SOURCES` below, not a
// repo-wide scan, so it stays fast and its coverage can be checked at a glance) for those markers,
// extracts the enclosed text verbatim (original indentation preserved, dedented to column 0), and
// hands it back keyed by `<id>`. `<id>` is conventionally the exported symbol name the example
// demonstrates (`defineView`, `createLazyComponent`), so a generated reference page can look an
// example up by the same name it uses to key everything else.
//
// Extending it: register a new `{ file, id }` (or several `id`s per file, if a file wraps more than
// one block) in `EXAMPLE_SOURCES`, wrap the block in the same two marker comments inside that real
// file, and the next `gen:api` run picks it up with no change to this module. A `start` marker with
// no matching `end` (or vice versa) is an authoring bug in the marked-up file, not a soft skip: it
// fails the build (see `collectExamples`'s `fail` callback) rather than shipping a missing or
// truncated example.
//
// Hand-written pages read a block without the registry: a page imports the file with `?raw` and
// calls `exampleFromText`. The Data store, Routing and Testing guides read their samples
// this way from the scaffold template, examples/router-demo, examples/reference-consumer and
// packages/store/src/sync/sync-source.ts, and the Concepts pages (signals, templates,
// defining-components, composition, controllers, forms, async-resources) and the Tools page from
// examples/devtools-demo/src/docs/, where a test beside each file runs every sample; none of these
// has a registry entry. A missing or unbalanced block fails the build when the page renders.

import { readFileSync } from 'node:fs';
import path from 'node:path';

// `// docgen-example:start <id>`, or the HTML comment of a `.vue` or `.svelte` file.
const START_RE = /^\s*(?:\/\/|<!--)\s*docgen-example:start\s+(\S+?)\s*(?:-->)?\s*$/;
const END_RE = /^\s*(?:\/\/|<!--)\s*docgen-example:end\s+(\S+?)\s*(?:-->)?\s*$/;

/** The example registry: one entry per marked file. `repoRelativePath` is
 * used both to read the file and to build the "sourced from a tested file" link the generated page
 * shows next to the example. */
export const EXAMPLE_SOURCES = [
  {
    note: "the demo counter's `defineView` call — exercised by hello-counter.test.ts.",
    repoRelativePath: 'examples/devtools-demo/src/hello-counter.ts',
  },
  {
    note: "the demo's host-element factory — exercised by lazy-panel-loader.test.ts.",
    repoRelativePath: 'examples/lazy-loading-demo/src/lazy-panel-loader.ts',
  },
];

/** Extract every `docgen-example:start/end <id>` block from one file's text. Returns a Map of
 * `id -> { code, startLine, endLine }` (1-based, inclusive of the code lines, exclusive of the marker
 * lines themselves). Throws (via `fail`) on an unbalanced or duplicate marker: a bug in the source
 * file's markers, not something to degrade quietly on. */
function extractMarkedBlocks(text, repoRelativePath, fail) {
  const lines = text.split('\n');
  const found = new Map();
  /** @type {{ id: string, startIdx: number } | null} */
  let open = null; // { id, startIdx }
  for (let i = 0; i < lines.length; i += 1) {
    const startMatch = lines[i].match(START_RE);
    const endMatch = lines[i].match(END_RE);
    if (startMatch) {
      if (open) {
        fail(
          `${repoRelativePath}:${i + 1}: docgen-example:start '${startMatch[1]}' opened while ` +
            `'${open.id}' (from line ${open.startIdx + 1}) is still open — close it first.`
        );
      }
      open = { id: startMatch[1], startIdx: i };
    } else if (endMatch) {
      if (!open) {
        fail(`${repoRelativePath}:${i + 1}: docgen-example:end '${endMatch[1]}' has no matching start.`);
      } else if (open.id !== endMatch[1]) {
        fail(
          `${repoRelativePath}:${i + 1}: docgen-example:end '${endMatch[1]}' does not match the open ` +
            `'${open.id}' block (started at line ${open.startIdx + 1}).`
        );
      } else {
        const codeLines = lines.slice(open.startIdx + 1, i);
        const indent = Math.min(
          ...codeLines.filter((l) => l.trim() !== '').map((l) => l.match(/^\s*/)[0].length)
        );
        const dedented = codeLines.map((l) => (l.trim() === '' ? '' : l.slice(indent))).join('\n');
        if (found.has(open.id)) {
          fail(`${repoRelativePath}: duplicate docgen-example id '${open.id}'.`);
        }
        found.set(open.id, {
          code: dedented,
          endLine: i, // 1-based line of the `:end` marker itself
          startLine: open.startIdx + 2, // 1-based line of the first code line
        });
        open = null;
      }
    }
  }
  if (open) {
    fail(`${repoRelativePath}: docgen-example:start '${open.id}' (line ${open.startIdx + 1}) was never closed.`);
  }
  return found;
}

/**
 * The dedented code of the `<id>` block in `text`, the contents of the registered file
 * `repoRelativePath`, for a caller that already has the file's text (an Astro page's `?raw` import,
 * scripts/gen-statebloom-intro.mjs). Throws on a malformed marker pair or a missing block.
 */
export function exampleFromText(text, repoRelativePath, id) {
  const fail = (message) => {
    throw new Error(message);
  };
  const block = extractMarkedBlocks(text, repoRelativePath, fail).get(id);
  if (block === undefined) fail(`${repoRelativePath} has no docgen-example '${id}' block.`);
  return block.code;
}

/**
 * Scan every registered `EXAMPLE_SOURCES` entry and return `id -> { code, repoRelativePath, startLine,
 * endLine, note }`. `repoRoot` is the absolute repo root; `fail` is called (and expected to
 * exit/throw) on a malformed marker pair.
 */
export function collectExamples(repoRoot, fail) {
  const examples = new Map();
  for (const source of EXAMPLE_SOURCES) {
    const abs = path.join(repoRoot, source.repoRelativePath);
    let text;
    try {
      text = readFileSync(abs, 'utf8');
    } catch {
      fail(`docgen-example registry entry not found on disk: ${source.repoRelativePath}`);
      continue;
    }
    const blocks = extractMarkedBlocks(text, source.repoRelativePath, fail);
    for (const [id, block] of blocks) {
      if (examples.has(id)) {
        fail(`docgen-example id '${id}' is registered by more than one source file.`);
      }
      examples.set(id, { ...block, note: source.note, repoRelativePath: source.repoRelativePath });
    }
  }
  return examples;
}
