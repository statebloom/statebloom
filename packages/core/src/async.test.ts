import { describe, expect, it } from 'vitest';
import { type AsyncState, failure, idle, loading, refreshing, stale, success } from './async.js';

function describeState(state: AsyncState<string, string>): string {
  switch (state.kind) {
    case 'idle':
    case 'loading':
      return state.kind;
    case 'refreshing':
    case 'success':
      return `${state.kind} ${state.data}`;
    case 'error':
      return `error ${state.error}`;
    case 'stale':
      return `stale ${state.data} ${state.error}`;
  }
}

// @ts-expect-error `stale` has no case, so the function can end without a string.
function describeWithoutStale(state: AsyncState<string, string>): string {
  switch (state.kind) {
    case 'idle':
    case 'loading':
    case 'refreshing':
    case 'success':
    case 'error':
      return state.kind;
  }
}

describe('AsyncState', () => {
  it('each constructor makes the state of its kind, with what that kind carries', () => {
    const states: Array<AsyncState<string, string>> = [
      idle(),
      loading(),
      refreshing('old'),
      success('new'),
      failure('offline'),
      stale('old', 'offline'),
    ];
    expect(states.map(describeState)).toEqual([
      'idle',
      'loading',
      'refreshing old',
      'success new',
      'error offline',
      'stale old offline',
    ]);
  });

  it('a switch that misses a kind does not type-check (tsc holds the expected error above)', () => {
    expect(describeWithoutStale(stale('old', 'offline'))).toBeUndefined();
  });
});
