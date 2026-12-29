// What Postgres does with a value and its column's type, for an engine that has no uuid, boolean, date or
// timestamptz: check it, and give each value one spelling. Without this a boolean, an instant with an offset or
// an upper-case UUID is stored as it came, and compares and sorts as text.
import { ClientSchemaError, splitSchemaBlocks, type ClientSchema } from '@statebloom/store';
import { canonicalId } from '@statebloom/store/internal';

export type ColumnType = 'boolean' | 'date' | 'integer' | 'text' | 'timestamptz' | 'uuid';

interface Column {
  readonly isRequired: boolean;
  readonly type: ColumnType;
}

export type ColumnTypes = ReadonlyMap<string, ReadonlyMap<string, Column>>;

const TYPES: Readonly<Record<string, ColumnType>> = {
  bigint: 'integer',
  boolean: 'boolean',
  date: 'date',
  integer: 'integer',
  text: 'text',
  timestamptz: 'timestamptz',
  uuid: 'uuid',
};

/** The type of each column of `schema`, read from its DDL. */
export function columnTypes(schema: ClientSchema): ColumnTypes {
  const tables = new Map<string, Map<string, Column>>();
  for (const block of splitSchemaBlocks(schema.sql)) {
    const table = /CREATE TABLE (\w+) \(([\s\S]*?)\n\);/.exec(block);
    if (table?.[1] === undefined || table[2] === undefined) continue;
    const columns = new Map<string, Column>();
    for (const line of table[2].split('\n')) {
      const [, name, declared, rest] = /^\s*(\w+) (\w+)(.*)$/.exec(line) ?? [];
      if (name === undefined || declared === undefined) continue;
      const type = TYPES[declared];
      if (type === undefined) throw new ClientSchemaError(`no codec for the type ${declared}`);
      columns.set(name, { isRequired: /NOT NULL|PRIMARY KEY/.test(rest ?? ''), type });
    }
    tables.set(table[1], columns);
  }
  return tables;
}

/** The spellings Postgres reads as a boolean, without its abbreviations of them but `t`, `f`, `y` and `n`. */
const TRUE = new Set(['1', 'on', 't', 'true', 'y', 'yes']);
const FALSE = new Set(['0', 'f', 'false', 'n', 'no', 'off']);

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** An instant in the form `optimisticEntity` gives an `instantColumns` column. */
export function instant(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  // Postgres reads an instant without a zone in the zone of the session, UTC here, and `Date` in the user's.
  const text = value instanceof Date ? value.toISOString() : String(value).trim();
  const isZoned = /(?:[zZ]|[+-]\d\d(?::?\d\d)?)$/.test(text.slice(10));
  const date = new Date(text.length > 10 && !isZoned ? `${text}Z` : text);
  if (Number.isNaN(date.getTime())) throw new Error('not a timestamptz');
  return date.toISOString();
}

/** `value` as a column of `type` holds it. Throws where Postgres refuses it. */
export function decode(type: ColumnType, value: unknown): unknown {
  if (value === null || value === undefined) return null;
  switch (type) {
    case 'boolean':
      if (TRUE.has(String(value).trim().toLowerCase())) return true;
      if (FALSE.has(String(value).trim().toLowerCase())) return false;
      break;
    case 'date': {
      const day = String(value).slice(0, 10);
      if (instant(day)?.startsWith(day) === true) return day;
      break;
    }
    case 'integer': {
      const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
      // A `bigint` column would take more; no table of an application here has one.
      if (Number.isInteger(number) && Math.abs(number as number) < 2 ** 31) return number;
      break;
    }
    case 'text': {
      const text = String(value);
      if (!text.includes('\0')) return text;
      break;
    }
    case 'timestamptz':
      return instant(value);
    case 'uuid': {
      const id = canonicalId(String(value));
      if (UUID.test(id)) return id;
      break;
    }
  }
  throw new Error(`not a value of type ${type}`);
}

/** {@link decode} for a column of a table, with its `NOT NULL`. */
export function decodeColumn(
  types: ColumnTypes,
  table: string,
  column: string,
  value: unknown
): unknown {
  const found = types.get(table)?.get(column);
  if (found === undefined) throw new Error(`the table ${table} has no column ${column}`);
  const decoded = decode(found.type, value);
  if (decoded === null && found.isRequired) throw new Error(`${table}.${column} is NOT NULL`);
  return decoded;
}
