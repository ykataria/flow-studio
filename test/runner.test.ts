import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {Blocked, NeedsUser, Runner, type Driver} from '../src/runner.ts';
import {pauseSeconds} from '../src/config.ts';
import {Store, type VideoSpec} from '../src/store.ts';

const spec: VideoSpec = {kind: 'video', project: 'P', prompt: 'hello', aspect: '9:16', model: 'veo-lite', resolution: '720p', seconds: 8, references: []};
const setup = (over: Partial<Driver> = {}) => {
  process.env.DAILY_CREDIT_LIMIT = '50';
  const store = new Store(mkdtempSync(join(tmpdir(), 'studio-jobs-')));
  const calls: string[] = [];
  const base: Driver = {
    prepare: async () => 10, submit: async () => {}, waitForResult: async () => {},
    find: async () => 'https://x/edit/1', save: async () => '/f.mp4', balance: async () => 556,
  };
  const flow = Object.fromEntries(Object.entries({...base, ...over}).map(([k, f]) => [k, (...a: unknown[]) => { calls.push(k); return (f as (...x: unknown[]) => unknown)(...a); }])) as unknown as Driver;
  const runner = new Runner(store, flow); runner.patience = {image: 0, video: 0}; runner.gap = () => 0;
  return {store, runner, calls, n: (k: string) => calls.filter((c) => c === k).length};
};

