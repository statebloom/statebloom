// `conformance:evidence` reads the latest attempt of a job: a rerun uploads its transcripts under the
// name the failed attempt used, and both artifacts stay. It fails when a transcript it expects is
// missing. `gh` and `unzip` are fakes.
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { expect, it } from 'vitest';
import { downloadTranscripts } from '../conformance/artifacts.mjs';
import { READERS } from '../conformance/criteria.mjs';
import { sectionIds } from '../conformance/records.mjs';
import { REPO_ROOT } from './lib.mjs';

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

it.each([
  ['every section', [], sectionIds(REPO_ROOT)],
  ['the sections it was asked for', ['--section', 'menu,select'], ['menu', 'select']],
])('fails and names %s when the artifacts hold no transcript', (_, args, sections) => {
  const bin = mkdtempSync(join(tmpdir(), 'statebloom-fake-gh-'));
  const fake = (name: string, script: string): void => {
    writeFileSync(join(bin, name), `#!/bin/sh\n${script}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  try {
    fake(
      'gh',
      `case "$*" in *--paginate*) echo '{"created_at":"2026-12-28T00:00:00Z","id":1,"name":"transcripts-firefox-0"}';; esac`
    );
    // unzip -q <zip> -d <dir>: what a job that stopped before its reader started uploads.
    fake('unzip', 'mkdir "$4" && echo 1 > "$4/attempt.txt"');
    const { status, stderr } = spawnSync(
      process.execPath,
      [join(REPO_ROOT, 'scripts/conformance/collect-evidence.mjs'), '--run', '1', ...args],
      {
        encoding: 'utf8',
        env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}` },
      }
    );
    expect(status, stderr).toBe(1);
    expect(stderr.trim().split('\n').slice(1)).toEqual(
      sections.flatMap((section) =>
        READERS.map(({ browser, tool }) => `${section}, ${tool}, ${browser}`)
      )
    );
  } finally {
    rmSync(bin, { force: true, recursive: true });
  }
});
