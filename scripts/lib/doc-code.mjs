// scripts/lib/doc-code.mjs: the code blocks a document shows.
//
// Reads the fences of a Markdown file, of a `/** … */` comment in a source file, and the `<CodeBlock>`s
// of a docs page. Pure.

const FENCE = /^([ \t]*(?:\* ?)?)```(\w+)[^\n]*\n([\s\S]*?)^\1```/gm;
const CODE_BLOCK = /<CodeBlock\b[^>]*?\blang="(\w+)"[^>]*?\bcode=\{`((?:\\[\s\S]|[^`\\])*)`\}/g;

const lineAt = (text, index) => text.slice(0, index).split('\n').length;

/**
 * @param {string} text
 * @returns {{ lang: string, code: string, line: number }[]} `line` is where `code` starts, from 1
 */
export function codeBlocks(text) {
  const blocks = [];
  for (const { 0: all, 1: prefix, 2: lang, 3: body, index } of text.matchAll(FENCE)) {
    const bare = prefix.trimEnd();
    const code = body
      .split('\n')
      .map((line) =>
        line.startsWith(prefix) ? line.slice(prefix.length) : line === bare ? '' : line
      )
      .join('\n');
    blocks.push({ code, lang, line: lineAt(text, index + all.indexOf('\n') + 1) });
  }
  for (const { 0: all, 1: lang, 2: body, index } of text.matchAll(CODE_BLOCK)) {
    const code = body.replaceAll(/\\([`$\\])/g, '$1');
    blocks.push({ code, lang, line: lineAt(text, index + all.length - body.length - 2) });
  }
  return blocks;
}

/** The blocks of `text` that name their file in the first line (`// src/color-field.ts`), by path. */
export function namedFiles(text) {
  const files = {};
  for (const { code } of codeBlocks(text)) {
    const path = /^\/\/ (src\/[\w./-]+\.ts)\n/.exec(code)?.[1];
    if (path !== undefined) files[path] = code;
  }
  return files;
}
