// `@statebloom/view` keeps its copy of `hasCommandModifier` internal; this one is a copy so neither package exports it.

/**
 * True when Alt, Ctrl or Meta is held. Such a chord on a navigation key belongs to the browser or
 * the system (Alt+Left and Cmd+Left are history back), so a widget returns early and leaves the
 * event alone unless it documents the chord. Shift is not one of them.
 */
export function hasCommandModifier(event: KeyboardEvent): boolean {
  return event.altKey || event.ctrlKey || event.metaKey;
}

/**
 * True for a panel's Alt+Shift shortcut, `letter` being its lower-case letter. The letter typed decides,
 * so on any layout one press matches one panel. The physical key decides only when no Latin letter was
 * typed: Option on macOS makes another character of it, as a layout for another script does.
 */
export function isPanelShortcut(event: KeyboardEvent, letter: string): boolean {
  if (!event.altKey || !event.shiftKey) return false;
  return /^[a-z]$/i.test(event.key)
    ? event.key.toLowerCase() === letter
    : event.code === `Key${letter.toUpperCase()}`;
}
