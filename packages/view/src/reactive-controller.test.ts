import { describe, expect, it, vi } from 'vitest';
import { MountHostFlushLoopError } from './define-view-errors.js';
import { MountHost, type ReactiveController } from './reactive-controller.js';

// A recording controller: appends each lifecycle edge (tagged with `id`) to a shared log so tests can
// assert both ordering and which host each edge ran on.
function recorder(id: string, log: string[]): ReactiveController {
  return {
    hostConnected: () => log.push(`${id}:connected`),
    hostUpdate: () => log.push(`${id}:update`),
    hostUpdated: () => log.push(`${id}:updated`),
    hostDisconnected: () => log.push(`${id}:disconnected`),
  };
}

describe('MountHost', () => {
  it('fans hostConnected then renders once on connect (synchronous default)', () => {
    const log: string[] = [];
    const host = new MountHost(() => log.push('render'));
    host.addController(recorder('a', log));
    host.addController(recorder('b', log));

    host.connect();

    expect(log).toEqual([
      'a:connected',
      'b:connected',
      'a:update',
      'b:update',
      'render',
      'a:updated',
      'b:updated',
    ]);
  });

  it('coalesces multiple requestUpdate calls into a single flush per schedule tick', () => {
    const log: string[] = [];
    // A manual scheduler that batches flushes until drained — models a rAF frame. A holder object
    // avoids `let`-in-closure narrowing to `never`.
    const tick: { flush: (() => void) | null } = { flush: null };
    const host = new MountHost(
      () => log.push('render'),
      (flush) => {
        tick.flush = flush;
      }
    );
    host.connect(); // schedules the first flush
    host.requestUpdate();
    host.requestUpdate();

    expect(log).toEqual([]); // nothing flushed until the tick drains
    tick.flush?.();
    expect(log.filter((l) => l === 'render')).toEqual(['render']);
  });

  it('drains a re-entrant requestUpdate (mid-render) and still flushes later external updates', () => {
    // Models a controller whose projection binding fires `requestUpdate` synchronously during the
    // first render (once), then a reader emitting `requestUpdate` after the flush. The re-entrant
    // request must not leave the scheduler stuck so the later external update is lost.
    const log: string[] = [];
    let renderCount = 0;
    // Holder so the render closure can call back into the host once it exists.
    const ref: { host: MountHost | null } = { host: null };
    const host = new MountHost(() => {
      renderCount += 1;
      log.push(`render:${renderCount}`);
      // Re-enter exactly once, on the first render only (a binding settling during render).
      if (renderCount === 1) ref.host?.requestUpdate();
    });
    ref.host = host;

    host.connect();
    // First flush drained the re-entrant update → two renders, then settled.
    expect(renderCount).toBe(2);

    // A later external update (a reader emitting) must still flush — not be coalesced away.
    host.requestUpdate();
    expect(renderCount).toBe(3);
  });

  it('caps an unbounded re-entrant flush loop with a descriptive error', () => {
    // Two controllers ping-ponging: each unconditionally requests another update from the other's
    // lifecycle hook, off state neither actually needs to react to — a synchronous infinite loop.
    const ref: { host: MountHost | null } = { host: null };
    const pingPong: ReactiveController = {
      hostUpdated: () => ref.host?.requestUpdate(),
    };
    const host = new MountHost(() => {});
    ref.host = host;
    host.addController(pingPong);

    expect(() => host.connect()).toThrow(MountHostFlushLoopError);
  });

  it('names the offending controller(s) in the flush-loop error', () => {
    const ref: { host: MountHost | null } = { host: null };
    class PingPongController implements ReactiveController {
      hostUpdated(): void {
        ref.host?.requestUpdate();
      }
    }
    const host = new MountHost(() => {});
    ref.host = host;
    host.addController(new PingPongController());

    expect(() => host.connect()).toThrow(/100 re-entrant iterations.*PingPongController/s);
  });

  it('an unnamed host gets the unlabelled flush-loop error wording', () => {
    const ref: { host: MountHost | null } = { host: null };
    const pingPong: ReactiveController = {
      hostUpdated: () => ref.host?.requestUpdate(),
    };
    const host = new MountHost(() => {});
    ref.host = host;
    host.addController(pingPong);

    expect(() => host.connect()).toThrow(
      /^\[SB104\] MountHost flush did not settle after 100 re-entrant iterations/
    );
  });

  it('names the host itself in the flush-loop error when given a debug label', () => {
    const ref: { host: MountHost | null } = { host: null };
    const pingPong: ReactiveController = {
      hostUpdated: () => ref.host?.requestUpdate(),
    };
    const host = new MountHost(() => {}, undefined, { name: 'projectBoard' });
    ref.host = host;
    host.addController(pingPong);

    expect(() => host.connect()).toThrow(
      /^\[SB104\] MountHost "projectBoard" flush did not settle after 100 re-entrant iterations/
    );
  });

  it('exposes the debug label via the name accessor, undefined when none was given', () => {
    const unnamed = new MountHost(() => {});
    const named = new MountHost(() => {}, undefined, { name: 'projectBoard' });

    expect(unnamed.name).toBeUndefined();
    expect(named.name).toBe('projectBoard');
  });

  it('tears down controllers in reverse attach order on disconnect', () => {
    const log: string[] = [];
    const host = new MountHost(() => {});
    host.addController(recorder('reader', log));
    host.addController(recorder('grid', log));
    host.connect();
    log.length = 0;

    host.disconnect();

    expect(log).toEqual(['grid:disconnected', 'reader:disconnected']);
  });

  it('isolates hostConnected errors: a throwing controller does not block its siblings or the first render', () => {
    const log: string[] = [];
    const rendered = vi.fn();
    const host = new MountHost(rendered);
    host.addController(recorder('a', log));
    host.addController({
      hostConnected: () => {
        throw new Error('boom');
      },
    });
    host.addController(recorder('c', log));

    expect(() => host.connect()).toThrow('boom');
    expect(log).toEqual([
      'a:connected',
      'c:connected',
      'a:update',
      'c:update',
      'a:updated',
      'c:updated',
    ]);
    expect(rendered).toHaveBeenCalledTimes(1); // the render still ran despite the sibling error
  });

  it('renders once, after every hostConnected, when a hostConnected hook requests an update (#922)', async () => {
    const log: string[] = [];
    const host: MountHost = new MountHost(() => log.push('render'));
    let requested: Promise<boolean> | undefined;
    host.addController({
      hostConnected: () => {
        log.push('a:connected');
        host.requestUpdate();
        requested = host.updateComplete;
      },
    });
    host.addController(recorder('b', log));

    host.connect();

    const expected = ['a:connected', 'b:connected', 'b:update', 'render', 'b:updated'];
    expect(log).toEqual(expected);
    expect(await requested).toBe(true);

    log.length = 0;
    host.disconnect();
    host.connect();
    expect(log).toEqual(['b:disconnected', ...expected]);
  });

  it('settles an update requested from hostConnected false when a later hook disconnects the host (#922)', async () => {
    const render = vi.fn();
    const host: MountHost = new MountHost(render);
    let requested: Promise<boolean> | undefined;
    host.addController({
      hostConnected: () => {
        host.requestUpdate();
        requested = host.updateComplete;
      },
    });
    host.addController({ hostConnected: () => host.disconnect() });
    host.connect();
    expect(await requested).toBe(false);
    expect(render).not.toHaveBeenCalled();
  });

  it('isolates hostDisconnected errors: a throwing controller does not block release of its siblings', () => {
    const log: string[] = [];
    const host = new MountHost(() => {});
    host.addController(recorder('a', log));
    host.addController({
      hostDisconnected: () => {
        throw new Error('boom');
      },
    });
    host.addController(recorder('c', log));
    host.connect();
    log.length = 0;

    expect(() => host.disconnect()).toThrow('boom');
    // Reverse attach order: 'c' releases before the throwing middle controller, 'a' releases after.
    expect(log).toEqual(['c:disconnected', 'a:disconnected']);
  });

  it('releases a controller removed while connected', () => {
    const log: string[] = [];
    const host = new MountHost(() => {});
    const controller = recorder('reader', log);
    host.addController(controller);
    host.connect();
    log.length = 0;

    host.removeController(controller);

    expect(log).toEqual(['reader:disconnected']);
  });

  it('does not fire the release edge removing a controller while not connected', () => {
    const log: string[] = [];
    const host = new MountHost(() => {});
    const controller = recorder('reader', log);
    host.addController(controller);

    host.removeController(controller);

    expect(log).toEqual([]);
  });

  it('gives a controller added after connect its acquire edge immediately', () => {
    const log: string[] = [];
    const host = new MountHost(() => {});
    host.connect();
    host.addController(recorder('late', log));
    expect(log).toContain('late:connected');
  });

  it('resolves updateComplete after the flush', async () => {
    const rendered = vi.fn();
    const host = new MountHost(rendered);
    host.connect();
    await expect(host.updateComplete).resolves.toBe(true);
    expect(rendered).toHaveBeenCalled();
  });

  it('settles updateComplete false (not true) when render throws', async () => {
    // A throwing render must not report success to a caller awaiting `updateComplete` from outside
    // the throwing call stack. Under the default synchronous scheduler, `connect()` (via
    // `requestUpdate()` -> `flush()`) throws synchronously here — the caller catches that first,
    // then checks `updateComplete` separately.
    const host = new MountHost(() => {
      throw new Error('render boom');
    });

    expect(() => host.connect()).toThrow('render boom');

    await expect(host.updateComplete).resolves.toBe(false);
  });

  it('still propagates the original error out of flush() when render throws', () => {
    // Only the resolved *value* of updateComplete reports the failure — the throw itself still
    // surfaces to the caller.
    const host = new MountHost(() => {
      throw new Error('render boom');
    });

    expect(() => host.connect()).toThrow('render boom');
  });

  it('settles updateComplete false when a controller hostUpdated hook throws', async () => {
    const host = new MountHost(() => {});
    host.addController({
      hostUpdated: () => {
        throw new Error('hostUpdated boom');
      },
    });

    expect(() => host.connect()).toThrow('hostUpdated boom');

    await expect(host.updateComplete).resolves.toBe(false);
  });

  it('settles updateComplete false when the re-entrant flush-loop guard trips', async () => {
    // Same ping-pong scenario as the flush-loop-cap test above, but asserting the other
    // observable: not just that `MountHostFlushLoopError` throws, but that a caller awaiting
    // `updateComplete` from outside that throwing call stack learns the flush did not commit.
    const ref: { host: MountHost | null } = { host: null };
    const pingPong: ReactiveController = {
      hostUpdated: () => ref.host?.requestUpdate(),
    };
    const host = new MountHost(() => {});
    ref.host = host;
    host.addController(pingPong);

    expect(() => host.connect()).toThrow(MountHostFlushLoopError);

    await expect(host.updateComplete).resolves.toBe(false);
  });

  it('settles a pending updateComplete with false when disconnected before the deferred flush runs', async () => {
    // Models the async-scheduler race (an injected rAF scheduler, ADR-0006 §1): connect() schedules
    // a flush, requestUpdate() coalesces into it (no-op), then disconnect() tears down before the
    // scheduler invokes the deferred flush callback. `flush()` then early-returns on the false
    // `updateScheduled`; unless disconnect() settles it, the resolver captured by
    // `updateComplete` is never called and the promise hangs.
    const log: string[] = [];
    const tick: { flush: (() => void) | null } = { flush: null };
    const host = new MountHost(
      () => log.push('render'),
      (flush) => {
        tick.flush = flush;
      }
    );

    host.connect(); // schedules the first flush
    host.requestUpdate(); // coalesced — already scheduled
    host.disconnect(); // tears down before the scheduler drains

    tick.flush?.(); // the deferred flush finally runs, post-disconnect

    expect(log).toEqual([]); // disconnected before the flush actually rendered
    await expect(host.updateComplete).resolves.toBe(false);
  });

  it('ignores requestUpdate calls that arrive after disconnect', () => {
    // A straggler callback (in-flight reader emission, queued microtask) can call `requestUpdate()`
    // after teardown — it must not render into a host whose controllers already released.
    let renders = 0;
    const host = new MountHost(() => {
      renders += 1;
    });
    host.connect();
    expect(renders).toBe(1);

    host.disconnect();
    host.requestUpdate();

    expect(renders).toBe(1);
  });

  // `flush()` is the sanctioned, documented, public way for a test to deterministically force
  // a pending MountHost render to run synchronously, rather than relying on the implementation detail
  // that the default scheduler happens to run `flush` synchronously, or awaiting `updateComplete`
  // (which still requires the injected scheduler to eventually invoke its callback).
  it('flush() forces a deferred (rAF/microtask-scheduled) update to run synchronously, without waiting for the scheduler', () => {
    const log: string[] = [];
    const tick: { flush: (() => void) | null } = { flush: null };
    const host = new MountHost(
      () => log.push('render'),
      (flush) => {
        tick.flush = flush; // captured, deliberately never invoked by this test
      }
    );

    host.connect(); // schedules the first flush, deferred by the injected scheduler
    expect(log).toEqual([]); // nothing has rendered yet — the scheduler hasn't run

    host.flush();

    expect(log).toEqual(['render']); // forced synchronously, without the scheduler ever ticking
  });

  it('flush() is a safe no-op when nothing is pending (mirrors the internal early-return)', () => {
    const rendered = vi.fn();
    const host = new MountHost(rendered);
    host.connect(); // synchronous default scheduler — already flushed during connect()
    rendered.mockClear();

    host.flush();

    expect(rendered).not.toHaveBeenCalled();
  });

  it('is idempotent for connect/disconnect', () => {
    const log: string[] = [];
    const host = new MountHost(() => {});
    host.addController(recorder('a', log));
    host.connect();
    host.connect();
    host.disconnect();
    host.disconnect();
    expect(log.filter((l) => l === 'a:connected')).toEqual(['a:connected']);
    expect(log.filter((l) => l === 'a:disconnected')).toEqual(['a:disconnected']);
  });
});

