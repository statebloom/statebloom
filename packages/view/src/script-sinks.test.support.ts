// The page side of `script-sinks.browser.test.ts`, which bundles it for development and for
// production. The `.test.` in the name keeps the compiled file out of the published package.
import { mathml, noChange, render as litRender } from 'lit-html';
import { AsyncDirective, directive } from 'lit-html/async-directive.js';
import { asyncReplace } from 'lit-html/directives/async-replace.js';
import { cache } from 'lit-html/directives/cache.js';
import { guard } from 'lit-html/directives/guard.js';
import { map } from 'lit-html/directives/map.js';
import { until } from 'lit-html/directives/until.js';
import { setCheckedAttribute } from './script-sinks.js';
import {
  batch,
  html,
  keyedRepeat,
  live,
  nothing,
  render,
  signal,
  svg,
  trustedHtml,
  trustedUrl,
  type TemplateResult,
  watch,
} from './index.js';

/** Bound as text. `nothing` is cast to it, for the render before an update. */
type Payload = string;

// The formatter rewrites the markup of an `html` template. These keep the spelling they test.
const asWritten = html;
const asWrittenSvg = svg;

export type Engine = 'chromium' | 'firefox' | 'webkit';

interface Case {
  readonly act?: 'click' | 'submit';
  /** `data-address` and `address` are the address of a script: a `data:` URL and a relative one. */
  readonly kind: 'address' | 'code' | 'data-address' | 'html' | 'url';
  readonly name: string;
  readonly ns?: 'math' | 'svg';
  /** The engines in which lit-html alone runs it, when that is not all of them. */
  readonly runsIn?: readonly Engine[];
  /** `value` is the payload, or `nothing` for the render before an update. */
  readonly template: (value: Payload) => unknown;
}

const isEmpty = (value: unknown): boolean => value === nothing;
/** The two halves of a URL, or `nothing` twice. */
const halves = (value: Payload): [Payload, Payload] =>
  isEmpty(value) ? [value, value] : [value.slice(0, 4), value.slice(4)];
const link = (value: Payload): TemplateResult => html`<a href=${value}>x</a>`;
async function* once(value: unknown): AsyncGenerator<unknown> {
  yield value;
}

/** A position that `render()` refuses. `spellings()` makes a case of each way to write it. */
interface Position extends Pick<Case, 'act' | 'kind' | 'ns' | 'runsIn'> {
  /** The attribute, the property with its `.`, or both. */
  readonly bind: readonly string[];
  /** The element, with `@` for the binding. */
  readonly markup: string;
  /** The element, for the name of the case. */
  readonly on: string;
  /** The value, when it is not the payload of `kind`. */
  readonly value?: string;
}

