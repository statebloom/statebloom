// The schema-driven declarative form element. A concrete {@link FormAssociatedElement} whose entire
// shape (fields, labels, parse, commit) is supplied through its declared options, so it carries no domain
// knowledge: a pure fields/parse/commit contract. The options come from `declaredOptions()`, because the
// element has a base class of its own (ADR-0041 §6).
//
// Why this file lives in `@statebloom/ui` and not `@statebloom/view`
// (`guides/design_system_authoring.md` §5k Rule 1): this element is a composer of
// primitives, the same category as `openDialog()` composing `DialogElement` (§5d), not infrastructure.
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
  eventType,
  defineElement,
  html,
  ifDefined,
  keyedRepeat,
  nothing,
  tag as resolveTag,
  type TemplateResult,
} from '@statebloom/view';
import {
  declaredOptions,
  declareElement,
  elementFactory,
  type FactoryOptions,
} from '@statebloom/view/element';
import {
  FormAssociatedElement,
  formClasses,
  formMessageSource,
  type FormSchemaIssue,
  type FormSchemaResult,
  type FormSubmission,
} from '@statebloom/view/forms';
import { type FormMessages, messageSource, type MessageSource } from '@statebloom/view/messages';
import type { AutocompleteToken } from '../autocomplete.js';
import { fieldLabel, groupRequiredMarker, requiredMarker } from '../field-label.js';
import { input, type InputElement } from '../input.js';
import type { DeclarativeFormMessages, NumberInputMessages } from '../messages.js';
import { numberInput, type NumberInputElement } from '../number-input.js';
import { readPlainNumber } from '../number-text.js';
import { listenPress } from '../press-start.js';
import { isSecretAutocomplete } from '../secret-autocomplete.js';
import { textarea, type TextareaElement } from '../textarea.js';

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

/** Detail of the `draft-change` event of `<sb-declarative-form>`: the value of each field. */
export type DeclarativeFormDraftChangeDetail = Readonly<DeclarativeDraft>;

/** Detail of the `loading-change` event of `<sb-declarative-form>`. */
export interface DeclarativeFormLoadingChangeDetail {
  readonly loading: boolean;
}

function sameDraftValue(a: DraftValue | undefined, b: DraftValue | undefined): boolean {
  return Array.isArray(a) && Array.isArray(b)
    ? a.length === b.length && a.every((item, index) => item === b[index])
    : a === b;
}

