// What `render()` writes, or refuses to write, at the places that can run script. That a refused
// payload does not run, and what a production build writes, is `script-sinks.browser.test.ts`.
import { mathml } from 'lit-html';
import { cache } from 'lit-html/directives/cache.js';
import { guard } from 'lit-html/directives/guard.js';
import { repeat as litRepeat } from 'lit-html/directives/repeat.js';
import { until } from 'lit-html/directives/until.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createRef,
  effect,
  html,
  keyedRepeat,
  live,
  nothing,
  ref,
  render,
  signal,
  svg,
  trustedHtml,
  trustedUrl,
} from './index.js';
import { setCheckedAttribute } from './script-sinks.js';

const JS = 'javascript:alert(1)';

// The formatter rewrites the markup of an `html` template. These keep the spelling they test.
const asWritten = html;

let c: HTMLElement;
beforeEach(() => {
  c = document.createElement('div');
});

const first = (): Element => c.firstElementChild!;
const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('refused bindings in development', () => {
  it.each([
    ['a link', () => html`<a href=${JS}></a>`, '<a href>'],
    ['mixed case and spaces', () => asWritten`<A HREF = "${JS}"></A>`, '<a HREF>'],
    ['a static prefix', () => html`<a href="java${'script:x'}"></a>`, '<a href>'],
    [
      'an escaped static prefix',
      () => html`<a href="&#106;ava&Tab;script&colon;${'x'}"></a>`,
      'href',
    ],
    ['a static suffix', () => html`<a href="${'java'}script:x"></a>`, '<a href>'],
    ['text inside a static script URL', () => html`<a href="javascript:go(${1})"></a>`, '<a href>'],
    [
      'a scheme and a path',
      () => html`<a href="${'javascript'}://x/${'%0Aalert(1)'}"></a>`,
      'href',
    ],
    ['unquoted values', () => asWritten`<a href=${'java'}${'script:x'}></a>`, '<a href>'],
    ['a URL object', () => html`<a href=${new URL(JS) as never}></a>`, '<a href>'],
    ['an array', () => html`<a href=${[JS] as never}></a>`, '<a href>'],
    ['vbscript', () => html`<a href=${' VB\nScript:x'}></a>`, '<a href>'],
    ['an SVG link', () => svg`<a href=${JS}></a>`, '<a href>'],
    ['xlink', () => svg`<a xlink:href=${JS}></a>`, '<a xlink:href>'],
    ['any MathML element', () => mathml`<mtext href=${JS}></mtext>`, '<mtext href>'],
    ['a MathML name with a dash', () => mathml`<x-y href=${JS}></x-y>`, '<x-y href>'],
    ['MathML inside HTML', () => html`<math><x-y href=${JS}></x-y></math>`, '<x-y href>'],
    [
      'annotation-xml',
      () => mathml`<annotation-xml href=${JS}></annotation-xml>`,
      'annotation-xml',
    ],
    ['a later value of an animation', () => svg`<animate values="#;${JS}" />`, '<animate values>'],
    ['animateTransform', () => svg`<animateTransform to=${JS} />`, '<animatetransform to>'],
    [
      'the protocol of a link',
      () => html`<a href="x:y" .protocol=${'javascript'}></a>`,
      '.protocol',
    ],
    ['a frame', () => html`<iframe src=${JS}></iframe>`, '<iframe src>'],
    ['an object', () => html`<object data=${JS}></object>`, '<object data>'],
    ['an object property', () => html`<object .data=${JS}></object>`, '<object .data>'],
    ['an embed', () => html`<embed src=${JS} />`, '<embed src>'],
    ['an embed property', () => html`<embed .src=${JS} />`, '<embed .src>'],
    ['an SVG frame', () => svg`<frame src=${JS}></frame>`, '<frame src>'],
    ['a script address', () => html`<script src=${'/x.js'}></script>`, '<script src>'],
    ['part of one', () => html`<script src="/x.js?v=${1}"></script>`, '<script src>'],
    ['a script address property', () => html`<script .src=${'/x.js'}></script>`, '<script .src>'],
    ['an SVG one', () => svg`<script href=${'https://x.example/x.js'}></script>`, '<script href>'],
    ['an SVG xlink one', () => svg`<script xlink:href=${'x.js'}></script>`, '<script xlink:href>'],
    ['an SVG one property', () => svg`<script .href=${'x.js'}></script>`, '<script .href>'],
    ['one from a directive', () => html`<script src=${live('/x.js')}></script>`, '<script src>'],
    [
      'one marked as HTML',
      () => html`<script src=${trustedHtml('/x.js') as never}></script>`,
      '<script src>',
    ],
    ['the start of an animation', () => svg`<animate from=${JS} to="#" />`, '<animate from>'],
    ['the step of an animation', () => svg`<animate by=${JS} />`, '<animate by>'],
    ['srcdoc', () => html`<iframe srcdoc="<p>${'x'}</p>"></iframe>`, '<iframe srcdoc>'],
    ['innerHTML', () => html`<p .innerHTML=${'x'}></p>`, '<p .innerHTML>'],
    ['innerHTML of a custom element', () => html`<x-y .innerHTML=${'x'}></x-y>`, '.innerHTML'],
    ['script text', () => svg`<script>${'x'}</script>`, 'the text of <script>'],
    [
      'a list in script text',
      () => svg`<script>${keyedRepeat(['x'], String, String as never)}</script>`,
      'script',
    ],
    ['a handler attribute', () => asWritten`<p OnClick=${'x' as never}></p>`, '@click='],
    ['a function', () => html`<p onClick=${(() => {}) as never}></p>`, '@click='],
    ['part of a handler', () => html`<p onclick="go(${1})"></p>`, '@click='],
    ['a handler on a custom element', () => html`<x-y onclick=${'x' as never}></x-y>`, '@click='],
    ['a trusted handler', () => html`<p onclick=${trustedHtml('x') as never}></p>`, '@click='],
    ['a URL marked as HTML', () => html`<a href=${trustedHtml(JS) as never}></a>`, '<a href>'],
    [
      'HTML marked as a URL',
      () => html`<p .innerHTML=${trustedUrl('x') as never}></p>`,
      'innerHTML',
    ],
    [
      'a link after an element binding with no space before it',
      () => asWritten`<p title="${1}"${nothing as never}></p><a href=${JS}></a>`,
      '<a href>',
    ],
    [
      'the value of a binding lit-html skips, which the next one takes',
      () => asWritten`<p${JS}></p><a href=${'/x'}></a>`,
      '<a href>',
    ],
    [
      'a value after fallback content of a frame',
      () => html`<iframe>${JS}</iframe><a href=${nothing}></a>`,
      '<a href>',
    ],
    [
      'after a comment and raw text',
      () => asWritten`<!-- <b ${1}> --><style>${''}</style><a href=${JS}></a>`,
      'href',
    ],
  ])('refuses %s', (_name, template, position) => {
    expect(() => render(template(), c)).toThrow(/^\[SB209\] /);
    expect(() => render(template(), c)).toThrow(position);
    expect(c.childElementCount).toBe(0);
  });

  it.each([
    ['--!> as the end of a comment', () => asWritten`<!-- a --!><a title=${'x'}></a>`],
    ['--!> after a value', () => asWritten`<!-- ${1}--!>${2}`],
    ['<!-->', () => asWritten`<!-->${1}`],
    ['<!--->', () => asWritten`<!--->${1}`],
    ['</>', () => asWritten`</>${1}`],
    ['a tag in <!…>', () => asWritten`<!- <b title=${1}>`],
    ['a tag in <?…>', () => asWritten`<?a <b title=${1}>`],
    ['CDATA', () => svg`<![CDATA[ a ]]>${1}`],
    ['an end tag in another case', () => asWritten`<TITLE></title>${1}`],
    ['an end tag with more letters', () => asWritten`<title></titles>${1}`],
    ['an attribute in the text of a frame', () => html`<iframe><b title=${1}></b></iframe>`],
  ])('refuses a template that the browser reads differently: %s', (_name, template) => {
    expect(() => render(template(), c)).toThrow(/^\[SB209\] .*read differently/);
    expect(c.childNodes).toHaveLength(0);
  });

  it('does not print the value', () => {
    expect(() => render(html`<a href=${'javascript:steal(7)'}></a>`, c)).not.toThrow(/steal/);
  });

  it('leaves the DOM as it was, and the next render recovers', () => {
    const view = (text: string, url: string): unknown => html`<b>${text}</b><a href=${url}></a>`;
    render(view('one', '/1'), c);
    expect(() => render(view('two', JS), c)).toThrow('SB209');
    expect(c.querySelector('b')?.textContent).toBe('one');
    render(view('three', '/3'), c);
    expect(c.querySelector('b')?.textContent).toBe('three');
    expect(c.querySelector('a')?.getAttribute('href')).toBe('/3');
  });
});

