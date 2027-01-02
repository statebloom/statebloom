---
layout: ../layouts/MarkdownDocsLayout.astro
title: 'Recipes, and what the catalog leaves out'
description: 'An avatar group and a styled link built from what ships, how to store an order that the user sets, and what to use for the common components the catalog does not have.'
---

# Recipes, and what the catalog leaves out

A recipe is markup and CSS that you copy into your application. It adds no export to the packages, so you own
it and change it as you like. The avatar group and the styled link read the design tokens, so load
[`styles.css` or `tokens.css`](/theming/) on the page for them.

## Avatar group

A list of [`<sb-avatar>`](/components/avatar/) elements that overlap.

```html
<ul class="avatar-group" role="list" aria-label="Project members">
  <li><sb-avatar alt="Maya Okafor" initials="MO"></sb-avatar></li>
  <li><sb-avatar alt="Noor Haddad" initials="NH"></sb-avatar></li>
  <li><sb-avatar alt="Jonas Berg" initials="JB"></sb-avatar></li>
  <li><sb-avatar alt="3 more members" initials="+3"></sb-avatar></li>
</ul>
```

```css
.avatar-group {
  display: flex;
  margin: 0;
  padding: 0;
  list-style: none;
}

/* A border, so that forced colors keep the edge between two avatars. */
.avatar-group > li {
  display: flex;
  border: 2px solid var(--sb-surface);
  border-radius: 50%;
}

.avatar-group > li + li {
  margin-inline-start: -0.5rem;
}
```

```ts
import { defineAvatar } from '@statebloom/ui/avatar';

defineAvatar(); // registers <sb-avatar>
```

**Accessible name.** The `aria-label` names the list, and each avatar's `alt` names one item, so give every
avatar an `alt`. The last item says how many people are not shown. `role="list"` keeps the list in Safari,
which drops it from a list without bullets.

**Keyboard.** Nothing in the group takes focus, and <kbd>Tab</kbd> passes over it. To open the list of members,
put a button or a link with its own name next to the group.

## Styled link

An `<a href>` with the accent color and the focus ring of the components. It needs no script.

```html
<p>See <a class="app-link" href="/projects">all projects</a>.</p>
```

```css
.app-link {
  border-radius: var(--sb-radius-sm);
  color: var(--sb-accent-strong);
  text-decoration: underline;
  text-underline-offset: 0.2em;
}

.app-link:hover {
  color: var(--sb-accent-strong-hover);
  text-decoration-thickness: 2px;
}

.app-link:focus-visible {
  outline: var(--sb-focus-ring-width) solid var(--sb-focus-ring);
  outline-offset: 2px;
}
```

**Accessible name.** The text of the link. Say where it goes ("all projects"), since screen readers can list
the links of a page without the text around them.

**Keyboard.** <kbd>Tab</kbd> moves to the link and <kbd>Enter</kbd> follows it, as for any link.

Keep the underline for a link inside a sentence, so that color is not the only sign of it. For a link that
looks like a button, wrap it in [`<sb-button>`](/components/button/).

## Order that the user sets

How to store what [`<sb-reorder-list>`](/components/reorder-list/) and a [table](/components/table/) with
`reorder-column` report, so that one move writes one row, and a
move never conflicts with an edit of the item.

**A table of its own.** Keep the position apart from the item:

```sql
CREATE TABLE task_position (
  task_id uuid PRIMARY KEY REFERENCES task (id) ON DELETE CASCADE,
  sort_key text COLLATE "C" NOT NULL
);

SELECT task.*
FROM task
JOIN task_position ON task_position.task_id = task.id
ORDER BY task_position.sort_key, task.id;
```

Two people can then rename and move the same task at the same time, since these are changes of two rows. With a
`position` column in `task`, the second of them gets a conflict.

**A key is text, and between two keys there is always room for another.** A number for each position would
rewrite every item after the one that moved. This function makes a key between two others, where `null` is the
start or the end of the list:

```ts
const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const randomDigit = () => DIGITS[1 + Math.floor(Math.random() * (DIGITS.length - 1))];

/** A key after `low` and before `high`. `low` has to sort before `high`. */
function keyBetween(low: string | null, high: string | null): string {
  let key = '';
  for (let index = 0; ; index += 1) {
    const from = low === null ? 0 : DIGITS.indexOf(low.charAt(index) || '0');
    const to = high === null ? DIGITS.length : DIGITS.indexOf(high.charAt(index));
    if (to - from > 1) {
      // Next to the neighbour at an end of the list, so that keys stay short when items are added there.
      const middle = Math.floor((from + to) / 2);
      const digit = high === null && low !== null ? from + 1 : low === null && high !== null ? to - 1 : middle;
      return key + DIGITS[digit] + randomDigit() + randomDigit() + randomDigit();
    }
    key += DIGITS[from];
    // One digit lower than `high`: everything that follows is before it.
    if (to > from) high = null;
  }
}
```

The three random digits at the end keep two people who move an item to the same place at the same time from making
the same key.

**`COLLATE "C"` on the server.** The keys sort by their bytes. A Postgres database mostly has the collation of a
language, where `a` sorts before `B`, and the order on the server would then differ from the one on the page. Put
it on the column, as above, and an index on the column has it too. In JavaScript compare keys with `<`, and not
with `localeCompare()`.

**Equal keys can still happen**, for example after an import. There is no key between two equal ones, so the
list needs two rules. Sort by the id after the key, so that everybody sees the same order. And when an item
moves between equal keys, give the ones after it new keys as well:

```ts
interface Position {
  readonly id: string;
  readonly key: string;
}

/** The rows to write when `id` moves behind `previousId`. `order` is sorted by key, then by id. */
function positionsToWrite(
  order: readonly Position[],
  { id, previousId }: { readonly id: string; readonly previousId: string | null }
): Position[] {
  const others = order.filter((position) => position.id !== id);
  const start = others.findIndex((position) => position.id === previousId) + 1;
  let low = others[start - 1]?.key ?? null;
  let end = start;
  while (low !== null && end < others.length && others[end]!.key <= low) end += 1;
  const high = others[end]?.key ?? null;
  return [id, ...others.slice(start, end).map((position) => position.id)].map((moved) => {
    low = keyBetween(low, high);
    return { id: moved, key: low };
  });
}
```

It returns one row, and more only to repair equal keys. Call it in the handler of `item-move` with the detail of
the event, and write the rows in one transaction. A new item gets `keyBetween(lastKey, null)`.

## Left out of the catalog

The catalog has no tag input, time picker, tree, stepper or timeline.

| Component   | Use instead                                                                                                                                                                                                |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tag input   | For tags from a known set, [`<sb-checkbox-group>`](/components/checkbox-group/). For free text, one [`<sb-input>`](/components/input/) whose value your application splits on commas.                     |
| Time picker | The native `<input type="time">` with a `<label>`.                                                                                                                                                         |
| Tree        | Nested lists with `<details>` and `<summary>`. For a tree of navigation links, [`<sb-side-nav>`](/components/side-nav/) styles them.                                                                       |
| Stepper     | For the steps of a task, an `<ol>` with `aria-current="step"` on the current one, or [`<sb-progress>`](/components/progress/). For a number with plus and minus, [`<sb-number-input>`](/components/number-input/). |
| Timeline    | An `<ol>` with one `<time datetime>` per entry. [`<sb-item>`](/components/item/) lays out the text of an entry.                                                                                            |
