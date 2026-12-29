// The colour transition of a control whose tag or checkbox is in the page before this package runs. An
// upgrade gives it a look and a state at once, and a transition that came with them would fade from the
// browser's look, or from "off", to ours. So the transition is there only while the pointer is over the
// control, its `<label>` or its group, or focus is in them: when the user is about to change it.

/** For a control inside its label or group. */
export const TRANSITION_IN_USE_CLASS =
  'sb:[:is(:hover,:focus-within)>&]:transition-colors sb:[:is(:hover,:focus-within)>&]:duration-fast sb:[:is(:hover,:focus-within)>&]:ease-standard';
