// Auto-batches template-bound `@event=` handlers. Without this, `batch()` is opt-in discipline: an
// event handler that writes two signals flushes its dependent effects twice, with a torn
// intermediate state visible to any multi-dependency effect (for example a double render on one
// key press). Wrapping lit-html's own `render()`, the one call site every owned element renders
// through, makes batching structural, and template authors see no difference: `@click=${fn}` works
// exactly as written, but the handler runs inside `batch()`.
//
// Mechanism (checked against the `lit-html@3.3.3` source,
// node_modules/.pnpm/lit-html@3.3.3/node_modules/lit-html/development/lit-html.js):
//   - `html`/`svg` tagged templates return a plain, public-shaped `TemplateResult`
//     (`{ ['_$litType$']: type, strings, values }`, the `tag()` factory, ~L201-224). `strings[i]`
//     is the static text immediately before `values[i]`'s position in the template.
//   - lit-html's own `EventPart` (~L1306-1366) supports binding an object implementing
//     `handleEvent(event)` at any `@event=` position as an alternative to a plain function
//     (`EventPart.handleEvent`, ~L1358-1364: calls `committedValue.call(host ?? element, event)` for
//     a function, `committedValue.handleEvent(event)` otherwise). This is lit-html's own public
//     extensibility seam, not a private reach-in.
//   - So: walk the `TemplateResult` tree (recursing into nested `TemplateResult`s and collections of
//     them, the `items.map(item => html\`...\`)` shape), find the plain functions bound to an
//     `@event`, and replace them with a `{ handleEvent }` object that invokes the original function
//     inside `batch()`, before handing the result to lit-html's real `render()` for the DOM work.
//
// The same walk refuses a value that would run as script. `script-sinks.ts` reads each template once
// and gives the position of every value (between tags, an `@event`, or a place that can run script),
// so one lookup per template serves both jobs.
//
// A directive decides its value during the commit, after the walk. At those positions its class is
// replaced by a derived one that passes what it returns, and what it sets later, through the same
// steps (`followerOf`).
import {
  render as litRender,
  type RenderOptions,
  type RenderRootNode,
  type RootPart,
  noChange,
  nothing,
} from 'lit-html';
import type { AsyncDirective } from 'lit-html/async-directive.js';
import { Directive, directive, type Part } from 'lit-html/directive.js';
import { getCommittedValue } from 'lit-html/directive-helpers.js';
import {
  admit,
  type BoundSink,
  CHILD,
  EVENT,
  isTrusted,
  type Slot,
  templateSlots,
  textOf,
} from './script-sinks.js';
import { batch } from './signals.js';

/**
 * The `html`/`svg` tag return shape, read structurally. lit-html exports a `TemplateResult` type but
 * no standalone runtime guard for it — this interface only names the three fields this module ever
 * reads (`_$litType$`/`strings`/`values`), never lit-html's actual Part classes or any other
 * `_$`-prefixed internal.
 */
interface TemplateResultLike {
  readonly ['_$litType$']: unknown;
  readonly strings: TemplateStringsArray;
  readonly values: readonly unknown[];
}

type DirectiveClass = typeof AsyncDirective & {
  /** Set by `repeat.ts`: the directive's rows went through `processValue` already. */
  readonly rowsWalked?: boolean;
};

interface DirectiveResultLike {
  readonly ['_$litDirective$']: DirectiveClass;
  readonly values: readonly unknown[];
}

function isDirectiveResultLike(value: unknown): value is DirectiveResultLike {
  return (
    typeof value === 'object' &&
    value !== null &&
    '_$litDirective$' in value &&
    Array.isArray((value as { values?: unknown }).values)
  );
}

function isTemplateResultLike(value: unknown): value is TemplateResultLike {
  return (
    typeof value === 'object' &&
    value !== null &&
    '_$litType$' in value &&
    'strings' in value &&
    'values' in value
  );
}

type EventHandlerFn = (this: unknown, event: Event) => unknown;

interface EventListenerObjectLike {
  handleEvent(event: Event): void;
}

