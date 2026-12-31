// Opens ordinary Chrome on the pipeline's own profile so the user can sign in to Flow.
// Nothing is automated in this window. Quit it completely once you are signed in.
import {spawn} from 'node:child_process';
import {existsSync, mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {FLOW, PROFILE} from './config.ts';

export const loginCommand = (platform: NodeJS.Platform, env: NodeJS.ProcessEnv, exists: (p: string) => boolean): [string, string[]] => {
  const args = [`--user-data-dir=${PROFILE}`, '--no-first-run', '--no-default-browser-check', `${FLOW}/`];
  if (platform === 'darwin') return ['open', ['-na', 'Google Chrome', '--args', ...args]];
  const places = platform === 'win32'
    ? [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].flatMap((d) => (d ? [join(d, 'Google', 'Chrome', 'Application', 'chrome.exe')] : []))
    : ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/opt/google/chrome/chrome'];
  const chrome = places.find(exists);
  if (!chrome) throw new Error('Google Chrome was not found. Install it from google.com/chrome, then try again.');
  return [chrome, args];
};
export const openLogin = () => {
  mkdirSync(PROFILE, {recursive: true, mode: 0o700});
  const [cmd, args] = loginCommand(process.platform, process.env, existsSync);
  spawn(cmd, args, {stdio: 'ignore', detached: true}).unref();
};
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  openLogin();
  console.log('Chrome is opening. Sign in to Google Flow, check that it loads, then quit that window completely (Cmd+Q on a Mac).');
}
