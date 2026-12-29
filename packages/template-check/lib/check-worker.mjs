// Runs the checks of the language server (server.mjs) in a thread of its own, since a check blocks until
// `tsc` is done.
import { parentPort } from 'node:worker_threads';
import { checkTemplates, ProjectNotCheckedError } from './check.mjs';

const server = /** @type {import('node:worker_threads').MessagePort} */ (parentPort);

server.on('message', ({ config, unsaved }) => {
  try {
    server.postMessage({ findings: checkTemplates(config, unsaved).findings });
  } catch (error) {
    server.postMessage({
      failure: error instanceof Error ? error.message : String(error),
      isPassing: error instanceof ProjectNotCheckedError,
    });
  }
});
