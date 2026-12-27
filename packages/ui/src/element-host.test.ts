// The tag of every control in this package as a host sees it: a configuration assigned before the tag
// is defined is used, `hidden` hides the tag, and a `display` the host writes itself is kept. The
// elements that wrap a template function have the same test in `elements.test.ts`.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { defineAvatar } from './avatar.js';
import { defineCheckbox } from './checkbox.js';
import { defineDatePicker } from './date-picker.js';
import { defineDeclarativeForm } from './forms/declarative-form-element.js';
import { defineInputOtp } from './input-otp.js';
import { defineInput } from './input.js';
import { defineSlider } from './slider.js';
import { defineSwitch } from './switch.js';
import { defineTabs } from './tabs.js';
import { defineTextarea } from './textarea.js';

type Configurable = HTMLElement & { configuration: unknown };

/** Give `element` its options: as properties of its own, or through `configuration`. */
const configure = (element: Configurable, options: object): void => {
  if (element.localName === 'sb-switch') Object.assign(element, options);
  else element.configuration = options;
};

const noop = (): void => {};
/** Each tag with two configurations and the text or value only that one shows. */
const CONTROLS: ReadonlyArray<{
  readonly define: () => void;
  readonly first: readonly [object, string];
  readonly second: readonly [object, string];
  readonly tag: string;
}> = [
  {
    define: defineAvatar,
    first: [{ alt: 'Ada', initials: 'AL' }, 'AL'],
    second: [{ alt: 'Grace', initials: 'GH' }, 'GH'],
    tag: 'sb-avatar',
  },
  {
    define: defineCheckbox,
    first: [{ checked: true, label: 'Terms' }, 'Terms'],
    second: [{ checked: true, label: 'Rules' }, 'Rules'],
    tag: 'sb-checkbox',
  },
  {
    define: defineDatePicker,
    first: [{ label: 'Start', onChange: noop, value: '2026-01-02' }, 'Start'],
    second: [{ label: 'End', onChange: noop, value: '2026-01-02' }, 'End'],
    tag: 'sb-date-picker',
  },
  {
    define: defineDeclarativeForm,
    first: [formOf('Name'), 'Name'],
    second: [formOf('Title'), 'Title'],
    tag: 'sb-declarative-form',
  },
  {
    define: defineInput,
    first: [{ label: 'City', value: '' }, 'City'],
    second: [{ label: 'Town', value: '' }, 'Town'],
    tag: 'sb-input',
  },
  {
    define: defineInputOtp,
    first: [{ label: 'Code', value: '' }, 'Code'],
    second: [{ label: 'Pin', value: '' }, 'Pin'],
    tag: 'sb-input-otp',
  },
  {
    define: defineSlider,
    first: [{ label: 'Volume', max: 9, min: 0, onChange: noop, value: 4 }, 'Volume'],
    second: [{ label: 'Speed', max: 9, min: 0, onChange: noop, value: 4 }, 'Speed'],
    tag: 'sb-slider',
  },
  {
    define: defineSwitch,
    first: [{ checked: true, label: 'Wifi' }, 'Wifi'],
    second: [{ checked: true, label: 'Radio' }, 'Radio'],
    tag: 'sb-switch',
  },
  {
    define: defineTabs,
    first: [{ selected: 'a', tabs: [{ content: 'Files', value: 'a' }] }, 'Files'],
    second: [{ selected: 'a', tabs: [{ content: 'Mail', value: 'a' }] }, 'Mail'],
    tag: 'sb-tabs',
  },
  {
    define: defineTextarea,
    first: [{ label: 'Notes', value: '' }, 'Notes'],
    second: [{ label: 'Summary', value: '' }, 'Summary'],
    tag: 'sb-textarea',
  },
];

function formOf(label: string): object {
  return {
    cancelLabel: 'Cancel',
    fields: [{ kind: 'input', label, name: 'name' }],
    initialValues: { name: '' },
    onCancel: noop,
    onCommit: noop,
    parse: (data: unknown) => ({ data, success: true }),
    submitLabel: 'Save',
    title: 'Edit',
  };
}

const early = new Map<string, Configurable>();

beforeAll(() => {
  for (const { first, tag } of CONTROLS) {
    const element = document.createElement(tag) as Configurable;
    configure(element, first[0]);
    document.body.append(element);
    early.set(tag, element);
  }
  // Only now: the form registers `sb-input` and `sb-textarea` too.
  for (const { define } of CONTROLS) define();
});
afterEach(() => document.body.replaceChildren());

const shown = (element: HTMLElement): boolean => element.getClientRects().length > 0;

describe.each(CONTROLS)('<$tag>', ({ first, second, tag }) => {
  const mount = (prepare: (element: Configurable) => void = noop): Configurable => {
    const element = document.createElement(tag) as Configurable;
    configure(element, first[0]);
    prepare(element);
    document.body.append(element);
    return element;
  };

  it('applies a configuration set before the tag was defined, and later ones', async () => {
    const element = early.get(tag)!;
    document.body.append(element);
    await expect.poll(() => element.textContent).toContain(first[1]);
    configure(element, second[0]);
    await expect.poll(() => element.textContent).toContain(second[1]);
  });

  it('is not laid out while hidden, and is again afterwards', async () => {
    const element = mount((unconnected) => {
      unconnected.hidden = true;
    });
    expect(shown(element)).toBe(false);
    element.hidden = false;
    await expect.poll(() => shown(element)).toBe(true);
    const { display } = getComputedStyle(element);
    element.hidden = true;
    await expect.poll(() => shown(element)).toBe(false);
    element.hidden = false;
    await expect.poll(() => getComputedStyle(element).display).toBe(display);
  });

  // What Vue's `v-show` does: `none` before the element is inserted, then the empty string.
  it('keeps a display the host writes, and takes its own back when the host clears it', async () => {
    const { display } = getComputedStyle(mount());
    const element = mount((unconnected) => {
      unconnected.style.display = 'none';
    });
    expect(shown(element)).toBe(false);
    element.style.display = '';
    await expect.poll(() => getComputedStyle(element).display).toBe(display);
  });
});
