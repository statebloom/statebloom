// ts-extract.mjs
//
// A TypeScript-Compiler-API-based export extractor for gen-api-reference.mjs. A text scanner over a
// barrel can read an export's name, its value-vs-type `kind`, and a hand-matched one-line preceding
// `//` comment, but it cannot resolve a generic signature, an overload set, or a re-exported type's
// real shape, or follow an `export * from` wildcard through to the original declaration's own doc
// comment. Resolving any of that requires a type checker, so this module drives one directly:
// `api.createProgram` over each package's own `tsconfig.json` (parsed via `api.parseConfigFile`, so
// compiler options are read from the real config, never hand-duplicated here), then
// `checker.getExportsOfModule` + `checker.getAliasedSymbol` to flatten
// every re-export chain (named, aliased, or `export *`) down to the real declaration: the same
// resolution the compiler performs, not a second guess at it.
//
// The compiler is TypeScript 7's: `typescript/sync` runs it as one child process for this module's
// lifetime and ends it when this process exits. `site/` is a standalone npm project outside the pnpm
// workspace, so its `typescript` is locked in `site/package-lock.json`; keep it on the workspace's line.
//
// What this module does not do: it does not run `getSemanticDiagnostics` or treat type errors as
// fatal. A cross-package type that fails to fully resolve (e.g. a workspace dependency whose
// `dist/` is stale) degrades to a looser printed type rather than crashing generation: best effort,
// but never wrong about what is resolved.

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import * as ts from 'typescript/ast';
import { API, formatDiagnostics, SymbolFlags, TypeFormatFlags } from 'typescript/sync';

const api = new API();

/** Parse `packageDir/tsconfig.json` (following its real `extends` chain) and create a program over
 * every file it includes: the package's actual, configured compiler options, never a hand-duplicated
 * guess at them. */
export function loadPackageProgram(packageDir) {
  const configPath = path.join(packageDir, 'tsconfig.json');
  const parsed = api.parseConfigFile(configPath);
  if (parsed.errors.length > 0) {
    throw new Error(`ts-extract: failed to read ${configPath}: ${formatDiagnostics(parsed.errors, api)}`);
  }
  const program = api.createProgram(parsed.fileNames, parsed.options);
  const { checker } = program.getProject();
  return { checker, program };
}

/** The description text of one raw `/** ... *\/` comment: its `*` gutters stripped, cut at the first
 * line that starts a JSDoc tag (`@param`, `@example`, ...) outside a fenced code block. TypeScript's
 * own `getDocumentationComment` also treats an `@word` at the start of a line inside a fence (an
 * `@click=` in an HTML template example) as a tag and stops there, mid fence; this scanner does not.
 * Throws when the text it keeps leaves a fence open, so a truncated or malformed example fails
 * generation instead of swallowing the page below it. */
export function descriptionFromRawJsDoc(raw, where = 'a doc comment') {
  const lines = raw
    .replace(/^\s*\/\*\*/, '')
    .replace(/\*\/\s*$/, '')
    .split('\n')
    .map((l) => l.replace(/^\s*\* ?/, ''));
  const kept = [];
  let fence = null;
  for (const line of lines) {
    const marker = line.match(/^\s*(`{3,}|~{3,})/);
    if (fence) {
      if (marker && marker[1][0] === fence.char && marker[1].length >= fence.length && /^\s*[`~]+\s*$/.test(line)) {
        fence = null;
      }
    } else if (marker) {
      fence = { char: marker[1][0], length: marker[1].length };
    } else if (/^\s*@\w/.test(line)) {
      break;
    }
    kept.push(line);
  }
  if (fence) {
    throw new Error(`ts-extract: ${where} leaves a code fence (${fence.char.repeat(fence.length)}) open.`);
  }
  return kept.join('\n').trim();
}

/** The declaration nodes of a symbol. */
function declarationsOf(symbol) {
  return symbol.declarations.map((handle) => handle.resolve());
}

