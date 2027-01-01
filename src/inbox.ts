// Questions on the user's phone. Several can be open at once, so the work goes on while the user finds time to answer.
// They are kept on disk: an answer or an Undo that arrives after a restart still finds its question.
import {randomBytes} from 'node:crypto';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import type {Event, Phone} from './phone.ts';
import type {Question, Store} from './store.ts';

export type About = {question: string; about: string; settles: string[]};
export type News = {answers: (About & {answer: string; picture?: string})[]; chosen: (About & {answer: string})[]; expired: About[]; messages: {text: string; about?: string; picture?: string}[]; undo: string[]};
/** Telegram keeps what it could not deliver for 24 hours. After a longer silence, an answer may have been lost. */
const KEPT = 23 * 3_600_000;
const short = (s: string, n = 80) => ([...s].length > n ? `${[...s].slice(0, n).join('')}…` : s);
export const clock = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
const about = (q: Question): About => ({question: q.id, about: short(q.text.split('\n')[0]), settles: q.targets});
const some = (n: News) => Object.values(n).some((x) => x.length);

export class Inbox {
  private readonly store: Store;
  private readonly phone: Phone;
  private busy = false;
  /** Something has arrived and is being worked through. */
  sorting = false;
  private begun?: Promise<void>;
  /** Seconds of quiet that end a typed answer, because people often split one answer over several messages. */
  settle = 4;
  constructor(store: Store, phone: Phone) { this.store = store; this.phone = phone; }

  open() { return this.store.questions.filter((q) => q.state === 'open'); }
  private async end(q: Question, state: Question['state'], outcome: string, answer?: string) {
    this.store.changeQuestion(q.id, {state, answer});
    await this.phone.settle(q, outcome, state !== 'closed' && q.targets.length > 0);
  }
  /** Questions such as "Continue?" belong to one session. Approvals stay open for the next one. */
  async closeLoose() { for (const q of this.open()) if (!q.targets.length) await this.end(q, 'closed', 'This session has ended, so this question is closed.'); }
  /** Whatever an earlier session left behind is not a question of this one. */
  private begin() { return this.begun ??= this.closeLoose(); }

  /** Ask, and return at once. `minutes` is how long to wait before the recommended button counts as chosen; left out, it waits for the user. */
  async ask(o: {text: string; files?: {path: string; caption?: string}[]; buttons?: string[]; recommended?: string; project?: string; targets?: string[]; minutes?: number}): Promise<Question> {
    await this.begin();
    const targets = o.targets ?? [], due = o.minutes && o.recommended && targets.length ? new Date(Date.now() + o.minutes * 60_000) : undefined;
    for (const q of this.open()) if (q.project === o.project && q.targets.some((t) => targets.includes(t))) await this.end(q, 'closed', 'Replaced by a newer question.');
    const q: Question = {id: randomBytes(5).toString('hex'), text: o.text, buttons: o.buttons ?? [], recommended: o.recommended, project: o.project, targets, messages: [], at: new Date().toISOString(), choose_at: due?.toISOString(), state: 'open'};
    this.store.addQuestion(q); // before it is sent, so that even a very quick answer finds it
    try { q.messages = await this.phone.post(q, o.files, due && clock(due)); } catch (e) { this.store.changeQuestion(q.id, {state: 'closed'}); throw e; }
    this.store.changeQuestion(q.id, {messages: q.messages});
    return q;
  }

  /** The user decided this somewhere else, such as in a typed message or at the computer. */
  async decided(project: string, target: string, said: string) {
    for (const q of this.open()) if (q.project === project && q.targets.includes(target)) {
      const done = [...new Set([...(q.decided ?? []), target])];
      if (q.targets.every((t) => done.includes(t))) await this.end(q, 'answered', `✓ ${short(said)}`, said); else this.store.changeQuestion(q.id, {decided: done});
    }
  }

