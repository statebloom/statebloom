import { describe, expect, it } from 'vitest';
import { menuKeyIntent } from './menu-level.js';

describe('menuKeyIntent', () => {
  it('moves down and clamps at the last item', () => {
    expect(menuKeyIntent('ArrowDown', 1, 3)).toEqual({ index: 2, kind: 'move' });
    expect(menuKeyIntent('ArrowDown', 2, 3)).toEqual({ index: 2, kind: 'move' });
  });

  it('moves up and clamps at the first item', () => {
    expect(menuKeyIntent('ArrowUp', 1, 3)).toEqual({ index: 0, kind: 'move' });
    expect(menuKeyIntent('ArrowUp', 0, 3)).toEqual({ index: 0, kind: 'move' });
  });

  it('starts from the first item when nothing is highlighted', () => {
    expect(menuKeyIntent('ArrowDown', -1, 3)).toEqual({ index: 0, kind: 'move' });
    expect(menuKeyIntent('ArrowUp', -1, 3)).toEqual({ index: 0, kind: 'move' });
  });

  it('jumps to the ends with Home and End', () => {
    expect(menuKeyIntent('Home', 2, 3)).toEqual({ index: 0, kind: 'move' });
    expect(menuKeyIntent('End', 0, 3)).toEqual({ index: 2, kind: 'move' });
  });

  it('activates on Enter and Space', () => {
    expect(menuKeyIntent('Enter', 0, 3)).toEqual({ kind: 'activate' });
    expect(menuKeyIntent(' ', 0, 3)).toEqual({ kind: 'activate' });
  });

  it('closes and restores focus on Tab', () => {
    expect(menuKeyIntent('Tab', 0, 3)).toEqual({ kind: 'close', restoreFocus: true });
  });

  it('returns null for an empty list', () => {
    for (const key of ['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter', ' ', 'Tab']) {
      expect(menuKeyIntent(key, -1, 0)).toBeNull();
    }
  });

  it('returns null for keys that are not menu keys', () => {
    expect(menuKeyIntent('a', 0, 3)).toBeNull();
    expect(menuKeyIntent('ArrowRight', 0, 3)).toBeNull();
  });
});
