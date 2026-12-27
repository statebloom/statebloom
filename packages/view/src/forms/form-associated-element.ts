// The form-associated custom-element base: an `attachInternals()` base with draft→commit semantics,
// per-field Zod-issue surfacing, and ADR-0008 `data-*` state exposure.
//
// Host coupling: a published library cannot depend on an application's i18n, so the base exposes two
// seams instead:
//
//   1. Message text: {@link FormMessages}, surfaced through the overridable `protected messages()`
//      method (the same abstract-with-default idiom this class uses for `fieldLabel`). The base
//      default returns English, or, when the application has called {@link configureDefaultFormMessages}
// once at boot, whatever that provider returns. That is how an application routes these strings through
//      i18n without this file importing i18n. A subclass with custom copy can override `messages()`
//      directly.
//
//   2. Locale-change re-render: {@link refreshMountedForms}, a caller-invoked "re-render every mounted
//      form now" function over a module-level registry of connected instances. The host wires it to its
// own locale-change signal once at boot (for example `i18n.on('languageChanged', refreshMountedForms)`).
//      This follows `configureTagPrefix()` in `define-element.ts` (a single page-global, app-configured
//      injection point) and keeps "re-render on locale change" a base-class cross-cutting concern
//      rather than a subscription in every concrete subclass's lifecycle methods.
import { html, nothing, type TemplateResult } from 'lit-html';
// The package's own batching `render()` wrapper (auto-batched template-bound `@event=` handlers),
// not lit-html's raw export; the same `render` exported via `@statebloom/view`.
import { CustomStates } from '../custom-states.js';
import type { MessageSource } from '../element-declaration.js';
import { render } from '../render.js';
import { HTMLElementBase } from '../html-element-base.js';

/** One validation failure, in the shape `FormAssociatedElement.parseDraft` returns issues in (a Zod
 * issue's `message`/`path` fields — this file depends only on that shape, never on Zod itself).
 * The person filling in the form reads `message` (by default, see {@link FormMessages.invalid}), so
 * write it for them: what is wrong and how to fix it. An empty `message` gets the generic text. */
export interface FormSchemaIssue {
  readonly message: string;
  readonly path: readonly PropertyKey[];
}

/** The discriminated result `parseDraft` must return: either the parsed `Value` on success, or every
 * {@link FormSchemaIssue} on failure — mirroring a Zod `safeParse()` result without importing Zod. */
export type FormSchemaResult<Value> =
  | { readonly data: Value; readonly success: true }
  | {
      readonly error: { readonly issues: readonly FormSchemaIssue[] };
      readonly success: false;
    };

/**
 * The three human-readable strings {@link FormAssociatedElement} needs but must not source from any
 * particular i18n library. `saveFailed`/`validationSummary` are resolved strings; `invalid` is a
 * function of the (already-resolved) field label and the issue, so the interpolation and any
 * translation of the issue stay with the message author. An application's provider (see {@link configureDefaultFormMessages}) is invoked
 * fresh each time `messages()` is read, so it always reflects the current locale.
 */
export interface FormMessages {
  /**
   * The text shown for a `parseDraft` issue, from the field's label (`fieldLabel`) and the issue.
   * The default returns `issue.message`, or "{field} is not valid." when that is empty; replace it
   * to translate or reword. For a form-level issue (empty `path`) `field` is `''`, and returning
   * `''` shows `validationSummary`. A commit-failure issue without a `message`, and the `required`
   * violation of `sb-checkbox`/`sb-switch`, arrive with an empty `message`.
   */
  invalid: (field: string, issue: FormSchemaIssue) => string;
  /** Shown when a commit throws (the submit-failure catch). */
  saveFailed: string;
  /** Generic summary when 2+ fields are invalid, or a form-level issue has no text. */
  validationSummary: string;
}

// The zero-config default: plain English, so a consumer that never configures a provider gets
// working text.
const ENGLISH_FORM_MESSAGES: FormMessages = {
  invalid: (field, issue) => issue.message || (field === '' ? '' : `${field} is not valid.`),
  saveFailed: 'Changes were not saved. Review the form and try again.',
  validationSummary: 'Review the highlighted fields.',
};

// Per-instance sequence source: every generated id embeds it so two forms on one page never share
// an id (a duplicate id silently breaks `label[for]` and `aria-describedby`).
let formInstanceSeq = 0;

// Module-level source of truth for the messages the base default resolves to (mirrors
// `define-element.ts`'s `currentTagPrefix`). `undefined` ⇒ the built-in English above.
let defaultFormMessagesProvider: (() => FormMessages) | undefined;

/**
 * Bootstrap-time override of the {@link FormMessages} the base `messages()` default resolves to. The
 * application calls this once, early (routing it through its i18n). Pass `undefined` to clear it (e.g.
 * a test restoring the built-in English default). Process-/module-wide, like `configureTagPrefix`:
 * all forms sharing one loaded copy of this module share one provider, which is what a
 * single-locale-per-page app wants.
 */
export function configureDefaultFormMessages(provider: (() => FormMessages) | undefined): void {
  defaultFormMessagesProvider = provider;
}

/**
 * The form messages as the `messages` of an element declaration: what
 * {@link configureDefaultFormMessages} provides, read again when {@link refreshMountedForms} says so.
 */
export const formMessageSource: MessageSource<FormMessages> = {
  read: resolveDefaultFormMessages,
  subscribe(listener) {
    // A closure of its own, so that two elements sharing a listener both stay subscribed.
    const refresh = (): void => listener();
    mountedFormRenderers.add(refresh);
    return () => void mountedFormRenderers.delete(refresh);
  },
};

