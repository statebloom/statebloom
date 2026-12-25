// The two real screen readers, driven by Guidepup: NVDA on Windows with Firefox or Chrome, and
// VoiceOver on macOS with Safari. Guidepup starts the reader and sends the keys. What is spoken is
// recorded here instead, from the same sources Guidepup reads, because its own log can lose a phrase
// when two arrive together (NVDA) or in quick succession (VoiceOver), and a lost phrase would read
// as a component that says nothing.
import { macOSActivate, nvda, voiceOver, windowsActivate } from '@guidepup/guidepup';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { release, tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect } from 'node:tls';
import { timeNvda, timeVoiceOver } from './speech.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Every phrase the reader gave out, and when. That is not when it was spoken: speech.mjs finds that. */
class SpeechLog {
  phrases = [];
  /** Whether the reader is speaking, where that can be known. */
  isSpeaking = () => false;

  add(text) {
    const phrase = text.replaceAll(/\s+/g, ' ').trim();
    if (phrase !== '') this.phrases.push({ at: Date.now(), text: phrase });
  }

  /**
   * The phrases after index `from`, once nothing new was said for `quiet` ms. `atLeast` keeps listening
   * that long whatever is said, for a message that waits for the current phrase to end. When there is
   * more than one phrase, the reader may finish: cut short by the next action, its log could not tell
   * which of them it was speaking.
   */
  async settled(from, { atLeast = 0, first, max, quiet }) {
    const start = Date.now();
    for (;;) {
      await sleep(40);
      const now = Date.now();
      const last = this.phrases.length > from ? this.phrases.at(-1).at : null;
      if (now - start >= max) break;
      if (now - start < atLeast) continue;
      if (this.phrases.length > from + 1 && this.isSpeaking()) continue;
      if (last === null ? now - start >= first : now - last >= quiet) break;
    }
    return this.phrases.slice(from);
  }
}

/** NVDA's own remote relay sends one JSON message per line; a `speak` message is one utterance. */
function listenToNvda(log) {
  // The relay listens on the loopback interface with a certificate it generated for itself.
  const socket = connect({ host: '127.0.0.1', port: 6837, rejectUnauthorized: false });
  let rest = '';
  socket.setEncoding('utf8');
  socket.on('secureConnect', () => {
    socket.write(`${JSON.stringify({ type: 'protocol_version', version: 2 })}\n`);
    socket.write(
      `${JSON.stringify({ channel: 'guidepup', connection_type: 'master', type: 'join' })}\n`
    );
  });
  socket.on('data', (chunk) => {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop();
    for (const line of lines) {
      if (line.trim() === '') continue;
      const message = JSON.parse(line);
      if (message.type !== 'speak') continue;
      log.add(message.sequence.filter((part) => typeof part === 'string').join(' '));
    }
  });
  socket.on('error', (error) => console.error(`NVDA relay: ${error.message}`));
  return () => socket.destroy();
}

/** VoiceOver only exposes the last phrase, so one long-lived script watches it for changes. */
function listenToVoiceOver(log) {
  const script = `
set previous to ""
repeat
  try
    with timeout of 3 seconds
      tell application "VoiceOver" to set phrase to content of last phrase
    end timeout
    if phrase is not previous then
      set previous to phrase
      log phrase
    end if
  end try
end repeat`;
  let stopped = false;
  let child;
  const start = () => {
    child = spawn('/usr/bin/osascript', ['-e', script], { stdio: ['ignore', 'ignore', 'pipe'] });
    let rest = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      const lines = (rest + chunk).split('\n');
      rest = lines.pop();
      for (const line of lines) if (line !== 'missing value') log.add(line);
    });
    child.on('exit', () => {
      if (!stopped) start();
    });
  };
  start();
  return () => {
    stopped = true;
    child.kill();
  };
}

/**
 * Follows what VoiceOver gives its speech synthesizer to say, from the system log: when each utterance
 * began and when it ended. The next one in the queue begins about 10 ms after the one before it.
 */
function followSynthesizer() {
  const from =
    'process == "VoiceOver" AND subsystem == "com.apple.Accessibility" AND category IN {"CoreSynthesizer", "TTSSpeechQueue"}';
  const child = spawn(
    '/usr/bin/log',
    ['stream', '--style', 'ndjson', '--level', 'debug', '--predicate', from],
    { stdio: ['ignore', 'pipe', 'inherit'] }
  );
  const lines = [];
  let rest = '';
  let idleSince = 0;
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    const parts = (rest + chunk).split('\n');
    rest = parts.pop();
    lines.push(...parts);
    for (const line of parts) {
      if (line.includes('Run Item =>')) idleSince = Infinity;
      else if (line.includes('Completed utterance')) idleSince = Date.now();
    }
  });
  return { isSpeaking: () => Date.now() - idleSince < 200, lines, stop: () => child.kill() };
}

