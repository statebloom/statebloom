// The one way to `name-check.ts`, so that a production bundle drops it.
import { checkName } from './name-check.js';

// A bare `process.env.NODE_ENV` read in a `try`: only the bare expression folds in a production
// bundle. A page with no `process` (an import map) gets the check, as for the other declared checks.
let check: typeof checkName | undefined;
try {
  if (process.env.NODE_ENV !== 'production') check = checkName;
} catch (error) {
  if (typeof process !== 'undefined' || (error as Error | null)?.name !== 'ReferenceError') {
    throw error;
  }
  check = checkName;
}

/** Ask for the name check of an element; `undefined` in a production build. */
export const nameCheck = check;
