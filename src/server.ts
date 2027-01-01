import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
import {z} from 'zod';
import {DATA, dailyLimit, LOGS, PHONE, PROJECTS} from './config.ts';
import {checkVideo, Flow} from './flow.ts';
import {clock, Inbox, type News} from './inbox.ts';
import {openLogin} from './login.ts';
import {loadPhone, Phone} from './phone.ts';
import {Blocked, explain, Runner} from './runner.ts';
import {FINISHED, log, Store, type Job, type Mail, type Question, type Spec, type VideoSpec} from './store.ts';
import {Gate, LANGUAGES, Studio} from './studio.ts';
import {slug, suggest, voiceName, VOICES} from './voices.ts';

const store = new Store(DATA, PROJECTS, LOGS);
const flow = new Flow();
const runner = new Runner(store, flow);
const studio = new Studio(PROJECTS, store);
runner.onIdle = () => flow.startIdle();
let other = store.lock();
/** What came in from the phone and has not been told to Claude yet. It goes along with the next result, whatever tool that is. */
let mail: Mail = {};
/** After taking over from an earlier session: its jobs, and the phone messages it never got to. */
const inherit = () => { runner.recover(); mail = Object.fromEntries(Object.entries(store.mail).map(([k, v]) => [k, v.map((x) => ({...x, earlier_session: true}))])); };
if (!other) inherit();
/** Looks again on every call: the server that held the lock may only have been closing, and two that start together must agree on one. */
const busy = () => {
  const before = other;
  other = store.lock();
  if (before && !other) { log(`server ${before} is gone, so ${process.pid} takes over`); inherit(); }
  return other;
};

const view = (j: Job) => ({
  id: j.id, asset: j.asset, state: j.state, kind: j.spec.kind, credits: j.credits, balance_after: j.balanceAfter, file: j.file, flow_url: j.editUrl, error: j.error,
  starts_at: runner.next?.id === j.id ? `${runner.next.at.toLocaleTimeString('en-GB')}, after a short break` : undefined,
  next: j.state === 'needs_user' ? (j.submittedAt ? 'Fix the problem, then resume_job. It will not generate again.' : 'Nothing was charged. Fix the problem, then resume_job; or cancel_job and make it again with other settings.') : undefined,
});
const ok = (v: unknown) => ({content: [{type: 'text' as const, text: JSON.stringify(v, null, 1)}]});
const hasMail = () => Object.keys(mail).length > 0;
/** Not to a call that was given up: nobody would read it. */
const deliver = (v: unknown, signal?: AbortSignal) => {
  if (other || signal?.aborted || !hasMail()) return v;
  const from_phone = mail; store.mail = mail = {};
  return v && typeof v === 'object' && !Array.isArray(v) ? {...v, from_phone} : {result: v, from_phone};
};
const tool = <A,>(fn: (a: A) => Promise<unknown>) => async (a: A, {signal}: {signal?: AbortSignal} = {}) => {
  try {
    if (busy()) throw new Error(`Another flow-studio server (process ${other}) is running. Use that Claude session, or close it and try again.`);
    return ok(deliver(await fn(a), signal));
  } catch (e) {
    if (e instanceof Blocked) store.setHalt(e.message);
    if (!(e instanceof Gate)) log(`tool error ${e}`);
    return {...ok(deliver(e instanceof Gate ? {not_yet: e.message} : {error: explain(e as Error)}, signal)), isError: true};
  } finally { attend(); } // also after the very first question
};
const notHalted = () => { const h = store.halt; if (h) throw new Error(`Paused since ${h.at}: ${h.reason}. The user must check Flow by hand, then call clear_block.`); };
const start = (spec: Spec, max: number, name: string, key?: string, over?: string) => {
  notHalted();
  const old = key ? store.byKey(key) : undefined;
  if (old) return {...view(old), note: 'This take already exists, so no new one was started.'};
  const job = store.create({...spec, prompt: spec.prompt.replace(/\s+/g, ' ').trim()}, max, name, key, over);
  runner.enqueue(job.id);
  return view(job);
};
/** Ask before the daily limit is passed, not after the browser has been opened for nothing. */
const fits = (credits: number, over?: string) => {
  const used = store.spentToday(), waiting = store.waiting(), limit = dailyLimit();
  if (over) log(`above the daily limit, agreed: ${over}`);
  else if (credits && used + waiting + credits > limit) throw new Gate(`This may use ${credits} credits. With ${used} used today${waiting ? ` and ${waiting} waiting` : ''}, that is ${used + waiting + credits}, above the daily limit of ${limit}. Give the user these numbers. If they agree to go above it for this clip, call again with their words in over_limit_ok.`);
};
const overOk = z.string().min(1).optional().describe('Only when this clip goes above the daily limit and the user agreed to that: their own words. Covers this clip only');
const today = () => ({credits_spent_today: store.spentToday(), daily_limit: dailyLimit(), left_today: Math.max(0, dailyLimit() - store.spentToday()), flow_block: store.halt});

