// Projects, videos and parts on disk: what has been approved, and what comes next.
// Claude and the user write project.json, cast.json, outline.md, script.md and shots.json.
// Only this file writes state.json and PROGRESS.md.
import {createHash} from 'node:crypto';
import {copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {extname, isAbsolute, join, parse, relative, resolve as resolvePath, sep} from 'node:path';
import {z} from 'zod';
import {FINISHED, type ImageSpec, type Job, type Store, type VideoSpec} from './store.ts';
import {TRAITS, type Trait} from './voices.ts';

/** Something must be approved, fixed or made first. Never an internal fault. */
export class Gate extends Error {}

export const LANGUAGES: Record<string, string> = {
  hi: 'Hindi', en: 'English', mr: 'Marathi', ta: 'Tamil', te: 'Telugu', bn: 'Bengali', gu: 'Gujarati', kn: 'Kannada', ml: 'Malayalam', pa: 'Punjabi', ur: 'Urdu',
  es: 'Spanish', fr: 'French', de: 'German', pt: 'Portuguese', it: 'Italian', ja: 'Japanese', ko: 'Korean', zh: 'Mandarin Chinese', ar: 'Arabic', id: 'Indonesian', ru: 'Russian',
};

// ------------------------------------------------------------------ file formats

const ASK_SHAPE = 'The clips are wide, and framed so that the middle also works as 9:16. When they are joined in order, ask the user which shape to finish: vertical (9:16), wide (16:9) or both.';
const text = z.string().trim().min(1);
const castName = z.string().regex(/^[A-Z][A-Za-z0-9-]{1,23}$/, 'must be one word in English letters, starting with a capital, such as Mira or Old-King');
export const projectSchema = z.strictObject({
  title: text, flow_project: text, style: z.string().trim().min(10), aspect: z.enum(['9:16', '16:9']), resolution: z.enum(['360p', '720p']),
  languages: z.array(z.enum(Object.keys(LANGUAGES) as [string, ...string[]])).min(1).max(4), audience: z.string().optional(), notes: z.string().optional(), created: z.string(),
  also_vertical: z.boolean().optional(),
}).refine((x) => !x.also_vertical || x.aspect === '16:9', 'also_vertical needs the aspect 16:9');
export const videoSchema = z.strictObject({
  title: text, seconds: z.number().int().positive(), goal: z.string().optional(),
  parts: z.array(z.strictObject({id: z.string().regex(/^part-\d{2}$/), title: text, seconds: z.number().int().positive()})).min(1),
});
const voiceWish = z.strictObject({
  gender: z.enum(['male', 'female', 'any']), traits: z.array(z.enum(Object.keys(TRAITS) as [Trait, ...Trait[]])).min(1).max(4),
  pitch: z.enum(['low', 'mid-low', 'mid', 'mid-high', 'high']).optional(), performance: z.string().min(3).max(500), line: z.string().min(2).max(120),
});
export const castSchema = z.strictObject({cast: z.array(z.strictObject({
  name: castName, kind: z.enum(['character', 'place', 'object', 'narrator']), look: z.string().min(20).optional(), framing: z.string().min(3).max(80).optional(), personality: z.string().max(500).optional(), voice: voiceWish.optional(),
}))});
const perLanguage = z.record(z.string(), z.string());
export const shotSchema = z.strictObject({
  id: z.string().regex(/^s\d{2}[a-z]?$/, 'must look like s01 or s01b'), section: z.string().optional(), kind: z.enum(['talking', 'action', 'still']), seconds: z.number().int().min(1).max(15),
  mode: z.enum(['references', 'frames']).optional(), model: z.enum(['omni', 'veo-lite']).optional(), resolution: z.enum(['360p', '720p']).optional(),
  characters: z.array(castName).default([]), place: castName.optional(), action: text, camera: z.string().optional(),
  lines: z.array(z.strictObject({speaker: castName, text: perLanguage, delivery: z.string().optional()})).default([]),
  sfx: z.string().optional(), on_screen_text: perLanguage.optional(),
  images: z.array(z.strictObject({slot: z.enum(['start', 'end', 'ref1', 'ref2', 'ref3']), prompt: z.string().optional(), references: z.array(z.string()).max(6).default([]), use: z.string().optional()})).max(3).default([]),
  video_prompt: z.string().optional(),
});
export const shotsSchema = z.strictObject({shots: z.array(shotSchema).min(1)});

export type Project = z.infer<typeof projectSchema>;
export type Video = z.infer<typeof videoSchema>;
export type CastEntry = z.infer<typeof castSchema>['cast'][number];
export type Shot = z.infer<typeof shotSchema>;
type Image = Shot['images'][number];
export type SavedVoice = {name: string; character: string; style: string; base: string; performance: string; line: string; sample?: string; saved: boolean};
/** `auto` marks a choice made without an answer from the user. It holds for free work only, until they confirm it. */
type Approval = {hash: string; at: string; said: string; asset?: string; file?: string; choice?: string; auto?: true};
type State = {
  approvals: Record<string, Approval>; takes: Record<string, number>; voices: Record<string, SavedVoice>;
  characters: Record<string, {url?: string; ready?: boolean; image?: string; voice?: string}>; redo: Record<string, {hash?: string; said: string}>;
  flow_ready?: boolean; paused?: {at: string; until?: string; note: string}; log: {at: string; target: string; decision: string; said: string}[];
};
export type Next = {step: string; target?: string; do: string; ask_user: boolean; files?: string[]; jobs?: string[]; asked?: true};

// ------------------------------------------------------------------ small rules

/** Flow's prices on 2026-12-25. The real price is read from Flow before every clip. */
export const clipCost = (model: 'omni' | 'veo-lite', resolution: '360p' | '720p', seconds: number) =>
  model === 'veo-lite' ? 10 : resolution === '360p' ? seconds : Math.min(seconds, 10) * 3 + Math.max(0, seconds - 10) * 6;

/** Rough plan for a video before a script exists. A third extra covers retakes. */
export const planCost = (seconds: number, languages: number, resolution: '360p' | '720p', talkingShare = 0.4) => {
  const talking = Math.round(seconds * talkingShare) * (resolution === '360p' ? 1 : 3) * languages;
  const action = Math.ceil((seconds * (1 - talkingShare)) / 8) * (resolution === '360p' ? 8 : 10);
  return {clips: Math.ceil((seconds * talkingShare) / 6) * languages + Math.ceil((seconds * (1 - talkingShare)) / 8), credits: Math.round((talking + action) * 1.33)};
};
const hash = (v: unknown) => createHash('sha256').update(typeof v === 'string' ? v : JSON.stringify(v)).digest('hex').slice(0, 10);
const squash = (s: string) => s.replace(/\s+/g, ' ').trim();
const untag = (s: string) => s.replace(/@(?=[A-Z])/g, ''); // "@" could open Flow's own menu while typing
export const tags = (s: string) => [...new Set([...s.matchAll(/@([A-Z][A-Za-z0-9-]*)/g)].map((m) => m[1].replace(/-+$/, '')))];
const words = (s: string) => squash(s).split(' ').filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
const srtTime = (s: number) => new Date(Math.round(s * 1000)).toISOString().slice(11, 23).replace('.', ',');
/** Break speech where a reader would pause, so each caption fits two short lines on a phone. */
const captionPieces = (text: string, most = 42) => {
  const out: string[] = [];
  for (const part of text.split(/(?<=[.!?।,،;:])\s+|(?<=[。！？、])\s*/).filter(Boolean)) {
    for (const word of part.length > most ? part.split(/(?<=\s)/) : [part]) {
      const last = out.at(-1);
      if (last !== undefined && last.length + word.length < most && !/[.!?。！？।]\s*$/.test(last)) out[out.length - 1] = `${last}${/\s$/.test(last) || /[。、！？]$/.test(last) ? '' : ' '}${word}`;
      else out.push(word);
    }
  }
  return out.map((x) => x.trim());
};
const localTime = (iso: string) => { const d = new Date(iso), n = (x: number) => String(x).padStart(2, '0'); return `${d.getFullYear()}-${n(d.getMonth() + 1)}-${n(d.getDate())} ${n(d.getHours())}:${n(d.getMinutes())}`; };
const slug = (s: string) => s.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
const modeOf = (s: Shot) => s.mode ?? (s.kind === 'talking' ? 'references' : 'frames');
const modelOf = (s: Shot) => s.model ?? (modeOf(s) === 'frames' && s.seconds === 8 && s.resolution !== '360p' ? 'veo-lite' : 'omni');
/** Shot ids standing alone in a table cell of script.md. */
const scriptShots = (script: string) => [...new Set([...script.matchAll(/\|\s*[*`]*(s\d{2}[a-z]?)[*`]*\s*(?=\|)/g)].map((m) => m[1]))];

export class Studio {
  readonly root: string;
  private readonly store: Store;
  constructor(root: string, store: Store) { this.root = root; this.store = store; }

  // ---------------------------------------------------------------- reading and writing

  dir(project: string, ...rest: string[]) {
    if (![project, ...rest].every((x) => /^[a-z0-9][a-z0-9-]*(\/[a-z0-9][a-z0-9-]*)*$/.test(x))) throw new Gate(`Bad folder name in ${[project, ...rest].join('/')}`);
    return join(this.root, project, ...rest);
  }
  private json<T>(path: string, schema: z.ZodType<T>): T {
    if (!existsSync(path)) throw new Gate(`Missing ${relative(this.root, path)}`);
    let raw: unknown;
    try { raw = JSON.parse(readFileSync(path, 'utf8')); } catch (e) { throw new Gate(`${relative(this.root, path)} is not valid JSON: ${(e as Error).message}`); }
    const r = schema.safeParse(raw);
    if (r.success) return r.data;
    const first = r.error.issues.slice(0, 6).map((i) => {
      const row = Array.isArray((raw as {shots?: unknown[]}).shots) && typeof i.path[1] === 'number' ? (raw as {shots: {id?: string}[]}).shots[i.path[1]]?.id : undefined;
      return `${row ? `${row}: ${i.path.slice(2).join('.')}` : i.path.join('.')} ${i.message}`;
    });
    throw new Gate(`${relative(this.root, path)}: ${first.join('; ')}`);
  }
  private write(path: string, body: string) {
    mkdirSync(join(path, '..'), {recursive: true});
    writeFileSync(`${path}.tmp`, body);
    renameSync(`${path}.tmp`, path);
  }
  names() { return existsSync(this.root) ? readdirSync(this.root, {withFileTypes: true}).filter((d) => d.isDirectory() && existsSync(join(this.root, d.name, 'project.json'))).map((d) => d.name).sort() : []; }
  project(p: string) {
    if (!existsSync(join(this.dir(p), 'project.json'))) throw new Gate(`No project called "${p}". Projects here: ${this.names().join(', ') || 'none'}`);
    return this.json(join(this.dir(p), 'project.json'), projectSchema);
  }
  videos(p: string) { const d = this.dir(p, 'videos'); return existsSync(d) ? readdirSync(d, {withFileTypes: true}).filter((x) => x.isDirectory() && !x.name.startsWith('.')).map((x) => x.name).sort() : []; }
  video(p: string, v: string) { return this.json(join(this.dir(p, 'videos', v), 'video.json'), videoSchema); }
  cast(p: string): CastEntry[] {
    const path = join(this.dir(p), 'cast.json');
    if (!existsSync(path)) return [];
    const {cast} = this.json(path, castSchema);
    const seen = new Set<string>();
    for (const c of cast) {
      if (seen.has(c.name.toLowerCase())) throw new Gate(`cast.json: ${c.name} is listed twice`);
      seen.add(c.name.toLowerCase());
      if (c.kind !== 'narrator' && !c.look) throw new Gate(`cast.json: ${c.name} needs a "look"`);
      if (c.kind === 'narrator' && !c.voice) throw new Gate(`cast.json: narrator ${c.name} needs a "voice"`);
      if ((c.kind === 'place' || c.kind === 'object') && c.voice) throw new Gate(`cast.json: ${c.name} is ${c.kind === 'place' ? 'a place' : 'an object'}, so it cannot have a voice. If it speaks, make it a character.`);
    }
    return cast;
  }
  member(p: string, name: string) { const c = this.cast(p).find((x) => x.name === name); if (!c) throw new Gate(`${name} is not in cast.json`); return c; }
  private partDir(p: string, v: string, part: string) { return this.dir(p, 'videos', v, 'parts', part); }
  shots(p: string, v: string, part: string) { return this.json(join(this.partDir(p, v, part), 'shots.json'), shotsSchema).shots; }

  state(p: string): State {
    const path = join(this.dir(p), 'state.json');
    return {approvals: {}, takes: {}, voices: {}, characters: {}, redo: {}, log: [], ...(existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {})};
  }
  change(p: string, fn: (s: State) => void) {
    const s = this.state(p);
    fn(s);
    this.write(join(this.dir(p), 'state.json'), JSON.stringify(s, null, 2));
    this.writeProgress(p);
  }

  // ---------------------------------------------------------------- creating

  createProject(input: Omit<Project, 'created'>, name?: string) {
    const p = slug(name ?? input.title);
    if (!p) throw new Gate('The project needs a short name in English letters for its folder.');
    if (existsSync(this.dir(p))) throw new Gate(`A project folder called "${p}" already exists.`);
    const data = projectSchema.parse({...input, created: new Date().toISOString().slice(0, 10)});
    this.write(join(this.dir(p), 'project.json'), JSON.stringify(data, null, 2));
    this.write(join(this.dir(p), 'cast.json'), JSON.stringify({cast: []}, null, 2));
    this.change(p, () => {});
    return p;
  }
  addVideo(p: string, input: {title: string; seconds: number; part_seconds: number; goal?: string; name?: string}) {
    const project = this.project(p), same = this.videos(p).find((x) => this.video(p, x).title.toLowerCase() === input.title.trim().toLowerCase());
    if (same) throw new Gate(`"${input.title}" already exists as ${same}. Use change_video to change its length or parts.`);
    const v = `${String(this.videos(p).length + 1).padStart(2, '0')}-${slug(input.name ?? input.title) || 'video'}`;
    const parts = this.split(input.seconds, input.part_seconds);
    this.write(join(this.dir(p, 'videos', v), 'video.json'), JSON.stringify(videoSchema.parse({title: input.title, seconds: input.seconds, goal: input.goal, parts}), null, 2));
    for (const x of parts) mkdirSync(this.partDir(p, v, x.id), {recursive: true});
    this.writeProgress(p);
    return {video: v, parts, plan: planCost(input.seconds, project.languages.length, project.resolution)};
  }

  private split(seconds: number, partSeconds: number, titles: string[] = []) {
    const count = Math.max(1, Math.round(seconds / partSeconds)), each = Math.floor(seconds / count);
    return Array.from({length: count}, (_, i) => ({id: `part-${String(i + 1).padStart(2, '0')}`, title: titles[i] ?? `Part ${i + 1}`, seconds: i === count - 1 ? seconds - each * (count - 1) : each}));
  }
  /** New length, parts or title for a video that already has a folder. Never drops a part that has a script. */
  changeVideo(p: string, v: string, input: {title?: string; seconds?: number; parts?: {title: string; seconds: number}[]; part_seconds?: number}) {
    const project = this.project(p), old = this.video(p, v);
    const parts = input.parts ? input.parts.map((x, i) => ({id: `part-${String(i + 1).padStart(2, '0')}`, ...x}))
      : input.seconds || input.part_seconds ? this.split(input.seconds ?? old.seconds, input.part_seconds ?? 90, old.parts.map((x) => x.title)) : old.parts;
    const lost = old.parts.filter((x) => !parts.some((y) => y.id === x.id) && this.fileHash(join(this.partDir(p, v, x.id), 'script.md')));
    if (lost.length) throw new Gate(`${lost.map((x) => x.id).join(', ')} already has a script. Ask the user, then move that folder away before shortening the video.`);
    const seconds = parts.reduce((n, x) => n + x.seconds, 0);
    this.write(join(this.dir(p, 'videos', v), 'video.json'), JSON.stringify(videoSchema.parse({...old, title: input.title ?? old.title, seconds, parts}), null, 2));
    for (const x of parts) mkdirSync(this.partDir(p, v, x.id), {recursive: true});
    this.writeProgress(p);
    return {video: v, parts, plan: planCost(seconds, project.languages.length, project.resolution)};
  }

  // ---------------------------------------------------------------- the pre-generation check

  /** Everything that can be wrong with a shot list before any credits are spent. */
  check(p: string, v: string, part: string) {
    const project = this.project(p), cast = this.cast(p), shots = this.shots(p, v, part);
    const info = this.video(p, v).parts.find((x) => x.id === part);
    if (!info) throw new Gate(`${part} is not listed in ${v}/video.json`);
    const errors: string[] = [], warnings: string[] = [];
    const scriptPath = join(this.partDir(p, v, part), 'script.md');
    const script = existsSync(scriptPath) ? squash(readFileSync(scriptPath, 'utf8')) : '';
    const kindOf = new Map(cast.map((c) => [c.name, c.kind]));
    const ids = new Set<string>();
    let credits = 0;
    const table: {id: string; seconds: number; kind: string; what: string; speaks: string; credits: number}[] = [];
    shots.forEach((s, at) => {
      const bad = (m: string) => errors.push(`${s.id}: ${m}`), warn = (m: string) => warnings.push(`${s.id}: ${m}`);
      if (ids.has(s.id)) bad('this id is used twice');
      const mode = modeOf(s), model = modelOf(s), slots = s.images.map((i) => i.slot);
      for (const n of s.characters) if (kindOf.get(n) !== 'character') bad(`${n} is not a character in cast.json`);
      if (s.place && kindOf.get(s.place) !== 'place') bad(`${s.place} is not a place in cast.json`);
      for (const t of tags([s.action, s.video_prompt ?? '', ...s.images.map((i) => i.prompt ?? '')].join(' '))) {
        if (!kindOf.has(t)) bad(`@${t} is not in cast.json`);
        else if (kindOf.get(t) === 'character' && !s.characters.includes(t)) bad(`@${t} is used but not listed in "characters"`);
      }
      if (new Set(slots).size !== slots.length) bad('an image slot is used twice');
      for (const i of s.images) {
        if (!i.prompt === !i.use) bad(`image ${i.slot} needs either a "prompt" or a "use", not both`);
        for (const r of [...i.references, ...(i.use ? [i.use] : [])]) {
          if (r.startsWith('@')) {
            const n = r.slice(1), k = kindOf.get(n);
            if (!k || k === 'narrator') bad(`image ${i.slot}: ${r} is not a character, place or object in cast.json`);
            else if (k === 'character' && !s.characters.includes(n)) bad(`image ${i.slot} shows ${r}, who is not listed in "characters"`);
            continue;
          }
          const m = r.match(/^(s\d{2}[a-z]?)\.(start|end|ref[123])$/);
          if (!m) { bad(`image ${i.slot}: "${r}" should look like @Mira or s01.end`); continue; }
          const src = shots.findIndex((x) => x.id === m[1]);
          const earlier = src >= 0 && (src < at || (src === at && slots.indexOf(m[2] as Image['slot']) < slots.indexOf(i.slot)));
          if (!earlier || !shots[src].images.some((x) => x.slot === m[2])) bad(`image ${i.slot}: ${r} is not an earlier image in this part`);
        }
      }
      if (s.kind === 'still') {
        if (s.lines.length) bad('a still has no speech; make it a talking shot');
        if (!s.images.length) bad('a still needs one image');
      } else {
        if (!s.video_prompt) bad('needs a video_prompt');
        if (/\b(music|captions?|subtitles?)\b/i.test(s.video_prompt ?? '')) warn('leave music and captions out of video_prompt; the tool already asks for none, and they are added in the edit');
        if (model === 'omni' && s.seconds > 10) warn('every second after the 10th costs double; two shots are cheaper');
        if (s.kind === 'talking' && !s.lines.length) bad('a talking shot needs at least one line');
        if (mode === 'frames') {
          if (s.lines.length) bad('speech needs mode "references": Flow voices do not work with start/end images');
          if (!slots.includes('start')) bad('mode "frames" needs a start image');
          if (slots.some((x) => x.startsWith('ref'))) bad('mode "frames" only takes start and end images');
          if (s.seconds > 10) bad('clips with start/end images can be 10 seconds at most');
          if (tags(s.video_prompt ?? '').length) warn('no character is attached in this mode, so describe people by how they look in the image instead of by @name');
        } else {
          if (slots.some((x) => x === 'start' || x === 'end')) bad('mode "references" takes ref1 to ref3, not start or end');
          if (model !== 'omni') bad('mode "references" needs the model omni');
          if (!s.characters.length && !slots.length) bad('needs at least one character or reference image');
          if (s.characters.length + slots.length > 6) bad('more than 6 references');
          if (s.characters.length > 2) warn('more than 2 characters in one clip often mixes up faces');
        }
        if (project.also_vertical && s.characters.length > 1) warn('the vertical cut shows only the middle third of the picture, so people side by side do not fit; use one person per shot, or one behind the other');
        if (model === 'veo-lite' && s.seconds !== 8) bad('veo-lite clips are always 8 seconds; set seconds to 8, or model to "omni" for 3 to 10');
        if (model === 'omni' && s.seconds < 3) bad('omni clips are 3 seconds or longer');
        if (model === 'veo-lite' && s.resolution === '360p') bad('veo-lite is always 720p');
      }
      const speakers = new Set(s.lines.map((l) => l.speaker));
      if (speakers.size > 2) bad('more than 2 speakers in one clip');
      else if (speakers.size === 2) warn('2 speakers in one clip can swap voices; one speaker per clip is safer');
      for (const l of s.lines) {
        const c = cast.find((x) => x.name === l.speaker);
        if (!c) bad(`speaker ${l.speaker} is not in cast.json`);
        else if (!c.voice) bad(`speaker ${l.speaker} has no voice in cast.json`);
        else if (c.kind === 'character' && !s.characters.includes(l.speaker)) bad(`speaker ${l.speaker} is not listed in "characters"`);
        for (const g of Object.keys(l.text)) if (!project.languages.includes(g)) bad(`has a line in "${g}", which is not a project language`);
      }
      for (const g of project.languages) {
        let n = 0;
        for (const l of s.lines) {
          const t = l.text[g];
          if (!t?.trim()) { bad(`${l.speaker}'s line is missing in ${LANGUAGES[g]}`); continue; }
          n += words(t);
          if (script && !script.includes(squash(t))) bad(`${l.speaker}'s ${LANGUAGES[g]} line is not in script.md word for word: "${squash(t)}"`);
        }
        // Flow's own calm samples ran at about 1.5 words a second; fast natural speech is near 2.8.
        const rate = n / Math.max(0.5, s.seconds - 0.5);
        if (rate > 2.8) bad(`${n} ${LANGUAGES[g]} words do not fit in ${s.seconds} seconds`);
        else if (rate > 2) warn(`${n} ${LANGUAGES[g]} words in ${s.seconds} seconds will sound rushed`);
        if (s.on_screen_text && !s.on_screen_text[g]?.trim()) bad(`on_screen_text is missing in ${LANGUAGES[g]}`);
      }
      if ((s.resolution ?? project.resolution) === '360p' && s.kind !== 'still') warn('360p is for drafts only; its upscale damages faces');
      const cost = s.kind === 'still' ? 0 : clipCost(model, s.resolution ?? project.resolution, s.seconds) * (s.lines.length ? project.languages.length : 1);
      credits += cost;
      table.push({id: s.id, seconds: s.seconds, kind: s.kind, what: s.action, speaks: [...speakers].join(', '), credits: cost});
      ids.add(s.id);
    });
    const seconds = shots.reduce((n, s) => n + s.seconds, 0);
    if (Math.abs(seconds - info.seconds) > info.seconds * 0.15) warnings.push(`shots add up to ${seconds}s, but this part is planned for ${info.seconds}s`);
    if (!script) errors.push('script.md is missing or empty');
    const planned = scriptShots(existsSync(scriptPath) ? readFileSync(scriptPath, 'utf8') : '');
    for (const x of planned) if (!ids.has(x)) errors.push(`${x} is in script.md but not in shots.json`);
    if (planned.length) for (const x of ids) if (!planned.includes(x)) errors.push(`${x} is in shots.json but not in script.md`);
    for (const t of tags(script)) if (!kindOf.has(t)) errors.push(`script.md uses @${t}, which is not in cast.json`);
    return {ok: errors.length === 0, errors, warnings, shots: shots.length, seconds, credits, table};
  }

  // ---------------------------------------------------------------- approvals

  private approved(p: string, target: string, now: string) { const a = this.state(p).approvals[target]; return a?.hash === now ? a : undefined; }
  private fileHash(path: string) { const s = existsSync(path) ? readFileSync(path, 'utf8').trim() : ''; return s ? hash(s) : undefined; }
  /** What the user signs off in a shot list. Prompt wording is left out: the images and clips themselves are approved later. */
  private shotsHash(p: string, v: string, part: string) {
    const project = this.project(p);
    return hash(this.shots(p, v, part).map((s) => [s.id, s.kind, s.seconds, modeOf(s), modelOf(s), s.resolution ?? project.resolution, s.lines.length ? project.languages : [], s.characters, s.place, s.action, s.lines, s.on_screen_text]));
  }
  look(p: string, name: string) { const c = this.member(p, name); return c.kind === 'narrator' ? undefined : this.approved(p, `cast/${name}/look`, hash(this.lookPrompt(p, c))); }
  voice(p: string, name: string) { const c = this.member(p, name); return c.voice ? this.approved(p, `cast/${name}/voice`, hash(c.voice)) : undefined; }
  voiceSample(p: string, name: string, base: string) { return join(this.dir(p, 'voices'), `${slug(name)}-try-${slug(base)}.wav`); }
  /** An edit covers exactly these clips and stills; a new take of any of them reopens it. */
  private editHash(p: string, v: string, part: string) {
    const a = this.state(p).approvals, at = `${v}/${part}`;
    return hash([this.shotsHash(p, v, part), this.shots(p, v, part).flatMap((s) => [...s.images.map((i) => i.slot), ...this.languagesOf(p, s).map((g) => `clip-${g}`)].map((x) => a[`${at}/${s.id}/${x}`]?.asset ?? ''))]);
  }
  private finalHash(p: string, v: string) { const a = this.state(p).approvals; return hash(this.video(p, v).parts.map((x) => [x.id, a[`${v}/${x.id}/edit`]?.at])); }
  private lookPrompt(p: string, c: CastEntry) {
    const style = this.project(p).style;
    return c.kind === 'place' ? `${untag(c.look!)} No people, no animals, no text. Style: ${style}.`
      : c.kind === 'object' ? `${untag(c.look!)} Only this one object, complete and centred, ${c.framing ?? 'three-quarter view'}, even soft light, plain light grey background, no people, no captions. Style: ${style}.`
      : `${untag(c.look!)} Only this one character, ${c.framing ?? 'waist up, front view'}, mouth closed, even soft light, plain light grey background, no text. Style: ${style}.`;
  }

  /** The approved asset behind "@Mira" or "s01.end". */
  private resolve(p: string, v: string, part: string, token: string): {asset: string; file?: string} {
    if (token.startsWith('@')) {
      const a = this.look(p, token.slice(1));
      if (!a?.asset) throw new Gate(`The look of ${token.slice(1)} is not approved yet`);
      return {asset: a.asset, file: a.file};
    }
    const [id, slot] = token.split('.');
    const s = this.shots(p, v, part).find((x) => x.id === id), img = s?.images.find((x) => x.slot === slot);
    if (!s || !img) throw new Gate(`There is no image ${token}`);
    if (img.use) return this.resolve(p, v, part, img.use);
    const a = this.approved(p, `${v}/${part}/${id}/${slot}`, this.imageRequest(p, `${v}/${part}/${id}/${slot}`).hash);
    if (!a?.asset) throw new Gate(`Image ${token} is not approved yet`);
    return {asset: a.asset, file: a.file};
  }

  /** Wide pictures that are also cut to 9:16 keep only their middle third there. */
  private framing(project: Project) { return project.also_vertical ? 'Everyone and everything important stays in the centre of the frame, with only background towards the left and right edges.' : ''; }

  imageRequest(p: string, target: string): {spec: ImageSpec; hash: string; label: string} {
    const project = this.project(p), t = target.split('/');
    if (t[0] === 'cast' && t[2] === 'look' && t.length === 3) {
      const c = this.member(p, t[1]);
      if (c.kind === 'narrator') throw new Gate(`${c.name} is only a voice`);
      const prompt = this.lookPrompt(p, c);
      return {label: c.name, hash: hash(prompt), spec: {kind: 'image', project: project.flow_project, prompt, aspect: c.kind === 'place' ? project.aspect : '3:4', resolution: '2k', references: [], folder: `${p}/cast/${slug(c.name)}`}};
    }
    if (t.length !== 4) throw new Gate(`"${target}" is not an image. Use cast/<Name>/look or <video>/<part>/<shot>/<slot>.`);
    const [v, part, id, slot] = t;
    const s = this.shots(p, v, part).find((x) => x.id === id), img = s?.images.find((x) => x.slot === slot);
    if (!s || !img) throw new Gate(`There is no image ${target}`);
    if (img.use) throw new Gate(`${id}.${slot} reuses ${img.use}, so there is nothing to make`);
    const references = [...new Set(img.references.map((r) => this.resolve(p, v, part, r).asset))];
    const prompt = squash(`${untag(img.prompt!)} ${this.framing(project)} Style: ${project.style}. No text.`);
    return {label: `${part.replace('part-', 'p')}${id}${slot}`, hash: hash([prompt, references, project.aspect]), spec: {kind: 'image', project: project.flow_project, prompt, aspect: project.aspect, resolution: '2k', references, folder: `${p}/videos/${v}/parts/${part}/images`}};
  }

  languagesOf(p: string, s: Shot) { return s.lines.length ? this.project(p).languages : ['all']; }

  clipRequest(p: string, target: string): {spec: VideoSpec; hash: string; label: string; estimate: number} {
    const [v, part, id, clip] = target.split('/'), lang = clip?.replace(/^clip-/, '');
    if (!clip?.startsWith('clip-')) throw new Gate(`"${target}" is not a clip. Use <video>/<part>/<shot>/clip-<language>, or clip-all for a shot without speech.`);
    const project = this.project(p), s = this.shots(p, v, part).find((x) => x.id === id);
    if (!s) throw new Gate(`There is no shot ${id} in ${v}/${part}`);
    if (s.kind === 'still') throw new Gate(`${id} is a still, so it has no Flow clip`);
    if (!this.languagesOf(p, s).includes(lang)) throw new Gate(`${id} is made as: ${this.languagesOf(p, s).map((x) => `clip-${x}`).join(', ')}`);
    const report = this.check(p, v, part);
    if (!report.ok) throw new Gate(`The shot list has problems: ${report.errors.slice(0, 3).join('; ')}`);
    if (!this.approved(p, `${v}/${part}/shots`, this.shotsHash(p, v, part))) throw new Gate('The shot list is not approved, or changed since it was approved');
    const at = (slot: string) => (s.images.some((x) => x.slot === slot) ? this.resolve(p, v, part, `${id}.${slot}`).asset : undefined);
    const mode = modeOf(s), refs: string[] = [];
    if (mode === 'references') {
      const voices = [...new Set(s.lines.map((l) => l.speaker))].filter((n) => this.member(p, n).kind === 'narrator');
      for (const n of [...s.characters, ...voices]) if (!this.castReady(p, n)) throw new Gate(`${n} is not set up in Flow yet`);
      refs.push(...s.characters, ...voices.map((n) => this.state(p).characters[n].voice!), ...['ref1', 'ref2', 'ref3'].flatMap((x) => at(x) ?? []));
    }
    const said = s.lines.map((l) => {
      const who = this.member(p, l.speaker).kind === 'narrator' ? 'A narrator who is heard but never seen' : l.speaker;
      return `${who} says in ${LANGUAGES[lang]}${l.delivery ? `, ${untag(l.delivery)}` : ''}: "${squash(l.text[lang])}"`;
    });
    const quiet = s.lines.length ? s.characters.filter((n) => !s.lines.some((l) => l.speaker === n)) : [];
    const prompt = squash([
      untag(s.video_prompt!), ...said, quiet.length ? `${quiet.join(' and ')} stay${quiet.length > 1 ? '' : 's'} silent with mouth closed.` : '', s.lines.length ? '' : 'Nobody speaks.',
      s.sfx ? `Sound: ${untag(s.sfx)}.` : '', mode === 'references' ? `${this.framing(project)} Style: ${project.style}.` : '', 'One continuous shot. No music, no captions, no on-screen text.',
    ].join(' '));
    const model = modelOf(s), resolution = model === 'veo-lite' ? '720p' : s.resolution ?? project.resolution;
    const spec: VideoSpec = {kind: 'video', project: project.flow_project, prompt, aspect: project.aspect, model, resolution, seconds: s.seconds, references: refs, folder: `${p}/videos/${v}/parts/${part}/clips`,
      ...(mode === 'frames' ? {startImage: at('start'), endImage: at('end')} : {})};
    return {label: `${part.replace('part-', 'p')}${id}${lang === 'all' ? '' : lang}`, hash: hash([prompt, refs, spec.startImage, spec.endImage, model, resolution, s.seconds]), spec, estimate: clipCost(model, resolution, s.seconds)};
  }

  // One logo for the user's channel, used in every project.
  private logoFiles() { return ['png', 'jpg', 'jpeg', 'webp'].map((x) => join(this.root, `channel-logo.${x}`)).filter((f) => existsSync(f)); }
  logo() {
    const file = this.logoFiles()[0];
    return file ? {file} : this.store.noLogo ? {none: 'The user wants no logo.'} : {not_set: 'Ask the user for their channel logo, or whether they want none, then call set_logo. On the phone they can send it as a picture; sent as a file it keeps its transparent background.'};
  }
  /** Without a picture: the user wants no logo. */
  setLogo(picture?: string) {
    let next: string | undefined;
    if (picture) {
      const from = existsSync(picture) ? realpathSync(picture) : undefined, inside = (d: string) => existsSync(d) && from!.startsWith(realpathSync(d) + sep);
      if (!from) throw new Gate(`There is no file ${picture}`);
      if (!inside(this.root) && !inside(join(this.store.dir, 'received'))) throw new Gate('Only a picture sent from the phone, or one inside the projects folder, can be the logo. Copy it there first.');
      if (!/\.(png|jpe?g|webp)$/i.test(from)) throw new Gate('The logo must be a PNG, JPG or WebP picture');
      next = join(realpathSync(this.root), `channel-logo${extname(from).toLowerCase()}`);
      if (next !== from) copyFileSync(from, next);
    }
    for (const f of this.logoFiles()) if (!next || realpathSync(f) !== next) rmSync(f);
    this.store.noLogo = !picture;
    return this.logo();
  }

  /** What an editor needs for one part in one language. Only finished, approved work is included. */
  editKit(p: string, v: string, part: string, lang: string) {
    const project = this.project(p), at = `${v}/${part}`, shots = this.shots(p, v, part), a = this.state(p).approvals;
    if (!project.languages.includes(lang)) throw new Gate(`This project has no ${LANGUAGES[lang]} version. It has: ${project.languages.join(', ')}`);
    const open = this.partNext(p, v, part);
    if (open && open.target !== `${at}/edit`) throw new Gate(`Not ready to edit. First: ${open.step}`);
    let clock = 0; const cues: string[] = [], missing: string[] = [];
    const list = shots.map((s) => {
      const start = clock, spoken = s.lines.map((l) => l.text[lang]).join(' '); clock += s.seconds;
      const file = s.kind === 'still' ? this.resolve(p, v, part, `${s.id}.${s.images[0].slot}`).file : a[`${at}/${s.id}/clip-${s.lines.length ? lang : 'all'}`]?.file;
      if (!file) missing.push(s.id);
      if (spoken) {
        const pieces = captionPieces(spoken), total = pieces.reduce((n, x) => n + x.length, 0), room = s.seconds - 0.5;
        let from = start + 0.3;
        for (const x of pieces) { const to = from + room * (x.length / total); cues.push(`${cues.length + 1}\n${srtTime(from)} --> ${srtTime(to)}\n${x}\n`); from = to; }
      }
      return {shot: s.id, type: s.kind === 'still' ? 'still' : 'clip', file: file && resolvePath(this.dir(p), file), start, seconds: s.seconds, on_screen_text: s.on_screen_text?.[lang], movement: s.kind === 'still' ? s.action : undefined, sound: s.sfx};
    });
    const dir = join(this.partDir(p, v, part), 'edit'), captions = join(dir, `captions-${lang}.srt`);
    mkdirSync(dir, {recursive: true}); if (cues.length) writeFileSync(captions, cues.join('\n'));
    return {language: LANGUAGES[lang], aspect: project.aspect, seconds: clock, shots: list, captions: cues.length ? captions : undefined, logo: this.logo(), save_exports_in: dir, ...(project.also_vertical ? {shape: ASK_SHAPE} : {}),
      ...(missing.length ? {missing_files: `${missing.join(', ')}: approved in Flow, but there is no copy on this computer. Ask the user to download it from Flow.`} : {})};
  }

  castReady(p: string, name: string) {
    const c = this.member(p, name), made = this.state(p).characters[name];
    if (c.kind === 'place' || c.kind === 'object') return Boolean(this.look(p, name));
    const voice = c.voice ? this.voice(p, name) : undefined;
    if (c.voice && !voice) return false;
    if (c.kind === 'character' && made?.image !== this.look(p, name)?.asset) return false;
    const v = made?.voice ? this.state(p).voices[made.voice] : undefined;
    return Boolean(made?.ready) && (!c.voice || (v?.base === voice!.choice && v?.performance === c.voice.performance));
  }

  // ---------------------------------------------------------------- takes: the jobs made for a target

  jobKey(p: string, target: string, h: string, option: number) { return `${p}|${target}|${h}|t${this.state(p).takes[target] ?? 1}|o${option}`; }
  takes(p: string, target: string, h: string) {
    const out: {option: number; job: Job}[] = [];
    for (let i = 1; i <= 4; i++) { const job = this.store.byKey(this.jobKey(p, target, h, i)); if (job) out.push({option: i, job}); }
    return out;
  }
  private request(p: string, target: string) { return /\/clip-[a-z]+$/.test(target) ? this.clipRequest(p, target) : this.imageRequest(p, target); }

  /** Record what the user decided. `said` keeps their own words. */
  decide(p: string, target: string, decision: 'approve' | 'redo' | 'undo', said: string, opts: {choice?: string; asset?: string; auto?: boolean} = {}) {
    this.project(p);
    const t = target.split('/'), last = t.at(-1)!;
    const save = (a: Omit<Approval, 'at' | 'said'>) => this.change(p, (s) => {
      s.approvals[target] = {...a, at: new Date().toISOString(), said, ...(opts.auto ? {auto: true as const} : {})}; s.log.push({at: new Date().toISOString(), target, decision, said}); delete s.paused; delete s.redo[target];
    });
    const kind = t[0] === 'cast' && t.length === 3 && last === 'voice' ? 'voice' : t.length === 2 && ['outline', 'final'].includes(last) ? last : t.length === 3 && t[0] !== 'cast' && ['script', 'shots', 'edit'].includes(last) ? last : 'made';
    if (t[0] !== 'cast' && !this.videos(p).includes(t[0])) throw new Gate(`"${target}" does not start with a video folder. Write it like ${this.videos(p)[0] ?? '01-my-video'}/part-01/script. Videos here: ${this.videos(p).join(', ') || 'none'}`);
    if (kind !== 'voice' && t[0] !== 'cast') { const video = this.video(p, t[0]); if (t.length > 2 && !video.parts.some((x) => x.id === t[1])) throw new Gate(`There is no ${t[1]} in ${t[0]}`); }
    if (decision === 'undo') return {decision, ...this.undo(p, target, said), next: this.next(p)};
    if (decision === 'redo') {
      if (kind === 'made') this.request(p, target); // refuses names that do not exist
      this.change(p, (s) => {
        delete s.approvals[target]; delete s.paused;
        if (kind === 'made') s.takes[target] = (s.takes[target] ?? 1) + 1;
        else s.redo[target] = {hash: kind === 'outline' ? this.fileHash(join(this.dir(p, 'videos', t[0]), 'outline.md')) : kind === 'script' ? this.fileHash(join(this.partDir(p, t[0], t[1]), 'script.md')) : undefined, said};
        s.log.push({at: new Date().toISOString(), target, decision, said});
      });
      return {target, decision, next: this.next(p)};
    }
    const {auto, at: _, said: __, ...picked} = this.state(p).approvals[target] ?? {hash: '', at: '', said: ''};
    if (auto && !opts.auto && !opts.choice && !opts.asset && (kind === 'made' || kind === 'voice')) { save(picked); return {target, decision, next: this.next(p)}; } // the user confirms what was chosen for them
    if (kind === 'outline' || kind === 'script') {
      const file = kind === 'outline' ? join(this.dir(p, 'videos', t[0]), 'outline.md') : join(this.partDir(p, t[0], t[1]), 'script.md');
      const h = this.fileHash(file);
      if (!h) throw new Gate(`${relative(this.root, file)} is missing or empty`);
      const unknown = tags(readFileSync(file, 'utf8')).filter((n) => !this.cast(p).some((c) => c.name === n));
      if (unknown.length) throw new Gate(`These names are not in cast.json: ${unknown.map((n) => `@${n}`).join(', ')}`);
      save({hash: h});
    } else if (kind === 'shots') {
      const r = this.check(p, t[0], t[1]);
      if (!r.ok) throw new Gate(`The shot list has problems: ${r.errors.join('; ')}`);
      save({hash: this.shotsHash(p, t[0], t[1])});
    } else if (kind === 'voice') {
      const c = this.member(p, t[1]);
      if (!c.voice) throw new Gate(`${c.name} has no "voice" in cast.json`);
      if (!opts.choice) throw new Gate('Say which base voice the user chose, in "choice"');
      if (!existsSync(this.voiceSample(p, c.name, opts.choice))) throw new Gate(`The user has not heard ${opts.choice} as ${c.name} yet. Run audition_voices with it first.`);
      save({hash: hash(c.voice), choice: opts.choice});
    } else if (kind === 'edit') save({hash: this.editHash(p, t[0], t[1])});
    else if (kind === 'final') save({hash: this.finalHash(p, t[0])});
    else {
      const r = this.request(p, target);
      if (opts.asset) save({hash: r.hash, asset: opts.asset, file: this.rel(p, this.assetFile(p, opts.asset))});
      else {
        const done = this.takes(p, target, r.hash).filter((x) => x.job.state === 'done');
        if (!done.length) throw new Gate(`Nothing finished to approve for ${target}`);
        if (done.length > 1 && !opts.choice) throw new Gate(`There are ${done.length} options for ${target}; say which one in "choice"`);
        const pick = opts.choice ? done.find((x) => String(x.option) === opts.choice) : done[0];
        if (!pick) throw new Gate(`${target} has no finished option ${opts.choice}`);
        save({hash: r.hash, asset: pick.job.asset, choice: String(pick.option), file: this.rel(p, pick.job.file)});
      }
    }
    return {target, decision, next: this.next(p)};
  }
  /** Jobs that used an approved thing, or that came after an approved text. */
  private builtOn(p: string, target: string, asset?: string) {
    const t = target.split('/'), last = t.at(-1)!, member = t[0] === 'cast' ? t[1] : undefined, names = [asset, member, member && this.state(p).characters[member]?.voice].filter(Boolean);
    const under = member ? undefined : last === 'outline' ? `${p}|${t[0]}/` : last === 'script' || last === 'shots' ? `${p}|${t[0]}/${t[1]}/` : undefined;
    return this.store.all().filter((j) => j.key?.startsWith(`${p}|`) && (under ? j.key.startsWith(under) : [...j.spec.references, ...(j.spec.kind === 'video' ? [j.spec.startImage, j.spec.endImage] : [])].some((x) => names.includes(x))));
  }
  /** Take an approval back. Nothing new is made: the same options can be chosen from again, and choosing the same one restores everything built on it. */
  undo(p: string, target: string, said: string) {
    const a = this.state(p).approvals[target], member = /^cast\/([^/]+)\/look$/.exec(target)?.[1]; // another voice is changed in place, another look is not
    if (!a) throw new Gate(`${target} is not approved, so there is nothing to undo`);
    const built = this.builtOn(p, target, a.asset), stop = built.filter((j) => !j.submittedAt && !FINISHED.includes(j.state)), made = built.filter((j) => j.submittedAt && j.state !== 'failed');
    for (const j of stop) this.store.move(j, 'cancelled', 'the choice it was based on was taken back');
    this.change(p, (s) => { delete s.approvals[target]; delete s.paused; s.log.push({at: new Date().toISOString(), target, decision: 'undo', said}); });
    return {target, was: a.choice ?? a.asset, cancelled: stop.map((j) => j.asset),
      ...(made.length ? {already_made_from_it: {count: made.length, credits: made.reduce((n, j) => n + (j.credits ?? 0), 0), note: 'Kept, and valid again if the same one is chosen. Another choice means making these again. Tell the user what that costs.'}} : {}),
      ...(member && this.state(p).characters[member]?.ready ? {in_flow: `${member} is already set up in Flow with this. For another look, the user must move the old character to the bin in Flow, at the computer.`} : {})};
  }
  /** Keep a copy of an uploaded picture with the project, for stills in the edit and for the phone. */
  keepUpload(p: string, path: string, asset: string) {
    const dir = this.dir(p, 'uploads'), file = join(dir, `${asset}${extname(path).toLowerCase()}`);
    mkdirSync(dir, {recursive: true}); copyFileSync(path, file);
    return file;
  }
  /** The local file of a picture that is approved by its name in Flow: an upload, or something made here. */
  private assetFile(p: string, asset: string) {
    const dir = this.dir(p, 'uploads'), name = existsSync(dir) ? readdirSync(dir).find((f) => parse(f).name === asset) : undefined, flow = this.project(p).flow_project;
    return name ? join(dir, name) : this.store.all().findLast((j) => j.asset === asset && j.state === 'done' && j.spec.project === flow)?.file;
  }
  /** Paths are kept relative to the project, so the folder can move to another computer. */
  private rel(p: string, file?: string) { if (!file) return undefined; const r = relative(this.dir(p), file); return r.startsWith('..') || isAbsolute(r) ? file : r; }

  // ---------------------------------------------------------------- what comes next

  private made(p: string, target: string, what: string, tool: string): Next | undefined {
    const r = this.request(p, target);
    if (this.approved(p, target, r.hash)) return undefined;
    const all = this.takes(p, target, r.hash), stuck = all.filter((x) => x.job.state === 'needs_user'), busy = all.filter((x) => !['done', 'needs_user', 'failed', 'cancelled'].includes(x.job.state));
    if (busy.length) return {step: what, target, do: 'Wait: Flow is still working on it (get_job).', ask_user: false, jobs: busy.map((x) => x.job.id)};
    if (stuck.length) return {step: what, target, do: `Job needs attention: ${stuck[0].job.error}`, ask_user: true, jobs: stuck.map((x) => x.job.id)};
    if (all.length) return {step: what, target, do: 'Show the finished file(s) to the user and record the answer with decide.', ask_user: true, files: all.map((x) => x.job.file!), jobs: all.map((x) => x.job.id)};
    const cost = 'estimate' in r ? ` About ${r.estimate} credits.` : ' Normally free.';
    return {step: what, target, do: `Make it with ${tool}.${cost}`, ask_user: false};
  }
  /** What was chosen without an answer and matters for this part. Credits, and steps that Undo cannot take back, wait until the user has confirmed it. */
  unconfirmed(p: string, v: string, part: string) {
    return Object.entries(this.state(p).approvals).filter(([t, a]) => a.auto && (t.startsWith('cast/') || t === `${v}/outline` || t.startsWith(`${v}/${part}/`))).map(([t]) => t);
  }
  /** A look or voice chosen without an answer. Flow keeps what create_character makes from it, and Undo cannot remove it there. */
  guessedCast(p: string, n: string) { const a = this.state(p).approvals; return ['look', 'voice'].filter((x) => a[`cast/${n}/${x}`]?.auto); }
  /** What one cast member still needs. The look and the voice do not wait for each other. */
  private memberSteps(p: string, n: string): Next[] {
    const c = this.member(p, n), look = c.kind === 'narrator' ? undefined : this.made(p, `cast/${n}/look`, `look of ${n}`, 'make_images (2 options)');
    const voice: Next | undefined = c.voice && !this.voice(p, n) ? {step: `voice of ${n}`, target: `cast/${n}/voice`, do: 'Run audition_voices, send the samples, and record the chosen base voice with decide.', ask_user: true} : undefined;
    const steps = [look, voice].filter((x) => x !== undefined);
    if (steps.length || this.castReady(p, n)) return steps;
    const guesses = this.guessedCast(p, n);
    return [{step: `set up ${n}`, target: `cast/${n}`, do: guesses.length ? `The ${guesses.join(' and ')} of ${n} was chosen without an answer. Ask the user to confirm it (settles ${guesses.map((g) => `cast/${n}/${g}`).join(', ')}), then run create_character.` : 'Run create_character.', ask_user: guesses.length > 0}];
  }
  private castNext(p: string, names: string[]): Next | undefined {
    for (const n of names) { const [x] = this.memberSteps(p, n); if (x) return x; }
    return undefined;
  }
  /** A text the user has seen and sent back stays "to change" until the file really changes. */
  private textStep(p: string, target: string, file: string, now: string | undefined): string {
    const redo = this.state(p).redo[target];
    return !now ? `Write ${file} with the video-script skill.` : redo && redo.hash === now ? `Change ${file} as the user asked ("${redo.said}"), then show it again.` : `Show ${file} and ask for approval.`;
  }
  next(p: string): Next {
    this.project(p);
    const videos = this.videos(p);
    if (!videos.length) return {step: 'videos', do: 'Agree the first video and its length, then add_video.', ask_user: true};
    for (const v of videos) {
      const info = this.video(p, v), dir = this.dir(p, 'videos', v), outline = this.fileHash(join(dir, 'outline.md'));
      if (!outline || !this.approved(p, `${v}/outline`, outline)) return {step: 'outline', target: `${v}/outline`, do: this.textStep(p, `${v}/outline`, 'outline.md', outline), ask_user: Boolean(outline)};
      for (const {id} of info.parts) {
        const x = this.partNext(p, v, id);
        if (x) return x;
      }
      if (!this.approved(p, `${v}/final`, this.finalHash(p, v))) return {step: 'final', target: `${v}/final`, do: `All parts are done. Join them, then ask for final approval.${this.project(p).also_vertical ? ` ${ASK_SHAPE}` : ''}`, ask_user: true};
    }
    return {step: 'done', do: 'Every video is finished. Ask whether to add another with add_video.', ask_user: true};
  }
  /** Everything that can go on now, in order. Only real dependencies hold something back: an approved script, the pictures an image is made from, and the shot list. */
  ready(p: string): Next[] {
    const first = this.next(p), [v, part] = first.target?.startsWith('cast/') ? this.current(p) : first.target?.split('/') ?? [], open = this.store.questions.filter((q) => q.state === 'open' && q.project === p);
    const asked = (x: Next): Next => (open.some((q) => q.targets.includes(x.target ?? '')) ? {...x, do: 'Already asked on the phone. Go on with something else; the answer comes in from_phone.', ask_user: false, asked: true} : x);
    if (!part?.startsWith('part-') || first.step === 'script') return [asked(first)];
    const dir = this.partDir(p, v, part), at = `${v}/${part}`, out: Next[] = [], names = new Set(tags(readFileSync(join(dir, 'script.md'), 'utf8')));
    const add = (f: () => Next | undefined) => { try { const x = f(); if (x) out.push(x); } catch (e) { if (!(e instanceof Gate)) throw e; /* it needs something that is not approved yet */ } };
    const report = existsSync(join(dir, 'shots.json')) ? this.check(p, v, part) : undefined, shots = report?.ok ? this.shots(p, v, part) : [];
    for (const s of shots) for (const n of [...s.characters, ...(s.place ? [s.place] : []), ...s.lines.map((l) => l.speaker), ...s.images.flatMap((i) => i.references.filter((r) => r.startsWith('@')).map((r) => r.slice(1)))]) names.add(n);
    for (const n of names) out.push(...this.memberSteps(p, n));
    const list = this.shotsStep(p, v, part, report);
    if (list) out.push(list);
    else {
      for (const s of shots) for (const i of s.images) if (!i.use) add(() => this.made(p, `${at}/${s.id}/${i.slot}`, `image ${s.id}.${i.slot}`, 'make_images'));
      const guesses = this.unconfirmed(p, v, part);
      for (const s of shots) if (s.kind !== 'still') for (const g of this.languagesOf(p, s)) add(() => { const x = this.made(p, `${at}/${s.id}/clip-${g}`, `clip ${s.id} ${g}`, 'make_clip'); return x && guesses.length && x.do.startsWith('Make it') ? {...x, do: `${x.do} First the user must confirm what was chosen without them: ${guesses.join(', ')}.`, ask_user: true} : x; });
    }
    return (out.length ? out : [first]).map(asked);
  }
  /** The video and part the work is at. */
  private current(p: string): string[] { for (const v of this.videos(p)) for (const {id} of this.video(p, v).parts) if (this.partNext(p, v, id)) return [v, id]; return []; }
  private shotsStep(p: string, v: string, part: string, report?: ReturnType<Studio['check']>): Next | undefined {
    const target = `${v}/${part}/shots`;
    if (!report) return {step: 'shots', target, do: 'Write shots.json, then run check_part.', ask_user: false};
    if (!report.ok) return {step: 'shots', target, do: `Fix shots.json: ${report.errors.slice(0, 4).join('; ')}`, ask_user: false};
    if (!this.approved(p, target, this.shotsHash(p, v, part))) return {step: 'shots', target, do: `Show the shot list (${report.shots} shots, ${report.seconds}s, about ${report.credits} credits) and ask for approval.`, ask_user: true};
    return undefined;
  }
  private partNext(p: string, v: string, part: string): Next | undefined {
    const dir = this.partDir(p, v, part), at = `${v}/${part}`, scriptPath = join(dir, 'script.md'), script = this.fileHash(scriptPath);
    if (!script || !this.approved(p, `${at}/script`, script)) return {step: 'script', target: `${at}/script`, do: this.textStep(p, `${at}/script`, 'script.md', script), ask_user: Boolean(script)};
    if (!this.state(p).flow_ready) return {step: 'connect to Flow', do: 'Run connect_flow_project.', ask_user: false};
    const cast = this.castNext(p, tags(readFileSync(scriptPath, 'utf8')));
    if (cast) return cast;
    const report = existsSync(join(dir, 'shots.json')) ? this.check(p, v, part) : undefined, list = this.shotsStep(p, v, part, report);
    if (!report?.ok) return list;
    const extra = this.shots(p, v, part).flatMap((s) => [...s.characters, ...(s.place ? [s.place] : []), ...s.lines.map((l) => l.speaker), ...s.images.flatMap((i) => i.references.filter((r) => r.startsWith('@')).map((r) => r.slice(1)))]);
    const more = this.castNext(p, [...new Set(extra)]); // cast that only the shot list mentions
    if (more) return more;
    if (list) return list;
    const shots = this.shots(p, v, part);
    for (const s of shots) for (const i of s.images) if (!i.use) { const x = this.made(p, `${at}/${s.id}/${i.slot}`, `image ${s.id}.${i.slot}`, 'make_images'); if (x) return x; }
    for (const s of shots) if (s.kind !== 'still') for (const g of this.languagesOf(p, s)) { const x = this.made(p, `${at}/${s.id}/clip-${g}`, `clip ${s.id} ${g}`, 'make_clip'); if (x) return x; }
    if (!this.approved(p, `${at}/edit`, this.editHash(p, v, part))) return {step: 'edit', target: `${at}/edit`, do: `All clips are approved. Get edit_kit for each language, edit the part, show it, then ask for approval.${this.project(p).also_vertical ? ` ${ASK_SHAPE}` : ''}`, ask_user: true};
    return undefined;
  }

  // ---------------------------------------------------------------- progress page

  private partRow(p: string, v: string, part: string) {
    const at = `${v}/${part}`, dir = this.partDir(p, v, part);
    const script = this.fileHash(join(dir, 'script.md')), mark = (ok: unknown) => (ok ? 'done' : '-');
    const row = {script: mark(script && this.approved(p, `${at}/script`, script)), shots: '-', images: '-', clips: '-', edit: '-'};
    try {
      const shots = this.shots(p, v, part), ok = (t: string) => { try { return Boolean(this.approved(p, t, this.request(p, t).hash)); } catch { return false; } };
      row.shots = mark(this.approved(p, `${at}/shots`, this.shotsHash(p, v, part)));
      const images = shots.flatMap((s) => s.images.filter((i) => !i.use).map((i) => `${at}/${s.id}/${i.slot}`));
      const clips = shots.filter((s) => s.kind !== 'still').flatMap((s) => this.languagesOf(p, s).map((g) => `${at}/${s.id}/clip-${g}`));
      row.images = `${images.filter(ok).length}/${images.length}`; row.clips = `${clips.filter(ok).length}/${clips.length}`;
      row.edit = mark(this.approved(p, `${at}/edit`, this.editHash(p, v, part)));
    } catch { /* no shot list yet */ }
    return row;
  }
  overview(p: string) {
    const project = this.project(p);
    let next: Next, ready: Next[];
    try { next = this.next(p); ready = this.ready(p); } catch (e) { if (!(e instanceof Gate)) throw e; next = {step: 'fix', do: e.message, ask_user: false}; ready = [next]; }
    const guessed = Object.entries(this.state(p).approvals).filter(([, a]) => a.auto).map(([t]) => t);
    return {
      project: p, title: project.title, languages: project.languages, aspect: project.also_vertical ? '16:9, also cut to 9:16' : project.aspect, resolution: project.resolution, flow_project: project.flow_project, notes: project.notes, paused: this.state(p).paused, next, ready, ...(guessed.length ? {chosen_without_an_answer: guessed} : {}),
      videos: this.videos(p).map((v) => { const i = this.video(p, v); return {video: v, title: i.title, seconds: i.seconds, rough_plan: planCost(i.seconds, project.languages.length, project.resolution), parts: i.parts.map((x) => ({...x, ...this.partRow(p, v, x.id)}))}; }),
      credits_used: this.store.all().filter((j) => j.key?.startsWith(`${p}|`)).reduce((n, j) => n + (j.credits ?? 0), 0),
    };
  }
  writeProgress(p: string) {
    const o = this.overview(p), s = this.state(p);
    const out = [`# ${o.title}`, '', '_Written by the pipeline. Edits here are overwritten._', '', `**Next:** ${o.next.step}${o.next.target ? ` (\`${o.next.target}\`)` : ''}. ${o.next.do}`, ''];
    if (s.paused) out.push(`**Paused** on ${s.paused.at.slice(0, 10)}${s.paused.until ? `, continue ${s.paused.until}` : ''}: ${s.paused.note}`, '');
    out.push(`Languages: ${o.languages.map((g) => LANGUAGES[g]).join(', ')} | ${o.aspect} | ${o.resolution} | ${o.credits_used} credits used`, '');
    for (const v of o.videos) {
      out.push(`## ${v.title} (${v.seconds}s)`, '', '| Part | Length | Script | Shot list | Images | Clips | Edit |', '|---|---|---|---|---|---|---|');
      for (const x of v.parts) out.push(`| ${x.id}: ${x.title.replace(/\|/g, '/')} | ${x.seconds}s | ${x.script} | ${x.shots} | ${x.images} | ${x.clips} | ${x.edit} |`);
      out.push('');
    }
    if (s.log.length) out.push('## Latest decisions', '', ...s.log.slice(-12).reverse().map((l) => `- ${localTime(l.at)} ${l.decision} \`${l.target}\`: ${squash(l.said)}`), '');
    this.write(join(this.dir(p), 'PROGRESS.md'), out.join('\n'));
  }
  pause(p: string, note: string, until?: string) { this.project(p); this.change(p, (s) => { s.paused = {at: new Date().toISOString(), until, note}; }); return this.overview(p); }
}
