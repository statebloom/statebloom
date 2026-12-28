// a11y + behavior coverage for the compound Toggle/ToggleGroup. Modeled on
// `radio-group.a11y.test.ts` (plain DOM assertions, no @testing-library), extended to cover the
// Toggle part's dual nature (standalone self-management vs. grouped context-driven state) and the
// APG toolbar keyboard model (arrows move focus only; Enter/Space activates the focused item —
// unlike RadioGroup, where arrow movement selects in the same stroke).
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { server, userEvent } from 'vitest/browser';
import { renderSnapshot } from '@statebloom/testing';
import type { CompoundHostElement } from './compound-host-element.js';
import { defineToggleGroup, ToggleGroupElement } from './toggle-group.js';

beforeAll(() => {
  // Idempotent + guarded (defineElement) — registers sb-toggle-group / sb-toggle.
  defineToggleGroup('sb');
});

afterEach(() => {
  document.body.replaceChildren();
});

const key = (target: HTMLElement, k: string, init: KeyboardEventInit = {}): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: k, ...init });
  target.dispatchEvent(event);
  return event;
};

interface MountedToggle {
  changes: Array<{ pressed: boolean }>;
  el: CompoundHostElement;
}

interface MountToggleOptions {
  disabled?: boolean;
  pressed?: boolean;
}

function mountToggle(options: MountToggleOptions = {}): MountedToggle {
  // As above: registered to `ToggleElement`, and the test reads its `hasCustomState`.
  const el = document.createElement('sb-toggle') as CompoundHostElement;
  if (options.pressed) el.setAttribute('pressed', '');
  if (options.disabled) el.setAttribute('disabled', '');
  el.textContent = 'Bold';

  const changes: Array<{ pressed: boolean }> = [];
  el.addEventListener('change', () => {
    changes.push({ pressed: Reflect.get(el, 'pressed') === true });
  });

  document.body.append(el);
  return { changes, el };
}

interface MountedGroup {
  changes: Array<{ value: string; values: readonly string[] }>;
  el: ToggleGroupElement;
  toggles: HTMLElement[];
}

interface MountGroupOptions {
  disabled?: boolean;
  options?: ReadonlyArray<{ disabled?: boolean; label: string; value: string }>;
  orientation?: 'horizontal' | 'vertical';
  type?: 'multiple' | 'single';
  value?: string;
}

const DEFAULT_OPTIONS: ReadonlyArray<{ disabled?: boolean; label: string; value: string }> = [
  { label: 'Left', value: 'left' },
  { label: 'Center', value: 'center' },
  { label: 'Right', value: 'right' },
];

function mountGroup(options: MountGroupOptions = {}): MountedGroup {
  const opts = options.options ?? DEFAULT_OPTIONS;
  const el = document.createElement('sb-toggle-group') as ToggleGroupElement;
  el.setAttribute('type', options.type ?? 'single');
  if (options.value !== undefined) el.setAttribute('value', options.value);
  if (options.orientation !== undefined) el.setAttribute('orientation', options.orientation);
  if (options.disabled) el.setAttribute('disabled', '');

  for (const option of opts) {
    const toggle = document.createElement('sb-toggle');
    toggle.setAttribute('value', option.value);
    if (option.disabled) toggle.setAttribute('disabled', '');
    toggle.textContent = option.label;
    el.append(toggle);
  }

  const changes: Array<{ value: string; values: readonly string[] }> = [];
  el.addEventListener('change', () => {
    changes.push({ value: el.value, values: el.values });
  });

  // Root connects (and provides context) before its children in tree order — append the whole subtree.
  document.body.append(el);

  const toggles = Array.from(el.querySelectorAll<HTMLElement>('[role="button"]'));
  return { changes, el, toggles };
}

describe('Toggle — standalone (no ToggleGroup ancestor: self-managed)', () => {
  it('defaults to unpressed: role=button, aria-pressed=false, no :state(on)', () => {
    const { el } = mountToggle();
    expect(el.getAttribute('role')).toBe('button');
    expect(el.getAttribute('aria-pressed')).toBe('false');
    expect(el.hasCustomState('on')).toBe(false);
    // The dual-nature tell: a standalone toggle never resolved group context, so it never registers.
    expect(el.hasAttribute('data-toggle-item')).toBe(false);
  });

  it('the `pressed` attribute controls the initial state', () => {
    const { el } = mountToggle({ pressed: true });
    expect(el.getAttribute('aria-pressed')).toBe('true');
    expect(el.hasCustomState('on')).toBe(true);
  });

  it('click toggles pressed state and emits change', () => {
    const { el, changes } = mountToggle();
    el.click();
    expect(el.getAttribute('aria-pressed')).toBe('true');
    expect(el.hasCustomState('on')).toBe(true);
    expect(changes).toEqual([{ pressed: true }]);

    el.click();
    expect(el.getAttribute('aria-pressed')).toBe('false');
    expect(changes).toEqual([{ pressed: true }, { pressed: false }]);
  });

  it('Enter toggles', () => {
    const { el, changes } = mountToggle();
    key(el, 'Enter');
    expect(el.getAttribute('aria-pressed')).toBe('true');
    expect(changes).toEqual([{ pressed: true }]);
  });

  it('Space toggles', () => {
    const { el, changes } = mountToggle();
    key(el, ' ');
    expect(el.getAttribute('aria-pressed')).toBe('true');
    expect(changes).toEqual([{ pressed: true }]);
  });

  it('the `disabled` property disables a toggle and enables it again', () => {
    const { el } = mountToggle();
    const toggle = el as CompoundHostElement & { disabled: boolean };
    toggle.disabled = true;
    expect(toggle.getAttribute('aria-disabled')).toBe('true');
    toggle.click();
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    toggle.disabled = false;
    toggle.click();
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
  });

  it('a disabled standalone toggle does not toggle on click', () => {
    const { el, changes } = mountToggle({ disabled: true });
    el.click();
    expect(el.getAttribute('aria-pressed')).toBe('false');
    expect(changes).toEqual([]);
    expect(el.getAttribute('tabindex')).toBe('-1');
  });
});

