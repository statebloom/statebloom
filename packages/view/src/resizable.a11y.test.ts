// a11y coverage for ResizableElement. Modeled on `overlays/menubar-element.a11y.test.ts`'s
// structure (mount helper + plain DOM assertions), extended for the three things a menubar has no
// analog of: a numeric `aria-value*` contract on a focusable `role="separator"`, a pointer-drag
// interaction (pointer capture + `pointercancel`), and the WCAG 2.2 SC 2.5.7
// single-pointer-without-dragging alternative.
//
// See `resizable.ts`'s module header for the light-DOM contract
// (`data-resizable-pane` / `data-resizable-handle` / `data-resizable-step`) and the full design
// rationale, including why the step controls are siblings of the separator rather than children.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { capture } from './diagnostics.js';
import { ResizableElement } from './resizable.js';

beforeAll(() => {
  if (!customElements.get('sb-resizable')) {
    customElements.define('sb-resizable', ResizableElement);
  }
});

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute('dir');
});

function key(target: HTMLElement, k: string): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: k });
  target.dispatchEvent(event);
  return event;
}

/** The pointer path is pure rect arithmetic, so the two rects it reads are stubbed explicitly per
 * test. */
function stubRect(node: Element, rect: Partial<DOMRect>): void {
  const full: DOMRect = {
    bottom: 0,
    height: 0,
    left: 0,
    right: 0,
    toJSON: () => ({}),
    top: 0,
    width: 0,
    x: 0,
    y: 0,
    ...rect,
  };
  node.getBoundingClientRect = () => full;
}

interface Mounted {
  decrease: HTMLButtonElement;
  el: ResizableElement;
  handle: HTMLElement;
  increase: HTMLButtonElement;
  onChange: ReturnType<typeof vi.fn>;
  primary: HTMLElement;
  secondary: HTMLElement;
}

/** The light-DOM contract from `resizable.ts`'s header: two panes with a handle between them. */
function mount(attributes: Readonly<Record<string, string>> = {}): Mounted {
  const el = document.createElement('sb-resizable') as ResizableElement;
  el.setAttribute('aria-label', 'Sidebar and content');
  for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);

  const primary = document.createElement('div');
  primary.dataset.resizablePane = '';
  primary.textContent = 'Primary pane';

  const handle = document.createElement('div');
  handle.dataset.resizableHandle = '';

  const secondary = document.createElement('div');
  secondary.dataset.resizablePane = '';
  secondary.textContent = 'Secondary pane';

  el.append(primary, handle, secondary);
  const onChange = vi.fn();
  el.addEventListener('size-change', onChange);
  document.body.append(el);

  const steps = el.querySelectorAll<HTMLButtonElement>('[data-resizable-step]');
  const decrease = [...steps].find((b) => b.dataset.resizableStep === 'decrease');
  const increase = [...steps].find((b) => b.dataset.resizableStep === 'increase');
  if (!decrease || !increase) throw new Error('step controls missing');

  return { decrease, el, handle, increase, onChange, primary, secondary };
}

