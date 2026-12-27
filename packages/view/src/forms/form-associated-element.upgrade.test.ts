// A host that assigns `.configuration`/`.readOnly` before the form element's class is registered (a
// lazy chunk, a late `defineElement` call) creates an own data property on the not-yet-upgraded
// element. jsdom implements the real upgrade algorithm (the same object is upgraded in place), so it
// reproduces the shadowing without a simulation.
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
  protected commitValue(): void {}
  // A different name is a different record, so a later write rebuilds the draft (and the input).
  protected override configurationIdentity(configuration: NameConfiguration): unknown {
    return configuration.name;
  }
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

type PreUpgradeForm = HTMLElement & { configuration?: NameConfiguration; readOnly?: boolean };

let tagSeq = 0;

afterEach(() => {
  document.body.replaceChildren();
});

describe('FormAssociatedElement — inputs assigned before upgrade', () => {
  it('applies a configuration assigned before the element upgrades', () => {
    const tag = `zz-late-form-${tagSeq++}` as const;
    const el = document.createElement(tag) as PreUpgradeForm;
    document.body.append(el);
    el.configuration = { name: 'Ada' }; // the host renders the form while its chunk still loads

    class LateForm extends NameForm {}
    defineElement(tag, LateForm); // the chunk arrives: the same element is upgraded in place

    expect(Object.getPrototypeOf(el)).toBe(LateForm.prototype); // sanity: really upgraded
    expect(el.querySelector('input')?.value).toBe('Ada'); //
    el.configuration = { name: 'Grace' };
    expect(Object.prototype.hasOwnProperty.call(el, 'configuration')).toBe(false); //
    expect(el.querySelector('input')?.value).toBe('Grace');
  });

  it('honours a readOnly = true assigned before the element upgrades', () => {
    const tag = `zz-late-form-${tagSeq++}` as const;
    const el = document.createElement(tag) as PreUpgradeForm;
    document.body.append(el);
    el.readOnly = true;
    el.configuration = { name: 'Ada' };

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
        configuration?: NameConfiguration;
        disabled?: boolean;
      };
      el.toggleAttribute('disabled', !value); // the assignment wins over the markup
      const parent = document.createElement('fieldset');
      parent.disabled = fieldset;
      parent.append(el);
      document.body.append(parent);
      el.disabled = value;
      el.configuration = { name: 'Ada' };

      defineElement(tag, class extends NameForm {});

      expect(Object.prototype.hasOwnProperty.call(el, 'disabled')).toBe(false);
      expect(el.disabled).toBe(value);
      expect(el.hasAttribute('disabled')).toBe(value);
      expect(el.querySelector('input')?.disabled).toBe(value || fieldset);
    }
  );

  it('applies the values to an element upgraded while disconnected, by the next microtask', async () => {
    const tag = `zz-late-form-${tagSeq++}` as const;
    const el = document.createElement(tag) as PreUpgradeForm; // never connected
    el.configuration = { name: 'Ada' };
    class LateForm extends NameForm {}
    defineElement(tag, LateForm); // does not touch a detached element...
    customElements.upgrade(el); // ...until it is upgraded explicitly: no connectedCallback follows
    expect(Object.getPrototypeOf(el)).toBe(LateForm.prototype);

    await Promise.resolve();
    expect(el.querySelector('input')?.value).toBe('Ada');
    expect(Object.prototype.hasOwnProperty.call(el, 'configuration')).toBe(false);
  });
});
