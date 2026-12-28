import { describe, expect, it } from 'vitest';
import { CompoundHostElement } from './compound-host-element.js';
import type { ReactiveController } from './reactive-controller.js';

class TestCompound extends CompoundHostElement {
  connect(): void {
    this.connectHost();
  }

  disconnect(): void {
    this.disconnectHost();
  }
}
customElements.define('test-compound-host', TestCompound);

function recorder(name: string, log: string[]): ReactiveController {
  return {
    hostConnected: () => log.push(`${name}:connected`),
    hostDisconnected: () => log.push(`${name}:disconnected`),
  };
}

function thrower(hook: 'hostConnected' | 'hostDisconnected', message: string): ReactiveController {
  return {
    [hook]: () => {
      throw new Error(message);
    },
  };
}

describe('CompoundHostElement controller lifecycle isolation', () => {
  it('a controller throwing in hostConnected does not stop its siblings, and the error is rethrown', () => {
    const log: string[] = [];
    const host = new TestCompound();
    host.addController(recorder('a', log));
    host.addController(thrower('hostConnected', 'boom'));
    host.addController(recorder('c', log));

    expect(() => host.connect()).toThrow('boom');
    expect(log).toEqual(['a:connected', 'c:connected']);
  });

  it('a controller throwing in hostDisconnected does not stop its siblings, and the error is rethrown', () => {
    const log: string[] = [];
    const host = new TestCompound();
    host.addController(recorder('a', log));
    host.addController(thrower('hostDisconnected', 'boom'));
    host.addController(recorder('c', log));
    host.connect();
    log.length = 0;

    expect(() => host.disconnect()).toThrow('boom');
    // Reverse attach order: 'c' releases before the throwing middle controller, 'a' after.
    expect(log).toEqual(['c:disconnected', 'a:disconnected']);
  });

  it('rethrows an AggregateError when more than one controller throws', () => {
    const log: string[] = [];
    const host = new TestCompound();
    host.addController(thrower('hostConnected', 'first'));
    host.addController(recorder('b', log));
    host.addController(thrower('hostConnected', 'second'));

    let caught: unknown;
    try {
      host.connect();
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(AggregateError);
    expect((caught as AggregateError).errors.map((e: Error) => e.message)).toEqual([
      'first',
      'second',
    ]);
    expect(log).toEqual(['b:connected']);
  });
});

describe('CompoundHostElement updateComplete', () => {
  it('is one settled promise for every element (#798)', async () => {
    const first = new TestCompound();
    expect(new TestCompound().updateComplete).toBe(first.updateComplete);
    await expect(first.updateComplete).resolves.toBe(true);
  });
});

describe('CompoundHostElement controller membership mutated from a hook', () => {
  it('a controller added during connect acquires and releases once', () => {
    const log: string[] = [];
    const host = new TestCompound();
    host.addController({ hostConnected: () => host.addController(recorder('child', log)) });
    host.connect();
    host.disconnect();
    expect(log).toEqual(['child:connected', 'child:disconnected']);
  });

  it('a self-removing controller does not starve its sibling', () => {
    const log: string[] = [];
    const host = new TestCompound();
    const a: ReactiveController = {
      hostConnected: () => {
        log.push('a:connected');
        host.removeController(a);
      },
      hostDisconnected: () => log.push('a:disconnected'),
    };
    host.addController(a);
    host.addController(recorder('b', log));
    host.connect();
    host.disconnect();
    expect(log).toEqual(['a:connected', 'a:disconnected', 'b:connected', 'b:disconnected']);
  });
});
