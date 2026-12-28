// The places where a value bound in a template can run as script, and the check `render()` makes
// there. `render.ts` walks the templates; this module knows what a position is and whether a value may
// go there.
//
// lit-html says itself where each value goes: a template is rendered once, before its first use, with a
// directive in place of every value, and the directives keep the parts they are given.
//
// Limits and rejected designs: packages/view/DESIGN.md, `script-sinks.ts`.
import { noChange, nothing, render } from 'lit-html';
import {
  type AttributePart,
  type ChildPart,
  Directive,
  directive,
  type DirectiveResult,
  type Part,
  PartType,
} from 'lit-html/directive.js';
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
  readonly last: number;
  /** The static text before the first value, then after each value. */
  readonly texts: readonly string[];
}

/** A value between tags. */
export const CHILD = 'child';
/** The value of an `@event`. */
export const EVENT = 'event';
/** What a value's position is; `undefined` for one with nothing to check. */
export type Slot = BoundSink | typeof CHILD | typeof EVENT | undefined;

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

/** The sink that `name` is on `element`, if it is one. `name` has lit-html's `.` for a property. */
function sinkOf(element: Element, name: string): Sink | undefined {
  const tag = element.localName.toLowerCase();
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
  const custom =
    tag.includes('-') &&
    element.namespaceURI !== 'http://www.w3.org/1998/Math/MathML' &&
    tag !== 'annotation-xml';
  if (/^on[a-z]/.test(attribute) && (!custom || attribute in HTMLElement.prototype)) {
    return { kind: 'handler', name, neutral: nothing, tag };
  }
  const key = `${tag} ${attribute}`;
  if (HTML_ATTRIBUTE.test(key)) return { kind: 'html', name, neutral: nothing, tag };
  if (SCRIPT_ADDRESS.test(key)) return { kind: 'address', name, neutral: nothing, tag };
  if (custom || !URL_ATTRIBUTE.test(key)) return undefined;
  return { kind: 'url', name, neutral: key.endsWith('action') ? INERT_URL : nothing, tag };
}

/** Keeps the part it is given as the one of the value `index`, and writes nothing. */
const probe = /* @__PURE__ */ directive(
  class extends Directive {
    override render(_parts: Part[], _index: number): unknown {
      return nothing;
    }
    override update(part: Part, [parts, index]: [Part[], number]): unknown {
      parts[index] = part;
      return nothing;
    }
  }
);

// The copy of a template stays in the document of its `<template>`, which has no custom elements, runs
// no script and loads nothing.
const INERT_SCOPE = { importNode: <T extends Node>(node: T): T => node.cloneNode(true) as T };

/**
 * The position of each value of a template, from the parts lit-html makes for it. One that lit-html
 * writes nowhere has none. lit-html keeps the template it prepares here for the render that follows.
 */
function readSlots(strings: TemplateStringsArray, type: unknown): readonly Slot[] {
  const parts: Part[] = [];
  const values = strings.slice(1).map((_, index) => probe(parts, index));
  render({ ['_$litType$']: type, strings, values }, document.createElement('template').content, {
    creationScope: INERT_SCOPE,
  });
  const slots: Slot[] = [];
  // `forEach` leaves out the values without a part.
  parts.forEach((part, index) => {
    // A later value of an attribute shares the part, and the slot, of the first.
    slots[index] = part === parts[index - 1] ? slots[index - 1] : slotOf(part, index);
  });
  return slots;
}

function slotOf(part: Part, first: number): Slot {
  if (part.type === PartType.EVENT) return EVENT;
  if (part.type === PartType.CHILD) {
    const tag = (part as ChildPart).parentNode.nodeName.toLowerCase();
    if (tag !== 'script') return CHILD;
    return { first, kind: 'html', last: first, name: 'text', neutral: '', tag, texts: ['', ''] };
  }
  if (part.type !== PartType.ATTRIBUTE && part.type !== PartType.PROPERTY) return undefined;
  const { element, name, strings: texts = ['', ''] } = part as AttributePart;
  const sink = sinkOf(element, part.type === PartType.PROPERTY ? `.${name}` : name);
  // `href="/users/${id}"`: the static text settled that this is no script URL.
  if (sink?.kind === 'url' && !isList(sink) && !couldBecomeScriptUrl(texts[0]!)) return undefined;
  return sink && { ...sink, first, last: first + texts.length - 2, texts };
}

const slotsOf = new WeakMap<TemplateStringsArray, readonly Slot[]>();

/** The position of each value of the template with these `strings`, read on the first call. */
export function templateSlots(strings: TemplateStringsArray, type: unknown): readonly Slot[] {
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

function refusal(sink: Sink): Error {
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

function refuse(sink: Sink, before: string): unknown {
  // A bare `process.env.NODE_ENV` read in a `try`, as in `safeUrl`: a production bundle drops the
  // message, and a page with no `process` (an import map) gets the production behavior.
  try {
    if (process.env.NODE_ENV !== 'production') throw refusal(sink);
  } catch (error) {
    if (typeof process !== 'undefined' || (error as Error | null)?.name !== 'ReferenceError') {
      throw error;
    }
  }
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
  const sink = sinkOf(element, name);
  const checked = sink === undefined ? value : admit(sink, value);
  if (checked === nothing) element.removeAttribute(name);
  else element.setAttribute(name, textOf(checked));
}
