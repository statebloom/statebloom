// Plays a sequence of actions against a real store core and checks the invariants of store-invariants.ts
// after each. The core, the coordinator, the sinks, the revocations and PGlite are the real ones. The server
// and its feed are a model that checks revisions, and the engine is `watched`, which fails the statement the
// sequence chooses.
//
// The model knows what it asked for and what the store answered. It never reads the store to decide what is
// right: each invariant compares the two.
import {
  asEntityId,
  asIntentId,
  asProjectId,
  asWorkspaceId,
  type IntentId,
} from '@statebloom/core';
import type { Intent } from '@statebloom/boundaries';
import { createQueryBuilder } from '../client-db.js';
import { openEngine, type PgliteEngine, type PgliteTransaction } from '../engine.js';
import type { WritePathCoordinator } from '../intent/coordinator.js';
import type { ServerResult } from '../intent/machine.js';
import { optimisticEntity } from '../projection/entity-overlay.js';
import type {
  CoordinatorProjectionDefinition,
  ProjectionDefinition,
} from '../projection/registry.js';
import type { StoreEvent, StoreRequest } from '../protocol.js';
import { runStoreCore } from '../run-store-core.js';
import { createStoreCore } from '../store-core.js';
import type { RowChange } from '../sync/sync-source.js';
import { INVARIANTS, type ActionKind, type Invariant } from './store-invariants.js';
import { watched } from './watched-engine.js';

/** The tables the page writes to. A comment belongs to the project of its task. */
export const TABLES = ['tasks', 'comments'] as const;
type Table = (typeof TABLES)[number];
type Project = 1 | 2;

/** The form of the ids. Integers are equal in different tables. A UUID is unique, as revoke-conflicts.ts says. */
export type IdScheme = 'integer' | 'uuid';

/** One action. `overlaps`: the next one starts before the store has come to rest. */
export type Action = { readonly overlaps?: boolean } & (
  | {
      /**
       * `judge`: by the revisions. `overtaken`: another client changes the row first. `refuse`: the server
       * applies nothing. `busy` and `limited`: a 503 and a 429. `lost`: it applies the write and the answer
       * does not arrive. `unheard`: the request does not arrive.
       */
      readonly kind: 'answer';
      readonly verdict: 'busy' | 'judge' | 'limited' | 'lost' | 'overtaken' | 'refuse' | 'unheard';
    }
  /** When it is up, the page flushes, and the delayed retries of the coordinator come due. */
  | { readonly isUp: boolean; readonly kind: 'connection' }
  /**
   * The next statement that matches STATEMENTS[`at`] fails or, without `at`, the statement after the next
   * `after`. With `isLasting`, so does every one like it from then on. Several faults can wait at once.
   */
  | {
      readonly after: number;
      readonly at?: number;
      readonly isLasting: boolean;
      readonly kind: 'fault';
    }
  | { readonly kind: 'revoke'; readonly scope: Project | 'workspace' }
  /** The user takes notice number `pick`, and drops the write or makes it again. */
  | { readonly choice: 'again' | 'drop'; readonly kind: 'settle'; readonly pick: number }
  | {
      /** What another client does to row number `pick` before the batch is read. */
      readonly foreign: 'delete' | 'edit' | 'none';
      readonly isRepeated: boolean;
      /** A snapshot in two batches: the second comes with the next `sync` of the table. */
      readonly isSplit: boolean;
      readonly kind: 'sync';
      readonly pick: number;
      readonly table: Table;
      readonly what: 'changes' | 'snapshot';
    }
  | {
      readonly field: 'both' | 'note' | 'title';
      readonly isSent: boolean;
      /** Made on the revision before the one the page shows. */
      readonly isStale: boolean;
      readonly kind: 'write';
      readonly op: 'create' | 'delete' | 'update';
      readonly pick: number;
      readonly table: Table;
    }
);

export interface Sequence {
  readonly actions: ReadonlyArray<Action>;
  readonly ids: IdScheme;
}

/** A fault of the test's own engine or server, which one invariant has to find. */
export interface Defect {
  /** What a statement becomes: other SQL, or undefined for one that is skipped and reported as done. */
  readonly rewrite?: (sql: string) => string | undefined;
  /** What the answer to a write becomes; `'none'` for one that never comes. */
  readonly tamper?: (
    answer: ServerResult<Fields>,
    write: Intent<Partial<Fields>>
  ) => ServerResult<Fields> | 'none';
}

/** How often each action was reached and each statement failed, over the sequences of a run. */
export interface Coverage {
  readonly actions: Record<ActionKind, number>;
  readonly failed: Map<string, number>;
  readonly statements: Set<string>;
}
export const emptyCoverage = (): Coverage => ({
  actions: { answer: 0, connection: 0, fault: 0, revoke: 0, settle: 0, sync: 0, write: 0 },
  failed: new Map(),
  statements: new Set(),
});

export interface PlayOptions {
  /** Counts what the sequence reaches. */
  readonly coverage?: Coverage;
  readonly defect?: Defect;
}

/** The failure of an invariant. fast-check prints it below the seed and the shrunk sequence. */
export class Violation extends Error {
  readonly invariant: Invariant;
  constructor(invariant: Invariant, found: string, after: string) {
    super(`"${invariant}" does not hold after ${after}: ${found}\n(${INVARIANTS[invariant]})`);
    this.name = 'Violation';
    this.invariant = invariant;
  }
}

interface Fields {
  note?: string | null;
  project_id?: number | string;
  task_id?: number | string;
  title?: string;
  workspace_id?: string;
}

/** An entity by its table and number; its id is that number in the scheme of the sequence. */
interface Entity {
  readonly n: number;
  readonly project: Project;
  readonly table: Table;
  /** The number of a comment's task. */
  readonly task?: number;
}
interface ServerRow extends Entity {
  readonly note: string | null;
  readonly revision: number;
  readonly title: string;
}

/** What the server has to deliver of a table. */
interface Feed {
  /** The changes since the last batch. */
  events: RowChange[];
  /** A snapshot left out a row that was made and deleted while the store had no answer to its create. */
  hasUnanswered: boolean;
  /** The store did not take a batch, so the table is delivered whole. */
  isBroken: boolean;
  /** The second half of a snapshot. */
  rest: RowChange[];
  /** The entities whose rows it has delivered. */
  readonly seen: Set<string>;
}

/** A write the page made. */
interface Written {
  readonly change: Fields;
  readonly entity: Entity;
  readonly id: IntentId;
  isSent: boolean;
  /** Its `emit` resolved. */
  isStored: boolean;
  readonly op: 'create' | 'delete' | 'update';
  /** What the sequence did to it. */
  removed?: 'dropped' | 'revoked';
}

/** What a query shows of a row. */
interface Shown {
  readonly id: string;
  readonly note: string | null;
  readonly title: string | null;
}

