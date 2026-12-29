import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { TabsElement, type TabSpec } from './tabs.js';

// RTL keyboard mapping for tabs. A horizontal tablist's ArrowLeft/ArrowRight is the one
// direction-sensitive mapping: in a right-to-left context ArrowLeft moves to the next tab and
// ArrowRight to the previous one. The vertical pair (ArrowUp/ArrowDown) is not direction-sensitive
// and must never invert; that is asserted here too, so inverting the wrong axis fails this file.

beforeAll(() => {
  if (!customElements.get('sb-tabs')) {
    customElements.define('sb-tabs', TabsElement);
  }
});

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute('dir');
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

/** `el`, set up before it enters `parent`, reporting each `tab-change` to `onChange`. */
function setUp(
  parent: Element,
  options: Partial<Pick<TabsElement, 'orientation' | 'tabs' | 'value'>> = {}
): Omit<Mounted, 'buttons'> {
  const el = document.createElement('sb-tabs');
  const onChange = vi.fn();
  Object.assign(el, { tabs: BASE_TABS, value: 'one', ...options });
  el.addEventListener('tab-change', () => onChange(el.value));
  parent.append(el);
  return { el, onChange };
}

function mount(options: Parameters<typeof setUp>[1] = {}): Mounted {
  const { el, onChange } = setUp(document.body, options);
  const buttons = Array.from(el.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
  if (buttons.length === 0) throw new Error('sb-tabs buttons not rendered');
  return { buttons, el, onChange };
}

function press(target: HTMLElement, k: string): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: k });
  target.dispatchEvent(event);
  return event;
}

describe('tabs horizontal arrow keys in a right-to-left document', () => {
  it('ArrowLeft selects the NEXT tab when the document direction is rtl', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { buttons, onChange } = mount();
    press(buttons[0]!, 'ArrowLeft');
    expect(onChange).toHaveBeenCalledWith('two');
  });

  it('ArrowRight selects the PREVIOUS tab (wrapping) when the document direction is rtl', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { buttons, onChange } = mount();
    press(buttons[0]!, 'ArrowRight');
    expect(onChange).toHaveBeenCalledWith('three');
  });

  it('still calls preventDefault on the bound horizontal pair under rtl', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { buttons } = mount();
    expect(press(buttons[0]!, 'ArrowLeft').defaultPrevented).toBe(true);
    expect(press(buttons[0]!, 'ArrowRight').defaultPrevented).toBe(true);
  });

  it('keeps the ltr mapping when the document has no direction (the default)', () => {
    const { buttons, onChange } = mount();
    press(buttons[0]!, 'ArrowRight');
    expect(onChange).toHaveBeenCalledWith('two');
    onChange.mockClear();
    press(buttons[0]!, 'ArrowLeft');
    expect(onChange).toHaveBeenCalledWith('three');
  });

  it('resolves direction per-element, so an explicit `dir="ltr"` island inside an rtl document is not inverted', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const island = document.createElement('div');
    island.setAttribute('dir', 'ltr');
    document.body.append(island);
    const { el, onChange } = setUp(island);
    const first = el.querySelector<HTMLButtonElement>('[role="tab"]')!;
    press(first, 'ArrowRight');
    expect(onChange).toHaveBeenCalledWith('two');
  });

  it('re-reads direction on every keystroke, so a runtime direction flip takes effect immediately', () => {
    const { buttons, onChange } = mount();
    press(buttons[0]!, 'ArrowRight');
    expect(onChange).toHaveBeenLastCalledWith('two');
    document.documentElement.setAttribute('dir', 'rtl');
    press(buttons[0]!, 'ArrowRight');
    expect(onChange).toHaveBeenLastCalledWith('three');
  });
});

describe('tabs vertical arrow keys are NOT direction-sensitive', () => {
  it('ArrowDown still selects the next tab under rtl', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { buttons, onChange } = mount({ orientation: 'vertical' });
    press(buttons[0]!, 'ArrowDown');
    expect(onChange).toHaveBeenCalledWith('two');
  });

  it('ArrowUp still selects the previous tab (wrapping) under rtl', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { buttons, onChange } = mount({ orientation: 'vertical' });
    press(buttons[0]!, 'ArrowUp');
    expect(onChange).toHaveBeenCalledWith('three');
  });

  it('leaves the unbound horizontal pair alone in a vertical rtl tablist', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { buttons, onChange } = mount({ orientation: 'vertical' });
    expect(press(buttons[0]!, 'ArrowLeft').defaultPrevented).toBe(false);
    expect(press(buttons[0]!, 'ArrowRight').defaultPrevented).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
  });
});
