// Binds a ProjectionSource into a delta sink (the VirtualList), coalescing per animation frame. The
// source may push deltas faster than the display refreshes; this buffers them and applies at most
// one coalesced delta per frame. Depends only on the `@statebloom/boundaries` boundary: it never
// sees PGlite or the worker, and any `apply(delta)` sink (e.g. VirtualList) plugs in.
import type { ProjectionDelta, ProjectionSource, Unsubscribe } from '@statebloom/boundaries';
import { coalesce } from './coalesce.js';

/** Anything that can accept a coalesced {@link ProjectionDelta}, e.g. a `VirtualList`. */
export interface DeltaSink<Row> {
  apply(delta: ProjectionDelta<Row>): void;
}

/** Options accepted by {@link bindProjection}. */
export interface BindProjectionOptions {
  /** Frame scheduler; defaults to requestAnimationFrame. Injectable for tests. Unused for a source
   *  with `subscribeFrames`, which already delivers once per frame. */
  schedule?: (flush: () => void) => void;
}

/** Wires a {@link ProjectionSource} into a {@link DeltaSink}, coalescing bursts to one delta per frame. */
export function bindProjection<Params, Row>(
  source: ProjectionSource<Params, Row>,
  params: Params,
  sink: DeltaSink<Row>,
  options: BindProjectionOptions = {}
): Unsubscribe {
  const schedule = options.schedule ?? ((flush) => requestAnimationFrame(flush));
  // An eagerly coalesced running delta rather than an unbounded array of every arrival: browsers
  // suspend rAF for hidden/backgrounded tabs, but a sync-driven application's backgrounded tab
  // keeps receiving deltas indefinitely. Folding each delta into `pending` as it arrives (instead
  // of buffering the whole burst for one `coalesce()` at flush) keeps memory O(1) however long the
  // tab stays hidden or however much sync traffic arrives before the next frame. `schedule` governs
  // when flush happens; this only bounds what is held while waiting.
  let pending: ProjectionDelta<Row> | null = null;
  let scheduled = false;
  let live = true;

  function flush(): void {
    scheduled = false;
    if (!live) return;
    const delta = pending;
    pending = null;
    if (delta) sink.apply(delta);
  }

  // A source that batches per frame itself (the kernel store handle) hands over each frame's deltas
  // from within that frame; waiting for a frame of our own as well would apply them one frame late.
  // They are coalesced to one delta and applied immediately.
  const unsubscribe = source.subscribeFrames
    ? source.subscribeFrames(params, (deltas) => {
        if (!live) return;
        const delta = coalesce(deltas);
        if (delta) sink.apply(delta);
      })
    : source.subscribe(params, (delta) => {
        if (!live) return;
        pending = coalesce(pending ? [pending, delta] : [delta]);
        if (!scheduled) {
          scheduled = true;
          schedule(flush);
        }
      });

  return () => {
    live = false;
    pending = null;
    unsubscribe();
  };
}
