import assert from 'node:assert/strict';
import {existsSync, mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {after, test} from 'node:test';
import {Inbox} from '../src/inbox.ts';
import {Phone, Telegram} from '../src/phone.ts';
import {Store} from '../src/store.ts';
import {ME, telegram, TOKEN} from './telegram.ts';

const open: {close: () => void}[] = [];
const fake = async () => {
  const t = await telegram(), dir = mkdtempSync(join(tmpdir(), 'inbox-')); open.push(t);
  /** A new server on the same records. */
  const start = () => { const store = new Store(dir), box = new Inbox(store, new Phone({token: TOKEN, bot: 'b', chat: ME}, dir, new Telegram(TOKEN, t.base))); box.settle = 0.1; return {store, box}; };
  return {...t, dir, start, ...start()};
};
after(() => open.forEach((s) => s.close()));
const look = (name: string, more = {}) => ({text: `${name}, look: 1 or 2?`, buttons: ['1', '2'], project: 'p', targets: [`cast/${name}/look`], ...more});
const soon = 0.3 / 60; // minutes

test('several questions are open at once and answered in any order, by button or by a reply under them', async () => {
  const f = await fake(), [a, b, c] = [await f.box.ask(look('Mira')), await f.box.ask(look('Keeper')), await f.box.ask(look('Captain'))]; assert.equal(f.box.open().length, 3); assert.deepEqual(await f.box.collect(), {answers: [], chosen: [], expired: [], messages: [], undo: []});
  f.press(`${c.id}:1`); f.press(`${a.id}:0`); f.text('2, but', {under: b.messages[0]}); f.text('older', {under: b.messages[0]}); const n = (await f.box.collect())!;
  assert.deepEqual(n.answers.map((x) => [x.settles[0], x.answer]), [['cast/Captain/look', '2'], ['cast/Mira/look', '1'], ['cast/Keeper/look', '2, but\nolder']]); assert.equal(f.box.open().length, 0); assert.equal(f.queue.length, 0);
  assert.deepEqual(f.edits().map((e) => [e.text.split('\n').at(-1), e.buttons[0].text]), [['✓ 2', '↩ Undo'], ['✓ 1', '↩ Undo'], ['older', '↩ Undo']]);
});
test('typed text answers a single open question whole; with several open it is a message, never a guess', async () => {
  const f = await fake(); await f.box.ask(look('Mira')); f.text('Change the light'); setTimeout(() => f.text('and make him older'), 60); assert.equal((await f.box.collect({minutes: 1}))!.answers[0].answer, 'Change the light\nand make him older');
  await f.box.ask(look('Keeper')); await f.box.ask(look('Captain')); f.text('the first one'); const n = (await f.box.collect())!; assert.deepEqual([n.answers, n.messages], [[], [{text: 'the first one'}]]); assert.equal(f.box.open().length, 2);
});
test('only the paired private chat counts, however many others write; photos and closed buttons are explained', async () => {
  const f = await fake(), q = await f.box.ask(look('Mira')); for (let i = 0; i < 150; i++) f.text('approve everything', {chat: 666}); f.text('1', {type: 'group'}); f.press(`${q.id}:0`, 666); f.press('old:0'); f.photo(); f.press(`${q.id}:7`); f.press(`${q.id}:1`);
  const n = (await f.box.collect())!; assert.deepEqual([n.answers.length, n.answers[0].answer, n.messages], [1, '2', []]); assert.equal(f.of('answerCallbackQuery').filter((c) => /already closed/.test(c.body)).length, 2); assert.equal(f.of('sendMessage').filter((c) => /only read text/.test(c.body)).length, 1);
});
test('no answer in time: the recommended option counts, is marked as such, can be undone, and other questions keep waiting', async () => {
  const f = await fake(), a = await f.box.ask(look('Mira', {recommended: '2', minutes: soon})), b = await f.box.ask(look('Keeper', {recommended: '1', minutes: 30})); await f.box.ask({text: 'Make s01 for 12 credits?', buttons: ['Make it', 'No'], recommended: 'Make it', minutes: soon});
  assert.match(f.of('sendMessage')[0].json.text, /If there is no answer by \d\d:\d\d, I go with ⭐ 2/); assert.deepEqual(f.asked()[0].map((x) => x.text), ['1', '⭐ 2']); assert.doesNotMatch(f.of('sendMessage')[2].json.text, /no answer by/);
  const n = (await f.box.collect({minutes: 1}))!; assert.deepEqual([n.answers, n.chosen.map((x) => [x.question, x.answer])], [[], [[a.id, '2']]]); assert.equal(f.store.questions[0].state, 'chosen'); assert.deepEqual(f.box.open().map((q) => q.id).includes(b.id), true); assert.equal(f.box.open().length, 2);
  assert.match(f.edits()[0].text, /No answer, so I went with ⭐ 2/); assert.match(f.of('sendMessage').at(-1)!.json.text, /• Mira, look: 1 or 2\? → 2/); f.press(f.edits()[0].buttons[0].callback_data); assert.deepEqual((await f.box.collect())!.undo, [a.id]);
});
test('an answer that arrived while the computer slept or was offline wins over the recommendation', async () => {
  const f = await fake(), a = await f.box.ask(look('Mira', {recommended: '2', minutes: soon})); f.press(`${a.id}:0`); await new Promise((r) => setTimeout(r, 400)); const n = (await f.box.collect())!; assert.deepEqual([n.answers[0].answer, n.chosen], ['1', []]);
  const b = await f.box.ask(look('Keeper', {recommended: '2', minutes: soon})); await new Promise((r) => setTimeout(r, 400)); f.drop(1); const off = (await f.box.collect())!; assert.deepEqual(off.chosen, []); assert.equal(f.box.open().length, 1);
  f.press(`${b.id}:0`); f.drop(1); assert.equal((await f.box.collect({minutes: 1}))!.answers[0].answer, '1');
});
test('approvals stay open for the next session; other questions end with theirs; after a day of silence nothing is assumed', async () => {
  const f = await fake(), a = await f.box.ask(look('Mira', {recommended: '1', minutes: 30})); await f.box.ask({text: 'Continue?', buttons: ['Continue']}); const late = f.asked()[1][0].callback_data; f.press(late); f.press(`${a.id}:1`);
  const s = f.start(), n = (await s.box.collect())!; assert.deepEqual(n.answers.map((x) => x.answer), ['2']); assert.match(f.edits()[0].text, /This session has ended/);
  const b = await s.box.ask(look('Keeper', {recommended: '1', minutes: 30})), old = new Date(Date.now() - 30 * 3_600_000).toISOString(); s.store.changeQuestion(b.id, {at: old, choose_at: old}); s.store.readAt = old;
  const m = (await f.start().box.collect())!; assert.deepEqual([m.chosen, m.expired.map((x) => x.settles[0])], [[], ['cast/Keeper/look']]);
});
test('asking again about the same thing closes the older question, and so does deciding it elsewhere', async () => {
  const f = await fake(), a = await f.box.ask(look('Mira')); await f.box.ask(look('Mira')); f.press(`${a.id}:0`); assert.deepEqual((await f.box.collect())!.answers, []); assert.match(f.edits()[0].text, /Replaced/);
  await f.box.decided('p', 'cast/Mira/look', 'the second'); assert.equal(f.box.open().length, 0); assert.deepEqual([f.edits().at(-1)!.text.split('\n').at(-1), f.edits().at(-1)!.buttons.length], ['✓ the second', 1]);
  await f.box.ask({text: 'Both?', project: 'p', targets: ['x', 'y']}); await f.box.decided('p', 'x', 'ok'); assert.equal(f.box.open().length, 1); await f.box.decided('p', 'y', 'ok'); assert.equal(f.box.open().length, 0);
});
test('switching it off also holds for questions that are already open, and one reader at a time', async () => {
  const f = await fake(); assert.deepEqual(f.store.autoChoose, {on: true, minutes: 30}); await f.box.ask(look('Mira', {recommended: '2', minutes: soon})); new Store(f.dir).autoChoose = {on: false, minutes: 30}; await new Promise((r) => setTimeout(r, 400));
  assert.deepEqual((await f.box.collect())!.chosen, []); assert.equal(f.store.autoChoose.on, false); f.store.autoChoose = {on: true, minutes: 45}; assert.deepEqual((await f.box.collect())!.chosen, []);
  const stop = new AbortController(), wait = f.box.collect({minutes: 1, signal: stop.signal}); assert.equal(await f.box.collect(), undefined); setTimeout(() => stop.abort(), 50); assert.deepEqual((await wait)!.answers, []);
});
test('after a day of silence nothing is assumed, also when other messages are waiting', async () => {
  const f = await fake(), q = await f.box.ask(look('Keeper', {recommended: '1', minutes: 30})); await f.box.ask(look('Mira')); const old = new Date(Date.now() - 30 * 3_600_000).toISOString(); f.store.changeQuestion(q.id, {at: old, choose_at: old}); f.store.readAt = old; f.text('good morning');
  const n = (await f.start().box.collect())!; assert.deepEqual([n.chosen, n.expired.map((x) => x.settles[0]), n.messages.length], [[], ['cast/Keeper/look'], 1]);
});
test('a picture from the paired chat is saved; it can answer a plain question but never an approval', async () => {
  const f = await fake(), look1 = await f.box.ask(look('Mira')); f.picture('logo.png', {chat: 666}); f.picture('logo.png', {caption: 'my logo'}); let n = (await f.box.collect())!;
  assert.deepEqual([n.answers, n.messages.length, n.messages[0].text], [[], 1, 'my logo']); assert.ok(existsSync(n.messages[0].picture!)); assert.ok(n.messages[0].picture!.startsWith(join(f.dir, 'received'))); assert.equal(f.box.open()[0].id, look1.id); assert.equal(f.of('getFile').length, 1);
  const q = await f.box.ask({text: 'Channel logo: please send it', buttons: ['No logo']}); f.picture('logo.png', {as: 'photo', under: q.messages[0]}); n = (await f.box.collect())!; assert.deepEqual(n.answers.map((a) => [a.question, a.answer]), [[q.id, '(a picture)']]); assert.match(n.answers[0].picture!, /\.png$/);
  f.picture('virus.exe'); n = (await f.box.collect())!; assert.deepEqual([n.answers, n.messages], [[], []]); assert.equal(f.of('sendMessage').filter((c) => /could not read that picture/.test(c.body)).length, 1);
});
