// checkout-steps.mjs: the commands Getting Started's Install section prints, stated once.
//
// `CHECKOUT_STEPS` is "Today, from a checkout": the way to a running scaffolded app while no
// StateBloom package is on a registry. `RELEASE_STEPS` is "After the first release": the npm
// commands that replace it. site/src/pages/getting-started.astro renders both from here, so the page
// holds no copy of a command. `pnpm create:local` runs scripts/create-statebloom-local.mjs, which
// calls `createLocalProject` from ./create-local.mjs, the function `pnpm check:create-statebloom-smoke`
// (scripts/check-create-statebloom-smoke.mjs) runs for its own scaffold. scripts/statebloom-guards/
// getting-started-install.test.ts fails when a command here names a script that does not exist,
// when `create:local` stops being the shared function, or when the page prints a command itself.
//
// This module has no imports beyond the repository URL, because the docs site imports it.
import { PUBLIC_REPO } from '../../site/scripts/lib/public-repo.mjs';

/** Where the scaffolded app goes, relative to the checkout's parent directory. */
export const APP_DIR = 'my-app';

/**
 * The commands in the order a reader runs them. `in` says where the shell is when the command runs:
 * `parent` (wherever the reader clones to), `checkout` (the repository root) or `app` (the new
 * project). A `cd` moves between them.
 */
export const CHECKOUT_STEPS = [
  { command: `git clone ${PUBLIC_REPO}.git`, in: 'parent' },
  { command: 'cd statebloom', in: 'parent' },
  { command: 'corepack enable', in: 'checkout' },
  { command: 'pnpm install', in: 'checkout' },
  { command: 'pnpm build', in: 'checkout' },
  { command: `pnpm create:local ../${APP_DIR}`, in: 'checkout' },
  { command: `cd ../${APP_DIR}`, in: 'checkout' },
  { command: 'pnpm install', in: 'app' },
  { command: 'npm run verify', in: 'app' },
];

/** The command that starts the scaffolded app's dev server; it runs until stopped. */
export const CHECKOUT_RUN_COMMAND = 'npm run dev';

/** The npm commands for after the first release, in the order a reader runs them. */
export const RELEASE_STEPS = [
  { command: `npm create statebloom@latest ${APP_DIR}`, label: 'Scaffold the application' },
  {
    command: `npm create statebloom@latest ${APP_DIR} -- --minimal`,
    label: 'Or scaffold the minimal project',
  },
  { command: 'npm install @statebloom/view', label: 'Add the runtime to an existing project' },
];
