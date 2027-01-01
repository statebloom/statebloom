// What `store-invariants.property.test.ts` generates, checks and counts (#691). The owner agreed the lists on
// 2026-12-29. They are fixed here, apart from the test, and were committed before any run: one that is changed
// to make a run pass shows in the history of this file. The defects of #1102 to #1109 added the second part of
// `ACTIONS` and the last sentences of some invariants on 2026-12-31, and took nothing away. Those of #1121 and
// #1122 added `droppedCreate` and `late` to it. #1128 added `heldConflict` and the sentence on a choice.

/**
 * How many sequences a run plays, and how long each may be. The size of CI is the largest that keeps the test
 * under 60 seconds there, and a release plays 100 times as many.
 */
export const CI = { maxActions: 24, sequences: 600 };
export const RELEASE = { ...CI, sequences: CI.sequences * 100 };

/** The seed of the CI size and of shard 0. A failure prints the seed with the shrunk sequence and its path. */
export const SEED = 691;

/**
 * The part of `sequences` one of several parallel runs plays, and its seed. `value` is `index/of`, with
 * `index` from 0: the workflow "Store invariants" splits the release size so. Without it, one run plays all.
 */
export function shardOf(sequences: number, value = '0/1') {
  const [, index, of] = /^(\d+)\/(\d+)$/.exec(value)?.map(Number) ?? [];
  if (index === undefined || of === undefined || index >= of) {
    throw new Error(`a shard is "index/of", with index below of, not "${value}"`);
  }
  return {
    index,
    seed: SEED + index,
    sequences: Math.floor(sequences / of) + (index < sequences % of ? 1 : 0),
  };
}

/**
 * How often a run of the CI size reaches each action, and fails each statement, at the least. Each shard of the
 * release size plays more sequences than that, and is held to the same.
 */
export const REACHED = { action: 50, failedStatement: 5 };

/** What a sequence is made of. */
export const ACTIONS = {
  answer:
    'The server answers the oldest sent write with an ack, a conflict or a reject, or the request fails.',
  connection: 'The connection drops and returns: every request fails until it does.',
  fault: 'A statement of the store fails once, or for good.',
  revoke: 'A project or the workspace is revoked.',
  settle: 'The user answers a conflict, acknowledges a reject, or decides an unanswered write.',
  sync: 'A sync batch arrives: newer rows, a delete, or a reset that ends with a snapshot-end.',
  write:
    'The page writes to an entity of a project: a create, an edit, an edit that replaces an unsent one, or a delete.',

  blank: 'The submit port resolves without a verdict, whether or not the server applied the write.',
  claim:
    'Another client makes a task with the id of a create the server refused or has not received, and a comment on it, which may arrive first.',
  crossed:
    'A project is revoked while tasks refer to tasks of other projects, in a column named like the key of a comment, and some tasks are in no project.',
  droppedCreate:
    'The user drops a create without an answer, with an unsent write to its row or to a child of it in the log.',
  during: 'The page writes, an answer arrives or a revocation is asked for while a step is stored.',
  failedEmit: 'An emit made while a step is stored fails.',
  heldConflict:
    'The user answers a conflict of a write that was not sent, since its create was refused or dropped and another row has its id.',
  late: 'The store receives a write that the page made before it heard of the action between.',
  refusedParent:
    'The server refuses a create while a step is stored, with an unsent write to a child of it in the log.',
  remake:
    'Another client deletes a row and makes one with its id again at a higher revision. One batch or two deliver it.',
  restart: 'The same at revision 1, when the feed delivers the delete and no write waits.',
} as const;

/** What holds after every step, by the name a failure prints. */
export const INVARIANTS = {
  'stored means kept':
    'A write whose emit resolved is still in the log, or confirmed by the server, or was replaced by a later write before it was sent, or was removed by a revocation or a discard of the sequence.',
  'revoked means gone':
    'After a revocation has resolved, no query or sync reads or sends a row, an intent or a conflict of that scope. A create is of the project it names, whether or not its row is still there.',
  'a revocation removes nothing else':
    'The rows, intents and conflicts of every other project are unchanged, with integer ids and with UUIDs. So are those in no project, and those that name something of the project in a column their table does not declare.',
  'no silent overwrite':
    'A write made on a stale revision is never shown as confirmed without the ack of the server, and a conflict the server returned stays listed until the user answers it. The server never accepts a write over a change of another client that the page had not seen, and a write confirmed on a row that was deleted does not outlive the arrival of a new row with its id. While the refusal of a create is listed, a write made on the row of that create changes a row of another client only when the user chose so, and a write listed as a conflict is never sent.',
  'one answer everywhere':
    'Once every answer has arrived and no fault is pending, `project`, the SQL overlay, `listConflicts`, `listRejects` and what is sent agree. A write listed as refused is never sent.',
  'unsent writes get sent':
    'Once the connection is back, every queued write reaches the server without a reload, and the number of unanswered writes goes to 0, also after a `submit` that resolved without a verdict.',
} as const;

export type ActionKind = keyof typeof ACTIONS;
export type Invariant = keyof typeof INVARIANTS;
