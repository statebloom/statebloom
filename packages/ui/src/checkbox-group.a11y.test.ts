// Checkbox Group: derivation, toggle-all, and structure coverage. Composes the real
// `CheckboxElement` (via `checkboxGroup()`'s own `defineCheckbox()` call) rather than a stand-in, so
// role/aria-checked/data-state assertions exercise the actual rendered primitive, like
// `checkbox.a11y.test.ts`'s own mounted assertions.
import './test-setup.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHECKBOX_DEFAULT_TAG, CheckboxElement } from './checkbox.js';
import {
  checkboxGroup,
  checkboxGroupSummaryState,
  type CheckboxGroupItem,
} from './checkbox-group.js';

afterEach(() => {
  document.body.replaceChildren();
});

const ITEMS: readonly CheckboxGroupItem[] = [
  { checked: false, label: 'Free', value: 'free' },
  { checked: false, label: 'Pro', value: 'pro' },
  { checked: false, disabled: true, label: 'Enterprise', value: 'enterprise' },
];

describe('checkboxGroupSummaryState — the pure derivation', () => {
  it('all checked -> checked', () => {
    expect(checkboxGroupSummaryState([{ checked: true }, { checked: true }])).toBe('checked');
  });

  it('none checked -> unchecked', () => {
    expect(checkboxGroupSummaryState([{ checked: false }, { checked: false }])).toBe('unchecked');
  });

  it('some checked -> indeterminate', () => {
    expect(checkboxGroupSummaryState([{ checked: true }, { checked: false }])).toBe(
      'indeterminate'
    );
  });

  it('empty set -> unchecked (nothing to be indeterminate about)', () => {
    expect(checkboxGroupSummaryState([])).toBe('unchecked');
  });
});

describe('checkboxGroup — structure', () => {
  it('renders a <fieldset><legend> with the group label, plus one summary + N item checkboxes', () => {
    const onChange = vi.fn();
    const { element } = checkboxGroup({ items: ITEMS, label: 'Plans', onChange });
    document.body.append(element);

    expect(element.tagName).toBe('FIELDSET');
    const legend = element.querySelector('legend');
    expect(legend?.textContent).toBe('Plans');

    const checkboxes = element.querySelectorAll('[role="checkbox"]');
    expect(checkboxes).toHaveLength(4); // 1 summary + 3 items
  });

  it('the summary defaults to "Select all", overridable via selectAllLabel', () => {
    const onChange = vi.fn();
    const { element } = checkboxGroup({
      items: ITEMS,
      label: 'Plans',
      onChange,
      selectAllLabel: 'Toggle everything',
    });
    document.body.append(element);
    const labels = Array.from(element.querySelectorAll('label')).map((l) => l.textContent?.trim());
    expect(labels).toContain('Toggle everything');
  });

  it('carries no fixed height utility on the fieldset', () => {
    const onChange = vi.fn();
    const { element } = checkboxGroup({ items: ITEMS, label: 'Plans', onChange });
    expect(element.className).not.toMatch(/(^|\s)h-\d/);
  });
});

describe('checkboxGroup — derived summary state renders correctly', () => {
  function summaryControl(element: HTMLFieldSetElement): HTMLElement {
    const control = element.querySelector<HTMLElement>('[role="checkbox"]');
    if (!control) throw new Error('summary control not rendered');
    return control;
  }

  it('none checked -> summary renders unchecked', () => {
    const onChange = vi.fn();
    const { element } = checkboxGroup({ items: ITEMS, label: 'Plans', onChange });
    expect(summaryControl(element)).toHaveAttribute('data-state', 'unchecked');
    expect(summaryControl(element)).toHaveAttribute('aria-checked', 'false');
  });

  it('some checked -> summary renders indeterminate', () => {
    const onChange = vi.fn();
    const items = ITEMS.map((i) => (i.value === 'free' ? { ...i, checked: true } : i));
    const { element } = checkboxGroup({ items, label: 'Plans', onChange });
    expect(summaryControl(element)).toHaveAttribute('data-state', 'indeterminate');
    expect(summaryControl(element)).toHaveAttribute('aria-checked', 'mixed');
  });

  it('all checked -> summary renders checked', () => {
    const onChange = vi.fn();
    const items = ITEMS.map((i) => ({ ...i, checked: true }));
    const { element } = checkboxGroup({ items, label: 'Plans', onChange });
    expect(summaryControl(element)).toHaveAttribute('data-state', 'checked');
    expect(summaryControl(element)).toHaveAttribute('aria-checked', 'true');
  });
});

