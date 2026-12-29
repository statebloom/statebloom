import { afterEach, describe, expect, it } from 'vitest';
import { effect } from '@statebloom/view';
import { currentMatch, setCurrentMatch } from './current-match.js';

afterEach(() => setCurrentMatch({}, '/'));

describe('currentMatch signal', () => {
  it('starts empty and updates params + pathnameBase', () => {
    expect(currentMatch.peek()).toEqual({ params: {}, pathnameBase: '/' });
    setCurrentMatch({ workspaceSlug: 'acme' }, '/workspaces/acme');
    expect(currentMatch.peek()).toEqual({
      params: { workspaceSlug: 'acme' },
      pathnameBase: '/workspaces/acme',
    });
  });

  it('notifies an effect reader on change', () => {
    const seen: string[] = [];
    const stop = effect(() => void seen.push(currentMatch().pathnameBase));
    setCurrentMatch({ projectSlug: 'pilot' }, '/p/pilot');
    expect(seen).toEqual(['/', '/p/pilot']);
    stop();
  });

  it('does not re-notify when params + pathnameBase are identical (idempotent write)', () => {
    const seen: string[] = [];
    const stop = effect(() => void seen.push(currentMatch().pathnameBase));
    // First distinct set — should notify.
    setCurrentMatch({ workspaceSlug: 'acme' }, '/workspaces/acme');
    // Second call with identical params + base — must not fire the effect again.
    setCurrentMatch({ workspaceSlug: 'acme' }, '/workspaces/acme');
    expect(seen).toEqual(['/', '/workspaces/acme']);
    // A genuinely different set must still notify.
    setCurrentMatch({ workspaceSlug: 'beta' }, '/workspaces/beta');
    expect(seen).toEqual(['/', '/workspaces/acme', '/workspaces/beta']);
    stop();
  });
});
