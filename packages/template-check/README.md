# @statebloom/template-check

Checks what `tsc` does not look into: the markup of `` html`...` `` templates. It runs on the command line,
and in the editor while you type.

```bash
npm install -D @statebloom/template-check @ast-grep/cli typescript
npx --no statebloom-template-check         # reads ./tsconfig.json
npx --no -- statebloom-template-check -p app  # reads app/tsconfig.json
```

A project made with `npm create statebloom` has it, as a step of `npm run lint` and of
`statebloom-verify`.

## What it reports

| Rule                | Reports                                                                                       |
| ------------------- | --------------------------------------------------------------------------------------------- |
| `unknown-tag`       | a tag that no element has                                                                     |
| `unknown-attribute` | an attribute the element does not have                                                        |
| `unknown-property`  | the same for a property, `.name=${…}`                                                         |
| `unknown-event`     | the same for an event, `@name=${…}`                                                           |
| `wrong-type`        | a value or an attribute text of the wrong type, or a listener for another event type          |
| `missing-import`    | a tag whose module the file does not import, itself or through another module                 |
| `bare-signal-read`  | `${count}` in a text or an attribute, where `count` is a signal: write `${count()}` (SB201)   |
| `unchecked`         | a template or element whose type depends on itself. The message says which return type to add |

An import that TypeScript erases does not count: `import type`, `export type … from` and, without
`verbatimModuleSyntax`, an import or re-export whose names all carry `type`.

A finding has the form `file(line,column): error <rule>: <message>`. The exit status is 0 without a finding,
1 with one, and 2 when the check could not run. A comment with `statebloom-template-check-ignore` on the
line above a finding, or above its template, keeps the line.

**What it does not check.** The attribute text of a native element (`<button type="buton">`), the types of
the attributes of SVG and MathML, a value that only exists at run time, `.tsx` files, and a template whose
tag function is not called `html`, `svg` or `mathml`. A path alias from `imports` in `package.json` turns the
check for a missing import off for the files that reach it.

## Where the names come from

- **An element made with `defineView`** needs no declaration. The check finds the calls that have a `tag`
  and stand at the top level of a module: `const Card = defineView({ tag: 'my-card', … })`, the call as a
  statement of its own, or as the default export. The tag can be a constant. Its `props`, `properties` and
  `events` are the attributes, properties and events.
- **Any other element** is found on `HTMLElementTagNameMap`: a class written by hand, an element of another
  library, a `defineView` call inside a function. The elements of `@statebloom/view` and `@statebloom/ui`
  are there under their default tags. An entry you write for a `defineView` element is used as it is.
- **An attribute** of an element without a declaration of its own is each property it adds, in kebab case.
  For an attribute without a property, add the member `templateSurface` with `AttributesWithoutProperty`,
  both from `@statebloom/view/element`.
- **An event** of another library goes on `HTMLElementEventMap`.

## JSON output

`--json` prints one JSON document and nothing else on stdout. The exit status stays the same. When the check
could not run, stdout is empty and stderr has the reason.

```json
{
  "version": 1,
  "ok": false,
  "files": 5,
  "templates": 9,
  "findings": [
    {
      "code": "SB201",
      "column": 77,
      "file": "src/hello-counter.ts",
      "fix": "Write ${count()} instead of ${count}: call the signal to read its value.",
      "line": 20,
      "message": "[SB201] Bare signal `count` in a template renders …",
      "rule": "bare-signal-read"
    }
  ]
}
```

`file` is relative to the working directory, `line` and `column` start at 1, and `code` is there only for a
mistake that has a [diagnostic code](https://docs.statebloom.dev/diagnostics/). A finding of `statebloom-verify --json`
has the same fields. `version` changes when a field is removed or changes its meaning.

## In the editor

`npx --no -- statebloom-template-check --lsp` is a language server. It publishes the findings of the project, with
the text above, for the documents as they are in the editor, saved or not. The project that
`npm create statebloom` makes configures it for VS Code and for JetBrains IDEs;
[Editor support](https://docs.statebloom.dev/editor-support/) says how to use it there and elsewhere.

## Versions

It needs `@ast-grep/cli` 0.51.3 or later, `@statebloom/view` and `typescript` in the project. It is tested on
TypeScript 5.9, 6.0 and 7.1. It uses the compiler your project has, and nothing of the compiler but its
command line.

How it works, how long it takes and what was rejected: [DESIGN.md](https://github.com/statebloom/statebloom/blob/main/packages/template-check/DESIGN.md).
