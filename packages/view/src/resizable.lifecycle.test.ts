// Lifecycle coverage for ResizableElement: re-insertion keeps the user's size, and children that
// arrive after the host connected still get wired.
import { afterEach, beforeAll, describe, expect, it, type Mock, vi } from 'vitest';
import { ResizableElement } from './resizable.js';

beforeAll(() => {
  if (!customElements.get('sb-resizable')) {
    customElements.define('sb-resizable', ResizableElement);
  }
});

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

const key = (target: HTMLElement, k: string): void =>
  void target.dispatchEvent(
    new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: k })
  );

function pane(): HTMLElement {
  const el = document.createElement('div');
  el.setAttribute('data-resizable-pane', '');
  return el;
}

function handleEl(): HTMLElement {
  const el = document.createElement('div');
  el.setAttribute('data-resizable-handle', '');
  return el;
}

function mount(): { el: ResizableElement; handle: HTMLElement } {
  const el = document.createElement('sb-resizable') as ResizableElement;
  el.setAttribute('aria-label', 'Sidebar');
  el.setAttribute('value', '30');
  el.setAttribute('step', '5');
  const handle = handleEl();
  el.append(pane(), handle, pane());
  document.body.append(el);
  return { el, handle };
}

describe('re-insertion', () => {
  it('keeps the size the user set', () => {
    const { el, handle } = mount();
    const changes: number[] = [];
    el.addEventListener('size-change', (e) => changes.push((e.target as ResizableElement).value));
    key(handle, 'ArrowRight');
    key(handle, 'ArrowRight');
    expect(el.value).toBe(40);

    const other = document.createElement('div');
    document.body.append(other);
    other.append(el);

    expect(changes).toEqual([35, 40]);
    expect(el.value).toBe(40);
    expect(handle.getAttribute('aria-valuenow')).toBe('40');
    // listeners were re-attached exactly once: one key press moves one step
    key(handle, 'ArrowRight');
    expect(el.value).toBe(45);
  });

  it('honours the authored value on the first connect and a later setAttribute', () => {
    const { el, handle } = mount();
    expect(el.value).toBe(30);
    el.setAttribute('value', '60');
    expect(el.value).toBe(60);
    expect(handle.getAttribute('aria-valuenow')).toBe('60');
    // an attribute written while detached lands too
    el.remove();
    el.setAttribute('value', '25');
    document.body.append(el);
    expect(el.value).toBe(25);
    expect(handle.getAttribute('aria-valuenow')).toBe('25');
  });
});

