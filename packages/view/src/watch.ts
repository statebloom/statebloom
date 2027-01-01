// The `watch` directive: one binding that follows one signal, without a run of the template it is in.
//
// Design decisions and limits: packages/view/DESIGN.md, `watch.ts`.
import { AsyncDirective } from 'lit-html/async-directive.js';
import { directive, type DirectiveResult, type Part, PartType } from 'lit-html/directive.js';
import { noteWatched, passOn } from './render.js';
import {
  batch,
  type Dispose,
  effect,
  type ReadonlySignal,
  type RenderEffectOptions,
  unowned,
  untrack,
} from './signals.js';
import {
  addBinding,
  removeBinding,
  type ViewBinding,
  type ViewRenderOptions,
} from './view-bindings.js';

/** A source that throws throws from the effect's body, where the binding hands it to its element. */
const BINDING_EFFECT: RenderEffectOptions = { bodyGetsSourceErrors: true };

class WatchDirective extends AsyncDirective implements ViewBinding {
  /** Set before the first run of the effect, which `#stop` is not. */
  #following = false;
  #part!: Part;
  #scheduled = false;
  #source!: ReadonlySignal<unknown>;
  #stop: Dispose | undefined;

  override render(source: ReadonlySignal<unknown>): unknown {
    // Untracked: the element's render effect must not run for it.
    return untrack(source);
  }

  override update(part: Part, [source]: [ReadonlySignal<unknown>]): unknown {
    this.#part = part;
    if (source !== this.#source) this.pause();
    this.#source = source;
    noteWatched(source);
    if (this.isConnected) this.#start(false);
    return this.#passOn(this.render(source));
  }

  override disconnected(): void {
    this.pause();
    const { view } = this.#options;
    if (view !== undefined) removeBinding(view, this);
  }

  override reconnected(): void {
    this.#start(true);
  }

  pause(): void {
    this.#following = false;
    this.#stop?.();
    this.#stop = undefined;
  }

  resume(): void {
    if (this.isConnected) this.#start(true);
  }

  get #options(): ViewRenderOptions {
    return this.#part.options ?? {};
  }

  /** Subscribe, unless it is. With `writes` the present value is written too: it may have changed meanwhile. */
  #start(writes: boolean): void {
    if (this.#following) return;
    const { view } = this.#options;
    if (view !== undefined) addBinding(view, this);
    this.#following = true;
    let rendering = !writes;
    try {
      // Unowned: the commit runs inside the render effect, which would dispose it before its next run.
      const stop = unowned(() =>
        effect(() => {
          if (rendering) {
            rendering = false;
            this.#source();
            return;
          }
          this.#attempt(() => {
            this.#source();
            untrack(() => this.#schedule());
          });
        }, BINDING_EFFECT)
      );
      // The first run can write, and with that remove this binding.
      if (this.#following) this.#stop = stop;
      else stop();
    } catch (error) {
      this.#following = false;
      throw error;
    }
  }

  /** Write the value now, or when the element's scheduler says. */
  #schedule(): void {
    const { schedule } = this.#options;
    if (schedule === undefined) {
      this.#write();
      return;
    }
    if (this.#scheduled) return;
    this.#scheduled = true;
    schedule(() => {
      this.#scheduled = false;
      // Gone by now, or paused.
      if (this.#following) untrack(() => this.#attempt(() => this.#write()));
    });
  }

  #write(): void {
    // A value can be a template, whose commit sets the properties of several elements.
    batch(() => this.setValue(this.#passOn(this.#source())));
  }

  /** lit-html hands a property what it is given; `render()` walks such a value, so this does too. */
  #passOn(value: unknown): unknown {
    return this.#part.type === PartType.PROPERTY ? passOn(value, this.#part.options?.host) : value;
  }

  /**
   * An error belongs to the element, as one of its template does (ADR-0045 §6), and not to the code that wrote the
   * signal. So the element renders again: the binding fails in that render too, and the element contains it.
   */
  #attempt(write: () => void): void {
    try {
      write();
    } catch (error) {
      const { view } = this.#options;
      if (view?.requestUpdate === undefined) throw error;
      view.requestUpdate();
    }
  }
}

const watchDirective = /* @__PURE__ */ directive(WatchDirective);

/**
 * Bind one signal to one place of a template. When the signal changes, that place is written and the
 * template does not run again, and neither do the item templates of a list:
 *
 * ```ts
 * const count = signal(0);
 * html`<p class=${watch(tone)}>${watch(count)}</p>`;
 * ```
 *
 * Pass the signal itself and not its value: `watch(count)`, where a plain binding has `count()`. For a value that
 * is computed from signals, pass a `computed()`. Create it once, in `state()` or with the row's data: a new one on
 * each run of the template is a new subscription each time.
 *
 * It works in every position that takes a value, and the value means what it means without `watch`. That
 * includes the check of `render()`: a value that would run as script is refused on every change.
 */
export function watch<T>(source: ReadonlySignal<T>): DirectiveResult {
  return watchDirective(source);
}
