// What `store-invariants.property.test.ts` generates, checks and counts (#691). The owner agreed the lists on
// 2026-12-29. They are fixed here, apart from the test, and were committed before any run: one that is changed
// to make a run pass shows in the history of this file.

/**
 * How many sequences a run plays, and how long each may be. The size of CI is the largest that keeps the test
 * under 60 seconds there, and a release plays 100 times as many.
 */
export const CI = { maxActions: 24, sequences: 600 };
export const RELEASE = { ...CI, sequences: CI.sequences * 100 };

/** The seed of both sizes. A failure prints it with the shrunk sequence. */
export const SEED = 691;

/** How often a run of the CI size reaches each action, and fails each statement, at the least. */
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
} as const;

/** What holds after every step, by the name a failure prints. */
export const INVARIANTS = {
  'stored means kept':
    'A write whose emit resolved is still in the log, or confirmed by the server, or was replaced by a later write before it was sent, or was removed by a revocation or a discard of the sequence.',
  'revoked means gone':
    'After a revocation has resolved, no query or sync reads or sends a row, an intent or a conflict of that scope.',
  'a revocation removes nothing else':
    'The rows, intents and conflicts of every other project are unchanged, with integer ids and with UUIDs.',
  'no silent overwrite':
    'A write made on a stale revision is never shown as confirmed without the ack of the server, and a conflict the server returned stays listed until the user answers it.',
  'one answer everywhere':
    'Once every answer has arrived and no fault is pending, `project`, the SQL overlay, `listConflicts`, `listRejects` and what is sent agree.',
  'unsent writes get sent':
    'Once the connection is back, every queued write reaches the server without a reload, and the number of unanswered writes goes to 0.',
} as const;

export type ActionKind = keyof typeof ACTIONS;
export type Invariant = keyof typeof INVARIANTS;