describe('ToggleGroup — parts + context wiring', () => {
  it('the Root provides context so toggles pick up role=button + aria-pressed and register', () => {
    // A full-subtree snapshot proves the wiring — role="toolbar" on the Root, role="button" +
    // aria-pressed="false" + data-toggle-item on each of the three toggles — and that no other
    // attribute is present that a per-attribute assertion would miss.
    const { el } = mountGroup();
    expect(renderSnapshot(el).text()).toMatchInlineSnapshot(`
      "<sb-toggle-group aria-orientation="horizontal" data-aria-defaults="role,toolbar;aria-orientation,horizontal" role="toolbar" type="single">
        <sb-toggle aria-disabled="false" aria-pressed="false" data-aria-defaults="role,button;aria-disabled,false" data-toggle-item="" role="button" tabindex="0" value="left">
          "Left"
        <sb-toggle aria-disabled="false" aria-pressed="false" data-aria-defaults="role,button;aria-disabled,false" data-toggle-item="" role="button" tabindex="-1" value="center">
          "Center"
        <sb-toggle aria-disabled="false" aria-pressed="false" data-aria-defaults="role,button;aria-disabled,false" data-toggle-item="" role="button" tabindex="-1" value="right">
          "Right""
    `);
  });
});

describe('ToggleGroup — `disabled` property', () => {
  it('disables every toggle of the group and enables them again', () => {
    const { el, toggles } = mountGroup();
    el.disabled = true;
    expect(toggles.map((toggle) => toggle.getAttribute('tabindex'))).toEqual(['-1', '-1', '-1']);
    toggles[0]!.click();
    expect(el.value).toBe('');
    el.disabled = false;
    toggles[0]!.click();
    expect(el.value).toBe('left');
  });
});

describe('ToggleGroup — toolbar semantics', () => {
  it('defaults to a horizontal toolbar, and aria-orientation follows the orientation attribute', () => {
    const { el } = mountGroup();
    expect(el.getAttribute('role')).toBe('toolbar');
    expect(el.getAttribute('aria-orientation')).toBe('horizontal');

    el.setAttribute('orientation', 'vertical');
    expect(el.getAttribute('aria-orientation')).toBe('vertical');
    el.removeAttribute('orientation');
    expect(el.getAttribute('aria-orientation')).toBe('horizontal');
  });

  it('an author role wins, across reconnects, and a non-toolbar gets no aria-orientation', () => {
    document.body.innerHTML = `
      <sb-toggle-group aria-label="Alignment" orientation="vertical" role="group">
        <sb-toggle value="left">Left</sb-toggle>
      </sb-toggle-group>`;
    const el = document.body.querySelector('sb-toggle-group') as ToggleGroupElement;
    el.remove();
    document.body.append(el);
    el.setAttribute('orientation', 'horizontal');
    expect(el.getAttribute('role')).toBe('group');
    expect(el.hasAttribute('aria-orientation')).toBe(false);
  });

  it('an authored role="toolbar" still gets aria-orientation', () => {
    document.body.innerHTML = `
      <sb-toggle-group orientation="vertical" role="toolbar"></sb-toggle-group>`;
    const el = document.body.querySelector('sb-toggle-group') as ToggleGroupElement;
    expect(el.getAttribute('aria-orientation')).toBe('vertical');
  });
});

describe('ToggleGroup — type="single" (deselectable)', () => {
  it('pressing one presses it and unpresses the others', () => {
    const { toggles, el } = mountGroup();
    toggles[0]!.click();
    expect(el.value).toBe('left');
    expect(toggles[0]!.getAttribute('aria-pressed')).toBe('true');
    expect(toggles[1]!.getAttribute('aria-pressed')).toBe('false');

    toggles[1]!.click();
    expect(el.value).toBe('center');
    expect(toggles[0]!.getAttribute('aria-pressed')).toBe('false');
    expect(toggles[1]!.getAttribute('aria-pressed')).toBe('true');
  });

  it('pressing the pressed one clears it (deselectable, unlike RadioGroup)', () => {
    const { toggles, el, changes } = mountGroup({ value: 'left' });
    expect(el.value).toBe('left');
    toggles[0]!.click();
    expect(el.value).toBe('');
    expect(toggles[0]!.getAttribute('aria-pressed')).toBe('false');
    expect(changes.at(-1)).toEqual({ value: '', values: [] });
  });

  it('emits change with the newly pressed value', () => {
    const { toggles, changes } = mountGroup();
    toggles[2]!.click();
    expect(changes).toEqual([{ value: 'right', values: ['right'] }]);
  });
});

