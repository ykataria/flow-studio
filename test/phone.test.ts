import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, statSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {after, test} from 'node:test';
import {loadPhone, pair, Phone, savePhone, Telegram, validToken} from '../src/phone.ts';
import {ME, telegram, TOKEN} from './telegram.ts';

const open: {close: () => void}[] = [];
const fake = async () => { const t = await telegram(), root = mkdtempSync(join(tmpdir(), 'phone-')), api = new Telegram(TOKEN, t.base); open.push(t); return {...t, root, api, phone: new Phone({token: TOKEN, bot: 'b', chat: ME}, root, api)}; };
after(() => open.forEach((s) => s.close()));

test('files: right kind of message, only from the projects folder, never settings or links out of it', async () => {
  const f = await fake(), at = (n: string) => join(f.root, n); mkdirSync(at('p')); for (const n of ['p/a.png', 'p/b.mp4', 'p/c.md', 'p/state.json']) writeFileSync(at(n), 'x');
  await f.phone.send('Two looks', [{path: at('p/a.png'), caption: '1'}, {path: at('p/b.mp4')}, {path: at('p/c.md')}]); assert.deepEqual(f.calls.map((c) => c.method), ['sendPhoto', 'sendVideo', 'sendDocument', 'sendMessage']);
  const out = join(mkdtempSync(join(tmpdir(), 'out-')), 'secret.png'); writeFileSync(out, 'x'); symlinkSync(out, at('p/link.png'));
  for (const bad of [out, at('p/link.png'), at('p/../../x.png')]) await assert.rejects(f.phone.send('', [{path: bad}]), /Only files inside|There is no file/); await assert.rejects(f.phone.send('', [{path: at('p/state.json')}]), /not a picture/); assert.equal(f.calls.length, 4);
  await f.phone.send('long '.repeat(2000)); assert.ok(f.calls.length > 6);
});
test('the token never appears in an error, and is stored for this user only', async () => {
  const f = await fake(); f.drop(1); await assert.rejects(f.api.call('getMe'), (e: Error) => /offline/.test(e.message) && !JSON.stringify([e.message, e.stack, String(e.cause)]).includes(TOKEN));
  await assert.rejects(new Telegram(`999999999:${'G'.repeat(35)}`, f.base).call('getMe'), /does not accept/); assert.equal(validToken(TOKEN), true); assert.equal(validToken('hello'), false);
  const file = join(f.root, 'home', 'telegram.json'); assert.equal(loadPhone(file), undefined); savePhone(file, {token: TOKEN, bot: 'b', chat: 1}); assert.equal(loadPhone(file)!.chat, 1); if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
});
test('pairing needs the code from the terminal, in a private chat', async () => {
  const f = await fake(), p = pair(f.api, '482173', 1); f.text('hello', {chat: 5}); f.text('111111', {chat: 6}); f.text('482173', {chat: 7, type: 'group'}); f.text('482 173'); assert.equal(await p, ME); assert.equal(f.queue.length, 0);
});
