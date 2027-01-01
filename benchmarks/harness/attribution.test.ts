// What the attribution makes of a CPU profile and of heap snapshots, on small ones made by hand.
import { describe, expect, it } from 'vitest';
import { parseCommand } from '../element-cost/attribute.mjs';
import { attributeHeap, attributeTime, mergeCalls, sideBySide } from './attribution.mjs';

const PAGE = 'http://page.test/0/a.js';

/** A profile from its stacks, each with the time it was seen, innermost function last. */
function profileOf(stacks: Array<[time: number, ...functions: string[]]>) {
  const nodes = [{ id: 1, callFrame: frame('(root)'), children: [] as number[] }];
  const samples: number[] = [];
  const timeDeltas = [0];
  for (const [time, ...functions] of stacks) {
    let parent = nodes[0]!;
    for (const name of functions) {
      const found = nodes.find(
        ({ id, callFrame }) => parent.children.includes(id) && callFrame.functionName === name
      );
      const node = found ?? { id: nodes.length + 1, callFrame: frame(name), children: [] };
      if (found === undefined) {
        nodes.push(node);
        parent.children.push(node.id);
      }
      parent = node;
    }
    samples.push(parent.id);
    timeDeltas.push(time);
  }
  return { nodes, samples, timeDeltas };
}

/** `page:` names a function of the page, `tool:` one of another script; the rest are the browser's. */
function frame(name: string) {
  const [, where, functionName] = /^(?:(page|tool):)?(.*)$/.exec(name)!;
  const url = where === 'page' ? PAGE : '';
  return { functionName, url, scriptId: where === undefined ? '0' : '7' };
}

const attribute = (stacks: Parameters<typeof profileOf>[0]) =>
  attributeTime(profileOf(stacks), {
    isPage: (url) => url === PAGE,
    layoutIn: 'layOut',
    nameOf: ({ functionName }) => functionName,
  });

describe('the time of a profile', () => {
  const taken = attribute([
    [5, 'tool:evaluate'],
    [10, 'tool:evaluate', 'page:remove'],
    [20, 'tool:evaluate', 'page:remove', 'replaceChildren'],
    [7, 'tool:evaluate', 'page:remove', 'replaceChildren', 'page:disconnect'],
    [3, 'tool:evaluate', 'page:remove', 'replaceChildren', 'page:disconnect', 'queueMicrotask'],
    [4, '(garbage collector)'],
    [2, 'tool:evaluate', 'tool:layOut'],
    [6, 'page:teardown'],
    [100, '(program)'],
  ]);

  it('is split into the script, the browser, the layout and the collection of garbage', () => {
    expect(taken.kinds).toEqual({ script: 23, browser: 23, layout: 2, collection: 4 });
  });

  it('leaves out the tool and the time in no function', () => {
    expect(taken.calls.time).toBe(52);
  });

  it('counts for the function that was running, and for its callers in the tree', () => {
    expect(taken.self).toMatchObject({ remove: 10, '[replaceChildren]': 20, disconnect: 7 });
    const removal = taken.calls.calls.get('remove');
    expect(removal.time).toBe(40);
    expect(removal.calls.get('[replaceChildren]').calls.get('disconnect').time).toBe(10);
  });

  it('adds up over several profiles', () => {
    const both = mergeCalls(attribute([[1, 'page:remove']]).calls, taken.calls);
    expect(both.calls.get('remove').time).toBe(41);
    expect(both.calls.get('teardown').time).toBe(6);
  });
});

type HeapNode = [id: number, type: string, name: string, size: number, held: Edge[]];
type Edge = [type: string, name: string, to: number];

/** A heap snapshot in the format of V8, from its nodes and what each holds. */
function snapshotOf(heap: HeapNode[]) {
  const nodeTypes = ['native', 'object', 'closure', 'array'];
  const edgeTypes = ['property', 'internal', 'element', 'weak'];
  const strings: string[] = [];
  const string = (text: string) => {
    if (!strings.includes(text)) strings.push(text);
    return strings.indexOf(text);
  };
  const fields = ['type', 'name', 'id', 'self_size', 'edge_count'];
  return {
    snapshot: {
      meta: {
        node_fields: fields,
        node_types: [nodeTypes],
        edge_fields: ['type', 'name_or_index', 'to_node'],
        edge_types: [edgeTypes],
      },
    },
    nodes: heap.flatMap(([id, type, name, size, held]) => [
      nodeTypes.indexOf(type),
      string(name),
      id,
      size,
      held.length,
    ]),
    edges: heap.flatMap(([, , , , held]) =>
      held.flatMap(([type, name, to]) => [
        edgeTypes.indexOf(type),
        type === 'element' ? Number(name) : string(name),
        heap.findIndex(([id]) => id === to) * fields.length,
      ])
    ),
    strings,
  };
}

describe('the memory of the elements', () => {
  const list: HeapNode = [1, 'native', '<main>', 50, []];
  /** An element with a field, a span and a layout box; the boxes are chained as the browser's are. */
  const element = (id: number, next: number | undefined): HeapNode[] => [
    [
      id,
      'native',
      '<x-item>',
      100,
      [
        ['property', 'signals', id + 1],
        ['element', '0', id + 3],
        ['element', '1', id + 4],
        ['property', 'list', 1],
        ['weak', 'cache', 90],
      ],
    ],
    [id + 1, 'object', 'Set', 16, [['internal', 'table', id + 2]]],
    [id + 2, 'array', '', 60, [['element', '0', id + 3]]],
    [id + 3, 'native', '<span>', 40, []],
    [id + 4, 'native', 'blink::Box', 30, next === undefined ? [] : [['element', '0', next + 4]]],
  ];
  const cache: HeapNode = [90, 'array', '', 8, []];
  const before = snapshotOf([list]);
  const after = snapshotOf([list, ...element(10, 20), ...element(20, undefined), cache]);
  const taken = attributeHeap(before, after, 'x-item');

  it('counts what is new, divided among the elements', () => {
    expect(taken.elements).toBe(2);
    expect(taken.total).toBe(100 + 16 + 60 + 40 + 30 + 4);
  });

  it('counts for the field that leads to it, and for the browser what is in the document', () => {
    expect(taken.holders).toEqual({
      '(the element)': 100,
      '.signals': 76,
      '(DOM and layout)': 70,
    });
  });

  it('counts by type and by the whole way', () => {
    expect(taken.types).toMatchObject({ '<element>': 100, Set: 16, 'array of Set': 60, Box: 30 });
    expect(taken.paths).toMatchObject({ 'signals: Set': 16, 'signals table: array of Set': 60 });
  });

  it('leaves what no element holds strongly to the shared tables', () => {
    expect(taken.shared).toBe(4);
  });

  it('needs an element of that name', () => {
    expect(() => attributeHeap(before, after, 'x-other')).toThrow('no new <x-other>');
  });
});

describe('the comparison of two variants', () => {
  it('puts the largest difference first and leaves out what is small in both', () => {
    const rows = sideBySide({ a: 5, b: 9, c: 1 }, { b: 2, c: 1, d: 8 }, 2);
    expect(rows.map(({ name, difference }) => [name, difference])).toEqual([
      ['b', 7],
      ['a', 5],
      ['d', -8],
    ]);
  });
});

describe('the command', () => {
  it.each([
    [['--metrics', 'mount'], 'unknown metric: mount'],
    [['--count', '0'], '--count needs a whole number from 1'],
    [['--rounds', 'x'], '--rounds needs a whole number from 1'],
  ])('refuses %j', (argv, message) => {
    expect(() => parseCommand(argv)).toThrow(message);
  });
});
