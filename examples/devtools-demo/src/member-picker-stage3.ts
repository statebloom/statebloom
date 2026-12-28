// Stage 3 of the "one spectrum" tutorial: the eject. Rewritten as the explicit element + `mount*` +
// options split (the shape `ToasterElement.ts` + `mountToaster.ts` use), for a surface whose
// input (which members to show, what selecting one means) needs to cross an audited boundary
// instead of staying internal state.
//
// `signal`, `html`, `render`, `effect`, and `RovingTabindexController`, with the same `container`/
// `items` accessors as `member-picker-stage2.ts`, carry over verbatim; that identity is the point
// of the stage. The one addition is `onActivate`: Enter and Space on the focused option select it, so
// the `@click` that stage 3 adds for `onSelect` has a keyboard path. The option also carries
// `role="option"` in the template, which the controller sets at runtime too: the
// `click-on-non-interactive` lint rule cannot see what a controller adds, so without it the `<li>`
// reads as a bare static element with a click handler.
//
// The one thing stage 2 got for free that this class must supply by hand:
// `RovingTabindexController`'s constructor requires a real `ReactiveControllerHost` (it calls
// `host.addController(this)` unconditionally), and a plain `HTMLElement` subclass is not one.
// `defineView` generates a `ReactiveControllerHost` implementation as part of the element it
// builds; ejecting means this class must provide that host itself. Rather than hand-writing a
// second `addController`/`hostConnected` fan-out (duplicating `defineView`'s internal one), this
// composes the headless `MountHost` (the same `ReactiveControllerHost` every owned `mount*`
// controller in the app uses) purely to satisfy the controller's lifecycle hooks; painting stays
// driven by this element's own `effect`, like `defineView`'s internal render effect.
import { effect, html, render, signal, type Dispose } from '@statebloom/view';
import { MountHost, RovingTabindexController } from '@statebloom/view/controllers';
import { filterMembers, type Member } from './member-data';

export const MEMBER_PICKER_STAGE3_TAG = 'app-member-picker';

// Numbers the pickers, so each one's list can point at its own visible name.
let pickerCount = 0;

/**
 * The audited input this ejected element takes: which members to show, and what a selection means.
 * Crossing this handshake (`el.options = {...}`) is the one new concept stage 3 introduces:
 * `defineView`'s internal-state path (stages 1-2) never needed an input channel at all.
 */
export interface MemberPickerConfig {
  readonly members: readonly Member[];
  readonly onSelect: (member: Member) => void;
}

// The explicit custom-element class.
export class MemberPickerElement extends HTMLElement {
  private readonly query = signal(''); // same primitive as stages 1-2
  private readonly membersId = `${MEMBER_PICKER_STAGE3_TAG}-members-${++pickerCount}`;
  private config: MemberPickerConfig | undefined;
  private dispose: Dispose | undefined;
  private readonly host = new MountHost(() => {});

  /** The options setter (the audited input handshake). */
  set options(config: MemberPickerConfig) {
    this.config = config;
    this.requestRender();
  }

  connectedCallback(): void {
    // Connect the host before anything is attached to it. With zero controllers this fans out to
    // nothing, but it flips `connected`, so a controller added after this point gets its
    // `hostConnected` acquire edge immediately from `addController`, once real DOM exists (see the
    // ordering note below).
    this.host.connect();
    // The same effect→render wiring as `defineView`'s internal render effect: reads `this.query()`
    // (subscribing) and repaints whenever it or `options` changes. Runs synchronously here,
    // so real light-DOM children exist by the time the controller below reads them.
    this.dispose = effect(() => this.requestRender());
    // The same controller and the same container/items accessors as stage 2; only the host it
    // attaches to differs (the composed `MountHost` above, not a `defineView`-generated element).
    // Constructed after the render above (unlike stage 2's self-attach in `state()`) because this
    // class's `hostConnected` fan-out is driven by `addController`, not a framework-managed order,
    // and the roles/tabindex `RovingTabindexController` applies on acquire need the `[data-list]`/
    // `[data-option]` nodes to be in the DOM already.
    new RovingTabindexController(this.host, {
      container: () => this.querySelector('[data-list]'),
      items: () => [...this.querySelectorAll<HTMLElement>('[data-option]')],
      // Enter and Space on the focused option select it, the keyboard counterpart of the click
      // handler in the template; both go through `select`.
      onActivate: (index) => this.select(index),
    });
  }

  disconnectedCallback(): void {
    this.dispose?.();
    this.dispose = undefined;
    this.host.disconnect();
  }

  /** The members the list currently shows, in order. */
  private visibleMembers(): readonly Member[] {
    return this.config === undefined ? [] : filterMembers(this.config.members, this.query());
  }

  /** Report the member at `index` of the visible list as selected. */
  private select(index: number): void {
    const member = this.visibleMembers()[index];
    if (member) this.config?.onSelect(member);
  }

  private readonly requestRender = (): void => {
    const filtered = this.visibleMembers();
    render(
      html`
        <div data-testid="member-picker">
          <label>
            Filter members
            <input
              data-testid="member-picker-input"
              type="text"
              .value=${this.query()}
              @input=${(event: Event) => this.query.set((event.target as HTMLInputElement).value)}
            />
          </label>
          <p id=${this.membersId}>Members</p>
          <ul data-list aria-labelledby=${this.membersId} data-testid="member-picker-list">
            ${filtered.map(
              (member, index) =>
                html`<li
                  data-option
                  data-testid="member-picker-option"
                  role="option"
                  @click=${() => this.select(index)}
                >
                  ${member.name}
                </li>`
            )}
          </ul>
        </div>
      `,
      this
    );
  };
}

if (!customElements.get(MEMBER_PICKER_STAGE3_TAG)) {
  customElements.define(MEMBER_PICKER_STAGE3_TAG, MemberPickerElement);
}

// The mount* façade.
export function mountMemberPicker(container: HTMLElement, config: MemberPickerConfig): Dispose {
  const el = document.createElement(MEMBER_PICKER_STAGE3_TAG) as MemberPickerElement;
  el.options = config;
  container.append(el);
  return () => {
    el.remove();
  };
}
