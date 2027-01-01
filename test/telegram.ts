// A stand-in for Telegram. It follows the same offset rule, so what is not confirmed is delivered again.
import {createServer} from 'node:http';

export const TOKEN = `123456789:${'F'.repeat(35)}`, ME = 42;
type Button = {text: string; callback_data: string};
export const telegram = async () => {
  const calls: {method: string; body: string; json: any}[] = [], queue: any[] = []; let n = 100, down = 0, id = 1;
  const server = createServer((req, res) => {
    const parts: Buffer[] = []; req.on('data', (d) => parts.push(d)).on('end', async () => {
      const method = req.url!.split('/').pop()!, body = Buffer.concat(parts).toString(), json = (() => { try { return JSON.parse(body); } catch { return {}; } })(); calls.push({method, body, json});
      const say = (v: object, code = 200) => { if (!res.destroyed) { res.writeHead(code, {'content-type': 'application/json'}); res.end(JSON.stringify(v)); } };
      if (down > 0) { down--; res.destroy(); return; }
      if (!req.url!.includes(TOKEN)) return say({ok: false, error_code: 401, description: 'Unauthorized'}, 401);
      if (req.url!.startsWith('/file/')) { res.writeHead(200); return void res.end(Buffer.from(method === 'logo.png' ? '89504e470d0a1a0a' : '00000000', 'hex')); }
      if (method === 'getFile') return say({ok: true, result: {file_path: `documents/${json.file_id}`}});
      if (method !== 'getUpdates') return say({ok: true, result: {message_id: ++n}});
      if (json.offset !== undefined) while (queue.length && queue[0].update_id < json.offset) queue.shift();
      for (let i = 0; i < json.timeout * 50 && !queue.length && !res.destroyed; i++) await new Promise((r) => setTimeout(r, 20));
      say({ok: true, result: queue.slice(0, 100)});
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const of = (m: string) => calls.filter((c) => c.method === m);
  return {
    server, calls, queue, of, base: `http://127.0.0.1:${(server.address() as {port: number}).port}`, close: () => { server.closeAllConnections(); server.close(); }, drop: (k: number) => { down = k; },
    text: (t: string, o: {chat?: number; type?: string; under?: number} = {}) => queue.push({update_id: id++, message: {message_id: 1, date: 0, text: t, chat: {id: o.chat ?? ME, type: o.type ?? 'private'}, from: {id: o.chat ?? ME}, ...(o.under ? {reply_to_message: {message_id: o.under}} : {})}}),
    press: (data: string, from = ME) => queue.push({update_id: id++, callback_query: {id: 'c', data, from: {id: from}, message: {message_id: 1, date: 0, chat: {id: ME, type: 'private'}}}}),
    photo: () => queue.push({update_id: id++, message: {message_id: 1, date: 0, chat: {id: ME, type: 'private'}}}),
    picture: (file: string, o: {chat?: number; under?: number; as?: 'photo'; caption?: string} = {}) => queue.push({update_id: id++, message: {message_id: 1, date: 0, caption: o.caption, chat: {id: o.chat ?? ME, type: 'private'}, ...(o.as ? {photo: [{file_id: 'small'}, {file_id: file}]} : {document: {file_id: file, mime_type: 'image/png'}}), ...(o.under ? {reply_to_message: {message_id: o.under}} : {})}}),
    until: async (m: string, k = 1) => { for (const end = Date.now() + 10_000; of(m).length < k;) { if (Date.now() > end) throw new Error(`no ${m}`); await new Promise((r) => setTimeout(r, 5)); } return of(m)[k - 1].json; },
    /** The buttons of each question, in the order they were sent. */
    asked: () => of('sendMessage').filter((c) => c.json.reply_markup).map((c) => c.json.reply_markup.inline_keyboard.flat() as Button[]),
    /** How questions were rewritten when they were settled. */
    edits: () => of('editMessageText').map((c) => ({text: c.json.text as string, buttons: c.json.reply_markup.inline_keyboard.flat() as Button[]})),
  };
};
