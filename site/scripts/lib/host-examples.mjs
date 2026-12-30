// host-examples.mjs: "a StateBloom element inside another framework", one example per host, read from
// the samples that examples/framework-interop-conformance/src/samples.test.ts runs.
// scripts/gen-statebloom-how-do-i.mjs stamps them into the `<!-- generated:host-examples -->` region
// of both StateBloom skill copies.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { exampleFromText } from './doc-examples.mjs';

const SAMPLES = 'examples/framework-interop-conformance/src/samples';

export const HOST_EXAMPLES = [
  { host: 'React', file: `${SAMPLES}/react.tsx`, lang: 'tsx' },
  { host: 'Vue', file: `${SAMPLES}/ProfileForm.vue`, lang: 'vue' },
  { host: 'Svelte', file: `${SAMPLES}/ProfileForm.svelte`, lang: 'svelte' },
  { host: 'Solid', file: `${SAMPLES}/solid.tsx`, lang: 'tsx' },
  { host: 'Angular', file: `${SAMPLES}/angular.ts`, lang: 'ts' },
  { host: 'Preact', file: `${SAMPLES}/preact.tsx`, lang: 'tsx' },
];

/** The `form` block of each sample under `root`, as one Markdown section per host. */
export function hostExamples(root) {
  return HOST_EXAMPLES.map(({ host, file, lang }) => {
    const code = exampleFromText(readFileSync(join(root, file), 'utf8'), file, 'form');
    return `### ${host}\n\n\`\`\`${lang}\n${code}\n\`\`\``;
  }).join('\n\n');
}