describe('resizable separator semantics (APG Window Splitter)', () => {
  it('makes the handle a focusable role="separator" with the full aria-value* set', () => {
    const { handle } = mount({ max: '80', min: '20', value: '40' });
    expect(handle.getAttribute('role')).toBe('separator');
    expect(handle.getAttribute('tabindex')).toBe('0');
    expect(handle.getAttribute('aria-valuemin')).toBe('20');
    expect(handle.getAttribute('aria-valuemax')).toBe('80');
    expect(handle.getAttribute('aria-valuenow')).toBe('40');
  });

  it('defaults aria-orientation to vertical (side-by-side panes) and mirrors the attribute', () => {
    expect(mount().handle.getAttribute('aria-orientation')).toBe('vertical');
    expect(mount({ orientation: 'horizontal' }).handle.getAttribute('aria-orientation')).toBe(
      'horizontal'
    );
  });

  it('gives the separator an accessible name from the host aria-label', () => {
    const { handle } = mount();
    expect(handle.getAttribute('aria-label')).toBe('Sidebar and content');
  });

  it('prefers a handle-authored accessible name over the host one', () => {
    const el = document.createElement('sb-resizable') as ResizableElement;
    el.setAttribute('aria-label', 'Host name');
    const primary = document.createElement('div');
    primary.dataset.resizablePane = '';
    const handle = document.createElement('div');
    handle.dataset.resizableHandle = '';
    handle.setAttribute('aria-label', 'Handle name');
    const secondary = document.createElement('div');
    secondary.dataset.resizablePane = '';
    el.append(primary, handle, secondary);
    document.body.append(el);
    expect(handle.getAttribute('aria-label')).toBe('Handle name');
  });

  it('passes an aria-labelledby host reference through to the separator', () => {
    const { handle } = mount({ 'aria-labelledby': 'external-heading' });
    expect(handle.getAttribute('aria-labelledby')).toBe('external-heading');
    expect(handle.hasAttribute('aria-label')).toBe(false);
  });

  it('points aria-controls at the primary pane, generating an id when it has none', () => {
    const { handle, primary } = mount();
    expect(primary.id).not.toBe('');
    expect(handle.getAttribute('aria-controls')).toBe(primary.id);
  });

  it('keeps a consumer-authored primary pane id', () => {
    const el = document.createElement('sb-resizable') as ResizableElement;
    el.setAttribute('aria-label', 'Split');
    const primary = document.createElement('div');
    primary.dataset.resizablePane = '';
    primary.id = 'my-sidebar';
    const handle = document.createElement('div');
    handle.dataset.resizableHandle = '';
    const secondary = document.createElement('div');
    secondary.dataset.resizablePane = '';
    el.append(primary, handle, secondary);
    document.body.append(el);
    expect(handle.getAttribute('aria-controls')).toBe('my-sidebar');
  });

  it('sizes the primary pane to aria-valuenow so the two never drift apart', () => {
    const { el, handle, primary } = mount({ value: '35' });
    expect(primary.style.flexBasis).toBe('35%');
    el.value = 55;
    expect(handle.getAttribute('aria-valuenow')).toBe('55');
    expect(primary.style.flexBasis).toBe('55%');
  });

  it('exposes a horizontal orientation as :state(horizontal) (ADR-0008)', () => {
    const { el } = mount();
    expect(el.matches(':state(horizontal)')).toBe(false);
    el.orientation = 'horizontal';
    expect(el.matches(':state(horizontal)')).toBe(true);
    el.orientation = 'vertical';
    expect(el.matches(':state(horizontal)')).toBe(false);
  });
});

