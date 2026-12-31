// The sequences that once broke an invariant, shrunk, each under the number of its issue. The randomized test
// plays them before it generates any. Add one with the fix of its issue and never change it afterwards.
import type { Sequence } from './store-model.js';

export const CORPUS: ReadonlyArray<Sequence & { readonly issue: number }> = [
  // A project's revocation left a synced comment whose task is in the half of a snapshot that has not arrived.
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
    ids: 'integer',
    issue: 691,
  },
  // And the refused create of a comment whose task was refused too and dismissed by the user.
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
    ids: 'integer',
    issue: 691,
  },
  // A revocation of the other project takes the synced comment too, and the feed brings it back.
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
      { kind: 'revoke', scope: 1 },
      {
        foreign: 'edit',
        isRepeated: false,
        isSplit: false,
        kind: 'sync',
        pick: 0,
        table: 'comments',
        what: 'changes',
      },
    ],
    ids: 'integer',
    issue: 691,
  },
  // A query under way gave the page the rows of a project after its revocation had resolved.
  {
    actions: [
      {
        foreign: 'edit',
        isRepeated: false,
        isSplit: false,
        kind: 'sync',
        overlaps: true,
        pick: 0,
        table: 'tasks',
        what: 'changes',
      },
      { kind: 'revoke', scope: 1 },
    ],
    ids: 'integer',
    issue: 692,
  },
  // A snapshot that arrived before the server confirmed a comment's create, and waited behind another batch,
  // collected the create. A revocation of the other project then took the edit of the comment.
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
      { kind: 'answer', verdict: 'judge' },
      {
        foreign: 'edit',
        isRepeated: false,
        isSplit: false,
        kind: 'sync',
        overlaps: true,
        pick: 0,
        table: 'comments',
        what: 'snapshot',
      },
      {
        foreign: 'none',
        isRepeated: false,
        isSplit: false,
        kind: 'sync',
        overlaps: true,
        pick: 0,
        table: 'comments',
        what: 'snapshot',
      },
      {
        field: 'title',
        isSent: true,
        isStale: false,
        kind: 'write',
        op: 'update',
        overlaps: true,
        pick: 4,
        table: 'comments',
      },
      { kind: 'answer', verdict: 'judge' },
      { kind: 'revoke', scope: 2 },
    ],
    ids: 'integer',
    issue: 1055,
  },
  // The model was wrong, not the store. The delete of a comment's task was delivered twice and only the second
  // delivery was stored, which the model took for a batch the store does not have. The revocation of the other
  // project then rightly took the comment, whose task was not here any more, with its edit.
  {
    actions: [
      {
        field: 'title',
        isSent: false,
        isStale: false,
        kind: 'write',
        op: 'update',
        pick: 1,
        table: 'comments',
      },
      {
        foreign: 'none',
        isRepeated: false,
        isSplit: true,
        kind: 'sync',
        pick: 0,
        table: 'tasks',
        what: 'snapshot',
      },
      { kind: 'revoke', overlaps: true, scope: 1 },
      { after: 0, at: 5, isLasting: false, kind: 'fault', overlaps: true },
      {
        foreign: 'delete',
        isRepeated: true,
        isSplit: false,
        kind: 'sync',
        overlaps: true,
        pick: 0,
        table: 'tasks',
        what: 'changes',
      },
      {
        foreign: 'none',
        isRepeated: true,
        isSplit: false,
        kind: 'sync',
        overlaps: true,
        pick: 0,
        table: 'tasks',
        what: 'changes',
      },
      { after: 0, at: 38, isLasting: false, kind: 'fault' },
    ],
    ids: 'integer',
    issue: 1069,
  },
  // Another client made a task with the id of the page's unsent create, and its comment arrived first. The
  // revocation took the create for the task's, and left the comment.
  {
    actions: [
      {
        field: 'title',
        isSent: false,
        isStale: false,
        kind: 'write',
        op: 'create',
        pick: 0,
        table: 'tasks',
      },
      {
        foreign: 'claim',
        isRepeated: false,
        isSplit: false,
        kind: 'sync',
        pick: 1,
        table: 'comments',
        what: 'changes',
      },
      { kind: 'revoke', scope: 2 },
    ],
    ids: 'integer',
    issue: 1114,
  },
  // Another client made a task with the id of the page's unsent create, and its row arrived. The server refused
  // the create, and the page's edit of it overwrote that row.
  {
    actions: [
      {
        field: 'title',
        isSent: false,
        isStale: false,
        kind: 'write',
        op: 'create',
        pick: 0,
        table: 'tasks',
      },
      {
        field: 'title',
        isSent: false,
        isStale: false,
        kind: 'write',
        op: 'update',
        pick: -1,
        table: 'tasks',
      },
      {
        foreign: 'claim',
        isRepeated: false,
        isSplit: false,
        kind: 'sync',
        pick: -1,
        table: 'tasks',
        what: 'changes',
      },
    ],
    ids: 'integer',
    issue: 1115,
  },
  // The same with a delete, which took that row away.
  {
    actions: [
      {
        field: 'title',
        isSent: false,
        isStale: false,
        kind: 'write',
        op: 'create',
        pick: 0,
        table: 'tasks',
      },
      {
        field: 'title',
        isSent: false,
        isStale: false,
        kind: 'write',
        op: 'delete',
        pick: -1,
        table: 'tasks',
      },
      {
        foreign: 'claim',
        isRepeated: false,
        isSplit: false,
        kind: 'sync',
        pick: -1,
        table: 'tasks',
        what: 'changes',
      },
    ],
    ids: 'integer',
    issue: 1115,
  },
];
