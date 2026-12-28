// The store worker of `data-dir.browser.test.ts` and `csp.browser.test.ts`, wired as an
// application's: the default store core, which knows nothing of removing its data directory, shared between tabs by `createMultiTabRuntime`, or driven directly when the worker's name has
// `single`. With `online` in it the server answers each write, and its id is posted on the `sent`
// channel. With `limited` the store has an offline limit of an hour. With `commit` it serves `commits.ts` instead of a store. A `block` message stops the whole
// worker for that many milliseconds, without using the processor. What the worker does goes to the page
// on the `trace:` channel in its name, for the log of a failed test. The options are in the name
// because PGlite's OPFS chunks import this module by its plain URL: with a query on the worker's,
// that import would run it a second time and replace `onmessage` with an unbooted core's.
import {
  ClientSchemaError,
  createMultiTabRuntime,
  createStoreCore,
  SchemaDowngradeError,
  StoreOwnerError,
  StoreWorkspaceError,
  WasmBlockedError,
  WasmDownloadError,
  type StoreEvent,
  type StoreRequest,
  type TabRequest,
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

const trace = new BroadcastChannel(options.find((it) => it.startsWith('trace:')) ?? 'trace:');
let fileWrites = 0;
let notedAt = 0;
function note(text: string): void {
  notedAt = performance.now();
  trace.postMessage(`${Math.round(notedAt)} ms: ${text} (${fileWrites} file writes so far)`);
}
/** Has `object[method]` call `before` with its arguments first. */
function onCall(object: object | undefined, method: string, before: (name: unknown) => void): void {
  if (object === undefined) return; // not in every browser
  const original = Reflect.get(object, method) as (...args: unknown[]) => unknown;
  Reflect.set(object, method, function (this: unknown, ...args: unknown[]) {
    before(args[0]);
    return Reflect.apply(original, this, args);
  });
}
const prototypeOf = (name: string) =>
  (Reflect.get(self, name) as { prototype: object } | undefined)?.prototype;
// A synchronous write leaves no turn for a timer, so a slow store is told from a stuck one here.
onCall(prototypeOf('FileSystemSyncAccessHandle'), 'write', () => {
  fileWrites += 1;
  if (performance.now() - notedAt > 1000) note('writes files');
});
onCall(prototypeOf('FileSystemDirectoryHandle'), 'removeEntry', (name) => note(`removes ${name}`));
onCall(prototypeOf('IDBFactory'), 'deleteDatabase', (name) => note(`deletes ${name}`));

const createStore = createStoreCore<{ title: string }, 'notes'>({
  projections: [
    {
      name: 'notes',
      async query(engine) {
        const { rows } = await engine.query<{ title: string }>('SELECT title FROM notes');
        return { count: rows.length, rows, start: 0 };
      },
      rowEq: (a: { title: string }, b: { title: string }) => a.title === b.title,
      tables: ['notes'],
    },
  ],
  ...(options.includes('limited') && { offlineLimitMs: 3_600_000 }),
  schema: SCHEMA,
  submit: () => ({
    submit(intent) {
      if (sent === undefined) return new Promise(() => {}); // offline: stays unsent
      sent.postMessage(intent.id);
      return Promise.resolve({
        type: 'ack',
        serverRevision: intent.expectedRevision + 1,
        rebaseSiblings: true,
      });
    },
  }),
  tables: { notes: { columns: ['title'], project: null, workspace: null } },
});

const createCore: typeof createStore = (emit) => {
  const core = createStore(emit);
  return {
    ...core,
    async handle(req, betweenChunks) {
      note(`${req.kind} begins`);
      try {
        await core.handle(req, betweenChunks);
        note(`${req.kind} is done`);
      } catch (error) {
        note(`${req.kind} failed`);
        throw error;
      }
    },
  };
};

const emitToTab = (event: StoreEvent): void => self.postMessage(event);

if (options.includes('commit')) {
  serveCommit();
} else if (options.includes('single')) {
  // As the README's "Content-Security-Policy" shows it.
  const core = createCore(emitToTab);
  const reportBootFailure = (error: unknown): void => {
    const known =
      error instanceof WasmBlockedError ||
      error instanceof WasmDownloadError ||
      error instanceof StoreOwnerError ||
      error instanceof StoreWorkspaceError ||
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
        console.error('the store core rejected a %s request:', req.kind, error);
        if (req.kind === 'boot') reportBootFailure(error);
      });
  };
} else {
  const runtime = createMultiTabRuntime({
    createCore,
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
