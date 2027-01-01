#!/usr/bin/env node
// gen-component-pages.mjs
//
// Writes one page per gallery section under src/pages/components/<id>.md (gitignored; `npm run
// gen:components`, which `pnpm build:site` runs before `astro build`). Each page has:
//   - the section's title and one-sentence summary (examples/gallery/src/sections/<id>.ts);
//   - the live demo: an <iframe> onto the built gallery, `/gallery/?section=<id>`, which shows that
//     section alone (examples/gallery/src/main.ts);
//   - how to use it (site/usage/<id>.md): HTML first, then the typed factory, whose example is read
//     off the factory's doc comment, then the React form, the block of that name in
//     examples/framework-interop-conformance/src/samples/react-components.tsx, after what the usage
//     file says below `## Framework`;
//   - the import line, from the exports the section's COMPONENT_MAP entry names;
//   - the keyboard table, from the section's `keys`;
//   - a link to its conformance page (scripts/gen-conformance-pages.mjs);
//   - for each custom element the entry names: attributes, properties, events, slots, CSS parts and
//     `:state()` names from the package's custom-elements.json, and, for the `@statebloom/ui`
//     elements, the `data-*` names, custom properties and sizes from the styling-hooks table
//     stamped into packages/ui/README.md;
//   - for each named export: its signature and doc comment, read off the compiled declarations the
//     way gen-api-reference.mjs does (the manifests do not list the template functions).
//
// It fails, naming the section, element or export, when a section with a typed factory has no usage
// file, when a gallery section or a manifest element has
// no page (scripts/lib/component-pages.mjs, `componentProblems`) or when a name an entry lists is
// not a documented export of its module. It does not run the gallery: the section files are read as
// text (scripts/lib/gallery-keys.mjs), the declarations with the TypeScript compiler API.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  COMPONENT_MAP,
  DEFAULT_DEMO_HEIGHT,
  componentProblems,
  componentRoute,
  loadComponentSections,
  loadManifestElements,
  parseStylingHooks,
} from './lib/component-pages.mjs';
import { conformanceRoute } from './lib/conformance-pages.mjs';
import { exampleFromText } from './lib/doc-examples.mjs';
import { codeBlocks } from '../../scripts/lib/doc-code.mjs';
import { publicSourceUrl, sourceLink } from './lib/public-repo.mjs';
import { extractExports, loadPackageProgram } from './lib/ts-extract.mjs';

const SITE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO_ROOT = path.resolve(SITE_ROOT, '..');
const OUT_DIR = path.join(SITE_ROOT, 'src', 'pages', 'components');
const UI_README = 'packages/ui/README.md';
const USAGE_DIR = path.join(SITE_ROOT, 'usage');
const REACT_SAMPLES = 'examples/framework-interop-conformance/src/samples/react-components.tsx';
const reactSamples = readFileSync(path.join(REPO_ROOT, REACT_SAMPLES), 'utf8');

function fail(message) {
  console.error(`FAIL gen:components: ${message}`);
  process.exit(1);
}

// ── Inputs ───────────────────────────────────────────────────────────────────

const { groups, sections } = loadComponentSections(REPO_ROOT);
const manifestElements = loadManifestElements(REPO_ROOT);

const problems = componentProblems(sections, manifestElements);
if (problems.length > 0) {
  fail(`the gallery, the element manifests and COMPONENT_MAP disagree:\n  - ${problems.join('\n  - ')}`);
}

/** Tag -> the manifest's declaration, with the package and the source path of its module. */
const elementDeclarations = new Map();
for (const pkg of ['ui', 'view']) {
  const manifest = JSON.parse(readFileSync(path.join(REPO_ROOT, 'packages', pkg, 'custom-elements.json'), 'utf8'));
  for (const module of manifest.modules) {
    for (const declaration of module.declarations ?? []) {
      if (declaration.customElement === true && declaration.tagName) {
        elementDeclarations.set(declaration.tagName, { declaration, pkg, source: `packages/${pkg}/${module.path}` });
      }
    }
  }
}

const stylingHooks = parseStylingHooks(readFileSync(path.join(REPO_ROOT, UI_README), 'utf8'));

// ── Exports ──────────────────────────────────────────────────────────────────

const programs = new Map();
const moduleExports = new Map();

