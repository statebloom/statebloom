// scripts/lib/element-jsx-types.mjs
//
// Renders the type-only JSX entries `@statebloom/{ui,view}/jsx/{react,preact,solid}`, one `.d.ts` per
// framework at `packages/<pkg>/jsx/`, from the same scan of the sources that writes the manifests
// (scripts/gen-element-manifests.mjs, which runs this; `check:generated` holds the files to it).
//
// The files are declarations only, so they can add nothing to a bundle. Names and events come from the
// manifest; a property takes its type from the element class (`Element['label']`), and an attribute
// that is no property takes the manifest's. Each file augments its framework's `IntrinsicElements`
// with the default `sb-` tags and exports the interface it adds, for an application that registers
// under a prefix of its own.
//
// What each framework does with a prop decides which keys it gets:
//   - React and Preact set a property when the name is one, and an attribute otherwise. An event is
//     `on` and its name as written.
//   - Solid lowercases a prop name and turns `-x` into `X` before it writes a property, except for a
//     few names of its own, so only a name that reaches a property that way is offered bare. The
//     others are `prop:name`, `attr:name` and `bool:name`, and an event is `on:name`.

export const JSX_FRAMEWORKS = ['react', 'preact', 'solid'];

/** The committed files, relative to the repository root. */
export const jsxTypeArtifacts = (pkg) =>
  JSX_FRAMEWORKS.map((framework) => `packages/${pkg}/jsx/${framework}.d.ts`);

/** HTML's own attributes, which each framework's base attributes type. */
const GLOBAL_ATTRIBUTE = /^(?:role|tabindex|dir|class|id|aria-.*)$/;

/** Type names a manifest type may use without an import. */
const GLOBAL_TYPES = new Set([
  'Array',
  'CustomEvent',
  'Event',
  'InputEvent',
  'Partial',
  'PointerEvent',
  'Readonly',
  'ReadonlyArray',
  'Record',
]);

/** The names Solid writes as properties without converting them (`Properties` of solid-js/web). */
const SOLID_PROPERTIES = new Set([
  'allowfullscreen',
  'async',
  'autofocus',
  'autoplay',
  'checked',
  'controls',
  'default',
  'defaultChecked',
  'disabled',
  'hidden',
  'indeterminate',
  'inert',
  'loop',
  'multiple',
  'muted',
  'open',
  'readOnly',
  'readonly',
  'required',
  'reversed',
  'selected',
  'value',
]);

const solidProperty = (key) =>
  SOLID_PROPERTIES.has(key)
    ? key
    : key.toLowerCase().replaceAll(/-([a-z])/g, (_, letter) => letter.toUpperCase());

const PREFIX = 'sb-';
const exportName = (framework, pkg) =>
  `${framework[0].toUpperCase()}${framework.slice(1)}${pkg === 'ui' ? 'Ui' : 'View'}Elements`;

/**
 * The type text of an event, with the types it names resolved: an exported one is collected in
 * `imports`, a type alias local to a module is written out, and anything else fails.
 */
function resolveType(text, types, imports, path) {
  return text.replaceAll(/(?<!['.\w])[A-Z]\w*(?!['\w])/g, (name) => {
    if (GLOBAL_TYPES.has(name)) return name;
    const local = types.get(path)?.get(name);
    if (local?.alias !== undefined && !local.exported) {
      return resolveType(local.alias, types, imports, path);
    }
    const home = local?.exported
      ? path
      : [...types].find(([, names]) => names.get(name)?.exported)?.[0];
    if (home === undefined) {
      throw new Error(
        `element-jsx-types: ${path}: the event type names \`${name}\`, which no module exports.`
      );
    }
    imports.set(name, home);
    return name;
  });
}

const specifier = (path) => `../dist/${path.replace(/^src\//, '').replace(/\.ts$/, '.js')}`;
const quote = (name) => `'${name}'`;
const comment = (text, indent) =>
  text === undefined ? '' : `${indent}/** ${text.replaceAll('*/', String.raw`*\/`)} */\n`;