/**
 * Per-host, per-original-function memoization: the same handler reference across re-renders
 * produces the same wrapper object, instead of a fresh `{ handleEvent }` allocation every render.
 * lit-html's own `EventPart._$setValue` (~L1319-1356) only removes and re-adds the DOM listener when
 * a `nothing` transition occurs or when `capture`/`once`/`passive` differ between the old and new
 * committed value; both are `undefined` on a plain function and on the wrapper alike, so this
 * memoization is not what prevents `addEventListener`/`removeEventListener` churn. It keeps the
 * wrapper's identity as stable as the handler's, and avoids an allocation per render for every
 * handler that never changes.
 *
 * Keyed by host first, then by function, both `WeakMap`s. Host-first matters for inline handlers: a
 * list that renders `@click=${() => pick(item)}` per row passes a fresh arrow every render, and a
 * function-first cache allocated a new `WeakMap` plus an entry object for each one. Here a fresh
 * arrow costs one wrapper and one `set` on the host's existing inner map, and an entry whose
 * function is collected goes with it.
 *
 *   - `hostWrappers` is a `WeakMap` over the render `host` option, which is often a pooled or
 *     transient element (a list-row template, a repeatedly-opened overlay/form, a virtual-list cell),
 *     and so is not a singleton that outlives the app. A plain `Map` would retain every host that ever
 *     rendered a handler, plus the wrapper's own closure over that host, for as long as the handler
 *     function lives, i.e. forever for a stable module-level/prototype handler. In a long-session
 *     local-first app, creating and destroying such an element type N times would leak N detached
 *     hosts. A `WeakMap` lets a host (and its cached wrappers) be collected as soon as nothing else
 *     references it, independent of any handler's lifetime.
 *   - `noHostWrappers` serves a render with no `host`: there is no per-instance key to tell renders
 *     apart, so there is one wrapper per function, held only as long as the function is.
 */
const hostWrappers = new WeakMap<object, WeakMap<EventHandlerFn, EventListenerObjectLike>>();
const noHostWrappers = new WeakMap<EventHandlerFn, EventListenerObjectLike>();

/**
 * `RenderOptions.host` is `object | undefined`: absent, or a valid `WeakMap` key. The `function`
 * arm is defensive: functions are valid `WeakMap` keys too, and nothing here rules out a caller
 * passing one as `host`, even though lit-html's own type never does.
 */
function isWeakMapKeyableHost(host: unknown): host is object {
  return (typeof host === 'object' && host !== null) || typeof host === 'function';
}

function createBatchedWrapper(fn: EventHandlerFn, host: unknown): EventListenerObjectLike {
  return {
    handleEvent(event: Event): void {
      // Same `this` semantics as lit-html's own `EventPart.handleEvent` for a plain-function
      // listener (`this.options?.host ?? this.element`): prefer the render's `host` option; fall
      // back to `event.currentTarget`, which, for the duration of this synchronous dispatch, is
      // the same DOM node lit-html would have used as `this.element` (the node the listener is
      // attached to), since event dispatch has not yet advanced past it.
      batch(() => fn.call(host ?? event.currentTarget, event));
    },
  };
}

function getBatchedHandler(fn: EventHandlerFn, host: unknown): EventListenerObjectLike {
  let byFn = noHostWrappers;
  if (isWeakMapKeyableHost(host)) {
    let hostMap = hostWrappers.get(host);
    if (!hostMap) {
      hostMap = new WeakMap();
      hostWrappers.set(host, hostMap);
    }
    byFn = hostMap;
  }
  let wrapped = byFn.get(fn);
  if (!wrapped) {
    wrapped = createBatchedWrapper(fn, host);
    byFn.set(fn, wrapped);
  }
  return wrapped;
}

/**
 * Walk one value bound between tags: wrap the handlers and check the bindings of the templates in it.
 * Returns the same reference when nothing changed, so a subtree with nothing to wrap allocates
 * nothing new, and never mutates its input (lit-html's own diffing, or any other code holding a
 * reference to the original value, must keep seeing the untouched original).
 *
 * Exported for the callers of `repeat` (`repeat.ts`): lit-html's `repeat()` directive commits its rows
 * itself, strictly after `render()` below has returned from this walk, so a row handed over as it is
 * would keep raw handlers and unchecked bindings. `keyedRepeat` and the toast stack pass each row's
 * template through this function first.
 */
export function processValue(value: unknown, host: unknown): unknown {
  return walk(value, host, true);
}

/**
 * `child` is true for what lit-html renders between tags, and false for a value it only passes on: a
 * property, or an argument of a directive. There a directive has its own meaning, and a `Set` can be
 * a `guard` dependency, whose identity must not change.
 */
function walk(value: unknown, host: unknown, child: boolean): unknown {
  if (typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) {
    return child ? mapLazily(value, host, child) : mapPassedOn(value, host);
  }
  if (isTemplateResultLike(value)) return walkTemplate(value, host);
  if (isDirectiveResultLike(value)) {
    // The templates among the arguments (`cache(html\`...\`)`) are walked now, so a refused binding in
    // one throws before the commit starts. What the directive returns is walked when it does.
    const values = mapLazily(value.values, host, false);
    const walked = values === value.values ? value : { ...value, values };
    return child ? follow(walked, CHILD, 0) : walked;
  }
  // A form and a select element are iterable, and lit-html inserts them as nodes.
  if (isIterable(value) && ('next' in value || (child && !('nodeType' in value)))) {
    return walkIterable(value, host, child);
  }
  return value;
}

