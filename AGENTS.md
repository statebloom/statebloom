# StateBloom: notes for coding agents

- Writing an application with StateBloom: read the skill at `packages/view/skills/statebloom/SKILL.md` first. A project made by `create-statebloom` has the same skill at `.agents/skills/statebloom/SKILL.md`.
- Before guessing an export or a diagnostic, ask `statebloom-help`, the `bin` of `@statebloom/view`. It prints an export's signature and import path, or a diagnostic code's rewrite, offline. Here, run `node packages/view/bin/statebloom-help.mjs <export|code>` after `pnpm build`; export lookups also need its index, written by `cd site && npm install && npm run gen:api`.
- Changing StateBloom itself: follow `CONTRIBUTING.md`, and keep to the decision records in `adrs/`:
  - Before you name a component, read the naming rule under "Adding an element" in `CONTRIBUTING.md` (ADR-0041 §7).
  - Before you name anything else (an export, an event, a hook, a file, a script), read `adrs/0048-naming.md`. `pnpm check:naming` holds the part a script can read.
  - Before you change the public API, the store, rendering, element ownership, styling hooks or design tokens, read the record that covers it. `adrs/README.md` lists them. A new public name has to pass the test in `adrs/0044-what-enters-the-public-api.md` before you write code.
  - A change that departs from a record changes the record in the same pull request, with the reason. If the owner has not decided the departure, ask first.
  - Before an issue closes, move any lasting decision in it to a record. An issue is where a decision is made; `adrs/` is where it is kept.
- Documentation: https://docs.statebloom.dev/
