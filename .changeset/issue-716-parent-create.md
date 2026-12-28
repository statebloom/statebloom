---
'@statebloom/local-first': minor
---

A schema can say that the rows of a table belong to rows of another one (#716): `entities: { tasks: 'id', comments: { id: 'id', parent: { column: 'task_id', table: 'tasks' } } }`. A write that names a parent is then not sent while the create of that parent waits for the server's answer. Before, a comment made offline with its task was refused, and its text reverted, when the task's create had to be retried. When the server refuses the parent's create, the write is refused with it, in the same atomic write, and listed by `listRejects` on its own. A schema that names no parent behaves as before, and the stored log does not change.

The value type of `EntityTables`, and so of `ClientSchema.entities`, is `EntityTable | string`. Code that reads an id column from a value of that type takes `.id` when it is an object. A schema written with `satisfies ClientSchema` keeps its own type.
