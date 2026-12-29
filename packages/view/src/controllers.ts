// The `@statebloom/view/controllers` entry point: the Reactive Controller protocol (ADR-0006), for code
// that packages behavior apart from a component, or attaches it to an element that `defineView` did not
// make. `MountHost` is the host adapter for the second case. `RovingTabindexController`, the arrow keys
// of a composite widget, is the controller that needs no other package; the ones that do have entries of
// their own (`/anchor`, `/animation`), so this graph reaches neither `@floating-ui/dom` nor `motion`.
export {
  MountHost,
  type ControllerDispose,
  type MountHostOptions,
  type ReactiveController,
  type ReactiveControllerHost,
  type UpdateScheduler,
} from './reactive-controller.js';
// What `MountHost` throws on an update loop.
export { MountHostFlushLoopError } from './define-view-errors.js';
export {
  RovingTabindexController,
  type RovingTabindexOptions,
} from './roving-tabindex-controller.js';
