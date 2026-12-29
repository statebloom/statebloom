// The app's sync source over HTTP: the feed of examples/reference-server, one line of JSON for each batch.
import type { RowChange, SyncSource } from '@statebloom/store';

export interface BookmarkFeedOptions {
  apiBaseUrl: string;
  /** Called each time the feed is connected: the moment to flush the writes made without a connection. */
  onConnected?: () => void;
  token: string;
  workspaceId: string;
}

const RECONNECT_MS = 500;
/** The server sends an empty line every 15 s. A connection that is silent for longer is dead. */
const SILENCE_MS = 40_000;

/** The lines of `body` as they arrive. */
async function* linesOf(body: ReadableStream<Uint8Array>, onData: () => void) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let rest = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    onData();
    const lines = (rest + decoder.decode(value, { stream: true })).split('\n');
    rest = lines.pop() ?? '';
    yield* lines;
  }
}

/**
 * Follows the server's bookmarks until it is stopped. It connects again when the connection ends, and then
 * gets a new snapshot, so a batch the sink did not store is delivered again too.
 */
export function createBookmarkFeed(options: BookmarkFeedOptions): SyncSource {
  const { apiBaseUrl, onConnected, token, workspaceId } = options;

  return {
    async start(sink) {
      let isStopped = false;
      let connection = new AbortController();

      async function connect(): Promise<void> {
        connection = new AbortController();
        const { signal } = connection;
        let silence: ReturnType<typeof setTimeout> | undefined;
        const heard = (): void => {
          clearTimeout(silence);
          silence = setTimeout(() => connection.abort(), SILENCE_MS);
        };
        heard();
        try {
          const response = await fetch(`${apiBaseUrl}/api/v1/workspaces/${workspaceId}/feed`, {
            headers: { authorization: `Bearer ${token}` },
            signal,
          });
          if (!response.ok || response.body === null) {
            throw new Error(`the feed was answered with ${response.status}`);
          }
          onConnected?.();
          for await (const line of linesOf(response.body, heard)) {
            if (isStopped) return;
            if (line === '') continue;
            await sink.applyChanges('bookmarks', JSON.parse(line) as RowChange[]);
          }
        } finally {
          clearTimeout(silence);
          connection.abort();
        }
      }

      void (async () => {
        while (!isStopped) {
          try {
            await connect();
          } catch (error) {
            if (!isStopped) console.warn('[feed] connecting again:', error);
          }
          await new Promise((resolve) => setTimeout(resolve, RECONNECT_MS));
        }
      })();

      return () => {
        isStopped = true;
        connection.abort();
      };
    },
  };
}
