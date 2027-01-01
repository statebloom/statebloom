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
/** Null for a task in no project, and the comments on it. */
type Home = Project | null;

/** The form of the ids. Integers are equal in different tables. A UUID is unique, as revoke-conflicts.ts says. */
export type IdScheme = 'integer' | 'uuid';

/**
 * One action. `overlaps`: the next one starts before the store has come to rest. `during`: it starts when an
 * action after it makes the store run the next statement that matches STATEMENTS[`during`], in the middle of
 * that step. One whose statement did not come before the store rests again is left out.
 */
export type Action = { readonly during?: number; readonly overlaps?: boolean } & (
  | {
      /**
       * `judge`: by the revisions. `overtaken`: another client changes the row first. `refuse`: the server
       * applies nothing. `busy` and `limited`: a 503 and a 429. `lost`: it applies the write and the answer
       * does not arrive. `unheard`: the request does not arrive. `blank`: it judges the write, and `submit`
       * resolves without saying how.
       */
      readonly kind: 'answer';
      readonly verdict:
        | 'blank'
        | 'busy'
        | 'judge'
        | 'limited'
        | 'lost'
        | 'overtaken'
        | 'refuse'
        | 'unheard';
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
      /**
       * What another client does to row number `pick` before the batch is read. `remake`: deletes it, unless
       * it is deleted already, and makes a row with its id again, whose revision is one higher. `restart`:
       * the same at revision 1, where the store promises to tell the two rows apart: see `mayRestart`.
       * `claim`: makes a task with the id of a create of the page that the server refused or has not
       * received, and a comment on it.
       */
      readonly foreign: 'claim' | 'delete' | 'edit' | 'none' | 'remake' | 'restart';
      readonly isRepeated: boolean;
      /** In two batches: the second comes with the next `sync` of the table. */
      readonly isSplit: boolean;
      readonly kind: 'sync';
      readonly pick: number;
      readonly table: Table;
      readonly what: 'changes' | 'snapshot';
    }
  | {
      readonly field: 'both' | 'note' | 'title';
      /**
       * The page makes it on what it shows now, and the store receives it after the next action, of which the
       * page has not heard.
       */
      readonly isLate?: boolean;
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
  /**
   * A task also refers to another task, in a column with the name of the key of a comment, and some tasks are
   * in no project.
   */
  readonly isCrossed?: boolean;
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
  actions: {
    answer: 0,
    blank: 0,
    claim: 0,
    connection: 0,
    crossed: 0,
    droppedCreate: 0,
    during: 0,
    failedEmit: 0,
    fault: 0,
    heldConflict: 0,
    late: 0,
    refusedParent: 0,
    remake: 0,
    restart: 0,
    revoke: 0,
    settle: 0,
    sync: 0,
    write: 0,
  },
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
  project_id?: number | string | null;
  task_id?: number | string | null;
  title?: string;
  workspace_id?: string;
}

/** An entity by its table and number; its id is that number in the scheme of the sequence. */
interface Entity {
  readonly n: number;
  /** The task a task refers to, which says nothing of its project. */
  readonly names?: number;
  readonly project: Home;
  readonly table: Table;
  /** The number of a comment's task. */
  readonly task?: number;
}
interface ServerRow extends Entity {
  readonly note: string | null;
  readonly revision: number;
  /** When another client changed it last, by the clock of the model. */
  readonly stamp: number;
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
  /** The conflict whose own change the user kept with it. */
  readonly answers: IntentId | undefined;
  readonly change: Fields;
  readonly entity: Entity;
  readonly id: IntentId;
  isSent: boolean;
  /** Its `emit` resolved. */
  isStored: boolean;
  /** The revision the page made it on. */
  readonly madeOn: number;
  readonly op: 'create' | 'delete' | 'update';
  /** What the sequence did to it. */
  removed?: 'dropped' | 'revoked';
  /** The last change of another client to the row that the page could see then. */
  readonly seen: number;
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
  // A dropped create, and the writes that need its row.
  /^WITH change0 AS \(UPDATE .* DELETE FROM statebloom_intents/,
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
    // The writes refused with a create, with or without a row to list them with.
    .replaceAll(
      /, change\d+ AS \(UPDATE statebloom_intents SET status = \$(?:, conflict_snapshot = \$::jsonb)? WHERE id = ANY\(\$\)\)/g,
      ''
    )
    .replace(
      /^(WITH .*\) UPDATE statebloom_intents SET status = \$), conflict_snapshot = \$::jsonb/,
      '$1'
    )
    .replace(
      /^(WITH change0 AS \(UPDATE statebloom_intents SET status = \$), conflict_snapshot = \$::jsonb(.* DELETE FROM)/,
      '$1$2'
    )
    .trim();

function schemaOf(ids: IdScheme, isCrossed: boolean) {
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
  project_id ${type}${isCrossed ? `,\n  task_id ${type}` : ' NOT NULL'}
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
  /** The writes the page was told of as conflicts, with those that were not sent. */
  private readonly conflicted = new Set<IntentId>();
  private chores = 0;
  private coordinator!: WritePathCoordinator<Fields, Table>;
  private readonly due: (() => void)[] = [];
  /**
   * Tasks that another client made with the id of a create of the page, and the page's comments on them. The
   * page meant one project and the server's row is of another, so what a revocation of either takes of the
   * page's own writes depends on what has arrived. The server's rows are held to their project.
   */
  private readonly claimed = new Set<string>();
  /** Counts the changes at the server. */
  private clock = 0;
  /** The rows the server has deleted, as they were. */
  private readonly dead = new Map<string, ServerRow>();
  /** The entities of which the store was last told that they are deleted, with the time of the delete. */
  private readonly died = new Map<string, number>();
  /** The writes confirmed on a row that was deleted, once the store has the new row. */
  private readonly outlived = new Set<IntentId>();
  /** When the server applied a write. */
  private readonly appliedAt = new Map<IntentId, number>();
  /** The `stamp` of the row in an upsert, or the time of a delete. */
  private readonly timeOf = new WeakMap<RowChange, number>();
  /** The newest `stamp` the page could see of an entity: in a batch or a conflict. */
  private readonly seen = new Map<string, number>();
  /** The revisions of a row that another client made. */
  private readonly theirs = new Map<string, Set<number>>();
  /** The actions that wait for a statement: see `during`. */
  private waiting: { readonly at: RegExp; readonly run: () => void }[] = [];
  private isInWindow = false;
  private readonly entities = new Map<string, Entity>();
  private faults: { after: number; at: RegExp | undefined; isLasting: boolean; shape?: string }[] =
    [];
  private readonly feeds: Record<Table, Feed> = {
    comments: { events: [], hasUnanswered: false, isBroken: false, rest: [], seen: new Set() },
    tasks: { events: [], hasUnanswered: false, isBroken: false, rest: [], seen: new Set() },
  };
  private readonly handle: (req: StoreRequest) => void;
  /** The writes of the page that the store receives after the next action: see `isLate`. */
  private late: (() => void)[] = [];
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
  private readonly revoked = new Set<Home>();
  private readonly revoking = new Set<Home>();
  private readonly server = new Map<string, ServerRow>();
  private step = 'the boot';
  /** Subscriptions whose last query failed: the page keeps an older window until the next change. */
  private readonly behind = new Set<string>();
  private readonly windows = new Map<string, Shown[]>();
  private readonly writes = new Map<IntentId, Written>();

  private readonly engine: PgliteEngine;
  private readonly ids: IdScheme;
  private readonly isCrossed: boolean;
  private readonly homes: ReadonlyArray<Home>;
  private readonly coverage: Coverage;
  private readonly defect: Defect;

  constructor(
    engine: PgliteEngine,
    { ids, isCrossed = false }: Omit<Sequence, 'actions'>,
    { coverage = emptyCoverage(), defect = {} }: PlayOptions
  ) {
    this.engine = engine;
    this.ids = ids;
    this.isCrossed = isCrossed;
    this.homes = isCrossed ? [...PROJECTS, null] : PROJECTS;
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
      schema: schemaOf(ids, isCrossed),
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
        columns: this.isCrossed ? [...columns, 'task_id'] : columns,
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
    const due = this.waiting.filter(({ at }) => at.test(shape));
    if (due.length > 0) {
      this.waiting = this.waiting.filter((it) => !due.includes(it));
      this.isInWindow = true;
      for (const { run } of due) run();
      this.isInWindow = false;
    }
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
    if (event.kind === 'syncState') {
      this.pendingAtPage = event.state.pending;
      for (const { intentId } of event.state.conflicts) this.conflicted.add(intentId);
    }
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
      if (this.claimed.has(keyOf({ n, table }))) continue;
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
    names,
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
        ? this.taskFields(project, names)
        : { task_id: this.idOf('tasks', task ?? 0) }),
    };
  }

  /** What a task says of its project and of the task it refers to. */
  private taskFields(project: Home, names: number | undefined): Fields {
    return {
      project_id: project === null ? null : this.idOf('projects', project),
      ...(this.isCrossed && { task_id: names === undefined ? null : this.idOf('tasks', names) }),
    };
  }

  private upsertOf(row: ServerRow): RowChange {
    const change: RowChange = { op: 'upsert', row: this.syncedRow(row) };
    this.timeOf.set(change, row.stamp);
    return change;
  }

  private save(row: ServerRow): void {
    this.server.set(keyOf(row), row);
    this.dead.delete(keyOf(row));
    this.feeds[row.table].events.push(this.upsertOf(row));
  }

  /** Saves a row as another client left it. */
  private saveTheirs(row: Omit<ServerRow, 'stamp' | 'title'>): void {
    const title = `theirs ${(this.nextId += 1)}`;
    this.save({ ...row, stamp: (this.clock += 1), title });
    const revisions = this.theirs.get(keyOf(row)) ?? new Set();
    this.theirs.set(keyOf(row), revisions.add(row.revision));
  }

  private erase(row: ServerRow): void {
    this.server.delete(keyOf(row));
    this.dead.set(keyOf(row), row);
    const change: RowChange = { key: { id: this.idOf(row.table, row.n) }, op: 'delete' };
    this.timeOf.set(change, (this.clock += 1));
    this.feeds[row.table].events.push(change);
    if (row.table === 'comments') return;
    for (const it of this.server.values()) if (it.task === row.n) this.erase(it);
  }

  /** Judges a write by its revision, and applies it when it is right. */
  private judge({ id }: Intent<Partial<Fields>>, expectedRevision: number): ServerResult<Fields> {
    const written = this.writeOf(id);
    const { change, op } = written;
    // The page's word counts for its own create, and the server's for a row it has.
    const entity = op === 'create' ? written.entity : this.current(written.entity);
    const again = this.applied.get(id);
    if (again !== undefined)
      return { rebaseSiblings: op !== 'delete', serverRevision: again, kind: 'ack' };
    const row = this.server.get(keyOf(entity));
    const parent =
      entity.task === undefined
        ? undefined
        : this.server.get(keyOf({ n: entity.task, table: 'tasks' }));
    const { project } = row ?? parent ?? entity;
    if (this.revoking.has(project)) return { kind: 'reject' };
    const accept = (revision: number): ServerResult<Fields> => {
      this.applied.set(id, revision);
      this.appliedAt.set(id, (this.clock += 1));
      return { rebaseSiblings: op !== 'delete', serverRevision: revision, kind: 'ack' };
    };
    if (op === 'create') {
      const hasParent = entity.task === undefined || parent !== undefined;
      if (row !== undefined || !hasParent) return { kind: 'reject' };
      const { note = null, title = '' } = change;
      this.house(entity, project);
      this.save({ ...entity, note, project, revision: 1, stamp: 0, title });
      return accept(1);
    }
    if (row === undefined)
      return op === 'delete' ? accept(expectedRevision + 1) : { kind: 'reject' };
    if (row.revision !== expectedRevision) {
      this.see(keyOf(row), row.stamp);
      return {
        serverRevision: row.revision,
        serverValue: this.syncedRow(row) as Fields,
        kind: 'conflict',
      };
    }
    const theirs = [...(this.theirs.get(keyOf(row)) ?? [])];
    const isUnseen =
      row.stamp > written.seen ||
      theirs.some((it) => it > written.madeOn && it <= expectedRevision);
    if (isUnseen) {
      const found = `${id} overwrote a change of another client that the page had not seen`;
      this.found ??= ['no silent overwrite', found];
    }
    if (this.lacksChoice(written)) {
      const found = `${id} changed a row of another client that the user had not chosen to`;
      this.found ??= ['no silent overwrite', found];
    }
    if (op === 'delete') this.erase(row);
    else {
      const { note = row.note, title = row.title } = change;
      this.save({ ...row, note, revision: row.revision + 1, title });
    }
    return accept(expectedRevision + 1);
  }

  /**
   * Whether a write the server accepts was made on the row of a create that the server refused, while the
   * refusal is still listed, and answers no conflict. The row it changes is then another client's.
   */
  private lacksChoice({ answers, entity, madeOn, op }: Written): boolean {
    if (op === 'create' || madeOn !== 1 || answers !== undefined) return false;
    const creates = [...this.writes.values()].filter(
      (it) => it.op === 'create' && keyOf(it.entity) === keyOf(entity)
    );
    return (
      creates.some((it) => this.answered.has(it.id) && it.removed === undefined) &&
      creates.every((it) => !this.applied.has(it.id))
    );
  }

  /** What the page can know of the last change of another client to a row. */
  private see(key: string, stamp: number): void {
    this.seen.set(key, Math.max(stamp, this.seen.get(key) ?? 0));
  }

  /** The entity as it is now: another client may have made its row in another project. */
  private current(entity: Entity): Entity {
    return this.entities.get(keyOf(entity)) ?? entity;
  }

  /** Puts an entity, and the comments on a task, in `project`. */
  private house(entity: Entity, project: Home): void {
    this.add({ ...entity, project });
    if (entity.table === 'comments') return;
    for (const it of this.entities.values()) if (it.task === entity.n) this.add({ ...it, project });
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
    if (this.isGone(written)) this.found = ['revoked means gone', `${write.id} was sent`];
    const isRefused = this.coordinator
      .listRejects()
      .some((it) => it.reason === 'refused' && it.intentId === write.id);
    if (isRefused) {
      this.found = ['one answer everywhere', `${write.id} is listed as refused, and was sent`];
    }
    if (this.coordinator.listConflicts().some((it) => it.intentId === write.id)) {
      this.found = ['no silent overwrite', `${write.id} is listed as a conflict, and was sent`];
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
    if (verdict === 'blank') {
      if (decided === undefined) this.judge(write, write.expectedRevision);
      resolve(undefined as unknown as ServerResult<Fields>); // as a port without types may do
      this.coverage.actions.blank += 1;
      return true;
    }
    const isRefused = verdict === 'refuse' && !this.applied.has(write.id);
    if (isRefused && this.isInWindow && entity.table === 'tasks' && write.op === 'create') {
      const { intents } = this.coordinator.snapshot();
      const isParent = intents.some(
        (it) => it.status === 'queued' && this.writeOf(it.id).entity.task === entity.n
      );
      if (isParent) this.coverage.actions.refusedParent += 1;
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
    else this.saveTheirs({ ...row, revision: row.revision + 1 });
  }

  /** Another client deletes a row, unless it is deleted already, and makes one with its id again. */
  private remake(table: Table, pick: number, isRestart: boolean): void {
    const dead = [...this.dead.values()].filter(
      (it) =>
        it.table === table &&
        !this.revoking.has(it.project) &&
        (it.task === undefined || this.server.has(keyOf({ n: it.task, table: 'tasks' })))
    );
    const rows = [...this.rowsOf(table), ...dead];
    const row = rows.at(pick % rows.length);
    if (row === undefined) return;
    const key = keyOf(row);
    if (this.server.has(key)) this.erase(row);
    const isFirst = isRestart && this.mayRestart(row);
    if (isFirst) this.theirs.delete(key);
    this.saveTheirs({ ...row, note: null, revision: isFirst ? 1 : row.revision + 1 });
    this.coverage.actions[isFirst ? 'restart' : 'remake'] += 1;
  }

  /**
   * Whether the store can tell a new row at revision 1 from the old one. The README asks for revisions that
   * keep rising, since a snapshot does not say that there was a delete, nor does the late answer to a write
   * that it was made on the old row. So the feed has to deliver the delete, and every write has its answer.
   */
  private mayRestart(entity: Entity): boolean {
    const feed = this.feeds[entity.table];
    return (
      this.chores + this.requests.size + this.faults.length === 0 &&
      this.waiting.length + this.late.length === 0 &&
      !feed.isBroken &&
      feed.rest.length === 0 &&
      !this.lacksComments &&
      this.coordinator
        .snapshot()
        .intents.every(
          ({ id, status }) =>
            status === 'confirmed' || keyOf(this.writeOf(id).entity) !== keyOf(entity)
        )
    );
  }

  /** Another client makes a task with the id of a create that the server does not have, and a comment on it. */
  private claim(pick: number): void {
    const open = [...this.writes.values()].filter(({ entity, isStored, op }) => {
      const key = keyOf(entity);
      const isFree = !this.server.has(key) && !this.dead.has(key) && !this.claimed.has(key);
      return op === 'create' && entity.table === 'tasks' && isStored && isFree;
    });
    const n = open.at(pick % open.length)?.entity.n;
    const homes = this.homes.filter((it) => !this.revoking.has(it));
    const project = homes.at(pick % homes.length);
    if (n === undefined || project === undefined) return;
    const task: Entity = { n, project, table: 'tasks' };
    this.claimed.add(keyOf(task));
    for (const it of this.entities.values()) if (it.task === n) this.claimed.add(keyOf(it));
    this.house(task, project);
    this.orphans.add(keyOf(task)); // until the row arrives
    const comment: Entity = { n: this.entities.size + 1, project, table: 'comments', task: n };
    for (const it of [task, this.add(comment)]) this.saveTheirs({ ...it, note: null, revision: 1 });
    this.coverage.actions.claim += 1;
  }

  /** Whether nothing of a write may be left: a revocation that has resolved was to take it. */
  private isGone({ entity, op }: Written): boolean {
    const isRevoked = this.claimed.has(keyOf(entity))
      ? this.homes.every((it) => this.revoked.has(it))
      : this.revoked.has(entity.project);
    // A create says itself which project it is of.
    return isRevoked && (op === 'create' || !this.isOrphan(entity));
  }

  /** Whether the server's row of the entity names a task that a revocation of `projects` may take. */
  private namesAny({ names, task }: Entity, projects: ReadonlySet<Home>): boolean {
    const named = names ?? task;
    if (named === undefined) return false;
    const key = keyOf({ n: named, table: 'tasks' });
    const project = this.entities.get(key)?.project;
    return this.claimed.has(key) || (project !== undefined && projects.has(project));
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
    else if (what === 'changes') {
      const { length } = feed.events;
      batch = feed.events.splice(0, isSplit ? Math.ceil(length / 2) : length);
    } else {
      feed.events = [];
      const rows = this.rowsOf(table).map((row) => this.upsertOf(row));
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
      else {
        feed.seen.add(keyOf(entity));
        this.see(keyOf(entity), this.timeOf.get(it) ?? 0);
      }
    }
    if (batch.length === 0) return false;
    // Each delivery is judged by its own answer: the store may take one of a batch sent twice and not the other.
    const send = async (): Promise<void> => {
      const outlived = this.outlivedBy(table, batch);
      if (!(await this.ask({ changes: batch, kind: 'sync', table }))) {
        feed.isBroken = true;
        return;
      }
      for (const id of outlived) this.outlived.add(id);
      // Its last word on a row counts, whatever a batch before it, stored meanwhile, said.
      for (const key of omitted) this.orphans.add(key);
      for (const it of batch) {
        const entity = this.entityOfChange(table, it);
        if (entity === undefined) continue;
        const key = keyOf(entity);
        if (it.op === 'delete') {
          this.orphans.add(key);
          this.died.set(key, this.timeOf.get(it) ?? 0);
        } else {
          this.orphans.delete(key);
          this.died.delete(key);
        }
      }
    };
    for (let times = isRepeated ? 2 : 1; times > 0; times -= 1) this.chore(send);
    return true;
  }

  /** The confirmed writes in the log that were made on a row `batch` replaces with a new one of its id. */
  private outlivedBy(table: Table, batch: ReadonlyArray<RowChange>): IntentId[] {
    const died = new Map(this.died);
    const remade = new Map<string, number>();
    for (const it of batch) {
      const entity = this.entityOfChange(table, it);
      if (entity === undefined) continue;
      const key = keyOf(entity);
      const time = died.get(key);
      if (it.op === 'delete') died.set(key, this.timeOf.get(it) ?? 0);
      else if (time !== undefined) remade.set(key, time);
    }
    if (remade.size === 0) return [];
    return this.coordinator
      .snapshot()
      .intents.filter(({ id, status }) => {
        const time = remade.get(keyOf(this.writeOf(id).entity)) ?? 0;
        return status === 'confirmed' && (this.appliedAt.get(id) ?? time) < time;
      })
      .map(({ id }) => id);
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
      const homes = this.homes.filter((it) => !this.revoking.has(it));
      const project = homes.at(pick % this.homes.length);
      if (project === undefined) return undefined;
      // It refers to a task of another project, which must not count for its own.
      const others = this.isCrossed
        ? this.shown('tasks').filter((it) => it.project !== project)
        : [];
      const names = others.at(pick % others.length)?.n;
      return this.add({ n, project, table, ...(names !== undefined && { names }) });
    }
    const tasks = this.shown('tasks');
    const task = tasks.at(pick % tasks.length);
    if (task === undefined) return undefined;
    const comment: Entity = { n, project: task.project, table, task: task.n };
    if (this.claimed.has(keyOf(task))) this.claimed.add(keyOf(comment));
    return this.add(comment);
  }

  /** Emits a write; whether it was stored. */
  private async emit(
    entity: Entity,
    op: Written['op'],
    change: Fields,
    expectedRevision: number,
    {
      answers,
      seen = this.seen.get(keyOf(entity)) ?? 0,
    }: Partial<Pick<Written, 'answers' | 'seen'>> = {}
  ): Promise<boolean> {
    const id = asIntentId(`w${(this.nextId += 1)}`);
    // Every other integer id is spelled in a way that the id column reads and does not print.
    const isRespelled = this.ids === 'integer' && this.nextId % 2 === 0;
    const isInWindow = this.isInWindow;
    const written: Written = {
      answers,
      change,
      entity,
      id,
      isSent: false,
      isStored: false,
      madeOn: expectedRevision,
      op,
      seen,
    };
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
        ...(answers !== undefined && { conflictIntentId: answers }),
      },
    });
    if (isInWindow && !written.isStored) this.coverage.actions.failedEmit += 1;
    if (op === 'create') {
      // The page's create does not say whose the row of a claimed id is.
      if (written.isStored && !this.claimed.has(keyOf(entity))) this.orphans.delete(keyOf(entity));
      else if (!this.isShown(entity)) this.orphans.add(keyOf(entity));
    }
    return written.isStored;
  }

  private write(action: Extract<Action, { kind: 'write' }>): boolean {
    const { field, isLate, isSent, isStale, op, pick, table } = action;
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
      const { names, project, task } = entity;
      change = {
        title: text,
        workspace_id: WORKSPACE,
        ...(task === undefined
          ? this.taskFields(project, names)
          : { task_id: this.idOf('tasks', task) }),
      };
    } else {
      const shown = this.shown(table);
      entity = shown.at(pick % shown.length);
      if (entity === undefined) return false;
      const { revision = 1 } = this.coordinator.project(table, this.entityId(entity)) ?? {};
      expectedRevision = isStale ? Math.max(1, revision - 1) : revision;
      if (op === 'delete') change = {};
    }
    const target = entity;
    const seen = this.seen.get(keyOf(target)) ?? 0;
    const send = (): void => {
      this.chore(
        async () => void (await this.emit(target, op, change, expectedRevision, { seen }))
      );
      if (isSent) void this.ask({ kind: 'flush' });
    };
    if (isLate !== true) send();
    else {
      this.late.push(() => {
        // The page asked for the revocation itself.
        const homes = [target.project, this.current(target).project];
        if (homes.some((it) => this.revoking.has(it))) return;
        this.coverage.actions.late += 1;
        send();
      });
    }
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
    const { change, op } = written;
    // A create made again names the project it named before.
    const entity = op === 'create' ? written.entity : this.current(written.entity);
    const isUnanswered = 'reason' in notice && notice.reason === 'unanswered';
    if (isUnanswered && choice === 'drop' && op === 'create') {
      const isNeeded = this.coordinator.snapshot().intents.some(({ id, status }) => {
        const it = this.writeOf(id).entity;
        const isChild = entity.table === 'tasks' && it.task === entity.n;
        return status === 'queued' && id !== intentId && (isChild || keyOf(it) === keyOf(entity));
      });
      if (isNeeded) this.coverage.actions.droppedCreate += 1;
    }
    if (conflict !== undefined && !written.isSent) this.coverage.actions.heldConflict += 1;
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
        const isStored = await this.emit(entity, op, change, op === 'create' ? 0 : revision, {
          answers: conflict?.intentId,
        });
        if (!isStored) return;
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
    const projects: ReadonlyArray<Home> = scope === 'workspace' ? this.homes : [scope];
    if (projects.every((it) => this.revoked.has(it))) return false;
    // What the server has received it judges before the access ends; the answers arrive later.
    for (const request of this.outstanding) {
      const { write } = request;
      if (!projects.includes(this.current(this.writeOf(write.id).entity).project)) continue;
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
      const taken = new Set<Home>(projects);
      for (const it of this.writes.values()) {
        const isConflict = this.answered.get(it.id) === 'conflict' || this.conflicted.has(it.id);
        // What cannot be attributed to any project goes with every one, as the README says.
        const isLoose =
          this.hasLostRow(it.entity) && (it.entity.table === 'comments' || isConflict);
        const isTaken =
          taken.has(it.entity.project) ||
          this.claimed.has(keyOf(it.entity)) ||
          (isConflict && this.namesAny(it.entity, taken));
        if (isTaken || isLoose) it.removed ??= 'revoked';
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
  private async others(without: ReadonlyArray<Home>): Promise<string> {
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
    const { rows } = await this.engine.query<{
      entity_id: string;
      entity_table: string;
      id: IntentId;
    }>(
      'SELECT id, entity_table, entity_id, op, change, expected_revision, status FROM statebloom_intents ORDER BY id'
    );
    // A conflict goes when the server's row names a task of the project.
    const gone = new Set<Home>(without);
    const conflicted = new Set(conflicts.map((it) => it.intentId));
    const mayGo = (id: IntentId): boolean => {
      const { entity } = this.writeOf(id);
      const isNamed = conflicted.has(id) && this.namesAny(entity, gone);
      return isNamed || this.claimed.has(keyOf(entity));
    };
    found.push(rows.filter((it) => isMine(it.entity_table, it.entity_id) && !mayGo(it.id)));
    for (const list of [conflicts, intents, rejects]) {
      found.push(
        list
          .filter((it) => isMine(it.entityTable, it.entityId))
          .filter((it) => !mayGo('id' in it ? it.id : it.intentId))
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
      else if (isLater && it.isStored && keyOf(it.entity) === keyOf(write.entity)) {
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

    for (const id of this.outlived) {
      if (!inLog.has(id) && !rowOf.has(id)) continue;
      fail('no silent overwrite', `${id} is held over a row made after the one it was made on`);
    }

    const shown = { comments: new Map<string, Shown>(), tasks: new Map<string, Shown>() };
    for (const table of TABLES) {
      for (const row of await this.read(this.engine, table)) shown[table].set(row.id, row);
    }
    for (const entity of this.entities.values()) {
      if (!this.revoked.has(entity.project) || this.isOrphan(entity)) continue;
      const id = String(this.idOf(entity.table, entity.n));
      const { rows } = await this.engine.query(`SELECT id FROM ${entity.table} WHERE id = $1`, [
        this.idOf(entity.table, entity.n),
      ]);
      const isRead =
        shown[entity.table].has(id) ||
        this.coordinator.project(entity.table, this.entityId(entity)) !== undefined ||
        (!this.behind.has(entity.table) &&
          this.windows.get(entity.table)?.some((it) => it.id === id) === true);
      // The page's own create of a claimed id may show, and is of the project the page meant.
      if (rows.length > 0 || (isRead && !this.claimed.has(keyOf(entity)))) {
        fail('revoked means gone', `the row of ${keyOf(entity)} is still read`);
      }
    }
    for (const id of new Set([...inLog.keys(), ...rowOf.keys(), ...conflicts, ...refused])) {
      if (this.isGone(this.writeOf(id))) fail('revoked means gone', `${id} is still held`);
    }

    for (const { id, status } of log.intents) {
      if (status === 'confirmed' && !this.applied.has(id)) {
        fail('no silent overwrite', `${id} is confirmed, and the server never accepted it`);
      }
    }
    for (const [id, type] of this.answered) {
      const status = inLog.get(id)?.status;
      const isOpen = status === 'queued' || status === 'pending'; // the answer was not stored
      // The row of a conflict that names something revoked is not kept, and the write is listed as refused.
      const isListed =
        (type === 'conflict' ? conflicts : refused).has(id) ||
        (refused.has(id) && this.namesAny(this.writeOf(id).entity, this.revoked));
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
      this.save({ ...entity, note: null, revision: 1, stamp: 0, title: `${keyOf(entity)}` });
    };
    for (const n of [1, 2, 3, 4]) {
      const refers = this.isCrossed && n === 3; // a task of project 2 to one of project 1
      row({ n, project: n < 3 ? 1 : 2, table: 'tasks', ...(refers && { names: 1 }) });
    }
    // Comment n is on another task than task n, so that equal ids mean different projects.
    for (const n of [1, 2, 3, 4]) {
      const task = (n % 4) + 1;
      row({ n, project: task < 3 ? 1 : 2, table: 'comments', task });
    }
    if (this.isCrossed) {
      row({ n: 5, project: null, table: 'tasks', names: 1 });
      row({ n: 6, project: null, table: 'tasks' });
      row({ n: 5, project: null, table: 'comments', task: 6 });
      row({ n: 6, project: null, table: 'comments', task: 5 });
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
        if (foreign === 'claim') this.claim(pick);
        else if (foreign === 'remake' || foreign === 'restart') {
          const isRestart = foreign === 'restart' && what === 'changes' && action.overlaps !== true;
          this.remake(table, pick, isRestart);
        } else if (foreign !== 'none') this.changeByAnother(rows.at(pick % rows.length), foreign);
        return this.deliver(table, what, isSplit, isRepeated);
      }
      case 'write':
        return this.write(action);
    }
  }

  /** Does `action`, and counts it when there was something to do. */
  private count(action: Action): void {
    if (!this.act(action)) return;
    const { actions } = this.coverage;
    actions[action.kind] += 1;
    if (this.isInWindow) actions.during += 1;
    if (this.isCrossed && action.kind === 'revoke' && action.scope !== 'workspace') {
      actions.crossed += 1;
    }
  }

  private async play(actions: ReadonlyArray<Action>): Promise<void> {
    let isAtRest = true;
    for (const [index, action] of actions.entries()) {
      const at = action.during === undefined ? undefined : STATEMENTS[action.during];
      if (at !== undefined) {
        this.waiting.push({ at, run: () => this.count(action) });
        continue;
      }
      this.step = `action ${index + 1}, ${JSON.stringify(action)}`;
      const isAlone =
        isAtRest &&
        action.overlaps !== true &&
        action.kind === 'revoke' &&
        this.waiting.length + this.late.length === 0;
      const without =
        action.kind === 'revoke' && action.scope !== 'workspace' ? [action.scope] : this.homes;
      const before = isAlone ? await this.others(without) : '';
      const late = [...this.late];
      this.count(action);
      isAtRest = action.overlaps !== true;
      if (late.length > 0) {
        if (isAtRest) await this.rest();
        this.late = this.late.filter((it) => !late.includes(it));
        for (const send of late) send();
      }
      if (!isAtRest) continue;
      await this.rest();
      this.waiting = [];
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
    this.waiting = [];
    for (const send of this.late.splice(0)) send();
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
  { actions, ...form }: Sequence,
  options: PlayOptions = {}
): Promise<void> {
  const engine = await (shared ??= openEngine());
  await engine.exec('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await new Run(engine, form, options).run(actions);
}