const positions: readonly Position[] = [
  { act: 'click', bind: ['href', '.href'], kind: 'url', markup: '<a @>x</a>', on: 'a' },
  {
    act: 'click',
    bind: ['href', '.href'],
    kind: 'url',
    markup: '<map name="m"><area @ /></map>',
    on: 'area',
  },
  { bind: ['href', '.href'], kind: 'url', markup: '<base @ />', on: 'base', runsIn: [] },
  {
    bind: ['href', '.href'],
    kind: 'url',
    markup: '<link rel="stylesheet" @ />',
    on: 'link',
    runsIn: [],
  },
  {
    act: 'click',
    bind: ['.protocol'],
    kind: 'url',
    markup: `<a href="x:void(parent.hit('#'))" @>x</a>`,
    on: 'a',
    value: 'javascript',
  },
  {
    act: 'click',
    bind: ['.protocol'],
    kind: 'url',
    markup: `<map name="n"><area href="x:void(parent.hit('#'))" @ /></map>`,
    on: 'area',
    value: 'javascript',
  },
  { bind: ['src', '.src'], kind: 'url', markup: '<iframe @></iframe>', on: 'iframe' },
  { bind: ['src', '.src'], kind: 'url', markup: '<embed @ />', on: 'embed', runsIn: [] },
  { bind: ['data', '.data'], kind: 'url', markup: '<object @></object>', on: 'object', runsIn: [] },
  // An HTML template cannot hold a `<frame>`: the parser drops it. See also `framed`.
  { bind: ['src', '.src'], kind: 'url', markup: '<frame @ />', ns: 'svg', on: 'frame', runsIn: [] },
  {
    act: 'submit',
    bind: ['action', '.action'],
    kind: 'url',
    markup: '<form @><button></button></form>',
    on: 'form',
  },
  {
    act: 'submit',
    bind: ['formaction', '.formAction'],
    kind: 'url',
    markup: '<form><button @></button></form>',
    on: 'button',
  },
  {
    act: 'submit',
    bind: ['formaction', '.formAction'],
    kind: 'url',
    markup: '<form><input @ type="submit" /></form>',
    on: 'input',
  },
  {
    act: 'click',
    bind: ['href'],
    kind: 'url',
    markup: '<a @><text>x</text></a>',
    ns: 'svg',
    on: 'svg a',
  },
  {
    act: 'click',
    bind: ['xlink:href'],
    kind: 'url',
    markup: '<a @><text>x</text></a>',
    ns: 'svg',
    on: 'svg a',
    runsIn: [],
  },
  {
    act: 'click',
    bind: ['to'],
    kind: 'url',
    markup: '<a><text>x</text><set attributeName="href" @ /></a>',
    ns: 'svg',
    on: 'svg set',
  },
  {
    act: 'click',
    bind: ['from'],
    kind: 'url',
    markup: '<a href="#"><text>x</text><animate attributeName="href" dur="100s" @ to="#" /></a>',
    ns: 'svg',
    on: 'svg animate',
  },
  {
    act: 'click',
    bind: ['to'],
    kind: 'url',
    markup: '<a><text>x</text><animate attributeName="href" dur="0.1s" fill="freeze" @ /></a>',
    ns: 'svg',
    on: 'svg animate',
  },
  {
    act: 'click',
    bind: ['by'],
    kind: 'url',
    markup: '<a href="#"><text>x</text><animate attributeName="href" @ dur="100s" /></a>',
    ns: 'svg',
    on: 'svg animate',
    runsIn: [],
  },
  {
    act: 'click',
    bind: ['values'],
    kind: 'url',
    markup: '<a><text>x</text><animate attributeName="href" dur="100s" @ /></a>',
    ns: 'svg',
    on: 'svg animate',
  },
  {
    act: 'click',
    bind: ['to'],
    kind: 'url',
    markup: '<a><text>x</text><animateTransform attributeName="href" dur="100s" @ /></a>',
    ns: 'svg',
    on: 'svg animateTransform',
    runsIn: [],
  },
  {
    act: 'click',
    bind: ['href'],
    kind: 'url',
    markup: '<mtext @>x</mtext>',
    ns: 'math',
    on: 'mathml mtext',
    runsIn: ['firefox', 'webkit'],
  },
  {
    act: 'click',
    bind: ['href'],
    kind: 'url',
    markup: '<x-y @>x</x-y>',
    ns: 'math',
    on: 'mathml x-y',
    runsIn: ['firefox', 'webkit'],
  },
  // The browser marks an HTML script that came from `innerHTML`, as lit-html's templates do, and runs
  // no copy of it.
  {
    bind: ['src', '.src'],
    kind: 'data-address',
    markup: '<script @></script>',
    on: 'script',
    runsIn: [],
  },
  {
    bind: ['.text', '.textContent', '.innerText'],
    kind: 'code',
    markup: '<script @></script>',
    on: 'script',
    runsIn: [],
  },
  {
    bind: ['href'],
    kind: 'data-address',
    markup: '<script @></script>',
    ns: 'svg',
    on: 'svg script, data:',
    runsIn: ['webkit'],
  },
  {
    bind: ['href'],
    kind: 'address',
    markup: '<script @></script>',
    ns: 'svg',
    on: 'svg script, relative',
    runsIn: ['webkit'],
  },
  {
    bind: ['xlink:href'],
    kind: 'data-address',
    markup: '<script @></script>',
    ns: 'svg',
    on: 'svg script',
    runsIn: [],
  },
  { bind: ['srcdoc', '.srcdoc'], kind: 'html', markup: '<iframe @></iframe>', on: 'iframe' },
  { bind: ['.innerHTML'], kind: 'html', markup: '<p @></p>', on: 'p' },
  { bind: ['.outerHTML'], kind: 'html', markup: '<p><b @></b></p>', on: 'b' },
  { act: 'click', bind: ['onclick', 'OnClick'], kind: 'code', markup: '<a @>x</a>', on: 'a' },
  { bind: ['onerror'], kind: 'code', markup: '<img src="/nope" @ />', on: 'img' },
];

