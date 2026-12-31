// Reads the options of an element out of its source text: the `props`, `properties` and `events` of a `defineView({…})`
// or a `declareElement({…})` call. `statebloom-contract` (contract.mjs) reads an application with it, and the
// repository's scripts/gen-element-manifests.mjs the elements of the published packages, so both describe one
// declaration the same way.
//
// It works on a syntax tree and needs no types: an entry has to be a literal, or a constant that holds one. What to do
// with any other is the caller's decision, through `fail`.

/** @typedef {{ default?: string, description?: string, fieldName?: string, name: string, type: { text: string } }} Attribute */
/** @typedef {{ default?: string, description?: string, kind: 'field', name: string, reflects?: boolean, type: { text: string } }} Member */
/** @typedef {{ description: string, name: string, type: { text: string } }} DeclaredEvent */
/** @typedef {{ name: string, node: any, value: any }} Entry */

/** The type of a platform event an element can declare as `'native'`. */
export const NATIVE_EVENTS = { change: 'Event', click: 'PointerEvent', input: 'InputEvent' };

export const squash = (text) => text.replaceAll(/\s+/g, ' ').trim();

const quoted = (value) => (typeof value === 'string' ? `'${value}'` : String(value));

/**
 * The reading functions over one TypeScript: the `typescript/ast` module of version 7, or the `typescript` module of an
 * earlier one.
 *
 * @param {any} ts
 */