const server = new McpServer({name: 'flow-studio', version: '0.4.0'}, {instructions:
  'Makes videos in the user\'s own Google Flow account, one job at a time, in a visible browser. Work is organised as project > video > part > shot. '
  + 'Call project_status first: it says what comes next and what is waiting for the user. The video-pipeline skill explains the steps. '
  + 'Never record an approval with decide unless the user gave it, or phone_wait reported it under chosen_without_an_answer. '
  + 'An approval that is open on the phone does not stop other work: "ready" lists everything that can go on. '
  + 'Never retry a job by making a new one: use resume_job, which cannot charge twice. '
  + 'If Flow reports a block, stop and tell the user. Only the user may decide to call clear_block.'});

let line: {key: string; phone: Phone; inbox: Inbox} | undefined;
const closing = new AbortController();
const phoneName = () => { const c = loadPhone(PHONE); return c ? `ready, through @${c.bot}` : 'not set up'; };
/** Read each time, so the user can set up or change the bot while Claude is running. */
const onPhone = () => {
  const c = loadPhone(PHONE);
  if (!c) throw new Gate('The phone is not set up. The user runs "npm run telegram" in their own terminal; never ask them for the token.');
  const key = `${c.token}${c.chat}`;
  if (line?.key !== key) { const phone = new Phone(c, PROJECTS); line = {key, phone, inbox: new Inbox(store, phone)}; }
  return line;
};

/** Only when the phone is in use, now or in an earlier session. */
const box = () => (loadPhone(PHONE) && (line || store.questions.length) ? onPhone().inbox : undefined);
/** Reopen what an answer had settled. An answer that was replaced since then is left alone. */
const takeBack = (id: string) => {
  const all = store.questions, q = all.find((x) => x.id === id);
  if (!q?.project) return {note: 'The user pressed Undo on an answer that is no longer on record. Ask which one they mean.'};
  const p = q.project, about = q.text.slice(0, 200);
  try {
    const approvals = studio.state(p).approvals, from = (t: string) => { const at = approvals[t]?.at; return at && at > q.at && !all.some((x) => x.project === p && x.targets.includes(t) && x.at > q.at && at > x.at); };
    const [open, rest] = [q.targets.filter(from), q.targets.filter((t) => !from(t))];
    return {about, undone: open.map((t) => studio.undo(p, t, 'pressed Undo on the phone')), ...(rest.length ? {not_undone: rest, note: 'No approval from that answer was found for these. If you have not recorded it yet, do not record it. Ask again.'} : {})};
  } catch (e) { return {about, problem: (e as Error).message, note: 'The user took this answer back. Ask again.'}; }
};
/** Carry out every Undo at once, and keep the rest for the next result. */
const keep = (n: News) => {
  const unread = mail.messages, put = (k: string, v: object[]) => { if (v.length) mail[k] = [...(mail[k] ?? []), ...v]; };
  put('answers', n.answers); put('chosen_without_an_answer', n.chosen); put('taken_back', n.undo.map(takeBack)); put('messages', n.messages); put('ask_again', n.expired);
  for (const k of ['answers', 'chosen_without_an_answer']) if (mail[k]) { mail[k] = mail[k].filter((a) => !n.undo.includes((a as {question: string}).question)); if (!mail[k].length) delete mail[k]; } // taken back before Claude heard of it
  if (hasMail()) store.mail = mail;
  if (n.messages.length || n.undo.length) stopAt = Date.now();
  if (n.messages.length && !unread && !near) void line?.phone.send('Got it. I\'m in the middle of something and will read this at the next step.').catch(() => {});
};
/**
 * The only reader of the chat. It begins with the first call and goes on between calls, so the phone gets its tick at once, however long Claude is busy.
 * `wanted` and `done` count looks that somebody waits for. `near` counts calls that hand over the news within seconds. `stopAt` is when the user last wrote or took something back.
 */