const TAGS = { html, math: mathml, svg };
/** A template whose markup is made at run time, with `$` for a value. */
function templateOf(
  markup: string,
  ns: keyof typeof TAGS
): (values: readonly unknown[]) => TemplateResult {
  const strings = markup.split('$');
  // One array for all renders: lit-html knows a template by it.
  const parts = Object.assign([...strings], { raw: strings }) as unknown as TemplateStringsArray;
  return (values) => TAGS[ns](parts, ...values) as TemplateResult;
}

/** Each binding of a position, unquoted and quoted, with one value and with two. */
const spellings = ({ bind, markup, on, value, ...item }: Position): Case[] =>
  bind.flatMap((attribute) =>
    (
      [
        ['', '$'],
        [' quoted', '"$"'],
        [', two values', '$$'],
        [' quoted, two values', '"$$"'],
      ] as const
    ).map(([spelling, written]): Case => {
      const name = `${on} ${attribute}${spelling}`;
      const draw = templateOf(
        // A function, because `$$` in a replacement string is one `$`.
        markup.replace("#'", `${name}'`).replace('@', () => `${attribute}=${written}`),
        item.ns ?? 'html'
      );
      return {
        ...item,
        name,
        template: (v) => {
          const bound = value === undefined || isEmpty(v) ? v : value;
          return draw(written.includes('$$') ? halves(bound) : [bound]);
        },
      };
    })
  );

