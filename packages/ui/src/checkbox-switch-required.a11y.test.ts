// `required`, `invalid` and `errorMessage` on `sb-checkbox` and `sb-switch`: the visible marker,
// `aria-required`, the consumer-owned error display and the `valueMissing` validity the host reports
// through `ElementInternals`. The real `form.checkValidity()` and submit behaviour is in
// `checkbox-switch-required.browser.test.ts`; jsdom has no `setValidity`.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { CheckboxElement, type CheckboxConfiguration } from './checkbox.js';
import { descriptionIdOf } from './error-description.test.support.js';
import { SwitchElement } from './switch.js';

beforeAll(() => {
  if (!customElements.get('sb-checkbox')) customElements.define('sb-checkbox', CheckboxElement);
  if (!customElements.get('sb-switch')) customElements.define('sb-switch', SwitchElement);
});

afterEach(() => {
  document.body.replaceChildren();
});

type Config = CheckboxConfiguration;
type Host = CheckboxElement | SwitchElement;

/** The options both have, through `configuration` or as properties of the element. */
async function configure(el: Host, options: Config): Promise<void> {
  if ('configuration' in el) {
    el.configuration = options;
    return;
  }
  Object.assign(el, options);
  await el.updateComplete;
}

const cases = [
  { control: '[role="checkbox"]', tag: 'sb-checkbox' },
  { control: '[role="checkbox"]', tag: 'sb-checkbox', layout: 'card' },
  { control: '[role="switch"]', tag: 'sb-switch' },
] as const;

describe.each(cases)('$tag required and error display ($control, layout: $layout)', (c) => {
  const layout = 'layout' in c ? { layout: c.layout } : {};
  async function mount(config: Partial<Config>): Promise<Host> {
    const el = document.createElement(c.tag);
    document.body.append(el);
    await configure(el, { checked: false, label: 'Accept terms', ...layout, ...config });
    return el;
  }

  it('shows an aria-hidden asterisk and aria-required when required', async () => {
    const el = await mount({ required: true });
    const marker = el.querySelector('[data-required-marker]')!;
    expect(marker.getAttribute('aria-hidden')).toBe('true');
    expect(marker.textContent).toBe(' *');
    expect(el.querySelector(c.control)!.getAttribute('aria-required')).toBe('true');
    expect(el.querySelector('[id$="-label"]')!.textContent!.trim()).toBe('Accept terms *');
  });

  it('shows neither when not required, and drops them when required is removed', async () => {
    const el = await mount({});
    expect(el.querySelector('[data-required-marker]')).toBeNull();
    expect(el.querySelector(c.control)!.hasAttribute('aria-required')).toBe(false);
    const base = { checked: false, label: 'Accept terms', ...layout };
    await configure(el, { ...base, required: true });
    expect(el.querySelector('[data-required-marker]')).not.toBeNull();
    await configure(el, { ...base, required: false });
    expect(el.querySelector('[data-required-marker]')).toBeNull();
  });

  it('renders a consumer-owned error: aria-invalid, aria-describedby, role=alert, data-invalid', async () => {
    const el = await mount({ errorMessage: 'You must accept.', invalid: true });
    const control = el.querySelector(c.control)!;
    const alert = el.querySelector('[role="alert"]')!;
    expect(alert.textContent!.trim()).toBe('You must accept.');
    expect(control.getAttribute('aria-invalid')).toBe('true');
    expect(control.getAttribute('aria-describedby')).toBe(descriptionIdOf(alert));
    expect(el.hasAttribute('data-invalid')).toBe(true);
  });

  it('renders no error markup while valid, or invalid without a message', async () => {
    const valid = await mount({ errorMessage: 'You must accept.' });
    expect(valid.querySelector('[role="alert"]')).toBeNull();
    expect(valid.querySelector(c.control)!.hasAttribute('aria-invalid')).toBe(false);
    expect(valid.hasAttribute('data-invalid')).toBe(false);
    const bare = await mount({ invalid: true });
    expect(bare.querySelector('[role="alert"]')).toBeNull();
    expect(bare.querySelector(c.control)!.getAttribute('aria-invalid')).toBe('true');
    expect(bare.querySelector(c.control)!.hasAttribute('aria-describedby')).toBe(false);
  });
});