let reading = false, first = 0, wanted = 0, done = 0, near = 0, stopAt = 0, cut = new AbortController(), trouble: Error | undefined;
const attend = async () => {
  if (reading || other) return;
  reading = true; first = ++wanted;
  try {
    for (let pause = 1000; !closing.signal.aborted && !busy() && box();) {
      const now = wanted; cut = new AbortController();
      try { const n = await box()!.collect({minutes: now > done ? 0 : 60, signal: closing.signal, cut: cut.signal}); trouble = undefined; pause = 1000; if (n) keep(n); } catch (e) {
        if (trouble?.message !== (e as Error).message) log(`phone: ${e}`);
        trouble = e as Error;
      }
      done = now;
      if (trouble) { await sleep(pause, undefined, {signal: cut.signal}).catch(() => {}); pause = Math.min(pause * 2, 60_000); }
    }
  } catch (e) { log(`phone: ${e}`); } finally { reading = false; }
};
/** Be up to date with the chat. The open look is trusted, because Telegram needs about 5 seconds to answer a new one that cuts it off. `fresh` does that all the same. */
const gather = async (fresh = false) => {
  attend();
  if (!reading) return;
  const want = done >= first && (fresh || trouble) ? ++wanted : first;
  if (want > first) cut.abort();
  near++;
  try { for (const end = Date.now() + 30_000; reading && (done < want || box()?.sorting) && Date.now() < end;) await sleep(50); } finally { near--; }
};
/** Before anything is started: a user who just noticed a mistake must not pay for it. Ordinary answers do not stop other work. */
const listen = async (fresh = true) => {
  const from = Date.now(); await gather(fresh);
  if (mail.messages || mail.taken_back || stopAt >= from) throw new Gate('Nothing was started, because the user has written or taken something back: see from_phone. Deal with that first. If this still applies afterwards, call again.');
};
/** Questions the user can still answer, and answers that no decide has followed, for example because the session was cut off. */
const questions = (p: string) => {
  const all = store.questions.filter((q) => q.project === p), log = studio.state(p).log, view = (q: Question) => ({question: q.id, about: q.text.split('\n')[0].slice(0, 120), settles: q.targets, answer: q.answer, asked: clock(new Date(q.at)), goes_with_recommendation_at: q.state === 'open' && q.choose_at ? clock(new Date(q.choose_at)) : undefined});
  const loose = all.filter((q, i) => ['answered', 'chosen'].includes(q.state) && q.targets.some((t) => !log.some((l) => l.target === t && l.at > q.at) && !all.slice(i + 1).some((x) => x.targets.includes(t))));
  return {open_on_phone: all.filter((q) => q.state === 'open').map(view), ...(loose.length ? {answered_but_not_recorded: loose.map((q) => ({...view(q), without_an_answer: q.state === 'chosen' || undefined}))} : {})};
};
const autoState = () => { const a = store.autoChoose; return a.on ? `on, after ${a.minutes} minutes` : 'off'; };

const project = z.string().min(1).describe('Project folder name, from project_status');
const target = z.string().describe('What it is for: cast/<Name>/look, cast/<Name>/voice, <video>/outline, <video>/<part>/script, <video>/<part>/shots, <video>/<part>/<shot>/<image slot>, <video>/<part>/<shot>/clip-<language or all>, <video>/<part>/edit, <video>/final');
const read = {readOnlyHint: true};

// ---------------------------------------------------------------- planning: free, no browser

server.registerTool('project_status', {description: 'Start here. The next step, everything that is ready to go on with, what is waiting for the user, progress per part, and credits left today. Without a project, lists all projects. Free, no browser.', inputSchema: {project: project.optional()}},
  tool(async (a) => (await gather(), a.project) ? (studio.writeProgress(a.project!), {...studio.overview(a.project!), ...today(), phone: phoneName(), auto_choose: autoState(), ...questions(a.project!)}) : {projects: studio.names().map((p) => { const o = studio.overview(p); return {project: p, title: o.title, next: o.next.step, paused: o.paused}; }), ...today()}));
server.registerTool('start_project', {description: 'Create the folder for a new project after the user has answered the setup questions. A project is a series or topic whose videos share characters, voices and style. Free.',
  inputSchema: {title: z.string().min(2).max(60), folder: z.string().optional().describe('Short folder name; made from the title if left out'), flow_project: z.string().min(3).max(60).optional().describe('Name of the project in Google Flow; the title if left out'),
    style: z.string().min(10).max(400).describe('Visual style, added to every image and character clip, any style, for example "clean product photography, soft daylight", "claymation, chunky shapes, bright colours" or "2D hand-painted anime, bold ink lines"'), languages: z.array(z.enum(Object.keys(LANGUAGES) as [string, ...string[]])).min(1).max(4).describe('Speech languages; talking clips are made once per language'),
    aspect: z.enum(['9:16', '16:9']), also_vertical: z.boolean().optional().describe('With 16:9 only: frame every shot so that it can also be cut to 9:16, and ask for the shape when the clips are joined'), resolution: z.enum(['360p', '720p']).default('720p'), audience: z.string().optional(), notes: z.string().optional()}},
  tool(async ({folder, flow_project, ...a}) => { const p = studio.createProject({...a, flow_project: flow_project ?? a.title}, folder); return {folder: studio.dir(p), ...studio.overview(p)}; }));
server.registerTool('add_video', {description: 'Add a video to a project and split it into parts with their own folders. Returns a rough credit plan to show the user. Free.',
  inputSchema: {project, title: z.string().min(2).max(80), folder: z.string().optional(), seconds: z.number().int().min(5).max(3600), part_seconds: z.number().int().min(5).max(300).default(90).describe('Target length of each part'), goal: z.string().optional()}},
  tool(async (a) => { const r = studio.addVideo(a.project, {...a, name: a.folder}); return {...r, folder: studio.dir(a.project, 'videos', r.video), days_at_daily_limit: Math.ceil(r.plan.credits / dailyLimit()), next: studio.next(a.project)}; }));
