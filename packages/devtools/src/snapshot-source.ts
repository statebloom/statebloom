// The intent logs in `devSnapshot()` of `@statebloom/view/dev`. An installation adds its stores to a set on
// `globalThis`, since that package does not depend on this one. Each log leaves here with the redaction of the
// inspector: a synced store redacts in its worker, and the log of a local store, which holds the values, goes
// through the same function first.
import { buildInspectionSnapshot, createIdTags } from '@statebloom/store/internal/inspect';
import type { DevSnapshotStore } from '@statebloom/view/dev';
import type { IntentLogSource } from './intent-log-source.js';
import type { StoreSource } from './store-source.js';

const SOURCES_KEY = Symbol.for('statebloom.dev-snapshot-sources');

type SnapshotSource = () => Promise<DevSnapshotStore>;
type Log = Pick<DevSnapshotStore, 'conflicts' | 'intents'>;

const EMPTY: Log = { conflicts: [], intents: [] };

/** The intents of a redacted source, which reads its store only while somebody listens. */
function redactedIntents(
  source: Extract<IntentLogSource, { fidelity: 'redacted' }>
): Promise<DevSnapshotStore['intents']> {
  return new Promise((resolve) => {
    const stop = source.subscribe(() => {
      resolve(source.getIntents());
      // Not from inside `subscribe()`, which has not returned the function yet.
      queueMicrotask(() => stop());
    });
  });
}

/** Put the stores of one installation into the snapshot. Returns the function that takes them out. */
export function addSnapshotSources(options: {
  readonly label?: string | undefined;
  readonly store?: StoreSource | undefined;
  readonly timeTravel?: IntentLogSource | undefined;
}): () => void {
  const { label, store, timeTravel } = options;
  // Per installation, as a session: two snapshots give an entity the same tag.
  const tagOf = createIdTags();
  const reads: Array<() => Promise<Log> | Log> = [];
  if (store !== undefined) reads.push(async () => (await store.getStore()?.inspect()) ?? EMPTY);
  if (timeTravel?.fidelity === 'full') {
    reads.push(() => buildInspectionSnapshot(timeTravel.getLog(), [], [], tagOf));
  } else if (timeTravel !== undefined && store === undefined) {
    reads.push(async () => ({ conflicts: [], intents: await redactedIntents(timeTravel) }));
  }
  const added = reads.map((read): SnapshotSource => async () => {
    const named = label === undefined ? {} : { label };
    try {
      const { conflicts, intents } = await read();
      return { conflicts, intents, ...named };
    } catch {
      return { ...EMPTY, ...named, unavailable: true };
    }
  });
  const scope = globalThis as { [SOURCES_KEY]?: Set<SnapshotSource> };
  const sources = (scope[SOURCES_KEY] ??= new Set());
  for (const source of added) sources.add(source);
  return () => {
    for (const source of added) sources.delete(source);
  };
}
