// The places where a value bound in a template can run as script, and the check `render()` makes
// there. `render.ts` walks the templates; this module knows what a position is and whether a value may
// go there.
//
// A template is read once and the result is kept with its `strings`. The reader follows lit-html's own
// scanner (`getTemplateHtml`, lit-html@3.3.3) state by state, with the same expressions, so the name
// it finds for a value is the name lit-html writes. It adds what lit-html does not keep: the element,
// and the static text around each value of an attribute.
//
// Limits and rejected designs: packages/view/DESIGN.md, `script-sinks.ts`.
import { noChange, nothing } from 'lit-html';
import { Directive, directive, type DirectiveResult } from 'lit-html/directive.js';
import { SCRIPT_BINDING_REFUSED } from './diagnostic-registry.js';
import { couldBecomeScriptUrl, runsScript, urlStart } from './safe-url.js';

/**
 * Written where a refused form target was. Without an `action` a form submits to the page's own
 * address, with its fields in the URL. This submits nothing. A static text of the template can follow
 * it, inside the comment.
 */
const INERT_URL = 'javascript:void 0//';

/** A position where a value can run as script. */
export interface Sink {
  /** `url`: a script URL is refused. `address` (of a script), `html` and `handler`: every value is. */
  readonly kind: 'address' | 'handler' | 'html' | 'url';
  /** The attribute or property as the template writes it, for the message. */
  readonly name: string;
  /** What production writes instead of a refused value. */
  readonly neutral: typeof nothing | typeof INERT_URL | '';
  readonly tag: string;
}

/** A sink of a template: the values `first` to `last` make up one attribute, between `texts`. */
export interface BoundSink extends Sink {
  readonly first: number;
  last: number;
  /** The static text before the first value, then after each value. */
  readonly texts: string[];
}

/** A value between tags. */
export const CHILD = 'child';
/** The value of an `@event`. */
export const EVENT = 'event';
/** What a value's position is; `undefined` for one with nothing to check. */
export type Slot = BoundSink | typeof CHILD | typeof EVENT | undefined;
/** A value after markup that lit-html and the browser read differently: it can end up anywhere. */
export const MISREAD = 'misread';

// Both are matched against `<element> <name>`. MathML makes a link of any element with an `href`, so
// that attribute is checked on all of them. `a.protocol` turns an address the page already has into a
// script URL.
const URL_ATTRIBUTE =
  /^(?:\S+ (?:xlink:)?href|(?:iframe|frame|embed) src|object data|form action|(?:button|input) formaction|(?:set|animate\w*) (?:to|from|by|values))$/;
const URL_PROPERTY =
  /^(?:(?:a|area|base|link) href|(?:a|area) protocol|(?:iframe|frame|embed) src|object data|form action|(?:button|input) formAction)$/;
// The positions where every value is refused. `script-sinks.lint.node.test.ts` reads these patterns,
// and requires a lint rule fixture for each alternative.
// The address of a script decides which code runs, whatever its scheme. WebKit runs an SVG script that
// lit-html cloned, from a `data:` address too.
export const SCRIPT_ADDRESS = /^script (?:src|(?:xlink:)?href)$/;
export const HTML_PROPERTY =
  /^(?:\S+ (?:inner|outer)HTML|iframe srcdoc|script (?:text|textContent|innerText))$/;
export const HTML_ATTRIBUTE = /^iframe srcdoc$/;

/** The sink that `name` is on a `tag` element, if it is one. `name` has lit-html's `.` for a property. */
function sinkOf(tag: string, name: string, inMathML: boolean): Sink | undefined {
  if (name.startsWith('.')) {
    const property = `${tag} ${name.slice(1)}`;
    if (HTML_PROPERTY.test(property)) return { kind: 'html', name, neutral: '', tag };
    if (SCRIPT_ADDRESS.test(property)) return { kind: 'address', name, neutral: '', tag };
    if (!URL_PROPERTY.test(property)) return undefined;
    // `nothing` would write the text "undefined", and an empty `href` or `action` is the page itself.
    return { kind: 'url', name, neutral: name === '.protocol' ? '' : INERT_URL, tag };
  }
  const attribute = name.toLowerCase();
  // A custom element decides what its own attributes mean. MathML has none.
  const custom = tag.includes('-') && !inMathML && tag !== 'annotation-xml';
  if (/^on[a-z]/.test(attribute) && (!custom || attribute in HTMLElement.prototype)) {
    return { kind: 'handler', name, neutral: nothing, tag };
  }
  const key = `${tag} ${attribute}`;
  if (HTML_ATTRIBUTE.test(key)) return { kind: 'html', name, neutral: nothing, tag };
  if (SCRIPT_ADDRESS.test(key)) return { kind: 'address', name, neutral: nothing, tag };
  if (custom || !URL_ATTRIBUTE.test(key)) return undefined;
  return { kind: 'url', name, neutral: key.endsWith('action') ? INERT_URL : nothing, tag };
}