server.registerTool('change_video', {description: 'Change the title, length or parts of an existing video, and get a new credit plan. Give either seconds (split evenly) or the full list of parts. Free.',
  inputSchema: {project, video: z.string(), title: z.string().min(2).max(80).optional(), seconds: z.number().int().min(5).max(3600).optional(), part_seconds: z.number().int().min(5).max(300).optional(), parts: z.array(z.object({title: z.string().min(1), seconds: z.number().int().min(5).max(300)})).min(1).max(40).optional()}},
  tool(async ({project: p, video, ...a}) => { const r = studio.changeVideo(p, video, a); return {...r, days_at_daily_limit: Math.ceil(r.plan.credits / dailyLimit()), next: studio.next(p)}; }));
server.registerTool('check_part', {description: 'Check a part\'s shots.json before any credits are spent: names, languages, speech that fits, Flow\'s limits, lengths and credits per shot. Run after every edit. Free.', annotations: read, inputSchema: {project, video: z.string(), part: z.string()}},
  tool(async (a) => studio.check(a.project, a.video, a.part)));
server.registerTool('decide', {description: 'Record a decision. Call only after the user has actually answered, and quote them in user_said. The one exception is a target that came back under chosen_without_an_answer: give no_reply instead of user_said. To confirm such a choice later, approve it with the user\'s words and no choice. "redo" asks for a new take. "undo" takes an approval back without making anything new, so the user can choose again; it tells you what was built on it. An approval stops counting if the thing it covered is changed later. Returns the next step.',
  inputSchema: {project, target, decision: z.enum(['approve', 'redo', 'undo']), user_said: z.string().min(1).optional().describe('The user\'s own words'), no_reply: z.literal(true).optional().describe('Only for a target reported under chosen_without_an_answer'), choice: z.string().optional().describe('Option number for images, or base voice name for a voice'), asset: z.string().optional().describe('Approve an image that is already in Flow, such as an upload, by its asset name')}},
  tool(async (a) => {
    if (Boolean(a.user_said) === Boolean(a.no_reply)) throw new Gate('Give the user\'s own words in user_said. Only for something reported under chosen_without_an_answer, give no_reply instead.');
    const q = store.questions.findLast((x) => x.project === a.project && x.targets.includes(a.target));
    const since = q && studio.state(a.project).log.some((l) => l.target === a.target && l.at > q.at); // recorded, taken back or redone after that question
    if (a.no_reply && (q?.state !== 'chosen' || since || a.decision !== 'approve')) throw new Gate(`No question about ${a.target} ran out of time, so only the user can decide it.`);
    if (a.no_reply && a.choice && /^\d$/.test(q!.answer ?? '') && a.choice !== q!.answer) throw new Gate(`The user was told that ${q!.answer} is taken, not ${a.choice}.`);
    const r = studio.decide(a.project, a.target, a.decision, a.user_said ?? '(no answer in time)', {choice: a.choice, asset: a.asset, auto: a.no_reply});
    if (a.user_said && a.decision !== 'undo') await box()?.decided(a.project, a.target, a.user_said);
    return {...r, ready: studio.ready(a.project)};
  }));
server.registerTool('edit_kit', {description: 'Everything needed to edit one approved part in one language: clips and stills in order with start times and files, on-screen text, sound notes, the channel logo, and a caption file (.srt) with the exact script lines. Free.',
  inputSchema: {project, video: z.string(), part: z.string(), language: z.enum(Object.keys(LANGUAGES) as [string, ...string[]])}},
  tool(async (a) => studio.editKit(a.project, a.video, a.part, a.language)));
server.registerTool('set_logo', {description: 'Save the user\'s channel logo, which goes into the edit of every project, or note that they want none. Only with a picture they gave you for this: one sent from the phone (its path is in from_phone) or one inside the projects folder. Replaces the old logo. Free.',
  inputSchema: {picture: z.string().optional().describe('Full path of the picture'), none: z.literal(true).optional().describe('The user wants no logo')}},
  tool(async (a) => { if (Boolean(a.picture) === Boolean(a.none)) throw new Gate('Give either picture or none.'); return {logo: studio.setLogo(a.picture)}; }));
server.registerTool('pause_project', {description: 'Note that the user wants to stop here. The next decision clears it.', inputSchema: {project, note: z.string().min(1), continue_on: z.string().optional().describe('Date or time to continue, in the user\'s words')}},
  tool(async (a) => studio.pause(a.project, a.note, a.continue_on)));
