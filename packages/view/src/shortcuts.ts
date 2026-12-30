// The `@statebloom/view/shortcuts` entry point: keyboard shortcuts of an application. It listens, matches and
// writes the text to show. What a shortcut does, and when it is allowed, is the application's.
//
//   - One listener on `window` for all shortcuts of the page, in the bubble phase, so that a component that
//     handled the key (`preventDefault()`) comes first. It is there only while there are shortcuts.
//   - The list is a function that an effect runs, so a signal switches a shortcut off or changes its keys.
//   - Development reports a shortcut that cannot work (SB414).
//
// Reasoning: packages/view/DESIGN.md, `shortcuts.ts`.
import { messageSource, type MessageSource, type ShortcutMessages } from './messages.js';
import { topmostOpenModal } from './open-modals.js';
import { checkShortcuts } from './shortcut-check.js';
import { onApple, parseShortcut, type ShortcutStep } from './shortcut-keys.js';
import { batch, effect, type Dispose } from './signals.js';

/** One keyboard shortcut, for {@link bindShortcuts}. */
export interface Shortcut {
  /**
   * While it returns `true`, the keys do nothing, in the browser either: with nothing to save, `mod+s` opens no
   * dialog of the browser. To give the keys back, leave the shortcut out of the list. Asked at each press, so
   * a signal fits: the same one that disables the button for the action.
   */
  readonly disabled?: () => boolean;
  /**
   * The keys: modifiers and one key with `+` between them, as in `mod+k` and `mod+shift+z`. `mod` is Command
   * on a Mac and Ctrl elsewhere; the others are `ctrl`, `alt` and `shift`. The key is a letter, a digit, a
   * character such as `?`, which matches whatever keys make it, or a name of `KeyboardEvent.key` such as
   * `Escape` and `ArrowUp`, and `Space`. A space makes a sequence: `g i` is G, then I within 1.5 seconds.
   */
  readonly keys: string;
  /** Runs once per press, in a `batch()`, like the handler of an event in a template. */
  readonly run: (event: KeyboardEvent) => void;
}

/** Options of {@link bindShortcuts}. */
export interface ShortcutOptions {
  /**
   * The shortcuts work only while the focus is in this element. Without it they belong to the page, and do
   * nothing while a modal dialog is open. For a dialog, pass an element inside it.
   */
  readonly scope?: Element;
}

interface Entry {
  readonly shortcut: Shortcut;
  readonly steps: readonly ShortcutStep[];
}

interface Binding {
  readonly entries: readonly Entry[];
  readonly scope: Element | undefined;
}

/** A shortcut whose next step the pressed key is. */
interface Hit {
  readonly depth: number;
  readonly entry: Entry;
  /** By what the key writes. Without it, by its place on the keyboard. */
  readonly exact: boolean;
  readonly step: number;
}

/** How long a sequence waits for its next key. */
const SEQUENCE_MS = 1500;

// Dev only; the bare `process.env.NODE_ENV` read is what a production bundle folds.
let check: typeof checkShortcuts | undefined;
try {
  if (process.env.NODE_ENV !== 'production') check = checkShortcuts;
} catch (error) {
  if (typeof process !== 'undefined' || (error as Error | null)?.name !== 'ReferenceError') {
    throw error;
  }
  check = checkShortcuts;
}

const bindings = /* @__PURE__ */ new Set<Binding>();
/** The sequences under way, with the step each waits for, and when the last key came. */
let waiting = /* @__PURE__ */ new Map<Entry, number>();
let lastKeyAt = 0;
/** The key that a shortcut took and that is still held. Its repeats do nothing, in the browser either. */
let heldCode: string | undefined;
/** Whether the last letter typed was one of another script, as on a Hebrew layout. */
let otherScript = false;

const isTextInput = (type: string): boolean =>
  !/^(?:button|checkbox|color|file|image|radio|range|reset|submit)$/.test(type);

/** Whether a key pressed on `target` writes text or searches a list there. */
function takesText(target: HTMLElement): boolean {
  if (target.localName === 'input') return isTextInput((target as HTMLInputElement).type);
  return (
    /^(?:select|textarea)$/.test(target.localName) ||
    target.isContentEditable ||
    /^(?:combobox|searchbox|spinbutton|textbox)$/.test(target.getAttribute('role') ?? '')
  );
}

