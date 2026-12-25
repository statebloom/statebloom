// `conformance:evidence` reads the latest attempt of a job: a rerun uploads its transcripts under the
// name the failed attempt used, and both artifacts stay. `gh` and `unzip` are fakes.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { downloadTranscripts } from '../conformance/artifacts.mjs';

it('takes the newest artifact of each name', () => {
  const artifact = (id: number, name: string, created_at: string) =>
    JSON.stringify({ created_at, id, name });
  const listed = [
    artifact(3, 'transcripts-firefox-0', '2026-12-25T01:24:50Z'),
    artifact(4, 'transcripts-firefox-0', '2026-12-25T01:33:08Z'),
    artifact(1, 'transcripts-firefox-0', '2026-12-25T00:51:19Z'),
    artifact(5, 'transcripts-safari-9', '2026-12-25T01:21:20Z'),
    artifact(6, 'gallery-dist', '2026-12-25T00:43:39Z'),
  ].join('\n');
  const unpacked: string[] = [];
  const dir = mkdtempSync(join(tmpdir(), 'statebloom-artifacts-'));
  try {
    downloadTranscripts({
      dir,
      id: '7',
      repository: 'o/r',
      run: (command: string, args: string[]) => {
        // The fake zip of an artifact holds its id.
        if (command === 'unzip') {
          unpacked.push(`${args.at(-1)!.slice(dir.length + 1)} ${readFileSync(args[1])}`);
        } else if (args.includes('--paginate')) return listed;
        else return Buffer.from(/artifacts\/(\d+)\/zip$/.exec(args[1])![1]);
        return '';
      },
    });
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
  expect(unpacked).toEqual(['transcripts-firefox-0 4', 'transcripts-safari-9 5']);
});
