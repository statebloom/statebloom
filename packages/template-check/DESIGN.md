# Design of `@statebloom/template-check`

## How a template is checked

`src/rewrite.mjs` turns each binding into a typed call, on the same line: `` html`<sb-button .label=${text}>` ``
gets `$.property<'sb-button', 'label'>(text)` around the value. `src/check.mjs` writes the result into a
temporary copy of the project, runs the project's own `tsc` there, and maps each error back to its place. The
types are `TemplateChecks` in `@statebloom/view/element` (`packages/view/src/template-checks.ts`). They read
`HTMLElementTagNameMap` and the declaration of each element, so there is no list of elements to keep.

The parser is ast-grep, which does not depend on the TypeScript version (owner, 2026-12-27, #694), and `tsc`
is used through its command line only. So one version of the check works with TypeScript 5, 6 and 7.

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
