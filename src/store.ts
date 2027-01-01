import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {isAbsolute, join, relative} from 'node:path';
import {LOGS, PROJECTS} from './config.ts';

export type ImageSpec = {
  kind: 'image'; project: string; prompt: string; aspect: '16:9' | '4:3' | '1:1' | '3:4' | '9:16';
  resolution: '1k' | '2k'; references: string[]; folder?: string;
};
export type VideoSpec = {
  kind: 'video'; project: string; prompt: string; aspect: '16:9' | '9:16'; model: 'omni' | 'veo-lite';
  resolution: '360p' | '720p'; seconds: number; startImage?: string; endImage?: string; references: string[]; folder?: string;
};
export type Spec = ImageSpec | VideoSpec;

// queued -> preparing -> submitting -> generating -> saving -> done
// From "submitting" onwards Generate may have been pressed, so it is never pressed again.
export type State = 'queued' | 'preparing' | 'submitting' | 'generating' | 'saving' | 'done' | 'failed' | 'needs_user' | 'cancelled';
export type Job = {
  id: string; key?: string; asset: string; spec: Spec; maxCredits: number; state: State;
  createdAt: string; updatedAt: string; submittedAt?: string; credits?: number; balanceBefore?: number; balanceAfter?: number;
  editUrl?: string; file?: string; error?: string; resumeFrom?: 'start' | 'find' | 'save'; history: string[];
  /** The user's own words agreeing that this one job may go above the daily limit. */
  over?: string;
};

/** A question on the phone. It stays on record after the answer, because Undo and decide need to know what it settled. */
export type Question = {
  id: string; text: string; buttons: string[]; recommended?: string; project?: string; targets: string[]; decided?: string[]; messages: number[];
  at: string; choose_at?: string; state: 'open' | 'answered' | 'chosen' | 'closed'; answer?: string;
};
export type AutoChoose = {on: boolean; minutes: number};
export type Mail = Record<string, object[]>;

export const FINISHED: State[] = ['done', 'failed', 'cancelled'];

const logIn = (dir: string, msg: string) => {
  mkdirSync(dir, {recursive: true});
  appendFileSync(join(dir, 'server.log'), `${new Date().toISOString()} ${msg}\n`);
};
export const log = (msg: string) => logIn(LOGS, msg);

