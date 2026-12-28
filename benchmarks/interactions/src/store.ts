// The two scenarios with a local store: `createStore` on the data directory the library chooses, which
// is in IndexedDB. The sync feed is a stand-in: the page makes the rows a server would send.
import { asWorkspaceId } from '@statebloom/core';
import {
  createStore,
  type ProjectionDelta,
  type RowChange,
  type StoreHandle,
} from '@statebloom/local-first';
import { button } from '@statebloom/ui/button';
import { html, signal } from '@statebloom/view';
import { defineTable, type TableColumn } from '@statebloom/view/table';
import { DATA } from '../config.mjs';
import { firstRow, show, status } from './components.js';
import type { Note, NotesParams, NoteTable } from './note.js';
import type { Scenario } from './page.js';
import { settle } from './probe.js';

const WORKSPACE = asWorkspaceId('7d1f3c2a-5b6e-4f80-9a1b-2c3d4e5f6a7b');
const PARAMS: NotesParams = { limit: DATA.shownNotes };

/** The id of a note, in the order of the ranks. */
const noteId = (rank: number): string =>
  `00000000-0000-4000-8000-${rank.toString(16).padStart(12, '0')}`;
const feedRow = (rank: number, revision: number): RowChange => ({
  op: 'upsert',
  row: { id: noteId(rank), revision, title: `Note ${rank}`, workspace_id: WORKSPACE },
});
/** The first `count` notes, as a complete snapshot of the table. */
const snapshot = (count: number): RowChange[] => [
  { op: 'reset' },
  ...Array.from({ length: count }, (_, rank) => feedRow(rank, 1)),
  { op: 'snapshot-end' },
];

interface NoteWindow {
  readonly count: number;
  readonly rows: readonly Note[];
}

function applied(shown: NoteWindow, delta: ProjectionDelta<Note>): NoteWindow {
  if (delta.type === 'reset') return { count: delta.result.count, rows: delta.result.rows };
  if (delta.type === 'window') return { ...shown, rows: delta.rows };
  if (delta.type === 'count') return { ...shown, count: delta.count };
  const rows = [...shown.rows];
  for (const { pos, row } of delta.changes) if (row !== null) rows[pos] = row;
  return { count: delta.count, rows };
}

const columns: ReadonlyArray<TableColumn<Note>> = [
  { key: 'title', header: 'Title', cell: (note) => note.title },
  { key: 'saved', header: 'Saved', cell: (note) => (note.optimistic ? 'On this device' : 'Yes') },
];

/** A page with one button, a status line and the first notes of the store. */
function notesPage(main: HTMLElement, label: string, onClick: () => void) {
  defineTable();
  const notes = signal<NoteWindow>({ count: 0, rows: [] });
  const message = signal('No store');
  show(
    main,
    () => html`
      ${button({ onClick }, label)}
      <p role="status">${message()}</p>
      <p id="count">${notes().count} notes</p>
      <sb-table
        caption="Notes"
        row-height=${DATA.rowHeight}
        .columns=${columns}
        .rows=${notes().rows}
        .rowId=${(note: Note) => note.id}
      ></sb-table>
    `
  );
  return {
    message,
    /** Boots the store, subscribes to the notes and stores the first `count` of them. */
    async open(count: number): Promise<StoreHandle<NoteTable>> {
      const store = await createStore<NoteTable>({
        userId: 'user-1',
        worker: new Worker(new URL('./store.worker.ts', import.meta.url), { type: 'module' }),
        workspaceId: WORKSPACE,
      });
      store.onWorkerError((text) => reportError(new Error(text)));
      store.source<NotesParams, Note>('notes').subscribe(PARAMS, (delta) => {
        notes.set(applied(notes(), delta));
      });
      await store.applyChanges('notes', snapshot(count));
      return store;
    },
  };
}

/** Boots a store in an empty profile, stores the first notes and shows them. */
export function coldStore(main: HTMLElement): Scenario {
  const open = async (): Promise<void> => {
    const store = await page.open(DATA.firstNotes);
    page.message.set(store.created ? 'New store' : 'Existing store');
  };
  const page = notesPage(main, 'Open the store', () => void open().catch(reportError));
  return {
    async prepare() {
      const databases = await indexedDB.databases();
      if (databases.length > 0) throw new Error('the profile is not fresh: it has a database');
    },
    async finish() {
      const databases = await indexedDB.databases();
      if (!databases.some(({ name }) => name?.startsWith('/pglite/'))) {
        throw new Error('the store is not in IndexedDB');
      }
    },
    state() {
      const count = document.querySelector('#count')?.textContent;
      return `${status()}, ${count}, first ${firstRow() || 'none'}`;
    },
  };
}

/** Renames a note while the store takes in 20,000 others. */
export function writeDuringSync(main: HTMLElement): Scenario {
  let store: StoreHandle<NoteTable> | undefined;
  let syncing: Promise<void> | undefined;
  let play = 0;
  const rename = async (): Promise<void> => {
    await store!.emit({
      auditLabel: 'note.rename',
      change: { title: `Renamed ${play}` },
      entityId: noteId(play),
      entityTable: 'notes',
      expectedRevision: 1,
      id: crypto.randomUUID(),
      ts: play,
    });
    store!.flush();
  };
  const page = notesPage(main, 'Rename a note', () => void rename().catch(reportError));
  return {
    async prepare(next) {
      play = next;
      store ??= await page.open(DATA.storedNotes);
      const feed = Array.from({ length: DATA.syncedNotes }, (_, index) =>
        feedRow(DATA.storedNotes + index, play)
      );
      page.message.set('Receiving notes');
      syncing = store.applyChanges('notes', feed).then(() => page.message.set('Up to date'));
      await settle();
    },
    async finish() {
      await syncing;
      const { count } = await store!.source<NotesParams, Note>('notes').query(PARAMS);
      if (count !== DATA.storedNotes + DATA.syncedNotes) {
        throw new Error(`the store has ${count} notes after the sync`);
      }
    },
    state() {
      const row = document.querySelector(`sb-table [role="row"][aria-rowindex="${play + 2}"]`);
      return `${row?.querySelector('[role="gridcell"]')?.textContent.trim()}, ${status()}`;
    },
  };
}
