// A host that writes a form member before the form element's class is registered (a lazy chunk, a late
// `defineElement` call) creates an own data property on the not-yet-upgraded element, which would shadow
// the accessor. The options of a subclass are covered in `declared-options.test.ts`.
import { afterEach, describe, expect, it } from 'vitest';
import { html, type TemplateResult } from 'lit-html';
import { defineElement } from '../define-element.js';
import { FormAssociatedElement, type FormSchemaResult } from './form-associated-element.js';

interface NameConfiguration {
  readonly name: string;
}
interface NameDraft {
  name: string;
}

class NameForm extends FormAssociatedElement<NameConfiguration, NameDraft, NameDraft> {
  public constructor() {
    super();
    this.configure({ name: 'Ada' });
  }
  protected commitValue(): void {}
  protected createDraft(configuration: NameConfiguration): NameDraft {
    return { name: configuration.name };
  }
  protected fieldLabel(field: string): string {
    return field;
  }
  protected parseDraft(draft: NameDraft): FormSchemaResult<NameDraft> {
    return { data: draft, success: true };
  }
  protected template(): TemplateResult {
    return html`<input name="name" ?disabled=${this.isDisabled()} .value=${this.draft.name} />`;
  }
}

let tagSeq = 0;

afterEach(() => {
  document.body.replaceChildren();
});

describe('FormAssociatedElement — inputs assigned before upgrade', () => {
  it('honours a readOnly = true assigned before the element upgrades', () => {
    const tag = `zz-late-form-${tagSeq++}` as const;
    const el = document.createElement(tag) as HTMLElement & { readOnly?: boolean };
    document.body.append(el);
    el.readOnly = true;

    defineElement(tag, class extends NameForm {});

    expect(el.readOnly).toBe(true); //
    expect(el.matches(':state(readonly)')).toBe(true); //
    expect(Object.prototype.hasOwnProperty.call(el, 'readOnly')).toBe(false);
  });

  it.each([
    { fieldset: false, value: true },
    { fieldset: false, value: false },
    { fieldset: true, value: true },
    { fieldset: true, value: false },
  ])(
    'applies `disabled = $value` assigned before the element upgrades, in a disabled fieldset: $fieldset',
    ({ fieldset, value }) => {
      const tag = `zz-late-form-${tagSeq++}` as const;
      const el = document.createElement(tag) as HTMLElement & {
        disabled?: boolean;
      };
      el.toggleAttribute('disabled', !value); // the assignment wins over the markup
      const parent = document.createElement('fieldset');
      parent.disabled = fieldset;
      parent.append(el);
      document.body.append(parent);
      el.disabled = value;

      defineElement(tag, class extends NameForm {});

      expect(Object.prototype.hasOwnProperty.call(el, 'disabled')).toBe(false);
      expect(el.disabled).toBe(value);
      expect(el.hasAttribute('disabled')).toBe(value);
      expect(el.querySelector('input')?.disabled).toBe(value || fieldset);
    }
  );

  it('applies the values to an element upgraded while disconnected, by the next microtask', async () => {
    const tag = `zz-late-form-${tagSeq++}` as const;
    const el = document.createElement(tag) as HTMLElement & { readOnly?: boolean };
    el.readOnly = true;
    defineElement(tag, class extends NameForm {}); // does not touch a detached element...
    customElements.upgrade(el); // ...until it is upgraded explicitly: no connectedCallback follows
    await Promise.resolve();
    expect(Object.hasOwn(el, 'readOnly')).toBe(false);
    expect(el.matches(':state(readonly)')).toBe(true);
  });
});
