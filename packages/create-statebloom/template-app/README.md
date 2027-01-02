# StateBloom app

A small [StateBloom](https://github.com/statebloom/statebloom) application to build on: a table of
tasks you can filter and sort, a dialog that edits one, a save that takes time and can fail, a second
page, and a theme the user chooses. It uses ready-made components, a router and a local store, and it
has no sign-in and no real server.

## Run it

```bash
npm install
npm run dev
```

This README writes `npm`. With pnpm, Yarn or Bun use that tool's own commands. The project needs
Node.js `^22.18 || ^24 || >=26`. Use Yarn with `nodeLinker: node-modules`.

| Command               | What it does                                                               |
| --------------------- | -------------------------------------------------------------------------- |
| `npm run dev`         | Serves the app and updates a component in place when you edit it           |
| `npm run build`       | Writes the production files to `dist/`                                     |
| `npm run preview`     | Serves `dist/`                                                             |
| `npm test`            | Runs the tests                                                             |
| `npm run lint`        | Runs oxlint, the check of the `html` templates and the StateBloom rules    |
| `npm run check:types` | Runs TypeScript                                                            |
| `npm run verify`      | Runs all of these checks, boots the page, and prints the fix for a problem |
| `npm run contract`    | Lists the attributes, properties and events of your elements               |

`npm run verify` scans the page as it loads. The `*.a11y.test.ts` files scan what opens later: the
dialog, a failed save and an empty result. They run without layout, so check contrast, narrow screens
and focus in a browser. `npm run verify -- --browser` checks the contrast of both pages, walks Tab through
them, and opens and closes the edit dialog from the keyboard, after
`npm install -D @playwright/test` and `npx --no playwright install chromium`.

## Where things are

| File                         | What is in it                                                          |
| ---------------------------- | ---------------------------------------------------------------------- |
| `index.html`                 | The header, the links to the pages and the messages for a failed start |
| `src/app.ts`                 | Starts the app                                                         |
| `src/router.ts`              | The pages, and what happens on a navigation                            |
| `src/tasks-page.ts`          | The table, its filter and its sorting                                  |
| `src/task-dialog.ts`         | The edit dialog and its form                                           |
| `src/summary-page.ts`        | The second page                                                        |
| `src/task.ts`                | The type of a task and the check of what the user wrote                |
| `src/task-store.ts`          | The tasks in the browser, and saving one                               |
| `src/server.ts`              | Stands in for your server                                              |
| `src/theme-switch.ts`        | The choice of theme                                                    |
| `public/theme.js`            | Applies that choice before the first paint                             |
| `src/theme.css`              | Your brand's theme                                                     |
| `src/app.css`                | The styles of the page                                                 |
| `src/task-table.css`         | The look of the table                                                  |
| `content-security-policy.ts` | What the browser may load                                              |

## See a save fail

Write "fail" in the title of a task and save it. The first try is refused. The dialog stays open with
your text and says what happened, and the table shows the old title again. The next try goes through.

`src/server.ts` decides this, and it is the file to replace with requests to your server. It keeps
nothing, so a reload brings the first tasks back.

## Styles and theme

The components bring their styles in `@statebloom/ui/styles.css`, which `src/app.css` imports. There is
no Tailwind in this project. For your own markup, use the layout classes in that file (`sb-page`,
`sb-stack`, `sb-cluster`, `sb-grid`, `sb-heading`, `sb-text`) and the `--sb-` tokens.

A theme is a set of values for those tokens. Yours goes in `src/theme.css`, and a command writes it from the
file with your design tokens:

```bash
npx --no -- statebloom-theme brand.json --accent color.brand.primary --out src/theme.css
```

[A theme from your brand](https://docs.statebloom.dev/brand-theme/) has its options, and the
[list of tokens](https://docs.statebloom.dev/tokens/) names each token.

## Content-Security-Policy

`content-security-policy.ts` holds the policy of the app: scripts, styles and requests from its own
origin only. An inline script or a `style` attribute is refused, which is why `public/theme.js` is a
file. Add the origin of your server to `connect-src` there.

`npm run dev` and `npm run preview` send the policy. `npm run build` writes it to `dist/_headers`, which
Cloudflare Pages and Netlify read. On another host, set the same header yourself. The
[security model](https://docs.statebloom.dev/security/#policy) explains each directive.

## Review a change: `npm run contract`

`npm run contract` lists the attributes, properties and events of each `defineView` element in `src/`.
`npm run contract -- --base origin/main` lists what a branch changed in them: the tags, attributes, properties and
events that were added, changed or removed. With `--fail-on-removed` it fails when something is gone that another
file, or another application, may still use.

On GitHub, this workflow writes both reports in a comment on each pull request, and updates the comment on each push:

`````yaml
# .github/workflows/review.yml
name: Review
on: pull_request
permissions:
  contents: read
  pull-requests: write
jobs:
  report:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0 # the base branch, to compare with
      - uses: actions/setup-node@v7
        with:
          node-version: 24
      - run: npm ci
      - name: Report
        env:
          BASE: origin/${{ github.base_ref }}
          GH_TOKEN: ${{ github.token }}
          PULL_REQUEST: ${{ github.event.pull_request.html_url }}
        run: |
          status=0
          {
            echo '### Elements'
            echo '````'
            npm run --silent contract -- --base "$BASE" --fail-on-removed || status=1
            echo '````'
            echo '### Verify'
            echo '````'
            npm run --silent verify || status=1
            echo '````'
          } > report.md
          cat report.md >> "$GITHUB_STEP_SUMMARY"
          gh pr comment "$PULL_REQUEST" --edit-last --create-if-none --body-file report.md
          exit "$status"
`````

A pull request from a fork gets no comment, because its token can only read. There the last command fails, and
the report is in the summary of the run. Leave `--fail-on-removed` out if a removal should not fail the check.

## When you deploy

`/summary` is a page of the app and no file, so the host has to answer an address it does not know with
`index.html` and status 200. Hosts call this a single-page application fallback or a rewrite.

- **Cloudflare Pages** does it without a rule, as long as `dist/` has no top-level `404.html`.
- **Netlify** needs a rule, which this project does not ship. Add the file `public/_redirects` with the
  line `/*  /index.html  200`.

`npm run dev` and `npm run preview` answer these addresses by themselves, so they do not show a missing
rule.

Every address gets the same `index.html`, and script draws the page. A visitor without JavaScript sees
the links of the header and the message that asks for it, at every address.

## Where to next

- [Components](https://docs.statebloom.dev/components/): what `@statebloom/ui` has, with live demos.
- [Routing](https://docs.statebloom.dev/routing/), [forms](https://docs.statebloom.dev/forms/) and
  [data store](https://docs.statebloom.dev/data-store/).
- [Editor support](https://docs.statebloom.dev/editor-support/): the template check in your editor
  while you type. `.vscode/extensions/` and `.lsp4ij/` have its configuration.
- `AGENTS.md` and `.agents/skills/statebloom/`: the rules for a coding agent that works here.
- `npm create statebloom@latest my-app -- --minimal`: three small components with no styles, for
  learning `defineView`, signals and the store on their own.
