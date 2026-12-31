import {copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync} from 'node:fs';
import {dirname, extname, join} from 'node:path';
import type {Locator, Page} from 'playwright-core';
import {openBrowser, type Session} from './browser.ts';
import {DATA, FLOW, LOGS, PROJECTS} from './config.ts';
import {Blocked, NeedsUser, type Driver} from './runner.ts';
import {log, type Spec, type VideoSpec} from './store.ts';

// All knowledge of Flow's screens lives in this file. If Flow changes, fix it here.
// If Flow objects, we stop and tell the user. Nothing here tries to get around a check.
const BLOCK = /[^\n]*(unusual activity|unusual traffic|not a robot|verify (it'?s you|you'?re human))[^\n]*/i;
const FAILED = /\b(generation failed|failed to generate|failed$|something went wrong|couldn'?t generate|might violate|violates)\b.*/i;
const squash = (s: string) => s.replace(/\s+/g, ' ').trim();
const IDLE_MS = 20 * 60_000;

export class Flow implements Driver {
  private session?: Session;
  private page?: Page;
  private idle?: NodeJS.Timeout;

  // ---------------------------------------------------------------- browser

  private async open(): Promise<Page> {
    clearTimeout(this.idle);
    if (this.page && !this.page.isClosed()) return this.page;
    await this.close();
    const s = await openBrowser();
    s.onGone(() => { if (this.session === s) { this.session = undefined; this.page = undefined; } });
    this.session = s; this.page = s.page;
    this.page.setDefaultTimeout(12_000);
    return this.page;
  }
  /** Close the window after a quiet spell. Only started when no work is running or queued. */
  startIdle() {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => void this.close(), IDLE_MS);
    this.idle.unref();
  }
  async close() {
    clearTimeout(this.idle);
    const s = this.session;
    this.session = undefined; this.page = undefined;
    await s?.close().catch(() => {});
  }
  private async shot(name: string) {
    mkdirSync(LOGS, {recursive: true});
    await this.page?.screenshot({path: join(LOGS, `${name}.png`)}).catch(() => {});
  }
  private async guard(page: Page) {
    const text = await page.evaluate(() => document.body.innerText).catch(() => '');
    const hit = text.match(BLOCK);
    if (hit) { await this.shot('blocked'); throw new Blocked(`Flow says: "${squash(hit[0]).slice(0, 200)}"`); }
  }
  private btn(page: Page | Locator, name: string | RegExp) { return page.getByRole('button', {name, exact: typeof name === 'string'}); }

  private async go(url: string): Promise<Page> {
    const page = await this.open();
    await page.goto(url, {waitUntil: 'domcontentloaded', timeout: 30_000});
    // Signed out, Flow redirects to its public /about page.
    await page.waitForFunction(() => /\/about|accounts\.google/.test(location.href) || document.querySelector('[aria-label="Account details"],[aria-label="Download media"],[aria-label="Sort projects"]'), null, {timeout: 25_000})
      .catch(async () => { await this.guard(page); await this.shot('load-failed'); throw new Error(`Flow did not finish loading ${url}`); });
    if (/\/about|accounts\.google/.test(page.url())) throw new NeedsUser('Not signed in to Flow. Run flow_login, sign in, quit that window, then resume.');
    await this.guard(page);
    return page;
  }

  // ---------------------------------------------------------------- projects

  private get mapFile() { return join(DATA, 'projects.json'); }
  private projectMap(): Record<string, string> { return existsSync(this.mapFile) ? JSON.parse(readFileSync(this.mapFile, 'utf8')) : {}; }

  async projects(): Promise<Record<string, string>> {
    const page = await this.go(`${FLOW}/`);
    const links = page.getByRole('link', {name: /^Open project: /});
    await links.first().waitFor({timeout: 10_000}).catch(() => {});
    const found: Record<string, string> = {};
    for (const l of await links.all()) {
      const name = ((await l.getAttribute('aria-label')) ?? '').replace(/^Open project: /, '');
      const href = await l.getAttribute('href');
      if (!name || !href) continue;
      if (found[name]) throw new NeedsUser(`Two Flow projects are called "${name}". Rename one so the right one is used.`);
      found[name] = new URL(href, FLOW).href;
    }
    mkdirSync(DATA, {recursive: true});
    writeFileSync(this.mapFile, JSON.stringify(found, null, 2));
    return found;
  }
  private async project(name: string): Promise<Page> {
    const url = this.projectMap()[name] ?? (await this.projects())[name];
    if (!url) throw new NeedsUser(`No Flow project called "${name}".`);
    const page = await this.go(url);
    await this.btn(page, 'Add media menu').waitFor();
    return page;
  }

  // ---------------------------------------------------------------- generation form

  private box(page: Page) { return page.getByRole('textbox', {name: 'What do you want to create?'}); }
  private trigger(page: Page) { return this.btn(page, 'Settings trigger'); }

  /** Use the plain prompt box rather than Flow's chat agent, so every setting is explicit. */
  private async directMode(page: Page) {
    if (await this.trigger(page).isVisible().catch(() => false)) return;
    const agent = this.btn(page, 'Flow agent');
    await agent.or(this.btn(page, 'Agent settings')).first().waitFor();
    if (!(await agent.isVisible())) await this.btn(page, 'Close').click(); // agent is in its side panel
    await agent.waitFor();
    if ((await agent.getAttribute('aria-pressed')) === 'true') await agent.click();
    await this.trigger(page).waitFor();
  }

  private async menu<T>(page: Page, fn: () => Promise<T>): Promise<T> {
    const model = this.btn(page, 'Select model family');
    if (!(await model.isVisible())) await this.trigger(page).click();
    await model.waitFor();
    const out = await fn();
    await this.trigger(page).click();
    await model.waitFor({state: 'hidden'});
    return out;
  }
  private async radio(page: Page, name: string) {
    const r = page.getByRole('radio', {name}).first();
    if ((await r.getAttribute('aria-checked')) !== 'true') await r.click();
    await page.waitForFunction((e) => e?.getAttribute('aria-checked') === 'true', await r.elementHandle(), {timeout: 4000})
      .catch(() => { throw new Error(`Could not select "${name}" in Flow's settings`); });
  }
  private async price(page: Page) {
    await page.waitForTimeout(500); // the price updates just after a setting changes
    const t = await page.getByRole('link', {name: /^[\d,]+ credits?$/}).last().innerText();
    return Number(t.replace(/\D/g, ''));
  }

  private async settings(page: Page, spec: Spec): Promise<number> {
    return this.menu(page, async () => {
      await this.radio(page, spec.kind === 'image' ? 'Image' : 'Video');
      const family = this.btn(page, 'Select model family');
      const label = spec.kind === 'image' ? 'Nano Banana 3' : spec.model === 'omni' ? 'Omni 1.2 Flash' : 'Veo 3.1 - Lite';
      if (spec.kind === 'video') await this.radio(page, spec.startImage || spec.endImage ? 'Frames' : 'Ingredients');
      if (!(await family.innerText()).includes(label)) {
        await family.click();
        await page.getByRole('menuitem', {name: label}).first().click();
        await page.waitForTimeout(500);
      }
      if (!(await family.innerText()).includes(label)) throw new Error(`Could not select ${label}`);
      if (spec.kind === 'image') {
        const ar = this.btn(page, /^Aspect ratio/);
        if (!((await ar.getAttribute('aria-label')) ?? (await ar.innerText())).includes(spec.aspect)) {
          await ar.click();
          await page.getByRole('menuitemradio', {name: new RegExp(`^${spec.aspect}`)}).click();
        }
        await this.radio(page, spec.resolution);
      } else {
        await this.radio(page, spec.aspect);
        if (spec.model === 'omni') { await this.radio(page, spec.resolution); await this.length(page, spec.seconds); }
      }
      await this.radio(page, 'x1');
      return this.price(page);
    });
  }
  private async length(page: Page, seconds: number) {
    const s = page.getByRole('slider', {name: 'Length'});
    await s.fill(String(seconds - 3)); // the slider counts from 0, meaning 3 seconds
    await page.getByText(new RegExp(`^\\s*${seconds} sec\\s*$`)).first().waitFor({timeout: 4000})
      .catch(() => { throw new Error(`Could not set the length to ${seconds} seconds`); });
  }

  private async pick(page: Page, open: Locator, asset: string) {
    await open.click();
    const search = page.getByRole('textbox', {name: 'Search assets'});
    await search.waitFor();
    // Flow reopens the picker on the tab used last, and lists saved voices only under their own tab.
    const all = page.getByRole('tab', {name: /\bAll$/});
    if (await all.isVisible()) await all.click();
    await search.fill(asset);
    const voices = page.getByRole('tab', {name: /Voices/});
    const option = await this.exactOption(page, asset, 5000).catch(async (e) => {
      if (e instanceof NeedsUser || !(await voices.isVisible())) throw e;
      await voices.click();
      await search.fill(asset);
      return this.exactOption(page, asset);
    });
    await option.click();
    // Some pickers add on click, others only highlight and wait for "Add to prompt".
    const gone = () => search.waitFor({state: 'hidden', timeout: 2000}).then(() => true, () => false);
    if (await gone()) return;
    await this.btn(page, 'Add to prompt').click();
    if (!(await gone())) throw new Error('The asset picker did not close');
  }

  /** Pickers search loosely ("Mira" also finds "Mira on the stairs"), so insist on the exact name. */
  private async exactOption(page: Page, name: string, wait = 10_000): Promise<Locator> {
    const options = page.getByRole('option');
    const end = Date.now() + wait;
    let before = ''; // the list is redrawn while the search filters it, so act only once it looks the same twice
    while (Date.now() < end) {
      const hits = await options.evaluateAll((els, want) => els.flatMap((e, i) => {
        const names = [e.getAttribute('aria-label') ?? '', ...(e as HTMLElement).innerText.split('\n')].map((t) => t.trim());
        return names.some((t) => t === want || (t.endsWith('…') && t.length > 12 && want.startsWith(t.slice(0, -1)))) ? [i] : [];
      }), name).catch(() => [] as number[]);
      const now = `${await options.count()}:${hits.join()}`, settled = now === before;
      before = now;
      if (settled && hits.length > 1) throw new NeedsUser(`Several items in Flow are called "${name}". Rename or bin the extras so the right one is used.`);
      if (settled && hits.length === 1) return options.nth(hits[0]);
      await page.waitForTimeout(400);
    }
    await this.shot('asset-missing');
    throw new Error(`Nothing called exactly "${name}" in this Flow project`);
  }

  async prepare(spec: Spec): Promise<number> {
    const page = await this.project(spec.project);
    try {
      await this.directMode(page);
      const box = this.box(page);
      const clear = this.btn(page, 'Clear prompt'); // drop anything left from an earlier attempt
      if (await clear.isVisible()) await clear.click();
      await this.fill(page, box, '');
      await this.settings(page, spec);
      if (spec.kind === 'video' && (spec.startImage || spec.endImage)) {
        for (const [slot, asset] of [['Start', spec.startImage], ['End', spec.endImage]] as const) {
          const b = this.btn(page, slot);
          if (!(await b.isVisible())) throw new Error(`Flow's ${slot} slot is already filled from an earlier attempt`);
          if (!asset) continue;
          await this.pick(page, b, asset);
          await b.waitFor({state: 'hidden', timeout: 8000}); // the slot now shows the image instead
        }
      } else {
        for (const r of spec.references) await this.pick(page, this.btn(page, 'Add ingredients to the prompt box'), r);
        const n = await page.getByRole('button', {name: 'Ingredient', exact: true}).count(); // pictures, characters and voices
        if (n !== spec.references.length) throw new Error(`Flow shows ${n} references, expected ${spec.references.length}`);
      }
      await this.fill(page, box, spec.prompt);
      const price = await this.settings(page, spec); // re-check every setting, and read the final price
      if (!(await this.btn(page, 'Start generation').isEnabled())) throw new Error('Flow keeps Generate disabled for this request');
      await this.guard(page);
      await this.shot('last-prepared');
      return price;
    } catch (e) { await this.shot('prepare-failed'); throw e; }
  }
  /** Never type unless the box really has focus: stray keys could trigger Flow shortcuts. */
  private async fill(page: Page, box: Locator, text: string) {
    await box.click();
    const focused = () => box.evaluate((e) => e === document.activeElement || e.contains(document.activeElement));
    if (!(await focused())) throw new Error('The prompt box did not take focus');
    if (squash(await box.innerText())) { await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.press('Backspace'); }
    if (text) await page.keyboard.insertText(squash(text));
    const got = squash(await box.innerText());
    if (got !== squash(text)) throw new Error(`The prompt box holds ${got.length} characters, expected ${squash(text).length}`);
  }

  async submit() {
    this.before = await this.topTile(this.page!);
    await this.btn(this.page!, 'Start generation').click();
  }

  // ---------------------------------------------------------------- results

  private before = '';
  /** Identifies the newest finished item; empty while it is still rendering. */
  private topTile(page: Page) {
    return page.evaluate(() => {
      const t = document.querySelector('flow-grid-tile-container');
      const img = t?.querySelector('img');
      if (!t || !img || !img.complete || /\b\d{1,3}%/.test((t as HTMLElement).innerText)) return '';
      return img.getAttribute('data-media-id') ?? img.src;
    });
  }
  private tiles(page: Page) { return page.locator('flow-grid-tile-container'); }

  async waitForResult(spec: Spec) {
    const page = this.page!;
    const end = Date.now() + (spec.kind === 'image' ? 4 : 10) * 60_000;
    let ready = 0;
    while (Date.now() < end) {
      await page.waitForTimeout(2000);
      await this.guard(page);
      const text = squash(await this.tiles(page).first().innerText().catch(() => ''));
      const bad = text.replace(squash(spec.prompt).slice(0, 60), '').match(FAILED);
      if (bad) { await this.shot('generation-failed'); throw new NeedsUser(`Flow reported: "${bad[0].slice(0, 200)}". Credits for failed clips are normally returned; check the balance, then abandon_job and create it again.`); }
      const top = await this.topTile(page);
      ready = top && top !== this.before ? ready + 1 : 0; // the percentage can vanish for a moment, so look twice
      if (ready >= 2) return;
    }
    throw new NeedsUser('Still generating after the time limit. Resume later to collect it.');
  }

  /** Open recent items and match on the exact prompt, so we never save someone else's clip. */
  async find(spec: Spec, taken: string[]) {
    const page = await this.project(spec.project);
    const icon = spec.kind === 'video' ? 'Generated video thumbnail' : "Tile displaying a user's image";
    // After a restart the item may still be rendering, so give it time before looking.
    await this.tiles(page).first().waitFor({timeout: 10_000}).catch(() => {});
    const rendering = async () => (await this.tiles(page).allInnerTexts()).slice(0, 6).some((t) => /\b\d{1,3}%/.test(t));
    const end = Date.now() + (spec.kind === 'image' ? 3 : 8) * 60_000;
    for (let calm = 0; calm < 2 && Date.now() < end;) {
      calm = (await rendering()) ? 0 : calm + 1;
      await page.waitForTimeout(1500);
      await this.guard(page);
    }
    for (let i = 0; i < 6; i++) {
      const tile = this.tiles(page).filter({has: page.locator(`img[alt="${icon}"]`)}).nth(i);
      if (!(await tile.waitFor({timeout: 6000}).then(() => true, () => false))) return undefined;
      await tile.locator('img').first().click();
      await this.btn(page, 'Download media').waitFor();
      const url = page.url();
      const text = squash(await page.evaluate(() => document.body.innerText));
      if (!taken.includes(url) && text.includes(squash(spec.prompt))) return url;
      await this.project(spec.project);
    }
    return undefined;
  }

  async save(editUrl: string, asset: string, spec: Spec) {
    const page = await this.go(editUrl);
    const title = page.getByRole('textbox', {name: 'Editable text'});
    await title.waitFor();
    const read = () => title.evaluate((e) => ('value' in e ? String(e.value) : (e as HTMLElement).innerText).trim());
    if ((await read()) !== asset) {
      await title.click();
      await page.keyboard.press('ControlOrMeta+A');
      await page.keyboard.insertText(asset);
      await page.keyboard.press('Enter');
      await page.waitForTimeout(1200);
      if ((await read()) !== asset) throw new Error(`Could not rename the result to ${asset}`);
    }
    return this.download(page, asset, spec, /original size/i, 60_000);
  }
  private async download(page: Page, name: string, spec: Pick<Spec, 'project' | 'folder'>, choice: RegExp, timeout: number) {
    const dir = join(PROJECTS, spec.folder ?? join('unsorted', spec.project.replace(/[^\w-]+/g, '_')));
    mkdirSync(dir, {recursive: true});
    await this.btn(page, 'Download media').click();
    const item = page.getByRole('menuitem', {name: choice}).first();
    await item.waitFor();
    if ((await item.getAttribute('aria-disabled')) === 'true' || (await item.isDisabled())) throw new NeedsUser(`Flow does not offer "${choice.source}" for this item on this plan`);
    const [d] = await Promise.all([page.waitForEvent('download', {timeout}), item.click()]);
    const file = join(dir, `${name}${extname(d.suggestedFilename())}`);
    await d.saveAs(file);
    log(`downloaded ${file}`);
    return file;
  }
  async upscale(editUrl: string, asset: string, spec: Spec) {
    const page = await this.go(editUrl);
    // Flow offers 720p for 360p clips and 1080p for 720p clips; 4K is listed but disabled on this plan.
    await this.btn(page, 'Download media').click();
    const items = page.getByRole('menuitem', {name: /\d+[pk]\s*Upscaled/i});
    await items.first().waitFor();
    const sizes: string[] = [];
    for (const i of await items.all()) if ((await i.getAttribute('aria-disabled')) !== 'true' && (await i.isEnabled())) sizes.push((await i.innerText()).match(/\d+[pk]/i)![0]);
    await this.btn(page, 'Download media').click({force: true}).catch(() => {});
    const best = sizes.sort((a, b) => parseInt(b) * (/k/i.test(b) ? 1000 : 1) - parseInt(a) * (/k/i.test(a) ? 1000 : 1))[0];
    if (!best) throw new NeedsUser('Flow offers no upscaled download for this clip.');
    await items.first().waitFor({state: 'hidden', timeout: 3000}).catch(() => page.keyboard.press('Escape'));
    return {resolution: best, file: await this.download(page, `${asset}-${best}`, spec, new RegExp(`${best}\\s*Upscaled`, 'i'), 5 * 60_000)};
  }

  // ---------------------------------------------------------------- projects, uploads

  async createProject(name: string) {
    if ((await this.projects())[name]) throw new Error(`A Flow project called "${name}" already exists.`);
    const page = this.page!;
    await this.btn(page, 'New project').first().click();
    await page.waitForURL(/\/project\/[\w-]+/, {timeout: 20_000});
    await this.btn(page, 'Add media menu').waitFor({timeout: 20_000});
    const url = page.url().split('?')[0];
    await this.rename(page, name);
    writeFileSync(this.mapFile, JSON.stringify({...this.projectMap(), [name]: url}, null, 2));
    await page.waitForTimeout(1500);
    if (!(await this.projects())[name]) throw new Error(`The new project was made (${url}) but Flow did not keep the name "${name}".`);
    return url;
  }
  private async rename(page: Page, name: string, label = 'Editable text') {
    const title = page.getByRole('textbox', {name: label});
    await title.waitFor();
    if ((await title.inputValue()) === name) return;
    await title.click();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.insertText(name);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(1200);
    if ((await title.inputValue()) !== name) throw new Error(`Flow did not accept the name "${name}"`);
  }

  /** Upload one image under the given asset name. The agreement, if shown, is left for the user to answer. */
  async upload(project: string, path: string, asset: string, onAgreement: () => void) {
    const ext = extname(path).toLowerCase();
    if (!['.png', '.jpg', '.jpeg', '.webp'].includes(ext)) throw new Error('Only PNG, JPG and WEBP images can be uploaded.');
    if (!existsSync(path) || !statSync(path).isFile()) throw new Error(`No such file: ${path}`);
    const dir = join(DATA, 'uploads');
    mkdirSync(dir, {recursive: true});
    const copy = join(dir, `${asset}${ext}`); // Flow titles an upload after its file name
    copyFileSync(path, copy);
    const page = await this.project(project);
    await this.btn(page, 'Add media menu').click();
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('menuitem', {name: /Upload/}).first().click()]);
    await chooser.setFiles(copy);
    const agree = this.btn(page, 'I agree');
    if (await agree.waitFor({timeout: 4000}).then(() => true, () => false)) {
      onAgreement();
      await this.session?.show();
      await agree.waitFor({state: 'hidden', timeout: 10 * 60_000}).catch(() => { throw new NeedsUser('Flow is waiting for you to answer "Rights to use this image" in its window.'); });
    }
    const tile = page.locator('flow-grid-tile-container').filter({has: page.locator('img')});
    const end = Date.now() + 90_000;
    while (Date.now() < end) {
      const labels = await tile.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''));
      const at = labels.findIndex((l) => l === asset || l === `${asset}${ext}`);
      if (at >= 0) {
        if (labels[at] !== asset) { await tile.nth(at).locator('img').first().click(); await this.btn(page, 'Download media').waitFor(); await this.rename(page, asset); }
        return asset;
      }
      await page.waitForTimeout(1500);
      await this.guard(page);
    }
    await this.shot('upload-missing');
    throw new NeedsUser('The upload did not appear in the project. It may have been declined; see logs/upload-missing.png.');
  }

  // ---------------------------------------------------------------- voices and characters

  /** Open the voice panel on one base voice and fill in the line and the performance. */
  private async voicePanel(project: string, base: string, performance: string, line: string) {
    const page = await this.project(project);
    await this.directMode(page);
    await this.btn(page, 'Add ingredients to the prompt box').click();
    await page.getByRole('tab', {name: /Voices/}).click();
    await page.getByRole('textbox', {name: 'Search assets'}).fill(base);
    await this.exactOption(page, base);
    await page.waitForFunction(() => document.querySelectorAll('.cdk-overlay-container [role=option]').length === 1, null, {timeout: 5000})
      .catch(() => { throw new Error(`Searching for the voice "${base}" gave more than one result`); });
    // Clicking the option would add the plain voice, so only the side panel is used.
    const boxes = page.locator('.cdk-overlay-container textarea');
    await boxes.nth(0).fill(line);
    await boxes.nth(1).fill(performance);
    return page;
  }
  private async sample(page: Page, file: string) {
    const made = () => [...document.querySelectorAll('audio')].some((a) => a.src.startsWith('blob:') && a.duration > 0);
    for (let go = 1; ; go++) { // Flow sometimes drops the first request
      await this.btn(page, 'Play preview').last().click();
      if (await page.waitForFunction(made, null, {timeout: 40_000}).then(() => true, () => false)) break;
      await this.guard(page);
      await this.shot('voice-sample-missing');
      if (go === 2) throw new Error('Flow did not produce a voice sample. Try again in a minute, or with another voice.');
    }
    const data = await page.evaluate(async () => {
      const a = [...document.querySelectorAll('audio')].find((x) => x.src.startsWith('blob:'))!;
      const bytes = new Uint8Array(await (await fetch(a.src)).arrayBuffer());
      a.pause();
      let s = '';
      for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
      return btoa(s);
    });
    mkdirSync(dirname(file), {recursive: true});
    writeFileSync(file, Buffer.from(data, 'base64'));
    return file;
  }
  async audition(project: string, base: string, performance: string, line: string, file: string) {
    const page = await this.voicePanel(project, base, performance, line);
    return this.sample(page, file);
  }
  async saveVoice(project: string, v: {name: string; base: string; performance: string; line: string}, file: string) {
    const page = await this.voicePanel(project, v.base, v.performance, v.line);
    await page.locator('.cdk-overlay-container').getByPlaceholder('Enter voice name').fill(v.name);
    await this.sample(page, file);
    await page.getByRole('button', {name: /Save new voice/}).click();
    await page.getByRole('button', {name: /Save new voice/}).waitFor({state: 'hidden', timeout: 20_000});
    await page.waitForTimeout(2500); // the panel closes the form before Flow has stored the voice
    if (!(await this.hasVoice(project, v.name)) && !(await this.hasVoice(project, v.name))) throw new Error(`Flow has not listed the voice ${v.name} yet. Call again: it will be picked up if it was saved.`);
    return file;
  }
  async hasVoice(project: string, name: string) { return this.requireVoice(project, name, 3000).then(() => true, (e) => { if (e instanceof NeedsUser) throw e; return false; }); }
  private async requireVoice(project: string, name: string, wait?: number) {
    const page = await this.project(project);
    await this.directMode(page);
    await this.btn(page, 'Add ingredients to the prompt box').click();
    await page.getByRole('tab', {name: /Voices/}).click();
    await page.getByRole('textbox', {name: 'Search assets'}).fill(name);
    await this.exactOption(page, name, wait);
  }

  /** Make or finish a character. `onCreated` records its page at once, so an interrupted run continues there. */
  async character(project: string, m: {name: string; image: string; personality?: string; voice?: string; url?: string}, onCreated: (url: string) => void) {
    const page = await this.project(project);
    const nameBox = () => page.getByRole('textbox', {name: 'Character name'});
    if (m.url) await page.goto(m.url, {waitUntil: 'domcontentloaded'});
    else {
      const labels = await this.tiles(page).evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
      if (labels.includes(m.name)) throw new NeedsUser(`"${m.name}" already exists in this Flow project but was not made here. Rename or bin it first.`);
      await this.btn(page, 'Add media menu').click();
      await page.getByRole('menuitem', {name: /Create character/}).click();
      await page.getByRole('button', {name: /Add from project/}).click();
      await page.getByRole('textbox', {name: 'Search assets'}).fill(m.image);
      await (await this.exactOption(page, m.image)).click();
      await this.btn(page, 'Add media').click();
      await page.waitForURL(/\/character\/[\w-]{20,}/, {timeout: 60_000});
      onCreated(page.url().split('?')[0]);
    }
    const shown = page.locator('button', {hasText: 'voice_selection'});
    const listed = async () => (await shown.innerText()).split('\n').map((t) => t.trim());
    await nameBox().waitFor({timeout: 20_000});
    for (let go = 1; ; go++) {
      await page.waitForTimeout(2000);
      await this.rename(page, m.name, 'Character name');
      if (m.personality) {
        const info = page.getByRole('textbox', {name: 'Character personality'});
        await info.fill(m.personality);
        await info.blur();
        await page.waitForTimeout(1200);
      }
      if (m.voice && !(await listed()).includes(m.voice)) {
        if (await this.btn(page, 'Remove').isVisible()) { await this.btn(page, 'Remove').click(); await page.waitForTimeout(1000); }
        await page.getByRole('button', {name: /Select a voice/}).click();
        await page.getByRole('textbox', {name: 'Search assets'}).fill(m.voice);
        await (await this.exactOption(page, m.voice)).click();
        await page.waitForTimeout(2000);
      }
      // Trust only what Flow shows after a fresh load. A new character can lose its first name while it is still being stored.
      await page.reload({waitUntil: 'domcontentloaded'});
      await nameBox().waitFor({timeout: 20_000});
      await page.waitForTimeout(2000);
      const name = await nameBox().inputValue(), voice = await listed();
      if (name === m.name && (!m.voice || voice.includes(m.voice))) return page.url().split('?')[0];
      await this.shot('character-check');
      if (go === 3) throw new Error(`Flow kept name "${name}" and voice "${voice[1] ?? 'none'}" instead of "${m.name}" and "${m.voice ?? 'none'}". Call again to finish it.`);
    }
  }

  async balance(project?: string) {
    // The balance only shows inside a project. Always load it fresh, so no open picker is in the way.
    const name = project ?? Object.keys(await this.projects())[0]; // not the saved list, which may start with a project that is gone
    if (!name) throw new NeedsUser('Create a project in Flow first; the credit balance is only shown inside one.');
    const page = await this.project(name);
    await this.btn(page, 'Account details').click();
    const link = page.getByRole('link', {name: /^[\d,]+ Google Flow credits$/});
    await link.waitFor();
    const n = Number((await link.innerText()).replace(/\D/g, ''));
    await this.btn(page, 'Close account panel').click();
    return n;
  }
}

export const checkVideo = (s: VideoSpec) => {
  if (s.model === 'veo-lite' && (s.seconds !== 8 || s.resolution !== '720p')) return 'Veo 3.1 Lite in Flow is fixed at 8 seconds and 720p.';
  if (s.seconds < 3 || s.seconds > 15 || !Number.isInteger(s.seconds)) return 'Omni clips are 3 to 15 whole seconds.';
  if ((s.startImage || s.endImage) && s.seconds > 10) return 'Clips with start or end images are limited to 10 seconds.';
  if ((s.startImage || s.endImage) && s.references.length) return 'Flow uses either start/end images or references, not both.';
  if (s.endImage && !s.startImage) return 'An end image needs a start image.';
  return undefined;
};
