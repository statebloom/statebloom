// Time-travel over an append-only intent log, using `@statebloom/devtools`'s time-travel panel (a
// slider, the projection at each step, and a diff). This example wires that panel over
// the fixed demo log through the package's `createStaticIntentLogSource` adapter and mounts it, so it
// consumes the shipped panel rather than duplicating it.
//
// The demo log is a fixed seed `IntentLog` (`buildDemoLog`), so `createStaticIntentLogSource` is the
// right full-fidelity adapter (no store, nothing changes). The panel reconstructs each tracked
// entity's value at every step through the kernel `project`/`logAtStep` primitives.
//
// The panel's data source is the per-instance `source` property on `TimeTravelPanelElement`, so
// separate installations cannot clobber each other's source. This example assigns `source` on the
// panel instance it creates, before appending it, the same way `installStatebloomDevtools()`
// wires its hosts.
import { createStaticIntentLogSource, TimeTravelPanelElement } from '@statebloom/devtools';
import { defineElement, tag } from '@statebloom/view';
import { buildDemoLog } from './demo-log';

/** The panel's tag, resolved through `tag()` like `installStatebloomDevtools()` does:
 *  `sb-time-travel-panel` under the default prefix. */
export const DEVTOOLS_PANEL_TAG = tag('time-travel-panel');

// Re-exported so the panel class stays importable from this example's public surface.
export { TimeTravelPanelElement };

/**
 * Wire the time-travel panel over the fixed demo log and mount it into `target`. Returns the
 * mounted panel element. Importing `@statebloom/devtools` registers nothing, so this registers the
 * panel (idempotent through `defineElement`) before creating it. Each call creates and mounts a
 * fresh, independently sourced panel instance, so calling this more than once never clobbers an
 * earlier call's panel.
 */
export function mountDemoTimeTravelPanel(
  target: HTMLElement = document.body
): TimeTravelPanelElement {
  defineElement(DEVTOOLS_PANEL_TAG, TimeTravelPanelElement);
  const panel = document.createElement(DEVTOOLS_PANEL_TAG) as TimeTravelPanelElement;
  panel.source = createStaticIntentLogSource(buildDemoLog());
  target.append(panel);
  // The panel is closed by default in a real app (it is a ⌥⇧T-toggled dev overlay that must not sit
  // over the app when idle). This demo exists to show the scrubber, so it opens the panel.
  panel.open();
  return panel;
}
