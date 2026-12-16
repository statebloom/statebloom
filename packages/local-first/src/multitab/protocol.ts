// Cross-tab transport types for the multi-tab store. Same-origin BroadcastChannel and
// navigator.locks are referenced through narrow local interfaces, so the in-process fakes in
// `testing.ts` can stand in for them.
//
// Trust: the channel is named after the dataDir (`channelName`), and any script on the same origin
// that knows that name can read every message on it and post its own. The runtime parses each
// message it receives with `channelMessageSchema` and drops one that does not match, so a malformed
// message never reaches the leader or a follower. That protects against malformed input, not
// against a hostile script on the same origin, which can post well-formed messages.
import { z } from 'zod';
import { storeEventSchema, storeRequestSchema } from '../protocol.js';

// `clientId` is a transport-internal tab id (a uuid for cross-tab routing), not a domain entity,
// so it crosses as a plain string.
// Client liveness. A tab that dies (crash, kill, discard) never posts `gone`, so the leader cannot
// learn of it from the channel. Instead a follower holds its own exclusive Web Lock,
// `clientLockName(dataDir, clientId)`, for its lifetime and names it in `hello.livenessLock` once
// granted; the browser frees a lock only when its holder's document/worker is torn down. The leader
// periodically `query()`s the held locks and drops a client whose advertised lock is no longer held
// (`leader.ts` states the probe interval). A frozen or background tab keeps its lock, so it is never
// dropped however long it stays silent.
// Mixed-version rule: only a client whose `hello` carried `livenessLock` is probed. A tab running a
// build without liveness locks sends a bare `hello` (and a leader on such a build ignores the extra
// field), so a newer leader never drops it: it leaves the leader's client set only through its own
// `gone`.
export const channelMessageSchema = z.discriminatedUnion('type', [
  // follower to leader
  z.object({ clientId: z.string(), req: storeRequestSchema, type: z.literal('req') }),
  // leader to tab
  z.object({ clientId: z.string(), event: storeEventSchema, type: z.literal('event') }),
  // a leader exists / changed
  z.object({ epoch: z.number(), type: z.literal('leader-announce') }),
  // a tab joined; `livenessLock` is the lock it holds while alive, absent from builds without one
  z.object({
    clientId: z.string(),
    livenessLock: z.string().exactOptional(),
    type: z.literal('hello'),
  }),
  // a tab left
  z.object({ clientId: z.string(), type: z.literal('gone') }),
  // leader to follower: the leader's core has handled that tab's `emit` of `intentId`, so the
  // follower stops holding it for replay to a next leader.
  z.object({ clientId: z.string(), intentId: z.string(), type: z.literal('emitted') }),
  // leader to every tab: the core has handled the `wipe` that tab `clientId` sent, so every tab
  // attached to the store closes it and drops what it held for replay.
  z.object({ clientId: z.string(), type: z.literal('wiped') }),
]);

export type ChannelMessage = z.infer<typeof channelMessageSchema>;

export interface ChannelLike {
  close(): void;
  /** Receives whatever was posted under the channel name: parse `data` with `channelMessageSchema`. */
  onmessage: ((e: { data: unknown }) => void) | null;
  postMessage(msg: ChannelMessage): void;
}

export interface LockManagerLike {
  /** The locks held right now across the origin; `navigator.locks.query()` satisfies it. */
  query(): Promise<{ held?: readonly { name?: string }[] }>;
  request(
    name: string,
    options: { mode: 'exclusive' },
    callback: () => Promise<void>
  ): Promise<unknown>;
}

export const channelName = (dataDir: string): string => `statebloom:${dataDir}`;
export const lockName = (dataDir: string): string => `statebloom:${dataDir}`;
/** The lock a follower holds for its lifetime so the leader can tell it is alive. */
export function clientLockName(
  dataDir: string,
  clientId: string // parse-once-exempt: transport id
): string {
  return `${lockName(dataDir)}:client:${clientId}`;
}

// A space separator cannot occur in a uuid clientId or a `sub-N`/`sync-N` local id, so the split is
// unambiguous. The composite `clientId<SEP>localId` is the only place subscription and sync ids are
// widened.
const SEP = ' ';

// Transport-internal ids: a per-tab routing uuid (`clientId`) and a client-local subscription id
// (`sub-N`). Plain strings, never domain entities, so they carry no brand/validation (this also
// keeps them out of the parse-once raw-id guard, which targets domain identifiers).
type TransportId = string;

export function prefixSub(clientId: TransportId, localId: TransportId): string {
  return `${clientId}${SEP}${localId}`;
}
export function splitSub(prefixed: string): { clientId: TransportId; localId: TransportId } | null {
  const i = prefixed.indexOf(SEP);
  if (i < 0) return null;
  return { clientId: prefixed.slice(0, i), localId: prefixed.slice(i + 1) };
}