/** How `event` matches `step`: by its key, by its place on the keyboard, or not. */
function matchStep(step: ShortcutStep, event: KeyboardEvent): 'exact' | 'physical' | undefined {
  const key = event.key === ' ' ? 'space' : event.key.toLowerCase();
  const apple = onApple();
  // The third level of a layout (AltGr, which Windows reports as Ctrl+Alt) writes a character.
  // not-ui-text: a modifier
  const altGraph = !apple && event.getModifierState('AltGraph');
  if (event.metaKey !== step.meta) return undefined;
  if (step.kind === 'character') {
    if (key !== step.key) return undefined;
    // Shift, AltGr and the Option key of a Mac may be what makes the character.
    if (altGraph) return step.ctrl || step.alt ? undefined : 'exact';
    if (event.ctrlKey !== step.ctrl) return undefined;
    return event.altKey === step.alt || (apple && !step.alt) ? 'exact' : undefined;
  }
  if (
    altGraph ||
    event.ctrlKey !== step.ctrl ||
    event.altKey !== step.alt ||
    event.shiftKey !== step.shift
  ) {
    return undefined;
  }
  if (step.kind === 'digit') {
    // By its place: Shift+1 is `!`, and a French layout has the digit on Shift.
    // not-ui-text: a code
    const place = event.code.startsWith('Digit') ? event.code.slice(5) : key;
    return place === step.key ? 'exact' : undefined;
  }
  if (key === step.key) return 'exact';
  // not-ui-text: a code
  if (step.kind === 'named' || event.code !== `Key${step.key.toUpperCase()}`) return undefined;
  // Another script has no such letter, and the keys of Q and W may write punctuation there. Option writes
  // another character on a Mac.
  const latin = /\p{Script=Latin}/u.test(event.key);
  return (apple && step.alt) || (!latin && (otherScript || /^\p{L}$/u.test(event.key)))
    ? 'physical'
    : undefined;
}

/** Whether the focused element keeps the key for itself: text to write, a control to press. */
function belongsToTarget(step: ShortcutStep, target: HTMLElement, scope: Element | undefined) {
  if (step.ctrl || step.meta || (step.alt && !onApple())) return false;
  if (takesText(target)) return true;
  return (
    /^(?:enter|space)$/.test(step.key) && target !== scope && target !== target.ownerDocument.body
  );
}

const isDialog = (node: EventTarget): node is HTMLDialogElement =>
  (node as Element).localName === 'dialog';
const isModal = (node: EventTarget): boolean =>
  isDialog(node) && node.open && node.matches(':modal');

/** How far `scope` is from the focused element, or `undefined` while its shortcuts do nothing. */
function depthOf(scope: Element | undefined, path: readonly EventTarget[]): number | undefined {
  const modal = path.findIndex(isModal);
  if (scope === undefined) {
    const open =
      modal !== -1 ||
      topmostOpenModal() !== null ||
      [...document.querySelectorAll('dialog')].some(isModal);
    return open ? undefined : path.length;
  }
  const depth = path.indexOf(scope);
  if (depth === -1 || (modal !== -1 && modal < depth)) return undefined;
  // Firefox and Safari leave the focus on an element of a dialog that closed.
  return path.some((node) => isDialog(node) && !node.open) ? undefined : depth;
}

/** The shortcuts of the innermost scope whose step `stepOf` the event is. */
function findHits(event: KeyboardEvent, stepOf: (entry: Entry) => number | undefined): Hit[] {
  const path = event.composedPath();
  const target = path[0] as HTMLElement;
  let hits: Hit[] = [];
  for (const { entries, scope } of bindings) {
    // Looked up for the first match only: most keys match nothing.
    let depth: number | undefined;
    for (const entry of entries) {
      const step = stepOf(entry);
      const match = step === undefined ? undefined : matchStep(entry.steps[step]!, event);
      if (match === undefined || belongsToTarget(entry.steps[step!]!, target, scope)) continue;
      depth ??= depthOf(scope, path);
      if (depth === undefined) break;
      hits.push({ depth, entry, exact: match === 'exact', step: step! });
    }
  }
  const innermost = Math.min(...hits.map((hit) => hit.depth));
  hits = hits.filter((hit) => hit.depth === innermost);
  const exact = hits.filter((hit) => hit.exact);
  return exact.length > 0 ? exact : hits;
}

function onKeydown(event: KeyboardEvent): void {
  // Chromium's autofill sends a keydown that is a plain event, without a key.
  if (typeof event.key !== 'string') return;
  if (event.repeat) {
    if (event.code === heldCode) event.preventDefault();
    return;
  }
  // A modifier on its own is on the way to the next key.
  if (/^(?:Alt|AltGraph|CapsLock|Control|Meta|Shift)$/.test(event.key)) return;
  heldCode = undefined;
  const started = event.timeStamp - lastKeyAt <= SEQUENCE_MS ? waiting : undefined;
  waiting = new Map();
  lastKeyAt = event.timeStamp;
  // 229 is the key code of a press that an input method took, also in the browsers that end the
  // composition before they send it.
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
  if (/^\p{L}$/u.test(event.key)) otherScript = !/\p{Script=Latin}/u.test(event.key);

  let hits = started === undefined ? [] : findHits(event, (entry) => started.get(entry));
  if (hits.length === 0) hits = findHits(event, () => 0);
  if (hits.length === 0) return;
  event.preventDefault();
  heldCode = event.code;
  const complete = hits.filter((hit) => hit.step === hit.entry.steps.length - 1);
  if (complete.length === 0) {
    for (const hit of hits) waiting.set(hit.entry, hit.step + 1);
    return;
  }
  const allowed = complete.find((hit) => hit.entry.shortcut.disabled?.() !== true);
  if (allowed !== undefined) batch(() => allowed.entry.shortcut.run(event));
}