/** The source file a module specifier is built from, read off its package's `exports` map. */
function entryOf(specifier) {
  const match = /^@statebloom\/([^/]+)(?:\/(.+))?$/.exec(specifier);
  if (match === null) fail(`COMPONENT_MAP lists the module "${specifier}", which is not a @statebloom package.`);
  const [, pkg, subpath] = match;
  const manifest = JSON.parse(readFileSync(path.join(REPO_ROOT, 'packages', pkg, 'package.json'), 'utf8'));
  const key = subpath === undefined ? '.' : `./${subpath}`;
  const types = manifest.exports?.[key]?.types ?? manifest.exports?.['./*']?.types?.replaceAll('*', () => subpath ?? '');
  const source = types?.replace(/^\.\/dist\//, 'src/').replace(/\.d\.ts$/, '.ts');
  if (source === undefined) fail(`COMPONENT_MAP lists the module "${specifier}", which packages/${pkg}/package.json does not export.`);
  return { pkg, source };
}

/** The extracted exports of one module specifier, cached. */
function exportsOf(specifier) {
  let entries = moduleExports.get(specifier);
  if (entries === undefined) {
    const { pkg, source } = entryOf(specifier);
    if (!programs.has(pkg)) programs.set(pkg, loadPackageProgram(path.join(REPO_ROOT, 'packages', pkg)));
    const { checker, program } = programs.get(pkg);
    try {
      entries = extractExports(program, checker, path.join(REPO_ROOT, 'packages', pkg, source), REPO_ROOT);
    } catch (error) {
      fail(`cannot read the exports of ${specifier}: ${error.message}`);
    }
    moduleExports.set(specifier, entries);
  }
  return entries;
}

/** The entry for `name` in `specifier`, which must be a documented export other than a class. */
function exportEntry(id, specifier, name) {
  const entry = exportsOf(specifier).find((candidate) => candidate.name === name);
  if (entry === undefined) fail(`COMPONENT_MAP "${id}" lists ${name}, which ${specifier} does not export.`);
  if (entry.kind === 'class' || entry.kind === 'unresolved') {
    fail(`COMPONENT_MAP "${id}" lists ${name}, a ${entry.kind}; list the element in \`elements\` instead.`);
  }
  if (!entry.docComment) fail(`COMPONENT_MAP "${id}" lists ${name} (${specifier}), which has no doc comment.`);
  return entry;
}

// ── Markdown ─────────────────────────────────────────────────────────────────

const yamlString = (value) => `'${String(value).replace(/'/g, "''")}'`;

/** A table cell: one line, pipes escaped, and backslashes too: one before a pipe would undo its escape. */
const cell = (text) => String(text ?? '').replace(/\s*\n\s*/g, ' ').replace(/[\\|]/g, String.raw`\$&`).trim();
const code = (text) => (text ? `\`${cell(text)}\`` : '');

function table(headers, rows) {
  return [
    `| ${headers.join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${row.join(' | ')} |`),
    '',
  ];
}

/** A doc comment as Markdown: `{@link X}` becomes `X` in code, as in gen-api-reference.mjs. */
function formatDocComment(text) {
  return text.replace(/\{@link\s+([^\s}]+)(?:\s+([^}]*))?\}/g, (_, target, label) => `\`${label?.trim() || target}\``);
}

/** The import statement(s) for the section's exports, one per module, types marked `type`. */
function importLines(id, exportsBySpecifier) {
  return Object.entries(exportsBySpecifier).map(([specifier, names]) => {
    const members = names.map((name) => {
      const { kind } = exportEntry(id, specifier, name);
      return kind === 'interface' || kind === 'type' ? `type ${name}` : name;
    });
    const single = `import { ${members.join(', ')} } from '${specifier}';`;
    return single.length <= 90 ? single : `import {\n${members.map((member) => `  ${member},`).join('\n')}\n} from '${specifier}';`;
  });
}