describe('ToggleGroup — type="multiple"', () => {
  it('toggles are independent — multiple can be pressed at once', () => {
    const { toggles, el } = mountGroup({ type: 'multiple' });
    toggles[0]!.click();
    toggles[2]!.click();
    expect(el.values).toEqual(['left', 'right']);
    expect(toggles[0]!.getAttribute('aria-pressed')).toBe('true');
    expect(toggles[1]!.getAttribute('aria-pressed')).toBe('false');
    expect(toggles[2]!.getAttribute('aria-pressed')).toBe('true');
  });

  it('clicking a pressed toggle un-presses just that one', () => {
    const { toggles, el } = mountGroup({ type: 'multiple' });
    toggles[0]!.click();
    toggles[1]!.click();
    toggles[0]!.click();
    expect(el.values).toEqual(['center']);
  });

  it('emits change with the full pressed array', () => {
    const { toggles, changes } = mountGroup({ type: 'multiple' });
    toggles[0]!.click();
    toggles[1]!.click();
    expect(changes).toEqual([
      { value: 'left', values: ['left'] },
      { value: 'left', values: ['left', 'center'] },
    ]);
  });
});

// Real key presses: only the browser moves focus on Tab, from the tabindexes it finds.
describe('ToggleGroup — one Tab stop while focus moves inside', () => {
  // macOS WebKit's plain Tab skips everything but text fields unless full keyboard access is on.
  const option = server.browser === 'webkit' && server.platform === 'darwin';
  async function tab({ shift = false } = {}): Promise<void> {
    const keys = shift ? '{Shift>}{Tab}{/Shift}' : '{Tab}';
    await userEvent.keyboard(option ? `{Alt>}${keys}{/Alt}` : keys);
  }

  function mountBetween(options: MountGroupOptions = {}): MountedGroup & {
    after: HTMLElement;
    before: HTMLElement;
    stops(): number[];
  } {
    const mounted = mountGroup(options);
    const [before, after] = ['before', 'after'].map((label) => {
      const button = document.createElement('button');
      button.textContent = label;
      return button;
    });
    mounted.el.before(before!);
    mounted.el.after(after!);
    return {
      ...mounted,
      after: after!,
      before: before!,
      stops: () => mounted.toggles.flatMap((t, i) => (t.tabIndex === 0 ? [i] : [])),
    };
  }

  it('ArrowRight, then Shift+Tab, reaches the element before the group', async () => {
    const { before, stops, toggles } = mountBetween();
    toggles[0]!.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(toggles[1]);
    expect(stops()).toEqual([1]);
    await tab({ shift: true });
    expect(document.activeElement).toBe(before);
    // At rest again: Tab enters at the first toggle.
    expect(stops()).toEqual([0]);
    await tab();
    expect(document.activeElement).toBe(toggles[0]);
  });

  it('ArrowLeft off the pressed toggle, then Tab, reaches the element after the group', async () => {
    const { after, stops, toggles } = mountBetween({ value: 'right' });
    toggles[2]!.focus();
    await userEvent.keyboard('{ArrowLeft}');
    expect(document.activeElement).toBe(toggles[1]);
    expect(stops()).toEqual([1]);
    await tab();
    expect(document.activeElement).toBe(after);
    await tab({ shift: true });
    expect(document.activeElement).toBe(toggles[2]);
  });

  it('a click that unpresses keeps the Tab stop on the clicked toggle', async () => {
    const { before, el, stops, toggles } = mountBetween();
    toggles[2]!.style.padding = '10px';
    // Beside the text: after a click on the text of any focusable element, a plain
    // `<div tabindex="0">` included, WebKit's Shift+Tab stays on that element.
    const position = { x: 3, y: 10 };
    await userEvent.click(toggles[2]!, { position });
    expect(el.value).toBe('right');
    await userEvent.click(toggles[2]!, { position });
    expect(el.value).toBe('');
    expect(document.activeElement).toBe(toggles[2]);
    expect(stops()).toEqual([2]);
    await tab({ shift: true });
    expect(document.activeElement).toBe(before);
  });

  it('Home and End carry the Tab stop along', async () => {
    const { stops, toggles } = mountBetween({ value: 'center' });
    toggles[1]!.focus();
    await userEvent.keyboard('{End}');
    expect(stops()).toEqual([2]);
    await userEvent.keyboard('{Home}');
    expect(stops()).toEqual([0]);
  });

  it('a focused toggle that is disabled or removed gives the Tab stop back', () => {
    const { stops, toggles } = mountBetween({ value: 'right' });
    toggles[1]!.focus();
    expect(stops()).toEqual([1]);
    toggles[1]!.setAttribute('disabled', '');
    expect(stops()).toEqual([2]);
    toggles[1]!.removeAttribute('disabled');
    expect(stops()).toEqual([1]);
    toggles[1]!.remove();
    expect([0, 2].map((i) => toggles[i]!.tabIndex)).toEqual([-1, 0]);
  });
});

