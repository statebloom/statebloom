import './test-setup.js';
// Alt, Ctrl and Meta chords on navigation keys belong to the browser and the system (Alt+Left and
// Cmd+Left are history back). Synthetic events: a real chord would navigate the test page.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { defineDatePicker } from './date-picker.js';
import { taskEnd } from './declared.test.support.js';
import { defineSlider } from './slider.js';
import { defineTabs, type TabsElement } from './tabs.js';

beforeAll(() => {
  defineDatePicker();
  defineSlider();
  defineTabs();
});

afterEach(() => {
  document.body.replaceChildren();
});

function press(target: Element, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key, ...init });
  target.dispatchEvent(event);
  return event;
}

function mountTabs(orientation: 'horizontal' | 'vertical'): HTMLElement {
  const el = document.createElement('sb-tabs') as TabsElement;
  document.body.append(el);
  let selected = 'a';
  const configure = (): void => {
    el.configuration = {
      onChange: (value) => {
        selected = value;
        configure();
      },
      orientation,
      selected,
      tabs: ['a', 'b'].map((value) => ({ content: value, value })),
    };
  };
  configure();
  return el.querySelector('button')!;
}

function mountSlider(value: number | readonly [number, number]): HTMLElement {
  const mode = typeof value === 'number' ? 'single' : 'range';
  const el = Object.assign(document.createElement('sb-slider'), { label: 'Level', mode, value });
  document.body.append(el);
  return el.querySelector<HTMLElement>('[role="slider"]')!;
}

async function mountCalendar(): Promise<HTMLElement> {
  const el = Object.assign(document.createElement('sb-date-picker'), {
    label: 'Due',
    locale: 'en-US',
    value: '2026-06-17',
  });
  document.body.append(el);
  el.querySelector<HTMLElement>('[data-dp-trigger]')!.click();
  await el.updateComplete;
  return el.querySelector<HTMLElement>('[data-dp-day][tabindex="0"]')!;
}

const SLIDER_KEYS = [
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'PageUp',
  'PageDown',
  'Home',
  'End',
];

const WIDGETS: ReadonlyArray<{
  readonly keys: readonly string[];
  readonly mount: () => HTMLElement | Promise<HTMLElement>;
  readonly name: string;
}> = [
  {
    keys: ['ArrowLeft', 'ArrowRight', 'Home', 'End'],
    mount: () => mountTabs('horizontal'),
    name: 'tabs',
  },
  { keys: ['ArrowUp', 'ArrowDown'], mount: () => mountTabs('vertical'), name: 'vertical tabs' },
  { keys: SLIDER_KEYS, mount: () => mountSlider(40), name: 'slider' },
  { keys: SLIDER_KEYS, mount: () => mountSlider([20, 60]), name: 'range slider' },
  {
    keys: ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'],
    mount: mountCalendar,
    name: 'date picker calendar',
  },
];

const CHORDS: ReadonlyArray<KeyboardEventInit> = [
  { altKey: true },
  { ctrlKey: true },
  { metaKey: true },
];

describe.each(WIDGETS)('$name', ({ keys, mount }) => {
  it.each(keys)('handles %s alone and leaves its Alt, Ctrl and Meta chords alone', async (key) => {
    const target = await mount();
    target.focus();
    const before = document.body.innerHTML;
    for (const chord of CHORDS) {
      expect(press(target, key, chord).defaultPrevented).toBe(false);
      expect(document.body.innerHTML).toBe(before);
      expect(document.activeElement).toBe(target);
    }
    expect(press(target, key).defaultPrevented).toBe(true);
  });
});

describe('date picker calendar paging', () => {
  const focusedDate = (): string | undefined =>
    document.querySelector<HTMLElement>('[data-dp-day][tabindex="0"]')?.dataset.date;

  it.each([
    ['PageUp', '2025-06-17'],
    ['PageDown', '2027-06-17'],
  ])('keeps Ctrl+%s as a year step', async (key, expected) => {
    expect(press(await mountCalendar(), key, { ctrlKey: true }).defaultPrevented).toBe(true);
    await taskEnd();
    expect(focusedDate()).toBe(expected);
  });

  it.each([{ altKey: true }, { metaKey: true }, { altKey: true, ctrlKey: true }])(
    'leaves PageUp with %o alone',
    async (chord) => {
      expect(press(await mountCalendar(), 'PageUp', chord).defaultPrevented).toBe(false);
      await taskEnd();
      expect(focusedDate()).toBe('2026-06-17');
    }
  );
});