/** The doc text of a declaration symbol, read from the raw JSDoc comments on its declarations (see
 * `descriptionFromRawJsDoc`); falls back to the checker's `getDocumentationComment` when none of its
 * declarations carries a `/** *\/` comment node. */
function documentationFor(checker, symbol) {
  const parts = [];
  for (const decl of declarationsOf(symbol)) {
    const nodes = ts.getJSDocCommentsAndTags(decl).filter((n) => ts.isJSDoc(n));
    const node = nodes[nodes.length - 1];
    if (!node) continue;
    const sf = decl.getSourceFile();
    // The first comment node of a file starts at 0, before any `//` header above it.
    const start = ts.getLeadingCommentRanges(sf.text, node.pos)?.find((r) => r.end === node.end)?.pos ?? node.pos;
    const { line } = sf.getLineAndCharacterOfPosition(start);
    const where = `the doc comment of \`${symbol.name}\` (${repoRelativeForError(sf.fileName)}:${line + 1})`;
    const text = descriptionFromRawJsDoc(sf.text.slice(start, node.end), where);
    if (text) parts.push(text);
  }
  if (parts.length > 0) return parts.join('\n\n');
  return symbol.getDocumentationComment(checker).trim();
}

function repoRelativeForError(absPath) {
  return path.relative(process.cwd(), absPath).split(path.sep).join('/');
}

/** Resolve an export symbol through its full alias chain (named re-export, `as`-renamed re-export, or
 * a `export * from` wildcard already flattened by `getExportsOfModule`) to the symbol carrying the
 * real declaration. */
function resolveRealSymbol(checker, symbol) {
  let real = symbol;
  let guard = 0;
  while ((real.flags & SymbolFlags.Alias) !== 0 && guard < 20) {
    const next = checker.getAliasedSymbol(real);
    if (!next || next === real) break;
    real = next;
    guard += 1;
  }
  return real;
}

/** The contiguous `//` comment block (or a `/** *\/` block) directly above `lineIndex` in `lines`, no
 * blank-line gap allowed. Used only as the fallback doc source (the barrel's own one-line summary)
 * when the real declaration carries no JSDoc of its own. */
function precedingLineComment(lines, lineIndex) {
  let idx = lineIndex - 1;
  if (idx < 0) return '';
  const trimmed = lines[idx].trim();
  if (trimmed.endsWith('*/')) {
    const block = [];
    while (idx >= 0) {
      block.unshift(lines[idx]);
      if (lines[idx].trim().startsWith('/**') || lines[idx].trim().startsWith('/*')) break;
      idx -= 1;
    }
    return block
      .map((l) => l.trim().replace(/^\/\*\*?/, '').replace(/\*\/$/, '').replace(/^\*\s?/, ''))
      .map((l) => l.trim())
      .filter(Boolean)
      .join(' ')
      .trim();
  }
  if (trimmed.startsWith('//')) {
    const block = [];
    while (idx >= 0 && lines[idx].trim().startsWith('//')) {
      block.unshift(lines[idx].trim().replace(/^\/\/\s?/, ''));
      idx -= 1;
    }
    return block.join(' ').trim();
  }
  return '';
}

/** Build `name -> one-line comment` for every top-level `export` statement in a barrel-shaped file,
 * used as the doc-fallback source. Intentionally narrow (named/aliased/`export *` specifiers only,
 * matching what these barrels contain): anything it cannot place a comment for is absent from the
 * map, not guessed at. */
function barrelFallbackComments(sourceFile) {
  const text = sourceFile.text;
  const lines = text.split('\n');
  const map = new Map();
  for (const stmt of sourceFile.statements) {
    if (!ts.isExportDeclaration(stmt)) continue;
    const { line } = sourceFile.getLineAndCharacterOfPosition(stmt.getStart(sourceFile));
    const comment = precedingLineComment(lines, line);
    if (!comment) continue;
    if (!stmt.exportClause) continue; // `export * from` — no per-name specifier to hang a name on
    if (ts.isNamespaceExport(stmt.exportClause)) continue;
    for (const spec of stmt.exportClause.elements) {
      map.set(spec.name.text, comment);
    }
  }
  return map;
}

