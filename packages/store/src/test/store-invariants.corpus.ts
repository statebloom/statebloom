// The sequences that once broke an invariant, shrunk, each under the number of its issue. The randomized test
// plays them before it generates any. Add one with the fix of its issue and never change it afterwards.
import type { Sequence } from './store-model.js';

export const CORPUS: ReadonlyArray<Sequence & { readonly issue: number }> = [];

/**
 * Sequences that break "revoked means gone" today. A project's revocation finds a comment by its task, and
 * misses it when the store holds neither the row nor the create of that task. The random sequences are not
 * held to this (`orphans` in store-model.ts), and these are. Whether such a comment goes or stays is the
 * owner's to decide. Once it goes, they move to {@link CORPUS} and the exemption goes too.
 */
export const KNOWN_GAPS: ReadonlyArray<Sequence & { readonly gap: string }> = [
  {
    actions: [
      {
        foreign: 'none',
        isRepeated: false,
        isSplit: true,
        kind: 'sync',
        pick: 0,
        table: 'tasks',
        what: 'snapshot',
      },
      { kind: 'revoke', scope: 2 },
    ],
    gap: 'a synced comment whose task is in the half of a snapshot that has not arrived',
    ids: 'integer',
  },
  {
    actions: [
      {
        field: 'title',
        isSent: true,
        isStale: false,
        kind: 'write',
        op: 'create',
        pick: 0,
        table: 'tasks',
      },
      {
        field: 'title',
        isSent: true,
        isStale: false,
        kind: 'write',
        op: 'create',
        pick: -1,
        table: 'comments',
      },
      { kind: 'answer', verdict: 'refuse' },
      { choice: 'drop', kind: 'settle', pick: 0 },
      { kind: 'revoke', scope: 1 },
    ],
    gap: 'the refused create of a comment whose task was refused too and dismissed by the user',
    ids: 'integer',
  },
];
