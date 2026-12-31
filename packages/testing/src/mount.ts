// Fixture mount/cleanup. Every fixture created via `mount`/`mountElement` is tracked in a
// module-level set so `cleanup()` can remove exactly the fixtures created since the last cleanup —
// mirroring Testing Library's auto-cleanup, but for arbitrary custom elements rather than a
// framework-rendered tree.
//
// A `defineView` element contains an error of its template or its `state()`: it shows its fallback, and the
// append and the write that caused it return. A test would pass on it, so the fixtures collect those errors and
// the functions here throw them.
import { watchRenderErrors } from './render-errors.js';

/**
 * What {@link mount} and {@link mountElement} return: the mounted element and a way to remove it.
 */
export interface MountHandle<E extends HTMLElement = HTMLElement> {
  /** The mounted element, typed from the tag (through `HTMLElementTagNameMap`) or the class. */
  readonly el: E;
  /** Remove this fixture from the DOM (idempotent) and drop it from the cleanup set. Throws the render
   * errors its elements contained since it was mounted. */
  unmount(): void;
}

/** Options of {@link mount}. */
export interface MountOptions {
  /** Where to append (default: a fresh container under document.body). */
  readonly parent?: ParentNode;
}

interface Fixture {
  /** The container `mount()` created for this fixture, if any. `mountElement`/an explicit `parent`
   *  never get one — there is nothing of ours to clean up beyond `el` itself. */
  readonly container: HTMLElement | null;
  readonly el: HTMLElement;
  /** What the elements of this fixture contained and no call has thrown yet. */
  readonly errors: unknown[];
}

const fixtures = new Set<Fixture>();
let stopWatching: (() => void) | undefined;

/** The fixture `element` is in, also through shadow roots. */
function fixtureOf(element: Element): Fixture | undefined {
  for (let node: Node | null = element; node !== null;) {
    for (const fixture of fixtures) if (fixture.el === node) return fixture;
    node = node.parentNode ?? (node as Partial<ShadowRoot>).host ?? null;
  }
  return undefined;
}

function removeFixture(fixture: Fixture): void {
  try {
    fixture.el.remove();
    fixture.container?.remove();
  } finally {
    fixtures.delete(fixture);
    if (fixtures.size === 0) {
      stopWatching?.();
      stopWatching = undefined;
    }
  }
}

/** Throw `errors` and forget them: a single one as it is, several in an `AggregateError`. */
function throwContained(errors: unknown[]): void {
  const contained = errors.splice(0);
  if (contained.length > 1) {
    throw new AggregateError(contained, `${contained.length} renders threw in mounted elements`);
  }
  if (contained.length === 1) throw contained[0];
}

/**
 * Create an element, append it (connecting it), and track it for `cleanup()`. Pass a tag, or a
 * registered custom-element class (`new Class()` creates the element). `el` is typed from
 * `HTMLElementTagNameMap` for a tag listed there (`mount('input').el` is an `HTMLInputElement`),
 * and as the class's instance type for a class; any other tag gives an `HTMLElement`.
 *
 * Throws what `template()` or `state()` of a `defineView` element threw while it was mounted. An error of
 * a later update is thrown by `unmount()` or `cleanup()`. To test a `fallback`, append the element yourself.
 */
export function mount<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  opts?: MountOptions
): MountHandle<HTMLElementTagNameMap[K]>;
export function mount(tag: string, opts?: MountOptions): MountHandle;
export function mount<E extends HTMLElement>(
  ctor: new () => E,
  opts?: MountOptions
): MountHandle<E>;
export function mount(
  tagOrCtor: string | (new () => HTMLElement),
  opts: MountOptions = {}
): MountHandle {
  const el = typeof tagOrCtor === 'string' ? document.createElement(tagOrCtor) : new tagOrCtor();
  return mountElement(el, opts);
}

/** Same, for an element you already constructed (e.g. via `document.createElement` + props). */
export function mountElement<E extends HTMLElement>(
  el: E,
  opts: MountOptions = {}
): MountHandle<E> {
  // No explicit parent: give this fixture its own container so it never shares a DOM parent with
  // another fixture — the isolation `cleanup()` is meant to guarantee.
  const container = opts.parent ? null : document.createElement('div');
  if (container !== null) document.body.append(container);
  // Tracked first: when a render throws, the caller gets no handle and `cleanup()` removes the element.
  const fixture: Fixture = { container, el, errors: [] };
  fixtures.add(fixture);
  stopWatching ??= watchRenderErrors((error, element) => {
    fixtureOf(element)?.errors.push(error);
  });
  (opts.parent ?? container!).append(el);
  throwContained(fixture.errors);
  return {
    el,
    unmount(): void {
      if (!fixtures.has(fixture)) return; // idempotent
      removeFixture(fixture);
      throwContained(fixture.errors);
    },
  };
}

/**
 * Remove every fixture mounted since the last cleanup (disconnecting each). Safe to call twice.
 *
 * Throws the render errors that elements of the fixtures contained and that no other call has thrown, once
 * every fixture is removed, so a test that runs it in `afterEach` fails on them.
 */
export function cleanup(): void {
  const contained: unknown[] = [];
  for (const fixture of fixtures) {
    try {
      removeFixture(fixture);
    } catch {
      // Failure-safe: one fixture's removal throwing must not strand the rest — keep tearing
      // down every other tracked fixture regardless.
    }
    contained.push(...fixture.errors);
  }
  throwContained(contained);
}

/**
 * Register `cleanup()` as an afterEach hook (opt-in; mirrors Testing Library's auto-cleanup).
 *
 * Reaches for a global `afterEach` (Vitest's `globals: true`, Jest's default globals, …) at call
 * time rather than importing a test framework — this is what keeps the package dependency-free and
 * usable under any runner that exposes one. If none is found, throws with the manual alternative
 * instead of silently doing nothing.
 */
export function registerAutoCleanup(): void {
  const globalAfterEach = (globalThis as { afterEach?: (fn: () => void) => void }).afterEach;
  if (typeof globalAfterEach !== 'function') {
    throw new Error(
      "@statebloom/testing: registerAutoCleanup() needs a global afterEach(fn) — e.g. Vitest's " +
        "`test.globals: true`, or Jest's default globals. If your runner doesn't expose one, call " +
        '`afterEach(cleanup)` (or the equivalent teardown hook) directly instead.'
    );
  }
  globalAfterEach(cleanup);
}
