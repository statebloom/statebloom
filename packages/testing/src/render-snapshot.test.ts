// @vitest-environment happy-dom
// renderSnapshot() coverage: normalization (attribute sort, class-token sort, style
// exclusion, whitespace collapse, comment drop, id stabilization) and the diff/text API contract
// (diff() advances the baseline; text() never does; the LCS keeps an insert/remove diff small).
//
// The single most important test in this file is the negative control at the bottom: it proves the
// helper fails a test when an attribute nobody asserted on changes. Without that, the claim that
// diffing beats DOM-querying is unverified.
import { afterEach, describe, expect, it } from 'vitest';
import { renderSnapshot } from './render-snapshot.js';

function el(html: string): HTMLElement {
  const container = document.createElement('div');
  container.innerHTML = html;
  const first = container.firstElementChild;
  if (first === null) throw new Error('fixture must contain one element');
  return first as HTMLElement; // validated boundary: fixture markup above always parses to an HTMLElement
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('renderSnapshot — text()', () => {
  it('serializes tag + sorted attributes, one element per line, indentation reflecting nesting', () => {
    const root = el('<section id="s" data-role="panel"><span class="x">hi</span></section>');
    document.body.append(root);
    const view = renderSnapshot(root, { stableIds: false });
    expect(view.text()).toBe(
      ['<section data-role="panel" id="s">', '  <span class="x">', '    "hi"'].join('\n')
    );
  });

  it('does not touch the baseline — a subsequent diff() still shows the real change', () => {
    const root = el('<div data-count="0"></div>');
    document.body.append(root);
    const view = renderSnapshot(root);
    root.setAttribute('data-count', '1');
    void view.text(); // read-only — must not advance the baseline
    expect(view.diff()).toContain('data-count="1"');
  });
});

describe('renderSnapshot — diff() basics', () => {
  it("returns '' when nothing changed", () => {
    const root = el('<div class="a"><p>hello</p></div>');
    document.body.append(root);
    const view = renderSnapshot(root);
    expect(view.diff()).toBe('');
  });

  it('shows a changed attribute as one removed line + one added line, by default with no context', () => {
    const root = el('<button data-pressed="false">Go</button>');
    document.body.append(root);
    const view = renderSnapshot(root);
    root.setAttribute('data-pressed', 'true');
    const diff = view.diff();
    expect(diff).toBe(
      ['- <button data-pressed="false">', '+ <button data-pressed="true">'].join('\n')
    );
  });

  it('ADVANCES the baseline: two act-then-diff steps each show one step, not an accumulation', () => {
    const root = el('<div data-step="0"></div>');
    document.body.append(root);
    const view = renderSnapshot(root);

    root.setAttribute('data-step', '1');
    const first = view.diff();
    expect(first).toBe(['- <div data-step="0">', '+ <div data-step="1">'].join('\n'));

    root.setAttribute('data-step', '2');
    const second = view.diff();
    // If diff() were cumulative against the original baseline, this would show step 0 -> 2. It shows
    // step 1 -> 2 instead, proving diff() re-baselines itself each call.
    expect(second).toBe(['- <div data-step="1">', '+ <div data-step="2">'].join('\n'));
    expect(second).not.toContain('data-step="0"');
  });

  it('a text-only change and an attribute-only change are distinguishable (text gets its own line)', () => {
    const root = el('<p data-tone="neutral">before</p>');
    document.body.append(root);
    const view = renderSnapshot(root);

    root.textContent = 'after';
    const textDiff = view.diff();
    expect(textDiff).toBe(['-   "before"', '+   "after"'].join('\n'));
    expect(textDiff).not.toContain('data-tone'); // the element line itself did not change

    root.setAttribute('data-tone', 'urgent');
    const attrDiff = view.diff();
    expect(attrDiff).toContain('data-tone="urgent"');
    expect(attrDiff).not.toContain('"after"'); // the text line did not change this time
  });

  it('uses a real LCS: inserting a middle child only shows the insertion, not every following line', () => {
    // Distinct `data-k` per <li> keeps every line unique — with identical repeated "<li>" lines, an
    // LCS diff has more than one equally-minimal alignment (a known property of line-based LCS on
    // repeated content, not specific to this implementation), which would make an exact-text
    // assertion here brittle rather than a meaningful test of insert/remove behavior.
    const root = el('<ul><li data-k="a">a</li><li data-k="c">c</li></ul>');
    document.body.append(root);
    const view = renderSnapshot(root);

    const middle = document.createElement('li');
    middle.setAttribute('data-k', 'b');
    middle.textContent = 'b';
    root.children[0]!.after(middle);

    const diff = view.diff();
    expect(diff).toBe(['+   <li data-k="b">', '+     "b"'].join('\n'));
    // A naive positional compare would also report the trailing <li data-k="c"> as changed. It must
    // not — that is the whole point of using an LCS instead of a positional compare.
    expect(diff).not.toContain('"c"');
  });

  it('diff({ context }) widens the window and separates non-adjacent ranges with an ellipsis', () => {
    const root = el(
      '<ul><li data-k="a">a</li><li data-k="b">b</li><li data-k="c">c</li><li data-k="d">d</li><li data-k="e">e</li></ul>'
    );
    document.body.append(root);
    const view = renderSnapshot(root);

    root.children[0]!.textContent = 'A';
    root.children[4]!.textContent = 'E';
    const diff = view.diff({ context: 1 });
    expect(diff).toContain('…');
    expect(diff).toContain('-     "a"');
    expect(diff).toContain('+     "A"');
    expect(diff).toContain('-     "e"');
    expect(diff).toContain('+     "E"');
    // context:1 around the first change pulls in the (unchanged) <li data-k="b"> tag line as trailing
    // context — proving context actually widens the window rather than being ignored.
    expect(diff).toContain('<li data-k="b">');
  });
});

describe('renderSnapshot — normalization: attribute order', () => {
  it('is canonical (sorted) regardless of the order attributes were set in', () => {
    const a = document.createElement('div');
    a.setAttribute('data-z', '1');
    a.setAttribute('data-a', '2');
    document.body.append(a);

    const b = document.createElement('div');
    b.setAttribute('data-a', '2');
    b.setAttribute('data-z', '1');
    document.body.append(b);

    expect(renderSnapshot(a).text()).toBe(renderSnapshot(b).text());
    expect(renderSnapshot(a).text()).toBe('<div data-a="2" data-z="1">');
  });
});

describe('renderSnapshot — normalization: class', () => {
  it('is included, with its tokens sorted (neutralizes cx()-style ordering churn)', () => {
    const root = el('<div class="beta alpha gamma"></div>');
    document.body.append(root);
    expect(renderSnapshot(root).text()).toBe('<div class="alpha beta gamma">');
  });

  it('a stray class is still a real, catchable change (sorting does not hide the token set)', () => {
    const root = el('<div class="alpha beta"></div>');
    document.body.append(root);
    const view = renderSnapshot(root);
    root.className = 'alpha beta gamma-typo';
    expect(view.diff()).toContain('gamma-typo');
  });
});

describe('renderSnapshot — normalization: style excluded', () => {
  it('a style-only change produces an EMPTY diff — style is a visuals concern owned by ui-check', () => {
    const root = el('<div style="color: red;" data-role="card"></div>');
    document.body.append(root);
    const view = renderSnapshot(root);
    root.style.color = 'blue';
    expect(view.diff()).toBe('');
  });

  it('style never appears in text() at all', () => {
    const root = el('<div style="color: red;"></div>');
    document.body.append(root);
    expect(renderSnapshot(root).text()).not.toContain('style');
  });
});

describe('renderSnapshot — normalization: data-* and ARIA included', () => {
  it('both appear in the serialization untouched (aside from id stabilization)', () => {
    const root = el('<div data-testid="widget" aria-live="polite"></div>');
    document.body.append(root);
    expect(renderSnapshot(root).text()).toBe('<div aria-live="polite" data-testid="widget">');
  });
});

describe('renderSnapshot — normalization: whitespace', () => {
  it('collapses runs of whitespace to a single space and trims', () => {
    const root = document.createElement('div');
    root.append(document.createTextNode('  hello   \n  world  '));
    document.body.append(root);
    expect(renderSnapshot(root).text()).toBe(['<div>', '  "hello world"'].join('\n'));
  });

  it('an all-whitespace text node contributes no line', () => {
    const root = document.createElement('div');
    root.append(document.createTextNode('   \n\t  '));
    const span = document.createElement('span');
    root.append(span);
    document.body.append(root);
    expect(renderSnapshot(root).text()).toBe(['<div>', '  <span>'].join('\n'));
  });
});

describe('renderSnapshot — normalization: comment nodes dropped', () => {
  it('a comment node (e.g. a template-library part marker) never appears in the serialization', () => {
    const root = document.createElement('div');
    root.append(document.createComment('marker'), document.createTextNode('real content'));
    document.body.append(root);
    const text = renderSnapshot(root).text();
    expect(text).not.toContain('marker');
    expect(text).toBe(['<div>', '  "real content"'].join('\n'));
  });

  it('a comment-only mutation between captures is invisible to diff()', () => {
    const root = document.createElement('div');
    document.body.append(root);
    const view = renderSnapshot(root);
    root.append(document.createComment('lit$12345$'));
    expect(view.diff()).toBe('');
  });
});

describe('renderSnapshot — id stabilization (stableIds, default true)', () => {
  it('rewrites id + aria-controls to matching tokens by first-appearance order', () => {
    // "First-appearance" walks attributes in the same sorted order used for output (module header) —
    // for <button id aria-controls>, `aria-controls` sorts before `id`, so the panel's id (named by
    // aria-controls) claims token 1 and the trigger's own id claims token 2. What matters for the
    // helper's purpose is not which gets the lower number, but that both ends of the pairing land on
    // matching tokens and stay stable across runs.
    const root = el(
      '<div><button id="trigger-42" aria-controls="panel-42"></button><section id="panel-42" aria-labelledby="trigger-42"></section></div>'
    );
    document.body.append(root);
    expect(renderSnapshot(root).text()).toBe(
      [
        '<div>',
        '  <button aria-controls="«id1»" id="«id2»">',
        '  <section aria-labelledby="«id2»" id="«id1»">',
      ].join('\n')
    );
  });

  it('two structurally-identical subtrees with different literal ids serialize identically — counter churn disappears', () => {
    const a = el(
      '<div><button id="t-1" aria-controls="p-1"></button><section id="p-1"></section></div>'
    );
    const b = el(
      '<div><button id="t-99" aria-controls="p-99"></button><section id="p-99"></section></div>'
    );
    document.body.append(a, b);
    expect(renderSnapshot(a).text()).toBe(renderSnapshot(b).text());
  });

  it('a MIS-WIRED reference (pointing at the wrong id) resolves to a DIFFERENT token — the bug stays visible', () => {
    // A leading `#decoy` id, referenced by neither trigger nor panel, forces `p-1` off token 1 so the
    // wired/miswired cases are distinguishable by token number rather than by coincidence.
    const wired = el(
      '<div><span id="decoy">x</span><button id="t-1" aria-controls="p-1"></button><section id="p-1"></section></div>'
    );
    const miswired = el(
      '<div><span id="decoy">x</span><button id="t-1" aria-controls="decoy"></button><section id="p-1"></section></div>'
    );
    document.body.append(wired, miswired);
    expect(renderSnapshot(wired).text()).not.toBe(renderSnapshot(miswired).text());
    // Wiring bug: aria-controls resolves to a different token than in the correctly-wired version —
    // the diff would show this line changing even though nobody wrote an assertion mentioning it.
    expect(renderSnapshot(wired).text()).toContain('aria-controls="«id2»"');
    expect(renderSnapshot(miswired).text()).toContain('aria-controls="«id1»"');
  });

  it('a dangling IDREF (no matching id anywhere in the subtree) still gets a deterministic token', () => {
    const root = el('<div><button aria-controls="nowhere"></button></div>');
    document.body.append(root);
    expect(renderSnapshot(root).text()).toBe(
      ['<div>', '  <button aria-controls="«id1»">'].join('\n')
    );
  });

  it('stableIds: false shows literal id/IDREF values instead of tokens', () => {
    const root = el('<button id="trigger-42" aria-controls="panel-42"></button>');
    document.body.append(root);
    expect(renderSnapshot(root, { stableIds: false }).text()).toBe(
      '<button aria-controls="panel-42" id="trigger-42">'
    );
  });

  it('tokenizes each id independently inside a space-separated ID-reference LIST attribute, preserving order', () => {
    const root = el(
      '<div><span id="a">A</span><span id="b">B</span><input aria-labelledby="b a" /></div>'
    );
    document.body.append(root);
    const text = renderSnapshot(root).text();
    // "a" is encountered first (document order) -> id1; "b" -> id2. The list attribute keeps its own
    // order ("b a"), so it renders as the tokens for b then a: id2 id1.
    expect(text).toContain('aria-labelledby="«id2» «id1»"');
  });

  describe('a button that names two sections', () => {
    const snapshot = (n: number, second = `q-${n}`): string => {
      const root = el(
        `<div><button aria-controls="p-${n} ${second}" popovertarget="p-${n}" commandfor="q-${n}">all</button><section id="p-${n}" popover></section><section id="q-${n}"></section></div>`
      );
      document.body.append(root);
      return renderSnapshot(root).text();
    };

    it('shows the token of each target, whatever number the ids hold', () => {
      expect(snapshot(1)).toBe(
        [
          '<div>',
          '  <button aria-controls="«id1» «id2»" commandfor="«id2»" popovertarget="«id1»">',
          '    "all"',
          '  <section id="«id1»" popover="">',
          '  <section id="«id2»">',
        ].join('\n')
      );
      expect(snapshot(7)).toBe(snapshot(1));
    });

    it('shows another token for a wrong second id in aria-controls', () => {
      const text = snapshot(7, 'q-999');
      expect(text).toContain('aria-controls="«id1» «id2»"');
      expect(text).toContain('<section id="«id3»">');
    });
  });
});

describe('renderSnapshot — id token map persists for the VIEW, not per serialize() call', () => {
  // A per-call token map (fresh first-appearance numbering on every diff()/text()) would renumber
  // every surviving id whenever the id set changes between two captures — exactly the insert/remove
  // case the LCS diff exists to handle well. These pin the design: one token map lives for the whole
  // view, created once when the baseline is captured.

  it('an inserted id-bearing element gets a NEW token; existing siblings keep theirs — no misleading relabeling', () => {
    const parent = document.createElement('div');
    const pb = document.createElement('p');
    pb.id = 'gen-b';
    pb.textContent = 'B';
    const pc = document.createElement('p');
    pc.id = 'gen-c';
    pc.textContent = 'C';
    parent.append(pb, pc);
    document.body.append(parent);
    const view = renderSnapshot(parent); // b -> «id1», c -> «id2»

    const pa = document.createElement('p');
    pa.id = 'gen-a';
    pa.textContent = 'A';
    parent.prepend(pa);

    const diff = view.diff();
    // Exactly the inserted element (a new token, «id3» — b and c already claimed «id1»/«id2») shows
    // up. With per-call renumbering this diff would read as "B became A, then B was re-added, then a
    // new element appeared" — a real inserted-at-the-front element misreported as an edit-in-place
    // plus a phantom insertion.
    expect(diff).toBe(['+   <p id="«id3»">', '+     "A"'].join('\n'));
    expect(diff).not.toContain('"B"');
    expect(diff).not.toContain('"C"');
  });

  it('FALSE NEGATIVE this fix closes: prepending an otherwise-identical id-bearing element must diff as an insertion at the FRONT, not an append at the back', () => {
    // No distinguishing text/attributes on any of the three elements. With per-call renumbering, the
    // baseline's b/c (tokens «id1»/«id2») and a re-numbered current pass's a/b (also «id1»/«id2»,
    // because each call starts counting from 1 again) would serialize to textually identical lines,
    // so the LCS would match them as unchanged and report the prepended element as a single append
    // at the end instead — a structural change mis-attributed to the wrong element.
    const parent = document.createElement('div');
    const pb = document.createElement('p');
    pb.id = 'gen-b';
    const pc = document.createElement('p');
    pc.id = 'gen-c';
    parent.append(pb, pc);
    document.body.append(parent);
    const view = renderSnapshot(parent); // b -> «id1», c -> «id2»

    const pa = document.createElement('p');
    pa.id = 'gen-a';
    parent.prepend(pa);

    // context:1 makes the insertion's position observable: the added line must be immediately
    // followed by b's unchanged «id1» line, proving the diff places the insertion at the front,
    // adjacent to where it actually landed — not at the back, next to a coincidentally-relabeled c.
    const diff = view.diff({ context: 1 });
    expect(diff).toBe(['  <div>', '+   <p id="«id3»">', '    <p id="«id1»">'].join('\n'));
  });

  it('removing a middle element does not perturb the surviving siblings’ serialized lines', () => {
    const parent = document.createElement('div');
    const pa = document.createElement('p');
    pa.id = 'gen-a';
    pa.textContent = 'A';
    const pb = document.createElement('p');
    pb.id = 'gen-b';
    pb.textContent = 'B';
    const pc = document.createElement('p');
    pc.id = 'gen-c';
    pc.textContent = 'C';
    parent.append(pa, pb, pc);
    document.body.append(parent);
    const view = renderSnapshot(parent); // a -> «id1», b -> «id2», c -> «id3»

    pb.remove();
    const diff = view.diff();
    expect(diff).toBe(['-   <p id="«id2»">', '-     "B"'].join('\n'));
    // a and c — untouched by the removal — produce no lines in the diff at all.
    expect(diff).not.toContain('"A"');
    expect(diff).not.toContain('"C"');
  });

  it('token numbering is SPARSE after a removal — a survivor keeps its ORIGINAL token, it is not renumbered down (pinned decision)', () => {
    const parent = document.createElement('div');
    const pa = document.createElement('p');
    pa.id = 'gen-a';
    const pb = document.createElement('p');
    pb.id = 'gen-b';
    const pc = document.createElement('p');
    pc.id = 'gen-c';
    parent.append(pa, pb, pc);
    document.body.append(parent);
    const view = renderSnapshot(parent); // a -> «id1», b -> «id2», c -> «id3»

    pb.remove();
    void view.diff(); // advance the baseline past the removal

    const text = view.text();
    expect(text).toContain('id="«id3»"'); // c keeps its original token …
    expect(text).not.toContain('«id2»'); // … the gap left by b's removal is never backfilled
  });

  it('two independent renderSnapshot() views get independent token maps, each starting at «id1»', () => {
    const a = document.createElement('div');
    a.append(document.createElement('span'));
    a.querySelector('span')!.id = 'shared-name';
    const b = document.createElement('div');
    b.append(document.createElement('span'));
    b.querySelector('span')!.id = 'shared-name'; // same literal id value as `a`, different element
    document.body.append(a, b);

    // Nothing links two separately-captured subtrees, so there is nothing to keep numbering stable
    // between them — each view's first-appearance count starts fresh at «id1».
    expect(renderSnapshot(a).text()).toContain('id="«id1»"');
    expect(renderSnapshot(b).text()).toContain('id="«id1»"');
  });
});

describe('renderSnapshot — negative control (AC3): an UNRELATED attribute change fails the diff', () => {
  it('a mutation nobody asserted on still shows up in diff() — the entire value proposition of this helper', () => {
    const root = el('<div class="card" data-testid="card-root"><span>Total: 3</span></div>');
    document.body.append(root);
    const view = renderSnapshot(root);

    // The "intended" change: the label text updates, as a naive DOM-query assertion would check.
    root.querySelector('span')!.textContent = 'Total: 4';
    // The unrelated, unasserted change: something also flips a tracking attribute nobody wrote a test
    // for. A DOM-query assertion on the label text alone would pass while missing this entirely.
    root.setAttribute('data-testid', 'card-root-v2');

    const diff = view.diff();
    expect(diff).toContain('"Total: 4"'); // the intended change is visible
    expect(diff).toContain('data-testid="card-root-v2"'); // and so is the unrelated one
    // A hand-written assertion of `expect(label.textContent).toBe('Total: 4')` alone would have
    // reported this test as green even though `data-testid` silently changed underneath it.
  });
});

describe('renderSnapshot — shadow roots', () => {
  // The shape of `<sb-select-trigger>` with an option chosen: the author's placeholder is in no slot
  // and the chosen label is a text node of the shadow root.
  it('serializes what an open shadow root shows, and follows a change of it', () => {
    const root = el('<div><x-trigger><b>Size:</b>Choose…</x-trigger></div>');
    document.body.append(root);
    const host = root.firstElementChild!;
    const shadow = host.attachShadow({ mode: 'open', slotAssignment: 'manual' });
    const before = document.createElement('slot');
    const chosen = document.createTextNode('Large');
    const fallback = document.createElement('slot');
    fallback.innerHTML = '<i>required</i>';
    shadow.innerHTML = '<style>b { color: red }</style>';
    shadow.append(before, chosen, fallback);
    before.assign(host.firstElementChild!);
    const view = renderSnapshot(root);

    expect(view.text()).toBe(
      [
        '<div>',
        '  <x-trigger>',
        '    <b>',
        '      "Size:"',
        '    "Large"',
        '    <i>',
        '      "required"',
      ].join('\n')
    );
    chosen.data = 'Small';
    expect(view.diff()).toBe('-     "Large"\n+     "Small"');
  });
});

describe('renderSnapshot — live form state', () => {
  it('diff() reports a checked checkbox and typed input, not just attribute changes', () => {
    const root = el('<div><input type="checkbox" id="c"><input type="text" id="t"></div>');
    const view = renderSnapshot(root);
    (root.querySelector('#c') as HTMLInputElement).click();
    (root.querySelector('#t') as HTMLInputElement).value = 'typed';
    const diff = view.diff();
    expect(diff).toContain('checked=""');
    expect(diff).toContain('value="typed"');
  });

  it('reports open on details and selected on option', () => {
    const root = el(
      '<div><details><summary>s</summary></details><select><option>a</option><option>b</option></select></div>'
    );
    const view = renderSnapshot(root);
    (root.querySelector('details') as HTMLDetailsElement).open = true;
    (root.querySelectorAll('option')[1] as HTMLOptionElement).selected = true;
    const diff = view.diff();
    expect(diff).toContain('open=""');
    expect(diff).toContain('selected=""');
  });
});
