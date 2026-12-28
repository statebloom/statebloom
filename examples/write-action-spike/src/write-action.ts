// A write that a person can make, declared once, and everything that can become of it as one value.
//
//   const rename = writeAction({
//     store, id,
//     allowed: () => role() === 'editor' || 'Only editors can rename a project.',
//     parse: (text: string) => text.trim() === '' ? { problem: 'Enter a name.' } : { change: { name: text.trim() } },
//     auditLabel: 'project.name.update',
//     says: { saved: 'Name saved', refused: 'The name was not saved', conflict: 'Someone else changed the name' },
//   });
//   rename.run(input.value);            // writes, unless it is not allowed, invalid, unchanged or under way
//   rename.show({ ready, notAllowed, invalid, saving, refused, conflict, saved })   // one view for each state
//
// `show()` takes a function for every state, so TypeScript reports the one that a view leaves out.
import type { EntityId, IntentId } from '@statebloom/core';
import type { LocalStore } from '@statebloom/local-first';
import { announce, signal } from '@statebloom/view';

export type WriteState<V> =
  | { readonly kind: 'ready' }
  | { readonly kind: 'notAllowed'; readonly reason: string }
  | { readonly kind: 'invalid'; readonly problem: string }
  | { readonly change: Partial<V>; readonly kind: 'saving' }
  /** `undo()` writes the values from before. */
  | { readonly kind: 'saved'; readonly undo: () => void }
  /** The server refused it. `change` is what the person wanted. */
  | {
      readonly change: Partial<V>;
      readonly discard: () => void;
      readonly kind: 'refused';
      readonly retry: () => void;
    }
  /** Somebody else changed the record first. */
  | {
      readonly keepMine: () => void;
      readonly kind: 'conflict';
      readonly mine: Partial<V>;
      readonly takeTheirs: () => void;
      readonly theirs: V;
    };

export interface WriteActionOptions<V extends object, Input> {
  /** `true`, or why not, in words for the user. Read as a signal. */
  readonly allowed?: () => true | string;
  /** Semantic label with dots, such as `project.name.update`. */
  readonly auditLabel: string;
  readonly id: EntityId;
  readonly parse: (input: Input, current: V) => { change: Partial<V> } | { problem: string };
  /** Spoken to screen readers when the state is reached. */
  readonly says: { readonly conflict: string; readonly refused: string; readonly saved: string };
  readonly store: LocalStore<V>;
}

export type WriteViews<V, T> = {
  readonly [K in WriteState<V>['kind']]: (state: Extract<WriteState<V>, { kind: K }>) => T;
};

export interface WriteAction<V, Input> {
  /** Writes. Returns whether it did. */
  run(input: Input): boolean;
  /** Calls the view of the current state. Read it in a template. */
  show<T>(views: WriteViews<V, T>): T;
  /** The current state. Read it in a template. */
  state(): WriteState<V>;
}

export function writeAction<V extends object, Input>(
  options: WriteActionOptions<V, Input>
): WriteAction<V, Input> {
  const { auditLabel, id, parse, says, store } = options;
  const written = signal<{ before: Partial<V>; intentId: IntentId } | undefined>(undefined);
  const problem = signal<string | undefined>(undefined);
  let spoken: string | undefined;

  const current = (): V => {
    const row = store.project(id);
    if (row === undefined) throw new Error('writeAction: the store has no such record');
    return row.value;
  };

  function write(change: Partial<V>, expectedRevision?: number): void {
    const now = current();
    const before = Object.fromEntries(
      Object.keys(change).map((key) => [key, now[key as keyof V]])
    ) as Partial<V>;
    problem.set(undefined);
    const intentId = store.update(id, change, {
      auditLabel,
      ...(expectedRevision === undefined ? {} : { expectedRevision }),
    });
    written.set({ before, intentId });
  }

  function state(): WriteState<V> {
    const allowed = options.allowed?.() ?? true;
    if (allowed !== true) return { kind: 'notAllowed', reason: allowed };
    const said = problem();
    if (said !== undefined) return { kind: 'invalid', problem: said };
    const last = written();
    if (last === undefined) return { kind: 'ready' };
    const { log } = store;
    const { intentId } = last;
    const conflict = log.conflicts.find((it) => it.intentId === intentId);
    if (conflict !== undefined) {
      return {
        kind: 'conflict',
        keepMine() {
          store.adoptConflict(intentId);
          write(conflict.change, conflict.serverRevision);
        },
        mine: conflict.change,
        takeTheirs() {
          store.adoptConflict(intentId);
          written.set(undefined);
        },
        theirs: conflict.serverValue,
      };
    }
    const refused = log.rejects.find((it) => it.intentId === intentId);
    if (refused !== undefined) {
      const discard = (): void => {
        store.acknowledgeReject(intentId);
        written.set(undefined);
      };
      return {
        change: refused.change,
        discard,
        kind: 'refused',
        retry() {
          discard();
          write(refused.change);
        },
      };
    }
    const open = log.intents.find((it) => it.id === intentId);
    if (open?.status === 'queued' || open?.status === 'pending') {
      return { change: open.change, kind: 'saving' };
    }
    return { kind: 'saved', undo: () => write(last.before) };
  }

  store.subscribe(() => {
    const { kind } = state();
    const key = `${kind}:${written()?.intentId}`;
    if (key === spoken) return;
    spoken = key;
    if (kind === 'saved' || kind === 'refused' || kind === 'conflict') announce(says[kind]);
  });

  return {
    run(input) {
      const { kind } = state();
      if (kind === 'notAllowed' || kind === 'saving' || kind === 'conflict') return false;
      const now = current();
      const parsed = parse(input, now);
      if ('problem' in parsed) {
        problem.set(parsed.problem);
        return false;
      }
      const { change } = parsed;
      const isSame = Object.entries(change).every(([key, value]) => now[key as keyof V] === value);
      if (isSame) {
        problem.set(undefined);
        return false;
      }
      if (kind === 'refused') store.acknowledgeReject(written()!.intentId);
      write(change);
      return true;
    },
    show(views) {
      const now = state();
      return (views[now.kind] as (it: typeof now) => ReturnType<(typeof views)['ready']>)(now);
    },
    state,
  };
}
