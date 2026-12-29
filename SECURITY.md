# Security policy

## Reporting a vulnerability

Report a suspected vulnerability privately through GitHub:
[Report a vulnerability](https://github.com/statebloom/statebloom/security/advisories/new)
(the Security tab of `statebloom/statebloom`, then "Report a vulnerability"). The report is visible
only to you and the maintainers until an advisory is published.

Please do not open a public issue or pull request for a vulnerability, and do not post it
elsewhere before it is fixed.

A useful report says:

- which package and version, or which page of the docs site, is affected;
- what an attacker can do, and what they need to do it (for example, control of a value bound into
  a template, or of a page that embeds a StateBloom element);
- the steps, or a minimal example, that reproduce it;
- anything you know about a fix.

## Supported versions

StateBloom is pre-release. Version `0.1.0` is not published yet, and the only versions on npm are
empty `0.0.1` placeholders that reserve the package names. Once the first release is out, the latest
minor version receives security fixes.

## Scope

In scope:

- the published packages: the twelve `@statebloom/*` packages, `create-statebloom` and
  `statebloom-lint-preset`, and the code `create-statebloom` scaffolds;
- the docs site at <https://docs.statebloom.dev> and its source in `site/`;
- the release process: the workflows in `.github/workflows/` and the packages' provenance.

Some behaviour is a stated trust boundary, not a vulnerability. The
[Security model](https://docs.statebloom.dev/security/) page (source:
`site/src/pages/security.astro`) says what `html` and `render` escape, what `render` refuses, and
what they leave to the app: the static parts of a template, values marked with `trustedHtml()` or
`trustedUrl()`, and strings rendered as markup through an escape hatch. Read it before you report. A
way around a boundary that page states is in scope.

Vulnerabilities in a dependency are reported to that dependency. A StateBloom package that ships a
vulnerable version of it, or a way StateBloom makes it exploitable, is in scope.

## Dependency advisories

CI runs `pnpm audit` on the workspace and `npm audit` on `site/` and fails on a known advisory at
`high` severity or above. [CONTRIBUTING.md](CONTRIBUTING.md#dependency-advisories) says how an
exception is recorded.
