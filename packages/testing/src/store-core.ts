// Checks a store core of the application's own against the rules `@statebloom/store` states for
// `StoreCore.handle`. Like the keyboard helpers it names what it needs by shape, so this package does
// not depend on that one.
import type { ScriptedAnswer } from './store-helpers.js';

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
  readonly boot: {
    readonly userId: string; // parse-once-exempt: postMessage wire boundary
    readonly workspaceId: string; // parse-once-exempt: postMessage wire boundary
  };
  /** A write, as `StoreHandle.emit` takes it, that changes the window of `projection`. */
  readonly emit: {
    readonly auditLabel: string;
    readonly change: Readonly<Record<string, unknown>>;
    readonly createdAt: number;
    readonly entityId: string; // parse-once-exempt: postMessage wire boundary
    readonly entityTable: string;
    readonly expectedRevision: number;
    readonly id: string;
    readonly op: 'create' | 'delete' | 'update';
  };
  readonly projection: { readonly name: string; readonly params?: unknown };
  /**
   * The port the core sends its writes through: a `scriptedSubmitPort()` without answers, which
   * `createCore` gives the core in place of the application's own.
   */
  readonly submit: {
    answer(...answers: ReadonlyArray<ScriptedAnswer<never>>): void;
    readonly submitted: ReadonlyArray<{ readonly id: string }>; // parse-once-exempt: compared for equality only
  };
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
  readonly requestId: string; // parse-once-exempt: worker-protocol request id, compared for equality only
}

