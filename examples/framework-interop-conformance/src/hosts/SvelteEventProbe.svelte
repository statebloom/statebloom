<!--
  The Svelte 5 declarative event-subscription probe.

  A real compiled component with literal event attributes, not a spread. A spread would test
  `set_attributes`' run-time path, while an adopter writing `<sb-tag oncount-change={fn}>` goes
  through the compiler's own event-attribute detection. Those are two different code paths in
  Svelte and only the literal one is what the authoring contract would recommend, so the literal
  one is what is measured.

  The consequence: the binding names cannot be parameterised, so every shape Svelte is measured
  against has to appear here by hand. That is why this file enumerates them instead of taking a
  list.

  `onoverlay:close` is absent and cannot be added: a colon in an attribute position is Svelte's
  directive separator, so the parser reads it as a directive named `onoverlay` with a modifier
  `close` and rejects it. That is recorded as `inexpressible` on the adapter rather than as a form
  that reaches nothing: "cannot be written down" and "compiles and registers nothing" are different
  findings and the matrix must not conflate them.

  `ondialog-close` is present, unlike the namespaced shape above: it is plain kebab-case, the same
  reachable-everywhere shape as `oncount-change`, and is the real `DialogElement`'s own event. It
  proves that specific real name declaratively, not just the general kebab-case shape
  `oncount-change` already proves.

  No `bind:this` is used to subscribe: subscription is the question under test and must stay
  declarative. The binding below only captures the node so the specification can emit on it.
-->
<script lang="ts">
  interface Props {
    onCountChangePascal: (event: Event) => void;
    onCountChangeFlat: (event: Event) => void;
    onCountChangeKebab: (event: Event) => void;
    onDialogClose: (event: Event) => void;
    setElement: (element: HTMLElement | null) => void;
    tag: string;
  }

  let {
    onCountChangeFlat,
    onCountChangeKebab,
    onCountChangePascal,
    onDialogClose,
    setElement,
    tag,
  }: Props = $props();

  let element = $state<HTMLElement | null>(null);

  $effect(() => {
    setElement(element);
  });
</script>

<svelte:element
  this={tag}
  bind:this={element}
  oncount-change={onCountChangeKebab}
  onCountChange={onCountChangePascal}
  oncountchange={onCountChangeFlat}
  ondialog-close={onDialogClose}
></svelte:element>
