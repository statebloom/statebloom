// The store worker of the `*.browser.test.ts` files, wired as an application's: the default store core, run
// by `runStoreCore`. It sends each write to `/api/notes` of its own origin, which `test/store-browser.ts`
// answers. What it does goes to the page on the `trace:` channel in its name, for the log of a failed test.
import {
  createHttpIntentSubmitPort,
  createStoreCore,
  runStoreCore,
  type StoreRequest,
} from '../../internal.js';

const trace = new BroadcastChannel(self.name);
const note = (text: string): void =>
  trace.postMessage(`${Math.round(performance.now())} ms: ${text}`);

const createStore = createStoreCore<{ title: string }, 'notes'>({
  projections: [
    {
      name: 'notes',
      async query(engine) {
        const { rows } = await engine.query<{ title: string }>(
          'SELECT title FROM notes ORDER BY title'
        );
        return { count: rows.length, rows, start: 0 };
      },
      rowEq: (a: { title: string }, b: { title: string }) => a.title === b.title,
      tables: ['notes'],
    },
  ],
  schema: {
    entities: { notes: 'id' },
    sql: `CREATE TABLE notes (
  id uuid PRIMARY KEY,
  revision integer NOT NULL,
  title text NOT NULL
);
`,
  },
  submit: ({ workspaceId }) =>
    createHttpIntentSubmitPort({
      mutation: {
        createAuditLabel: 'note.create',
        createPath: () => '/api/notes',
        readConflict: () => undefined,
        readRevision: (body) => (body as { revision?: number }).revision,
        updatePath: (_, id) => `/api/notes?id=${id}`,
      },
      async send({ body, method, path, signal }) {
        const response = await fetch(path, {
          body: JSON.stringify(body),
          method,
          signal: signal ?? null,
        });
        return { body: await response.json(), status: response.status };
      },
      workspaceId,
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

const handle = runStoreCore(createCore, (event) => self.postMessage(event));
self.onmessage = ({ data }: MessageEvent<StoreRequest>) => handle(data);