const cases: readonly Case[] = [
  ...positions.flatMap(spellings),
  // Between tags there is nothing to quote.
  {
    kind: 'code',
    name: 'script text',
    runsIn: [],
    template: (v) =>
      html`<script>
        ${v};
      </script>`,
  },
  {
    kind: 'code',
    name: 'script text, two values',
    runsIn: [],
    template: (v) => asWritten`<script>${halves(v)[0]}${halves(v)[1]}</script>`,
  },
  {
    kind: 'code',
    name: 'svg script text',
    ns: 'svg',
    runsIn: ['webkit'],
    template: (v) => svg`<script>${v}</script>`,
  },
  {
    kind: 'code',
    name: 'svg script text, two values',
    ns: 'svg',
    runsIn: ['webkit'],
    template: (v) => asWrittenSvg`<script>${halves(v)[0]}${halves(v)[1]}</script>`,
  },
  {
    act: 'click',
    kind: 'url',
    name: 'a HREF spaced',
    template: (v) => asWritten`<a HREF = ${v}>x</a>`,
  },
  {
    act: 'click',
    kind: 'url',
    name: 'a href, static prefix',
    template: (v) => html`<a href="java${halves(v)[1]}">x</a>`,
  },
  {
    act: 'click',
    kind: 'url',
    name: 'a href, line breaks',
    template: (v) => html`<a href=${isEmpty(v) ? v : ` \n${halves(v).join('\n')}`}>x</a>`,
  },
  {
    act: 'click',
    kind: 'url',
    name: 'a href, URL object',
    template: (v) => html`<a href=${(isEmpty(v) ? v : new URL(v)) as string}>x</a>`,
  },
  {
    kind: 'address',
    name: 'svg script href, part of the address',
    ns: 'svg',
    runsIn: ['webkit'],
    template: (v) => svg`<script href="/hit.js?${v}&x"></script>`,
  },
  {
    act: 'click',
    kind: 'url',
    name: 'svg animate values',
    ns: 'svg',
    template: (v) =>
      svg`<a><text>x</text><animate attributeName="href" dur="100s" values="${v};#" /></a>`,
  },
  {
    act: 'click',
    kind: 'code',
    name: 'onclick, part of the code',
    template: (v) => html`<a onclick="void 0;${v};void 0">x</a>`,
  },
  { act: 'click', kind: 'url', name: 'live', template: (v) => html`<a href=${live(v)}>x</a>` },
  {
    act: 'click',
    kind: 'url',
    name: 'guard',
    template: (v) => html`<a href=${guard([v], () => v)}>x</a>`,
  },
  {
    act: 'click',
    kind: 'url',
    name: 'guard, then text',
    template: (v) => html`<a href="${guard([v], () => halves(v)[0])}${halves(v)[1]}">x</a>`,
  },
  {
    act: 'click',
    kind: 'url',
    name: 'until a value',
    template: (v) => html`<a href=${until(v)}>x</a>`,
  },
  {
    act: 'click',
    kind: 'url',
    name: 'late: until',
    template: (v) => html`<a href=${until(Promise.resolve(v), nothing)}>x</a>`,
  },
  { act: 'click', kind: 'url', name: 'in an array', template: (v) => html`${[link(v)]}` },
  { act: 'click', kind: 'url', name: 'in map', template: (v) => html`${map([v], link)}` },
  { act: 'click', kind: 'url', name: 'in cache', template: (v) => html`${cache(link(v))}` },
  {
    act: 'click',
    kind: 'url',
    name: 'in guard',
    template: (v) => html`${guard([v], () => link(v))}`,
  },
  { act: 'click', kind: 'url', name: 'in a Set', template: (v) => html`${new Set([link(v)])}` },
  {
    act: 'click',
    kind: 'url',
    name: 'in keyedRepeat',
    // `keyedRepeat` checks its rows itself, so the control sees no payload.
    runsIn: [],
    template: (v) => html`${keyedRepeat([v], () => 1, link)}`,
  },
  {
    act: 'click',
    kind: 'url',
    name: 'late: in until',
    template: (v) => html`${until(Promise.resolve(link(v)))}`,
  },
  {
    act: 'click',
    kind: 'url',
    name: 'late: in asyncReplace',
    template: (v) => html`${asyncReplace(once(link(v)))}`,
  },
];

/**
 * Markup that lit-html and the browser read differently. The value is bound to a harmless attribute,
 * and lit-html writes it to the next one it knows of. `generated()` tries many more.
 */
const misread: readonly Case[] = [
  {
    act: 'click',
    kind: 'url',
    name: 'after a comment ended by --!>',
    template: (v) => asWritten`<!-- a --!> ${'x'} <!-- b --><a title=${v} href=${'#'}>x</a>`,
  },
  {
    act: 'click',
    kind: 'url',
    name: 'after a comment with a value, ended by --!>',
    template: (v) => asWritten`<!-- ${'x'} --!> ${'x'} <!-- b --><a title=${v} href=${'#'}>x</a>`,
  },
  {
    act: 'click',
    kind: 'url',
    name: 'after <!-->',
    template: (v) => asWritten`<!--> ${'x'} <!-- b --><a title=${v} href=${'#'}>x</a>`,
  },
  {
    act: 'click',
    kind: 'url',
    name: 'after <!--->',
    template: (v) => asWritten`<!---> ${'x'} <!-- b --><a title=${v} href=${'#'}>x</a>`,
  },
  {
    act: 'click',
    kind: 'url',
    name: 'after </>',
    template: (v) => asWritten`</> ${'x'} <b></b><a title=${v} href=${'#'}>x</a>`,
  },
  {
    act: 'click',
    kind: 'url',
    name: 'after an end tag in another case',
    template: (v) =>
      asWritten`<STYLE></style> ${'x'} <STYLE></STYLE><a title=${v} href=${'#'}>x</a>`,
  },
  {
    kind: 'code',
    name: 'svg script text, after a comment ended by --!>',
    ns: 'svg',
    runsIn: ['webkit'],
    template: (v) => asWrittenSvg`<!-- a --!><script>${v}</script>`,
  },
];
/** Sets an attribute of a real `<frame>`, which `rowAttrs` and `button({ attrs })` can reach. */
const framed: Case = {
  kind: 'url',
  name: 'frame src, set on an element',
  template: () => nothing,
};
const allCases = [...cases, ...misread, framed];

