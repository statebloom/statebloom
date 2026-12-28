// `statebloom-templates` against the package sources: what the docs teach gives no finding, and each
// planted mistake gives one. The same fixtures run in a real install in create-statebloom-smoke.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkTemplates } from '../../packages/statebloom-lint-preset/templates/check.mjs';
import { rewriteTemplates } from '../../packages/statebloom-lint-preset/templates/rewrite.mjs';
import { codeBlocks } from '../lib/doc-code.mjs';
import {
  buildFindingsFixture,
  FIXTURE_FINDINGS_PATH,
  readmeFiles,
} from '../lib/template-diagnostics.mjs';
import { REPO_ROOT } from './lib.mjs';

const README = readFileSync(
  join(REPO_ROOT, 'packages/create-statebloom/template/README.md'),
  'utf8'
);

const CONFIG_DIR = join(REPO_ROOT, 'scripts/statebloom-guards/templates');
const CONFIG = readFileSync(join(CONFIG_DIR, 'tsconfig.json'), 'utf8').replaceAll(
  /^\s*\/\/.*$/gm,
  ''
);

let project: string;
beforeEach(() => {
  // Inside the repository, so that the packages' own dependencies are found.
  mkdirSync(join(REPO_ROOT, '.cache'), { recursive: true });
  project = mkdtempSync(join(REPO_ROOT, '.cache/templates-test-'));
});
afterEach(() => {
  rmSync(project, { force: true, recursive: true });
});

/** The findings in a project of `files`, as `line rule` per file, or with their message. */
function check(
  files: Readonly<Record<string, string>>,
  paths?: Readonly<Record<string, string[]>>,
  options: Readonly<Record<string, unknown>> = {}
) {
  for (const [path, source] of Object.entries(files)) {
    mkdirSync(dirname(join(project, path)), { recursive: true });
    writeFileSync(join(project, path), source);
  }
  writeFileSync(
    join(project, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: paths === undefined ? options : { ...options, paths },
      exclude: [],
      extends: relative(
        project,
        join(REPO_ROOT, 'scripts/statebloom-guards/templates/tsconfig.json')
      ),
      include: ['src/**/*.ts'],
    })
  );
  return checkTemplates(join(project, 'tsconfig.json')).findings.map(
    ({ file, line, message, rule }) => ({ file: relative(project, file), line, message, rule })
  );
}

const example = (template: string, before = ''): string =>
  `import { html, live, nothing } from '@statebloom/view';\nimport '@statebloom/ui';\nimport '@statebloom/ui/forms';\nimport '@statebloom/view/primitives';\nimport '@statebloom/view/table';\nimport '@statebloom/view/virtual-list';\n${before}export const example = () => html\`${template}\`;\nvoid live;\nvoid nothing;\n`;
const rulesOf = (template: string, before?: string): string[] =>
  check({ 'src/a.ts': example(template, before) }).map(({ rule }) => rule);

