// a11y coverage for the Drawer/Sheet slide-in panel primitive; see packages/ui/DESIGN.md, "drawer.ts", for the
// composition rationale this suite proves. Structured like `dialog.a11y.test.ts`: what
// `OverlayElement` owns (focus trap + restore, Escape/backdrop dismissal, `aria-labelledby`/
// `aria-describedby`) is re-asserted here through the `drawer()` seam, because `drawer()` composes it
// rather than reimplementing it; what `drawer()` itself adds (the placement classes, the
// direction-aware enter animation, the body shape) is asserted only here.
import './test-setup.js';
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import { html } from '@statebloom/view';
import { defineOverlay } from '@statebloom/view/overlays';
import { taskEnd } from './declared.test.support.js';
import { dialog } from './dialog.js';
import { drawer, drawerEnterKeyframes, drawerExitKeyframes, type DrawerOptions } from './drawer.js';

afterEach(() => {
  document.body.replaceChildren();
});

const overlayOf = (): HTMLElement => document.body.querySelector<HTMLElement>('sb-overlay')!;
const dialogOf = (): HTMLDialogElement =>
  document.body.querySelector<HTMLDialogElement>('sb-overlay dialog')!;
const closeButtonOf = (): HTMLButtonElement =>
  document.body.querySelector<HTMLButtonElement>('[data-overlay-close]')!;

/** A drawer with a cancel/apply footer — enough focusables for the Tab-wrap boundary assertions,
 * mirroring `dialog.a11y.test.ts`'s `openConfirmShape()`. */
function openDrawerShape(overrides: Partial<DrawerOptions> = {}): {
  onCancel: ReturnType<typeof vi.fn>;
  onClose: ReturnType<typeof vi.fn>;
  onConfirm: ReturnType<typeof vi.fn>;
} {
  const onCancel = vi.fn();
  const onClose = vi.fn();
  const onConfirm = vi.fn();
  drawer({
    actions: [
      { label: 'Cancel', onSelect: onCancel, variant: 'outline' },
      { label: 'Apply', onSelect: onConfirm, testId: 'button.confirm', variant: 'primary' },
    ],
    message: 'Supporting copy for the drawer body.',
    onClose,
    placement: 'inline-start',
    testId: 'drawer.confirm',
    heading: 'Filter results',
    ...overrides,
  });
  return { onCancel, onClose, onConfirm };
}

/**
 * `drawer()` is the one primitive that sets the overlay's `beforeClose`, so its
 * close is deferred until the exit animation finishes. Drain the microtasks that start the
 * animation, wait for it, then drain the ones that close the dialog.
 *
 * By contrast, `dialog()`'s assertions in this file and every test in `dialog.a11y.test.ts` set no
 * hook and assert synchronously.
 */
const drainMicrotasks = async (): Promise<void> => {
  for (let i = 0; i < 8; i += 1) {
    await Promise.resolve();
  }
};
const settleExit = async (): Promise<void> => {
  await drainMicrotasks();
  await Promise.all(document.getAnimations().map((animation) => animation.finished));
  await drainMicrotasks();
};