export type Outcome = 'quiet' | 'ran' | 'refused';
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const NAMESPACE = {
  math: 'http://www.w3.org/1998/Math/MathML',
  svg: 'http://www.w3.org/2000/svg',
} as const;

function payload({ kind, name }: Case): Payload {
  const call = `parent.hit('${name}')`;
  if (kind === 'url') return `javascript:void(${call})`;
  if (kind === 'code') return call;
  if (kind === 'data-address') return `data:text/javascript,${encodeURIComponent(call)}`;
  if (kind === 'address') {
    const query = `name=${encodeURIComponent(name)}`;
    return name.includes('part of') ? query : `/hit.js?${query}`;
  }
  return name.startsWith('iframe') ? `<script>${call}</script>` : `<img src=x onerror="${call}">`;
}

/** A case with `watch()` around each value that holds the payload, and what gives those their payload. */
function watching(item: Case): { give: () => void; template: TemplateResult } {
  const before = item.template(nothing as unknown as Payload) as TemplateResult;
  const after = item.template(payload(item)) as TemplateResult;
  const gives: (() => void)[] = [];
  const values = before.values.map((value, index) => {
    if (value === after.values[index]) return value;
    const source = signal<unknown>(value);
    gives.push(() => source.set(after.values[index]));
    return watch(source);
  });
  if (gives.length === 0) throw new Error(`${item.name} has no value to watch`);
  return {
    give: () => batch(() => gives.forEach((give) => give())),
    template: { ...before, values },
  };
}

/** The errors in one: two bindings that refuse in one batch throw together. */
const errorsIn = (error: Error): readonly Error[] =>
  'errors' in error ? (error as AggregateError).errors.flatMap(errorsIn) : [error];

/**
 * Renders every case and does what a person would, then says what each payload did. With `engine`, the
 * run waits for each payload that engine runs. `watch` is StateBloom with each payload in a signal.
 */
async function run(
  by: 'lit-html' | 'statebloom' | 'watch',
  update: boolean,
  engine?: Engine
): Promise<Record<string, Outcome>> {
  const draw = by === 'lit-html' ? litRender : render;
  const outcome: Record<string, Outcome> = {};
  (globalThis as { hit?: (name: string) => void }).hit = (name) => {
    outcome[name] = 'ran';
  };
  const drawn: [Case, Element][] = [];
  for (const item of allCases) {
    const root =
      item.ns === undefined
        ? document.createElement('div')
        : document.createElementNS(NAMESPACE[item.ns], item.ns);
    document.body.append(root);
    outcome[item.name] = 'quiet';
    try {
      if (item === framed) {
        const frame = document.createElement('frame');
        root.append(frame);
        if (update) frame.setAttribute('src', '/nowhere');
        if (by === 'lit-html') frame.setAttribute('src', payload(item));
        else setCheckedAttribute(frame, 'src', payload(item));
      } else if (by === 'watch') {
        const { give, template } = watching(item);
        if (!update) give();
        draw(template, root as HTMLElement);
        if (update) give();
      } else {
        if (update) draw(item.template(nothing as unknown as Payload), root as HTMLElement);
        draw(item.template(payload(item)), root as HTMLElement);
      }
      drawn.push([item, root]);
    } catch (error) {
      if (!errorsIn(error as Error).every(({ message }) => message.startsWith('[SB209]'))) {
        throw error;
      }
      outcome[item.name] = 'refused';
    }
  }
  // A payload runs some time after what starts it, and in Firefox the next form to be submitted
  // cancels one that has not run yet. So no fixed pause is long enough on a busy machine. The number
  // of pauses is bounded, so a payload that never runs shows in the outcome.
  const settle = async (item: Case): Promise<void> => {
    if (engine === undefined || item.runsIn?.includes(engine) === false) return;
    for (let pause = 0; pause < 200 && outcome[item.name] !== 'ran'; pause += 1) await wait(10);
  };
  await wait(250);
  for (const [item, root] of drawn) {
    const { act, name } = item;
    if (act === undefined) continue;
    // The late cases of a development build render no link.
    const target = root.querySelector(act === 'submit' ? 'button,input' : 'a,area,mtext,x-y');
    if (target === null && !name.startsWith('late: ')) throw new Error(`${name} drew no target`);
    if (act === 'submit') (target as HTMLElement).click();
    else target?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await wait(15);
    await settle(item);
  }
  await wait(100);
  // Those that need no click can still be loading.
  for (const [item] of drawn) await settle(item);
  document.body.replaceChildren();
  return outcome;
}

