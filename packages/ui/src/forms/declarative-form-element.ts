// The schema-driven declarative form element. A concrete {@link FormAssociatedElement} whose entire
// shape (fields, labels, parse, commit) is supplied through its `DeclarativeFormConfiguration`, so it
// carries no domain knowledge: a pure fields/parse/onCommit contract.
//
// Why this file lives in `@statebloom/ui` and not `@statebloom/view`
// (`guides/design_system_authoring.md` §5k Rule 1): this element is a composer of
// primitives, the same category as `dialog()` composing `OverlayElement` (§5d), not infrastructure.
// `@statebloom/ui` depends on `@statebloom/view`, never the reverse, so a composer in
// `@statebloom/view/forms` could only render raw `<input>`/`<textarea>`: `InputElement` and
// `TextareaElement` are `@statebloom/ui` elements and are unreachable from there. Injecting a renderer
// down into `@statebloom/view` is not an option: it recreates the forbidden edge at call time while
// hiding it from the module graph that keeps the two packages apart.
// `FormAssociatedElement` itself stays in `@statebloom/view/forms`: it is infrastructure with no
// primitive of its own.
//
// Registration: this file is side-effect-free; the class does not register itself. A module-load
// `defineElement(...)` call would force callers to `import './…'` purely for the side effect,
// and a bundler can legitimately drop a module imported only for effect, leaving the element
// un-upgraded (see define-view.ts's "registration is explicit and caller-driven, never a module
// side-effect" header). Callers invoke {@link defineDeclarativeForm} explicitly (as with
// `defineInput()`), typically once from a host-side registration module.
//
// Container query, not viewport breakpoint. The action row (Cancel/Submit, `template()` below) is
// stacked bottom-to-top when narrow and a right-aligned row when wide. A form embedded in a narrow
// sidebar/dialog at a wide viewport should still stack, so the row keys off `@container` rather than
// Tailwind's `sm:` viewport breakpoint, for the same reason as `packages/ui/src/item.ts`. Unlike
// `item.ts`, there is no self-query problem: the `<form>` element is a distinct ancestor between this
// element's own box and the action-row div, so `<form>` carries `@container` directly
// (`container-type: inline-size`) and the action row, a descendant, carries the `@sb-md:`
// variants. `40rem` equals Tailwind's `sm:` viewport threshold (640px), measured against the form's
// own box instead of the viewport.
import {
  defineElement,
  html,
  ifDefined,
  live,
  nothing,
  tag as resolveTag,
  type TemplateResult,
  visuallyHiddenClass,
} from '@statebloom/view/view';
import {
  FormAssociatedElement,
  formClasses,
  formMessageSource,
  type FormSchemaIssue,
  type FormSchemaResult,
} from '@statebloom/view/forms';
import { type FormMessages, messageSource, type MessageSource } from '@statebloom/view/messages';
import type { AutocompleteToken } from '../autocomplete.js';
import { fieldLabel, requiredMarker } from '../field-label.js';
import { defineInput, InputElement, type InputConfiguration } from '../input.js';
import type { DeclarativeFormMessages } from '../messages.js';
import { isSecretAutocomplete } from '../secret-autocomplete.js';
import { defineTextarea, TextareaElement, type TextareaConfiguration } from '../textarea.js';

const declarativeFormText: MessageSource<DeclarativeFormMessages & FormMessages> =
  /* @__PURE__ */ messageSource(
    {
      declarativeForm: {
        cancel: 'Cancel',
        chooseOption: 'Choose an option.',
        enterNumber: 'Enter a number.',
        required: 'required',
      },
    },
    formMessageSource
  );

type DraftValue = boolean | string | string[];
type DeclarativeDraft = Record<string, DraftValue>;

function sameDraftValue(a: DraftValue | undefined, b: DraftValue | undefined): boolean {
  return Array.isArray(a) && Array.isArray(b)
    ? a.length === b.length && a.every((item, index) => item === b[index])
    : a === b;
}

/** The two `@statebloom/ui` primitives this composer nests (§5k Rules 2–4). Kept as one named union so
 * the nested-control cache and the reset propagation below both speak about exactly this set. */
type NestedControl = InputElement | TextareaElement;

interface AutofillFieldBase extends FieldBase {
  /**
   * WCAG 2.2 SC 1.3.5 Identify Input Purpose. Forwarded verbatim to the rendered control's
   * `autocomplete`, so browsers and password managers can offer a stored value and platforms can
   * offer an emailed one-time code for one-tap fill; see {@link AutocompleteToken}. A field whose
   * token marks a password, one-time code or payment card is submitted but never restored.
   */
  autocomplete?: AutocompleteToken;
}

interface FieldBase {
  /**
   * Persistent help for the person filling in the field, such as a format rule: shown with the field,
   * also while its error is showing, and added to the control's `aria-describedby` (to every
   * option's for `checkboxes`).
   */
  hint?: string;
  label: string;
  name: string;
  /**
   * Marks the field as required: a visible ` *` after the label, hidden from assistive tech, which
   * hears "required" from the control (from the group's name for `checkboxes`). It states the rule and
   * does not enforce it: `parse` still decides whether an empty value is accepted. The exception is
   * a `select` whose value none of its options holds: it shows no choice, so it is refused.
   */
  required?: boolean;
  testId?: string;
}

/** One field's declarative shape for {@link DeclarativeFormElement}: its `kind` (checkbox, checkboxes,
 * input, number, select, or textarea) discriminates which kind-specific options (e.g. `options` for
 * `select`, `maxLength` for `input`) apply. */
export type DeclarativeField =
  | (FieldBase & {
      kind: 'checkbox';
    })
  | (FieldBase & {
      kind: 'checkboxes';
      options: readonly { label: string; value: string }[];
      /** The word a `required` group's accessible name ends with, since a group has no required state
       * of its own to expose. Default: the `required` message. */
      requiredLabel?: string;
    })
  | (AutofillFieldBase & {
      /**
       * The real `inputmode` attribute: which on-screen keyboard a touch device should show.
       * Separate from {@link type}, which selects the input's `type=`. One
       * property cannot express both: a six-digit code field wants `type="text"` (so it accepts a
       * leading zero and is not spun by number-input UI) with `inputmode="numeric"` (so phones show a
       * digit pad).
       */
      inputmode?: 'decimal' | 'email' | 'numeric' | 'search' | 'tel' | 'text' | 'url';
      kind: 'input';
      /** Opt this field into live "reward early, punish late" validation (validate on blur, then
       * re-validate on every edit so the error clears as it is fixed). Defaults on for
       * `type: 'email'` (the canonical case), off otherwise; set explicitly to override. */
      liveValidate?: boolean;
      maxLength?: number;
      placeholder?: string;
      /** The input's `type=`. Defaults to `'text'`. For the on-screen-keyboard hint, use
       * {@link inputmode}. */
      type?: 'email' | 'text' | 'url';
    })
  | (AutofillFieldBase & {
      kind: 'number';
      min?: number;
      placeholder?: string;
      step?: number;
    })
  | (AutofillFieldBase & {
      kind: 'select';
      /**
       * The choices. While none of them holds the field's draft value (the initial value is not
       * listed, or a refresh removed the chosen option), the control shows no choice and `parse`
       * receives `''` for the field. The draft keeps the value, which shows again once an option
       * holds it.
       */
      options: readonly { disabled?: boolean; label: string; value: string }[];
    })
  | (AutofillFieldBase & {
      kind: 'textarea';
      placeholder?: string;
      rows?: number;
    });

