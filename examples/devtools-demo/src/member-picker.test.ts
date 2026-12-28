// @vitest-environment happy-dom
// The compile-and-behaviour guarantee behind the "one spectrum" tutorial: every stage the tutorial
// doc quotes lives here as real, tested TypeScript, and the doc is extracted from these files, not
// written freehand. Follows `devtools-panel.test.ts`'s style (happy-dom, `afterEach` DOM cleanup,
// click/dispatch-driven assertions).
import { afterEach, describe, expect, it } from 'vitest';
import { MEMBERS } from './member-data';
import { defineMemberPickerStage1, MEMBER_PICKER_STAGE1_TAG } from './member-picker-stage1';
import { defineMemberPickerStage2, MEMBER_PICKER_STAGE2_TAG } from './member-picker-stage2';
import {
  mountMemberPicker,
  MEMBER_PICKER_STAGE3_TAG,
  type MemberPickerElement,
} from './member-picker-stage3';

afterEach(() => {
  document.body.replaceChildren();
});

function optionNames(el: Element): string[] {
  return Array.from(el.querySelectorAll('[data-testid="member-picker-option"]')).map(
    (node) => node.textContent?.trim() ?? ''
  );
}

function typeQuery(el: Element, value: string): void {
  const input = el.querySelector<HTMLInputElement>('[data-testid="member-picker-input"]');
  if (!input) {
    throw new Error('member-picker input not found');
  }
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('member picker — visible names at every stage', () => {
  const mountStage: Record<string, () => Element> = {
    'stage 1': () => {
      defineMemberPickerStage1();
      const el = document.createElement(MEMBER_PICKER_STAGE1_TAG);
      document.body.append(el);
      return el;
    },
    'stage 2': () => {
      defineMemberPickerStage2();
      const el = document.createElement(MEMBER_PICKER_STAGE2_TAG);
      document.body.append(el);
      return el;
    },
    'stage 3': () => {
      const container = document.createElement('div');
      document.body.append(container);
      mountMemberPicker(container, { members: MEMBERS, onSelect: () => {} });
      return container.firstElementChild!;
    },
  };

  it.each(Object.keys(mountStage))(
    '%s labels the filter input and names each list by its own visible text',
    (stage) => {
      const pickers = [mountStage[stage]!(), mountStage[stage]!()];

      for (const el of pickers) {
        const input = el.querySelector<HTMLInputElement>('[data-testid="member-picker-input"]')!;
        expect(input.closest('label')?.textContent?.trim()).toBe('Filter members');

        const list = el.querySelector('[data-testid="member-picker-list"]')!;
        const name = document.getElementById(list.getAttribute('aria-labelledby')!);
        expect(name?.textContent).toBe('Members');
        expect(el.contains(name)).toBe(true);
      }
    }
  );
});

describe('member picker — stage 1 (defineView, no controller)', () => {
  it('renders every member and narrows by name as the query changes', () => {
    defineMemberPickerStage1();
    const el = document.createElement(MEMBER_PICKER_STAGE1_TAG);
    document.body.append(el);

    expect(optionNames(el)).toEqual(MEMBERS.map((member) => member.name));

    typeQuery(el, 'ada');
    expect(optionNames(el)).toEqual(['Ada Lovelace']);
  });

  it('applies no listbox/option roles — stage 1 attaches no controller', () => {
    defineMemberPickerStage1();
    const el = document.createElement(MEMBER_PICKER_STAGE1_TAG);
    document.body.append(el);

    expect(el.querySelector('[data-testid="member-picker-list"]')?.getAttribute('role')).toBeNull();
    expect(
      el.querySelector('[data-testid="member-picker-option"]')?.getAttribute('role')
    ).toBeNull();
  });
});

describe('member picker — stage 2 (+ RovingTabindexController, same state/template shape)', () => {
  it('renders and filters identically to stage 1', () => {
    defineMemberPickerStage2();
    const el = document.createElement(MEMBER_PICKER_STAGE2_TAG);
    document.body.append(el);

    expect(optionNames(el)).toEqual(MEMBERS.map((member) => member.name));
    typeQuery(el, 'hopper');
    expect(optionNames(el)).toEqual(['Grace Hopper']);
  });

  it('attaches the controller: listbox/option roles + roving tabindex on connect', () => {
    defineMemberPickerStage2();
    const el = document.createElement(MEMBER_PICKER_STAGE2_TAG);
    document.body.append(el);

    const list = el.querySelector('[data-testid="member-picker-list"]');
    expect(list?.getAttribute('role')).toBe('listbox');

    const options = el.querySelectorAll('[data-testid="member-picker-option"]');
    expect(options.length).toBe(MEMBERS.length);
    options.forEach((option, index) => {
      expect(option.getAttribute('role')).toBe('option');
      expect(option.getAttribute('tabindex')).toBe(index === 0 ? '0' : '-1');
      expect(option.getAttribute('aria-selected')).toBe(index === 0 ? 'true' : 'false');
    });
  });

  it('moves the active item on ArrowDown, mirroring RovingTabindexController.a11y.test.ts', () => {
    defineMemberPickerStage2();
    const el = document.createElement(MEMBER_PICKER_STAGE2_TAG);
    document.body.append(el);

    const list = el.querySelector('[data-testid="member-picker-list"]');
    list?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));

    const options = el.querySelectorAll('[data-testid="member-picker-option"]');
    expect(options[0]?.getAttribute('tabindex')).toBe('-1');
    expect(options[1]?.getAttribute('tabindex')).toBe('0');
  });
});

