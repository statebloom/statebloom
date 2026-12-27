// Storage a test holds in its hands: a PGlite over it runs in memory and writes what it changed at
// each flush, as on `memfs2opfs://` in a browser. A test can fail a flush, and open another engine on
// what was stored at any moment, which is what the next boot of a stopped worker finds.
import { PGlite } from '@electric-sql/pglite';
import {
  MemfsFrontendFS,
  type ChangeSet,
  type FileWrite,
  type StorageBackend,
} from '@electric-sql/pglite/memfs-frontend';
import { createEngine, type PgliteEngine } from '../engine.js';

/** The stored files by path, a directory as `null`. Never changed: a flush makes a new one. */
export type Files = ReadonlyMap<string, Uint8Array | null>;

export class Disk {
  files: Files;
  /** Runs around every flush, also one with nothing to write; `write` stores it. */
  onFlush: (write: () => Promise<void>) => Promise<void> = (write) => write();

  constructor(files: Files = new Map()) {
    this.files = files;
  }

  /** Starts a PGlite on the disk; without a cluster on it, one is created. */
  #start(): PGlite {
    return new PGlite({ fs: new DiskFs(this) });
  }

  async open(): Promise<PgliteEngine> {
    const db = this.#start();
    await db.waitReady;
    return createEngine(db, () => this.#start());
  }
}

class DiskFs extends MemfsFrontendFS {
  readonly #disk: Disk;

  constructor(disk: Disk) {
    super(backendOf(disk));
    this.#disk = disk;
  }

  override syncToFs(relaxedDurability?: boolean): Promise<void> {
    return this.#disk.onFlush(() => super.syncToFs(relaxedDurability));
  }
}

function backendOf(disk: Disk): StorageBackend {
  return {
    async init() {},
    async *load() {
      for (const [path, data] of disk.files) {
        // PGlite takes the bytes over, so it gets its own.
        yield data === null ? { kind: 'dir', path } : { kind: 'file', path, data: data.slice() };
      }
    },
    async apply(changes) {
      disk.files = written(disk.files, changes);
    },
    async close() {},
  };
}

function written(stored: Files, { files: { control, data, wal }, ops }: ChangeSet): Files {
  const files = new Map(stored);
  for (const { op, path } of ops) {
    if (op === 'mkdir') files.set(path, null);
    else {
      for (const it of files.keys()) {
        if (it === path || it.startsWith(`${path}/`)) files.delete(it);
      }
    }
  }
  for (const file of [...wal, ...data, ...control]) files.set(file.path, contentOf(files, file));
  return files;
}

function contentOf(files: Files, { chunks, full, path, size }: FileWrite): Uint8Array {
  const content = new Uint8Array(size);
  const held = full ? null : files.get(path);
  if (held) content.set(held.subarray(0, size));
  for (const { at, data } of chunks) content.set(data, at);
  return content;
}
