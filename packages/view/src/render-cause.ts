// Dev-only: why a `defineView` element rendered. `RenderStat.lastCauses` has it, and through that the render HUD.
//
// `createInstrumentationTarget` attaches a {@link RenderCauseController} to an element that a profiler
// observes, so an element that nobody observes costs nothing, and a production bundle has none of this module
// (`define-view-hmr.prod-bundle.node.test.ts`). It needs no code in the render path: `hostUpdate` runs inside
// the render effect, and a cleanup registered there runs before the next run, while the effect still has the
// sources of the last one. Of those, the signals written since are the cause (`signal-graph-inspect.ts`).
import type { ReactiveController } from './reactive-controller.js';
import type { WrittenSignal } from './signal-graph-inspect.js';
import {
  inspectNode,
  onCleanup,
  readSignalsOf,
  watchRun,
  type Dispose,
  type Signal,
} from './signals.js';

/** One reason why a host rendered. A batch of writes gives several. */
export type RenderCause =
  /** The host connected, or a hot reload rendered it anew. */
  | { readonly kind: 'connect' }
  /** `requestUpdate()`, which a controller calls. */
  | { readonly kind: 'request' }
  /** A write of an attribute or property of the element: an entry of `props` or `properties`. */
  | { readonly kind: 'input'; readonly name: string }
  /** A new value from a `consume()`d context. `name` is that of its key, when it has one. */
  | { readonly kind: 'context'; readonly name?: string }
  /**
   * A write of a signal, also when the template reads it through a `computed()`. `name` is its
   * `options.name`. Without one, `createdAt` says where it was created, as `/src/cart.ts:12`.
   */
  | { readonly createdAt?: string; readonly kind: 'signal'; readonly name?: string };

/** What the controller reads of the element. */
interface ObservedView {
  /** The disposer of the reaction that tracks the last deferred commit, if there is one. */
  commitTracker(): Dispose | undefined;
  readonly propSignals: ReadonlyMap<string, Signal<unknown>>;
  readonly renderTick: Signal<number>;
}

const idOf = (handle: object): number | undefined => inspectNode(handle)?.id;

/** Collects the causes of an element's renders, from one commit to the next. */
export class RenderCauseController implements ReactiveController {
  readonly #view: ObservedView;
  #causes: RenderCause[] = [];
  #committed = false;
  /** Ids of the signals that lit-html read during the last deferred commit. */
  #commitReads: ReadonlySet<number> = new Set();
  /** The causes of the run that starts now; `undefined` for the first one of a connection. */
  #next: readonly RenderCause[] | undefined;
  #running = false;

  constructor(view: ObservedView) {
    this.#view = view;
  }

  /** Why the last commit happened. Several runs of the template that one commit showed all count. */
  get causes(): readonly RenderCause[] {
    return this.#causes;
  }

  hostUpdate(): void {
    if (this.#committed) this.#causes = [];
    this.#committed = false;
    if (this.#running) {
      // One more pass of the same run: a controller called `requestUpdate()` during it.
      this.#causes.push({ kind: 'request' });
      return;
    }
    this.#causes.push(...(this.#next ?? [{ kind: 'connect' } as const]));
    const writtenSince = watchRun();
    if (writtenSince === undefined) return;
    this.#running = true;
    onCleanup(() => {
      this.#running = false;
      this.#next = this.#describe(writtenSince());
    });
  }

  hostUpdated(): void {
    this.#committed = true;
    const tracker = this.#view.commitTracker();
    this.#commitReads = tracker === undefined ? new Set() : readSignalsOf(tracker);
  }

  hostDisconnected(): void {
    this.#next = undefined;
  }

  #describe(written: ReturnType<NonNullable<ReturnType<typeof watchRun>>>): RenderCause[] {
    const { propSignals, renderTick } = this.#view;
    const tick = idOf(renderTick);
    const inputs = new Map([...propSignals].map(([name, input]) => [idOf(input), name]));
    const describeSignal = ({ context, createdAt, id, name }: WrittenSignal): RenderCause => {
      const input = inputs.get(id);
      if (input !== undefined) return { kind: 'input', name: input };
      if (context !== undefined) {
        return context.name === undefined
          ? { kind: 'context' }
          : { kind: 'context', name: context.name };
      }
      if (name !== undefined) return { kind: 'signal', name };
      return createdAt === undefined ? { kind: 'signal' } : { createdAt, kind: 'signal' };
    };
    return written.read.flatMap((source): RenderCause[] => {
      if (source.id !== tick) return [describeSignal(source)];
      // A signal that a deferred commit read changed, and its reaction forced the render.
      const read = written.all.filter(({ id }) => this.#commitReads.has(id));
      return read.length > 0 ? read.map(describeSignal) : [{ kind: 'request' }];
    });
  }
}
