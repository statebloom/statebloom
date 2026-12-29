// a11y coverage for the field-array primitive, in field.a11y.test.ts's render-into-container style.
// Covers: fieldset+legend group semantics, N item rows via `renderItem`, a Remove button per row
// carrying an accessible label, one Add button, and that activating Add/Remove invokes the caller's
// callbacks with the right index. The draft-array mutation itself is the caller's responsibility (see
// field-array.ts's file-header draft-wiring recipe), so this only asserts the primitive calls back
// correctly.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { html } from 'lit-html';
import { render } from '../render.js';
import { fieldArray } from './field-array.js';

let container: HTMLDivElement;

function mount(node: unknown): HTMLElement {
  container = document.createElement('div');
  document.body.append(container);
  render(node, container);
  return container;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('fieldArray — group structure', () => {
  it('renders a <fieldset> with a <legend> naming the group', () => {
    const el = mount(
      fieldArray({
        items: ['a', 'b'],
        legend: 'Checklist items',
        onAdd: vi.fn(),
        onRemove: vi.fn(),
        renderItem: (item) => html`<span>${item}</span>`,
      })
    );
    const fieldset = el.querySelector('fieldset')!;
    const legend = el.querySelector('legend')!;
    expect(fieldset).not.toBeNull();
    expect(legend.textContent?.trim()).toBe('Checklist items');
  });

  it('renders one row per item via renderItem', () => {
    const el = mount(
      fieldArray({
        items: ['first', 'second', 'third'],
        legend: 'Items',
        onAdd: vi.fn(),
        onRemove: vi.fn(),
        renderItem: (item, index) => html`<span data-row=${index}>${item}</span>`,
      })
    );
    const rows = [...el.querySelectorAll<HTMLSpanElement>('[data-row]')];
    expect(rows).toHaveLength(3);
    expect(rows.map((row) => row.textContent)).toEqual(['first', 'second', 'third']);
  });

  it('aligns each row on the vertical center so Remove lines up with the control, not a label', () => {
    const el = mount(
      fieldArray({
        items: ['only'],
        legend: 'Items',
        onAdd: vi.fn(),
        onRemove: vi.fn(),
        renderItem: (item) => html`<input data-control .value=${item} />`,
      })
    );
    // The row wrapper (the flex parent of the control + Remove button) centers its cross-axis so a
    // stacked/labelled control does not pull the Remove button up to the label, which `items-start`
    // would do.
    const row = el.querySelector<HTMLButtonElement>('button[aria-label^="Remove"]')!.parentElement!;
    expect(row.className).toContain('sb:items-center');
    expect(row.className).not.toContain('sb:items-start');
  });

  it('renders zero rows and still shows the Add button when items is empty', () => {
    const el = mount(
      fieldArray({
        items: [],
        legend: 'Items',
        onAdd: vi.fn(),
        onRemove: vi.fn(),
        renderItem: (item) => html`<span>${item}</span>`,
      })
    );
    expect(el.querySelectorAll('[data-row]')).toHaveLength(0);
    expect(el.querySelectorAll('button')).toHaveLength(1);
  });
});

describe('fieldArray — Remove buttons', () => {
  it('gives each Remove button a distinct, neutral accessible label by default', () => {
    const el = mount(
      fieldArray({
        items: ['a', 'b'],
        legend: 'Items',
        onAdd: vi.fn(),
        onRemove: vi.fn(),
        renderItem: (item) => html`<span>${item}</span>`,
      })
    );
    const removeButtons = [
      ...el.querySelectorAll<HTMLButtonElement>('button[aria-label^="Remove"]'),
    ];
    expect(removeButtons).toHaveLength(2);
    expect(removeButtons.map((button) => button.getAttribute('aria-label'))).toEqual([
      'Remove item 1',
      'Remove item 2',
    ]);
  });

  it('honors a caller-supplied removeLabel', () => {
    const el = mount(
      fieldArray({
        items: ['a', 'b'],
        legend: 'Items',
        onAdd: vi.fn(),
        onRemove: vi.fn(),
        removeLabel: (index) => `Remove collaborator ${index + 1}`,
        renderItem: (item) => html`<span>${item}</span>`,
      })
    );
    expect(el.querySelector('button[aria-label="Remove collaborator 1"]')).not.toBeNull();
  });

  it('shows removeText and names each button with a label that contains it', () => {
    const names = (removeText: string, removeLabel?: (index: number) => string): string[][] => {
      const el = mount(
        fieldArray({
          items: ['a', 'b'],
          legend: 'Items',
          onAdd: vi.fn(),
          onRemove: vi.fn(),
          removeLabel,
          removeText,
          renderItem: (item) => html`<span>${item}</span>`,
        })
      );
      return [...el.querySelectorAll('[data-field-array-remove]')].map((button) => [
        button.textContent!.trim(),
        button.getAttribute('aria-label')!,
      ]);
    };
    expect(names('Retirer')).toEqual([
      ['Retirer', 'Retirer 1'],
      ['Retirer', 'Retirer 2'],
    ]);
    expect(names('Retirer', (i) => `Retirer le membre ${i + 1}`)[0]).toEqual([
      'Retirer',
      'Retirer le membre 1',
    ]);
    expect(names('✕')[0]).toEqual(['✕', 'Remove item 1']);
  });

  it('calls onRemove with the clicked row index', () => {
    const onRemove = vi.fn();
    const el = mount(
      fieldArray({
        items: ['a', 'b', 'c'],
        legend: 'Items',
        onAdd: vi.fn(),
        onRemove,
        renderItem: (item) => html`<span>${item}</span>`,
      })
    );
    const removeButtons = [
      ...el.querySelectorAll<HTMLButtonElement>('button[aria-label^="Remove"]'),
    ];
    removeButtons[1]?.click();
    expect(onRemove).toHaveBeenCalledExactlyOnceWith(1);
  });
});

// A relational `:has()` case: the row wrapper reacts when it contains an invalid control, without
// `field-array.ts` knowing what `renderItem` put inside the row (it renders arbitrary caller
// content), and with no JS computing a parent class.
describe('fieldArray — relational :has() row styling', () => {
  it('renders the has-[:user-invalid] utility on every row statically, regardless of content', () => {
    const el = mount(
      fieldArray({
        items: ['a'],
        legend: 'Items',
        onAdd: vi.fn(),
        onRemove: vi.fn(),
        renderItem: (item) => html`<span>${item}</span>`,
      })
    );
    const row = el.querySelector<HTMLButtonElement>('button[aria-label^="Remove"]')!.parentElement!;
    expect(row.className).toContain('has-[:user-invalid]:');
  });

  // jsdom does not implement `:user-invalid` matching (`matches(':user-invalid')` always returns
  // `false` regardless of interaction/validity), but it does implement `:has()` and native
  // `:invalid`, so this checks the relational mechanics (parent reacting to a descendant's
  // validity); the `:user-invalid` half is real-browser-only (e2e).
  it(':has(:invalid) matches the row once its rendered control is natively invalid', () => {
    const el = mount(
      fieldArray({
        items: ['x'],
        legend: 'Items',
        onAdd: vi.fn(),
        onRemove: vi.fn(),
        renderItem: () => html`<input required .value=${''} />`,
      })
    );
    const row = el.querySelector<HTMLButtonElement>('button[aria-label^="Remove"]')!.parentElement!;
    expect(row.matches(':has(:invalid)')).toBe(true);
  });

  it(':has(:invalid) does not match a row whose control is natively valid', () => {
    const el = mount(
      fieldArray({
        items: ['x'],
        legend: 'Items',
        onAdd: vi.fn(),
        onRemove: vi.fn(),
        renderItem: () => html`<input required .value=${'filled'} />`,
      })
    );
    const row = el.querySelector<HTMLButtonElement>('button[aria-label^="Remove"]')!.parentElement!;
    expect(row.matches(':has(:invalid)')).toBe(false);
  });
});

describe('fieldArray — Add button', () => {
  it('renders the default neutral "Add" label', () => {
    const el = mount(
      fieldArray({
        items: [],
        legend: 'Items',
        onAdd: vi.fn(),
        onRemove: vi.fn(),
        renderItem: (item) => html`<span>${item}</span>`,
      })
    );
    const addButton = el.querySelector('button:not([aria-label])')!;
    expect(addButton.textContent?.trim()).toBe('Add');
  });

  it('honors a caller-supplied addLabel', () => {
    const el = mount(
      fieldArray({
        addLabel: 'Add collaborator',
        items: [],
        legend: 'Items',
        onAdd: vi.fn(),
        onRemove: vi.fn(),
        renderItem: (item) => html`<span>${item}</span>`,
      })
    );
    expect(el.querySelector('button:not([aria-label])')!.textContent?.trim()).toBe(
      'Add collaborator'
    );
  });

  it('calls onAdd when clicked', () => {
    const onAdd = vi.fn();
    const el = mount(
      fieldArray({
        items: [],
        legend: 'Items',
        onAdd,
        onRemove: vi.fn(),
        renderItem: (item) => html`<span>${item}</span>`,
      })
    );
    el.querySelector<HTMLButtonElement>('button:not([aria-label])')!.click();
    expect(onAdd).toHaveBeenCalledOnce();
  });
});
