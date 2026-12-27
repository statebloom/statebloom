// When the value controls report (ADR-0041 §5), with real input, in each engine. One report per tag is in
// `form-control.conformance.test.ts`; here are the gestures with several steps and what reports nothing.
import './test-setup.js';
import { defineAccordion, defineRadioGroup, defineResizable } from '@statebloom/view';
import { defineCombobox, defineCommand } from '@statebloom/view/overlays';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { setOptions } from './declared.test.support.js';
import * as ui from './index.js';

beforeAll(() => {
  ui.defineCheckboxGroup();
  ui.defineDatePicker();
  ui.defineInput();
  ui.defineInputOtp();
  ui.defineSlider();
  ui.defineTabs();
  defineAccordion();
  defineCombobox();
  defineCommand();
  defineRadioGroup();
  defineResizable();
});
afterEach(() => document.body.replaceChildren());

type Configured = HTMLElement & { value: unknown };

/** A `<tag>` in a form, and every `input` and `change` the form hears, with the value at that moment. */
function mount<T extends HTMLElement = Configured>(
  tag: string,
  setup: (el: T) => void
): { el: T; events: Event[]; heard: Array<[type: string, value: unknown]> } {
  const form = document.createElement('form');
  form.addEventListener('submit', (event) => event.preventDefault());
  const el = document.createElement(tag) as T;
  setup(el);
  form.append(el);
  document.body.append(form);
  const heard: Array<[string, unknown]> = [];
  const events: Event[] = [];
  for (const type of ['input', 'change']) {
    form.addEventListener(type, (event) => {
      heard.push([type, Reflect.get(event.target!, 'value')]);
      events.push(event);
    });
  }
  return { el, events, heard };
}

const configured = (configuration: object) => (el: Configured) => {
  setOptions(el, configuration);
};
const inside = <T extends HTMLElement = HTMLElement>(el: Element, selector: string): T => {
  const found = el.querySelector<T>(selector);
  if (found === null) throw new Error(`<${el.localName}> has no ${selector}`);
  return found;
};

describe('<sb-input>', () => {
  it('reports each keystroke with its data and type, and one change when the field is left', async () => {
    const { el, events, heard } = mount('sb-input', configured({ label: 'Name' }));
    await userEvent.click(inside(el, 'input'));
    await userEvent.keyboard('ab');
    expect(heard).toEqual([
      ['input', 'a'],
      ['input', 'ab'],
    ]);
    expect(
      events.map((event) => [(event as InputEvent).data, (event as InputEvent).inputType])
    ).toEqual([
      ['a', 'insertText'],
      ['b', 'insertText'],
    ]);
    await userEvent.tab();
    expect(heard.slice(2)).toEqual([['change', 'ab']]);
  });

  it('commits on Enter, once', async () => {
    const { el, heard } = mount('sb-input', configured({ label: 'Name' }));
    await userEvent.click(inside(el, 'input'));
    await userEvent.keyboard('a{Enter}');
    await userEvent.tab();
    expect(heard).toEqual([
      ['input', 'a'],
      ['change', 'a'],
    ]);
  });

  it('commits what a listener rewrote, once', async () => {
    const { el, heard } = mount('sb-input', configured({ label: 'Name' }));
    el.addEventListener('input', () => {
      el.value = String(el.value).toUpperCase();
    });
    await userEvent.click(inside(el, 'input'));
    await userEvent.keyboard('a');
    await userEvent.tab();
    expect(heard).toEqual([
      ['input', 'A'],
      ['change', 'A'],
    ]);
  });

  it('reports no change for text that code replaced before the field was left', async () => {
    const { el, heard } = mount('sb-input', configured({ label: 'Name' }));
    await userEvent.click(inside(el, 'input'));
    await userEvent.keyboard('a');
    el.value = 'z';
    await userEvent.tab();
    expect(heard).toEqual([['input', 'a']]);
  });

  it('says that an input is part of a composition', () => {
    const { el, events } = mount('sb-input', configured({ label: 'Name' }));
    const field = inside<HTMLInputElement>(el, 'input');
    field.value = 'に';
    // No real IME can be driven from a test.
    field.dispatchEvent(
      new InputEvent('input', {
        bubbles: true,
        data: 'に',
        inputType: 'insertCompositionText',
        isComposing: true,
      })
    );
    expect(events).toHaveLength(1);
    const [event] = events as InputEvent[];
    expect([event!.target === el, event!.data, event!.inputType, event!.isComposing]).toEqual([
      true,
      'に',
      'insertCompositionText',
      true,
    ]);
  });
});

