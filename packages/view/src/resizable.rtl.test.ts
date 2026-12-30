// The RTL half of the splitter's interaction model, kept in its own file like
// `overlays/menubar.rtl.test.ts` and `ui/tabs.rtl.test.ts` are kept apart from their a11y
// suites (design_system_authoring.md §5j): the orientation-contract assertions stay in
// `resizable.a11y.test.ts`, and the wrong-axis cases sit next to the inversion they guard.
//
// §5j rule 4: only the inline axis is direction-sensitive. In a splitter that governs two things:
//   1. A vertical separator's ArrowLeft/ArrowRight (the inline pair) — inverted under `dir=rtl`,
//      because the primary pane renders on the visual right there, so ArrowLeft grows it.
//   2. The pointer-to-percentage math, which reads a physical `clientX`: under rtl the primary
//      pane's size is measured inward from the host's right edge, not outward from its left.
// A horizontal separator's ArrowUp/ArrowDown (block axis) and both orientations' Home/End must not
// invert — asserted explicitly, not merely omitted, per §5j's own warning that an inversion-only
// suite would still pass if the wrong axis had been flipped.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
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
  el: ResizableElement;
  handle: HTMLElement;
  primary: HTMLElement;
}

function mount(attributes: Readonly<Record<string, string>> = {}): Mounted {
  const el = document.createElement('sb-resizable') as ResizableElement;
  el.setAttribute('aria-label', 'Sidebar and content');
  el.setAttribute('step', '5');
  el.setAttribute('value', '30');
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
  document.body.append(el);
  return { el, handle, primary };
}

describe('vertical separator arrow keys in a right-to-left document', () => {
  it('ArrowLeft GROWS the primary pane when the document direction is rtl', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { el, handle } = mount();
    key(handle, 'ArrowLeft');
    expect(el.value).toBe(35);
  });

  it('ArrowRight SHRINKS the primary pane when the document direction is rtl', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { el, handle } = mount();
    key(handle, 'ArrowRight');
    expect(el.value).toBe(25);
  });

  it('keeps the ltr mapping when the document has no direction (the default)', () => {
    const { el, handle } = mount();
    key(handle, 'ArrowRight');
    expect(el.value).toBe(35);
  });

  it('resolves direction from the nearest [dir] island, not the document', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const island = document.createElement('div');
    island.setAttribute('dir', 'ltr');
    document.body.append(island);
    const { el, handle } = mount();
    island.append(el);
    key(handle, 'ArrowRight');
    expect(el.value).toBe(35); // ltr mapping inside the island
  });

  it('re-reads direction on every keystroke, so a runtime flip takes effect immediately', () => {
    const { el, handle } = mount();
    key(handle, 'ArrowRight');
    expect(el.value).toBe(35);
    document.documentElement.setAttribute('dir', 'rtl');
    key(handle, 'ArrowRight');
    expect(el.value).toBe(30);
  });

  it('does NOT invert Home/End under rtl — they mean min/max, not left/right', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { el, handle } = mount({ max: '80', min: '20' });
    key(handle, 'Home');
    expect(el.value).toBe(20);
    key(handle, 'End');
    expect(el.value).toBe(80);
  });
});

describe('horizontal separator arrow keys are NOT direction-sensitive', () => {
  it('ArrowDown still grows the primary pane under rtl', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { el, handle } = mount({ orientation: 'horizontal' });
    key(handle, 'ArrowDown');
    expect(el.value).toBe(35);
  });

  it('ArrowUp still shrinks the primary pane under rtl', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { el, handle } = mount({ orientation: 'horizontal' });
    key(handle, 'ArrowUp');
    expect(el.value).toBe(25);
  });

  it('produces the same result under ltr and rtl for the block axis', () => {
    const ltr = mount({ orientation: 'horizontal' });
    key(ltr.handle, 'ArrowDown');
    document.documentElement.setAttribute('dir', 'rtl');
    const rtl = mount({ orientation: 'horizontal' });
    key(rtl.handle, 'ArrowDown');
    expect(rtl.el.value).toBe(ltr.el.value);
  });
});

describe('pointer drag measures from the inline-start edge, which mirrors under rtl', () => {
  function pointer(target: HTMLElement, type: string, clientX: number): void {
    target.dispatchEvent(
      new PointerEvent(type, { bubbles: true, cancelable: true, clientX, pointerId: 1 })
    );
  }

  /** Host spans 0..200. Under rtl the primary pane hangs off the right edge, so a handle whose
   * physical right edge is at 140 means a 60px (30%) primary pane. */
  function mountDraggableRtl(): Mounted {
    const mounted = mount();
    stubRect(mounted.el, { height: 100, left: 0, right: 200, width: 200 });
    stubRect(mounted.handle, { bottom: 100, height: 100, left: 116, right: 140, width: 24 });
    return mounted;
  }

  it('dragging LEFT grows the primary pane under rtl', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { el, handle } = mountDraggableRtl();
    pointer(handle, 'pointerdown', 134); // 6px inside the handle's right edge
    pointer(handle, 'pointermove', 106); // handle right edge would be 112 → 88px → 44%
    expect(el.value).toBe(44);
  });

  it('dragging RIGHT shrinks the primary pane under rtl', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { el, handle } = mountDraggableRtl();
    pointer(handle, 'pointerdown', 134);
    pointer(handle, 'pointermove', 174); // handle right edge would be 180 → 20px → 10%
    expect(el.value).toBe(10);
  });

  it('is the mirror image of the ltr result for the same gesture', () => {
    const ltr = mount();
    stubRect(ltr.el, { height: 100, left: 0, right: 200, width: 200 });
    stubRect(ltr.handle, { bottom: 100, height: 100, left: 60, right: 84, width: 24 });
    pointer(ltr.handle, 'pointerdown', 66);
    pointer(ltr.handle, 'pointermove', 94); // +28px → 44%
    expect(ltr.el.value).toBe(44);

    document.documentElement.setAttribute('dir', 'rtl');
    const rtl = mountDraggableRtl();
    pointer(rtl.handle, 'pointerdown', 134);
    pointer(rtl.handle, 'pointermove', 106); // -28px → also 44%
    expect(rtl.el.value).toBe(ltr.el.value);
  });
});