describe('ToggleGroup — roving tabindex', () => {
  it('with nothing pressed, the first enabled toggle is the sole tab stop', () => {
    const { toggles } = mountGroup();
    expect(toggles[0]!.getAttribute('tabindex')).toBe('0');
    expect(toggles[1]!.getAttribute('tabindex')).toBe('-1');
    expect(toggles[2]!.getAttribute('tabindex')).toBe('-1');
  });

  it('skips a disabled first item — the first ENABLED toggle becomes the tab stop', () => {
    const { toggles } = mountGroup({
      options: [
        { disabled: true, label: 'Left', value: 'left' },
        { label: 'Center', value: 'center' },
        { label: 'Right', value: 'right' },
      ],
    });
    expect(toggles[0]!.getAttribute('tabindex')).toBe('-1');
    expect(toggles[1]!.getAttribute('tabindex')).toBe('0');
    expect(toggles[2]!.getAttribute('tabindex')).toBe('-1');
  });

  it('the pressed toggle becomes the sole tab stop', () => {
    const { toggles } = mountGroup({ value: 'center' });
    expect(toggles[0]!.getAttribute('tabindex')).toBe('-1');
    expect(toggles[1]!.getAttribute('tabindex')).toBe('0');
    expect(toggles[2]!.getAttribute('tabindex')).toBe('-1');
  });
  const tabindexes = (el: HTMLElement): Array<string | null> =>
    Array.from(el.querySelectorAll('[role="button"]'), (t) => t.getAttribute('tabindex'));

  it('an unmatched value leaves the first enabled toggle as the Tab stop', () => {
    const { el } = mountGroup({ value: 'justify' });
    expect(tabindexes(el)).toEqual(['0', '-1', '-1']);
  });

  it('removing the pressed toggle moves the Tab stop to the first enabled toggle', () => {
    const { el, toggles } = mountGroup({ value: 'center' });
    expect(tabindexes(el)).toEqual(['-1', '0', '-1']);
    toggles[1]!.remove();
    expect(tabindexes(el)).toEqual(['0', '-1']);
  });

  it('a disabled pressed toggle hands the Tab stop to the first enabled toggle', () => {
    const { el } = mountGroup({
      value: 'left',
      options: [
        { disabled: true, label: 'Left', value: 'left' },
        { label: 'Center', value: 'center' },
      ],
    });
    expect(tabindexes(el)).toEqual(['-1', '0']);
  });

  it('multiple mode keeps the Tab stop on the first pressed toggle in DOM order', () => {
    const { el, toggles } = mountGroup({ type: 'multiple' });
    toggles[2]!.click();
    toggles[1]!.click();
    expect(tabindexes(el)).toEqual(['-1', '0', '-1']);
  });

  it('a group with no enabled toggle has no Tab stop', () => {
    const { el } = mountGroup({
      value: 'zzz',
      options: [
        { disabled: true, label: 'Left', value: 'left' },
        { disabled: true, label: 'Right', value: 'right' },
      ],
    });
    expect(tabindexes(el)).toEqual(['-1', '-1']);
  });

  it('toggles registering one at a time end with the Tab stop on the pressed toggle', () => {
    const el = document.createElement('sb-toggle-group');
    el.setAttribute('type', 'single');
    el.setAttribute('value', 'c');
    document.body.append(el);
    for (const value of ['a', 'b', 'c']) {
      const toggle = document.createElement('sb-toggle');
      toggle.setAttribute('value', value);
      el.append(toggle);
    }
    expect(tabindexes(el)).toEqual(['-1', '-1', '0']);
  });
});

