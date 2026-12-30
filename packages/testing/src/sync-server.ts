// Checks an application's server against the rules `@statebloom/store` states under "The server is
// bring-your-own", through the application's own submit port and sync source. It needs neither a browser
// nor the store.
import type { SubmitAnswer, SubmittedWrite, SyncedChange, SyncTarget } from './store-seams.js';

type Fields = Readonly<Record<string, unknown>>;

/** The server to check, by the two adapters an application gives the store, and values that fit its schema. */
export interface SyncServerSamples {
  /** The fields of new row number `n`, as the `change` of a create. */
  create(n: number): Fields;
  /**
   * `false` for an application that never deletes through the store. The rules on deletes are then listed
   * as not checked.
   */
  readonly deletes?: boolean;
  /** The id column of a synced row. Default `'id'`. */
  readonly idColumn?: string;
  /** A new row id. Default: a random UUID. */
  newId?(): string;
  /** Gets the report when every rule is kept. Default: `console.log`. */
  print?(report: string): void;
  /** The version column of a synced row. Default `'revision'`. */
  readonly revisionColumn?: string;
  /** Opens the feed, as a page does that has just loaded: the `SyncSource`. Each case opens its own. */
  readonly source: { start(sink: SyncTarget): Promise<() => void> };
  /** Sends a write: the `IntentSubmitPort`. */
  readonly submit: { submit(intent: SubmittedWrite): Promise<SubmitAnswer> };
  /** The table the writes are for, by its name in the feed. */
  readonly table: string;
  /** How long to wait for an answer or for the feed. Default 5000 ms. */
  readonly timeoutMs?: number;
  /**
   * Edit number `n` of a row, as the `change` of an update. Each `n` gives another value, which the server
   * stores as it is.
   */
  update(n: number): Fields;
}

interface Row {
  readonly id: string; // parse-once-exempt: the application's opaque row id
  readonly revision: number;
}

interface Case {
  /** Whether it is about a delete. */
  readonly deletes?: true;
  readonly name: string;
  readonly rule: string;
  run(check: Check): Promise<void>;
}

