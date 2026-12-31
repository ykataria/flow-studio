import {dailyLimit, pauseSeconds} from './config.ts';
import {FINISHED, type Job, type Spec, type Store} from './store.ts';

export class NeedsUser extends Error {}
export class Blocked extends Error {}

/** Playwright's first line only says "Timeout"; the useful part is what it was waiting for. */
export const explain = (e: Error) => {
  const lines = e.message.replace(/\x1b\[\d+m/g, '').split('\n').map((l) => l.trim()).filter(Boolean);
  const detail = lines.filter((l) => /waiting for|intercepts pointer|not (visible|enabled|stable)/.test(l)).slice(0, 2).join('; ');
  return `${lines[0] ?? 'Unknown error'}${detail ? ` (${detail.replace(/^- /, '')})` : ''}`.slice(0, 400);
};

// Everything the runner needs from Flow. Tests replace this with a fake.
export interface Driver {
  /** Fill in the whole form and return the price Flow shows. Must not submit. */
  prepare(spec: Spec): Promise<number>;
  /** Press Generate once. */
  submit(): Promise<void>;
  /** Wait for the submitted item to finish. */
  waitForResult(spec: Spec): Promise<void>;
  /** Find the finished item by its prompt, skipping items other jobs own. */
  find(spec: Spec, taken: string[]): Promise<string | undefined>;
  /** Rename the item to the asset name and download it. */
  save(editUrl: string, asset: string, spec: Spec): Promise<string>;
  /** Read in the given project, or in any project if left out. */
  balance(project?: string): Promise<number>;
}

export class Runner {
  private chain: Promise<unknown> = Promise.resolve();
  private readonly store: Store;
  private readonly flow: Driver;
  active?: string;
  private pending = 0;
  /** How long after Generate a result may still turn up, in milliseconds. */
  patience = {image: 3 * 60_000, video: 8 * 60_000};
  /** The break before the next image or clip, in milliseconds. */
  gap = () => { const [min, max] = pauseSeconds(); return (min + Math.random() * (max - min)) * 1000; };
  /** The job that is waiting for its break to end. */
  next?: {id: string; at: Date};
  /** Called when nothing is using the browser any more. */
  onIdle?: () => void;
  constructor(store: Store, flow: Driver) { this.store = store; this.flow = flow; }

  /** Everything that touches the browser goes through here, one at a time. */
  exclusive<T>(fn: () => Promise<T>): Promise<T> {
    this.pending++;
    const next = this.chain.then(fn, fn);
    this.chain = next.catch(() => undefined).then(() => { if (--this.pending === 0) this.onIdle?.(); });
    return next;
  }
  enqueue(id: string) { void this.exclusive(() => this.run(id)).catch((e) => this.store.log(`runner ${id}: ${e}`)); }

  /** After a restart: anything mid-flight is parked with a note on where to continue. */
  recover() {
    for (const job of this.store.all()) {
      if (FINISHED.includes(job.state) || job.state === 'needs_user') continue;
      // submittedAt, not the state, says whether Generate may have been pressed: a resumed job is "queued" again.
      job.resumeFrom = !job.submittedAt ? 'start' : job.editUrl ? 'save' : 'find';
      job.error = job.submittedAt ? 'Server stopped after Generate. Resume looks for the result and will not generate again.' : 'Server stopped before Generate was pressed. Safe to resume.';
      this.store.move(job, 'needs_user', 'interrupted');
    }
  }

  /** Wait until the break since the last image or clip is over. It counts from the job files, so a restart does not skip it. */
  private async pause(id: string) {
    const last = Math.max(0, ...this.store.all().filter((j) => j.id !== id && j.submittedAt).map((j) => Date.parse(j.updatedAt))), until = last + this.gap();
    if (until <= Date.now()) return;
    this.next = {id, at: new Date(until)};
    while (Date.now() < until && !this.store.halt && this.store.get(id).state === 'queued') await new Promise((r) => setTimeout(r, Math.min(1000, until - Date.now())));
    this.next = undefined;
  }

  async run(id: string) {
    const {store, flow} = this;
    const job = store.get(id);
    if (job.state !== 'queued') return;
    const from = job.submittedAt ? 'find' : 'start';
    this.active = id;
    try {
      if (from === 'start') await this.pause(id); // collecting a result that was already asked for needs no break
      if (store.get(id).state === 'cancelled') return;
      const halt = store.halt;
      if (halt) throw new NeedsUser(`Paused since ${halt.at}: ${halt.reason}`);
      if (from === 'start') {
        store.move(job, 'preparing');
        if (job.spec.kind === 'video') job.balanceBefore = await flow.balance(job.spec.project);
        const price = await flow.prepare(job.spec);
        if (store.get(id).state === 'cancelled') return;
        const spent = store.spentToday();
        if (price > job.maxCredits) throw new NeedsUser(`Flow asks ${price} credits, above this job's limit of ${job.maxCredits}. Nothing was generated.`);
        if (price > 0 && spent + price > dailyLimit() && !job.over) throw new NeedsUser(`Would exceed today's limit: ${spent} spent + ${price} > ${dailyLimit()}. Nothing was generated. If the user agrees to go above it for this clip, use resume_job with over_limit_ok.`);
        job.credits = price;
        job.submittedAt = new Date().toISOString();
        job.resumeFrom = 'find';
        store.move(job, 'submitting', `${price} credits`); // written before the click, on purpose
        await flow.submit();
        store.move(job, 'generating');
        await flow.waitForResult(job.spec);
      }
      if (!job.editUrl) {
        const taken = store.all().flatMap((j) => (j.id !== id && j.editUrl ? [j.editUrl] : []));
        const until = Date.parse(job.submittedAt!) + this.patience[job.spec.kind];
        while (!(job.editUrl = await flow.find(job.spec, taken)) && Date.now() < until) await new Promise((r) => setTimeout(r, Math.min(5000, until - Date.now())));
        if (!job.editUrl) {
          const now = job.balanceBefore === undefined ? undefined : await flow.balance(job.spec.project).catch(() => undefined);
          const money = now === undefined ? '' : now < job.balanceBefore! ? ` The balance fell from ${job.balanceBefore} to ${now}, so it was probably charged.` : ` The balance is still ${now}, so it was probably not charged.`;
          throw new NeedsUser(`Generate was pressed but no matching result is in the project.${money} Check Flow, then resume_job to look again, or abandon_job to give up on it.`);
        }
      }
      job.resumeFrom = 'save';
      store.move(job, 'saving');
      job.file = await flow.save(job.editUrl, job.asset, job.spec);
      if (job.credits) job.balanceAfter = await flow.balance(job.spec.project).catch(() => undefined);
      delete job.error; delete job.resumeFrom;
      store.move(job, 'done');
    } catch (e) {
      this.fail(job, e as Error);
    } finally {
      this.active = undefined;
    }
  }

  private fail(job: Job, e: Error) {
    job.error = explain(e);
    const submitted = Boolean(job.submittedAt);
    if (e instanceof Blocked) this.store.setHalt(job.error);
    if (!submitted && this.store.get(job.id).state === 'cancelled') return; // cancelled while the form was being filled in
    // Before Generate a plain failure is final and free to retry. After it, always keep a way back to the result.
    this.store.move(job, e instanceof NeedsUser || e instanceof Blocked || submitted ? 'needs_user' : 'failed', job.error);
  }

  resume(id: string, over?: string) {
    const job = this.store.get(id);
    if (job.state !== 'needs_user' && job.state !== 'failed') throw new Error(`Job ${id} is ${job.state}; only needs_user or failed jobs can resume.`);
    if (job.key && (this.store.byKey(job.key)?.id ?? id) !== id) throw new Error(`Job ${id} was replaced by ${this.store.byKey(job.key)!.id}. Use that one.`);
    job.resumeFrom = !job.submittedAt ? 'start' : job.editUrl ? 'save' : 'find';
    if (over) job.over = over;
    this.store.move(job, 'queued', `resume from ${job.resumeFrom}`);
    this.enqueue(id);
    return job;
  }
  /** Give up on a submitted job whose result never appeared, so its key can be used again. */
  abandon(id: string) {
    const job = this.store.get(id);
    if (job.state !== 'needs_user' || !job.submittedAt) throw new Error(`Only a submitted job that needs attention can be abandoned; ${id} is ${job.state}.`);
    job.error = `Abandoned by the user. Before that: ${job.error ?? 'unknown'}`.slice(0, 400);
    this.store.move(job, 'failed', 'abandoned');
    return job;
  }
  cancel(id: string) {
    const job = this.store.get(id);
    if (job.submittedAt) throw new Error(`Job ${id} was already submitted to Flow, so cancelling would not return its credits.`);
    if (job.state === 'cancelled') return job;
    this.store.move(job, 'cancelled');
    return job;
  }
}
