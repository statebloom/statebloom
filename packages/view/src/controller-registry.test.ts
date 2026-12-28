import { describe, expect, it } from 'vitest';
import { ControllerRegistry } from './controller-registry.js';

function recorder(name: string, log: string[]) {
  return {
    hostConnected: () => log.push(`${name}+`),
    hostDisconnected: () => log.push(`${name}-`),
  };
}

describe('ControllerRegistry snapshot / removeAddedSince', () => {
  it('removes only controllers attached after the snapshot, keeping earlier ones in order', () => {
    const log: string[] = [];
    const registry = new ControllerRegistry();
    registry.add(recorder('a', log));
    registry.add(recorder('b', log));
    const snapshot = registry.snapshot();
    registry.add(recorder('c', log));
    registry.add(recorder('d', log));
    registry.removeAddedSince(snapshot);
    registry.connect();
    registry.disconnect();
    expect(log).toEqual(['a+', 'b+', 'b-', 'a-']);
  });

  it('fires no edge for the removed controllers', () => {
    const log: string[] = [];
    const registry = new ControllerRegistry();
    const snapshot = registry.snapshot();
    registry.add(recorder('late', log));
    registry.removeAddedSince(snapshot);
    expect(log).toEqual([]);
  });

  it('tolerates a controller that removed itself after the snapshot', () => {
    const log: string[] = [];
    const registry = new ControllerRegistry();
    const keep = recorder('keep', log);
    registry.add(keep);
    const snapshot = registry.snapshot();
    const self = recorder('self', log);
    registry.add(self);
    registry.remove(self);
    registry.add(recorder('other', log));
    registry.removeAddedSince(snapshot);
    registry.connect();
    expect(log).toEqual(['keep+']);
  });

  it('does not alias the live list: later additions do not appear in an earlier snapshot', () => {
    const registry = new ControllerRegistry();
    const snapshot = registry.snapshot();
    registry.add({});
    expect(snapshot).toHaveLength(0);
  });
});

describe('ControllerRegistry addedSince / detach', () => {
  it('addedSince lists the controllers the snapshot does not hold, in attach order', () => {
    const registry = new ControllerRegistry();
    const first = {};
    registry.add(first);
    const snapshot = registry.snapshot();
    const second = {};
    const third = {};
    const gone = {};
    registry.add(second);
    registry.add(gone);
    registry.add(third);
    registry.remove(gone);
    expect(registry.addedSince(snapshot)).toEqual([second, third]);
    expect(registry.addedSince(registry.snapshot())).toEqual([]);
  });

  it('detach removes the named controllers and keeps the rest in order, firing no edge', () => {
    const log: string[] = [];
    const registry = new ControllerRegistry();
    const drop = recorder('drop', log);
    registry.add(recorder('a', log));
    registry.add(drop);
    registry.add(recorder('b', log));
    registry.connect();
    registry.disconnect();
    log.length = 0;

    registry.detach([drop]);
    expect(log).toEqual([]);
    registry.connect();
    registry.disconnect();
    expect(log).toEqual(['a+', 'b+', 'b-', 'a-']);
  });

  it('detach skips a controller that is not attached any more instead of putting it back', () => {
    const log: string[] = [];
    const registry = new ControllerRegistry();
    const gone = recorder('gone', log);
    registry.add(gone);
    registry.add(recorder('kept', log));
    registry.remove(gone);
    registry.detach([gone]);
    registry.connect();
    expect(log).toEqual(['kept+']);
  });

  it('releases once, then re-acquires only the controllers that stayed attached', () => {
    const log: string[] = [];
    const registry = new ControllerRegistry();
    const external = recorder('external', log);
    registry.add(external);
    const snapshot = registry.snapshot();
    const owned = recorder('owned', log);
    registry.add(owned);
    const added = registry.addedSince(snapshot);
    registry.connect();
    log.length = 0;

    registry.disconnect();
    registry.detach(added);
    registry.disconnect(); // a second teardown releases nothing again
    expect(log).toEqual(['owned-', 'external-']);

    log.length = 0;
    registry.connect();
    expect(log).toEqual(['external+']);
  });
});

describe('ControllerRegistry without controllers', () => {
  it('copies nothing, and still knows whether it is connected (#798)', () => {
    const registry = new ControllerRegistry();
    // Every copy of the controller list goes through the array iterator.
    const iterator = Object.getOwnPropertyDescriptor(Array.prototype, Symbol.iterator)!;
    const { values } = Array.prototype;
    let copies = 0;
    Object.defineProperty(Array.prototype, Symbol.iterator, {
      ...iterator,
      value(this: unknown[]) {
        copies += 1;
        return values.call(this);
      },
    });
    try {
      registry.connect();
      registry.run('hostUpdate');
      registry.run('hostUpdated');
      registry.disconnect();
      registry.connect();
    } finally {
      Object.defineProperty(Array.prototype, Symbol.iterator, iterator);
    }
    expect(copies).toBe(0);

    const log: string[] = [];
    registry.add(recorder('late', log)); // acquired at once: the registry is connected
    registry.disconnect();
    expect(log).toEqual(['late+', 'late-']);
  });
});