server.registerTool('suggest_voices', {description: 'Rank Flow\'s built-in voices for a cast member from the "voice" in cast.json, avoiding ones already used. Based on Flow\'s labels only, so audition the best ones. Free, no browser.', annotations: read,
  inputSchema: {project, name: z.string(), count: z.number().int().min(1).max(10).default(4)}},
  tool(async (a) => { const v = studio.member(a.project, a.name).voice; if (!v) throw new Gate(`${a.name} has no "voice" in cast.json`);
    const used = Object.entries(studio.state(a.project).approvals).filter(([t]) => t.endsWith('/voice') && t !== `cast/${a.name}/voice`).flatMap(([, x]) => x.choice ?? []);
    return suggest(v.gender, v.traits, v.pitch, used).slice(0, a.count).map(({name, why}) => ({base: name, why})); }));

// ---------------------------------------------------------------- making things

server.registerTool('connect_flow_project', {description: 'Make sure the project exists in Google Flow, creating it if needed. Free.', inputSchema: {project}},
  tool(async (a) => { notHalted(); const n = studio.project(a.project).flow_project; return runner.exclusive(async () => {
    const url = (await flow.projects())[n] ?? await flow.createProject(n);
    studio.change(a.project, (s) => { s.flow_ready = true; });
    return {flow_project: n, flow_url: url, next: studio.next(a.project)};
  }); }));
server.registerTool('make_images', {description: 'Make the image(s) for a cast look or a shot, using the prompt already written in cast.json or shots.json. Normally 0 credits. Returns jobs; poll get_job.',
  inputSchema: {project, target, options: z.number().int().min(1).max(4).optional().describe('How many to choose from. 2 for cast looks, 1 for shots if left out')}},
  tool(async (a) => { await listen(); const r = studio.imageRequest(a.project, a.target); const n = a.options ?? (a.target.startsWith('cast/') ? 2 : 1);
    return Array.from({length: n}, (_, i) => ({option: i + 1, ...start(r.spec, 0, `${r.label} ${i + 1}`, studio.jobKey(a.project, a.target, r.hash, i + 1))})); }));
server.registerTool('make_clip', {description: 'Make one clip of an approved shot, using the prompt, images and settings already in shots.json. Costs credits. Refuses if the shot list, its images or its characters are not approved. Returns a job.',
  inputSchema: {project, target, max_credits: z.number().int().min(0).optional().describe('Most credits it may use; the estimate if left out'), over_limit_ok: overOk}},
  tool(async (a) => { await listen(); const r = studio.clipRequest(a.project, a.target), key = studio.jobKey(a.project, a.target, r.hash, 1), max = a.max_credits ?? r.estimate;
    if (!store.byKey(key)) {
      const [v, part] = a.target.split('/'), guesses = studio.unconfirmed(a.project, v, part);
      if (guesses.length) throw new Gate(`No credits yet: these were chosen without an answer from the user: ${guesses.join(', ')}. Show them, ask the user to confirm, and record each with decide.`);
      fits(max, a.over_limit_ok);
    }
    return start(r.spec, max, r.label, key, a.over_limit_ok); }));
server.registerTool('audition_voices', {description: 'Record the cast member\'s sample line in up to 4 built-in voices and save WAV files for the user to compare. About 20 seconds each. Free, saves nothing in Flow.',
  inputSchema: {project, name: z.string(), bases: z.array(z.enum(VOICES.map((x) => x.name) as [string, ...string[]])).min(1).max(4)}},
  tool(async (a) => { notHalted(); const v = studio.member(a.project, a.name).voice; if (!v) throw new Gate(`${a.name} has no "voice" in cast.json`);
    const out: {base: string; file: string}[] = [], fp = studio.project(a.project).flow_project;
    for (const base of a.bases) out.push({base, file: await runner.exclusive(() => flow.audition(fp, base, v.performance, v.line, studio.voiceSample(a.project, a.name, base)))});
    return out; }));
