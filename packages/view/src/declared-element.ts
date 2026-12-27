// The base class of every published element (ADR-0041): its options come from one declaration
// (`element-declaration.ts`), as properties and attributes that share one stored value.
//
// Rendering:
//   - The first render, on connect, is synchronous. After that every write asks for one render in a
//     microtask, however many there are; `updateComplete` resolves after it. `focus()`, `blur()` and
//     `click()` do a pending render first.
//   - An option reads back as soon as it is written, and `optionChanged()` runs in the same call, for
//     what must be right at once (the form value and the validity).
//   - What the element renders sits before a comment of its own. The author's children are never moved,
//     changed or removed, wherever the host puts them.
//
// Two forms (ADR-0041 §4):
//   - An authored control (`declaration.control.authored` matches a child): `decorate()` says what to
//     add to it. One `MutationObserver` puts the additions back when the host rewrites an attribute,
//     adds children or replaces the control. The options in `control.native` are the control's own:
//     their properties read and write it.
//   - Otherwise `template()` renders the element from its options. The same observer notices a control
//     that arrives later: Angular connects an element before it creates its children.
//
// `defer-hydration` keeps the element inactive until the attribute goes. Options are stored meanwhile.
//
// Reasoning: packages/view/DESIGN.md, `declared-element.ts`.
import { nothing, type RootPart } from 'lit-html';
import { checkDeclaredElement, reportInvalidOption } from './declared-element-checks.js';
import { coerceDeclaredAttr } from './define-view-attributes.js';
import { isSkippedAttributeReplay, skipUpgradeAttributeReplay } from './define-view-inputs.js';
import type {
  ViewEventDeclaration,
  ViewEventDetailArgs,
  ViewPropValue,
} from './define-view-types.js';
import { AddedAttributes, type Additions } from './element-additions.js';
import {
  resolveDeclaration,
  type AnyElementDeclaration,
  type DeclaredSurface,
  type ElementOptions,
  type EventsOf,
  type ResolvedDeclaration,
  type ResolvedOption,
} from './element-declaration.js';
import { valueEvent, type InputSource } from './forms/value-events.js';
import { HTMLElementBase } from './html-element-base.js';
import type { MessageSource } from './messages.js';
import { cancelParserWait, isBeingParsed, waitForParser } from './parser-wait.js';
import { render } from './render.js';
import { untrack } from './signals.js';
import { takeOwnProperty } from './upgrade-properties.js';

/** What `decorate()` adds for an authored control. */
export interface ControlAdditions extends Additions {
  /** What the element shows of its own, after the author's children. */
  readonly content?: unknown;
  /** Classes for the `<label>` around the control, if there is one inside the tag. */
  readonly labelClass?: string;
}

/** The `<label>` that names an element from outside it. A control refers to `ids` with
 * `aria-labelledby` when they are there, and takes `text` as its `aria-label` otherwise. */
export interface OutsideLabel {
  /** The ids of the labels, if every one has an id. */
  readonly ids: string | undefined;
  readonly text: string;
}

/** The attributes that are watched on a control and its label whatever `decorate()` returns. */
const LIST_ATTRIBUTES = ['class', 'aria-describedby', 'data-invalid'];
const settled: Promise<void> = Promise.resolve();

// A bare `process.env.NODE_ENV` read in a `try`, for the reasons at `signals.ts`'s NODE_ENV gate: a
// production bundle folds the branch and drops the checks. A page with no `process` gets them.
interface Checks {
  readonly check: typeof checkDeclaredElement;
  readonly reportInvalid: typeof reportInvalidOption;
}
let checks: Checks | undefined;
try {
  if (process.env.NODE_ENV !== 'production') {
    checks = { check: checkDeclaredElement, reportInvalid: reportInvalidOption };
  }
} catch (error) {
  if (typeof process !== 'undefined' || (error as Error | null)?.name !== 'ReferenceError') {
    throw error;
  }
  checks = { check: checkDeclaredElement, reportInvalid: reportInvalidOption };
}

