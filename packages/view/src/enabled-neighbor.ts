// The arrow-key step of the compound groups (`accordion.ts`, `radio-group.ts`, `toggle-group.ts`). A
// disabled part has `tabindex="-1"`, so a click still focuses it, and a part can be disabled while it has
// the focus. The step therefore starts from the part's place among all parts, enabled or not.

/** The nearest enabled part from `origin` on, forward (`1`) or backward (`-1`), wrapping at the ends;
 * `origin` itself when it is the only enabled one. `parts` holds every part, in DOM order. */
export function enabledNeighbor<Part extends { disabled(): boolean }>(
  parts: readonly Part[],
  origin: Part,
  direction: -1 | 1
): Part | undefined {
  const start = parts.indexOf(origin);
  for (let step = 1; step <= parts.length; step++) {
    const part = parts[(start + direction * step + parts.length) % parts.length];
    if (part && !part.disabled()) return part;
  }
  return undefined;
}
