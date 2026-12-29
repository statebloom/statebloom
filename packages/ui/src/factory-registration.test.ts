// When a factory registers a tag (ADR-0041 §5), once per kind of factory: those of stateful elements
// return the tag, the others bare markup. A registration lasts as long as the page, so the tests use
// tags of their own.
import { configureTagPrefix } from '@statebloom/view';
import { DEFAULT_TAG_PREFIX } from '@statebloom/view/element';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { renderInto } from './declared.test.support.js';

// Watched from before the package is first imported, which a static import cannot do.
const define = vi.spyOn(customElements, 'define');
const { avatar, badge, defineSwitch, switchControl } = await import('./index.js');

afterAll(() => configureTagPrefix(DEFAULT_TAG_PREFIX));

describe('registration by factories', () => {
  it('registers nothing on import', () => {
    expect(define).not.toHaveBeenCalled();
  });

  it('registers the tag on first call, with the configured prefix', () => {
    configureTagPrefix('first-call');
    expect(customElements.get('first-call-avatar')).toBeUndefined();
    const host = renderInto(avatar({ alt: 'Maya', initials: 'MO' }));
    expect(host.firstElementChild!.localName).toBe('first-call-avatar');
    expect(customElements.get('first-call-avatar')).toBeDefined();
  });

  it('uses the tag the class already has', () => {
    defineSwitch('own-switch');
    configureTagPrefix('later');
    const host = renderInto(switchControl({ label: 'Alerts' }));
    expect(host.firstElementChild!.localName).toBe('own-switch');
    expect(customElements.get('later-switch')).toBeUndefined();
  });

  it('registers nothing for bare markup', () => {
    define.mockClear();
    const host = renderInto(badge({}, '3'));
    expect(host.firstElementChild!.localName).toBe('span');
    expect(define).not.toHaveBeenCalled();
  });
});
