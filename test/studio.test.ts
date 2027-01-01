import assert from 'node:assert/strict';
import {copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {loginCommand} from '../src/login.ts';
import {Store} from '../src/store.ts';
import {clipCost, planCost, Studio, tags, type Shot} from '../src/studio.ts';

const EX = fileURLToPath(new URL('../.claude/skills/video-pipeline/references/example/', import.meta.url));
const V = '01-the-light', P1 = `${V}/part-01`;
const setup = () => {
  const root = mkdtempSync(join(tmpdir(), 'studio-')), store = new Store(join(root, 'data')), studio = new Studio(join(root, 'projects'), store);
  const p = studio.createProject({title: 'Lighthouse Tales', flow_project: 'Lighthouse Tales', style: '2D hand-painted anime, bold ink lines', aspect: '9:16', resolution: '720p', languages: ['en', 'hi']});
  studio.addVideo(p, {title: 'The Light', seconds: 24, part_seconds: 90});
  const part = studio.dir(p, 'videos', V, 'parts', 'part-01');
  const files = () => { copyFileSync(EX + 'cast.json', join(studio.dir(p), 'cast.json')); writeFileSync(join(studio.dir(p, 'videos', V), 'outline.md'), 'A storm. @Mira must climb.'); copyFileSync(EX + 'script.md', join(part, 'script.md')); };
  const shotsFile = () => copyFileSync(EX + 'shots.json', join(part, 'shots.json'));
  const edit = (fn: (s: Shot[]) => void) => { const f = join(part, 'shots.json'), j = JSON.parse(readFileSync(f, 'utf8')); fn(j.shots); writeFileSync(f, JSON.stringify(j)); };
  /** Pretend Flow made option n for this target. */
  const make = (target: string, n = 1) => {
    const clip = target.includes('/clip-'), r = clip ? studio.clipRequest(p, target) : studio.imageRequest(p, target);
    const j = store.create(r.spec, 99, r.label, studio.jobKey(p, target, r.hash, n));
    j.credits = clip ? 10 : 0; j.file = join(studio.dir(p), `${j.asset}.png`); store.move(j, 'done');
    return j;
  };
  return {store, studio, p, part, files, shotsFile, edit, make, yes: (t: string, o: {choice?: string; asset?: string} = {}) => { if (o.choice) { const f = studio.voiceSample(p, t.split('/')[1], o.choice); mkdirSync(dirname(f), {recursive: true}); writeFileSync(f, ''); } return studio.decide(p, t, 'approve', 'yes', o); }};
};
const ready = () => {
  const s = setup(); s.files(); s.shotsFile();
  s.yes(`${V}/outline`); s.yes(`${P1}/script`); s.studio.change(s.p, (x) => { x.flow_ready = true; });
  for (const n of ['Lighthouse', 'Mira', 'Keeper']) { s.make(`cast/${n}/look`); s.yes(`cast/${n}/look`); }
  for (const [n, choice] of [['Mira', 'Leda'], ['Keeper', 'Algenib']]) {
    s.yes(`cast/${n}/voice`, {choice}); const v = `${n.toLowerCase()}-voice`;
    s.studio.change(s.p, (x) => { x.voices[v] = {name: v, character: n, style: 'voice', base: choice, performance: s.studio.member(s.p, n).voice!.performance, line: '', saved: true}; x.characters[n] = {ready: true, voice: v, image: s.studio.look(s.p, n)!.asset}; });
  }
  return s;
};

test('a whole video walks from the first step to the last', () => {
  const s = setup(), step = () => s.studio.next(s.p).step;
  assert.equal(step(), 'outline'); s.files(); s.yes(`${V}/outline`);
  assert.equal(step(), 'script'); assert.equal(s.yes(`${P1}/script`).next.step, 'connect to Flow');
  s.studio.change(s.p, (x) => { x.flow_ready = true; });
  assert.equal(step(), 'look of Lighthouse'); s.make('cast/Lighthouse/look'); s.make('cast/Lighthouse/look', 2);
  assert.equal(s.studio.next(s.p).files!.length, 2); assert.throws(() => s.yes('cast/Lighthouse/look'), /which one/); s.yes('cast/Lighthouse/look', {choice: '2'});
  assert.equal(step(), 'look of Mira'); s.make('cast/Mira/look'); s.yes('cast/Mira/look');
  assert.equal(step(), 'voice of Mira'); assert.throws(() => s.yes('cast/Mira/voice'), /base voice/); assert.throws(() => s.studio.decide(s.p, 'cast/Mira/voice', 'approve', 'yes', {choice: 'Leda'}), /not heard Leda/); s.yes('cast/Mira/voice', {choice: 'Leda'});
  assert.equal(step(), 'set up Mira');
  const r = ready(), next = () => r.studio.next(r.p);
  assert.equal(next().step, 'shots'); assert.match(next().do, /4 shots, 24s, about 70 credits/); r.yes(`${P1}/shots`);
  for (let i = 0; i < 20 && next().step !== 'edit'; i++) {
    const n = next(); assert.match(n.do, /^Make it/); r.make(n.target!); assert.equal(next().ask_user, true); r.yes(n.target!);
  }
  assert.equal(next().step, 'edit'); r.yes(`${P1}/edit`); assert.equal(next().step, 'final'); r.yes(`${V}/final`); assert.equal(next().step, 'done');
  const o = r.studio.overview(r.p); assert.deepEqual([o.videos[0].parts[0].images, o.videos[0].parts[0].clips, o.credits_used], ['2/2', '5/5', 50]);
  assert.match(readFileSync(join(r.studio.dir(r.p), 'PROGRESS.md'), 'utf8'), /\| part-01: Part 1 \| 24s \| done \| done \| 2\/2 \| 5\/5 \| done \|/);
});
test('no clip can be made before the shot list, images and characters are approved', () => {
  const s = ready();
  assert.throws(() => s.studio.clipRequest(s.p, `${P1}/s01/clip-all`), /not approved/); s.yes(`${P1}/shots`);
  assert.throws(() => s.studio.clipRequest(s.p, `${P1}/s01/clip-all`), /s01.start is not approved/); assert.throws(() => s.studio.imageRequest(s.p, `${P1}/s01/end`), /s01.start is not approved/);
  s.make(`${P1}/s01/start`); s.yes(`${P1}/s01/start`); s.make(`${P1}/s01/end`); s.yes(`${P1}/s01/end`);
  assert.ok(s.studio.clipRequest(s.p, `${P1}/s01/clip-all`).spec.endImage); assert.throws(() => s.studio.clipRequest(s.p, `${P1}/s02/clip-all`), /clip-en, clip-hi/);
  s.studio.change(s.p, (x) => { x.characters.Mira.ready = false; }); assert.throws(() => s.studio.clipRequest(s.p, `${P1}/s02/clip-hi`), /Mira is not set up/);
});
test('clip prompts carry the right line, language, voice and sound rules, without @', () => {
  const s = ready(); s.yes(`${P1}/shots`); for (const x of ['start', 'end']) { s.make(`${P1}/s01/${x}`); s.yes(`${P1}/s01/${x}`); }
  const hi = s.studio.clipRequest(s.p, `${P1}/s02/clip-hi`).spec, en = s.studio.clipRequest(s.p, `${P1}/s02/clip-en`).spec;
  assert.match(hi.prompt, /Mira says in Hindi, breathless but determined: "रोशनी/); assert.match(en.prompt, /in English.*The light is out/); assert.doesNotMatch(hi.prompt, /@|The light is out/); assert.match(hi.prompt, /No music/);
  assert.equal(hi.references[0], 'Mira'); assert.equal(hi.references.length, 2); assert.match(s.studio.clipRequest(s.p, `${P1}/s01/clip-all`).spec.prompt, /Nobody speaks/);
});
test('changing something after approval reopens only what it affects', () => {
  const s = ready(); s.yes(`${P1}/shots`); for (const x of ['start', 'end']) { s.make(`${P1}/s01/${x}`); s.yes(`${P1}/s01/${x}`); }
  s.edit((x) => { x[0].images[1].prompt = 'The same view, but the lamp glows red.'; });
  assert.equal(s.studio.next(s.p).target, `${P1}/s01/end`); s.make(`${P1}/s01/end`); s.yes(`${P1}/s01/end`); assert.equal(s.studio.next(s.p).target, `${P1}/s01/clip-all`);
  s.edit((x) => { x[1].seconds = 6; }); assert.equal(s.studio.next(s.p).step, 'shots');
  writeFileSync(join(s.part, 'script.md'), readFileSync(join(s.part, 'script.md'), 'utf8') + '\nNew ending.'); assert.equal(s.studio.next(s.p).step, 'script');
});
test('redo asks for a fresh take and keeps the words of the user', () => {
  const s = ready(); s.yes(`${P1}/shots`); const a = s.make(`${P1}/s01/start`); s.yes(`${P1}/s01/start`);
  const r = s.studio.decide(s.p, `${P1}/s01/start`, 'redo', 'too dark'); assert.match(r.next.do, /^Make it/);
  assert.notEqual(s.make(`${P1}/s01/start`).key, a.key); assert.match(readFileSync(join(s.studio.dir(s.p), 'PROGRESS.md'), 'utf8'), /redo .*too dark/);
});
test('an uploaded picture can be approved as a look', () => {
  const s = setup(); s.files(); s.yes('cast/Mira/look', {asset: 'my-mira'}); assert.equal(s.studio.look(s.p, 'Mira')!.asset, 'my-mira');
});
test('the check passes the example and catches each kind of mistake', () => {
  const s = ready(); const good = s.studio.check(s.p, V, 'part-01'); assert.deepEqual([good.errors, good.warnings, good.credits, good.seconds], [[], [], 70, 24]);
  const bad = (fn: (x: Shot[]) => void, want: RegExp) => { s.shotsFile(); s.edit(fn); assert.match(s.studio.check(s.p, V, 'part-01').errors.join('\n'), want); };
  bad((x) => { x[1].characters = []; }, /s02: @Mira is used but not listed/); bad((x) => { x[1].video_prompt = '@Meera turns.'; }, /@Meera is not in cast/);
  bad((x) => { x[1].mode = 'frames'; }, /voices do not work with start\/end/); bad((x) => { x[0].seconds = 6; }, /always 8 seconds/); bad((x) => { delete x[1].lines[0].text.hi; }, /missing in Hindi/);
  bad((x) => { x[1].lines[0].text.en = 'The light is out now.'; }, /not in script.md word for word/); bad((x) => { x[1].seconds = 3; }, /words do not fit/); bad((x) => { x[0].images[0].references = ['s02.ref1']; }, /not an earlier image/);
  bad((x) => { x[2].id = 's02'; }, /used twice/); bad((x) => { x[1].model = 'veo-lite'; }, /needs the model omni/); bad((x) => { delete x[3].on_screen_text!.hi; }, /on_screen_text is missing/);
  s.shotsFile(); s.edit((x) => { (x[1] as {kind: string}).kind = 'talk'; }); assert.throws(() => s.studio.check(s.p, V, 'part-01'), /s02: kind/);
});
test('folders cannot escape, names are safe, costs and plans add up', () => {
  const {studio, p} = setup(); assert.throws(() => studio.dir('../x')); assert.throws(() => studio.dir(p, '..')); assert.throws(() => studio.decide(p, '../../etc/script', 'approve', 'x'));
  assert.throws(() => studio.createProject({title: 'Lighthouse Tales', flow_project: 'x', style: 'long enough style', aspect: '9:16', resolution: '720p', languages: ['en']}), /already exists/);
  const long = studio.addVideo(p, {title: 'Long One', seconds: 420, part_seconds: 90}); assert.deepEqual([long.video, long.parts.length, long.parts.reduce((n, x) => n + x.seconds, 0)], ['02-long-one', 5, 420]);
  assert.deepEqual([clipCost('omni', '720p', 8), clipCost('omni', '720p', 12), clipCost('omni', '360p', 8), clipCost('veo-lite', '720p', 8)], [24, 42, 8, 10]); assert.ok(planCost(420, 2, '720p').credits > planCost(420, 1, '720p').credits);
  assert.deepEqual(tags('@Mira and @Old-King, a@b.com'), ['Mira', 'Old-King']);
});
test('pausing is remembered until the next decision', () => {
  const s = setup(); s.files(); s.studio.pause(s.p, 'enough for today', 'tomorrow 7pm'); assert.equal(s.studio.overview(s.p).paused!.until, 'tomorrow 7pm'); s.yes(`${V}/outline`); assert.equal(s.studio.overview(s.p).paused, undefined);
});
test('login works out Chrome on each system', () => {
  assert.equal(loginCommand('darwin', {}, () => false)[0], 'open'); assert.match(loginCommand('win32', {PROGRAMFILES: 'C:\\P'}, () => true)[0], /chrome\.exe$/); assert.match(loginCommand('linux', {}, () => true)[0], /google-chrome/);
  assert.throws(() => loginCommand('linux', {}, () => false), /not found/);
});
test('the check notices dropped, extra and badly drawn shots, and explains costs per shot', () => {
  const s = ready(), errs = (fn: (x: Shot[]) => void) => { s.shotsFile(); s.edit(fn); const r = s.studio.check(s.p, V, 'part-01'); return [...r.errors, ...r.warnings].join('\n'); };
  assert.match(errs((x) => { x.splice(2, 1); }), /s03 is in script.md but not in shots.json/); assert.match(errs((x) => { x.push({...x[3], id: 's05'}); }), /s05 is in shots.json but not in script/);
  assert.match(errs((x) => { x[0].images[0].references.push('@Mira'); }), /shows @Mira, who is not listed/); assert.match(errs((x) => { x[1].video_prompt += ' Sad music.'; }), /leave music/); assert.match(errs((x) => { x[1].seconds = 12; }), /costs double/);
  s.shotsFile(); assert.deepEqual(s.studio.check(s.p, V, 'part-01').table.map((x) => x.credits), [10, 30, 30, 0]);
  assert.equal(errs((x) => { delete x[0].model; x[0].seconds = 5; }), ''); // a short action shot falls back to omni
});
test('a narrator needs only a voice, and speaks in the clip through it', () => {
  const s = ready(), f = join(s.studio.dir(s.p), 'cast.json'), j = JSON.parse(readFileSync(f, 'utf8')); j.cast[1].kind = 'narrator'; delete j.cast[1].look; writeFileSync(f, JSON.stringify(j));
  s.edit((x) => { x[2].characters = []; x[2].video_prompt = 'The dark tower.'; }); assert.equal(s.studio.look(s.p, 'Keeper'), undefined); assert.equal(s.studio.castReady(s.p, 'Keeper'), true);
  s.yes(`${P1}/shots`); for (const x of ['start', 'end']) { s.make(`${P1}/s01/${x}`); s.yes(`${P1}/s01/${x}`); }
  const c = s.studio.clipRequest(s.p, `${P1}/s03/clip-en`).spec; assert.equal(c.references[0], 'keeper-voice'); assert.match(c.prompt, /narrator who is heard but never seen says in English/);
});
test('a resolution or voice change after approval is not carried over silently', () => {
  const s = ready(), f = (n: string) => join(s.studio.dir(s.p), n), change = (n: string, a: string, b: string) => writeFileSync(f(n), readFileSync(f(n), 'utf8').replace(a, b));
  change('project.json', '"720p"', '"360p"'); s.edit((x) => { x[0].model = 'omni'; }); s.yes(`${P1}/shots`); change('project.json', '"360p"', '"720p"'); assert.equal(s.studio.next(s.p).step, 'shots');
  change('cast.json', 'Low, rough, unhurried', 'Low and smooth'); assert.equal(s.studio.next(s.p).step, 'voice of Keeper'); s.yes('cast/Keeper/voice', {choice: 'Algenib'}); assert.equal(s.studio.next(s.p).step, 'set up Keeper');
});
test('a new take or a new part reopens the edit and the final approval', () => {
  const s = ready(); s.yes(`${P1}/shots`);
  const finish = () => { for (let i = 0; i < 20 && s.studio.next(s.p).do.startsWith('Make it'); i++) { const t = s.studio.next(s.p).target!; s.make(t); s.yes(t); } };
  finish(); s.yes(`${P1}/edit`); s.yes(`${V}/final`); assert.equal(s.studio.next(s.p).step, 'done');
  s.studio.decide(s.p, `${P1}/s02/clip-en`, 'redo', 'eyes look odd'); finish(); assert.equal(s.studio.next(s.p).step, 'edit'); s.yes(`${P1}/edit`); assert.equal(s.studio.next(s.p).step, 'final'); s.yes(`${V}/final`);
  s.studio.changeVideo(s.p, V, {parts: [{title: 'One', seconds: 24}, {title: 'Two', seconds: 30}]}); assert.equal(s.studio.next(s.p).target, `${V}/part-02/script`);
});
test('a video can be resized, not duplicated, and never loses a written part', () => {
  const s = setup(); assert.throws(() => s.studio.addVideo(s.p, {title: 'the light', seconds: 60, part_seconds: 90}), /change_video/);
  assert.equal(s.studio.changeVideo(s.p, V, {seconds: 180}).parts.length, 2); writeFileSync(join(s.studio.dir(s.p, 'videos', V, 'parts', 'part-02'), 'script.md'), 'x'); assert.throws(() => s.studio.changeVideo(s.p, V, {seconds: 45}), /part-02 already has a script/);
});
test('text sent back stays "to change" until it changes, and wrong targets explain themselves', () => {
  const s = setup(); s.files(); assert.match(s.studio.decide(s.p, `${V}/outline`, 'redo', 'more tension').next.do, /Change outline.md.*more tension/);
  writeFileSync(join(s.studio.dir(s.p, 'videos', V), 'outline.md'), 'A worse storm. @Mira must climb.'); assert.match(s.studio.next(s.p).do, /^Show outline/);
  assert.throws(() => s.yes('part-01/script'), /Write it like 01-the-light\/part-01\/script/);
});
test('nothing assumes a story, a person or a drawn style: a product explainer with a narrator, a robot and an object', () => {
  const root = mkdtempSync(join(tmpdir(), 'studio-')), store = new Store(join(root, 'data')), studio = new Studio(join(root, 'projects'), store);
  const p = studio.createProject({title: 'Kettle launch', flow_project: 'Kettle launch', style: 'clean product photography, soft daylight', aspect: '16:9', resolution: '720p', languages: ['en', 'es', 'ja']});
  const v = studio.addVideo(p, {title: 'Why it is quiet', seconds: 18, part_seconds: 60}).video, at = `${v}/part-01`, dir = studio.dir(p, 'videos', v, 'parts', 'part-01');
  writeFileSync(join(studio.dir(p), 'cast.json'), JSON.stringify({cast: [
    {name: 'Kettle', kind: 'object', look: 'A small matte-white electric kettle with a copper handle and one round button.'},
    {name: 'Rover', kind: 'character', framing: 'full body, side view', look: 'A knee-high delivery robot with six wheels and an orange flag.'},
    {name: 'Kitchen', kind: 'place', look: 'A bright small kitchen with pale wood shelves and one window.'},
    {name: 'Guide', kind: 'narrator', voice: {gender: 'any', traits: ['professional', 'energetic'], performance: 'Clear and friendly.', line: 'It boils in silence.'}}]}));
  writeFileSync(join(dir, 'script.md'), '| s01 | @Rover brings @Kettle |\n| s02 | @Guide: It boils in silence. Hierve en silencio. 静かに沸きます。 |\n| s03 | @Kettle in the @Kitchen |');
  writeFileSync(join(dir, 'shots.json'), JSON.stringify({shots: [
    {id: 's01', kind: 'action', seconds: 8, characters: ['Rover'], place: 'Kitchen', action: '@Rover brings @Kettle.', images: [{slot: 'start', prompt: '@Rover carries @Kettle into @Kitchen.', references: ['@Rover', '@Kettle', '@Kitchen']}], video_prompt: 'The robot rolls in slowly and stops.'},
    {id: 's02', kind: 'talking', seconds: 5, action: 'Steam rises.', images: [{slot: 'ref1', use: '@Kettle'}], lines: [{speaker: 'Guide', text: {en: 'It boils in silence.', es: 'Hierve en silencio.', ja: '静かに沸きます。'}}], video_prompt: 'Close-up of @Kettle as steam rises. The camera stays still.'},
    {id: 's03', kind: 'still', seconds: 5, place: 'Kitchen', action: 'End card.', images: [{slot: 'ref1', prompt: '@Kettle alone on a shelf in @Kitchen.', references: ['@Kettle', '@Kitchen']}]}]}));
  const r = studio.check(p, v, 'part-01'); assert.deepEqual(r.errors, []);
  const look = (n: string) => studio.imageRequest(p, `cast/${n}/look`).spec.prompt;
  assert.match(look('Kettle'), /Only this one object.*clean product photography/); assert.match(look('Rover'), /full body, side view/); assert.doesNotMatch(look('Rover'), /waist up/);
  for (const n of ['Kettle', 'Rover', 'Kitchen']) assert.doesNotMatch(look(n), /anime|drawn|ink/i);
  assert.equal(studio.castReady(p, 'Kettle'), false); const q = studio.imageRequest(p, 'cast/Kettle/look'), j = store.create(q.spec, 0, q.label, studio.jobKey(p, 'cast/Kettle/look', q.hash, 1)); j.file = 'k.png'; store.move(j, 'done');
  studio.decide(p, 'cast/Kettle/look', 'approve', 'yes'); assert.equal(studio.castReady(p, 'Kettle'), true); assert.ok(at);
});
test('the edit kit lists approved work in order, with captions in the exact words of the script', () => {
  const s = ready(); s.yes(`${P1}/shots`); assert.throws(() => s.studio.editKit(s.p, V, 'part-01', 'en'), /Not ready to edit/);
  for (let i = 0; i < 20 && s.studio.next(s.p).do.startsWith('Make it'); i++) { const t = s.studio.next(s.p).target!; s.make(t); s.yes(t); }
  assert.equal(s.studio.next(s.p).step, 'edit'); const k = s.studio.editKit(s.p, V, 'part-01', 'hi');
  assert.deepEqual(k.shots.map((x) => [x.shot, x.type, x.start]), [['s01', 'clip', 0], ['s02', 'clip', 8], ['s03', 'clip', 13], ['s04', 'still', 18]]); assert.ok(k.shots.every((x) => x.file!.startsWith(s.studio.dir(s.p)))); assert.match(k.shots[1].file!, /hi/); assert.equal(k.shots[3].on_screen_text, 'आगे जारी');
  const srt = readFileSync(k.captions!, 'utf8'); assert.match(srt, /^1\n00:00:08,300 --> 00:00:\d\d,\d{3}\nरोशनी बुझ गई।\n/); assert.match(srt, /किसी को ऊपर जाना होगा।/); assert.match(srt, /00:00:17,800\nआज रात|--> 00:00:17,800/); assert.throws(() => s.studio.editKit(s.p, V, 'part-01', 'fr'), /no French/);
});
test('a wide project that is also cut to vertical keeps people in the centre and asks for the final shape', () => {
  const s = ready(), f = join(s.studio.dir(s.p), 'project.json'), shot = `${P1}/s01/start`, centre = /stays in the centre of the frame/;
  const image = () => s.studio.imageRequest(s.p, shot).spec, look = () => s.studio.imageRequest(s.p, 'cast/Mira/look').spec.prompt, before = look();
  assert.doesNotMatch(image().prompt, centre);
  const set = (x: object) => writeFileSync(f, JSON.stringify({...JSON.parse(readFileSync(f, 'utf8')), ...x}));
  set({also_vertical: true}); assert.throws(() => s.studio.project(s.p), /16:9/); set({aspect: '16:9'});
  assert.match(image().prompt, centre); assert.equal(image().aspect, '16:9'); assert.equal(look(), before);
  s.edit((x) => { x[0].characters = ['Mira', 'Keeper']; }); assert.match(s.studio.check(s.p, V, 'part-01').warnings.join(), /s01.*middle third/); s.shotsFile();
  s.yes(`${P1}/shots`); for (let i = 0; i < 20 && s.studio.next(s.p).do.startsWith('Make it'); i++) { const t = s.studio.next(s.p).target!; if (/clip-en$/.test(t)) assert.match(s.studio.clipRequest(s.p, t).spec.prompt, centre); s.make(t); s.yes(t); }
  assert.match(s.studio.next(s.p).do, /vertical \(9:16\), wide \(16:9\) or both/); assert.match(s.studio.editKit(s.p, V, 'part-01', 'en').shape!, /or both/);
  s.yes(`${P1}/edit`); assert.equal(s.studio.next(s.p).step, 'final'); assert.match(s.studio.next(s.p).do, /or both/);
});
test('an approved upload keeps a file, so a still can use it; one that exists only in Flow is reported', () => {
  const run = (keep: boolean) => {
    const s = ready(), up = join(mkdtempSync(join(tmpdir(), 'up-')), 'Photo.PNG'); writeFileSync(up, 'x');
    if (keep) assert.equal(s.studio.keepUpload(s.p, up, 'my-tower'), join(s.studio.dir(s.p, 'uploads'), 'my-tower.png'));
    s.yes('cast/Lighthouse/look', {asset: 'my-tower'}); s.edit((x) => { const still = x.find((y) => y.kind === 'still')!; still.images = [{slot: 'ref1', use: '@Lighthouse', references: []}]; }); s.yes(`${P1}/shots`);
    for (let i = 0; i < 20 && s.studio.next(s.p).do.startsWith('Make it'); i++) { const t = s.studio.next(s.p).target!; s.make(t); s.yes(t); }
    return {s, k: s.studio.editKit(s.p, V, 'part-01', 'en')};
  };
  const {s, k} = run(true); assert.equal(k.shots[3].file, join(s.studio.dir(s.p, 'uploads'), 'my-tower.png')); assert.equal('missing_files' in k, false);
  const {k: gone} = run(false); assert.equal(gone.shots[3].file, undefined); assert.match((gone as {missing_files?: string}).missing_files!, /^s04: approved in Flow/);
});
test('undo brings back the same options, and choosing the same one restores what was built on it', () => {
  const s = ready(); s.yes(`${P1}/shots`); const t = `${P1}/s01/start`, one = s.make(t, 1), two = s.make(t, 2); s.studio.decide(s.p, t, 'approve', '1', {choice: '1'});
  for (let i = 0; i < 20 && s.studio.next(s.p).step.startsWith('image'); i++) { const x = s.studio.next(s.p).target!; s.make(x); s.yes(x); }
  const clip = `${P1}/s01/clip-all`, made = s.make(clip), r = s.studio.clipRequest(s.p, clip), waiting = s.store.create(r.spec, 10, 'again', s.studio.jobKey(s.p, clip, r.hash, 2));
  s.store.move(Object.assign(made, {submittedAt: new Date().toISOString()}), 'done'); const u = s.studio.decide(s.p, t, 'undo', 'wrong one') as any;
  assert.deepEqual([u.decision, u.was, u.cancelled, u.already_made_from_it.count, u.already_made_from_it.credits], ['undo', '1', [waiting.asset], 1, 10]); assert.equal(s.store.get(waiting.id).state, 'cancelled'); assert.equal(s.store.get(made.id).state, 'done');
  assert.equal(u.next.target, t); assert.deepEqual(u.next.jobs, [one.id, two.id]); assert.match(u.next.do, /Show the finished/); assert.throws(() => s.studio.decide(s.p, t, 'undo', 'x'), /nothing to undo/);
  s.studio.decide(s.p, t, 'approve', '1', {choice: '1'}); assert.equal(s.studio.clipRequest(s.p, clip).hash, r.hash); s.studio.decide(s.p, t, 'approve', '2', {choice: '2'}); assert.throws(() => s.studio.clipRequest(s.p, clip), /s01.end is not approved/); // the end image was made from the other start image
  const look = s.studio.decide(s.p, 'cast/Mira/look', 'undo', 'not her') as any; assert.match(look.in_flow, /Mira is already set up/); assert.equal((s.studio.decide(s.p, 'cast/Mira/voice', 'undo', 'too high') as any).in_flow, undefined); assert.equal(look.next.target, 'cast/Mira/look'); assert.match(readFileSync(join(s.studio.dir(s.p), 'PROGRESS.md'), 'utf8'), /undo `cast\/Mira\/look`: not her/);
});
test('work that does not depend on an open approval is ready at the same time', () => {
  const s = setup(), steps = () => s.studio.ready(s.p).map((x) => x.step); s.files(); assert.deepEqual(steps(), ['outline']); s.yes(`${V}/outline`); assert.deepEqual(steps(), ['script']); s.yes(`${P1}/script`); assert.deepEqual(steps(), ['connect to Flow']); s.studio.change(s.p, (x) => { x.flow_ready = true; });
  const all = steps(); for (const x of ['look of Mira', 'voice of Mira', 'look of Keeper', 'voice of Keeper', 'look of Lighthouse', 'shots']) assert.ok(all.includes(x), `${x} in ${all}`); assert.ok(!all.some((x) => /^(image|clip|set up)/.test(x))); assert.equal(s.studio.next(s.p).step, all[0]);
  s.make('cast/Mira/look'); s.store.addQuestion({id: 'q', text: 'Mira?', buttons: [], project: s.p, targets: ['cast/Mira/look'], messages: [], at: '2026', state: 'open'}); const mira = s.studio.ready(s.p).find((x) => x.target === 'cast/Mira/look')!; assert.deepEqual([mira.asked, mira.ask_user], [true, false]); assert.match(mira.do, /Already asked/);
  s.shotsFile(); s.yes(`${P1}/shots`); for (const n of ['Lighthouse', 'Mira', 'Keeper']) { if (n !== 'Mira') s.make(`cast/${n}/look`); s.yes(`cast/${n}/look`); }
  const now = steps(); assert.ok(now.includes('voice of Mira')); assert.ok(now.includes('image s01.start')); assert.ok(!now.includes('image s01.end'), 'it is made from s01.start'); assert.ok(!now.some((x) => x.startsWith('clip')));
});
test('what was chosen without an answer carries free work, but no character in Flow and no clip until the user confirms it', () => {
  const s = ready(); s.yes(`${P1}/shots`); for (let i = 0; i < 20 && s.studio.next(s.p).step.startsWith('image'); i++) { const x = s.studio.next(s.p).target!; s.make(x); s.studio.decide(s.p, x, 'approve', '(no answer in time)', {auto: true}); }
  const guesses = s.studio.unconfirmed(s.p, V, 'part-01'); assert.ok(guesses.includes(`${P1}/s01/start`)); assert.deepEqual(s.studio.overview(s.p).chosen_without_an_answer, guesses); assert.match(s.studio.ready(s.p).find((x) => x.step.startsWith('clip'))!.do, /First the user must confirm/);
  const was = s.studio.state(s.p).approvals[guesses[0]]; for (const t of guesses) s.studio.decide(s.p, t, 'approve', 'keep them'); assert.deepEqual(s.studio.unconfirmed(s.p, V, 'part-01'), []); assert.equal(s.studio.state(s.p).approvals[guesses[0]].asset, was.asset); assert.doesNotMatch(s.studio.ready(s.p).find((x) => x.step.startsWith('clip'))!.do, /confirm/);
  s.studio.change(s.p, (x) => { x.approvals['cast/Mira/look'].auto = true; delete x.characters.Mira; }); const up = s.studio.ready(s.p).find((x) => x.step === 'set up Mira')!; assert.equal(up.ask_user, true); assert.match(up.do, /confirm it/);
});
test('one channel logo serves every project: asked for until it is set or refused, and never taken from elsewhere on the computer', () => {
  const s = setup(), root = join(s.studio.dir(s.p), '..'), sent = join(s.store.dir, 'received'), at = (d: string, n: string) => { mkdirSync(d, {recursive: true}); writeFileSync(join(d, n), n); return join(d, n); };
  assert.match(s.studio.logo().not_set!, /set_logo/); const out = at(mkdtempSync(join(tmpdir(), 'out-')), 'private.png');
  for (const [bad, why] of [[out, /inside the projects folder/], [join(root, 'none.png'), /no file/], [at(root, 'x.svg'), /must be a PNG/]] as const) assert.throws(() => s.studio.setLogo(bad), why);
  const one = s.studio.setLogo(at(sent, '1.png')).file!; assert.match(one, /channel-logo\.png$/); assert.equal(readFileSync(one, 'utf8'), '1.png');
  const two = s.studio.setLogo(at(sent, '2.jpg')).file!; assert.match(two, /channel-logo\.jpg$/); assert.throws(() => readFileSync(one)); assert.equal(s.studio.setLogo(two).file, two);
  assert.ok(s.studio.setLogo().none); assert.throws(() => readFileSync(two)); s.studio.setLogo(at(sent, '1.png')); assert.ok(s.studio.logo().file); assert.deepEqual(s.studio.names(), [s.p]);
});
