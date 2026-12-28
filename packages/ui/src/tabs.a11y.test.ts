import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { TabsElement, type TabSpec } from './tabs.js';

beforeAll(() => {
  if (!customElements.get('sb-tabs')) {
    customElements.define('sb-tabs', TabsElement);
  }
});

afterEach(() => {
  document.body.replaceChildren();
});

const BASE_TABS: readonly TabSpec[] = [
  { ariaControls: 'panel-one', content: 'One', testId: 'tab.one', value: 'one' },
  { ariaControls: 'panel-two', content: 'Two', testId: 'tab.two', value: 'two' },
  { ariaControls: 'panel-three', content: 'Three', testId: 'tab.three', value: 'three' },
];

interface Mounted {
  buttons: HTMLButtonElement[];
  el: TabsElement;
  onChange: ReturnType<typeof vi.fn>;
}

/** `el`, set up before it enters `parent`, reporting each `change` to `onChange`. */
function setUp(
  parent: Element,
  options: Partial<Pick<TabsElement, 'orientation' | 'tabs' | 'value'>> = {}
): Omit<Mounted, 'buttons'> {
  const el = document.createElement('sb-tabs');
  const onChange = vi.fn();
  Object.assign(el, { tabs: BASE_TABS, value: 'one', ...options });
  el.addEventListener('change', () => onChange(el.value));
  parent.append(el);
  return { el, onChange };
}

function mount(options: Parameters<typeof setUp>[1] = {}): Mounted {
  const { el, onChange } = setUp(document.body, options);
  const buttons = Array.from(el.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
  if (buttons.length === 0) throw new Error('sb-tabs buttons not rendered');
  return { buttons, el, onChange };
}

const key = (target: HTMLElement, k: string): void =>
  void target.dispatchEvent(
    new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: k })
  );

const byValue = (buttons: HTMLButtonElement[], value: string): HTMLButtonElement => {
  const btn = buttons.find((b) => b.dataset.tabValue === value);
  if (!btn) throw new Error(`no tab button for value "${value}"`);
  return btn;
};

