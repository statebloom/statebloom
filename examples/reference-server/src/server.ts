// The bookmark API over HTTP: the routes and envelopes that `bookmarkAdapter` of the reference consumer
// expects of `createHttpIntentSubmitPort`, and the feed that its feed.ts reads.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { openBookmarks, type Answer, type Write } from './bookmarks.ts';

export interface ReferenceServerOptions {
  /** The origin of a page that is served from elsewhere. Default: none, for a page of this origin. */
  allowOrigin?: string;
  /** The SQLite file. */
  file: string;
  /** The workspaces the user behind a bearer token may use; undefined for a token nobody has. */
  workspacesOf(token: string): ReadonlySet<string> | undefined;
}

/** An answer that is no answer to a write: the request itself was wrong. */
class RequestError extends Error {
  readonly status: number;
  constructor(status: number, reason: string) {
    super(reason);
    this.status = status;
  }
}

const MAX_BODY_BYTES = 64 * 1024;
const HEARTBEAT_MS = 15_000;
/** What may wait for a reader that has stopped reading. It is then cut off, and gets a new snapshot. */
const MAX_UNREAD_BYTES = 16 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const ROUTE =
  /^\/api\/v1\/workspaces\/([^/]+)\/(?:(feed)|folders\/([^/]+)\/bookmarks|bookmarks\/([^/]+))$/;

/** A UUID in the spelling the database holds. */
function uuid(value: unknown, name: string): string {
  if (typeof value !== 'string' || !UUID.test(value)) throw new RequestError(400, `bad ${name}`);
  return value.toLowerCase();
}

function text(value: unknown, name: string): string {
  if (typeof value !== 'string') throw new RequestError(400, `bad ${name}`);
  return value;
}

function integer(value: unknown, name: string): number {
  if (!Number.isSafeInteger(value)) throw new RequestError(400, `bad ${name}`);
  return value as number;
}

async function bodyOf(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new RequestError(413, 'body too large');
    chunks.push(chunk);
  }
  let body: unknown;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString());
  } catch {
    throw new RequestError(400, 'bad JSON');
  }
  if (typeof body !== 'object' || body === null) throw new RequestError(400, 'bad body');
  return body as Record<string, unknown>;
}

/** Reads a write. A field the server would drop is refused, since the user would see it saved. */
function writeOf(
  method: string | undefined,
  workspaceId: string,
  { folder, item }: { folder: string | undefined; item: string | undefined },
  body: Record<string, unknown>
): Write {
  const { expected_revision, id, intent_id, sort_order, title, url, ...others } = body;
  const intentId = uuid(intent_id, 'intent_id');
  if (method === 'POST' && folder !== undefined) {
    const row = {
      folder_id: uuid(folder, 'folder'),
      sort_order: integer(sort_order ?? 0, 'sort_order'),
      title: text(title, 'title'),
      url: text(url, 'url'),
    };
    return { id: uuid(id, 'id'), intentId, op: 'create', row, workspaceId };
  }
  if (item === undefined) throw new RequestError(405, 'method not allowed');
  const expectedRevision = integer(expected_revision, 'expected_revision');
  const target = { expectedRevision, id: uuid(item, 'id'), intentId, workspaceId };
  if (method === 'DELETE') return { ...target, op: 'delete' };
  if (method !== 'PATCH') throw new RequestError(405, 'method not allowed');
  if (sort_order !== undefined || Object.keys(others).length > 0) {
    throw new RequestError(400, 'only title and url can be changed');
  }
  const change = {
    ...(title !== undefined && { title: text(title, 'title') }),
    ...(url !== undefined && { url: text(url, 'url') }),
  };
  return { ...target, change, op: 'update' };
}

function send(res: ServerResponse, status: number, body?: unknown): void {
  res.statusCode = status;
  if (body === undefined) {
    res.end();
    return;
  }
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(body));
}

function sendAnswer(res: ServerResponse, op: Write['op'], answer: Answer): void {
  if (answer.kind === 'accepted') {
    if (answer.revision === undefined) send(res, 204);
    else send(res, op === 'create' ? 201 : 200, { bookmark: { rev: answer.revision }, ok: true });
  } else if (answer.kind === 'conflict') {
    const head = { record: answer.current, rev: answer.revision };
    send(res, 409, { head, ok: false, reason: 'stale_revision' });
  } else {
    send(res, answer.reason === 'exists' ? 409 : 404, { ok: false, reason: answer.reason });
  }
}

/** The server, not listening yet. Closing it closes the database. */
export function createReferenceServer(options: ReferenceServerOptions): Server {
  const { allowOrigin, file, workspacesOf } = options;
  const bookmarks = openBookmarks(file);

  /** Sends the feed until the reader goes: one line of JSON for each batch, and an empty one to say that it is alive. */
  function feed(res: ServerResponse, workspaceId: string): void {
    res.writeHead(200, { 'cache-control': 'no-store', 'content-type': 'application/x-ndjson' });
    const stop = bookmarks.follow(workspaceId, (changes) => {
      res.write(`${JSON.stringify(changes)}\n`);
      if (changes[0]?.op !== 'reset' && res.writableLength > MAX_UNREAD_BYTES) res.destroy();
    });
    const heartbeat = setInterval(() => res.write('\n'), HEARTBEAT_MS);
    res.on('close', () => {
      clearInterval(heartbeat);
      stop();
    });
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (allowOrigin !== undefined) {
      res.setHeader('access-control-allow-origin', allowOrigin);
      res.setHeader('vary', 'origin');
      if (req.method === 'OPTIONS') {
        res.setHeader('access-control-allow-headers', 'authorization, content-type');
        res.setHeader('access-control-allow-methods', 'DELETE, GET, PATCH, POST');
        send(res, 204);
        return;
      }
    }
    const { pathname } = new URL(req.url ?? '/', 'http://localhost');
    const [, workspace, isFeed, folder, item] = ROUTE.exec(pathname) ?? [];
    if (workspace === undefined) throw new RequestError(404, 'no such route');
    const workspaceId = uuid(workspace, 'workspace');
    // Before anything is read or answered, so that no answer holds a row the user may not see.
    const allowed = workspacesOf(/^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '');
    if (allowed === undefined) throw new RequestError(401, 'not signed in');
    if (!allowed.has(workspaceId)) throw new RequestError(403, 'no access to the workspace');
    if (isFeed !== undefined) {
      if (req.method !== 'GET') throw new RequestError(405, 'method not allowed');
      feed(res, workspaceId);
      return;
    }
    const write = writeOf(req.method, workspaceId, { folder, item }, await bodyOf(req));
    sendAnswer(res, write.op, bookmarks.apply(write));
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((error: unknown) => {
      if (error instanceof RequestError) {
        send(res, error.status, { ok: false, reason: error.message });
        return;
      }
      // It may have been applied, so this is no refusal: the client sends it again under its id.
      console.error(error);
      if (res.headersSent) res.destroy();
      else send(res, 500, { ok: false, reason: 'internal' });
    });
  });
  server.on('close', () => bookmarks.close());
  return server;
}
