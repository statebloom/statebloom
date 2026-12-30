// What a conformance record answers for every gallery section. The record checker fails a section that
// has no answer to one of these, so adding a row here asks the question of all of them.

/** The versions of WCAG and the levels these come from. */
export const STANDARD = 'WCAG 2.2, levels A and AA';

/**
 * The success criteria a component can meet or miss by itself and that axe cannot decide, or decides
 * only in part. Each section has one `agent-review` (or `human`) entry per criterion.
 */
export const REVIEW_CRITERIA = {
  '1.1.1': 'Non-text Content',
  '1.3.1': 'Info and Relationships',
  '1.3.2': 'Meaningful Sequence',
  '1.3.3': 'Sensory Characteristics',
  '1.3.5': 'Identify Input Purpose',
  '1.4.1': 'Use of Color',
  '1.4.5': 'Images of Text',
  '1.4.11': 'Non-text Contrast',
  '1.4.13': 'Content on Hover or Focus',
  '2.1.1': 'Keyboard',
  '2.1.4': 'Character Key Shortcuts',
  '2.2.1': 'Timing Adjustable',
  '2.2.2': 'Pause, Stop, Hide',
  '2.3.1': 'Three Flashes or Below Threshold',
  '2.4.3': 'Focus Order',
  '2.4.4': 'Link Purpose (In Context)',
  '2.4.6': 'Headings and Labels',
  '2.4.7': 'Focus Visible',
  '2.4.11': 'Focus Not Obscured (Minimum)',
  '2.5.1': 'Pointer Gestures',
  '2.5.2': 'Pointer Cancellation',
  '2.5.3': 'Label in Name',
  '2.5.7': 'Dragging Movements',
  '3.2.1': 'On Focus',
  '3.2.2': 'On Input',
  '3.2.4': 'Consistent Identification',
  '3.3.1': 'Error Identification',
  '3.3.2': 'Labels or Instructions',
  '3.3.3': 'Error Suggestion',
  '3.3.8': 'Accessible Authentication (Minimum)',
  '4.1.2': 'Name, Role, Value',
  '4.1.3': 'Status Messages',
};

/**
 * The criteria no component can meet for a page. They are the application's, so no record mentions
 * them; the list is here so that their absence is a decision.
 */
export const APPLICATION_CRITERIA = {
  '1.2.1-1.2.5': 'Time-based media: the package ships none.',
  '1.3.4': 'Orientation: nothing in the package reads or locks it.',
  '1.4.2': 'Audio Control: the package plays none.',
  '2.4.1': 'Bypass Blocks: page structure.',
  '2.4.2': 'Page Titled: page structure.',
  '2.4.5': 'Multiple Ways: site structure.',
  '2.5.4': 'Motion Actuation: nothing in the package reads device motion.',
  '3.1.1-3.1.2': 'Language: the page sets it.',
  '3.2.3': 'Consistent Navigation: site structure.',
  '3.2.6': 'Consistent Help: site structure.',
  '3.3.4': 'Error Prevention: a property of the process a form belongs to.',
  '3.3.7': 'Redundant Entry: a property of the process a form belongs to.',
};

/**
 * What `pnpm check:gallery` decides on every pull request, in three engines: axe's rules (contrast
 * 1.4.3 among them), reflow (1.4.10), which covers 1.4.4 for page zoom, a root font size of 200%
 * (1.4.4; a browser's text-only zoom is not run), text spacing (1.4.12), no keyboard trap (2.1.2),
 * target size (2.5.8). One `automated` entry per section names the CI run.
 */
export const GALLERY_CHECK = 'check-gallery';

/** The criteria that check decides, each of them for every section. */
export const GALLERY_CRITERIA = {
  '1.4.3': 'Contrast (Minimum)',
  '1.4.4': 'Resize Text',
  '1.4.10': 'Reflow',
  '1.4.12': 'Text Spacing',
  '2.1.2': 'No Keyboard Trap',
  '2.5.8': 'Target Size (Minimum)',
};

/**
 * The assistive technologies, each with the platforms it is one question on. A record of a `required`
 * one is asked of every section and holds a release back while it is missing; the others are "not
 * tested" until a record exists. `tools` are the names an entry may give as its tool.
 *
 * iOS VoiceOver and TalkBack become required once a first session with touch readers has given a
 * result (#607).
 */
export const TECHNOLOGIES = [
  {
    browsers: ['Firefox', 'Chrome'],
    name: 'NVDA',
    platforms: ['Windows'],
    required: true,
    screenReader: true,
    tools: ['NVDA'],
  },
  {
    browsers: ['Safari'],
    name: 'VoiceOver on macOS',
    platforms: ['macOS'],
    required: true,
    screenReader: true,
    tools: ['VoiceOver'],
  },
  { name: 'VoiceOver on iOS', platforms: ['iOS'], screenReader: true, tools: ['VoiceOver'] },
  { name: 'TalkBack', platforms: ['Android'], screenReader: true, tools: ['TalkBack'] },
  { name: 'JAWS', platforms: ['Windows'], screenReader: true, tools: ['JAWS'] },
  { name: 'Narrator', platforms: ['Windows'], screenReader: true, tools: ['Narrator'] },
  { name: 'Voice Control', platforms: ['macOS', 'iOS'], tools: ['Voice Control'] },
  { name: 'Voice Access', platforms: ['Android', 'Windows'], tools: ['Voice Access'] },
  { name: 'Switch Control', platforms: ['macOS', 'iOS'], tools: ['Switch Control'] },
  { name: 'Switch Access', platforms: ['Android'], tools: ['Switch Access'] },
  {
    name: 'Screen magnifiers',
    platforms: ['Windows', 'macOS', 'iOS', 'Android'],
    tools: ['Magnifier', 'ZoomText', 'Zoom', 'Magnification'],
  },
];

export const PLATFORMS = ['Windows', 'macOS', 'iOS', 'Android'];

/** The platforms worked by touch, where an entry names its device. */
export const TOUCH_PLATFORMS = ['iOS', 'Android'];

/** The screen readers every section is driven with, and the browser each reads. */
export const READERS = TECHNOLOGIES.filter(({ required }) => required).flatMap(
  ({ browsers, platforms: [platform], tools: [tool] }) =>
    (browsers ?? []).map((browser) => ({ browser, platform, tool }))
);
