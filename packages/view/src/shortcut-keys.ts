// The notation of a keyboard shortcut (`shortcuts.ts`): steps with a space between them, and in a step the
// modifiers and the key with a `+` between them. `mod+k`, `mod+shift+z`, `g i`, `?`, `mod++`.

/** What `key` of a step says about the event that matches it. */
type KeyKind = 'character' | 'digit' | 'letter' | 'named';

/** One key press of a shortcut, with `mod` resolved for the platform. */
export interface ShortcutStep {
  readonly alt: boolean;
  readonly ctrl: boolean;
  /** As `KeyboardEvent.key` has it, in lower case, with `space` for `' '`. */
  readonly key: string;
  readonly kind: KeyKind;
  readonly meta: boolean;
  /** The key as the author wrote it. */
  readonly name: string;
  readonly shift: boolean;
}

/** Whether the page runs on an Apple system, where `mod` is Command. `false` without a DOM. */
export const onApple = (): boolean =>
  typeof navigator !== 'undefined' && /mac|iphone|ipad|ipod/i.test(navigator.platform);

function parseStep(text: string, apple: boolean): ShortcutStep | undefined {
  // The key itself may be a plus: `mod++`, or `+` alone.
  const plus = text.endsWith('+');
  const parts = (plus ? text.slice(0, -1) : text).split('+');
  const last = parts.pop()!;
  if (plus && last !== '') return undefined;
  const name = plus ? '+' : last;
  if (plus && parts.length > 0 && parts.at(-1) === '') return undefined;
  const modifiers = parts.map((part) => part.toLowerCase());
  const kind: KeyKind = /^[a-z]$/i.test(name)
    ? 'letter'
    : /^\d$/.test(name)
      ? 'digit'
      : /^[a-z][a-z\d]+$/i.test(name)
        ? 'named'
        : 'character';
  const shift = modifiers.includes('shift');
  if (
    (kind === 'character' && ([...name].length !== 1 || shift)) ||
    new Set(modifiers).size !== modifiers.length ||
    !modifiers.every((modifier) => /^(?:alt|ctrl|mod|shift)$/.test(modifier))
  ) {
    return undefined;
  }
  const mod = modifiers.includes('mod');
  return {
    alt: modifiers.includes('alt'),
    ctrl: modifiers.includes('ctrl') || (mod && !apple),
    key: name.toLowerCase(),
    kind,
    meta: mod && apple,
    name,
    shift,
  };
}

/** The steps of `keys`, or `undefined` when it is no shortcut. */
export function parseShortcut(
  keys: string,
  apple: boolean = onApple()
): readonly ShortcutStep[] | undefined {
  const steps = keys
    .trim()
    .split(/\s+/)
    .map((step) => parseStep(step, apple));
  return steps.every((step) => step !== undefined) ? steps : undefined;
}
