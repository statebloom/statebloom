// The pointer paths into `ContextMenuElement`: a click on the trigger (it is announced as a button),
// and a touch or pen long press, which stands in for the right-click that touch lacks.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ContextMenuElement } from './context-menu-element.js';

beforeAll(() => {
  if (!customElements.get('sb-context-menu')) {
    customElements.define('sb-context-menu', ContextMenuElement);
  }
});
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

function mount(): { content: HTMLElement; items: HTMLElement[]; trigger: HTMLElement } {
  const el = document.createElement('sb-context-menu');
  el.innerHTML = `
    <div data-context-menu-trigger>Row <button class="inner">More</button></div>
    <div data-context-menu-content>
      <button data-context-menu-item>Rename</button>
      <button data-context-menu-item>Delete</button>
    </div>`;
  document.body.append(el);
  return {
    content: el.querySelector<HTMLElement>('[data-context-menu-content]')!,
    items: Array.from(el.querySelectorAll<HTMLElement>('[data-context-menu-item]')),
    trigger: el.querySelector<HTMLElement>('[data-context-menu-trigger]')!,
  };
}

/** A pointer event (jsdom has no `PointerEvent`) with the pointer fields the element reads. */
function pointer(
  target: Element,
  type: string,
  { pointerType = 'touch', ...init }: MouseEventInit & { pointerType?: string } = {}
): void {
  const event = new MouseEvent(type, { bubbles: true, button: 0, ...init });
  Object.defineProperties(event, {
    isPrimary: { value: true },
    pointerId: { value: 1 },
    pointerType: { value: pointerType },
  });
  target.dispatchEvent(event);
}

const click = (target: Element, init: MouseEventInit = {}): void => {
  target.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, ...init }));
};

describe('click on the trigger', () => {
  it('opens the menu on the first item', () => {
    const { content, items, trigger } = mount();
    click(trigger, { clientX: 30, clientY: 40 });
    expect(content.hidden).toBe(false);
    expect(trigger.hasAttribute('data-context-menu-open')).toBe(true);
    expect(document.activeElement).toBe(items[0]);
  });

  it('a click with no pointer (detail 0) opens it, and closes it when open', () => {
    const { content, trigger } = mount();
    click(trigger, { detail: 0 });
    expect(content.hidden).toBe(false);
    click(trigger, { detail: 0 });
    expect(content.hidden).toBe(true);
    expect(document.activeElement).toBe(trigger);
  });

  it('a press and click on the trigger while open closes it and does not reopen it', () => {
    const { content, trigger } = mount();
    click(trigger);
    expect(content.hidden).toBe(false);
    pointer(trigger, 'pointerdown', { pointerType: 'mouse' });
    expect(content.hidden).toBe(true);
    click(trigger);
    expect(content.hidden).toBe(true);
    // The next whole click opens it again.
    pointer(trigger, 'pointerdown', { pointerType: 'mouse' });
    click(trigger);
    expect(content.hidden).toBe(false);
  });

  it('leaves Ctrl+click and a click on a control inside the trigger alone', () => {
    const { content, trigger } = mount();
    click(trigger, { ctrlKey: true });
    click(trigger.querySelector('.inner')!);
    expect(content.hidden).toBe(true);
  });
});