/** What no answer of a server shows. */
const LEFT_TO_YOU = [
  'How long an applied `intent_id` is remembered: at least as long as a page can stay open without a connection, or as long as the row it wrote.',
  'That the `intent_id` is recorded in the transaction that applies the write, so that a server that fails between the two does not apply it twice.',
  'That a server which fails after it may have committed answers with a 5xx, never with a refusal.',
  'That access is checked before a conflict is answered, whose row the user may otherwise not read, and that the feed holds only rows the user may read.',
];

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const plural = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? '' : 's'}`;

function told(answer: SubmitAnswer): string {
  switch (answer.type) {
    case 'ack':
      return `accepted at revision ${answer.serverRevision}`;
    case 'conflict':
      return `a conflict at revision ${answer.currentRevision}`;
    case 'reject':
      return 'refused';
    case 'retry':
      return `to be sent again in ${answer.retryAfterMs} ms`;
  }
}

/** An open feed and the table a store would have from it. */
class Feed {
  /** Set by a `reset`, until its `snapshot-end`. */
  private inSnapshot: Set<unknown> | undefined;
  private readonly seen: string[] = [];
  /** What it did against the rules on the order of a snapshot. */
  private readonly misplaced: string[] = [];
  onReset: (() => Promise<void>) | undefined;
  resets = 0;
  readonly rows = new Map<unknown, Fields>();
  /** Rows without an id or without a revision of 1 or more. */
  readonly unusable: string[] = [];

  constructor(
    private readonly idColumn: string,
    private readonly revisionColumn: string
  ) {}

  get isInSnapshot(): boolean {
    return this.inSnapshot !== undefined;
  }

  revisionOf(id: unknown): unknown {
    return this.rows.get(id)?.[this.revisionColumn];
  }

  /** Throws when it broke a rule on the order of a snapshot. */
  expectOrder(): void {
    if (this.misplaced.length > 0) throw new Error(this.misplaced.join('; '));
  }

  /** What it sent, with runs of one kind counted. */
  summary(): string {
    const runs: { kind: string; n: number }[] = [];
    for (const kind of this.seen) {
      const last = runs.at(-1);
      if (last?.kind === kind) last.n += 1;
      else runs.push({ kind, n: 1 });
    }
    return runs.length === 0
      ? 'nothing'
      : runs.map(({ kind, n }) => (n === 1 ? kind : `${kind} (${n} times)`)).join(', ');
  }

  take(change: SyncedChange): void {
    this.seen.push(change.op);
    switch (change.op) {
      case 'reset':
        if (this.resets === 0 && this.seen.length > 1) {
          this.misplaced.push(`${plural(this.seen.length - 1, 'change')} came before the reset`);
        }
        this.resets += 1;
        this.inSnapshot = new Set();
        this.rows.clear();
        break;
      case 'snapshot-end':
        if (this.inSnapshot === undefined) this.misplaced.push('a snapshot-end came with no reset');
        this.inSnapshot = undefined;
        break;
      case 'delete':
        if (this.inSnapshot !== undefined) {
          this.misplaced.push('a delete came between the reset and the snapshot-end');
        }
        this.rows.delete(change.key[this.idColumn]);
        break;
      case 'upsert': {
        const { row } = change;
        const id = row[this.idColumn];
        const revision = row[this.revisionColumn];
        if (id === undefined || typeof revision !== 'number' || !(revision >= 1)) {
          this.unusable.push(`row ${String(id)} at revision ${String(revision)}`);
          break;
        }
        if (this.inSnapshot?.has(id) === true) {
          this.misplaced.push(`row ${String(id)} came twice before the snapshot-end`);
        }
        this.inSnapshot?.add(id);
        const held = this.revisionOf(id);
        if (typeof held !== 'number' || held <= revision) this.rows.set(id, row);
        break;
      }
    }
  }
}

/** What a case works with. It notes everything the server did, and throws what it did wrong. */
class Check {
  private readonly close: (() => void)[] = [];
  readonly did: string[] = [];
  private readonly timeoutMs: number;

  constructor(
    private readonly samples: SyncServerSamples,
    private readonly next: () => number
  ) {
    this.timeoutMs = samples.timeoutMs ?? 5000;
  }

  end(): void {
    for (const stop of this.close) stop();
  }

  write(
    op: SubmittedWrite['op'],
    entityId: string, // parse-once-exempt: the application's opaque row id
    expectedRevision: number
  ): SubmittedWrite {
    const n = this.next();
    const { samples } = this;
    return {
      auditLabel: `check.${op}`,
      change: op === 'delete' ? {} : samples[op](n),
      entityId,
      entityTable: samples.table,
      expectedRevision,
      id: crypto.randomUUID(),
      op,
      status: 'pending',
      createdAt: n,
    };
  }

  newId(): string {
    return this.samples.newId?.() ?? crypto.randomUUID();
  }

  /** Sends `write`, again while the server has not decided it, as the store does. */
  async send(write: SubmittedWrite, as: string = write.op): Promise<SubmitAnswer> {
    const deadline = Date.now() + this.timeoutMs;
    for (;;) {
      let failure: string;
      let delay = 50;
      try {
        const submitted = this.samples.submit.submit(write);
        const answer = await Promise.race([submitted, pause(deadline - Date.now())]);
        if (answer === undefined) {
          throw new Error(`${as}: no answer within ${this.timeoutMs} ms`);
        }
        if (answer.type !== 'retry') {
          this.did.push(`${as}: ${told(answer)}`);
          return answer;
        }
        failure = told(answer);
        delay = Math.max(answer.retryAfterMs, delay);
      } catch (error) {
        failure = error instanceof Error ? error.message : String(error);
      }
      if (Date.now() + delay >= deadline) {
        throw new Error(`the server decided nothing about the ${as}. The last attempt: ${failure}`);
      }
      this.did.push(`${as}: ${failure}`);
      await pause(delay);
    }
  }

  /** Sends a write the server has to accept; the row it leaves. */
  async accepted(write: SubmittedWrite, as?: string): Promise<Row> {
    const answer = await this.send(write, as);
    if (answer.type !== 'ack') {
      throw new Error(`the ${as ?? write.op} should have been accepted`);
    }
    return { id: write.entityId, revision: answer.serverRevision };
  }

  created(): Promise<Row> {
    return this.accepted(this.write('create', this.newId(), 0));
  }

  updated(row: Row, as?: string): Promise<Row> {
    return this.accepted(this.write('update', row.id, row.revision), as);
  }

  /** Throws when something was applied to `row` since: an update at its revision is then refused. */
  async expectAt(row: Row): Promise<Row> {
    const answer = await this.send(
      this.write('update', row.id, row.revision),
      `update at revision ${row.revision}`
    );
    if (answer.type !== 'ack') {
      throw new Error(`the row should still have been at revision ${row.revision}`);
    }
    return { ...row, revision: answer.serverRevision };
  }

  /** `answer` has to be a conflict that holds the row as `last` left it. */
  expectConflict(answer: SubmitAnswer, last: { change: unknown; revision: number }): void {
    if (answer.type !== 'conflict') throw new Error('it should have been answered with a conflict');
    if (answer.currentRevision !== last.revision) {
      throw new Error(`the conflict should have said that the row is at ${last.revision}`);
    }
    const { currentValue } = answer;
    if (typeof currentValue !== 'object' || currentValue === null || Array.isArray(currentValue)) {
      throw new Error('the conflict holds no row');
    }
    const held = currentValue as Fields;
    for (const [field, value] of Object.entries(last.change as Fields)) {
      if (JSON.stringify(held[field]) !== JSON.stringify(value)) {
        throw new Error(
          `the row of the conflict has ${field} ${JSON.stringify(held[field])}, and the server accepted ${JSON.stringify(value)}`
        );
      }
    }
  }

  async open(onReset?: () => Promise<void>): Promise<Feed> {
    const { idColumn = 'id', revisionColumn = 'revision', source, table } = this.samples;
    const feed = new Feed(idColumn, revisionColumn);
    feed.onReset = onReset;
    const opened = source.start({
      async applyChanges(to, changes) {
        if (to !== table) return;
        for (const change of changes) feed.take(change);
        if (feed.isInSnapshot && feed.onReset !== undefined) {
          const during = feed.onReset;
          feed.onReset = undefined;
          await during();
        }
      },
    });
    this.close.push(() => this.did.push(`the feed sent: ${feed.summary()}`));
    const stop = await Promise.race([opened, pause(this.timeoutMs)]);
    if (stop === undefined) throw new Error(`the feed did not open within ${this.timeoutMs} ms`);
    this.close.push(stop);
    return feed;
  }

  /** Waits until `isDone`; what was awaited is `what`. */
  async until(isDone: () => boolean, what: string): Promise<void> {
    const deadline = Date.now() + this.timeoutMs;
    while (!isDone()) {
      if (Date.now() > deadline) throw new Error(`${what} within ${this.timeoutMs} ms`);
      await pause(5);
    }
  }

  /** Waits until the feed has `row`, or a later version of it. */
  async delivers(feed: Feed, { id, revision }: Row): Promise<void> {
    await this.until(() => {
      const held = feed.revisionOf(id);
      return typeof held === 'number' && held >= revision;
    }, `the feed did not deliver the row at revision ${revision}`);
    if (feed.revisionOf(id) !== revision) {
      throw new Error(`the feed has the row at ${String(feed.revisionOf(id))}, not at ${revision}`);
    }
  }
}

const CASES: ReadonlyArray<Case> = [
  {
    name: 'revision-from-1',
    rule: 'The server keeps a revision for each row that starts at 1',
    async run(check) {
      const first = await check.created();
      const second = await check.created();
      if (first.revision !== 1 || second.revision !== 1) {
        throw new Error('a new row should be at revision 1');
      }
    },
  },
  {
    name: 'revision-reported',
    rule: 'The server reports the revision a write produced',
    async run(check) {
      const created = await check.created();
      const updated = await check.updated(created);
      if (updated.revision <= created.revision) {
        throw new Error(`an update should raise the revision above ${created.revision}`);
      }
      await check.expectAt(updated);
    },
  },
  {
    name: 'stale-write',
    rule: 'The server refuses a write whose expected revision is stale, with a conflict that holds the current row',
    async run(check) {
      const created = await check.created();
      const update = check.write('update', created.id, created.revision);
      const updated = await check.accepted(update);
      const stale = check.write('update', created.id, created.revision);
      check.expectConflict(
        await check.send(stale, `an update made on revision ${created.revision}`),
        {
          change: update.change,
          revision: updated.revision,
        }
      );
      const now = await check.expectAt(updated);
      // Two that arrive together: a server that checks before its transaction accepts both.
      const answers = await Promise.all(
        ['one', 'the other'].map((which) =>
          check.send(
            check.write('update', now.id, now.revision),
            `${which} of two updates sent at once`
          )
        )
      );
      if (answers.filter((it) => it.type === 'ack').length !== 1) {
        throw new Error('exactly one of two updates made on one revision should be accepted');
      }
    },
  },
  {
    name: 'repeat-accepted',
    rule: 'An accepted write sent again under its `intent_id` is accepted again, and nothing is applied',
    async run(check) {
      const again = async (write: SubmittedWrite, first: Row, as: string): Promise<void> => {
        const answer = await check.send(write, as);
        if (answer.type !== 'ack') throw new Error(`the ${as} should have been accepted`);
        if (answer.rebaseSiblings && answer.serverRevision !== first.revision) {
          throw new Error(
            `the ${as} should have been answered with the revision the write produced, ${first.revision}, or with \`rebaseSiblings: false\``
          );
        }
      };
      const create = check.write('create', check.newId(), 0);
      const created = await check.accepted(create);
      await again(create, created, 'same create');
      const update = check.write('update', created.id, created.revision);
      const updated = await check.accepted(update);
      await again(update, updated, 'same update');
      const later = await check.expectAt(updated);
      await again(update, updated, 'same update, after a later one');
      const now = await check.expectAt(later);
      // Both on their way at once, as when the page gave the first one up.
      const twice = check.write('update', now.id, now.revision);
      const [one, other] = await Promise.all([
        check.accepted(twice, 'update sent twice at once'),
        check.accepted(twice, 'update sent twice at once'),
      ]);
      await check.expectAt({ ...now, revision: Math.min(one.revision, other.revision) });
    },
  },
  {
    name: 'repeat-conflicting',
    rule: 'A conflicting write sent again under its `intent_id` is a conflict again, with the row as it is now',
    async run(check) {
      const created = await check.created();
      const updated = await check.updated(created);
      const stale = check.write('update', created.id, created.revision);
      if ((await check.send(stale, 'stale update')).type !== 'conflict') {
        throw new Error('the stale update should have been answered with a conflict');
      }
      const update = check.write('update', updated.id, updated.revision);
      const { revision } = await check.accepted(update);
      check.expectConflict(await check.send(stale, 'same stale update, after another write'), {
        change: update.change,
        revision,
      });
    },
  },
  {
    name: 'refusal-commits-nothing',
    rule: 'A refusal means that nothing was committed',
    async run(check) {
      const created = await check.created();
      const updated = await check.updated(created);
      const duplicate = check.write('create', created.id, 0);
      for (const as of ['create of a row that exists', 'same create again']) {
        if ((await check.send(duplicate, as)).type === 'ack') {
          throw new Error('the create of a row that exists should have been refused');
        }
      }
      await check.expectAt(updated);
    },
  },
  {
    deletes: true,
    name: 'delete-accepted',
    rule: 'The server takes a delete, with a 204 or a revision, and accepts the same one again',
    async run(check) {
      const row = await check.updated(await check.created());
      const remove = check.write('delete', row.id, row.revision);
      await check.accepted(remove);
      await check.accepted(remove, 'same delete');
      const after = await check.send(
        check.write('update', row.id, row.revision),
        'an update of the deleted row'
      );
      if (after.type === 'ack') throw new Error('the row should have been gone');
    },
  },
  {
    deletes: true,
    name: 'delete-stale',
    rule: 'The server answers a delete whose expected revision is stale with a conflict, and keeps the row',
    async run(check) {
      const created = await check.created();
      const update = check.write('update', created.id, created.revision);
      const updated = await check.accepted(update);
      check.expectConflict(
        await check.send(
          check.write('delete', created.id, created.revision),
          `a delete made on revision ${created.revision}`
        ),
        { change: update.change, revision: updated.revision }
      );
      await check.expectAt(updated);
    },
  },
  {
    deletes: true,
    name: 'delete-of-a-gone-row',
    rule: 'The server accepts the delete of a row that is already gone: a 404 is a refusal',
    async run(check) {
      const row = await check.created();
      await check.accepted(check.write('delete', row.id, row.revision));
      await check.accepted(
        check.write('delete', row.id, row.revision),
        'second delete of the row, with an id of its own'
      );
    },
  },
  {
    name: 'feed-changes',
    rule: 'The feed delivers each change, at the revision the server reported for it',
    async run(check) {
      const before = await check.created();
      const feed = await check.open();
      await check.delivers(feed, before);
      await check.delivers(feed, await check.updated(before));
      const created = await check.created();
      await check.delivers(feed, created);
      if (feed.unusable.length > 0) {
        throw new Error(
          `a synced row needs an id and a revision of 1 or more: ${feed.unusable[0]}`
        );
      }
    },
  },
  {
    deletes: true,
    name: 'feed-deletes',
    rule: 'The feed delivers a deleted row as a `delete`, or as a newer version of the row',
    async run(check) {
      const row = await check.created();
      const feed = await check.open();
      await check.delivers(feed, row);
      await check.accepted(check.write('delete', row.id, row.revision));
      await check.until(
        () => feed.revisionOf(row.id) !== row.revision,
        'the feed did not deliver the delete'
      );
    },
  },
  {
    name: 'snapshot-complete',
    rule: 'After a `reset`, the feed sends the rows of the snapshot, then one `snapshot-end`',
    async run(check) {
      const rows = [await check.created(), await check.updated(await check.created())];
      const feed = await check.open();
      for (const row of rows) await check.delivers(feed, row);
      await check.until(() => !feed.isInSnapshot, 'no snapshot-end came after the reset');
      feed.expectOrder();
      if (feed.resets === 0) check.did.push('no reset was sent, so there was no snapshot to check');
    },
  },
  {
    name: 'snapshot-first',
    rule: 'The changes made since the snapshot was taken come after its `snapshot-end`',
    async run(check) {
      let row = await check.created();
      const edit = async (as: string): Promise<void> => {
        row = await check.updated(row, as);
      };
      // Writes that arrive while the feed opens, and one while the snapshot is on its way.
      let isOpening = true;
      const busy = (async () => {
        for (let n = 0; isOpening && n < 20; n++) await edit('update while the feed opens');
      })();
      let during = busy;
      busy.catch(() => {}); // awaited below, once the feed is open
      const feed = await check
        .open(async () => {
          isOpening = false;
          during = busy.then(() => edit('update during the snapshot'));
          // A feed may hold the write until its batch is taken, so this does not wait for ever.
          await Promise.race([during, pause(250)]);
        })
        .finally(() => {
          isOpening = false;
        });
      await during;
      await check.until(() => !feed.isInSnapshot, 'no snapshot-end came after the reset');
      await check.delivers(feed, row);
      feed.expectOrder();
    },
  },
];

