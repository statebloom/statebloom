// The overlay's small-viewport height cap: one `dvh` value, written through the CSSOM once per change.
// An earlier `vh`-then-`dvh` pair wrote twice; it also never worked as a fallback, because both
// values contain `env()` and so are valid at parse time whichever unit the engine knows.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { OverlayElement } from './overlay-element.js';

beforeAll(() => {
  if (!customElements.get('sb-overlay')) {
    customElements.define('sb-overlay', OverlayElement);
  }
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
  }
  if (!HTMLDialogElement.prototype.close) {
    HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    };
  }
});

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

const SAFE_AREA_TERMS = [
  '2rem',
  'env(safe-area-inset-top, 0px)',
  'env(safe-area-inset-bottom, 0px)',
] as const;

function mount(overrides: Partial<OverlayElement> = {}): {
  dialog: HTMLDialogElement;
  element: OverlayElement;
  writes: string[];
} {
  const writes: string[] = [];
  const proto = Object.getPrototypeOf(document.createElement('div').style) as {
    setProperty: (name: string, value: string | null) => void;
  };
  const original = proto.setProperty;
  vi.spyOn(proto, 'setProperty').mockImplementation(function (
    this: unknown,
    name: string,
    value: string | null
  ) {
    if (name === 'max-height') writes.push(String(value));
    original.call(this, name, value);
  });
  const element = document.createElement('sb-overlay') as OverlayElement;
  Object.assign(element, { body: 'Text', heading: 'Cap', open: true, ...overrides });
  document.body.append(element);
  return {
    dialog: element.querySelector('dialog')!,
    element,
    writes,
  };
}

describe('OverlayElement height cap', () => {
  it('writes one dvh cap, minus the safe-area insets', () => {
    const { dialog, writes } = mount();
    expect(writes).toHaveLength(1);
    expect(writes[0]).toContain('100dvh');
    expect(writes[0]).not.toContain('100vh');
    for (const term of SAFE_AREA_TERMS) expect(writes[0]).toContain(term);
    expect(dialog.style.getPropertyValue('max-height')).toContain('100dvh');
  });

  it('composes the size ceiling into the cap for a block-end drawer', () => {
    const { writes } = mount({ placement: 'block-end', size: 'sm' });
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatch(/^min\(24rem, calc\(100dvh - /);
    for (const term of SAFE_AREA_TERMS) expect(writes[0]).toContain(term);
  });

  it('writes nothing again when it renders again with the cap already in place', async () => {
    const { element, writes } = mount();
    element.heading = 'Renamed';
    await element.updateComplete;
    expect(writes).toHaveLength(1);
  });

  it('writes again when the placement changes the cap', async () => {
    const { element, writes } = mount();
    Object.assign(element, { placement: 'block-end', size: 'lg' });
    await element.updateComplete;
    expect(writes).toHaveLength(2);
    expect(writes[1]).toMatch(/^min\(42rem, /);
  });
});
