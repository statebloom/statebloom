// The transcripts of a screen reader run. A job that is run again uploads an artifact with the same
// name as before and the earlier one stays, so `gh run download` cannot say which it takes.
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Downloads the newest `transcripts-*` artifact of each name of run `id` into `<dir>/<name>/`.
 * `run(command, args, options)` is `execFileSync`, returning the output.
 */
export function downloadTranscripts({ dir, id, repository, run }) {
  const listed = run('gh', [
    'api',
    '--paginate',
    `repos/${repository}/actions/runs/${id}/artifacts?per_page=100`,
    '--jq',
    '.artifacts[] | {created_at, id, name}',
  ]);
  const newest = new Map();
  for (const line of String(listed).split('\n')) {
    if (line.trim() === '') continue;
    const artifact = JSON.parse(line);
    if (!artifact.name.startsWith('transcripts-')) continue;
    const other = newest.get(artifact.name);
    if (other === undefined || Date.parse(artifact.created_at) > Date.parse(other.created_at)) {
      newest.set(artifact.name, artifact);
    }
  }
  if (newest.size === 0) throw new Error(`run ${id} has no transcripts`);
  for (const artifact of newest.values()) {
    const zip = join(dir, `${artifact.name}.zip`);
    // A transcript of a repeated run is a few MB; the default buffer holds one.
    const bytes = run('gh', ['api', `repos/${repository}/actions/artifacts/${artifact.id}/zip`], {
      encoding: 'buffer',
      maxBuffer: 256 * 1024 * 1024,
    });
    writeFileSync(zip, bytes);
    run('unzip', ['-q', zip, '-d', join(dir, artifact.name)]);
    rmSync(zip);
  }
}
