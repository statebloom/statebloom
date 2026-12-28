// `declaredOptions()`: declared options on an element with a base class of its own.
import { html, type TemplateResult } from 'lit-html';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eventType } from './define-view.js';
import { defineElement } from './define-element.js';
import { declareElement, declaredOptions } from './element.js';
import { FormAssociatedElement, type FormSchemaResult } from './forms/index.js';

interface Person {
  readonly name: string;
}

const personDeclaration = declareElement({
  props: {
    heading: { type: 'string' },
    size: { type: ['sm', 'md'], default: 'md' },
    disabled: { default: false, reflect: true },
    readOnly: { default: false, attribute: 'readonly' },
  },
  properties: { person: undefined as Person | undefined },
  events: { 'person-save': eventType<Person>() },
  required: ['person'],
});

class PersonForm extends declaredOptions(
  personDeclaration,
  FormAssociatedElement<Person, { name: string }, Person>
) {
  /** Each time the options took effect. */
  readonly seen: string[] = [];

  protected override optionsChanged(): void {
    const { heading, person, size } = this;
    this.seen.push(`${heading ?? '-'} ${size} ${person!.name}`);
    this.configure(person!);
  }
  protected override checkOption(name: string, value: unknown): void {
    if (name === 'person' && (value as Person | undefined)?.name === '') throw new Error('No name');
  }
  protected commitValue(): void {}
  protected createDraft({ name }: Person): { name: string } {
    return { name };
  }
  protected fieldLabel(field: string): string {
    return field;
  }
  protected parseDraft(draft: { name: string }): FormSchemaResult<Person> {
    return { data: draft, success: true };
  }
  protected template(): TemplateResult {
    return html`<input name="name" ?readonly=${this.readOnly} .value=${this.draft.name} />
      <button type="button" @click=${() => this.emit('person-save', this.draft)}>Save</button>`;
  }
}

const ADA: Person = { name: 'Ada' };
let warnings: string[];
let tagSeq = 0;

defineElement('person-form', PersonForm);
beforeEach(() => {
  warnings = [];
  vi.spyOn(console, 'warn').mockImplementation((message: string) => void warnings.push(message));
});
afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function mount(attributes = '', options: Partial<PersonForm> = { person: ADA }): PersonForm {
  const holder = document.createElement('div');
  holder.innerHTML = `<person-form ${attributes}></person-form>`;
  const el = Object.assign(holder.firstElementChild as PersonForm, options);
  document.body.append(holder);
  return el;
}

describe('declaredOptions()', () => {
  it('applies attributes and properties on connect, before the next line', () => {
    const el = mount('heading="Owner" size="sm" readonly disabled');
    expect(el.seen).toEqual(['Owner sm Ada']);
    expect(el.querySelector('input')!.value).toBe('Ada');
    // Members of the base class: one reads its attribute itself, the other has none of its own.
    expect([el.disabled, el.readOnly]).toEqual([true, true]);
    expect(el.querySelector('input')!.readOnly).toBe(true);
    el.removeAttribute('readonly');
    expect(el.readOnly).toBe(false);
  });

  it('reads back at once and collects the writes of one task', async () => {
    const el = mount();
    el.heading = 'One';
    el.heading = 'Two';
    el.setAttribute('size', 'sm');
    expect([el.heading, el.size]).toEqual(['Two', 'sm']);
    expect(el.seen).toHaveLength(1);
    await el.updateComplete;
    expect(el.seen.slice(1)).toEqual(['Two sm Ada']);
    el.heading = 'Two';
    await el.updateComplete;
    expect(el.seen).toHaveLength(2);
  });

  it('gives the default for a value it cannot use, and says so', async () => {
    const el = mount('size="xl"');
    expect(el.size).toBe('md');
    expect(warnings.join()).toContain('cannot use "xl" as "size"');
  });

  it('waits for a required option and reports it', async () => {
    const el = mount('', {});
    await Promise.resolve();
    expect(el.childElementCount).toBe(0);
    expect(warnings.join()).toContain('"person" is required');
    el.person = ADA;
    await el.updateComplete;
    expect(el.querySelector('input')!.value).toBe('Ada');
  });

  it('keeps the old value when a write is refused', () => {
    const el = mount();
    expect(() => {
      el.person = { name: '' };
    }).toThrow('No name');
    expect(el.person).toBe(ADA);
  });

  it('does nothing while the tag has `defer-hydration`', () => {
    const el = mount('defer-hydration');
    expect(el.seen).toEqual([]);
    el.removeAttribute('defer-hydration');
    expect(el.seen).toEqual(['- md Ada']);
  });

  it('takes what was written before the tag was defined, over the attribute', () => {
    const tag = `late-person-form-${(tagSeq += 1)}` as const;
    document.body.innerHTML = `<${tag} heading="Markup"></${tag}>`;
    const el = Object.assign(document.body.firstElementChild!, {
      heading: 'Written',
      person: ADA,
      readOnly: true,
    }) as unknown as PersonForm;
    defineElement(tag, class extends PersonForm {});
    expect(el.seen).toEqual(['Written md Ada']);
    expect(el.readOnly).toBe(true);
    expect(Object.hasOwn(el, 'person')).toBe(false);
  });

  it('reports a refused value from before the definition and still upgrades (#750)', async () => {
    const tag = `late-person-form-${(tagSeq += 1)}` as const;
    document.body.innerHTML = `<${tag}></${tag}>`;
    const el = Object.assign(document.body.firstElementChild!, {
      person: { name: '' },
      heading: 'Written',
    }) as unknown as PersonForm;
    class Late extends PersonForm {}
    const reported: unknown[] = [];
    const onError = (event: ErrorEvent): void => {
      event.preventDefault();
      event.stopImmediatePropagation();
      reported.push((event.error as Error).message);
    };
    window.addEventListener('error', onError, true);
    try {
      defineElement(tag, Late);
    } finally {
      window.removeEventListener('error', onError, true);
    }
    expect(reported).toEqual(['No name']);
    expect(el).toBeInstanceOf(Late);
    expect([el.person, el.heading]).toEqual([undefined, 'Written']);
    el.person = ADA;
    await el.updateComplete;
    expect(el.querySelector('input')!.value).toBe('Ada');
  });

  it('fires the declared event with its detail', () => {
    const el = mount();
    const saved = vi.fn();
    document.body.addEventListener('person-save', (event) =>
      saved((event as CustomEvent<Person>).detail)
    );
    el.querySelector('button')!.click();
    expect(saved).toHaveBeenCalledExactlyOnceWith({ name: 'Ada' });
  });
});