/** The arrays of passed-on values that the walk is inside right now. */
const passingThrough = new Set<readonly unknown[]>();

/** {@link mapLazily} for an array that lit-html does not look into, so it can hold itself: one met
 * again is returned as it is. */
function mapPassedOn(items: readonly unknown[], host: unknown): readonly unknown[] {
  if (passingThrough.has(items)) return items;
  passingThrough.add(items);
  try {
    return mapLazily(items, host, false);
  } finally {
    passingThrough.delete(items);
  }
}

function isIterable(value: object): value is Iterable<unknown> {
  return typeof (value as Partial<Iterable<unknown>>)[Symbol.iterator] === 'function';
}

/**
 * Walk each item of a collection as it is pulled. The generators of lit-html's `map` and `join` run
 * their callback during the commit, after the walk of the outer template has returned, and lit-html
 * consumes them once. Walking at the pull covers the templates the callback builds there; nothing is
 * pulled before the commit does.
 */
function walkIterable(items: Iterable<unknown>, host: unknown, child: boolean): Iterable<unknown> {
  return {
    *[Symbol.iterator]() {
      for (const item of items) yield walk(item, host, child);
    },
  };
}

/** `Array.map` that allocates only from the first element that changes; otherwise returns `items`. */
function mapLazily(items: readonly unknown[], host: unknown, child: boolean): readonly unknown[] {
  let mapped: unknown[] | undefined;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const next = walk(item, host, child);
    if (next !== item) {
      mapped ??= items.slice();
      mapped[i] = next;
    }
  }
  return mapped ?? items;
}

/**
 * `result` with its handlers wrapped, its bindings checked and its nested templates walked; `result`
 * itself when nothing changed. The new values array is allocated at the first changed value.
 */
function walkTemplate(result: TemplateResultLike, host: unknown): TemplateResultLike {
  const { strings, values } = result;
  if (values.length === 0) return result;
  const slots = templateSlots(strings, result['_$litType$']);
  let nextValues: unknown[] | undefined;
  // The attribute being read, when several values make it up: its text so far, and whether a value of
  // it is known only during the commit.
  let before = '';
  let deferred = false;
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    const slot = slots[i];
    let next: unknown;
    if (slot === undefined || slot === CHILD) {
      next = walk(value, host, slot === CHILD);
    } else if (slot === EVENT) {
      next = settleHandler(value, host);
    } else {
      const index = i - slot.first;
      if (index === 0) {
        before = slot.texts[0]!;
        deferred = slot.last > slot.first && isDeferred(slot, values);
      }
      if (deferred || isUnsettled(slot, value)) {
        next = followToSink(value, slot, index);
      } else {
        const after = slot.texts[index + 1]!;
        next = admit(slot, value, before, after);
        if (i < slot.last) before += textOf(next) + after;
      }
    }
    if (next !== value) {
      nextValues ??= values.slice();
      nextValues[i] = next;
    }
  }
  if (nextValues === undefined) return result;
  return { ['_$litType$']: result['_$litType$'], strings, values: nextValues };
}

/** Whether the text of an attribute with several values is complete only during the commit. */
function isDeferred(slot: BoundSink, values: readonly unknown[]): boolean {
  for (let i = slot.first; i <= slot.last; i++) {
    if (values[i] === noChange || isUnsettled(slot, values[i])) return true;
  }
  return false;
}

/** Whether a directive decides `value`. One that `trustedHtml` or `trustedUrl` made is known now. */
function isUnsettled(slot: BoundSink, value: unknown): boolean {
  return isDirectiveResultLike(value) && !isTrusted(slot, value);
}

function settleHandler(value: unknown, host: unknown): unknown {
  if (typeof value === 'function') return getBatchedHandler(value as EventHandlerFn, host);
  return isDirectiveResultLike(value) ? follow(value, EVENT, 0) : value;
}

/** A directive that only returns its argument, so that a plain value too is checked in the commit. */
const plain = /* @__PURE__ */ directive(
  class extends Directive {
    override render(value: unknown): unknown {
      return value;
    }
  }
);

function followToSink(value: unknown, slot: BoundSink, index: number): unknown {
  if (isTrusted(slot, value)) return value;
  return follow(isDirectiveResultLike(value) ? value : (plain(value) as never), slot, index);
}

/**
 * `result` with its directive's class replaced by the derived one that reports to `slot`. `index` is
 * the value's place among those of its attribute.
 */
