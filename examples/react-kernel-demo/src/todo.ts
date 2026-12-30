// The demo's entity type. Lives in the app, never in the entity-agnostic kernel: `createLocalStore`
// is generic over `V` (see packages/store/src/local-store.ts and the devtools-demo `Todo`).
export interface Todo {
  readonly done: boolean;
  readonly title: string;
}
