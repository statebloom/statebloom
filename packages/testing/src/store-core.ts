// Checks a store core of the application's own against the rules `@statebloom/local-first` states for
// `StoreCore.handle`. Like the keyboard helpers it names what it needs by shape, so this package does
// not depend on that one.

/** An event of the core, as far as every kind has it. */
export interface StoreCoreEvent {
  readonly kind: string;
  readonly requestId?: string; // parse-once-exempt: worker-protocol request id, compared for equality only
}

/** A request to the core, as far as every kind has it. */
export interface StoreCoreRequest {
  readonly kind: string;
  readonly requestId?: string; // parse-once-exempt: worker-protocol request id, compared for equality only
}

/** The part of `StoreCore` the check uses. */
export interface StoreCoreLike {
  handle(req: StoreCoreRequest): Promise<void>;
}

/** What the check asks the core with: values that fit the application's own schema. */
export interface StoreCoreSamples {
  /** Default `dataDir`: `memory://`. The check boots two cores, one after the other. */
  readonly boot: {
    readonly dataDir?: string;
    readonly userId: string; // parse-once-exempt: postMessage wire boundary
    readonly workspaceId: string; // parse-once-exempt: postMessage wire boundary
  };
  /** A write, as `StoreHandle.emit` takes it, that changes the window of `projection`. */
  readonly emit: {
    readonly auditLabel: string;
    readonly change: Readonly<Record<string, unknown>>;
    readonly entityId: string; // parse-once-exempt: postMessage wire boundary
    readonly entityTable: string;
    readonly expectedRevision: number;
    readonly id: string;
    readonly ts: number;
  };
  /**
   * For a core with an offline limit: moves the clock it reads past the limit, for example with
   * `vi.useFakeTimers({ now: Date.now() + limit + 1, toFake: ['Date'] })`. The check then asks a locked
   * store, and one unlocked again. Leave the clock there; put it back after the check.
   */
  readonly passOfflineLimit?: () => void;
  readonly projection: { readonly name: string; readonly params?: unknown };
  /**
   * A batch, as `applyChanges` takes it, that adds rows of the workspace in `boot` to the window of
   * `projection`. They are not the row `emit` writes to.
   */
  readonly sync: { readonly changes: ReadonlyArray<unknown>; readonly table: string };
  /** How long to wait for an event the core sends by itself. Default 5000 ms. */
  readonly timeoutMs?: number;
}

type Fields = Readonly<Record<string, unknown>>;
/** Every kind of event has fields of its own, which only the check of that kind reads. */
const fieldsOf = (event: StoreCoreEvent): Fields => event as unknown as Fields;

interface Reply {
  /** What the core sent before `handle` settled, with the id of the request. */
  readonly answers: ReadonlyArray<StoreCoreEvent>;
  readonly rejected: boolean;
}