/** The value of `raw`, the text of `attribute`, for `option` of `host`; `undefined` shows the default. */
export function parseOption(
  host: HTMLElement,
  option: ResolvedOption,
  attribute: string,
  raw: string | null
): ViewPropValue | undefined {
  return coerceDeclaredAttr(raw, option.conversion!, {
    attribute,
    key: option.name,
    reject: (value, reason) => checks?.reportInvalid(host, option, value, reason),
    viewName: host.localName,
  });
}

/** A property write as the value to store; `undefined` shows the default. Text goes through the
 * attribute's parser, so a host that writes `'3'` or a misspelled choice gets the same result. */
export function acceptOption(host: HTMLElement, option: ResolvedOption, value: unknown): unknown {
  if (option.kind === 'property' || value === undefined) return value;
  if (value === null) return undefined;
  if (option.kind === 'boolean') return Boolean(value);
  if (typeof value === 'object') {
    if (option.rich || option.fallback !== undefined || option.pair !== undefined) return value;
  } else if (value === '' && (option.kind === 'number' || option.choices !== undefined)) {
    return undefined; // how a framework clears a property
  }
  return parseOption(host, option, option.attribute ?? option.name, String(value));
}

/** The names of the required options that `read` gives no value for. */
export const missingOptions = (
  { byName, declaration }: ResolvedDeclaration,
  read: (option: ResolvedOption) => unknown
): readonly string[] =>
  (declaration.required ?? []).filter((name) => {
    const value = read(byName.get(name)!);
    return value === undefined || value === null || value === '';
  });

/** Fire the event `name` of `declaration` from `host`. Returns `false` when it was cancelled. */
export function emitDeclared(
  host: HTMLElement,
  declaration: AnyElementDeclaration,
  name: string,
  detail: unknown
): boolean {
  const declared = declaration.events?.[name];
  if (declared === undefined) throw new Error(`<${host.localName}> declares no event "${name}".`);
  return host.dispatchEvent(
    declared === 'native'
      ? name === 'input' || name === 'change'
        ? valueEvent(name, detail as InputSource | undefined)
        : new Event(name, { bubbles: true })
      : new CustomEvent(name, {
          bubbles: declared.bubbles ?? true,
          cancelable: declared.cancelable ?? false,
          composed: declared.composed ?? true,
          detail,
        })
  );
}

/** Development only: report that `host` renders nothing because options are missing. */
export function reportMissing(
  host: HTMLElement,
  declaration: AnyElementDeclaration,
  missing: () => readonly string[]
): void {
  if (checks === undefined) return;
  // Once the host has finished with the element.
  queueMicrotask(() => {
    const names = host.isConnected ? missing() : [];
    checks?.check(host, {
      control: null,
      declaration,
      missing: names,
      nodes: [],
      onTag: [],
      role: undefined,
    });
  });
}

/** The base class; `declaredElement()` builds a subclass of it for one declaration. */
export abstract class DeclaredElement<
  D extends AnyElementDeclaration = AnyElementDeclaration,