describe('bindings that stay', () => {
  it('takes a comment as the browser does', () => {
    render(
      asWritten`<!----><!--!> - --> --><!-- <!-- --><!---!> ${1} --${2}-- ><b title=${3}> --><!doctype html><style>a {}</style ><a title=${JS} href=${'/x'}>${4}</a><!-- b --!>`,
      c
    );
    const link = c.querySelector('a')!;
    expect([link.title, link.getAttribute('href'), link.textContent]).toEqual([JS, '/x', '4']);
    expect(c.querySelector('b')).toBeNull();
  });

  it('keeps URLs of every other scheme, in one value or several', () => {
    render(
      html`<a href=${'data:text/csv,a'} download></a
        ><img src=${'data:image/gif;base64,R0lGOD=='} /> <a href="${'https:'}//${'example.com'}"></a
        ><a href="/x?next=${JS}"></a>
        <p title=${JS}></p>`,
      c
    );
    expect([...c.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([
      'data:text/csv,a',
      'https://example.com',
      `/x?next=${JS}`,
    ]);
    expect(c.querySelector('img')?.getAttribute('src')).toContain('data:');
    expect(c.querySelector('p')?.title).toBe(JS);
  });

  it("leaves a custom element's own names alone", () => {
    const action = html`<b>x</b>`;
    const data = [1, 2];
    render(
      html`<x-y .action=${action} .data=${data} .href=${JS} href=${JS} online=${'yes'}></x-y>`,
      c
    );
    const element = first() as Element & Record<string, unknown>;
    expect([element.action, element.data, element.href]).toEqual([action, data, JS]);
    expect([element.getAttribute('online'), element.getAttribute('href')]).toEqual(['yes', JS]);
  });

  it('keeps empty values', () => {
    render(
      html`<iframe srcdoc=${nothing}></iframe>
        <p onclick=${nothing as never} .innerHTML=${''}></p>`,
      c
    );
    expect(first().hasAttribute('srcdoc')).toBe(false);
  });

  it('converts an object once, so the text that is checked is the text that is written', () => {
    let reads = 0;
    const shifting = { toString: () => (reads++ === 0 ? '/safe' : JS) };
    render(html`<a href=${shifting as never}></a>`, c);
    expect(first().getAttribute('href')).toBe('/safe');
    expect(reads).toBe(1);
  });

  it('inserts an iterable node as a node', () => {
    const form = document.createElement('form');
    form.append(document.createElement('input'));
    render(html`<p>${form}</p>`, c);
    expect(c.querySelector('p > form > input')).not.toBeNull();
  });
});

describe('trustedHtml and trustedUrl', () => {
  it('writes the marked value', () => {
    const view = (body: string): unknown =>
      html`<a href=${trustedUrl(JS) as never}></a><a href="java${trustedUrl('script:x')}"></a>
        <p .innerHTML=${trustedHtml(body)}></p>
        <iframe srcdoc="<p>${trustedHtml(body)}</p>"></iframe>`;
    render(view('<i>1</i>'), c);
    expect([...c.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([
      JS,
      'javascript:x',
    ]);
    expect(c.querySelector('p > i')?.textContent).toBe('1');
    expect(c.querySelector('iframe')?.getAttribute('srcdoc')).toBe('<p><i>1</i></p>');
    const parsed = c.querySelector('p > i');
    render(view('<i>1</i>'), c);
    expect(c.querySelector('p > i')).toBe(parsed);
    render(view('<i>2</i>'), c);
    expect(c.querySelector('p > i')?.textContent).toBe('2');
  });

  it('allows the address of a script', () => {
    render(
      html`<script src=${trustedUrl('/1.js') as never}></script>
        <script .src=${trustedUrl('/2.js') as never}></script>
        <script src="/3.js?v=${trustedUrl('4')}"></script>`,
      c
    );
    expect([...c.querySelectorAll('script')].map((s) => s.getAttribute('src'))).toEqual([
      '/1.js',
      '/2.js',
      '/3.js?v=4',
    ]);
  });

  it('works through a directive, a nested render and a template rendered twice', () => {
    const inner = html`<p .innerHTML=${trustedHtml('<i>1</i>')}></p>`;
    render(html`<x-y .empty=${inner}></x-y>${cache(guard([1], () => inner))}`, c);
    expect(c.querySelector('p > i')).not.toBeNull();
    const child = document.createElement('div');
    // As a component renders a template it was given as a property.
    render((first() as unknown as { empty: unknown }).empty, child);
    expect(child.querySelector('p > i')).not.toBeNull();
  });

  it('writes text, not markup, between tags', () => {
    render(html`<p>${trustedHtml('<i>1</i>')}</p>`, c);
    expect(c.querySelector('i')).toBeNull();
    expect(c.textContent).toBe('<i>1</i>');
  });

  it('cannot be copied by data', () => {
    // oxlint-disable-next-line unicorn/prefer-structured-clone -- this is the way data arrives
    const copy: unknown = JSON.parse(JSON.stringify(trustedHtml('<i>1</i>')));
    expect(() => render(html`<p .innerHTML=${copy as string}></p>`, c)).toThrow();
    expect(c.querySelector('i')).toBeNull();
  });
});

describe('values a directive decides', () => {
  it.each([
    ['live', () => html`<a href=${live(JS)}></a>`],
    ['guard', () => html`<a href=${guard([1], () => JS)}></a>`],
    ['until', () => html`<a href=${until(JS)}></a>`],
    ['a nested directive', () => html`<a href=${guard([1], () => until(JS))}></a>`],
    ['guard, in a template', () => html`${guard([1], () => html`<a href=${JS}></a>`)}`],
    ['a Set', () => html`${new Set([html`<a href=${JS}></a>`])}`],
    ['keyedRepeat', () => html`${keyedRepeat([1], String, () => html`<a href=${JS}></a>`)}`],
    [
      "the first render of lit-html's repeat",
      () => html`${litRepeat([1], () => html`<a href=${JS}></a>`)}`,
    ],
  ])('refuses the result of %s', (_name, template) => {
    expect(() => render(template(), c)).toThrow('SB209');
    expect(c.querySelector('a')).toBeNull();
  });

  it('keeps the state of a directive between renders', () => {
    const make = vi.fn(() => '/x');
    const view = (): unknown => html`<a href=${guard([1], make)}></a>`;
    render(view(), c);
    render(view(), c);
    expect(make).toHaveBeenCalledTimes(1);
    expect(first().getAttribute('href')).toBe('/x');
  });

  it('leaves the arguments of a directive as they are', () => {
    const dependency = new Set([1]);
    const make = vi.fn(() => 'x');
    const view = (): unknown => html`${guard(dependency as never, make)}`;
    render(view(), c);
    render(view(), c);
    expect(make).toHaveBeenCalledTimes(1);
  });

  it('still runs an element directive', () => {
    const target = createRef();
    render(html`<a ${ref(target)} href=${'/x'}></a>`, c);
    expect(target.value).toBe(first());
  });
});

describe('batched handlers a directive or a collection gives', () => {
  type Handler = () => void;
  it.each([
    ['a directive at the event', (go: Handler) => html`<b @click=${guard([1], () => go)}></b>`],
    ['spaces around the equals sign', (go: Handler) => asWritten`<b @click = ${go}></b>`],
    ['guard', (go: Handler) => html`${guard([1], () => html`<b @click=${go}></b>`)}`],
    ['a Set', (go: Handler) => html`${new Set([html`<b @click=${go}></b>`])}`],
    ['a promise', (go: Handler) => html`${until(Promise.resolve(html`<b @click=${go}></b>`))}`],
  ])('batches with %s', async (_name, template) => {
    const a = signal(0);
    const b = signal(0);
    const seen: string[] = [];
    effect(() => {
      seen.push(`${a()}${b()}`);
    });
    let self: unknown;
    const go = function (this: unknown): void {
      self = this;
      a.set(1);
      b.set(1);
    };
    const host = {};
    render(template(go), c, { host });
    await settled();
    c.querySelector('b')!.click();
    expect(seen).toEqual(['00', '11']);
    expect(self).toBe(host);
  });
});

describe('setCheckedAttribute', () => {
  it('checks a name chosen at run time', () => {
    const link = document.createElement('a');
    setCheckedAttribute(link, 'data-x', JS);
    expect(link.getAttribute('data-x')).toBe(JS);
    expect(() => setCheckedAttribute(link, 'ONCLICK', 'x')).toThrow('SB209');
    expect(() => setCheckedAttribute(link, 'href', JS)).toThrow('SB209');
    expect(() => setCheckedAttribute(document.createElement('script'), 'src', '/x.js')).toThrow(
      'SB209'
    );
    expect(link.getAttributeNames()).toEqual(['data-x']);
  });
});
