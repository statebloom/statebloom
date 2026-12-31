import { describe, expect, it } from 'vitest';
import type { ProjectionResult } from '@statebloom/boundaries';
import { createProjectionRegistry, type ProjectionDefinition } from './registry.js';

interface FakeParams {
  workspaceId: string;
}
interface FakeRow {
  id: string;
}

function fakeDefinition(name: string): ProjectionDefinition<FakeParams, FakeRow> {
  return {
    name,
    async query(): Promise<ProjectionResult<FakeRow>> {
      return { rows: [], start: 0, count: 0 };
    },
    rowEq: (a, b) => a.id === b.id,
  };
}

describe('projection registry', () => {
  it('registers a definition and retrieves it by name', () => {
    const registry = createProjectionRegistry();
    const def = fakeDefinition('blocked');
    registry.register(def);
    expect(registry.get('blocked')).toBe(def);
  });

  it('lists registered names in registration order', () => {
    const registry = createProjectionRegistry();
    registry.register(fakeDefinition('blocked'));
    registry.register(fakeDefinition('my-work'));
    expect(registry.names()).toEqual(['blocked', 'my-work']);
  });

  it('rejects a duplicate name so each concept has one definition', () => {
    const registry = createProjectionRegistry();
    registry.register(fakeDefinition('blocked'));
    expect(() => registry.register(fakeDefinition('blocked'))).toThrow(/already registered/i);
  });

  it('returns undefined for an unknown name (caller decides)', () => {
    const registry = createProjectionRegistry();
    expect(registry.get('nope')).toBeUndefined();
  });
});