function renderElement(tag) {
  const { declaration, source } = elementDeclarations.get(tag);
  const out = [`### \`<${tag}>\``, ''];
  const description = declaration.description?.trim();
  // The manifest's class description is a stock sentence about the default tag, not a description.
  if (description && !description.startsWith('Default tag registered by')) out.push(formatDocComment(description), '');
  out.push(`Class \`${declaration.name}\`. ${sourceLink(`\`${source}\``, source)}`, '');

  const attributes = declaration.attributes ?? [];
  const fields = (declaration.members ?? []).filter((member) => member.kind === 'field');
  const methods = (declaration.members ?? []).filter((member) => member.kind === 'method');
  const events = declaration.events ?? [];
  const slots = declaration.slots ?? [];
  const parts = declaration.cssParts ?? [];
  const states = declaration.cssStates ?? [];
  const properties = declaration.cssProperties ?? [];
  const hooks = stylingHooks.get(tag);

  if (attributes.length > 0) {
    out.push('#### Attributes', '', ...table(['Attribute', 'Type'], attributes.map((a) => [code(a.name), code(a.type?.text)])));
  }
  if (fields.length > 0) {
    out.push(
      '#### Properties',
      '',
      ...table(
        ['Property', 'Type', 'Description'],
        fields.map((f) => [code(f.name), code(f.type?.text), `${f.readonly ? '_Read-only._ ' : ''}${cell(formatDocComment(f.description ?? ''))}`.trim()])
      )
    );
  }
  if (methods.length > 0) {
    out.push('#### Methods', '', ...table(['Method', 'Description'], methods.map((m) => [code(m.name), cell(formatDocComment(m.description ?? ''))])));
  }
  if (events.length > 0) {
    out.push('#### Events', '', ...table(['Event', 'Detail', 'Notes'], events.map((e) => [code(e.name), code(e.type?.text), cell(e.description)])));
  }
  if (slots.length > 0) {
    out.push('#### Slots', '', ...table(['Slot', 'Description'], slots.map((s) => [code(s.name || '(default)'), cell(s.description)])));
  }
  if (parts.length > 0) {
    out.push('#### CSS parts', '', ...table(['Part', 'Description'], parts.map((p) => [code(p.name), cell(p.description)])));
  }
  if (states.length > 0) {
    out.push('#### CSS states', '', 'Style these with `:state(name)`.', '', ...table(['State'], states.map((s) => [code(s.name)])));
  }
  if (properties.length > 0 || (hooks && hooks.properties.length > 0)) {
    const names = [...new Set([...properties.map((p) => p.name), ...(hooks?.properties ?? [])])];
    out.push('#### CSS custom properties read', '', names.map((name) => `- \`${name}\``).join('\n'), '');
  }
  if (hooks && hooks.data.length > 0) {
    out.push(
      '#### `data-*` state hooks',
      '',
      'Attributes the element writes or selects on, from the styling-hooks table in the ' +
        `${sourceLink('`@statebloom/ui` README', UI_README)}. They are part of the package's public surface.`,
      '',
      hooks.data.map((name) => `- \`${name}\``).join('\n'),
      ''
    );
  }
  if (hooks && hooks.sizes.length > 0) {
    out.push('#### Sizes', '', `The \`size\` option takes ${hooks.sizes.map((size) => `\`${size}\``).join(', ')}.`, '');
  }
  if (!attributes.length && !fields.length && !methods.length && !events.length && !slots.length && !parts.length && !states.length && !hooks) {
    out.push('The manifest lists no attributes, properties, events, slots, CSS parts or CSS states for this element.', '');
  }
  return out;
}

function renderExport(id, specifier, name) {
  const entry = exportEntry(id, specifier, name);
  const out = [`### \`${name}\``, '', `_${entry.kind}_`, '', '```ts', entry.signatureLines.join('\n'), '```', '', formatDocComment(entry.docComment), ''];
  const url = entry.sourceFile ? publicSourceUrl(entry.sourceFile, { suffix: entry.sourceLine ? `#L${entry.sourceLine}` : '' }) : null;
  if (url) out.push(`Source: [\`${entry.sourceFile}${entry.sourceLine ? `:${entry.sourceLine}` : ''}\`](${url})`, '');
  return out;
}

/** The factories whose name is not the section's id in camel case. */
const FACTORY_NAMES = {
  dialog: 'openDialog',
  drawer: 'openDrawer',
  // `switch` is a reserved word.
  switch: 'switchControl',
};

/** The typed factory of section `id`, when one of its modules exports it. */
function factoryOf(id, exportsBySpecifier) {
  // `toast()` raises a notice; it renders no element.
  if (id === 'toast') return;
  const name = FACTORY_NAMES[id] ?? id.replace(/-(\w)/g, (_, letter) => letter.toUpperCase());
  for (const specifier of Object.keys(exportsBySpecifier)) {
    const entry = exportsOf(specifier).find((candidate) => candidate.name === name && candidate.kind !== 'class');
    if (entry !== undefined) return entry;
  }
}

