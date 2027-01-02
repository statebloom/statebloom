// Test-only helper of the component tests of reordering. The tint of a move that could not be stored lasts
// 300 ms, which one key press can outlast on a busy runner, so a test asks what a tint has started on, not
// what still plays.
import { vi } from 'vitest';

/** Notes each tint from this call on. `vi.restoreAllMocks()` ends it. The result is the tinted elements, in
 * order. */
export function watchTints(): () => Element[] {
  const animate = vi.spyOn(Element.prototype, 'animate');
  return () =>
    animate.mock.calls.flatMap(([keyframes], at) =>
      Array.isArray(keyframes) && 'outlineStyle' in keyframes[0]!
        ? [animate.mock.contexts[at] as Element]
        : []
    );
}
