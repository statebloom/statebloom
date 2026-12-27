// @vitest-environment happy-dom
// The "hello world" defineView demonstration: one file, one unit, no separate mount* controller
// and no el.options handshake. The baseline it is compared against is the ToasterElement +
// mountToaster split.
import { afterEach, describe, expect, it } from 'vitest';
import { HelloCounter } from './hello-counter.js';

afterEach(() => {
  document.body.replaceChildren();
});

describe('hello-counter (defineView demonstration)', () => {
  it('registers its element when the module is imported', () => {
    expect(customElements.get('sb-hello-counter')).toBe(HelloCounter);
  });

  it('renders its initial count and increments on click — entirely from one defineView call', () => {
    const el = document.createElement('sb-hello-counter');
    document.body.append(el);

    const button = el.querySelector('button')!;
    expect(button.textContent).toContain('count is 0');

    button.click();
    expect(el.querySelector('button')?.textContent).toContain('count is 1');
    button.click();
    expect(el.querySelector('button')?.textContent).toContain('count is 2');
  });
});