describe('ToggleGroup — arrow keys move focus only (APG toolbar, not RadioGroup)', () => {
  it('ArrowRight moves focus to the next toggle, wrapping — without pressing it', () => {
    const { toggles, el } = mountGroup();
    toggles[0]!.focus();
    key(toggles[0]!, 'ArrowRight');
    expect(document.activeElement).toBe(toggles[1]);
    expect(el.value).toBe(''); // focus moved; nothing pressed

    key(toggles[1]!, 'ArrowRight');
    key(toggles[2]!, 'ArrowRight'); // wraps to the first
    expect(document.activeElement).toBe(toggles[0]);
  });

  it('ArrowLeft moves focus to the previous toggle, wrapping at the start', () => {
    const { toggles } = mountGroup();
    toggles[0]!.focus();
    key(toggles[0]!, 'ArrowLeft'); // wraps to the last
    expect(document.activeElement).toBe(toggles[2]);

    key(toggles[2]!, 'ArrowLeft');
    expect(document.activeElement).toBe(toggles[1]);
  });

  it('a horizontal group (the default) leaves ArrowUp and ArrowDown to the page', () => {
    for (const orientation of [undefined, 'horizontal'] as const) {
      const { toggles } = mountGroup(orientation === undefined ? {} : { orientation });
      toggles[0]!.focus();
      expect(key(toggles[0]!, 'ArrowDown').defaultPrevented).toBe(false);
      expect(key(toggles[0]!, 'ArrowUp').defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(toggles[0]);
      expect(key(toggles[0]!, 'ArrowRight').defaultPrevented).toBe(true);
      document.body.replaceChildren();
    }
  });

  it('a vertical group moves on ArrowDown and ArrowUp and leaves ArrowLeft and ArrowRight alone', () => {
    const { el, toggles } = mountGroup({ orientation: 'vertical' });
    expect(el.orientation).toBe('vertical');
    toggles[0]!.focus();
    expect(key(toggles[0]!, 'ArrowDown').defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(toggles[1]);
    key(toggles[1]!, 'ArrowDown');
    key(toggles[2]!, 'ArrowDown'); // wraps to the first
    expect(document.activeElement).toBe(toggles[0]);
    expect(key(toggles[0]!, 'ArrowUp').defaultPrevented).toBe(true); // wraps to the last
    expect(document.activeElement).toBe(toggles[2]);

    expect(key(toggles[2]!, 'ArrowLeft').defaultPrevented).toBe(false);
    expect(key(toggles[2]!, 'ArrowRight').defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(toggles[2]);
  });

  it('an unknown orientation value is horizontal', () => {
    const { el } = mountGroup({ orientation: 'diagonal' as 'vertical' });
    expect(el.orientation).toBe('horizontal');
  });

  it('a held Enter or Space toggles once: auto-repeat keydowns are swallowed', () => {
    const { changes, toggles } = mountGroup({ type: 'multiple' });
    for (const k of ['Enter', ' ']) {
      changes.length = 0;
      key(toggles[1]!, k);
      expect(key(toggles[1]!, k, { repeat: true }).defaultPrevented).toBe(true);
      key(toggles[1]!, k, { repeat: true });
      expect(changes).toHaveLength(1);
      key(toggles[1]!, k); // a fresh press toggles again
      expect(changes).toHaveLength(2);
    }
  });

  it('a held Enter or Space on a standalone toggle toggles once', () => {
    for (const k of ['Enter', ' ']) {
      const { changes, el } = mountToggle();
      key(el, k);
      key(el, k, { repeat: true });
      key(el, k, { repeat: true });
      expect(changes).toEqual([{ pressed: true }]);
      expect(el.getAttribute('aria-pressed')).toBe('true');
      document.body.replaceChildren();
    }
  });

  it('Home/End move focus to the first/last enabled toggle', () => {
    const { toggles } = mountGroup();
    toggles[1]!.focus();
    key(toggles[1]!, 'End');
    expect(document.activeElement).toBe(toggles[2]);
    key(toggles[2]!, 'Home');
    expect(document.activeElement).toBe(toggles[0]);
  });

  it('skips disabled toggles during arrow navigation', () => {
    const { toggles } = mountGroup({
      options: [
        { label: 'Left', value: 'left' },
        { disabled: true, label: 'Center', value: 'center' },
        { label: 'Right', value: 'right' },
      ],
    });
    toggles[0]!.focus();
    key(toggles[0]!, 'ArrowRight'); // skip disabled Center -> Right
    expect(document.activeElement).toBe(toggles[2]);
  });

  it('arrows from a focused disabled toggle go to its enabled neighbours (#930)', async () => {
    const { toggles } = mountGroup({
      options: ['a', 'b', 'c', 'd'].map((value) => ({
        disabled: value === 'c',
        label: `Option ${value}`,
        value,
      })),
    });
    for (const [arrow, target] of [
      ['{ArrowRight}', 3],
      ['{ArrowLeft}', 1],
    ] as const) {
      await userEvent.click(toggles[2]!, { force: true });
      expect(document.activeElement).toBe(toggles[2]);
      await userEvent.keyboard(arrow);
      expect(document.activeElement).toBe(toggles[target]);
    }
  });
});

describe('ToggleGroup — Enter/Space toggles the FOCUSED item', () => {
  it('Enter presses the focused toggle and emits change', () => {
    const { toggles, el, changes } = mountGroup();
    toggles[1]!.focus();
    key(toggles[1]!, 'Enter');
    expect(el.value).toBe('center');
    expect(changes).toEqual([{ value: 'center', values: ['center'] }]);
  });

  it('Space on a disabled toggle does not press it', () => {
    const { toggles, el } = mountGroup({
      options: [
        { label: 'Left', value: 'left' },
        { disabled: true, label: 'Center', value: 'center' },
      ],
    });
    key(toggles[1]!, ' ');
    expect(el.value).toBe('');
  });
});

describe('ToggleGroup — pointer selection', () => {
  it('clicking a disabled toggle does nothing', () => {
    const { toggles, el } = mountGroup({
      options: [
        { label: 'Left', value: 'left' },
        { disabled: true, label: 'Center', value: 'center' },
      ],
    });
    toggles[1]!.click();
    expect(el.value).toBe('');
  });
});

describe('ToggleGroup — group disabled', () => {
  it('a disabled group ignores arrow keys and click on its toggles', () => {
    const { toggles, el } = mountGroup({ disabled: true });
    toggles[0]!.focus();
    key(toggles[0]!, 'ArrowRight');
    expect(el.value).toBe('');
    toggles[0]!.click();
    expect(el.value).toBe('');
  });
});

describe('ToggleGroup — isolation', () => {
  it('two independent groups do not share pressed state', () => {
    const first = mountGroup();
    const second = mountGroup();
    first.toggles[0]!.click();
    expect(first.el.value).toBe('left');
    expect(second.el.value).toBe('');
  });
});

// Every toggle (standalone and grouped — the dual-nature part) must expose `aria-disabled`,
// not just `data-disabled`: axe-core (and every AT) reads the ARIA attribute, not a `data-*` styling
// hook, to know an element is inactive.
describe('Toggle/ToggleGroup — aria-disabled', () => {
  it('a standalone toggle carries aria-disabled="false" when enabled, "true" when disabled', () => {
    const enabled = mountToggle();
    expect(enabled.el.getAttribute('aria-disabled')).toBe('false');

    const disabled = mountToggle({ disabled: true });
    expect(disabled.el.getAttribute('aria-disabled')).toBe('true');
  });

  it('an own-disabled grouped toggle carries aria-disabled="true"; its enabled siblings carry "false"', () => {
    const { toggles } = mountGroup({
      options: [
        { disabled: true, label: 'Left', value: 'left' },
        { label: 'Center', value: 'center' },
      ],
    });
    expect(toggles[0]!.getAttribute('aria-disabled')).toBe('true');
    expect(toggles[1]!.getAttribute('aria-disabled')).toBe('false');
  });

  it('a disabled group propagates aria-disabled="true" to every toggle, even ones with no own `disabled`', () => {
    const { toggles } = mountGroup({ disabled: true });
    for (const toggle of toggles) {
      expect(toggle.getAttribute('aria-disabled')).toBe('true');
    }
  });

  it('re-enabling the GROUP clears aria-disabled back to "false" on items with no own `disabled`', () => {
    // Root-disabled precedence: re-enabling the group clears aria-disabled on toggles with no own
    // `disabled`. Live mutation of a part's own `disabled` is covered in the "a part's own
    // `disabled` attribute is reactive" block below.
    const { toggles, el } = mountGroup({ disabled: true });
    for (const toggle of toggles) expect(toggle.getAttribute('aria-disabled')).toBe('true');
    el.removeAttribute('disabled');
    for (const toggle of toggles) expect(toggle.getAttribute('aria-disabled')).toBe('false');
  });

  it('rejects pointer activation on an aria-disabled standalone toggle', () => {
    const { el, changes } = mountToggle({ disabled: true });
    expect(el.getAttribute('aria-disabled')).toBe('true');
    el.click();
    expect(changes).toEqual([]);
  });

  it('rejects keyboard activation (Enter) on an aria-disabled grouped toggle', () => {
    const { toggles, el } = mountGroup({
      options: [
        { label: 'Left', value: 'left' },
        { disabled: true, label: 'Center', value: 'center' },
      ],
    });
    key(toggles[1]!, 'Enter');
    expect(el.value).toBe('');
  });
});

describe('ToggleGroup — attribute order never changes the authored mode/value pair', () => {
  const MARKUP = (attrs: string): string =>
    `<sb-toggle-group ${attrs}><sb-toggle value="a">A</sb-toggle><sb-toggle value="b">B</sb-toggle></sb-toggle-group>`;
  const pressedOf = (root: ParentNode): string[] =>
    Array.from(root.querySelectorAll('sb-toggle')).map((t) => t.getAttribute('aria-pressed') ?? '');

  it.each([
    ['value before type', 'value="a,b" type="multiple"'],
    ['type before value', 'type="multiple" value="a,b"'],
  ])(
    'already-registered construction from parsed markup presses both items: %s ',
    (_label, attrs) => {
      document.body.innerHTML = MARKUP(attrs);
      const el = document.body.querySelector('sb-toggle-group') as ToggleGroupElement;
      expect(pressedOf(el)).toEqual(['true', 'true']);
      expect(el.values).toEqual(['a', 'b']);
    }
  );

  it.each([
    ['value before type', 'value="a,b" type="multiple"'],
    ['type before value', 'type="multiple" value="a,b"'],
  ])('upgrade of pre-existing (inert) markup presses both items: %s ', (_label, attrs) => {
    // Template content lives in an inert document with no registry: the elements upgrade only when
    // adopted into the live document, with attribute callbacks replayed in authored order.
    const template = document.createElement('template');
    template.innerHTML = MARKUP(attrs);
    document.body.append(template.content);
    const el = document.body.querySelector('sb-toggle-group') as ToggleGroupElement;
    expect(pressedOf(el)).toEqual(['true', 'true']);
    expect(el.values).toEqual(['a', 'b']);
  });

  it('setting `value` before `type` through DOM APIs on a connected group presses both items', () => {
    document.body.innerHTML = MARKUP('');
    const el = document.body.querySelector('sb-toggle-group') as ToggleGroupElement;
    el.setAttribute('value', 'a,b');
    el.setAttribute('type', 'multiple');
    expect(pressedOf(el)).toEqual(['true', 'true']);
    expect(el.values).toEqual(['a', 'b']);
  });

  it('setting `value` before `type` on a detached element, then connecting, presses both items', () => {
    const el = document.createElement('sb-toggle-group') as ToggleGroupElement;
    el.setAttribute('value', 'a,b');
    el.setAttribute('type', 'multiple');
    for (const v of ['a', 'b']) {
      const toggle = document.createElement('sb-toggle');
      toggle.setAttribute('value', v);
      el.append(toggle);
    }
    document.body.append(el);
    expect(pressedOf(el)).toEqual(['true', 'true']);
  });

  it('single mode keeps the literal comma value and empty value stays empty', () => {
    document.body.innerHTML = MARKUP('value="a,b"');
    const el = document.body.querySelector('sb-toggle-group') as ToggleGroupElement;
    expect(el.value).toBe('a,b');
    expect(pressedOf(el)).toEqual(['false', 'false']);
    el.setAttribute('value', '');
    expect(el.values).toEqual([]);
    el.setAttribute('type', 'multiple');
    expect(el.values).toEqual([]);
  });

  it('a type change does not clobber state the user already changed, and reconciliation emits no change', () => {
    document.body.innerHTML = MARKUP('value="a,b"');
    const el = document.body.querySelector('sb-toggle-group') as ToggleGroupElement;
    const changes: unknown[] = [];
    el.addEventListener('change', (event) => changes.push(event));
    el.setAttribute('type', 'multiple');
    expect(el.values).toEqual(['a', 'b']);
    expect(changes).toEqual([]);
    // User press replaces the attribute-derived set; a later mode flip must leave it alone.
    (el.querySelectorAll('sb-toggle')[0] as HTMLElement).click();
    expect(el.values).toEqual(['b']);
    expect(changes).toHaveLength(1);
    el.setAttribute('type', 'multiple');
    el.removeAttribute('type');
    el.setAttribute('type', 'multiple');
    expect(el.values).toEqual(['b']);
    expect(changes).toHaveLength(1);
  });
});

describe("ToggleGroup — a part's own `disabled` attribute is reactive", () => {
  const tabOrder = (): HTMLElement[] =>
    Array.from(document.body.querySelectorAll<HTMLElement>('button, [tabindex]')).filter(
      (node) => node.tabIndex >= 0
    );
  const tabIndexes = (toggles: readonly HTMLElement[]): number[] =>
    toggles.map((toggle) => toggle.tabIndex);
  const customDisabled = (toggle: HTMLElement): boolean =>
    (toggle as CompoundHostElement).hasCustomState('disabled');

  it('toggling a grouped part `disabled` both directions updates aria-disabled and:state(disabled) immediately', () => {
    const { toggles } = mountGroup({
      options: [
        { disabled: true, label: 'Left', value: 'left' },
        { label: 'Center', value: 'center' },
      ],
    });
    expect(toggles[0]!.getAttribute('aria-disabled')).toBe('true');
    expect(customDisabled(toggles[0]!)).toBe(true);
    toggles[0]!.removeAttribute('disabled');
    expect(toggles[0]!.getAttribute('aria-disabled')).toBe('false');
    expect(customDisabled(toggles[0]!)).toBe(false);
    toggles[1]!.setAttribute('disabled', '');
    expect(toggles[1]!.getAttribute('aria-disabled')).toBe('true');
    expect(customDisabled(toggles[1]!)).toBe(true);
  });

  it('toggling a standalone toggle `disabled` updates aria-disabled, state and tabindex immediately', () => {
    const { el } = mountToggle();
    expect(el.getAttribute('aria-disabled')).toBe('false');
    el.setAttribute('disabled', '');
    expect(el.getAttribute('aria-disabled')).toBe('true');
    expect(el.hasCustomState('disabled')).toBe(true);
    expect(el.tabIndex).toBe(-1);
    el.removeAttribute('disabled');
    expect(el.getAttribute('aria-disabled')).toBe('false');
    expect(el.hasCustomState('disabled')).toBe(false);
    expect(el.tabIndex).toBe(0);
  });

  it('all-disabled → enabled yields exactly one tab stop; enabling just one makes it the stop', () => {
    const { toggles } = mountGroup({
      options: [
        { disabled: true, label: 'Left', value: 'left' },
        { disabled: true, label: 'Center', value: 'center' },
        { disabled: true, label: 'Right', value: 'right' },
      ],
    });
    expect(tabIndexes(toggles)).toEqual([-1, -1, -1]);
    toggles[1]!.removeAttribute('disabled');
    expect(tabIndexes(toggles)).toEqual([-1, 0, -1]);
    toggles[0]!.removeAttribute('disabled');
    toggles[2]!.removeAttribute('disabled');
    expect(tabIndexes(toggles)).toEqual([0, -1, -1]);
  });

  it('disabling the tab-stop toggle moves the stop to the next enabled toggle', () => {
    const { toggles } = mountGroup();
    expect(tabIndexes(toggles)).toEqual([0, -1, -1]);
    toggles[0]!.setAttribute('disabled', '');
    expect(tabIndexes(toggles)).toEqual([-1, 0, -1]);
  });

  it('disabling the PRESSED toggle hands the tab stop to an enabled toggle', () => {
    const { toggles } = mountGroup({ value: 'center' });
    expect(tabIndexes(toggles)).toEqual([-1, 0, -1]);
    toggles[1]!.setAttribute('disabled', '');
    expect(tabIndexes(toggles)).toEqual([0, -1, -1]);
  });

  it('a newly disabled toggle is skipped by arrow-key focus movement', () => {
    const { toggles } = mountGroup();
    toggles[1]!.setAttribute('disabled', '');
    toggles[0]!.focus();
    key(toggles[0]!, 'ArrowRight');
    expect(document.activeElement).toBe(toggles[2]);
  });

  it('Tab from a preceding button enters a group whose toggles were all enabled later', () => {
    const before = document.createElement('button');
    document.body.append(before);
    const { toggles } = mountGroup({
      options: [
        { disabled: true, label: 'Left', value: 'left' },
        { disabled: true, label: 'Center', value: 'center' },
      ],
    });
    expect(tabOrder()).toEqual([before]);
    for (const toggle of toggles) toggle.removeAttribute('disabled');
    expect(tabOrder()).toEqual([before, toggles[0]]);
    toggles[0]!.focus();
    expect(document.activeElement).toBe(toggles[0]);
  });

  it('a toggle disabled after enabling cannot activate or emit change; root-disabled still wins', () => {
    const { toggles, el, changes } = mountGroup();
    toggles[1]!.setAttribute('disabled', '');
    toggles[1]!.click();
    key(toggles[1]!, 'Enter');
    expect(el.values).toEqual([]);
    expect(changes).toEqual([]);
    el.setAttribute('disabled', '');
    toggles[2]!.removeAttribute('disabled');
    expect(toggles[2]!.getAttribute('aria-disabled')).toBe('true');
    toggles[2]!.click();
    expect(changes).toEqual([]);
    el.removeAttribute('disabled');
    expect(toggles[2]!.getAttribute('aria-disabled')).toBe('false');
    expect(toggles[1]!.getAttribute('aria-disabled')).toBe('true');
  });
});

const press = (target: HTMLElement, k: string): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: k });
  target.dispatchEvent(event);
  return event;
};

