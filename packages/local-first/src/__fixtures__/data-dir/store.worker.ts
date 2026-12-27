// The store worker of `data-dir.browser.test.ts` and `csp.browser.test.ts`, wired as an
// application's: a store core over a real engine that knows nothing of removing its data directory,
// shared between tabs by `createMultiTabRuntime`, or driven directly when the worker's name has
// `single`. With `online` in it the server answers each write, and its id is posted on the `sent`
// channel. With `commit` it serves `commits.ts` instead of a store. A `block` message stops the whole
// worker for that many milliseconds, without using the processor. The options are in the name
// because PGlite's OPFS chunks import this module by its plain URL: with a query on the worker's,
// that import would run it a second time and replace `onmessage` with an unbooted core's.
import { asEntityId, asIntentId } from '@statebloom/core';
import {
  bootCoordinator,
  ClientSchemaError,
  createBaseTableSink,
  createMultiTabRuntime,
  openEngine,
  revokeWorkspace,
  SchemaDowngradeError,
  StoreOwnerError,
  WasmBlockedError,
  wipeStore,
  type PgliteEngine,
  type StoreCore,
  type StoreEvent,
  type StoreRequest,
  type SyncSink,
  type TabRequest,
  type WritePathCoordinator,
} from '../../internal.js';
import { serveCommit } from './commits.js';

const SCHEMA = {
  entities: { notes: 'id' },
  sql: `CREATE TABLE notes (
  id uuid PRIMARY KEY,
  revision integer NOT NULL,
  title text NOT NULL
);
`,
  version: 1,
};

const options = self.name.split(' ');
const sent = options.includes('online') ? new BroadcastChannel('sent') : undefined;

function createStoreCore(emit: (event: StoreEvent) => void): StoreCore {
  let engine: PgliteEngine | undefined;
  let coordinator: WritePathCoordinator<{ title: string }, string> | undefined;
  let sink: SyncSink | undefined;

  const boot = async (req: Extract<StoreRequest, { kind: 'boot' }>): Promise<void> => {
    engine = await openEngine({ dataDir: req.dataDir });
    coordinator = await bootCoordinator<{ title: string }, string>({
      engine,
      schema: SCHEMA,
      submit: {
        submit: (intent) => {
          if (sent === undefined) return new Promise(() => {}); // offline: stays unsent
          sent.postMessage(intent.id);
          return Promise.resolve({
            type: 'ack',
            serverRevision: intent.expectedRevision + 1,
            rebaseSiblings: true,
          });
        },
      },
      userId: req.userId,
      workspaceId: req.workspaceId,
      ...(req.takeOver === undefined ? {} : { takeOver: req.takeOver }),
    });
    sink = createBaseTableSink(engine, [{ table: 'notes', columns: ['title'] }]);
    emit({ kind: 'ready', timing: { phases: {}, totalMs: 0 }, warm: false });
  };

  return {
    async handle(req) {
      if (req.kind === 'boot') await boot(req);
      else if (req.kind === 'emit' && coordinator) {
        await coordinator.emit({
          ...req.spec,
          id: asIntentId(req.spec.id),
          entityId: asEntityId(req.spec.entityId),
        });
        emit({ kind: 'emitted', intentId: req.spec.id });
      } else if (req.kind === 'sync' && req.syncId !== undefined) {
        await sink?.applyChanges(req.table, req.changes);
        emit({ kind: 'synced', syncId: req.syncId });
      } else if (req.kind === 'evict' && req.requestId !== undefined && engine && coordinator) {
        await revokeWorkspace({
          coordinator,
          engine,
          schema: SCHEMA,
          scopedTables: { notes: null },
          workspaceId: req.scope.workspaceId,
        });
        emit({ kind: 'answered', requestId: req.requestId });
      } else if (req.kind === 'wipe' && engine && coordinator) {
        await wipeStore({ coordinator, engine, schema: SCHEMA });
        await engine.close();
        emit({ kind: 'closed' });
      } else if (req.kind === 'dispose') {
        await engine?.close();
        emit({ kind: 'closed' });
      }
    },
    async dispose() {},
  };
}

const emitToTab = (event: StoreEvent): void => self.postMessage(event);

if (options.includes('commit')) {
  serveCommit();
} else if (options.includes('single')) {
  // As the README's "Content-Security-Policy" shows it.
  const core = createStoreCore(emitToTab);
  const reportBootFailure = (error: unknown): void => {
    const known =
      error instanceof WasmBlockedError ||
      error instanceof StoreOwnerError ||
      error instanceof SchemaDowngradeError ||
      error instanceof ClientSchemaError;
    emitToTab(
      known
        ? { kind: 'error', message: error.message, context: { failure: error.failure } }
        : { kind: 'error', message: 'the store failed to boot' }
    );
  };
  let queue = Promise.resolve();
  self.onmessage = ({ data: req }: MessageEvent<StoreRequest>) => {
    queue = queue
      .then(() => core.handle(req))
      .catch((error: unknown) => {
        console.error(`the store core rejected a ${req.kind} request:`, error);
        if (req.kind === 'boot') reportBootFailure(error);
      });
  };
} else {
  const runtime = createMultiTabRuntime({
    createCore: createStoreCore,
    emitToTab,
    locks: navigator.locks,
    openChannel: (name) => new BroadcastChannel(name),
  });
  self.onmessage = ({ data }: MessageEvent<TabRequest | { block: number }>) => {
    if ('block' in data) {
      const request = new XMLHttpRequest();
      request.open('GET', `/block?ms=${data.block}`, false);
      request.send();
    } else runtime.handleTabRequest(data);
  };
}