export class Store {
  readonly dir: string;
  private readonly root: string;
  private readonly logs: string;
  /** Without `logs`, the log stays in `dir`, so tests never write in the real one. */
  constructor(dir: string, root = PROJECTS, logs = dir) {
    this.dir = dir; this.root = root; this.logs = logs;
    mkdirSync(join(dir, 'jobs'), {recursive: true});
  }
  log(msg: string) { logIn(this.logs, msg); }
  private write(path: string, value: unknown) {
    const tmp = `${path}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(value, null, 2));
    renameSync(tmp, path); // atomic: a crash never leaves half a file
  }
  private path(id: string) {
    if (!/^[a-z0-9]+$/.test(id)) throw new Error(`Bad job id: ${id}`);
    return join(this.dir, 'jobs', `${id}.json`);
  }
  create(spec: Spec, maxCredits: number, name: string, key?: string, over?: string): Job {
    const id = randomBytes(4).toString('hex');
    const now = new Date().toISOString();
    // Flow shortens long titles, and its pickers search by title, so names stay short and unique.
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 18) || spec.kind;
    const job: Job = {id, key, asset: `${slug}-${id.slice(0, 6)}`, spec, maxCredits, over, state: 'queued', createdAt: now, updatedAt: now, history: [`${now} queued`]};
    this.save(job);
    return job;
  }
  save(job: Job) {
    job.updatedAt = new Date().toISOString();
    // Paths are kept relative to the projects folder, so finished work survives moving or renaming the repo.
    const file = job.file && relative(this.root, job.file);
    this.write(this.path(job.id), file && !file.startsWith('..') && !isAbsolute(file) ? {...job, file} : job);
  }
  move(job: Job, state: State, note = '') {
    job.state = state;
    job.history.push(`${new Date().toISOString()} ${state}${note ? `: ${note}` : ''}`);
    this.save(job);
    this.log(`job ${job.id} ${state} ${note}`);
  }
  private read(path: string): Job {
    const job = JSON.parse(readFileSync(path, 'utf8')) as Job;
    if (job.file && !isAbsolute(job.file)) job.file = join(this.root, job.file);
    return job;
  }
  get(id: string): Job {
    const p = this.path(id);
    if (!existsSync(p)) throw new Error(`No job ${id}`);
    return this.read(p);
  }
  all(): Job[] {
    return readdirSync(join(this.dir, 'jobs')).filter((f) => f.endsWith('.json'))
      .map((f) => this.read(join(this.dir, 'jobs', f)))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  byKey(key: string) {
    return this.all().findLast((j) => j.key === key && j.state !== 'failed' && j.state !== 'cancelled');
  }
  // Counts anything that may have been charged, including jobs that failed after submitting.
  spentToday(now = new Date()) {
    return this.all().filter((j) => j.submittedAt && new Date(j.submittedAt).toDateString() === now.toDateString())
      .reduce((n, j) => n + (j.credits ?? 0), 0);
  }
  /** Credits that jobs still waiting for their turn may use. */
  waiting() { return this.all().filter((j) => !j.submittedAt && ['queued', 'preparing'].includes(j.state)).reduce((n, j) => n + j.maxCredits, 0); }
  // Questions are kept on disk, so an answer or an Undo still works after a restart or the next day.
  private file<T>(name: string, empty: T): T { const p = join(this.dir, name); return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : empty; }
  get questions(): Question[] { return this.file<Question[]>('questions.json', []); }
  addQuestion(q: Question) { const all = [...this.questions, q]; this.write(join(this.dir, 'questions.json'), all.filter((x, i) => x.state === 'open' || i >= all.length - 200)); }
  changeQuestion(id: string, change: Partial<Question>) { this.write(join(this.dir, 'questions.json'), this.questions.map((q) => (q.id === id ? {...q, ...change} : q))); }
  /** When the chat was last read. */
  get readAt(): string | undefined { return this.file<{at?: string}>('phone-read.json', {}).at; }
  set readAt(at: string | undefined) { this.write(join(this.dir, 'phone-read.json'), {at}); }
  /** What came from the phone and has not been told to Claude yet. On disk, so that closing the session does not lose it. */
  get mail(): Mail { return this.file<Mail>('mail.json', {}); }
  set mail(v: Mail) { this.write(join(this.dir, 'mail.json'), v); }
  /** Read each time, so a change counts at once, also in a session that is already open. */
  get autoChoose(): AutoChoose { return {on: true, minutes: 30, ...this.file<{auto_choose?: Partial<AutoChoose>}>('settings.json', {}).auto_choose}; }
  set autoChoose(v: AutoChoose) {
    this.write(join(this.dir, 'settings.json'), {...this.file('settings.json', {}), auto_choose: v});
    if (!v.on) for (const q of this.questions) if (q.state === 'open' && q.choose_at) this.changeQuestion(q.id, {choose_at: undefined}); // also for what was already asked
  }
  /** The user was asked for a channel logo and wants none. */
  get noLogo() { return this.file<{no_logo?: boolean}>('settings.json', {}).no_logo === true; }
  set noLogo(v: boolean) { this.write(join(this.dir, 'settings.json'), {...this.file('settings.json', {}), no_logo: v}); }
  get halt(): {reason: string; at: string} | undefined {
    const p = join(this.dir, 'halt.json');
    return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : undefined;
  }
  setHalt(reason: string) { this.write(join(this.dir, 'halt.json'), {reason, at: new Date().toISOString()}); this.log(`HALT ${reason}`); }
  clearHalt() { rmSync(join(this.dir, 'halt.json'), {force: true}); this.log('halt cleared'); }

  // One server at a time, because the Chrome profile cannot be shared.
  /** The process id of the server that is running now, or 0. */
  holder() {
    const p = join(this.dir, 'server.pid'), pid = existsSync(p) ? Number(readFileSync(p, 'utf8')) : 0;
    if (!pid || pid === process.pid) return 0;
    try { process.kill(pid, 0); } catch { return 0; }
    if (process.platform === 'win32') return pid;
    // After a restart, the number may belong to some other program.
    try { return /server\.ts/.test(execFileSync('ps', ['-p', String(pid), '-o', 'command=']).toString()) ? pid : 0; } catch { return 0; }
  }
  lock() {
    const pid = this.holder();
    if (!pid) writeFileSync(join(this.dir, 'server.pid'), String(process.pid));
    return pid;
  }
  unlock() {
    const p = join(this.dir, 'server.pid');
    if (existsSync(p) && readFileSync(p, 'utf8') === String(process.pid)) rmSync(p);
  }
}