interface AutofillFieldBase extends FieldBase {
  /**
   * WCAG 2.2 SC 1.3.5 Identify Input Purpose. Forwarded verbatim to the rendered control's
   * `autocomplete`, so browsers and password managers can offer a stored value and platforms can
   * offer an emailed one-time code for one-tap fill; see {@link AutocompleteToken}. A field whose
   * token marks a password, one-time code or payment card is submitted but never restored, and turns
   * `autocomplete="off"` on for the whole form.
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
  testId?: string; // parse-once-exempt: a test id (data-testid)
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
      /** The choices. A ticked value that none of them holds is left out of what `parse` receives. The
       * draft keeps it, so it is ticked again once an option holds it. */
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
      /** How the number is written: the options of `Intl.NumberFormat`. The draft holds the number as
       * plain text (`1234.5`) whatever they say. Give a year `{ useGrouping: false }`. */
      formatOptions?: Intl.NumberFormatOptions;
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

/** The options `<sb-declarative-form>` and `declarativeForm()` take. */
export const declarativeFormDeclaration = /* @__PURE__ */ declareElement({
  props: {
    /** The text of the submit button. */
    submitLabel: { type: 'string' },
    /** Shown on the submit button while a commit is in flight, in place of `submitLabel`. The element is
     * `:state(loading)` meanwhile. */
    submittingLabel: { type: 'string' },
    /** The text of the cancel button. Default: the `cancel` message, "Cancel". */
    cancelLabel: { type: 'string' },
    /** Leaves the cancel button out. */
    hideCancel: false,
    /** Leaves both buttons out, so that buttons elsewhere act on the form, such as those in the footer of a
     * dialog. Give the form a `formId` for them to name. */
    hideActions: false,
    /** The `id` of the `<form>` the element renders. A button anywhere in the same tree submits or resets
     * the form when its `form` attribute names it. */
    formId: { type: 'string' },
    /** The name the form around the element submits the values under, as JSON. */
    name: { default: '', reflect: true },
    disabled: { default: false, reflect: true },
    /** The fields take no edits, and their values are still submitted. The element is
     * `:state(readonly)` meanwhile. */
    readOnly: { default: false, attribute: 'readonly' },
  },
  properties: {
    /** The fields, in order. Each has a `name` of its own; writing one that is empty or used twice
     * throws, or is passed to `reportError` when written before the tag is defined. A field that a later
     * write leaves out takes its error along, and its value stays in the draft. */
    fields: undefined as readonly DeclarativeField[] | undefined,
    /** The value of each field at the start, by name. Other `initialValues` later become what a reset
     * restores, and the fields the user has not edited take them. */
    initialValues: undefined as Readonly<DeclarativeDraft> | undefined,
    /** Validates the values on submit (and on blur and edit for a live field), and returns the value to
     * commit. The person filling in the form reads each issue's `message`: under its field (`path[0]`),
     * or above the fields for an empty path. An empty `message` shows the generic text; the `invalid`
     * message translates or replaces both. */
    parse: undefined as ((draft: DeclarativeDraft) => FormSchemaResult<unknown>) | undefined,
    /** Saves the parsed value. The form is busy until the returned promise settles. */
    commit: undefined as DeclarativeFormCommit | undefined,
    /**
     * Called when `commit` throws or rejects, with exactly what it threw, so the failure can
     * be logged or reported; the draft is kept either way. Without it, or when it returns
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
    commitError: undefined as ((error: unknown) => readonly FormSchemaIssue[] | void) | undefined,
    /** Content above the fields. */
    body: undefined as TemplateResult | undefined,
    /** The `data-testid` of the two buttons. */
    testIds: undefined as
      | { readonly cancel?: string | undefined; readonly submit?: string | undefined }
      | undefined,
  },
  events: {
    /** The user edited a field, or a reset or the browser replaced the values. */
    'draft-change': eventType<DeclarativeFormDraftChangeDetail>(),
    /** The user pressed Cancel. */
    'form-cancel': eventType(),
    /** The form became busy with a commit, or stopped being busy. A button outside the form reads it. */
    'loading-change': eventType<DeclarativeFormLoadingChangeDetail>(),
  },
  required: ['submitLabel', 'fields', 'initialValues', 'parse', 'commit'],
  messages: declarativeFormText,
});

/** Saves what `parse` returned. A method type, so a function that takes the parsed type fits. */
type DeclarativeFormCommit = {
  commit(value: unknown): Promise<void> | void;
}['commit'];

/** The options as the form uses them, where the required ones are set. */
type FormOptions = FactoryOptions<typeof declarativeFormDeclaration>;

/** The field-name contract, checked when `fields` is written so no render can fail on it.
 * A name is a non-empty string without a lone surrogate (`encodeURIComponent`, which builds the
 * control and error-slot ids, throws a `URIError` on one) and is unique within the form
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

const isNumberInput = (element: HTMLElement): element is NumberInputElement =>
  'formatOptions' in element;

/** Whether one of a select's options holds the value `draft` has for it. */
function holdsOption(
  field: Extract<DeclarativeField, { kind: 'select' }>,
  draft: DeclarativeDraft
): boolean {
  return field.options.some((option) => option.value === draft[field.name]);
}

/**
 * `<sb-declarative-form>`: a form from a list of fields, with a draft the user edits and a commit.
 *
 * ```ts
 * const form = document.querySelector('sb-declarative-form');
 * Object.assign(form, { fields, initialValues, parse, commit: save, submitLabel: 'Save' });
 * form.addEventListener('form-cancel', close);
 * ```
 *
 * The whole shape (fields, labels, `parse`, `commit`) comes from its options, so the element carries no
 * domain knowledge. The ids it renders embed a per-instance number: read an error slot's id from
 * `fieldErrorId(field)` rather than hard-coding it.
 *
 * One mounted element may be reused for another record: `initialValues` that differ (structurally) from
 * the last ones become the new baseline that `isDirty` measures against and `resetDraft()` restores.
 * Fields the user has not edited take the new values at once; edited fields keep the user's text and
 * keep the form dirty. Call `resetDraft()` afterwards when edits must not carry over to the new record.
 * Equal `initialValues` (a refreshed catalog on an open form) change neither the draft nor the baseline.
 */
export class DeclarativeFormElement
  extends /* @__PURE__ */ declaredOptions(
    declarativeFormDeclaration,
    FormAssociatedElement<
      FormOptions,
      DeclarativeDraft,
      unknown,
      DeclarativeFormMessages & FormMessages
    >
  )
{
  protected override get messageSource(): MessageSource<DeclarativeFormMessages & FormMessages> {
    return declarativeFormText;
  }
  /** The `initialValues` the current baseline was built from. A clone, so a host that mutates
   * its object in place and pushes it again still registers as a change. */
  #initialValues: DeclarativeDraft | undefined;
  /** Whether the draft is being replaced from code, which `draft-change` does not report. */
  #writing = false;
  /** Every name a secret field has had, for the life of the element: the draft keeps the value of a
   * field that left `fields`. Declared only, because `checkOption` runs during construction. */
  declare private secretNames: Set<string> | undefined;
  /** Values taken from a stored state, to drop if their field turns out to be a secret. */
  readonly #storedValues = new Map<string, DraftValue>();
  /** The `loading` that `loading-change` last reported. */
  #reportedLoading = false;
  /** Ends the watch for a press on an outside button, which runs while the element is connected. */
  #stopOutsidePresses: (() => void) | undefined;

  /** Whether a commit is in flight: the element is `:state(loading)` then. Read-only; `loading-change`
   * fires when it changes. */
  public get loading(): boolean {
    return this.submitting;
  }

  public override connectedCallback(): void {
    super.connectedCallback();
    this.#stopOutsidePresses = listenPress(this.ownerDocument, this.#onOutsidePress, true);
  }

  public override disconnectedCallback(): void {
    this.#stopOutsidePresses?.();
    super.disconnectedCallback();
  }

  /** A press on a button outside that names this form delays the validation of a blur until it ends, as a
   * press on the form's own buttons does: an error rendered between press and release can move the button. */
  readonly #onOutsidePress = (event: PointerEvent): void => {
    if (this.formId === undefined) return;
    const button = event.composedPath().find((node) => (node as Element).nodeName === 'BUTTON') as
      | HTMLButtonElement
      | undefined;
    if (button && !this.contains(button) && button.form === this.querySelector('form')) {
      this.onPointerDown(event);
    }
  };

