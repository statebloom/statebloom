A list whose items the user can put in another order. You write the list. Each item gets a button, its handle,
before its text, or after it on a touch screen. Wrap a `<ul>` or an `<ol>` and give each item its id:

```html
<sb-reorder-list>
  <ol aria-label="Steps">
    <li data-reorder-list-item="write">Write the text</li>
    <li data-reorder-list-item="draw">Draw the pictures</li>
    <li data-reorder-list-item="print">Print the book</li>
  </ol>
</sb-reorder-list>
```

```ts
import { defineReorderList } from '@statebloom/view/reorder-list';

defineReorderList(); // registers <sb-reorder-list>

const list = document.querySelector('sb-reorder-list > :is(ol, ul)')!;
const itemOf = (id: string) => list.querySelector(`[data-reorder-list-item="${id}"]`)!;

list.addEventListener('item-move', ({ detail: { id, nextId } }) => {
  list.insertBefore(itemOf(id), nextId === null ? null : itemOf(nextId));
});
```

**Dragging.** The user drags an item by its handle, with a mouse, a finger or a pen. The other items make room, and
the list scrolls when the pointer is near an edge. A finger anywhere else on the item scrolls the page. <kbd>Esc</kbd>
or a second finger puts the item back. A tap or a click on the handle opens a menu with the same moves, for
everybody who cannot drag. The list has to be one column.

**Your page moves the item.** The element reports the move with `item-move` and changes no order itself. `detail`
has:

- `id`: the item that moves;
- `previousId` and `nextId`: the items it comes between, `null` at the start or the end;
- `from` and `to`: its old and new position, from 0.

With a framework, listen on the element, update your data and render the list again, with the id as the key of each
item.

**Store the move with `commit`.** It is a property of the element, runs after `item-move` and may return a promise:

```ts
document.querySelector('sb-reorder-list')!.commit = async ({ id, previousId, nextId }) => {
  const body = JSON.stringify({ previousId, nextId });
  const response = await fetch(`/steps/${id}/position`, { method: 'POST', body });
  if (!response.ok) throw new Error('The step was not moved.');
};
```

When it throws or rejects, the move is undone, a screen reader user is told, and the item gets one brief tint. To
refuse a move at once, cancel the event with `event.preventDefault()`; `commit` does not run then, and nothing is
tinted, since nothing failed to be saved.

**Show the old order again** if your page has shown the move already. The element moves no node: when the page does,
before or after your promise rejects, the item slides back and is tinted. Under reduced motion it jumps back and is
still tinted. The tint is `--sb-danger-soft` with a line of `--sb-danger-strong`, which forced colors keep.

**Say why.** The element shows which item went back, and your page says why, for example with a
[toast](/components/toast/) that offers to try again. Put `<sb-toaster></sb-toaster>` in the page:

```ts
import { defineToaster, toast } from '@statebloom/view/overlays';

defineToaster();

type Move = ReorderListItemMoveDetail; // from '@statebloom/view/reorder-list'

const show = ({ id, nextId }: Move) =>
  list.insertBefore(itemOf(id), nextId === null ? null : itemOf(nextId));

async function store(move: Move) {
  try {
    await save(move);
  } catch (error) {
    showSavedOrder(); // from your stored data, not from a copy taken before this move
    toast.error(`The order was not saved. ${(error as Error).message}`, {
      action: {
        label: 'Try again',
        onClick: () => {
          show(move);
          void store(move).catch(() => {});
        },
      },
    });
    throw error; // tells the element
  }
}

document.querySelector('sb-reorder-list')!.commit = store;
```

`save()` and `showSavedOrder()` are yours. A second try is a call of your own, so the element does not mark the item
if it fails again: the new toast says so.

**Your page can show the move later,** for example when a server has answered. A dropped item stays where it was dropped
until then, and goes back when `commit` fails or the user drags another item first. The element remembers a move until the
item is in its new place or gone, and the next move counts from there. A promise that resolves does not end this: show
the new order.

`commit` runs for each move at once, also while an earlier one is pending. When two moves of one item are pending, the
last one decides: if only the earlier one fails, nothing is undone. If the last one fails, the item counts from where
the page shows it. Send them one after the other if your server has to get them in order.

**Keys.** <kbd>Alt</kbd> with <kbd>↑</kbd> or <kbd>↓</kbd> on a handle moves the item by one place, and the focus
stays on the handle. <kbd>Enter</kbd> opens a menu that also has "Move to top" and "Move to bottom". Each move is
announced with the new position.

**Names.** A handle is named after the text of its item without buttons and fields: "Reorder Write the text". For a
long item give a shorter name: `element.itemLabel = (id) => titles[id]`.

**Your own handle.** Write an empty button in every item, where you want it:

```html
<sb-reorder-list>
  <ul aria-label="Columns">
    <li data-reorder-list-item="name">
      <button type="button" data-reorder-list-handle hidden></button> Name
    </li>
    <li data-reorder-list-item="date">
      <button type="button" data-reorder-list-handle hidden></button> Date
    </li>
  </ul>
</sb-reorder-list>
```

The element takes `hidden` off when it is ready. It then adds no buttons of its own, and an item without one cannot be moved by itself. A button with content of yours
keeps its look and its name.

An `<li>` without `data-reorder-list-item` is no item of the order: a total at the end, or a row with a field for a new
item.

**Without JavaScript** the list is your plain list in the order you wrote, and it cannot be changed. The element's own
handles are not there. Yours stay out of sight because of `hidden`, so nobody finds a button that does nothing. The same
holds when the script fails to load. Offer a form for the order if it has to work there.

To store the order, see [Order that the user sets](/recipes/#order-that-the-user-sets).

## Framework
