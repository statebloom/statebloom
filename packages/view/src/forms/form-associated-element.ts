// The form-associated custom-element base: an `attachInternals()` base with draft→commit semantics,
// per-field Zod-issue surfacing, and ADR-0008 `data-*` state exposure.
//
// Message text comes from the message catalog (`messages.ts`): a subclass reads it as `this.text`, and
// one with text of its own overrides `messageSource`. A mounted element follows a change of the
// language or of its `messages` property, the errors it shows included.
import { html, nothing, type TemplateResult } from 'lit-html';
// The package's own batching `render()` wrapper (auto-batched template-bound `@event=` handlers),
// not lit-html's raw export; the same `render` exported via `@statebloom/view`.
import { CustomStates } from '../custom-states.js';
import { render } from '../render.js';
import { HTMLElementBase } from '../html-element-base.js';
import { nameCheck } from '../name-check-gate.js';
import { noValidateCheck } from '../native-validation-check.js';
import { listenPress } from '../press-start.js';
import { type ConstraintViolation, formControl, type FormSubmission } from './form-control.js';
import type { AttributesWithoutProperty, templateSurface } from '../template-checks.js';
import { takeOwnProperty } from '../upgrade-properties.js';
import {
  InstanceMessages,
  type FormMessages,
  type FormSchemaIssue,
  type MessageSource,
} from '../messages.js';
import { formMessageSource } from './form-text.js';

/** The discriminated result `parseDraft` must return: either the parsed `Value` on success, or every
 * {@link FormSchemaIssue} on failure — mirroring a Zod `safeParse()` result without importing Zod. */
export type FormSchemaResult<Value> =
  | { readonly data: Value; readonly success: true }
  | {
      readonly error: { readonly issues: readonly FormSchemaIssue[] };
      readonly success: false;
    };

/** What a host can write before the tag is defined, in the order it is applied again: the first
 * render sees `readOnly` and the form members, and a value outranks the draft of the first
 * `configure()`. A subclass takes its own properties with `upgradeProperties()` or `declaredOptions()`. */
const UPGRADED_PROPERTIES = [
  'messages',
  'readOnly',
  'name',
  'disabled',
  'required',
  'defaultValue',
  'defaultChecked',
  'value',
  'checked',
];

/** An issue that is shown, and who raised it: the text of a commit failure is shown as it is. */
interface ShownIssue {
  readonly issue: FormSchemaIssue;
  readonly source: 'commit' | 'parse';
}

/** What ends a press. One that starts a drag of selected text ends in WebKit with `dragend` alone. */
const PRESS_END_EVENTS = ['pointerup', 'pointercancel', 'dragend'] as const;

/** A commit that failed without saying why. */
const SAVE_FAILED: ShownIssue = { issue: { message: '', path: [] }, source: 'commit' };

// Per-instance sequence source: every generated id embeds it so two forms on one page never share
// an id (a duplicate id silently breaks `label[for]` and `aria-describedby`).
let formInstanceSeq = 0;

/** `aria-describedby` is a space-separated ID reference list, so it must be read and written as a
 * token list rather than a single string; the merge policy on `fieldErrorId` depends on telling this
 * form's own tokens apart from a consumer's. */
function describedByTokens(element: HTMLElement): readonly string[] {
  const ids = takesDescription(element)
    ? element.describedby
    : element.getAttribute('aria-describedby');
  return (ids ?? '').split(/\s+/u).filter(Boolean);
}

function writeDescribedBy(element: HTMLElement, tokens: readonly string[]): void {
  const ids = tokens.join(' ');
  if (takesDescription(element)) element.describedby = ids || undefined;
  else if (ids === '') element.removeAttribute('aria-describedby');
  else element.setAttribute('aria-describedby', ids);
}

function writeInvalid(element: HTMLElement, invalid: boolean): void {
  if ('invalid' in element) (element as { invalid: boolean }).invalid = invalid;
  else if (invalid) element.setAttribute('aria-invalid', 'true');
  else element.removeAttribute('aria-invalid');
}

/** Whether a named control is a published field such as `<sb-input>`. Its native control is inside it
 * and has no name, so it gets its description and its validity as options. */
const takesDescription = (
  element: HTMLElement
): element is HTMLElement & { describedby: string | undefined } => 'describedby' in element;

/**
 * Equality over the values `structuredClone` preserves (the pristine baseline is one), so `isDirty`
 * sees edits inside `Map`/`Set`/`Date` fields and never throws on a bigint. JSON's leniencies apply,
 * so a plain JSON draft compares as it would under `JSON.stringify`: object members that are
 * `undefined` or functions are ignored. Key order is not significant. `Set` members and `Map` keys
 * match by identity first and by content second (the clone holds copies of object members), so the
 * common primitive case stays linear. Two blobs or files are equal when their metadata is: their
 * content cannot be read at once.
 */
const tagOf = (value: object): string => Object.prototype.toString.call(value);
const isDate = (value: object): value is Date => tagOf(value) === '[object Date]';
const isSet = (value: object): value is Set<unknown> => tagOf(value) === '[object Set]';
const isMap = (value: object): value is Map<unknown, unknown> => tagOf(value) === '[object Map]';

/** What tells an object from another of its kind, for the kinds without members of their own. The clone
 * of an error can lose its name. */
const FACTS: Readonly<Record<string, readonly string[]>> = {
  Blob: ['size', 'type'],
  Error: ['message'],
  File: ['size', 'type', 'name', 'lastModified'],
  RegExp: ['source', 'flags'],
};

/** The bytes or the {@link FACTS} of `value`, or `undefined` for a kind that has members. */
function platformContent(value: object): Uint8Array | readonly unknown[] | undefined {
  const view = ArrayBuffer.isView(value);
  if (view || tagOf(value) === '[object ArrayBuffer]') {
    const buffer = view ? value.buffer : (value as ArrayBuffer);
    // One that was transferred is empty, and a view of it throws.
    if (buffer.byteLength === 0) return [];
    return view
      ? new Uint8Array(buffer, value.byteOffset, value.byteLength)
      : new Uint8Array(buffer);
  }
  const kind = tagOf(value).slice('[object '.length, -1);
  // An application names its own kinds, `constructor` included.
  if (!Object.hasOwn(FACTS, kind)) return undefined;
  return FACTS[kind]!.map((name) => (value as Record<string, unknown>)[name]);
}

function draftValuesEqual(a: unknown, b: unknown): boolean {
  if (a === b || Object.is(a, b)) {
    return true;
  }
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    return false;
  }
  if (isDate(a) || isDate(b)) {
    return isDate(a) && isDate(b) && Object.is(a.getTime(), b.getTime());
  }
  if (isSet(a) || isSet(b)) {
    return (
      isSet(a) &&
      isSet(b) &&
      a.size === b.size &&
      unorderedEqual(
        [...a].filter((member) => !b.has(member)),
        [...b].filter((member) => !a.has(member)),
        draftValuesEqual
      )
    );
  }
  if (isMap(a) || isMap(b)) {
    return (
      isMap(a) &&
      isMap(b) &&
      a.size === b.size &&
      [...a].every(([key, value]) => !b.has(key) || draftValuesEqual(value, b.get(key))) &&
      unorderedEqual(
        [...a].filter(([key]) => !b.has(key)),
        [...b].filter(([key]) => !a.has(key)),
        ([keyA, valueA], [keyB, valueB]) =>
          draftValuesEqual(keyA, keyB) && draftValuesEqual(valueA, valueB)
      )
    );
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, index) => draftValuesEqual(item, b[index]))
    );
  }
  const contentA = platformContent(a);
  const contentB = platformContent(b);
  if (contentA !== undefined || contentB !== undefined) {
    return (
      tagOf(a) === tagOf(b) &&
      contentA!.length === contentB!.length &&
      contentA!.every((item, index) => item === contentB![index])
    );
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keysA = Object.keys(left).filter((key) => isSerialisedMember(left[key]));
  const keysB = Object.keys(right).filter((key) => isSerialisedMember(right[key]));
  return (
    keysA.length === keysB.length &&
    keysA.every((key) => Object.hasOwn(right, key) && draftValuesEqual(left[key], right[key]))
  );
}