function repoRelative(repoRoot, absPath) {
  return path.relative(repoRoot, absPath).split(path.sep).join('/');
}

/** True when a declaration resolves into a third-party package's own `.d.ts` (e.g. `html`/`nothing`
 * re-exported straight from `lit-html`): `node_modules` is gitignored, so a GitHub blob link into it
 * would be broken. Returns the npm package name for an external declaration, else `null`. */
function externalPackageName(absPath) {
  const m = absPath.match(/node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?(@[^/]+\/[^/]+|[^/]+)\//);
  return m ? m[1] : null;
}

/** A workspace package's own `dist/*.d.ts` (compiled, gitignored output, never a real GitHub blob
 * target either) mapped back to its `src/*.ts` counterpart when one exists on disk, so the reported
 * source location and any text-scanned fallback comment point at real, committed source instead. */
function resolveDistToSrc(absPath) {
  const m = absPath.match(/^(.*)\/dist\/(.*)\.d\.ts$/);
  if (!m) return null;
  const candidate = `${m[1]}/src/${m[2]}.ts`;
  return existsSync(candidate) ? candidate : null;
}

/** Best-effort doc-comment fallback for a symbol whose declaration only exists via a dist→src
 * remap (so it is not part of the program, and thus has no checker-resolved JSDoc): a plain text
 * scan of the real `.ts` source for `export (interface|type|class|function|const) <name>` and the
 * `precedingLineComment` directly above it, the same mechanic `barrelFallbackComments` uses, against
 * a declaration file instead of a barrel. */
function srcFileFallbackComment(srcPath, name) {
  const text = readFileSync(srcPath, 'utf8');
  const lines = text.split('\n');
  const re = new RegExp(`^export\\s+(?:interface|type|class|function|const)\\s+${name}\\b`);
  for (let i = 0; i < lines.length; i += 1) {
    if (re.test(lines[i].trim())) return precedingLineComment(lines, i);
  }
  return '';
}

/** The leading top-of-file comment block (all contiguous `//`/`/** *\/` trivia before the first real
 * statement): this codebase's module-header prose (design-decision / why-not / lifecycle-ownership
 * rationale, WAI-ARIA keyboard-model write-ups) that no per-symbol JSDoc carries, since it documents
 * the file's reasoning, not one export. */
function moduleHeaderText(sourceFile) {
  const fullText = sourceFile.text;
  const firstStatement = sourceFile.statements[0];
  // `firstStatement.getFullStart()` is always 0 for the file's first statement (there is no
  // preceding node for its leading trivia to start after), so it cannot mark where the header ends.
  // `getStart(sourceFile)` (which skips past leading trivia to the real first token) does.
  const scanEnd = firstStatement ? firstStatement.getStart(sourceFile) : fullText.length;
  const ranges = ts.getLeadingCommentRanges(fullText, 0) ?? [];
  const parts = [];
  for (const range of ranges) {
    if (range.pos >= scanEnd) break;
    const raw = fullText.slice(range.pos, range.end);
    const cleaned =
      range.kind === ts.SyntaxKind.SingleLineCommentTrivia
        ? raw.replace(/^\/\/\s?/, '')
        : raw
            .split('\n')
            .map((l) => l.trim().replace(/^\/\*\*?/, '').replace(/\*\/$/, '').replace(/^\*\s?/, ''))
            .join('\n');
    parts.push(cleaned);
  }
  return parts.join('\n').trim();
}

const DESIGN_MARKER_RE =
  /DESIGN DECISION|WHY (THIS|IT|NOT|AC\d)|OWNERSHIP|LIFECYCLE|CLEANUP|CANCELLATION|ERROR BEHAVIOR/i;
const A11Y_MARKER_RE = /WAI-ARIA|APG|aria-|role="|Keyboard:|roving tabindex|focus trap/i;

const moduleHeaderCache = new Map();
const designNotesCache = new Map();

/** The `## <file>` headings of a package's DESIGN.md (one section per `src/` file, named by its path
 * relative to `src/`), or an empty set when the package has no DESIGN.md. */
function designNoteHeadings(packageDir) {
  if (designNotesCache.has(packageDir)) return designNotesCache.get(packageDir);
  const file = path.join(packageDir, 'DESIGN.md');
  const headings = new Set(
    existsSync(file)
      ? readFileSync(file, 'utf8')
          .split('\n')
          .filter((line) => line.startsWith('## '))
          .map((line) => line.slice(3).trim())
      : []
  );
  designNotesCache.set(packageDir, headings);
  return headings;
}

/** Cached per-source-file module header info: the raw header text, whether it carries the kind of
 * structured design/a11y prose the API reference surfaces rather than drops, and the file's section
 * in its package's DESIGN.md (`designNotes`: `{ path, heading }`, or null when it has none). */
function moduleHeaderFor(sourceFile, repoRoot) {
  const key = sourceFile.fileName;
  if (moduleHeaderCache.has(key)) return moduleHeaderCache.get(key);
  const text = moduleHeaderText(sourceFile);
  const repoRelativePath = repoRelative(repoRoot, sourceFile.fileName);
  const inPackageSrc = repoRelativePath.match(/^(packages\/[^/]+)\/src\/(.+)$/);
  const designNotes =
    inPackageSrc && designNoteHeadings(path.join(repoRoot, inPackageSrc[1])).has(inPackageSrc[2])
      ? { heading: inPackageSrc[2], path: `${inPackageSrc[1]}/DESIGN.md` }
      : null;
  const info = {
    designNotes,
    hasA11yMarker: A11Y_MARKER_RE.test(text),
    hasDesignMarker: DESIGN_MARKER_RE.test(text),
    repoRelativePath,
    text,
  };
  moduleHeaderCache.set(key, info);
  return info;
}

function isPublicMember(member) {
  if (member.modifiers?.some((m) => m.kind === ts.SyntaxKind.PrivateKeyword || m.kind === ts.SyntaxKind.ProtectedKeyword)) {
    return false;
  }
  const name = member.name;
  if (name && ts.isPrivateIdentifier(name)) return false;
  return true;
}

function typeParamsText(typeParameters, sourceFile) {
  if (!typeParameters || typeParameters.length === 0) return '';
  return `<${typeParameters.map((tp) => tp.getText(sourceFile)).join(', ')}>`;
}

function paramText(param, sourceFile, checker) {
  const rest = param.dotDotDotToken ? '...' : '';
  const name = param.name.getText(sourceFile);
  const optional = param.questionToken || param.initializer ? '?' : '';
  let typeStr;
  if (param.type) {
    typeStr = param.type.getText(sourceFile);
  } else {
    try {
      const sym = checker.getSymbolAtLocation(param.name);
      typeStr = sym ? checker.typeToString(checker.getTypeOfSymbolAtLocation(sym, param)) : 'unknown';
    } catch {
      typeStr = 'unknown';
    }
  }
  const defaultStr = param.initializer ? ` = ${param.initializer.getText(sourceFile)}` : '';
  return `${rest}${name}${optional}: ${typeStr}${defaultStr}`;
}

function returnTypeText(decl, sourceFile, checker) {
  if (decl.type) return decl.type.getText(sourceFile);
  try {
    const sig = checker.getSignatureFromDeclaration(decl);
    if (sig) return checker.typeToString(checker.getReturnTypeOfSignature(sig), decl, TypeFormatFlags.NoTruncation);
  } catch {
    // fall through
  }
  return 'unknown';
}

function functionSignatureLines(name, decls, sourceFile, checker) {
  // Overloaded functions have multiple `ts.FunctionDeclaration`s without a body (the public
  // signatures) plus one with a body (the implementation, never itself part of the public
  // contract). Render only the bodiless ones when any exist, matching what a `.d.ts` would expose.
  const overloads = decls.filter((d) => !d.body);
  const chosen = overloads.length > 0 ? overloads : decls.slice(0, 1);
  return chosen.map((decl) => {
    const params = decl.parameters.map((p) => paramText(p, decl.getSourceFile(), checker)).join(', ');
    return `function ${name}${typeParamsText(decl.typeParameters, decl.getSourceFile())}(${params}): ${returnTypeText(decl, decl.getSourceFile(), checker)}`;
  });
}

function classSignatureLines(name, decl, checker) {
  const sourceFile = decl.getSourceFile();
  const heritage = (decl.heritageClauses ?? [])
    .map((h) => h.getText(sourceFile).trim())
    .join(' ');
  const head = `class ${name}${typeParamsText(decl.typeParameters, sourceFile)}${heritage ? ` ${heritage}` : ''}`;
  const memberLines = [];
  for (const member of decl.members) {
    if (!isPublicMember(member)) continue;
    if (ts.isConstructorDeclaration(member)) {
      const params = member.parameters.map((p) => paramText(p, sourceFile, checker)).join(', ');
      memberLines.push(`  constructor(${params})`);
    } else if (ts.isMethodDeclaration(member) && member.name) {
      const params = member.parameters.map((p) => paramText(p, sourceFile, checker)).join(', ');
      const staticKw = member.modifiers?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword) ? 'static ' : '';
      memberLines.push(
        `  ${staticKw}${member.name.getText(sourceFile)}${typeParamsText(member.typeParameters, sourceFile)}(${params}): ${returnTypeText(member, sourceFile, checker)}`
      );
    } else if ((ts.isPropertyDeclaration(member) || ts.isGetAccessorDeclaration(member)) && member.name) {
      const staticKw = member.modifiers?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword) ? 'static ' : '';
      const readonlyKw = member.modifiers?.some((m) => m.kind === ts.SyntaxKind.ReadonlyKeyword) ? 'readonly ' : '';
      let typeStr = 'unknown';
      if (ts.isPropertyDeclaration(member) && member.type) {
        typeStr = member.type.getText(sourceFile);
      } else if (ts.isGetAccessorDeclaration(member)) {
        typeStr = returnTypeText(member, sourceFile, checker);
      } else {
        try {
          const sym = checker.getSymbolAtLocation(member.name);
          typeStr = sym ? checker.typeToString(checker.getTypeOfSymbolAtLocation(sym, member)) : 'unknown';
        } catch {
          typeStr = 'unknown';
        }
      }
      const accessorPrefix = ts.isGetAccessorDeclaration(member) ? 'get ' : '';
      memberLines.push(`  ${staticKw}${readonlyKw}${accessorPrefix}${member.name.getText(sourceFile)}: ${typeStr}`);
    }
  }
  return [head + ' {', ...memberLines, '}'];
}

