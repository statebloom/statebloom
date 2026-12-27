// Cross-tab transport types for the multi-tab store. Same-origin BroadcastChannel and
// navigator.locks are referenced through narrow local interfaces, so the in-process fakes in
// `testing.ts` can stand in for them.
//
// Trust: the channel is named after the dataDir (`channelName`), and any script on the same origin
// that knows that name can read every message on it and post its own. The runtime parses each
// message it receives with `channelMessageSchema` and drops one that does not match, so a malformed
// message never reaches the leader or a follower. That protects against malformed input, not
// against a hostile script on the same origin, which can post well-formed messages.
import * as z from 'zod/mini';
import { canonicalDataDir } from '../data-dir.js';
import {
  storeEventSchema,
  storeRequestSchema,
  type MessageHandler,
  type StoreRequest,
} from '../protocol.js';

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
  // follower to leader. `to` is the epoch of the leader the follower sent it to: any other leader
  // drops it, since the follower sends what it still holds again, in order, once it hears of that
  // leader. Without the check a request could reach a new leader twice, the second time behind
  // later ones. `reqId` asks for a `handled` once the core has answered the request. Both are
  // absent from builds without them: such a request is taken by any leader and not acknowledged.
  z.object({
    clientId: z.string(),
    req: storeRequestSchema,
    reqId: z.exactOptional(z.string()),
    to: z.exactOptional(z.number()),
    type: z.literal('req'),
  }),
  // leader to tab
  z.object({ clientId: z.string(), event: storeEventSchema, type: z.literal('event') }),
  // a leader exists / changed; `epoch` identifies it and is compared for equality only
  z.object({ epoch: z.number(), type: z.literal('leader-announce') }),
  // a tab joined; `livenessLock` is the lock it holds while alive, absent from builds without one
  z.object({
    clientId: z.string(),
    livenessLock: z.exactOptional(z.string()),
    type: z.literal('hello'),
  }),
  // a tab left
  z.object({ clientId: z.string(), type: z.literal('gone') }),
  // leader to follower: the leader's core has handled that tab's `emit` of `intentId`, so the
  // follower stops holding it for replay to a next leader.
  z.object({ clientId: z.string(), intentId: z.string(), type: z.literal('emitted') }),
  // leader to follower: the leader's core has handled or rejected that tab's request `reqId` (a
  // rejection also reaches the tab as an `error` event), so the follower stops holding it. Not sent
  // for a revocation the core rejected: the follower holds it for the next leader.
  z.object({ clientId: z.string(), reqId: z.string(), type: z.literal('handled') }),
  // leader to every tab: the core has handled the `wipe` that tab `clientId` sent and the data
  // directory is gone, so every tab attached to the store closes it and drops what it held for
  // replay. `failure` is why the wipe failed, if it did, for another tab that asked for one too.
  z.object({
    clientId: z.string(),
    failure: z.exactOptional(z.string()),
    // Set by a leader that removes the data directory on a wipe; a leader on an older bundle does
    // not, and its follower must not report the directory gone.
    removesDataDir: z.exactOptional(z.literal(true)),
    // The wiped store's id in the registry (`store-registry.ts`), absent for a store without an
    // entry: a tab that has booted a later store in the same directory is not closed by it.
    storeId: z.exactOptional(z.string()),
    type: z.literal('wiped'),
  }),
]);

export type ChannelMessage = z.infer<typeof channelMessageSchema>;

/** Whether `req` withdraws access: a follower holds it until a leader has done it. */
export function isRevocation(
  req: StoreRequest
): req is Extract<StoreRequest, { kind: 'evict' | 'evict-project' }> {
  return req.kind === 'evict-project' || (req.kind === 'evict' && req.reason === 'revoked');
}

/** The part of a `BroadcastChannel` the multi-tab runtime uses; `new BroadcastChannel(name)` is one. */
export interface ChannelLike {
  close(): void;
  /** Set by the runtime, which parses whatever `data` was posted under the channel name. */
  onmessage: MessageHandler<unknown> | null;
  postMessage(msg: ChannelMessage): void;
}

/** The part of the Web Locks API the multi-tab runtime uses; `navigator.locks` is one. */
export interface LockManagerLike {
  /** The locks held right now across the origin; `navigator.locks.query()` satisfies it. */
  query(): Promise<{ held?: readonly { name?: string }[] }>;
  request(
    name: string,
    options: { mode: 'exclusive' },
    callback: () => Promise<void>
  ): Promise<unknown>;
}

// Both name the storage rather than its spelling: tabs that open one data directory as `idb://notes`
// and `idb://./notes` must share a leader.
export const channelName = (dataDir: string): string => `statebloom:${canonicalDataDir(dataDir)}`;
export const lockName = (dataDir: string): string => `statebloom:${canonicalDataDir(dataDir)}`;
/** The lock a follower holds for its lifetime so the leader can tell it is alive. */
export function clientLockName(
  dataDir: string,
  clientId: string // parse-once-exempt: transport id
): string {
  return `${lockName(dataDir)}:client:${clientId}`;
}

// A space separator cannot occur in a uuid clientId or a `sub-N`/`req-N` local id, so the split is
// unambiguous. The composite `clientId<SEP>localId` is the only place subscription and request ids are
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
