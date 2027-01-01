// How a centred dialog and a toast come and go (ADR-0049), with and without reduced motion: what
// animates, and that an exit holds up neither the page nor the next overlay. An animation is paused
// before input is sent, so that the exit is surely still there when the input arrives.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { unmountAnnouncer } from '../announcer.js';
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
  defineDialog();
  defineToaster();
  await page.viewport(800, 600);
});
afterAll(async () => {
  sheet.remove();
  await page.viewport(size.width, size.height);
});
afterEach(() => {
  document.querySelector('sb-toaster')?.remove();
  document.body.replaceChildren();
  unmountAnnouncer();
  vi.unstubAllGlobals();
});

const EASING = 'cubic-bezier(0.4, 0, 0.2, 1)';

/** What `animation` changes, and for how long. */
function motionOf(animation: Animation) {
  const effect = animation.effect as KeyframeEffect;
  const { duration, easing } = effect.getTiming();
  const properties = new Set(effect.getKeyframes().flatMap((frame) => Object.keys(frame)));
  return {
    duration,
    easing,
    properties: ['opacity', 'transform', 'translate', 'scale'].filter((name) =>
      properties.has(name)
    ),
  };
}

const motionsOf = (element: Element) => element.getAnimations().map(motionOf);
const pause = (element: Element): void => {
  for (const animation of element.getAnimations()) animation.pause();
};
const finish = (element: Element): void => {
  for (const animation of element.getAnimations()) animation.finish();
};

/** A button in the middle of the page, under every dialog, and its click listener. */
function pageButton() {
  const button = document.createElement('button');
  const onClick = vi.fn();
  button.textContent = 'Behind';
  button.style.cssText = 'position:fixed;inset:0;margin:auto;width:100px;height:40px';
  button.addEventListener('click', onClick);
  document.body.append(button);
  return { button, onClick };
}

