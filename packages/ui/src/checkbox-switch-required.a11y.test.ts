// `required`, `invalid` and `errorMessage` on `sb-checkbox` and `sb-switch`: the visible marker,
// `aria-required`, the consumer-owned error display and the `valueMissing` validity the host reports
// through `ElementInternals`. The real `form.checkValidity()` and submit behaviour is in
// `checkbox-switch-required.browser.test.ts`; jsdom has no `setValidity`.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { CheckboxElement, type CheckboxConfiguration } from './checkbox.js';
import { descriptionIdOf } from './error-description.test.support.js';
import { SwitchElement, type SwitchConfiguration } from './switch.js';

beforeAll(() => {
  if (!customElements.get('sb-checkbox')) customElements.define('sb-checkbox', CheckboxElement);
  if (!customElements.get('sb-switch')) customElements.define('sb-switch', SwitchElement);
});

afterEach(() => {
  document.body.replaceChildren();
});

// What both elements accept, so one configuration can be assigned to either.
type Config = CheckboxConfiguration & SwitchConfiguration;
type Host = CheckboxElement | SwitchElement;

const cases = [
  { control: '[role="checkbox"]', tag: 'sb-checkbox' },
  { control: '[role="checkbox"]', tag: 'sb-checkbox', layout: 'card' },
  { control: '[role="switch"]', tag: 'sb-switch' },
] as const;

describe.each(cases)('$tag required and error display ($control, layout: $layout)', (c) => {
  const layout = 'layout' in c ? { layout: c.layout } : {};
  function mount(config: Partial<Config>): Host {
    const el = document.createElement(c.tag);
    document.body.append(el);
    el.configuration = { checked: false, label: 'Accept terms', ...layout, ...config };
    return el;
  }

  it('shows an aria-hidden asterisk and aria-required when required', () => {
    const el = mount({ required: true });
    const marker = el.querySelector('[data-required-marker]')!;
    expect(marker.getAttribute('aria-hidden')).toBe('true');
    expect(marker.textContent).toBe(' *');
    expect(el.querySelector(c.control)!.getAttribute('aria-required')).toBe('true');
    expect(el.querySelector('[id$="-label"]')!.textContent!.trim()).toBe('Accept terms *');
  });

  it('shows neither when not required, and drops them when required is removed', () => {
    const el = mount({});
    expect(el.querySelector('[data-required-marker]')).toBeNull();
    expect(el.querySelector(c.control)!.hasAttribute('aria-required')).toBe(false);
    const base = { checked: false, label: 'Accept terms', ...layout };
    el.configuration = { ...base, required: true };
    expect(el.querySelector('[data-required-marker]')).not.toBeNull();
    el.configuration = { ...base, required: false };
    expect(el.querySelector('[data-required-marker]')).toBeNull();
  });

  it('renders a consumer-owned error: aria-invalid, aria-describedby, role=alert, data-invalid', () => {
    const el = mount({ errorMessage: 'You must accept.', invalid: true });
    const control = el.querySelector(c.control)!;
    const alert = el.querySelector('[role="alert"]')!;
    expect(alert.textContent!.trim()).toBe('You must accept.');
    expect(control.getAttribute('aria-invalid')).toBe('true');
    expect(control.getAttribute('aria-describedby')).toBe(descriptionIdOf(alert));
    expect(el.hasAttribute('data-invalid')).toBe(true);
  });

  it('renders no error markup while valid, or invalid without a message', () => {
    const valid = mount({ errorMessage: 'You must accept.' });
    expect(valid.querySelector('[role="alert"]')).toBeNull();
    expect(valid.querySelector(c.control)!.hasAttribute('aria-invalid')).toBe(false);
    expect(valid.hasAttribute('data-invalid')).toBe(false);
    const bare = mount({ invalid: true });
    expect(bare.querySelector('[role="alert"]')).toBeNull();
    expect(bare.querySelector(c.control)!.getAttribute('aria-invalid')).toBe('true');
    expect(bare.querySelector(c.control)!.hasAttribute('aria-describedby')).toBe(false);
  });
});
