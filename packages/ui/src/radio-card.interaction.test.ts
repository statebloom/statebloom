// Documented interactions of the radio card, driven with real input in each engine.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { defineRadioGroup } from '@statebloom/view/primitives';
import { radioCardClass, radioGroupCardClass } from './radio-card.js';
import { between, tab } from './tab.test.support.js';

beforeAll(async () => {
  const sheet = document.createElement('link');
  sheet.rel = 'stylesheet';
  sheet.href = new URL('../styles.css', import.meta.url).href;
  const { promise: loaded, resolve, reject } = Promise.withResolvers<Event>();
  sheet.addEventListener('load', resolve);
  sheet.addEventListener('error', reject);
  document.head.append(sheet);
  await loaded;
  defineRadioGroup();
});
afterEach(() => document.body.replaceChildren());

function mount(dir = 'ltr') {
  const radio = (value: string, attrs = ''): string =>
    `<sb-radio class="${radioCardClass()}" value="${value}" ${attrs}>${value}</sb-radio>`;
  document.body.innerHTML = `<sb-radio-group dir="${dir}" aria-label="Conflict" class="${radioGroupCardClass()}">${radio('server')}${radio('ask')}${radio('local', 'disabled')}</sb-radio-group>`;
  const [server, ask, local] = [...document.querySelectorAll<HTMLElement>('sb-radio')];
  return { server: server!, ask: ask!, local: local! };
}

const checked = (element: HTMLElement): string | null => element.getAttribute('aria-checked');

/** How thick the card's edge is drawn: its border plus the widest inset shadow. */
function edge(card: HTMLElement): number {
  const { borderTopWidth, boxShadow } = getComputedStyle(card);
  // Commas inside a colour function do not separate layers.
  const insets = boxShadow
    .split(/,(?![^(]*\))/)
    .filter((layer) => layer.includes('inset'))
    .map((layer) => Number.parseFloat(layer.match(/-?[\d.]+px/g)?.[3] ?? '0'));
  return Number.parseFloat(borderTopWidth) + Math.max(0, ...insets);
}

describe('radio card with real input', () => {
  it('draws a thicker edge on the chosen card, also while focused, without resizing it', async () => {
    const { server, ask } = mount();
    const { height, width } = ask.getBoundingClientRect();
    await userEvent.click(server);
    await userEvent.keyboard('{ArrowDown}');
    expect(edge(ask)).toBe(2);
    expect(edge(server)).toBe(1);
    expect(ask.getBoundingClientRect()).toMatchObject({ height, width });
  });

  it('draws a dashed border on a disabled card alone, without resizing it', () => {
    const { ask, local } = mount();
    const line = (card: HTMLElement): string => {
      const { borderTopStyle, borderTopWidth } = getComputedStyle(card);
      return `${borderTopWidth} ${borderTopStyle}`;
    };
    expect(line(local)).toBe('1px dashed');
    expect(line(ask)).toBe('1px solid');
  });

  it('a click selects a card and a disabled card ignores it', async () => {
    const { ask, local } = mount();
    await userEvent.click(ask);
    expect(checked(ask)).toBe('true');
    await userEvent.click(local, { force: true });
    expect(checked(local)).toBe('false');
    expect(checked(ask)).toBe('true');
  });

  it('Space selects, and arrows select and move past the disabled card', async () => {
    const { server, ask } = mount();
    server.focus();
    await userEvent.keyboard(' ');
    expect(checked(server)).toBe('true');
    await userEvent.keyboard('{ArrowDown}');
    expect(checked(ask)).toBe('true');
    expect(document.activeElement).toBe(ask);
    await userEvent.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(server);
    expect(ask.tabIndex).toBe(-1);
  });

  it('swaps Arrow Right in right-to-left', async () => {
    const { server, ask } = mount('rtl');
    ask.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(server);
  });

  it('the group is one tab stop, on the selected card', async () => {
    const { ask } = mount();
    const { after, before } = between(document.querySelector('sb-radio-group')!);
    await userEvent.click(ask);
    before.focus();
    await tab();
    expect(document.activeElement).toBe(ask);
    await tab();
    expect(document.activeElement).toBe(after);
    await tab({ shift: true });
    expect(document.activeElement).toBe(ask);
  });
});
