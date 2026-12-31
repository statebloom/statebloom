// Test-only helpers for files that call `installStatebloomDevtools()`. The call also turns on the two
// runtime profilers (`installRuntimeProfiler()`), which are process-wide hooks, and the package runs
// with `isolate: false`, so one module registry serves every test file of a worker. A hook left on
// by one file instruments the views of the next, and the metrics it recorded stay in the shared
// registries. Call `resetRuntimeProfilers()` from `afterEach`, so it also runs when the test fails.
// An installation also holds state outside the DOM: its stores stay in `devSnapshot()` until its
// teardown runs, so removing the host elements is not enough. Install through `install()`.
// The `.test.` in the name keeps the compiled file out of the published package.
import {
  installDefineViewProfiler,
  installMountHostProfiler,
  resetInspectables,
  resetRenderStats,
} from '@statebloom/view/dev';
import { onTestFinished } from 'vitest';
import { installStatebloomDevtools, type InstallStatebloomDevtoolsOptions } from './install.js';

/** `installStatebloomDevtools()`, torn down when the running test finishes, also when it fails. */
export function install(options?: InstallStatebloomDevtoolsOptions): () => void {
  const teardown = installStatebloomDevtools(options);
  onTestFinished(teardown);
  return teardown;
}

/** Switches both runtime profilers off and clears what they recorded. */
export function resetRuntimeProfilers(): void {
  installMountHostProfiler(false);
  installDefineViewProfiler(false);
  resetRenderStats();
  resetInspectables();
}