/** The `Configuration` type {@link DeclarativeFormElement} is generic over: every field's declarative
 * shape, initial values, submit/cancel copy, and the `parse`/`onCommit`/`onCancel` callbacks that give
 * the otherwise domain-free element its actual behavior. */
export interface DeclarativeFormConfiguration<CommitValue = unknown> {
  /** Default: the `cancel` message, "Cancel". */
  cancelLabel?: string;
  content?: TemplateResult;
  disabled?: boolean;
  fields: readonly DeclarativeField[];
  hideCancel?: boolean;
  initialValues: DeclarativeDraft;
  onCancel: () => void;
  onCommit: (value: CommitValue) => Promise<void> | void;
  /**
   * Called when `onCommit` throws or rejects, with exactly what it threw, so the failure can
   * be logged or reported; the draft is kept either way. With no callback, or when it returns
   * nothing, the form shows its generic "Changes were not saved" message.
   *
   * Return issues in the `parse` shape to tell the user what went wrong instead, typically from a
   * server rejection (a 409/422): `{ path: ['title'], message: 'Another task already uses this
   * title.' }` marks the Title field invalid and shows that text with it; `{ path: [], message }`
   * shows the text above the fields. The messages are shown verbatim, so phrase them calmly, for the
   * person filling in the form: say what happened and what they can do, never blame them. An error
   * that is a bug rather than a rejection may be rethrown here: the form still shows the generic
   * message, and the error surfaces as an unhandled rejection.
   */
  onCommitError?: (error: unknown) => readonly FormSchemaIssue[] | void;
  onDraftChange?: (draft: Readonly<DeclarativeDraft>) => void;
  /** Validates the draft on submit (and on blur and edit for a live field). The person filling in
   * the form reads each issue's `message`: under its field (`path[0]`), or above the fields for an
   * empty path. An empty `message` shows the generic text; the `invalid` message translates or
   * replaces both. */
  parse: (draft: DeclarativeDraft) => FormSchemaResult<CommitValue>;
  submitLabel: string;
  /** Optional label shown on the submit button while a commit is in flight; falls back to
   * `submitLabel` when not provided. The `:state(loading)` custom state on the host is
   * available for spinner styling regardless of whether this is set. */
  submittingLabel?: string;
  testIds?: {
    cancel?: string;
    submit?: string;
  };
}

/** The field-name contract, checked when a configuration is assigned so no render can fail on it.
 * A name is a non-empty string without a lone surrogate (`encodeURIComponent`, which builds the
 * control and error-slot ids, throws a `URIError` on one) and is unique within the configuration
 * (the draft, the nested-control cache and the ids are all keyed by it). Any other name is
 * accepted: ids percent-encode it into one token. */
function assertFieldNames(fields: readonly DeclarativeField[]): void {
  const seen = new Set<string>();
  for (const { name } of fields) {
    if (name === '') {
      throw new Error(
        'DeclarativeFormElement: a field has an empty name. Fix: give every field a non-empty `name`.'
      );
    }
    if (/\p{Cs}/u.test(name)) {
      throw new Error(
        `DeclarativeFormElement: field name ${JSON.stringify(name)} contains a lone surrogate, ` +
          'which cannot be encoded into a control id. Fix: use a well-formed string for `name`.'
      );
    }
    if (seen.has(name)) {
      throw new Error(
        `DeclarativeFormElement: field name ${JSON.stringify(name)} is used by more than one ` +
          'field. Fix: give each field a unique `name`.'
      );
    }
    seen.add(name);
  }
}

/** Whether one of a select's options holds the value `draft` has for it. */
function holdsOption(
  field: Extract<DeclarativeField, { kind: 'select' }>,
  draft: DeclarativeDraft
): boolean {
  return field.options.some((option) => option.value === draft[field.name]);
}

