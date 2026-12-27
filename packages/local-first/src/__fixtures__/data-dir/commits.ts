// The commits of the store that go through `engine.transaction`, one per worker: the page kills the
// worker as soon as the commit resolved, and reads in a new one what a boot finds of it.
import { asProjectId, asWorkspaceId } from '@statebloom/core';
import {
  createBaseTableSink,
  evictProject,
  createPgliteIntentPersistence,
  createWritePathCoordinator,
  openEngine,
  revokeWorkspace,
  type PgliteEngine,
} from '../../internal.js';
import { bootSchema } from '../../schema-loader.js';

const SCHEMA = {
  sql: `CREATE TABLE intents (
  id uuid PRIMARY KEY,
  entity_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  change jsonb NOT NULL,
  expected_revision integer NOT NULL,
  audit_label text NOT NULL,
  status text NOT NULL,
  server_revision integer,
  conflict_snapshot jsonb,
  ts bigint NOT NULL
);

CREATE TABLE notes (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  project_id uuid NOT NULL,
  revision integer NOT NULL,
  title text NOT NULL
);
`,
  version: 1,
};

const WORKSPACE = '00000000-0000-4000-8000-000000000001';
const PROJECT = '00000000-0000-4000-8000-000000000002';
const NOTE = '00000000-0000-4000-8000-000000000003';
const INTENT = '00000000-0000-4000-8000-000000000004';

const boot = (engine: PgliteEngine) => bootSchema(engine, SCHEMA, 'user-a');

/** A booted store with one note and one unsent write to it, stored by the engine's own flush. */
async function seeded(engine: PgliteEngine): Promise<void> {
  await boot(engine);
  await engine.exec(`
    INSERT INTO notes VALUES ('${NOTE}', '${WORKSPACE}', '${PROJECT}', 1, 'seeded');
    INSERT INTO intents
      VALUES ('${INTENT}', '${NOTE}', '${WORKSPACE}', '{}', 1, 'edit', 'queued', NULL, NULL, 1);
  `);
}

const COMMITS = {
  applyChanges: async (engine: PgliteEngine) => {
    await seeded(engine);
    await createBaseTableSink(engine, [
      { table: 'notes', columns: ['workspace_id', 'project_id', 'title'] },
    ]).applyChanges('notes', [
      {
        op: 'upsert',
        row: {
          id: NOTE,
          workspace_id: WORKSPACE,
          project_id: PROJECT,
          revision: 2,
          title: 'synced',
        },
      },
    ]);
  },
  boot,
  evictProject: async (engine: PgliteEngine) => {
    await seeded(engine);
    await evictProject(engine, asProjectId(PROJECT), {
      notes: { kind: 'direct', column: 'project_id', idColumn: 'id' },
    });
  },
  revokeWorkspace: async (engine: PgliteEngine) => {
    await seeded(engine);
    const workspaceId = asWorkspaceId(WORKSPACE);
    const coordinator = createWritePathCoordinator({
      persistence: createPgliteIntentPersistence(engine, workspaceId),
      submit: { submit: () => new Promise(() => {}) },
      workspaceId,
    });
    await revokeWorkspace({
      coordinator,
      engine,
      schema: SCHEMA,
      scopedTables: { notes: 'workspace_id' },
      workspaceId,
    });
  },
};

export type Commit = keyof typeof COMMITS;

/** What a boot finds: null when the schema is not there. */
export type Found = { intents: number; notes: string[] } | null;

export interface CommitRequest {
  /** Absent: read what the `dataDir` holds. */
  commit?: Commit;
  dataDir: string;
}

export interface CommitReply {
  error?: string;
  /** The answer to a read. */
  found?: Found;
}

async function read(engine: PgliteEngine): Promise<Found> {
  const { rows: schema } = await engine.query<{ found: boolean }>(
    "SELECT to_regclass('notes') IS NOT NULL AS found"
  );
  if (!schema[0]?.found) return null;
  const notes = await engine.query<{ title: string }>('SELECT title FROM notes ORDER BY title');
  const intents = await engine.query<{ n: number }>('SELECT count(*)::int AS n FROM intents');
  return { intents: intents.rows[0]?.n ?? 0, notes: notes.rows.map((row) => row.title) };
}

/** Answer one request of the page, with the engine left open: the page kills the worker. */
export function serveCommit(): void {
  self.onmessage = async ({ data }: MessageEvent<CommitRequest>) => {
    let reply: CommitReply;
    try {
      const engine = await openEngine({ dataDir: data.dataDir });
      // Nothing runs after a commit: a later query would flush what the commit did not.
      if (data.commit === undefined) reply = { found: await read(engine) };
      else {
        await COMMITS[data.commit](engine);
        reply = {};
      }
    } catch (error) {
      reply = { error: String(error) };
    }
    self.postMessage(reply);
  };
}