describe('<sb-input-otp>', () => {
  it('reports nothing for a character it drops, and one change on Enter', async () => {
    const { el, heard } = mount('sb-input-otp', configured({ label: 'Code' }));
    await userEvent.click(inside(el, 'input'));
    await userEvent.keyboard('1a2');
    expect(heard).toEqual([
      ['input', '1'],
      ['input', '12'],
    ]);
    await userEvent.keyboard('{Enter}');
    await userEvent.tab();
    expect(heard.slice(2)).toEqual([['change', '12']]);
  });
});

describe('<sb-slider>', () => {
  it.each([
    ['one thumb', 0],
    ['a range', [0, 100]],
  ])(
    'with %s, reports input while it is dragged and one change on release',
    async (_name, value) => {
      const { el, heard } = mount('sb-slider', (slider: Configured) => {
        setOptions(slider, { label: 'Level', value });
      });
      const track = inside(el, '[data-slider-track]');
      // No stylesheet in a test: the track has no box of its own.
      Object.assign(track.style, { height: '20px', width: '300px' });
      const { height, width } = track.getBoundingClientRect();
      await userEvent.dragAndDrop(track, track, {
        sourcePosition: { x: width * 0.2, y: height / 2 },
        targetPosition: { x: width * 0.4, y: height / 2 },
      });
      const types = heard.map(([type]) => type);
      expect(types.length).toBeGreaterThan(1);
      expect(types.indexOf('change')).toBe(types.length - 1);
      expect(heard.at(-1)![1]).toEqual(el.value);
      expect(heard.at(-2)![1]).toEqual(el.value);
    }
  );

  it('reports nothing for a key that cannot move it', async () => {
    const { el, heard } = mount('sb-slider', configured({ label: 'Level', value: 0 }));
    inside(el, '[role="slider"]').focus();
    await userEvent.keyboard('{Home}{ArrowDown}');
    expect(heard).toEqual([]);
  });
});

describe('<sb-date-picker> with typed entry', () => {
  const field = (el: Element, endpoint = ''): HTMLInputElement =>
    inside(el, `[data-dp-input${endpoint}]`);
  const typed = (more: object = {}) =>
    configured({ label: 'Due', locale: 'en-US', textEntry: true, ...more });

  it('reports nothing for an unfinished date', async () => {
    const { el, heard } = mount('sb-date-picker', typed());
    await userEvent.click(field(el));
    await userEvent.keyboard('2026-06');
    await userEvent.keyboard('{Enter}');
    await userEvent.tab();
    expect(heard).toEqual([]);
  });

  it('reports a finished date once, with Enter or by leaving the field', async () => {
    const { el, heard } = mount('sb-date-picker', typed());
    await userEvent.click(field(el));
    await userEvent.keyboard('2026-06-10{Enter}');
    await userEvent.tab();
    expect(heard).toEqual([
      ['input', '2026-06-10'],
      ['change', '2026-06-10'],
    ]);
    heard.length = 0;
    await userEvent.fill(field(el), '2026-06-11');
    await userEvent.tab();
    expect(heard).toEqual([
      ['input', '2026-06-11'],
      ['change', '2026-06-11'],
    ]);
  });

  it('reports a range once both ends are dates, and its clearing once', async () => {
    const { el, heard } = mount('sb-date-picker', typed({ mode: 'range' }));
    await userEvent.fill(field(el, '-start'), '2026-06-10');
    await userEvent.click(field(el, '-end'));
    expect(heard).toEqual([]);
    await userEvent.keyboard('2026-06-12{Enter}');
    const range = { end: '2026-06-12', start: '2026-06-10' };
    expect(heard).toEqual([
      ['input', range],
      ['change', range],
    ]);
    heard.length = 0;
    await userEvent.fill(field(el, '-start'), '');
    await userEvent.fill(field(el, '-end'), '');
    await userEvent.tab();
    expect(heard).toEqual([
      ['input', null],
      ['change', null],
    ]);
  });
});

