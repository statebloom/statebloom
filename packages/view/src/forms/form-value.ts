// `formValue()`: what makes a `defineView` element a form control (ADR-0041 §3 and §5).
//
// `defineView` takes the result as its `formAssociated` option and calls `extend()` on the class it
// generated. So everything here, `formControl()` included, is loaded by a page that imports
// `formValue`, and by no other: `defineView` knows the option only as a type.
//
// The class `extend()` returns holds the value in two signals: what the user or the page wrote, and the
// default that shows until then. A write updates them, the form value and the validity in one batch,
// and effects (the render among them) run after it. So a reader never sees one without the others, also
// inside a `batch()` or a template's event handler, where effects wait.
//
// Reasoning: packages/view/DESIGN.md, `forms/form-value.ts`.
import {
  builtinParseAttr,
  coerceDeclaredAttr,
  rejectViewAttr,
  type AttributeConversion,
} from '../define-view-attributes.js';
import { isSkippedAttributeReplay, skipUpgradeAttributeReplay } from '../define-view-inputs.js';
import type { ViewPropValue } from '../define-view-types.js';
import type { AriaDefaults } from '../aria-defaults.js';
import { nameCheck } from '../name-check-gate.js';
import { OutsideLabelWatch, takeLabelClick, type OutsideLabel } from '../outside-label.js';
import type { ReactiveController } from '../reactive-controller.js';
import {
  batch,
  computed,
  effect,
  readonly,
  signal,
  untrack,
  type Dispose,
  type ReadonlySignal,
  type Signal,
} from '../signals.js';
import { formControl, type ConstraintViolation, type FormSubmission } from './form-control.js';
import { formMessageSource } from './form-text.js';
import type {
  FieldViolation,
  FormAssociation,
  FormField,
  FormValueOptions,
  ValueConversion,
} from './form-value-types.js';
import { reportChange, reportInput, type InputSource } from './value-events.js';

/** The members of the generated class this module reads or extends (`define-view-element.ts`). */
interface ViewBase extends HTMLElement {
  addController(controller: ReactiveController): void;
  readonly ariaDefaults: AriaDefaults;
  attributeChangedCallback(name: string, old: string | null, value: string | null): void;
  readonly capturedContent: readonly Node[] | undefined;
  deriveState(): unknown;
  readonly inputAccessors: Readonly<Record<string, unknown>>;
  readonly propSignals: Record<string, Signal<unknown>>;
}
interface ViewBaseClass {
  new (): ViewBase;
  readonly observedAttributes: readonly string[];
}
/** The part of a definition this module reads. The options are read where they are used, because a hot
 * update replaces them. */
interface FormViewDefinition<T> {
  readonly activeOptions: { readonly formAssociated: FormAssociation<T> };
  readonly viewName: string;
}

/** A value in a box, so that `undefined` can say there is none. */
interface Held<T> {
  readonly value: T;
}

const CONTROL = 'input, select, textarea, button, [tabindex]';
/** The groups that carry the name of a field with several controls. */
const NAMED_GROUPS = 'fieldset, [role="group"], [role="listbox"], [role="radiogroup"]';
/** The controls a click on their label also activates. */
const ACTIVATED = 'input[type="checkbox"], [role="checkbox"], [role="switch"]';

const isBlank = (value: unknown): boolean =>
  value === '' || value === null || (Array.isArray(value) && value.length === 0);
const stop = (event: Event): void => event.stopPropagation();

/**
 * Make a `defineView` element a form control with a value: it submits with its form, resets with it, is
 * restored by the browser, and has the members of a native control (`value`, `defaultValue`, `name`,
 * `disabled`, `required`, `validity` and the rest). `state()` works with the value through `host.field`.
 *
 * ```ts
 * defineView({
 *   tag: 'my-code',
 *   props: { label: '' },
 *   formAssociated: formValue({ default: '' }),
 *   state: (_inputs, host) => host.field,
 *   template: (field, { label }) => html`<input
 *     aria-label=${label() || field.label()?.text || nothing}
 *     .value=${live(field.value())}
 *     ?disabled=${field.disabled()}
 *     @input=${(event: InputEvent) =>
 *       field.input((event.target as HTMLInputElement).value, event)}
 *     @change=${() => field.change()}
 *   />`,
 * });
 * ```
 */
