# What only a person can check

The scripts compare spoken text with an expected name, role, state and value. The agent reviews read
code and measurements. Neither can say whether the result makes sense to a person who listens. This
list is that part, in the order to do it. It includes the open items of #418.

A step fails when you could not do the task, heard something wrong or misleading, missed something you
needed, or heard the same thing twice. File a bug for it, then record the failure with its number.
A recorded failure blocks a release until a later result replaces it or the owner approves it
([what blocks a release](README.md#what-blocks-a-release)).

## 1. Set up

1. Check out the commit you want to test, then run `pnpm install` and
   `pnpm --filter gallery... run build`.
2. Run `pnpm --filter gallery exec vite preview` and open the address it prints in Safari. Add
   `?section=menu` to see one component.
3. Turn VoiceOver on with Command+F5. Set the speech rate you normally use.
4. Note the versions of macOS and Safari. The commands below use `26.2`; write your own.

Do parts 2 to 5 in Safari. Repeat part 3 in Chrome when you have the time, or on Windows with NVDA or
JAWS: a result is kept per screen reader and browser.

## 2. Every component, about two minutes each

Look away from the screen. For each section of the gallery, answer up to four questions:

| Check              | Do this                                                 | Ask yourself                                                                       |
| ------------------ | ------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `sr-reading`       | Read the demo with VO+Right Arrow from top to bottom    | Do I know what is there and what belongs together? Is anything read that is noise? |
| `sr-operation`     | Tab to each control and use it with the keys it says    | Do I know what it is, what state it is in, and what my key did?                    |
| `sr-overlay`       | Open what it opens, look around, close it with Escape   | Do I know that something opened, what it is, and where I am after it closed?       |
| `sr-announcements` | Do what makes it report something, without moving there | Do I hear it once, soon enough, and without losing what was being said?            |

Record one or more sections and checks in one command:

```bash
pnpm run conformance:record --section menu,menubar --check sr-operation,sr-overlay --result pass \
  --tool "VoiceOver 26.2" --browser "Safari 26.2" --os "macOS 26.2" --platform macOS \
  --notes "Every item is read once with its state. Closing returns to the button."
```

- For a failure use `--result fail --issue 123`.
- When a component has nothing to check, such as an overlay in a badge, use
  `--result not-applicable` and say so in the notes. Each section needs an answer to all four.
- Write what you heard into the notes. They are published on the docs site.

## 3. Listen for these in particular

Do them together with part 2, before you record the section.

1. **toast** (`sr-announcements`): success, error, action and persistent toasts are each heard exactly
   once, and an error interrupts. A toast with an action says that there is one. F6 reaches the
   region and leaves it. In a dialog a toast is heard once and can be reached.
2. **spinner**, **empty-state** (`sr-announcements`): the label is heard once, also right after a
   reload. A spinner and a toast from one click are both heard. An empty state is silent when the page
   renders again.
3. **date-picker** (all four): Return opens it and you hear the dialog, the month and the selected
   day. Arrow keys read each full date, and today as today. Page Up and Page Down leave no speech from
   the old month. Return selects and goes back to the button. In a range, the days between read as
   selected, and "Selected range" names both ends. Days out of range read as dimmed. A field with an
   error reads label, value and error. Repeat the arrow keys with QuickNav on.
4. **virtual-list**, **table** (`sr-reading`, `sr-operation`): Left and Right read a cell with its
   column header. Entering a cell announces the control in it, and Escape announces the cell. The
   VoiceOver cursor can press controls in cells. A sortable header says that it can be activated and
   its new order after Enter. A cell that ends in an ellipsis is read in full. After the current row
   scrolled away, the arrow keys still read the right row.
5. **select**, **combobox** (`sr-operation`): typing a name with a space moves to it and chooses
   nothing.
6. **menubar**, **menu**, **context-menu** (`sr-operation`, `sr-overlay`): Enter, Space and VO+Space
   run an item once. An item without a menu is not announced as having one. In a context menu the links
   of a card can be reached, a table row is still a row, and Escape goes back to where you were.
7. **command** (`sr-operation`): the field is announced as a field before any result, and as having a
   grid. With no results it is collapsed.
8. **accordion** (`sr-reading`): opened content can be read, collapsed content is not. Repeat this in
   Safari 26.1 or older if you have it.
9. **tooltip** (`sr-overlay`): the description is read, and the tooltip stays while its button has the
   focus and the pointer moves away.
10. **segmented-control** (`sr-operation`): a group of toggles is one named toolbar. A group inside it is
    not announced as a second one.
11. **input**, **declarative-form**, **checkbox** (`sr-operation`, `sr-announcements`): one invalid
    field, then several, are each read once. A hint is read after the error. Required is announced.
12. **resizable** (`sr-operation`): the name of the separator follows a change of language.

## 4. Without a screen reader

These are WCAG criteria the scripts measure only in part. Record them with the criterion as the check.

1. **400% zoom** (`2.4.11`): in a window 1280 px wide, zoom to 400% and open the popover, the dialog
   and a submenu. You can read each to its end and close it. A submenu under its item gets the focus,
   and Left Arrow goes back.

   ```bash
   pnpm run conformance:record --section popover,dialog,menu --check 2.4.11 --result pass \
     --tool "Browser zoom 400%" --browser "Safari 26.2" --os "macOS 26.2" \
     --notes "The long popover and dialog scroll to their end; the submenu can be reached and left."
   ```

2. **Voice Control** (`2.5.3`): turn it on in System Settings, Accessibility. Say "Click" and the
   visible text of the pagination buttons and of a Remove button. Record pagination and virtual-list.

   ```bash
   pnpm run conformance:record --section pagination,virtual-list --check 2.5.3 --result pass \
     --tool "Voice Control 26.2" --browser "Safari 26.2" --os "macOS 26.2" --platform macOS \
     --notes "Each button is pressed by the text it shows."
   ```

3. **Windows High Contrast** (`1.4.11`), on Windows: every focused, selected and highlighted item can be
   seen. The scripts only emulate it. Record menu, select, combobox, command, checkbox and switch.

## 5. Touch screen readers

VoiceOver on an iPhone or iPad and TalkBack on Android are not required yet, and no result of them
blocks a release except a failure. They become required after a first session with them (#607).

1. Build the gallery as in part 1, run `pnpm --filter gallery exec vite preview --host`, and open the
   network address it prints on the phone, on the same network. Record from the checkout that serves
   the page, so the result names the code the phone showed.
2. Turn on VoiceOver (Settings, Accessibility) or TalkBack (Settings, Accessibility).
3. Do part 2 for the components you try. Swipe right and left to move, and double-tap to activate.
4. **slider** (`sr-operation`): move to a slider. With VoiceOver swipe up and down, with TalkBack use
   the gesture or the volume keys your version has for sliders. The value changes one step at a time,
   each new value is spoken, and both thumbs of a range can be moved.
5. **virtual-list**, **table** (`sr-operation`): double-tap a row. It becomes the current row, is
   selected, and opens once. Double-tap an editable cell twice to edit it, and a checkbox in a row to
   tick it without opening the row. Some readers send a bare `click` here with no touch events: say in
   the notes what happened.

```bash
pnpm run conformance:record --section slider --check sr-operation --result pass \
  --tool "VoiceOver 26.2" --browser "Safari 26.2" --os "iOS 26.2" \
  --platform iOS --device "iPhone 17" --notes "Swiping up and down changes the value, which is read."
```

Use `--platform Android` with TalkBack and name the browser you used. A session with a person who
uses one of these readers has [a file of its own](sessions/README.md).

## 6. Finish

1. Run `pnpm run check:conformance` and `pnpm run check:accessibility-claims`.
2. Commit the changed files under `packages/ui/conformance/`. The next build of the docs site shows
   your results.
3. Tick the items on #418, and close it when every one is recorded.