function interfaceOrTypeLines(decl) {
  return api.printer.printNode(decl).split('\n');
}

const LITERAL_INITIALIZER_KINDS = new Set([
  ts.SyntaxKind.StringLiteral,
  ts.SyntaxKind.NumericLiteral,
  ts.SyntaxKind.TrueKeyword,
  ts.SyntaxKind.FalseKeyword,
  ts.SyntaxKind.NoSubstitutionTemplateLiteral,
]);

// The longest inferred type printed for a constant; a longer one (a map of class strings) is cut.
const MAX_CONST_TYPE_LENGTH = 320;

function constTypeText(checker, type) {
  const text = checker.typeToString(
    type,
    undefined,
    TypeFormatFlags.NoTruncation |
      TypeFormatFlags.AllowUniqueESSymbolType |
      TypeFormatFlags.UseAliasDefinedOutsideCurrentScope
  );
  return text.length < MAX_CONST_TYPE_LENGTH ? text : `${text.slice(0, MAX_CONST_TYPE_LENGTH - 3)}...`;
}

function constSignatureLines(name, decl, checker) {
  const sourceFile = decl.getSourceFile();
  let typeStr;
  if (decl.type) {
    typeStr = decl.type.getText(sourceFile);
  } else {
    try {
      const sym = checker.getSymbolAtLocation(decl.name);
      typeStr = sym ? constTypeText(checker, checker.getTypeOfSymbolAtLocation(sym, decl)) : 'unknown';
    } catch {
      typeStr = 'unknown';
    }
  }
  const literalSuffix =
    decl.initializer && LITERAL_INITIALIZER_KINDS.has(decl.initializer.kind)
      ? ` = ${decl.initializer.getText(sourceFile)}`
      : '';
  return [`const ${name}: ${typeStr}${literalSuffix}`];
}