  /** Secrets are noted at each write, because two writes in one task render once. */
  protected override checkOption(name: string, value: unknown): void {
    if (name !== 'fields' || value === undefined) {
      return;
    }
    const fields = value as readonly DeclarativeField[];
    assertFieldNames(fields);
    for (const field of fields) {
      if ('autocomplete' in field && isSecretAutocomplete(field.autocomplete)) {
        (this.secretNames ??= new Set()).add(field.name);
      }
    }
  }

  protected override optionsChanged(): void {
    const previous = this.configurationOrNull;
    const {
      body,
      cancelLabel,
      commit,
      commitError,
      fields,
      formId,
      hideActions,
      hideCancel,
      initialValues,
      parse,
      submitLabel,
      submittingLabel,
      testId,
      testIds,
    } = this;
    if (previous !== null && previous.fields !== fields) {
      const names = new Set(fields!.map(({ name }) => name));
      this.dropFieldErrors(
        previous.fields.map(({ name }) => name).filter((name) => !names.has(name))
      );
    }
    this.#writing = true;
    this.configure({
      body,
      cancelLabel,
      commit: commit!,
      commitError,
      fields: fields!,
      formId,
      hideActions,
      hideCancel,
      initialValues: initialValues!,
      parse: parse!,
      submitLabel: submitLabel!,
      submittingLabel,
      testId,
      testIds,
    });
    this.#writing = false;
    // The browser had restored values before there were fields to show them.
    if (previous === null && this.isDirty) this.draftChanged(this.draft);
  }

  // The value is made of the options, so those written in this task count.
  protected override readControl<T>(which: 'current' | 'default', fallback: T): T {
    this.flushOptions();
    return super.readControl(which, fallback);
  }

  protected override writeControl(which: 'current' | 'default', value: unknown): void {
    this.flushOptions();
    this.#writing = true;
    super.writeControl(which, value);
    this.#writing = false;
  }

  /**
   * Focus the form's first enabled control, in document order. This host is a light-DOM custom
   * element with no `tabindex`, so the inherited `focus()` does nothing; a step change or a "focus
   * the form" routine can call it like it calls `focus()` on `sb-input`. A nested `sb-input` or
   * `sb-textarea` is reached through the native control it renders.
   */
  public override focus(options?: FocusOptions): void {
    this.flushOptions();
    const control = this.querySelector<HTMLElement>(
      'input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled])'
    );
    if (control === null) {
      super.focus(options);
      return;
    }
    control.focus(options);
  }

  protected override cancel(): void {
    this.emit('form-cancel');
  }

  protected commitValue(value: unknown, { commit }: FormOptions): Promise<void> | void {
    return commit(value);
  }

  protected override commitFailed(
    error: unknown,
    { commitError }: FormOptions
  ): readonly FormSchemaIssue[] | void {
    return commitError?.(error);
  }

  protected createDraft(configuration: FormOptions): DeclarativeDraft {
    return structuredClone(configuration.initialValues);
  }

  protected fieldLabel(field: string): string {
    return (
      this.currentConfiguration.fields.find((candidate) => candidate.name === field)?.label ?? field
    );
  }