describe('resizable keyboard model (APG Window Splitter)', () => {
  it('steps the separator with the inline-axis arrows when it is vertical', () => {
    const { el, handle } = mount({ step: '5', value: '40' });
    key(handle, 'ArrowRight');
    expect(el.value).toBe(45);
    key(handle, 'ArrowLeft');
    key(handle, 'ArrowLeft');
    expect(el.value).toBe(35);
    expect(handle.getAttribute('aria-valuenow')).toBe('35');
  });

  it('clamps at min and max instead of running past them', () => {
    const { el, handle } = mount({ max: '60', min: '20', step: '25', value: '25' });
    key(handle, 'ArrowLeft');
    expect(el.value).toBe(20);
    key(handle, 'ArrowLeft');
    expect(el.value).toBe(20);
    key(handle, 'ArrowRight');
    key(handle, 'ArrowRight');
    expect(el.value).toBe(60);
  });

  it('jumps to min on Home and to max on End', () => {
    const { el, handle } = mount({ max: '75', min: '15', value: '40' });
    key(handle, 'Home');
    expect(el.value).toBe(15);
    key(handle, 'End');
    expect(el.value).toBe(75);
  });

  it('ignores the block-axis arrows on a vertical separator', () => {
    const { el, handle } = mount({ value: '40' });
    const up = key(handle, 'ArrowUp');
    const down = key(handle, 'ArrowDown');
    expect(el.value).toBe(40);
    expect(up.defaultPrevented).toBe(false);
    expect(down.defaultPrevented).toBe(false);
  });

  it('uses the block-axis arrows — and ignores the inline pair — on a horizontal separator', () => {
    const { el, handle } = mount({ orientation: 'horizontal', step: '10', value: '40' });
    key(handle, 'ArrowDown');
    expect(el.value).toBe(50);
    key(handle, 'ArrowUp');
    key(handle, 'ArrowUp');
    expect(el.value).toBe(30);
    key(handle, 'ArrowRight');
    expect(el.value).toBe(30);
  });

  it('preventDefaults the keys it consumes so the page does not scroll under the splitter', () => {
    const { handle } = mount();
    expect(key(handle, 'ArrowRight').defaultPrevented).toBe(true);
    expect(key(handle, 'Home').defaultPrevented).toBe(true);
    expect(key(handle, 'End').defaultPrevented).toBe(true);
    expect(key(handle, 'Enter').defaultPrevented).toBe(true);
  });

  it('collapses to min on Enter and restores the previous position on the next Enter', () => {
    const { el, handle } = mount({ min: '15', value: '48' });
    key(handle, 'Enter');
    expect(el.value).toBe(15);
    expect(el.matches(':state(collapsed)')).toBe(true);
    key(handle, 'Enter');
    expect(el.value).toBe(48);
    expect(el.matches(':state(collapsed)')).toBe(false);
  });

  it('forgets the collapse memory once the separator is moved by any other means', () => {
    const { el, handle } = mount({ min: '15', step: '5', value: '48' });
    key(handle, 'Enter');
    expect(el.value).toBe(15);
    key(handle, 'ArrowRight');
    expect(el.value).toBe(20);
    expect(el.matches(':state(collapsed)')).toBe(false);
    key(handle, 'Enter');
    expect(el.value).toBe(15); // collapses again rather than restoring the stale 48
  });

  it('emits one size-change per key', () => {
    const { handle, onChange } = mount({ step: '5', value: '40' });
    key(handle, 'ArrowRight');
    key(handle, 'Home');
    expect(onChange).toHaveBeenCalledTimes(2);
    const second = onChange.mock.calls[1]?.[0] as CustomEvent | undefined;
    expect(second?.detail).toEqual({ dragging: false, value: 10 });
    expect((second?.target as ResizableElement | undefined)?.value).toBe(10);
  });

  it('does not emit size-change when a key would move the separator past a bound', () => {
    const { handle, onChange } = mount({ min: '20', value: '20' });
    key(handle, 'Home');
    key(handle, 'ArrowLeft');
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('resizable SC 2.5.7 single-pointer alternative', () => {
  it('renders decrease/increase step controls as real named buttons', () => {
    const { decrease, increase } = mount();
    expect(decrease.tagName).toBe('BUTTON');
    expect(decrease.getAttribute('type')).toBe('button');
    expect(decrease.getAttribute('aria-label')).not.toBe(null);
    expect(decrease.getAttribute('aria-label')).not.toBe('');
    expect(increase.getAttribute('aria-label')).not.toBe('');
  });

  it('places the step controls OUTSIDE the separator (role="separator" has presentational children)', () => {
    const { decrease, handle, increase } = mount();
    expect(handle.contains(decrease)).toBe(false);
    expect(handle.contains(increase)).toBe(false);
  });

  it('resizes by one step per click — no dragging movement involved', () => {
    const { decrease, el, increase } = mount({ step: '5', value: '40' });
    increase.click();
    expect(el.value).toBe(45);
    decrease.click();
    decrease.click();
    expect(el.value).toBe(35);
  });

  it('clamps the step controls at the bounds like the keyboard does', () => {
    const { decrease, el, increase } = mount({ max: '60', min: '30', step: '25', value: '35' });
    decrease.click();
    decrease.click();
    expect(el.value).toBe(30);
    increase.click();
    increase.click();
    expect(el.value).toBe(60);
  });

  it('points the step controls at the pane they resize', () => {
    const { decrease, increase, primary } = mount();
    expect(decrease.getAttribute('aria-controls')).toBe(primary.id);
    expect(increase.getAttribute('aria-controls')).toBe(primary.id);
  });

  it('lets the consumer author the step controls (labels/styling) instead of generating them', () => {
    const el = document.createElement('sb-resizable') as ResizableElement;
    el.setAttribute('aria-label', 'Split');
    el.setAttribute('value', '40');
    el.setAttribute('step', '5');
    const primary = document.createElement('div');
    primary.dataset.resizablePane = '';
    const handle = document.createElement('div');
    handle.dataset.resizableHandle = '';
    const authored = document.createElement('button');
    authored.dataset.resizableStep = 'increase';
    authored.textContent = 'Wider';
    const secondary = document.createElement('div');
    secondary.dataset.resizablePane = '';
    el.append(primary, handle, authored, secondary);
    document.body.append(el);

    const generated = [
      ...el.querySelectorAll<HTMLButtonElement>('[data-resizable-step="increase"]'),
    ];
    expect(generated).toHaveLength(1);
    expect(generated[0]).toBe(authored);
    expect(authored.textContent).toBe('Wider'); // untouched: the consumer owns its own label
    authored.click();
    expect(el.value).toBe(45);
  });

  it('overrides the generated labels from attributes so a host can localise them', () => {
    const { decrease, increase } = mount({
      'decrease-label': 'Seitenleiste verkleinern',
      'increase-label': 'Seitenleiste vergrößern',
    });
    expect(decrease.getAttribute('aria-label')).toBe('Seitenleiste verkleinern');
    expect(increase.getAttribute('aria-label')).toBe('Seitenleiste vergrößern');
  });
});

describe('resizable step control order and bounds', () => {
  /** Mounts with the given authored step buttons directly after the handle. */
  function mountAuthored(...directions: readonly string[]): ResizableElement {
    const el = document.createElement('sb-resizable') as ResizableElement;
    el.setAttribute('aria-label', 'Split');
    const primary = document.createElement('div');
    primary.dataset.resizablePane = '';
    const handle = document.createElement('div');
    handle.dataset.resizableHandle = '';
    const authored = directions.map((direction) => {
      const button = document.createElement('button');
      button.dataset.resizableStep = direction;
      return button;
    });
    const secondary = document.createElement('div');
    secondary.dataset.resizablePane = '';
    el.append(primary, handle, ...authored, secondary);
    document.body.append(el);
    return el;
  }

  const disabled = (...controls: HTMLElement[]): (string | null)[] =>
    controls.map((c) => c.getAttribute('aria-disabled'));

  it.each([[[]], [['decrease']], [['increase']]])(
    'keeps decrease before increase with authored %j, across reconnects',
    (authored) => {
      const el = mountAuthored(...authored);
      for (let connects = 0; connects < 2; connects += 1) {
        const order = [...el.querySelectorAll<HTMLElement>('[data-resizable-step]')].map(
          (b) => b.dataset.resizableStep
        );
        expect(order).toEqual(['decrease', 'increase']);
        el.remove();
        document.body.append(el);
      }
    }
  );

  it('marks the control at its bound aria-disabled, without removing it from the tab order', () => {
    const { decrease, el, handle, increase } = mount({ max: '60', min: '20', value: '20' });
    expect(disabled(decrease, increase)).toEqual(['true', null]);
    expect(decrease.disabled).toBe(false);
    key(handle, 'End');
    expect(disabled(decrease, increase)).toEqual([null, 'true']);
    el.value = 40;
    expect(disabled(decrease, increase)).toEqual([null, null]);
    key(handle, 'Enter'); // collapse to min
    expect(disabled(decrease, increase)).toEqual(['true', null]);
  });

  it('follows min and max changed at runtime, disabling both when the range is empty', () => {
    const { decrease, el, increase } = mount({ value: '50' });
    el.setAttribute('min', '50');
    expect(disabled(decrease, increase)).toEqual(['true', null]);
    el.setAttribute('max', '50');
    expect(disabled(decrease, increase)).toEqual(['true', 'true']);
    el.setAttribute('min', '10');
    el.setAttribute('max', '90');
    expect(disabled(decrease, increase)).toEqual([null, null]);
  });

  it('data-disabled follows the bound on both kinds of button, whatever the author wrote', () => {
    const el = mountAuthored('increase');
    const increase = el.querySelector<HTMLElement>('[data-resizable-step="increase"]')!;
    const decrease = el.querySelector<HTMLElement>('[data-resizable-step="decrease"]')!;
    increase.setAttribute('aria-disabled', 'true');
    const atBound = (): boolean[] =>
      [decrease, increase].map((control) => control.hasAttribute('data-disabled'));
    expect(atBound()).toEqual([false, false]);
    el.value = 10;
    expect(atBound()).toEqual([true, false]);
    el.value = 90;
    expect(atBound()).toEqual([false, true]);
    el.value = 50;
    expect(atBound()).toEqual([false, false]);
  });

  it('never overrides an aria-disabled the author wrote on their own button', () => {
    const el = mountAuthored('decrease', 'increase');
    const [decrease, increase] = [...el.querySelectorAll<HTMLElement>('button')];
    if (!decrease || !increase) throw new Error('step controls missing');
    decrease.setAttribute('aria-disabled', 'false');
    increase.setAttribute('aria-disabled', 'true');
    el.value = 10;
    expect(disabled(decrease, increase)).toEqual(['false', 'true']);
    el.value = 50;
    expect(disabled(decrease, increase)).toEqual(['false', 'true']);
  });

  it('removes the aria-disabled it set on an authored button once off the bound', () => {
    const el = mountAuthored('decrease', 'increase');
    const decrease = el.querySelector<HTMLElement>('button');
    if (!decrease) throw new Error('step control missing');
    el.value = 10;
    expect(decrease.getAttribute('aria-disabled')).toBe('true');
    el.value = 50;
    expect(decrease.hasAttribute('aria-disabled')).toBe(false);
  });

  it('a step button the author marked aria-disabled does nothing, by pointer or keyboard', async () => {
    const el = mountAuthored('decrease', 'increase');
    const increase = el.querySelectorAll<HTMLElement>('button')[1]!;
    increase.textContent = '+';
    increase.setAttribute('aria-disabled', 'true');
    const changed = vi.fn();
    el.addEventListener('size-change', changed);
    const press = async (): Promise<void> => {
      // `force`: Playwright waits for an `aria-disabled` control to be enabled before it clicks.
      await userEvent.click(increase, { force: true });
      increase.focus();
      await userEvent.keyboard('{Enter}');
    };
    await press();
    expect(el.value).toBe(50);
    expect(changed).not.toHaveBeenCalled();

    increase.setAttribute('aria-disabled', 'false');
    await press();
    expect(el.value).toBe(60);
  });

  it('a copy made at a bound frees the button when it leaves the bound', () => {
    const el = mountAuthored('decrease', 'increase');
    el.value = 10;
    const copy = el.cloneNode(true) as ResizableElement;
    el.remove();
    copy.setAttribute('value', '10');
    document.body.append(copy);
    const [decrease, increase] = [...copy.querySelectorAll<HTMLElement>('button')];
    expect(disabled(decrease!, increase!)).toEqual(['true', null]);
    increase!.click();
    expect(disabled(decrease!, increase!)).toEqual([null, null]);
    decrease!.click();
    expect(copy.value).toBe(10);
  });
});

describe('resizable pointer drag', () => {
  function pointer(target: HTMLElement, type: string, coord: number, axis: 'x' | 'y' = 'x'): void {
    target.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX: axis === 'x' ? coord : 0,
        clientY: axis === 'y' ? coord : 0,
        pointerId: 1,
      })
    );
  }

  /** Host 0..200 wide; the handle currently sits at 60..84 (a 30% primary pane + a 24px gutter). */
  function mountDraggable(): Mounted {
    const mounted = mount({ step: '5', value: '30' });
    stubRect(mounted.el, { height: 100, left: 0, right: 200, width: 200 });
    stubRect(mounted.handle, { bottom: 100, height: 100, left: 60, right: 84, width: 24 });
    return mounted;
  }

  // A synthetic pointer is never active, so the platform's pointer capture throws for it, which is why
  // `resizable.ts` wraps both in try/catch. Installing them as own properties here proves the
  // element does call capture in a real UA — and the sibling test below proves the absent-API path
  // still drags rather than throwing.
  it('captures the pointer so a drag that leaves the handle keeps tracking', () => {
    const { handle } = mountDraggable();
    const capture = vi.fn();
    const release = vi.fn();
    Object.assign(handle, { releasePointerCapture: release, setPointerCapture: capture });
    pointer(handle, 'pointerdown', 66);
    expect(capture).toHaveBeenCalledWith(1);
    pointer(handle, 'pointerup', 106);
    expect(release).toHaveBeenCalledWith(1);
  });

  it('still drags on a platform that does not implement pointer capture', () => {
    const { el, handle } = mountDraggable();
    Object.assign(handle, { releasePointerCapture: undefined, setPointerCapture: undefined });
    pointer(handle, 'pointerdown', 66);
    pointer(handle, 'pointermove', 106);
    expect(el.value).toBe(50);
  });

  it('moves the separator to the pointer and keeps aria-valuenow in step with the pane', () => {
    const { el, handle, primary } = mountDraggable();
    pointer(handle, 'pointerdown', 66); // 6px into the handle
    pointer(handle, 'pointermove', 106); // handle start would be 100 → 50%
    expect(el.value).toBe(50);
    expect(handle.getAttribute('aria-valuenow')).toBe('50');
    expect(primary.style.flexBasis).toBe('50%');
  });

  it('exposes data-dragging for the duration of the drag only', () => {
    const { handle } = mountDraggable();
    expect(handle.hasAttribute('data-dragging')).toBe(false);
    pointer(handle, 'pointerdown', 66);
    expect(handle.hasAttribute('data-dragging')).toBe(true);
    pointer(handle, 'pointerup', 106);
    expect(handle.hasAttribute('data-dragging')).toBe(false);
  });

  // The element `preventDefault()`s pointerdown (to suppress the drag's text selection), which also
  // suppresses the focus a mousedown would have given the handle — so it must move focus itself, or
  // grabbing the divider and then reaching for the arrow keys would do nothing.
  it('focuses the separator on pointerdown so the keyboard model is reachable after a grab', () => {
    const { handle } = mountDraggable();
    pointer(handle, 'pointerdown', 66);
    expect(document.activeElement).toBe(handle);
  });

  it('ignores pointermove when no drag is in progress', () => {
    const { el, handle } = mountDraggable();
    pointer(handle, 'pointermove', 180);
    expect(el.value).toBe(30);
  });

  it('stops tracking after pointerup', () => {
    const { el, handle } = mountDraggable();
    pointer(handle, 'pointerdown', 66);
    pointer(handle, 'pointerup', 106);
    expect(el.value).toBe(50);
    pointer(handle, 'pointermove', 180);
    expect(el.value).toBe(50);
  });

  it('ends the drag on pointercancel and clears data-dragging', () => {
    const { el, handle } = mountDraggable();
    pointer(handle, 'pointerdown', 66);
    pointer(handle, 'pointermove', 106);
    pointer(handle, 'pointercancel', 106);
    expect(handle.hasAttribute('data-dragging')).toBe(false);
    pointer(handle, 'pointermove', 180);
    expect(el.value).toBe(50);
  });

  it('clamps a drag that runs past the bounds', () => {
    const { el, handle } = mountDraggable();
    pointer(handle, 'pointerdown', 66);
    pointer(handle, 'pointermove', 400);
    expect(el.value).toBe(90);
    pointer(handle, 'pointermove', -400);
    expect(el.value).toBe(10);
  });

  it('drags along the block axis when the separator is horizontal', () => {
    const mounted = mount({ orientation: 'horizontal', value: '30' });
    stubRect(mounted.el, { bottom: 200, height: 200, right: 100, width: 100 });
    stubRect(mounted.handle, { bottom: 84, height: 24, right: 100, top: 60, width: 100 });
    pointer(mounted.handle, 'pointerdown', 66, 'y');
    pointer(mounted.handle, 'pointermove', 106, 'y');
    expect(mounted.el.value).toBe(50);
  });

  it('does not divide by a zero-sized host', () => {
    const { el, handle } = mount({ value: '30' });
    stubRect(el, {});
    pointer(handle, 'pointerdown', 66);
    pointer(handle, 'pointermove', 106);
    expect(el.value).toBe(30);
  });
});

describe('resizable configuration surface', () => {
  it('reflects a runtime value attribute change', () => {
    const { el, handle } = mount({ value: '30' });
    el.setAttribute('value', '70');
    expect(el.value).toBe(70);
    expect(handle.getAttribute('aria-valuenow')).toBe('70');
  });

  it('re-lays out when the orientation attribute flips at runtime', () => {
    const { el, handle } = mount();
    expect(el.style.flexDirection).toBe('row');
    el.setAttribute('orientation', 'horizontal');
    expect(el.style.flexDirection).toBe('column');
    expect(handle.getAttribute('aria-orientation')).toBe('horizontal');
  });

  it('clamps an out-of-range initial value into the configured bounds', () => {
    expect(mount({ max: '80', min: '20', value: '5' }).el.value).toBe(20);
    expect(mount({ max: '80', min: '20', value: '95' }).el.value).toBe(80);
  });

  it('falls back to sane defaults when the numeric attributes are absent or unparseable', () => {
    const { el } = mount({ max: 'wide', min: 'narrow', step: 'lots' });
    expect(el.min).toBe(10);
    expect(el.max).toBe(90);
    expect(el.step).toBe(5);
    expect(el.value).toBe(50);
  });

  it('is inert with a malformed light DOM rather than throwing', () => {
    const el = document.createElement('sb-resizable') as ResizableElement;
    el.setAttribute('aria-label', 'Broken');
    el.textContent = 'no panes here';
    expect(() => document.body.append(el)).not.toThrow();
  });

  it('detaches its listeners on disconnect and re-wires idempotently on reconnect', () => {
    const { el, handle } = mount({ step: '5', value: '40' });
    el.remove();
    key(handle, 'ArrowRight');
    expect(el.value).toBe(40);
    document.body.append(el);
    expect(el.querySelectorAll('[data-resizable-step]')).toHaveLength(2);
    key(handle, 'ArrowRight');
    expect(el.value).toBe(45);
  });
});

describe('resizable drag ends and resolution', () => {
  function pointer(target: HTMLElement, type: string, x: number): void {
    target.dispatchEvent(
      new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, pointerId: 1 })
    );
  }

  // Losing pointer capture without a pointerup/pointercancel ends the drag, so a later hover move
  // with the same pointer id does not resize.
  it('ends the drag on lostpointercapture', () => {
    const { el, handle } = mount({ value: '40' });
    stubRect(el, { height: 100, left: 0, right: 1000, width: 1000 });
    stubRect(handle, { bottom: 100, height: 100, left: 400, right: 404, width: 4 });
    pointer(handle, 'pointerdown', 400);
    pointer(handle, 'pointermove', 500);
    expect(el.value).toBe(50);
    handle.dispatchEvent(new Event('lostpointercapture'));
    expect(handle.hasAttribute('data-dragging')).toBe(false);
    pointer(handle, 'pointermove', 800);
    expect(el.value).toBe(50);
  });

  // A drag resolves below a whole percent (one percent is 25.6 px on a 2560 px host) and measures
  // the content box, because `value` is documented as a percentage of the content box.
  it('a drag resolves below a whole percent, measured against the content box', () => {
    const { el, handle } = mount({ value: '40' });
    stubRect(el, { height: 100, left: 0, right: 2000, width: 2000 });
    stubRect(handle, { bottom: 100, height: 100, left: 800, right: 804, width: 4 });
    pointer(handle, 'pointerdown', 800);
    pointer(handle, 'pointermove', 805); // +5 px of 2000 = +0.25 %
    expect(el.value).toBe(40.25);
    pointer(handle, 'pointerup', 805);

    // 100 px of padding on each side: the content box is 1800 px wide. The
    // padding is the geometry under test, not a styling choice, so it is written from the number.
    const pad = 100;
    el.style.paddingLeft = `${pad}px`;
    el.style.paddingRight = `${pad}px`;
    pointer(handle, 'pointerdown', 820);
    pointer(handle, 'pointermove', 1000); // +180 px of 1800 = +10 %
    expect(el.value).toBe(50.25);
  });
});

