---
layout: ../layouts/MarkdownDocsLayout.astro
title: 'Recipes, and what the catalog leaves out'
description: 'An avatar group and a styled link built from what ships, and what to use for the common components the catalog does not have.'
---

# Recipes, and what the catalog leaves out

A recipe is markup and CSS that you copy into your application. It adds no export to the packages, so you own
it and change it as you like. Both recipes read the design tokens, so load
[`styles.css` or `tokens.css`](/theming/) on the page.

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

## Left out of the catalog

The catalog has no tag input, time picker, tree, stepper or timeline.

| Component   | Use instead                                                                                                                                                                                                |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tag input   | For tags from a known set, [`<sb-checkbox-group>`](/components/checkbox-group/). For free text, one [`<sb-input>`](/components/input/) whose value your application splits on commas.                     |
| Time picker | The native `<input type="time">` with a `<label>`.                                                                                                                                                         |
| Tree        | Nested lists with `<details>` and `<summary>`. For a tree of navigation links, [`<sb-side-nav>`](/components/side-nav/) styles them.                                                                       |
| Stepper     | For the steps of a task, an `<ol>` with `aria-current="step"` on the current one, or [`<sb-progress>`](/components/progress/). For a number with plus and minus, [`<sb-number-input>`](/components/number-input/). |
| Timeline    | An `<ol>` with one `<time datetime>` per entry. [`<sb-item>`](/components/item/) lays out the text of an entry.                                                                                            |
