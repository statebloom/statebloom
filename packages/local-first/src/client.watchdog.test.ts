// Liveness-watchdog + post-boot worker-error seams on the store handle. Fully headless: a
// fake `WorkerLike` and an injected watchdog timer mean no PGlite, no DOM, and no real timers; the
// detector logic is exercised deterministically by driving the captured `tick` by hand.
import { describe, expect, it, vi } from 'vitest';
import { asWorkspaceId } from '@statebloom/core';
import { createStore, type WatchdogOptions, type WorkerLike } from './client.js';
import type { StoreEvent, StoreRequest } from './protocol.js';

// A store serves exactly one workspace; these tests boot a single fixture workspace.
const BOOT_WS = asWorkspaceId('22222222-2222-4222-8222-222222222222');

const READY: StoreEvent = { kind: 'ready', timing: { phases: {}, totalMs: 0 }, warm: false };

/**
 * A fake worker that boots immediately and, optionally, answers `ping` with `pong`. `onPing` lets a
 * test decide per-ping whether to pong (return true) or stay silent (false), so a genuinely hung
 * worker (never pongs) and a jittery-but-alive one (one dropped pong) are both expressible.
 */
type FakeWorker = WorkerLike & { emit: (e: StoreEvent) => void };

function makeWorker(opts: { onPing?: (n: number) => boolean } = {}): FakeWorker {
  let onmessage: ((e: { data: StoreEvent }) => void) | null = null;
  let pingCount = 0;
  const emit = (event: StoreEvent): void => onmessage?.({ data: event });
  return {
    emit, // exposed so a test can synthesize post-boot events
    postMessage(req: StoreRequest) {
      if (req.kind === 'boot') emit(READY);
      if (req.kind === 'ping') {
        pingCount += 1;
        const shouldPong = opts.onPing ? opts.onPing(pingCount) : true;
        if (shouldPong) emit({ kind: 'pong' });
      }
      if (req.kind === 'dispose') emit({ kind: 'closed' });
    },
    set onmessage(fn) {
      onmessage = fn;
    },
    get onmessage() {
      return onmessage;
    },
    terminate() {},
  };
}

// Capture the watchdog tick so the test drives it manually (no real timers).
function withCapturedTimer(): { opts: WatchdogOptions; tick: () => void } {
  let captured: (() => void) | null = null;
  return {
    opts: {
      intervalMs: 1000,
      missThreshold: 3,
      startTimer: (t) => {
        captured = t;
        return () => {
          captured = null;
        };
      },
    },
    tick: () => captured?.(),
  };
}

describe('store handle liveness watchdog', () => {
  it('does not fire onWatchdogMiss while the worker keeps ponging (no false positive under load)', async () => {
    const { opts, tick } = withCapturedTimer();
    const worker = makeWorker({ onPing: () => true });
    const store = await createStore({
      userId: 'user-1',
      workspaceId: BOOT_WS,
      dataDir: 'memory://',
      worker,
      watchdog: opts,
    });
    const missed = vi.fn();
    store.onWatchdogMiss(missed);

    for (let i = 0; i < 20; i++) tick();

    expect(missed).not.toHaveBeenCalled();
    await store.destroy();
  });

  it('fires onWatchdogMiss after missThreshold consecutive missed pongs (hung/killed worker)', async () => {
    const { opts, tick } = withCapturedTimer();
    const worker = makeWorker({ onPing: () => false }); // worker never pongs
    const store = await createStore({
      userId: 'user-1',
      workspaceId: BOOT_WS,
      dataDir: 'memory://',
      worker,
      watchdog: opts,
    });
    const missed = vi.fn();
    store.onWatchdogMiss(missed);

    // tick1: sends ping (no prior outstanding). tick2..: each counts a miss. With threshold 3 it
    // fires on the tick that reaches 3 consecutive misses.
    tick(); // ping #1 outstanding
    tick(); // miss 1
    tick(); // miss 2
    expect(missed).not.toHaveBeenCalled();
    tick(); // miss 3: fire
    expect(missed).toHaveBeenCalledTimes(1);

    await store.destroy();
  });

  it('a single dropped pong does not trip the watchdog (jitter tolerance)', async () => {
    const { opts, tick } = withCapturedTimer();
    // Pong every ping except the 3rd: a lone blip surrounded by healthy pongs.
    const worker = makeWorker({ onPing: (n) => n !== 3 });
    const store = await createStore({
      userId: 'user-1',
      workspaceId: BOOT_WS,
      dataDir: 'memory://',
      worker,
      watchdog: opts,
    });
    const missed = vi.fn();
    store.onWatchdogMiss(missed);

    for (let i = 0; i < 20; i++) tick();

    expect(missed).not.toHaveBeenCalled();
    await store.destroy();
  });

  it('stops pinging after destroy (no further ticks act)', async () => {
    const { opts, tick } = withCapturedTimer();
    const worker = makeWorker({ onPing: () => false });
    const store = await createStore({
      userId: 'user-1',
      workspaceId: BOOT_WS,
      dataDir: 'memory://',
      worker,
      watchdog: opts,
    });
    const missed = vi.fn();
    store.onWatchdogMiss(missed);
    await store.destroy();

    for (let i = 0; i < 10; i++) tick(); // timer captured=null after stop, so a no-op

    expect(missed).not.toHaveBeenCalled();
  });
});

describe('store handle post-boot worker-error seam', () => {
  it('routes a post-boot { kind: "error" } to onWorkerError listeners', async () => {
    const worker = makeWorker();
    const store = await createStore({
      userId: 'user-1',
      workspaceId: BOOT_WS,
      dataDir: 'memory://',
      worker,
    });
    const seen: string[] = [];
    store.onWorkerError((m) => seen.push(m));

    worker.emit({ kind: 'error', message: 'sync apply failed' });

    expect(seen).toEqual(['sync apply failed']);
    await store.destroy();
  });

  it('an unsubscribed worker-error listener receives no events', async () => {
    const worker = makeWorker();
    const store = await createStore({
      userId: 'user-1',
      workspaceId: BOOT_WS,
      dataDir: 'memory://',
      worker,
    });
    const seen: string[] = [];
    const off = store.onWorkerError((m) => seen.push(m));
    off();

    worker.emit({ kind: 'error', message: 'boom' });

    expect(seen).toEqual([]);
    await store.destroy();
  });
});
