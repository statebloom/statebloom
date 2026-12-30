import { describe, expect, it } from 'vitest';
import {
  type DomainError,
  queryError,
  syncError,
  conflictError,
  permissionError,
  summarizeError,
} from './errors.js';
import { parseError } from './parse.js';
import { asEntityId } from './ids.js';

describe('error taxonomy', () => {
  it('every member is discriminated by `kind`', () => {
    const errors: DomainError[] = [
      parseError('bad row'),
      queryError('query failed', 'projectMyWork'),
      syncError('offline'),
      conflictError(asEntityId('task_1'), 3, 5),
      permissionError('revoked', 'task_1'),
    ];
    expect(errors.map((e) => e.kind)).toEqual(['parse', 'query', 'sync', 'conflict', 'permission']);
  });

  it('supports exhaustive narrowing over the union', () => {
    // The default branch is unreachable; this is the compile-time exhaustiveness guard.
    const describe_ = (e: DomainError): string => {
      switch (e.kind) {
        case 'parse':
          return `parse(${e.code})`;
        case 'query':
          return `query(${e.op ?? '?'})`;
        case 'sync':
          return 'sync';
        case 'conflict':
          return `conflict(${e.expectedRevision}->${e.serverRevision})`;
        case 'permission':
          return `permission(${e.resource ?? '?'})`;
        default: {
          const _exhaustive: never = e;
          return _exhaustive;
        }
      }
    };
    expect(describe_(conflictError(asEntityId('task_1'), 1, 2))).toBe('conflict(1->2)');
  });

  it('conflictError derives a default message from the revisions', () => {
    const e = conflictError(asEntityId('task_9'), 4, 7);
    expect(e.message).toContain('expected 4');
    expect(e.message).toContain('found 7');
  });

  it('summarizeError redacts cause/received, keeping kind + message', () => {
    const summary = summarizeError(queryError('boom', 'op', { secret: 'pii' }));
    expect(summary).toEqual({ kind: 'query', message: 'boom' });
    expect(Object.keys(summary)).not.toContain('cause');
  });
});
