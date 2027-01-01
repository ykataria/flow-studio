// Connects the user's own Telegram bot. Run it yourself in a terminal, so the token never passes through a chat with Claude.
import {randomInt} from 'node:crypto';
import {createInterface} from 'node:readline';
import {DATA, PHONE} from './config.ts';
import {loadPhone, pair, savePhone, Telegram, validToken} from './phone.ts';
import {Store} from './store.ts';

if (!process.stdin.isTTY) { console.error('Run this in your own terminal window: npm run telegram'); process.exit(1); }
const stop = (m: string): never => { console.error(m); process.exit(1); };
const rl = createInterface({input: process.stdin, output: process.stdout, terminal: true});
const token = await new Promise<string>((done) => {
  rl.question('Paste the bot token from @BotFather (it stays hidden), then press Enter: ', (a) => done(a.trim()));
  (rl as unknown as {_writeToOutput: () => void})._writeToOutput = () => {};
});
rl.close();
console.log('');
if (!validToken(token)) stop('That does not look like a bot token (numbers, a colon, then a long code). Nothing was saved.');
if (loadPhone(PHONE)?.token === token && new Store(DATA).holder()) stop('An open Claude session is reading this bot\'s messages. Close that session, then run this again. Nothing was changed.');
try {
  const api = new Telegram(token), me = await api.call<{username: string}>('getMe'), code = String(randomInt(100_000, 1_000_000));
  console.log(`Found your bot: @${me.username}\n\nOn your phone, open https://t.me/${me.username}, press Start, and send this code:\n\n    ${code}\n\nWaiting up to 10 minutes...`);
  const chat = await pair(api, code);
  if (!chat) stop('No code arrived. Nothing was saved. Run this again when you are ready.');
  savePhone(PHONE, {token, bot: me.username, chat: chat!});
  await api.call('sendMessage', {chat_id: chat, text: 'Connected. Questions about your videos will come here. Only this chat is listened to.'});
  console.log(`\nConnected. Saved in ${PHONE}, readable only by you.\nTo disconnect, delete that file. To cancel the token, send /revoke to @BotFather.`);
} catch (e) { stop((e as Error).message); }
