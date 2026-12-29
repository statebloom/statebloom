// `node src/main.ts` runs the server. The environment says how:
//   PORT          default 8787
//   DATABASE      the SQLite file, default bookmarks.sqlite
//   ALLOW_ORIGIN  the origin of the page, when it is served from elsewhere
//   TOKENS        JSON: the workspaces each bearer token may use, e.g. {"secret":["<workspace id>"]}
// A real server would look the token up in its sessions.
import { createReferenceServer } from './server.ts';

const { ALLOW_ORIGIN, DATABASE = 'bookmarks.sqlite', PORT = '8787', TOKENS = '{}' } = process.env;
const tokens = new Map(
  Object.entries(JSON.parse(TOKENS) as Record<string, string[]>).map(([token, workspaces]) => [
    token,
    new Set(workspaces),
  ])
);

createReferenceServer({
  file: DATABASE,
  workspacesOf: (token) => tokens.get(token),
  ...(ALLOW_ORIGIN !== undefined && { allowOrigin: ALLOW_ORIGIN }),
}).listen(Number(PORT), '127.0.0.1', () => {
  console.log(`listening on http://127.0.0.1:${PORT}`);
});
