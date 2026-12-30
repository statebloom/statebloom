// A toast emitted while no toaster is connected (boot, route change, toaster moved) must be shown once
// a toaster mounts, not vanish while `emit` still hands back an id.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ToasterElement } from './toaster-element.js';
import { toast } from './toast.js';
import { unmountAnnouncer } from '../announcer.js';

beforeAll(() => {
  if (!customElements.get('sb-toaster')) {
    customElements.define('sb-toaster', ToasterElement);
  }
});

afterEach(() => {
  document.body.replaceChildren();
  unmountAnnouncer();
});

describe('toast emitted while no toaster is connected', () => {
  it('is delivered once a toaster mounts', () => {
    const id = toast.error('Could not save: connection lost');
    const el = document.createElement('sb-toaster') as ToasterElement;
    document.body.append(el);
    expect(typeof id).toBe('number');
    expect(el.textContent).toContain('Could not save');
  });
});
