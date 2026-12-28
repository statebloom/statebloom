// `OverlayElement`'s focus trap moves focus itself on every Tab and Shift+Tab, so containment does not
// depend on which controls the browser's own Tab would visit (#232: with macOS keyboard navigation
// off, Safari's Tab skips buttons, and a trap that waited for Tab to land on the last stop let one
// press leave a dialog of buttons). jsdom has no sequential focus navigation at all, so a dispatched
// Tab here is the extreme case of a platform Tab that reaches nothing: whatever focus does, the
// trap did it. The browser suite (`overlay-element.focus.browser.test.ts`) drives real key presses.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { OverlayElement } from './overlay-element.js';
import { nextTabStop, tabOrder } from './tabbable.js';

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
});

function mount(markup: string): OverlayElement {
  const outside = document.createElement('button');
  outside.id = 'outside';
  document.body.append(outside);
  const content = document.createElement('div');
  content.innerHTML = markup;
  const element = document.createElement('sb-overlay') as OverlayElement;
  Object.assign(element, { body: content, heading: 'Rename project', open: true });
  element.addEventListener('overlay-close', () => element.remove());
  document.body.append(element);
  return element;
}

/** Dispatches a Tab keydown on the focused element; whether the trap claimed it. */
function tab(init: KeyboardEventInit = {}): boolean {
  const target = document.activeElement ?? document.body;
  const event = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    key: 'Tab',
    ...init,
  });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

/** What has focus: an id, `close`, `content` or the tag. */
function focused(): string {
  const active = document.activeElement;
  if (active === null || active === document.body) return '<body>';
  if (active.hasAttribute('data-overlay-close')) return 'close';
  if (active.hasAttribute('data-overlay-content')) return 'content';
  return active.id || `<${active.localName}>`;
}

const BUTTONS = `<button id="cancel">Cancel</button><button id="save">Save</button>`;

describe('OverlayElement focus trap', () => {
  it('claims every Tab and Shift+Tab inside the dialog, not only at its ends', () => {
    mount(BUTTONS);
    document.getElementById('cancel')!.focus();
    expect(tab()).toBe(true);
    expect(focused()).toBe('save');
    expect(tab({ shiftKey: true })).toBe(true);
    expect(focused()).toBe('cancel');
  });

  it('cycles a dialog of buttons forward and back without leaving it', () => {
    mount(BUTTONS);
    document.getElementById('cancel')!.focus();
    const forward: string[] = [];
    for (let i = 0; i < 8; i++) {
      tab();
      forward.push(focused());
    }
    // The close button, then the content's controls, twice and on. Content that does not scroll is
    // no stop.
    expect(forward).toEqual([
      'save',
      'close',
      'cancel',
      'save',
      'close',
      'cancel',
      'save',
      'close',
    ]);
    const backward: string[] = [];
    for (let i = 0; i < 4; i++) {
      tab({ shiftKey: true });
      backward.push(focused());
    }
    expect(backward).toEqual(['save', 'cancel', 'close', 'save']);
  });

  it('moves between a text field and the buttons around it (a modal holding a text field)', () => {
    mount(`<input id="name" aria-label="Name">${BUTTONS}`);
    document.getElementById('name')!.focus();
    tab();
    expect(focused()).toBe('cancel');
    tab({ shiftKey: true });
    expect(focused()).toBe('name');
    tab({ shiftKey: true });
    expect(focused()).toBe('close');
  });

  it('handles Option+Tab (Alt) like Tab and leaves Ctrl+Tab and Cmd+Tab to the browser', () => {
    mount(BUTTONS);
    document.getElementById('save')!.focus();
    expect(tab({ altKey: true })).toBe(true);
    expect(focused()).toBe('close');
    expect(tab({ ctrlKey: true })).toBe(false);
    expect(tab({ metaKey: true })).toBe(false);
    expect(focused()).toBe('close');
  });

  // A `hidden` subtree is left to the browser suite: jsdom has no `checkVisibility()`.
  it('skips elements that are not Tab stops and wraps past them', () => {
    mount(
      `<button id="save">Save</button>
       <input type="hidden" name="owner" value="1">
       <button tabindex="-1">Skipped</button>
       <div inert><button>Inert</button></div>
       <button disabled>Disabled</button>`
    );
    document.getElementById('save')!.focus();
    tab();
    expect(focused()).toBe('close');
    tab({ shiftKey: true });
    expect(focused()).toBe('save');
  });

  it('moves on from a focused element that is not itself a Tab stop', () => {
    mount(
      `<button id="a">A</button><div id="row" tabindex="-1">Row</div><button id="b">B</button>`
    );
    document.getElementById('row')!.focus();
    tab();
    expect(focused()).toBe('b');
    document.getElementById('row')!.focus();
    tab({ shiftKey: true });
    expect(focused()).toBe('a');
  });

  it('enters the dialog from the dialog element itself', () => {
    const element = mount(BUTTONS);
    const dialog = element.querySelector('dialog')!;
    dialog.tabIndex = -1;
    dialog.focus();
    tab();
    expect(focused()).toBe('close');
  });

  it('leaves a Tab an inner trap already claimed alone', () => {
    mount(`<div id="inner">${BUTTONS}</div>`);
    const inner = document.getElementById('inner')!;
    inner.addEventListener('keydown', (event) => {
      event.preventDefault();
      document.getElementById('cancel')!.focus();
    });
    document.getElementById('save')!.focus();
    tab();
    expect(focused()).toBe('cancel');
  });
});