server.registerTool('create_character', {description: 'Set up an approved cast member in Flow under the exact script name: saves the chosen voice as <name>-voice, then joins look, voice and personality. Safe to call again if interrupted. Free.',
  inputSchema: {project, name: z.string(), replaced_in_flow: z.boolean().default(false).describe('True only after the user has moved the old character of this name to the bin in Flow, because its approved look changed')}},
  tool(async (a) => { await listen(); const c = studio.member(a.project, a.name), fp = studio.project(a.project).flow_project, look = studio.look(a.project, a.name), voice = studio.voice(a.project, a.name);
    if (c.kind === 'place' || c.kind === 'object') throw new Gate(`${c.name} is ${c.kind === 'place' ? 'a place' : 'an object'}; it only needs an approved look`);
    if (c.kind === 'character' && !look?.asset) throw new Gate(`The look of ${c.name} is not approved yet`);
    if (c.voice && !voice?.choice) throw new Gate(`The voice of ${c.name} is not approved yet`);
    const guesses = studio.guessedCast(a.project, a.name);
    if (guesses.length) throw new Gate(`The ${guesses.join(' and ')} of ${c.name} was chosen without an answer. What is made from it in Flow can only be replaced by hand, so ask the user to confirm it first.`);
    notHalted();
    return runner.exclusive(async () => {
      let saved: string | undefined;
      if (c.voice) {
        const {performance, line} = c.voice, base = voice!.choice!;
        const mine = () => Object.values(studio.state(a.project).voices).find((v) => v.character === c.name && v.base === base && v.performance === performance);
        let v = mine();
        if (!v?.saved) {
          for (let n = 1; !v; n++) { // a changed voice gets a new number, because Flow keeps the old one
            const name = voiceName(c.name) + (n > 1 ? `-${n}` : '');
            if (!studio.state(a.project).voices[name] && !(await flow.hasVoice(fp, name))) v = {name, character: c.name, style: 'voice', base, performance, line, saved: false};
          }
          const fresh = v, file = join(studio.dir(a.project, 'voices'), `${fresh.name}.wav`);
          const kept = Boolean(studio.state(a.project).voices[fresh.name]) && await flow.hasVoice(fp, fresh.name); // saved by an interrupted call
          studio.change(a.project, (s) => { s.voices[fresh.name] = fresh; });
          if (!kept) await flow.saveVoice(fp, fresh, file);
          studio.change(a.project, (s) => { s.voices[fresh.name] = {...fresh, sample: `voices/${fresh.name}.wav`, saved: true}; });
        }
        saved = v.name;
      }
      if (c.kind === 'narrator') studio.change(a.project, (s) => { s.characters[c.name] = {voice: saved, ready: true}; });
      else {
        const known = studio.state(a.project).characters[c.name], old = a.replaced_in_flow && known?.image !== look!.asset ? undefined : known;
        if (old?.image && old.image !== look!.asset) throw new Gate(`${c.name}'s approved look changed. Ask the user to move the old "${c.name}" character to the bin in Flow, then call again with replaced_in_flow.`);
        const m = {name: c.name, image: look!.asset!, personality: c.personality, voice: saved, url: old?.url};
        const keep = (url: string, ready: boolean) => studio.change(a.project, (s) => { s.characters[c.name] = {url, ready, image: m.image, voice: saved}; });
        keep(await flow.character(fp, m, (url) => keep(url, false)), true);
      }
      return {name: c.name, voice: saved, next: studio.next(a.project)};
    }); }));
server.registerTool('upload_image', {description: 'Upload one local image the user asked for, to use as a look (then decide with asset). If Flow shows its "Rights to use this image" agreement, this waits up to 10 minutes for the user to answer it in the browser, so tell them first. Free.',
  inputSchema: {project, path: z.string().describe('Absolute path of a PNG, JPG or WEBP file'), name: z.string().min(2).max(24).describe('Asset name to use in Flow')}},
  tool(async (a) => { notHalted(); const asset = await runner.exclusive(() => flow.upload(studio.project(a.project).flow_project, a.path, slug(a.name) || 'upload', () => log('waiting for the user to answer the upload agreement')));
    return {asset, file: studio.keepUpload(a.project, a.path, asset)}; }));

// ---------------------------------------------------------------- experiments outside the shot list

const name = z.string().min(1).describe('Short name for the asset and file');
const refs = z.array(z.string()).max(6).default([]).describe('Asset or character names in the Flow project');
server.registerTool('test_image', {description: 'One free-form image for experiments such as style tests. Saved in the project\'s tests folder. For the real video use make_images. Normally 0 credits.',
  inputSchema: {project, name, prompt: z.string().min(3), aspect: z.enum(['16:9', '4:3', '1:1', '3:4', '9:16']).default('9:16'), references: refs}},
  tool(async (a) => (await listen(), start({kind: 'image', project: studio.project(a.project).flow_project, prompt: a.prompt, aspect: a.aspect, resolution: '2k', references: a.references, folder: `${a.project}/tests`}, 0, a.name))));
server.registerTool('test_clip', {description: 'One free-form clip for experiments. Costs credits, so the user must agree first; quote them in user_said. For the real video use make_clip. veo-lite: 8s, 720p, about 10 credits. omni: 3-15s, about 3 credits/s at 720p or 1 at 360p.',
  inputSchema: {project, name, prompt: z.string().min(3), model: z.enum(['veo-lite', 'omni']), seconds: z.number().int().default(8), resolution: z.enum(['360p', '720p']).default('720p'), aspect: z.enum(['9:16', '16:9']).default('9:16'),
    start_image: z.string().optional(), end_image: z.string().optional(), references: refs, max_credits: z.number().int().min(0), user_said: z.string().min(1).describe('The user\'s own words agreeing to this clip'), over_limit_ok: overOk}},
  tool(async (a) => {
    const spec: VideoSpec = {kind: 'video', project: studio.project(a.project).flow_project, prompt: a.prompt, aspect: a.aspect, model: a.model, resolution: a.resolution, seconds: a.seconds, startImage: a.start_image, endImage: a.end_image, references: a.references, folder: `${a.project}/tests`};
    const bad = checkVideo(spec);
    if (bad) throw new Error(bad);
    await listen(); fits(a.max_credits, a.over_limit_ok);
    log(`test clip agreed: ${a.user_said}`);
    return start(spec, a.max_credits, a.name, undefined, a.over_limit_ok);
  }));

