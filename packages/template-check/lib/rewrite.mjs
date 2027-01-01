// Rewrites the html`` templates of one file so that `tsc` checks them. For
//
//   html`<sb-button size="sm" .label=${text}></sb-button>`
//
// the result is, on the same lines,
//
//   (()=>{$.tag({name:"sb-button"});
//     $.attributeName<"sb-button">({name:"size"});$.written<"sb-button","size">("sm");
//     $.propertyName<"sb-button">({name:"label"});},
//   html`<sb-button size="sm" .label=${$.property<"sb-button","label">((text))}></sb-button>`)
//
// where `$` is `TemplateChecks` of `@statebloom/view/element`. The values stay where they are, so they
// keep their scope and what TypeScript narrowed, and a handler's parameter gets its type from the event.
// A value in the text, `<b>${count}</b>`, becomes `$.child($.read((count)))`, which refuses a signal.
// The names go into a function nobody calls. TypeScript reads its body last, when it knows the type of
// the component the template belongs to; that component can be in the tag map itself.
//
// The elements that `defineView` makes get their entry on `HTMLElementTagNameMap` after the last line.
//
// Pure: `parsed` is what ast-grep found in the file, so no JavaScript is parsed here.

const CHECKS = '__statebloomTemplate';
const KINDS = new Map([
  ['.', 'property'],
  ['?', 'flag'],
  ['@', 'event'],
  [undefined, 'attribute'],
]);
const RAW_TEXT = /^(?:script|style|textarea|title)$/;
// The browser ends a comment at `--!>` too, and an empty one at `<!-->` or `<!--->`.
const COMMENT_END = /--!?>/y;
const EMPTY_COMMENT = /<!---?>/y;
const TAG_NAME = /[a-zA-Z][^\s/>]*/y;
const ATTRIBUTE_NAME = /[^\s"'>=/]+/y;

/**
 * @typedef {{ start: number, end: number }} Range
 * @typedef {{ name: string, at: number, text: string | undefined, values: Range[] }} Attribute
 *   `text` is undefined when one `${…}` is the whole value
 * @typedef {{ name: string, at: number, foreign: boolean, attributes: Attribute[] }} Tag
 *   `foreign`: an element of SVG or MathML
 * @typedef {{ kind: string, name: string, tag: string, at: number, element: number, naming?: boolean, value?: Range }} Origin
 *   `naming`: the call is about the name, so an error means that it is unknown; `value`: what is inside
 *   the `${…}`
 * @typedef {{ key: string, start: number, value: string, variable: string | undefined }} View
 *   a `defineView` call at `start` for the tag map: `key` and `value` are the member name and the
 *   expression whose type is the class, as code; `variable`: the name to give the class first
 * @typedef {{ start: number, end: number, from: number, origin: Origin | undefined, copy: boolean }} Segment
 *   `copy`: the text is the source's own, at `from`; otherwise it was inserted there
 */

/**
 * The tags of the markup in `source` from `start` to `end`. `values` are its `${…}`, in order.
 *
 * @param {string} source
 * @param {Range} markup
 * @param {readonly Range[]} values
 * @param {boolean} foreign whether the markup is inside an `<svg>` or a `<math>` already
 * @returns {{ tags: Tag[], texts: Range[] }} `texts` are the values outside every tag and comment
 */
export function readTags(source, { start, end }, values, foreign) {
  /** @type {Tag[]} */
  const tags = [];
  /** @type {Range[]} */
  const texts = [];
  let at = start;
  let next = 0;
  const valueHere = () => {
    while (next < values.length && values[next].start < at) next++;
    return values[next]?.start === at ? values[next] : undefined;
  };
  const match = (pattern) => {
    pattern.lastIndex = at;
    const found = pattern.exec(source)?.[0];
    if (found !== undefined) at += found.length;
    return found;
  };
  /** Move past the next match of `pattern`, or to the end of the markup. The values go to `into`. */
  const skipPast = (pattern, into) => {
    while (at < end) {
      const value = valueHere();
      if (value !== undefined) {
        into?.push(value);
        at = value.end;
      } else if (match(pattern) !== undefined) return;
      else at++;
    }
  };
  const skipSpace = () => {
    while (at < end && /\s/.test(source[at])) at++;
  };

  /** @returns {Pick<Attribute, 'text' | 'values'>} */
  const readValue = () => {
    const quote = /["']/.test(source[at]) ? source[at++] : undefined;
    const from = at;
    const found = [];
    while (at < end) {
      const value = valueHere();
      if (value !== undefined) {
        found.push(value);
        at = value.end;
      } else if (quote === undefined ? /[\s>]/.test(source[at]) : source[at] === quote) break;
      else at++;
    }
    const single = found.length === 1 && found[0].start === from && found[0].end === at;
    const text = single ? undefined : source.slice(from, at);
    if (quote !== undefined) at++;
    return { text, values: found };
  };

  while (at < end) {
    const value = valueHere();
    if (value !== undefined) {
      texts.push(value);
      at = value.end;
      continue;
    }
    if (source[at] !== '<') {
      at++;
      continue;
    }
    if (source.startsWith('<!--', at)) {
      if (match(EMPTY_COMMENT) !== undefined) continue;
      at += 4;
      skipPast(COMMENT_END);
      continue;
    }
    at++;
    const closes = source[at] === '/';
    if (closes) at++;
    const nameAt = at;
    const name = match(TAG_NAME)?.toLowerCase();
    if (name === undefined) continue;
    if (name === 'svg' || name === 'math') foreign = !closes;
    if (name === 'foreignobject') foreign = closes;
    /** @type {Tag} */
    const tag = { name, at: nameAt, foreign: foreign || name === 'foreignobject', attributes: [] };
    while (at < end && source[at] !== '>') {
      const inTag = valueHere();
      if (inTag !== undefined) {
        at = inTag.end;
        continue;
      }
      const attributeAt = at;
      const attribute = match(ATTRIBUTE_NAME);
      if (attribute === undefined) {
        at++;
        continue;
      }
      skipSpace();
      /** @type {Pick<Attribute, 'text' | 'values'>} */
      let read = { text: '', values: [] };
      if (source[at] === '=') {
        at++;
        skipSpace();
        read = readValue();
      }
      tag.attributes.push({ name: attribute, at: attributeAt, ...read });
    }
    at++;
    if (closes) continue;
    tags.push(tag);
    if (RAW_TEXT.test(name)) skipPast(new RegExp(`</${name}(?=[\\s/>])`, 'iy'), texts);
  }
  return { tags, texts };
}

/**
 * @param {string} source
 * @param {{ templates: (Range & { foreign: boolean })[], strings: Range[], values: Range[], lives: Range[], views?: readonly View[] }} parsed
 *   `templates` are the tagged calls, `strings` every template literal, `values` every `${…}`, `lives`
 *   the name in a `live(…)` or `watch(…)` that is a whole value
 * @returns {{ text: string, segments: Segment[], tags: Tag[], bindings: (Range & { origin: Origin })[] }}
 */
export function rewriteTemplates(source, { templates, strings, values, lives, views = [] }) {
  /** @type {{ at: number, closes: boolean, depth: number, text: string, origin?: Origin }[]} */
  const edits = [];
  const bindings = [];
  /** @type {Tag[]} */
  const tags = [];
  // The literal each value is directly in: the innermost one around it.
  const valuesOf = new Map();
  for (const value of values) {
    let owner;
    for (const string of strings) {
      if (string.start > value.start || string.end < value.end) continue;
      if (owner === undefined || string.start > owner.start) owner = string;
    }
    if (owner !== undefined) valuesOf.set(owner, [...(valuesOf.get(owner) ?? []), value]);
  }

  for (const template of templates) {
    const literal = strings.find(
      ({ start, end }) => end === template.end && start > template.start
    );
    if (literal === undefined) continue;
    const own = (valuesOf.get(literal) ?? []).toSorted((a, b) => a.start - b.start);
    const markup = { start: literal.start + 1, end: literal.end - 1 };
    const { tags: found, texts } = readTags(source, markup, own, template.foreign);
    const depth =
      2 * strings.filter(({ start, end }) => start < literal.start && end > literal.end).length;
    for (const text of texts) {
      wrapText(text, { name: '', tag: '', at: text.start, element: 0 }, depth);
    }
    if (found.length === 0) continue;
    const open = (text, origin) =>
      edits.push({ at: template.start, closes: false, depth, text, origin });
    open('(()=>{');
    for (const tag of found) {
      const element = tags.push(tag);
      /** @returns {Origin} */
      const origin = (kind, name, at) => ({ kind, name, tag: tag.name, at, element });
      const named = JSON.stringify(tag.name);
      open(`${CHECKS}.tag({name:${named}});`, origin('tag', tag.name, tag.at));
      for (const { name, at, text, values: bound } of tag.attributes) {
        const [value] = bound;
        // lit reads `.`, `?` and `@` only before a value. In static markup they are part of the name.
        const sigil = bound.length === 0 ? undefined : /^[.?@]/.exec(name)?.[0];
        const kind = KINDS.get(sigil);
        const its = origin(kind, name, at);
        // The DOM types know no attribute of SVG or MathML.
        if (tag.foreign && !tag.name.includes('-') && (kind === 'attribute' || kind === 'flag')) {
          if (kind === 'attribute') for (const part of bound) wrapText(part, its, depth);
          continue;
        }
        const known = JSON.stringify(sigil === undefined ? name.toLowerCase() : name.slice(1));
        open(`${CHECKS}.${kind}Name<${named}>({name:${known}});`, { ...its, naming: true });
        if (text === undefined)
          wrap(
            value,
            `${CHECKS}.${kind}${kind === 'flag' ? '' : `<${named},${known}>`}((`,
            its,
            depth
          );
        else if (bound.length > 0)
          for (const part of bound) wrap(part, `${CHECKS}.text((`, its, depth);
        else if (!/[&\\]/.test(text))
          open(`${CHECKS}.written<${named},${known}>(${JSON.stringify(text)});`, its);
      }
    }
    open('},');
    edits.push({ at: template.end, closes: true, depth, text: ')' });
  }

  for (const { start, variable } of views) {
    if (variable !== undefined) {
      edits.push({ at: start, closes: false, depth: -1, text: `const ${variable} = ` });
    }
  }

  function enclose({ start, end }, before, after, about, depth) {
    const value = { start: start + 2, end: end - 1 };
    const origin = { ...about, value };
    edits.push({ at: value.start, closes: false, depth: depth + 1, text: before, origin });
    edits.push({ at: value.end, closes: true, depth: depth + 1, text: after, origin });
    return { ...value, origin };
  }

  /** A value whose place takes anything but a signal. What else `tsc` says inside it is about the code
   * of the project, so it is no binding. */
  function wrapText(value, about, depth) {
    const origin = { ...about, kind: 'child' };
    enclose(value, `${CHECKS}.child(${CHECKS}.read((`, ')))', origin, depth);
  }

  function wrap(value, before, about, depth) {
    const inner = enclose(value, before, '))', about, depth);
    const { origin } = inner;
    bindings.push(inner);
    const live = lives.find(
      ({ start, end }) =>
        start >= inner.start && end <= inner.end && source.slice(inner.start, start).trim() === ''
    );
    if (live !== undefined) {
      edits.push({ at: live.start, closes: false, depth: depth + 2, text: `${CHECKS}.`, origin });
    }
  }

  // At one place the inner end comes first, then the outer start.
  edits.sort(
    (a, b) =>
      a.at - b.at ||
      Number(b.closes) - Number(a.closes) ||
      (a.closes ? b.depth - a.depth : a.depth - b.depth)
  );
  /** @type {Segment[]} */
  const segments = [];
  let text = '';
  let copied = 0;
  const append = (piece, from, origin, copy) => {
    if (piece === '') return;
    segments.push({ start: text.length, end: text.length + piece.length, from, origin, copy });
    text += piece;
  };
  for (const edit of edits) {
    append(source.slice(copied, edit.at), copied, undefined, true);
    copied = edit.at;
    append(edit.text, edit.at, edit.origin, false);
  }
  append(source.slice(copied), copied, undefined, true);
  if (views.length > 0) {
    // An interface of its own for each: `tsc` compares the members of the map, also while it still works
    // out the type of the class, and it can do that with an interface without looking into it.
    const named = views.map((view) => ({ ...view, element: `__StatebloomElement${view.start}` }));
    const entry = [
      ...named.map(
        ({ element, value }) =>
          `interface ${element} extends __StatebloomElement<typeof ${value}> {}`
      ),
      'declare global { interface HTMLElementTagNameMap {',
      ...named.map(({ element, key }) => `${key}: ${element};`),
      '} }',
    ];
    append(`\n${entry.join('\n')}\n`, source.length, undefined, false);
  }
  return { text, segments, tags, bindings };
}
