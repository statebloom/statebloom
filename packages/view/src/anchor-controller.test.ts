// AnchorController lifecycle and wiring. The tests inject a
// deterministic AnchorEngine: `autoUpdate` synchronously invokes its callback (as a real
// scroll/resize would) and returns a cleanup spy, and `computePosition` returns fixed coordinates.
// This covers what the controller owns (start/stop idempotency, style and data-placement
// application, subscription teardown) without depending on real geometry.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MountHost } from './reactive-controller.js';
import { AnchorController, type AnchorEngine } from './anchor-controller.js';

let reference: HTMLElement;
let floating: HTMLElement;

function scaffold(): void {
  reference = document.createElement('button');
  floating = document.createElement('div');
  document.body.append(reference, floating);
}

/** An engine whose autoUpdate fires the callback once immediately and returns a cleanup spy. */
function fakeEngine(overrides: { placement?: string; x?: number; y?: number } = {}): {
  cleanup: ReturnType<typeof vi.fn>;
  engine: AnchorEngine;
} {
  const cleanup = vi.fn();
  const engine: AnchorEngine = {
    autoUpdate: (_ref, _float, update) => {
      update();
      return cleanup;
    },
    computePosition: () =>
      Promise.resolve({
        x: overrides.x ?? 120,
        y: overrides.y ?? 48,
        placement: (overrides.placement ?? 'bottom') as never,
        strategy: 'fixed',
        middlewareData: {},
      }),
  };
  return { cleanup, engine };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('AnchorController', () => {
  it('positions the floating element and records the resolved placement on start()', async () => {
    scaffold();
    const { engine } = fakeEngine({ placement: 'top', x: 200, y: 30 });
    const controller = new AnchorController(null, {
      engine,
      floating: () => floating,
      reference: () => reference,
    });

    controller.start();
    // computePosition is async — let the microtask that writes styles settle.
    await Promise.resolve();

    expect(controller.active).toBe(true);
    expect(floating.style.position).toBe('fixed');
    expect(floating.style.left).toBe('200px');
    expect(floating.style.top).toBe('30px');
    expect(floating.getAttribute('data-placement')).toBe('top');
  });

  it('clears right and bottom so top-layer popovers honour left and top ', async () => {
    scaffold();
    const { engine } = fakeEngine({ placement: 'bottom-start', x: 10, y: 20 });
    const controller = new AnchorController(null, {
      engine,
      floating: () => floating,
      reference: () => reference,
    });
    controller.start();
    await Promise.resolve();
    expect(floating.style.right).toBe('auto');
    expect(floating.style.bottom).toBe('auto');
  });

  it('stop() runs the autoUpdate cleanup and goes inactive (idempotently)', () => {
    scaffold();
    const { cleanup, engine } = fakeEngine();
    const controller = new AnchorController(null, {
      engine,
      floating: () => floating,
      reference: () => reference,
    });

    controller.start();
    expect(controller.active).toBe(true);

    controller.stop();
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(controller.active).toBe(false);

    controller.stop(); // second stop is a no-op, does not re-run cleanup
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it('start() tears down a prior subscription before opening a new one (no leak)', () => {
    scaffold();
    const { cleanup, engine } = fakeEngine();
    const controller = new AnchorController(null, {
      engine,
      floating: () => floating,
      reference: () => reference,
    });

    controller.start();
    controller.start();
    // The first subscription must have been cleaned up when the second started.
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(controller.active).toBe(true);
  });

  it('is a no-op when the reference or floating element is missing', () => {
    scaffold();
    const { engine } = fakeEngine();
    const controller = new AnchorController(null, {
      engine,
      floating: () => null,
      reference: () => reference,
    });

    controller.start();
    expect(controller.active).toBe(false);
  });

  it('releases the subscription on hostDisconnected when attached to a host', () => {
    scaffold();
    const { cleanup, engine } = fakeEngine();
    const host = new MountHost(() => {});
    const controller = new AnchorController(host, {
      engine,
      floating: () => floating,
      reference: () => reference,
    });
    host.connect();
    controller.start();
    expect(controller.active).toBe(true);

    host.disconnect();
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(controller.active).toBe(false);
  });

  it('does not write stale coordinates if stopped before the async computation resolves', async () => {
    scaffold();
    const cleanup = vi.fn();
    // An engine whose autoUpdate defers the update to a microtask, so we can stop() in between.
    const engine: AnchorEngine = {
      autoUpdate: (_ref, _float, update) => {
        void Promise.resolve().then(update);
        return cleanup;
      },
      computePosition: () =>
        Promise.resolve({
          x: 99,
          y: 99,
          placement: 'bottom' as never,
          strategy: 'fixed',
          middlewareData: {},
        }),
    };
    const controller = new AnchorController(null, {
      engine,
      floating: () => floating,
      reference: () => reference,
    });

    controller.start();
    controller.stop();
    await Promise.resolve();
    await Promise.resolve();

    // Stopped before the deferred computePosition wrote anything.
    expect(floating.style.left).toBe('');
    expect(floating.getAttribute('data-placement')).toBeNull();
  });

  it.each([
    ['none', 'border-box'],
    ['none', 'content-box'],
    ['60px', 'content-box'],
  ])(
    'limits the height to the space available and restores it on stop() (max-height %s, %s)',
    async (maxHeight, boxSizing) => {
      scaffold();
      reference.style.cssText = 'position:fixed;top:0;left:0;height:20px';
      floating.style.cssText = `position:fixed;margin:0;padding:10px;border:1px solid;box-sizing:${boxSizing};max-height:${maxHeight}`;
      const inner = document.createElement('div');
      inner.style.height = '5000px';
      floating.append(inner);
      const authored = floating.style.maxHeight;
      const controller = new AnchorController(null, {
        floating: () => floating,
        reference: () => reference,
      });
      controller.start();
      // 20px of reference, the 4px gap and 8px of padding.
      const available = document.documentElement.clientHeight - 32;
      await expect
        .poll(() => floating.offsetHeight)
        .toBe(maxHeight === 'none' ? available : 60 + 22);
      expect(floating.style.overflowY).toBe(maxHeight === 'none' ? 'auto' : '');
      controller.stop();
      expect(floating.style.maxHeight).toBe(authored);
      expect(floating.style.overflowY).toBe('');
    }
  );

  it.each([
    ['none', '0px', 'border-box'],
    ['none', '4000px', 'content-box'],
    ['60px', '0px', 'content-box'],
  ])(
    'limits the width to the viewport and restores it on stop() (max-width %s, min-width %s, %s)',
    async (maxWidth, minWidth, boxSizing) => {
      scaffold();
      reference.style.cssText = 'position:fixed;top:0;left:0;height:20px';
      floating.style.cssText = `position:fixed;margin:0;padding:10px;border:1px solid;box-sizing:${boxSizing};max-width:${maxWidth};min-width:${minWidth}`;
      floating.innerHTML =
        '<div style="width:5000px;text-align:right"><button type="button">Last</button></div>';
      const { maxWidth: max, minWidth: min } = floating.style;
      const last = floating.querySelector('button')!;
      last.focus({ preventScroll: true });
      const controller = new AnchorController(null, {
        floating: () => floating,
        reference: () => reference,
      });
      controller.start();
      const available = document.documentElement.clientWidth - 16;
      await expect.poll(() => floating.offsetWidth).toBe(maxWidth === 'none' ? available : 60 + 22);
      await expect.poll(() => floating.getBoundingClientRect().left).toBe(8);
      // An element the controller made narrower scrolls, and shows the focused control.
      if (maxWidth === 'none') {
        await expect
          .poll(() => last.getBoundingClientRect().right)
          .toBeLessThanOrEqual(floating.getBoundingClientRect().right);
      }
      controller.stop();
      expect([floating.style.maxWidth, floating.style.minWidth]).toEqual([max, min]);
      expect(floating.style.overflowY).toBe('');
    }
  );

  it('marks every positioned surface print:hidden so it is not repeated on printed pages', async () => {
    scaffold();
    const { engine } = fakeEngine();
    const controller = new AnchorController(null, {
      engine,
      floating: () => floating,
      reference: () => reference,
    });
    expect(floating.classList.contains('sb:print:hidden')).toBe(false);
    controller.start();
    await Promise.resolve();
    expect(floating.classList.contains('sb:print:hidden')).toBe(true);
  });
});