describe.each([
  ['full motion', false, ['opacity', 'transform']],
  ['reduced motion', true, ['opacity']],
])('%s', (_name, reduced, properties) => {
  beforeEach(() => {
    vi.stubGlobal('matchMedia', () => ({ matches: reduced }));
  });

  describe('a centred dialog', () => {
    function open(options: Partial<DialogElement> = {}) {
      const overlay = document.createElement('sb-dialog');
      Object.assign(overlay, { body: 'Text', heading: 'Rename', open: true, ...options });
      document.body.append(overlay);
      return { dialog: overlay.querySelector('dialog')!, overlay };
    }
    const close = (dialog: HTMLDialogElement): void =>
      dialog.querySelector<HTMLElement>('[data-dialog-close]')!.click();

    it('comes in, with its backdrop', () => {
      const { dialog } = open();
      expect(motionsOf(dialog)[0]).toEqual({ duration: 200, easing: EASING, properties });
      for (const animation of dialog.getAnimations({ subtree: true })) {
        animation.pause();
        animation.currentTime = 60;
      }
      const backdrop = Number(getComputedStyle(dialog, '::backdrop').opacity);
      expect(backdrop).toBeGreaterThan(0);
      expect(backdrop).toBeLessThan(1);
    });

    it('fades its backdrop on when it opens again in place, for a field with a value', async () => {
      // Too slow to get anywhere before the field has its focus, two frames on.
      const { animate } = Element.prototype;
      vi.spyOn(Element.prototype, 'animate').mockImplementation(function slow(
        this: Element,
        ...args
      ) {
        const animation = animate.apply(this, args);
        animation.playbackRate = 0.001;
        return animation;
      });
      const field = document.createElement('input');
      field.value = 'Quarterly report';
      const { dialog } = open({ body: field });
      await expect.poll(() => document.activeElement).toBe(field);
      expect(Number(getComputedStyle(dialog, '::backdrop').opacity)).toBeLessThan(0.5);
      vi.restoreAllMocks();
    });

    it('is closed while it goes out: the page has focus and takes a click', async () => {
      const { button, onClick } = pageButton();
      button.focus();
      const { dialog, overlay } = open();
      const onClose = vi.fn();
      overlay.addEventListener('dialog-close', onClose);
      finish(dialog);

      close(dialog);
      expect(motionsOf(dialog)).toEqual([{ duration: 120, easing: EASING, properties }]);
      expect([overlay.open, dialog.open]).toEqual([false, false]);
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(document.activeElement).toBe(button);

      pause(dialog);
      expect(dialog.checkVisibility()).toBe(true);
      await userEvent.click(button);
      expect(onClick).toHaveBeenCalledTimes(1);

      finish(dialog);
      await expect.poll(() => dialog.checkVisibility()).toBe(false);
      expect(dialog.inert).toBe(false);
      expect(dialog.hasAttribute('popover')).toBe(false);
    });

    it('goes out from where it is when it closes on its way in', () => {
      const { dialog } = open();
      for (const animation of dialog.getAnimations()) {
        animation.pause();
        animation.currentTime = 60;
      }
      const shown = Number(getComputedStyle(dialog).opacity);
      expect(shown).toBeGreaterThan(0);
      expect(shown).toBeLessThan(1);
      close(dialog);
      pause(dialog);
      expect(Number(getComputedStyle(dialog).opacity)).toBeCloseTo(shown, 1);
    });

    it('opened again on its way out, it is modal and stays', async () => {
      const { onClick } = pageButton();
      const { dialog, overlay } = open();
      close(dialog);
      const ended = dialog.getAnimations().map(({ finished }) => finished);
      overlay.open = true;
      await overlay.updateComplete;
      expect(dialog.matches(':modal')).toBe(true);
      expect(dialog.inert).toBe(false);
      await Promise.allSettled(ended);
      expect(dialog.open).toBe(true);
      await userEvent.click(dialog.querySelector('h2')!);
      expect(onClick).not.toHaveBeenCalled();
    });

    it('plays nothing with `beforeClose`, which brings its own', () => {
      const { dialog, overlay } = open({ beforeClose: () => undefined });
      expect(dialog.getAnimations({ subtree: true })).toEqual([]);
      overlay.open = false;
      expect(dialog.checkVisibility()).toBe(false);
    });
  });

  describe('a toast', () => {
    const DISMISS = '[aria-label="Dismiss"]';
    const stack = (): HTMLElement => document.querySelector('sb-toaster [role="region"]')!;
    const toasts = (): HTMLElement[] => [
      ...stack().querySelectorAll<HTMLElement>('[data-toast-id]'),
    ];
    const leaving = (): HTMLElement => stack().querySelector<HTMLElement>('[inert]')!;
    const dismiss = (element: HTMLElement): void =>
      element.querySelector<HTMLElement>(DISMISS)!.click();
    /** How far above (below, when positive) its place `element` starts. */
    const startOffset = (element: HTMLElement): number => {
      pause(element);
      const start = element.getBoundingClientRect().top;
      finish(element);
      return Math.round(start - element.getBoundingClientRect().top);
    };

    beforeEach(() => {
      document.body.append(document.createElement('sb-toaster'));
    });

    it('comes in from the edge the stack is at', () => {
      toast.success('Saved');
      const [saved] = toasts();
      expect(motionsOf(saved!)).toEqual([{ duration: 200, easing: EASING, properties }]);
      expect(startOffset(saved!)).toBe(reduced ? 0 : -16);
    });

    it('goes out where it was, and neither the page nor the next toast waits', async () => {
      const { button, onClick } = pageButton();
      toast.success('First');
      toast.success('Second');
      const [first] = toasts();
      finish(first!);
      const { left, top } = first!.getBoundingClientRect();
      button.style.cssText = `position:fixed;left:${left}px;top:${top}px;width:40px;height:20px`;

      dismiss(first!);
      expect(toasts().map(({ textContent }) => textContent.includes('Second'))).toEqual([true]);
      expect(leaving()).toBe(first);
      expect(motionsOf(first!)).toEqual([{ duration: 120, easing: EASING, properties }]);
      expect(first!.matches('[data-testid="toast"], [role="status"]')).toBe(false);
      pause(first!);
      expect(first!.getBoundingClientRect()).toMatchObject({ left, top });

      // Nothing but the toast on its way out is over the button now.
      dismiss(toasts()[0]!);
      for (const toastGoing of stack().querySelectorAll('[inert]')) pause(toastGoing);
      await userEvent.click(button);
      expect(onClick).toHaveBeenCalledTimes(1);

      for (const toastGoing of stack().querySelectorAll('[inert]')) finish(toastGoing);
      await expect.poll(leaving).toBeNull();
    });

    it('a toast that stays moves to its new place', () => {
      toast.critical('Sync stopped');
      toast.success('Saved');
      const [stopped, saved] = toasts();
      finish(stopped!);
      finish(saved!);
      const before = saved!.getBoundingClientRect().top;

      dismiss(stopped!);
      expect(motionsOf(saved!)).toEqual(
        reduced ? [] : [{ duration: 200, easing: EASING, properties: ['transform'] }]
      );
      pause(saved!);
      const start = saved!.getBoundingClientRect().top;
      finish(saved!);
      const place = saved!.getBoundingClientRect().top;
      expect(place).toBeLessThan(before - 20);
      expect(start).toBeCloseTo(reduced ? place : before, 0);
    });
  });
});

it('a toast comes in from the bottom when the stack is there', async () => {
  const control = document.createElement('input');
  control.style.cssText = 'position:fixed;top:16px;right:16px;width:300px;height:30px';
  document.body.append(control, document.createElement('sb-toaster'));
  // A text field shows keyboard focus however it was focused.
  control.focus();
  toast.success('Saved');
  const element = document.querySelector<HTMLElement>('[data-toast-id]')!;
  for (const animation of element.getAnimations()) animation.pause();
  const start = element.getBoundingClientRect().top;
  for (const animation of element.getAnimations()) animation.finish();
  const place = element.getBoundingClientRect().top;
  expect(place).toBeGreaterThan(innerHeight / 2);
  expect(start - place).toBeCloseTo(16, 0);
});
