// Questions and approvals on the user's phone, through their own private Telegram bot. No plugin, connector or web server:
// this process asks Telegram for new messages. Exactly one chat, paired from the terminal, is ever listened to.
import {execFile} from 'node:child_process';
import {chmodSync, existsSync, mkdirSync, mkdtempSync, openAsBlob, readFileSync, realpathSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename, dirname, extname, join, sep} from 'node:path';
import {promisify} from 'node:util';

export type PhoneConfig = {token: string; bot: string; chat: number};
type Message = {message_id: number; date: number; text?: string; caption?: string; photo?: {file_id: string}[]; document?: {file_id: string; mime_type?: string}; reply_to_message?: {message_id: number}; chat: {id: number; type: string}; from?: {id: number}};
type Update = {update_id: number; message?: Message; callback_query?: {id: string; data?: string; from: {id: number}; message?: Message}};
/** What the paired user did in the chat. */
export type Event = {kind: 'tap'; tap: string; question: string; button: number} | {kind: 'undo'; tap: string; question: string} | {kind: 'text'; text: string; reply_to?: number} | {kind: 'picture'; file: string; text: string; reply_to?: number} | {kind: 'other'};

const MB = 1024 * 1024;
export const validToken = (t: string) => /^\d{6,}:[A-Za-z0-9_-]{30,}$/.test(t);
export const loadPhone = (file: string): PhoneConfig | undefined => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined);
export const savePhone = (file: string, c: PhoneConfig) => {
  mkdirSync(dirname(file), {recursive: true, mode: 0o700});
  writeFileSync(file, JSON.stringify(c), {mode: 0o600});
  chmodSync(file, 0o600);
};

/** Telegram's web address contains the token, so errors are rebuilt here and never passed on as they are. */
export class Telegram {
  private readonly token: string;
  private readonly base: string;
  constructor(token: string, base = 'https://api.telegram.org') { this.token = token; this.base = base; }

  async call<T>(method: string, body: Record<string, unknown> | FormData = {}, signal?: AbortSignal): Promise<T> {
    const form = body instanceof FormData;
    const limit = AbortSignal.timeout(form ? 180_000 : 75_000);
    let reply: {ok: boolean; result?: T; description?: string; error_code?: number; parameters?: {retry_after?: number}};
    try {
      const r = await fetch(`${this.base}/bot${this.token}/${method}`, {
        method: 'POST', body: form ? body : JSON.stringify(body), headers: form ? undefined : {'content-type': 'application/json'}, signal: signal ? AbortSignal.any([signal, limit]) : limit,
      });
      reply = await r.json() as typeof reply;
    } catch {
      if (signal?.aborted) throw new Error('stopped');
      throw new Error('offline: Telegram could not be reached');
    }
    if (reply.ok) return reply.result as T;
    if (reply.error_code === 429) { await new Promise((r) => setTimeout(r, Math.min(60, reply.parameters?.retry_after ?? 5) * 1000)); return this.call(method, body, signal); }
    if (reply.error_code === 401 || reply.error_code === 404) throw new Error('Telegram does not accept the bot token. Run "npm run telegram" again.');
    if (reply.error_code === 409) throw new Error('Something else is already reading this bot\'s messages. Give this project a bot of its own.');
    throw new Error(`Telegram refused ${method}: ${(reply.description ?? 'no reason given').replaceAll(this.token, '***')}`);
  }
  async download(file: string): Promise<Buffer> {
    const {file_path} = await this.call<{file_path: string}>('getFile', {file_id: file});
    try {
      const r = await fetch(`${this.base}/file/bot${this.token}/${file_path}`, {signal: AbortSignal.timeout(75_000)});
      if (r.ok) return Buffer.from(await r.arrayBuffer());
    } catch { /* the address contains the token, so the error is not passed on */ }
    throw new Error('The picture could not be downloaded from Telegram');
  }
}

