// What `matchMedia` says of the main pointer, for tests in a browser that has a mouse.
import { vi } from 'vitest';

/** Make the main pointer coarse, or fine. Returns how to change it. `vi.restoreAllMocks()` undoes both. */
export function pointerKind(isCoarse: boolean): (isCoarse: boolean) => void {
  const original = window.matchMedia.bind(window);
  const query = new EventTarget() as EventTarget & { matches: boolean };
  query.matches = isCoarse;
  vi.spyOn(window, 'matchMedia').mockImplementation((text) =>
    text === '(pointer: coarse)' ? (query as unknown as MediaQueryList) : original(text)
  );
  return (next) => {
    query.matches = next;
    query.dispatchEvent(new Event('change'));
  };
}