/**
 * Takes the pointer off the page. Left where the runner put it, it lies over the demo, and an overlay
 * that opens under it, or scrolls, highlights the row it happens to touch.
 */
function parkPointer(id) {
  if (id === 'voiceover') {
    const move =
      "ObjC['import']('CoreGraphics'); $.CGWarpMouseCursorPosition($.CGPointMake(500, 3)); $.CGAssociateMouseAndMouseCursorPosition(true);";
    execFileSync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', move], { stdio: 'ignore' });
    return;
  }
  const move =
    'Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point(0, 0)';
  execFileSync('powershell', ['-NoProfile', '-Command', move], { stdio: 'ignore' });
}

function windowsProgram(...names) {
  const roots = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)']].filter(Boolean);
  const found = roots.flatMap((root) => names.map((name) => join(root, name))).find(existsSync);
  if (!found) throw new Error(`no ${names[0]} on this machine`);
  return found;
}

/** Starts the browser with an empty profile and none of its first-run pages. */
const BROWSERS = {
  chrome(url) {
    const path = windowsProgram(String.raw`Google\Chrome\Application\chrome.exe`);
    const profile = mkdtempSync(join(tmpdir(), 'sr-chrome-'));
    spawn(
      path,
      [
        `--user-data-dir=${profile}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-search-engine-choice-screen',
        '--start-maximized',
        url,
      ],
      { detached: true, stdio: 'ignore' }
    ).unref();
    return { path, title: 'Chrome' };
  },
  firefox(url) {
    const path = windowsProgram(String.raw`Mozilla Firefox\firefox.exe`);
    const profile = mkdtempSync(join(tmpdir(), 'sr-firefox-'));
    writeFileSync(
      join(profile, 'user.js'),
      [
        ['browser.aboutwelcome.enabled', false],
        ['browser.shell.checkDefaultBrowser', false],
        ['browser.startup.homepage_override.mstone', 'ignore'],
        ['datareporting.policy.dataSubmissionEnabled', false],
        ['browser.sessionstore.resume_from_crash', false],
        ['termsofuse.bypassNotification', true],
      ]
        .map(([name, value]) => `user_pref(${JSON.stringify(name)}, ${JSON.stringify(value)});`)
        .join('\n')
    );
    spawn(path, ['-no-remote', '-profile', profile, url], {
      detached: true,
      stdio: 'ignore',
    }).unref();
    return { path, title: 'Firefox' };
  },
  safari(url) {
    // `-F`: no saved windows of an earlier run.
    execFileSync('/usr/bin/open', ['-F', '-a', 'Safari', url]);
    return { path: '/Applications/Safari.app', title: 'Safari' };
  },
};

/**
 * Whether Safari is gone within `ms`. Asked of LaunchServices, which lists it for some ms after its
 * process has ended; `open` answers error -600 until it has dropped it.
 */
async function safariGone(ms) {
  const deadline = Date.now() + ms;
  const find = ['find', 'bundleid=com.apple.Safari'];
  while (execFileSync('/usr/bin/lsappinfo', find, { encoding: 'utf8' }).trim() !== '') {
    if (Date.now() > deadline) return false;
    await sleep(20);
  }
  return true;
}

/** Ends `browser`, a page of which stopped answering. */
async function quit(browser) {
  // Not `execFileSync`: these commands fail when no such process is left.
  if (browser !== 'safari') {
    spawnSync('taskkill', ['/F', '/T', '/IM', `${browser}.exe`]);
    return;
  }
  // Asked to quit first: Safari reopens the windows of a process that was killed, so the page that
  // hung would come back and say hello after the new one, and take its place.
  const ask = [
    'with timeout of 5 seconds',
    'tell application "Safari" to quit',
    'end timeout',
  ].flatMap((line) => ['-e', line]);
  spawnSync('/usr/bin/osascript', ask);
  if (await safariGone(10_000)) return;
  spawnSync('/usr/bin/pkill', ['-9', '-x', 'Safari']);
  if (!(await safariGone(10_000))) throw new Error('Safari is still running after it was killed');
}

function browserVersion(browser, path, userAgent) {
  if (browser === 'safari') {
    return execFileSync(
      '/usr/bin/defaults',
      ['read', join(path, 'Contents/Info'), 'CFBundleShortVersionString'],
      { encoding: 'utf8' }
    ).trim();
  }
  const command = `(Get-Item '${path}').VersionInfo.ProductVersion`;
  const version = execFileSync('powershell', ['-NoProfile', '-Command', command], {
    encoding: 'utf8',
  }).trim();
  return version || (/(?:Firefox|Chrome)\/([\d.]+)/.exec(userAgent)?.[1] ?? 'unknown');
}

/** How long to wait for speech, in ms: for the first phrase, then for silence after the last one. */
const TIMING = {
  nvda: { first: 1600, max: 12_000, quiet: 550 },
  voiceover: { first: 2200, max: 15_000, quiet: 900 },
};

/**
 * Opens `browser` through `server` and starts the screen reader. Returns the reader's `id`, what ran
 * (`environment`), the speech `log`, and the actions a scenario uses.
 */
export async function startReader(browser, server, firstUrl) {
  const id = browser === 'safari' ? 'voiceover' : 'nvda';
  const reader = id === 'nvda' ? nvda : voiceOver;
  let app;
  const hello = await server.open(() => {
    app = BROWSERS[browser](firstUrl);
  }, 120_000);

  await reader.start(
    id === 'nvda'
      ? // Reading the page aloud by itself on load would speak over what a scenario waits for,
        // and its speech viewer is a window of its own that can take the focus from the browser.
        {
          settings: {
            // Only NVDA's log tells which phrases it drops (speech.mjs).
            debugLog: { speechManager: 'True' },
            general: { loggingLevel: 'DEBUG' },
            speechViewer: { showSpeechViewerAtStartup: 'False' },
            virtualBuffers: { autoSayAllOnPageLoad: 'False' },
          },
        }
      : // Guidepup's profile drags the mouse pointer along with the VoiceOver cursor, which is an option
        // and not the default. The pointer then highlights rows that the user did not choose.
        { settings: { SCRConfigurationCursorTrackingMToVO: false } }
  );
  parkPointer(id);
  const log = new SpeechLog();
  const stopListening = id === 'nvda' ? listenToNvda(log) : listenToVoiceOver(log);
  const activate = () =>
    id === 'nvda' ? windowsActivate(app.path, app.title) : macOSActivate('Safari');
  const synthesizer = id === 'voiceover' ? followSynthesizer() : null;
  if (synthesizer) log.isSpeaking = synthesizer.isSpeaking;
  /** The raw log the times come from. */
  const speechLog = () =>
    id === 'nvda'
      ? readFileSync(join(tmpdir(), 'nvda.log'), 'utf8')
      : `${synthesizer.lines.join('\n')}\n`;
  const quietly = { capture: false };

  return {
    activate,
    environment: {
      browser: {
        name: { chrome: 'Chrome', firefox: 'Firefox', safari: 'Safari' }[browser],
        version: browserVersion(browser, app.path, hello.userAgent),
      },
      os:
        id === 'nvda'
          ? `Windows Server (build ${release()})`
          : `macOS ${execFileSync('/usr/bin/sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim()}`,
      tool: {
        name: id === 'nvda' ? 'NVDA' : 'VoiceOver',
        // Guidepup's version string is `<its own build>-<NVDA version>`; VoiceOver has the system's.
        version:
          id === 'nvda'
            ? reader.version.split('-').at(-1)
            : execFileSync('/usr/bin/sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim(),
      },
    },
    async focusMode() {
      if (id !== 'nvda') return;
      await reader.perform(reader.keyboardCommands.toggleBetweenBrowseAndFocusMode, quietly);
    },
    id,
    log,
    next: () => reader.next(quietly),
    press: (key) => reader.press(key, quietly),
    /** Replaces a browser that stopped answering with a new one; the screen reader keeps running. */
    async restart() {
      await quit(browser);
      await server.open(() => {
        app = BROWSERS[browser](firstUrl);
      });
      parkPointer(id);
      await activate();
    },
    /** Adds to every phrase so far when it began and when it was dropped. The logs that tell lag a bit. */
    async readTimes() {
      await sleep(1500);
      if (id === 'nvda') timeNvda(log.phrases, speechLog());
      else timeVoiceOver(log.phrases, synthesizer.lines);
    },
    speechLog,
    async stop() {
      stopListening();
      synthesizer?.stop();
      await reader.stop();
    },
    timing: TIMING[id],
    type: (text) => reader.type(text, quietly),
  };
}