  /**
   * Read the chat until there is news or the minutes are over. With 0 minutes it only looks.
   * Returns undefined while another call is reading, because Telegram allows one reader.
   * `cut` ends only a quiet wait. What has already arrived is still worked through.
   */
  async collect(o: {minutes?: number; signal?: AbortSignal; cut?: AbortSignal} = {}): Promise<News | undefined> {
    if (this.busy) return undefined;
    this.busy = true;
    const news: News = {answers: [], chosen: [], expired: [], messages: [], undo: []}, end = Date.now() + (o.minutes ?? 0) * 60_000;
    try {
      await this.begin();
      let before = Date.parse(this.store.readAt ?? new Date().toISOString()); // stays until the open questions have been checked against it
      for (let pause = 1000; ;) {
        const due = Math.min(end, ...this.open().flatMap((q) => (q.choose_at ? [Date.parse(q.choose_at)] : []))), left = some(news) ? 0 : due - Date.now();
        let got: {events: Event[]; empty: boolean};
        try { got = await this.phone.read(left <= 0 ? 0 : Math.max(1, Math.min(50, Math.ceil(left / 1000))), left > 0 && o.cut ? AbortSignal.any([o.cut, ...(o.signal ? [o.signal] : [])]) : o.signal); pause = 1000; } catch (e) {
          if (o.signal?.aborted || o.cut?.aborted || some(news)) break;
          if (!(e as Error).message.startsWith('offline')) throw e;
          if (Date.now() >= end) break; // nothing is chosen for the user while their answer may be waiting unread
          await sleep(Math.min(pause, Math.max(0, end - Date.now())), undefined, {signal: o.cut}).catch(() => {}); pause = Math.min(pause * 2, 60_000); continue;
        }
        const lost = (q: Question) => Date.now() - Math.max(before, Date.parse(q.at)) > KEPT;
        this.store.readAt = new Date().toISOString(); this.sorting ||= got.events.length > 0;
        if (got.events.length) await this.sort(await this.whole(got.events, o.signal), news);
        if (!got.empty) continue; // look once more, which also confirms what was read
        for (const q of this.open()) {
          if (lost(q)) { await this.end(q, 'closed', 'This got too old to answer. You will be asked again.'); news.expired.push(about(q)); }
          else if (q.choose_at && Date.parse(q.choose_at) <= Date.now()) { await this.end(q, 'chosen', `⏳ No answer, so I went with ⭐ ${q.recommended}`, q.recommended); news.chosen.push({...about(q), answer: q.recommended!}); }
        }
        before = Date.now();
        if (some(news) || Date.now() >= end) break;
      }
      if (news.chosen.length) await this.phone.send(`No answer in time, so I went with my recommendation for:\n${news.chosen.map((c) => `• ${c.about} → ${c.answer}`).join('\n')}\n\nPress Undo under a question to change it. No credits are used for anything built on these until you have confirmed them.`).catch(() => {});
      return news;
    } finally { this.busy = false; this.sorting = false; }
  }

  /** The user may still be typing the rest. */
  private async whole(events: Event[], signal?: AbortSignal) {
    const all = [...events];
    for (const end = Date.now() + this.settle * 5000; events.some((e) => e.kind === 'text') && Date.now() < end;) {
      const more = await this.phone.read(this.settle, signal).catch(() => undefined);
      if (!more || more.empty) break;
      all.push(...more.events); events = more.events.length ? more.events : events;
    }
    return all;
  }
  private async sort(events: Event[], news: News) {
    const typed = new Map<string, string[]>();
    for (const e of events) {
      const all = this.store.questions, open = all.filter((q) => q.state === 'open');
      // A reply belongs to the question it was written under. Without one, it is an answer only if one question is open.
      const under = 'reply_to' in e && e.reply_to !== undefined ? all.find((q) => q.messages.includes(e.reply_to!)) : undefined, meant = under ?? ('reply_to' in e && e.reply_to === undefined && open.length === 1 ? open[0] : undefined);
      if (e.kind === 'tap') {
        const q = open.find((x) => x.id === e.question && !typed.has(x.id)), answer = q?.buttons[e.button];
        await this.phone.toast(e, answer ? `Got it: ${answer}` : 'That question is already closed.');
        if (q && answer) { await this.end(q, 'answered', `✓ ${answer}`, answer); news.answers.push({...about(q), answer}); }
      } else if (e.kind === 'undo') {
        const q = all.find((x) => x.id === e.question);
        await this.phone.toast(e, 'Undo received. You will be asked again.');
        if (q) { this.store.changeQuestion(q.id, {state: 'closed'}); await this.phone.settle(q, '↩ Taken back', false); } // closed, so that the old answer cannot be recorded any more
        news.undo.push(e.question);
      } else if (e.kind === 'text') {
        if (meant?.state === 'open') typed.set(meant.id, [...(typed.get(meant.id) ?? []), e.text]); else news.messages.push({text: e.text, ...(under ? {about: about(under).about} : {})});
      } else if (e.kind === 'picture') {
        const picture = await this.phone.picture(e.file, join(this.store.dir, 'received')).catch(() => undefined);
        if (!picture) await this.phone.refuse('I could not read that picture. Please send a PNG, JPG or WebP file under 20 MB.');
        else if (meant?.state === 'open' && !meant.targets.length) { // a picture never approves anything
          await this.end(meant, 'answered', '✓ Picture received', '(a picture)'); news.answers.push({...about(meant), answer: e.text || '(a picture)', picture});
        } else news.messages.push({text: e.text, picture, ...(under ? {about: about(under).about} : {})});
      } else await this.phone.refuse();
    }
    for (const [id, parts] of typed) { const q = this.store.questions.find((x) => x.id === id)!, answer = parts.join('\n'); await this.end(q, 'answered', `✓ ${short(answer)}`, answer); news.answers.push({...about(q), answer}); }
  }
}