function classifyDecl(decl) {
  if (ts.isInterfaceDeclaration(decl)) return 'interface';
  if (ts.isTypeAliasDeclaration(decl)) return 'type';
  if (ts.isClassDeclaration(decl)) return 'class';
  if (ts.isFunctionDeclaration(decl)) return 'function';
  if (ts.isVariableDeclaration(decl)) return 'const';
  return 'unresolved';
}

/** Add the export names of `sourceFile` to `names` in reading order: its function declarations, its
 * other exports in source order, then those of each `export * from` target. */
function collectExportNames(checker, sourceFile, names, seen = new Set()) {
  if (seen.has(sourceFile.fileName)) return;
  seen.add(sourceFile.fileName);
  const { statements } = sourceFile;
  const functionsFirst = [
    ...statements.filter((stmt) => ts.isFunctionDeclaration(stmt)),
    ...statements.filter((stmt) => !ts.isFunctionDeclaration(stmt)),
  ];
  for (const stmt of functionsFirst) {
    if (ts.isExportDeclaration(stmt)) {
      if (!stmt.exportClause) continue;
      if (ts.isNamespaceExport(stmt.exportClause)) names.add(stmt.exportClause.name.text);
      else for (const spec of stmt.exportClause.elements) names.add(spec.name.text);
    } else if (stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) {
      if (ts.isVariableStatement(stmt)) {
        for (const decl of stmt.declarationList.declarations) names.add(decl.name.text);
      } else if (stmt.name) names.add(stmt.name.text);
    }
  }
  for (const stmt of statements) {
    if (!ts.isExportDeclaration(stmt) || stmt.exportClause) continue;
    const target = checker.getSymbolAtLocation(stmt.moduleSpecifier)?.valueDeclaration?.resolve();
    if (target) collectExportNames(checker, target, names, seen);
  }
}