/**
 * Run a function when the user presses its keys. `shortcuts` returns the list and runs again when a signal it
 * reads changes, so a setting can switch shortcuts off or change their keys while the page runs:
 *
 * ```ts
 * const stop = bindShortcuts(() => [
 *   { keys: 'mod+s', run: save, disabled: () => !changed() },
 *   ...(singleKeys() ? [{ keys: 'g i', run: openInbox }] : []),
 * ]);
 * ```
 *
 * A shortcut without Ctrl, Command or Alt does nothing while the user types, and none runs during the
 * composition of an input method, for a key that a component handled, or on the repeats of a held key. WCAG
 * 2.1.4 asks that the user can switch off or change a shortcut of characters alone, unless it has a `scope`.
 *
 * Returns a function that ends it. Called while the `state()` of a component runs, it also ends when the
 * component is removed. Call it outside of components for the shortcuts of the whole application.
 */
export function bindShortcuts(
  shortcuts: () => readonly Shortcut[],
  { scope }: ShortcutOptions = {}
): Dispose {
  return effect(() => {
    const list = shortcuts();
    check?.(
      list.map((shortcut) => shortcut.keys),
      [...bindings]
        .filter((binding) => binding.scope === scope)
        .flatMap((binding) => binding.entries.map((entry) => entry.shortcut.keys))
    );
    const entries = list.flatMap((shortcut) => {
      const steps = parseShortcut(shortcut.keys);
      return steps === undefined ? [] : [{ shortcut, steps }];
    });
    if (entries.length === 0) return undefined;
    const binding = { entries, scope };
    bindings.add(binding);
    if (bindings.size === 1) window.addEventListener('keydown', onKeydown);
    return () => {
      bindings.delete(binding);
      for (const entry of entries) waiting.delete(entry);
      if (bindings.size === 0) window.removeEventListener('keydown', onKeydown);
    };
  });
}

const shortcutMessages: MessageSource<ShortcutMessages> = /* @__PURE__ */ messageSource({
  shortcut: {
    keyName: (name) =>
      ({
        Control: 'Ctrl',
        Delete: 'Del',
        Escape: 'Esc',
        PageDown: 'Page Down',
        PageUp: 'Page Up',
      })[name] ?? name,
  },
});

const ARROWS: Readonly<Record<string, string>> = {
  arrowdown: '↓',
  arrowleft: '←',
  arrowright: '→',
  arrowup: '↑',
};
/** What Apple prints on its keys and in its menus. */
const APPLE_KEYS: Readonly<Record<string, string>> = {
  backspace: '⌫',
  delete: '⌦',
  enter: '↩',
  tab: '⇥',
};

/**
 * The text of a shortcut for a person, on this platform: `⌘K` on a Mac and `Ctrl+K` elsewhere for `mod+k`.
 * For `CommandItem.shortcut`, a tooltip or a list of shortcuts. The names of the keys come from the
 * message catalog, so a template that calls it follows a change of the language.
 */
export function shortcutText(keys: string): string {
  const apple = onApple();
  const { keyName } = shortcutMessages.read();
  const steps = parseShortcut(keys, apple)?.map((step) => {
    const key =
      ARROWS[step.key] ??
      (apple ? APPLE_KEYS[step.key] : undefined) ??
      (step.kind === 'named' ? keyName(step.name) : step.name.toUpperCase());
    // not-ui-text: names of keys, which keyName() translates
    const modifiers = apple
      ? [step.ctrl && '⌃', step.alt && '⌥', step.shift && '⇧', step.meta && '⌘']
      : [
          step.ctrl && keyName('Control'),
          step.alt && keyName('Alt'),
          step.shift && keyName('Shift'),
        ];
    return [...modifiers.filter((modifier) => modifier !== false), key].join(apple ? '' : '+');
  });
  return steps?.join(' ') ?? keys;
}

/**
 * The value of `aria-keyshortcuts` for a shortcut, on this platform: `Meta+K` on a Mac and `Control+K`
 * elsewhere for `mod+k`. `undefined` for a sequence, which the attribute cannot say; bind it with
 * `ifDefined()`.
 */
export function shortcutAria(keys: string): string | undefined {
  const [step, ...more] = parseShortcut(keys) ?? [];
  if (step === undefined || more.length > 0) return undefined;
  // not-ui-text: the names that the attribute takes
  const parts = [
    step.ctrl && 'Control',
    step.alt && 'Alt',
    step.shift && 'Shift',
    step.meta && 'Meta',
    // The attribute has a plus and a space between keys, so those two have names.
    step.key === '+' ? 'Plus' : step.kind === 'letter' ? step.name.toUpperCase() : step.name,
  ];
  return parts.filter((part) => part !== false).join('+');
}
