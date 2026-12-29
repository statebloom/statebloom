// How each screen reader says a role, state or property, in US English. A scenario names the fact
// ("this is a checkbox, not checked") and this table holds the words, so an expectation states what a
// user must be told and leaves the wording to the reader. Every pattern runs on normalised text:
// lower case, punctuation removed, one space between words (`normalise` in evaluate.mjs).
const both = (pattern) => ({ nvda: pattern, voiceover: pattern });

/** A choice an option, tab, day, row or grid cell carries. */
const chosen = /(?<!not )\bselected\b/;

export const say = {
  alert: both(/\balert\b/),
  button: both(/\bbutton\b/),
  // NVDA says "check box" and "not checked"; VoiceOver says "checkbox" and "unchecked".
  checkbox: both(/\b(?:check ?box|tick ?box)\b/),
  // VoiceOver says a checked radio button is "selected".
  checked: {
    nvda: /(?<!not )(?<!half )(?<!partially )\bchecked\b/,
    voiceover: /(?<!not )\b(?:checked|ticked|selected)\b/,
  },
  collapsed: both(/\bcollapsed\b/),
  columnHeader: both(/\bcolumn\b/),
  // VoiceOver calls a native <select> a pop-up button.
  combobox: { nvda: /\bcombo ?box\b/, voiceover: /\b(?:combo ?box|pop ?up button)\b/ },
  currentDate: both(/\bcurrent date\b/),
  currentPage: both(/\bcurrent page\b/),
  dialog: both(/\bdialog\b/),
  disabled: both(/\b(?:unavailable|dimmed)\b/),
  edit: both(/\b(?:edit|text entry area|text field|email field|search text field)\b/),
  expanded: both(/\bexpanded\b/),
  graphic: both(/\b(?:graphic|image)\b/),
  group: both(/\bgroup(?:ing)?\b/),
  heading: (level) => both(new RegExp(`\\bheading level ${level}\\b`)),
  hasMenu: both(/\b(?:menu button|sub ?menu|menu pop ?up|pop ?up button|has pop ?up)\b/),
  invalid: both(/\binvalid\b/),
  link: both(/\blink\b/),
  list: both(/\blist\b/),
  listbox: both(/\blist(?: ?box)?\b/),
  menu: both(/\bmenu\b/),
  menubar: both(/\bmenu ?bar\b/),
  mixed: both(/\b(?:half checked|partially checked|mixed)\b/),
  notPressed: { nvda: /\bnot pressed\b/, voiceover: /\b(?:not pressed|toggle button|button)\b/ },
  notSelected: both(/\bnot selected\b/),
  off: both(/\boff\b/),
  on: both(/\bon\b/),
  percentage: both(/\d ?%|\bpercent\b/),
  password: both(/\b(?:password|protected|secure)\b/),
  pressed: { nvda: /(?<!not )\bpressed\b/, voiceover: /(?<!not )\b(?:pressed|selected)\b/ },
  popup: both(/\b(?:expanded|dialog)\b/),
  progress: both(/\b(?:progress|busy) indicator\b|\bprogress bar\b/),
  radio: both(/\bradio button\b/),
  required: both(/\brequired\b/),
  row: both(/\brow\b/),
  selected: both(chosen),
  // NVDA leaves out that an option is selected and says only when one is not.
  selectedOption: { nvda: /^(?!.*\bnot selected\b)/, voiceover: chosen },
  separator: both(/\b(?:separator|splitter)\b/),
  slider: both(/\bslider\b/),
  // NVDA says "spin button", VoiceOver "stepper".
  spinbutton: both(/\b(?:spin ?button|stepper|incrementable)\b/),
  sortedAscending: both(/\b(?:sorted )?ascending\b/),
  sortedDescending: both(/\b(?:sorted )?descending\b/),
  switch: both(/\bswitch\b/),
  tab: both(/\btab\b/),
  table: both(/\b(?:table|grid)\b/),
  tabPanel: both(/\b(?:property page|tab panel)\b/),
  toolbar: both(/\btool ?bar\b/),
  unchecked: both(/\b(?:not checked|unchecked|not ticked|unticked)\b/),
};