/** A directive that hands out its `setValue`, to set a value after the commit. */
class PushDirective extends AsyncDirective {
  override render(start: unknown, connect: (set: (value: unknown) => void) => void): unknown {
    connect((value) => this.setValue(value));
    return start;
  }
}
const push = directive(PushDirective);

const JS = 'javascript:alert(1)';
const INERT = 'javascript:void 0//';

/** What a production build writes: `[position, written, expected]`. */
async function written(): Promise<[string, unknown, unknown][]> {
  const found: [string, unknown, unknown][] = [];
  const root = (): HTMLElement => document.createElement('div');
  const attributes = (template: unknown): string[] => {
    const c = root();
    render(template, c);
    return c.firstElementChild!.getAttributeNames();
  };
  found.push(['link', attributes(html`<a href=${JS}></a>`), []]);
  found.push(['frame', attributes(html`<iframe src=${JS} srcdoc=${'x'}></iframe>`), []]);
  found.push(['handler', attributes(html`<p onclick=${JS}></p>`), []]);
  found.push(['script address', attributes(html`<script src=${'/x.js'}></script>`), []]);
  const script = root();
  render(html`<script .src=${'/x.js'}></script>`, script);
  found.push(['script .src', script.firstElementChild!.getAttribute('src'), '']);

  const c = root();
  render(
    html`<p .innerHTML=${'<i></i>'}></p>
      <a .href=${JS}></a>`,
    c
  );
  found.push(['markup', c.querySelector('p')!.childNodes.length, 0]);
  found.push(['.href', c.querySelector('a')!.getAttribute('href'), INERT]);

  const dropped = root();
  render(asWritten`<frame src=${JS}><p></p>`, dropped);
  found.push(['a frame in a template', dropped.querySelector('frame'), null]);

  const forms: Record<string, [() => unknown, string]> = {
    'one value': [() => html`<form action=${JS}></form>`, INERT],
    'a property': [() => html`<form .action=${JS}></form>`, INERT],
    'a suffix': [() => html`<form action="${JS}/save"></form>`, `${INERT}/save`],
    'a prefix': [() => html`<form action="Java${'script:x'}"></form>`, 'Javascript:void 0//'],
    'later text': [() => html`<form action="${JS}${'%0Aalert(1)'}"></form>`, INERT],
    'three parts': [
      () => html`<form action="${'java'}${'script:x'}${'%0Ax'}"></form>`,
      'java' + INERT.slice(4),
    ],
    'a directive': [() => html`<form action=${live(JS)}></form>`, INERT],
    'a directive, later text': [
      () => html`<form action="${guard([1], () => JS)}${'%0Aalert(1)'}"></form>`,
      INERT,
    ],
  };
  for (const [name, [template, expected]] of Object.entries(forms)) {
    const container = root();
    render(template(), container);
    const action = (): string | null => container.firstElementChild!.getAttribute('action');
    found.push([`form, ${name}`, action(), expected]);
    render(template(), container);
    found.push([`form, ${name}, again`, action(), expected]);
  }

  let set!: (value: unknown) => void;
  const connect = (setValue: (value: unknown) => void): void => {
    set = setValue;
  };
  const late = root();
  render(html`<form action="${push('', connect)}${'script:%0Aalert(1)'}"></form>`, late);
  set('java');
  found.push(['form, a late first part', late.firstElementChild!.getAttribute('action'), INERT]);

  const parts = root();
  const pair = (a: unknown, b: unknown): unknown => html`<a href="${a}${b}"></a>`;
  const href = (): string | null => parts.firstElementChild!.getAttribute('href');
  render(pair(push('', connect), 'script:x'), parts);
  found.push(['a pending part', href(), 'script:x']);
  set('java');
  found.push(['a late part', href(), null]);
  set(guard([1], () => 'java'));
  found.push(['a late directive', href(), null]);
  set('/a/');
  found.push(['a late good part', href(), '/a/script:x']);
  render(pair('/', 'script:x'), parts);
  render(pair('java', noChange), parts);
  found.push(['an unchanged part', href(), null]);
  render(pair('/', 'x'), parts);
  found.push(['the next good value', href(), '/x']);

  const promised = root();
  render(html`<a href=${until(Promise.resolve(JS), '#')}></a>`, promised);
  await wait(0);
  found.push(['a promise', promised.firstElementChild!.getAttribute('href'), null]);

  const element = document.createElement('a');
  element.href = '/before';
  setCheckedAttribute(element, 'href', JS);
  setCheckedAttribute(element, 'OnClick', 'x');
  setCheckedAttribute(element, 'data-x', JS);
  found.push(['setCheckedAttribute', element.getAttributeNames(), ['data-x']]);
  return found;
}

