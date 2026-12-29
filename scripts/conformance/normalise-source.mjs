// The form of a source file a conformance record's hash is taken over, so that a change of layout does
// not make evidence stale and a change of code always does.
//
// Dropped: comments, whitespace between tokens, and a comma before a closing bracket (oxfmt adds one
// when it breaks a list over lines). Kept as written: strings, template literals and regular
// expressions, whose whitespace can reach the page, and every other character. A formatter change
// that swaps quotes or adds parentheses therefore counts as a change: the safe error is to ask for
// evidence again, never to keep evidence for code that is different.
//
// It scans the text itself and needs no parser: the root workspace's TypeScript has no parser API, and
// the checker must run without an install.

/** Characters after which a `/` starts a regular expression and not a division. */
const BEFORE_REGEX = new Set('(,=:[!&|?{};+-*%~^<>');
const KEYWORD_BEFORE_REGEX =
  /(?:^|[^\w$.])(?:return|typeof|case|in|of|delete|void|throw|new|else|do|await|yield)$/;
const WORD = /[\w$\u0080-\uffff]/;

/** The index after the string that starts at `start`. */
function endOfString(text, start) {
  const quote = text[start];
  let i = start + 1;
  while (i < text.length && text[i] !== quote) i += text[i] === '\\' ? 2 : 1;
  return i + 1;
}

function endOfRegex(text, start) {
  let inClass = false;
  let i = start + 1;
  while (i < text.length && (inClass || text[i] !== '/')) {
    if (text[i] === '\\') i += 1;
    else if (text[i] === '[') inClass = true;
    else if (text[i] === ']') inClass = false;
    i += 1;
  }
  return i + 1;
}

/**
 * The normalised text of a TypeScript or JavaScript source. With `keepLines`, line breaks between
 * tokens stay, for a caller that matches statements.
 */
export function normaliseSource(text, { keepLines = false } = {}) {
  let out = '';
  let gap = '';
  const emit = (token) => {
    if (gap !== '') {
      const last = out.at(-1) ?? '';
      // A gap matters between two words (`return x`) and between signs that would join (`a + +b`).
      if (keepLines) out += gap;
      else if (
        (WORD.test(last) && WORD.test(token[0])) ||
        ('+-'.includes(last) && last === token[0])
      ) {
        out += ' ';
      }
      gap = '';
    }
    if (')]}'.includes(token) && out.trimEnd().endsWith(',')) out = out.trimEnd().slice(0, -1);
    out += token;
  };

  /** Scans code from `i` to the end, or past the `}` that closes a template's `${`. */
  const scan = (i, inTemplate) => {
    let depth = 0;
    while (i < text.length) {
      const ch = text[i];
      if (/\s/.test(ch)) {
        if (ch === '\n' || gap === '') gap = ch === '\n' ? '\n' : ' ';
        i += 1;
      } else if (text.startsWith('//', i)) {
        const end = text.indexOf('\n', i);
        i = end < 0 ? text.length : end;
      } else if (text.startsWith('/*', i)) {
        const end = text.indexOf('*/', i + 2);
        i = end < 0 ? text.length : end + 2;
        if (gap === '') gap = ' ';
      } else if (ch === "'" || ch === '"') {
        const end = endOfString(text, i);
        emit(text.slice(i, end));
        i = end;
      } else if (ch === '`') {
        i = template(i);
      } else if (
        ch === '/' &&
        (out === '' ||
          BEFORE_REGEX.has(out.trimEnd().at(-1) ?? '') ||
          KEYWORD_BEFORE_REGEX.test(out.trimEnd().slice(-12)))
      ) {
        const end = endOfRegex(text, i);
        emit(text.slice(i, end));
        i = end;
      } else {
        if (inTemplate && ch === '{') depth += 1;
        if (inTemplate && ch === '}') {
          if (depth === 0) {
            gap = '';
            emit('}');
            return i + 1;
          }
          depth -= 1;
        }
        emit(ch);
        i += 1;
      }
    }
    return i;
  };

  const template = (start) => {
    emit('`');
    let i = start + 1;
    while (i < text.length && text[i] !== '`') {
      if (text[i] === '\\') {
        out += text.slice(i, i + 2);
        i += 2;
      } else if (text.startsWith('${', i)) {
        out += '${';
        i = scan(i + 2, true);
      } else {
        out += text[i];
        i += 1;
      }
    }
    out += '`';
    return i + 1;
  };

  scan(0, false);
  return out;
}
