// Opens the pipeline's own Chrome and hands back its page. Visible, but it never takes over the screen on a Mac.
import {execFile, spawn} from 'node:child_process';
import {existsSync, readFileSync, readlinkSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {chromium, type Browser, type Page} from 'playwright-core';
import {PROFILE} from './config.ts';
import {NeedsUser} from './runner.ts';

const SIZE = {width: 1440, height: 900};
const OPEN = 'The pipeline Chrome window is already open, probably from signing in. Quit it completely (Cmd+Q on a Mac), then resume.';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export type Session = {page: Page; close: () => Promise<void>; onGone: (fn: () => void) => void; /** Raise the window. Only for something the user must click. */ show: () => Promise<void>};

/** The process holding this profile, if it is still alive. Chrome keeps it in a link called "<computer>-<process id>". */
export const holder = (profile: string) => {
  try {
    const pid = Number(readlinkSync(join(profile, 'SingletonLock')).split('-').pop());
    process.kill(pid, 0);
    return pid;
  } catch { return undefined; }
};

/**
 * Playwright's normal start makes Chrome the front app, so macOS jumps to it, sometimes to another desktop.
 * Starting it in the background without a window, then opening a window behind the others, avoids that.
 */
const quietMac = async (): Promise<Session> => {
  const file = join(PROFILE, 'DevToolsActivePort');
  const connect = async (): Promise<Browser | undefined> => {
    if (!existsSync(file)) return undefined;
    const [port, path] = readFileSync(file, 'utf8').split('\n');
    return port && path ? chromium.connectOverCDP(`ws://127.0.0.1:${port}${path}`, {timeout: 8000}).catch(() => undefined) : undefined;
  };
  let browser: Browser | undefined;
  if (holder(PROFILE)) {
    browser = await connect(); // left running because the server was killed: carry on with it
    if (!browser) throw new NeedsUser(OPEN);
  } else {
    rmSync(file, {force: true});
    spawn('open', ['-gna', 'Google Chrome', '--args', `--user-data-dir=${PROFILE}`, '--remote-debugging-port=0', '--no-startup-window', '--enable-automation',
      '--no-first-run', '--no-default-browser-check', '--hide-crash-restore-bubble', `--window-size=${SIZE.width},${SIZE.height + 100}`,
      // Keep working at full speed while the window is behind others.
      '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'], {stdio: 'ignore'});
    for (const end = Date.now() + 25_000; !browser && Date.now() < end;) { await sleep(250); browser = await connect(); }
    if (!browser) throw new Error('Google Chrome did not start. Check that it is installed, then resume.');
  }
  const context = browser.contexts()[0];
  let page = context.pages()[0];
  if (!page) {
    const opened = context.waitForEvent('page', {timeout: 15_000});
    await (await browser.newBrowserCDPSession()).send('Target.createTarget', {url: 'about:blank', newWindow: true, background: true});
    page = await opened;
  }
  await page.setViewportSize(SIZE);
  const b = browser, p = page;
  return {
    show: async () => {
      await p.bringToFront(); // chooses the tab; macOS has to be asked separately to raise the app
      const raise = `ObjC.import("AppKit"); $.NSRunningApplication.runningApplicationWithProcessIdentifier(${holder(PROFILE) ?? 0}).activateWithOptions(3)`;
      await new Promise<void>((done) => { execFile('osascript', ['-l', 'JavaScript', '-e', raise], {timeout: 5000}, () => done()); });
    },
    page, onGone: (fn) => { b.on('disconnected', fn); page.on('close', fn); },
    close: async () => {
      await b.newBrowserCDPSession().then((s) => s.send('Browser.close')).catch(() => {});
      for (let i = 0; i < 40 && holder(PROFILE); i++) await sleep(150); // the login is saved while it quits
    },
  };
};

const ordinary = async (): Promise<Session> => {
  try {
    const context = await chromium.launchPersistentContext(PROFILE, {channel: 'chrome', headless: false, viewport: SIZE, acceptDownloads: true,
      ignoreDefaultArgs: ['--use-mock-keychain', '--password-store=basic']}); // so Chrome can read the login saved by `npm run login`
    const page = context.pages()[0] ?? (await context.newPage());
    return {page, show: () => page.bringToFront(), onGone: (fn) => { context.on('close', fn); }, close: () => context.close()};
  } catch (e) {
    if (/ProcessSingleton|already in use|existing browser session|has been closed/i.test(String(e))) throw new NeedsUser(OPEN);
    throw e;
  }
};

export const openBrowser = () => (process.platform === 'darwin' ? quietMac() : ordinary());
