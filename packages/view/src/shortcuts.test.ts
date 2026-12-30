// Keyboard shortcuts of an application. The platform key, sequences, dialogs and text fields are pressed for
// real; a layout and an input method, which a test cannot switch on, are events with the values that browsers
// send for them.
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { capture } from './diagnostics.js';
import { computed, signal } from './signals.js';
import { messageLocale, provideMessages } from './messages.js';
import {
  bindShortcuts,
  shortcutAria,
  shortcutText,
  type Shortcut,
  type ShortcutOptions,
} from './shortcuts.js';

const APPLE = /mac/i.test(navigator.platform);
const MOD = APPLE ? 'Meta' : 'Control';
const OTHER = APPLE ? 'Control' : 'Meta';

let ran: string[];

beforeEach(() => {
  ran = [];
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

/** Bind `keys` until the end of the test, each noting itself in `ran`. */
function bind(keys: readonly string[], options?: ShortcutOptions): () => void {
  const stop = bindShortcuts(() => keys.map((each) => shortcut(each)), options);
  onTestFinished(stop);
  return stop;
}
const shortcut = (keys: string): Shortcut => ({ keys, run: () => ran.push(keys) });

function add<E extends HTMLElement>(html: string): E {
  const template = document.createElement('template');
  template.innerHTML = html;
  const el = template.content.firstElementChild as E;
  document.body.append(el);
  return el;
}

/** Send what a browser sends for one key. */
function send(init: KeyboardEventInit, target: EventTarget = document.body): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    composed: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

/** Pretend to be on another platform. */
function onPlatform(platform: string): void {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform);
}

describe('the platform key', () => {
  it('is Command on a Mac and Ctrl elsewhere, and the other one matches nothing', async () => {
    bind(['mod+k']);
    await userEvent.keyboard(`{${OTHER}>}k{/${OTHER}}`);
    expect(ran).toEqual([]);
    await userEvent.keyboard(`{${MOD}>}k{/${MOD}}`);
    expect(ran).toEqual(['mod+k']);
    await userEvent.keyboard(`{${MOD}>}{Shift>}k{/Shift}{/${MOD}}`);
    expect(ran).toHaveLength(1);
  });

  it('keeps the browser from acting on the key, and runs once while it is held', () => {
    onPlatform('Win32');
    bind(['mod+s']);
    const press = { code: 'KeyS', ctrlKey: true, key: 's' };
    expect(send(press).defaultPrevented).toBe(true);
    expect(send({ ...press, repeat: true }).defaultPrevented).toBe(true);
    expect(ran).toEqual(['mod+s']);
    expect(send({ code: 'KeyP', ctrlKey: true, key: 'p' }).defaultPrevented).toBe(false);
  });
});

describe('a sequence', () => {
  it('runs when its keys follow each other', async () => {
    bind(['g i', 'g t', 'i']);
    await userEvent.keyboard('gi');
    await userEvent.keyboard('gt');
    await userEvent.keyboard('i');
    expect(ran).toEqual(['g i', 'g t', 'i']);
  });

  it('starts again after another key', async () => {
    bind(['g i']);
    await userEvent.keyboard('gxi');
    expect(ran).toEqual([]);
    await userEvent.keyboard('ggi');
    expect(ran).toEqual(['g i']);
  });

  it('ends after the time limit', () => {
    bind(['g i']);
    const at = (key: string, timeStamp: number): void => {
      const event = new KeyboardEvent('keydown', { code: `Key${key.toUpperCase()}`, key });
      Object.defineProperty(event, 'timeStamp', { value: timeStamp });
      window.dispatchEvent(
        Object.defineProperty(event, 'composedPath', { value: () => [document.body, window] })
      );
    };
    at('g', 10_000);
    at('i', 11_600);
    expect(ran).toEqual([]);
    at('g', 20_000);
    at('i', 21_400);
    expect(ran).toEqual(['g i']);
  });

  it('may begin with a modifier', async () => {
    bind(['mod+j s']);
    await userEvent.keyboard(`{${MOD}>}j{/${MOD}}s`);
    expect(ran).toEqual(['mod+j s']);
  });
});

describe('Shift', () => {
  it('counts for a letter, a digit and a named key', async () => {
    bind(['k', 'shift+k', '1', 'shift+1', 'F2', 'shift+F2']);
    await userEvent.keyboard('k{Shift>}k{/Shift}{F2}{Shift>}{F2}{/Shift}');
    send({ code: 'Digit1', key: '1' });
    send({ code: 'Digit1', key: '!', shiftKey: true });
    expect(ran).toEqual(['k', 'shift+k', 'F2', 'shift+F2', '1', 'shift+1']);
  });

  it('does not count for a character, whatever keys make it', async () => {
    bind(['?', '@', '/']);
    await userEvent.keyboard('?');
    send({ code: 'Minus', key: '?', shiftKey: true }); // German
    send({ code: 'Comma', key: '?', shiftKey: true }); // French
    send({ code: 'Digit7', key: '/', shiftKey: true }); // German
    expect(ran).toEqual(['?', '?', '?', '/']);
  });

  it('takes a character that AltGr or Option makes', () => {
    onPlatform('Win32');
    bind(['@', 'q', 'ctrl+alt+q']);
    const init = { altKey: true, code: 'KeyQ', ctrlKey: true, key: '@', modifierAltGraph: true };
    send(init);
    onPlatform('MacIntel');
    send({ altKey: true, code: 'KeyL', key: '@' });
    expect(ran).toEqual(['@', '@']);
  });
});

describe('a layout without Latin letters', () => {
  it.each([
    ['Cyrillic', 'л'],
    ['Greek', 'κ'],
    ['Hebrew', 'ל'],
  ])('takes a letter by its place: %s', (_name, key) => {
    onPlatform('Win32');
    bind(['k', 'mod+k']);
    send({ code: 'KeyK', key });
    send({ code: 'KeyK', ctrlKey: true, key });
    expect(ran).toEqual(['k', 'mod+k']);
  });

  it('takes a key of a letter that writes punctuation there, unless a shortcut has that character', () => {
    const stop = bind(['q']);
    send({ code: 'KeyA', key: 'ש' });
    send({ code: 'KeyQ', key: '/' });
    expect(ran).toEqual(['q']);
    stop();
    bind(['q', '/']);
    send({ code: 'KeyQ', key: '/' });
    expect(ran).toEqual(['q', '/']);
  });

  it('takes a letter of a Latin layout by what it writes', () => {
    bind(['a', 'q', ',']);
    send({ code: 'KeyQ', key: 'a' }); // French
    send({ code: 'KeyW', key: ',' }); // Dvorak
    expect(ran).toEqual(['a', ',']);
  });
});

describe('a text field', () => {
  it.each([
    '<input aria-label="Name" />',
    '<textarea aria-label="Name"></textarea>',
    '<div contenteditable="true" role="textbox" aria-label="Name"></div>',
  ])('keeps the keys without a modifier: %s', async (html) => {
    bind(['g i', '?', 'mod+k']);
    const field = add(html);
    field.focus();
    await userEvent.keyboard('gi?');
    expect((field as HTMLInputElement).value ?? field.textContent).toBe('gi?');
    await userEvent.keyboard(`{${MOD}>}k{/${MOD}}`);
    expect(ran).toEqual(['mod+k']);
  });

  it('keeps them in a shadow root, and a checkbox does not', async () => {
    bind(['x']);
    const host = add('<div></div>');
    host.attachShadow({ mode: 'open' }).innerHTML = '<input aria-label="Name" />';
    host.shadowRoot!.querySelector('input')!.focus();
    await userEvent.keyboard('x');
    expect(ran).toEqual([]);
    add('<input type="checkbox" aria-label="Done" />').focus();
    await userEvent.keyboard('x');
    expect(ran).toEqual(['x']);
  });

  it('keeps every key of an input method', () => {
    bind(['mod+k', 'k']);
    const mod = APPLE ? { metaKey: true } : { ctrlKey: true };
    send({ ...mod, code: 'KeyK', isComposing: true, key: 'k' });
    send({ code: 'KeyK', key: 'k', keyCode: 229 });
    expect(ran).toEqual([]);
  });

  it('leaves Enter and Space to a focused button', async () => {
    bind(['Enter', 'Space']);
    const button = add<HTMLButtonElement>('<button type="button">Go</button>');
    const clicked = vi.fn();
    button.addEventListener('click', clicked);
    button.focus();
    await userEvent.keyboard('{Enter}');
    expect(clicked).toHaveBeenCalledOnce();
    button.blur();
    await userEvent.keyboard('{Enter}');
    expect(ran).toEqual(['Enter']);
  });
});

describe('scope', () => {
  it('ends the shortcuts of the page while a modal dialog is open, which has its own', async () => {
    bind(['mod+k', 'n']);
    const dialog = add<HTMLDialogElement>(
      '<dialog aria-label="New"><div><button type="button">Save</button></div></dialog>'
    );
    const inside = dialog.querySelector('div')!;
    onTestFinished(
      bindShortcuts(() => [{ keys: 'n', run: () => ran.push('dialog') }], { scope: inside })
    );
    dialog.showModal();
    await userEvent.keyboard(`{${MOD}>}k{/${MOD}}n`);
    expect(ran).toEqual(['dialog']);
    dialog.close();
    await userEvent.keyboard('n');
    expect(ran).toEqual(['dialog', 'n']);
  });

  it('keeps a page region out of a dialog inside it', async () => {
    const region = add<HTMLElement>(
      '<section><dialog aria-label="New"><button type="button">Save</button></dialog></section>'
    );
    bind(['n'], { scope: region });
    region.querySelector('dialog')!.showModal();
    await userEvent.keyboard('n');
    expect(ran).toEqual([]);
  });

  it('prefers the innermost element that holds the focus', async () => {
    const outer = add('<div><div><button type="button">Row</button></div></div>');
    onTestFinished(
      bindShortcuts(() => [{ keys: 'e', run: () => ran.push('outer') }], { scope: outer })
    );
    onTestFinished(
      bindShortcuts(() => [{ keys: 'e', run: () => ran.push('inner') }], {
        scope: outer.firstElementChild!,
      })
    );
    await userEvent.keyboard('e');
    expect(ran).toEqual([]);
    outer.querySelector('button')!.focus();
    await userEvent.keyboard('e');
    expect(ran).toEqual(['inner']);
  });

  it('leaves a key alone that a component handled', () => {
    bind(['j']);
    const list = add('<div></div>');
    list.addEventListener('keydown', (event) => event.preventDefault());
    send({ code: 'KeyJ', key: 'j' }, list);
    expect(ran).toEqual([]);
  });
});

describe('while the page runs', () => {
  it('a signal switches a shortcut off and changes its keys', async () => {
    const enabled = signal(true);
    const keys = signal('a');
    onTestFinished(bindShortcuts(() => (enabled() ? [shortcut(keys())] : [])));
    await userEvent.keyboard('a');
    keys.set('b');
    await userEvent.keyboard('ab');
    enabled.set(false);
    await userEvent.keyboard('b');
    expect(ran).toEqual(['a', 'b']);
  });

  it('disabled keeps the key from the browser and runs nothing', () => {
    const empty = signal(true);
    onTestFinished(bindShortcuts(() => [{ ...shortcut('x'), disabled: computed(() => empty()) }]));
    expect(send({ code: 'KeyX', key: 'x' }).defaultPrevented).toBe(true);
    expect(ran).toEqual([]);
    empty.set(false);
    expect(send({ code: 'KeyX', key: 'x' }).defaultPrevented).toBe(true);
    expect(ran).toEqual(['x']);
  });

  it('listens only while there is a shortcut', () => {
    const added = vi.spyOn(window, 'addEventListener');
    const removed = vi.spyOn(window, 'removeEventListener');
    const list = signal<readonly Shortcut[]>([]);
    const stop = bindShortcuts(list);
    expect(added).not.toHaveBeenCalled();
    list.set([shortcut('a')]);
    const second = bindShortcuts(() => [shortcut('b')]);
    expect(added).toHaveBeenCalledTimes(1);
    list.set([]);
    expect(removed).not.toHaveBeenCalled();
    second();
    expect(removed).toHaveBeenCalledTimes(1);
    list.set([shortcut('a')]);
    stop();
    expect(removed).toHaveBeenCalledTimes(2);
    expect(removed.mock.calls[0]).toEqual(added.mock.calls[0]);
  });
});

describe('what cannot work (SB414)', () => {
  function reports(act: () => void): string[] {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const recording = capture();
    act();
    recording.stop();
    expect(recording.events.every((event) => event.code === 'SB414')).toBe(true);
    return recording.events.map((event) => event.message);
  }

  it('names two shortcuts of one scope that cannot be told apart', () => {
    expect(reports(() => bind(['mod+d', 'mod+D']))).toEqual([
      expect.stringContaining('"mod+d" and "mod+D"'),
    ]);
    // The first key of the sequence runs the other one.
    expect(reports(() => bind(['v', 'v w']))).toEqual([expect.stringContaining('"v" and "v w"')]);
    // The same on one platform only.
    expect(reports(() => bind(['mod+e', 'ctrl+e']))).toHaveLength(1);
  });

  it('looks at the shortcuts of other calls in the scope, and at no other scope', () => {
    bind(['o']);
    const scope = add('<div></div>');
    expect(reports(() => bind(['o'], { scope }))).toEqual([]);
    expect(reports(() => bind(['o']))).toHaveLength(1);
  });

  it('names keys that it cannot read, and leaves them out', () => {
    expect(reports(() => bind(['cmd+k', 'shift+?', '', 'mod+', 'mod+escpae']))).toHaveLength(5);
    expect(reports(() => bind(['+', 'mod++', 'shift+ArrowUp', 'alt+Space', 'к']))).toEqual([]);
  });
});

describe('the text', () => {
  it('is what the platform prints', () => {
    const all = [
      'mod+k',
      'mod+shift+z',
      'g i',
      '?',
      'alt+ArrowUp',
      'ctrl+Enter',
      'Escape',
      'mod++',
    ];
    onPlatform('MacIntel');
    expect(all.map(shortcutText)).toEqual(['⌘K', '⇧⌘Z', 'G I', '?', '⌥↑', '⌃↩', 'Esc', '⌘+']);
    onPlatform('Win32');
    expect(all.map(shortcutText)).toEqual([
      'Ctrl+K',
      'Ctrl+Shift+Z',
      'G I',
      '?',
      'Alt+↑',
      'Ctrl+Enter',
      'Esc',
      'Ctrl++',
    ]);
  });

  it('follows the language of the page', () => {
    onPlatform('Win32');
    onTestFinished(() => {
      provideMessages(undefined);
      messageLocale.set(undefined);
    });
    provideMessages((locale) =>
      locale === 'de'
        ? { shortcut: { keyName: (name) => (name === 'Control' ? 'Strg' : name) } }
        : undefined
    );
    messageLocale.set('de');
    expect(shortcutText('mod+k')).toBe('Strg+K');
  });

  it('is the value of aria-keyshortcuts, which has no sequences', () => {
    onPlatform('MacIntel');
    expect(shortcutAria('mod+shift+k')).toBe('Shift+Meta+K');
    onPlatform('Linux x86_64');
    expect(['mod+k', 'mod++', 'alt+Space', '?', 'g i'].map(shortcutAria)).toEqual([
      'Control+K',
      'Control+Plus',
      'Alt+Space',
      '?',
      undefined,
    ]);
  });
});
