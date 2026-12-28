// No `test-setup.js`: its fixture catalog has a `User` icon, and the registry has no way to remove one.
import { afterEach, expect, it } from 'vitest';
import { registerIcons, svg } from '@statebloom/view';
import { defineAvatar } from './avatar.js';

afterEach(() => {
  document.body.replaceChildren();
});

it('draws its own glyph without a registered User icon, and the registered one with it', () => {
  defineAvatar();
  const mount = (): HTMLElement => {
    const el = document.createElement('sb-avatar');
    document.body.append(el);
    return el;
  };

  expect(mount().querySelector('svg[data-avatar-glyph] path')).not.toBeNull();

  registerIcons({ User: svg`<path data-host-user d="M4 4h16v16H4z" />` });
  const registered = mount();
  expect(registered.querySelector('[data-host-user]')).not.toBeNull();
  expect(registered.querySelector('[data-avatar-glyph]')).toBeNull();
});