describe('MountHost controller membership mutated from a lifecycle hook', () => {
  // Acquire/release edges only, so connect-edge assertions are not interleaved with the first render's hooks.
  const edges = (id: string, log: string[]): ReactiveController => ({
    hostConnected: () => log.push(`${id}:connected`),
    hostDisconnected: () => log.push(`${id}:disconnected`),
  });
  const tracked = (id: string, log: string[]): ReactiveController => ({
    ...edges(id, log),
    hostUpdate: () => log.push(`${id}:update`),
    hostUpdated: () => log.push(`${id}:updated`),
  });

  it('a controller added during connect acquires exactly once and releases exactly once', () => {
    const log: string[] = [];
    const host = new MountHost(() => {});
    const child = edges('child', log);
    host.addController({ hostConnected: () => host.addController(child) });
    host.connect();
    host.disconnect();
    expect(log).toEqual(['child:connected', 'child:disconnected']);
  });

  it('a self-removing controller does not starve its next sibling', () => {
    const log: string[] = [];
    const host = new MountHost(() => {});
    const a: ReactiveController = {
      hostConnected: () => {
        log.push('a:connected');
        host.removeController(a);
      },
      hostDisconnected: () => log.push('a:disconnected'),
    };
    host.addController(a);
    host.addController(edges('b', log));
    host.connect();
    host.disconnect();
    expect(log).toEqual(['a:connected', 'a:disconnected', 'b:connected', 'b:disconnected']);
  });

  it('a sibling removed before its acquire edge never acquires or releases', () => {
    const log: string[] = [];
    const host = new MountHost(() => {});
    const b = edges('b', log);
    host.addController({ hostConnected: () => host.removeController(b) });
    host.addController(b);
    host.connect();
    host.disconnect();
    expect(log).toEqual([]);
  });

  it('reconnect after a mutating connect stays balanced', () => {
    const log: string[] = [];
    const host = new MountHost(() => {});
    const child = edges('child', log);
    let added = false;
    host.addController({
      hostConnected: () => {
        if (added) return;
        added = true;
        host.addController(child);
      },
    });
    host.connect();
    host.disconnect();
    host.connect();
    host.disconnect();
    expect(log).toEqual([
      'child:connected',
      'child:disconnected',
      'child:connected',
      'child:disconnected',
    ]);
  });

  it('self-removal during hostUpdate/hostUpdated skips no surviving sibling and no duplicates', () => {
    const log: string[] = [];
    const host = new MountHost(() => {});
    const a: ReactiveController = {
      hostUpdate: () => {
        log.push('a:update');
        host.removeController(a);
      },
      hostUpdated: () => log.push('a:updated'),
    };
    host.addController(a);
    host.addController(tracked('b', log));
    host.connect();
    // a removed itself mid-hostUpdate: b must still see both hooks of that very pass, once.
    expect(log).toEqual(['b:connected', 'a:update', 'b:update', 'b:updated']);
  });

  it('a controller detached by an earlier sibling gets no update hook', () => {
    const log: string[] = [];
    const host = new MountHost(() => {});
    const b = tracked('b', log);
    host.addController({
      hostUpdate: () => host.removeController(b),
    });
    host.addController(b);
    host.connect();
    host.requestUpdate();
    expect(log).toEqual(['b:connected', 'b:disconnected']);
  });

  it('a controller added during hostUpdate gets no duplicate hook within that pass', () => {
    const log: string[] = [];
    const host = new MountHost(() => {});
    const late = tracked('late', log);
    let added = false;
    host.addController({
      hostUpdate: () => {
        if (added) return;
        added = true;
        host.addController(late);
      },
    });
    host.connect();
    // Added mid-hostUpdate of the first pass: acquired once, joins that pass at hostUpdated only.
    expect(log).toEqual(['late:connected', 'late:updated']);
  });

  it('error isolation survives a mutating connect: siblings still acquire, error rethrown', () => {
    const log: string[] = [];
    const host = new MountHost(() => {});
    host.addController({
      hostConnected: () => {
        host.addController(edges('child', log));
        throw new Error('boom');
      },
    });
    host.addController(edges('b', log));
    expect(() => host.connect()).toThrow('boom');
    expect(log).toEqual(['child:connected', 'b:connected']);
    host.disconnect();
    expect(log.slice(2)).toEqual(['child:disconnected', 'b:disconnected']);
  });
});