/** The JSON type of `value`, told apart as far as a restored member needs it. */
function jsonTypeOf(value: unknown): string {
  return value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
}

/** The members of the JSON object `state`, or `null` when it is not one. */
function parseMembers(state: string): Record<string, unknown> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(state);
  } catch {
    return null;
  }
  return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : null;
}

/** Whether `value` is or holds a file or another object of the platform that JSON writes as `{}`. */
const holdsPlatformContent = (value: unknown): boolean =>
  typeof value === 'object' &&
  value !== null &&
  (platformContent(value) !== undefined ||
    Object.values(listed(value) as object).some(holdsPlatformContent));

/** `state` without the members of `draft` that {@link holdsPlatformContent}, where they stand in it as
 * {@link serializeJson} writes them. A serialisation of its own, which may keep a file, stays. */
function withoutPlatformContent(draft: object, state: string): string {
  const lost = Object.entries(draft).filter(([, value]) => holdsPlatformContent(value));
  const members = lost.length === 0 ? null : parseMembers(state);
  if (members === null) return state;
  for (const [name, value] of lost) {
    if (JSON.stringify(members[name]) === serializeJson(value)) delete members[name];
  }
  return JSON.stringify(members);
}

/**
 * `current` with the members of a serialised draft (`state`, as `serializeFormValue`'s default wrote
 * it) that `accepts` laid over it, or `null` when `state` is not a JSON object. A member whose current
 * value is one of the structured-clone values JSON cannot round-trip (`Set`, `Map`, `Date`, bigint, a file)
 * keeps its current value: the serialised form is lossy for them. `__proto__` is never copied:
 * assigning it would replace the draft's prototype.
 */
function mergeSerialisedDraft<Draft extends object>(
  current: Draft,
  state: string,
  accepts: (name: string, value: unknown) => boolean
): Draft | null {
  const parsed = parseMembers(state);
  if (parsed === null) return null;
  const merged = { ...current } as Record<string, unknown>;
  for (const [key, member] of Object.entries(parsed)) {
    if (key === '__proto__') {
      continue;
    }
    const existing = merged[key];
    const lossy =
      typeof existing === 'bigint' ||
      holdsPlatformContent(existing) ||
      (typeof existing === 'object' &&
        existing !== null &&
        (listed(existing) !== existing || isDate(existing)));
    if (!lossy && accepts(key, member)) {
      merged[key] = member;
    }
  }
  return merged as Draft;
}

/** Whether `JSON.stringify` keeps an object member with this value (it drops these). */
function isSerialisedMember(value: unknown): boolean {
  return value !== undefined && typeof value !== 'function' && typeof value !== 'symbol';
}

/** Whether every item of `left` pairs with a distinct item of `right` under `equal`. */
function unorderedEqual<T>(
  left: readonly T[],
  right: readonly T[],
  equal: (a: T, b: T) => boolean
): boolean {
  if (left.length !== right.length) {
    return false;
  }
  const unmatched = [...right];
  return left.every((item) => {
    const index = unmatched.findIndex((candidate) => equal(item, candidate));
    if (index === -1) {
      return false;
    }
    unmatched.splice(index, 1);
    return true;
  });
}

/** `value`, with a `Set` or a `Map` as an array of its members or `[key, value]` entries. */
const listed = (value: unknown): unknown =>
  typeof value === 'object' && value !== null && (isSet(value) || isMap(value))
    ? [...value]
    : value;

/** The default form/commit value serialisation: JSON, with the structured-clone values JSON cannot
 * represent written out instead of throwing (a bigint, as its decimal string) or collapsing to `{}`
 * (a `Set` or a `Map`, see {@link listed}). */
function serializeJson(value: unknown): string {
  return JSON.stringify(value, (_key, member: unknown) =>
    typeof member === 'bigint' ? member.toString() : listed(member)
  );
}

/** A native form control, or an element with the same members (`form-control.ts`). Feature-detected
 * because the `[name]` query `applyValidityFromIssues`/`clearValidation` run over a rendered form can
 * match any element. */
interface NativeValidityTarget {
  setCustomValidity(message: string): void;
}

function hasNativeValidity(element: HTMLElement): element is HTMLElement & NativeValidityTarget {
  return typeof (element as Partial<NativeValidityTarget>).setCustomValidity === 'function';
}

/** Shared Tailwind class strings for form controls/buttons/errors, reused across every form primitive
 * in this directory (field.ts, field-array.ts, form-error-summary.ts, and this file) so the visual
 * language stays consistent without each one re-inventing its own token strings. */