// lit-html's scanner states. Each expression finds the end of its state.
//
// The first group of `TEXT` is what lit-html reads otherwise than the browser: a comment that ends as
// it starts (`<!-->`), `</>`, markup in a `<!…>` or `<?…>`, which the browser takes for a comment, and
// CDATA, which is text in SVG and a comment in HTML.
const TEXT =
  /<(?:(!---?>|\/>|!\[CDATA\[|(?:!(?!--)|\?)[^<>]*<(?:[a-zA-Z/!]|$))|(!--|\/[^a-zA-Z])|(\/?[a-zA-Z][^>\s]*)|(\/?$))/g;
// The browser ends a comment at `--!>` too, and lit-html does not.
const COMMENT = /--!?>/g;
const OTHER_COMMENT = />/g;
const TAG =
  />|[ \t\n\f\r](?:([^\s"'>=/]+)([ \t\n\f\r]*=[ \t\n\f\r]*(?:[^ \t\n\f\r"'`<>=]|("|')|))|$)/g;
const SINGLE_QUOTED = /'/g;
const DOUBLE_QUOTED = /"/g;
const RAW_TEXT_ELEMENT = /^(?:script|style|textarea|title)$/i;
// Their content is text to the HTML parser, which lit-html does not know.
const HIDDEN_CONTENT = /^(?:iframe|xmp|noembed|noframes)$/;
const MATHML_RESULT = 3;

/** Resolves the character references that can be part of a URL's scheme. */
function decoded(source: string): string {
  return source.replaceAll(
    /&(?:#x([\da-f]+)|#(\d+)|(colon|tab|newline));?/gi,
    (_match, hex?: string, decimal?: string, name?: string) => {
      if (name !== undefined) return /^c/i.test(name) ? ':' : '\n';
      return String.fromCharCode(hex === undefined ? Number(decimal) : Number.parseInt(hex, 16));
    }
  );
}

/** The static text after a value, up to the end of its attribute or the next value. */
function textAfter(source: string, quote: string | undefined): string {
  return decoded(quote === undefined ? /^[^\s>]*/.exec(source)![0] : source.split(quote, 1)[0]!);
}

/** `slots` with every value that is left marked as misread. */
function misreadFrom(slots: (Slot | typeof MISREAD)[], strings: readonly string[]): typeof slots {
  while (slots.length < strings.length - 1) slots.push(MISREAD);
  return slots;
}

/** Reads the position of each value of a template. */
function readSlots(strings: readonly string[], type: unknown): (Slot | typeof MISREAD)[] {
  const slots: (Slot | typeof MISREAD)[] = [];
  let state = TEXT;
  let rawTextEnd: RegExp | undefined;
  // How lit-html, which compares the case, looks for that end.
  let rawTextClose = '';
  let tag = '';
  // The open element of `HIDDEN_CONTENT`.
  let hiddenIn: string | undefined;
  let inMathML = type === MATHML_RESULT;
  // The attribute the last value was in, and its quote.
  let slot: Slot;
  let quote: string | undefined;
  let unquoted = false;
  for (let i = 0; i < strings.length - 1; i++) {
    const text = strings[i]!;
    let end = 0;
    let attribute: { readonly name: string; readonly valueAt: number } | undefined;
    let elementPosition = false;
    while (end < text.length) {
      state.lastIndex = end;
      const match = state.exec(text);
      if (match === null) break;
      end = state.lastIndex;
      if (state === TEXT) {
        if (match[1] !== undefined) return misreadFrom(slots, strings);
        if (match[2] === undefined) {
          const found = match[3] ?? '';
          if (RAW_TEXT_ELEMENT.test(found)) {
            rawTextClose = `</${found}`;
            // The browser ignores the case, and needs one of these characters after the name.
            rawTextEnd = new RegExp(`${rawTextClose}(?=([\\s/>])?)`, 'gi');
          }
          tag = found.split('/', 1)[0]!.toLowerCase();
          if (hiddenIn !== undefined && found.toLowerCase() === `/${hiddenIn}`)
            hiddenIn = undefined;
          if (tag === 'math') inMathML = true;
          else if (/^\/math$/i.test(found)) inMathML = type === MATHML_RESULT;
          state = TAG;
        } else {
          state = match[2] === '!--' ? COMMENT : OTHER_COMMENT;
        }
      } else if (state === TAG) {
        attribute = undefined;
        elementPosition = false;
        if (match[0] === '>') {
          state = rawTextEnd ?? TEXT;
          if (HIDDEN_CONTENT.test(tag)) hiddenIn = tag;
        } else if (match[1] === undefined) {
          elementPosition = !/=\s*$/.test(text);
        } else {
          attribute = { name: match[1], valueAt: end - match[2]!.length };
          quote = match[3];
          if (quote !== undefined) state = quote === '"' ? DOUBLE_QUOTED : SINGLE_QUOTED;
        }
      } else if (state === SINGLE_QUOTED || state === DOUBLE_QUOTED) {
        state = TAG;
      } else if (state === COMMENT || state === OTHER_COMMENT) {
        if (match[0] === '--!>') return misreadFrom(slots, strings);
        state = TEXT;
      } else {
        if (match[0] !== rawTextClose || match[1] === undefined) return misreadFrom(slots, strings);
        state = TAG;
        rawTextEnd = undefined;
      }
    }

    const continues =
      state === SINGLE_QUOTED ||
      state === DOUBLE_QUOTED ||
      (state === TAG && unquoted && !/\s/.test(text));
    unquoted = false;
    // The browser sees text here. lit-html keeps the name of the attribute for the next one it finds.
    if (hiddenIn !== undefined && state !== TEXT) return misreadFrom(slots, strings);
    if (state === TEXT) {
      // lit-html binds nothing in there, and the next binding takes the value.
      if (hiddenIn === undefined) slots.push(CHILD);
    } else if (attribute !== undefined) {
      const { name, valueAt } = attribute;
      unquoted = quote === undefined;
      slot = name.startsWith('@') ? EVENT : undefined;
      const sink = slot === undefined ? sinkOf(tag, name, inMathML) : undefined;
      if (sink !== undefined) {
        const before = decoded(text.slice(valueAt).replace(/^\s*=\s*["']?/, ''));
        // `href="/users/${id}"`: the static text settled that this is no script URL.
        if (sink.kind !== 'url' || isList(sink) || couldBecomeScriptUrl(before)) {
          const texts = [before, textAfter(strings[i + 1]!, quote)];
          slot = { ...sink, first: slots.length, last: slots.length, texts };
        }
      }
      slots.push(slot);
    } else if (elementPosition || state === COMMENT || state === OTHER_COMMENT) {
      slots.push(undefined);
    } else if (continues) {
      unquoted = state === TAG;
      if (typeof slot === 'object') {
        slot.last = slots.length;
        slot.texts.push(textAfter(strings[i + 1]!, quote));
      }
      slots.push(slot);
    } else if (state === TAG) {
      // Right after a closing quote, as in `title="…"${ref(x)}`, is an element position. Anywhere else
      // (`<p${x}>`, or an attribute with no space before its name) lit-html binds nothing here, and
      // the next binding takes this value.
      if (/["'/]$/.test(text) && !/=\s*["']$/.test(text)) slots.push(undefined);
    } else {
      // The text of a script, style, textarea or title element.
      const at = slots.length;
      slots.push(
        tag === 'script'
          ? { first: at, kind: 'html', last: at, name: 'text', neutral: '', tag, texts: ['', ''] }
          : CHILD
      );
    }
  }
  return slots;
}

const slotsOf = new WeakMap<readonly string[], readonly (Slot | typeof MISREAD)[]>();

/** The position of each value of the template with these `strings`, read on the first call. */
export function templateSlots(
  strings: readonly string[],
  type: unknown
): readonly (Slot | typeof MISREAD)[] {
  let slots = slotsOf.get(strings);
  if (slots === undefined) {
    slots = readSlots(strings, type);
    slotsOf.set(strings, slots);
  }
  return slots;
}

/** Marks a value as checked by the application. lit-html writes the value itself. */
class TrustedDirective extends Directive {
  #written: string | undefined;
  override render(value: unknown): unknown {
    const text = String(value ?? '');
    if (typeof value !== 'object' || value === null) return text;
    // lit-html writes an object again on each render, which would load an `srcdoc` frame again.
    if (text === this.#written) return noChange;
    this.#written = text;
    return value;
  }
}
class TrustedHtmlDirective extends TrustedDirective {}
class TrustedUrlDirective extends TrustedDirective {}

const markHtml = /* @__PURE__ */ directive(TrustedHtmlDirective);
const markUrl = /* @__PURE__ */ directive(TrustedUrlDirective);

/**
 * Mark markup as safe to parse. `render()` refuses every other value for `srcdoc`, `.innerHTML`,
 * `.outerHTML` and the text of a `<script>`, because the browser reads it as markup or code.
 *
 * ```ts
 * html`<div .innerHTML=${trustedHtml(sanitize(article.body))}></div>`;
 * ```
 *
 * It does not check or change the markup: pass only what your application wrote or sanitized. On a page
 * that enforces Trusted Types, pass a `TrustedHTML` from your own policy.
 */
export function trustedHtml(value: string | object): DirectiveResult {
  return markHtml(value);
}

/**
 * Allow a URL that `render()` would refuse: the address of a `<script>`, whatever its scheme, or a
 * `javascript:` or `vbscript:` URL, such as a bookmarklet your application wrote.
 *
 * ```ts
 * html`<a href=${trustedUrl(BOOKMARKLET)}>Save to reader</a>`;
 * ```
 *
 * It does not check the URL. For a link that comes from data use `safeUrl()`. On a page that enforces
 * Trusted Types, pass a `TrustedScriptURL` from your own policy for the address of a script.
 */
export function trustedUrl(value: string | object): DirectiveResult {
  return markUrl(value);
}

interface TrustedMark {
  readonly ['_$litDirective$']: unknown;
  readonly values: readonly unknown[];
}

function isMarked(value: unknown, mark: typeof TrustedDirective): value is TrustedMark {
  return (value as TrustedMark | null | undefined)?.['_$litDirective$'] === mark;
}

/** Whether the application marked `value` for this kind of sink. */
export function isTrusted(sink: Sink, value: unknown): boolean {
  return (
    (sink.kind === 'html' && isMarked(value, TrustedHtmlDirective)) ||
    ((sink.kind === 'url' || sink.kind === 'address') && isMarked(value, TrustedUrlDirective))
  );
}

/** The text lit-html writes for one value of an attribute. */
export function textOf(value: unknown): string {
  if (value === nothing || value === noChange) return '';
  const written = isMarked(value, TrustedUrlDirective) ? value.values[0] : value;
  return String(written ?? '');
}

interface TrustedTypesLike {
  isHTML(value: unknown): boolean;
  isScript(value: unknown): boolean;
  isScriptURL(value: unknown): boolean;
}

function platformTypes(): TrustedTypesLike | undefined {
  return (globalThis as { trustedTypes?: TrustedTypesLike }).trustedTypes;
}

/** The `values` of an SVG animation are separated by semicolons. */
const isList = (sink: Sink): boolean => /^(?:set|animate)/.test(sink.tag);

function isScriptIn(sink: Sink, text: string): boolean {
  if (isList(sink)) return text.split(';').some(runsScript);
  return runsScript(sink.name === '.protocol' ? `${text}:` : text);
}

/** The error for a value at a sink, or for the `strings` of a template with values that are misread. */
function refusal(refused: Sink | readonly string[]): Error {
  if (!('kind' in refused)) {
    return new Error(
      `[${SCRIPT_BINDING_REFUSED.code}] render() refused a template that lit-html and the browser ` +
        'read differently: its values would move to other places, where one could run as script. End ' +
        'a comment with "-->", spell an end tag as its start tag, and leave out "</>", CDATA, and ' +
        `tags in "<!…>", "<?…>" or an <iframe>. The template: ${refused.join('${…}')} ` +
        `See: ${SCRIPT_BINDING_REFUSED.url}.`
    );
  }
  const sink = refused;
  const position =
    sink.name === 'text' ? `the text of <${sink.tag}>` : `<${sink.tag} ${sink.name}>`;
  // The value is untrusted and may hold private data, so it is not printed.
  const reason = {
    address:
      'the address of a script decides which code runs. Mark an address you wrote with trustedUrl()',
    handler: `the browser runs this attribute as code. Bind a function with @${sink.name.slice(2).toLowerCase()}=\${handler} instead`,
    html: 'the browser reads this value as markup or code. Bind text between tags, or mark markup you wrote or sanitized with trustedHtml()',
    url: 'following this URL runs script (javascript: or vbscript:). Use another scheme or an @event handler, or mark a URL you wrote with trustedUrl()',
  }[sink.kind];
  return new Error(
    `[${SCRIPT_BINDING_REFUSED.code}] render() refused the value of ${position}: ${reason}. ` +
      `See: ${SCRIPT_BINDING_REFUSED.url}.`
  );
}

/** Throws in development. */
function report(refused: Sink | readonly string[]): void {
  // A bare `process.env.NODE_ENV` read in a `try`, as in `safeUrl`: a production bundle drops the
  // message, and a page with no `process` (an import map) gets the production behavior.
  try {
    if (process.env.NODE_ENV !== 'production') throw refusal(refused);
  } catch (error) {
    if (typeof process !== 'undefined' || (error as Error | null)?.name !== 'ReferenceError') {
      throw error;
    }
  }
}

/**
 * What a value at a `MISREAD` position becomes: nothing is written, whatever the value is, because it
 * is not known where lit-html would write it. Throws in development.
 */
export function refuseMisread(strings: readonly string[]): typeof noChange {
  report(strings);
  return noChange;
}

function refuse(sink: Sink, before: string): unknown {
  report(sink);
  if (sink.neutral !== INERT_URL) return sink.neutral;
  // The text before the value stays. It is the start of a script scheme, so this value completes the
  // inert address; or it is a whole script URL already, and what follows is left out of it.
  return runsScript(before) ? '' : INERT_URL.slice(urlStart(before).length);
}

/**
 * `value` when it may be written at `sink`, between the texts `before` and `after` of the same
 * attribute. Otherwise throws in development and returns something inert in production.
 */
export function admit(sink: Sink, value: unknown, before = '', after = ''): unknown {
  if (value === nothing || value === noChange) return value;
  if (sink.kind === 'url' || sink.kind === 'address') {
    if (platformTypes()?.isScriptURL(value) === true) return trustedUrl(value as object);
  }
  if (sink.kind === 'url') {
    // An object is converted once: the text that is checked is the text that is written.
    const text = textOf(value);
    if (isScriptIn(sink, before + text + after)) {
      return isTrusted(sink, value) ? value : refuse(sink, before);
    }
    return Object(value) !== value || isTrusted(sink, value) ? value : text;
  }
  if (value === undefined || value === null || value === '' || isTrusted(sink, value)) return value;
  if (sink.kind === 'html') {
    const types = platformTypes();
    if (types?.isHTML(value) === true || types?.isScript(value) === true) {
      return trustedHtml(value as object);
    }
  }
  return refuse(sink, before);
}

/** `element.setAttribute(name, value)` with the check `render()` makes, for a name chosen at run time. */
export function setCheckedAttribute(element: Element, name: string, value: string): void {
  const inMathML = element.namespaceURI === 'http://www.w3.org/1998/Math/MathML';
  const sink = sinkOf(element.localName.toLowerCase(), name, inMathML);
  const checked = sink === undefined ? value : admit(sink, value);
  if (checked === nothing) element.removeAttribute(name);
  else element.setAttribute(name, textOf(checked));
}