export function sourceReader(ts) {
  /**
   * The first paragraph of the JSDoc immediately before `node`, as plain text (`{@link X}` becomes
   * `` `X` ``), and whether the comment carries `@internal`.
   */
  function docOf(sf, node) {
    const ranges = ts.getLeadingCommentRanges(sf.text, node.getFullStart()) ?? [];
    const docs = ranges.filter((range) => sf.text.startsWith('/**', range.pos));
    const last = docs.at(-1);
    if (last === undefined) return { summary: '', internal: false };
    const lines = sf.text
      .slice(last.pos + 3, last.end - 2)
      .split('\n')
      .map((line) => line.replace(/^\s*\*? ?/, '').trimEnd());
    const internal = lines.some((line) => /^@internal\b/.test(line));
    const paragraph = [];
    for (const line of lines) {
      if (line.startsWith('@')) break;
      if (line === '') {
        if (paragraph.length > 0) break;
        continue;
      }
      paragraph.push(line);
    }
    const summary = squash(paragraph.join(' ')).replaceAll(
      /\{@link\s+([^}|\s]+)(?:\s*\|?\s*[^}]*)?\}/g,
      (_m, target) => `\`${target}\``
    );
    return { summary, internal };
  }

  function stringLiteralValue(node) {
    return node !== undefined &&
      (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
      ? node.text
      : undefined;
  }

  function stringArray(node) {
    if (node === undefined) return undefined;
    const target =
      ts.isAsExpression(node) || ts.isSatisfiesExpression(node) ? node.expression : node;
    if (!ts.isArrayLiteralExpression(target)) return undefined;
    const values = target.elements.map((e) => stringLiteralValue(e));
    return values.every((v) => v !== undefined) ? values : undefined;
  }

  /** Skip `as const`, `satisfies T` and parentheses. */
  function unwrap(node) {
    return node !== undefined &&
      (ts.isAsExpression(node) ||
        ts.isSatisfiesExpression(node) ||
        ts.isParenthesizedExpression(node))
      ? unwrap(node.expression)
      : node;
  }

  /** The value of a literal string, number or boolean, or `undefined`. */
  function literalValue(node) {
    if (node === undefined) return undefined;
    if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
    if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
    if (ts.isNumericLiteral(node)) return Number(node.text);
    if (
      ts.isPrefixUnaryExpression(node) &&
      node.operator === ts.SyntaxKind.MinusToken &&
      ts.isNumericLiteral(node.operand)
    ) {
      return -Number(node.operand.text);
    }
    return stringLiteralValue(node);
  }

  /** The type a value is cast to, `X` in `'' as X`; not the `const` of `as const`. */
  function castOf(node) {
    if (node === undefined || !ts.isAsExpression(node)) return undefined;
    const type = squash(node.type.getText());
    return type === 'const' ? undefined : type;
  }

  /** The top-level constants of a file, as `[name, variable declaration]`. */
  const constantsOf = (sf) =>
    sf.statements
      .filter((statement) => ts.isVariableStatement(statement))
      .flatMap((statement) => [...statement.declarationList.declarations])
      .filter((declaration) => ts.isIdentifier(declaration.name))
      .map((declaration) => [declaration.name.text, declaration]);

  /**
   * The readers of the entries of one declaration.
   *
   * @param {Map<string, any>} constants the constants the declaration can name
   * @param {(what: string, node: any) => any} fail called for what cannot be read. It throws, or returns undefined to
   *   go on without it.
   */
  function declarationReader(constants, fail) {
    const nameOf = (node) => {
      if (ts.isIdentifier(node)) return node.text;
      if (!ts.isComputedPropertyName(node)) return stringLiteralValue(node);
      const { expression } = node;
      return stringLiteralValue(
        ts.isIdentifier(expression)
          ? unwrap(constants.get(expression.text)?.initializer)
          : expression
      );
    };
    /** The value of a constant in place of its name. */
    const resolved = (node) => {
      const target = unwrap(node);
      const constant =
        target !== undefined && ts.isIdentifier(target)
          ? constants.get(target.text)?.initializer
          : undefined;
      return constant === undefined ? node : constant;
    };
    /** @type {(node: any) => Entry[]} The entries of an object literal, with those of the constants it spreads. */
    const entriesOf = (node) => {
      const target = unwrap(node);
      if (target === undefined) return [];
      if (!ts.isObjectLiteralExpression(target)) return fail('an object', target) ?? [];
      return target.properties.flatMap((entry) => {
        if (ts.isSpreadAssignment(entry)) {
          const spread = constants.get(entry.expression.getText())?.initializer;
          return spread === undefined ? (fail('a spread', entry) ?? []) : entriesOf(spread);
        }
        const name = nameOf(entry.name);
        if (name === undefined) return fail('the name of an entry', entry) ?? [];
        if (ts.isShorthandPropertyAssignment(entry)) {
          return [{ name, node: entry, value: constants.get(name)?.initializer ?? entry.name }];
        }
        // A method, such as the `parse(text) {…}` of an option, is its own value.
        return [{ name, node: entry, value: entry.initializer ?? entry }];
      });
    };
    /** The values of a list of literals, or of a constant that holds one. */
    const list = (node, what) => {
      const target = unwrap(resolved(node));
      const values =
        target !== undefined && ts.isArrayLiteralExpression(target)
          ? target.elements.map((element) => literalValue(element))
          : [undefined];
      return values.includes(undefined) ? fail(what, node) : values;
    };

    /**
     * One entry of `props`: its attributes, and its property with that of its default.
     *
     * @param {Entry} entry
     * @returns {{ attributes: Attribute[], choices: any[] | undefined, members: Member[] }}
     */
    const readOption = ({ name, node, value }) => {
      const attributes = [];
      const members = [];
      const description = docOf(node.getSourceFile(), node).summary;
      const target = unwrap(resolved(value));
      let fields = new Map();
      let initial = literalValue(target);
      let cast = castOf(value);
      let choices;
      if (ts.isObjectLiteralExpression(target)) {
        const entries = entriesOf(target);
        fields = new Map(entries.map((entry) => [entry.name, unwrap(entry.value)]));
        cast = castOf(entries.find((entry) => entry.name === 'default')?.value);
        if (fields.has('default')) {
          initial = literalValue(fields.get('default')) ?? fail(`the default of "${name}"`, target);
        }
        const type = fields.get('type');
        if (type !== undefined && !ts.isStringLiteral(type)) {
          choices = list(type, `the choices of "${name}"`);
        }
      } else if (ts.isCallExpression(target) && target.expression.getText() === 'enumProp') {
        choices = list(target.arguments[0], `the choices of "${name}"`);
        initial = literalValue(target.arguments[1]) ?? fail(`the default of "${name}"`, target);
      } else if (initial === undefined) {
        fail(`the option "${name}"`, target);
      }
      const declared = stringLiteralValue(fields.get('type'));
      const attributeType =
        choices?.map(quoted).join(' | ') ??
        (declared === 'length'
          ? 'number | string'
          : initial === undefined
            ? (declared ?? fail(`the type of "${name}"`, target))
            : (cast ?? typeof initial));
      const pair = fields.has('pairAttributes')
        ? (list(fields.get('pairAttributes'), `the attributes of "${name}"`) ?? [])
        : [];
      const type = [
        attributeType,
        ...(fields.has('rich') ? ['ElementContent'] : []),
        ...(pair.length > 0 ? [`readonly [${attributeType}, ${attributeType}]`] : []),
        ...(fields.has('nullable') ? ['null'] : initial === undefined ? ['undefined'] : []),
      ].join(' | ');
      const shared = {
        ...(description !== '' && { description }),
        ...(initial !== undefined && { default: quoted(initial) }),
      };
      const reflects = fields.get('reflect')?.kind === ts.SyntaxKind.TrueKeyword;
      const defaultProperty = stringLiteralValue(fields.get('defaultProperty'));
      const names = [
        stringLiteralValue(fields.get('attribute')) ??
          name.replaceAll(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`),
        ...pair,
      ];
      for (const attribute of names) {
        attributes.push({
          name: attribute,
          type: { text: attributeType },
          ...shared,
          fieldName: defaultProperty ?? name,
        });
      }
      members.push({
        kind: 'field',
        name,
        type: { text: type },
        ...shared,
        ...(reflects && { reflects }),
      });
      if (defaultProperty !== undefined) {
        members.push({
          kind: 'field',
          name: defaultProperty,
          type: { text: type },
          description: `The \`${name}\` until it is changed, and after a form reset.`,
          ...('default' in shared && { default: shared.default }),
        });
      }
      return { attributes, choices, members };
    };

    /**
     * One entry of `properties`.
     *
     * @param {Entry} entry
     * @returns {Member}
     */
    const readProperty = ({ name, node, value }) => {
      const initial = literalValue(unwrap(value));
      const type =
        castOf(value) ??
        (initial === undefined ? fail(`the type of "${name}"`, value) : typeof initial);
      const description = docOf(node.getSourceFile(), node).summary;
      return {
        kind: 'field',
        name,
        type: { text: type },
        ...(description !== '' && { description }),
      };
    };

    /**
     * One entry of `events`.
     *
     * @param {Entry} entry
     * @returns {DeclaredEvent}
     */
    const readEvent = ({ name, node, value }) => {
      const description = docOf(node.getSourceFile(), node).summary;
      const target = unwrap(resolved(value));
      if (stringLiteralValue(target) === 'native') {
        const type = NATIVE_EVENTS[name] ?? fail(`the type of the native event "${name}"`, node);
        return { name, type: { text: type }, description: description || 'The native event.' };
      }
      if (!ts.isCallExpression(target) || target.expression.getText() !== 'eventType') {
        return fail(`the event "${name}"`, node);
      }
      const detail = target.typeArguments?.[0];
      const init = new Map(
        entriesOf(target.arguments[0]).map((entry) => [entry.name, entry.value])
      );
      const flag = (key, fallback) => `${key}: ${literalValue(init.get(key)) ?? fallback}`;
      return {
        name,
        type: { text: detail ? `CustomEvent<${squash(detail.getText())}>` : 'CustomEvent' },
        description: [
          flag('bubbles', true),
          flag('cancelable', false),
          flag('composed', true),
        ].join(', '),
      };
    };

    return { entriesOf, readEvent, readOption, readProperty };
  }

  return {
    constantsOf,
    declarationReader,
    docOf,
    literalValue,
    stringArray,
    stringLiteralValue,
    unwrap,
  };
}
