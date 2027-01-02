// The toast stack never hides the control that has keyboard focus (WCAG 2.4.11), at 320 by 256 CSS px:
// 1280 by 1024 at 400% zoom. With the stylesheet @statebloom/ui ships, real Tab presses, and
// `elementFromPoint` for what is painted on top.
//
// A Tab press is a round trip to the browser and three frames: about 50 ms, but over a second in WebKit on a busy
// macOS runner. So a test presses few of them, over controls that lie far apart.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { page, server, userEvent } from 'vitest/browser';
import { unmountAnnouncer } from '../announcer.js';
import { scaledTimeout } from '../timeout-scale.test.support.js';
import { defineDialog, type DialogElement } from './dialog.js';
import { toast } from './toast.js';
import { defineToaster } from './toaster.js';

const sheet = document.createElement('link');
const size = { height: innerHeight, width: innerWidth };

beforeAll(async () => {
  sheet.rel = 'stylesheet';
  sheet.href = new URL('../../../ui/styles.css', import.meta.url).href;
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  sheet.addEventListener('load', () => resolve());
  sheet.addEventListener('error', reject);
  document.head.append(sheet);
  await promise;
  defineToaster();
  defineDialog();
});
afterAll(async () => {
  sheet.remove();
  await page.viewport(size.width, size.height);
});

beforeEach(async () => {
  await page.viewport(320, 256);
});
afterEach(() => {
  // First: a toaster whose hosting dialog is removed goes back to the page.
  document.querySelector('sb-toaster')?.remove();
  document.body.replaceChildren();
  document.body.removeAttribute('style');
  unmountAnnouncer();
  scrollTo(0, 0);
});

/** A page of `count` full-width buttons, 24px high and `gap` px apart, and the toaster. */
function mount(count: number, gap = 8): HTMLButtonElement[] {
  document.body.style.margin = '0';
  const buttons = Array.from({ length: count }, (_, index) => {
    const button = document.createElement('button');
    button.textContent = `Button ${index}`;
    button.style.cssText =
      'display:block;box-sizing:border-box;width:200px;height:24px;margin:0 60px';
    button.style.marginBottom = `${gap}px`;
    return button;
  });
  document.body.append(...buttons, document.createElement('sb-toaster'));
  return buttons;
}

const stack = (): HTMLElement => document.querySelector<HTMLElement>('sb-toaster [role="region"]')!;
const stackIsAtBottom = (): boolean => {
  const { bottom, top } = stack().getBoundingClientRect();
  return top > innerHeight - bottom;
};

/** The share of the sampled points of `control` where it is what is painted on top. A point outside
 * the viewport counts as not visible, so a control scrolled away cannot pass. */
function visibleShare(control: Element): number {
  const { height, left, top, width } = control.getBoundingClientRect();
  const steps = [0.05, 0.2, 0.35, 0.5, 0.65, 0.8, 0.95];
  const points = steps.flatMap((x) => steps.map((y) => [left + x * width, top + y * height]));
  const visible = points.filter(([x, y]) => {
    const hit = document.elementFromPoint(x!, y!);
    return hit !== null && control.contains(hit);
  });
  return visible.length / points.length;
}

/** Waits for the page at rest: three frames, since an `IntersectionObserver` reports after the frame in which
 * its target moved, then the end of every animation. A toast on its way in is drawn up to 1rem nearer the edge
 * than its place, and can cover a control that it does not cover at rest. */
async function settled(): Promise<void> {
  for (let frame = 0; frame < 3; frame += 1) {
    const { promise, resolve } = Promise.withResolvers<unknown>();
    requestAnimationFrame(resolve);
    await promise;
  }
  // `allSettled`: an animation that is cancelled has also ended.
  await Promise.allSettled(document.getAnimations().map(({ finished }) => finished));
}

/** Presses Tab and waits until focus has moved. macOS WebKit's plain Tab skips buttons unless full
 * keyboard access is on. */
async function tab({ shift = false } = {}): Promise<void> {
  const from = document.activeElement;
  if (server.browser === 'webkit' && server.platform === 'darwin') {
    await userEvent.keyboard(shift ? '{Shift>}{Alt>}{Tab}{/Alt}{/Shift}' : '{Alt>}{Tab}{/Alt}');
  } else await userEvent.tab({ shift });
  await expect
    .poll(() => document.activeElement, { timeout: scaledTimeout(10_000) })
    .not.toBe(from);
  await settled();
}