/** What a file really is, whatever its name says. */
const pictureType = (b: Buffer) => (b.subarray(0, 4).toString('hex') === '89504e47' ? 'png' : b.subarray(0, 3).toString('hex') === 'ffd8ff' ? 'jpg' : b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP' ? 'webp' : undefined);
/** A picture sent as a photo comes in several sizes, the largest last. Sent as a file, it keeps its transparent parts. */
const pictureIn = (m: Message) => m.photo?.at(-1)?.file_id ?? (/^image\/(png|jpeg|webp)$/.test(m.document?.mime_type ?? '') ? m.document!.file_id : undefined);

/** iPhones and Android play m4a inside the chat, but show a WAV only as a file. */
const playable = async (path: string): Promise<string> => {
  if (process.platform !== 'darwin' || extname(path).toLowerCase() !== '.wav') return path;
  const out = join(mkdtempSync(join(tmpdir(), 'phone-')), `${basename(path, extname(path))}.m4a`);
  return promisify(execFile)('afconvert', ['-f', 'm4af', '-d', 'aac', path, out]).then(() => out, () => path);
};

export class Phone {
  private readonly api: Telegram;
  private readonly chat: number;
  private readonly root: string;
  private offset: number | undefined;
  constructor(config: PhoneConfig, root: string, api = new Telegram(config.token)) { this.api = api; this.chat = config.chat; this.root = root; }

  /** Only finished work inside the projects folder may leave the computer. */
  private allowed(path: string) {
    if (!existsSync(path)) throw new Error(`There is no file ${path}`);
    const real = realpathSync(path);
    if (!real.startsWith(realpathSync(this.root) + sep)) throw new Error(`Only files inside the projects folder can be sent, not ${path}`);
    if (!/\.(png|jpe?g|webp|mp4|mov|wav|m4a|mp3|md|srt)$/i.test(real)) throw new Error(`${basename(path)} is not a picture, clip, sound or script`);
    if (statSync(real).size > 50 * MB) throw new Error(`${basename(path)} is over 50 MB, which is Telegram's limit. Send a smaller copy.`);
    return real;
  }
  private async files(files: {path: string; caption?: string}[]) {
    const ready = files.map((f) => ({...f, path: this.allowed(f.path)})), ids: number[] = []; // check all of them before sending any
    for (const f of ready) {
      const path = await playable(f.path), ext = extname(path).toLowerCase(), size = statSync(path).size;
      const [method, field] = /png|jpe?g|webp/.test(ext) && size < 10 * MB ? ['sendPhoto', 'photo'] : ext === '.mp4' ? ['sendVideo', 'video'] : /m4a|mp3/.test(ext) ? ['sendAudio', 'audio'] : ['sendDocument', 'document'];
      const form = new FormData();
      form.set('chat_id', String(this.chat)); form.set('caption', (f.caption ?? basename(f.path)).slice(0, 1000));
      form.set(field, await openAsBlob(path), basename(path));
      try { ids.push((await this.api.call<Message>(method, form)).message_id); } finally { if (path !== f.path) rmSync(dirname(path), {recursive: true, force: true}); }
    }
    return ids;
  }
  async send(text: string, files: {path: string; caption?: string}[] = []) {
    await this.files(files);
    for (let rest = text.trim(); rest;) { // 4096 characters is the most one message can hold
      const cut = rest.length <= 4000 ? rest.length : Math.max(rest.lastIndexOf('\n', 4000), 2000);
      await this.api.call('sendMessage', {chat_id: this.chat, text: rest.slice(0, cut)});
      rest = rest.slice(cut).trim();
    }
  }
  /** Put a question in the chat and leave it there. Returns its messages, the one with the buttons last. */
  async post(q: {id: string; text: string; buttons: string[]; recommended?: string}, files: {path: string; caption?: string}[] = [], due?: string) {
    const ids = await this.files(files), star = (b: string) => (b === q.recommended ? `⭐ ${b}` : b);
    const sent = await this.api.call<Message>('sendMessage', {chat_id: this.chat, text: `${q.text}${due ? `\n\n⏳ If there is no answer by ${due}, I go with ⭐ ${q.recommended}.` : ''}`,
      ...(q.buttons.length ? {reply_markup: {inline_keyboard: q.buttons.map((b, i) => [{text: star(b), callback_data: `${q.id}:${i}`}])}} : {})});
    return [...ids, sent.message_id];
  }
  /** Write the outcome under a question. Its buttons go, and Undo appears if the answer can be taken back. */
  async settle(q: {id: string; text: string; messages: number[]}, outcome: string, undo: boolean) {
    if (q.messages.length) await this.api.call('editMessageText', {chat_id: this.chat, message_id: q.messages.at(-1), text: `${q.text}\n\n${outcome}`, reply_markup: {inline_keyboard: undo ? [[{text: '↩ Undo', callback_data: `undo:${q.id}`}]] : []}}).catch(() => {});
  }
  toast(e: {tap: string}, text: string) { return this.api.call('answerCallbackQuery', {callback_query_id: e.tap, text: text.slice(0, 190)}).catch(() => {}); }
  refuse(text = 'I can only read text, buttons and pictures. Please type it.') { return this.api.call('sendMessage', {chat_id: this.chat, text}).catch(() => {}); }
  /** Save a picture the user sent, and return where it is. */
  async picture(file: string, dir: string) {
    const data = await this.api.download(file), type = pictureType(data);
    if (!type) throw new Error('Not a PNG, JPG or WebP picture');
    const path = join(dir, `${Date.now()}.${type}`);
    mkdirSync(dir, {recursive: true}); writeFileSync(path, data);
    return path;
  }

  /**
   * Look at the chat once, waiting up to `seconds`. Looking again confirms what was returned before; until then Telegram keeps it, also for a new server.
   * Anyone can write to a bot, so everything that is not from the paired private chat is dropped here.
   */
  async read(seconds: number, signal?: AbortSignal): Promise<{events: Event[]; empty: boolean}> {
    const list = await this.api.call<Update[]>('getUpdates', {timeout: seconds, allowed_updates: ['message', 'callback_query'], ...(this.offset === undefined ? {} : {offset: this.offset})}, signal);
    const events = list.flatMap((u): Event[] => {
      this.offset = u.update_id + 1;
      const m = u.message, c = u.callback_query;
      if (m) return m.chat.id !== this.chat || m.chat.type !== 'private' ? [] : m.text ? [{kind: 'text', text: m.text, reply_to: m.reply_to_message?.message_id}] : pictureIn(m) ? [{kind: 'picture', file: pictureIn(m)!, text: m.caption ?? '', reply_to: m.reply_to_message?.message_id}] : [{kind: 'other'}];
      if (c?.message?.chat.id !== this.chat || c.from.id !== this.chat) return [];
      const [a, b] = (c.data ?? '').split(':');
      return a === 'undo' ? [{kind: 'undo', tap: c.id, question: b}] : [{kind: 'tap', tap: c.id, question: a, button: Number(b)}];
    });
    return {events, empty: !list.length};
  }
}

/** Wait for the pairing code in a private chat. Used by "npm run telegram" only. */
export const pair = async (api: Telegram, code: string, minutes = 10): Promise<number | undefined> => {
  let offset: number | undefined;
  for (const end = Date.now() + minutes * 60_000; Date.now() < end;) {
    const list = await api.call<Update[]>('getUpdates', {timeout: Math.max(1, Math.min(50, Math.ceil((end - Date.now()) / 1000))), allowed_updates: ['message'], ...(offset === undefined ? {} : {offset})});
    for (const u of list) {
      offset = u.update_id + 1;
      if (u.message?.chat.type === 'private' && u.message.text?.replace(/\D/g, '') === code) { await api.call('getUpdates', {timeout: 0, offset}); return u.message.chat.id; }
    }
  }
  return undefined;
};
