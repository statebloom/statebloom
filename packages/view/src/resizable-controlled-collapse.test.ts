// An application that mirrors `size-change` back into the `value` attribute asynchronously must not lose
// the Enter collapse/restore memory: the echoed write does not move the value.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ResizableElement } from './resizable.js';

beforeAll(() => {
  if (!customElements.get('zv-resizable-echo')) {
    customElements.define('zv-resizable-echo', ResizableElement);
  }
});
afterEach(() => document.body.replaceChildren());

describe('sb-resizable collapse memory in controlled use', () => {
  it('a second Enter restores when the host echoes size-change into the value attribute', async () => {
    const el = document.createElement('zv-resizable-echo') as ResizableElement;
    el.setAttribute('aria-label', 'Sidebar');
    el.setAttribute('value', '40');
    el.setAttribute('min', '10');
    el.innerHTML =
      '<div data-resizable-pane></div><div data-resizable-handle></div><div data-resizable-pane></div>';
    el.addEventListener('size-change', (e) => {
      const value = (e.target as ResizableElement).value;
      queueMicrotask(() => el.setAttribute('value', String(value)));
    });
    document.body.append(el);
    const handle = el.querySelector<HTMLElement>('[data-resizable-handle]');
    const enter = (): void =>
      void handle?.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' })
      );

    enter();
    await Promise.resolve();
    await Promise.resolve();
    expect(el.value).toBe(10);
    expect(el.matches(':state(collapsed)')).toBe(true);

    enter();
    await Promise.resolve();
    await Promise.resolve();
    expect(el.value).toBe(40);
  });
});
