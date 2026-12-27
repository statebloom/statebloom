// Two elements that use every part of a declaration, for the tests of the mechanism itself. The
// published elements have their own tests.
import { html, nothing } from 'lit-html';
import { ifDefined } from 'lit-html/directives/if-defined.js';
import { eventType } from './define-view.js';
import { declaredElement, type ControlAdditions } from './declared-element.js';
import { declareElement, type ElementContent } from './element-declaration.js';
import { elementFactory } from './element-factory.js';
import type { MessageSource } from './messages.js';

export interface FieldMessages {
  readonly missing: string;
  readonly unused: string;
}

let locale: FieldMessages = { missing: 'Fill this in.', unused: '' };
const listeners = new Set<() => void>();
const messages: MessageSource<FieldMessages> = {
  read: (override) => ({ ...locale, ...override }),
  subscribe: (listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
export function setLocale(next: Partial<FieldMessages>): void {
  locale = { ...locale, ...next };
  for (const listener of listeners) listener();
}

export const fieldDeclaration = declareElement({
  display: 'contents',
  props: {
    /** The visible name. */
    label: { type: 'string' },
    hint: { type: 'string', rich: true },
    size: { type: ['sm', 'md'], default: 'md' },
    align: { type: ['start', 'end'] },
    rows: 3,
    maxLength: { type: 'number', attribute: 'maxlength' },
    inputMode: { type: 'string', attribute: 'inputmode', platform: true },
    name: { type: 'string', reflect: true },
    disabled: { default: false, reflect: true },
    invalid: false,
    value: { default: '', defaultProperty: 'defaultValue' },
  },
  properties: {
    items: [] as readonly string[],
  },
  events: { input: 'native', change: 'native', 'item-pick': eventType<{ item: string }>() },
  formValue: 'value',
  messages,
  rootClass: true,
  tagAttributes: ['form'],
  control: {
    authored: 'input',
    rendered: 'input',
    native: ['name', 'disabled', 'value'],
    markup: '<label>… <input /></label>',
  },
});

/** A text field: an authored `<input>`, or one it renders. */
export class FieldElement extends declaredElement(fieldDeclaration) {
  static readonly formAssociated = true;
  readonly changes: string[] = [];
  renders = 0;

  pick(item: string): void {
    this.emit('item-pick', { item });
  }

  type(value: string): void {
    this.value = value;
    this.emit('input');
  }

  formResetCallback(): void {
    this.resetValues();
  }

  protected override optionChanged(name: string): void {
    this.changes.push(name);
  }

  protected override updated(): void {
    this.renders += 1;
    this.internals.setFormValue(this.control === null ? this.value : null);
  }

  protected override decorate(): ControlAdditions {
    return {
      attributes: {
        'aria-busy': undefined,
        'aria-invalid': this.invalid ? 'true' : undefined,
        role: 'searchbox',
      },
      class: `field field-${this.size}`,
      content: this.hint === undefined ? undefined : html`<p id="hint">${this.hint}</p>`,
      describedBy: [this.hint === undefined ? undefined : 'hint'],
      labelClass: 'field-label',
    };
  }

  protected override template(): unknown {
    const outside = this.label === undefined ? this.outsideLabel() : undefined;
    // Typed here because lit-analyzer cannot read the type derived from the declaration.
    const maxLength: number | undefined = this.maxLength;
    return html`${this.label === undefined ? nothing : html`<b>${this.label}</b>`}<input
        aria-label=${this.label ?? (outside?.ids === undefined ? outside?.text : undefined) ?? nothing}
        aria-labelledby=${outside?.ids ?? nothing}
        class=${`field field-${this.size} ${this.rootClass ?? ''}`}
        data-testid=${this.testId ?? nothing}
        form=${ifDefined(this.getAttribute('form') ?? undefined)}
        maxlength=${ifDefined(maxLength)}
        placeholder=${this.text.missing}
        ?disabled=${this.disabled}
        .value=${this.value}
        @input=${this.#edit}
      />
      <i>${this.hint}</i>`;
  }

  readonly #edit = (event: Event): void => {
    event.stopPropagation();
    this.type((event.target as HTMLInputElement).value);
  };
}

export const field = elementFactory(FieldElement, 'zz-field');

export const rangeDeclaration = declareElement({
  props: {
    max: 100,
    mode: { type: ['single', 'range'], default: 'single' },
    value: {
      default: 0,
      defaultProperty: 'defaultValue',
      pairAttributes: ['value-lower', 'value-upper'],
    },
  },
  properties: { heading: undefined as ElementContent | undefined },
  required: ['heading'],
});

/** A meter: a value held to a maximum, one number or a pair, with a required rich heading. */
export class RangeElement extends declaredElement(rangeDeclaration) {
  protected override constrainOption(name: string, value: unknown): unknown {
    if (name !== 'value') return value;
    if (Array.isArray(value) !== (this.mode === 'range')) return undefined;
    return Array.isArray(value)
      ? value.map((end: number) => Math.min(end, this.max))
      : Math.min(value as number, this.max);
  }

  protected override template(): unknown {
    return html`<h2>${this.heading}</h2>
      <output>${[this.value].flat().join('-')}</output>`;
  }
}
