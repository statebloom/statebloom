// The part of a projection that a page may load: types only, so that a module which holds nothing but such
// a declaration brings neither the engine nor Zod into the page.

/** How the page applies a write to the rows it shows, before the store worker has answered. */
export interface OptimisticRows<Row, Change extends object = object> {
  /**
   * `row` with `change` applied, as a new object that equals the row the projection's query gives once
   * the write is stored. Return `row` itself for a change that cannot be told from the row: it then
   * stays as it is until the store worker answers.
   *
   * It is called again for each row the worker sends while the write is unanswered, and that row may
   * hold the change already, so it sets values and does not add to them. `change` is the copy the store
   * keeps: a key that held `undefined` is absent, and `-0` is `0`.
   */
  apply(row: Row, change: Readonly<Partial<Change>>): Row;
  /** The id of the entity in `table` that the row shows, or `null` when it shows none. */
  key(row: Row): number | string | null;
  /**
   * The table whose writes `apply` takes: the `entityTable` they are emitted with. A write to any other
   * table leaves the rows alone, also when its entity has the same id.
   */
  readonly table: string;
}

/**
 * What a page knows of a projection whose rows it changes itself. Keep it in a module of its own, which
 * the page passes to `createOptimisticStore` and the worker spreads into the `ProjectionDefinition`.
 */
export interface OptimisticProjection<Row, Change extends object = object> {
  /** The projection's name. */
  readonly name: string;
  readonly optimistic: OptimisticRows<Row, Change>;
}