test('happy path records file, credits and balance', async () => {
  const {store, runner} = setup();
  const j = store.create(spec, 10, 'Shot 1');
  await runner.run(j.id);
  const r = store.get(j.id);
  assert.equal(r.state, 'done'); assert.equal(r.file, '/f.mp4'); assert.equal(r.balanceAfter, 556); assert.equal(store.spentToday(), 10);
});
test('price above the job limit never submits', async () => {
  const {store, runner, n} = setup({prepare: async () => 24});
  const j = store.create(spec, 10, 's'); await runner.run(j.id);
  assert.equal(store.get(j.id).state, 'needs_user'); assert.equal(n('submit'), 0); assert.equal(store.spentToday(), 0);
});
test('daily limit stops the job that would cross it', async () => {
  const {store, runner, n} = setup({prepare: async () => 20});
  const ids = [0, 1, 2].map(() => store.create(spec, 20, 's').id);
  for (const id of ids) await runner.run(id);
  assert.equal(n('submit'), 2); assert.equal(store.spentToday(), 40); assert.match(store.get(ids[2]).error!, /limit/);
});
test('failure during submit never presses Generate twice, even after resume', async () => {
  let first = true;
  const {store, runner, n} = setup({submit: async () => { throw new Error('browser died'); }, find: async () => (first ? ((first = false), undefined) : 'https://x/edit/9')});
  const j = store.create(spec, 10, 's'); await runner.run(j.id);
  assert.equal(store.get(j.id).state, 'needs_user');
  for (let i = 0; i < 2; i++) { runner.resume(j.id); await runner.exclusive(async () => {}); }
  assert.equal(n('submit'), 1); assert.equal(store.get(j.id).state, 'done'); assert.equal(store.spentToday(), 10);
});
test('download failure resumes at saving', async () => {
  let fail = true;
  const {store, runner, n} = setup({save: async () => { if (fail) { fail = false; throw new Error('net'); } return '/ok.mp4'; }});
  const j = store.create(spec, 10, 's'); await runner.run(j.id);
  runner.resume(j.id); await runner.exclusive(async () => {});
  assert.equal(store.get(j.id).file, '/ok.mp4'); assert.equal(n('submit'), 1); assert.equal(n('find'), 1);
});
test('a block halts every later job until cleared', async () => {
  const {store, runner, n} = setup({prepare: async () => { throw new Blocked('unusual activity'); }});
  await runner.run(store.create(spec, 10, 'a').id); const b = store.create(spec, 10, 'b'); await runner.run(b.id);
  assert.ok(store.halt); assert.equal(n('prepare'), 1); assert.match(store.get(b.id).error!, /Paused/);
});
test('restart parks unfinished jobs at the right step', () => {
  const {store, runner} = setup();
  const a = store.create(spec, 10, 'a'); store.move(a, 'preparing');
  const b = store.create(spec, 10, 'b'); b.submittedAt = new Date().toISOString(); store.move(b, 'submitting');
  runner.recover();
  assert.equal(store.get(a.id).resumeFrom, 'start'); assert.equal(store.get(b.id).resumeFrom, 'find');
});
test('pre-submit errors are failed; NeedsUser is kept; same key is reused; submitted jobs cannot cancel', async () => {
  const {store, runner} = setup({prepare: async () => { throw new Error('selector'); }});
  const j = store.create(spec, 10, 'a', 'k1'); assert.equal(store.byKey('k1')?.id, j.id);
  await runner.run(j.id); assert.equal(store.get(j.id).state, 'failed'); assert.equal(store.byKey('k1'), undefined);
  const s = setup({prepare: async () => { throw new NeedsUser('sign in'); }});
  const m = s.store.create(spec, 10, 'a'); await s.runner.run(m.id); assert.equal(s.store.get(m.id).state, 'needs_user');
  const d = setup(); const x = d.store.create(spec, 10, 'a'); await d.runner.run(x.id); assert.throws(() => d.runner.cancel(x.id));
});
test('a cancelled queued job does not run, and long names stay short', async () => {
  const {store, runner, calls} = setup();
  const j = store.create(spec, 10, 'A very long shot name that Flow would cut off'); assert.ok(j.asset.length <= 25);
  runner.cancel(j.id); await runner.run(j.id); assert.equal(calls.length, 0);
});
test('a result that never appears can be abandoned, which frees the key but still counts as spent', async () => {
  const {store, runner, n} = setup({find: async () => undefined, balance: async () => 566});
  const j = store.create(spec, 10, 's', 'k'); await runner.run(j.id);
  runner.resume(j.id); await runner.exclusive(async () => {});
  assert.match(store.get(j.id).error!, /still 566.*not charged/); assert.equal(n('submit'), 1); assert.ok(store.byKey('k'));
  runner.abandon(j.id);
  assert.equal(store.byKey('k'), undefined); assert.equal(store.spentToday(), 10); assert.throws(() => runner.abandon(j.id));
});
test('a job over its price limit can be cancelled and recreated', async () => {
  const {store, runner} = setup({prepare: async () => 24});
  const j = store.create(spec, 10, 's', 'k'); await runner.run(j.id);
  runner.cancel(j.id); assert.equal(store.byKey('k'), undefined);
});
test('idle fires only when no browser work is left', async () => {
  const {runner} = setup(); let idle = 0; runner.onIdle = () => { idle++; };
  const a = runner.exclusive(() => new Promise((r) => setTimeout(r, 20))); const b = runner.exclusive(async () => assert.equal(idle, 0));
  await a; await b; await new Promise((r) => setTimeout(r, 5)); assert.equal(idle, 1);
});
test('a resumed job that fails while looking for its result is never made again', async () => {
  const {store, runner, n} = setup({find: async () => { throw new Error('page did not load'); }});
  const j = store.create(spec, 10, 's', 'k'); await runner.run(j.id); assert.equal(store.get(j.id).state, 'needs_user');
  runner.resume(j.id); await runner.exclusive(async () => {});
  assert.equal(store.get(j.id).state, 'needs_user'); assert.equal(store.byKey('k')?.id, j.id); assert.equal(n('submit'), 1);
});
test('a restart while a resumed job is looking for its result does not generate again', async () => {
  const {store, runner, n} = setup();
  const j = store.create(spec, 10, 's', 'k'); j.submittedAt = new Date().toISOString(); j.credits = 10; j.resumeFrom = 'find'; store.move(j, 'queued', 'resume from find');
  runner.recover(); assert.equal(store.get(j.id).resumeFrom, 'find');
  runner.resume(j.id); await runner.exclusive(async () => {}); assert.equal(n('submit'), 0); assert.equal(n('prepare'), 0); assert.equal(store.get(j.id).state, 'done');
});
test('an old failed job cannot be resumed once a newer one replaced it', async () => {
  let fail = true;
  const {store, runner, n} = setup({prepare: async () => { if (fail) { fail = false; throw new Error('selector'); } return 10; }});
  const a = store.create(spec, 10, 's', 'k'); await runner.run(a.id); const b = store.create(spec, 10, 's', 'k'); await runner.run(b.id);
  assert.throws(() => runner.resume(a.id), /replaced/); assert.equal(n('submit'), 1);
});
test('a job stopped while downloading goes straight back to its own result', async () => {
  const {store, runner, n} = setup();
  const j = store.create(spec, 10, 's', 'k'); Object.assign(j, {submittedAt: new Date().toISOString(), credits: 10, editUrl: 'https://flow/x'}); store.move(j, 'saving');
  runner.recover(); assert.equal(store.get(j.id).resumeFrom, 'save'); runner.resume(j.id); await runner.exclusive(async () => {});
  assert.equal(store.get(j.id).state, 'done'); assert.equal(n('save'), 1); assert.equal(n('find') + n('prepare') + n('submit'), 0);
});
test('a result that is still being made is looked for again before giving up', async () => {
  let looks = 0; const {store, runner, n} = setup({find: async () => (++looks < 3 ? undefined : 'https://x/edit/9')}); runner.patience = {image: 300, video: 300};
  const j = store.create(spec, 10, 's', 'k'); j.submittedAt = new Date().toISOString(); store.move(j, 'generating'); runner.recover(); runner.patience.video = 30_000;
  const wait = globalThis.setTimeout; globalThis.setTimeout = ((f: () => void) => wait(f, 1)) as typeof setTimeout;
  try { runner.resume(j.id); await runner.exclusive(async () => {}); } finally { globalThis.setTimeout = wait; }
  assert.equal(store.get(j.id).state, 'done'); assert.equal(looks, 3); assert.equal(n('submit'), 0);
});
test('finished work is still found after the folder is moved or renamed', () => {
  const data = mkdtempSync(join(tmpdir(), 'studio-jobs-')), a = new Store(data, '/old/projects'), j = a.create(spec, 1, 's'); j.file = '/old/projects/p/clips/s.mp4'; a.move(j, 'done');
  assert.equal(new Store(data, '/new/projects').get(j.id).file, join('/new/projects', 'p/clips/s.mp4')); assert.equal(a.all()[0].file, '/old/projects/p/clips/s.mp4');
});
test('the balance is read in the project of the job, never in another one', async () => {
  const seen: unknown[] = [], {store, runner} = setup({balance: async (p?: string) => { seen.push(p); return 500; }});
  await runner.run(store.create(spec, 10, 's').id); assert.deepEqual(seen, ['P', 'P']);
});
test('a store without a log folder writes its log next to its own records', async () => {
  const {store, runner} = setup({prepare: async () => { throw new Blocked('unusual activity'); }}); await runner.run(store.create(spec, 10, 's').id);
  assert.match(readFileSync(join(store.dir, 'server.log'), 'utf8'), /HALT unusual activity/);
});
test('there is a break between two generations, also after a restart, but not before the first or before collecting a result', async () => {
  const {store, runner} = setup(), took = async (f: () => Promise<unknown>) => { const t = Date.now(); await f(); return Date.now() - t; }; runner.gap = () => 300;
  const [a, b, c] = ['a', 'b', 'c'].map((n) => store.create(spec, 10, n)); assert.ok(await took(() => runner.run(a.id)) < 200); assert.ok(await took(() => runner.run(b.id)) >= 250);
  c.submittedAt = new Date().toISOString(); store.save(c); assert.ok(await took(() => runner.run(c.id)) < 200);
  const again = new Runner(store, {prepare: async () => 0, submit: async () => {}, waitForResult: async () => {}, find: async () => 'u', save: async () => '/f', balance: async () => 1}); again.gap = () => 300;
  const d = store.create(spec, 10, 'd'); assert.ok(await took(() => again.run(d.id)) >= 250); assert.equal(store.get(d.id).state, 'done'); assert.equal(again.next, undefined);
});
test('a job cancelled during the break, or a block during it, means nothing is started', async () => {
  const {store, runner, n} = setup(); await runner.run(store.create(spec, 10, 'a').id); runner.gap = () => 60_000;
  const b = store.create(spec, 10, 'b'), run = runner.run(b.id); await new Promise((r) => setTimeout(r, 30)); assert.equal(runner.next?.id, b.id); runner.cancel(b.id); await run; assert.equal(store.get(b.id).state, 'cancelled');
  const c = store.create(spec, 10, 'c'), wait = runner.run(c.id); await new Promise((r) => setTimeout(r, 30)); store.setHalt('unusual activity'); await wait; assert.match(store.get(c.id).error!, /Paused/); assert.equal(n('prepare'), 1);
});
test('a job cancelled while its form is filled in stays cancelled, even if that fails', async () => {
  let stop = () => {}; const {store, runner, n} = setup({prepare: async () => { stop(); throw new Error('selector'); }}), j = store.create(spec, 10, 'a'); stop = () => runner.cancel(j.id);
  await runner.run(j.id); assert.equal(store.get(j.id).state, 'cancelled'); assert.equal(n('submit'), 0);
});
test('the break is a random time in the chosen range, and nonsense falls back to 30 to 180 seconds', () => {
  const old = process.env.PAUSE_SECONDS; try {
    for (const [v, want] of [[undefined, [30, 180]], ['60-300', [60, 300]], ['5 - 5', [5, 5]], ['300-60', [30, 180]], ['soon', [30, 180]]] as const) { if (v === undefined) delete process.env.PAUSE_SECONDS; else process.env.PAUSE_SECONDS = v; assert.deepEqual(pauseSeconds(), want); }
    delete process.env.PAUSE_SECONDS; const {gap} = new Runner(new Store(mkdtempSync(join(tmpdir(), 'gap-'))), {} as Driver), all = Array.from({length: 500}, () => gap()); assert.ok(all.every((x) => x >= 30_000 && x <= 180_000)); assert.ok(Math.max(...all) - Math.min(...all) > 60_000);
  } finally { if (old === undefined) delete process.env.PAUSE_SECONDS; else process.env.PAUSE_SECONDS = old; }
});
test('a yes above the daily limit covers that one clip only, and never its own price limit', async () => {
  const {store, runner, n} = setup({prepare: async () => 40}); await runner.run(store.create(spec, 40, 'a').id);
  const b = store.create(spec, 40, 'b'); await runner.run(b.id); assert.match(store.get(b.id).error!, /limit: 40 spent \+ 40 > 50/);
  runner.resume(b.id, 'yes, go above'); await runner.exclusive(async () => {}); assert.equal(store.get(b.id).state, 'done'); assert.equal(store.get(b.id).over, 'yes, go above'); assert.equal(store.spentToday(), 80);
  const c = store.create(spec, 40, 'c'), d = store.create(spec, 10, 'd', undefined, 'yes'); await runner.run(c.id); await runner.run(d.id); assert.equal(store.get(c.id).state, 'needs_user'); assert.match(store.get(d.id).error!, /above this job's limit of 10/); assert.equal(n('submit'), 2);
});
