// The `ReactiveController` lifecycle bookkeeping every StateBloom host delegates to: `MountHost`,
// `CompoundHostElement` and `defineView`'s element share this controller list, connected flag and
// connect/disconnect fan-out (with its error isolation) instead of each keeping its own copy.
// Internal: not exported from the package barrel; the hosts expose their own public
// `addController`/`removeController`/connect members.

// The structural slice of `ReactiveController` this registry drives, declared locally rather than
// imported so `reactive-controller.ts` (which uses this registry) and this file never form an import
// cycle. `ReactiveController` is assignable to it.
import { unowned, untrack } from './signals.js';

type ControllerHook = 'hostConnected' | 'hostDisconnected' | 'hostUpdate' | 'hostUpdated';
type ReactiveController = { readonly [K in ControllerHook]?: () => void };

/** A host's controller list and connected flag: fans `hostConnected`/`hostDisconnected` (and the
 * update hooks) out to every attached controller, acquiring and releasing each exactly once. */
export class ControllerRegistry {
  readonly #controllers: ReactiveController[] = [];
  /**
   * Controllers whose `hostConnected` has fired and whose `hostDisconnected` has not: the single
   * acquire/release invariant. Every edge goes through it, so a controller attached or detached
   * from inside another controller's hook is acquired exactly once and released exactly once, and
   * never released without having been acquired.
   */
  #acquired: Set<ReactiveController> | undefined;
  #connected = false;
  /** Bumped by every connect/disconnect so an in-flight fan-out can tell its edge was superseded. */
  #epoch = 0;

  /** Whether the connect edge has fired and the disconnect edge has not. */
  get connected(): boolean {
    return this.#connected;
  }

  /** Attach `controller`; one added while connected still gets its acquire edge now. */
  add(controller: ReactiveController): void {
    this.#controllers.push(controller);
    if (this.#connected) this.#acquire(controller);
  }

  /**
   * Detach `controller`; one removed while connected releases now, or its subscriptions/listeners
   * leak for the rest of the host's lifetime with nothing left tracking them. One removed before it
   * was acquired (mid connect fan-out) has nothing to release.
   */
  remove(controller: ReactiveController): void {
    const index = this.#controllers.indexOf(controller);
    if (index < 0) return;
    this.#controllers.splice(index, 1);
    if (this.#connected && !this.#controllers.includes(controller)) this.#release(controller);
  }

  /** The attached controllers right now, for {@link addedSince} and {@link removeAddedSince}. */
  snapshot(): readonly ReactiveController[] {
    return [...this.#controllers];
  }

  /**
   * The controllers attached now that `snapshot` does not hold, in attach order. One that was
   * attached and removed again since the snapshot is not listed; one the snapshot already held
   * (same instance) is not listed even if it was attached a second time.
   */
  addedSince(snapshot: readonly ReactiveController[]): ReactiveController[] {
    const known = new Set(snapshot);
    return this.#controllers.filter((controller) => !known.has(controller));
  }

  /**
   * Detach each of `controllers` (every occurrence), firing no edge, so the caller must have
   * released them already or know they were never acquired: a connected host would keep them marked
   * acquired. Controllers that are not attached any more are skipped, never put back.
   */
  detach(controllers: readonly ReactiveController[]): void {
    if (controllers.length === 0) return;
    const doomed = new Set(controllers);
    for (let i = this.#controllers.length - 1; i >= 0; i--) {
      if (doomed.has(this.#controllers[i] as ReactiveController)) this.#controllers.splice(i, 1);
    }
  }

  /**
   * Detach every controller attached after `snapshot` was taken, firing no edge. For a host that is
   * not connected, whose newly attached controllers were never acquired (a `state()` that threw
   * after `addController`). Controllers present in the snapshot, e.g. attached from outside before
   * connect, stay. One attached after the snapshot that was also in it (same instance) is kept.
   */
  removeAddedSince(snapshot: readonly ReactiveController[]): void {
    this.detach(this.addedSince(snapshot));
  }

  /** Mark connected and fan `hostConnected` in attach order (isolated, see {@link #fanOut}). */
  connect(): void {
    this.#connected = true;
    this.#epoch++;
    this.#fanOut('hostConnected');
  }

  /** Mark disconnected and fan `hostDisconnected` in reverse attach order (isolated). */
  disconnect(): void {
    this.#connected = false;
    this.#epoch++;
    this.#fanOut('hostDisconnected');
  }

  /** Fan `hook` to every attached controller in attach order (isolated). */
  run(hook: 'hostUpdate' | 'hostUpdated'): void {
    this.#fanOut(hook);
  }

  /**
   * Fan `hook` like {@link run} but without error isolation, for hosts whose update loop stays
   * unisolated by design. Iterates a snapshot, skipping controllers detached meanwhile, and stops
   * once a hook has disconnected the host.
   */
  runUnisolated(hook: 'hostUpdate' | 'hostUpdated'): void {
    for (const controller of this.#controllers.slice()) {
      if (!this.#connected) return;
      if (this.#controllers.includes(controller)) controller[hook]?.();
    }
  }

  /** Controller class names for flush-loop error messages (`'none'` when empty). */
  names(): string {
    return this.#controllers.map((c) => c.constructor.name).join(', ') || 'none';
  }

  /** Mark `controller` acquired (before its hook, so a throwing/self-removing hook still releases).
   * What `hostConnected` acquires lives until `hostDisconnected`, so an effect it creates is not
   * owned by whatever effect is running (e.g. a parent's render connecting this host). Both edges
   * run untracked, so a hook's reads and writes are never attributed to that running effect. */
  #acquire(controller: ReactiveController): void {
    if (this.#acquired?.has(controller)) return;
    (this.#acquired ??= new Set()).add(controller);
    untrack(() => unowned(() => controller.hostConnected?.()));
  }

  #release(controller: ReactiveController): void {
    if (!this.#acquired?.delete(controller)) return;
    untrack(() => controller.hostDisconnected?.());
  }

  /**
   * Run `hook` on a snapshot of the attached controllers, isolating errors: one controller throwing
   * must not abort the release/acquire/update of its siblings (a half-connected or half-released host
   * is worse than a reported error). Errors are collected and rethrown once every controller has had
   * its turn. By then a controller may have been detached, and is skipped, or a hook may have
   * superseded the edge: a connect then acquires nothing more, and a release keeps what is still
   * attached acquired, since the host is connected again.
   *
   * Runs twice per render of every view, most of which have no controller: that allocates nothing.
   */
  #fanOut(hook: ControllerHook): void {
    if (this.#controllers.length === 0) return;
    const epoch = this.#epoch;
    const order = [...this.#controllers];
    if (hook === 'hostDisconnected') order.reverse();
    let errors: unknown[] | undefined;
    for (const controller of order) {
      try {
        if (hook === 'hostDisconnected') {
          // A detached controller is in no later fan-out, so it is released even then.
          if (this.#epoch === epoch || !this.#controllers.includes(controller)) {
            this.#release(controller);
          }
        } else if (this.#controllers.includes(controller)) {
          if (hook !== 'hostConnected') controller[hook]?.();
          else if (this.#epoch === epoch) this.#acquire(controller);
        }
      } catch (err) {
        (errors ??= []).push(err);
      }
    }
    if (errors) {
      throw errors.length === 1
        ? errors[0]
        : new AggregateError(errors, `${errors.length} controller(s) threw during ${hook}`);
    }
  }
}