// What one move costs, counted and not timed. The moves run in one task, so nothing else in the page
// reads or writes in between.
describe('resizable work per pointer move', () => {
  function drag(moves: number): { records: MutationRecord[]; styleReads: number; value: number } {
    const { el, handle } = mount({ value: '30' });
    el.style.width = '1000px';
    const { x, y } = handle.getBoundingClientRect();
    const pointer = (type: string, clientX: number): void =>
      void handle.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          clientX,
          clientY: y,
          pointerId: 1,
        })
      );
    const styles = vi.spyOn(window, 'getComputedStyle');
    const observer = new MutationObserver(() => {});
    pointer('pointerdown', x);
    observer.observe(el, { attributes: true, childList: true, subtree: true });
    for (let i = 1; i <= moves; i += 1) pointer('pointermove', x + i * 10);
    const records = observer.takeRecords();
    const styleReads = styles.mock.calls.length;
    observer.disconnect();
    styles.mockRestore();
    pointer('pointerup', x + moves * 10);
    return { records, styleReads, value: el.value };
  }

  it('reads the computed style as often for thirty moves as for two', () => {
    const short = drag(2);
    const long = drag(30);
    expect([short.value, long.value]).toEqual([32, 60]);
    expect(long.styleReads).toBe(short.styleReads);
  });

  it('writes the pane size and the two values of the separator, and nothing else', () => {
    const { records } = drag(30);
    const writes = new Map<string, number>();
    for (const { attributeName, target } of records) {
      const part =
        (target as HTMLElement).dataset.resizableHandle === undefined ? 'pane' : 'handle';
      const name = `${part} ${attributeName}`;
      writes.set(name, (writes.get(name) ?? 0) + 1);
    }
    expect(Object.fromEntries(writes)).toEqual({
      'handle aria-valuenow': 30,
      'handle aria-valuetext': 30,
      'pane style': 30,
    });
  });
});