/** `aria-describedby` is a space-separated ID reference list, so it must be read and written as a
 * token list rather than a single string; the merge policy on `fieldErrorId` depends on telling this
 * form's own tokens apart from a consumer's. */
function describedByTokens(element: HTMLElement): readonly string[] {
  return (element.getAttribute('aria-describedby') ?? '').split(/\s+/u).filter(Boolean);
}

function resolveDefaultFormMessages(): FormMessages {
  return defaultFormMessagesProvider?.() ?? ENGLISH_FORM_MESSAGES;
}

/**
 * Equality over the values `structuredClone` preserves (the pristine baseline is one), so `isDirty`
 * sees edits inside `Map`/`Set`/`Date` fields and never throws on a bigint. JSON's leniencies apply,
 * so a plain JSON draft compares as it would under `JSON.stringify`: object members that are
 * `undefined` or functions are ignored. Key order is not significant. `Set` members and `Map` keys
 * match by identity first and by content second (the clone holds copies of object members), so the
 * common primitive case stays linear.
 */
const tagOf = (value: object): string => Object.prototype.toString.call(value);
const isDate = (value: object): value is Date => tagOf(value) === '[object Date]';
const isSet = (value: object): value is Set<unknown> => tagOf(value) === '[object Set]';
const isMap = (value: object): value is Map<unknown, unknown> => tagOf(value) === '[object Map]';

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

/**
 * `current` with the members of a serialised draft (`state`, as `serializeFormValue`'s default wrote
 * it) that `accepts` laid over it, or `null` when `state` is not a JSON object. A member whose current
 * value is one of the structured-clone values JSON cannot round-trip (`Set`, `Map`, `Date`, bigint)
 * keeps its current value: the serialised form is lossy for them. `__proto__` is never copied:
 * assigning it would replace the draft's prototype.
 */