describe('what the scaffold README teaches', () => {
  it('gives no finding, and passes tsc', () => {
    expect(check(readmeFiles(README))).toEqual([]);
    const tsc = spawnSync(
      process.execPath,
      [join(REPO_ROOT, 'node_modules/typescript/bin/tsc'), '--noEmit', '-p', project],
      { encoding: 'utf8' }
    );
    // The sources of the packages have a check of their own.
    expect(tsc.stdout.split('\n').filter((line) => /^(?:src|\.cache)\//.test(line))).toEqual([]);
  });

  it('catches each mistake made with it, on its line, and nothing else', () => {
    const { expected, source } = buildFindingsFixture();
    const findings = check({ ...readmeFiles(README), [FIXTURE_FINDINGS_PATH]: source });
    expect(findings.map(({ file, line, rule }) => ({ file, line, rule }))).toEqual(expected);
  });
});

describe('the elements of the packages', () => {
  interface Manifest {
    modules: {
      declarations?: {
        attributes?: { name: string; type: { text: string } }[];
        events?: { name: string }[];
        tagName?: string;
      }[];
    }[];
  }
  const elements = ['ui', 'view'].flatMap((name) =>
    (
      JSON.parse(
        readFileSync(join(REPO_ROOT, `packages/${name}/custom-elements.json`), 'utf8')
      ) as Manifest
    ).modules.flatMap(({ declarations = [] }) =>
      declarations.filter(({ tagName }) => tagName !== undefined)
    )
  );
  const tags = elements.map(({ attributes = [], events = [], tagName }) => ({
    attributes: attributes.map(({ name }) => name),
    events: events.map(({ name }) => name),
    tagName: tagName!,
  }));

  it('take every attribute and event of their manifest, and no other', () => {
    expect(tags.length).toBeGreaterThan(40);
    // The text of the attribute is not the question here: `&` keeps the check from reading it.
    const known = tags.map(
      ({ attributes, events, tagName }) =>
        `<${tagName} ${attributes.map((name) => `${name}="&amp;"`).join(' ')} ${events
          .map((name) => `@${name}=\${() => {}}`)
          .join(' ')}></${tagName}>`
    );
    const unknown = tags.map(
      ({ tagName }) => `<${tagName} zz="x" .zz=\${1} @zz=\${() => {}}></${tagName}>`
    );
    const findings = check({
      'src/known.ts': example(known.join('\n')),
      'src/unknown.ts': example(unknown.join('\n')),
    });
    expect(findings.filter(({ file }) => file === 'src/known.ts')).toEqual([]);
    expect(
      findings
        .filter(({ file }) => file === 'src/unknown.ts')
        .map(({ message }) => message.split('.')[0])
    ).toEqual(
      tags.flatMap(({ tagName }) => [
        `Unknown attribute 'zz' on <${tagName}>`,
        `Unknown property '`,
        `Unknown event '@zz' on <${tagName}>`,
      ])
    );
  });
});

describe('a value', () => {
  it('keeps what TypeScript narrowed around the template', () => {
    expect(
      check({
        'src/a.ts': `import { html, nothing } from '@statebloom/view';
import '@statebloom/ui';
export class View {
  label: string | undefined;
  rows: readonly string[] | undefined;
  render() {
    return this.label === undefined
      ? nothing
      : html\`<sb-button label=\${this.label}>\${
          this.rows === undefined ? nothing : html\`<sb-input .value=\${this.rows.join()}></sb-input>\`
        }</sb-button>\`;
  }
}
`,
      })
    ).toEqual([]);
  });

  it.each([
    ['an event handler', '<button @click=${() => String(html`<p>Saved</p>`)}>Save</button>'],
    ['a property', '<sb-empty-state .action=${html`<sb-button></sb-button>`}></sb-empty-state>'],
    [
      'a ternary in a property',
      '<sb-empty-state .action=${Math.random() ? html`<b>x</b>` : nothing}></sb-empty-state>',
    ],
  ])('can hold a template, in %s', (_place, template) => {
    expect(rulesOf(template)).toEqual([]);
  });

  it('has a wrong binding in a template inside it reported once, at its own place', () => {
    expect(
      check({
        'src/a.ts': example(
          '<sb-empty-state .action=${html`\n<sb-button zz="x"></sb-button>`}></sb-empty-state>'
        ),
      }).map(({ line, message }) => ({ line, message }))
    ).toEqual([{ line: 8, message: "Unknown attribute 'zz' on <sb-button>." }]);
  });

  it('can be nothing, a directive, or live() around a value of the right type', () => {
    expect(
      rulesOf(
        "<sb-input label=${nothing} .value=${live('a')}></sb-input><input .checked=${live(true)} title=${nothing} />"
      )
    ).toEqual([]);
    expect(rulesOf('<sb-input .value=${live(5)}></sb-input>')).toEqual(['wrong-type']);
  });

  it('binds the property behind an attribute of an element without a declaration', () => {
    const overlays = "import '@statebloom/view/overlays';\n";
    expect(
      rulesOf(
        "<sb-menu .placement=${'top-end'}></sb-menu><sb-context-menu .placement=${'top'}></sb-context-menu><sb-tooltip .placement=${'left'}></sb-tooltip><sb-popover .align=${'end'}></sb-popover><sb-toaster .duration=${'off'}></sb-toaster><sb-resizable .decreaseLabel=${'Less'} .increaseLabel=${'More'}></sb-resizable>",
        overlays
      )
    ).toEqual([]);
    expect(rulesOf("<sb-menu .placement=${'up'}></sb-menu>", overlays)).toEqual(['wrong-type']);
  });

  it('gives a handler the type of its event', () => {
    expect(
      rulesOf('<sb-pagination @page-change=${(event) => event.detail.pge}></sb-pagination>')
    ).toEqual(['wrong-type']);
    // An event of an element inside it.
    expect(rulesOf('<div @page-change=${(event) => event.detail.page}></div>')).toEqual([]);
    expect(rulesOf('<div @page-chnage=${() => {}}></div>')).toEqual(['unknown-event']);
  });

  it('is checked in a component that is in the tag map itself', () => {
    const [clean, wrong] = ['color.set(event.detail.page)', 'color.set(event.detail.pge)'].map(
      (body) =>
        check({
          'src/a.ts': `import { defineView, html, signal, type ElementOf } from '@statebloom/view';
import '@statebloom/ui';
export const Picker = defineView({
  tag: 'my-picker',
  props: { value: '' },
  state: () => ({ color: signal(0) }),
  template: ({ color }, { value }) =>
    html\`<input .value=\${value()} /><sb-pagination @page-change=\${(event) => ${body}}></sb-pagination>\`,
});
declare global { interface HTMLElementTagNameMap { 'my-picker': ElementOf<typeof Picker> } }
`,
        }).map(({ rule }) => rule)
    );
    expect(clean).toEqual([]);
    expect(wrong).toEqual(['wrong-type']);
  });
});

describe('a form control written with defineView', () => {
  const rulesFor = (attributes: string): string[] =>
    check({
      'src/rating.ts': `import { defineView, html, type ElementOf } from '@statebloom/view';
import { formValue } from '@statebloom/view/forms';
export const Rating = defineView({
  tag: 'my-rating',
  props: { label: '' },
  formAssociated: formValue({ default: 0 }),
  state: () => ({}),
  template: () => html\`<p></p>\`,
});
declare global { interface HTMLElementTagNameMap { 'my-rating': ElementOf<typeof Rating> } }
`,
      'src/use.ts': `import { html } from '@statebloom/view';\nimport './rating.js';\nexport const a = html\`<my-rating ${attributes}></my-rating>\`;\n`,
    }).map(({ rule }) => rule);

  it('has the attributes and the properties of a form control', () => {
    expect(
      rulesFor(
        'label="Service" name="service" value="3" required disabled .value=${4} .defaultValue=${2}'
      )
    ).toEqual([]);
    expect(rulesFor('value="many"')).toEqual(['wrong-type']);
    expect(rulesFor('.value=${"4"}')).toEqual(['wrong-type']);
    expect(rulesFor('requird')).toEqual(['unknown-attribute']);
  });
});

describe('a component with a shadow root', () => {
  it('has its slots and parts checked as any markup', () => {
    const [clean, wrong] = ['part="body"', 'part=${5}'].map((part) =>
      check({
        'src/panel.ts': `import { defineView, html } from '@statebloom/view';
import { shadowRoot } from '@statebloom/view/shadow';
defineView({
  tag: 'my-panel',
  shadow: shadowRoot({ styles: ':host { display: block }' }),
  state: () => ({}),
  template: (_state, { content }) =>
    html\`<div ${part} @slotchange=\${() => {}}><slot name="title" @slotchange=\${() => {}}></slot>\${content}</div>
      <p .hiden=\${true} slott="x"></p>\`,
});
`,
      }).map(({ rule }) => rule)
    );
    expect(clean).toEqual(['unknown-property', 'unknown-attribute']);
    expect(wrong).toEqual(['unknown-property', 'unknown-attribute']);
  });
});

describe('the props of a component', () => {
  // The forms packages/view/README.md documents.
  const volume = `import {
  defineView,
  enumProp,
  html,
  type ElementOf,
  type ViewPropDeclaration,
} from '@statebloom/view';
export const Volume = defineView({
  tag: 'my-volume',
  props: {
    label: 'Volume',
    level: { default: 50, validate: (v) => v >= 0 && v <= 100 },
    status: enumProp(['active', 'inactive'] as const, 'active'),
    limit: { default: 10, attribute: 'max-limit', reflect: true } satisfies ViewPropDeclaration<number>,
    stepSize: { default: 1, attribute: 'step', validate: (v) => v > 0 },
    range: { default: 0, parse: (raw) => Number(raw.split('-')[0]) },
    muted: false,
  },
  state: () => ({}),
  template: () => html\`<p></p>\`,
});
declare global { interface HTMLElementTagNameMap { 'my-volume': ElementOf<typeof Volume> } }
`;
  const use = (attributes: string) =>
    check({
      'src/use.ts': `import { html } from '@statebloom/view';\nimport './volume.js';\nexport const a = html\`<my-volume ${attributes}></my-volume>\`;\n`,
      'src/volume.ts': volume,
    }).map(({ message }) => /^.*? on <my-volume>/.exec(message)?.[0]);

  it('are attributes in every form a prop can be declared', () => {
    expect(
      use('label="x" level="5" status="inactive" max-limit="3" step="2" range="3-9" muted')
    ).toEqual([]);
    expect(use('?muted=${true} .stepSize=${2} max-limit=${3} status=${"active"}')).toEqual([]);
  });

  it('refuse another name and another value in every form', () => {
    expect(use('limit="3" step-size="2" levle="5"')).toEqual([
      "Unknown attribute 'limit' on <my-volume>",
      "Unknown attribute 'step-size' on <my-volume>",
      "Unknown attribute 'levle' on <my-volume>",
    ]);
    expect(use('level="loud" status="actve" max-limit="x" step="x" muted="false"')).toEqual([
      "'level' on <my-volume>",
      "'status' on <my-volume>",
      "'max-limit' on <my-volume>",
      "'step' on <my-volume>",
      "'muted' on <my-volume>",
    ]);
  });
});

describe('markup', () => {
  it('is read as HTML reads it', () => {
    expect(
      rulesOf(`<!-- <sb-nope> \${1} --><SB-BUTTON LABEL='a > b' variant=outline></SB-BUTTON>
<textarea><sb-nope></textarea>
<svg viewBox="0 0 1 1"><linearGradient id="g"></linearGradient><foreignObject><p foo></p></foreignObject></svg>
<p aria-label="x" data-anything="y" hidden>1 < 2</p>`)
    ).toEqual(['unknown-attribute']);
  });

  it('has no check for the attributes of MathML, and one again after it', () => {
    const math = `<math display="block"><mi mathvariant="\${'normal'}">x</mi></math>`;
    expect(
      check({ 'src/a.ts': example(`${math}<p zz1></p>`) }).map(({ message }) => message)
    ).toEqual([expect.stringContaining("'zz1' on <p>")]);
  });

  it.each(['<!-- a --!>', '<!-->', '<!--->', '<style></STYLE>'])(
    'goes on where HTML ends %s',
    (text) => {
      expect(rulesOf(`${text}<p foo></p>`)).toEqual(['unknown-attribute']);
    }
  );

  it('can be exempt from a finding', () => {
    expect(
      check({
        'src/a.ts': `import { html } from '@statebloom/view';
// statebloom-templates-ignore: the element comes from a script of the host page
export const a = html\`<host-widget></host-widget>\`;
export const b = html\`<host-widget></host-widget>\`;
`,
      }).map(({ line }) => line)
    ).toEqual([4]);
  });
});

describe('a line end other than a line feed', () => {
  const wrong = 'export const a = html`<sb-button zz="x"></sb-button>`;\n';
  const head = "import { html } from '@statebloom/view';\nimport '@statebloom/ui';\n";

  it.each([
    ['a U+2028 in a string', `export const s = '\u2028';\n${wrong}`, 5],
    ['a U+2029 in a comment', `// a\u2029b\n${wrong}`, 5],
    ['a lone carriage return', `export const s = 'x';\r${wrong}`, 4],
  ])('does not hide what is below %s', (_what, body, line) => {
    expect(
      check({ 'src/a.ts': head + body }).map((finding) => [finding.line, finding.rule])
    ).toEqual([[line, 'unknown-attribute']]);
  });

  it('keeps the ignore comment on the line above its finding', () => {
    expect(
      check({
        'src/a.ts': `${head}export const s = '\u2028';\n// statebloom-templates-ignore\n${wrong}`,
      })
    ).toEqual([]);
  });

  it('counts a carriage return with a line feed once, and keeps the column', () => {
    check({ 'src/a.ts': (head + wrong).replaceAll('\n', '\r\n') });
    expect(
      checkTemplates(join(project, 'tsconfig.json')).findings.map(({ column, line }) => ({
        column,
        line,
      }))
    ).toEqual([{ column: wrong.indexOf('zz') + 1, line: 3 }]);
  });
});

describe('a module that is not imported', () => {
  const card = `declare global { interface HTMLElementTagNameMap { 'my-card': HTMLElement } }\nexport const card = 1;\n`;
  const use = (line: string) => ({
    'src/$$other.ts': 'export const other = 1;\n',
    'src/card.ts': card,
    'src/index.ts': "export { card } from './card.js';\n",
    'src/other.ts': 'export const other = 1;\n',
    'src/use.ts': `import { html } from '@statebloom/view';\n${line}\nexport const a = html\`<my-card></my-card>\`;\n`,
  });

  it.each([
    ['nothing', '', ['missing-import']],
    ['only its types', "import type { card } from './card.js';", ['missing-import']],
    [
      'only a type, by name',
      "import { type card } from './card.js';\nexport type C = typeof card;",
      ['missing-import'],
    ],
    ['a type and a value', "import { type card, card as c } from './card.js';\nvoid c;", []],
    ['a value named type', "import { type as t } from './card.js';", []],
    ['a re-export of its types', "export type { card } from './card.js';", ['missing-import']],
    [
      'a re-export of a type, by name',
      "export { type card } from './card.js';",
      ['missing-import'],
    ],
    ['a re-export', "export { card } from './card.js';", []],
    ['the module', "import './card.js';", []],
    ['a module that exports it', "import './index';", []],
    ['the module, later', "export const load = () => import('./card.js');", []],
    ['it through an alias', "import '@app/card';", []],
    ['another module through an alias', "import '@app/other';", ['missing-import']],
    ['one with a $ in its name through an alias', "import '@app/$$other';", ['missing-import']],
  ])('is judged when a file imports %s', (_what, line, rules) => {
    const packages = JSON.parse(CONFIG).compilerOptions.paths as Record<string, string[]>;
    const paths = Object.fromEntries(
      Object.entries(packages).map(([name, [target]]) => [name, [join(CONFIG_DIR, target!)]])
    );
    expect(check(use(line), { ...paths, '@app/*': ['./src/*'] }).map(({ rule }) => rule)).toEqual(
      rules
    );
  });

  it.each([
    ["import { type card } from './card.js';\nexport type C = typeof card;"],
    ["export { type card } from './card.js';"],
  ])('keeps %s as an import under verbatimModuleSyntax', (line) => {
    const packages = JSON.parse(CONFIG).compilerOptions.paths as Record<string, string[]>;
    const paths = Object.fromEntries(
      Object.entries(packages).map(([name, [target]]) => [name, [join(CONFIG_DIR, target!)]])
    );
    expect(check(use(line), paths, { verbatimModuleSyntax: true })).toEqual([]);
  });
});

it('reports a circular type at the name of a template function as unchecked', () => {
  const findings = check({
    'src/a.ts': `import { html, nothing } from '@statebloom/view';
export const tree = (depth: number) => html\`<p>\${depth > 0 ? tree(depth - 1) : nothing}</p>\`;
`,
  });
  expect(findings.map(({ line, rule }) => ({ line, rule }))).toEqual([
    { line: 2, rule: 'unchecked' },
  ]);
});

it('never passes a project that tsc did not check', () => {
  expect(() =>
    check({ 'src/a.ts': example('<sb-buton></sb-buton>'), 'src/broken.ts': 'export const = 1;\n' })
  ).toThrow(/tsc did not check the types[\s\S]*broken\.ts/);
});

it('keeps every line where it is', () => {
  const source = 'a(html`\n<p\n  id=${1}\n>\n</p>`);\n';
  const start = source.indexOf('html');
  const string = { end: source.lastIndexOf('`') + 1, start: source.indexOf('`') };
  const { text } = rewriteTemplates(source, {
    lives: [],
    strings: [string],
    templates: [{ end: string.end, start, foreign: false }],
    values: [{ end: source.indexOf('}') + 1, start: source.indexOf('$') }],
  });
  expect(text).not.toBe(source);
  expect(text.split('\n')).toHaveLength(source.split('\n').length);
});

it('reads the code blocks of Markdown, doc comments and docs pages', () => {
  const blocks = codeBlocks(
    [
      '```ts',
      'const a = 1;',
      '```',
      '/**',
      ' * ```html',
      ' * <p></p>',
      ' *',
      ' * ```',
      ' */',
      '<CodeBlock lang="ts" code={`const b = html\\`<i>\\${c}</i>\\`;`} />',
    ].join('\n')
  );
  expect(blocks).toEqual([
    { code: 'const a = 1;\n', lang: 'ts', line: 2 },
    { code: '<p></p>\n\n', lang: 'html', line: 6 },
    { code: 'const b = html`<i>${c}</i>`;', lang: 'ts', line: 10 },
  ]);
});
