// What the page and the store worker of the two store scenarios share.
import type { ClientSchema } from '@statebloom/local-first';

export const schema = {
  entities: { notes: 'id' },
  sql: `CREATE TABLE notes (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  title text NOT NULL,
  revision integer NOT NULL,
  deleted_at timestamptz
);`,
  version: 1,
} satisfies ClientSchema;

export type NoteTable = keyof typeof schema.entities;

export interface Note {
  readonly id: string;
  readonly optimistic: boolean;
  readonly title: string;
}

export interface NotesParams {
  readonly limit: number;
}