describe('tabOrder', () => {
  const root = (markup: string): HTMLElement => {
    const div = document.createElement('div');
    div.innerHTML = markup;
    document.body.append(div);
    return div;
  };
  const ids = (elements: readonly HTMLElement[]): string[] => elements.map((e) => e.id);

  it('puts positive tabindex values first, ascending, then document order', () => {
    const div = root(
      `<button id="a">a</button><button id="b" tabindex="2">b</button>
       <button id="c" tabindex="1">c</button><button id="d" tabindex="2">d</button>`
    );
    expect(ids(tabOrder(div))).toEqual(['c', 'b', 'd', 'a']);
  });

  it('makes a named radio group one stop: the checked radio, else the first or last', () => {
    const radios = `<input type="radio" name="size" id="s">
      <input type="radio" name="size" id="m"><input type="radio" name="size" id="l">
      <input type="radio" id="lone"><button id="after">after</button>`;
    const div = root(radios);
    expect(ids(tabOrder(div))).toEqual(['s', 'lone', 'after']);
    expect(ids(tabOrder(div, true))).toEqual(['l', 'lone', 'after']);
    (div.querySelector('#m') as HTMLInputElement).checked = true;
    expect(ids(tabOrder(div))).toEqual(['m', 'lone', 'after']);
    expect(ids(tabOrder(div, true))).toEqual(['m', 'lone', 'after']);
  });

  it('tells radio groups apart by form owner', () => {
    const div = root(
      `<form><input type="radio" name="x" id="f1"><input type="radio" name="x" id="f2"></form>
       <input type="radio" name="x" id="o1"><input type="radio" name="x" id="o2">`
    );
    expect(ids(tabOrder(div))).toEqual(['f1', 'o1']);
  });

  it('steps from a radio in a group past the whole group', () => {
    const div = root(
      `<button id="before">b</button><input type="radio" name="g" id="r1">
       <input type="radio" name="g" id="r2"><button id="after">a</button>`
    );
    const r2 = div.querySelector<HTMLElement>('#r2')!;
    expect(nextTabStop(tabOrder(div), r2, false)?.id).toBe('after');
    expect(nextTabStop(tabOrder(div, true), r2, true)?.id).toBe('before');
  });

  it('returns undefined for an empty list', () => {
    expect(nextTabStop([], document.body, false)).toBeUndefined();
  });
});