/** Puts keyboard focus on the first button. Where a first Tab goes in a page rebuilt between tests
 * depends on the engine, so the Tab, or Shift+Tab, starts from the second button. */
async function enter(
  [first, second]: readonly HTMLElement[],
  { shift = true } = {}
): Promise<void> {
  second!.focus();
  await tab({ shift });
  expect(document.activeElement).toBe(first);
}

const LONG = 'Could not save the changes. Check the connection and try again.';

// A test presses up to a handful of Tabs, each over a second on a busy machine.
const timeout = scaledTimeout(30_000);

describe('a toast at 320 by 256 CSS px', { timeout }, () => {
  describe.each([
    ['one toast', [LONG]],
    ['two toasts', [LONG, 'Changes saved to this device, and shared.']],
    ['a toast taller than the viewport', [LONG.repeat(6)]],
  ])('%s never hides the focused button', (_name, messages) => {
    // Under the first toast, in the middle and at the bottom of the viewport, and two below it, which the browser scrolls to.
    it.each([
      ['Tab', false],
      ['Shift+Tab', true],
    ])('with %s', async (_key, shift) => {
      const buttons = mount(5, 80);
      buttons[0]!.style.marginTop = '24px';
      if (shift) buttons.reverse();
      await enter(buttons, { shift: !shift });
      toast.error(messages[0]!);
      if (messages[1]) toast.success(messages[1], { duration: 600_000 });
      await settled();
      expect(stack().childElementCount).toBe(messages.length);
      // The toast appears while the button already has focus.
      expect(visibleShare(buttons[0]!)).toBeGreaterThanOrEqual(0.4);

      for (const button of buttons.slice(1)) {
        await tab({ shift });
        expect(document.activeElement).toBe(button);
        expect(visibleShare(button), button.textContent!).toBeGreaterThanOrEqual(0.4);
      }
    });
  });

  it('moves off a focused button that is scrolled under it', async () => {
    const buttons = mount(20);
    const button = buttons[6]!;
    await enter([button, buttons[7]!]);
    toast.error(LONG);
    await settled();
    expect(stackIsAtBottom()).toBe(false);
    const { top } = button.getBoundingClientRect();
    scrollBy(0, top - 40);
    await settled();
    expect(visibleShare(button)).toBe(1);
  });

  it.each([
    ['Tab', false],
    ['Shift+Tab', true],
  ])(
    'moves off a focused control in a modal dialog, where the stack is in the top layer, with %s',
    async (_key, shift) => {
      mount(1);
      const overlay = document.createElement('sb-dialog') as DialogElement;
      document.body.append(overlay);
      const content = document.createElement('div');
      const fields = Array.from({ length: 5 }, (_, index) => {
        const field = document.createElement('input');
        field.setAttribute('aria-label', `Field ${index}`);
        field.style.cssText = 'display:block;box-sizing:border-box;height:24px;margin:0 0 48px';
        return field;
      });
      content.append(...fields);
      Object.assign(overlay, { body: content, heading: 'Edit', open: true });
      await expect.poll(() => overlay.querySelector('dialog')?.open).toBe(true);
      toast.error(LONG.repeat(6)); // over the whole dialog, unless it is capped
      if (shift) fields.reverse();
      fields[0]!.focus();
      await settled();
      expect(stack().matches('dialog [popover]')).toBe(true);
      expect(visibleShare(fields[0]!)).toBeGreaterThanOrEqual(0.4);
      for (const field of fields.slice(1)) {
        await tab({ shift });
        expect(document.activeElement).toBe(field);
        expect(visibleShare(field), field.ariaLabel!).toBeGreaterThanOrEqual(0.4);
      }
    }
  );
});

describe('where the stack is', { timeout }, () => {
  it('stays at the top while it hides no focused control, and starts there again', async () => {
    const buttons = mount(3);
    buttons[0]!.style.marginTop = '24px';
    toast.error('First');
    await settled();
    expect(stackIsAtBottom()).toBe(false);

    await enter(buttons);
    expect(stackIsAtBottom()).toBe(true);

    stack().querySelector('button')!.click();
    buttons[0]!.blur();
    toast.error('Second');
    await settled();
    expect(stackIsAtBottom()).toBe(false);
  });

  it('stays at the top for a button pressed with a pointer', async () => {
    const [, button] = mount(3);
    button!.addEventListener('click', () => toast.error('Failed'));
    await userEvent.click(button!);
    await settled();
    expect(stackIsAtBottom()).toBe(false);
  });
});
