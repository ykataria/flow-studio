// One video session a day, started by the Mac itself. All questions go to the user's phone, because nobody is at the computer.
//   npm run schedule -- 20:00    turn it on, or change the time
//   npm run schedule -- 20:00 window    run it in a Terminal window you can watch and type in; "hidden" runs it unseen again
//   npm run schedule             show the time and the last sessions
//   npm run schedule -- off      turn it off
import {execFileSync, spawn} from 'node:child_process';
import {accessSync, appendFileSync, chmodSync, constants, existsSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {delimiter, dirname, join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {DATA, LOGS, PHONE, PROJECTS, ROOT} from './config.ts';
import {loadPhone, Phone, Telegram} from './phone.ts';
import {Store} from './store.ts';

const LABEL = 'flow-studio.daily';
const PLIST = join(homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
const LOG = join(LOGS, 'daily.log');
/** Minutes. A Mac that wakes up much later than planned should not start messaging in the night. */
const LATEST_START = 120, LONGEST = 240, WAIT = 120;
const KEEP = 14; // session records

export type Time = {hour: number; minute: number};
export const parseTime = (s: string): Time | undefined => {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(s.trim());
  return m ? {hour: Number(m[1]), minute: Number(m[2])} : undefined;
};
const two = (n: number) => String(n).padStart(2, '0');
export const show = (t: Time) => `${two(t.hour)}:${two(t.minute)}`;
const clock = (d: Date) => `${two(d.getHours())}:${two(d.getMinutes())}`;
const day = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;

/** Minutes since the planned time last came round. */
export const lateBy = (now: Date, at: Time) => {
  const planned = new Date(now); planned.setHours(at.hour, at.minute, 0, 0);
  if (planned > now) planned.setDate(planned.getDate() - 1);
  return Math.floor((now.getTime() - planned.getTime()) / 60_000);
};
/** Why today's session must not start, in words for the user's phone. */
export const reasonToSkip = (o: {now: Date; at?: Time; openSession: number}) => {
  if (o.openSession) return 'a video session is already open on your computer. Use that one, or close it so the next daily session can start. No reply is needed here: anything you type goes to the session that is open';
  if (o.at && lateBy(o.now, o.at) > LATEST_START) return `the computer was asleep or off until ${clock(o.now)}`;
  return undefined;
};

// ---------------------------------------------------------------- what the session may do

const T = (names: string) => names.split(' ').map((n) => `mcp__flow-studio__${n}`);
/** Everything not named here is refused at once, because nobody could answer a permission question. */
export const ALLOWED = ['Skill(video-pipeline)', 'Skill(video-script)', 'Edit(projects/**)',
  ...T('project_status add_video change_video check_part decide edit_kit set_logo pause_project suggest_voices connect_flow_project make_images make_clip audition_voices create_character test_image get_job list_jobs resume_job cancel_job flow_status phone_send phone_ask phone_wait stop_auto_choose')];
/** Only for a person at the computer. The last two hold the approvals and the progress page, which only the tools may write. */
export const REFUSED = [...T('clear_block abandon_job flow_login start_project test_clip upscale_clip upload_image'), 'Edit(projects/**/state.json)', 'Edit(projects/**/PROGRESS.md)'];

export const prompt = (end: Date, at?: Time, window = false) => `This is the daily video session. Continue the user's video project with the video-pipeline skill.

${window
  ? 'This window is open on the user\'s computer, but they may be away. Begin with this line here: "To go on here instead of on your phone, press Esc and type." Ask everything on the phone. If they write here, go on here, without phone questions, until they say that they are leaving.'
  : 'Nobody is at the computer. The user sees only what you send with phone_send and phone_ask, never what you write here.'}

1. Call project_status. If more than one project is unfinished, ask on the phone which one to continue.
2. Before anything else, ask with phone_ask: what comes next, what it will cost, and how many credits are left today. Buttons: "Continue" and "Not today". Then phone_wait. Do no work and spend no credits before they press Continue.
3. Then work through everything in "ready", with every question and approval on the phone, as the skill describes. Do not wait for one approval while something else can go on.
4. When nothing else can go on, use phone_wait with ${WAIT} minutes or less, and never past ${clock(end)}, when this session is closed. If nobody answers, call pause_project, send one short message about where things stand, and finish. Approvals that are still open can be answered later: the next session picks them up.
5. ${window ? `When you finish your turn, the window stays open for the user until ${clock(end)}, but nothing goes on by itself.` : 'The session closes as soon as you finish your turn.'} While a job is running, keep calling get_job until it is done.
6. Start no new image or clip after ${clock(new Date(end.getTime() - 20 * 60_000))}.
7. Some tools are switched off here, such as running commands, VN Video Editor, uploading a picture, signing in to Flow and clearing a block. If one is needed, say on the phone what to do at the computer, then finish. If you could not look inside a clip yourself, say so when you send it.
8. At the end, call pause_project and send a short summary: what was finished, the credits used, and what comes next${at ? ` in the next session at ${show(at)}` : ''}.`;

/** The guide files of the two skills. When the skills are linked into the user's own Claude folder, both the link and the real folder must be allowed. */
export const guides = (claudeDir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')) => ['video-pipeline', 'video-script'].flatMap((name) => {
  const link = join(claudeDir, 'skills', name), real = existsSync(link) ? realpathSync(link) : link;
  return [...new Set([link, real])].map((d) => `Read(/${d}/**)`);
});

export const claudeArgs = (text: string, window = false) => [...(window ? [] : ['-p']), text, '--name', 'Daily video session', '--permission-mode', 'dontAsk',
  '--strict-mcp-config', '--mcp-config', '.mcp.json', '--tools', 'Read,Edit,Write,Skill,ToolSearch',
  '--allowedTools', ...ALLOWED, ...guides(), '--disallowedTools', ...REFUSED, ...(window ? [] : ['--output-format', 'stream-json', '--verbose'])];

// ---------------------------------------------------------------- one session

const note = (m: string) => { appendFileSync(LOG, `${day(new Date())} ${clock(new Date())} ${m}\n`); console.log(m); };

/** After waking up, a computer needs a moment to be online again. */
const online = async (token: string) => {
  for (let i = 0; ; i++) {
    try { await new Telegram(token).call('getMe'); return; } catch (e) {
      if (!(e as Error).message.startsWith('offline') || i >= 20) throw e;
      await sleep(15_000);
    }
  }
};

type Result = {ok: boolean; text: string; refused: string[]; session?: string};
export const readResult = (jsonl: string): Result => {
  const r: Result = {ok: false, text: '', refused: []};
  for (const line of jsonl.split('\n')) {
    let e: {type?: string; is_error?: boolean; result?: string; session_id?: string; permission_denials?: {tool_name: string}[]};
    try { e = JSON.parse(line); } catch { continue; }
    if (e?.session_id) r.session = e.session_id;
    if (e?.type === 'result') { r.ok = !e.is_error; r.text = String(e.result ?? ''); r.refused = [...new Set((e.permission_denials ?? []).map((d) => d.tool_name))]; }
  }
  return r;
};

const KEPT = ['CLAUDE_CONFIG_DIR', 'DAILY_CREDIT_LIMIT', 'PAUSE_SECONDS'];
const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
/** A file that Terminal opens in a window of its own. It carries the settings along, because Terminal does not know them. */
export const windowScript = (at: string, env: NodeJS.ProcessEnv, root = ROOT, node = process.execPath) => `#!/bin/sh
${['PATH', 'CLAUDE_BIN', ...KEPT].filter((k) => env[k]).map((k) => `export ${k}=${quote(env[k]!)}`).join('\n')}
cd ${quote(root)} && exec ${quote(node)} --no-warnings src/schedule.ts run ${quote(at)} here
`;
const openWindow = (at: string) => {
  mkdirSync(LOGS, {recursive: true});
  const file = join(LOGS, 'daily.command'); writeFileSync(file, windowScript(at, process.env)); chmodSync(file, 0o700);
  execFileSync('open', [file]);
};

const session = async (at?: Time, window = false) => {
  mkdirSync(LOGS, {recursive: true});
  // Keeps the Mac awake from now until this program ends, also while it waits to be online.
  if (process.platform === 'darwin') spawn('caffeinate', ['-i', '-w', String(process.pid)], {stdio: 'ignore'}).on('error', () => {}).unref();
  const phone = loadPhone(PHONE);
  if (!phone) return note('Not started: the phone is not set up. Run "npm run telegram".');
  try { await online(phone.token); } catch (e) { return note(`Not started: ${(e as Error).message}`); }
  const tell = (m: string) => new Phone(phone, PROJECTS).send(m).catch((e: Error) => note(`Could not write to the phone: ${e.message}`));
  const now = new Date(), why = reasonToSkip({now, at, openSession: new Store(DATA).holder()});
  if (why) { note(`Skipped: ${why}.`); await tell(`Today's video session did not start, because ${why}.`); return; }

  const end = new Date(now.getTime() + LONGEST * 60_000), record = join(LOGS, `daily-${day(now)}-${clock(now).replace(':', '')}.jsonl`);
  for (const old of readdirSync(LOGS).filter((f) => /^daily-.*\.jsonl$/.test(f)).sort().slice(0, -(KEEP - 1))) rmSync(join(LOGS, old));
  const out = window ? undefined : openSync(record, 'w', 0o600);
  note(`Started. It ends by ${clock(end)}.`);
  const child = spawn(process.env.CLAUDE_BIN ?? 'claude', claudeArgs(prompt(end, at, window), window), {cwd: ROOT, stdio: out === undefined ? 'inherit' : ['ignore', out, out],
    env: {...process.env, CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS: '0', CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT: '0'}}); // a question may wait for hours
  let closed = false;
  const watch = setInterval(() => { // by the clock, so time asleep counts too
    if (Date.now() < end.getTime()) return;
    if (!closed) { closed = true; child.kill('SIGTERM'); } else if (Date.now() > end.getTime() + 60_000) child.kill('SIGKILL');
  }, 15_000);
  const code = await new Promise<number | null>((done) => { child.on('error', (e) => { note(`Claude could not start: ${e.message}`); done(-1); }); child.on('exit', done); });
  clearInterval(watch);

  const r: Result = window ? {ok: true, text: '', refused: []} : readResult(readFileSync(record, 'utf8')), ok = code === 0 && r.ok;
  note(`${ok ? 'Finished' : closed ? 'Closed at the time limit' : `Failed (exit ${code}): ${r.text.slice(0, 300)}`}.${r.refused.length ? ` Refused tools: ${r.refused.join(', ')}.` : ''}${r.session ? ` To read it: claude --resume ${r.session}` : ''}`);
  if (closed) await tell('Today\'s video session reached its time limit and was closed. Your work is saved.');
  else if (!ok) await tell(`Today's video session stopped because of a problem${r.text ? `: ${r.text.slice(0, 300)}` : ''}. Your work is saved. Details are in logs/daily.log on your computer.`);
};

// ---------------------------------------------------------------- turning it on and off

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const plist = (at: Time, args: string[], env: Record<string, string>, log: string) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key><array>${args.map((a) => `<string>${xml(a)}</string>`).join('')}</array>
  <key>EnvironmentVariables</key><dict>${Object.entries(env).map(([k, v]) => `<key>${k}</key><string>${xml(v)}</string>`).join('')}</dict>
  <key>StartCalendarInterval</key><dict><key>Hour</key><integer>${at.hour}</integer><key>Minute</key><integer>${at.minute}</integer></dict>
  <key>StandardOutPath</key><string>${xml(log)}</string>
  <key>StandardErrorPath</key><string>${xml(log)}</string>
</dict>
</plist>
`;
const onPath = (name: string) => (process.env.PATH ?? '').split(delimiter).map((d) => join(d, name)).find((p) => { try { accessSync(p, constants.X_OK); return true; } catch { return false; } });
const launchctl = (...a: string[]) => execFileSync('launchctl', a, {stdio: ['ignore', 'pipe', 'pipe']}).toString();
const target = () => `gui/${process.getuid!()}`;
const loaded = () => { try { launchctl('print', `${target()}/${LABEL}`); return true; } catch { return false; } };
const off = () => { try { launchctl('bootout', `${target()}/${LABEL}`); } catch { /* it was not on */ } rmSync(PLIST, {force: true}); };

/** What was set last time, so that changing only the time does not move the session to another Claude account. */
export const kept = (file: string): Record<string, string> => (existsSync(file) ? JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', file]).toString()).EnvironmentVariables ?? {} : {});

const on = (at: Time, where: string) => {
  if (!['', 'window', 'hidden'].includes(where)) throw new Error('After the time, give "window" or "hidden", or nothing to keep it as it is.');
  const claude = onPath('claude');
  if (!claude) throw new Error('Claude Code was not found. Install it, then try again.');
  if (!loadPhone(PHONE)) throw new Error('The phone is not set up yet. Run "npm run telegram" first.');
  const env: Record<string, string> = {CLAUDE_BIN: claude, PATH: [...new Set([dirname(process.execPath), dirname(claude), '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'])].join(':')};
  const before = kept(PLIST);
  for (const k of KEPT) { const v = process.env[k] || before[k]; if (v) env[k] = v; }
  if (where ? where === 'window' : before.DAILY_WINDOW) env.DAILY_WINDOW = '1';
  mkdirSync(LOGS, {recursive: true}); mkdirSync(dirname(PLIST), {recursive: true});
  off();
  writeFileSync(PLIST, plist(at, [process.execPath, '--no-warnings', join(ROOT, 'src', 'schedule.ts'), 'run', show(at)], env, join(LOGS, 'daily.out')));
  launchctl('bootstrap', target(), PLIST);
  console.log(`On: every day at ${show(at)}, ${env.DAILY_WINDOW ? 'in a Terminal window' : 'hidden'}. Questions will come to your phone.\nClaude account folder: ${env.CLAUDE_CONFIG_DIR ?? 'the default'}\nThe computer must be on and awake. If it wakes up to ${LATEST_START / 60} hours late, the session starts then; after that it is skipped.${env.DAILY_WINDOW ? '\nIf you have not done it yet: run "claude" once in this folder, say that you trust it, and close it. Otherwise the window waits at that question.' : ''}`);
};
const status = () => {
  const at = existsSync(PLIST) ? /<string>run<\/string><string>([\d:]+)</.exec(readFileSync(PLIST, 'utf8'))?.[1] : undefined;
  console.log(at && loaded() ? `On: every day at ${at}, ${kept(PLIST).DAILY_WINDOW ? 'in a Terminal window' : 'hidden'}.` : 'Off. Turn it on with: npm run schedule -- 20:00');
  if (existsSync(LOG)) console.log(`\nLast sessions:\n${readFileSync(LOG, 'utf8').trim().split('\n').slice(-8).join('\n')}`);
};

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [what = '', time = '', here = ''] = process.argv.slice(2);
  try {
    if (what === 'run' && process.env.DAILY_WINDOW && !here) openWindow(time);
    else if (what === 'run') await session(parseTime(time), here === 'here').catch((e: Error) => note(`Failed: ${e.message}`));
    else if (process.platform !== 'darwin') throw new Error('Only a Mac can be set up from here. On Linux, let cron run "npm run daily" at the time you want.');
    else if (!what) status();
    else if (what === 'off') { off(); console.log('Off. Nothing will start by itself.'); }
    else { const at = parseTime(what); if (!at) throw new Error('Give a time such as 20:00, or "off".'); on(at, time); }
  } catch (e) { console.error((e as Error).message); process.exitCode = 1; }
}