// Real pointer input on a real layout: a gutter with padding, so the handle starts a few pixels after
// the pane it sizes.
describe('resizable press without a drag', () => {
  it.each([
    ['vertical', 'ltr'],
    ['vertical', 'rtl'],
    ['horizontal', 'ltr'],
  ])('clicking a %s separator in a padded gutter (%s) keeps the size', async (orientation, dir) => {
    document.body.innerHTML = `
      <sb-resizable aria-label="Panes" orientation="${orientation}" dir="${dir}" value="33.333"
        style="width: 400px; height: 300px; border: 3px solid; padding: 5px">
        <div data-resizable-pane style="padding: 6px">Left</div>
        <div data-resizable-gutter style="padding: 4px"><div data-resizable-handle></div></div>
        <div data-resizable-pane>Right</div>
      </sb-resizable>`;
    const el = document.querySelector<ResizableElement>('sb-resizable')!;
    const reported = vi.fn();
    el.addEventListener('size-change', reported);
    const handle = el.querySelector<HTMLElement>('[data-resizable-handle]')!;
    for (let i = 0; i < 4; i += 1) await userEvent.click(handle);
    expect(document.activeElement).toBe(handle);
    expect(el.value).toBe(33.333);
    expect(reported).not.toHaveBeenCalled();
  });
});

