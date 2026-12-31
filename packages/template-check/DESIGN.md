# Design of `@statebloom/template-check`

## How a template is checked

`lib/rewrite.mjs` turns each binding into a typed call, on the same line: `` html`<sb-button .label=${text}>` ``
gets `$.property<'sb-button', 'label'>(text)` around the value. `lib/check.mjs` writes the result into a
temporary copy of the project, runs the project's own `tsc` there, and maps each error back to its place. The
types are `TemplateChecks` in `@statebloom/view/element` (`packages/view/src/template-checks.ts`). They read
`HTMLElementTagNameMap` and the declaration of each element, so there is no list of elements to keep.

The parser is ast-grep, which does not depend on the TypeScript version (owner, 2026-12-27, #694), and `tsc`
is used through its command line only. So one version of the check works with TypeScript 5, 6 and 7.

The package ships its `.mjs` files as they are, and its `build` only checks their types.

## How it finds `defineView` elements

ast-grep finds the calls of `defineView` whose options have a `tag`. The copy of the module gets an entry on
`HTMLElementTagNameMap` after its last line, so no other line moves:

```ts
interface __StatebloomElement42 extends __StatebloomElement<typeof Card> {}
declare global {
  interface HTMLElementTagNameMap {
    'my-card': __StatebloomElement42;
  }
}
```

- **The type is that of the class, by its name.** So the call has to be in a place whose type can be named: a
  variable of the module, the default export (`typeof import('./card.js').default`), or a statement, which
  gets a variable in the copy. A call inside a function has no such name. That element needs an entry written
  by hand.
- **An interface, and not the type itself.** `tsc` compares the members of the tag map while it works out the
  type of a class, for example for a `defineView` with `formAssociated`. With `ElementOf<typeof Card>` as the
  member, the type of `Card` then depends on itself. `tsc` can compare an interface without looking into it.
- **The tag** is the text in the call, or a constant of the module or of one it imports from. For any other
  name, such as `TAGS.card`, the entry has a computed key and TypeScript reads the constant. The check for a
  missing import then leaves the tag out, since it does not know its text.
- **An entry the project wrote wins.** The check adds none for a tag that has one.
- **An element that uses itself** in a bound value of its own template has a type that depends on itself, and is
  reported as `unchecked` until its template has the return type `TemplateResult`.

Rejected:

- _A type of the tag on what `defineView` returns._ It would put every tag into the types of the library, and
  TypeScript still has no way to collect the calls of a project.
- _A generated declaration file in the project._ A file to commit or ignore, which is stale until something
  runs, for what the copy can hold.

## A signal that is not called

A value between the tags takes almost any type, so it is wrapped in `$.child($.read(value))`. The type of `read`
says whether the value can be a signal. The value itself is not compared, so one whose type is a type parameter
of the function around it passes. In an attribute a signal has the wrong type already, and the finding is told
apart by the type `tsc` names. Both carry SB201 (#694). A property, event or boolean binding does not turn its
value into text, so a signal there is judged by its type alone.

## Time

Measured on 2026-12-29 on an Apple M2 with TypeScript 7.1.2, the median of five runs of the whole check:

| Project                               | Templates | TypeScript 7.1 | TypeScript 6.0 | TypeScript 5.9 |
| ------------------------------------- | --------- | -------------- | -------------- | -------------- |
| scaffold, `--minimal`                 | 4         | 0.26 s         | 0.87 s         | 0.97 s         |
| scaffold, the application             | 8         | 0.31 s         | 1.05 s         | 1.14 s         |
| the gallery, with the package sources | 114       | 0.73 s         | not measured   | not measured   |

The machine was in use.

## In the editor

What TypeScript 7 offers an editor integration, checked on 2026-12-29 with 7.1.2:

- **No language service plugins.** The `plugins` of a `tsconfig.json` "only apply to TypeScript 6.0 and below"
  ([TSConfig reference](https://www.typescriptlang.org/tsconfig/plugins.html)).
- **Content mappers**, new in 7.1, turn a file of another kind into TypeScript for `tsc` and for the editor
  ([handbook](https://www.typescriptlang.org/docs/handbook/content-mappers/introduction.html)). They cannot
  take a `.ts` file: 7.1.2 answers "TS18066: Content mapper file extension '.ts' cannot be registered because
  it ends in a built-in extension". The owner rejected a file extension of our own (#694).
- **An API for tools**, `typescript/sync` and `typescript/async`, new in 7.1
  ([announcement](https://devblogs.microsoft.com/typescript/announcing-typescript-7-1/)). A program can ask a
  running compiler for diagnostics. It puts nothing into an editor by itself, and only 7.1 has it.
- **A middleware for the responses of the language server**, `registerLspMiddleware` of the TypeScript extension
  for VS Code ([handbook](https://www.typescriptlang.org/docs/handbook/content-mappers/implementation.html)).
  It is for VS Code alone, and only while that extension serves the project.

So the findings come from a language server of our own, `--lsp` (`lib/server.mjs`). It speaks the Language Server
Protocol and does one thing, publish diagnostics. It runs the same check as the command, with the text of the open
documents in place of the files, 200 ms after the last change. That gives the same findings in the same words, and
the check above is fast enough for it. In VS Code 1.151 a finding appeared 0.6 s after the edit that caused it. A
check runs in a worker thread, one at a time. While the project has a syntax error `tsc` checks no types, so the
last findings stay.

**VS Code** starts no language server without an extension. The scaffold brings one of about 130 lines as a
[local workspace extension](https://code.visualstudio.com/updates/v1_89#_local-workspace-extensions), which the
user installs once from the recommendations of the project. It has no dependency: `vscode-languageclient` would
be one more package in every project, for one kind of message. **JetBrains IDEs** read the configuration in
`.lsp4ij/` through the plugin
[LSP4IJ](https://github.com/redhat-developer/lsp4ij/blob/main/docs/UserDefinedLanguageServer.md#language-servers-of-the-project).

Rejected:

- _A task that watches the files._ It reports after a save, and the owner asked for errors while typing (#696).
- _An extension on the marketplace._ It would need a publisher account and a release of its own. The server is
  the part with the work in it, so one can follow without a change here.

## Why it is not `lit-analyzer`

The scaffold used `lit-analyzer` and `ts-lit-plugin` before. Measured on 2026-12-27 with `lit-analyzer` 2.0.3:

- It cannot read a type that is derived from another one. It reported every declared attribute and property of the
  library's elements, and of a component typed with `ElementOf<typeof View>`, as unknown.
- It loads the classic compiler API, which the `typescript` 7 package does not have. It held the scaffold on
  TypeScript 6.
- Its last release is from January 2024.

These were considered in its place:

- _Generated interfaces that `lit-analyzer` can read._ They would cover the library. A component of the application
  would still need a copy written by hand. The other two points stay.
- _A check over the manifests, or more ast-grep rules._ Both see names and no types, and neither sees a component of
  the application.
- _`ts7-lit-analyzer`, a rewrite on the TypeScript 7 API._ On 2026-12-27 it was not published on npm and had one
  contributor.