const NESTED_KEYS = [
  ' ',
  'Enter',
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End',
];

describe('ToggleGroup — keys from nested controls', () => {
  it('keys from a nested text input are left alone (not default-prevented, selection and focus unchanged)', () => {
    const { el, changes } = mountGroup({ value: 'left' });
    const input = document.createElement('input');
    el.append(input);
    input.focus();
    for (const k of NESTED_KEYS) expect(press(input, k).defaultPrevented, k).toBe(false);
    expect(el.value).toBe('left');
    expect(changes).toEqual([]);
    expect(document.activeElement).toBe(input);
  });

  it.each(['textarea', 'select', 'div'])('keys from a nested %s are left alone', (tag) => {
    const { el, changes } = mountGroup({ value: 'left' });
    const nested = document.createElement(tag);
    if (tag === 'div') nested.setAttribute('contenteditable', 'true');
    nested.setAttribute('tabindex', '0');
    el.append(nested);
    nested.focus();
    for (const k of NESTED_KEYS) expect(press(nested, k).defaultPrevented, k).toBe(false);
    expect(el.value).toBe('left');
    expect(changes).toEqual([]);
    expect(document.activeElement).toBe(nested);
  });

  it('Space and Enter on a nested button outside any toggle are not cancelled', () => {
    const { el, changes } = mountGroup();
    const button = document.createElement('button');
    el.append(button);
    expect(press(button, ' ').defaultPrevented).toBe(false);
    expect(press(button, 'Enter').defaultPrevented).toBe(false);
    expect(changes).toEqual([]);
  });

  it('a key whose target is a descendant inside a toggle still resolves to that toggle', () => {
    const { el, toggles } = mountGroup();
    const icon = document.createElement('span');
    toggles[0]!.append(icon);
    toggles[0]!.focus();
    expect(press(icon, 'ArrowRight').defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(toggles[1]);
    expect(press(icon, 'Home').defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(toggles[0]);
    expect(press(icon, ' ').defaultPrevented).toBe(true);
    expect(el.value).toBe('left');
  });

  it('arrows from a toggle still skip disabled toggles and honor dir=rtl', () => {
    const { el, toggles } = mountGroup({
      options: [
        { label: 'Left', value: 'left' },
        { disabled: true, label: 'Center', value: 'center' },
        { label: 'Right', value: 'right' },
      ],
    });
    el.setAttribute('dir', 'rtl');
    toggles[0]!.focus();
    expect(press(toggles[0]!, 'ArrowLeft').defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(toggles[2]);
    press(toggles[2]!, 'ArrowRight');
    expect(document.activeElement).toBe(toggles[0]);
  });
});

/** A minimal form-associated custom element: the platform's marker is the static `formAssociated`. */
class NestedFormControl extends HTMLElement {
  public static readonly formAssociated = true;
}
customElements.define('zz-toggle-nested-form-control', NestedFormControl);

const EDITABLE_KINDS = ['input', 'textarea', 'select', 'contenteditable', 'form-associated'];

/** A focusable editable control of `kind`. */
function editableControl(kind: string): HTMLElement {
  if (kind === 'contenteditable') {
    const region = document.createElement('div');
    region.setAttribute('contenteditable', 'true');
    region.tabIndex = 0;
    return region;
  }
  if (kind === 'form-associated') {
    const control = document.createElement('zz-toggle-nested-form-control');
    control.tabIndex = 0;
    return control;
  }
  return document.createElement(kind);
}

describe('ToggleGroup — editable controls nested inside a toggle', () => {
  it.each(EDITABLE_KINDS)(
    'keys from a %s inside a toggle are left to it (not default-prevented, pressed set and focus unchanged)',
    (kind) => {
      const { el, changes, toggles } = mountGroup({ value: 'left' });
      const control = editableControl(kind);
      toggles[1]!.append(control);
      control.focus();
      for (const k of NESTED_KEYS) expect(press(control, k).defaultPrevented, k).toBe(false);
      expect(el.value).toBe('left');
      expect(changes).toEqual([]);
      expect(document.activeElement).toBe(control);
    }
  );

  it.each(EDITABLE_KINDS)(
    'a click on a %s inside a toggle neither toggles it nor takes focus from the control',
    (kind) => {
      const { el, changes, toggles } = mountGroup({ value: 'left' });
      const control = editableControl(kind);
      toggles[1]!.append(control);
      control.focus();
      control.click();
      expect(el.value).toBe('left');
      expect(changes).toEqual([]);
      expect(document.activeElement).toBe(control);
    }
  );

  it('a key or click on a node inside the nested control is left to the control too', () => {
    const { el, changes, toggles } = mountGroup({ value: 'left' });
    const region = editableControl('contenteditable');
    const word = document.createElement('b');
    region.append(word);
    toggles[1]!.append(region);
    region.focus();
    expect(press(word, 'Enter').defaultPrevented).toBe(false);
    expect(press(word, 'End').defaultPrevented).toBe(false);
    word.click();
    expect(el.value).toBe('left');
    expect(changes).toEqual([]);
  });

  it('a click elsewhere in a toggle that holds a control still toggles it', () => {
    const { el, toggles } = mountGroup({ value: 'left' });
    toggles[1]!.append(editableControl('input'));
    const label = document.createElement('span');
    toggles[1]!.append(label);
    label.click();
    expect(el.value).toBe('center');
    expect(document.activeElement).toBe(toggles[1]);
  });

  it.each(EDITABLE_KINDS)(
    'a standalone toggle leaves the keys and clicks of a %s inside it to that control',
    (kind) => {
      const { el, changes } = mountToggle();
      const control = editableControl(kind);
      el.append(control);
      control.focus();
      expect(press(control, ' ').defaultPrevented).toBe(false);
      expect(press(control, 'Enter').defaultPrevented).toBe(false);
      control.click();
      expect(el.getAttribute('aria-pressed')).toBe('false');
      expect(changes).toEqual([]);
      expect(document.activeElement).toBe(control);
    }
  );
});