describe('resizable separator name (#399)', () => {
  it('follows the host label and labelledby after connect', () => {
    const { el, handle } = mount();
    expect(handle.getAttribute('aria-label')).toBe('Sidebar and content');

    el.setAttribute('aria-label', 'Barre latérale et contenu');
    expect(handle.getAttribute('aria-label')).toBe('Barre latérale et contenu');

    el.setAttribute('aria-labelledby', 'split-title');
    expect(handle.getAttribute('aria-labelledby')).toBe('split-title');
    expect(handle.hasAttribute('aria-label')).toBe(false);

    el.removeAttribute('aria-labelledby');
    el.removeAttribute('aria-label');
    expect(handle.hasAttribute('aria-labelledby')).toBe(false);
    expect(handle.hasAttribute('aria-label')).toBe(false);
  });

  it('never overwrites a name authored on the handle', () => {
    const { el, handle } = mount();
    handle.setAttribute('aria-label', 'Splitter');
    el.setAttribute('aria-label', 'Changed');
    expect(handle.getAttribute('aria-label')).toBe('Splitter');
  });

  it('reports an unnamed separator once, and not a named one', async () => {
    const diagnostics = capture();
    vi.useFakeTimers();
    try {
      mount();
      const { el } = mount();
      el.removeAttribute('aria-label');
      await vi.runAllTimersAsync();
      el.remove();
      document.body.append(el);
      await vi.runAllTimersAsync();
      expect(diagnostics.events.map((event) => event.code)).toEqual(['SB405']);
    } finally {
      diagnostics.stop();
      vi.useRealTimers();
    }
  });
});