// ---------------------------------------------------------------- jobs and account

server.registerTool('get_job', {description: 'Job state, optionally waiting up to 50 seconds for it to finish. A queued job starts after a short random break, shown in starts_at. from_phone holds what the user sent meanwhile: deal with it at once.', inputSchema: {id: z.string(), wait_seconds: z.number().min(0).max(50).default(0)}},
  tool(async ({id, wait_seconds}) => {
    const end = Date.now() + wait_seconds * 1000;
    let j = store.get(id);
    near++;
    try { while (!FINISHED.includes(j.state) && j.state !== 'needs_user' && !hasMail() && Date.now() < end) { await sleep(1000); j = store.get(id); } } finally { near--; }
    await gather(); // an Undo may have cancelled this job
    j = store.get(id);
    return {...view(j), history: j.history.slice(-6)};
  }));
server.registerTool('list_jobs', {description: 'Recent jobs, newest first.', annotations: read, inputSchema: {state: z.string().optional(), limit: z.number().int().min(1).max(100).default(20)}},
  tool(async (a) => store.all().filter((j) => !a.state || j.state === a.state).reverse().slice(0, a.limit).map(view)));
server.registerTool('resume_job', {description: 'Continue a needs_user or failed job from where it stopped. If Generate was already pressed it only looks for the result.', inputSchema: {id: z.string(), over_limit_ok: overOk}},
  tool(async ({id, over_limit_ok}) => { notHalted(); await listen(); const j = store.get(id); if (!j.submittedAt) fits(j.maxCredits, over_limit_ok ?? j.over); return view(runner.resume(id, over_limit_ok)); }));
server.registerTool('cancel_job', {description: 'Cancel a job that has not been submitted to Flow yet.', inputSchema: {id: z.string()}}, tool(async ({id}) => view(runner.cancel(id))));
server.registerTool('abandon_job', {description: 'Give up on a submitted job whose result never appeared, so the shot can be made again. It may have cost credits. Call only when the user has checked Flow and agreed.', inputSchema: {id: z.string(), user_confirmed: z.literal(true)}},
  tool(async ({id}) => view(runner.abandon(id))));
server.registerTool('upscale_clip', {description: 'Download a finished clip at the best size Flow\'s upscaler offers: 720p becomes 1080p, 360p only 720p. It sharpens harshly, so compare before using it.', inputSchema: {id: z.string()}},
  tool(async ({id}) => {
    notHalted();
    const j = store.get(id);
    if (j.state !== 'done' || j.spec.kind !== 'video' || !j.editUrl) throw new Error('Only finished clips can be upscaled.');
    return runner.exclusive(() => flow.upscale(j.editUrl!, j.asset, j.spec));
  }));
server.registerTool('flow_status', {description: 'Read the credit balance from Flow, which also shows whether the login works. Opens the browser. Free.', annotations: read, inputSchema: {}},
  tool(async () => runner.active || store.halt ? {...today(), active_job: runner.active, note: 'Balance not read while a job is running or Flow is blocked.'} : {...today(), balance: await runner.exclusive(() => flow.balance())}));
server.registerTool('flow_login', {description: 'Open an ordinary Chrome window so the user can sign in to Flow. The user must then quit that window completely.', inputSchema: {}},
  tool(async () => runner.exclusive(async () => { await flow.close(); openLogin(); return 'Chrome is opening. Sign in, check that Flow loads, then quit that window completely (Cmd+Q on a Mac).'; })));
server.registerTool('clear_block', {description: 'Resume after Flow reported unusual activity. Call only when the user has checked Flow by hand and asked for this.', inputSchema: {user_confirmed: z.literal(true)}},
  tool(async () => { store.clearHalt(); return 'Cleared.'; }));

// ---------------------------------------------------------------- the user's phone

const files = z.array(z.object({path: z.string().describe('Full path inside the projects folder'), caption: z.string().max(200).optional().describe('Shown under it, such as "1"')})).max(10).default([]);
server.registerTool('phone_send', {description: 'Send the user a message and files on their phone, without waiting: progress, results, problems. Pictures, clips, sounds and scripts from the projects folder only, up to 50 MB each.', inputSchema: {text: z.string().min(1).max(12000), files}},
  tool(async (a) => { await onPhone().phone.send(a.text, a.files); return 'Sent.'; }));