describe('children that arrive after connect', () => {
  it('wires panes and handle appended after the host connected', async () => {
    const el = document.createElement('sb-resizable') as ResizableElement;
    el.setAttribute('aria-label', 'Sidebar and content');
    el.setAttribute('value', '30');
    document.body.append(el); // parser start-tag order: connected with no children
    const pane1 = pane();
    const handle = handleEl();
    el.append(pane1, handle, pane());
    await Promise.resolve();
    await Promise.resolve(); // MutationObserver callbacks run as microtasks

    expect(handle.getAttribute('role')).toBe('separator');
    expect(handle.getAttribute('aria-label')).toBe('Sidebar and content');
    expect(pane1.style.flexBasis).toBe('30%');
    key(handle, 'ArrowRight');
    expect(el.value).toBe(35);
    // generated step controls are wired as well
    el.querySelector<HTMLElement>('[data-resizable-step="increase"]')!.click();
    expect(el.value).toBe(40);
  });

  it('wires a handle nested in a late gutter wrapper', async () => {
    const el = document.createElement('sb-resizable') as ResizableElement;
    document.body.append(el);
    const gutter = document.createElement('div');
    const handle = handleEl();
    gutter.append(handle);
    el.append(pane(), gutter, pane());
    await Promise.resolve(); // MutationObserver callbacks run as microtasks
    expect(handle.getAttribute('role')).toBe('separator');
  });

  // The HTML parser may yield anywhere in the subtree, and a template may render its parts in turns.
  it('waits for the second pane before it completes the step buttons', async () => {
    const el = document.createElement('sb-resizable') as ResizableElement;
    el.setAttribute('aria-label', 'Sidebar and content');
    document.body.append(el);
    const first = pane();
    const handle = handleEl();
    el.append(first, handle);
    await Promise.resolve(); // MutationObserver callbacks run as microtasks
    expect(first.style.flexBasis).toBe('50%');
    // Nothing answers its keys yet, so it is no Tab stop and no separator.
    expect(handle.hasAttribute('tabindex')).toBe(false);
    expect(handle.hasAttribute('role')).toBe(false);

    const second = pane();
    const [decrease, increase] = ['decrease', 'increase'].map((direction) => {
      const button = document.createElement('button');
      button.dataset.resizableStep = direction;
      return button;
    });
    el.append(decrease!, increase!, second);
    await Promise.resolve();
    expect(second.style.flexGrow).toBe('1');
    expect(second.style.flexBasis).toBe('0%');
    expect([...el.querySelectorAll('[data-resizable-step]')]).toEqual([decrease, increase]);
    increase!.click();
    expect(el.value).toBe(55);
    decrease!.click();
    decrease!.click();
    expect(el.value).toBe(45);
    key(handle, 'ArrowRight');
    expect(el.value).toBe(50);
  });

  it('leaves no observer behind once wired or disconnected', async () => {
    // `targets` tells the observer waiting for parts (on the host) from the ones watching each pane.
    const instances: Array<{ disconnect: Mock; targets: Node[] }> = [];
    const waiting = () =>
      instances.filter(({ targets }) => targets.some((t) => t.nodeName === 'SB-RESIZABLE'));
    const Real = globalThis.MutationObserver;
    class Spy extends Real {
      public readonly disconnectSpy = vi.fn();
      readonly #targets: Node[] = [];
      public constructor(cb: MutationCallback) {
        super(cb);
        instances.push({ disconnect: this.disconnectSpy, targets: this.#targets });
      }
      public override observe(target: Node, options?: MutationObserverInit): void {
        this.#targets.push(target);
        super.observe(target, options);
      }
      public override disconnect(): void {
        this.disconnectSpy();
        super.disconnect();
      }
    }
    vi.stubGlobal('MutationObserver', Spy);
    try {
      // wired late: observer disconnects after wiring
      const late = document.createElement('sb-resizable') as ResizableElement;
      document.body.append(late);
      expect(waiting()).toHaveLength(1);
      expect(waiting()[0]!.disconnect).not.toHaveBeenCalled();
      late.append(pane(), handleEl(), pane());
      await Promise.resolve(); // MutationObserver callbacks run as microtasks
      expect(waiting()[0]!.disconnect).toHaveBeenCalledTimes(1);

      // removed before the parts ever arrive: observer disconnects on removal
      const never = document.createElement('sb-resizable') as ResizableElement;
      document.body.append(never);
      expect(waiting()).toHaveLength(2);
      never.remove();
      expect(waiting()[1]!.disconnect).toHaveBeenCalledTimes(1);

      // removed while the second pane is still missing: the same
      const partial = document.createElement('sb-resizable') as ResizableElement;
      partial.append(pane(), handleEl());
      document.body.append(partial);
      expect(waiting()).toHaveLength(3);
      partial.remove();
      expect(waiting()[2]!.disconnect).toHaveBeenCalledTimes(1);

      // an element whose parts are already there never creates one
      const { el } = mount();
      expect(waiting()).toHaveLength(3);

      // the ones on the panes end when their element is removed
      late.remove();
      el.remove();
      for (const { disconnect } of instances) expect(disconnect).toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('edge cases', () => {
  it("a nested resizable's step buttons are not wired by the outer", () => {
    const outer = document.createElement('sb-resizable') as ResizableElement;
    outer.setAttribute('aria-label', 'Outer');
    outer.setAttribute('value', '30');
    const inner = document.createElement('sb-resizable') as ResizableElement;
    inner.setAttribute('aria-label', 'Inner');
    inner.setAttribute('value', '30');
    const innerPane = pane();
    const innerHandle = handleEl();
    const innerInc = document.createElement('button');
    innerInc.setAttribute('data-resizable-step', 'increase');
    const innerDec = document.createElement('button');
    innerDec.setAttribute('data-resizable-step', 'decrease');
    inner.append(innerPane, innerHandle, innerInc, innerDec, pane());
    const outerHandle = handleEl();
    outer.append(pane(), outerHandle);
    outerPane2(outer, inner);
    document.body.append(outer);

    const outerBefore = outer.value;
    innerInc.click();
    expect(outer.value).toBe(outerBefore); // outer untouched
    expect(inner.value).toBe(35);
    // the outer generated its own pair; neither rewrote the other's aria-controls
    const outerSteps = outer.querySelectorAll(':scope > [data-resizable-step]');
    expect(outerSteps).toHaveLength(2);
    expect(innerHandle.getAttribute('aria-controls')).toBe(innerPane.id);
    expect(outerHandle.getAttribute('aria-controls')).not.toBe(innerPane.id);
  });

  it('bounds tightened while detached re-clamp on reconnect', () => {
    const { el, handle } = mount();
    el.setAttribute('value', '50');
    const changes: number[] = [];
    el.addEventListener('size-change', (e) => changes.push((e.target as ResizableElement).value));
    el.remove();
    el.setAttribute('max', '40');
    document.body.append(el);
    expect(el.value).toBe(40);
    expect(handle.getAttribute('aria-valuenow')).toBe('40');
    expect(el.querySelector<HTMLElement>('[data-resizable-pane]')!.style.flexBasis).toBe('40%');
    expect(changes).toEqual([]);
  });
});

function outerPane2(outer: HTMLElement, inner: HTMLElement): void {
  const second = pane();
  second.append(inner);
  outer.append(second);
}

describe('a value assigned before the first connect', () => {
  function build(attrs: Record<string, string> = {}): {
    el: ResizableElement;
    handle: HTMLElement;
  } {
    const el = document.createElement('sb-resizable') as ResizableElement;
    el.setAttribute('aria-label', 'Sidebar');
    for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
    const handle = handleEl();
    el.append(pane(), handle, pane());
    return { el, handle };
  }

  it('a value assigned before the first connect survives it', () => {
    const { el, handle } = build();
    el.value = 70;
    document.body.append(el);
    expect(el.value).toBe(70);
    expect(handle.getAttribute('aria-valuenow')).toBe('70');
  });

  it('wins over the value attribute when both are set', () => {
    const { el, handle } = build({ value: '30' });
    el.value = 70;
    document.body.append(el);
    expect(el.value).toBe(70);
    expect(handle.getAttribute('aria-valuenow')).toBe('70');
  });

  it('a later `value` attribute still wins', () => {
    const { el, handle } = build();
    el.value = 70;
    document.body.append(el);
    el.setAttribute('value', '40');
    expect(el.value).toBe(40);
    expect(handle.getAttribute('aria-valuenow')).toBe('40');
  });

  it('is clamped on connect to bounds set after the assignment', () => {
    const { el, handle } = build();
    el.value = 70;
    el.setAttribute('max', '60');
    document.body.append(el);
    expect(el.value).toBe(60);
    expect(handle.getAttribute('aria-valuenow')).toBe('60');
  });

  it('emits no change for the assignment or the first-connect clamp', () => {
    const { el } = build();
    const onChange = vi.fn();
    el.addEventListener('size-change', onChange);
    el.value = 70;
    el.setAttribute('max', '60');
    document.body.append(el);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('is not overwritten by the attribute on re-insertion', () => {
    const { el } = build({ value: '30' });
    el.value = 70;
    document.body.append(el);
    el.remove();
    document.body.append(el);
    expect(el.value).toBe(70);
  });

  it('leaves an attribute-seeded first connect unchanged', () => {
    const { el, handle } = build({ value: '30' });
    document.body.append(el);
    expect(el.value).toBe(30);
    expect(handle.getAttribute('aria-valuenow')).toBe('30');
  });
});

// A property set on the tag before its definition exists is an own data property that would shadow
// the prototype accessor after the in-place upgrade. Each case backs a fresh tag with a fresh
// subclass, since one constructor can back only one tag and `sb-resizable` is already defined.
describe('a property assigned before the tag is defined', () => {
  let tagCount = 0;
  const freshTag = (): `${string}-${string}` => `zz-upgrade-resizable-${(tagCount += 1)}`;

  // Narrow cast at the upgrade boundary: the element is a plain `HTMLElement` until `define`.
  function create(tag: string): { el: ResizableElement; handle: HTMLElement } {
    const el = document.createElement(tag) as ResizableElement;
    el.setAttribute('aria-label', 'Sidebar');
    el.setAttribute('value', '30');
    el.setAttribute('max', '60');
    const handle = handleEl();
    el.append(pane(), handle, pane());
    return { el, handle };
  }

  it('a property assigned before the tag is defined takes effect after upgrade and later assignments still work', () => {
    const tag = freshTag();
    const { el, handle } = create(tag);
    document.body.append(el);
    const onChange = vi.fn();
    el.addEventListener('size-change', onChange);
    el.value = 50;

    customElements.define(tag, class extends ResizableElement {}); // upgrades `el` in place

    expect(Object.hasOwn(el, 'value')).toBe(false);
    expect(el.value).toBe(50); // wins over the `value` attribute
    expect(handle.getAttribute('aria-valuenow')).toBe('50');
    expect(onChange).not.toHaveBeenCalled();
    el.value = 40;
    expect(handle.getAttribute('aria-valuenow')).toBe('40');
    expect(onChange).not.toHaveBeenCalled(); // a write from code
  });

  it('is clamped to the bounds when re-applied', () => {
    const tag = freshTag();
    const { el, handle } = create(tag);
    document.body.append(el);
    el.value = 70;

    customElements.define(tag, class extends ResizableElement {});

    expect(el.value).toBe(60);
    expect(handle.getAttribute('aria-valuenow')).toBe('60');
  });

  it('an element upgraded while detached takes the property on its first connect', () => {
    const tag = freshTag();
    const { el, handle } = create(tag);
    const onChange = vi.fn();
    el.addEventListener('size-change', onChange);
    el.value = 50;
    customElements.define(tag, class extends ResizableElement {});
    customElements.upgrade(el);

    document.body.append(el);

    expect(Object.hasOwn(el, 'value')).toBe(false);
    expect(el.value).toBe(50);
    expect(handle.getAttribute('aria-valuenow')).toBe('50');
    expect(onChange).not.toHaveBeenCalled();
    el.value = 40;
    expect(handle.getAttribute('aria-valuenow')).toBe('40');
  });
});