interface Policy {
  createHTML(text: string): object;
  createScriptURL(text: string): object;
}
interface PolicyFactory {
  createPolicy(
    name: string,
    rules: Record<'createHTML' | 'createScriptURL', (text: string) => string>
  ): Policy;
}

/** For a page that enforces Trusted Types: which of these writes the browser took. */
function underTrustedTypes(): Record<string, string> {
  const { trustedTypes } = globalThis as unknown as { trustedTypes: PolicyFactory };
  const policy = trustedTypes.createPolicy('app', {
    createHTML: (text) => text,
    createScriptURL: (text) => text,
  });
  const address = (value: unknown): string => {
    const c = document.createElement('div');
    try {
      render(html`<script src=${value as string}></script>`, c);
    } catch (error) {
      return (error as Error).name;
    }
    return c.firstElementChild!.getAttribute('src')!;
  };
  const attempt = (value: unknown): string => {
    const c = document.createElement('div');
    try {
      render(
        html`<p .innerHTML=${value as string}></p>
          <iframe srcdoc=${value as string}></iframe>`,
        c
      );
    } catch (error) {
      return (error as Error).name;
    }
    return `${c.querySelector('p')!.innerHTML} ${c.querySelector('iframe')!.getAttribute('srcdoc')}`;
  };
  return {
    address: address(policy.createScriptURL('/1.js')),
    addressMarked: address(trustedUrl(policy.createScriptURL('/2.js'))),
    addressMarkedString: address(trustedUrl('/3.js')),
    marked: attempt(trustedHtml(policy.createHTML('<i>1</i>'))),
    markedString: attempt(trustedHtml('<i>3</i>')),
    platform: attempt(policy.createHTML('<i>2</i>')),
  };
}

