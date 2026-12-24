// The gallery jobs of a CI run (.github/workflows/ci.yml): one per engine, or several that share an
// engine's themes and are named `Gallery in <engine> (<part> of <parts>)`.
const ENGINES = ['chromium', 'firefox', 'webkit'];

/** The day (`YYYY-MM-DD`) the last of the gallery jobs in `jobs` finished. */
export function galleryDate(jobs) {
  const name = new RegExp(`^Gallery in (?:${ENGINES.join('|')})\\b`);
  return jobs
    .filter((job) => name.test(job.name))
    .map((job) => job.completedAt.slice(0, 10))
    .toSorted()
    .at(-1);
}

/**
 * What keeps `jobs` (`gh run view --json jobs`) from being a pass of the gallery check in every
 * engine: a job that is absent, a part that is absent, or one that did not succeed.
 */
export function galleryJobProblems(jobs) {
  return ENGINES.flatMap((engine) => {
    const name = new RegExp(String.raw`^Gallery in ${engine}(?: \((\d+) of (\d+)\))?$`);
    const found = jobs.flatMap((job) => {
      const match = name.exec(job.name);
      return match ? [{ job, part: Number(match[1] ?? 1), parts: Number(match[2] ?? 1) }] : [];
    });
    if (found.length === 0) return [`no job "Gallery in ${engine}"`];
    const parts = Math.max(...found.map((shard) => shard.parts));
    const absent = Array.from({ length: parts }, (_, index) => index + 1)
      .filter((part) => !found.some((shard) => shard.part === part && shard.parts === parts))
      .map((part) => `no job "Gallery in ${engine} (${part} of ${parts})"`);
    const failed = found
      .filter(({ job }) => job.conclusion !== 'success')
      .map(({ job }) => `"${job.name}" ended ${job.conclusion || 'without a result'}`);
    return [...absent, ...failed];
  });
}
