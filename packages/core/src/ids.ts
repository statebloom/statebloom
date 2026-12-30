/** Nominal-typing primitive: intersects `T` with a phantom `__brand` tag so two structurally-identical
 * strings (e.g. two UUIDs) can't be assigned to each other's branded type by mistake. */
export type Brand<T, TBrand> = T & { readonly __brand: TBrand };

// Base Uuid type
/** A branded UUID string — the base brand every entity-specific id below refines. */
export type Uuid = Brand<string, 'Uuid'>;

// Entity-specific IDs - we brand the base string directly to avoid nested brand conflicts
/** Branded identifier for a project. */
export type ProjectId = Brand<string, 'ProjectId'>;
/** Branded identifier for a workspace. */
export type WorkspaceId = Brand<string, 'WorkspaceId'>;

// Intent log and projection boundary identifiers.
// `EntityId` is the generic identity of anything an intent can target; `IntentId`
// identifies an entry in the append-only intent log.
/** Branded identifier for the generic identity of anything an intent can target. */
export type EntityId = Brand<string, 'EntityId'>;
/** Branded identifier for an entry in the append-only intent log. */
export type IntentId = Brand<string, 'IntentId'>;

/** Type-guard: does `value` look like an RFC-shaped UUID (accepts versions 1-8)? */
export function isUuid(value: string): value is Uuid {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

/** Construct a {@link ProjectId} from a raw string — no runtime validation beyond the brand; the caller is asserting the value is already known-good. */
export function asProjectId(value: string): ProjectId {
  return value as ProjectId;
}

/** Construct a {@link WorkspaceId} from a raw string — no runtime validation beyond the brand; the caller is asserting the value is already known-good. */
export function asWorkspaceId(value: string): WorkspaceId {
  return value as WorkspaceId;
}

/** Construct an {@link EntityId} from a raw string — no runtime validation beyond the brand; the caller is asserting the value is already known-good. */
export function asEntityId(value: string): EntityId {
  return value as EntityId;
}

/** Construct an {@link IntentId} from a raw string — no runtime validation beyond the brand; the caller is asserting the value is already known-good. */
export function asIntentId(value: string): IntentId {
  return value as IntentId;
}
