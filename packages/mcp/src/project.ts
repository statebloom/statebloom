// What the tools read from the project they serve: its own installed `@statebloom/view`, and its dev server.
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** An export as `statebloom-help --json` prints it. */
interface HelpExport {
  readonly name: string;
  readonly summary: string;
}

/** The most exports a search returns: each comes with its signature. */
const MAX_FOUND = 10;

/** The first `node_modules/@statebloom/view` from `root` up. Throws when the project has none. */
function viewDir(root: string): string {
  for (let dir = root; ; dir = dirname(dir)) {
    const candidate = join(dir, 'node_modules/@statebloom/view');
    if (existsSync(join(candidate, 'package.json'))) return realpathSync(candidate);
    if (dirname(dir) === dir) {
      throw new Error(
        `@statebloom/view is not installed in ${root}. Install the project's dependencies, and start this server in the project's directory.`
      );
    }
  }
}

/** What the installed `statebloom-help --json` prints for `query`, a code, an export or `--list`. */
export function help(root: string, query: string): Promise<string> {
  const { promise, reject, resolve } = Promise.withResolvers<string>();
  execFile(
    process.execPath,
    [join(viewDir(root), 'bin/statebloom-help.mjs'), '--json', query],
    { maxBuffer: 16 * 1024 * 1024 },
    (error, stdout, stderr) => {
      // It exits 1 for a name it does not know, and says so in the document too.
      if (stdout.startsWith('{')) resolve(stdout);
      else reject(new Error(stderr.trim() || error?.message || 'statebloom-help printed nothing.'));
    }
  );
  return promise;
}

/** The snapshot of a page that is open on the dev server at `url`, from the endpoint of `@statebloom/vite-hmr`. */
export async function devSnapshot(url: string, signal: string | undefined): Promise<string> {
  const address = new URL('__statebloom/snapshot', url.endsWith('/') ? url : `${url}/`);
  if (signal !== undefined) address.searchParams.set('signal', signal);
  let response: Response;
  try {
    response = await fetch(address, {
      headers: { accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new Error(
      `No dev server answered at ${url}. Start it with \`npm run dev\`, and pass the address it prints as url.`
    );
  }
  if (response.headers.get('content-type') !== 'application/json') {
    throw new Error(
      `The server at ${url} has no snapshots. Its Vite config needs the plugin statebloomDefineViewHmr() of @statebloom/vite-hmr.`
    );
  }
  const body = (await response.json()) as { error?: string };
  if (!response.ok) throw new Error(body.error ?? `The dev server answered ${response.status}.`);
  return JSON.stringify(body, null, 2);
}

/** The exports whose name or description has `text`, in the shape of `statebloom-help --json`. */
export function searchExports(root: string, text: string): string {
  const { exports } = JSON.parse(
    readFileSync(join(viewDir(root), 'help-exports.json'), 'utf8')
  ) as { exports: readonly HelpExport[] };
  const needle = text.toLowerCase();
  const named = exports.filter(({ name }) => name.toLowerCase().includes(needle));
  const described = exports.filter(
    (entry) => !named.includes(entry) && entry.summary.toLowerCase().includes(needle)
  );
  const found = [...named, ...described];
  const omitted = found.length - MAX_FOUND;
  return JSON.stringify(
    {
      version: 1,
      query: text,
      match: found.length > 0 ? 'description' : 'none',
      diagnostics: [],
      exports: found.slice(0, MAX_FOUND),
      ...(omitted > 0 ? { omitted } : {}),
      suggestions: [],
    },
    null,
    2
  );
}