/** The checker's exports of a module, in the order `collectExportNames` reads them: the checker's own
 * order is unspecified. */
function exportsInReadingOrder(checker, sourceFile, moduleSymbol) {
  const names = new Set();
  collectExportNames(checker, sourceFile, names);
  const rank = new Map([...names].map((name, index) => [name, index]));
  const symbols = [...checker.getExportsOfModule(moduleSymbol)];
  const unranked = symbols.find((symbol) => !rank.has(symbol.name));
  if (unranked) {
    throw new Error(`ts-extract: cannot place the export \`${unranked.name}\` of ${sourceFile.fileName} in order`);
  }
  return symbols.sort((a, b) => rank.get(a.name) - rank.get(b.name));
}

/**
 * Extract every export of the module at `entryAbsPath` (already part of `program`) into a rich
 * descriptor: real kind, a rendered signature (generics/params/defaults/return type, or, for
 * interfaces/types, the full member list), the JSDoc doc comment from the real declaration the
 * checker resolves to (falling back to the barrel's own one-line comment, then to nothing; see
 * `docSource`), its real source file + line (for a GitHub blob link), and that file's module-header
 * info (for surfacing design/a11y prose).
 */
export function extractExports(program, checker, entryAbsPath, repoRoot) {
  const sourceFile = program.getSourceFile(entryAbsPath);
  if (!sourceFile) {
    throw new Error(`ts-extract: entry file not found in program: ${entryAbsPath}`);
  }
  const moduleSymbol = checker.getSymbolAtLocation(sourceFile);
  if (!moduleSymbol) return [];
  const fallbackComments = barrelFallbackComments(sourceFile);

  const exportSymbols = exportsInReadingOrder(checker, sourceFile, moduleSymbol);
  const results = [];
  for (const exportSymbol of exportSymbols) {
    const name = exportSymbol.name;
    const real = resolveRealSymbol(checker, exportSymbol);
    const decls = declarationsOf(real);
    const primaryDecl = decls[0];

    let declDoc = documentationFor(checker, real);
    let docSource = declDoc ? 'declaration' : 'none';
    if (!declDoc) {
      const fallback = fallbackComments.get(name);
      if (fallback) {
        declDoc = fallback;
        docSource = 'barrel';
      }
    }

    if (!primaryDecl) {
      results.push({
        docComment: declDoc,
        docSource,
        githubLink: null,
        kind: 'unresolved',
        moduleHeader: null,
        name,
        signatureLines: [`${name} (unresolved — no declaration found by the checker)`],
        sourceFile: null,
        sourceLine: null,
      });
      continue;
    }

    const declSourceFile = primaryDecl.getSourceFile();
    const kind = classifyDecl(primaryDecl);
    const relevantDecls = decls.filter((d) => classifyDecl(d) === kind);

    let signatureLines;
    if (kind === 'function') {
      signatureLines = functionSignatureLines(name, relevantDecls, declSourceFile, checker);
    } else if (kind === 'class') {
      signatureLines = classSignatureLines(name, primaryDecl, checker);
    } else if (kind === 'interface' || kind === 'type') {
      signatureLines = relevantDecls.flatMap((d) => interfaceOrTypeLines(d));
    } else if (kind === 'const') {
      signatureLines = constSignatureLines(name, primaryDecl, checker);
    } else {
      signatureLines = [`${name}: ${checker.typeToString(checker.getTypeOfSymbolAtLocation(real, primaryDecl))}`];
    }

    const externalPackage = externalPackageName(declSourceFile.fileName);
    const distSrcPath = externalPackage ? null : resolveDistToSrc(declSourceFile.fileName);

    if (!declDoc && distSrcPath) {
      const fallback = srcFileFallbackComment(distSrcPath, name);
      if (fallback) {
        declDoc = fallback;
        docSource = 'src-scan';
      }
    }

    const { line } = declSourceFile.getLineAndCharacterOfPosition(primaryDecl.getStart(declSourceFile));
    results.push({
      docComment: declDoc,
      docSource,
      isExternal: Boolean(externalPackage),
      externalPackage,
      kind,
      moduleHeader: distSrcPath || externalPackage ? null : moduleHeaderFor(declSourceFile, repoRoot),
      name,
      signatureLines,
      // A gitignored compiled `dist/*.d.ts` resolved back to real `src/*.ts` reports that file with no
      // line (the `.d.ts` line number does not correspond to the `.ts` source), rather than link to
      // a file that does not exist in the repo.
      sourceFile: externalPackage
        ? null
        : distSrcPath
          ? repoRelative(repoRoot, distSrcPath)
          : repoRelative(repoRoot, declSourceFile.fileName),
      sourceLine: externalPackage || distSrcPath ? null : line + 1,
    });
  }
  return results;
}

export { existsSync, readFileSync };
