// The projections every engine has to give the same rows for, as the page asks for them.
export interface Params {
  folderId: string;
  /** Unread bookmarks due up to this day, in `agenda`. */
  until: string;
  priority: number;
  search: string;
  workspaceId: string;
}

export interface BlockedRow {
  blocks_others: boolean;
  due_on: string | null;
  has_notes: boolean;
  id: string;
  pinned: boolean;
  priority: number | null;
  title: string;
}
export interface ReadyRow {
  id: string;
  priority: number | null;
  title: string;
}
export interface RuledRow {
  due_on: string | null;
  id: string;
  is_urgent: boolean | null;
  label: string | null;
  rule_id: string | null;
  sla_date: string | null;
}
export interface FolderRow {
  average: number | null;
  dated: number;
  first_due: string | null;
  folder_id: string;
  last_read: string | null;
  pinned: number;
  total: number;
  weight: number | null;
}
export interface PriorityRow {
  priority: number | null;
  total: number;
}
export interface AgendaRow {
  due_on: string | null;
  id: string;
  optimistic: boolean;
  pinned: boolean;
  read_at: string | null;
  title: string;
}
export interface SearchRow {
  id: string;
  priority: number | null;
  title: string;
}
export interface NotedRow {
  id: string;
  last_note: string | null;
  notes: number;
}
export interface WindowRow {
  id: string;
  optimistic: boolean;
  sort_order: number;
  title: string;
  url: string;
}

export const PROJECTIONS = [
  'window',
  'blocked',
  'ready',
  'ruled',
  'urgent',
  'folders',
  'priorities',
  'agenda',
  'search',
  'noted',
] as const;
export type ProjectionName = (typeof PROJECTIONS)[number];

export const sameRow = <Row extends object>(a: Row, b: Row): boolean =>
  Object.keys(a).every((name) => Object.is(a[name as keyof Row], b[name as keyof Row]));