describe('member picker — stage 3 (ejected element + mount* + options)', () => {
  it('renders and filters via the SAME query signal + filterMembers helper', () => {
    const container = document.createElement('div');
    document.body.append(container);
    mountMemberPicker(container, { members: MEMBERS, onSelect: () => {} });
    const el = container.querySelector(MEMBER_PICKER_STAGE3_TAG);
    if (!el) throw new Error('member picker element not mounted');

    expect(optionNames(el)).toEqual(MEMBERS.map((member) => member.name));
    typeQuery(el, 'katherine');
    expect(optionNames(el)).toEqual(['Katherine Johnson']);
  });

  it('attaches the SAME RovingTabindexController — identical role/tabindex behavior to stage 2', () => {
    const container = document.createElement('div');
    document.body.append(container);
    mountMemberPicker(container, { members: MEMBERS, onSelect: () => {} });
    const el = container.querySelector(MEMBER_PICKER_STAGE3_TAG);
    if (!el) throw new Error('member picker element not mounted');

    const list = el.querySelector('[data-testid="member-picker-list"]');
    expect(list?.getAttribute('role')).toBe('listbox');
    const options = el.querySelectorAll('[data-testid="member-picker-option"]');
    expect(options.length).toBe(MEMBERS.length);
    options.forEach((option, index) => {
      expect(option.getAttribute('role')).toBe('option');
      expect(option.getAttribute('tabindex')).toBe(index === 0 ? '0' : '-1');
    });
  });

  it('invokes the configured onSelect with the clicked member (the audited input crossing)', () => {
    const container = document.createElement('div');
    document.body.append(container);
    let selectedName: string | undefined;
    mountMemberPicker(container, {
      members: MEMBERS,
      onSelect: (member) => {
        selectedName = member.name;
      },
    });
    const el = container.querySelector(MEMBER_PICKER_STAGE3_TAG);
    if (!el) throw new Error('member picker element not mounted');

    el.querySelector<HTMLLIElement>('[data-testid="member-picker-option"]')?.click();
    expect(selectedName).toBe(MEMBERS[0]?.name);
  });

  function mountWithSelection(): { el: Element; selected: string[] } {
    const container = document.createElement('div');
    document.body.append(container);
    const selected: string[] = [];
    mountMemberPicker(container, {
      members: MEMBERS,
      onSelect: (member) => selected.push(member.name),
    });
    const el = container.querySelector(MEMBER_PICKER_STAGE3_TAG);
    if (!el) throw new Error('member picker element not mounted');
    return { el, selected };
  }

  function press(target: Element, key: string): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    return event;
  }

  it.each(['Enter', ' '])(
    'invokes onSelect with the focused member when %j is pressed, like a click',
    (key) => {
      const { el, selected } = mountWithSelection();
      const options = el.querySelectorAll('[data-testid="member-picker-option"]');

      press(options[0]!, 'ArrowDown');
      press(options[1]!, key);
      expect(selected).toEqual([MEMBERS[1]?.name]);
    }
  );

  it('selects from the filtered list: the keyboard picks the member shown, not the one at that index in the full list', () => {
    const { el, selected } = mountWithSelection();
    typeQuery(el, 'hopper');
    const options = el.querySelectorAll('[data-testid="member-picker-option"]');
    expect(options.length).toBe(1);

    press(options[0]!, 'Enter');
    expect(selected).toEqual(['Grace Hopper']);
  });

  it('does not select again while Enter is held down', () => {
    const { el, selected } = mountWithSelection();
    const option = el.querySelector('[data-testid="member-picker-option"]')!;
    option.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    option.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, repeat: true })
    );
    expect(selected).toEqual([MEMBERS[0]?.name]);
  });

  const tabStops = (el: Element): string[] =>
    [...el.querySelectorAll('[data-testid="member-picker-option"][tabindex="0"]')].map(
      (option) => option.textContent?.trim() ?? ''
    );

  it('moves one option per press and selects once after it moved to another parent', () => {
    const { el, selected } = mountWithSelection();
    const parent = document.createElement('div');
    document.body.append(parent);
    parent.append(el);
    const options = el.querySelectorAll<HTMLElement>('[data-testid="member-picker-option"]');

    options[0]!.focus();
    press(options[0]!, 'ArrowDown');
    expect(tabStops(el)).toEqual([MEMBERS[1]?.name]);
    press(options[1]!, 'Enter');
    expect(selected).toEqual([MEMBERS[1]?.name]);
  });

  it('keeps filtering after it moved to another parent', () => {
    const { el } = mountWithSelection();
    const parent = document.createElement('div');
    document.body.append(parent);
    parent.append(el);
    typeQuery(el, 'ada');
    expect(optionNames(el)).toEqual(['Ada Lovelace']);
  });

  it('keeps one tab stop when the filter removes the active option', () => {
    const { el } = mountWithSelection();
    const options = el.querySelectorAll('[data-testid="member-picker-option"]');
    press(options[0]!, 'End');
    expect(tabStops(el)).toEqual([MEMBERS.at(-1)?.name]);
    typeQuery(el, 'ada');
    expect(tabStops(el)).toEqual(['Ada Lovelace']);
  });

  it('gives the options a tab stop when `options` is assigned to a connected element', () => {
    const el = document.createElement(MEMBER_PICKER_STAGE3_TAG) as MemberPickerElement;
    document.body.append(el);
    el.options = { members: MEMBERS, onSelect: () => {} };
    expect(tabStops(el)).toEqual([MEMBERS[0]?.name]);
  });

  it('tears down cleanly via the mount* disposer', () => {
    const container = document.createElement('div');
    document.body.append(container);
    const dispose = mountMemberPicker(container, { members: MEMBERS, onSelect: () => {} });
    expect(container.querySelector(MEMBER_PICKER_STAGE3_TAG)).not.toBeNull();

    dispose();
    expect(container.querySelector(MEMBER_PICKER_STAGE3_TAG)).toBeNull();
  });
});