describe('checkboxGroup — toggle-all (summary activation)', () => {
  it('activating the summary checks every NON-disabled item, calling onChange with the full derived array', () => {
    const onChange = vi.fn();
    const { element } = checkboxGroup({ items: ITEMS, label: 'Plans', onChange });
    const summary = element.querySelector<HTMLElement>('[role="checkbox"]');
    if (!summary) throw new Error('summary not rendered');

    summary.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    expect(onChange).toHaveBeenLastCalledWith([
      { checked: true, label: 'Free', value: 'free' },
      { checked: true, label: 'Pro', value: 'pro' },
      { checked: false, disabled: true, label: 'Enterprise', value: 'enterprise' },
    ]);
  });

  it('the disabled item is skipped by toggle-all — its checked state is untouched', () => {
    const onChange = vi.fn();
    const { element } = checkboxGroup({ items: ITEMS, label: 'Plans', onChange });
    const summary = element.querySelector<HTMLElement>('[role="checkbox"]');
    summary?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const lastCall = onChange.mock.calls.at(-1)?.[0] as readonly CheckboxGroupItem[];
    const enterprise = lastCall.find((i) => i.value === 'enterprise');
    expect(enterprise?.checked).toBe(false);
  });

  it('re-renders the summary to indeterminate after toggling all on, then one item off', () => {
    // Re-queried by index for readability only: a cross-element update keeps every node in place
    // (pinned by the "cross-element updates happen in place" suite below).
    const onChange = vi.fn();
    const { element } = checkboxGroup({ items: ITEMS, label: 'Plans', onChange });
    element
      .querySelectorAll<HTMLElement>('[role="checkbox"]')[0]!
      .dispatchEvent(new MouseEvent('click', { bubbles: true })); // summary: all on
    element
      .querySelectorAll<HTMLElement>('[role="checkbox"]')[1]!
      .dispatchEvent(new MouseEvent('click', { bubbles: true })); // free: back off
    const summary = element.querySelectorAll<HTMLElement>('[role="checkbox"]')[0]!;
    expect(summary).toHaveAttribute('data-state', 'indeterminate');
  });
});

