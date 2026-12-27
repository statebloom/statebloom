// How long a store may be used without the application confirming the user's access: the worker's side.
//
// Only the application knows what counts as contact with its server, so only `confirm` counts. A record in
// `statebloom_meta` holds the time of the last one and the latest time the clock has shown. The store is
// locked when the first is longer ago than the limit, or when the clock is behind the second by more than
// `CLOCK_TOLERANCE_MS`. It then stays locked until `confirm`, whatever the clock says.
//
// Each of the two times is written at most once a minute, except by the `confirm` that unlocks, so the store
// may lock up to a minute early after a boot. A store without a record starts one: its first boot with a limit
// counts as contact, since there is nothing older to go by.
//
// When it is looked at: on every request, before a row leaves the core, before each write is sent, and once
// a minute. A device that slept runs none of these until it wakes, and nothing leaves the store before
// one of them has run. What a page shows is the page's to clear, which it does by its own clock
// (`client.ts`).
//
// It is a barrier in the application. The files of the store stay as they are, and whoever has the browser
// profile can read them.
import type { PgliteEngine } from './engine.js';
import type { StoreRequest } from './protocol.js';
import { readStamp } from './store-meta.js';
import { CLOCK_TOLERANCE_MS, StoreLockedError } from './store-locked.js';

const ACCESS_KEY = 'offline_access';
const RECORD_INTERVAL_MS = 60_000;

/** Whether a locked store refuses a request of this kind. Typed by the protocol: a new kind needs a line. */
const REFUSED: Readonly<Record<StoreRequest['kind'], boolean>> = {
  acknowledgeReject: true,
  boot: false,
  confirmAccess: false,
  discardUnanswered: true,
  dispose: false,
  emit: true,
  evict: false,
  'evict-project': false,
  flush: false, // sends nothing while the store is locked, and `confirmAccess` makes up for it
  inspect: true,
  ping: false,
  resolveConflict: true,
  retryUnanswered: true,
  setAuth: false, // the writes that wait are sent with it once the store is unlocked
  setWindow: false, // finds no subscription
  subscribe: true,
  subscribeSyncState: true,
  sync: true,
  unsubscribe: false,
  unsubscribeSyncState: false,
  wipe: false,
};

/** What {@link createOfflineLimit} takes. */
export interface OfflineLimitOptions {
  /** `StoreCoreOptions.offlineLimitMs`. */
  limitMs: number;
  /**
   * Told once the boot has read the record, then when the store locks and after each `confirm`. The core
   * ends its subscriptions when `locked`, and sends the tabs an `access` event with both fields. `until` is
   * the time at which the store locks, or did.
   */
  onChange: (access: { locked: boolean; until: number }) => void;
}

/** The offline limit of one open store; see {@link createOfflineLimit}. */
export interface OfflineLimit {
  /** Throws `StoreLockedError` when the store is locked and refuses a request of this kind. */
  admit(req: Pick<StoreRequest, 'kind'>): void;
  /** Stop looking at the clock, before the engine closes or the store is wiped. */
  close(): void;
  /**
   * The application's server confirmed the user's access at the time `at`, on this device's clock. Rejects
   * when the record that unlocks the store could not be written; the store is then still locked. So is it
   * after a confirmation that is itself older than the limit.
   */
  confirm(at: number): Promise<void>;
  /** Looks at the clock. True from the moment the limit has passed until `confirm`. */
  isLocked(): boolean;
  /** Read the record, or start one. `bootCoordinator` calls it, before it sends a write. */
  open(engine: Pick<PgliteEngine, 'query'>): Promise<void>;
}

/**
 * The offline limit of a store, for a store core of the application's own: `createStoreCore` makes one from
 * its `offlineLimitMs`. Pass it to `bootCoordinator`, call `admit` with every request before handling it and
 * `isLocked` before each row is sent, and answer `confirmAccess` with `confirm`.
 */
export function createOfflineLimit({ limitMs, onChange }: OfflineLimitOptions): OfflineLimit {
  if (!Number.isFinite(limitMs) || limitMs <= 0) {
    throw new RangeError('[store] offlineLimitMs must be a positive number of milliseconds');
  }
  let engine: Pick<PgliteEngine, 'query'> | undefined; // while open
  let timer: ReturnType<typeof setInterval> | undefined;
  let access = { contact: 0, seen: 0 };
  let saved = access;
  let locked = false;

  const isPast = (now: number): boolean =>
    now < access.seen - CLOCK_TOLERANCE_MS || Math.max(now, access.seen) - access.contact > limitMs;
  /** Whether one of the times differs by a minute from the stored one, in either direction. */
  const isDue = (time: 'contact' | 'seen'): boolean =>
    Math.abs(access[time] - saved[time]) >= RECORD_INTERVAL_MS;
  const tell = (): void => onChange({ locked, until: access.contact + limitMs });

  async function save(): Promise<void> {
    saved = access;
    await engine?.query(
      `INSERT INTO statebloom_meta (key, value) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [ACCESS_KEY, JSON.stringify(access)]
    );
  }

  function isLocked(): boolean {
    if (engine === undefined) return locked;
    const now = Date.now();
    if (!locked && isPast(now)) {
      locked = true;
      tell();
    }
    if (now > access.seen) {
      access = { contact: access.contact, seen: now };
      if (isDue('seen')) {
        save().catch((error: unknown) => {
          // Closed under it, or storage refused it: the next minute writes it again.
          if (engine !== undefined) console.error('[store] the time of use was not stored:', error);
        });
      }
    }
    return locked;
  }

  return {
    admit({ kind }) {
      if (isLocked() && REFUSED[kind]) throw new StoreLockedError();
    },
    close() {
      engine = undefined;
      clearInterval(timer);
    },
    async confirm(at) {
      const now = Date.now();
      const contact = Math.min(at, now);
      access = {
        // One that waited for a leader can be older than the last. A last one in the future is of a clock
        // that has been set right since, and the server's word replaces it.
        contact: access.contact > now ? contact : Math.max(contact, access.contact),
        seen: now,
      };
      if (locked || isDue('contact') || isDue('seen')) {
        const before = saved;
        try {
          await save();
        } catch (error) {
          saved = before; // the next one is stored at once
          throw error;
        }
      }
      locked = isPast(Date.now());
      tell();
    },
    isLocked,
    async open(opened) {
      const found = await readStamp(opened, ACCESS_KEY);
      const now = Date.now();
      access = found === null ? { contact: now, seen: now } : (JSON.parse(found) as typeof access);
      engine = opened;
      if (found === null) await save();
      else saved = access;
      locked = isPast(now);
      isLocked(); // notes the time of this boot
      timer = setInterval(isLocked, RECORD_INTERVAL_MS);
      (timer as unknown as { unref?: () => void }).unref?.();
      tell();
    },
  };
}