describe('MountHost disconnect() re-entered or called mid-flush', () => {
  it('keeps every controller acquired when a release hook reconnects the host (#794)', () => {
    const edges: Record<string, number> = { a: 0, b: 0 };
    const host = new MountHost(() => {});
    let reattach = true;
    host.addController({
      hostConnected: () => void (edges.a! += 1),
      hostDisconnected: () => void (edges.a! -= 1),
    });
    host.addController({
      hostConnected: () => void (edges.b! += 1),
      hostDisconnected: () => {
        edges.b! -= 1;
        if (!reattach) return;
        reattach = false;
        host.connect();
      },
    });
    host.connect();
    host.disconnect();
    expect(edges).toEqual({ a: 1, b: 1 });
    host.disconnect();
    expect(edges).toEqual({ a: 0, b: 0 });
  });

  it('releases a controller detached during a release that is then superseded (#794)', () => {
    const log: string[] = [];
    const host = new MountHost(() => {});
    const detached: ReactiveController = { hostDisconnected: () => log.push('released') };
    let reattach = true;
    host.addController(detached);
    host.addController({
      hostDisconnected: () => {
        if (!reattach) return;
        reattach = false;
        host.removeController(detached);
        host.connect();
      },
    });
    host.connect();
    host.disconnect();
    expect(log).toEqual(['released']);
  });

  /** Two controllers that log their hooks; `tearDownIn` names the step that disconnects the host. */
  async function flushTornDownIn(tearDownIn: string): Promise<[string[], boolean]> {
    const log: string[] = [];
    let armed = false;
    const step = (name: string): void => {
      log.push(name);
      if (armed && name === tearDownIn) host.disconnect();
    };
    const host: MountHost = new MountHost(() => step('render'));
    for (const id of ['a', 'b']) {
      host.addController({
        hostUpdate: () => step(`${id}:update`),
        hostUpdated: () => step(`${id}:updated`),
        hostDisconnected: () => log.push(`${id}:disconnected`),
      });
    }
    host.connect();
    log.length = 0;
    armed = true;
    host.requestUpdate();
    return [log, await host.updateComplete];
  }

  it.each([
    ['a:update', ['a:update', 'b:disconnected', 'a:disconnected']],
    ['render', ['a:update', 'b:update', 'render', 'b:disconnected', 'a:disconnected']],
    [
      'a:updated',
      ['a:update', 'b:update', 'render', 'a:updated', 'b:disconnected', 'a:disconnected'],
    ],
  ])('runs no hook or render after a disconnect() in %s (#748)', async (tearDownIn, expected) => {
    expect(await flushTornDownIn(tearDownIn)).toEqual([expected, false]);
  });
});