function renderUsage(id, exportsBySpecifier) {
  const file = path.join(USAGE_DIR, `${id}.md`);
  const factory = factoryOf(id, exportsBySpecifier);
  if (!existsSync(file)) {
    if (factory !== undefined) fail(`"${id}" has the factory ${factory.name} and no site/usage/${id}.md.`);
    return [];
  }
  const [markup, framework, ...rest] = readFileSync(file, 'utf8').split(/^## Framework$/m);
  // Compound parts have their markup only.
  if (factory === undefined && framework === undefined) return ['## Use', '', markup.trim(), ''];
  if (factory === undefined || framework === undefined || rest.length > 0) {
    fail(`site/usage/${id}.md: a section with a typed factory, and no other, has one "## Framework" line.`);
  }
  const example = codeBlocks(factory.docComment ?? '').find((block) => block.lang === 'ts');
  if (example === undefined) fail(`site/usage/${id}.md: the factory of "${id}" has no \`\`\`ts example in its doc comment.`);
  return [
    '## Use',
    '',
    '### In HTML',
    '',
    markup.trim(),
    '',
    '### In a lit template',
    '',
    `\`${factory.name}()\` is the typed form.`,
    '',
    '```ts',
    example.code.trimEnd(),
    '```',
    '',
    '### In a framework',
    '',
    framework.trim(),
    '',
    'In React:',
    '',
    '```tsx',
    exampleFromText(reactSamples, REACT_SAMPLES, id),
    '```',
    '',
    'Your framework page under "Coming from" in the sidebar says how it binds values and events, and what a server-rendered page needs.',
    '',
  ];
}

function renderPage(section) {
  const entry = COMPONENT_MAP[section.id];
  const id = section.id;
  const sectionFile = `examples/gallery/src/sections/${id}.ts`;
  const height = entry.height ?? DEFAULT_DEMO_HEIGHT;
  const out = [
    '---',
    `layout: ../../layouts/MarkdownDocsLayout.astro`,
    `title: ${yamlString(section.title)}`,
    `description: ${yamlString(section.summary)}`,
    `source: ${yamlString(sectionFile)}`,
    '---',
    '',
    `# ${section.title}`,
    '',
    // A summary may name an element, such as `<input>`: text here, and not markup.
    section.summary.replaceAll('<', '&lt;'),
    '',
    `Group: ${section.group}. Module: \`${section.module}\`.`,
    '',
    '## Demo',
    '',
    '<noscript>The live demo needs JavaScript.</noscript>',
    '',
    `<iframe class="component-demo" title="${section.title} demo" src="/gallery/?section=${id}" width="100%" height="${height}" loading="lazy"></iframe>`,
    '',
    `The demo is the [${section.title} section of the component gallery](/gallery/#${id}) (\`${sectionFile}\`).`,
    '',
  ];

  const exportsBySpecifier = entry.exports ?? {};
  out.push(...renderUsage(id, exportsBySpecifier));
  if (Object.keys(exportsBySpecifier).length > 0) {
    out.push('## Import', '', '```ts', ...importLines(id, exportsBySpecifier), '```', '');
  }
  if (section.keys.length > 0) {
    out.push('## Keyboard', '', ...table(['Keys', 'Action'], section.keys.map((key) => [`<kbd>${cell(key.keys)}</kbd>`, cell(key.action)])));
  }
  out.push(
    '## Accessibility checks',
    '',
    `[Conformance of ${section.title}](${conformanceRoute(id)}) lists what was checked in this component, by which method and with what result, the known gaps, and what was not tested.`,
    ''
  );
  if ((entry.elements ?? []).length > 0) {
    out.push('## Elements', '');
    for (const tag of entry.elements) out.push(...renderElement(tag));
  }
  const names = Object.entries(exportsBySpecifier).flatMap(([specifier, list]) => list.map((name) => [specifier, name]));
  if (names.length > 0) {
    out.push('## API', '');
    for (const [specifier, name] of names) out.push(...renderExport(id, specifier, name));
  }
  if ((entry.related ?? []).length > 0) {
    const byId = new Map(sections.map((other) => [other.id, other]));
    out.push('## See also', '', ...entry.related.map((other) => `- [${byId.get(other).title}](${componentRoute(other)})`), '');
  }
  return `${out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`;
}

// ── Main ─────────────────────────────────────────────────────────────────────

// src/pages/components/ is this script's output alone: clear it so a page for a section that was
// renamed or removed never ships from an earlier run.
const stray = readdirSync(USAGE_DIR).filter((name) => !sections.some((section) => `${section.id}.md` === name));
if (stray.length > 0) fail(`site/usage has files for no gallery section: ${stray.join(', ')}.`);

rmSync(OUT_DIR, { force: true, recursive: true });
mkdirSync(OUT_DIR, { recursive: true });

const written = [];
for (const section of sections) {
  const file = path.join(OUT_DIR, `${section.id}.md`);
  writeFileSync(file, renderPage(section), 'utf8');
  written.push(file);
}

console.log(`OK Generated ${written.length} component pages (src/pages/components/) in ${groups.length} groups:`);
for (const file of written) console.log(`   ${path.relative(SITE_ROOT, file)}`);
