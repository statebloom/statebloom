import { conflict } from './conflict.mjs';
import { form } from './form.mjs';
import { list } from './list.mjs';
import { reactField } from './react-field.mjs';
import { route } from './route.mjs';

/** @type {Record<string, import('../harness/hidden-test.mjs').Task>} */
export const TASKS_BY_ID = Object.fromEntries(
  [form, list, route, conflict, reactField].map((task) => [task.id, task])
);

/** What every prompt ends with. */
export const COMMON_PROMPT = `
Rules for the whole task:
- Work in this project and use the libraries it has installed. Replace the example page.
- Use the texts, labels and addresses above exactly. The rest of the design is yours; keep it plain.
- The application has to work with a keyboard and with a screen reader, and to meet WCAG 2.2 AA.
- The server exists already and is on the same origin as the application. Do not write one.
- \`npm run build\` has to write the application to dist/.
- Run \`npm run verify\` and correct what it reports. When you are done, say so and stop.
`;
