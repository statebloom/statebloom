// The bookmarks and the rules a sync server keeps for them, over SQLite. A write is judged, applied and
// remembered in one transaction. Nothing here knows of HTTP.
import { DatabaseSync } from 'node:sqlite';

export interface Bookmark {
  folder_id: string;
  id: string;
  sort_order: number;
  title: string;
  url: string;
  workspace_id: string;
}

/** A write that has been read from a request. `intentId` names it, however often it is sent. */
export type Write = { id: string; intentId: string; workspaceId: string } & (
  | { op: 'create'; row: Omit<Bookmark, 'id' | 'workspace_id'> }
  | { change: { title?: string; url?: string }; expectedRevision: number; op: 'update' }
  | { expectedRevision: number; op: 'delete' }
);

export type Answer =
  /** `revision` is the one the write produced, also when it is sent again; none for a delete. */
  | { kind: 'accepted'; revision: number | undefined }
  | { current: Bookmark; kind: 'conflict'; revision: number }
  | { kind: 'refused'; reason: 'exists' | 'not_found' };

/** A change as `RowChange` of `@statebloom/store` has it. */
export type Change =
  | { op: 'upsert'; row: Bookmark & { revision: number } }
  | { key: { id: string }; op: 'delete' }
  | { op: 'reset' }
  | { op: 'snapshot-end' };

export interface Bookmarks {
  /** Judges and applies one write. Throws when SQLite could not store it; nothing is applied then. */
  apply(write: Write): Answer;
  close(): void;
  /**
   * Gives `listener` the workspace's bookmarks as a snapshot, at once, and then each change once it is
   * committed. Returns the function that ends it.
   */
  follow(workspaceId: string, listener: (changes: ReadonlyArray<Change>) => void): () => void;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS bookmarks (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  folder_id TEXT NOT NULL,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  sort_order INTEGER NOT NULL,
  revision INTEGER NOT NULL CHECK (revision >= 1)
) STRICT;
CREATE INDEX IF NOT EXISTS bookmarks_workspace ON bookmarks (workspace_id);
-- The last revision of each deleted bookmark: one created again under its id goes on from there.
CREATE TABLE IF NOT EXISTS deleted_bookmarks (
  id TEXT PRIMARY KEY,
  revision INTEGER NOT NULL
) STRICT, WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS applied_intents (
  workspace_id TEXT NOT NULL,
  intent_id TEXT NOT NULL,
  revision INTEGER,
  PRIMARY KEY (workspace_id, intent_id)
) STRICT, WITHOUT ROWID;
`;

type Row = Bookmark & { revision: number };

/** Opens the bookmarks kept in `file`; one process at a time, since `follow` hears of its own writes only. */
export function openBookmarks(file: string): Bookmarks {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec(SCHEMA);
  const sql = {
    applied: db.prepare(
      'SELECT revision FROM applied_intents WHERE workspace_id = ? AND intent_id = ?'
    ),
    held: db.prepare('SELECT * FROM bookmarks WHERE id = ?'),
    insert: db.prepare(
      `INSERT INTO bookmarks (id, workspace_id, folder_id, title, url, sort_order, revision)
       VALUES (?, ?, ?, ?, ?, ?,
         coalesce((SELECT revision + 1 FROM deleted_bookmarks WHERE id = ?), 1)) RETURNING *`
    ),
    keepRevision: db.prepare(
      'INSERT OR REPLACE INTO deleted_bookmarks SELECT id, revision FROM bookmarks WHERE id = ?'
    ),
    remember: db.prepare(
      'INSERT INTO applied_intents (workspace_id, intent_id, revision) VALUES (?, ?, ?)'
    ),
    remove: db.prepare('DELETE FROM bookmarks WHERE id = ?'),
    rows: db.prepare('SELECT * FROM bookmarks WHERE workspace_id = ? ORDER BY sort_order, id'),
    update: db.prepare(
      `UPDATE bookmarks SET title = coalesce(?, title), url = coalesce(?, url), revision = revision + 1
       WHERE id = ? RETURNING *`
    ),
  };
  const listeners = new Map<(changes: ReadonlyArray<Change>) => void, string>();

  /** Judges a write that was not applied before, and applies it when it is accepted. */
  function judge(write: Write): { answer: Answer; change?: Change } {
    const { id, workspaceId } = write;
    const held = sql.held.get(id) as Row | undefined;
    if (write.op === 'create') {
      if (held !== undefined) return { answer: { reason: 'exists', kind: 'refused' } };
      const { folder_id, sort_order, title, url } = write.row;
      const row = sql.insert.get(
        id,
        workspaceId,
        folder_id,
        title,
        url,
        sort_order,
        id
      ) as unknown as Row;
      return {
        answer: { revision: row.revision, kind: 'accepted' },
        change: { op: 'upsert', row },
      };
    }
    // A bookmark of another workspace is none that this user may hear of.
    if (held === undefined || held.workspace_id !== workspaceId) {
      return write.op === 'delete'
        ? { answer: { revision: undefined, kind: 'accepted' } }
        : { answer: { reason: 'not_found', kind: 'refused' } };
    }
    if (write.expectedRevision !== held.revision) {
      const { revision, ...current } = held;
      return { answer: { current, revision, kind: 'conflict' } };
    }
    if (write.op === 'delete') {
      sql.keepRevision.run(id);
      sql.remove.run(id);
      return {
        answer: { revision: undefined, kind: 'accepted' },
        change: { key: { id }, op: 'delete' },
      };
    }
    const { title = null, url = null } = write.change;
    const row = sql.update.get(title, url, id) as unknown as Row;
    return {
      answer: { revision: row.revision, kind: 'accepted' },
      change: { op: 'upsert', row },
    };
  }

  /** `judge` in the transaction that also remembers an accepted write by its id. */
  function transact(write: Write): { answer: Answer; change?: Change } {
    const { intentId, workspaceId } = write;
    db.exec('BEGIN IMMEDIATE');
    try {
      const applied = sql.applied.get(workspaceId, intentId) as
        | { revision: number | null }
        | undefined;
      const judged: { answer: Answer; change?: Change } =
        applied === undefined
          ? judge(write)
          : { answer: { revision: applied.revision ?? undefined, kind: 'accepted' } };
      if (applied === undefined && judged.answer.kind === 'accepted') {
        sql.remember.run(workspaceId, intentId, judged.answer.revision ?? null);
      }
      db.exec('COMMIT');
      return judged;
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  }

  return {
    apply(write) {
      const { answer, change } = transact(write);
      if (change !== undefined) {
        for (const [listener, workspaceId] of listeners) {
          if (workspaceId === write.workspaceId) listener([change]);
        }
      }
      return answer;
    },
    close: () => db.close(),
    follow(workspaceId, listener) {
      // Reading the rows and listening happen in one turn, and every write is applied in a turn of its
      // own. So no write falls between the two, and none is sent ahead of the snapshot.
      const rows = sql.rows.all(workspaceId) as unknown as Row[];
      listeners.set(listener, workspaceId);
      listener([
        { op: 'reset' },
        ...rows.map((row): Change => ({ op: 'upsert', row })),
        { op: 'snapshot-end' },
      ]);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