describe('text that only filters', () => {
  const options = [
    { label: 'Ada', value: 'a' },
    { label: 'Bea', value: 'b' },
  ];

  it('reports nothing from <sb-combobox>', async () => {
    const { el, heard } = mount('sb-combobox', configured({ label: 'Who', options }));
    await userEvent.click(inside(el, 'input'));
    await userEvent.keyboard('be');
    await userEvent.tab();
    expect(heard).toEqual([]);
  });

  it('reports nothing from <sb-command>', async () => {
    const { el, heard } = mount(
      'sb-command',
      configured({ items: [{ id: 'a', label: 'Ada', run: vi.fn() }], label: 'Run' })
    );
    await userEvent.click(inside(el, 'input'));
    await userEvent.keyboard('ad');
    await userEvent.tab();
    expect(heard).toEqual([]);
  });
});

describe('a choice that is already made', () => {
  it('reports nothing from <sb-tabs>', async () => {
    const tabs = [
      { content: 'A', value: 'a' },
      { content: 'B', value: 'b' },
    ];
    const { el, heard } = mount('sb-tabs', configured({ selected: 'a', tabs }));
    await userEvent.click(inside(el, '[data-tab-value="a"]'));
    expect(heard).toEqual([]);
    inside(el, '[data-tab-value="a"]').focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(heard).toEqual([
      ['input', 'b'],
      ['change', 'b'],
    ]);
  });

  it('reports nothing from <sb-radio-group>', async () => {
    const { el, heard } = mount<HTMLElement>('sb-radio-group', (group) => {
      group.setAttribute('value', 'a');
      group.innerHTML = '<sb-radio value="a">A</sb-radio><sb-radio value="b">B</sb-radio>';
    });
    await userEvent.click(inside(el, 'sb-radio[value="a"]'));
    expect(heard).toEqual([]);
  });
});

describe('<sb-checkbox-group>', () => {
  it('reports a "select all" once', async () => {
    const items = [
      { label: 'A', value: 'a' },
      { label: 'B', value: 'b' },
    ];
    const { el, heard } = mount('sb-checkbox-group', configured({ items, label: 'Pick' }));
    await userEvent.click(inside(el, '[role="checkbox"]'));
    expect(heard).toEqual([
      ['input', ['a', 'b']],
      ['change', ['a', 'b']],
    ]);
  });
});

describe('<sb-resizable>', () => {
  it('reports input while it is dragged and one change on release', async () => {
    const { el, heard } = mount<HTMLElement & { value: number }>('sb-resizable', (split) => {
      split.setAttribute('aria-label', 'Split');
      split.style.height = '300px';
      split.innerHTML =
        '<div data-resizable-pane>One</div><div data-resizable-handle></div><div data-resizable-pane>Two</div>';
    });
    await userEvent.dragAndDrop(
      inside(el, '[data-resizable-handle]'),
      inside(el, '[data-resizable-pane]'),
      { targetPosition: { x: 5, y: 20 } }
    );
    const types = heard.map(([type]) => type);
    expect(types.length).toBeGreaterThan(1);
    expect(types.indexOf('change')).toBe(types.length - 1);
    expect(heard.at(-1)![1]).toBe(el.value);
    expect(el.value).toBeLessThan(50);
  });
});

describe('what is inside a tag', () => {
  it('keeps its own events', async () => {
    defineAccordion();
    const { el, events } = mount<HTMLElement>('sb-accordion', (accordion) => {
      accordion.setAttribute('value', 'a');
      accordion.innerHTML = `<sb-accordion-item value="a"><sb-accordion-trigger>A</sb-accordion-trigger>
        <sb-accordion-panel><input aria-label="Own"></sb-accordion-panel></sb-accordion-item>`;
    });
    const own = inside(el, 'input');
    await userEvent.fill(own, 'x');
    await userEvent.tab();
    expect(events.map((event) => [event.type, event.target === own])).toEqual([
      ['input', true],
      ['change', true],
    ]);
  });
});
