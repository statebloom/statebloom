// The `@statebloom/view/virtual-list` entry point: `createVirtualList`, the element over it
// (`<sb-virtual-list>`), and what feeds either from a live query: `bindProjection` applies the deltas of
// a `ProjectionSource` to any `DeltaSink` (a list, or the handle of a `/table`), at most one per frame.
//
// Its graph reaches neither `motion` nor `@floating-ui/dom` (`subpath-graph.node.test.ts`).
export {
  createVirtualList,
  type CellEditor,
  type VirtualListColumn,
  type EditCommit,
  type SelectedRange,
  type VirtualList,
  type VirtualListKeymap,
  type VirtualListOptions,
  type VirtualListSelection,
  type VirtualListSnapshot,
} from './virtual-list.js';
export {
  VIRTUAL_LIST_DEFAULT_TAG,
  VirtualListElement,
  defineVirtualList,
  virtualList,
  type VirtualListFactoryOptions,
} from './virtual-list-element.js';
export type {
  CursorChangeDetail,
  EditCommitDetail,
  GridKeymap,
  RowActivateDetail,
  RowPreviewDetail,
  SelectionChangeDetail,
  WindowChangeDetail,
} from './grid-view.js';
export { bindProjection, type BindProjectionOptions, type DeltaSink } from './bind.js';
// What `bindProjection` does with a burst, for a sink that schedules its own frames.
export { coalesce } from './coalesce.js';
// The delta type that `VirtualList.apply` and `DeltaSink.apply` take, so that typing one needs no
// dependency on `@statebloom/boundaries`.
export type { ProjectionDelta } from '@statebloom/boundaries';
