// The `@statebloom/view/signals` entry point: the whole reactivity core without the renderer, and what
// is built on it alone: `keyedMap` keeps a collection of signals in step with an array by key.
//
// It repeats the names of the root entry that come from `signals.ts` (`signal`, `computed`, `effect`,
// `batch`, `untrack`, `onCleanup`, `readonly` and their types). A store, a worker or a server that wants
// reactivity must not load the renderer for them, and the root entry must have them for `defineView`.
// Both export the same functions of one module. `fromObject` is on the root entry only.
//
// A list and no `export *`: `signals.ts` also exports what only the renderer and its development checks use.
export {
  ReactiveCycleError,
  batch,
  computed,
  effect,
  getNamedNodes,
  getNodeName,
  getPropagationStats,
  inspectNode,
  onCleanup,
  readonly,
  resetPropagationStats,
  signal,
  subscribeNodeChanges,
  subscribePropagationStats,
  unowned,
  untrack,
  type Computed,
  type Dispose,
  type NamedNodeOptions,
  type NodeChange,
  type NodeInspection,
  type NodeKind,
  type NodeRef,
  type PropagationStats,
  type PropagationTurn,
  type ReadonlySignal,
  type Signal,
  type SignalOptions,
} from './signals.js';
export { keyedMap, type KeyedEntry, type KeyedMap, type KeyedMapOptions } from './keyed-map.js';