describe('drawer() a11y', () => {
  describe('placement classes', () => {
    it('inline-start: logical start inset, full height, end-rounded (mirrors under RTL for free)', () => {
      openDrawerShape({ placement: 'inline-start' });
      const el = dialogOf();
      expect(el.className).toContain('inset-y-0');
      expect(el.className).toContain('start-0');
      expect(el.className).toContain('h-full');
      expect(el.className).toContain('rounded-e-surface');
      expect(el.className).not.toContain('end-0');
      expect(el.className).not.toContain('m-auto');
    });

    it('inline-end: logical end inset, full height, start-rounded', () => {
      openDrawerShape({ placement: 'inline-end' });
      const el = dialogOf();
      expect(el.className).toContain('inset-y-0');
      expect(el.className).toContain('end-0');
      expect(el.className).toContain('h-full');
      expect(el.className).toContain('rounded-s-surface');
      expect(el.className).not.toContain('start-0');
    });

    it('block-end: full inline extent, bottom-anchored, top-rounded', () => {
      openDrawerShape({ placement: 'block-end' });
      const el = dialogOf();
      expect(el.className).toContain('inset-x-0');
      expect(el.className).toContain('bottom-0');
      expect(el.className).toContain('rounded-t-surface');
      expect(el.className).not.toContain('h-full');
    });

    it('caps block-end height with the size scale via min(), keeping the dvh viewport floor', () => {
      openDrawerShape({ placement: 'block-end', size: 'sm' });
      expect(dialogOf().style.getPropertyValue('max-height')).toBe(
        'min(24rem, calc(100dvh - 2rem - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px)))'
      );
    });
  });

  // An overlay without `placement` renders the exact centered class string and inline height cap:
  // `dialog()` (drawer.ts's sibling), then an `<sb-overlay>` in each size.
  describe('an overlay without a placement', () => {
    // The cap is the dialog's only inline property: the dynamic viewport height less the safe-area
    // insets, with no size ceiling. Matched by its parts, because jsdom re-serializes a `calc()`
    // set through the CSSOM.
    const expectCenterHeightCap = (dialogElement: HTMLDialogElement): void => {
      expect(dialogElement.style.length).toBe(1);
      const cap = dialogElement.style.getPropertyValue('max-height');
      for (const part of [
        'calc(',
        '100dvh',
        '2rem',
        'safe-area-inset-top',
        'safe-area-inset-bottom',
      ]) {
        expect(cap).toContain(part);
      }
      expect(cap).not.toContain('min(');
    };
    const SIZE_CLASS: Record<'lg' | 'md' | 'sm' | 'xl', string> = {
      lg: 'max-w-2xl',
      md: 'max-w-md',
      sm: 'max-w-sm',
      xl: 'max-w-4xl',
    };

    it('dialog() — the sibling primitive that never sets placement — renders the centered class string and height cap', () => {
      dialog({ onClose: () => {}, heading: 'Untouched' });
      expect(dialogOf().className).toBe(
        `m-auto w-[calc(100%-2rem)] ${SIZE_CLASS.md} overflow-hidden data-[overlay-stacked]:overflow-auto rounded-surface border border-[color:var(--sb-border)] bg-[color:var(--sb-surface)] p-6 backdrop:bg-overlay open:flex open:flex-col print:open:hidden`
      );
      expectCenterHeightCap(dialogOf());
    });

    const sizes = ['sm', 'md', 'lg', 'xl'] as const;
    it.each(sizes)('<sb-overlay size="%s"> is centered', (size) => {
      defineOverlay('sb-overlay');
      const element = document.createElement('sb-overlay');
      Object.assign(element, { body: 'Text', heading: 'Parity probe', open: true, size });
      document.body.append(element);
      const rendered = element.querySelector('dialog')!;
      expect(rendered.className).toBe(
        `m-auto w-[calc(100%-2rem)] ${SIZE_CLASS[size]} overflow-hidden data-[overlay-stacked]:overflow-auto rounded-surface border border-[color:var(--sb-border)] bg-[color:var(--sb-surface)] p-6 backdrop:bg-overlay open:flex open:flex-col print:open:hidden`
      );
      expectCenterHeightCap(rendered);
    });
  });

  describe('Escape dismiss', () => {
    it('closes on the native dialog cancel (Escape) event', async () => {
      const { onClose } = openDrawerShape();
      dialogOf().dispatchEvent(new Event('cancel'));
      await settleExit();
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('does not close on Escape when it is persistent', async () => {
      const { onClose } = openDrawerShape({ persistent: true });
      // Cancelable, as the browser fires it while the page may still veto Escape.
      dialogOf().dispatchEvent(new Event('cancel', { cancelable: true }));
      await settleExit();
      expect(onClose).not.toHaveBeenCalled();
    });

    it('still closes via the explicit close control when it is persistent', async () => {
      const { onClose } = openDrawerShape({ persistent: true });
      closeButtonOf().click();
      await settleExit();
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  describe('focus management', () => {
    it('moves focus inside the drawer on open', () => {
      openDrawerShape();
      expect(overlayOf().contains(document.activeElement)).toBe(true);
    });

    it('focuses the element named by initialFocus on open', () => {
      openDrawerShape({
        actions: [
          { label: 'Reset', onSelect: () => {} },
          { id: 'apply-filters', label: 'Apply', onSelect: () => {}, variant: 'primary' },
        ],
        initialFocus: 'apply-filters',
      });
      expect(document.activeElement).toBe(document.getElementById('apply-filters'));
    });

    it('focuses fallbackFocus on destroy() when the element that opened it has left the document', () => {
      const trigger = document.createElement('button');
      const nextRow = document.createElement('button');
      document.body.append(trigger, nextRow);
      trigger.focus();
      const handle = drawer({
        fallbackFocus: () => nextRow,
        onClose: () => {},
        placement: 'inline-end',
        heading: 'Row details',
      });
      trigger.remove();
      handle.destroy();
      expect(document.activeElement).toBe(nextRow);
    });

    it('wraps Tab from the last focusable back to the first', () => {
      openDrawerShape();
      const element = dialogOf();
      const focusables = [...element.querySelectorAll<HTMLElement>('button, [tabindex="0"]')];
      const first = focusables[0]!;
      const last = focusables.at(-1)!;
      last.focus();
      expect(document.activeElement).toBe(last);
      last.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Tab' }));
      expect(document.activeElement).toBe(first);
    });

    it('wraps Shift+Tab from the first focusable back to the last', () => {
      openDrawerShape();
      const element = dialogOf();
      const focusables = [...element.querySelectorAll<HTMLElement>('button, [tabindex="0"]')];
      const first = focusables[0]!;
      const last = focusables.at(-1)!;
      first.focus();
      expect(document.activeElement).toBe(first);
      first.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, key: 'Tab', shiftKey: true })
      );
      expect(document.activeElement).toBe(last);
    });

    it('restores focus to the previously-focused element after close', async () => {
      const trigger = document.createElement('button');
      document.body.append(trigger);
      trigger.focus();
      expect(document.activeElement).toBe(trigger);

      openDrawerShape();
      expect(overlayOf().contains(document.activeElement)).toBe(true);

      closeButtonOf().click();
      // Focus deliberately stays inside the still-open, still-painted drawer for the exit
      // animation's duration: handing it back before the surface is gone would strip the focus ring
      // off a visible dialog. It returns to the invoker once the exit settles.
      expect(overlayOf().contains(document.activeElement)).toBe(true);
      await settleExit();
      expect(document.activeElement).toBe(trigger);
    });
  });

  describe('accessible name and description', () => {
    it('wires the title as aria-labelledby', () => {
      openDrawerShape({ heading: 'Edit filters' });
      const title = overlayOf().querySelector('h2')!;
      expect(dialogOf().getAttribute('aria-labelledby')).toBe(title.id);
      expect(title.textContent).toContain('Edit filters');
    });

    it('wires an explicit description as aria-describedby', () => {
      openDrawerShape({ description: 'Adjust the active filters.' });
      const description = document.body.querySelector<HTMLElement>('[data-overlay-description]')!;
      expect(description.textContent).toContain('Adjust the active filters.');
      expect(dialogOf().getAttribute('aria-describedby')).toBe(description.id);
    });
  });

  // AC2 ("respects prefers-reduced-motion"): the behavior (opens, closes, node removed), under both a
  // stubbed reduced-motion media query and jsdom's real environment (which has no WAAPI, so the slide
  // runs nothing on its own; see drawer.ts's file header). Whether a slide runs at all is asserted
  // against a stubbed `Element.animate` in "the slide" below.
  describe('motion (reduced motion)', () => {
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    function stubReducedMotion(matches: boolean): void {
      vi.stubGlobal(
        'matchMedia',
        (query: string) =>
          ({
            addEventListener: () => {},
            matches,
            media: query,
            removeEventListener: () => {},
          }) as unknown as MediaQueryList
      );
    }

    it('still opens (the dialog carries the open attribute) under prefers-reduced-motion', () => {
      stubReducedMotion(true);
      openDrawerShape();
      expect(dialogOf().hasAttribute('open')).toBe(true);
    });

    it('still closes and removes the element under prefers-reduced-motion, with no error thrown', () => {
      stubReducedMotion(true);
      const handle = drawer({ onClose: () => {}, placement: 'block-end', heading: 'Bottom sheet' });
      expect(() => handle.destroy()).not.toThrow();
      expect(document.body.querySelector('sb-overlay')).toBeNull();
    });

    it('opens and destroys the same way with motion allowed — jsdom has no WAAPI, so the real engine already short-circuits regardless', () => {
      stubReducedMotion(false);
      const handle = drawer({ onClose: () => {}, placement: 'inline-end', heading: 'Panel' });
      expect(dialogOf().hasAttribute('open')).toBe(true);
      handle.destroy();
      expect(document.body.querySelector('sb-overlay')).toBeNull();
    });
  });

  // A fixed `h-*` on a text-bearing node clips under the SC 1.4.12 text-spacing overrides.
  // `[data-overlay-close]` is the one documented icon-only exception (a bare "✕" glyph, not a text
  // run) that OverlayElement itself carries and that this primitive reuses verbatim.
  describe('text-bearing sizing', () => {
    it('renders no fixed h-* utility on any text-bearing node (title, message, actions)', () => {
      openDrawerShape();
      const fixedHeight = /(^|\s)h-\d/;
      for (const candidate of overlayOf().querySelectorAll<HTMLElement>('h2, p, button, div')) {
        if (candidate.hasAttribute('data-overlay-close')) continue;
        expect(candidate.className).not.toMatch(fixedHeight);
      }
    });
  });

  // Pure placement+direction to keyframes mapping, unit-testable independent of the animation engine
  // (which jsdom cannot run; see the motion describe block above). This is the RTL mirroring proof:
  // `inline-start`/`inline-end` invert under `dir=rtl` because `transform: translateX()` is a
  // physical operation the cascade cannot mirror on its own (unlike the drawer's resting position,
  // which uses logical `start-0`/`end-0` in `overlay-element.ts` and mirrors without help);
  // `block-end` never depends on direction, because only the inline axis is direction-sensitive
  // (design_system_authoring.md §5j rule 4).
  describe('drawerEnterKeyframes — RTL mirroring proof', () => {
    it('inline-start slides in from the visual left under ltr', () => {
      expect(drawerEnterKeyframes('inline-start', 'ltr')).toEqual({
        transform: ['translateX(-100%)', 'translateX(0)'],
      });
    });

    it('inline-start slides in from the visual right under rtl (mirrors)', () => {
      expect(drawerEnterKeyframes('inline-start', 'rtl')).toEqual({
        transform: ['translateX(100%)', 'translateX(0)'],
      });
    });

    it('inline-end slides in from the visual right under ltr', () => {
      expect(drawerEnterKeyframes('inline-end', 'ltr')).toEqual({
        transform: ['translateX(100%)', 'translateX(0)'],
      });
    });

    it('inline-end slides in from the visual left under rtl (mirrors)', () => {
      expect(drawerEnterKeyframes('inline-end', 'rtl')).toEqual({
        transform: ['translateX(-100%)', 'translateX(0)'],
      });
    });

    it('block-end is direction-independent (the block axis never mirrors, §5j rule 4)', () => {
      expect(drawerEnterKeyframes('block-end', 'ltr')).toEqual(
        drawerEnterKeyframes('block-end', 'rtl')
      );
      expect(drawerEnterKeyframes('block-end', 'ltr')).toEqual({
        transform: ['translateY(100%)', 'translateY(0)'],
      });
    });
  });

  // The exit half. `OverlayElement`'s display utilities are `[open]`-gated, so a synchronous close
  // makes the surface `display: none` before any outside code runs, and no exit could be seen.
  // `drawer()` supplies a `beforeClose` hook that plays the mirror-image slide
  // the same way as the enter. What this suite can prove is the two
  // observable properties: the dialog is held open (i.e. painted) across the hook, and the keyframe
  // decision is the exact reverse of the enter's. The animation itself is unobservable under jsdom
  // (no WAAPI), so the rendered proof (a real non-identity transform mid-close, and node removal only
  // after it) lives in `drawer.transform.browser.test.ts`.
  describe('exit animation seam', () => {
    const PLACEMENTS = ['inline-start', 'inline-end', 'block-end'] as const;
    const DIRECTIONS = ['ltr', 'rtl'] as const;

    /** `PropertyIndexedKeyframes['transform']` is a union that also admits a single value, so narrow
     * it rather than casting: a keyframe list that is not a two-frame array is itself a defect. */
    const transformFrames = (keyframes: PropertyIndexedKeyframes): unknown[] => {
      const { transform } = keyframes;
      if (!Array.isArray(transform)) {
        throw new Error('expected a two-frame transform keyframe list');
      }
      return transform;
    };

    for (const placement of PLACEMENTS) {
      for (const direction of DIRECTIONS) {
        it(`drawerExitKeyframes is the exact reverse of the enter for ${placement}/${direction}`, () => {
          // Structural, not hand-copied: both come from one `drawerSlideTransforms()`, so the RTL
          // mirroring cannot drift between the two directions of travel.
          const enter = transformFrames(drawerEnterKeyframes(placement, direction));
          const exit = transformFrames(drawerExitKeyframes(placement, direction));
          expect(exit).toEqual([...enter].reverse());
        });
      }
    }

    it('slides back out through the edge it came in by (explicit values)', () => {
      expect(drawerExitKeyframes('inline-start', 'ltr')).toEqual({
        transform: ['translateX(0)', 'translateX(-100%)'],
      });
      expect(drawerExitKeyframes('inline-start', 'rtl')).toEqual({
        transform: ['translateX(0)', 'translateX(100%)'],
      });
      expect(drawerExitKeyframes('inline-end', 'ltr')).toEqual({
        transform: ['translateX(0)', 'translateX(100%)'],
      });
      expect(drawerExitKeyframes('block-end', 'ltr')).toEqual({
        transform: ['translateY(0)', 'translateY(100%)'],
      });
      // The block axis never mirrors under `dir` (§5j rule 4); the same invariant the enter proves.
      expect(drawerExitKeyframes('block-end', 'rtl')).toEqual(
        drawerExitKeyframes('block-end', 'ltr')
      );
    });

    it('holds the dialog OPEN across the hook, then closes it — the paint window that did not exist', async () => {
      const { onClose } = openDrawerShape();
      dialogOf().dispatchEvent(new Event('cancel'));

      // The load-bearing assertion: `[open]` is what keeps `open:flex` applying, so a drawer that is
      // still `[open]` here is a drawer an exit animation can actually be seen on.
      expect(dialogOf().hasAttribute('open')).toBe(true);
      expect(onClose).not.toHaveBeenCalled();

      await settleExit();
      expect(dialogOf().hasAttribute('open')).toBe(false);
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('negative control — dialog(), which sets no hook, still closes on the SAME synchronous tick', () => {
      // The synchronous close every consumer that does not opt in relies on, asserted through a real
      // sibling primitive rather than by inspecting the element's internals. A microtask queued before
      // the dismissal cannot run until the synchronous block yields, so its absence proves no `await`
      // sits between the Escape and `onClose`.
      const order: string[] = [];
      dialog({
        onClose: () => order.push('onClose'),
        heading: 'Synchronous control',
      });
      void Promise.resolve().then(() => order.push('microtask'));

      dialogOf().dispatchEvent(new Event('cancel'));
      order.push('after-dismiss');

      expect(order).toEqual(['onClose', 'after-dismiss']);
      expect(dialogOf().hasAttribute('open')).toBe(false);
    });

    describe('reduced motion: close is immediate and the node leaves the DOM', () => {
      afterEach(() => {
        vi.unstubAllGlobals();
      });

      it('closes and removes the node with prefers-reduced-motion set', async () => {
        // The slide's promise is already resolved, so the close proceeds with no visible slide and
        // the node is not stranded in the DOM waiting on an animation.
        vi.stubGlobal(
          'matchMedia',
          (query: string) =>
            ({
              addEventListener: () => {},
              matches: true,
              media: query,
              removeEventListener: () => {},
            }) as unknown as MediaQueryList
        );
        const handle = drawer({
          onClose: () => handle.destroy(),
          placement: 'inline-end',
          heading: 'Reduced motion panel',
        });
        dialogOf().dispatchEvent(new Event('cancel'));
        await settleExit();
        expect(document.body.querySelector('sb-overlay')).toBeNull();
      });
    });

    it('destroy() during the exit is safe, idempotent and silent', async () => {
      const onClose = vi.fn();
      const handle = drawer({
        onClose,
        placement: 'block-end',
        heading: 'Torn down mid-flight',
      });
      dialogOf().dispatchEvent(new Event('cancel'));
      expect(() => handle.destroy()).not.toThrow();
      await settleExit();
      expect(() => handle.destroy()).not.toThrow();
      expect(onClose).not.toHaveBeenCalled();
      expect(document.body.querySelector('sb-overlay')).toBeNull();
    });
  });

  // The slide itself, against a stubbed `Element.animate` (jsdom has none): each one records its
  // keyframes and timing and hands back an animation whose `finished` the test settles.
  describe('the slide', () => {
    interface FakeAnimation {
      abort: () => void;
      cancel: Mock<() => void>;
      finish: () => void;
      readonly keyframes: unknown;
      readonly options: unknown;
      readonly target: Element;
    }
    let slides: FakeAnimation[] = [];

    function stubMotion(reduced: boolean): void {
      vi.stubGlobal(
        'matchMedia',
        (query: string) =>
          ({
            addEventListener: () => {},
            matches: reduced,
            media: query,
            removeEventListener: () => {},
          }) as unknown as MediaQueryList
      );
      Object.defineProperty(Element.prototype, 'animate', {
        configurable: true,
        value(this: Element, keyframes: unknown, options: unknown) {
          const { promise: finished, resolve, reject } = Promise.withResolvers<void>();
          const abort = (): void =>
            reject(new DOMException('The animation was cancelled', 'AbortError'));
          const slide: FakeAnimation = {
            abort,
            cancel: vi.fn(abort),
            finish: () => resolve(),
            keyframes,
            options,
            target: this,
          };
          slides.push(slide);
          return { cancel: slide.cancel, finished };
        },
      });
    }

    afterEach(() => {
      Reflect.deleteProperty(Element.prototype, 'animate');
      vi.unstubAllGlobals();
      slides = [];
    });

    it('slides the dialog in once, with the base motion token timing', () => {
      stubMotion(false);
      drawer({ onClose: () => {}, placement: 'inline-end', heading: 'Panel' });
      expect(slides).toHaveLength(1);
      expect(slides[0]).toMatchObject({
        keyframes: drawerEnterKeyframes('inline-end', 'ltr'),
        options: { duration: 200, easing: 'cubic-bezier(0.4, 0, 0.2, 1)' },
        target: dialogOf(),
      });
    });

    it('runs no slide under prefers-reduced-motion, in or out', async () => {
      stubMotion(true);
      const { onClose } = openDrawerShape();
      dialogOf().dispatchEvent(new Event('cancel'));
      await settleExit();
      expect(slides).toHaveLength(0);
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('a close during the slide-in cancels it, and the dialog closes only when the exit ends', async () => {
      stubMotion(false);
      const { onClose } = openDrawerShape({ placement: 'block-end' });
      const [enter] = slides;
      dialogOf().dispatchEvent(new Event('cancel'));
      expect(enter?.cancel).toHaveBeenCalledTimes(1);
      expect(slides).toHaveLength(2);
      expect(slides[1]?.keyframes).toEqual(drawerExitKeyframes('block-end', 'ltr'));

      await settleExit();
      expect(dialogOf().hasAttribute('open')).toBe(true);
      expect(onClose).not.toHaveBeenCalled();

      slides[1]?.finish();
      await settleExit();
      expect(dialogOf().hasAttribute('open')).toBe(false);
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('a cancelled exit (its `finished` rejects) still closes the dialog', async () => {
      stubMotion(false);
      const { onClose } = openDrawerShape();
      slides[0]?.finish();
      dialogOf().dispatchEvent(new Event('cancel'));
      slides[1]?.abort();
      await settleExit();
      expect(dialogOf().hasAttribute('open')).toBe(false);
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('destroy() cancels the slide in flight', () => {
      stubMotion(false);
      const handle = drawer({ onClose: () => {}, placement: 'inline-start', heading: 'Panel' });
      handle.destroy();
      expect(slides[0]?.cancel).toHaveBeenCalledTimes(1);
    });
  });

  describe('the handle', () => {
    it('destroy() removes the element without firing onClose, and is idempotent', () => {
      const onClose = vi.fn();
      const handle = drawer({ onClose, placement: 'inline-start', heading: 'Disposable' });
      expect(document.body.querySelector('sb-overlay')).not.toBeNull();
      handle.destroy();
      handle.destroy();
      expect(document.body.querySelector('sb-overlay')).toBeNull();
      expect(onClose).not.toHaveBeenCalled();
    });

    it('update() shows the merged options at the end of the task', async () => {
      const onClose = vi.fn();
      const handle = drawer({
        message: 'Before.',
        onClose,
        placement: 'inline-start',
        heading: 'Editable',
      });
      handle.update({ message: 'After.', heading: 'Edited' });
      await taskEnd();
      expect(overlayOf().querySelector('h2')!.textContent).toContain('Edited');
      expect(
        document.body.querySelector<HTMLElement>('[data-dialog-message]')!.textContent
      ).toContain('After.');
    });

    it('update() after destroy() is a no-op', async () => {
      const onClose = vi.fn();
      const handle = drawer({ onClose, placement: 'block-end', heading: 'Gone' });
      handle.destroy();
      handle.update({ heading: 'Still gone' });
      await taskEnd();
      expect(document.body.querySelector('sb-overlay')).toBeNull();
    });
  });
});

describe('drawer() update() preserves in-progress content', () => {
  it('setting loading on the Save action keeps the typed textarea node, value and focus', () => {
    const actions = (loading: boolean) => [{ label: 'Save', loading, onSelect: () => {} }];
    const handle = drawer({
      actions: actions(false),
      body: html`<textarea data-draft></textarea>`,
      onClose: () => {},
      placement: 'inline-end',
      heading: 'Rename',
    });
    const ta = document.querySelector<HTMLTextAreaElement>('[data-draft]')!;
    ta.focus();
    ta.value = 'half-typed note';

    handle.update({ actions: actions(true) });

    const after = document.querySelector<HTMLTextAreaElement>('[data-draft]')!;
    expect(after).toBe(ta);
    expect(after.value).toBe('half-typed note');
    expect(document.activeElement).toBe(ta);
  });
});
