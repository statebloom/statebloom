#!/usr/bin/env node
// scripts/statebloom-guards/component-elements.mjs — every component ships as a custom element, and
// every custom element is exercised in every host framework.
//
// Usage: node scripts/statebloom-guards/component-elements.mjs [--root <dir>]   (pnpm run check:component-elements)
// Exit: 0 clean; 1 a violation, each printed with its remedy; 2 the guard could not run.
//
// Reads five committed files and the gallery's section directory:
//   packages/{ui,view}/custom-elements.json              the shipped elements and their events
//   site/scripts/lib/component-pages.mjs, COMPONENT_MAP   which elements a gallery section shows
//   scripts/component-elements-exceptions.json             the sections that have no element: `section`,
//     `reason`, and `approval`, a link to where the owner approved it
//   scripts/component-element-aliases.json                the sections whose element has another name:
//     `section`, `element` and `reason`
//   examples/framework-interop-conformance/src/components/coverage.json   the component cases: by tag,
//     with the `parts` of a compound element and the `events` the case makes the host hear
//
// A section has an element when COMPONENT_MAP lists the shipped element named after it (`sb-<section>`)
// or the one its alias names. Any other element it lists is a part or a neighbour.
//
// Fails when a gallery section has neither an element nor an exclusion; when an exclusion names no
// section, names one that has an element, or gives no reason or approval; when an alias names no
// section or an element COMPONENT_MAP does not list for it, or is not needed; and when a shipped element,
// or an event it declares, is missing from the component cases, or the cases name one that is not
// shipped. That the cases run and pass is `pnpm check:framework-interop-conformance`. An element that declares no
// event needs no trigger here; `check:component-contract` holds the declared events to what the source
// fires, so it cannot pass by leaving one out.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isEntryPoint } from '../lib/entry-point.mjs';
import { parseOptions, rootFrom, runGuard, UsageError } from './lib.mjs';

const EXCLUSIONS = 'scripts/component-elements-exceptions.json';
const ALIASES = 'scripts/component-element-aliases.json';
const COVERAGE = 'examples/framework-interop-conformance/src/components/coverage.json';
const MAP = 'site/scripts/lib/component-pages.mjs';
const SECTIONS = 'examples/gallery/src/sections';

function readJson(root, file) {
  const path = join(root, file);
  if (!existsSync(path)) throw new UsageError(`${file} does not exist under ${root}`);
  return JSON.parse(readFileSync(path, 'utf8'));
}

/** Tag name to declared event names, over both manifests. */
function shippedElements(root) {
  const declarations = ['ui', 'view'].flatMap((name) =>
    readJson(root, `packages/${name}/custom-elements.json`).modules.flatMap(
      (module) => module.declarations
    )
  );
  return new Map(
    declarations.map(({ events = [], tagName }) => [tagName, events.map((event) => event.name)])
  );
}