function drive(
  createCore: (emit: (event: StoreCoreEvent) => void) => StoreCoreLike,
  samples: StoreCoreSamples,
  broken: string[]
) {
  const events: StoreCoreEvent[] = [];
  const core = createCore((event) => events.push(event));
  let asked = 0;

  async function ask(req: StoreCoreRequest & Fields): Promise<Reply> {
    const requestId = `check-${asked++}`;
    const sentBefore = events.length;
    let rejected = false;
    try {
      await core.handle({ ...req, requestId });
    } catch {
      rejected = true;
    }
    const answers = events.slice(sentBefore).filter((it) => it.requestId === requestId);
    return { answers, rejected };
  }

  /** Asks `req` and notes a rule broken when no answer of `kind` came with it. */
  async function expectAnswer(req: StoreCoreRequest & Fields, kind: string): Promise<Fields> {
    const { answers, rejected } = await ask(req);
    const answer = answers.find((it) => it.kind === kind);
    if (rejected) broken.push(`\`${req.kind}\` was rejected`);
    else if (answer === undefined) {
      broken.push(
        `\`${req.kind}\` is answered with a \`${kind}\` event that carries its requestId, before handle resolves`
      );
    }
    return answer === undefined ? {} : fieldsOf(answer);
  }

  /** Waits for an event the core sends by itself, from the event at `since` on; whether it came. */
  async function expectEvent(
    since: number,
    matches: (event: Fields) => boolean,
    rule: string
  ): Promise<boolean> {
    const deadline = Date.now() + (samples.timeoutMs ?? 5000);
    while (!events.slice(since).some((it) => matches(fieldsOf(it)))) {
      if (Date.now() > deadline) {
        broken.push(rule);
        return false;
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    return true;
  }

  /** Opens a subscription and gives its first window as text. */
  async function subscribe(
    subscriptionId: string // parse-once-exempt: postMessage wire boundary
  ): Promise<string> {
    const { name, params = {} } = samples.projection;
    const req = { kind: 'subscribe', params, projection: name, subscriptionId };
    const { delta } = await expectAnswer(req, 'delta');
    const { result, type } = (delta ?? {}) as { result?: { rows?: unknown }; type?: string };
    if (delta !== undefined && type !== 'reset') {
      broken.push('the first `delta` of a subscription is a `reset`, which holds the whole window');
    }
    return JSON.stringify(result?.rows);
  }

  return {
    ask,
    boot: () =>
      expectAnswer({ dataDir: 'memory://', ...samples.boot, kind: 'boot' }, 'ready').then(
        ({ kind }) => kind !== undefined
      ),
    events,
    expectAnswer,
    expectEvent,
    subscribe,
  };
}

const deltaOf =
  (
    subscriptionId: string // parse-once-exempt: postMessage wire boundary
  ) =>
  (event: Fields): boolean =>
    event['kind'] === 'delta' &&
    event['subscriptionId'] === subscriptionId &&
    event['delta'] !== undefined;

/** Whether an event names the write `id` as one its window contains. */
const namesWrite =
  (
    subscriptionId: string, // parse-once-exempt: postMessage wire boundary
    id: string
  ) =>
  (event: Fields): boolean => {
    const { kind, writes } = event;
    return (
      kind === 'delta' &&
      event['subscriptionId'] === subscriptionId &&
      Array.isArray(writes) &&
      writes.includes(id)
    );
  };

/** The rules of a core that is past its offline limit. */
async function checkLock(
  { ask, events, expectAnswer, subscribe }: ReturnType<typeof drive>,
  { emit, passOfflineLimit, projection, sync }: StoreCoreSamples,
  broken: string[]
): Promise<void> {
  const before = await subscribe('before');
  const since = events.length;
  const tells = (locked: boolean): boolean =>
    events.slice(since).some((it) => it.kind === 'access' && fieldsOf(it)['locked'] === locked);
  passOfflineLimit?.();

  const intentId = '00000000-0000-4000-8000-0000000000ff';
  const { name, params = {} } = projection;
  for (const req of [
    { kind: 'subscribe', params, projection: name, subscriptionId: 'locked' },
    { kind: 'subscribeSyncState', subscriptionId: 'locked' },
    { kind: 'inspect' },
    { kind: 'emit', spec: { ...emit, id: intentId } },
    { ...sync, kind: 'sync' },
    ...['resolveConflict', 'acknowledgeReject', 'retryUnanswered', 'discardUnanswered'].map(
      (kind) => ({ intentId, kind })
    ),
  ]) {
    const { answers, rejected } = await ask(req);
    if (!rejected || answers.length > 0) {
      broken.push(`past the offline limit \`${req.kind}\` rejects and gets no answer`);
    }
  }
  if (!tells(true)) broken.push('an `access` event tells that the store is locked');
  if (events.slice(since).some((it) => ['delta', 'inspection', 'syncState'].includes(it.kind))) {
    broken.push('a locked store sends no `delta`, `syncState` or `inspection`');
  }

  await expectAnswer({ at: Date.now(), kind: 'confirmAccess' }, 'answered');
  if (!tells(false)) broken.push('an `access` event tells that `confirmAccess` unlocked the store');
  if ((await subscribe('unlocked')) !== before) {
    broken.push('a store that is unlocked has the rows and the writes it had');
  }
}

/**
 * Runs the store core `createCore` returns through the requests of a page and throws an error that
 * lists every rule of `StoreCore.handle` it breaks. Run it in a test of the application, in an
 * environment the core's engine works in:
 *
 * ```ts
 * it('keeps the rules of a store core', () =>
 *   expectStoreCore(createMyStoreCore, { boot, emit, projection, sync }));
 * ```
 *
 * It asks for one request at a time and, as `createMultiTabRuntime` does, for a write while a `sync` is
 * under way. It does not send a `flush`, whose answer waits for the server, and it cannot see
 * that a revocation or a wipe left nothing on disk, nor whether a large batch holds up a write.
 */
export async function expectStoreCore(
  createCore: (emit: (event: StoreCoreEvent) => void) => StoreCoreLike,
  samples: StoreCoreSamples
): Promise<void> {
  const broken: string[] = [];
  const { emit, sync } = samples;
  const { userId, workspaceId } = samples.boot;

  const first = drive(createCore, samples, broken);
  if (await first.boot()) {
    const { ask, events, expectAnswer, expectEvent, subscribe } = first;
    const before = await subscribe('live');
    await subscribe('closed');
    await expectAnswer({ kind: 'unsubscribe', subscriptionId: 'closed' }, 'answered');
    await expectAnswer({ kind: 'subscribeSyncState', subscriptionId: 'state' }, 'syncState');

    let since = events.length;
    const emitted = await expectAnswer({ kind: 'emit', spec: emit }, 'emitted');
    if (emitted['kind'] !== undefined && emitted['intentId'] !== emit.id) {
      broken.push('an `emitted` names the write by its `intentId`');
    }
    if (await expectEvent(since, deltaOf('live'), 'an open subscription is told of a write')) {
      await expectEvent(
        since,
        namesWrite('live', emit.id),
        'a `delta` names in `writes` the write its window contains, which `createOptimisticStore` waits for'
      );
    }
    await expectEvent(
      since,
      (it) => it['kind'] === 'syncState' && it['subscriptionId'] === 'state',
      'an open sync-state subscription is told of a change'
    );
    await expectAnswer({ kind: 'unsubscribeSyncState', subscriptionId: 'state' }, 'answered');

    const written = await subscribe('written');
    since = events.length;
    await expectAnswer({ ...sync, kind: 'sync' }, 'synced');
    if ((await subscribe('synced')) === written) {
      broken.push('a query made after a `synced` reads the rows of the batch');
    }
    await expectEvent(since, deltaOf('live'), 'an open subscription is told of a synced batch');

    if (broken.length === 0) {
      // The same batch and the same write again, which change nothing, at once.
      const [batch, write] = await Promise.all([
        ask({ ...sync, kind: 'sync' }),
        ask({ kind: 'emit', spec: emit }),
      ]);
      const isAnswered =
        batch.answers.some((it) => it.kind === 'synced') &&
        write.answers.some((it) => it.kind === 'emitted');
      if (!isAnswered) {
        broken.push(
          'a write asked for while a `sync` is handled, and the `sync`, are each answered'
        );
      }
    }
    if (events.slice(since).some((it) => deltaOf('closed')(fieldsOf(it)))) {
      broken.push('a subscription is told nothing after its `unsubscribe`');
    }

    const { answers, rejected } = await ask({
      kind: 'setWindow',
      end: 1,
      start: 0,
      subscriptionId: 'live',
    });
    if (rejected || answers.length === 0) {
      broken.push('`setWindow` is answered with the `delta` it causes, or with `answered`');
    }
    for (const kind of [
      'resolveConflict',
      'acknowledgeReject',
      'retryUnanswered',
      'discardUnanswered',
    ]) {
      await expectAnswer({ kind, intentId: '00000000-0000-4000-8000-000000000000' }, 'answered');
    }
    await expectAnswer(
      { apiBaseUrl: 'https://api.invalid', kind: 'setAuth', token: null, userId, workspaceId },
      'answered'
    );

    const refused = await ask({
      kind: 'subscribe',
      params: {},
      projection: 'no projection has this name',
      subscriptionId: 'unknown',
    });
    if (!refused.rejected || refused.answers.length > 0) {
      broken.push('a request the core cannot handle rejects and gets no answer');
    }
    await expectAnswer({ kind: 'inspect' }, 'inspection'); // and the next one is served

    await expectAnswer({ at: Date.now(), kind: 'confirmAccess' }, 'answered');
    if (samples.passOfflineLimit !== undefined) await checkLock(first, samples, broken);

    await expectAnswer({ kind: 'evict', reason: 'revoked', scope: { workspaceId } }, 'answered');
    if ((await subscribe('revoked')) !== before) {
      broken.push('a revoked workspace leaves none of its rows and writes in a window');
    }
    await expectAnswer({ kind: 'dispose' }, 'closed');
    since = events.length;
    await new Promise((resolve) => setTimeout(resolve, 20));
    if (events.length > since) broken.push('nothing is sent after `closed`');
  }

  const second = drive(createCore, samples, broken);
  if (await second.boot()) {
    await second.expectAnswer({ kind: 'evict', scope: { workspaceId } }, 'answered');
    await second.expectAnswer({ kind: 'wipe', userId }, 'closed');
  }

  if (broken.length > 0) {
    const rules = [...new Set(broken)].map((rule) => `- ${rule}`).join('\n');
    throw new Error(`the store core breaks these rules of StoreCore.handle:\n${rules}`);
  }
}