describe('checkboxGroup — Enter does not toggle', () => {
  it('Enter keydown is default-prevented on the select-all box and on an item, so no native click follows', () => {
    const onChange = vi.fn();
    const { element } = checkboxGroup({ items: ITEMS, label: 'Plans', onChange });
    document.body.append(element);
    const boxes = element.querySelectorAll<HTMLElement>('[role="checkbox"]');
    for (const box of [boxes[0]!, boxes[1]!]) {
      const down = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' });
      box.dispatchEvent(down);
      expect(down.defaultPrevented).toBe(true);
      if (!down.defaultPrevented) box.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    }
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('checkboxGroup — key repeat', () => {
  const hold = (box: HTMLElement): void => {
    for (const repeat of [false, true, true]) {
      box.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: ' ', repeat })
      );
    }
  };

  it('a repeated Space on the select-all box toggles the group once', () => {
    const onChange = vi.fn();
    const { element } = checkboxGroup({ items: ITEMS, label: 'Plans', onChange });
    document.body.append(element);
    const summary = element.querySelectorAll<HTMLElement>('[role="checkbox"]')[0]!;
    hold(summary);
    expect(onChange).toHaveBeenCalledTimes(1);
    // Select-all checks every enabled item; a second toggle would have unchecked them again.
    expect(onChange).toHaveBeenLastCalledWith([
      expect.objectContaining({ value: 'free', checked: true }),
      expect.objectContaining({ value: 'pro', checked: true }),
      expect.objectContaining({ value: 'enterprise', checked: false }),
    ]);
  });

  it('a repeated Space on an item toggles that item once', () => {
    const onChange = vi.fn();
    const { element } = checkboxGroup({ items: ITEMS, label: 'Plans', onChange });
    document.body.append(element);
    const pro = element.querySelectorAll<HTMLElement>('[role="checkbox"]')[2]!; // [summary, free, pro, enterprise]
    hold(pro);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith([
      expect.objectContaining({ value: 'free', checked: false }),
      expect.objectContaining({ value: 'pro', checked: true }),
      expect.objectContaining({ value: 'enterprise', checked: false }),
    ]);
  });
});

describe('checkboxGroup — individual item toggling', () => {
  it('toggling one item calls onChange with only that item flipped, and re-derives the summary', () => {
    const onChange = vi.fn();
    const { element } = checkboxGroup({ items: ITEMS, label: 'Plans', onChange });
    const pro = element.querySelectorAll<HTMLElement>('[role="checkbox"]')[2]!; // [summary, free, pro, enterprise]
    pro.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    expect(onChange).toHaveBeenLastCalledWith([
      { checked: false, label: 'Free', value: 'free' },
      { checked: true, label: 'Pro', value: 'pro' },
      { checked: false, disabled: true, label: 'Enterprise', value: 'enterprise' },
    ]);
    // The summary re-derives in place; the re-query is not load-bearing.
    const summary = element.querySelectorAll<HTMLElement>('[role="checkbox"]')[0]!;
    expect(summary).toHaveAttribute('data-state', 'indeterminate');
  });

  it('a disabled item does not toggle on click', () => {
    const onChange = vi.fn();
    const { element } = checkboxGroup({ items: ITEMS, label: 'Plans', onChange });
    const enterprise = element.querySelectorAll<HTMLElement>('[role="checkbox"]')[3]!;
    enterprise.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('checkboxGroup — group disabled', () => {
  it('options.disabled disables the fieldset AND every rendered checkbox, including the summary', () => {
    const onChange = vi.fn();
    const { element } = checkboxGroup({
      disabled: true,
      items: ITEMS,
      label: 'Plans',
      onChange,
    });
    expect(element.disabled).toBe(true);
    const checkboxes = element.querySelectorAll<HTMLElement>('[role="checkbox"]');
    for (const cb of checkboxes) {
      expect(cb).toHaveAttribute('data-disabled');
    }
    checkboxes[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('checkboxGroup — update()', () => {
  it('external update() re-renders every checkbox from the new items', () => {
    const onChange = vi.fn();
    const { element, update } = checkboxGroup({ items: ITEMS, label: 'Plans', onChange });
    update(ITEMS.map((i) => ({ ...i, checked: true })));
    const checkboxes = element.querySelectorAll<HTMLElement>('[role="checkbox"]');
    // free + pro checked (enterprise stays as authored: false, but its own checked flag was also set
    // true by this update; disabled items are still individually toggleable via a direct update()).
    expect(checkboxes[1]).toHaveAttribute('data-state', 'checked');
    expect(checkboxes[2]).toHaveAttribute('data-state', 'checked');
  });
});

describe('checkboxGroup — destroy()', () => {
  it('removes the fieldset from the DOM', () => {
    const onChange = vi.fn();
    const { destroy, element } = checkboxGroup({ items: ITEMS, label: 'Plans', onChange });
    document.body.append(element);
    expect(document.body.contains(element)).toBe(true);
    destroy();
    expect(document.body.contains(element)).toBe(false);
  });
});

describe('checkboxGroup — layout threading', () => {
  it('threads layout onto every rendered checkbox (summary + items)', () => {
    const onChange = vi.fn();
    const { element } = checkboxGroup({
      items: ITEMS,
      label: 'Plans',
      layout: 'card',
      onChange,
    });
    // Card layout nests the button inside the label — see checkbox.a11y.test.ts's structural test.
    const labels = element.querySelectorAll('label');
    for (const label of labels) {
      const button = label.querySelector('[role="checkbox"]');
      expect(label.contains(button)).toBe(true);
    }
  });
});

// `FormAssociatedElement`'s default `configurationIdentity()` is always-equal, so a new `checked`
// pushed onto an already-configured element would be dropped. `CheckboxElement` overrides that
// identity, so the group updates its children in place instead of recreating their DOM nodes. These
// assertions pin that: the node must be the same element across a cross-element update, and focus
// must survive without any explicit save/restore.
describe('checkboxGroup — cross-element updates happen in place', () => {
  it('update() mutates the EXISTING checkbox nodes — no DOM recreation', () => {
    const onChange = vi.fn();
    const { element, update } = checkboxGroup({ items: ITEMS, label: 'Plans', onChange });
    const before = [...element.querySelectorAll(CHECKBOX_DEFAULT_TAG)];
    // Guard against this test going vacuous: an empty `before` (e.g. a query with the wrong tag
    // name) would make the identity loop below pass trivially.
    expect(before).toHaveLength(ITEMS.length + 1); // the N items + the summary

    update(ITEMS.map((i) => ({ ...i, checked: true })));

    const after = [...element.querySelectorAll(CHECKBOX_DEFAULT_TAG)];
    expect(after).toHaveLength(before.length);
    for (const [index, node] of after.entries()) {
      expect(node).toBe(before[index]);
    }
    expect(element.querySelectorAll('[role="checkbox"][data-state="checked"]')).toHaveLength(
      before.length
    );
  });

  it('toggling one item updates the summary node in place, keeping focus on the clicked item', () => {
    const onChange = vi.fn();
    const { element } = checkboxGroup({ items: ITEMS, label: 'Plans', onChange });
    document.body.append(element);
    const controls = element.querySelectorAll<HTMLElement>('[role="checkbox"]');
    const summaryBefore = controls[0];
    const firstItem = controls[1]!;

    firstItem.focus();
    firstItem.click();

    // The summary re-derived to mixed without being replaced...
    const summaryAfter = element.querySelectorAll<HTMLElement>('[role="checkbox"]')[0];
    expect(summaryAfter).toBe(summaryBefore);
    expect(summaryAfter).toHaveAttribute('aria-checked', 'mixed');
    // ...and the clicked item kept both its node identity and the real focus.
    expect(element.querySelectorAll<HTMLElement>('[role="checkbox"]')[1]).toBe(firstItem);
    expect(document.activeElement).toBe(firstItem);
  });
});

describe('checkboxGroup — update() merges by value', () => {
  const a = { checked: false, label: 'A', value: 'a' };
  const b = { checked: true, label: 'B', value: 'b' };

  it('after a delta update, clicking A still emits B unchanged', () => {
    const onChange = vi.fn();
    const group = checkboxGroup({ items: [a, b], label: 'Choices', onChange });
    document.body.append(group.element);
    group.update([{ ...a, checked: true }]);
    group.element.querySelectorAll<HTMLElement>('[role="checkbox"]')[1]!.click();
    expect(onChange).toHaveBeenLastCalledWith([{ ...a, checked: false }, b]);
  });

  it('items whose value was not present at construction are ignored', () => {
    const onChange = vi.fn();
    const group = checkboxGroup({ items: [a, b], label: 'Choices', onChange });
    document.body.append(group.element);
    group.update([{ checked: true, label: 'Z', value: 'z' }]);
    const boxes = group.element.querySelectorAll<HTMLElement>('[role="checkbox"]');
    expect(boxes).toHaveLength(3);
    boxes[1]!.click();
    expect(onChange).toHaveBeenLastCalledWith([{ ...a, checked: true }, b]);
  });
});

describe('checkboxGroup — one click renders O(1) checkboxes', () => {
  it('one item click in a 50-item group renders at most that item and the summary', () => {
    const items = Array.from({ length: 50 }, (_unused, i) => ({
      checked: false,
      label: `Item ${i}`,
      value: `v${i}`,
    }));
    const group = checkboxGroup({ items, label: 'Many', onChange: () => {} });
    document.body.append(group.element);
    const proto = CheckboxElement.prototype as unknown as { template(): unknown };
    const spy = vi.spyOn(proto, 'template');
    group.element.querySelectorAll<HTMLElement>('[role="checkbox"]')[1]!.click();
    expect(spy.mock.calls.length).toBeLessThanOrEqual(4);
    spy.mockRestore();
  });
});

// A group inside a `<form>` submits like a native set of same-named checkboxes.
describe('checkboxGroup inside a <form>', () => {
  it('each checked item submits its value under `name`; the summary submits nothing', () => {
    const { element } = checkboxGroup({
      items: [
        { checked: true, label: 'Free', value: 'free' },
        { checked: false, label: 'Pro', value: 'pro' },
        { checked: true, label: 'Team', value: 'team' },
      ],
      label: 'Plans',
      name: 'plans',
      onChange: () => {},
    });
    const form = document.createElement('form');
    form.append(element);
    document.body.append(form);
    const [summary, ...items] = element.querySelectorAll<CheckboxElement>(CHECKBOX_DEFAULT_TAG);
    expect(items).toHaveLength(3);
    expect([...new FormData(form)]).toEqual([
      ['plans', 'free'],
      ['plans', 'team'],
    ]);
    expect(summary!.hasAttribute('name')).toBe(false);
  });
});

describe('checkboxGroup disabled items in a <form>', () => {
  it('a disabled checked item submits nothing ', () => {
    const group = checkboxGroup({
      items: [
        { checked: true, disabled: true, label: 'Enterprise', value: 'enterprise' },
        { checked: true, label: 'Team', value: 'team' },
      ],
      label: 'Plans',
      name: 'plans',
      onChange: () => {},
    });
    const form = document.createElement('form');
    form.append(group.element);
    document.body.append(form);
    const [, enterprise, team] =
      group.element.querySelectorAll<CheckboxElement>(CHECKBOX_DEFAULT_TAG);
    const submitted = (): unknown[] => new FormData(form).getAll('plans');
    expect(team!.value).toBe('team');
    expect(submitted()).toEqual(['team']); // enabled controls unchanged

    // re-assigning disabled: false restores the value without a draft rebuild
    enterprise!.configuration = {
      checked: true,
      disabled: false,
      label: 'Enterprise',
      name: 'plans',
      value: 'enterprise',
    };
    expect(submitted()).toEqual(['enterprise', 'team']);
    enterprise!.configuration = {
      checked: true,
      disabled: true,
      label: 'Enterprise',
      name: 'plans',
      value: 'enterprise',
    };
    expect(submitted()).toEqual(['team']);
  });
});