  public override resetDraft(): void {
    this.#clearPartialNumbers();
    super.resetDraft();
  }

  /** The declared number fields holding text that is not a number (`1e`, `-`). Their `value` is `null`, and
   * the draft's is `''`, so neither shows that text is there. */
  #partialNumbers(): NumberInputElement[] {
    // Nothing is rendered, and no configuration readable, before the first configuration.
    if (this.#initialValues === undefined) {
      return [];
    }
    const declared = new Set(
      this.currentConfiguration.fields
        .filter((field) => field.kind === 'number')
        .map(({ name }) => name)
    );
    return [...this.querySelectorAll<HTMLElement>('form [name]')].filter(
      (field): field is NumberInputElement =>
        isNumberInput(field) && field.validity.badInput && declared.has(field.name)
    );
  }

  /** Empty the partial number fields before the draft is replaced: a render would leave one alone
   * whose new value is `''` too. */
  #clearPartialNumbers(): void {
    for (const field of this.#partialNumbers()) {
      field.formResetCallback();
    }
  }

  #numberMessages: Partial<NumberInputMessages> | undefined;

  /** The text of the number fields: they say the same of a text that is no number as a submit does. */
  get #numberText(): Partial<NumberInputMessages> {
    const { enterNumber } = this.text;
    // The same object while the text is the same, so that a render writes nothing.
    if (this.#numberMessages?.notANumber?.('') !== enterNumber) {
      this.#numberMessages = { notANumber: () => enterNumber };
    }
    return this.#numberMessages!;
  }

  /**
   * Re-baseline when the written `initialValues` differ from the last ones (see the class doc). The
   * base keeps the draft and its pristine baseline for every configuration after the first,
   * which is right for a catalog refresh but would leave a
   * form reused for another record resetting to, and comparing against, the first record. Fields
   * still equal to the old baseline take the new value; edited fields are kept.
   */
  protected override configurationChanged(configuration: FormOptions): void {
    const previous = this.#initialValues;
    const next = configuration.initialValues;
    this.#initialValues = structuredClone(next);
    if (previous === undefined) {
      // The first render came before the configuration was recorded as readable.
      this.#syncSelects();
      return;
    }
    const names = new Set([...Object.keys(previous), ...Object.keys(next)]);
    if (![...names].every((name) => sameDraftValue(previous[name], next[name]))) {
      const merged: DeclarativeDraft = structuredClone(next);
      for (const [name, value] of Object.entries(this.draft)) {
        if (!sameDraftValue(value, previous[name])) {
          merged[name] = value;
        }
      }
      this.rebaseDraft(next, merged);
    }
    this.#dropStoredSecrets(next);
  }

  /** A field that is first marked as a secret after a stored state filled it goes back to its initial
   * value. A value the user or the page has changed since is theirs, and stays. */
  #dropStoredSecrets(initialValues: DeclarativeDraft): void {
    let draft: DeclarativeDraft | undefined;
    for (const [name, stored] of this.#storedValues) {
      if (!this.secretNames?.has(name)) {
        continue;
      }
      this.#storedValues.delete(name);
      if (!sameDraftValue(this.draft[name], stored)) {
        continue;
      }
      draft ??= { ...this.draft };
      if (Object.hasOwn(initialValues, name)) {
        draft[name] = structuredClone(initialValues[name]!);
      } else {
        delete draft[name];
      }
    }
    if (draft !== undefined) {
      this.setDraft(draft);
    }
  }

  /** Fields that validate live (blur-then-live). Email inputs opt in automatically (it is the field
   * where "did I mistype my address?" feedback before submit matters most), and any `input` field
   * can opt in/out explicitly via `liveValidate`. Other kinds stay submit-only, and so does every
   * field of a read-only form, which the user cannot correct. */
  protected override liveValidatedFields(): readonly string[] {
    if (this.readOnly) {
      return [];
    }
    return this.currentConfiguration.fields
      .filter((field) => field.kind === 'input' && (field.liveValidate ?? field.type === 'email'))
      .map((field) => field.name);
  }

  /** The `parse` of the draft as the controls show it ({@link #shownDraft}), plus an
   * issue for each number field holding text that is not a number (`parse` sees `''` there, and could
   * accept it as an empty optional field) and for each required select showing no choice. A read-only
   * form leaves out these two checks of its own controls, as HTML does for a read-only control. */
  protected parseDraft(draft: DeclarativeDraft): FormSchemaResult<unknown> {
    const parsed = this.currentConfiguration.parse(this.#shownDraft(draft));
    if (this.readOnly) {
      return parsed;
    }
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

  /** `draft` as its controls show and submit it: `''` for each select whose value none of its options
   * holds, and for `checkboxes` only the values that are among the options. `draft` itself when that
   * changes nothing. */
  #shownDraft(draft: DeclarativeDraft): DeclarativeDraft {
    let shown = draft;
    for (const field of this.currentConfiguration.fields) {
      const value = draft[field.name];
      let next = value;
      if (field.kind === 'select' && value && !holdsOption(field, draft)) {
        next = '';
      } else if (field.kind === 'checkboxes' && Array.isArray(value)) {
        const offered = value.filter((item) =>
          field.options.some((option) => option.value === item)
        );
        if (offered.length < value.length) next = offered;
      }
      if (next !== value) {
        if (shown === draft) shown = { ...draft };
        shown[field.name] = next!;
      }
    }
    return shown;
  }

  protected override serializeFormValue(draft: DeclarativeDraft): string | null {
    return super.serializeFormValue(this.#shownDraft(draft));
  }

  /** The browser writes a submission value to its session files, so a form that has or had a secret field
   * passes one only while another form submits it. */
  protected override formSubmission(): FormSubmission {
    const submission = super.formSubmission();
    return this.secretNames === undefined || (this.name !== '' && this.form !== null)
      ? submission
      : { ...submission, value: null };
  }

  /** The element came into a form, or left one. */
  public formAssociatedCallback(): void {
    this.syncSubmission();
  }

  /** The draft without its secret fields, past ones included: they are submitted, but never handed to the browser as
   * restorable state (the nested `<sb-input>` withholds its own copy for the same reason). It keeps
   * the values that no option of a select or of `checkboxes` holds, which the submission value leaves
   * out. With neither, this is the submission value already serialised; otherwise the draft is
   * serialised once more. */
  protected override restorableState(
    draft: DeclarativeDraft,
    formValue: string | null
  ): string | null {
    const secrets = this.secretNames;
    if (secrets === undefined) {
      return this.#shownDraft(draft) === draft ? formValue : super.serializeFormValue(draft);
    }
    return super.serializeFormValue(
      Object.fromEntries(Object.entries(draft).filter(([name]) => !secrets.has(name)))
    );
  }

  /** A field takes a restored value its kind can hold, also when `initialValues` leaves it out. A
   * name that is or was a secret field's keeps its current value even when the state carries one.
   * A draft member that is not a declared field follows the base rule. */
  protected override restoresMember(
    name: string,
    value: unknown,
    draft: DeclarativeDraft
  ): boolean {
    const field = this.currentConfiguration.fields.find((candidate) => candidate.name === name);
    if (this.secretNames?.has(name)) return false;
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

  protected override restoreDraft(
    draft: DeclarativeDraft,
    state: string | null
  ): DeclarativeDraft | null {
    const restored = this.#mergeState(draft, state);
    if (restored !== null) {
      for (const [name, value] of Object.entries(restored)) {
        if (!sameDraftValue(value, draft[name])) this.#storedValues.set(name, value);
      }
    }
    return restored;
  }

  /** A write of `value` or `defaultValue` reads its text like a stored state, but is the page's. */
  protected override draftWithValue(
    draft: DeclarativeDraft,
    value: unknown
  ): DeclarativeDraft | null {
    return this.#mergeState(draft, value as string);
  }

  #mergeState(draft: DeclarativeDraft, state: string | null): DeclarativeDraft | null {
    const merged = super.restoreDraft(draft, state);
    if (merged !== null) this.#clearPartialNumbers();
    return merged;
  }

  protected override draftChanged(draft: DeclarativeDraft): void {
    if (!this.#writing) this.emit('draft-change', draft);
  }

  /** Whether the nested native controls currently carry the lock marks (see {@link #syncNestedLock}). */
  #nestedLocked = false;

  /** Whether the fields take no input: the form is `readonly`, or a submit is in flight. */
  get #locked(): boolean {
    return this.submitting || this.readOnly;
  }

  /**
   * A `readonly` form, and one with a submit in flight, takes no input. Its controls are not natively
   * disabled, which would leave their values out of the submission, and
   * disabling the focused control would also drop focus to `<body>`, so a keyboard user who pressed Enter
   * in a field or on Submit would be sent back to the top of the page, and still be there when a
   * failed save asks them to fix something. Each control is instead guarded: a text or number control
   * is `readonly`, and a checkbox click and a select change are undone. A checkbox and a select have no
   * `readonly` in HTML, so they say it with `aria-readonly`. While in flight each control also gets
   * `aria-disabled="true"`, like `button({ loading })`, Cancel does nothing, and a second submit is
   * refused by `handleSubmit`.
   * `disabled` (the element's own, or a disabled ancestor `<fieldset>`) still disables natively.
   *
   * The nested `input`/`numberInput`/`textarea` primitives have no option for this, so their native control is marked
   * here, after the render that created it; the primitives bind neither attribute, so their own renders
   * leave the marks alone.
   */
  protected override requestRender(): void {
    super.requestRender();
    if (this.#reportedLoading !== this.submitting) {
      this.#reportedLoading = this.submitting;
      this.emit('loading-change', { loading: this.submitting });
    }
    // Reflected, as HTML reflects it: the browser leaves a form element with the attribute out of
    // constraint validation. Not before the first configuration, when an upgrade may not have read the
    // attribute yet.
    if (this.configurationOrNull !== null && this.hasAttribute('readonly') !== this.readOnly) {
      this.toggleAttribute('readonly', this.readOnly);
    }
    this.#syncSelects();
    this.#syncNestedLock();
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
   * goes. Like the error token the base writes, this edits single tokens on the rendered control: a
   * template binding rewrites the whole attribute when a hint appears or goes, which drops the error
   * token.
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
      const field =
        'describedby' in control
          ? (control as InputElement | NumberInputElement | TextareaElement)
          : null;
      const described =
        field === null ? control.getAttribute('aria-describedby') : field.describedby;
      const tokens = (described ?? '').split(/\s+/u).filter(Boolean);
      const wanted = hinted.has(name);
      if (tokens.includes(hintId) === wanted) {
        continue;
      }
      const next = (wanted ? [...tokens, hintId] : tokens.filter((token) => token !== hintId)).join(
        ' '
      );
      if (field !== null) {
        field.describedby = next || undefined;
      } else if (next === '') {
        control.removeAttribute('aria-describedby');
      } else {
        control.setAttribute('aria-describedby', next);
      }
    }
  }

  #syncNestedLock(): void {
    const locked = this.#locked;
    if (!locked && !this.#nestedLocked) {
      return;
    }
    this.#nestedLocked = locked;
    for (const control of this.querySelectorAll('form [name]')) {
      const native = control.querySelector('input, textarea');
      if (native === null) {
        continue; // a native control itself
      }
      native.toggleAttribute('readonly', locked);
      if (this.submitting) {
        native.setAttribute('aria-disabled', 'true');
      } else {
        native.removeAttribute('aria-disabled');
      }
    }
  }

  /** Undo a checkbox toggle while the form is locked (see {@link requestRender}). */
  readonly #guardLockedClick = (event: Event): void => {
    if (this.#locked) {
      event.preventDefault();
    }
  };

  readonly #cancelUnlessBusy = (): void => {
    if (!this.submitting) {
      this.handleCancel();
    }
  };

  /** A reset button outside the form replaces the draft, which is an edit: a busy form takes none. */
  readonly #resetUnlessBusy = (event: Event): void => {
    if (this.submitting) {
      event.preventDefault();
    } else {
      this.handleReset(event);
    }
  };

  protected template() {
    const disabled = this.isDisabled();
    const busy = this.submitting ? 'true' : undefined;
    return html`
      <form
        autocomplete=${this.secretNames === undefined ? nothing : 'off'}
        class="sb:space-y-4 sb:@container"
        data-testid=${this.currentConfiguration.testId ?? nothing}
        id=${this.currentConfiguration.formId ?? nothing}
        novalidate
        @reset=${this.#resetUnlessBusy}
        @submit=${this.handleSubmit}
      >
        ${this.currentConfiguration.body ?? nothing} ${this.validationSummary()}
        ${keyedRepeat(
          this.currentConfiguration.fields,
          // Its own element per field: a field for a secret stays one as long as it lives.
          (field) => `${field.kind}:${field.name}`,
          (field) => this.fieldTemplate(field, disabled)
        )}
        ${this.currentConfiguration.hideActions ? nothing : this.#actionsTemplate(disabled, busy)}
      </form>
    `;
  }

  #actionsTemplate(disabled: boolean, busy: 'true' | undefined): TemplateResult {
    return html`<div
      class="sb:flex sb:flex-col sb:gap-2 sb:pt-4 sb:@sb-md:flex-row sb:@sb-md:justify-end"
    >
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
            ? (this.currentConfiguration.submittingLabel ?? this.currentConfiguration.submitLabel)
            : this.currentConfiguration.submitLabel
        }
      </button>
    </div>`;
  }

  /** The id of a field's raw control, unique to this instance and a single token for any field
   * name (`encodeURIComponent` leaves no whitespace, and escapes `%`, so distinct names stay
   * distinct). The `control` word precedes the all-digit instance number, where an error-slot id
   * (`sb-declarative-form-<seq>-<name>-error`) ends differently, so no field name can make a
   * control id equal any field's error-slot id. */
  private fieldControlId(field: string): string {
    return `sb-declarative-form-${this.instanceSeq}-${encodeURIComponent(field)}-control`;
  }

  /** The id of a field's hint, distinct from its control's and its error slot's. */
  #fieldHintId(field: string): string {
    return `sb-declarative-form-${this.instanceSeq}-${encodeURIComponent(field)}-hint`;
  }

  private fieldHintTemplate(field: DeclarativeField) {
    if (!field.hint) {
      return nothing;
    }
    return html`<p
      class="sb:text-xs sb:text-text-muted sb:last:my-0"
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
    return `sb-declarative-form-${this.instanceSeq}-${encodeURIComponent(field)}-error`;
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
   * `input`/`number`/`textarea` kinds too: `errorMessage` is not passed into the nested primitive, which would
   * render a second `<p role="alert">` (`input.ts`'s error slot) for the same failure. The nested
   * primitive is given `invalid` only.
   */
  private fieldErrorTemplate(field: DeclarativeField) {
    const message = this.fieldError(field.name);
    if (message === undefined) {
      return nothing;
    }
    return html`<p
      class=${`${formClasses.invalidText} sb:last:my-0`}
      data-testid=${field.testId === undefined ? nothing : `${field.testId}.error`}
      id=${this.fieldErrorId(field.name)}
    >
      ${message}
    </p>`;
  }

  // §5k Rules 2–4: how the three delegated kinds (`input`, `number`, `textarea`) are wired, since the failure
  // modes here are silent and only show up in assistive tech:
  //
  //   Rule 2 (draft ownership). This composer keeps the single authoritative draft, and the primitive is
  //     a controlled renderer: `value` is written on every render, so a reset, a restore and a new record
  //     reach it like any other change of the draft, and an edit comes back through `onInput`.
  //   Rule 3 (one announcer). Neither `errorMessage` nor `hint` is passed, which keeps
  //     `fieldErrorTemplate` the only error text (no second `role="alert"`). The base finds the primitive
  //     by its `name` and gives it the id of the error through its `describedby` option, and
  //     {@link #syncHints} adds the hint's. No render passes that option, which would drop those ids.
  //   Rule 4 (id is internal). The primitives refuse a caller-chosen id by design, so no
  //     `<label for=...>` wrapper is rendered around them here; each renders its own self-contained
  //     `<label>`/control pair from `label`. `name` is on the primitive's tag, and `data-testid` on the
  //     native control inside.
  //
  // The `checkbox`/`checkboxes`/`select` branches render raw markup: there is no
  // `@statebloom/ui` primitive in this catalog with a matching contract for them.
  //
  // The select branch carries `formClasses.userInvalid` (`user-invalid:border-…`)
  // unconditionally: `aria-invalid` below is computed from `invalid` (`isFieldInvalid`, the a11y
  // channel), while the border paint follows the browser's own `:user-invalid` match. That is sound
  // because `applyValidityFromIssues` (`form-associated-element.ts`) mirrors the same
  // `validationIssuesByField` entry onto each control's native `setCustomValidity`: the two channels
  // (`invalid` here, native constraint validity there) are driven by one map, so they cannot
  // disagree, and `:user-invalid` is not a second, independently computed source of truth. The
  // delegated kinds do not use this: the primitives own their invalid border treatment, driven by the
  // `invalid` flag they are handed, which is read from that same map. `formClasses.invalid` is still
  // used by custom form elements.
  //
  // `required` on the raw controls is `aria-required`, not the native attribute: an empty native
  // `required` control matches `:user-invalid` as soon as it loses focus, which would paint it invalid
  // while `aria-invalid` says otherwise. `aria-required` is not allowed on a `group`, and on each
  // checkbox it would claim that every option is required, so a `checkboxes` group says it in its name.
  private fieldTemplate(field: DeclarativeField, disabled: boolean) {
    // Locked: marked and guarded, never natively disabled (see `requestRender`).
    const busy = this.submitting ? 'true' : undefined;
    const readOnly = this.readOnly ? 'true' : undefined;
    const invalid = this.isFieldInvalid(field.name);
    const value = this.draft[field.name];
    const required = field.required === true ? 'true' : undefined;
    if (field.kind === 'checkbox') {
      return html`
        <label
          class="sb:flex sb:items-center sb:gap-2 sb:any-pointer-coarse:py-[calc((var(--sb-target-min,44px)-1lh)/2)] ${formClasses.label}"
        >
          <input
            class="sb:m-0"
            aria-disabled=${ifDefined(busy)}
            aria-readonly=${ifDefined(readOnly)}
            aria-required=${ifDefined(required)}
            .checked=${value === true}
            data-testid=${field.testId ?? nothing}
            ?disabled=${disabled}
            name=${field.name}
            type="checkbox"
            @click=${this.#guardLockedClick}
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
        <fieldset class="sb:mx-0 sb:space-y-2 sb:border-0 sb:p-0" ?disabled=${disabled}>
          <legend class=${`${formClasses.label} sb:p-0`}>
            ${field.label}${groupRequiredMarker(
              field.required,
              field.requiredLabel ?? this.text.required
            )}
          </legend>
          <div
            class="sb:grid sb:grid-cols-2 sb:gap-2 sb:rounded-[var(--sb-radius-sm)] sb:border sb:border-[color:var(--sb-border)] sb:bg-[color:var(--sb-surface-muted)] sb:p-3"
          >
            ${field.options.map(
              (option) => html`
                <label
                  class="sb:flex sb:items-center sb:gap-2 sb:text-sm sb:font-mono sb:any-pointer-coarse:py-[calc((var(--sb-target-min,44px)-1lh)/2)]"
                >
                  <input
                    class="sb:m-0"
                    aria-disabled=${ifDefined(busy)}
                    aria-readonly=${ifDefined(readOnly)}
                    .checked=${selected.includes(option.value)}
                    data-testid=${field.testId ?? nothing}
                    name=${field.name}
                    type="checkbox"
                    value=${option.value}
                    @click=${this.#guardLockedClick}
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

    if (field.kind === 'input' || field.kind === 'number' || field.kind === 'textarea') {
      const shared = {
        autocomplete: field.autocomplete,
        disabled,
        invalid,
        label: field.label,
        name: field.name,
        placeholder: field.placeholder,
        required: field.required,
        testId: field.testId,
      };
      if (field.kind === 'number') {
        return html`<div class="sb:space-y-2">
          ${numberInput({
            ...shared,
            formatOptions: field.formatOptions,
            messages: this.#numberText,
            min: field.min,
            onInput: (next) =>
              this.updateDraft({ [field.name]: next === null ? '' : String(next) }),
            step: field.step,
            value: typeof value === 'string' ? readPlainNumber(value) : null,
          })}${this.fieldHintTemplate(field)}${this.fieldErrorTemplate(field)}
        </div>`;
      }
      const text = {
        ...shared,
        onInput: (next: string) => this.updateDraft({ [field.name]: next }),
        value: typeof value === 'string' ? value : '',
      };
      return html`<div class="sb:space-y-2">
        ${
          field.kind === 'input'
            ? input({
                ...text,
                inputMode: field.inputmode,
                maxLength: field.maxLength,
                type: field.type,
              })
            : // The browser default is 2 rows.
              textarea({ ...text, rows: field.rows ?? 3 })
        }${this.fieldHintTemplate(field)}${this.fieldErrorTemplate(field)}
      </div>`;
    }

    const id = this.fieldControlId(field.name);
    const label = fieldLabel({
      class: formClasses.label,
      for: id,
      label: field.label,
      required: field.required,
    });
    return html`
      <div class="sb:space-y-2">
        ${label}
        <select
          aria-disabled=${ifDefined(busy)}
          aria-invalid=${invalid ? 'true' : 'false'}
          aria-readonly=${ifDefined(readOnly)}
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
            if (this.#locked) {
              // A select has no `readonly`: put back the value the form holds.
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
}

/**
 * `<sb-declarative-form>` for a lit template:
 *
 * ```ts
 * declarativeForm({
 *   fields, initialValues, parse,
 *   commit: (task) => save(task),
 *   onFormCancel: () => close(),
 *   submitLabel: 'Save',
 * });
 * ```
 */
export const declarativeForm = /* @__PURE__ */ elementFactory(
  DeclarativeFormElement,
  'declarative-form'
);

/** StateBloom's default tag for the declarative form (the `sb-*` prefix, ADR-0006 §2). Pass an
 * explicit tag to {@link defineDeclarativeForm} to register under another. */
export const DECLARATIVE_FORM_DEFAULT_TAG = 'sb-declarative-form';

/**
 * Register {@link DeclarativeFormElement} under `tag` (default {@link DECLARATIVE_FORM_DEFAULT_TAG}).
 * The `<sb-input>`, `<sb-number-input>` and `<sb-textarea>` it renders register themselves when it first renders one, or keep
 * the tag they have.
 *
 * Registration is caller-invoked rather than a module-load side effect, so the module stays
 * tree-shakeable; mirrors `defineInput()`. Guarded and idempotent via
 * `defineElement`, so calling it more than once no-ops after the first.
 */
export function defineDeclarativeForm(
  tag: `${string}-${string}` = resolveTag('declarative-form')
): void {
  defineElement(tag, DeclarativeFormElement);
}

// The default-prefix tag (see `../avatar.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-declarative-form': DeclarativeFormElement;
  }
}
