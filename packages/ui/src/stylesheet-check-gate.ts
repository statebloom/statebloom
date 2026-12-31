// The one way to `stylesheet-check.ts`, so that a production bundle drops it.
import { checkStylesheet } from './stylesheet-check.js';

// A bare `process.env.NODE_ENV` read in a `try`: only the bare expression folds in a production bundle. A page
// with no `process` (an import map) gets the check: it is where a stylesheet is easily forgotten.
let check: typeof checkStylesheet | undefined;
try {
  if (process.env.NODE_ENV !== 'production') check = checkStylesheet;
} catch (error) {
  if (typeof process !== 'undefined' || (error as Error | null)?.name !== 'ReferenceError') {
    throw error;
  }
  check = checkStylesheet;
}

/** Ask for the check of the page's stylesheet; `undefined` in a production build. */
export const stylesheetCheck = check;
