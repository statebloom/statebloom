// Stage 2 of the "one spectrum" tutorial: the same member picker as `member-picker-stage1.ts`, with
// a real `RovingTabindexController` attached, and nothing else changes. `defineView`'s generated
// element implements `ReactiveControllerHost`, so `state(props, host)` can construct a controller
// against `host` (the element itself) right there, with no external wiring at the call site that
// constructs the element (see `define-view-element.ts`'s self-attachment note and
// `define-view-render.test.ts`'s "lets state() self-attach a controller" case, which this
// component mirrors).
//
// Diff against stage 1, in full:
//   - `state: () => ({ query, membersId })` becomes `state: (_props, host) => { ...; return { query,
//     membersId }; }`: the same state shape, plus the controller construction line.
//   - The template gains two attribute hooks, `data-list` on the `<ul>` and `data-option` on each
//     `<li>`, for the controller's injected `container`/`items` accessors to find. The controller
//     then applies `role="listbox"`/`role="option"` and manages `tabindex`, `aria-selected` and
//     `data-highlighted` itself; nothing in this file sets those attributes by hand.
//   - Filtering, the input binding, and the rendered markup are otherwise byte-identical to stage 1.
import { defineView, html, signal } from '@statebloom/view';
import { RovingTabindexController } from '@statebloom/view/controllers';
import { filterMembers, MEMBERS } from './member-data';

export const MEMBER_PICKER_STAGE2_TAG = 'sb-member-picker-stage2';

// Numbers the pickers, so each one's list can point at its own visible name.
let pickerCount = 0;

export function defineMemberPickerStage2(
  tag: `${string}-${string}` = MEMBER_PICKER_STAGE2_TAG
): CustomElementConstructor {
  // `defineView` builds a new class on every call. Without this guard, calling this factory twice
  // (e.g. once per test) would mint two distinct constructors for the same tag and trip
  // `defineElement`'s collision default (which throws in dev/test). Checking first makes repeat
  // calls a true no-op instead of relying on the collision path to discard the second.
  const existing = customElements.get(tag);
  if (existing) return existing;
  return defineView({
    tag,
    // `_props` is unused (this component declares no `props`). The second parameter, `host`, is the
    // hosting mechanism: the element itself, typed `ReactiveControllerHost & HTMLElement`.
    state: (_props, host) => {
      const query = signal('');
      const membersId = `${MEMBER_PICKER_STAGE2_TAG}-members-${++pickerCount}`;
      new RovingTabindexController(host, {
        container: () => host.querySelector('[data-list]'),
        items: () => [...host.querySelectorAll<HTMLElement>('[data-option]')],
      });
      return { query, membersId };
    },
    template: ({ query, membersId }) => {
      const filtered = filterMembers(MEMBERS, query());
      return html`
        <div data-testid="member-picker">
          <label>
            Filter members
            <input
              data-testid="member-picker-input"
              type="text"
              .value=${query()}
              @input=${(event: Event) => query.set((event.target as HTMLInputElement).value)}
            />
          </label>
          <p id=${membersId}>Members</p>
          <ul data-list aria-labelledby=${membersId} data-testid="member-picker-list">
            ${filtered.map(
              (member) =>
                html`<li data-option data-testid="member-picker-option">${member.name}</li>`
            )}
          </ul>
        </div>
      `;
    },
  });
}
