// A prototype for rule item 4: what the library could add to its query builder so that SQLite gives
// Postgres's rows or an error. It sees what Kysely builds, and not the inside of a raw `sql` fragment.
import {
  ColumnNode,
  type KyselyPlugin,
  type OperationNode,
  OperationNodeTransformer,
  type OrderByItemNode,
  RawNode,
  ReferenceNode,
  type SelectQueryNode,
} from 'kysely';

const columnOf = (node: OperationNode): string | undefined =>
  ReferenceNode.is(node) && ColumnNode.is(node.column) ? node.column.column.name : undefined;
const isDescending = (node: OperationNode | undefined): boolean =>
  node !== undefined && RawNode.is(node) && node.sqlFragments.join('').trim().toLowerCase() === 'desc';

class Guard extends OperationNodeTransformer {
  /** Puts the nulls where Postgres does, unless the query says where. */
  protected override transformOrderByItem(node: OrderByItemNode): OrderByItemNode {
    const own = super.transformOrderByItem(node);
    return { ...own, nulls: own.nulls ?? (isDescending(own.direction) ? 'first' : 'last') };
  }

  /** Throws for the column of a grouped query that Postgres refuses and SQLite takes from any one row. */
  protected override transformSelectQuery(node: SelectQueryNode): SelectQueryNode {
    const grouped = node.groupBy?.items.map((it) => columnOf(it.groupBy));
    for (const { selection } of (grouped && node.selections) ?? []) {
      const column = columnOf(selection as OperationNode);
      if (column !== undefined && grouped?.includes(column) === false) {
        throw new Error(`the column ${column} is neither grouped nor in an aggregate`);
      }
    }
    return super.transformSelectQuery(node);
  }
}

const guard = new Guard();
export const postgresRules: KyselyPlugin = {
  transformQuery: ({ node }) => guard.transformNode(node),
  transformResult: async ({ result }) => result,
};

/** Postgres's LIKE: it minds the case, and a backslash escapes. ILIKE stays a syntax error. */
export function like(pattern: string, value: string): boolean {
  let source = '';
  for (let at = 0; at < pattern.length; at += 1) {
    const char = pattern[at] === '\\' ? pattern[(at += 1)] : undefined;
    const it = char ?? pattern[at] ?? '';
    if (char === undefined && it === '%') source += '[^]*';
    else if (char === undefined && it === '_') source += '[^]';
    else source += it.replace(/[\\^$.*+?()[\]{}|/-]/, String.raw`\$&`);
  }
  return new RegExp(`^${source}$`, 'u').test(value);
}