function follow(result: DirectiveResultLike, slot: Slot, index: number): DirectiveResultLike {
  const base = result['_$litDirective$'];
  if (slot === CHILD && base.rowsWalked === true) return result;
  const follower = followerOf(base);
  // Walked before: an outer template can hold a template that was rendered by itself already.
  if (follower === base) return result;
  return { ['_$litDirective$']: follower, values: [slot, index, ...result.values] };
}

/**
 * One derived class per directive class, since lit-html keeps a directive's state for as long as the
 * class at a position stays the same. A derived class is its own follower.
 */
const followers = new WeakMap<DirectiveClass, DirectiveClass>();

function followerOf(base: DirectiveClass): DirectiveClass {
  let follower = followers.get(base);
  if (follower === undefined) {
    follower = class extends (base as unknown as FollowableClass) {
      #index = 0;
      #part!: Part;
      #slot: Slot;

      override update(part: Part, [slot, index, ...values]: [Slot, number, ...unknown[]]): unknown {
        this.#index = index;
        this.#part = part;
        this.#slot = slot;
        return settle(part, slot, index, super.update(part, values));
      }

      override setValue(value: unknown): void {
        super.setValue(settle(this.#part, this.#slot, this.#index, value));
      }
    } as unknown as DirectiveClass;
    followers.set(base, follower);
    followers.set(follower, follower);
  }
  return follower;
}

/** What a follower uses of its base. Only an async directive has a `setValue`, and only it calls it. */
type FollowableClass = new (...args: unknown[]) => {
  setValue(value: unknown): void;
  update(part: Part, values: unknown[]): unknown;
};

/** The steps of the walk for a value a directive gave during or after the commit. */
function settle(part: Part, slot: Slot, index: number, value: unknown): unknown {
  if (slot === undefined || slot === CHILD) return walk(value, part.options?.host, true);
  if (slot === EVENT) return settleHandler(value, part.options?.host);
  if (isDirectiveResultLike(value)) return followToSink(value, slot, index);
  if (slot.first === slot.last || slot.kind !== 'url') {
    return admit(slot, value, slot.texts[0], slot.texts[index + 1]);
  }
  if (value === nothing) return value;
  // The other values of the attribute, as lit-html holds them. Those after this one can be from the
  // last render; each is checked again when its turn comes.
  const committed = getCommittedValue(part as never) as unknown[];
  let before = slot.texts[0]!;
  for (let i = 0; i < index; i++) before += textOf(committed[i]) + slot.texts[i + 1]!;
  let after = slot.texts[index + 1]!;
  for (let i = index + 1; i < committed.length; i++) {
    after += textOf(committed[i]) + slot.texts[i + 1]!;
  }
  const text = textOf(value === noChange ? committed[index] : value);
  const admitted = admit(slot, text, before, after);
  if (admitted === text) return value === noChange ? value : text;
  // Refused. Text from a value must not follow an inert address: a line break in it would end the
  // comment there. The next render brings the later values back.
  if (admitted !== nothing) committed.fill('', index + 1);
  return admitted;
}

/**
 * Drop-in replacement for lit-html's `render()`: same call signature, and the same DOM output except
 * that a value that would run as script is refused. That is a `javascript:` or `vbscript:` URL in a
 * link, form target or frame, any value of an `on*` attribute, and a value the browser parses as
 * markup (`srcdoc`, `.innerHTML`) without `trustedHtml()`, and the address of a `<script>` without
 * `trustedUrl()`. Development throws SB209; production writes
 * nothing that runs.
 *
 * For an `@event=` position bound to a plain function, the
 * handler is invoked as written, wrapped in `batch()`, so two `signal.set()` calls inside one
 * `@click` handler flush their dependent effects once instead of twice.
 *
 * `batch()` defers only *effect* runs and leaves value visibility alone: a read after a write inside the same
 * handler still observes the just-written value. Handler-internal semantics are unchanged; only the
 * number of times downstream effects re-run afterward differs.
 *
 * Manual `addEventListener` calls never go through this function, so they keep synchronous,
 * un-batched semantics.
 *
 * The commit itself also runs inside `batch()`. lit commits one property part at a time, and each
 * `el.prop = x` on a `defineView` child is a signal write; outside a signals flush (an imperative
 * call, a deferred `schedule`, a `MountHost` flush) each write would flush on its own, so a commit
 * that changed k props would render the child k times and show k-1 torn prop combinations. Batched,
 * the effects those writes trigger run once, after the whole commit, against the consistent values.
 */
export function render(
  value: unknown,
  container: RenderRootNode,
  options?: RenderOptions
): RootPart {
  const wrapped = processValue(value, options?.host);
  return batch(() => litRender(wrapped, container, options));
}