/** Problems with the sections that have no element, and with the lists that explain them. */
export function sectionProblems({ aliases, elements, exclusions, map, sections }) {
  const problems = [];
  const lists = (id, tag) => elements.has(tag) && (map[id]?.elements ?? []).includes(tag);
  const hasElement = (id) =>
    lists(id, `sb-${id}`) ||
    aliases.some(({ element, section }) => section === id && lists(id, element));
  for (const { element, reason, section } of aliases) {
    if (!sections.includes(section)) {
      problems.push(
        `${ALIASES} lists "${section}", which is no gallery section. Remove the entry.`
      );
    } else if (lists(section, `sb-${section}`)) {
      problems.push(`${ALIASES} lists "${section}", which has <sb-${section}>. Remove the entry.`);
    } else if (!lists(section, element)) {
      problems.push(
        `${ALIASES}: <${element}> is not a shipped element that COMPONENT_MAP (${MAP}) lists for "${section}".`
      );
    }
    if (!reason?.trim()) problems.push(`${ALIASES}: "${section}" needs a \`reason\`.`);
  }
  const excluded = new Set();
  for (const { approval, reason, section } of exclusions) {
    if (excluded.has(section)) problems.push(`${EXCLUSIONS} lists "${section}" twice.`);
    excluded.add(section);
    if (!sections.includes(section)) {
      problems.push(
        `${EXCLUSIONS} lists "${section}", which is no gallery section. Remove the entry.`
      );
    } else if (hasElement(section)) {
      problems.push(`${EXCLUSIONS} lists "${section}", which has an element. Remove the entry.`);
    }
    if (!reason?.trim() || !/^https:\/\/\S+$/.test(approval ?? '')) {
      problems.push(
        `${EXCLUSIONS}: "${section}" needs a \`reason\` and an \`approval\` link to the owner's decision.`
      );
    }
  }
  for (const section of sections) {
    if (excluded.has(section) || hasElement(section)) continue;
    problems.push(
      `The gallery section "${section}" shows no custom element of its own. Ship <sb-${section}> and list it in COMPONENT_MAP (${MAP}), or name the element it is about in ${ALIASES}; an exclusion in ${EXCLUSIONS} needs the owner's approval.`
    );
  }
  return problems;
}

/** Problems with the per-component interop cases. */
export function coverageProblems({ coverage, elements }) {
  const problems = [];
  const covered = new Set();
  for (const [tag, { events = [], parts = [] }] of Object.entries(coverage)) {
    const tags = [tag, ...parts];
    for (const name of tags) {
      if (covered.has(name)) problems.push(`${COVERAGE} covers <${name}> twice.`);
      covered.add(name);
      if (!elements.has(name)) problems.push(`${COVERAGE} covers <${name}>, which is not shipped.`);
    }
    const declared = new Set(tags.flatMap((name) => elements.get(name) ?? []));
    for (const event of declared) {
      if (!events.includes(event)) {
        problems.push(
          `<${tag}> declares "${event}", which its interop case does not exercise. Add it to ${COVERAGE} and a trigger to component-cases.ts.`
        );
      }
    }
    for (const event of events) {
      if (!declared.has(event)) {
        problems.push(`${COVERAGE}: <${tag}> does not declare the event "${event}".`);
      }
    }
  }
  for (const tag of elements.keys()) {
    if (covered.has(tag)) continue;
    problems.push(
      `<${tag}> has no interop case. Add it to ${COVERAGE} (as its own entry, or among the \`parts\` of the element it belongs to) and to component-cases.ts.`
    );
  }
  return problems;
}

async function main(argv) {
  const root = rootFrom(parseOptions(argv, ['root']));
  const elements = shippedElements(root);
  if (!existsSync(join(root, SECTIONS))) throw new UsageError(`${SECTIONS} does not exist`);
  const sections = readdirSync(join(root, SECTIONS))
    .filter((name) => name.endsWith('.ts'))
    .map((name) => name.slice(0, -'.ts'.length));
  if (elements.size === 0 || sections.length === 0) {
    throw new UsageError('found no shipped element or no gallery section; nothing was checked');
  }
  const { COMPONENT_MAP: map } = await import(pathToFileURL(join(root, MAP)).href);
  const problems = [
    ...sectionProblems({
      aliases: readJson(root, ALIASES),
      elements,
      exclusions: readJson(root, EXCLUSIONS),
      map,
      sections,
    }),
    ...coverageProblems({ coverage: readJson(root, COVERAGE), elements }),
  ];
  if (problems.length > 0) {
    console.log('FAIL component-elements:');
    for (const problem of problems) console.log(`  - ${problem}`);
    return 1;
  }
  console.log(
    `OK component-elements: ${sections.length} gallery section(s) and ${elements.size} element(s) checked.`
  );
  return 0;
}

if (isEntryPoint(import.meta.url))
  await runGuard('component-elements', () => main(process.argv.slice(2)));
