// A `defineView` element with `formAssociated: formValue(...)`: what `state()` does with `host.field`.
// The members, submission, reset, restore and validation a form sees are in
// packages/ui/src/form-control.conformance.test.ts, where the rating of the docs is a row.
import { cleanup, freshTag } from '@statebloom/testing';
import { html, nothing } from 'lit-html';
import { live } from 'lit-html/directives/live.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import {
  applyDefineViewHotUpdate,
  installDefineViewHotReload,
  uninstallDefineViewHotReload,
} from '../define-view-hmr.js';
import { defineView, eventType, type ElementOf } from '../define-view.js';
import { capture } from '../diagnostics.js';
import { batch, effect } from '../signals.js';
import { formValue, type FormField } from './index.js';

afterEach(() => {
  cleanup();
  uninstallDefineViewHotReload();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

/** A field around a native text input. */
const defineText = (tag = freshTag('text-field')) =>
  defineView({
    tag,
    props: { label: 'Code', max: 5 },
    formAssociated: formValue({ default: '' }),
    state: ({ max }, { field }) => {
      field.validate(() =>
        field.value().length > max()
          ? { flags: { tooLong: true }, message: `At most ${max()}.` }
          : null
      );
      return field;
    },
    template: (field, { label }) =>
      html`<input
        aria-label=${label() || field.label()?.text || nothing}
        .value=${live(field.value())}
        ?disabled=${field.disabled()}
        @input=${(event: InputEvent) => field.input((event.target as HTMLInputElement).value, event)}
        @change=${() => field.change()}
      />`,
  });

function inForm<E extends HTMLElement>(
  el: E
): { el: E; fieldset: HTMLFieldSetElement; form: HTMLFormElement } {
  const form = document.createElement('form');
  const fieldset = document.createElement('fieldset');
  fieldset.append(el);
  form.append(fieldset);
  document.body.append(form);
  return { el, fieldset, form };
}
const inputOf = (el: HTMLElement): HTMLInputElement => el.querySelector('input')!;

describe('events', () => {
  it('reports one input and one change for a native control inside, also to an early listener', async () => {
    const tag = freshTag('text-field');
    const early = document.createElement(tag);
    const heard: string[] = [];
    const hear = (event: Event): void => {
      const { data } = event as InputEvent;
      heard.push(`${event.type} ${(event.target as HTMLElement).localName} ${data ?? ''}`);
    };
    for (const type of ['input', 'change']) {
      early.addEventListener(type, hear);
      document.addEventListener(type, hear);
    }
    defineText(tag);
    inForm(early);
    try {
      await userEvent.type(inputOf(early), 'a');
      await userEvent.tab();
      expect(heard).toEqual([
        `input ${tag} a`,
        `input ${tag} a`,
        `change ${tag} `,
        `change ${tag} `,
      ]);
    } finally {
      for (const type of ['input', 'change']) document.removeEventListener(type, hear);
    }
  });

  it('fires no change when the user typed the value back', async () => {
    const el = new (defineText())();
    inForm(el);
    el.value = 'a';
    const change = vi.fn();
    el.addEventListener('change', change);
    await userEvent.type(inputOf(el), 'b');
    await userEvent.keyboard('{Backspace}');
    await userEvent.tab();
    expect(el.value).toBe('a');
    expect(change).not.toHaveBeenCalled();
  });

  it('leaves the events of a control the author wrote inside alone', () => {
    const View = defineView({
      tag: freshTag('around-field'),
      formAssociated: formValue({ default: '' }),
      state: () => ({}),
      template: (_state, { content }) => html`<div>${content}</div>`,
    });
    const el = new View();
    el.append(document.createElement('input'));
    inForm(el);
    const heard = vi.fn();
    el.addEventListener('input', heard);
    inputOf(el).dispatchEvent(new Event('input', { bubbles: true }));
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('ignores a change of the user while a fieldset disables it', () => {
    const { el, fieldset } = inForm(new (defineText())());
    const heard = vi.fn();
    el.addEventListener('input', heard);
    fieldset.disabled = true;
    expect(inputOf(el).disabled).toBe(true);
    inputOf(el).value = 'a';
    inputOf(el).dispatchEvent(new Event('input', { bubbles: true }));
    expect([el.value, heard.mock.calls.length]).toEqual(['', 0]);
    fieldset.disabled = false;
    expect(inputOf(el).disabled).toBe(false);
  });
});

describe('the value and the validity', () => {
  it('are right in the same call inside a batch, and before an effect that reads the value', () => {
    let field!: FormField<string>;
    const View = defineView({
      tag: freshTag('batched-field'),
      formAssociated: formValue({ default: '' }),
      state: (_inputs, host) => {
        field = host.field;
        field.validate(() =>
          field.value() === 'bad' ? { flags: { customError: true }, message: 'Bad.' } : null
        );
        return {};
      },
      template: () => html`<input aria-label="Code" />`,
    });
    const { el, form } = inForm(new View());
    el.name = 'code';
    const seen: unknown[] = [];
    const dispose = effect(() => {
      seen.push([field.value(), new FormData(form).get('code'), form.checkValidity()]);
    });
    batch(() => {
      el.value = 'bad';
      expect(new FormData(form).get('code')).toBe('bad');
      expect(form.checkValidity()).toBe(false);
      expect(el.validationMessage).toBe('Bad.');
    });
    field.set('good');
    dispose();
    expect(seen).toEqual([
      ['', '', true],
      ['bad', 'bad', false],
      ['good', 'good', true],
    ]);
  });

  it('follow an input the constraint reads, inside a batch and after a reconnect', () => {
    const { el, fieldset, form } = inForm(new (defineText())());
    el.value = 'abc';
    batch(() => {
      el.max = 2;
      expect(form.checkValidity()).toBe(false);
      expect(el.validationMessage).toBe('At most 2.');
      el.setAttribute('max', '3');
      expect(form.checkValidity()).toBe(true);
    });
    el.remove();
    el.max = 1;
    fieldset.append(el);
    expect(form.checkValidity()).toBe(false);
    el.max = 9;
    expect(form.checkValidity()).toBe(true);
  });

  it('name the field in the message about a missing value', () => {
    const { el } = inForm(new (defineText())());
    el.required = true;
    expect(el.validationMessage).toBe('Code is not valid.');
    el.label = 'Coupon';
    expect(el.validationMessage).toBe('Coupon is not valid.');
  });

  it('convert a value that is neither text nor a number as the option says', () => {
    const View = defineView({
      tag: freshTag('tags-field'),
      formAssociated: formValue({
        default: [] as readonly string[],
        parse: (text) => text.split(','),
        stringify: (tags) => tags.join(','),
        submit: (tags, name) => {
          const entries = new FormData();
          for (const tag of tags) entries.append(name, tag);
          return entries;
        },
      }),
      state: () => ({}),
      template: () => html`<input aria-label="Tags" />`,
    });
    const { el, form } = inForm(new View());
    el.name = 'tag';
    el.setAttribute('value', 'a,b');
    expect(el.value).toEqual(['a', 'b']);
    expect(new FormData(form).getAll('tag')).toEqual(['a', 'b']);
    el.value = ['c'];
    expect(el.defaultValue).toEqual(['a', 'b']);
    form.reset();
    expect(el.value).toEqual(['a', 'b']);
    el.removeAttribute('value');
    el.required = true;
    expect(el.validity.valueMissing).toBe(true);
  });

  it('call back after a reset and a restore, and ignore a stored text that is no value', () => {
    const heard: string[] = [];
    const View = defineView({
      tag: freshTag('number-field'),
      formAssociated: formValue({ default: 1 }),
      state: (_inputs, { field }) => {
        field.onReset(() => heard.push(`reset ${field.value()}`));
        field.onRestore(() => heard.push(`restore ${field.value()}`));
        return {};
      },
      template: () => html`<input aria-label="Count" />`,
    });
    const { el, form } = inForm(new View());
    el.value = 2;
    form.reset();
    const restore = (state: string): void =>
      (
        el as unknown as { formStateRestoreCallback(state: string, mode: string): void }
      ).formStateRestoreCallback(state, 'autocomplete');
    restore('7');
    restore('seven');
    expect(heard).toEqual(['reset 1', 'restore 7']);
    expect(el.value).toBe(7);
  });
});

describe('development', () => {
  const view = { state: () => ({}), template: () => html`` };

  it('refuses a formAssociated that formValue() did not make, and a value without a conversion', () => {
    // @ts-expect-error -- the option is not a flag.
    expect(() => defineView({ ...view, formAssociated: true })).toThrow(/\[SB312\].*formValue\(\)/);
    // @ts-expect-error -- a list has no text of its own.
    const list = formValue({ default: [] as string[] });
    expect(() => defineView({ ...view, formAssociated: list })).toThrow(/\[SB312\].*stringify/);
  });

  it('refuses an input or an event the option already gives the element', () => {
    const formAssociated = formValue({ default: '' });
    expect(() => defineView({ ...view, formAssociated, props: { value: '' } })).toThrow(
      /\[SB312\].*host\.field\.value\(\)/
    );
    expect(() =>
      defineView({ ...view, formAssociated, props: { start: { attribute: 'value', default: '' } } })
    ).toThrow(/\[SB312\].*"start"/);
    expect(() => defineView({ ...view, formAssociated, events: { change: eventType() } })).toThrow(
      /\[SB312\].*host\.field\.change\(\)/
    );
  });

  it('reports a control without a name, also when the template leaves the label out (SB405)', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { events: reported, stop } = capture();
    try {
      const Unnamed = defineText();
      const LeftOut = defineView({
        tag: freshTag('left-out-field'),
        props: { label: '' },
        formAssociated: formValue({ default: '' }),
        state: () => ({}),
        template: () => html`<input />`,
      });
      const named = new Unnamed();
      const unnamed = Object.assign(new Unnamed(), { label: '' });
      const leftOut = Object.assign(new LeftOut(), { label: 'Code' });
      document.body.append(named, unnamed, leftOut);
      await vi.waitFor(() => expect(reported).toHaveLength(2));
      expect(reported.map(({ code, nodeName }) => [code, nodeName])).toEqual([
        ['SB405', unnamed.localName],
        ['SB405', leftOut.localName],
      ]);
      expect(reported[1]?.message).toContain('host.field.label()');
    } finally {
      stop();
    }
  });

  it('keeps the value over a hot update, and reloads when the option comes or goes', () => {
    installDefineViewHotReload();
    const tag = freshTag('hot-field');
    const options = (limit: number) => ({
      tag,
      formAssociated: formValue({ default: '' }),
      state: (_inputs: object, { field }: { field: FormField<string> }) => {
        field.validate(() =>
          field.value().length > limit ? { flags: { tooLong: true }, message: 'Long.' } : null
        );
        return field;
      },
      template: (field: FormField<string>) =>
        html`<input aria-label="Code" .value=${field.value()} />`,
    });
    const { el } = inForm(new (defineView(options(5)))());
    el.value = 'abc';
    expect(applyDefineViewHotUpdate(tag, options(2)).kind).toBe('swapped');
    expect([el.value, inputOf(el).value, el.validity.tooLong]).toEqual(['abc', 'abc', true]);
    expect(applyDefineViewHotUpdate(tag, { ...view, tag }).kind).toBe('reload');
  });
});

it('reads an empty number in the `value` attribute as an absent one', () => {
  const Stars = defineView({
    tag: freshTag('stars'),
    formAssociated: formValue({ default: 3 }),
    state: () => ({}),
    template: () => html``,
  });
  const el: ElementOf<typeof Stars> = new Stars();
  el.setAttribute('value', '5');
  expect(el.value).toBe(5);
  el.setAttribute('value', '');
  expect(el.value).toBe(3);
});

it('types the element, the host and the options from the default', () => {
  const Level = defineView({
    tag: freshTag('typed-field'),
    formAssociated: formValue({
      default: 'low' as 'high' | 'low',
      parse: (text) => (text === 'high' ? 'high' : 'low'),
      stringify: (level) => level,
    }),
    state: (_inputs, { field }) => {
      const level: 'high' | 'low' = field.value();
      // @ts-expect-error -- not one of the values.
      const wrong = (): void => field.set('medium');
      return { level, wrong };
    },
    template: () => html``,
  });
  const el: ElementOf<typeof Level> = new Level();
  const flag = defineView({
    tag: freshTag('typed-field'),
    formAssociated: formValue({ default: false, parse: Boolean, stringify: String }),
    state: () => ({}),
    template: () => html``,
  });
  new flag().value = true;
  const plain = defineView({ tag: freshTag('plain'), state: () => ({}), template: () => html`` });
  const neverRun = (): void => {
    // @ts-expect-error -- not one of the values.
    el.value = 'medium';
    // @ts-expect-error -- a choice needs a parse and a stringify, because any text can come.
    formValue({ default: 'low' as 'high' | 'low' });
    // @ts-expect-error -- a view without the option is no form control.
    void new plain().validity;
  };
  void neverRun;
  const valid: boolean = el.validity.valid;
  expect([el.value, el.defaultValue, valid, el.name]).toEqual(['low', 'low', true, '']);
});