// Sizing policy for SC 1.4.12 Text Spacing (AA); the full rule is the "Text-bearing control sizing
// (SC 1.4.12)" section of `guides/design_system_authoring.md`: every height but that of `.select` is a minimum. `.button`,
// `.input` and `.select` are as high as a medium button of `@statebloom/ui`, `--sb-control-md`, and
// never under `--sb-target-min`.
export const formClasses = {
  button:
    'sb:inline-flex sb:min-h-[max(var(--sb-control-md,2.5rem),var(--sb-target-min,24px))] sb:items-center sb:justify-center sb:rounded-control sb:px-4 sb:py-1 sb:font-[family-name:inherit] sb:text-[length:inherit] sb:leading-[inherit] sb:font-medium sb:transition-colors sb:focus-visible:outline-hidden sb:focus-visible:ring-focus sb:focus-visible:ring-[color:var(--sb-focus-ring)] sb:focus-visible:ring-offset-2 sb:focus-visible:ring-offset-[color:var(--sb-surface)] sb:disabled:pointer-events-none sb:disabled:opacity-50',
  buttonGhost:
    'sb:border-0 sb:bg-transparent sb:text-[color:var(--sb-app-fg)] sb:hover:bg-[color:var(--sb-surface-muted)]',
  buttonOutline:
    'sb:border sb:border-[color:var(--sb-border-strong)] sb:bg-transparent sb:text-[color:var(--sb-app-fg)] sb:hover:bg-[color:var(--sb-surface-muted)]',
  // Forced colors replace the fill with the button face, so a transparent border, which they paint,
  // is what keeps the button's shape.
  buttonPrimary:
    'sb:border sb:border-transparent sb:bg-[color:var(--sb-accent-strong)] sb:text-[color:var(--sb-accent-contrast)] sb:hover:bg-[color:var(--sb-accent-strong-hover)]',
  // The text color here must be `--sb-danger-soft-text` (ramp step 11), never `--sb-danger-strong`
  // (step 9). `-strong` is a solid-action token: it is guaranteed readable only as a fill behind
  // `--sb-danger-contrast` (guarantee G5) or as a border/shape (G4/G7), not as text on `--sb-danger-soft`
  // (step 3), where it measures 4.21:1 in the default theme and also fails Catppuccin Latte. Step 11
  // on step 3 is asserted >= 4.5:1 in light, dark, high-contrast, dark-high-contrast and the four
  // Catppuccin flavors by
  // `packages/ui/src/catppuccin-contrast.node.test.ts` and measures 6.09:1 in the default theme;
  // `field.ts` and `error-state.ts` use the same pairing. The
  // border stays `--sb-danger-strong`: a non-text pairing, so it keeps the error's visual prominence
  // without touching the readability guarantee.
  error:
    'sb:rounded-control sb:border sb:border-[color:var(--sb-danger-strong)] sb:bg-[color:var(--sb-danger-soft)] sb:p-3 sb:text-sm sb:text-[color:var(--sb-danger-soft-text)]',
  help: 'sb:text-xs sb:text-[color:var(--sb-text-muted)]',
  input:
    'sb:font-[family-name:inherit] sb:flex sb:min-h-[max(var(--sb-control-md,2.5rem),var(--sb-target-min,24px))] sb:w-full sb:rounded-control sb:border sb:border-[color:var(--sb-border-control)] sb:bg-[color:var(--sb-surface)] sb:px-3 sb:py-0.5 sb:text-base sb:md:text-sm sb:text-[color:var(--sb-app-fg)] sb:placeholder:text-[color:var(--sb-text-soft)] sb:focus:outline-hidden sb:focus:ring-focus sb:focus:ring-[color:var(--sb-focus-ring)] sb:disabled:cursor-not-allowed sb:disabled:opacity-50',
  invalid: 'sb:border-[color:var(--sb-danger-strong)]',
  // The same visual treatment as `.invalid` above, but selector-gated rather than JS-toggled:
  // static in the class string, painted only while the browser's own `:user-invalid` matches
  // (post-interaction + currently invalid per native Constraint Validation, which
  // `applyValidityFromIssues`'s `setCustomValidity` mirroring keeps in sync with
  // `validationIssuesByField`; see that method). Tailwind 4 ships `user-invalid:` built in, so
  // no `@custom-variant` is needed (unlike `:state()`).
  userInvalid: 'sb:user-invalid:border-[color:var(--sb-danger-strong)]',
  // The inline per-field message. Same `--sb-danger-soft-text` (ramp step 11) reasoning as `.error`
  // above: never `--sb-danger-strong`, a solid-action token with no readability guarantee as text.
  // Sized like `.help` (its non-error counterpart under a control) rather than like `.error`, which
  // is a boxed form-level banner.
  invalidText: 'sb:text-xs sb:font-medium sb:text-[color:var(--sb-danger-soft-text)]',
  // not-ui-text: utility classes
  label: 'sb:text-sm sb:font-semibold sb:text-[color:var(--sb-app-fg)]',
  // An outline rather than `.input`'s ring, in the same width and colour: Safari (macOS WebKit) does
  // not paint `box-shadow` on a natively drawn `<select>`, so a ring left it with no focus indicator.
  // `h-*`, because WebKit gives such a `<select>` its own height whatever the minimum is.
  select:
    'sb:font-[family-name:inherit] sb:flex sb:h-[max(var(--sb-control-md,2.5rem),var(--sb-target-min,24px))] sb:w-full sb:rounded-control sb:border sb:border-[color:var(--sb-border-control)] sb:bg-[color:var(--sb-surface)] sb:px-3 sb:py-0.5 sb:text-base sb:md:text-sm sb:text-[color:var(--sb-app-fg)] sb:focus:outline-focus sb:focus:outline-[color:var(--sb-focus-ring)] sb:disabled:cursor-not-allowed sb:disabled:opacity-50',
  textarea:
    'sb:font-[family-name:inherit] sb:flex sb:min-h-27.5 sb:w-full sb:resize-y sb:rounded-control sb:border sb:border-[color:var(--sb-border-control)] sb:bg-[color:var(--sb-surface)] sb:px-3 sb:py-2 sb:text-base sb:md:text-sm sb:text-[color:var(--sb-app-fg)] sb:placeholder:text-[color:var(--sb-text-soft)] sb:focus:outline-hidden sb:focus:ring-focus sb:focus:ring-[color:var(--sb-focus-ring)] sb:disabled:cursor-not-allowed sb:disabled:opacity-50',
} as const;

/**
 * Form-associated custom-element base with draft→commit semantics: a subclass builds a `Draft` from
 * its `Configuration` (`createDraft`), mutates it via `updateDraft`/`setDraft`, and on submit runs
 * `parseDraft` (a Zod-shaped validation) before calling the abstract `commitValue`. Per-field issues
 * are surfaced individually (`fieldError`/`fieldErrorEntries`), the form-level summary via
 * `validationSummary()`, and `submitting`/`readOnly`/`isDirty` as the ADR-0008 custom states
 * `:state(loading)`, `:state(readonly)` and `:state(dirty)` rather than hardcoded styling.
 *
 * The rule for errors: one shows until its field is edited or gone, or the next submit judges the
 * draft again, and the element is invalid exactly while one shows or {@link constraintViolation}
 * reports one. A live field is judged at each edit too, for the errors of `parseDraft` alone. An error
 * never stops the submit that would judge it, so the `<form>` in the template needs `novalidate`:
 * without it the browser refuses that submit for the message copied to the control.
 */
export abstract class FormAssociatedElement<
  Configuration,
  Draft extends object,
  CommitValue,
  Messages extends FormMessages = FormMessages,
