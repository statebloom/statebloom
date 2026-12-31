// Integration coverage: mounts the unmodified `PopoverElement` from `@statebloom/view/overlays` with
// the `popover.ts` class functions applied through `class`, and checks that the composition leaves
// the element's ARIA wiring, dismissal and focus behaviour untouched, and that `data-state`, the
// hook the trigger class selects, is written by the element. The module is styling only (see
// `popover.ts`'s file header); `packages/view/src/overlays/popover.a11y.test.ts` covers the
// element itself.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { definePopover } from '@statebloom/view/overlays';
import { popoverContentClass, popoverTriggerClass } from './popover.js';

beforeAll(() => {
  // A distinct tag from the view package's own 'sb-popover' registration.
  definePopover('sb-styled-popover');
});

afterEach(() => {
  document.body.replaceChildren();
});

interface Mounted {
  readonly content: HTMLElement;
  readonly done: HTMLButtonElement;
  readonly host: HTMLElement;
  readonly trigger: HTMLButtonElement;
}

let seq = 0;

function mount(styled: boolean): Mounted {
  seq += 1;
  const host = document.createElement('sb-styled-popover');
  host.innerHTML = `
    <button type="button" data-popover-trigger class="${styled ? popoverTriggerClass() : ''}">Share</button>
    <div data-popover-content role="dialog" aria-labelledby="t${seq}" class="${styled ? popoverContentClass() : ''}">
      <div id="t${seq}">Share this document</div>
      <button type="button">Done</button>
    </div>`;
  document.body.append(host);
  return {
    content: host.querySelector<HTMLElement>('[data-popover-content]')!,
    done: host.querySelector<HTMLButtonElement>('[data-popover-content] button')!,
    host,
    trigger: host.querySelector<HTMLButtonElement>('[data-popover-trigger]')!,
  };
}

/** Click the trigger and wait for the state to show: the native `toggle` event is a later task. */
async function toggle(trigger: HTMLButtonElement): Promise<void> {
  const next = trigger.getAttribute('aria-expanded') === 'true' ? 'false' : 'true';
  trigger.click();
  await vi.waitFor(() => expect(trigger.getAttribute('aria-expanded')).toBe(next));
}

const ATTRS = [
  'role',
  'aria-controls',
  'aria-expanded',
  'aria-haspopup',
  'aria-labelledby',
  'hidden',
  'popover',
  'data-state',
];

/** The {@link ATTRS} of the trigger, then the panel. The generated ids differ per instance, so an id
 * reference is compared by presence. */
function attributesOf({ content, trigger }: Mounted): (boolean | string | null)[] {
  return [trigger, content].flatMap((element) =>
    ATTRS.map((attr) =>
      attr === 'aria-controls' || attr === 'aria-labelledby'
        ? element.hasAttribute(attr)
        : element.getAttribute(attr)
    )
  );
}

function sameAttributes(a: Mounted, b: Mounted): void {
  expect(attributesOf(a)).toEqual(attributesOf(b));
  for (const [x, y] of [
    [a.trigger, b.trigger],
    [a.content, b.content],
  ] as const) {
    expect(x.className).not.toBe('');
    expect(y.className).toBe('');
  }
}

describe('popover styling: ARIA matches the plain element', () => {
  it('a styled and a plain popover expose the same attributes, closed and open; only class differs', async () => {
    const styled = mount(true);
    const plain = mount(false);
    sameAttributes(styled, plain);
    // Opening a popover moves focus into its panel, and focus leaving an open popover closes it, so
    // the two cannot be open at once: each is compared open on its own.
    await toggle(styled.trigger);
    const styledOpen = attributesOf(styled);
    await toggle(plain.trigger);
    expect(attributesOf(plain)).toEqual(styledOpen);
  });

  it('data-state, which the trigger class selects, is written by the element and follows the open state', async () => {
    const { content, trigger } = mount(true);
    expect(trigger.getAttribute('data-state')).toBe('closed');
    expect(content.hidden).toBe(true);
    await toggle(trigger);
    expect(trigger.getAttribute('data-state')).toBe('open');
    expect(content.hidden).toBe(false);
    expect(trigger.className).toContain('sb:data-[state=open]:bg-surface-muted');
    await toggle(trigger);
    expect(trigger.getAttribute('data-state')).toBe('closed');
    expect(content.hidden).toBe(true);
  });

  it('the panel class sets no display, so the hidden attribute still hides a closed panel', () => {
    const { content } = mount(true);
    expect(content.hidden).toBe(true);
    expect(content.className).not.toMatch(/(^|\s)(?:sb:)?(block|flex|grid)(\s|$)/);
  });
});

describe('popover styling: behaviour is the element’s', () => {
  it('opening moves focus to the first control in the panel', async () => {
    const { done, trigger } = mount(true);
    trigger.focus();
    await toggle(trigger);
    expect(document.activeElement).toBe(done);
  });

  it('Escape from inside the panel closes it and returns focus to the trigger', async () => {
    const { content, done, trigger } = mount(true);
    trigger.focus();
    await toggle(trigger);
    done.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' })
    );
    await expect.poll(() => content.hidden).toBe(true);
    expect(document.activeElement).toBe(trigger);
  });

  it('a press outside closes it', async () => {
    const { content, trigger } = mount(true);
    await toggle(trigger);
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(content.hidden).toBe(true);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('adds no focusable element: the trigger and the consumer’s own button are the only ones', () => {
    const { done, host, trigger } = mount(true);
    const focusable = host.querySelectorAll('button, input, a[href], [tabindex]');
    expect(Array.from(focusable)).toEqual([trigger, done]);
  });
});