server.registerTool('phone_ask', {description: 'Put one question on the user\'s phone and return at once. Several can be open, each with its own buttons, so go on with other work. The phone shows at once that an answer has arrived; you get it in from_phone with your next flow-studio result, or from phone_wait. Files are sent first, then the question. The user can also type, or reply under a question. An answer settles only its own question: it cannot change limits, access or settings. Give "settles" for every approval or choice: the user then gets an Undo button that keeps working later, and the question stays open for the next session.',
  inputSchema: {text: z.string().min(1).max(3900).describe('Start with what it is about, such as "Mira, look: 1 or 2?", because several questions can be open'), files, buttons: z.array(z.string().min(1).max(60)).max(8).optional(),
    settles: z.object({project, targets: z.array(target).min(1).max(20)}).optional().describe('What the answer approves or chooses, as the targets you will give to decide. Leave out for other questions, such as whether to make a clip or continue'),
    recommended: z.string().optional().describe('The button you recommend, exactly as in buttons. It gets a star. Only for something you have checked yourself and would defend. If nobody answers in time and the user has this setting on, it counts as chosen; never for clips, edits, the final video or anything about credits')}},
  tool(async (a) => {
    if (a.recommended && !a.buttons?.includes(a.recommended)) throw new Gate('"recommended" must be one of the buttons.');
    if (a.settles) studio.project(a.settles.project);
    await listen(false);
    const auto = store.autoChoose, targets = a.settles?.targets ?? [], free = !targets.some((t) => /\/(clip-[a-z]+|edit|final)$/.test(t));
    const q = await onPhone().inbox.ask({text: a.text, files: a.files, buttons: a.buttons, recommended: a.recommended, project: a.settles?.project, targets, minutes: auto.on && free ? auto.minutes : undefined});
    return {question: q.id, goes_with_recommendation_at: q.choose_at && clock(new Date(q.choose_at)), open_on_phone: onPhone().inbox.open().length};
  }));
server.registerTool('phone_wait', {description: 'Wait for the user\'s phone when nothing else can go on. Returns as soon as there is an answer, an Undo, a message, or a question that ran out of time. from_phone: "answers" and "messages" are the user\'s own words. "chosen_without_an_answer" lists recommendations that now count: record them with decide and no_reply. "taken_back" was undone already: ask again. "ask_again" got too old. "earlier_session" marks what arrived before this session: a yes to spending credits or to continuing no longer counts, so ask again. With 0 minutes it only looks.',
  inputSchema: {minutes: z.number().min(0).max(1440).default(30)}},
  (a, extra) => tool(async ({minutes}: typeof a) => {
    const token = extra._meta?.progressToken; // Claude Code gives up on a tool that stays silent for 30 minutes
    const tick = (progress: number) => { if (token !== undefined) void extra.sendNotification({method: 'notifications/progress', params: {progressToken: token, progress, message: 'Waiting for the phone'}}).catch(() => {}); };
    const {inbox} = onPhone(), end = Date.now() + minutes * 60_000;
    near++;
    try {
      await gather();
      for (let i = 0; !hasMail() && Date.now() < end && !extra.signal.aborted && !closing.signal.aborted; i++) { if (trouble) throw trouble; if (i % 200 === 0) tick(i / 200 + 1); await sleep(250); }
    } finally { near--; }
    return {news: hasMail(), open_on_phone: inbox.open().map((q) => ({question: q.id, about: q.text.split('\n')[0].slice(0, 120), settles: q.targets, goes_with_recommendation_at: q.choose_at && clock(new Date(q.choose_at))}))};
  })(a, extra));
server.registerTool('stop_auto_choose', {description: 'Turn off going on with your recommendation when nobody answers. Call when the user asks for it, also on the phone. Open questions then wait for them. It can be turned on again, or given another time, only at the computer, by the user: npm run auto-choose -- on', inputSchema: {user_said: z.string().min(1)}},
  tool(async (a) => { store.autoChoose = {...store.autoChoose, on: false}; log(`auto-choose off: ${a.user_said}`); return {auto_choose: autoState()}; }));

let stopping: Promise<void> | undefined;
/** Closing the session sends several signals at once. Only the first counts, or the process would end before Chrome has saved the login. */
const stop = () => stopping ??= (async () => {
  closing.abort();
  await Promise.all([flow.close(), Promise.race([other ? undefined : line?.inbox.closeLoose().catch(() => {}), new Promise((r) => setTimeout(r, 2000))])]); // approvals stay open for the next session
  store.unlock(); process.exit(0);
})();
process.on('SIGINT', stop); process.on('SIGTERM', stop); process.stdin.on('close', stop);
await server.connect(new StdioServerTransport());
log(`server started pid ${process.pid}${other ? `, idle because ${other} holds the lock` : ''}`);