/** The attributes, writable properties and events of one element, as the framework names them. */
function propsOf(element, framework, types, imports, path) {
  const tag = quote(element.tagName);
  const properties = new Map(
    element.members.filter((m) => !m.readonly).map((member) => [member.name, member])
  );
  const attributes = element.attributes.filter(({ name }) => !GLOBAL_ATTRIBUTE.test(name));
  const props = new Map();
  const add = (key, type, description) => {
    if (!props.has(key)) props.set(key, { type, description });
  };
  const ofElement = (name) => `HTMLElementTagNameMap[${tag}][${quote(name)}]`;

  if (framework === 'solid') {
    for (const name of [...attributes.map((a) => a.name), ...properties.keys()]) {
      const property = solidProperty(name);
      if (properties.has(property)) {
        add(name, ofElement(property), properties.get(property).description);
      }
    }
    for (const [name, member] of properties) {
      add(`prop:${name}`, ofElement(name), member.description);
    }
    for (const { name, type, description } of attributes) {
      const boolean = type.text === 'boolean';
      // A boolean attribute is on when present, whatever its text says.
      add(`attr:${name}`, boolean ? "''" : type.text, description);
      if (boolean) add(`bool:${name}`, 'boolean', description);
    }
  } else {
    for (const [name, member] of properties) add(name, ofElement(name), member.description);
    for (const { name, type, description } of attributes) add(name, type.text, description);
  }

  for (const event of element.events) {
    const detail = resolveType(event.type.text, types, imports, path);
    const target = `HTMLElementTagNameMap[${tag}]`;
    const listener = `Listener<${target}, ${detail}>`;
    if (framework !== 'solid') {
      add(`on${event.name}`, listener);
      continue;
    }
    add(`on:${event.name}`, listener);
    // Solid's own types hold the handlers of the platform's events.
    if (!event.name.includes('-') && !['change', 'click', 'input'].includes(event.name)) {
      add(`on${event.name}`, listener);
    }
  }
  return props;
}

const HEADERS = {
  react: {
    module: 'react',
    imports: "import type { ClassAttributes, HTMLAttributes } from 'react';",
    helper: `type Tag<K extends keyof HTMLElementTagNameMap, Own> = Own &
  Omit<HTMLAttributes<HTMLElementTagNameMap[K]>, keyof Own> &
  ClassAttributes<HTMLElementTagNameMap[K]>;`,
  },
  preact: {
    module: 'preact',
    imports: "import type { HTMLAttributes } from 'preact';",
    helper: `type Tag<K extends keyof HTMLElementTagNameMap, Own> = Own &
  Omit<HTMLAttributes<HTMLElementTagNameMap[K]>, keyof Own>;`,
  },
  solid: {
    module: 'solid-js',
    imports: "import type { JSX as SolidJSX } from 'solid-js';",
    helper: `type Tag<K extends keyof HTMLElementTagNameMap, Own> = Own &
  Omit<SolidJSX.HTMLAttributes<HTMLElementTagNameMap[K]>, keyof Own>;`,
  },
};

function render(pkg, framework, modules, types) {
  const { module, imports: frameworkImports, helper } = HEADERS[framework];
  const name = exportName(framework, pkg);
  const imports = new Map();
  const elements = modules
    .flatMap(({ path, elements: list }) => list.map((element) => ({ path, element })))
    .filter(({ element }) => element.tagName.startsWith(PREFIX))
    .sort((a, b) => (a.element.tagName < b.element.tagName ? -1 : 1))
    .map(({ path, element }) => {
      const props = [...propsOf(element, framework, types, imports, path)]
        .map(
          ([key, { type, description }]) =>
            `${comment(description, '      ')}      ${quote(key)}?: ${type} | undefined;\n`
        )
        .join('');
      return `  ${quote(element.tagName)}: Tag<\n    ${quote(element.tagName)},\n    {\n${props}    }\n  >;\n`;
    });
  const byModule = new Map();
  for (const [type, path] of imports) byModule.set(path, [...(byModule.get(path) ?? []), type]);
  return [
    '// Generated by scripts/gen-element-manifests.mjs from the element declarations. Do not edit.',
    `// The default \`${PREFIX}\` tags of @statebloom/${pkg} in ${module} JSX. Import it for its types:`,
    `//   import type {} from '@statebloom/${pkg}/jsx/${framework}';`,
    frameworkImports,
    ...modules.map(({ path }) => `import type {} from '${specifier(path)}';`),
    ...[...byModule]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(
        ([path, names]) => `import type { ${names.sort().join(', ')} } from '${specifier(path)}';`
      ),
    '',
    'type Listener<E, Ev extends Event> = (event: Ev & { readonly currentTarget: E }) => void;',
    helper,
    '',
    `/** The props of each tag, for an application that registers them under another prefix. */`,
    `export interface ${name} {`,
    `${elements.join('')}}`,
    '',
    `declare module '${module}' {`,
    '  namespace JSX {',
    `    interface IntrinsicElements extends ${name} {}`,
    '  }',
    '}',
    '',
  ].join('\n');
}

/**
 * `Map<repo-relative path, text>` of one package's JSX entries. `modules` is the scan of its
 * sources; `types` maps each source path to the type declarations in it, as
 * `Map<name, { exported, alias }>`, `alias` being the right side of a type alias.
 */
export function renderJsxTypes(pkg, modules, types) {
  return new Map(
    JSX_FRAMEWORKS.map((framework) => [
      `packages/${pkg}/jsx/${framework}.d.ts`,
      render(pkg, framework, modules, types),
    ])
  );
}
