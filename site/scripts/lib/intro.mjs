// intro.mjs: what StateBloom's entry docs say first, stated once.
//
// `DEFINITION` is the text that says what StateBloom is: what it helps you build, then the
// ready-made components. `HOME_TITLE` is its first sentence without the full stop, short enough
// for the home page's `<title>`. Five places print `DEFINITION`:
//   - rendered from this module: the docs home page (src/pages/index.astro, as its opening
//     paragraph, with `HOME_TITLE` as its title) and the Getting Started opener
//     (src/pages/getting-started.astro);
//   - stamped into a `<!-- generated:definition -->` region by scripts/gen-intro.mjs:
//     the repository README.md, site/public/llms.txt and packages/view/README.md.
// Its first two sentences are also the npm descriptions of `@statebloom/view` and `@statebloom/ui`
// (`PACKAGE_DESCRIPTIONS`), stamped into their package.json by the same script.
// `node scripts/check-generated.mjs` fails when a stamped copy differs or one of the
// two pages stops rendering `DEFINITION`. Change the wording here, then run it with `--write`.
//
// The other helpers turn tested files into the code sample of the home page and the README (which
// follows the home page's order), and into the agents page's SB201 exchange:
//   - the counter: the `defineView` docgen-example block of examples/devtools-demo/src/hello-counter.ts
//     (hello-counter.test.ts exercises it), extracted by ./doc-examples.mjs;
//   - the exchange: that counter's template line with the call removed, what it throws and what
//     `statebloom-help SB201` prints (both captured by packages/view/src/sb201-exchange.node.test.ts into
//     packages/view/src/__fixtures__/), and the counter's own line as the correction.
import { exampleFromText } from './doc-examples.mjs';

export const HOME_TITLE = 'StateBloom helps you build interfaces using web standards';

const COMPONENTS_SENTENCE =
  'Ready-made components can be used alone or inside React, Vue, and other frameworks.';

export const DEFINITION = `${HOME_TITLE}. ${COMPONENTS_SENTENCE} It is made for applications that run in the browser behind a login, such as dashboards, admin consoles and internal tools.`;

/**
 * The npm `description` of the two packages the definition speaks for, by manifest. Each takes the
 * sentence about what that package holds: the whole definition is too long for npm's listing, and
 * would give both packages the same line.
 */
export const PACKAGE_DESCRIPTIONS = {
  'packages/view/package.json': `${HOME_TITLE}.`,
  'packages/ui/package.json': COMPONENTS_SENTENCE,
};

/** Repository-relative sources the intro reads. */
export const COUNTER_SOURCE = 'examples/devtools-demo/src/hello-counter.ts';
export const SB201_THROWN_FIXTURE = 'packages/view/src/__fixtures__/sb201-thrown.txt';
export const SB201_HELP_FIXTURE = 'packages/view/src/__fixtures__/sb201-help.txt';
export const SIZE_BUDGET = 'packages/view/size-budget.json';

/** The counter sample: the `defineView` block of hello-counter.ts, given that file's text. */
export function counterSample(counterSource) {
  return exampleFromText(counterSource, COUNTER_SOURCE, 'defineView');
}

/**
 * The SB201 exchange: `{ wrong, thrown, help, corrected }`. `corrected` is the one line of the
 * counter sample that reads `${count()}`, `wrong` is the same line reading `${count}`, and `thrown`
 * and `help` are the captured fixtures' text.
 */
export function sb201Exchange(sample, thrownFixture, helpFixture) {
  const lines = sample.split('\n').filter((line) => line.includes('${count()}'));
  if (lines.length !== 1) {
    throw new Error(
      `${COUNTER_SOURCE}: expected one line reading \`\${count()}\` in the counter sample, found ${lines.length}.`
    );
  }
  const corrected = lines[0].trim();
  return {
    corrected,
    help: helpFixture.trimEnd(),
    thrown: thrownFixture.trimEnd(),
    wrong: corrected.replace('${count()}', '${count}'),
  };
}

/** The `@statebloom/view` root entry's gzip budget, in bytes, formatted (`15,850`), given size-budget.json. */
export function viewEntryBudget(sizeBudget) {
  return sizeBudget.entries['.'].toLocaleString('en-US');
}