describe('TabsElement a11y', () => {
  it('renders role="tablist" containing role="tab" buttons with correct aria-selected/aria-controls/tabindex', () => {
    const { el, buttons } = mount({ value: 'two' });
    const tablist = el.querySelector('[role="tablist"]');
    expect(tablist).not.toBeNull();
    expect(buttons).toHaveLength(3);
    expect(tablist!.contains(buttons[0]!)).toBe(true);

    const one = byValue(buttons, 'one');
    const two = byValue(buttons, 'two');
    const three = byValue(buttons, 'three');

    expect(one).toHaveAttribute('aria-selected', 'false');
    expect(two).toHaveAttribute('aria-selected', 'true');
    expect(three).toHaveAttribute('aria-selected', 'false');

    expect(one).toHaveAttribute('tabindex', '-1');
    expect(two).toHaveAttribute('tabindex', '0');
    expect(three).toHaveAttribute('tabindex', '-1');

    expect(one).toHaveAttribute('aria-controls', 'panel-one');
    expect(two).toHaveAttribute('aria-controls', 'panel-two');
    expect(three).toHaveAttribute('aria-controls', 'panel-three');
  });

  // Orientation defaults to 'horizontal'. Left/Right are the navigation keys; Up/Down are not this
  // primitive's keys at all in this orientation (AC 1). See the "unrelated arrow keys" tests below
  // for the flip side of this assertion.
  it('ArrowRight moves to the next tab (horizontal, default orientation) and wraps past the last tab to the first', () => {
    const { buttons, onChange } = mount({ value: 'one' });
    key(byValue(buttons, 'two'), 'ArrowRight');
    expect(onChange).toHaveBeenLastCalledWith('three');
    key(byValue(buttons, 'three'), 'ArrowRight');
    expect(onChange).toHaveBeenLastCalledWith('one');
  });

  it('ArrowLeft moves to the previous tab (horizontal, default orientation) and wraps past the first tab to the last', () => {
    const { buttons, onChange } = mount({ value: 'two' });
    key(byValue(buttons, 'two'), 'ArrowLeft');
    expect(onChange).toHaveBeenLastCalledWith('one');
    key(byValue(buttons, 'one'), 'ArrowLeft');
    expect(onChange).toHaveBeenLastCalledWith('three');
  });

  // AC 1: "unrelated arrow keys are not intercepted". In horizontal orientation, Up/Down must be
  // untouched (no selection change and no preventDefault, so the browser's own default, e.g. page
  // scroll, still runs).
  it('does not intercept ArrowUp/ArrowDown in horizontal (default) orientation', () => {
    const { buttons, onChange } = mount({ value: 'two' });
    const two = byValue(buttons, 'two');
    const downEvent = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'ArrowDown',
    });
    two.dispatchEvent(downEvent);
    expect(onChange).not.toHaveBeenCalled();
    expect(downEvent.defaultPrevented).toBe(false);

    const upEvent = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'ArrowUp',
    });
    two.dispatchEvent(upEvent);
    expect(onChange).not.toHaveBeenCalled();
    expect(upEvent.defaultPrevented).toBe(false);
  });

  // AC 1 flip side: in vertical orientation, Down/Up navigate and Left/Right are untouched.
  it('vertical orientation: ArrowDown/ArrowUp navigate (with wrap) and ArrowLeft/ArrowRight are not intercepted', () => {
    const { buttons, onChange } = mount({ orientation: 'vertical', value: 'two' });
    key(byValue(buttons, 'two'), 'ArrowDown');
    expect(onChange).toHaveBeenLastCalledWith('three');
    key(byValue(buttons, 'three'), 'ArrowDown');
    expect(onChange).toHaveBeenLastCalledWith('one');

    key(byValue(buttons, 'one'), 'ArrowUp');
    expect(onChange).toHaveBeenLastCalledWith('three');

    onChange.mockClear();
    const three = byValue(buttons, 'three');
    const rightEvent = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'ArrowRight',
    });
    three.dispatchEvent(rightEvent);
    expect(onChange).not.toHaveBeenCalled();
    expect(rightEvent.defaultPrevented).toBe(false);

    const leftEvent = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'ArrowLeft',
    });
    three.dispatchEvent(leftEvent);
    expect(onChange).not.toHaveBeenCalled();
    expect(leftEvent.defaultPrevented).toBe(false);
  });

  // AC 2: aria-orientation is emitted for vertical (a real requirement per APG) but omitted for the
  // implicit-default horizontal orientation (avoids redundant/noisy markup).
  it('emits aria-orientation="vertical" only for vertical orientation; omits it for horizontal (implicit default)', () => {
    const horizontal = mount({ value: 'one' });
    expect(horizontal.el.querySelector('[role="tablist"]')).not.toHaveAttribute('aria-orientation');

    document.body.replaceChildren();
    const vertical = mount({ orientation: 'vertical', value: 'one' });
    expect(vertical.el.querySelector('[role="tablist"]')).toHaveAttribute(
      'aria-orientation',
      'vertical'
    );
  });

  it('Home jumps to the first tab and End jumps to the last tab, from any tab', () => {
    const { buttons, onChange } = mount({ value: 'two' });
    key(byValue(buttons, 'two'), 'End');
    expect(onChange).toHaveBeenLastCalledWith('three');
    key(byValue(buttons, 'two'), 'Home');
    expect(onChange).toHaveBeenLastCalledWith('one');
  });

  it('Enter and Space select the focused tab, and report nothing when it is selected', () => {
    const { buttons, onChange } = mount({ value: 'two' });
    key(byValue(buttons, 'two'), 'Enter');
    key(byValue(buttons, 'two'), ' ');
    expect(onChange).not.toHaveBeenCalled();
    key(byValue(buttons, 'three'), 'Enter');
    key(byValue(buttons, 'one'), ' ');
    expect(onChange.mock.calls).toEqual([['three'], ['one']]);
  });

  it('preventDefault is called for handled navigation keys', () => {
    const { buttons } = mount({ value: 'one' });
    const event = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'ArrowRight',
    });
    byValue(buttons, 'one').dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it('moves DOM focus to the newly-active tab after a keyboard selection change', () => {
    const { buttons } = mount({ value: 'one' });
    key(byValue(buttons, 'one'), 'ArrowRight');
    expect(document.activeElement).toBe(byValue(buttons, 'two'));
  });

  it('fires input, then change, from the tag once its value is the clicked one', () => {
    const { buttons, el } = mount({ value: 'one' });
    const heard: string[] = [];
    for (const type of ['input', 'change']) {
      el.addEventListener(type, (event) => {
        heard.push(`${event.type} ${(event.target as TabsElement).value}`);
      });
    }
    byValue(buttons, 'three').click();
    expect(heard).toEqual(['input three', 'change three']);
  });

  it('takes its default from the value attribute, also written as HTML', async () => {
    document.body.innerHTML = '<sb-tabs value="two" label="Sections"></sb-tabs>';
    const el = document.body.querySelector('sb-tabs')!;
    el.tabs = BASE_TABS;
    await el.updateComplete;
    expect(el.value).toBe('two');
    expect(el.defaultValue).toBe('two');
    expect(el.querySelector('[role="tablist"]')).toHaveAttribute('aria-label', 'Sections');
    expect(el.querySelector('[aria-selected="true"]')!.textContent.trim()).toBe('Two');
  });

  it("fires change with the clicked tab's value", () => {
    const { buttons, onChange } = mount({ value: 'one' });
    byValue(buttons, 'three').click();
    expect(onChange).toHaveBeenCalledWith('three');
  });

  it('a disabled tab is not selectable via click', () => {
    const tabs: readonly TabSpec[] = [
      { content: 'One', value: 'one' },
      { content: 'Two', disabled: true, value: 'two' },
      { content: 'Three', value: 'three' },
    ];
    const { buttons, onChange } = mount({ value: 'one', tabs });
    const two = byValue(buttons, 'two');
    // Click: native `disabled` blocks the click from ever reaching the handler.
    two.click();
    expect(onChange).not.toHaveBeenCalled();
  });

  // AC 3: arrow navigation skips a disabled tab instead of halting at it. ArrowRight from 'one'
  // skips the disabled 'two' and lands on 'three'.
  it('ArrowRight/ArrowLeft skip a single disabled tab and land on the next enabled one', () => {
    const tabs: readonly TabSpec[] = [
      { content: 'One', value: 'one' },
      { content: 'Two', disabled: true, value: 'two' },
      { content: 'Three', value: 'three' },
    ];
    const { buttons, onChange } = mount({ value: 'one', tabs });
    const one = byValue(buttons, 'one');
    one.focus();
    key(one, 'ArrowRight');
    expect(onChange).toHaveBeenLastCalledWith('three');
    expect(document.activeElement).toBe(byValue(buttons, 'three'));

    onChange.mockClear();
    const three = byValue(buttons, 'three');
    key(three, 'ArrowLeft');
    expect(onChange).toHaveBeenLastCalledWith('one');
  });

  // AC 3/6: multiple consecutive disabled tabs must all be skipped in one step, and wrapping happens
  // only among enabled tabs.
  it('skips multiple consecutive disabled tabs and wraps among enabled tabs only', () => {
    const tabs: readonly TabSpec[] = [
      { content: 'One', value: 'one' },
      { content: 'Two', disabled: true, value: 'two' },
      { content: 'Three', disabled: true, value: 'three' },
      { content: 'Four', value: 'four' },
    ];
    const { buttons, onChange } = mount({ value: 'one', tabs });
    key(byValue(buttons, 'one'), 'ArrowRight');
    expect(onChange).toHaveBeenLastCalledWith('four');
    // Wraps from the last enabled tab back to the first enabled tab, skipping the disabled pair.
    key(byValue(buttons, 'four'), 'ArrowRight');
    expect(onChange).toHaveBeenLastCalledWith('one');
  });

  // AC 3: Home/End must land on the first/last *enabled* tab, not unconditionally index 0/length-1.
  it('Home/End skip leading/trailing disabled tabs and land on the first/last enabled tab', () => {
    const tabs: readonly TabSpec[] = [
      { content: 'One', disabled: true, value: 'one' },
      { content: 'Two', value: 'two' },
      { content: 'Three', value: 'three' },
      { content: 'Four', disabled: true, value: 'four' },
    ];
    const { buttons, onChange } = mount({ value: 'three', tabs });
    key(byValue(buttons, 'three'), 'Home');
    expect(onChange).toHaveBeenLastCalledWith('two');
    key(byValue(buttons, 'two'), 'End');
    expect(onChange).toHaveBeenLastCalledWith('three');
  });

  // AC 4 (the correctness trap): every tab disabled must not throw or infinite-loop, and must not
  // select/focus-move anything (there is nothing valid to select).
  it('does not throw or hang when every tab is disabled (arrow, Home, and End are all no-ops)', () => {
    const tabs: readonly TabSpec[] = [
      { content: 'One', disabled: true, value: 'one' },
      { content: 'Two', disabled: true, value: 'two' },
      { content: 'Three', disabled: true, value: 'three' },
    ];
    // All tabs disabled: no tab is natively focusable/clickable by a real user, but each button's own
    // keydown handler must still tolerate being reached (e.g. through programmatic focus) without
    // looping forever searching for a nonexistent enabled tab.
    const { buttons, onChange } = mount({ value: 'one', tabs });
    const one = byValue(buttons, 'one');
    for (const k of ['ArrowRight', 'ArrowLeft', 'Home', 'End']) {
      expect(() => key(one, k)).not.toThrow();
    }
    expect(onChange).not.toHaveBeenCalled();
  });

  // AC 4: exactly one enabled tab among disabled siblings must not throw/hang, and arrow navigation
  // wraps right back onto the sole enabled tab (a legitimate no-op re-selection).
  it('does not throw or hang with exactly one enabled tab (wraps back onto itself)', () => {
    const tabs: readonly TabSpec[] = [
      { content: 'One', disabled: true, value: 'one' },
      { content: 'Two', value: 'two' },
      { content: 'Three', disabled: true, value: 'three' },
    ];
    const { buttons, onChange } = mount({ value: 'two', tabs });
    const two = byValue(buttons, 'two');
    expect(() => key(two, 'ArrowRight')).not.toThrow();
    expect(() => key(two, 'ArrowLeft')).not.toThrow();
    expect(two).toHaveAttribute('aria-selected', 'true');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('mirrors selected/disabled state via data-selected/data-disabled bare-presence attributes', () => {
    const tabs: readonly TabSpec[] = [
      { content: 'One', value: 'one' },
      { content: 'Two', disabled: true, value: 'two' },
      { content: 'Three', value: 'three' },
    ];
    const { buttons } = mount({ value: 'one', tabs });
    const one = byValue(buttons, 'one');
    const two = byValue(buttons, 'two');
    const three = byValue(buttons, 'three');

    expect(one).toHaveAttribute('data-selected');
    expect(two).not.toHaveAttribute('data-selected');
    expect(three).not.toHaveAttribute('data-selected');

    expect(one).not.toHaveAttribute('data-disabled');
    expect(two).toHaveAttribute('data-disabled');
    expect(two).toHaveAttribute('disabled');
    expect(three).not.toHaveAttribute('data-disabled');
  });

  it('renders nothing before tabs are set', () => {
    const el = document.createElement('sb-tabs');
    document.body.append(el);
    expect(el.querySelector('[role="tablist"]')).toBeNull();
  });

  describe('fallback tab stop', () => {
    const tabIndexes = (buttons: HTMLButtonElement[]): number[] => buttons.map((b) => b.tabIndex);
    const withDisabledSelected: readonly TabSpec[] = [
      { content: 'A', disabled: true, value: 'a' },
      { content: 'B', value: 'b' },
      { content: 'C', value: 'c' },
    ];

    it('exactly one enabled tab is Tab-reachable when the value is disabled or missing', async () => {
      const m = mount({ value: 'a', tabs: withDisabledSelected });
      expect(tabIndexes(m.buttons)).toEqual([-1, 0, -1]);
      const missing = mount({ value: 'missing', tabs: BASE_TABS });
      expect(tabIndexes(missing.buttons)).toEqual([0, -1, -1]);
      // Removed dynamically while the value stays.
      const { el } = mount({ value: 'two', tabs: BASE_TABS });
      el.tabs = BASE_TABS.filter((t) => t.value !== 'two');
      await el.updateComplete;
      const after = Array.from(el.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
      expect(tabIndexes(after)).toEqual([0, -1]);
    });

    it('keyboard: fallback tab is the entry; arrows/Home/End reach and select enabled tabs only', () => {
      const { buttons, onChange } = mount({ value: 'a', tabs: withDisabledSelected });
      const entry = byValue(buttons, 'b');
      expect(entry.tabIndex).toBe(0);
      entry.focus(); // what Tab does when it lands on the sole tab stop
      expect(document.activeElement).toBe(entry);
      key(entry, 'ArrowRight');
      expect(onChange).toHaveBeenLastCalledWith('c');
      key(byValue(buttons, 'c'), 'ArrowRight'); // wraps past disabled 'a' back to 'b'
      expect(onChange).toHaveBeenLastCalledWith('b');
      key(entry, 'Home');
      expect(onChange).toHaveBeenLastCalledWith('b');
      key(entry, 'End');
      expect(onChange).toHaveBeenLastCalledWith('c');
    });

    it('fallback never selects or fires change; all-disabled stays inert', () => {
      const { buttons, onChange } = mount({ value: 'a', tabs: withDisabledSelected });
      expect(buttons.map((b) => b.getAttribute('aria-selected'))).toEqual([
        'true',
        'false',
        'false',
      ]);
      expect(onChange).not.toHaveBeenCalled();
      const inert = mount({
        value: 'a',
        tabs: withDisabledSelected.map((t) => ({ ...t, disabled: true })),
      });
      expect(tabIndexes(inert.buttons)).toEqual([-1, -1, -1]);
    });
  });
});
