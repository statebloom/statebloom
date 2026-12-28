# StateBloom app

A small [StateBloom](https://github.com/statebloom/statebloom) application to build on: a table of
tasks you can filter and sort, a dialog that edits one, a save that takes time and can fail, a second
page, and a theme the user chooses. It uses ready-made components, a router and a local store, and it
has no sign-in and no real server.

The worker store of `@statebloom/local-first` is experimental:
[what may change](https://github.com/statebloom/statebloom/blob/main/packages/local-first/README.md#the-worker-store-is-experimental).
This app uses `createLocalStore`, which is not.

## Run it

```bash
npm install
npm run dev
```

This README writes `npm`. With pnpm, Yarn or Bun use that tool's own commands. The project needs
Node.js `^22.18 || ^24 || >=26`. Use Yarn with `nodeLinker: node-modules`.

| Command             | What it does                                                               |
| ------------------- | -------------------------------------------------------------------------- |
| `npm run dev`       | Serves the app and updates a component in place when you edit it           |
| `npm run build`     | Writes the production files to `dist/`                                     |
| `npm run preview`   | Serves `dist/`                                                             |
| `npm test`          | Runs the tests                                                             |
| `npm run lint`      | Runs oxlint, the check of the `html` templates and the StateBloom rules    |
| `npm run typecheck` | Runs TypeScript                                                            |
| `npm run verify`    | Runs all of these checks, boots the page, and prints the fix for a problem |

`npm run verify` scans the page as it loads. The `*.a11y.test.ts` files scan what opens later: the
dialog, a failed save and an empty result. They run without layout, so check contrast, narrow screens
and focus in a browser. `npm run verify -- --browser` checks the contrast of the first page, after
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
npx --no statebloom-theme brand.json --accent color.brand.primary --out src/theme.css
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

## When you deploy

`/summary` is a page of the app and no file, so the host has to answer an address it does not know with
`index.html`. Hosts call this a single-page application fallback or a rewrite.

## Where to next

- [Components](https://docs.statebloom.dev/components/): what `@statebloom/ui` has, with live demos.
- [Routing](https://docs.statebloom.dev/routing/), [forms](https://docs.statebloom.dev/forms/) and
  [local-first data](https://docs.statebloom.dev/local-first-data/).
- [Editor support](https://docs.statebloom.dev/editor-support/): the template check in your editor, and
  how to declare your own elements for it.
- `AGENTS.md` and `.agents/skills/statebloom/`: the rules for a coding agent that works here.
- `npm create statebloom@latest my-app -- --minimal`: three small components with no styles, for
  learning `defineView`, signals and the store on their own.
