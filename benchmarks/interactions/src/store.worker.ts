// The store worker: the default store core, wired as the README of `@statebloom/local-first` shows it.
// The server is a stand-in that accepts every write at once, in this worker.
import {
  optimisticEntity,
  type EntityOverlayDescriptor,
  type ProjectionDefinition,
} from '@statebloom/local-first';
import {
  createMultiTabRuntime,
  createQueryBuilder,
  createStoreCore,
  type TabRequest,
} from '@statebloom/local-first/internal';
import { schema, type Note, type NotesParams } from './note.js';

const overlay: EntityOverlayDescriptor<never> = {
  baseTable: 'notes',
  passthroughTypes: {},
  scopeColumns: [{ name: 'workspace_id', pgType: 'uuid' }],
};

const notes: ProjectionDefinition<NotesParams, Note> = {
  name: 'notes',
  tables: ['notes'],
  async query(engine, { limit }, { start, end } = { start: 0, end: limit }) {
    const qb = createQueryBuilder<object>();
    const shown = qb
      .selectFrom(
        optimisticEntity(qb, overlay, ['title'])
          .$castTo<Note & { deleted_at: string | null }>()
          .as('t')
      )
      .where('t.deleted_at', 'is', null);
    const page = shown
      .select(['t.id', 't.title', 't.optimistic'])
      .orderBy('t.id')
      .limit(end - start)
      .offset(start)
      .compile();
    const total = shown.select((eb) => eb.fn.countAll<number>().as('n')).compile();
    const { rows } = await engine.query<Note>(page.sql, page.parameters);
    const counted = await engine.query<{ n: number }>(total.sql, total.parameters);
    return { count: Number(counted.rows[0]?.n ?? 0), rows, start };
  },
  rowEq: (a, b) => a.id === b.id && a.title === b.title && a.optimistic === b.optimistic,
};

const createCore = createStoreCore<{ title: string }, 'notes'>({
  projections: [notes],
  schema,
  submit: () => ({
    submit: async (intent) => ({
      type: 'ack',
      serverRevision: intent.expectedRevision + 1,
      rebaseSiblings: true,
    }),
  }),
  tables: {
    notes: { columns: ['title'], overlay, project: null, workspace: 'workspace_id' },
  },
});

const runtime = createMultiTabRuntime({
  createCore,
  emitToTab: (event) => self.postMessage(event),
  locks: navigator.locks,
  openChannel: (name) => new BroadcastChannel(name),
});

self.onmessage = (event: MessageEvent<TabRequest>) => runtime.handleTabRequest(event.data);