>
  extends /* @__PURE__ */ formControl(HTMLElementBase)
{
  declare readonly [templateSurface]?: AttributesWithoutProperty<{ readonly required: boolean }>;

  /** Observed so that a `name` or `required` written later re-renders the control inside. */
  public static readonly observedAttributes: readonly string[] = ['name', 'required'];

  protected submitting = false;
  private readonly customStates = new CustomStates(() => this.internals);
  private configurationValue: Configuration | null = null;
  private draftValue: Draft | null = null;
  // `isDirty`, computed at its first read after the draft or the baseline was last written.
  private dirtyValue: boolean | undefined;
  private formValue: string | null = null;
  private initialDraftValue: Draft | null = null;
  // Whether the value was written, typed or restored since the draft was built or reset. Until then a
  // new default shows, as on a native control.
  private valueChanged = false;
  // The value and the default a host wrote before the draft existed.
  private early: { current?: { readonly value: unknown }; default?: { readonly value: unknown } } =
    {};
  private readOnlyValue = false;
  // The restorable state `refreshFormValue` last stored, stored again beside the commit value on submit.
  private restorableStateValue: string | null = null;
  private summaryMessage = '';
  // The first invalid control, where the browser points when the element reports the summary.
  private summaryAnchor: HTMLElement | undefined;
  private readonly validationIssuesByField = new Map<string, ShownIssue>();
  // Fields that currently validate live ("reward early, punish late"): a field enters this set the
  // first time it is blurred (or surfaced by a failed submit) and, once in it, re-validates on every
  // subsequent draft edit so its error clears as the user fixes it. A field not opted in via
  // `liveValidatedFields()` never enters this set, so such a field validates on submit only.
  private readonly touchedFields = new Set<string>();
  // The document of a primary-button pointer press that started inside this element and has not
  // ended yet (`null` when there is none). While it is set, a blur's validation render waits for the
  // press to end; see `onFocusOut`.
  private pressDocument: Document | null = null;
  private stopPresses: (() => void) | undefined;
  // A blur of a live-validated field whose validation render is waiting for the press to end.
  private blurRefreshPending = false;
  // Properties written on the element before its class was registered (a lazy chunk, a late
  // `defineElement`): captured by the constructor, replayed by `replayPreUpgradeWrites`.
  private preUpgradeWrites: Map<string, unknown> | undefined;
  private readonly instanceMessages = new InstanceMessages<Messages>(this.messageSource, () => {
    this.translateIssues();
    this.requestRender();
  });

  /** A number unique to this instance, allocated once at construction (so it is stable across
   * re-renders). Subclasses embed it in every id they render, as `fieldErrorId` must. */
  protected readonly instanceSeq: number = (formInstanceSeq += 1);

  /** The id of the text of this instance's form-level `validationSummary()`: the `aria-describedby`
   * target for an invalid control that has no per-field message element of its own (see
   * {@link fieldErrorId}). It is on a hidden copy beside the visible `[data-validation-summary]`. A
   * subclass that renders its own summary gives this id to an element that is no alert. */
  protected get validationSummaryId(): string {
    return `form-validation-error-${this.instanceSeq}`;
  }

  public constructor() {
    super();
    // The upgrade reuses the element object, so an assignment made while it was still a plain
    // `HTMLElement` is an own data property that shadows the prototype accessors below for the life
    // of the element (blank form, every later write swallowed). Take it off the instance here; replay
    // it through the setter on first connect (not now, while a subclass's fields are not initialised)
    // or, for an element upgraded while disconnected, at the next microtask.
    for (const name of UPGRADED_PROPERTIES) {
      if (!Object.hasOwn(this, name)) continue;
      this.preUpgradeWrites ??= new Map();
      this.preUpgradeWrites.set(name, takeOwnProperty(this, name));
    }
    if (this.preUpgradeWrites !== undefined) {
      queueMicrotask(() => this.replayPreUpgradeWrites());
    }
  }

  /** Whether this element has set the custom state `name` (`loading`, `readonly` or `dirty`), styled
   * as `:state(name)`. There is no public writer. */
  public hasCustomState(name: string): boolean {
    return this.customStates.has(name);
  }

  /** Author-set (not native) read-only state — the form is visible but not editable. Exposed as
   * `:state(readonly)` (ADR-0008 §6): styling lives in the consumer, never here. */
  public get readOnly(): boolean {
    return this.readOnlyValue;
  }

  public set readOnly(value: boolean) {
    if (this.readOnlyValue === value) {
      return;
    }
    this.readOnlyValue = value;
    this.requestRender();
  }

  /**
   * The value as text: what the form submits under the element's `name`. Writing it replaces the
   * draft, typing included, and leaves {@link defaultValue} alone. For a draft of several fields it is
   * the serialised draft; a control with one value overrides {@link draftValueOf} and
   * {@link draftWithValue}.
   */
  public get value(): string {
    return this.readControl('current', '');
  }

  public set value(value: string) {
    this.writeControl('current', String(value ?? ''));
  }

  /** What a form reset restores, and what shows until something changes the value. */
  public get defaultValue(): string {
    return this.readControl('default', '');
  }

  public set defaultValue(value: string) {
    this.writeControl('default', String(value ?? ''));
  }

  /** The current or the default value, or `fallback` while nothing has set one. For the accessors of a
   * subclass whose value is no text. */
  protected readControl<T>(which: 'current' | 'default', fallback: T): T {
    const draft = which === 'current' ? this.draftValue : this.initialDraftValue;
    if (draft !== null) return this.draftValueOf(draft) as T;
    const early = (which === 'current' ? this.early.current : undefined) ?? this.early.default;
    return early === undefined ? fallback : (early.value as T);
  }

  /** Write the current or the default value; before the first {@link configure} it is kept for the draft
   * that call builds. */
  protected writeControl(which: 'current' | 'default', value: unknown): void {
    if (this.draftValue === null || this.initialDraftValue === null) {
      this.early[which] = { value };
      return;
    }
    if (which === 'current') {
      const next = this.draftWithValue(this.draftValue, value);
      if (next !== null) this.setDraft(next);
      return;
    }
    const baseline = this.draftWithValue(this.initialDraftValue, value);
    if (baseline === null) return;
    const changed = this.valueChanged;
    this.rebaseDraft(baseline, changed ? this.draftValue : structuredClone(baseline));
    this.valueChanged = changed;
  }

  /** The value `draft` holds. The default is its {@link serializeFormValue}. */
  protected draftValueOf(draft: Draft): unknown {
    // After a submit the element submits the committed value, not the draft.
    return (draft === this.draftValue ? this.formValue : this.serializeFormValue(draft)) ?? '';
  }

  /** `draft` with `value` in place of the one it holds, or `null` to refuse it. The default reads text
   * as {@link restoreDraft} does. */
  protected draftWithValue(draft: Draft, value: unknown): Draft | null {
    return this.restoreDraft(draft, value as string);
  }

  /** Form-level unsaved-changes flag: true when the current draft differs from the
   * `initialDraftValue` snapshot taken by {@link configure}. Computed at the first read
   * after the draft or that baseline is replaced (`updateDraft`, `setDraft`, `rebaseDraft`,
   * `resetDraft`, the first {@link configure}) and cached until the next replacement, so a render that
   * changes neither (a blur, a submit state, a locale refresh) does not compare again. The draft is
   * replaced, never mutated in place, so the cache cannot go stale. The comparison is structural
   * over the values the snapshot's `structuredClone` preserves (`Map`, `Set`, `Date`, bigint, files,
   * buffers, nested objects and arrays), and serialises nothing. A file counts as another one when its
   * name, size, type or date differs. There is no field-level dirty tracking: `Draft`
   * carries no per-field key enumeration (unlike `validationIssuesByField`, which works because
   * Zod's `issue.path` names the failing field), and adding one would thread new generic
   * constraints through every subclass's `Draft` type. */
  public get isDirty(): boolean {
    if (!this.draftValue || !this.initialDraftValue) {
      return false;
    }
    this.dirtyValue ??= !draftValuesEqual(this.draftValue, this.initialDraftValue);
    return this.dirtyValue;
  }

  /**
   * Set what the form is built from. A subclass calls it from its own properties. The first call builds
   * the draft with {@link createDraft} and renders. A later one keeps the draft, which is the user's
   * unfinished input, and renders again; {@link configurationChanged} is where a subclass brings the draft
   * up to date with other data, through {@link rebaseDraft}.
   */
  protected configure(value: Configuration): void {
    if (this.configurationValue !== null) {
      this.configurationValue = value;
      // The kept draft's restorable state can depend on the configuration (a field that became a
      // secret must stop offering its value as state), so it is re-derived here too.
      this.refreshFormValue();
      this.requestRender();
      this.configurationChanged(value);
      return;
    }
    this.configurationValue = value;
    const { current, default: initial } = this.early;
    this.early = {};
    let draft = this.createDraft(value);
    if (initial !== undefined) draft = this.draftWithValue(draft, initial.value) ?? draft;
    this.initialDraftValue = structuredClone(draft);
    const pending = this.takePendingState();
    if (current !== undefined) draft = this.draftWithValue(draft, current.value) ?? draft;
    const restores = pending !== null && this.restoresFormState();
    if (restores) draft = this.restoreDraft(draft, pending.state) ?? draft;
    this.draftValue = draft;
    this.valueChanged = current !== undefined || restores;
    this.dirtyValue = undefined;
    this.touchedFields.clear();
    this.clearValidation();
    this.refreshFormValue();
    // Every draft replacement reaches the hook, after the baseline so `isDirty` reads true state. A
    // state restored before this first configuration is part of this draft.
    this.draftChanged(this.draftValue);
    this.requestRender();
    this.configurationChanged(value);
  }

  public override connectedCallback(): void {
    super.connectedCallback();
    this.replayPreUpgradeWrites();
    this.instanceMessages.connect();
    // Delegated blur listener for live per-field validation (a no-op for forms that opt no field in
    // via `liveValidatedFields()`). `focusout` bubbles (unlike `blur`), so one host listener covers
    // every control. A press and `click` time that blur's render around a mouse press (see
    // `onFocusOut`).
    this.addEventListener('focusout', this.onFocusOut);
    this.stopPresses = listenPress(this, this.onPointerDown);
    this.addEventListener('click', this.flushBlurRefresh);
    this.requestRender();
  }

  public disconnectedCallback(): void {
    this.instanceMessages.disconnect();
    this.removeEventListener('focusout', this.onFocusOut);
    this.stopPresses?.();
    this.removeEventListener('click', this.flushBlurRefresh);
    this.endPress();
    this.flushBlurRefresh();
  }

  public attributeChangedCallback(
    _name: string,
    _previous: string | null,
    _value: string | null
  ): void {
    // The stored state carries the name.
    this.syncSubmission();
    this.requestRender();
  }

  protected override formDisabledChanged(): void {
    this.requestRender();
  }

  protected override resetFormValue(): void {
    this.resetDraft();
  }

  protected override get formReady(): boolean {
    return this.draftValue !== null;
  }

  /** {@link restoreDraft} turns the state {@link restorableState} returned into a draft, which replaces
   * the current one (`isDirty` then compares it with the pristine baseline). */
  protected override restoreFormState(state: string | null): void {
    if (!this.restoresFormState()) return;
    const restored = this.restoreDraft(this.draft, state);
    if (restored !== null) this.setDraft(restored);
  }

  protected override autofillFormValue(text: string): void {
    this.value = text;
  }

  protected override formSubmission(): FormSubmission {
    return { state: this.restorableStateValue, value: this.formValue };
  }

  /**
   * Turn a restored `state` (what {@link restorableState} produced; `null` when it was empty) into
   * the draft to restore over `draft`, or `null` to ignore it. The default is the inverse of the
   * default JSON serialisation: the members of a JSON object that {@link restoresMember} accepts are
   * laid over `draft` (`Set`/`Map`/`Date`/bigint/`File`/`Blob`/buffer members keep their current value, JSON
   * being lossy for them), and anything else is ignored. A subclass that overrides `restorableState` (or `serializeFormValue`, which it defaults
   * to) overrides this too. A state can arrive before the first {@link configure}; it is then passed
   * here once the configuration is set, so `currentConfiguration` is always readable. A control
   * whose value must never be restored (a password) returns `null` here as well, which also discards
   * a state an older version stored.
   */
  protected restoreDraft(draft: Draft, state: string | null): Draft | null {
    return state === null
      ? null
      : mergeSerialisedDraft(draft, state, (name, value) =>
          this.restoresMember(name, value, draft)
        );
  }

  /**
   * Whether the member `name` of a restored state may replace that member of `draft` with `value`, a
   * parsed JSON value. The state can come from an older version of the page, so it can hold members
   * the draft no longer has or whose type has changed; one refused here keeps its current value.
   *
   * The default accepts a member the draft has as an own key when its current value is `null` or
   * `undefined`, or has the same JSON type as `value` (`null` and arrays count as types of their own).
   * It compares the top level only. Override it to declare or validate members the draft's current
   * values do not describe, and return `super.restoresMember(name, value, draft)` for the rest: an
   * optional member that starts absent, a nullable one that starts with a value, or the contents of
   * an array or object.
   *
   * Called by the default {@link restoreDraft} for each member of the state, except `__proto__` and
   * a member whose current value JSON cannot round-trip, which are never restored.
   */
  protected restoresMember(name: string, value: unknown, draft: Draft): boolean {
    if (!Object.hasOwn(draft, name)) {
      return false;
    }
    const current = (draft as Record<string, unknown>)[name];
    return current === null || current === undefined || jsonTypeOf(current) === jsonTypeOf(value);
  }

  public resetDraft(): void {
    if (!this.initialDraftValue) {
      return;
    }
    this.draftValue = structuredClone(this.initialDraftValue);
    this.valueChanged = false;
    this.dirtyValue = undefined;
    this.touchedFields.clear();
    this.clearValidation();
    this.refreshFormValue();
    this.draftChanged(this.draftValue); // a reset is a draft replacement like any other
    this.requestRender();
  }

  /** The configuration, or `null` before the first one. */
  protected get configurationOrNull(): Configuration | null {
    return this.configurationValue;
  }

  protected get currentConfiguration(): Configuration {
    if (!this.configurationValue) {
      throw new Error('Form element configuration is not set');
    }
    return this.configurationValue;
  }

  protected get draft(): Draft {
    if (!this.draftValue) {
      throw new Error('Form element draft is not initialized');
    }
    return this.draftValue;
  }

  protected abstract commitValue(
    value: CommitValue,
    configuration: Configuration
  ): Promise<void> | void;

  protected abstract createDraft(configuration: Configuration): Draft;

  protected abstract fieldLabel(field: string): string;

  protected abstract parseDraft(draft: Draft): FormSchemaResult<CommitValue>;

  protected abstract template(): TemplateResult;

  /** Overrides the built-in text for this element. */
  public get messages(): Partial<Messages> | undefined {
    return this.instanceMessages.override;
  }

  public set messages(messages: Partial<Messages> | undefined) {
    this.instanceMessages.override = messages;
  }

  /** Where the built-in text comes from. A subclass with text of its own overrides it with a
   * `messageSource()` that includes `formMessageSource`. Read once, by the constructor. */
  protected get messageSource(): MessageSource<Messages> {
    return formMessageSource as MessageSource<FormMessages> as MessageSource<Messages>;
  }

  /** The built-in text, with {@link messages} over it. */
  protected get text(): Messages {
    return this.instanceMessages.text;
  }

  /** The field names (matching `parseDraft` issue paths and control `name`s) that validate live:
   * "reward early, punish late": silent until first blurred, validated on blur, then re-validated on
   * every edit so the error clears as it's fixed. Default: none (submit-only). A subclass (e.g. the
   * declarative form auto-enabling email inputs) overrides this to opt fields in. */
  protected liveValidatedFields(): readonly string[] {
    return [];
  }

  // Blur of a live-validated control: mark it touched (it then validates live) and validate it once
  // so its error appears on blur, not per keystroke while the value is still being typed (punish late).
  //
  // A mouse press on Submit or Cancel moves focus on `mousedown`, so the blur fires between the press
  // and the release. Rendering the error then inserts the summary above the fields and moves the
  // button down before `mouseup`; the press and the release land on different elements and no `click`
  // reaches the button. So while a pointer press that started inside this element is in progress,
  // the field is marked touched at once but its validation render waits for the press to end: it
  // runs on the `click` the press produces, or after `pointerup`/`pointercancel` when there is no
  // click here. A blur from the keyboard (Tab) renders at once, as before.
  private readonly onFocusOut = (event: FocusEvent): void => {
    if (this.blurRefreshPending) {
      // A later blur while one is still waiting: the press that deferred it never ended here (its
      // release was lost, say to a context menu), so stop waiting for it.
      this.endPress();
      this.flushBlurRefresh();
    }
    if (!this.draftValue) {
      return;
    }
    // The control that lost focus, or the published field around it, which has the name.
    const control = (event.target as Element | null)?.closest('[name]');
    const name = control?.getAttribute('name') ?? null;
    if (!name || !this.liveValidatedFields().includes(name)) {
      return;
    }
    this.touchedFields.add(name);
    if (this.pressDocument !== null) {
      this.blurRefreshPending = true;
      return;
    }
    this.refreshTouchedValidation();
    this.requestRender();
  };

  /** A primary-button press starts: one inside this element, or one a subclass passes on from a button
   * outside that acts on it. Its end is watched on the document, so a release anywhere ends it, and a
   * blur during the press shows its error only then, so that the button does not move under the pointer. */
  protected readonly onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0) {
      return;
    }
    this.endPress();
    this.pressDocument = this.ownerDocument;
    for (const type of PRESS_END_EVENTS) {
      this.pressDocument.addEventListener(type, this.onPressEnd, true);
    }
  };

  // The press ended. After `pointercancel` or `dragend` no click follows, so a waiting blur renders now. After
  // `pointerup` the engine dispatches `mouseup` and `click` in the same task, and that click (when it
  // lands inside this element) renders it; the timer covers a release that produces no click here.
  // An engine may run input before timers, so the timer can fire after the next press has begun: it
  // then leaves the render to that press.
  private readonly onPressEnd = (event: Event): void => {
    this.endPress();
    if (!this.blurRefreshPending) {
      return;
    }
    if (event.type !== 'pointerup') {
      this.flushBlurRefresh();
      return;
    }
    setTimeout(() => {
      if (this.pressDocument === null) {
        this.flushBlurRefresh();
      }
    }, 0);
  };

  private endPress(): void {
    for (const type of PRESS_END_EVENTS) {
      this.pressDocument?.removeEventListener(type, this.onPressEnd, true);
    }
    this.pressDocument = null;
  }

  // Render the validation of a blur that waited for a press to end (a no-op when none is waiting).
  private readonly flushBlurRefresh = (): void => {
    if (!this.blurRefreshPending) {
      return;
    }
    this.blurRefreshPending = false;
    this.refreshTouchedValidation();
    this.requestRender();
  };

  /** Re-run `parseDraft` and reconcile only the touched (live) fields' errors against the result:
   * each touched field's error is set if it is invalid, cleared if it is valid. An error of a failed
   * commit stays while the field is valid: `parseDraft` did not raise it and cannot say that it is
   * gone. Untouched fields (and form-level issues, which surface only on submit) are left as they are.
   * Renders are the caller's responsibility. A no-op until at least one field has been touched. */
  private refreshTouchedValidation(): void {
    if (this.touchedFields.size === 0 || !this.draftValue) {
      return;
    }
    const parsed = this.parseDraft(this.draftValue);
    // The first issue of each field, as on submit.
    const issuesByField = new Map<string, FormSchemaIssue>();
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const field = typeof issue.path[0] === 'string' ? issue.path[0] : null;
        if (field && !issuesByField.has(field)) {
          issuesByField.set(field, issue);
        }
      }
    }
    for (const field of this.touchedFields) {
      const issue = issuesByField.get(field);
      if (issue) {
        this.validationIssuesByField.set(field, { issue, source: 'parse' });
      } else if (this.validationIssuesByField.get(field)?.source === 'parse') {
        this.validationIssuesByField.delete(field);
      }
    }
    this.applyValidityFromIssues();
  }

  /** Runs after every {@link configure}, once the form was rendered. */
  protected configurationChanged(_configuration: Configuration): void {}

  protected serializeFormValue(draft: Draft): string | null {
    return serializeJson(draft);
  }

  /**
   * The constraint-validation failure for `draft`, or `null` when it satisfies its constraints. A
   * control whose rendered element is a native `<input>` or `<textarea>` gets `required` from the
   * browser and never overrides this. One rendered as a `<button role="checkbox">` or similar has no
   * native constraint, so it reports `{ valueMissing: true }` here and the host fails
   * `form.checkValidity()` and blocks native submission like a native control would. Re-read after
   * every draft change, configuration push and render, and ignored while a submit or commit failure
   * holds a custom error, which owns the host's validity until it is cleared.
   */
  protected constraintViolation(_draft: Draft): ConstraintViolation | null {
    return null;
  }

  /**
   * The state handed to the browser beside the submission value
   * (`ElementInternals.setFormValue(value, state)`), which it persists with the session-history entry
   * and gives back through `formStateRestoreCallback` ({@link restoreDraft}). `formValue` is what
   * {@link serializeFormValue} just returned for `draft`, and the default returns it, so the draft is
   * serialised once per change. The default leaves out a member that holds a `File`, a `Blob` or a buffer,
   * which JSON writes as `{}`: after a restore the form keeps its own value there. Return `null` for a value that must not come back, such as a
   * password or a one-time code. That alone does not keep it off the disk: Chromium and Firefox also
   * write the submission value to their session files, unless the owning form has
   * `autocomplete="off"`. A form that nothing submits overrides {@link formSubmission} to pass no
   * value. Re-read after every draft change and configuration push, so it
   * may depend on `currentConfiguration`; a submit stores the last result again. Not called while
   * {@link restoresFormState} returns `false`.
   */
  protected restorableState(draft: Draft, formValue: string | null): string | null {
    return formValue === null ? null : withoutPlatformContent(draft, formValue);
  }

  /**
   * Whether this form hands the browser a restorable state at all. Return `false` for a form whose
   * draft should never come back on Back, tab reopen, session restore or autofill: the browser is
   * then given no state ({@link restorableState} is not called, so a costly one is not computed on
   * each edit) and a state it hands back anyway, one stored before, is ignored. The submission value
   * is unchanged, and the browser may keep it on disk; see {@link restorableState}. Default `true`. Read at every draft change and configuration push, so it may
   * depend on `currentConfiguration`.
   */
  protected restoresFormState(): boolean {
    return true;
  }

  /**
   * The submission value from a valid submit on, until the draft changes or the commit fails: the
   * draft is then the value again. A string commit value is submitted as
   * the raw string and a bigint as its decimal string, the way a native control submits its value;
   * any other value as JSON (see {@link serializeFormValue}). The restorable state is unaffected:
   * it stays {@link restorableState} of the draft.
   */
  protected serializeCommitValue(value: CommitValue): string | null {
    if (typeof value === 'string') return value;
    if (typeof value === 'bigint') return value.toString();
    return serializeJson(value);
  }

  /** Called after every draft replacement: `updateDraft`, `setDraft` (so `rebaseDraft` and a restored
   * form state), `resetDraft`, and the {@link configure} that builds the draft. The baseline is already
   * set, so `isDirty` reads the new state. */
  protected draftChanged(_draft: Draft): void {}

  /** Replace the fields named in `patch`. The edit clears the errors of those fields and any
   * form-level error; every other field keeps its error until it is edited or the form is submitted
   * again, and the summary is recomputed from the errors that remain. A live (touched) field is
   * re-validated, so its error clears as it is fixed or returns while it is still invalid. */
  protected updateDraft(patch: Partial<Draft>): void {
    this.draftValue = { ...this.draft, ...patch };
    this.valueChanged = true;
    this.dirtyValue = undefined;
    const showsErrors = this.summaryMessage !== '' || this.validationIssuesByField.size > 0;
    if (showsErrors) {
      for (const field of Object.keys(patch)) {
        this.validationIssuesByField.delete(field);
      }
      this.formLevelIssue = undefined;
    }
    // Both reconcile the controls and the summary with the remaining errors; the live pass also
    // re-validates the touched fields first.
    if (this.touchedFields.size > 0) {
      this.refreshTouchedValidation();
    } else if (showsErrors) {
      this.applyValidityFromIssues();
    }
    this.refreshFormValue();
    this.draftChanged(this.draftValue);
    this.requestRender();
  }

  /** Drop the errors of `fields` and what is remembered of the user's visit to them, for a form whose
   * fields come and go: nothing on the page could show or clear the error of a field that is gone. The
   * errors of the other fields stay, and the summary is recomputed from them. */
  protected dropFieldErrors(fields: Iterable<string>): void {
    let dropped = false;
    for (const field of fields) {
      this.touchedFields.delete(field);
      if (this.validationIssuesByField.delete(field)) dropped = true;
    }
    if (!dropped) return;
    this.applyValidityFromIssues();
    this.requestRender();
  }

  protected setDraft(value: Draft): void {
    this.draftValue = value;
    this.valueChanged = true;
    this.dirtyValue = undefined;
    this.clearValidation();
    this.refreshTouchedValidation();
    this.refreshFormValue();
    this.draftChanged(this.draftValue);
    this.requestRender();
  }

  /**
   * Replace the pristine baseline (what {@link isDirty} compares against and {@link resetDraft}
   * restores) together with the live draft. For a subclass whose entity is re-synced while the form is
   * open: it merges the fresh entity into the draft field by field (keeping what the user edited) and
   * passes the fresh baseline plus the merged draft, so `isDirty` stays true only for fields that still
   * differ from the fresh entity and Reset restores the fresh values.
   */
  protected rebaseDraft(baseline: Draft, draft: Draft): void {
    this.initialDraftValue = structuredClone(baseline);
    this.dirtyValue = undefined;
    this.setDraft(draft);
  }

  protected validationSummary() {
    if (!this.summaryMessage) {
      return nothing;
    }
    // What describes the controls is a hidden copy: VoiceOver leaves out a description that is an alert
    // (#454). It comes first, so the summary stays the last child where it was.
    return html`
      <span hidden id=${this.validationSummaryId}>${this.summaryMessage}</span>
      <div class=${formClasses.error} data-validation-summary role="alert" tabindex="-1">
        ${this.summaryMessage}
      </div>
    `;
  }

  protected isFieldInvalid(field: string): boolean {
    return this.validationIssuesByField.has(field);
  }

  /** Per-field message to render under the control, or as a `field()` primitive's `error` option.
   * `undefined` when that field is valid. Every invalid field is reported (not just the first), and
   * a single one too, although the summary then carries the same text: every error sits next to its
   * field. */
  protected fieldError(field: string): string | undefined {
    return this.fieldText(field);
  }

  /**
   * The stable id a subclass gives the element it renders {@link fieldError}'s text into, or
   * `undefined` when it has no inline slot at all (the default: such a subclass describes every
   * invalid control by the shared summary).
   *
   * The id must embed {@link instanceSeq} (and encode any whitespace in `field`) so it is unique per
   * instance and stays one `aria-describedby` token; this class recognizes only its own tokens.
   *
   * Independent of the field's current validity: this names the slot, it does not decide whether
   * the slot exists. The base points `aria-describedby` at it only when `fieldError` yields
   * text, which is the condition the subclass must render the slot on, so the two cannot disagree and
   * the attribute cannot dangle. Returning the id unconditionally also lets
   * {@link syncFieldDescribedBy} recognize and remove a stale token after the field recovers, which
   * an id that vanished with the error could not.
   *
   * Merge policy: an invalid control is described by its own per-field id when it has an inline
   * message, and by the shared summary id otherwise, never both, since they would read out the same
   * failure twice. The winning id is written first, ahead of any describedby tokens this class did
   * not author (a consumer's own help text, say), which are preserved verbatim; on recovery only this
   * class's own tokens are removed.
   */
  protected fieldErrorId(_field: string): string | undefined {
    return undefined;
  }

  /** Every currently-invalid field, as a plain array: the shape a form's template maps into
   * `formErrorSummary()`'s `errors` option (`form-error-summary.ts`). A read view over the same
   * `validationIssuesByField` map `fieldError`/`isFieldInvalid` read; it does not change what counts
   * as invalid or how issues are collected (`applyValidationIssues`, below). */
  protected fieldErrorEntries(): ReadonlyArray<{ field: string; message: string }> {
    return [...this.validationIssuesByField.keys()].map((field) => ({
      field,
      message: this.fieldText(field)!,
    }));
  }

  protected readonly handleCancel = (): void => {
    if (this.configurationValue) this.cancel(this.configurationValue);
  };

  protected readonly handleReset = (event: Event): void => {
    event.preventDefault();
    this.resetDraft();
  };

  protected readonly handleSubmit = async (event: Event): Promise<void> => {
    event.preventDefault();
    if (this.isDisabled() || this.submitting) {
      return;
    }

    const parsed = this.parseDraft(this.draft);
    if (!parsed.success) {
      this.applyValidationIssues(parsed.error.issues);
      this.reportValidity();
      this.requestRender();
      this.focusValidationFailure();
      return;
    }

    this.clearValidation();
    this.formValue = this.serializeCommitValue(parsed.data);
    this.syncSubmission();
    this.submitting = true;
    this.requestRender();
    const configuration = this.currentConfiguration;
    let failed = false;
    try {
      await this.commitValue(parsed.data, configuration);
    } catch (error) {
      failed = true;
      this.refreshFormValue(); // nothing was committed, so the form submits the draft again
      // The generic message is set first, so it stays the fallback if `commitFailed` returns no
      // issues, or throws, which rejects this handler and leaves that error visible.
      this.formLevelIssue = SAVE_FAILED;
      this.summaryMessage = this.formLevelText(SAVE_FAILED);
      this.summaryAnchor = undefined;
      this.reflectSummary();
      const issues = this.commitFailed(error, configuration);
      if (issues && issues.length > 0) {
        this.applyValidationIssues(issues, 'commit');
      }
    } finally {
      this.submitting = false;
      this.requestRender();
      if (failed) {
        this.focusValidationFailure();
      }
    }
  };

  /** After a failed submit, move focus to the first invalid control in document order, or to the
   * form-level summary (`tabindex="-1"`) when no control is invalid, so a keyboard user starts from
   * the error instead of wherever focus was left. */
  private focusValidationFailure(): void {
    for (const element of this.querySelectorAll<HTMLElement>('[name]')) {
      const name = element.getAttribute('name');
      if (name !== null && this.validationIssuesByField.has(name)) {
        element.focus();
        return;
      }
    }
    // A subclass that renders its own summary gives it the id.
    this.querySelector<HTMLElement>(
      `[data-validation-summary], [id="${this.validationSummaryId}"]:not([hidden])`
    )?.focus();
  }

  /**
   * Called with whatever a failed `commitValue` threw or rejected with (the draft is left as it was).
   * The default returns nothing, so the form shows the generic `saveFailed` message.
   *
   * Return issues in the `parseDraft` shape to show the failure's own text instead; this is how a
   * server rejection (a 409/422 naming a field) reaches the user: an issue whose `path[0]` names a
   * field marks that control `aria-invalid` and shows its `message` as that field's error; an issue
   * with an empty path shows its `message` in the form-level summary. Unlike `parseDraft` issues,
   * which go through the `invalid` message, these messages are shown verbatim (an
   * empty one gets the generic text), so write them for the person filling in the form. Like any submit error, a field's error clears
   * when that field is edited, and a form-level one at the next edit of any field.
   */
  protected commitFailed(
    _error: unknown,
    _configuration: Configuration
  ): readonly FormSchemaIssue[] | void {}

  protected cancel(_configuration: Configuration): void {}

  /** Maps every issue to its field (not just the first) so a multi-error form can show every field's
   * error at once. Parse issues take their text from the `invalid` message; commit-failure issues
   * ({@link commitFailed}) carry their own `message`. The first form-level issue becomes the
   * summary. */
  private applyValidationIssues(
    issues: readonly FormSchemaIssue[],
    source: 'commit' | 'parse' = 'parse'
  ): void {
    this.validationIssuesByField.clear();
    this.formLevelIssue = undefined;
    const liveFields = this.liveValidatedFields();
    for (const issue of issues) {
      const field = typeof issue.path[0] === 'string' ? issue.path[0] : null;
      if (!field) {
        this.formLevelIssue ??= { issue, source };
        continue;
      }
      if (!this.validationIssuesByField.has(field)) {
        this.validationIssuesByField.set(field, { issue, source });
      }
      // A field surfaced by a failed submit becomes live from then on: the user gets the "reward
      // early" clear-as-you-fix behavior on the very next edit, not another full submit round-trip.
      if (liveFields.includes(field)) {
        this.touchedFields.add(field);
      }
    }
    this.applyValidityFromIssues();
  }

  /** The form-level issue or failed save behind the summary. It outlives the live re-validation
   * of single fields; an edit, or the next submit, drops it. */
  private formLevelIssue: ShownIssue | undefined;

  private formLevelText({ issue, source }: ShownIssue): string {
    const { text } = this;
    return source === 'commit'
      ? issue.message || text.saveFailed
      : text.invalid('', issue) || text.validationSummary;
  }

  /** The text of the issue shown for `field`, or `undefined`. */
  private fieldText(field: string): string | undefined {
    const shown = this.validationIssuesByField.get(field);
    if (shown === undefined) return undefined;
    const { issue, source } = shown;
    return source === 'commit' && issue.message
      ? issue.message
      : this.text.invalid(this.fieldLabel(field), issue);
  }

  /** The built-in text changed: say the errors that show in the new one. `parseDraft` runs again,
   * since its issues carry text too; which errors show does not change. */
  private translateIssues(): void {
    const shown = this.validationIssuesByField;
    if (!this.draftValue || (shown.size === 0 && this.formLevelIssue === undefined)) return;
    const parsed = this.parseDraft(this.draftValue);
    const seen = new Set<string | null>();
    for (const issue of parsed.success ? [] : parsed.error.issues) {
      const field = typeof issue.path[0] === 'string' && issue.path[0] ? issue.path[0] : null;
      if (seen.has(field)) continue;
      seen.add(field);
      if (field === null) {
        if (this.formLevelIssue?.source === 'parse')
          this.formLevelIssue = { issue, source: 'parse' };
      } else if (shown.get(field)?.source === 'parse') {
        shown.set(field, { issue, source: 'parse' });
      }
    }
    this.applyValidityFromIssues();
  }

  /** Controls on which this class wrote `aria-invalid="true"`. `clearValidation` unwinds only these,
   * never a subclass template's own binding (a lit binding does not re-commit an unchanged value). */
  private readonly baseInvalidElements = new Set<HTMLElement>();

  /** Reconcile the form's validation message, per-control aria, and `ElementInternals` validity to the
   * current `validationIssuesByField` map. Shared by the submit path ({@link applyValidationIssues})
   * and the live path ({@link refreshTouchedValidation}) so both stay consistent. The per-control loop
   * both adds aria to invalid controls and clears it from valid ones, so live re-validation that
   * empties a field's error also drops its aria (rather than relying on a later `clearValidation`). */
  private applyValidityFromIssues(): void {
    // A form-level message is the summary. Otherwise a single invalid field keeps its own message and
    // 2+ fall back to the generic summary: the alert can't read out every field's message at once, but
    // each field's own `field()` error slot still can (`fieldError`).
    const [first, ...others] = this.validationIssuesByField.keys();
    if (this.formLevelIssue !== undefined) {
      this.summaryMessage = this.formLevelText(this.formLevelIssue);
    } else if (others.length > 0) {
      this.summaryMessage = this.text.validationSummary;
    } else {
      this.summaryMessage = first === undefined ? '' : this.fieldText(first)!;
    }

    this.markControls();
    if (this.summaryAnchor !== undefined) noValidateCheck?.(this, this.summaryAnchor);
    this.reflectSummary();
  }

  /** Write the issues on the controls, and take them off those without one. After a render too, which may
   * have added a control to an invalid field. */
  private markControls(): void {
    let anchor: HTMLElement | undefined;
    for (const element of this.querySelectorAll<HTMLElement>('[name]')) {
      const name = element.getAttribute('name');
      if (name && this.validationIssuesByField.has(name)) {
        // Per-field id when the subclass renders an inline slot for this field, shared summary id
        // otherwise; see `fieldErrorId`'s merge policy.
        this.syncFieldDescribedBy(
          element,
          name,
          this.fieldErrorId(name) ?? this.validationSummaryId
        );
        writeInvalid(element, true);
        this.baseInvalidElements.add(element);
        // Mirror the same per-field message onto the control's native Constraint Validation API,
        // which `:invalid`/`:user-invalid` need to match in CSS. `aria-invalid` above stays the a11y
        // channel; this is a second, browser-owned reflection of the same
        // `validationIssuesByField` entry, so that map remains the one source of validity truth.
        this.syncNativeCustomValidity(element, this.fieldText(name)!);
        anchor ??= element;
      } else if (name && this.describedByThisForm(element, name)) {
        // Only walk back aria this class itself wrote, whichever managed id the field is carrying.
        writeInvalid(element, false);
        this.baseInvalidElements.delete(element);
        this.syncFieldDescribedBy(element, name, null);
        this.syncNativeCustomValidity(element, '');
      }
    }

    this.summaryAnchor = anchor;
  }

  /** Report the summary to the browser and assistive technology, or that there is none. */
  private reflectSummary(): void {
    const { internals } = this;
    if (internals !== null) internals.ariaInvalid = this.summaryMessage === '' ? null : 'true';
    this.syncValidity();
  }

  protected override formViolation(): ConstraintViolation | null {
    if (this.summaryMessage !== '') {
      const anchor = this.summaryAnchor;
      return { anchor, flags: { customError: true }, message: this.summaryMessage };
    }
    return this.draftValue === null ? null : this.constraintViolation(this.draftValue);
  }

  /** The `aria-describedby` tokens this class owns for `field`: the shared summary id, plus the
   * subclass's per-field slot id when it has one. Everything else in the attribute belongs to the
   * consumer and is never touched. */
  private managedDescribedByIds(field: string): readonly string[] {
    const inlineId = this.fieldErrorId(field);
    return inlineId === undefined
      ? [this.validationSummaryId]
      : [inlineId, this.validationSummaryId];
  }

  private describedByThisForm(element: HTMLElement, field: string): boolean {
    const managed = new Set(this.managedDescribedByIds(field));
    return describedByTokens(element).some((token) => managed.has(token));
  }

  /** Point `element`'s `aria-describedby` at `activeId` (or at nothing, when `null`) while preserving
   * every token this class does not own: the merge policy documented on {@link fieldErrorId}. The
   * active id goes first so assistive tech reads the failure before any consumer help text.
   *
   * (The parameter is `activeTarget`, not `activeId`: `pnpm run check:parse-once` reserves a
   * `*Id: string` parameter for un-branded domain identifiers, and this is a DOM ID reference.) */
  private syncFieldDescribedBy(
    element: HTMLElement,
    field: string,
    activeTarget: string | null
  ): void {
    const managed = new Set(this.managedDescribedByIds(field));
    const foreign = describedByTokens(element).filter((token) => !managed.has(token));
    writeDescribedBy(element, activeTarget === null ? foreign : [activeTarget, ...foreign]);
  }

  private clearValidation(): void {
    this.validationIssuesByField.clear();
    this.formLevelIssue = undefined;
    this.summaryMessage = '';
    this.summaryAnchor = undefined;
    this.reflectSummary();
    for (const element of this.baseInvalidElements) {
      const field = element.getAttribute('name');
      writeInvalid(element, false);
      this.syncNativeCustomValidity(element, '');
      if (field !== null) {
        this.syncFieldDescribedBy(element, field, null);
      }
    }
    this.baseInvalidElements.clear();
  }

  /** Mirror `message` onto `element`'s native Constraint Validation API, a browser-owned channel
   * distinct from `aria-invalid`/`internals.setValidity()`: a non-empty message makes the element's
   * own `validity.valid` false, which lets `:invalid` and, once the user has interacted with the
   * control, `:user-invalid` match in CSS. The browser would also refuse to submit for it, hence the
   * `novalidate` the element's own form needs. A no-op for an element with no such API. Only a
   * reflection: `validationIssuesByField` (populated by
   * `applyValidationIssues`/`refreshTouchedValidation`) remains the one source of validity truth;
   * this method never decides what is invalid, and `''` clears it like the native API's own "no
   * custom error" contract. */
  private syncNativeCustomValidity(element: HTMLElement, message: string): void {
    if (hasNativeValidity(element)) {
      element.setCustomValidity(message);
    }
  }

  /** Apply the captured pre-upgrade writes once, through the accessors. */
  private replayPreUpgradeWrites(): void {
    const writes = this.preUpgradeWrites;
    this.preUpgradeWrites = undefined;
    for (const [name, value] of writes ?? []) Reflect.set(this, name, value);
  }

  /**
   * Re-render the template, after writing the ADR-0008 custom states. Every
   * change the base makes renders through here; a subclass calls it when its template depends on
   * something the base does not track (an observed host attribute, say). A no-op until the first
   * {@link configure} has built the draft, so it is safe to call from `attributeChangedCallback`
   * during the upgrade.
   */
  protected requestRender(): void {
    if (!this.configurationValue || !this.draftValue) {
      return;
    }
    // ADR-0008 §6 state exposure: styled by the consumer, never a hardcoded look baked in here.
    this.customStates.set('loading', this.submitting);
    this.customStates.set('readonly', this.readOnlyValue);
    this.customStates.set('dirty', this.isDirty);
    render(this.template(), this);
    nameCheck?.(this, { targets: 'button, input:not([type="hidden"]), select, textarea' });
    if (this.validationIssuesByField.size > 0) this.markControls();
    // After the render: a violation's anchor is a rendered element.
    this.syncValidity();
  }

  /** Serialise the draft again and hand it to the form. The base does it for every change of the
   * draft and the configuration; a subclass calls it when its serialisation depends on something else. */
  protected refreshFormValue(): void {
    const draft = this.draftValue;
    this.formValue = draft ? this.serializeFormValue(draft) : null;
    this.restorableStateValue =
      draft && this.restoresFormState() ? this.restorableState(draft, this.formValue) : null;
    this.syncSubmission();
  }
}