const WORKSPACE = '7d1f3c2a-5b6e-4f80-9a1b-2c3d4e5f6a7b';
const PROJECTS = [1, 2] as const;
/** Longer than any run, so that only `connection` lets a delayed retry come due. */
const RETRY_AFTER_MS = 3_600_000;

const keyOf = ({ n, table }: Pick<Entity, 'n' | 'table'>): string => `${table} ${n}`;
const sorted = (ids: Iterable<string>): string => [...ids].sort().join(', ');

/** The statements of the store by their {@link shapeOf}, for a fault to name one. */
export const STATEMENTS: ReadonlyArray<RegExp> = [
  // The sync sink.
  /^INSERT INTO "comments"/,
  /^INSERT INTO "tasks"/,
  /^DELETE FROM "comments"$/,
  /^DELETE FROM "tasks"$/,
  /^DELETE FROM "comments" WHERE "id"/,
  /^DELETE FROM "tasks" WHERE "id"/,
  // The intent log.
  /^INSERT INTO statebloom_intents .*"comments"/,
  /^INSERT INTO statebloom_intents .*"tasks"/,
  /^WITH .*INSERT INTO statebloom_intents .*"comments"/,
  /^WITH .*INSERT INTO statebloom_intents .*"tasks"/,
  /^UPDATE statebloom_intents SET status = \$ WHERE/,
  /^UPDATE statebloom_intents SET status = \$, server_revision/,
  /^UPDATE statebloom_intents SET status = \$, conflict_snapshot/,
  /^WITH .*SET status = \$, server_revision/,
  /^WITH change0 AS \(UPDATE statebloom_intents SET status = \$ WHERE/,
  /^DELETE FROM statebloom_intents WHERE id/,
  // The revocation of a workspace.
  /^DELETE FROM "comments" WHERE \("workspace_id"/,
  /^DELETE FROM "statebloom_intents" WHERE \("workspace_id"/,
  /^DELETE FROM "projects" WHERE \("workspace_id"/,
  /^DELETE FROM "tasks" WHERE \("workspace_id"/,
  // The revocation of a project.
  /^DROP TABLE/,
  /^SELECT "id"::text AS id FROM "comments" WHERE \("id"/,
  /^SELECT "id"::text AS id FROM "comments" WHERE \("task_id"/,
  /^SELECT "id"::text AS id FROM "tasks" WHERE \("id"/,
  /^SELECT "id"::text AS id FROM "tasks" WHERE \("project_id"/,
  /^SELECT entity_id AS id FROM \(.*'project_id'/,
  /^SELECT entity_id AS id, .*'project_id'/,
  /^SELECT DISTINCT entity_id AS id, op/,
  /^SELECT entity_id AS id .*'task_id'/,
  /^SELECT id, entity_table AS table, .* conflict_snapshot/,
  /^SELECT DISTINCT entity_table/,
  /^SELECT entity_table AS table, entity_id AS id, change/,
  /^SELECT "id"::text AS id, "project_id"::text AS project/,
  /^SELECT "id"::text AS id, "id"::text AS project/,
  /^SELECT d\."id"/,
  /^DELETE FROM statebloom_intents WHERE \[entities\] RETURNING/,
  /^DELETE FROM statebloom_intents WHERE .*\(id = /,
  /^DELETE FROM "comments" WHERE \("task_id" IN/,
  /^DELETE FROM "comments" WHERE \("task_id"::text IS/,
  /^DELETE FROM "projects" WHERE \("id"/,
  /^DELETE FROM "tasks" WHERE \("project_id"/,
  // The queries of the page.
  /^select .* from \(select t\./,
  /^SELECT count\(/,
];

/**
 * A statement as its place in the source has it, to count it by: without its parameters, how many ids or
 * changes it was given, and which form the ids have.
 */
const shapeOf = (sql: string): string =>
  sql
    .replaceAll(/\$\d+/g, '$')
    .replaceAll(/\s+/g, ' ')
    .replaceAll(/::(?:integer|uuid)\b/g, '::id')
    .replaceAll(/CASE WHEN translate\(.*? ELSE (.*?) END/g, '$1')
    .replaceAll(/translate\(lower\((.*?)\), '\{\}-', ''\)/g, '$1')
    .replaceAll(
      / OR (?:false|\((?:"task_id"::text|change->>'task_id') = ANY\(\$::text\[\]\)\))/g,
      ''
    )
    .replaceAll(/ AND NOT (?:false|\([^()]* = ANY\(\$::text\[\]\)\))/g, '')
    .replaceAll(
      /( OR )?\(entity_table = ANY\(\$::text\[\]\)\) AND \(entity_id = ANY\(\$::text\[\]\)\)/g,
      '[entities]'
    )
    .replaceAll(/(?:\[entities\])+/g, '[entities]')
    .replaceAll(
      /, change\d+ AS \(UPDATE statebloom_intents SET expected_revision = \$, op = \$ WHERE id = ANY\(\$\)\)/g,
      ''
    )
    .trim();

function schemaOf(ids: IdScheme) {
  const type = ids === 'integer' ? 'integer' : 'uuid';
  const columns = `id ${type} PRIMARY KEY,
  workspace_id uuid NOT NULL,
  revision integer NOT NULL,
  title text,
  note text,
  deleted_at timestamptz`;
  return {
    entities: {
      comments: { id: 'id', parent: { column: 'task_id', table: 'tasks' } },
      tasks: 'id',
    },
    sql: `CREATE TABLE projects (
  id ${type} PRIMARY KEY,
  workspace_id uuid NOT NULL,
  revision integer NOT NULL
);

CREATE TABLE tasks (
  ${columns},
  project_id ${type} NOT NULL
);

CREATE TABLE comments (
  ${columns},
  task_id ${type} NOT NULL
);
`,
  } as const;
}

/** The one engine of each worker of the test: a sequence empties it instead of opening its own. */
let shared: Promise<PgliteEngine> | undefined;
export async function closeSharedEngine(): Promise<void> {
  const engine = await shared;
  shared = undefined;
  await engine?.close();
}

class Run {
  /** Counts what the store does, to see when it has come to rest. */
  private activity = 0;
  private readonly applied = new Map<string, number>();
  /** Conflicts and refusals the server has returned, by the write. */
  private readonly answered = new Map<IntentId, 'conflict' | 'reject'>();
  private chores = 0;
  private coordinator!: WritePathCoordinator<Fields, Table>;
  private readonly due: (() => void)[] = [];
  private readonly entities = new Map<string, Entity>();
  private faults: { after: number; at: RegExp | undefined; isLasting: boolean; shape?: string }[] =
    [];
  private readonly feeds: Record<Table, Feed> = {
    comments: { events: [], hasUnanswered: false, isBroken: false, rest: [], seen: new Set() },
    tasks: { events: [], hasUnanswered: false, isBroken: false, rest: [], seen: new Set() },
  };
  private readonly handle: (req: StoreRequest) => void;
  private isClosed = false;
  private isUp = true;
  private nextId = 0;
  /**
   * Entities of which the store holds neither a row nor a create: the feed took the row away or has not
   * delivered it yet, the create was not stored, or the user dismissed the refused one. A project's revocation
   * cannot tell whose they are. It leaves the edits of such a task, and takes such a comment and those on such
   * a task, whichever project they are of (the README's "What it cannot see" and "A row of unknown project").
   * A row that arrives ends it.
   */
  private readonly orphans = new Set<string>();
  /** The requests to the server without an answer, oldest first. */
  private readonly outstanding: {
    decided?: ServerResult<Fields>;
    readonly reject: (error: Error) => void;
    readonly resolve: (answer: ServerResult<Fields>) => void;
    readonly write: Intent<Partial<Fields>>;
  }[] = [];
  private pendingAtPage: number | undefined;
  /** Requests to the core without an answer, but a `flush`, which waits for the server. */
  private readonly requests = new Map<string, (isDone: boolean) => void>();
  /** Revocations that have resolved, and those the page has asked for. */
  private readonly revoked = new Set<Project>();
  private readonly revoking = new Set<Project>();
  private readonly server = new Map<string, ServerRow>();
  private step = 'the boot';
  /** Subscriptions whose last query failed: the page keeps an older window until the next change. */
  private readonly behind = new Set<string>();
  private readonly windows = new Map<string, Shown[]>();
  private readonly writes = new Map<IntentId, Written>();

  private readonly engine: PgliteEngine;
  private readonly ids: IdScheme;
  private readonly coverage: Coverage;
  private readonly defect: Defect;

  constructor(
    engine: PgliteEngine,
    ids: IdScheme,
    { coverage = emptyCoverage(), defect = {} }: PlayOptions
  ) {
    this.engine = engine;
    this.ids = ids;
    this.coverage = coverage;
    this.defect = defect;
    const createCore = createStoreCore<Fields, Table>({
      openEngine: () => Promise.resolve(this.faulty()),
      projections: [
        ...TABLES.map((table) => this.projection(table)),
        this.capture(),
        this.writeList(),
      ],
      retryAttemptCap: 2,
      schema: schemaOf(ids),
      scheduleRetry: (run) => this.due.push(run),
      submit: () => ({ submit: (write) => this.receive(write) }),
      tables: this.tables(),
    });
    this.handle = runStoreCore(createCore, (event) => this.hear(event));
  }

  // The store's side: its engine, its projections and the messages of the page.

  private idOf(table: Table | 'projects', n: number): number | string {
    if (this.ids === 'integer') return n;
    const prefix = { comments: 'c', projects: 'a', tasks: 'b' }[table].repeat(8);
    return `${prefix}-0000-4000-8000-${String(n).padStart(12, '0')}`;
  }

  private tables() {
    const type = this.ids === 'integer' ? 'integer' : 'uuid';
    const overlay = (table: Table, parent: string) => ({
      baseTable: table,
      passthroughTypes: {},
      scopeColumns: [
        { name: 'workspace_id', pgType: 'uuid' as const },
        { name: parent, pgType: type } as const,
      ],
    });
    const columns = ['title', 'note'];
    const workspace = 'workspace_id';
    return {
      comments: {
        columns,
        overlay: overlay('comments', 'task_id'),
        project: { column: 'task_id', through: 'tasks' },
        workspace,
      },
      projects: { columns: [], project: 'self', workspace },
      tasks: {
        columns,
        overlay: overlay('tasks', 'project_id'),
        project: { column: 'project_id' },
        workspace,
      },
    } as const;
  }

  /** The rows of `table` as a query over the overlay shows them. */
  private async read(engine: Pick<PgliteEngine, 'query'>, table: Table): Promise<Shown[]> {
    const qb = createQueryBuilder<object>();
    const { parameters, sql } = qb
      .selectFrom(optimisticEntity(qb, this.tables()[table].overlay, ['title', 'note']).as('t'))
      .select(['t.id as id', 't.title as title', 't.note as note'])
      .orderBy('t.id')
      .compile();
    const { rows } = await engine.query<Shown>(sql, parameters);
    return rows.map((row) => ({ ...row, id: String(row.id) }));
  }

  private projection(table: Table): ProjectionDefinition<unknown, Shown> {
    return {
      name: table,
      query: async (engine) => {
        const rows = await this.read(engine, table);
        // A second statement, as a projection that counts what is outside its window: a step can be stored
        // between the two.
        await engine.query(`SELECT count(*) FROM "${table}"`);
        return { count: rows.length, rows, start: 0 };
      },
      rowEq: (a, b) => a.id === b.id && a.title === b.title && a.note === b.note,
      tables: [table],
    };
  }

  /** A projection that shows nothing: it is how a page's code gets at the coordinator. */
  private capture(): CoordinatorProjectionDefinition<WritePathCoordinator<Fields, Table>, never> {
    return {
      kind: 'coordinator',
      name: 'coordinator',
      project: (coordinator) => {
        this.activity += 1;
        this.coordinator = coordinator;
        return { count: 0, rows: [], start: 0 };
      },
      rowEq: () => true,
      tables: [],
    };
  }

  /** The writes in the log with their status, as a page that lists the unsent ones shows them. */
  private writeList(): CoordinatorProjectionDefinition<WritePathCoordinator<Fields, Table>, Shown> {
    return {
      kind: 'coordinator',
      name: 'writes',
      project: (coordinator) => {
        this.activity += 1;
        const { intents } = coordinator.snapshot();
        const rows = intents.map(({ id, status }) => ({ id, note: null, title: status }));
        return { count: rows.length, rows, start: 0 };
      },
      rowEq: (a, b) => a.id === b.id && a.title === b.title,
      tables: TABLES,
    };
  }

  private faulty(): PgliteEngine {
    const { rewrite } = this.defect;
    const { engine } = this;
    const changed = (on: Pick<PgliteTransaction, 'exec' | 'query'>): PgliteTransaction => ({
      exec: (sql) => on.exec(sql),
      async query<Row>(sql: string, params: ReadonlyArray<unknown> = []) {
        const given = rewrite === undefined ? sql : rewrite(sql);
        if (given === undefined) return { rows: [] as Row[] };
        return on.query<Row>(given, given === sql ? params : []);
      },
    });
    return watched(
      {
        ...changed(engine),
        close: () => Promise.resolve(), // the next sequence uses it
        transaction: (fn) => engine.transaction((tx) => fn(changed(tx))),
      },
      (sql) => {
        this.activity += 1;
        if (this.isClosed) throw new Error('the sequence is over');
        if (sql !== undefined) this.meet(shapeOf(sql));
      }
    );
  }

  /** Throws where the fault of the sequence strikes. */
  private meet(shape: string): void {
    if (this.step === 'the boot') return;
    this.coverage.statements.add(shape);
    const strikes = this.faults.find((fault) => {
      if (fault.shape !== undefined) return fault.shape === shape;
      if (fault.at !== undefined) return fault.at.test(shape);
      fault.after -= 1;
      return fault.after < 0;
    });
    if (strikes === undefined) return;
    strikes.shape = shape;
    if (!strikes.isLasting) this.faults = this.faults.filter((it) => it !== strikes);
    this.coverage.failed.set(shape, (this.coverage.failed.get(shape) ?? 0) + 1);
    throw new Error('the statement failed, as the sequence says');
  }

  /** Asks the core for `req`; whether it was done. */
  private ask(req: StoreRequest): Promise<boolean> {
    const requestId = `r${(this.nextId += 1)}`;
    if (req.kind === 'flush') {
      this.handle({ ...req, requestId });
      return Promise.resolve(true);
    }
    const { promise, resolve } = Promise.withResolvers<boolean>();
    this.requests.set(requestId, resolve);
    this.handle({ ...req, requestId });
    return promise;
  }

  private hear(event: StoreEvent): void {
    this.activity += 1;
    if (event.kind === 'delta') {
      const { delta, subscriptionId } = event;
      this.receiveRows(event);
      this.behind.delete(subscriptionId);
      if (delta?.kind === 'reset') {
        this.windows.set(subscriptionId, [...(delta.result.rows as Shown[])]);
      } else if (delta?.kind === 'patch') {
        const window = this.windows.get(subscriptionId) ?? [];
        for (const { pos, row } of delta.changes) if (row !== null) window[pos] = row as Shown;
      }
    }
    if (event.kind === 'syncState') this.pendingAtPage = event.state.pending;
    const { requestId } = event;
    if (event.kind === 'error' && event.context?.['failure'] === 'projection') {
      this.behind.add(String(event.context['projection']));
      return;
    }
    if (requestId === undefined) return;
    const answer = this.requests.get(requestId);
    // A `sync` that failed has two answers; the `synced` is the last.
    if (event.kind === 'error' && event.context?.['request'] === 'sync') return;
    this.requests.delete(requestId);
    answer?.(event.kind !== 'error' && !(event.kind === 'synced' && event.error !== undefined));
  }

  /** What the page gets once a revocation has resolved has no row of it. */
  private receiveRows({ delta, subscriptionId }: Extract<StoreEvent, { kind: 'delta' }>): void {
    if (delta === undefined || this.revoked.size === 0) return;
    const rows =
      delta.kind === 'reset'
        ? delta.result.rows
        : delta.kind === 'patch'
          ? delta.changes.map(({ row }) => row)
          : [];
    const ids = new Set((rows as (Shown | null)[]).map((row) => row?.id));
    for (const { n, project, table } of this.entities.values()) {
      if (table !== subscriptionId || !this.revoked.has(project)) continue;
      if (!ids.has(String(this.idOf(table, n)))) continue;
      this.found = ['revoked means gone', `the page got the row of ${keyOf({ n, table })}`];
    }
  }

  /** Waits until the store does nothing more by itself. What waits for the server goes on waiting. */
  private async rest(): Promise<void> {
    for (let quiet = 0, turns = 0; quiet < 3; turns += 1) {
      if (turns > 5000) throw new Error(`the store did not come to rest after ${this.step}`);
      const before = this.activity;
      await this.engine.query('SELECT 1'); // behind every statement already asked for
      await new Promise((resolve) => setImmediate(resolve));
      quiet = before === this.activity && this.requests.size + this.chores === 0 ? quiet + 1 : 0;
    }
  }

  /** Does `work` in steps that wait for the store; `rest` waits for it. */
  private chore(work: () => Promise<void>): void {
    this.chores += 1;
    void work().finally(() => {
      this.chores -= 1;
    });
  }

  // The server's side: rows with revisions, and a feed of the changes to them.

  private syncedRow({
    n,
    note,
    project,
    revision,
    table,
    task,
    title,
  }: ServerRow): Record<string, unknown> {
    return {
      id: this.idOf(table, n),
      note,
      revision,
      title,
      workspace_id: WORKSPACE,
      ...(table === 'tasks'
        ? { project_id: this.idOf('projects', project) }
        : { task_id: this.idOf('tasks', task ?? 0) }),
    };
  }

  private save(row: ServerRow): void {
    this.server.set(keyOf(row), row);
    this.feeds[row.table].events.push({ op: 'upsert', row: this.syncedRow(row) });
  }

  private erase(row: ServerRow): void {
    this.server.delete(keyOf(row));
    this.feeds[row.table].events.push({ key: { id: this.idOf(row.table, row.n) }, op: 'delete' });
    if (row.table === 'comments') return;
    for (const it of this.server.values()) if (it.task === row.n) this.erase(it);
  }

  /** Judges a write by its revision, and applies it when it is right. */
  private judge({ id }: Intent<Partial<Fields>>, expectedRevision: number): ServerResult<Fields> {
    const { change, entity, op } = this.writeOf(id);
    const again = this.applied.get(id);
    if (again !== undefined)
      return { rebaseSiblings: op !== 'delete', serverRevision: again, kind: 'ack' };
    if (this.revoking.has(entity.project)) return { kind: 'reject' };
    const row = this.server.get(keyOf(entity));
    const accept = (revision: number): ServerResult<Fields> => {
      this.applied.set(id, revision);
      return { rebaseSiblings: op !== 'delete', serverRevision: revision, kind: 'ack' };
    };
    if (op === 'create') {
      const hasParent =
        entity.task === undefined || this.server.has(keyOf({ n: entity.task, table: 'tasks' }));
      if (row !== undefined || !hasParent) return { kind: 'reject' };
      this.save({ ...entity, note: change.note ?? null, revision: 1, title: change.title ?? '' });
      return accept(1);
    }
    if (row === undefined)
      return op === 'delete' ? accept(expectedRevision + 1) : { kind: 'reject' };
    if (row.revision !== expectedRevision) {
      return {
        serverRevision: row.revision,
        serverValue: this.syncedRow(row) as Fields,
        kind: 'conflict',
      };
    }
    if (op === 'delete') this.erase(row);
    else {
      const { note = row.note, title = row.title } = change;
      this.save({ ...row, note, revision: row.revision + 1, title });
    }
    return accept(expectedRevision + 1);
  }

  private writeOf(id: IntentId): Written {
    const write = this.writes.get(id);
    if (write === undefined) throw new Error(`the store sent ${id}, which the page did not write`);
    return write;
  }

  /** The submit port. */
  private receive(write: Intent<Partial<Fields>>): Promise<ServerResult<Fields>> {
    this.activity += 1;
    const written = this.writeOf(write.id);
    written.isSent = true;
    if (this.revoked.has(written.entity.project) && !this.isOrphan(written.entity)) {
      this.found = ['revoked means gone', `${write.id} was sent`];
    }
    if (!this.isUp) return Promise.reject(new Error('no connection'));
    const { promise, reject, resolve } = Promise.withResolvers<ServerResult<Fields>>();
    this.outstanding.push({ reject, resolve, write });
    return promise;
  }

  /** What broke an invariant between two steps. */
  private found: readonly [Invariant, string] | undefined;

  private answer(verdict: Extract<Action, { kind: 'answer' }>['verdict']): boolean {
    const request = this.outstanding.shift();
    if (request === undefined) return false;
    const { decided, reject, resolve, write } = request;
    const { entity } = this.writeOf(write.id);
    if (verdict === 'unheard' || verdict === 'lost') {
      if (verdict === 'lost' && decided === undefined) this.judge(write, write.expectedRevision);
      reject(new Error('the request failed'));
      return true;
    }
    if (decided === undefined && (verdict === 'busy' || verdict === 'limited')) {
      resolve({
        retryAfterMs: RETRY_AFTER_MS,
        kind: 'retry',
        ...(verdict === 'limited' && { rateLimited: true }),
      });
      return true;
    }
    if (verdict === 'overtaken') this.changeByAnother(this.server.get(keyOf(entity)), 'edit');
    const isRefused = verdict === 'refuse' && !this.applied.has(write.id);
    const judged: ServerResult<Fields> =
      decided ?? (isRefused ? { kind: 'reject' } : this.judge(write, write.expectedRevision));
    const given = this.defect.tamper?.(judged, write) ?? judged;
    if (given === 'none') {
      this.unanswerable.push(request);
      return true;
    }
    if (judged.kind === 'conflict' || judged.kind === 'reject') {
      this.answered.set(write.id, judged.kind);
    } else this.answered.delete(write.id);
    resolve(given);
    return true;
  }

  private readonly unanswerable: { reject: (error: Error) => void }[] = [];

  private changeByAnother(row: ServerRow | undefined, how: 'delete' | 'edit'): void {
    if (row === undefined) return;
    if (how === 'delete') this.erase(row);
    else this.save({ ...row, revision: row.revision + 1, title: `theirs ${(this.nextId += 1)}` });
  }

  /** Whether a revocation is not held to what the store has of the entity: the edits of a task. */
  private isOrphan({ n, table }: Entity): boolean {
    return table === 'tasks' && this.orphans.has(keyOf({ n, table }));
  }

  /** Whether nothing in the store may say which project the entity is of. */
  private hasLostRow({ table, n, task }: Entity): boolean {
    return (
      this.orphans.has(keyOf({ n, table })) ||
      (task !== undefined && this.orphans.has(keyOf({ n: task, table: 'tasks' })))
    );
  }

  /** The rows of `table` the user may read. */
  private rowsOf(table: Table): ServerRow[] {
    return [...this.server.values()].filter(
      (it) => it.table === table && !this.revoking.has(it.project)
    );
  }

  private entityOfChange(table: Table, change: RowChange): Entity | undefined {
    if (change.op !== 'upsert' && change.op !== 'delete') return undefined;
    const id = change.op === 'upsert' ? change.row['id'] : change.key['id'];
    return [...this.entities.values()].find(
      (it) => it.table === table && this.idOf(table, it.n) === id
    );
  }

  /** Delivers the next batch of the feed of `table`; whether there was one. */
  private deliver(
    table: Table,
    what: 'changes' | 'snapshot',
    isSplit: boolean,
    isRepeated: boolean
  ): boolean {
    const feed = this.feeds[table];
    let batch: RowChange[];
    const omitted: string[] = [];
    if (feed.isBroken) {
      feed.isBroken = false;
      feed.rest = [];
      return this.deliver(table, 'snapshot', isSplit, isRepeated);
    }
    if (feed.rest.length > 0) batch = feed.rest.splice(0);
    else if (what === 'changes') batch = feed.events.splice(0);
    else {
      feed.events = [];
      const rows = this.rowsOf(table).map((row): RowChange => ({
        op: 'upsert',
        row: this.syncedRow(row),
      }));
      const half = isSplit ? Math.ceil(rows.length / 2) : rows.length;
      batch = [{ op: 'reset' }, ...rows.slice(0, half)];
      feed.rest = [...rows.slice(half), { op: 'snapshot-end' }];
      if (!isSplit) batch.push(...feed.rest.splice(0));
      const kept = new Set(this.rowsOf(table).slice(0, half).map(keyOf));
      const created = [...this.writes.values()]
        .filter((it) => it.op === 'create' && it.entity.table === table && this.applied.has(it.id))
        .map((it) => keyOf(it.entity));
      omitted.push(...[...feed.seen, ...created].filter((key) => !kept.has(key)));
      // The store cannot tell such a create from one whose row is still to come (the README's "Open
      // limitations"), and shows it until the snapshot after its answer.
      const { intents } = this.coordinator.snapshot();
      feed.hasUnanswered ||= intents.some(
        (it) =>
          it.op === 'create' &&
          (it.status === 'queued' || it.status === 'pending') &&
          omitted.includes(keyOf(this.writeOf(it.id).entity))
      );
    }
    batch = batch.filter((it) => {
      const entity = this.entityOfChange(table, it);
      return entity === undefined || !this.revoking.has(entity.project);
    });
    for (const key of omitted) this.orphans.add(key);
    for (const it of batch) {
      const entity = this.entityOfChange(table, it);
      if (entity === undefined) continue;
      if (it.op === 'delete') this.orphans.add(keyOf(entity));
      else feed.seen.add(keyOf(entity));
    }
    if (batch.length === 0) return false;
    // Each delivery is judged by its own answer: the store may take one of a batch sent twice and not the other.
    const send = async (): Promise<void> => {
      if (!(await this.ask({ changes: batch, kind: 'sync', table }))) {
        feed.isBroken = true;
        return;
      }
      for (const it of batch) {
        const entity = it.op === 'upsert' ? this.entityOfChange(table, it) : undefined;
        if (entity !== undefined) this.orphans.delete(keyOf(entity));
      }
      // Its last word on a row counts, whatever a batch before it, stored meanwhile, said.
      for (const key of omitted) this.orphans.add(key);
      for (const it of batch) {
        const entity = it.op === 'delete' ? this.entityOfChange(table, it) : undefined;
        if (entity !== undefined) this.orphans.add(keyOf(entity));
      }
    };
    for (let times = isRepeated ? 2 : 1; times > 0; times -= 1) this.chore(send);
    return true;
  }

  // The page's side: what the user does.

  private isShown = (entity: Entity): boolean =>
    !this.revoking.has(entity.project) &&
    this.coordinator.project(entity.table, this.entityId(entity)) !== undefined;

  private entityId({ n, table }: Entity) {
    return asEntityId(String(this.idOf(table, n)));
  }

  /** The entities of `table` the page shows. */
  private shown(table: Table): Entity[] {
    return [...this.entities.values()].filter((it) => it.table === table && this.isShown(it));
  }

  private add(entity: Entity): Entity {
    this.entities.set(keyOf(entity), entity);
    return entity;
  }

  private newEntity(table: Table, pick: number): Entity | undefined {
    const n = this.entities.size + 1;
    if (table === 'tasks') {
      const project = PROJECTS.filter((it) => !this.revoking.has(it)).at(pick % 2);
      return project && this.add({ n, project, table });
    }
    const tasks = this.shown('tasks');
    const task = tasks.at(pick % tasks.length);
    return task && this.add({ n, project: task.project, table, task: task.n });
  }

  /** Emits a write; whether it was stored. */
  private async emit(
    entity: Entity,
    op: Written['op'],
    change: Fields,
    expectedRevision: number
  ): Promise<boolean> {
    const id = asIntentId(`w${(this.nextId += 1)}`);
    // Every other integer id is spelled in a way that the id column reads and does not print.
    const isRespelled = this.ids === 'integer' && this.nextId % 2 === 0;
    const written: Written = { change, entity, id, isSent: false, isStored: false, op };
    this.writes.set(id, written);
    written.isStored = await this.ask({
      kind: 'emit',
      spec: {
        auditLabel: `row.${op}`,
        change: { ...change },
        entityId: `${isRespelled ? '0' : ''}${this.entityId(entity)}`,
        entityTable: entity.table,
        expectedRevision,
        id,
        op,
        createdAt: this.nextId,
      },
    });
    if (op === 'create') {
      if (written.isStored) this.orphans.delete(keyOf(entity));
      else if (!this.isShown(entity)) this.orphans.add(keyOf(entity));
    }
    return written.isStored;
  }

  private write(action: Extract<Action, { kind: 'write' }>): boolean {
    const { field, isSent, isStale, op, pick, table } = action;
    const text = `mine ${(this.nextId += 1)}`;
    let change: Fields = {
      ...(field !== 'note' && { title: text }),
      ...(field !== 'title' && { note: text }),
    };
    let entity: Entity | undefined;
    let expectedRevision = 0;
    if (op === 'create') {
      entity = this.newEntity(table, pick);
      if (entity === undefined) return false;
      const { project, task } = entity;
      change = {
        title: text,
        workspace_id: WORKSPACE,
        ...(task === undefined
          ? { project_id: this.idOf('projects', project) }
          : { task_id: this.idOf('tasks', task) }),
      };
    } else {
      const shown = this.shown(table);
      entity = shown[pick % shown.length];
      if (entity === undefined) return false;
      const { revision = 1 } = this.coordinator.project(table, this.entityId(entity)) ?? {};
      expectedRevision = isStale ? Math.max(1, revision - 1) : revision;
      if (op === 'delete') change = {};
    }
    const target = entity;
    this.chore(async () => void (await this.emit(target, op, change, expectedRevision)));
    if (isSent) void this.ask({ kind: 'flush' });
    return true;
  }

  private settle(pick: number, choice: 'again' | 'drop'): boolean {
    const conflicts = this.coordinator.listConflicts();
    const rejects = this.coordinator.listRejects();
    const at = pick % (conflicts.length + rejects.length || 1);
    const conflict = conflicts[at];
    const notice = conflict ?? rejects[at - conflicts.length];
    if (notice === undefined) return false;
    const { intentId } = notice;
    const written = this.writeOf(intentId);
    const { change, entity, op } = written;
    const isUnanswered = 'reason' in notice && notice.reason === 'unanswered';
    this.chore(async () => {
      if (isUnanswered && choice === 'again') {
        await this.ask({ intentId, kind: 'retryUnanswered' });
        return;
      }
      if (choice === 'again') {
        // As `keepMine` and `reapply` do: the notice goes once the new write is stored.
        const isRight = op === 'create' ? !this.isShown(entity) : this.isShown(entity);
        if (!isRight || this.revoking.has(entity.project)) return;
        const held = this.coordinator.project(entity.table, this.entityId(entity));
        const revision = conflict?.serverRevision ?? held?.revision ?? 1;
        if (!(await this.emit(entity, op, change, op === 'create' ? 0 : revision))) return;
      }
      const kind = isUnanswered
        ? 'discardUnanswered'
        : conflict === undefined
          ? 'acknowledgeReject'
          : 'clearConflict';
      if (!(await this.ask({ intentId, kind }))) return;
      written.removed ??= 'dropped';
      if (op === 'create' && !this.isShown(entity)) this.orphans.add(keyOf(entity));
    });
    return true;
  }

  private revoke(scope: Project | 'workspace'): boolean {
    const projects = scope === 'workspace' ? PROJECTS : [scope];
    if (projects.every((it) => this.revoked.has(it))) return false;
    // What the server has received it judges before the access ends; the answers arrive later.
    for (const request of this.outstanding) {
      const { write } = request;
      if (!projects.includes(this.writeOf(write.id).entity.project)) continue;
      request.decided ??= this.judge(write, write.expectedRevision);
    }
    for (const it of projects) this.revoking.add(it);
    this.chore(async () => {
      const isDone = await this.ask(
        scope === 'workspace'
          ? { kind: 'revokeWorkspace', scope: { workspaceId: asWorkspaceId(WORKSPACE) } }
          : {
              kind: 'revokeProject',
              scope: { projectId: asProjectId(String(this.idOf('projects', scope))) },
            }
      );
      if (!isDone) {
        this.refusedRevocations.add(scope);
        return;
      }
      this.refusedRevocations.delete(scope);
      for (const it of projects) this.revoked.add(it);
      for (const it of this.writes.values()) {
        // What cannot be attributed to any project goes with every one, as the README says.
        const isLoose =
          this.hasLostRow(it.entity) &&
          (it.entity.table === 'comments' || this.answered.get(it.id) === 'conflict');
        if (projects.includes(it.entity.project) || isLoose) it.removed ??= 'revoked';
      }
      if (scope === 'workspace') {
        this.orphans.clear(); // nothing is left to tell apart
        return;
      }
      for (const it of this.entities.values()) {
        if (it.table !== 'comments' || !this.hasLostRow(it)) continue;
        this.orphans.add(keyOf(it));
        this.lacksComments = true;
      }
    });
    return true;
  }

  private connect(isUp: boolean): boolean {
    this.isUp = isUp;
    if (isUp) {
      for (const run of this.due.splice(0)) run();
      void this.ask({ kind: 'flush' });
    } else {
      while (this.answer('unheard'));
    }
    return true;
  }

  // The invariants.

  /** What the store holds of the projects but `without`. */
  private async others(without: ReadonlyArray<Project>): Promise<string> {
    const { conflicts, intents, rejects } = this.coordinator.snapshot();
    const { rows: tasks } = await this.engine.query<{ id: unknown }>('SELECT id FROM tasks');
    const held = new Set(tasks.map(({ id }) => id));
    const { rows: comments } = await this.engine.query<{ id: string }>(
      `SELECT id::text AS id FROM comments
       UNION SELECT entity_id FROM statebloom_intents WHERE entity_table = 'comments' AND op = 'create'`
    );
    const known = new Set(comments.map(({ id }) => id));
    // A comment without its task here cannot be told to be another project's, so it may go too. Nor can
    // one with neither a row nor a create.
    const mine = [...this.entities.values()].filter(
      (it) =>
        !without.includes(it.project) &&
        (it.task === undefined ||
          (held.has(this.idOf('tasks', it.task)) && known.has(String(this.idOf('comments', it.n)))))
    );
    const isMine = (table: string, id: unknown): boolean =>
      mine.some((it) => it.table === table && String(this.idOf(it.table, it.n)) === String(id));
    const found: unknown[] = [];
    for (const table of TABLES) {
      const { rows } = await this.engine.query<{ id: unknown }>(
        `SELECT * FROM ${table} ORDER BY id`
      );
      found.push(rows.filter(({ id }) => isMine(table, id)));
    }
    const { rows } = await this.engine.query<{ entity_id: string; entity_table: string }>(
      'SELECT id, entity_table, entity_id, op, change, expected_revision, status FROM statebloom_intents ORDER BY id'
    );
    found.push(rows.filter((it) => isMine(it.entity_table, it.entity_id)));
    for (const list of [conflicts, intents, rejects]) {
      found.push(
        list
          .filter((it) => isMine(it.entityTable, it.entityId))
          .map((it) => ('id' in it ? it.id : it))
      );
    }
    return JSON.stringify(found, (_key, value: unknown) =>
      typeof value === 'bigint' ? String(value) : value
    );
  }

  private isReplaced(write: Written): boolean {
    if (write.isSent || write.op === 'delete') return false;
    const keys = Object.keys(write.change);
    let isLater = false;
    for (const it of this.writes.values()) {
      if (it === write) isLater = true;
      else if (isLater && it.isStored && it.entity === write.entity) {
        // An edit never replaces the create of its row, and a create replaces a create.
        const mayReplace = it.op === 'create' || (it.op === 'update' && write.op === 'update');
        if (mayReplace && keys.every((key) => key in it.change)) return true;
      }
    }
    return false;
  }

  private async check(): Promise<void> {
    const fail = (invariant: Invariant, found: string): never => {
      throw new Violation(invariant, found, this.step);
    };
    if (this.found !== undefined) fail(...this.found);
    const log = this.coordinator.snapshot();
    const { rows: stored } = await this.engine.query<{
      entity_id: string;
      entity_table: Table;
      has_conflict: boolean;
      id: IntentId;
      status: string;
    }>(
      'SELECT id, entity_table, entity_id, status, conflict_snapshot IS NOT NULL AS has_conflict FROM statebloom_intents'
    );
    const rowOf = new Map(stored.map((it) => [it.id, it]));
    const inLog = new Map(log.intents.map((it) => [it.id, it]));
    const conflicts = new Set(this.coordinator.listConflicts().map((it) => it.intentId));
    const rejects = this.coordinator.listRejects();
    const refused = new Set(
      rejects.filter((it) => it.reason === 'refused').map((it) => it.intentId)
    );

    for (const write of this.writes.values()) {
      const { id, isStored, removed } = write;
      if (!isStored || removed !== undefined || this.applied.has(id) || this.isReplaced(write)) {
        continue;
      }
      if (!inLog.has(id)) fail('stored means kept', `${id} is not in the log`);
      if (!rowOf.has(id))
        fail('stored means kept', `${id} is in the log and not in \`statebloom_intents\``);
    }

    const shown = { comments: new Map<string, Shown>(), tasks: new Map<string, Shown>() };
    for (const table of TABLES) {
      for (const row of await this.read(this.engine, table)) shown[table].set(row.id, row);
    }
    const isGone = (entity: Entity): boolean =>
      this.revoked.has(entity.project) && !this.isOrphan(entity);
    for (const entity of this.entities.values()) {
      if (!isGone(entity)) continue;
      const id = String(this.idOf(entity.table, entity.n));
      const { rows } = await this.engine.query(`SELECT id FROM ${entity.table} WHERE id = $1`, [
        this.idOf(entity.table, entity.n),
      ]);
      const isRead =
        rows.length > 0 ||
        shown[entity.table].has(id) ||
        this.coordinator.project(entity.table, this.entityId(entity)) !== undefined ||
        (!this.behind.has(entity.table) &&
          this.windows.get(entity.table)?.some((it) => it.id === id) === true);
      if (isRead) fail('revoked means gone', `the row of ${keyOf(entity)} is still read`);
    }
    for (const id of new Set([...inLog.keys(), ...rowOf.keys(), ...conflicts, ...refused])) {
      if (isGone(this.writeOf(id).entity)) fail('revoked means gone', `${id} is still held`);
    }

    for (const { id, status } of log.intents) {
      if (status === 'confirmed' && !this.applied.has(id)) {
        fail('no silent overwrite', `${id} is confirmed, and the server never accepted it`);
      }
    }
    for (const [id, type] of this.answered) {
      const status = inLog.get(id)?.status;
      const isOpen = status === 'queued' || status === 'pending'; // the answer was not stored
      const isListed = (type === 'conflict' ? conflicts : refused).has(id);
      if (!isListed && !isOpen && this.writeOf(id).removed === undefined) {
        fail(
          'no silent overwrite',
          `the server answered ${id} with a ${type}, and it is not listed`
        );
      }
    }

    const isFaulty = this.faults.some((it) => it.shape !== undefined);
    if (this.outstanding.length > 0 || this.unanswerable.length > 0 || isFaulty) return;
    const differ = (what: string, one: string, other: string): void => {
      if (one !== other) fail('one answer everywhere', `${what}: [${one}] and [${other}]`);
    };
    const open = (status: string): string => (status === 'queued' ? 'pending' : status);
    differ(
      'the log and `statebloom_intents`',
      sorted(log.intents.map((it) => `${it.id} ${open(it.status)}`)),
      sorted(stored.map((it) => `${it.id} ${open(it.status)}`))
    );
    const rejected = stored.filter((it) => it.status === 'rejected');
    differ(
      '`listConflicts` and `statebloom_intents`',
      sorted(conflicts),
      sorted(rejected.filter((it) => it.has_conflict).map((it) => it.id))
    );
    differ(
      '`listRejects` and `statebloom_intents`',
      sorted(refused),
      sorted(rejected.filter((it) => !it.has_conflict).map((it) => it.id))
    );
    const { pending } = this.coordinator.syncState();
    differ('the pending writes the page was told of', String(this.pendingAtPage), String(pending));
    differ(
      'the list of writes a projection shows and the log',
      sorted((this.windows.get('writes') ?? []).map((it) => `${it.id} ${it.title}`)),
      sorted(log.intents.map((it) => `${it.id} ${it.status}`))
    );
    const lineOf = ({ id, note, title }: Shown): string => JSON.stringify([id, title, note]);
    for (const table of TABLES) {
      const projected: Shown[] = [];
      for (const entity of this.entities.values()) {
        if (entity.table !== table) continue;
        const it = this.coordinator.project(table, this.entityId(entity))?.value;
        if (it === undefined) continue;
        const { note = null, title = null } = it;
        projected.push({ id: String(this.idOf(table, entity.n)), note, title });
      }
      const read = sorted([...shown[table].values()].map(lineOf));
      differ(`\`project\` and a query of ${table}`, sorted(projected.map(lineOf)), read);
      if (this.behind.has(table)) continue;
      const window = (this.windows.get(table) ?? []).map(lineOf);
      differ(`the open subscription and a query of ${table}`, sorted(window), read);
    }
  }

  // The sequence.

  /** A revocation may have taken comments of the other project, which only a snapshot brings back. */
  private lacksComments = false;
  private readonly refusedRevocations = new Set<Project | 'workspace'>();

  /** Boots the store and syncs two projects, with two tasks each and a comment on every task. */
  private async boot(): Promise<void> {
    const workspaceId = asWorkspaceId(WORKSPACE);
    await this.ask({ kind: 'boot', userId: 'user-a', workspaceId });
    for (const projection of ['coordinator', 'writes', ...TABLES]) {
      await this.ask({ kind: 'subscribe', params: {}, projection, subscriptionId: projection });
    }
    await this.ask({ kind: 'subscribeSyncState', subscriptionId: 'state' });
    const projects = PROJECTS.map((it): RowChange => ({
      op: 'upsert',
      row: { id: this.idOf('projects', it), revision: 1, workspace_id: WORKSPACE },
    }));
    await this.ask({ changes: projects, kind: 'sync', table: 'projects' });
    const row = (entity: Entity): void => {
      this.add(entity);
      this.save({ ...entity, note: null, revision: 1, title: `${keyOf(entity)}` });
    };
    for (const n of [1, 2, 3, 4]) row({ n, project: n < 3 ? 1 : 2, table: 'tasks' });
    // Comment n is on another task than task n, so that equal ids mean different projects.
    for (const n of [1, 2, 3, 4]) {
      const task = (n % 4) + 1;
      row({ n, project: task < 3 ? 1 : 2, table: 'comments', task });
    }
    for (const table of TABLES) this.deliver(table, 'snapshot', false, false);
    await this.rest();
    await this.check();
  }

  private act(action: Action): boolean {
    switch (action.kind) {
      case 'answer':
        return this.answer(action.verdict);
      case 'connection':
        return this.connect(action.isUp);
      case 'fault': {
        const { after, at, isLasting } = action;
        this.faults.push({ after, at: at === undefined ? at : STATEMENTS[at], isLasting });
        return true;
      }
      case 'revoke':
        return this.revoke(action.scope);
      case 'settle':
        return this.settle(action.pick, action.choice);
      case 'sync': {
        const { foreign, isRepeated, isSplit, pick, table, what } = action;
        const rows = this.rowsOf(table);
        if (foreign !== 'none') this.changeByAnother(rows[pick % rows.length], foreign);
        return this.deliver(table, what, isSplit, isRepeated);
      }
      case 'write':
        return this.write(action);
    }
  }

  private async play(actions: ReadonlyArray<Action>): Promise<void> {
    let isAtRest = true;
    for (const [index, action] of actions.entries()) {
      this.step = `action ${index + 1}, ${JSON.stringify(action)}`;
      const isAlone = isAtRest && action.overlaps !== true && action.kind === 'revoke';
      const without =
        action.kind === 'revoke' && action.scope !== 'workspace' ? [action.scope] : PROJECTS;
      const before = isAlone ? await this.others(without) : '';
      if (this.act(action)) this.coverage.actions[action.kind] += 1;
      isAtRest = action.overlaps !== true;
      if (!isAtRest) continue;
      await this.rest();
      if (isAlone && (await this.others(without)) !== before) {
        const found = 'the store holds other rows or writes of the rest than before';
        throw new Violation('a revocation removes nothing else', found, this.step);
      }
      await this.check();
    }
  }

  /** The connection is back and nothing fails: every write gets its answer and the feed catches up. */
  private async finish(): Promise<void> {
    this.step = 'the end, with the connection back';
    await this.rest();
    this.faults = [];
    const isOpen = (): boolean =>
      this.coordinator.syncState().pending > 0 || this.refusedRevocations.size > 0;
    for (let round = 0; round < 40 && (round === 0 || isOpen()); round += 1) {
      while (this.answer('judge'));
      for (const scope of this.refusedRevocations) this.revoke(scope);
      for (const { intentId, reason } of this.coordinator.listRejects()) {
        if (reason === 'unanswered') void this.ask({ intentId, kind: 'retryUnanswered' });
      }
      this.connect(true);
      await this.rest();
      await this.check();
    }
    const { pending } = this.coordinator.syncState();
    if (pending > 0) {
      throw new Violation('unsent writes get sent', `${pending} still wait`, this.step);
    }
    // The page starts the feed again after a revocation. Here it does so at the end alone, so that the
    // sequence also delivers changes to a table that waits for a snapshot.
    if (this.lacksComments) this.feeds.comments.isBroken = true;
    for (const table of TABLES) {
      const feed = this.feeds[table];
      feed.isBroken ||= feed.hasUnanswered;
      while (feed.isBroken || feed.rest.length + feed.events.length > 0) {
        this.deliver(table, 'changes', false, false);
        await this.rest();
      }
      await this.ask({ end: 1, kind: 'setWindow', start: 0, subscriptionId: table });
      this.behind.delete(table);
    }
    await this.rest();
    await this.check();
    for (const entity of this.entities.values()) {
      if (this.revoked.has(entity.project)) continue;
      const row = this.server.get(keyOf(entity));
      const held = this.coordinator.project(entity.table, this.entityId(entity));
      const atServer = JSON.stringify(row && [row.title, row.note, row.revision]);
      const here = JSON.stringify(held && [held.value.title, held.value.note, held.revision]);
      if (atServer !== here || held?.optimistic === true) {
        const found = `${keyOf(entity)} is ${atServer} at the server and ${here} here`;
        throw new Violation('one answer everywhere', found, this.step);
      }
    }
  }

  async run(actions: ReadonlyArray<Action>): Promise<void> {
    try {
      await this.boot();
      await this.play(actions);
      await this.finish();
      await this.ask({ kind: 'dispose' });
    } finally {
      this.isClosed = true;
      for (const { reject } of [...this.outstanding, ...this.unanswerable]) {
        reject(new Error('the sequence is over'));
      }
      await this.engine.query('SELECT 1');
      await new Promise((resolve) => setImmediate(resolve));
    }
  }
}

/** Plays `sequence` and rejects with a {@link Violation} when an invariant does not hold. */
export async function playSequence(
  { actions, ids }: Sequence,
  options: PlayOptions = {}
): Promise<void> {
  const engine = await (shared ??= openEngine());
  await engine.exec('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await new Run(engine, ids, options).run(actions);
}