function drive(
  createCore: (emit: (event: StoreCoreEvent) => void) => StoreCoreLike,
  samples: StoreCoreSamples,
  broken: string[]
) {
  const events: StoreCoreEvent[] = [];
  const core = createCore((event) => events.push(event));
  let asked = 0;
  const timeoutMs = samples.timeoutMs ?? 5000;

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
    return { answers, rejected, requestId };
  }

  /** Waits until `isDone`; whether it was in time. */
  async function until(isDone: () => boolean): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (!isDone()) {
      if (Date.now() > deadline) return false;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    return true;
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
    const came = await until(() => events.slice(since).some((it) => matches(fieldsOf(it))));
    if (!came) broken.push(rule);
    return came;
  }

  /** Opens a subscription and gives its first window as text. */
  async function subscribe(
    subscriptionId: string // parse-once-exempt: postMessage wire boundary
  ): Promise<string> {
    const { name, params = {} } = samples.projection;
    const req = { kind: 'subscribe', params, projection: name, subscriptionId };
    const { delta } = await expectAnswer(req, 'delta');
    const { kind, result } = (delta ?? {}) as { kind?: string; result?: { rows?: unknown } };
    if (delta !== undefined && kind !== 'reset') {
      broken.push('the first `delta` of a subscription is a `reset`, which holds the whole window');
    }
    return JSON.stringify(result?.rows);
  }

  return {
    ask,
    boot: () =>
      expectAnswer({ ...samples.boot, kind: 'boot' }, 'ready').then(
        ({ kind }) => kind !== undefined
      ),
    events,
    expectAnswer,
    expectEvent,
    subscribe,
    until,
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

/** No sample can have it: the nil UUID names nothing. */
const OTHER_WORKSPACE = '00000000-0000-0000-0000-000000000000';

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

/**
 * Runs the store core `createCore` returns through the requests of a page and throws an error that
 * lists every rule of `StoreCore.handle` it breaks. Run it in a test of the application, in an
 * environment the core's engine works in:
 *
 * ```ts
 * it('keeps the rules of a store core', () => {
 *   const submit = scriptedSubmitPort<Note>();
 *   return expectStoreCore((emit) => createMyStoreCore(emit, submit), {
 *     boot, emit, projection, submit, sync,
 *   });
 * });
 * ```
 *
 * It asks for one request at a time and, as `runStoreCore` does, for a write while a `sync` is
 * under way and for a read while a `flush` waits for the server. It asks for a `flush` with no write to
 * send, and for one that sends the write of `emit`, which it answers through `submit`. It cannot see
 * whether a large batch holds up a write, nor whether the submit port ever gets the credentials of a
 * refused `setAuth`.
 */
export async function expectStoreCore(
  createCore: (emit: (event: StoreCoreEvent) => void) => StoreCoreLike,
  samples: StoreCoreSamples
): Promise<void> {
  const broken: string[] = [];
  const { emit, submit, sync } = samples;
  const { userId, workspaceId } = samples.boot;

  const { ask, boot, events, expectAnswer, expectEvent, subscribe, until } = drive(
    createCore,
    samples,
    broken
  );
  if (await boot()) {
    // Not awaited by `handle`: a core may answer a flush later.
    const flush = await ask({ kind: 'flush' });
    if (flush.rejected) broken.push('`flush` was rejected');
    else {
      await expectEvent(
        0,
        (it) => it['kind'] === 'answered' && it['requestId'] === flush.requestId,
        '`flush` is answered with an `answered` event that carries its requestId, also when there is no write to send'
      );
    }

    const before = await subscribe('live');
    await subscribe('closed');
    await expectAnswer({ kind: 'unsubscribe', subscriptionId: 'closed' }, 'answered');
    const { state } = await expectAnswer(
      { kind: 'subscribeSyncState', subscriptionId: 'state' },
      'syncState'
    );
    const { conflicts, rejects, retrying } = (state ?? {}) as Fields;
    if (state !== undefined && ![conflicts, rejects, retrying].every(Array.isArray)) {
      broken.push('a `syncState` lists the `conflicts`, the `rejects` and the `retrying` writes');
    }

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

    // The flush that sends the write. The server is slow: it answers once the core has served a read.
    await expectAnswer({ kind: 'subscribeSyncState', subscriptionId: 'sent' }, 'syncState');
    since = events.length;
    const sending = ask({ kind: 'flush' }); // may resolve before the server answers, or after
    const isSent = await until(() => submit.submitted.some((it) => it.id === emit.id));
    if (!isSent) broken.push('a `flush` sends the writes the server has not answered');
    else {
      let isServed = false;
      void ask({ kind: 'inspect' }).then(({ answers }) => {
        isServed = answers.length > 0;
      });
      if (!(await until(() => isServed))) {
        broken.push('a read is answered while a `flush` waits for the server');
      }
      submit.answer({
        rebaseSiblings: true,
        serverRevision: emit.expectedRevision + 1,
        kind: 'ack',
      });
      const sent = await sending;
      if (sent.rejected) broken.push('`flush` was rejected');
      else {
        await expectEvent(
          since,
          (it) => it['kind'] === 'answered' && it['requestId'] === sent.requestId,
          'a `flush` that sent a write is answered with an `answered` event that carries its requestId, once the server has answered'
        );
      }
      await expectEvent(
        since,
        (it) =>
          it['kind'] === 'syncState' &&
          it['subscriptionId'] === 'sent' &&
          (it['state'] as Fields | undefined)?.['pending'] === 0,
        'an open sync-state subscription is told of the answer of the server'
      );
    }
    await expectAnswer({ kind: 'unsubscribeSyncState', subscriptionId: 'sent' }, 'answered');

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
      'clearConflict',
      'acknowledgeReject',
      'retryUnanswered',
      'discardUnanswered',
    ]) {
      await expectAnswer({ kind, intentId: '00000000-0000-4000-8000-000000000000' }, 'answered');
    }
    const auth = { apiBaseUrl: 'https://api.invalid', kind: 'setAuth', token: null };
    await expectAnswer({ ...auth, userId, workspaceId }, 'answered');
    for (const [whose, failure, other] of [
      ['user', 'store-owner', { userId: `not ${userId}`, workspaceId }],
      ['workspace', 'store-workspace', { userId, workspaceId: OTHER_WORKSPACE }],
    ] as const) {
      const { answers: told } = await ask({ ...auth, ...other });
      const isRefused = told.some((it) => {
        const { context, kind } = fieldsOf(it);
        return kind === 'error' && (context as Fields | undefined)?.['failure'] === failure;
      });
      if (!isRefused || told.some((it) => it.kind === 'answered')) {
        broken.push(
          `a \`setAuth\` for another ${whose} than the store's is answered with an \`error\` whose \`context.failure\` is \`'${failure}'\``
        );
      }
    }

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

    await expectAnswer({ kind: 'revokeWorkspace', scope: { workspaceId } }, 'answered');
    if ((await subscribe('revoked')) !== before) {
      broken.push('a revoked workspace leaves none of its rows and writes in a window');
    }
    await expectAnswer({ kind: 'dispose' }, 'closed');
    since = events.length;
    await new Promise((resolve) => setTimeout(resolve, 20));
    if (events.length > since) broken.push('nothing is sent after `closed`');
  }

  if (broken.length > 0) {
    const rules = [...new Set(broken)].map((rule) => `- ${rule}`).join('\n');
    throw new Error(`the store core breaks these rules of StoreCore.handle:\n${rules}`);
  }
}