/** Markup that opens, closes and breaks what a parser keeps track of. `$` is a value. */
const PIECES = [
  ...(
    'svg math title style textarea xmp noscript script template desc foreignObject mtext ' +
    'annotation-xml select table noframes iframe a'
  )
    .split(' ')
    .flatMap((name) => [`<${name}>`, `</${name}>`, `<${name} title=$>`]),
  '<!--',
  '-->',
  '--!>',
  '<!-->',
  '<!-- $ -->',
  '</>',
  '<!x ',
  '<?x ',
  '<![CDATA[',
  ']]>',
  '>',
  '"',
  "'",
  '<STYLE>',
  '</STYLE>',
  '</styles>',
  '<tr title=$>',
  '<td>',
  '<plaintext>',
  '<p title="$ $">',
  '<b title=$ title=$>',
  '$',
  '$',
];
const TARGETS = [
  '<a title=$ href=$>x</a>',
  '<a href="$$">x</a>',
  '<iframe title=$ srcdoc=$></iframe>',
  '<b title=$ onclick=$></b>',
  '<script>$</script>',
];
/** The attributes among those of `PIECES` and `TARGETS` that take no script. */
const refusedAt = (element: Element, name: string): boolean =>
  name === 'href' ||
  name === 'onclick' ||
  (name === 'srcdoc' && element.localName.toLowerCase() === 'iframe');

/**
 * Renders `count` random templates with script URLs, by lit-html alone and by `render()`. `render()`
 * must write what lit-html does, without the values that land where one could run. `moved` counts the
 * templates in which lit-html writes a value to another attribute than the template does, and
 * `refused` those of them in which a value lands where one could run.
 */
function generated(
  seed: number,
  count: number
): { moved: number; refused: number; rendered: number; wrong: string[] } {
  let state = seed;
  const pick = <T extends string>(items: readonly T[]): T => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return items[Math.floor((state / 2 ** 32) * items.length)]!;
  };
  const payloadAt = (i: number): string => `javascript:hit(${i})`;
  const found = { moved: 0, refused: 0, rendered: 0, wrong: [] as string[] };
  for (let n = 0; n < count; n++) {
    const source = Array.from({ length: 5 }, () => pick(PIECES)).join('') + pick(TARGETS);
    const markup = source + pick(PIECES) + pick(TARGETS);
    const strings = markup.split('$');
    const template = pick(['html', 'html', 'svg', 'math'] as const);
    const result = (): TemplateResult =>
      templateOf(markup, template)(strings.slice(1).map((_, i) => payloadAt(i)));
    // In a document of its own, nothing loads or runs.
    const root = (): HTMLElement => document.implementation.createHTMLDocument('').body;
    const control = root();
    const checked = root();
    try {
      litRender(result(), control);
    } catch {
      // lit-html found no place for a value and gave up.
      continue;
    }
    found.rendered++;
    let moved = false;
    let refused = false;
    for (const element of control.querySelectorAll('*')) {
      for (const { name, value } of Array.from(element.attributes)) {
        for (const [, index] of value.matchAll(/javascript:hit\((\d+)\)/g)) {
          moved ||= !new RegExp(`\\s${name}=["']?$`, 'i').test(strings[Number(index)]!);
          if (!refusedAt(element, name)) continue;
          refused = true;
          element.removeAttribute(name);
        }
      }
      if (element.localName !== 'script') continue;
      for (const child of element.childNodes) {
        if (child.nodeType !== Node.TEXT_NODE || !/\bhit\(\d+\)/.test(child.nodeValue!)) continue;
        refused = true;
        child.nodeValue = '';
      }
    }
    if (moved) found.moved++;
    if (moved && refused) found.refused++;
    try {
      render(result(), checked);
    } catch (error) {
      found.wrong.push(`${template}: ${markup}: ${(error as Error).message}`);
      continue;
    }
    if (checked.innerHTML !== control.innerHTML) {
      found.wrong.push(`${template}: ${markup}\n  ${control.innerHTML}\n  ${checked.innerHTML}`);
    }
  }
  return found;
}

export const page = {
  generated,
  quietIn: (engine: Engine): string[] =>
    allCases.filter((c) => c.runsIn?.includes(engine) === false).map((c) => c.name),
  run,
  underTrustedTypes,
  written,
};
(globalThis as { page?: typeof page }).page = page;
