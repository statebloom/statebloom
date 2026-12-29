// A prototype for rule item 4: what the library could check of a TanStack DB query before it runs. It walks
// the builder's own tree, which TanStack exports as `IR` and gives through the internal `_getQuery`, and
// takes from the schema which columns can be null.
import type { InitialQueryBuilder, IR, QueryBuilder } from '@tanstack/db';
import type { ColumnTypes } from '../codec';
import { checkSpelling } from '../guard';

type Expression = IR.BasicExpression | IR.Aggregate;
type Nullable = 'no' | 'null' | 'undefined';

const NUMERIC = new Set(['add', 'subtract', 'multiply', 'divide', 'concat', 'length']);
const AGGREGATES = new Set(['avg', 'max', 'min', 'sum']);
const isExpression = (it: unknown): it is Expression =>
  typeof it === 'object' && it !== null && 'type' in it && ['agg', 'func', 'ref', 'val'].includes(String(it.type));

function checkQuery(query: IR.QueryIR, types: ColumnTypes): void {
  const optional = new Set<string>();
  const sources = new Map<string, IR.QueryRef | IR.CollectionRef>();
  const add = (source: IR.From): void => {
    if (source.type !== 'queryRef' && source.type !== 'collectionRef') return;
    sources.set(source.alias, source);
    if (source.type === 'queryRef') checkQuery(source.query, types);
  };
  add(query.from);
  for (const { from, type } of query.join ?? []) {
    if (type === 'right' || type === 'full' || type === 'outer') {
      for (const alias of sources.keys()) optional.add(alias);
    }
    add(from);
    if (type === 'left' || type === 'full' || type === 'outer') optional.add(from.alias);
  }

  const nullable = (it: unknown): Nullable => {
    if (!isExpression(it) || it.type !== 'ref') return 'no';
    const [alias, column] = it.path;
    if (alias === undefined || column === undefined) return 'no';
    if (optional.has(alias)) return 'undefined';
    const source = sources.get(alias);
    if (source?.type === 'collectionRef') {
      return types.get(source.collection.id)?.get(column)?.isRequired === false ? 'null' : 'no';
    }
    return 'no';
  };
  const refuse = (what: string, it: unknown, instead: string): never => {
    const of = isExpression(it) && it.type === 'ref' ? it.path.join('.') : 'a value';
    throw new Error(`${what} of ${of}, which can be missing: ${instead}`);
  };
  const check = (it: unknown): void => {
    if (!isExpression(it) || it.type === 'ref') return;
    if (it.type === 'val') return checkSpelling(it.value);
    const [first, second] = it.args;
    const missing = it.args.find((arg) => nullable(arg) !== 'no');
    if (it.type === 'agg') {
      if (AGGREGATES.has(it.name) && missing) refuse(it.name, missing, 'name its value with coalesce()');
    } else if (NUMERIC.has(it.name) && missing) {
      refuse(it.name, missing, 'name its value with coalesce()');
    } else if (it.name === 'isNull' && nullable(first) === 'undefined') {
      refuse('isNull', first, 'use isUndefined() after a join');
    } else if (it.name === 'in' && second?.type === 'val' && !Array.isArray(second.value)) {
      throw new Error('inArray() is given something else than an array: join the subquery');
    } else if (/^i?like$/.test(it.name) && second?.type === 'val' && String(second.value).includes('\\')) {
      throw new Error('a pattern has no escape: use fn.where() to look for a % or _');
    }
    it.args.forEach(check);
  };
  for (const where of [...(query.where ?? []), ...(query.having ?? [])]) {
    check('expression' in where ? where.expression : where);
  }
  for (const selected of Object.values(query.select ?? {})) {
    check(selected);
    if (nullable(selected) === 'undefined') refuse('the value', selected, 'name one with coalesce(…, null)');
  }
  for (const { compareOptions, expression } of query.orderBy ?? []) {
    check(expression);
    if (nullable(expression) === 'no') continue;
    if (compareOptions.nulls !== (compareOptions.direction === 'asc' ? 'last' : 'first')) {
      refuse('an order', expression, "name the place of the nulls, as in { nulls: 'last' }");
    }
  }
}

/** `build`, which throws for a query whose rows would silently not be Postgres's. */
export const guarded =
  (types: ColumnTypes, build: (q: InitialQueryBuilder) => QueryBuilder<any>) =>
  (q: InitialQueryBuilder): QueryBuilder<any> => {
    const query = build(q);
    checkQuery((query as unknown as { _getQuery(): IR.QueryIR })._getQuery(), types);
    return query;
  };
