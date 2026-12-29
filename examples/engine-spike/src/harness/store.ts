// One engine's store, driven by the messages a page sends its worker. Nothing here knows the engine.
import { asWorkspaceId } from '@statebloom/core';
import {
  createDispatchingSubmitPort,
  createHttpIntentSubmitPort,
  type EntityMutationAdapter,
  type ProjectionDefinition,
  type ProjectionDelta,
  type WireNewIntent,
} from '@statebloom/store';
import type { StoreBackend } from '@statebloom/store/internal';
import {
  createStoreCore,
  runStoreCore,
  type PgliteEngine,
  type StoreEvent,
  type StoreRequest,
} from '@statebloom/store/worker';
import { bookmarkAdapter } from 'reference-consumer/dist/bookmark-app.js';
import { type Params, PROJECTIONS, type ProjectionName } from '../projection-types';
import { SCHEMA, TABLES, type SpikeTable } from '../schema';
import { Server, WORKSPACE } from './server';

export type Rows = ReadonlyArray<object>;

export interface EngineVersion {
  readonly backend?: StoreBackend;
  /** The rows of a query made now, for an engine whose store keeps a live one. */
  readonly fresh?: (engine: PgliteEngine, name: ProjectionName, params: Params) => Promise<Rows>;
  readonly name: string;
  readonly openEngine?: () => Promise<PgliteEngine>;
  readonly projections: ReadonlyArray<ProjectionDefinition<Params, object>>;
}

const noteAdapter: EntityMutationAdapter = {
  ...bookmarkAdapter,
  createPath: (workspaceId) => `/api/v1/workspaces/${workspaceId}/notes`,
  updatePath: (workspaceId, id) => `/api/v1/workspaces/${workspaceId}/notes/${id}`,
};

type Answer = StoreEvent & { requestId?: string };
type WithoutId<R> = R extends unknown ? Omit<R, 'requestId'> : never;

export class DrivenStore {
  readonly server = new Server();
  readonly version: EngineVersion;
  #engine: PgliteEngine | undefined;
  #next = 0;
  readonly #post: (request: StoreRequest) => void;
  readonly #waiting = new Map<string, (event: Answer) => void>();
  /** The window of each live subscription, made of the deltas a page gets. */
  readonly #windows = new Map<string, object[]>();

  constructor(version: EngineVersion) {
    this.version = version;
    const { backend, projections } = version;
    const workspaceId = asWorkspaceId(WORKSPACE);
    const { send } = this.server;
    const port = (mutation: EntityMutationAdapter) =>
      createHttpIntentSubmitPort<object>({ mutation, send, workspaceId });
    this.#post = runStoreCore(
      createStoreCore<object, SpikeTable>({
        ...(backend && { backend }),
        ...(version.openEngine && {
          openEngine: async () => (this.#engine = await version.openEngine?.()) as PgliteEngine,
        }),
        projections: projections as never,
        schema: SCHEMA,
        scheduleRetry: () => {}, // a step of the sequence flushes, and no clock does
        showRawIds: true,
        submit: () => createDispatchingSubmitPort(port(bookmarkAdapter), { notes: port(noteAdapter) }),
        tables: TABLES,
      }),
      (event) => this.#on(structuredClone(event))
    );
  }

  #on(event: Answer): void {
    if (event.kind === 'delta' && event.delta !== undefined) {
      const { delta, subscriptionId } = event;
      this.#windows.set(subscriptionId, applied(this.#windows.get(subscriptionId) ?? [], delta));
    }
    const { requestId } = event;
    if (requestId === undefined) return;
    this.#waiting.get(requestId)?.(event);
    this.#waiting.delete(requestId);
  }

  /** The open engine, for a query of a test's own. */
  get engine(): PgliteEngine {
    if (this.#engine === undefined) throw new Error(`${this.version.name} is not open`);
    return this.#engine;
  }

  ask(request: WithoutId<StoreRequest>): Promise<Answer> {
    const requestId = `r${(this.#next += 1)}`;
    return new Promise((resolve) => {
      this.#waiting.set(requestId, resolve);
      this.#post(structuredClone({ ...request, requestId }) as StoreRequest);
    });
  }

  async open(params: Params): Promise<void> {
    const answer = await this.ask({
      kind: 'boot',
      userId: 'user',
      workspaceId: asWorkspaceId(WORKSPACE),
    });
    if (answer.kind !== 'ready') throw new Error(`${this.version.name}: ${JSON.stringify(answer)}`);
    for (const projection of PROJECTIONS) {
      await this.ask({ kind: 'subscribe', params, projection, subscriptionId: projection });
    }
  }

  /** Whether the store took the write. */
  async emit(spec: WireNewIntent): Promise<string> {
    return (await this.ask({ kind: 'emit', spec })).kind;
  }

  live(name: ProjectionName): Rows {
    return this.#windows.get(name) ?? [];
  }

  /** The rows of `name` read once. */
  async read(name: ProjectionName, params: Params): Promise<Rows> {
    const subscriptionId = `once${(this.#next += 1)}`;
    const answer = await this.ask({ kind: 'subscribe', params, projection: name, subscriptionId });
    await this.ask({ kind: 'unsubscribe', subscriptionId });
    const rows = this.#windows.get(subscriptionId);
    this.#windows.delete(subscriptionId);
    if (rows === undefined) throw new Error(`${this.version.name} ${name}: ${JSON.stringify(answer)}`);
    return rows;
  }

  async fresh(name: ProjectionName, params: Params): Promise<Rows | undefined> {
    return this.#engine && this.version.fresh?.(this.#engine, name, params);
  }

  async syncState() {
    const answer = await this.ask({ kind: 'subscribeSyncState', subscriptionId: 'state' });
    await this.ask({ kind: 'unsubscribeSyncState', subscriptionId: 'state' });
    if (answer.kind !== 'syncState') throw new Error(answer.kind);
    return answer.state;
  }

  async close(): Promise<void> {
    await this.ask({ kind: 'dispose' });
  }
}

function applied(rows: object[], delta: ProjectionDelta<unknown>): object[] {
  if (delta.type === 'reset') return [...delta.result.rows] as object[];
  if (delta.type !== 'patch') return rows;
  const next = [...rows];
  for (const { pos, row } of delta.changes) next[pos] = row as object;
  return next;
}