function inputValue(event: Event): string {
  return (event.currentTarget as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value;
}

// The tags this composer renders its nested `input`/`textarea` primitives under.
//
// These are configurable, not literal `sb-input`/`sb-textarea`, because of a hard constraint: the
// Custom Elements spec forbids binding one constructor to two tag names, and `defineElement`
// (`packages/view/src/define-element.ts`) enforces that by failing loud in dev/test when it sees the
// same constructor registered under a second tag. A host that has already bound `InputElement` and
// `TextareaElement` to its own tags (an application that registers them under its own prefix)
// would otherwise either throw at boot (whichever registration ran second) or render a tag that is
// never defined. `dialog()` takes `options.tag` and documents "a host that has already bound
// `OverlayElement` to its own tag must pass that tag" (`packages/ui/src/dialog.ts`) for the same
// reason; {@link DeclarativeFormOptions} is that rule here.
//
// Module-level (not per-configuration) because the tag choice is a registration-time fact about the
// application (one composer registration per app), like `configureTagPrefix`'s module-wide
// source of truth. Threading it through `DeclarativeFormConfiguration` would force every call site
// to repeat it. The nested tags resolve through the prefix at call time; only an explicit
// `options.*Tag` (the host-already-bound case above) is remembered.
let explicitInputTag: `${string}-${string}` | undefined;
let explicitTextareaTag: `${string}-${string}` | undefined;
const nestedInputTag = (): `${string}-${string}` => explicitInputTag ?? resolveTag('input');
const nestedTextareaTag = (): `${string}-${string}` =>
  explicitTextareaTag ?? resolveTag('textarea');

/** Registration-time options for {@link defineDeclarativeForm}: the tags its nested `@statebloom/ui`
 * primitives are registered and rendered under. See the note above {@link nestedInputTag} for why a
 * host that has already bound these constructors to its own tags must pass them here. */
export interface DeclarativeFormOptions {
  readonly inputTag?: `${string}-${string}`;
  readonly textareaTag?: `${string}-${string}`;
}

/** A concrete {@link FormAssociatedElement} whose entire shape (fields, labels, parse, commit) comes
 * from its {@link DeclarativeFormConfiguration}, so the element itself carries no domain knowledge.
 * Not self-registering (see file header); register it via {@link defineDeclarativeForm}.
 *
 * Assigning a configuration throws an `Error` naming the field when a field `name` is empty,
 * contains a lone surrogate or is used by more than one field; the element keeps the previous
 * configuration. The ids it renders embed a per-instance number: read an error slot's id from
 * `fieldErrorId(field)` rather than hard-coding it.
 *
 * One mounted element may be reused for another record: pushing a configuration whose
 * `initialValues` differ (structurally) from the last ones makes them the new baseline that
 * `isDirty` measures against and `resetDraft()` restores. Fields the user has not edited take the
 * new values at once; edited fields keep the user's text and keep the form dirty. Call
 * `resetDraft()` after the push when edits must not carry over to the new record. Re-pushing equal
 * `initialValues` (a refreshed catalog on an open form) changes neither the draft nor the baseline. */
export class DeclarativeFormElement extends FormAssociatedElement<
  DeclarativeFormConfiguration,
  DeclarativeDraft,
  unknown,
  DeclarativeFormMessages & FormMessages
> {
  protected override get messageSource(): MessageSource<DeclarativeFormMessages & FormMessages> {
    return declarativeFormText;
  }
  /**
   * The nested `input`/`textarea` primitive rendered for each delegated field, keyed by
   * `<tag>:<field name>`.
   *
   * Why an instance cache rather than a `ref()` directive (§5k Rule 2's "reset must be propagated
   * explicitly"). Two problems have to be solved at once, and one answer solves both:
   *
   *  1. The rendered tag is dynamic (see {@link nestedInputTag}), and lit-html cannot interpolate a
   *     tag name into a template without `lit-html/directives/static.js`, which this package
   *     does not depend on (`@statebloom/view` curates the directive surface, and
   *     `static` is not in it). Creating the element with `document.createElement(tag)` and handing
   *     the NODE to lit as a child value sidesteps that entirely; lit's `ChildPart` accepts a `Node`
   *     and, because the identical node is returned on every render, re-commits nothing.
   *  2. `resetDraft()` does not propagate implicitly. `FormAssociatedElement.configurationIdentity()`
   *     defaults to `undefined` ("always the same entity"), so re-pushing a configuration whose
   *     `value` is the freshly reset draft keeps the nested primitive's existing draft (by design,
   *     so an unrelated re-render cannot clobber in-progress typing). The composer must therefore
   *     rebuild each nested primitive's draft itself (`resetDraft()`, {@link #configureNested}). That
   *     needs a live handle on every mounted instance, which this map already is: no second
   *     mechanism, and no stale-ref bookkeeping (a `ref()` callback fires with `undefined` on
   *     disconnect and would need its own reconciliation).
   *
   * Bounded by the number of distinct `<tag>:<name>` pairs this instance has ever rendered, so a
   * field that disappears from the configuration leaves one detached element behind until the whole
   * composer is discarded. It is not pruned, because a field re-appearing (e.g. a login form's
   * email <-> verify step swap) should get its element back rather than a fresh, empty one.
   */
  readonly #nestedControls = new Map<string, NestedControl>();
  readonly #nestedConfigurations = new WeakMap<
    NestedControl,
    readonly (readonly [string, unknown])[]
  >();
  /** The `initialValues` the current baseline was built from. A clone, so a host that mutates
   * its object in place and pushes it again still registers as a change. */
  #initialValues: DeclarativeDraft | undefined;
  /** Nested controls whose own draft must be rebuilt from this form's draft on their next render: a
   * reset, or a re-baseline that changed their field's value (see {@link #configureNested}). */
  readonly #resyncControls = new Set<NestedControl>();

  /** Rejects an invalid field name (see {@link assertFieldNames}) before any state changes, so a
   * rejected configuration leaves the previous one in place. */
  public override set configuration(value: DeclarativeFormConfiguration) {
    assertFieldNames(value.fields);
    super.configuration = value;
  }

  /**
   * Focus the form's first enabled control, in document order. This host is a light-DOM custom
   * element with no `tabindex`, so the inherited `focus()` does nothing; a step change or a "focus
   * the form" routine can call it like it calls `focus()` on `sb-input`. A nested `sb-input` or
   * `sb-textarea` is reached through the native control it renders.
   */
  public override focus(options?: FocusOptions): void {
    const control = this.querySelector<HTMLElement>(
      'input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled])'
    );
    if (control === null) {
      super.focus(options);
      return;
    }
    control.focus(options);
  }

  protected override cancel(configuration: DeclarativeFormConfiguration): void {
    configuration.onCancel();
  }

  protected commitValue(
    value: unknown,
    configuration: DeclarativeFormConfiguration
  ): Promise<void> | void {
    return configuration.onCommit(value);
  }

  protected override commitFailed(
    error: unknown,
    configuration: DeclarativeFormConfiguration
  ): readonly FormSchemaIssue[] | void {
    return configuration.onCommitError?.(error);
  }

  protected createDraft(configuration: DeclarativeFormConfiguration): DeclarativeDraft {
    return structuredClone(configuration.initialValues);
  }

  protected fieldLabel(field: string): string {
    return (
      this.currentConfiguration.fields.find((candidate) => candidate.name === field)?.label ?? field
    );
  }

  /**
   * §5k Rule 2: propagate the reset into every nested primitive, because nothing else does.
   *
   * The base rebuilds only this element's draft and re-renders; the re-render re-pushes each nested
   * primitive's configuration, but an unflagged (uncontrolled) configuration deliberately keeps the
   * primitive's existing draft, so without this the user's typed text would survive a form reset.
   * Each primitive is marked before `super`, so the re-render rebuilds its draft from this form's
   * reset draft (see {@link #configureNested}). Rebuilding from this form's draft, rather than calling
   * the primitive's own `resetDraft()`, matters after a re-baseline: the primitive's own
   * baseline is still the value of the record it was first configured with. A primitive not rendered
   * by this pass keeps its mark and is rebuilt when it is next rendered.
   *
   * `formResetCallback()` (the outer-native-form reset path) and `handleReset` (this form's own
   * `reset` event) both funnel through here, so one override covers both.
   */
  public override resetDraft(): void {
    for (const control of this.#nestedControls.values()) {
      this.#resyncControls.add(control);
    }
    this.#clearPartialNumbers();
    super.resetDraft();
  }

  /** The declared number fields' inputs holding text that is not a number yet (`1e`, `-`). Their `value` is `''`, and
   * so is the draft's, so neither shows that text is there. */
  #partialNumbers(): HTMLInputElement[] {
    // Nothing is rendered, and no configuration readable, before the first configuration.
    if (this.#initialValues === undefined) {
      return [];
    }
    return this.currentConfiguration.fields.flatMap((field) => {
      if (field.kind !== 'number') {
        return [];
      }
      const input = this.querySelector<HTMLInputElement>(
        `[id="${this.fieldControlId(field.name)}"]`
      );
      return input?.validity.badInput === true ? [input] : [];
    });
  }

  /** Empty the partial number inputs before the draft is replaced: a render would leave one alone
   * whose new value is `''` too. */
  #clearPartialNumbers(): void {
    for (const input of this.#partialNumbers()) {
      input.value = '';
    }
  }

  /**
   * Re-baseline when the pushed `initialValues` differ from the last ones (see the class doc). The
   * base keeps the draft and its pristine baseline for every configuration after the first
   * (`configurationIdentity()` is `undefined`), which is right for a catalog refresh but would leave a
   * form reused for another record resetting to, and comparing against, the first record. Fields
   * still equal to the old baseline take the new value; edited fields are kept.
   */
  protected override configurationChanged(configuration: DeclarativeFormConfiguration): void {
    const previous = this.#initialValues;
    const next = configuration.initialValues;
    this.#initialValues = structuredClone(next);
    if (previous === undefined) {
      // The first render came before the configuration was recorded as readable.
      this.#syncSelects();
      return;
    }
    const names = new Set([...Object.keys(previous), ...Object.keys(next)]);
    if ([...names].every((name) => sameDraftValue(previous[name], next[name]))) {
      return;
    }
    const draft = this.draft;
    const merged: DeclarativeDraft = structuredClone(next);
    for (const [name, value] of Object.entries(draft)) {
      if (!sameDraftValue(value, previous[name])) {
        merged[name] = value;
      }
    }
    for (const name of names) {
      if (sameDraftValue(draft[name], merged[name])) {
        continue;
      }
      for (const tag of [nestedInputTag(), nestedTextareaTag()]) {
        const control = this.#nestedControls.get(`${tag}:${name}`);
        if (control !== undefined) {
          this.#resyncControls.add(control);
        }
      }
    }
    this.rebaseDraft(next, merged);
  }

  /**
   * Repair one consequence of nesting that §5k Rule 3 does not name, because it is
   * imperative-vs-imperative rather than the render-vs-imperative hazard the rule describes.
   *
   * `InputElement`/`TextareaElement` are themselves `FormAssociatedElement`s, so each one inherits a
   * `clearValidation()` that sweeps `this.querySelectorAll('[aria-invalid="true"]')`, and `this` is
   * the primitive's own host, whose light-DOM child is the same native control this form's base is
   * managing. The primitive's `#handleInput` calls its own `updateDraft()` (hence that sweep) before
   * it invokes the `onInput` callback that reaches this class, so by the time `super.updateDraft`
   * runs its own cleanup pass the `aria-invalid="true"` marker it keys that pass off has already
   * been stripped by the nested element. The base would then skip the control, and the
   * `declarative-form-<seq>-<field>-error` token it wrote would survive, pointing at an inline slot the
   * same re-render removes: a dangling `aria-describedby` idref, visible only in assistive tech.
   *
   * Restoring the marker for every field this form still considers invalid hands `super` the DOM
   * state it wrote and expects to find, so its own merge policy walks the tokens back itself. This
   * does not re-implement that policy here (`fieldErrorId`'s doc is clear that the base owns it); it
   * only repairs the precondition the nested element broke.
   */
  protected override updateDraft(patch: Partial<DeclarativeDraft>): void {
    for (const control of this.querySelectorAll<HTMLElement>('[name]')) {
      const name = control.getAttribute('name');
      if (name !== null && this.isFieldInvalid(name)) {
        control.setAttribute('aria-invalid', 'true');
      }
    }
    super.updateDraft(patch);
  }

  /** Fields that validate live (blur-then-live). Email inputs opt in automatically (it is the field
   * where "did I mistype my address?" feedback before submit matters most), and any `input` field
   * can opt in/out explicitly via `liveValidate`. Other kinds stay submit-only. */
  protected override liveValidatedFields(): readonly string[] {
    return this.currentConfiguration.fields
      .filter((field) => field.kind === 'input' && (field.liveValidate ?? field.type === 'email'))
      .map((field) => field.name);
  }

  /** The configuration's `parse` of the draft as the controls show it ({@link #shownDraft}), plus an
   * issue for each number field holding text that is not a number (`parse` sees `''` there, and could
   * accept it as an empty optional field) and for each required select showing no choice. */
  protected parseDraft(draft: DeclarativeDraft): FormSchemaResult<unknown> {
    const parsed = this.currentConfiguration.parse(this.#shownDraft(draft));
    const issues = this.#partialNumbers().map(({ name }) => ({
      message: this.text.enterNumber,
      path: [name],
    }));
    for (const field of this.currentConfiguration.fields) {
      if (field.kind === 'select' && field.required === true && !holdsOption(field, draft)) {
        issues.push({ message: this.text.chooseOption, path: [field.name] });
      }
    }
    if (issues.length === 0) {
      return parsed;
    }
    return {
      error: { issues: parsed.success ? issues : [...parsed.error.issues, ...issues] },
      success: false,
    };
  }

  /** `draft` with `''` for each select whose value none of its options holds, which is what its
   * control shows and submits. `draft` itself when there is none. */
  #shownDraft(draft: DeclarativeDraft): DeclarativeDraft {
    let shown = draft;
    for (const field of this.currentConfiguration.fields) {
      if (field.kind === 'select' && draft[field.name] && !holdsOption(field, draft)) {
        if (shown === draft) shown = { ...draft };
        shown[field.name] = '';
      }
    }
    return shown;
  }

  protected override serializeFormValue(draft: DeclarativeDraft): string | null {
    return super.serializeFormValue(this.#shownDraft(draft));
  }

  /** The names of the fields whose value is a secret. */
  #secretFields(): string[] {
    return this.currentConfiguration.fields
      .filter((field) => 'autocomplete' in field && isSecretAutocomplete(field.autocomplete))
      .map((field) => field.name);
  }

  /** The draft without its secret fields: they are submitted, but never handed to the browser as
   * restorable state (the nested `<sb-input>` withholds its own copy for the same reason). It keeps
   * a select's value that no option holds, which the submission value leaves out. With neither, this
   * is the submission value already serialised; otherwise the draft is serialised once more. */
  protected override restorableState(
    draft: DeclarativeDraft,
    formValue: string | null
  ): string | null {
    const secrets = this.#secretFields();
    if (secrets.length === 0) {
      return this.#shownDraft(draft) === draft ? formValue : super.serializeFormValue(draft);
    }
    return super.serializeFormValue(
      Object.fromEntries(Object.entries(draft).filter(([name]) => !secrets.includes(name)))
    );
  }

  /** A field takes a restored value its kind can hold, also when `initialValues` leaves it out. A
   * secret field keeps its current value even when the state carries one (stored by an older version).
   * A draft member that is not a declared field follows the base rule. */
  protected override restoresMember(
    name: string,
    value: unknown,
    draft: DeclarativeDraft
  ): boolean {
    const field = this.currentConfiguration.fields.find((candidate) => candidate.name === name);
    if (this.#secretFields().includes(name)) return false;
    switch (field?.kind) {
      case undefined:
        return super.restoresMember(name, value, draft);
      case 'checkbox':
        return typeof value === 'boolean';
      case 'checkboxes':
        return Array.isArray(value) && value.every((item) => typeof item === 'string');
      default:
        return typeof value === 'string';
    }
  }

  /**
   * §5k Rule 2: a restore that yields a draft is the third draft replacement, after `resetDraft()` and
   * a re-baseline, so every nested primitive is marked for a rebuild from the restored draft before the
   * base applies it; the primitive keeps its own stale text otherwise. `restoreDraft` is the single
   * funnel for both restore timings (before the first configuration no primitive exists yet, so the
   * marks are empty and the primitives are created from the restored draft), and ordinary typing never
   * reaches it. An ignored state (`null`) marks nothing. A secret field is rebuilt from its unchanged
   * current value, so the resync neither restores nor clears it. */
  protected override restoreDraft(
    draft: DeclarativeDraft,
    state: string | null
  ): DeclarativeDraft | null {
    const restored = super.restoreDraft(draft, state);
    if (restored !== null) {
      for (const control of this.#nestedControls.values()) {
        this.#resyncControls.add(control);
      }
      this.#clearPartialNumbers();
    }
    return restored;
  }

  protected override draftChanged(draft: DeclarativeDraft): void {
    this.currentConfiguration.onDraftChange?.(draft);
  }

  /** Whether the nested native controls currently carry the in-flight marks (see
   * {@link #syncNestedBusy}). */
  #nestedBusy = false;

  /**
   * While a submit is in flight the form takes no input, but its controls are not natively disabled:
   * disabling the focused control would drop focus to `<body>`, so a keyboard user who pressed Enter
   * in a field or on Submit would be sent back to the top of the page, and still be there when a
   * failed save asks them to fix something. Like `button({ loading })`, each control instead gets
   * `aria-disabled="true"` and is guarded: a text control is `readonly`, a checkbox click and a
   * select change are undone, Cancel does nothing, and a second submit is refused by `handleSubmit`.
   * `disabled` (the configuration's, or a disabled ancestor `<fieldset>`) still disables natively.
   *
   * The nested `input`/`textarea` primitives get no configuration for this, so their native control
   * is marked here, after the render that created it; the primitives bind neither attribute, so
   * their own renders leave the marks alone.
   */
  protected override requestRender(): void {
    super.requestRender();
    this.#syncSelects();
    this.#syncNestedBusy();
    this.#syncHints();
  }

  /**
   * Select each `select`'s draft value once its options are reconciled. The template's `.value` is
   * committed before the options and only when the draft changes, while the option nodes are reused
   * by position and one the user has picked ignores a later `selected` attribute: a refreshed list
   * would leave the selection on whatever now sits in that position. When no option holds the draft
   * value nothing is selected: the browser would show its first enabled option, which is not what
   * the form submits.
   */
  #syncSelects(): void {
    // Nothing is rendered, and no configuration readable, before the first configuration.
    if (this.#initialValues === undefined) {
      return;
    }
    for (const field of this.currentConfiguration.fields) {
      if (field.kind !== 'select') {
        continue;
      }
      const select = this.querySelector<HTMLSelectElement>(
        `select[id="${this.fieldControlId(field.name)}"]`
      );
      if (select === null) {
        continue;
      }
      const value = this.draft[field.name];
      if (!holdsOption(field, this.draft)) {
        select.selectedIndex = -1;
      } else if (select.selectedIndex === -1 || select.value !== value) {
        select.value = value as string;
      }
    }
  }

  /** Whether any configuration has had a hint, so a control may carry a hint token to remove. */
  #hadHints = false;

  /**
   * Add each hinted field's hint to its control's `aria-describedby`, and take it away when the hint
   * goes. Like the error token the base writes, this edits single tokens on the rendered control
   * (see Rule 3 above {@link fieldTemplate}). A template binding, or the nested primitive's own
   * `hint`, rewrites the whole attribute when a hint appears or goes, which drops the error token.
   */
  #syncHints(): void {
    const controls = this.querySelectorAll<HTMLElement>('form [name]');
    if (controls.length === 0) {
      return;
    }
    const hinted = new Set<string>();
    for (const field of this.currentConfiguration.fields) {
      if (field.hint) {
        hinted.add(field.name);
      }
    }
    this.#hadHints ||= hinted.size > 0;
    if (!this.#hadHints) {
      return;
    }
    for (const control of controls) {
      const name = control.getAttribute('name')!;
      const hintId = this.#fieldHintId(name);
      const tokens = (control.getAttribute('aria-describedby') ?? '').split(/\s+/u).filter(Boolean);
      const wanted = hinted.has(name);
      if (tokens.includes(hintId) === wanted) {
        continue;
      }
      const next = wanted ? [...tokens, hintId] : tokens.filter((token) => token !== hintId);
      if (next.length === 0) {
        control.removeAttribute('aria-describedby');
      } else {
        control.setAttribute('aria-describedby', next.join(' '));
      }
    }
  }

  #syncNestedBusy(): void {
    const busy = this.submitting;
    if (!busy && !this.#nestedBusy) {
      return;
    }
    this.#nestedBusy = busy;
    for (const control of this.#nestedControls.values()) {
      const native = control.querySelector('input, textarea');
      if (native === null) {
        continue;
      }
      native.toggleAttribute('readonly', busy);
      if (busy) {
        native.setAttribute('aria-disabled', 'true');
      } else {
        native.removeAttribute('aria-disabled');
      }
    }
  }

  /** Undo a checkbox toggle while a submit is in flight (see {@link requestRender}). */
  readonly #guardBusyClick = (event: Event): void => {
    if (this.submitting) {
      event.preventDefault();
    }
  };

  readonly #cancelUnlessBusy = (): void => {
    if (!this.submitting) {
      this.handleCancel();
    }
  };

  protected template() {
    const disabled = this.isDisabled() || (this.currentConfiguration.disabled ?? false);
    const busy = this.submitting ? 'true' : undefined;
    return html`
      <form
        class="space-y-4 @container"
        novalidate
        @reset=${this.handleReset}
        @submit=${this.handleSubmit}
      >
        ${this.currentConfiguration.content ?? nothing} ${this.validationSummary()}
        ${this.currentConfiguration.fields.map((field) => this.fieldTemplate(field, disabled))}
        <div class="flex flex-col gap-2 pt-4 @sb-md:flex-row @sb-md:justify-end">
          ${
            this.currentConfiguration.hideCancel
              ? nothing
              : html`
                  <button
                    aria-disabled=${ifDefined(busy)}
                    class=${`${formClasses.button} ${formClasses.buttonGhost}`}
                    data-testid=${this.currentConfiguration.testIds?.cancel ?? nothing}
                    ?disabled=${disabled}
                    type="button"
                    @click=${this.#cancelUnlessBusy}
                  >
                    ${this.currentConfiguration.cancelLabel ?? this.text.cancel}
                  </button>
                `
          }
          <button
            aria-disabled=${ifDefined(busy)}
            class=${`${formClasses.button} ${formClasses.buttonPrimary}`}
            data-testid=${this.currentConfiguration.testIds?.submit ?? nothing}
            ?disabled=${disabled}
            type="submit"
          >
            <!-- submittingLabel falls back to submitLabel, so a consumer that never sets it keeps
                 the same label while in flight. -->
            ${
              this.submitting
                ? (this.currentConfiguration.submittingLabel ??
                  this.currentConfiguration.submitLabel)
                : this.currentConfiguration.submitLabel
            }
          </button>
        </div>
      </form>
    `;
  }

  /** The id of a field's raw control, unique to this instance and a single token for any field
   * name (`encodeURIComponent` leaves no whitespace, and escapes `%`, so distinct names stay
   * distinct). The `control` word precedes the all-digit instance number, where an error-slot id
   * (`declarative-form-<seq>-<name>-error`) has the number itself, so no field name can make a
   * control id equal any field's error-slot id. */
  private fieldControlId(field: string): string {
    return `declarative-form-control-${this.instanceSeq}-${encodeURIComponent(field)}`;
  }

  /** The id of a field's hint, distinct from its control's and its error slot's. */
  #fieldHintId(field: string): string {
    return `declarative-form-${this.instanceSeq}-${encodeURIComponent(field)}-hint`;
  }

  private fieldHintTemplate(field: DeclarativeField) {
    if (!field.hint) {
      return nothing;
    }
    return html`<p
      class="text-xs text-text-muted"
      data-testid=${field.testId === undefined ? nothing : `${field.testId}.hint`}
      id=${this.#fieldHintId(field.name)}
    >
      ${field.hint}
    </p>`;
  }

  /** The stable id of this field's inline error slot (see `fieldErrorTemplate`). Returned
   * unconditionally by contract: the base decides when to point `aria-describedby` here (exactly when
   * `fieldError` has text, which is exactly when the slot renders) and needs a stable name to
   * strip the token again once the field recovers. Distinct from every control id (see
   * `fieldControlId`), and distinct per field name for the same encoding reason. */
  protected override fieldErrorId(field: string): string {
    return `declarative-form-${this.instanceSeq}-${encodeURIComponent(field)}-error`;
  }

  /**
   * The per-field message, rendered under its own control.
   *
   * A plain `<p>`, with no `role="alert"` and no `aria-live`: the form-level `validationSummary()`
   * region is the single live region that announces a failed submit (the one-announcer rule), and a
   * second one here would announce the same event twice. This element exists to be read, visually
   * and by assistive tech through the `aria-describedby` the base points at it when the user reaches
   * the control.
   *
   * §5k Rule 3 (one announcer) makes this the sole error-text renderer for the delegated
   * `input`/`textarea` kinds too: `errorMessage` is not passed into the nested primitive, which would
   * render a second `<p role="alert">` (`input.ts`'s error slot) for the same failure. The nested
   * primitive is given `invalid` only.
   */
  private fieldErrorTemplate(field: DeclarativeField) {
    const message = this.fieldError(field.name);
    if (message === undefined) {
      return nothing;
    }
    return html`<p
      class=${formClasses.invalidText}
      data-testid=${field.testId === undefined ? nothing : `${field.testId}.error`}
      id=${this.fieldErrorId(field.name)}
    >
      ${message}
    </p>`;
  }

  /**
   * Whether `configuration` differs from the last one pushed onto `control`. Callers assign it only
   * then, and this records it as the new baseline. Every composer render rebuilds each field's configuration, and every assignment makes the
   * primitive re-render; unchanged fields would otherwise re-render on every keystroke in any field.
   * Function-valued members (`onInput`) are fresh closures per render but capture only the field name
   * (part of the control's identity), so they are excluded from the comparison.
   */
  #nestedConfigurationChanged(
    control: NestedControl,
    configuration: InputConfiguration | TextareaConfiguration
  ): boolean {
    const previous = this.#nestedConfigurations.get(control);
    const entries = Object.entries(configuration).filter(([, v]) => typeof v !== 'function');
    if (
      previous !== undefined &&
      previous.length === entries.length &&
      entries.every(([k, v], i) => previous[i]![0] === k && Object.is(previous[i]![1], v))
    ) {
      return false;
    }
    this.#nestedConfigurations.set(control, entries);
    return true;
  }

  /**
   * Push `configuration` onto `control` when it changed, or unconditionally when `control`
   * is marked for a rebuild (a reset, or a re-baseline). The rebuild goes through the
   * primitive's documented `controlled` transitions: uncontrolled -> controlled rebuilds its draft
   * (and its own baseline) from `value`, and the immediate flip back rebuilds once more from the same
   * final configuration, leaving the primitive uncontrolled with the composer's value. The native
   * control is re-rendered in place, so focus stays where it was.
   */
  #configureNested<C extends InputConfiguration | TextareaConfiguration>(
    control: NestedControl & { configuration: C },
    configuration: C
  ): void {
    const changed = this.#nestedConfigurationChanged(control, configuration);
    const resync = this.#resyncControls.delete(control);
    if (resync) {
      control.configuration = { ...configuration, controlled: true };
    }
    if (changed || resync) {
      control.configuration = configuration;
    }
  }

  /**
   * The live nested-primitive instance for `field`, created on first use. See {@link #nestedControls}
   * for why the element is created imperatively and handed to lit as a node rather than authored as a
   * tag inside the template.
   */
  #nestedControl(tag: `${string}-${string}`, field: string): NestedControl {
    const key = `${tag}:${field}`;
    const existing = this.#nestedControls.get(key);
    if (existing !== undefined) {
      return existing;
    }
    const created = document.createElement(tag) as NestedControl;
    this.#nestedControls.set(key, created);
    return created;
  }

  // §5k Rules 2–4: how the two delegated kinds (`input`, `textarea`) are wired, since the failure
  // modes here are silent and only show up in assistive tech:
  //
  //   Rule 2 (draft ownership). This composer keeps the single authoritative draft; the primitive is
  //     a controlled renderer. It receives `value`/`invalid`/`disabled`/`name`/`testId` as
  //     configuration and reports edits back through `onInput`. It is not given `controlled: true`:
  //     that flag exists for a caller whose value has an external source of truth, and using it here
  //     would make every store-tick re-push clobber a half-filled form (the regression
  //     `configurationIdentity()`'s `undefined` default exists to prevent). Reset is propagated
  //     explicitly instead; see `resetDraft()` above.
  //   Rule 3 (one announcer). Neither `errorMessage` nor `hint` is passed. That matters twice over:
  //     it keeps `fieldErrorTemplate` the only error text (no second `role="alert"`), and it makes
  //     the primitive's `aria-describedby` binding resolve to lit's `nothing` on every render; an
  //     attribute part whose committed value never changes from its initial `nothing` sentinel never
  //     touches the attribute at all. That is what lets the base's imperative
  //     `aria-invalid`/`aria-describedby` writes (`applyValidityFromIssues`, which runs before the
  //     re-render) survive instead of being wiped, and the describedby-merge tests pin it.
  //   Rule 4 (id is internal). `InputElement`/`TextareaElement` refuse a caller-chosen id by design,
  //     so no `<label for=...>` wrapper is rendered around them here; the primitive renders its own
  //     self-contained `<label>`/control pair from `label`. `name` and `data-testid` are the stable
  //     external hooks and are forwarded verbatim, landing on the inner native control. That inner
  //     `<input name="…">`/`<textarea name="…">` stays a light-DOM descendant of this form, so the
  //     base's `querySelectorAll('[name]')` reconciliation pass finds it.
  //
  // The `checkbox`/`checkboxes`/`select`/`number` branches render raw markup: there is no
  // `@statebloom/ui` primitive in this catalog with a matching contract for them.
  //
  // The select/number branches carry `formClasses.userInvalid` (`user-invalid:border-…`)
  // unconditionally: `aria-invalid` below is computed from `invalid` (`isFieldInvalid`, the a11y
  // channel), while the border paint follows the browser's own `:user-invalid` match. That is sound
  // because `applyValidityFromIssues` (`form-associated-element.ts`) mirrors the same
  // `validationIssuesByField` entry onto each control's native `setCustomValidity`: the two channels
  // (`invalid` here, native constraint validity there) are driven by one map, so they cannot
  // disagree, and `:user-invalid` is not a second, independently computed source of truth. The two
  // delegated kinds do not use this: the primitives own their invalid border treatment, driven by the
  // `invalid` flag they are handed, which is read from that same map. `formClasses.invalid` is still
  // used by custom form elements.
  //
  // `required` on the raw controls is `aria-required`, not the native attribute: an empty native
  // `required` control matches `:user-invalid` as soon as it loses focus, which would paint it invalid
  // while `aria-invalid` says otherwise. `aria-required` is not allowed on a `group`, and on each
  // checkbox it would claim that every option is required, so a `checkboxes` group says it in its name.
  private fieldTemplate(field: DeclarativeField, disabled: boolean) {
    // In flight: marked and guarded, never natively disabled (see `requestRender`).
    const busy = this.submitting ? 'true' : undefined;
    const invalid = this.isFieldInvalid(field.name);
    const value = this.draft[field.name];
    const required = field.required === true ? 'true' : undefined;
    if (field.kind === 'checkbox') {
      return html`
        <label class="flex items-center gap-2 ${formClasses.label}">
          <input
            aria-disabled=${ifDefined(busy)}
            aria-required=${ifDefined(required)}
            .checked=${value === true}
            data-testid=${field.testId ?? nothing}
            ?disabled=${disabled}
            name=${field.name}
            type="checkbox"
            @click=${this.#guardBusyClick}
            @change=${(event: Event) =>
              this.updateDraft({
                [field.name]: (event.currentTarget as HTMLInputElement).checked,
              })}
          />
          <span>${field.label}${requiredMarker(field.required)}</span>
        </label>
        ${this.fieldHintTemplate(field)}${this.fieldErrorTemplate(field)}
      `;
    }
    if (field.kind === 'checkboxes') {
      const selected = Array.isArray(value) ? value : [];
      return html`
        <fieldset class="space-y-2" ?disabled=${disabled}>
          <legend class=${formClasses.label}>
            ${field.label}${requiredMarker(field.required)}${
              field.required === true
                ? html`<span class=${visuallyHiddenClass()}>
                    ${field.requiredLabel ?? this.text.required}</span
                  >`
                : nothing
            }
          </legend>
          <div
            class="grid grid-cols-2 gap-2 rounded border border-[color:var(--border)] bg-[color:var(--surface-muted)] p-3"
          >
            ${field.options.map(
              (option) => html`
                <label class="flex items-center gap-2 text-sm font-mono">
                  <input
                    aria-disabled=${ifDefined(busy)}
                    .checked=${selected.includes(option.value)}
                    data-testid=${field.testId ?? nothing}
                    name=${field.name}
                    type="checkbox"
                    value=${option.value}
                    @click=${this.#guardBusyClick}
                    @change=${() =>
                      this.updateDraft({
                        [field.name]: selected.includes(option.value)
                          ? selected.filter((item) => item !== option.value)
                          : [...selected, option.value],
                      })}
                  />
                  ${option.label}
                </label>
              `
            )}
          </div>
          ${this.fieldHintTemplate(field)}${this.fieldErrorTemplate(field)}
        </fieldset>
      `;
    }

    if (field.kind === 'input') {
      const control = this.#nestedControl(nestedInputTag(), field.name) as InputElement;
      // Conditional spreads rather than `autocomplete: field.autocomplete`: `exactOptionalPropertyTypes`
      // (enabled in this repository's tsconfig) rejects assigning an explicit `undefined` to an optional property, and the
      // primitive's own `ifDefined`/omission behavior is what a missing key is supposed to select.
      const configuration: InputConfiguration = {
        disabled,
        invalid,
        label: field.label,
        name: field.name,
        onInput: (next: string) => this.updateDraft({ [field.name]: next }),
        type: field.type ?? 'text',
        value: typeof value === 'string' ? value : '',
        ...(field.autocomplete === undefined ? {} : { autocomplete: field.autocomplete }),
        ...(field.inputmode === undefined ? {} : { inputMode: field.inputmode }),
        ...(field.maxLength === undefined ? {} : { maxLength: field.maxLength }),
        ...(field.placeholder === undefined ? {} : { placeholder: field.placeholder }),
        ...(field.required === undefined ? {} : { required: field.required }),
        ...(field.testId === undefined ? {} : { testId: field.testId }),
      };
      this.#configureNested(control, configuration);
      return html`<div class="space-y-2">
        ${control}${this.fieldHintTemplate(field)}${this.fieldErrorTemplate(field)}
      </div>`;
    }

    if (field.kind === 'textarea') {
      const control = this.#nestedControl(nestedTextareaTag(), field.name) as TextareaElement;
      const configuration: TextareaConfiguration = {
        disabled,
        invalid,
        label: field.label,
        name: field.name,
        onInput: (next: string) => this.updateDraft({ [field.name]: next }),
        ...(field.autocomplete === undefined ? {} : { autocomplete: field.autocomplete }),
        // Default to `rows="3"`; the primitive would otherwise fall through to the browser default
        // of 2.
        rows: field.rows ?? 3,
        value: typeof value === 'string' ? value : '',
        ...(field.placeholder === undefined ? {} : { placeholder: field.placeholder }),
        ...(field.required === undefined ? {} : { required: field.required }),
        ...(field.testId === undefined ? {} : { testId: field.testId }),
      };
      this.#configureNested(control, configuration);
      return html`<div class="space-y-2">
        ${control}${this.fieldHintTemplate(field)}${this.fieldErrorTemplate(field)}
      </div>`;
    }

    const id = this.fieldControlId(field.name);
    const label = fieldLabel({
      class: formClasses.label,
      for: id,
      label: field.label,
      required: field.required,
    });
    if (field.kind === 'select') {
      return html`
        <div class="space-y-2">
          ${label}
          <select
            aria-disabled=${ifDefined(busy)}
            aria-invalid=${invalid ? 'true' : 'false'}
            aria-required=${ifDefined(required)}
            autocomplete=${ifDefined(field.autocomplete)}
            class=${`${formClasses.select} ${formClasses.userInvalid}`}
            data-testid=${field.testId ?? nothing}
            ?disabled=${disabled}
            id=${id}
            name=${field.name}
            .value=${typeof value === 'string' ? value : ''}
            @change=${(event: Event) => {
              const select = event.currentTarget as HTMLSelectElement;
              if (this.submitting) {
                // A select has no `readonly`: put back the value the in-flight submit is saving.
                select.value = typeof value === 'string' ? value : '';
                return;
              }
              this.updateDraft({ [field.name]: select.value });
            }}
          >
            ${field.options.map(
              (option) => html`
                <option
                  ?disabled=${option.disabled ?? false}
                  ?selected=${option.value === (typeof value === 'string' ? value : '')}
                  value=${option.value}
                >
                  ${option.label}
                </option>
              `
            )}
          </select>
          ${this.fieldHintTemplate(field)}${this.fieldErrorTemplate(field)}
        </div>
      `;
    }
    // `kind: 'number'`: the only remaining raw `<input>` branch. `inputmode`/`maxlength` apply only
    // to `kind: 'input'`, which returns above, so they are not bound here.
    // `live`: the input reports `''` for partial text such as `1e`, and writing that `''` back would
    // erase it. Comparing with the input's own value writes only a draft changed from outside it.
    return html`
      <div class="space-y-2">
        ${label}
        <input
          aria-disabled=${ifDefined(busy)}
          aria-invalid=${invalid ? 'true' : 'false'}
          aria-required=${ifDefined(required)}
          autocomplete=${ifDefined(field.autocomplete)}
          class=${`${formClasses.input} ${formClasses.userInvalid}`}
          data-testid=${field.testId ?? nothing}
          ?disabled=${disabled}
          id=${id}
          min=${ifDefined(field.min)}
          name=${field.name}
          placeholder=${field.placeholder ?? ''}
          ?readonly=${this.submitting}
          step=${ifDefined(field.step)}
          type="number"
          .value=${live(typeof value === 'string' ? value : '')}
          @input=${(event: Event) => this.updateDraft({ [field.name]: inputValue(event) })}
        />
        ${this.fieldHintTemplate(field)}${this.fieldErrorTemplate(field)}
      </div>
    `;
  }
}