function mergeSerialisedDraft<Draft extends object>(
  current: Draft,
  state: string,
  accepts: (name: string, value: unknown) => boolean
): Draft | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(state);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  const merged = { ...current } as Record<string, unknown>;
  for (const [key, member] of Object.entries(parsed)) {
    if (key === '__proto__') {
      continue;
    }
    const existing = merged[key];
    const lossy =
      typeof existing === 'bigint' ||
      (typeof existing === 'object' &&
        existing !== null &&
        (isSet(existing) || isMap(existing) || isDate(existing)));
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

/** The default form/commit value serialisation: JSON, with the structured-clone values JSON cannot
 * represent written out instead of throwing (a bigint, as its decimal string) or collapsing to `{}`
 * (a `Set`, as an array of its members; a `Map`, as an array of `[key, value]` entries). */
function serializeJson(value: unknown): string {
  return JSON.stringify(value, (_key, member: unknown) => {
    if (typeof member === 'bigint') {
      return member.toString();
    }
    return typeof member === 'object' && member !== null && (isSet(member) || isMap(member))
      ? [...member]
      : member;
  });
}

// Every connected form's re-render callback (added on connect, removed on disconnect). Storing the
// bound closure, not the instance, keeps `requestRender` out of the public API while letting the
// module-level `refreshMountedForms` fan a re-render across all live forms.
const mountedFormRenderers = new Set<() => void>();

/**
 * Re-render every currently-mounted {@link FormAssociatedElement} and every element whose text comes
 * from {@link formMessageSource}. The application wires this to its own
 * locale-change signal (for example `i18n.on('languageChanged', refreshMountedForms)`) so a language
 * switch re-runs each mounted form's template, with no i18n dependency in this package. A form not
 * currently connected is not in the registry and is untouched.
 */
export function refreshMountedForms(): void {
  for (const rerender of mountedFormRenderers) {
    rerender();
  }
}

interface FormInternalsPort {
  ariaInvalid: string | null;
  readonly form: HTMLFormElement | null;
  reportValidity(): boolean;
  setFormValue(value: File | FormData | string | null, state: string | null): void;
  setValidity(flags?: ValidityStateFlags, message?: string, anchor?: HTMLElement): void;
}

class NativeFormInternalsPort implements FormInternalsPort {
  public constructor(private readonly internals: ElementInternals) {}

  public get ariaInvalid(): string | null {
    return this.internals.ariaInvalid;
  }

  public set ariaInvalid(value: string | null) {
    this.internals.ariaInvalid = value;
  }

  public get form(): HTMLFormElement | null {
    return this.internals.form;
  }

  public reportValidity(): boolean {
    return this.internals.reportValidity();
  }

  public setFormValue(value: File | FormData | string | null, state: string | null): void {
    this.internals.setFormValue(value, state);
  }

  public setValidity(flags: ValidityStateFlags = {}, message = '', anchor?: HTMLElement): void {
    this.internals.setValidity(flags, message, anchor);
  }
}

/**
 * jsdom exposes attachInternals() but not the form-associated methods. This adapter keeps tests
 * deterministic while production browsers use NativeFormInternalsPort.
 */
class FallbackFormInternalsPort implements FormInternalsPort {
  public ariaInvalid: string | null = null;
  private anchor: HTMLElement | null = null;
  private invalid = false;

  public constructor(private readonly host: HTMLElement) {}

  public get form(): HTMLFormElement | null {
    return this.host.closest('form');
  }

  public reportValidity(): boolean {
    if (this.invalid) {
      this.anchor?.focus();
    }
    return !this.invalid;
  }

  public setFormValue(_value: File | FormData | string | null, _state: string | null): void {}

  public setValidity(flags: ValidityStateFlags = {}, _message = '', anchor?: HTMLElement): void {
    this.invalid = Object.values(flags).some(Boolean);
    this.anchor = anchor ?? null;
  }
}

/** A native form control's Constraint Validation API surface (`HTMLInputElement`,
 * `HTMLSelectElement`, `HTMLTextAreaElement`, …). Feature-detected because the same `[name]` query
 * `applyValidityFromIssues`/`clearValidation` run over a rendered form can also match a
 * form-associated custom element (e.g. a `<sb-input name>`): that element's own validity lives
 * behind `ElementInternals`, reached only via `internals.setValidity()` on its own base class
 * instance, never through this method on the outer form's internals. */
interface NativeValidityTarget {
  setCustomValidity(message: string): void;
}

function hasNativeValidity(element: HTMLElement): element is HTMLElement & NativeValidityTarget {
  return typeof (element as Partial<NativeValidityTarget>).setCustomValidity === 'function';
}

function formInternalsPort(host: HTMLElement, internals: ElementInternals): FormInternalsPort {
  if (
    typeof internals.setFormValue === 'function' &&
    typeof internals.setValidity === 'function' &&
    typeof internals.reportValidity === 'function'
  ) {
    return new NativeFormInternalsPort(internals);
  }
  return new FallbackFormInternalsPort(host);
}

/** A constraint-validation failure a control reports through `ElementInternals` when its own
 * rendered markup cannot (a `role="checkbox"` button has no native `required`). See
 * {@link FormAssociatedElement.constraintViolation}. */
export interface ConstraintViolation {
  /** The element a browser's validation bubble points at and focuses; the host when omitted. */
  readonly anchor?: HTMLElement | undefined;
  /** The `ValidityState` flags that are true, for example `{ valueMissing: true }`. */
  readonly flags: ValidityStateFlags;
  /** The message the browser shows for the failure. */
  readonly message: string;
}

/** Shared Tailwind class strings for form controls/buttons/errors, reused across every form primitive
 * in this directory (field.ts, field-array.ts, form-error-summary.ts, and this file) so the visual
 * language stays consistent without each one re-inventing its own token strings. */
// Sizing policy for SC 1.4.12 Text Spacing (AA); the full rule is the "Text-bearing control sizing
// (SC 1.4.12)" section of `guides/design_system_authoring.md`. `.input`/`.select` below
// keep a fixed `h-10`, not `min-h-10`: both classes size a native `<input>`/`<select>`, and a native
// form control never wraps its own value onto a second line (overflow scrolls horizontally inside the
// control, the platform's normal single-line text-field behavior, not a WCAG clipping failure), so
// there is no taller-line-box-than-container failure mode a `min-h-*` would guard against.
// `.textarea` is `min-h-[110px]` because a `<textarea>` holds multi-line content. Contrast
// `ui/src/date-picker.ts`'s trigger `<button>`, a plain flowed-text container that does wrap and so
// uses `min-h-10`; that file's comment records the clip a fixed height causes there.
export const formClasses = {
  button:
    'inline-flex items-center justify-center rounded-control px-4 py-2 font-[family-name:inherit] font-medium transition-colors focus-visible:outline-hidden focus-visible:ring-focus focus-visible:ring-[color:var(--focus-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[color:var(--surface)] disabled:pointer-events-none disabled:opacity-50',
  buttonGhost: 'bg-transparent text-[color:var(--app-fg)] hover:bg-[color:var(--surface-muted)]',
  buttonOutline:
    'border border-[color:var(--border-strong)] bg-transparent text-[color:var(--app-fg)] hover:bg-[color:var(--surface-muted)]',
  buttonPrimary:
    'bg-[color:var(--accent-strong)] text-[color:var(--accent-contrast)] hover:bg-[color:var(--accent-strong-hover)]',
  // The text color here must be `--danger-soft-text` (ramp step 11), never `--danger-strong`
  // (step 9). `-strong` is a solid-action token: it is guaranteed readable only as a fill behind
  // `--danger-contrast` (guarantee G5) or as a border/shape (G4/G7), not as text on `--danger-soft`
  // (step 3), where it measures 4.21:1 in the default theme and also fails Catppuccin Latte. Step 11
  // on step 3 is asserted >= 4.5:1 in light, dark, high-contrast, dark-high-contrast and the four
  // Catppuccin flavors by
  // `packages/ui/src/catppuccin-contrast.node.test.ts` and measures 6.09:1 in the default theme;
  // `field.ts` and `errorState.ts` use the same pairing. The
  // border stays `--danger-strong`: a non-text pairing, so it keeps the error's visual prominence
  // without touching the readability guarantee.
  error:
    'rounded-control border border-[color:var(--danger-strong)] bg-[color:var(--danger-soft)] p-3 text-sm text-[color:var(--danger-soft-text)]',
  help: 'text-xs text-[color:var(--text-muted)]',
  input:
    'font-[family-name:inherit] flex h-10 w-full rounded-control border border-[color:var(--border-control)] bg-[color:var(--surface)] px-3 py-2 text-base md:text-sm text-[color:var(--app-fg)] placeholder:text-[color:var(--text-soft)] focus:outline-hidden focus:ring-focus focus:ring-[color:var(--focus-ring)] disabled:cursor-not-allowed disabled:opacity-50',
  invalid: 'border-[color:var(--danger-strong)]',
  // The same visual treatment as `.invalid` above, but selector-gated rather than JS-toggled:
  // static in the class string, painted only while the browser's own `:user-invalid` matches
  // (post-interaction + currently invalid per native Constraint Validation, which
  // `applyValidityFromIssues`'s `setCustomValidity` mirroring keeps in sync with
  // `validationIssuesByField`; see that method). Tailwind 4 ships `user-invalid:` built in, so
  // no `@custom-variant` is needed (unlike `:state()`).
  userInvalid: 'user-invalid:border-[color:var(--danger-strong)]',
  // The inline per-field message. Same `--danger-soft-text` (ramp step 11) reasoning as `.error`
  // above: never `--danger-strong`, a solid-action token with no readability guarantee as text.
  // Sized like `.help` (its non-error counterpart under a control) rather than like `.error`, which
  // is a boxed form-level banner.
  invalidText: 'text-xs font-medium text-[color:var(--danger-soft-text)]',
  label: 'text-sm font-semibold text-[color:var(--app-fg)]',
  // An outline rather than `.input`'s ring, in the same width and colour: Safari (macOS WebKit) does
  // not paint `box-shadow` on a natively drawn `<select>`, so a ring left it with no focus indicator.
  select:
    'font-[family-name:inherit] flex h-10 w-full rounded-control border border-[color:var(--border-control)] bg-[color:var(--surface)] px-3 py-2 text-base md:text-sm text-[color:var(--app-fg)] focus:outline-focus focus:outline-[color:var(--focus-ring)] disabled:cursor-not-allowed disabled:opacity-50',
  textarea:
    'font-[family-name:inherit] flex min-h-[110px] w-full resize-y rounded-control border border-[color:var(--border-control)] bg-[color:var(--surface)] px-3 py-2 text-base md:text-sm text-[color:var(--app-fg)] placeholder:text-[color:var(--text-soft)] focus:outline-hidden focus:ring-focus focus:ring-[color:var(--focus-ring)] disabled:cursor-not-allowed disabled:opacity-50',
} as const;

/**
 * Form-associated custom-element base with draft→commit semantics: a subclass builds a `Draft` from
 * its `Configuration` (`createDraft`), mutates it via `updateDraft`/`setDraft`, and on submit runs
 * `parseDraft` (a Zod-shaped validation) before calling the abstract `commitValue`. Per-field issues
 * are surfaced individually (`fieldError`/`fieldErrorEntries`), the form-level summary via
 * `validationSummary()`, and `submitting`/`readOnly`/`isDirty` as the ADR-0008 custom states
 * `:state(loading)`, `:state(readonly)` and `:state(dirty)` rather than hardcoded styling.
 */
export abstract class FormAssociatedElement<
  Configuration,
  Draft extends object,
  CommitValue,
> extends HTMLElementBase {
  public static readonly formAssociated = true;

  protected submitting = false;
  // `attachInternals()` may be called once, so the form port and the state writer share the handle.
  private readonly elementInternals = this.attachInternals();
  private readonly internals = formInternalsPort(this, this.elementInternals);
  private readonly customStates = new CustomStates(() => this.elementInternals);
  private configurationValue: Configuration | null = null;
  private draftValue: Draft | null = null;
  // `isDirty`, computed at its first read after the draft or the baseline was last written.
  private dirtyValue: boolean | undefined;
  private formValue: string | null = null;
  private initialDraftValue: Draft | null = null;
  private readOnlyValue = false;
  // State the browser restored (history/session restore, autofill) before the draft existed; applied
  // when `configuration` first builds the draft.
  private pendingRestoredState: { readonly state: string | null } | null = null;
  // The restorable state `syncFormValue` last stored, stored again beside the commit value on submit.
  private restorableStateValue: string | null = null;
  private validationMessage = '';
  private readonly validationIssuesByField = new Map<string, string>();
  // Fields that currently validate live ("reward early, punish late"): a field enters this set the
  // first time it is blurred (or surfaced by a failed submit) and, once in it, re-validates on every
  // subsequent draft edit so its error clears as the user fixes it. A field not opted in via
  // `liveValidatedFields()` never enters this set, so such a field validates on submit only.
  private readonly touchedFields = new Set<string>();
  // The document of a primary-button pointer press that started inside this element and has not
  // ended yet (`null` when there is none). While it is set, a blur's validation render waits for the
  // press to end; see `onFocusOut`.
  private pressDocument: Document | null = null;
  // A blur of a live-validated field whose validation render is waiting for the press to end.
  private blurRefreshPending = false;
  // `readOnly`/`disabled`/`configuration` written on the element before its class was registered (a
  // lazy chunk, a late `defineElement`): captured by the constructor, replayed by
  // `replayPreUpgradeWrites`.
  private preUpgradeReadOnly: PreUpgradeWrite | undefined;
  private preUpgradeDisabled: PreUpgradeWrite | undefined;
  private preUpgradeConfiguration: PreUpgradeWrite | undefined;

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
    this.preUpgradeReadOnly = takeOwnProperty(this, 'readOnly');
    this.preUpgradeDisabled = takeOwnProperty(this, 'disabled');
    this.preUpgradeConfiguration = takeOwnProperty(this, 'configuration');
    if (
      this.preUpgradeReadOnly !== undefined ||
      this.preUpgradeDisabled !== undefined ||
      this.preUpgradeConfiguration !== undefined
    ) {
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

  /** Whether the element has the `disabled` attribute; setting it writes the attribute. It does not
   * report a disabled ancestor `<fieldset>` or `configuration.disabled`, and neither changes it. */
  public get disabled(): boolean {
    return this.hasAttribute('disabled');
  }

  public set disabled(value: boolean) {
    this.toggleAttribute('disabled', Boolean(value));
  }

  /** Form-level unsaved-changes flag: true when the current draft differs from the
   * `initialDraftValue` snapshot taken by the `configuration` setter. Computed at the first read
   * after the draft or that baseline is replaced (`updateDraft`, `setDraft`, `rebaseDraft`,
   * `resetDraft`, a new `configuration`) and cached until the next replacement, so a render that
   * changes neither (a blur, a submit state, a locale refresh) does not compare again. The draft is
   * replaced, never mutated in place, so the cache cannot go stale. The comparison is structural
   * over the values the snapshot's `structuredClone` preserves (`Map`, `Set`, `Date`, bigint, nested
   * objects and arrays), and serialises nothing. There is no field-level dirty tracking: `Draft`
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

  public set configuration(value: Configuration) {
    if (
      this.configurationValue &&
      Object.is(
        this.configurationIdentity(this.configurationValue),
        this.configurationIdentity(value)
      )
    ) {
      this.configurationValue = value;
      // The kept draft's restorable state can depend on the configuration (a control reconfigured
      // as a password must stop offering its value as state), so it is re-derived here too.
      this.syncFormValue();
      this.requestRender();
      this.configurationChanged(value);
      return;
    }
    this.configurationValue = value;
    const initialDraft = this.createDraft(value);
    this.initialDraftValue = structuredClone(initialDraft);
    this.draftValue = this.restoredDraftOver(initialDraft);
    this.dirtyValue = undefined;
    this.touchedFields.clear();
    this.clearValidation();
    this.syncFormValue();
    // Every draft replacement reaches the hook, after the baseline so `isDirty` reads true state. A
    // state restored before this first configuration is part of this draft.
    this.draftChanged(this.draftValue);
    this.requestRender();
    this.configurationChanged(value);
  }

  public connectedCallback(): void {
    this.replayPreUpgradeWrites();
    // Register this instance's re-render so `refreshMountedForms()` (wired by the host to its
    // locale-change signal) can re-run its template.
    mountedFormRenderers.add(this.rerender);
    // Delegated blur listener for live per-field validation (a no-op for forms that opt no field in
    // via `liveValidatedFields()`). `focusout` bubbles (unlike `blur`), so one host listener covers
    // every control. `pointerdown` and `click` time that blur's render around a mouse press (see
    // `onFocusOut`).
    this.addEventListener('focusout', this.onFocusOut);
    this.addEventListener('pointerdown', this.onPointerDown);
    this.addEventListener('click', this.flushBlurRefresh);
    this.requestRender();
  }

  public disconnectedCallback(): void {
    mountedFormRenderers.delete(this.rerender);
    this.removeEventListener('focusout', this.onFocusOut);
    this.removeEventListener('pointerdown', this.onPointerDown);
    this.removeEventListener('click', this.flushBlurRefresh);
    this.endPress();
    this.flushBlurRefresh();
  }

  // The browser calls this when the `disabled` attribute or an ancestor `<fieldset>` changes whether
  // the element is disabled. The argument is not kept: when the attribute is removed while the
  // element upgrades, WebKit reports `false` and then a stale `true`.
  public formDisabledCallback(_disabled: boolean): void {
    this.requestRender();
  }

  public formResetCallback(): void {
    this.resetDraft();
  }

  /** Native form lifecycle: the browser hands back the state `setFormValue` last stored (what
   * {@link restorableState} returned) when it restores session/history state or autofills.
   * {@link restoreDraft} turns that state into a draft, which replaces the current one (`isDirty`
   * then compares it with the pristine baseline); before the draft exists the state is kept until
   * the first `configuration`. A `File`/`FormData` is ignored. */
  public formStateRestoreCallback(
    state: File | FormData | string | null,
    _mode: 'autocomplete' | 'restore'
  ): void {
    if ((state !== null && typeof state !== 'string') || !this.restoresFormState()) {
      return;
    }
    if (!this.draftValue) {
      this.pendingRestoredState = { state };
      return;
    }
    const restored = this.restoreDraft(this.draftValue, state);
    if (restored !== null) {
      this.setDraft(restored);
    }
  }

  /**
   * Turn a restored `state` (what {@link restorableState} produced; `null` when it was empty) into
   * the draft to restore over `draft`, or `null` to ignore it. The default is the inverse of the
   * default JSON serialisation: the members of a JSON object that {@link restoresMember} accepts are
   * laid over `draft` (`Set`/`Map`/`Date`/bigint members keep their current value, JSON being lossy
   * for them), and anything else is ignored. A subclass that overrides `restorableState` (or `serializeFormValue`, which it defaults
   * to) overrides this too. A state can arrive before the first `configuration`; it is then passed
   * here once that configuration is set, so `currentConfiguration` is always readable. A control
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

  public get associatedForm(): HTMLFormElement | null {
    return this.internals.form;
  }

  public get serializedFormValue(): string | null {
    return this.formValue;
  }

  public resetDraft(): void {
    if (!this.initialDraftValue) {
      return;
    }
    this.draftValue = structuredClone(this.initialDraftValue);
    this.dirtyValue = undefined;
    this.touchedFields.clear();
    this.clearValidation();
    this.syncFormValue();
    this.draftChanged(this.draftValue); // a reset is a draft replacement like any other
    this.requestRender();
  }

  /** Whether the element is disabled by its own `disabled` attribute or by an ancestor
   * `<fieldset disabled>`. A subclass renders and guards its controls by this, since
   * {@link disabled} leaves the fieldset out. `configuration.disabled` is not included. */
  protected isDisabled(): boolean {
    // The attribute too: a simulated DOM may not match `:disabled` on a custom element.
    return this.disabled || this.matches(':disabled');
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

  /** The human-readable strings the base surfaces on submit-failure and validation. The default
   * resolves through the host-configured provider ({@link configureDefaultFormMessages}), falling
   * back to built-in English, so no subclass needs to override this to get localized copy. Override
   * only for custom per-form copy. */
  protected messages(): FormMessages {
    return resolveDefaultFormMessages();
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
    const name = (event.target as HTMLElement | null)?.getAttribute('name') ?? null;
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

  // A primary-button press inside this element starts; its end is watched on the document, so a
  // release outside this element ends it too.
  private readonly onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0) {
      return;
    }
    this.endPress();
    this.pressDocument = this.ownerDocument;
    this.pressDocument.addEventListener('pointerup', this.onPressEnd, true);
    this.pressDocument.addEventListener('pointercancel', this.onPressEnd, true);
  };

  // The press ended. After `pointercancel` no click follows, so a waiting blur renders now. After
  // `pointerup` the engine dispatches `mouseup` and `click` in the same task, and that click (when it
  // lands inside this element) renders it; the timer covers a release that produces no click here.
  // An engine may run input before timers, so the timer can fire after the next press has begun: it
  // then leaves the render to that press.
  private readonly onPressEnd = (event: PointerEvent): void => {
    this.endPress();
    if (!this.blurRefreshPending) {
      return;
    }
    if (event.type === 'pointercancel') {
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
    this.pressDocument?.removeEventListener('pointerup', this.onPressEnd, true);
    this.pressDocument?.removeEventListener('pointercancel', this.onPressEnd, true);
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
   * each touched field's error is set if it is invalid, cleared if it is valid. Untouched fields (and
   * form-level issues, which surface only on submit) are left as they are. Renders are the caller's
   * responsibility. A no-op until at least one field has been touched. */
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
    const messages = this.messages();
    for (const field of this.touchedFields) {
      const issue = issuesByField.get(field);
      if (issue) {
        this.validationIssuesByField.set(field, messages.invalid(this.fieldLabel(field), issue));
      } else {
        this.validationIssuesByField.delete(field);
      }
    }
    this.applyValidityFromIssues();
  }

  protected configurationChanged(_configuration: Configuration): void {}

  /**
   * What makes an incoming configuration "the same entity" as the current one, compared with
   * `Object.is` by the `configuration` setter above. Same identity => the existing draft is kept and
   * the element merely re-renders; different identity => the draft is rebuilt from the new
   * configuration (and `touchedFields`/validation/form value reset with it).
   *
   * The default returns `undefined` for every configuration, i.e. "always the same entity", so after
   * the first assignment every `.configuration =` keeps the draft. Content-shaped primitives rely on
   * this: the draft is the user's in-progress input, and a caller re-rendering for an unrelated
   * reason must not clobber it. Examples are `input`/`textarea` (a visibility toggle flipping `type`
   * while the typed value stays put) and every `DeclarativeFormElement` (callers push refreshed
   * catalogs/impact previews onto an open, half-filled form on every store tick).
   *
   * Override it in a state-shaped primitive, where the configuration's state is what a caller
   * legitimately pushes and there is no in-progress authoring to protect: `checkbox`/`switch` return
   * a composite of `checked`/`indeterminate`/`value` for this reason. With the default, every
   * caller-pushed `checked` would be dropped.
   *
   * A content-shaped primitive may also override it conditionally, to honour an explicit opt-in on
   * its own configuration: `input`'s `controlled: true`, for a caller whose value has an external
   * source of truth (a URL-derived search box). A configuration omitting the flag still returns this
   * `undefined` sentinel, so every unflagged consumer gets the draft-preserving default.
   *
   * Return a primitive, never an object: `Object.is` compares objects by reference, so a fresh object
   * literal is unequal on every call and would force a draft rebuild unconditionally, discarding the
   * cheap in-place path for cosmetic-only changes.
   */
  protected configurationIdentity(_configuration: Configuration): unknown {
    return undefined;
  }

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
   * serialised once per change. Return `null` for a value that must never be persisted, such as a
   * password or a one-time code: the browser then stores nothing for this control, while the
   * submission value is unchanged. Re-read after every draft change and configuration push, so it
   * may depend on `currentConfiguration`; a submit stores the last result again. Not called while
   * {@link restoresFormState} returns `false`.
   */
  protected restorableState(_draft: Draft, formValue: string | null): string | null {
    return formValue;
  }

  /**
   * Whether this form hands the browser a restorable state at all. Return `false` for a form whose
   * draft should never come back on Back, tab reopen, session restore or autofill: the browser is
   * then given no state ({@link restorableState} is not called, so a costly one is not computed on
   * each edit) and a state it hands back anyway, one stored before, is ignored. The submission value
   * is unchanged. Default `true`. Read at every draft change and configuration push, so it may
   * depend on `currentConfiguration`.
   */
  protected restoresFormState(): boolean {
    return true;
  }

  /**
   * The submission value stored after a successful submit. A string commit value is submitted as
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
   * form state), `resetDraft`, and a `configuration` that builds a new draft. The baseline is already
   * set, so `isDirty` reads the new state. */
  protected draftChanged(_draft: Draft): void {}

  /** Replace the fields named in `patch`. The edit clears the errors of those fields and any
   * form-level error; every other field keeps its error until it is edited or the form is submitted
   * again, and the summary is recomputed from the errors that remain. A live (touched) field is
   * re-validated, so its error clears as it is fixed or returns while it is still invalid. */
  protected updateDraft(patch: Partial<Draft>): void {
    this.draftValue = { ...this.draft, ...patch };
    this.dirtyValue = undefined;
    const showsErrors = this.validationMessage !== '' || this.validationIssuesByField.size > 0;
    if (showsErrors) {
      for (const field of Object.keys(patch)) {
        this.validationIssuesByField.delete(field);
      }
      this.formLevelMessage = undefined;
    }
    // Both reconcile the controls and the summary with the remaining errors; the live pass also
    // re-validates the touched fields first.
    if (this.touchedFields.size > 0) {
      this.refreshTouchedValidation();
    } else if (showsErrors) {
      this.applyValidityFromIssues();
    }
    this.syncFormValue();
    this.draftChanged(this.draftValue);
    this.requestRender();
  }

  protected setDraft(value: Draft): void {
    this.draftValue = value;
    this.dirtyValue = undefined;
    this.clearValidation();
    this.refreshTouchedValidation();
    this.syncFormValue();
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
    if (!this.validationMessage) {
      return nothing;
    }
    // What describes the controls is a hidden copy: VoiceOver leaves out a description that is an alert
    // (#454). It comes first, so the summary stays the last child where it was.
    return html`
      <span hidden id=${this.validationSummaryId}>${this.validationMessage}</span>
      <div class=${formClasses.error} data-validation-summary role="alert" tabindex="-1">
        ${this.validationMessage}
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
    return this.validationIssuesByField.get(field);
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
    return [...this.validationIssuesByField.entries()].map(([field, message]) => ({
      field,
      message,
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
      this.internals.reportValidity();
      this.requestRender();
      this.focusValidationFailure();
      return;
    }

    this.clearValidation();
    this.formValue = this.serializeCommitValue(parsed.data);
    this.internals.setFormValue(this.formValue, this.restorableStateValue);
    this.submitting = true;
    this.requestRender();
    const configuration = this.currentConfiguration;
    let failed = false;
    try {
      await this.commitValue(parsed.data, configuration);
    } catch (error) {
      failed = true;
      // The generic message is set first, so it stays the fallback if `commitFailed` returns no
      // issues, or throws, which rejects this handler and leaves that error visible.
      this.formLevelMessage = this.messages().saveFailed;
      this.validationMessage = this.formLevelMessage;
      this.internals.ariaInvalid = 'true';
      this.internals.setValidity({ customError: true }, this.validationMessage);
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
   * The default returns nothing, so the form shows the generic `messages().saveFailed`.
   *
   * Return issues in the `parseDraft` shape to show the failure's own text instead; this is how a
   * server rejection (a 409/422 naming a field) reaches the user: an issue whose `path[0]` names a
   * field marks that control `aria-invalid` and shows its `message` as that field's error; an issue
   * with an empty path shows its `message` in the form-level summary. Unlike `parseDraft` issues,
   * which go through `messages().invalid(label, issue)`, these messages are shown verbatim (an
   * empty one gets the generic text), so write them for the person filling in the form. Like any submit error, a field's error clears
   * when that field is edited, and a form-level one at the next edit of any field.
   */
  protected commitFailed(
    _error: unknown,
    _configuration: Configuration
  ): readonly FormSchemaIssue[] | void {}

  protected cancel(_configuration: Configuration): void {}

  // The bound re-render registered in `mountedFormRenderers` while connected (see connectedCallback).
  private readonly rerender = (): void => {
    this.requestRender();
  };

  /** Maps every issue to its field (not just the first) so a multi-error form can show every field's
   * error at once. Parse issues take their text from `messages().invalid`; commit-failure issues
   * ({@link commitFailed}) carry their own `message`. The first form-level issue becomes the
   * summary. */
  private applyValidationIssues(
    issues: readonly FormSchemaIssue[],
    source: 'commit' | 'parse' = 'parse'
  ): void {
    const messages = this.messages();
    this.validationIssuesByField.clear();
    this.formLevelMessage = undefined;
    const liveFields = this.liveValidatedFields();
    for (const issue of issues) {
      const field = typeof issue.path[0] === 'string' ? issue.path[0] : null;
      if (!field) {
        this.formLevelMessage ??=
          source === 'commit'
            ? issue.message || messages.saveFailed
            : messages.invalid('', issue) || messages.validationSummary;
        continue;
      }
      if (!this.validationIssuesByField.has(field)) {
        this.validationIssuesByField.set(
          field,
          source === 'commit' && issue.message
            ? issue.message
            : messages.invalid(this.fieldLabel(field), issue)
        );
      }
      // A field surfaced by a failed submit becomes live from then on: the user gets the "reward
      // early" clear-as-you-fix behavior on the very next edit, not another full submit round-trip.
      if (liveFields.includes(field)) {
        this.touchedFields.add(field);
      }
    }
    this.applyValidityFromIssues();
  }

  /** The summary text of a form-level issue or a failed save. It outlives the live re-validation
   * of single fields; an edit, or the next submit, drops it. */
  private formLevelMessage: string | undefined;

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
    const fieldMessages = [...this.validationIssuesByField.values()];
    this.validationMessage =
      this.formLevelMessage ??
      (fieldMessages.length > 1 ? this.messages().validationSummary : (fieldMessages[0] ?? ''));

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
        element.setAttribute('aria-invalid', 'true');
        this.baseInvalidElements.add(element);
        // Mirror the same per-field message onto the control's native Constraint Validation API,
        // which `:invalid`/`:user-invalid` need to match in CSS. `aria-invalid` above stays the a11y
        // channel; this is a second, browser-owned reflection of the same
        // `validationIssuesByField` entry, so that map remains the one source of validity truth.
        this.syncNativeCustomValidity(element, this.validationIssuesByField.get(name) ?? '');
        anchor ??= element;
      } else if (name && this.describedByThisForm(element, name)) {
        // Only walk back aria this class itself wrote, whichever managed id the field is carrying.
        element.removeAttribute('aria-invalid');
        this.baseInvalidElements.delete(element);
        this.syncFieldDescribedBy(element, name, null);
        this.syncNativeCustomValidity(element, '');
      }
    }

    if (this.validationIssuesByField.size === 0 && this.formLevelMessage === undefined) {
      this.internals.ariaInvalid = null;
      this.internals.setValidity({});
      this.constraintReported = false;
      this.reflectConstraintValidity();
      return;
    }
    this.internals.ariaInvalid = 'true';
    this.internals.setValidity({ customError: true }, this.validationMessage, anchor);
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
    const next = activeTarget === null ? foreign : [activeTarget, ...foreign];
    if (next.length === 0) {
      element.removeAttribute('aria-describedby');
      return;
    }
    element.setAttribute('aria-describedby', next.join(' '));
  }

  private clearValidation(): void {
    this.validationIssuesByField.clear();
    this.formLevelMessage = undefined;
    this.validationMessage = '';
    this.internals.ariaInvalid = null;
    this.internals.setValidity({});
    this.constraintReported = false;
    this.reflectConstraintValidity();
    for (const element of this.baseInvalidElements) {
      const field = element.getAttribute('name');
      element.removeAttribute('aria-invalid');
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
   * control, `:user-invalid` match in CSS. A no-op for an element with no such API (see
   * {@link hasNativeValidity}'s doc: a form-associated custom element matched by the same `[name]`
   * selector). Only a reflection: `validationIssuesByField` (populated by
   * `applyValidationIssues`/`refreshTouchedValidation`) remains the one source of validity truth;
   * this method never decides what is invalid, and `''` clears it like the native API's own "no
   * custom error" contract. */
  private syncNativeCustomValidity(element: HTMLElement, message: string): void {
    if (hasNativeValidity(element)) {
      element.setCustomValidity(message);
    }
  }

  /** Apply the captured pre-upgrade writes once (`readOnly` and `disabled` first, so the
   * configuration's first render already reflects them). Validated-boundary casts: the values were
   * assigned before any type governed the element; the public contract is what promises they have the
   * declared types. */
  private replayPreUpgradeWrites(): void {
    const readOnly = this.preUpgradeReadOnly;
    const disabled = this.preUpgradeDisabled;
    const configuration = this.preUpgradeConfiguration;
    this.preUpgradeReadOnly = undefined;
    this.preUpgradeDisabled = undefined;
    this.preUpgradeConfiguration = undefined;
    if (readOnly !== undefined) this.readOnly = readOnly.value as boolean;
    if (disabled !== undefined) this.disabled = disabled.value as boolean;
    if (configuration !== undefined) this.configuration = configuration.value as Configuration;
  }

  /** `draft` with any state restored before the first configuration laid over it. */
  private restoredDraftOver(draft: Draft): Draft {
    const pending = this.pendingRestoredState;
    this.pendingRestoredState = null;
    return (pending === null ? null : this.restoreDraft(draft, pending.state)) ?? draft;
  }

  /**
   * Re-render the template, after writing the ADR-0008 custom states. Every
   * change the base makes renders through here; a subclass calls it when its template depends on
   * something the base does not track (an observed host attribute, say). A no-op until the first
   * `configuration` has built the draft, so it is safe to call from `attributeChangedCallback`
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
    // After the render: a violation's anchor is a rendered element.
    this.reflectConstraintValidity();
  }

  /** Whether the host currently reports a constraint violation, so a recovery clears exactly what
   * this class set and never a custom error. */
  private constraintReported = false;

  private reflectConstraintValidity(): void {
    if (this.validationMessage !== '') {
      return;
    }
    const draft = this.draftValue;
    const violation = draft === null ? null : this.constraintViolation(draft);
    if (violation === null) {
      if (this.constraintReported) {
        this.internals.setValidity({});
        this.constraintReported = false;
      }
      return;
    }
    this.internals.setValidity(violation.flags, violation.message, violation.anchor);
    this.constraintReported = true;
  }

  private syncFormValue(): void {
    const draft = this.draftValue;
    this.formValue = draft ? this.serializeFormValue(draft) : null;
    this.restorableStateValue =
      draft && this.restoresFormState() ? this.restorableState(draft, this.formValue) : null;
    this.internals.setFormValue(this.formValue, this.restorableStateValue);
  }
}

/** A value assigned on the element before it upgraded, boxed so `undefined` still counts. */
interface PreUpgradeWrite {
  readonly value: unknown;
}

/** Remove `key`'s own data property (a pre-upgrade assignment) from `el`, returning its value. */
function takeOwnProperty(el: HTMLElement, key: string): PreUpgradeWrite | undefined {
  if (!Object.prototype.hasOwnProperty.call(el, key)) return undefined;
  const value: unknown = Reflect.get(el, key);
  Reflect.deleteProperty(el, key);
  return { value };
}