/**
 * Runs an application's server through the writes and feeds of a page and throws an error that says which
 * of the rules of `@statebloom/store` it breaks ("The server is bring-your-own" in its README). Run it
 * in a test, against a server that runs, on data of its own: it creates rows and leaves them there.
 *
 * ```ts
 * it('keeps the rules of a sync server', () =>
 *   expectSyncServer({
 *     create: (n) => ({ title: `Note ${n}`, workspace_id: workspaceId }),
 *     source,
 *     submit,
 *     table: 'notes',
 *     update: (n) => ({ title: `Edit ${n}` }),
 *   }));
 * ```
 *
 * The report has one entry for each rule, with what the server did, and lists the rules no test of this
 * kind can see. When every rule is kept it goes to `print`, else it is the message of the error.
 */
export async function expectSyncServer(samples: SyncServerSamples): Promise<void> {
  let n = 0;
  const lines: string[] = [];
  const left = [...LEFT_TO_YOU];
  let broken = 0;
  let checked = 0;
  for (const it of CASES) {
    if (it.deletes === true && samples.deletes === false) {
      left.push(`${it.rule} (${it.name}: \`deletes\` is false).`);
      continue;
    }
    checked += 1;
    const check = new Check(samples, () => ++n);
    let failure: string | undefined;
    try {
      await it.run(check);
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }
    check.end();
    if (failure !== undefined) broken += 1;
    lines.push(
      `${failure === undefined ? 'kept  ' : 'BROKEN'} ${it.name}: ${it.rule}`,
      ...(failure === undefined ? [] : [`         ${failure}`]),
      ...check.did.map((did) => `       - ${did}`)
    );
  }
  const report = [
    `the sync server keeps ${checked - broken} of ${plural(checked, 'rule')}:`,
    ...lines,
    'Left to you, since no answer shows it:',
    ...left.map((it) => `       - ${it}`),
  ].join('\n');
  if (broken > 0) throw new Error(report);
  (samples.print ?? console.log)(report);
}