export function formValue<T>(
  options: FormValueOptions<T> & ValueConversion<T>
): FormAssociation<T extends boolean ? boolean : T>;
export function formValue<T>(options: FormValueOptions<T>): FormAssociation<T> {
  return {
    extend: (View, definition) =>
      formView(View as unknown as ViewBaseClass, definition as FormViewDefinition<T>),
    options,
  };
}

function formView<T>(
  View: ViewBaseClass,
  definition: FormViewDefinition<T>
): CustomElementConstructor {
  const options = (): FormValueOptions<T> => definition.activeOptions.formAssociated.options;
  /** `undefined` for an empty number, which shows the default. */
  const parse = (text: string): T | undefined => {
    const own = options();
    return own.parse === undefined
      ? (builtinParseAttr(text, own.default as ViewPropValue) as T | undefined)
      : own.parse(text);
  };
  const stringify = (value: T): string => options().stringify?.(value) ?? String(value);

  return class FormView extends formControl(View) {
    static override get observedAttributes(): readonly string[] {
      return [...View.observedAttributes, 'disabled', 'name', 'required', 'value'];
    }

    /** What the user or the page wrote, or `undefined` while the default shows. */
    readonly #written = signal<Held<T> | undefined>(undefined);
    /** The default the `value` attribute or `defaultValue` set. */
    readonly #initial = signal<Held<T> | undefined>(undefined);
    readonly #defaultValue = computed(() => {
      const initial = this.#initial();
      return initial === undefined ? options().default : initial.value;
    });
    readonly #value = computed(() => {
      const written = this.#written();
      return written === undefined ? this.#defaultValue() : written.value;
    });
    readonly #disabled = signal(false);
    readonly #required = signal(false);
    readonly #label = signal<OutsideLabel | undefined>(undefined);
    readonly #validate = signal<(() => FieldViolation | null) | undefined>(undefined);
    readonly #violation = computed<FieldViolation | null>(() => {
      const value = this.#value();
      if (this.#disabled()) return null;
      if (this.#required() && (options().isEmpty?.(value) ?? isBlank(value)))
        return this.#missing();
      return this.#validate()?.() ?? null;
    });
    /** The violation the form was told last. */
    #told: FieldViolation | null = null;
    /** The value before the user's first change since the last commit. */
    #before: Held<T> | undefined;
    #labels: OutsideLabelWatch | undefined;
    #listeners: Record<'reset' | 'restore', Array<() => void>> = { reset: [], restore: [] };
    #stopWatching: Dispose | undefined;
    readonly #field: FormField<T>;

    constructor() {
      super();
      this.#field = this.#createField();
      // A constraint can depend on any input, so a write to one updates the validity in the same call.
      for (const [name, input] of Object.entries(this.propSignals)) {
        this.propSignals[name] = {
          peek: () => input.peek(),
          set: (value) =>
            batch(() => {
              input.set(value);
              this.#updateValidity();
            }),
        } as Signal<unknown>;
      }
      for (const type of ['input', 'change']) {
        this.addEventListener(type, FormView.#stopInner, true);
      }
      this.addEventListener('click', FormView.#forwardLabelClick, true);
      // Written before the tag was defined, so newer than the attribute.
      if (Object.hasOwn(this, 'defaultValue') && this.hasAttribute('value')) {
        skipUpgradeAttributeReplay(this, 'value');
      }
      this.upgradeFormProperties();
      this.addController({
        hostConnected: () => this.#connected(),
        hostDisconnected: () => this.#disconnected(),
        hostUpdated: () => untrack(() => this.#updated()),
      });
      this.syncForm();
    }

    get field(): FormField<T> {
      return this.#field;
    }

    get value(): T {
      return this.#value.peek();
    }

    set value(value: T) {
      this.#write(value);
    }

    get defaultValue(): T {
      return this.#defaultValue.peek();
    }

    set defaultValue(value: T) {
      this.#hold(this.#initial, value);
    }

    override attributeChangedCallback(
      name: string,
      old: string | null,
      value: string | null
    ): void {
      super.attributeChangedCallback(name, old, value);
      switch (name) {
        case 'disabled':
          this.formDisabledChanged();
          return;
        case 'name':
          this.syncForm();
          return;
        case 'required':
          batch(() => {
            this.#required.set(value !== null);
            this.#updateValidity();
          });
          return;
        case 'value':
          if (isSkippedAttributeReplay(this, name)) return;
          this.#hold(this.#initial, value === null ? undefined : this.#parseAttribute(value));
      }
    }

    // A new `state()`: the first, or the one of a hot update, whose predecessor's functions go.
    override deriveState(): unknown {
      this.#validate.set(undefined);
      this.#listeners = { reset: [], restore: [] };
      this.#readLabel();
      return super.deriveState();
    }

    override focus(focusOptions?: FocusOptions): void {
      const control = this.#control();
      if (control === null) super.focus(focusOptions);
      else control.focus(focusOptions);
    }

    override blur(): void {
      const focused = this.#root.querySelector<HTMLElement>(':focus');
      if (focused === null) super.blur();
      else focused.blur();
    }

    // ── What the form asks ─────────────────────────────────────────────────────

    protected override get internals(): ElementInternals | null {
      return this.ariaDefaults.internals;
    }

    protected override get formAnchor(): HTMLElement | null {
      return this.#control();
    }

    protected override formSubmission(): FormSubmission {
      const { value } = this;
      const state = stringify(value);
      const own = options();
      return { state, value: own.submit === undefined ? state : own.submit(value, this.name) };
    }

    protected override formViolation(): ConstraintViolation | null {
      const violation = (this.#told = this.#violation.peek());
      if (violation === null) return null;
      const { anchor, flags, message } = violation;
      return {
        anchor: (anchor === undefined ? null : this.#control(anchor)) ?? undefined,
        flags,
        message,
      };
    }

    protected override formDisabledChanged(): void {
      batch(() => {
        this.#disabled.set(this.isDisabled());
        this.syncForm();
      });
    }

    protected override resetFormValue(): void {
      this.#before = undefined;
      this.#write(undefined);
      for (const listener of this.#listeners.reset) listener();
    }

    protected override restoreFormState(state: string | null): void {
      if (state === null) return;
      let value: T | undefined;
      try {
        value = parse(state);
      } catch {
        return; // stored by an older version of the page
      }
      this.#before = undefined;
      this.#write(value);
      for (const listener of this.#listeners.restore) listener();
    }

    // ── The value ──────────────────────────────────────────────────────────────

    #createField(): FormField<T> {
      return {
        change: () => this.#commit(),
        choose: (value) => {
          this.#edit(value);
          this.#commit();
        },
        defaultValue: this.#defaultValue,
        disabled: readonly(this.#disabled),
        input: (value, original) => this.#edit(value, original),
        label: readonly(this.#label),
        onReset: (listener) => void this.#listeners.reset.push(listener),
        onRestore: (listener) => void this.#listeners.restore.push(listener),
        required: readonly(this.#required),
        set: (value) => this.#write(value),
        validate: (violation) =>
          batch(() => {
            this.#validate.set(violation);
            this.#updateValidity();
          }),
        value: this.#value,
      };
    }

    /** `undefined` shows the default again: how a framework clears a property. */
    #write(value: T | undefined): void {
      this.#hold(this.#written, value);
    }

    #hold(target: Signal<Held<T> | undefined>, value: T | undefined): void {
      const held = target.peek();
      if (Object.is(held?.value, value)) return;
      batch(() => {
        target.set(value === undefined ? undefined : { value });
        this.syncForm();
      });
    }

    #parseAttribute(text: string): T {
      const { viewName } = definition;
      return coerceDeclaredAttr(
        text,
        options() as unknown as AttributeConversion<ViewPropValue>,
        (raw, reason) =>
          rejectViewAttr({ attribute: 'value', key: 'defaultValue', viewName }, raw, reason)
      ) as T;
    }

    #edit(value: T, original?: Event | InputSource): void {
      const from = this.value;
      if (this.#disabled.peek() || Object.is(from, value)) return;
      this.#before ??= { value: from };
      this.#write(value);
      reportInput(this, original as InputSource | undefined);
    }

    #commit(): void {
      const before = this.#before;
      this.#before = undefined;
      if (before !== undefined && !Object.is(before.value, this.value)) reportChange(this);
    }

    // ── Validity and name ──────────────────────────────────────────────────────

    #updateValidity(): void {
      if (this.#violation.peek() !== this.#told) this.syncValidity();
    }

    #missing(): FieldViolation | null {
      // Read for the message, which names the field.
      this.#label();
      const label = (this.inputAccessors['label'] as ReadonlySignal<unknown> | undefined)?.();
      const missing = this.missingValue(
        typeof label === 'string' ? label : '',
        formMessageSource.read()
      );
      return missing === null ? null : { flags: missing.flags, message: missing.message };
    }

    /** What the template renders into. */
    get #root(): HTMLElement | ShadowRoot {
      return this.shadowRoot ?? this;
    }

    #control(selector = options().control ?? CONTROL): HTMLElement | null {
      return this.#root.querySelector<HTMLElement>(selector);
    }

    #readLabel(): void {
      this.#labels ??= new OutsideLabelWatch(this, () => this.#readLabel());
      let label = this.#labels.read(this.labels);
      // An id outside means nothing to a control in the shadow root.
      if (label && this.shadowRoot) label = { ids: undefined, text: label.text };
      const known = this.#label.peek();
      if (label?.text !== known?.text || label?.ids !== known?.ids) this.#label.set(label);
    }

    #connected(): void {
      this.#readLabel();
      this.#stopWatching = effect(() => {
        this.#violation();
        untrack(() => this.#updateValidity());
      });
    }

    #disconnected(): void {
      this.#stopWatching?.();
      this.#labels?.disconnect();
      this.#labels = undefined;
    }

    #updated(): void {
      // The render may have replaced the element the browser points at.
      if (!this.validity.valid) this.syncValidity();
      nameCheck?.(this, {
        nameArrives: true,
        root: this.#root,
        targets: `${options().control ?? CONTROL}, ${NAMED_GROUPS}`,
      });
    }

    // ── Events of what the template rendered ───────────────────────────────────

    /**
     * The `input` and `change` of a control the template rendered end below the element, after the
     * template's own listeners; the field reports its own. The listener that ends one is added on its
     * way down, because a listener the page put on the element before the upgrade would run ahead of any
     * the constructor adds there. A control among the children the author wrote reports for itself.
     */
    static #stopInner(this: HTMLElement, event: Event): void {
      const host = this as FormView;
      const target = event.target as Node;
      const path = event.composedPath();
      // What comes out of the shadow root has the element as its target; a child in a slot keeps its own.
      const rendered = host.shadowRoot
        ? target === host
        : !host.capturedContent?.some((node) => node.contains(target));
      if (path[0] === host || !rendered) return;
      path[path.indexOf(host) - 1]?.addEventListener(event.type, stop, { once: true });
    }

    /** A click on a `<label>` focuses the control, and activates one that a click toggles. */
    static #forwardLabelClick(this: HTMLElement, event: MouseEvent): void {
      if (!takeLabelClick(this, event)) return;
      const control = (this as FormView).#control();
      control?.focus();
      if (control?.matches(ACTIVATED) === true) control.click();
    }
  };
}
