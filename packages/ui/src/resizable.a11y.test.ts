// Integration coverage: mounts the unmodified `ResizableElement` from `@statebloom/view` with the
// `resizable.ts` class functions applied through `class`, and checks that the composition leaves the
// separator's role, `aria-value*`, keyboard and step buttons untouched while the attributes the
// classes select (`:state(horizontal)`, `data-orientation`, `data-dragging`) are the ones the element
// writes. The module is styling only (see `resizable.ts`'s file header);
// `packages/view/src/resizable.a11y.test.ts` covers the primitive itself.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { defineResizable, type ResizableElement } from '@statebloom/view/primitives';
import {
  resizableClass,
  resizableGutterClass,
  resizableHandleClass,
  resizablePaneClass,
  resizableStepClass,
} from './resizable.js';

beforeAll(() => {
  // Distinct tag from the view package's own 'sb-resizable' registration.
  defineResizable('sb-styled-resizable');
});

afterEach(() => {
  document.body.replaceChildren();
});

interface Mounted {
  readonly el: ResizableElement;
  readonly handle: HTMLElement;
  readonly steps: readonly HTMLButtonElement[];
}

function mount(attributes: Readonly<Record<string, string>> = {}, styled = true): Mounted {
  const el = document.createElement('sb-styled-resizable') as ResizableElement;
  el.setAttribute('aria-label', 'Sidebar and content');
  for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
  const classOf = (cls: string): string => (styled ? cls : '');
  el.className = classOf(resizableClass());
  const primary = document.createElement('div');
  primary.dataset.resizablePane = '';
  primary.className = classOf(resizablePaneClass());
  primary.textContent = 'Sidebar';
  const gutter = document.createElement('div');
  gutter.dataset.resizableGutter = '';
  gutter.className = classOf(resizableGutterClass());
  const handle = document.createElement('div');
  handle.dataset.resizableHandle = '';
  handle.className = classOf(resizableHandleClass());
  const steps = (['decrease', 'increase'] as const).map((direction) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.resizableStep = direction;
    button.setAttribute('aria-label', direction === 'decrease' ? 'Narrower' : 'Wider');
    button.className = classOf(resizableStepClass());
    button.textContent = direction === 'decrease' ? '−' : '+';
    return button;
  });
  gutter.append(handle, ...steps);
  const secondary = document.createElement('div');
  secondary.dataset.resizablePane = '';
  secondary.className = classOf(resizablePaneClass());
  secondary.textContent = 'Content';
  el.append(primary, gutter, secondary);
  document.body.append(el);
  return { el, handle, steps };
}

describe('resizable styling: the separator contract matches the plain primitive', () => {
  it('a styled and a plain splitter expose the same attributes; only class differs', () => {
    const styled = mount({ value: '30' });
    const plain = mount({ value: '30' }, false);
    for (const attr of [
      'role',
      'tabindex',
      'aria-orientation',
      'aria-valuemin',
      'aria-valuemax',
      'aria-valuenow',
      'aria-valuetext',
      'aria-label',
    ]) {
      expect(styled.handle.getAttribute(attr)).toBe(plain.handle.getAttribute(attr));
    }
    expect(styled.el.matches(':state(horizontal)')).toBe(plain.el.matches(':state(horizontal)'));
    // Consumer-authored step buttons are wired; none is generated beside them.
    expect(styled.el.querySelectorAll('[data-resizable-generated]')).toHaveLength(0);
    expect(styled.handle.className).not.toBe('');
    expect(plain.handle.className).toBe('');
  });

  it('writes the orientation hooks the classes select, for both orientations', () => {
    const vertical = mount();
    expect(vertical.el.matches(':state(horizontal)')).toBe(false);
    expect(vertical.handle.getAttribute('aria-orientation')).toBe('vertical');
    expect(vertical.handle.getAttribute('data-orientation')).toBe('vertical');
    const horizontal = mount({ orientation: 'horizontal' });
    expect(horizontal.el.matches(':state(horizontal)')).toBe(true);
    expect(horizontal.handle.getAttribute('aria-orientation')).toBe('horizontal');
    expect(horizontal.handle.getAttribute('data-orientation')).toBe('horizontal');
    expect(horizontal.el.className).toContain('sb:state-horizontal:h-64');
  });

  it('the target floor holds on the handle and the step buttons, inline and as a class', () => {
    const { handle, steps } = mount();
    for (const node of [handle, ...steps]) {
      expect(node.style.getPropertyValue('min-inline-size')).toBe('var(--sb-target-min, 24px)');
      expect(node.style.getPropertyValue('min-block-size')).toBe('var(--sb-target-min, 24px)');
      expect(node.className).toContain('sb:min-h-[var(--sb-target-min,24px)]');
      expect(node.className).toContain('sb:min-w-[var(--sb-target-min,24px)]');
      expect(node.className).toContain('sb:focus-visible:ring-focus');
    }
  });
});

describe('resizable styling: behaviour is the primitive’s', () => {
  it('arrow keys on the focused separator move the value by step', () => {
    const { el, handle } = mount({ value: '30', step: '5' });
    handle.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'ArrowRight' })
    );
    expect(el.value).toBe(35);
    expect(handle.getAttribute('aria-valuenow')).toBe('35');
  });

  it('a horizontal separator moves with ArrowDown', () => {
    const { el, handle } = mount({ orientation: 'horizontal', value: '40', step: '10' });
    handle.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'ArrowDown' })
    );
    expect(el.value).toBe(50);
  });

  it('the styled step buttons are the single-pointer alternative to dragging', () => {
    const { el, steps } = mount({ value: '30', step: '5' });
    steps[0]!.click();
    expect(el.value).toBe(25);
    steps[1]!.click();
    steps[1]!.click();
    expect(el.value).toBe(35);
  });

  it('nests no focusable node inside the separator', () => {
    const { handle } = mount();
    expect(handle.querySelectorAll('button, input, [tabindex], a[href]')).toHaveLength(0);
  });
});