/** StateBloom's default tag for the declarative form (the `sb-*` prefix, ADR-0006 §2). Pass an
 * explicit tag to {@link defineDeclarativeForm} to register under another. */
export const DECLARATIVE_FORM_DEFAULT_TAG = 'sb-declarative-form';

/**
 * Register {@link DeclarativeFormElement} under `tag` (default {@link DECLARATIVE_FORM_DEFAULT_TAG}),
 * together with the nested `input`/`textarea` primitives it composes.
 *
 * Registration is caller-invoked rather than a module-load side effect, so the module stays
 * tree-shakeable; mirrors `defineInput()`. Guarded and idempotent via
 * `defineElement`, so calling it more than once no-ops after the first.
 *
 * Registration-on-compose mirrors `dialog()`'s `defineOverlay(tag)`: a consumer that only ever
 * calls this function gets working nested primitives without separately remembering to register
 * them. **A host that has already bound `InputElement`/`TextareaElement` to its own tags must pass
 * those tags** via `options`; see the note above `nestedInputTag` for why the spec leaves no
 * alternative.
 */
export function defineDeclarativeForm(
  tag: `${string}-${string}` = resolveTag('declarative-form'),
  options: DeclarativeFormOptions = {}
): void {
  if (options.inputTag !== undefined) {
    explicitInputTag = options.inputTag;
  }
  if (options.textareaTag !== undefined) {
    explicitTextareaTag = options.textareaTag;
  }
  defineInput(nestedInputTag());
  defineTextarea(nestedTextareaTag());
  defineElement(tag, DeclarativeFormElement);
}

// The default-prefix tag (see `../avatar.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-declarative-form': DeclarativeFormElement;
  }
}
