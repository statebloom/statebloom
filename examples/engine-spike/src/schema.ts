// The reference consumer's `bookmarks`, with columns of the types that differ between the engines, and the
// tables the harder projections need. The DDL is the same for every engine.
import type { ClientSchema, EntityOverlayDescriptor } from '@statebloom/store';
import type { StoreTables } from '@statebloom/store/worker';

const SQL = `
CREATE TABLE bookmarks (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  folder_id uuid NOT NULL,
  title text NOT NULL,
  url text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  pinned boolean NOT NULL DEFAULT false,
  priority integer,
  due_on date,
  read_at timestamptz,
  revision integer NOT NULL DEFAULT 0,
  deleted_at timestamptz
);
CREATE INDEX bookmarks_workspace_folder_idx ON bookmarks (workspace_id, folder_id);

CREATE TABLE notes (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  bookmark_id uuid NOT NULL,
  body text NOT NULL,
  created_at timestamptz NOT NULL,
  revision integer NOT NULL DEFAULT 0,
  deleted_at timestamptz
);
CREATE INDEX notes_bookmark_idx ON notes (bookmark_id);

CREATE TABLE links (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  from_id uuid NOT NULL,
  to_id uuid NOT NULL,
  revision integer NOT NULL DEFAULT 0
);
CREATE INDEX links_from_idx ON links (from_id);
CREATE INDEX links_to_idx ON links (to_id);

CREATE TABLE rules (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  folder_id uuid NOT NULL,
  priority integer,
  label text NOT NULL,
  is_urgent boolean NOT NULL,
  sla_date date,
  revision integer NOT NULL DEFAULT 0
);
`;

export const SCHEMA = {
  entities: {
    bookmarks: 'id',
    notes: { id: 'id', parent: { column: 'bookmark_id', table: 'bookmarks' } },
  },
  sql: SQL,
} satisfies ClientSchema;

export type SpikeTable = keyof typeof SCHEMA.entities;

export const bookmarkOverlay: EntityOverlayDescriptor<'sort_order'> = {
  baseTable: 'bookmarks',
  instantColumns: ['read_at'],
  passthroughTypes: { sort_order: 'integer' },
  scopeColumns: [
    { name: 'workspace_id', pgType: 'uuid' },
    { name: 'folder_id', pgType: 'uuid' },
  ],
};
export const BOOKMARK_COLUMNS = ['title', 'url', 'pinned', 'priority', 'due_on'] as const;

export const noteOverlay: EntityOverlayDescriptor<never> = {
  baseTable: 'notes',
  instantColumns: ['created_at'],
  passthroughTypes: {},
  scopeColumns: [
    { name: 'workspace_id', pgType: 'uuid' },
    { name: 'bookmark_id', pgType: 'uuid' },
  ],
};
export const NOTE_COLUMNS = ['body'] as const;

/** A folder is what the user can lose access to, as a project is in the library's words. */
export const TABLES = {
  bookmarks: {
    columns: [...BOOKMARK_COLUMNS],
    overlay: bookmarkOverlay,
    project: { column: 'folder_id' },
    workspace: 'workspace_id',
  },
  links: {
    columns: [],
    project: { columns: ['from_id', 'to_id'], through: 'bookmarks' },
    workspace: 'workspace_id',
  },
  notes: {
    columns: [...NOTE_COLUMNS],
    overlay: noteOverlay,
    project: { column: 'bookmark_id', through: 'bookmarks' },
    workspace: 'workspace_id',
  },
  rules: {
    columns: ['priority', 'label', 'is_urgent', 'sla_date'],
    project: { column: 'folder_id' },
    workspace: 'workspace_id',
  },
} satisfies StoreTables;
