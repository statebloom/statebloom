// Real keys for tests that look at the result at once. Playwright's Firefox can report a key as done before the
// page has got its events, so each of these waits for the last one.
import { userEvent } from 'vitest/browser';

const next = (target: EventTarget, type: string, last?: (event: Event) => boolean) => {
  const { promise, resolve } = Promise.withResolvers<void>();
  const heard = (event: Event): void => {
    if (last?.(event) === false) return;
    target.removeEventListener(type, heard, true);
    resolve();
  };
  target.addEventListener(type, heard, true);
  return promise;
};

/** Press `keys` in the focused control. */
export async function pressKeys(keys: string): Promise<void> {
  await userEvent.keyboard(keys);
  // One more key, which does nothing, comes after all of them.
  const done = next(window, 'keyup', (event) => (event as KeyboardEvent).key === 'Control');
  await userEvent.keyboard('{Control}');
  await done;
}

/** Leave `control`, which has the focus, with the Tab key. */
export async function tabFrom(control: Element): Promise<void> {
  const done = next(control, 'blur');
  await userEvent.tab();
  await done;
}