> extends HTMLElementBase {
  readonly #definition: ResolvedDeclaration;
  /** What was set, by option name. A missing entry shows the option's default. */
  readonly #values = new Map<string, unknown>();
  /** The options whose attribute this element wrote, for a property, and no host since. */
  readonly #reflected = new Set<string>();
  #active = false;
  #checking = false;
  #pending = false;
  #update = settled;
  #internals: ElementInternals | undefined;
  #control: HTMLElement | null = null;
  /** What `decorate()` last returned. */
  #additions: ControlAdditions | undefined;
  #controlAdditions: AddedAttributes | undefined;
  #labelAdditions: AddedAttributes | undefined;
  #tagAdditions: AddedAttributes | undefined;
  #writingTag = false;
  #observer: MutationObserver | undefined;
  #watched: Element | null | undefined;
  #labelObserver: MutationObserver | undefined;
  /** What the element rendered: the nodes from `#part.startNode` to `#end`, a comment of its own. */
  #part: RootPart | undefined;
  #end: Comment | undefined;
  #unsubscribe: (() => void) | undefined;

  public constructor(definition: ResolvedDeclaration) {
    super();
    this.#definition = definition;
    // Own properties here were written before the tag was defined; an instance has none otherwise.
    for (const name of Object.keys(this)) {
      const option = definition.byName.get(name);
      if (option === undefined) continue;
      const value = acceptOption(this, option, takeOwnProperty(this, name));
      if (value === undefined) continue;
      this.#values.set(name, value);
      if (option.attribute !== undefined && this.hasAttribute(option.attribute)) {
        skipUpgradeAttributeReplay(this, option.attribute);
      }
    }
    if ('formAssociated' in this.constructor && this.constructor.formAssociated === true) {
      this.addEventListener('click', DeclaredElement.#forwardLabelClick, true);
    }
  }

  /** Define the accessor of every option of `definition` on `prototype`. */
  static installOptions(prototype: object, definition: ResolvedDeclaration): void {
    for (const option of definition.byName.values()) {
      Object.defineProperty(prototype, option.name, {
        configurable: true,
        enumerable: true,
        get(this: DeclaredElement): unknown {
          return this.#read(option);
        },
        set(this: DeclaredElement, value: unknown) {
          this.#write(option, acceptOption(this, option, value));
        },
      });
    }
  }

  /** Resolves after the pending render, or at once when there is none. */
  public get updateComplete(): Promise<void> {
    return this.#update;
  }

  // ── For the element class ──────────────────────────────────────────────────

  /** What to render from the options. Not called while a control is authored or a required option is
   * missing. */
  protected template(): unknown {
    return nothing;
  }

  /** What to add to the control an author wrote. */
  protected decorate(_control: HTMLElement): ControlAdditions {
    return {};
  }

  /** What to add to the element's own tag, beside the `display` of the declaration. */
  protected decorateTag(): Additions {
    return {};
  }

  /** Runs after every render. */
  protected updated(): void {}

  /** Runs in the same call as a write of `name`, before the render it asks for. Also runs for the
   * declaration's `tagAttributes`. */
  protected optionChanged(_name: string): void {}

  /** A `value` as it is read, for a range or a format that depends on other options. It is `undefined`
   * while nothing was set. Return `undefined` for a value that does not fit, which gives the default. */
  protected constrainOption(_name: string, value: unknown): unknown {
    return value;
  }

  /** The control an author wrote, or `null` in the attribute form. */
  protected get control(): HTMLElement | null {
    return this.#control;
  }

  /** The control inside, whoever made it: what takes focus and label clicks. */
  protected get focusTarget(): HTMLElement | null {
    const rendered = this.#definition.declaration.control?.rendered;
    return this.#control ?? (rendered === undefined ? null : this.querySelector(rendered));
  }

  /** False while the element is out of the document, still being parsed or waiting for hydration. */
  protected get isActive(): boolean {
    return this.#active;
  }

  /** The element's one `ElementInternals`. */
  protected get internals(): ElementInternals {
    return (this.#internals ??= this.attachInternals());
  }

  /** The built-in text: the declaration's source, with the `messages` of this instance over it. */
  protected get text(): NonNullable<D['messages']> extends MessageSource<infer M> ? M : never {
    const messages = this.#read(this.#definition.byName.get('messages')!) as object | undefined;
    // Not tracked: the element renders from its subscription.
    return untrack(() => this.#definition.declaration.messages!.read(messages)) as never;
  }

  /** Ask for a render, for a change the options do not show. */
  protected requestUpdate(): void {
    if (this.#pending || !this.#active) return;
    this.#pending = true;
    this.#update = settled.then(() => this.flushUpdate());
  }

  /** Do a pending render now, for an element that goes on with what it rendered: it measures it, or
   * moves focus into it. */
  protected flushUpdate(): void {
    if (this.#pending) this.#render();
  }

  /** Fire one of the declaration's events from the tag. Returns `false` when it was cancelled. A native
   * `input` takes the platform event behind it, if there is one, in place of a detail. */
  protected emit<K extends keyof EventsOf<D> & string>(
    name: K,
    ...detail: EventsOf<D>[K] extends ViewEventDeclaration<unknown>
      ? ViewEventDetailArgs<EventsOf<D>[K]>
      : [original?: InputSource]
  ): boolean {
    return emitDeclared(this, this.#definition.declaration, name, detail[0]);
  }

  /** Forget the current values, so that their defaults show: what a form reset does. */
  protected resetValues(): void {
    for (const option of this.#definition.byName.values()) {
      if (option.fallback === undefined || !this.#values.delete(option.name)) continue;
      this.optionChanged(option.name);
      this.requestUpdate();
    }
  }

  /**
   * The outside `<label>`s of a form-associated element. The template puts them on its control when
   * the element has no `label` of its own. A label that arrives in the same task or while the page
   * loads, and a change of its text, cause a render.
   */
  protected outsideLabel(): OutsideLabel | undefined {
    const labels = [...(this.internals.labels as NodeListOf<HTMLElement>)];
    this.#labelObserver?.disconnect();
    if (labels.length === 0) {
      if (this.#labelObserver !== undefined) return undefined;
      this.#labelObserver = new MutationObserver(() => this.requestUpdate());
      const again = (): void => this.requestUpdate();
      queueMicrotask(again);
      if (this.ownerDocument.readyState === 'loading') {
        this.ownerDocument.addEventListener('DOMContentLoaded', again, { once: true });
      }
      return undefined;
    }
    this.#labelObserver ??= new MutationObserver(() => this.requestUpdate());
    const text: string[] = [];
    for (const label of labels) {
      this.#labelObserver.observe(label, { characterData: true, childList: true, subtree: true });
      const walker = this.ownerDocument.createTreeWalker(label, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        // A label around the element holds the element's own text too.
        if (!this.contains(walker.currentNode)) text.push(walker.currentNode.nodeValue ?? '');
      }
    }
    return {
      ids: labels.every(({ id }) => id !== '') ? labels.map(({ id }) => id).join(' ') : undefined,
      text: text.join(' ').replaceAll(/\s+/g, ' ').trim(),
    };
  }

  // ── Platform callbacks ─────────────────────────────────────────────────────

  public connectedCallback(): void {
    if (this.isConnected && !this.hasAttribute('defer-hydration')) this.#activate();
  }

  public disconnectedCallback(): void {
    cancelParserWait(this);
    if (!this.#active) return;
    this.#active = false;
    this.#pending = false;
    this.#observer?.disconnect();
    this.#watched = undefined;
    this.#labelObserver?.disconnect();
    this.#unsubscribe?.();
    // A template's `ref` callbacks act on it: a removed `rejectNotice()` moves focus on.
    this.#part?.setConnected(false);
  }

  public attributeChangedCallback(name: string, _old: string | null, value: string | null): void {
    if (name === 'class' || name === 'hidden') {
      if (this.#active && !this.#writingTag) this.#syncTag();
      return;
    }
    if (name === 'defer-hydration') {
      if (value === null && this.isConnected) this.#activate();
      return;
    }
    if (isSkippedAttributeReplay(this, name)) return;
    const option = this.#definition.byAttribute.get(name);
    if (option === undefined) {
      this.#changed(name);
      return;
    }
    this.#reflected.delete(option.name);
    let next = parseOption(this, option, name, value);
    if (option.pair?.includes(name) === true) {
      // Kept under the attribute's name, which no option can have: it has a dash.
      this.#values.set(name, next);
      const pair = option.pair.map((attribute) => this.#values.get(attribute));
      next = pair.includes(undefined) ? undefined : (pair as unknown as ViewPropValue);
    }
    this.#store(option, next);
  }

  // ── Focus ──────────────────────────────────────────────────────────────────

  public override focus(options?: FocusOptions): void {
    this.flushUpdate();
    const target = this.focusTarget;
    if (target === null) super.focus(options);
    else target.focus(options);
  }

  public override blur(): void {
    const target = this.focusTarget;
    if (target === null) super.blur();
    else target.blur();
  }

  public override click(): void {
    this.flushUpdate();
    const target = this.focusTarget;
    if (target === null) super.click();
    else target.click();
  }

  /**
   * A click on a `<label>` arrives at the tag as a click of its own, which the platform sends to the
   * labelled element. It becomes a focus and a click on the control, or a focus alone where the
   * declaration says so. A click on the tag's own box,
   * beside the control, is left alone: the label's click keeps the pointer's place, which is outside.
   */
  static #forwardLabelClick(this: HTMLElement, event: MouseEvent): void {
    const host = this as DeclaredElement;
    if (event.target !== host) return;
    const { clientX: x, clientY: y } = event;
    for (const box of host.getClientRects()) {
      if (x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) return;
    }
    event.stopImmediatePropagation();
    host.flushUpdate();
    const target = host.focusTarget;
    target?.focus();
    if (host.#definition.declaration.control?.labelClick !== 'focus') target?.click();
  }

  // ── Options ────────────────────────────────────────────────────────────────

  #read(option: ResolvedOption): unknown {
    let value: unknown;
    const owner = this.#ownerOf(option);
    if (owner !== null) {
      value = acceptOption(this, option, Reflect.get(owner, option.name));
    } else {
      value = this.#values.get(option.name);
      if (value === undefined && option.fallback !== undefined) {
        value = this.#values.get(option.fallback);
      }
    }
    value = this.constrainOption(option.name, value);
    return value === undefined ? option.default : value;
  }

  /** The authored control, when `option` is one of its own members. An `<a>` has no `disabled`. */
  #ownerOf(option: ResolvedOption): HTMLElement | null {
    const control = this.#control;
    return option.native && control !== null && option.name in control ? control : null;
  }

  #write(option: ResolvedOption, value: unknown): void {
    const owner = this.#ownerOf(option);
    if (owner !== null) {
      this.#writeControl(owner, option, value);
      this.#changed(option.name);
    } else if (option.reflect) {
      // The attribute's callback stores the value.
      this.#reflect(option, value);
    } else {
      this.#store(option, value);
    }
  }

  #writeControl(control: HTMLElement, option: ResolvedOption, value: unknown): void {
    const next = value ?? option.default;
    // An empty text is no neutral value for every member: `maxLength = ''` allows no character.
    if (next === undefined) control.removeAttribute(option.attribute!);
    else Reflect.set(control, option.name, typeof next === 'number' ? String(next) : next);
  }

  #reflect({ attribute, name }: ResolvedOption, value: unknown): void {
    if (value !== undefined && value !== false) {
      const text = value === true ? '' : String(value);
      if (this.getAttribute(attribute!) === text) return;
      this.setAttribute(attribute!, text);
      this.#reflected.add(name);
      return;
    }
    this.removeAttribute(attribute!);
    // There may have been no attribute to remove, for a value from before the upgrade.
    this.#values.delete(name);
  }

  #store(option: ResolvedOption, value: unknown): void {
    if (Object.is(this.#values.get(option.name), value)) return;
    if (value === undefined) this.#values.delete(option.name);
    else this.#values.set(option.name, value);
    this.#changed(option.name);
  }

  #changed(name: string): void {
    this.optionChanged(name);
    this.requestUpdate();
  }

  // ── Rendering ──────────────────────────────────────────────────────────────

  #activate(): void {
    if (this.#active) return;
    const { byName, declaration } = this.#definition;
    if (declaration.control?.authored !== undefined && isBeingParsed(this)) {
      waitForParser(this, () => {
        if (this.isConnected) this.#activate();
      });
      return;
    }
    for (const option of byName.values()) {
      // Written before the upgrade, when there was nothing to reflect it.
      const value = option.reflect ? this.#values.get(option.name) : undefined;
      if (value !== undefined) this.#reflect(option, value);
    }
    this.#active = true;
    this.#part?.setConnected(true);
    this.#unsubscribe = declaration.messages?.subscribe(() => this.requestUpdate());
    this.#render();
  }

  #render(records: readonly MutationRecord[] = this.#observer?.takeRecords() ?? []): void {
    this.#pending = false;
    const { control: declared } = this.#definition.declaration;
    const authored = declared?.authored;
    const control = authored === undefined ? null : this.#findControl(authored);
    if (control !== this.#control) this.#adopt(control);
    for (const { attributeName, target } of records) {
      if (target === control && attributeName !== null) {
        this.#controlAdditions?.authorWrote(attributeName);
      }
    }
    this.#syncTag();
    this.#additions = control === null ? undefined : this.decorate(control);
    let content: unknown = nothing;
    if (this.#additions !== undefined) {
      this.#controlAdditions!.apply(this.#additions);
      this.#decorateLabel(control!, this.#additions.labelClass);
      content = this.#additions.content ?? nothing;
    } else if (this.#missingOptions().length === 0) {
      content = this.template();
    }
    this.#renderOwn(content);
    if (authored !== undefined) this.#watch(control);
    if (checks !== undefined && !this.#checking) this.#scheduleCheck();
    this.updated();
  }

  /** The author's children: all of them but what this element rendered. */
  *#authorNodes(): Generator<ChildNode, void> {
    const start = this.#part?.startNode;
    for (let node = this.firstChild; node !== null; node = node.nextSibling) {
      if (node === start && this.#end?.parentNode === this) node = this.#end;
      else yield node;
    }
  }

  #findControl(selector: string): HTMLElement | null {
    if (this.firstChild === null) return null;
    for (const node of this.#authorNodes()) {
      if (node.nodeType !== Node.ELEMENT_NODE) continue;
      const element = node as HTMLElement;
      const found = element.matches(selector)
        ? element
        : element.querySelector<HTMLElement>(selector);
      if (found !== null) return found;
    }
    return null;
  }

  /** Take `control` as the authored one, or none, and take the additions off the previous one. */
  #adopt(control: HTMLElement | null): void {
    this.#controlAdditions?.release();
    this.#controlAdditions = control === null ? undefined : new AddedAttributes(control);
    this.#control = control;
    if (control === null) return;
    for (const option of this.#definition.byName.values()) {
      // A value the host wrote on the tag before the control was there. One from an attribute of the
      // tag is not the control's; development reports it.
      if (this.#ownerOf(option) === null || !this.#values.has(option.name)) continue;
      const ours = this.#reflected.has(option.name);
      if (option.attribute !== undefined && this.hasAttribute(option.attribute) && !ours) continue;
      this.#writeControl(control, option, this.#values.get(option.name));
      this.#values.delete(option.name);
      if (ours) this.removeAttribute(option.attribute!);
    }
  }

  #decorateLabel(control: HTMLElement, classes: string | undefined): void {
    const closest = classes === undefined ? null : control.closest('label');
    const label = closest !== null && this.contains(closest) ? closest : null;
    if (label !== (this.#labelAdditions?.element ?? null)) {
      this.#labelAdditions?.release();
      this.#labelAdditions = label === null ? undefined : new AddedAttributes(label);
    }
    this.#labelAdditions?.apply({ class: classes });
  }

  #syncTag(): void {
    const { display } = this.#definition.declaration;
    const { class: classes, ...additions } = this.decorateTag();
    // An author class overrides the browser's `[hidden]` rule, so ours gives way.
    const shown = display !== undefined && (this.hidden as unknown) !== true ? display : '';
    this.#tagAdditions ??= new AddedAttributes(this);
    this.#writingTag = true;
    this.#tagAdditions.apply({ ...additions, class: `${shown} ${classes ?? ''}` });
    this.#writingTag = false;
  }

  /** Render `content` after the author's children, into a part that ends at a comment of ours. */
  #renderOwn(content: unknown): void {
    if (this.#end?.parentNode !== this) {
      if (content === nothing && this.#part === undefined) return;
      // The first render, or the host emptied the tag.
      this.#part?.setConnected(false);
      this.#end = this.ownerDocument.createComment('');
      this.append(this.#end);
    }
    const end = this.#end!;
    this.#part = render(content, this, { renderBefore: end });
    if (this.#control === null || end.nextSibling === null) return;
    // The host added children after ours.
    const own: Node[] = [];
    for (let node = this.#part.startNode; node !== null; node = node.nextSibling) {
      own.push(node);
      if (node === end) break;
    }
    this.append(...own);
  }

  /** Watch for what the host does, and drop the records of our own writes. */
  #watch(control: HTMLElement | null): void {
    if (this.#watched === control) {
      this.#observer?.takeRecords();
      return;
    }
    this.#watched = control;
    this.#observer ??= new MutationObserver((records) => {
      // `attributeChangedCallback` has seen the tag's own attributes.
      if (records.every(({ target, type }) => type === 'attributes' && target === this)) return;
      const { authored } = this.#definition.declaration.control!;
      if (
        this.#control !== null ||
        this.#findControl(authored!) !== null ||
        (this.#end !== undefined && this.#end.parentNode !== this)
      ) {
        this.#render(records);
      } else if (checks !== undefined && !this.#checking) {
        this.#scheduleCheck();
      }
    });
    this.#observer.disconnect();
    this.#observer.observe(this, {
      childList: true,
      subtree: true,
      ...(control !== null && {
        attributeFilter: [...LIST_ATTRIBUTES, ...Object.keys(this.#additions?.attributes ?? {})],
      }),
    });
  }

  #missingOptions(): readonly string[] {
    return missingOptions(this.#definition, (option) => this.#read(option));
  }

  /** Development only: look at the element once the host has finished with it. */
  #scheduleCheck(): void {
    this.#checking = true;
    queueMicrotask(() => {
      // Children that came in this task have not reached the observer yet.
      const records = this.#active ? (this.#observer?.takeRecords() ?? []) : [];
      if (records.length > 0) this.#render(records);
      this.#checking = false;
      if (!this.#active) return;
      const { byName, declaration } = this.#definition;
      const role = this.#additions?.attributes?.['role'];
      checks?.check(this, {
        control: this.#control,
        declaration,
        missing: this.#control === null ? this.#missingOptions() : [],
        nodes: [...this.#authorNodes()],
        // Options of the control that were set on the tag.
        onTag: (declaration.control?.native ?? []).filter((name) => {
          const option = byName.get(byName.get(name)?.fallback ?? name)!;
          return option.stateful
            ? this.hasAttribute(option.attribute!)
            : this.#values.has(option.name);
        }),
        role: role === this.#control?.getAttribute('role') ? undefined : role,
      });
    });
  }
}

/** The class `declaredElement()` returns: a base whose instances have the declared options. */
export type DeclaredElementClass<D extends AnyElementDeclaration> =
  (abstract new () => DeclaredElement<D> & ElementOptions<D> & DeclaredSurface<D>) & {
    readonly declaration: D;
    readonly observedAttributes: readonly string[];
  };

/**
 * The base class for the element of `declaration`: its options are typed properties, and attributes
 * where the declaration says so. A subclass adds `template()` and, for an element that takes an
 * authored control, `decorate()`.
 *
 * ```ts
 * export class MeterElement extends declaredElement(meterDeclaration) {
 *   protected override template(): TemplateResult {
 *     return html`<span class=${this.size}>${this.label}: ${this.value}</span>`;
 *   }
 * }
 * ```
 */
export function declaredElement<D extends AnyElementDeclaration>(
  declaration: D
): DeclaredElementClass<D> {
  const definition = resolveDeclaration(declaration);
  abstract class Declared extends DeclaredElement<D> {
    static readonly declaration = declaration;
    static readonly observedAttributes = definition.observedAttributes;

    constructor() {
      super(definition);
    }
  }
  for (const name of definition.byName.keys()) {
    const entry = declaration.props?.[name];
    const platform = typeof entry === 'object' && entry.platform === true;
    if (!platform && name in Declared.prototype) {
      throw new Error(
        `declareElement: "${name}" is a member of HTMLElement or of the element's base class. ` +
          'Rename the option, or declare `platform: true` when it means the same as in HTML.'
      );
    }
  }
  DeclaredElement.installOptions(Declared.prototype, definition);
  return Declared as unknown as DeclaredElementClass<D>;
}
