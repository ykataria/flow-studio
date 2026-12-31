import {homedir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
/** Finished work: one folder per project. */
export const PROJECTS = process.env.STUDIO_PROJECTS ?? join(ROOT, 'projects');
/** The server's own records: jobs, uploads, the Flow project list. */
export const DATA = process.env.STUDIO_DATA ?? join(ROOT, 'data');
export const LOGS = process.env.STUDIO_DATA ? join(process.env.STUDIO_DATA, 'logs') : join(ROOT, 'logs');
/** Holds the Google login, so it stays outside the repo where it cannot be shared by accident. */
const HOME = join(homedir(), '.flow-studio');
export const PROFILE = process.env.FLOW_PROFILE ?? join(HOME, 'chrome-profile');
/** The private Telegram bot: its token and the one chat it listens to. */
export const PHONE = process.env.STUDIO_PHONE ?? join(HOME, 'telegram.json');
export const FLOW = 'https://flow.google.com';
/** Seconds between one image or clip and the next: a random time in this range, so Flow never gets a long run without a break. */
export const pauseSeconds = (): [number, number] => {
  const m = /^(\d+)\s*-\s*(\d+)$/.exec(process.env.PAUSE_SECONDS?.trim() ?? '');
  return m && Number(m[1]) <= Number(m[2]) ? [Number(m[1]), Number(m[2])] : [30, 180];
};
/** The usual credits for one day. Going above it needs the user's yes for that clip. */
export const dailyLimit = () => { const n = Number(process.env.DAILY_CREDIT_LIMIT || 50); return Number.isFinite(n) && n >= 0 ? n : 50; };