describe('long press', () => {
  it('opens the menu at the touch point after 500 ms, and the click that ends it does not close it', () => {
    const { content, items, trigger } = mount();
    pointer(trigger, 'pointerdown', { clientX: 20, clientY: 20 });
    vi.advanceTimersByTime(499);
    expect(content.hidden).toBe(true);
    vi.advanceTimersByTime(1);
    expect(content.hidden).toBe(false);
    expect(document.activeElement).toBe(items[0]);
    pointer(trigger, 'pointerup', { clientX: 20, clientY: 20 });
    click(trigger, { clientX: 20, clientY: 20 });
    expect(content.hidden).toBe(false);
  });

  it('on a link trigger, cancels the click that ends it so the link is not followed', () => {
    document.body.innerHTML = `<sb-context-menu><a href="#row" data-context-menu-trigger>Row</a>
      <div data-context-menu-content><button data-context-menu-item>Rename</button></div>
    </sb-context-menu>`;
    const trigger = document.querySelector('a')!;
    pointer(trigger, 'pointerdown');
    vi.advanceTimersByTime(500);
    pointer(trigger, 'pointerup');
    const end = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 });
    trigger.dispatchEvent(end);
    expect(end.defaultPrevented).toBe(true);
    expect(document.querySelector<HTMLElement>('[data-context-menu-content]')!.hidden).toBe(false);
  });

  it('works for a pen and not for a mouse button held down', () => {
    const { content, trigger } = mount();
    pointer(trigger, 'pointerdown', { pointerType: 'mouse' });
    vi.advanceTimersByTime(2000);
    expect(content.hidden).toBe(true);
    pointer(trigger, 'pointerup', { pointerType: 'mouse' });
    pointer(trigger, 'pointerdown', { pointerType: 'pen' });
    vi.advanceTimersByTime(500);
    expect(content.hidden).toBe(false);
  });

  it('is cancelled by lifting the finger early', () => {
    const { content, trigger } = mount();
    pointer(trigger, 'pointerdown');
    vi.advanceTimersByTime(300);
    pointer(trigger, 'pointerup');
    vi.advanceTimersByTime(1000);
    expect(content.hidden).toBe(true);
  });

  it('is cancelled by moving beyond the slop, not by a small wobble', () => {
    const { content, trigger } = mount();
    pointer(trigger, 'pointerdown', { clientX: 50, clientY: 50 });
    pointer(trigger, 'pointermove', { clientX: 54, clientY: 53 });
    vi.advanceTimersByTime(500);
    expect(content.hidden).toBe(false);

    document.body.replaceChildren();
    const second = mount();
    pointer(second.trigger, 'pointerdown', { clientX: 50, clientY: 50 });
    pointer(second.trigger, 'pointermove', { clientX: 70, clientY: 50 });
    vi.advanceTimersByTime(1000);
    expect(second.content.hidden).toBe(true);
  });

  it('is cancelled by pointercancel (the browser took the contact as a pan)', () => {
    const { content, trigger } = mount();
    pointer(trigger, 'pointerdown');
    pointer(trigger, 'pointercancel');
    vi.advanceTimersByTime(1000);
    expect(content.hidden).toBe(true);
  });

  it('does not start on a control inside the trigger', () => {
    const { content, trigger } = mount();
    pointer(trigger.querySelector('.inner')!, 'pointerdown');
    vi.advanceTimersByTime(1000);
    expect(content.hidden).toBe(true);
  });
});

it('a long press opens a menu with submenus closed, and tapping an owner opens its submenu', async () => {
  const el = document.createElement('sb-context-menu');
  el.innerHTML = `<div data-context-menu-trigger>Row</div>
    <div data-context-menu-content>
      <button data-context-menu-item>Share</button>
      <div data-context-menu-content><button data-context-menu-item>Email</button></div>
    </div>`;
  document.body.append(el);
  const trigger = el.querySelector<HTMLElement>('[data-context-menu-trigger]')!;
  const [share, email] = [...el.querySelectorAll<HTMLElement>('[data-context-menu-item]')];
  const submenu = share!.nextElementSibling as HTMLElement;

  pointer(trigger, 'pointerdown', { clientX: 20, clientY: 20 });
  vi.advanceTimersByTime(500);
  pointer(trigger, 'pointerup', { clientX: 20, clientY: 20 });
  expect(submenu.hidden).toBe(true);

  pointer(share!, 'pointerdown');
  click(share!);
  expect(submenu.hidden).toBe(false);
  await expect.poll(() => document.activeElement).toBe(email);
});
