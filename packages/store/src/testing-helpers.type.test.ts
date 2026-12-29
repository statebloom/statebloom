// `@statebloom/testing` does not depend on this package, so it writes the seams it stands in for by hand.
// Here each is held to the real one, both ways: a change to `IntentSubmitPort` or `SyncSource` fails the
// build of this package.
import type { Intent } from '@statebloom/boundaries';
import type {
  expectSyncServer,
  LocalStoreLike,
  PushedSyncSource,
  ScriptedSubmitPort,
  SettlingStore,
  SubmitAnswer,
  SubmittedWrite,
  SyncedChange,
  SyncTarget,
} from '@statebloom/testing';
import { describe, expectTypeOf, it } from 'vitest';
import type { StoreHandle } from './client.js';
import type { IntentSubmitPort, WritePathCoordinator } from './intent/coordinator.js';
import type { ServerResult } from './intent/machine.js';
import type { LocalStore } from './local-store.js';
import type { RowChange, SyncSink, SyncSource } from './sync/sync-source.js';

interface Note {
  title: string;
}

describe('the types of @statebloom/testing', () => {
  it('are those of the seams they stand for', () => {
    expectTypeOf<SubmitAnswer<Note>>().toEqualTypeOf<ServerResult<Note>>();
    expectTypeOf<SyncedChange>().toEqualTypeOf<RowChange>();
    expectTypeOf<SyncTarget>().toEqualTypeOf<SyncSink>();
    expectTypeOf<Intent<Note>>().toExtend<SubmittedWrite<Note>>();
    expectTypeOf<SubmittedWrite['op']>().toEqualTypeOf<Intent<Note>['op']>();
    expectTypeOf<SubmittedWrite['status']>().toEqualTypeOf<Intent<Note>['status']>();
  });

  it('fit where an application uses the real ones', () => {
    expectTypeOf<ScriptedSubmitPort<Note>>().toExtend<IntentSubmitPort<Note>>();
    expectTypeOf<PushedSyncSource>().toExtend<SyncSource>();
    expectTypeOf<StoreHandle>().toExtend<SyncTarget>();
    expectTypeOf<LocalStore<Note>>().toExtend<LocalStoreLike<Note>>();
    expectTypeOf<
      StoreHandle | WritePathCoordinator<Note> | LocalStore<Note>
    >().toExtend<SettlingStore>();

    type Samples = Parameters<typeof expectSyncServer>[0];
    expectTypeOf<IntentSubmitPort<Note>>().toExtend<Samples['submit']>();
    expectTypeOf<SyncSource>().toExtend<Samples['source']>();
  });
});
