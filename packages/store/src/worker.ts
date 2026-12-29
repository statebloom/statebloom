// @statebloom/store/worker: what the module of a store worker imports beside `@statebloom/store`. The store
// core, what runs it, the query builder of the projections, and the types these three take or return.
// Everything below them, for a store core of your own, is in `@statebloom/store/internal`. A name is on one
// entry, which `index.guard.test.ts` checks.

// The store core of an application, and what runs it in a worker.
export {
  createStoreCore,
  type StoreAuth,
  type StoreCoreOptions,
  type StoreSession,
} from './store-core.js';
export { runStoreCore } from './run-store-core.js';
export type { ProjectRule, StoreTable, StoreTables } from './core-tables.js';
// What passes between the page and the core. An application hands these on and reads none of them.
export type { StoreCore, StoreEvent, StoreRequest } from './protocol.js';

// What the query of a projection is given, and what it is written with.
export type { PgliteEngine } from './engine.js';
export { createQueryBuilder } from './client-db.js';
