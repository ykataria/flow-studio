import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {describe, test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {Store} from '../src/store.ts';
import {Studio} from '../src/studio.ts';
import {ME, telegram, TOKEN} from './telegram.ts';

// Only tools that never open the browser are called here, and the profile folder is an empty one.
const SERVER = fileURLToPath(new URL('../src/server.ts', import.meta.url));
const home = () => {
  const d = mkdtempSync(join(tmpdir(), 'server-')); mkdirSync(join(d, 'projects'));
  return {d, env: {...process.env, NODE_NO_WARNINGS: '1', STUDIO_DATA: join(d, 'data'), STUDIO_PROJECTS: join(d, 'projects'), STUDIO_PHONE: join(d, 'phone.json'), FLOW_PROFILE: join(d, 'profile')} as Record<string, string>};
};
const until = async (ok: () => boolean) => { for (const end = Date.now() + 10_000; !ok();) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 20)); } };

/** Telegram's stand-in, and start-up arguments after which the server's fetch can reach only that, never the real one. */
const chat = async (d: string) => {
  const web = await telegram(); writeFileSync(join(d, 'phone.json'), JSON.stringify({token: TOKEN, bot: 'b', chat: ME}));
  const local = `const real = fetch; globalThis.fetch = (u, o) => real(String(u).replace('https://api.telegram.org', '${web.base}'), o);`;
  return {...web, args: ['--import', `data:text/javascript,${encodeURIComponent(local)}`, SERVER]};
};

test('a server that started while another was closing takes over as soon as that one is gone, and parks its unfinished jobs', async () => {
  const {d, env} = home(), pid = join(d, 'data', 'server.pid'), old = spawn(process.execPath, [SERVER], {env, stdio: ['pipe', 'ignore', 'ignore']}), gone = new Promise((r) => old.once('exit', r));
  const c = new Client({name: 'test', version: '1'});
  try {
    await until(() => existsSync(pid) && readFileSync(pid, 'utf8') === String(old.pid));
    await c.connect(new StdioClientTransport({command: process.execPath, args: [SERVER], env}));
    const call = async (name: string, args = {}) => ((await c.callTool({name, arguments: args})) as {content: {text: string}[]}).content[0].text;
    assert.match(await call('project_status'), /Another flow-studio server/);
    writeFileSync(join(d, 'data', 'jobs', 'abc1.json'), JSON.stringify({id: 'abc1', asset: 'a', state: 'generating', submittedAt: new Date().toISOString(), createdAt: '1', updatedAt: '1', maxCredits: 0, history: [], spec: {kind: 'image'}}));
    old.stdin!.end(); await gone;
    assert.match(await call('project_status'), /credits_spent_today/); assert.match(await call('get_job', {id: 'abc1'}), /needs_user/);
  } finally { old.kill('SIGKILL'); await c.close(); }
});
const HALT = JSON.stringify({reason: 'test', at: '2026-01-01'}); // whatever goes wrong in a test, no browser can open
const session = async (d: string, env: Record<string, string>, args: string[]) => {
  const c = new Client({name: 'test', version: '1'}); await c.connect(new StdioClientTransport({command: process.execPath, args, env}));
  return {close: () => c.close(), call: async (name: string, a = {}) => JSON.parse(((await c.callTool({name, arguments: a})) as {content: {text: string}[]}).content[0].text)};
};
const kettle = (d: string, project: string) => writeFileSync(join(d, 'projects', project, 'cast.json'), JSON.stringify({cast: ['Kettle', 'Cup'].map((name) => ({name, kind: 'object', look: 'A small matte-white thing with a copper handle.'}))}));
const demo = {title: 'Demo', style: 'clean product photography', languages: ['en'], aspect: '9:16'};

test('closing the server ends questions of this session once, and leaves approvals open', async () => {
  const {d, env} = home(), web = await chat(d), s = spawn(process.execPath, web.args, {env, stdio: ['pipe', 'pipe', 'ignore']}), gone = new Promise((r) => s.once('exit', r)); mkdirSync(join(d, 'projects', 'demo')); writeFileSync(join(d, 'projects', 'demo', 'project.json'), JSON.stringify({...demo, flow_project: 'Demo', resolution: '720p', created: '2026-01-01'}));
  try {
    const say = (m: object) => s.stdin!.write(`${JSON.stringify({jsonrpc: '2.0', ...m})}\n`), ask = (id: number, a: object) => say({id, method: 'tools/call', params: {name: 'phone_ask', arguments: a}});
    say({id: 1, method: 'initialize', params: {protocolVersion: '2025-06-18', capabilities: {}, clientInfo: {name: 't', version: '1'}}}); say({method: 'notifications/initialized'});
    ask(2, {text: 'Continue?', buttons: ['Yes']}); await until(() => web.asked().length === 1); ask(3, {text: 'Kettle: 1 or 2?', buttons: ['1'], settles: {project: 'demo', targets: ['cast/Kettle/look']}}); await until(() => web.asked().length === 2);
    say({id: 4, method: 'tools/call', params: {name: 'phone_wait', arguments: {minutes: 5}}}); await until(() => web.of('getUpdates').some((c) => c.json.timeout > 0)); s.kill('SIGINT'); s.kill('SIGTERM'); s.stdin!.end(); await gone;
    assert.equal(web.edits().length, 1); assert.match(web.edits()[0].text, /^Continue\?\n\nThis session has ended/); assert.equal(existsSync(join(d, 'data', 'server.pid')), false);
  } finally { s.kill('SIGKILL'); web.close(); }
});
test('approvals do not hold up other work, and answers come along with any result', async () => {
  const {d, env} = home(), web = await chat(d); mkdirSync(join(d, 'data')); writeFileSync(join(d, 'data', 'halt.json'), HALT);
  let s = await session(d, env, web.args); try {
    const {project} = await s.call('start_project', demo); kettle(d, project); const ask = (n: string) => s.call('phone_ask', {text: `${n}, look: 1 or 2?`, buttons: ['1', '2'], recommended: '1', settles: {project, targets: [`cast/${n}/look`]}});
    const a = await ask('Kettle'); assert.match(a.goes_with_recommendation_at, /^\d\d:\d\d$/); assert.equal((await ask('Cup')).open_on_phone, 2);
    web.press(web.asked()[1][1].callback_data); const made = await s.call('make_images', {project, target: 'cast/Kettle/look'}); assert.match(made.error, /Paused since/); assert.deepEqual(made.from_phone.answers.map((x: any) => [x.settles[0], x.answer]), [['cast/Cup/look', '2']]);
    const st = await s.call('project_status', {project}); assert.deepEqual(st.open_on_phone.map((x: any) => x.settles[0]), ['cast/Kettle/look']); assert.deepEqual(st.answered_but_not_recorded.map((x: any) => x.answer), ['2']); assert.equal(st.auto_choose, 'on, after 30 minutes');
    assert.match((await s.call('decide', {project, target: 'cast/Cup/look', decision: 'approve', no_reply: true, asset: 'cup-1'})).not_yet, /only the user can decide/); assert.match((await s.call('decide', {project, target: 'cast/Cup/look', decision: 'approve', asset: 'cup-1'})).not_yet, /own words/);
    await s.call('decide', {project, target: 'cast/Cup/look', decision: 'approve', user_said: '2', asset: 'cup-2'}); assert.equal((await s.call('project_status', {project})).answered_but_not_recorded, undefined);
    await s.close(); web.press(web.asked()[0][0].callback_data); s = await session(d, env, web.args); assert.equal((await s.call('project_status', {project})).from_phone.answers[0].answer, '1');
  } finally { await s.close(); web.close(); }
});
test('a wrong tap: Undo reopens the choice before anything new is started, and going above the daily limit needs a yes', async () => {
  const {d, env} = home(), web = await chat(d), data = join(d, 'data'); mkdirSync(join(data, 'jobs'), {recursive: true}); writeFileSync(join(data, 'halt.json'), HALT);
  const {call, close} = await session(d, {...env, DAILY_CREDIT_LIMIT: '50'}, web.args); try {
    const {project} = await call('start_project', demo), target = 'cast/Kettle/look'; kettle(d, project);
    const ask = async () => { await call('phone_ask', {text: 'Kettle: 1 or 2?', buttons: ['1', '2'], settles: {project, targets: [target]}}); web.press(web.asked().at(-1)![0].callback_data); return call('phone_wait', {minutes: 1}); };
    assert.equal((await ask()).from_phone.answers[0].answer, '1'); const undo = web.edits().at(-1)!.buttons[0].callback_data; assert.match(undo, /^undo:/);
    await call('decide', {project, target, decision: 'approve', user_said: '1', asset: 'kettle-1'}); web.press(undo);
    const held = await call('make_images', {project, target}); assert.match(held.not_yet, /Nothing was started/); assert.deepEqual([held.from_phone.taken_back[0].undone[0].target, held.from_phone.taken_back[0].undone[0].was], [target, 'kettle-1']);
    const state = () => JSON.parse(readFileSync(join(d, 'projects', project, 'state.json'), 'utf8')); assert.deepEqual(state().approvals, {}); assert.match((await call('make_images', {project, target})).error, /Paused since/); assert.equal(readdirSync(join(data, 'jobs')).length, 0);
    // The answer was given again, so the first Undo button no longer means anything.
    await ask(); await call('decide', {project, target, decision: 'approve', user_said: '1', asset: 'kettle-2'}); web.press(undo); assert.deepEqual((await call('make_images', {project, target})).from_phone.taken_back[0].not_undone, [target]); assert.equal(state().approvals[target].asset, 'kettle-2');
    const clip = {project, name: 'x', prompt: 'steam rises', model: 'omni', seconds: 5, max_credits: 60, user_said: 'yes'};
    assert.match((await call('test_clip', clip)).not_yet, /60, above the daily limit of 50/); assert.match((await call('test_clip', {...clip, over_limit_ok: 'yes, go above'})).error, /Paused since/);
  } finally { await close(); web.close(); }
});
test('without an answer the recommendation is recorded as exactly that; clips are never chosen, and it can be switched off', async () => {
  const {d, env} = home(), web = await chat(d); mkdirSync(join(d, 'data')); writeFileSync(join(d, 'data', 'halt.json'), HALT); const {call, close} = await session(d, env, web.args);
  try {
    const {project} = await call('start_project', demo), target = 'cast/Kettle/look', settles = {project, targets: [target]}, store = new Store(join(d, 'data')); kettle(d, project);
    assert.match((await call('phone_ask', {text: 'Q', buttons: ['1'], recommended: '3', settles})).not_yet, /one of the buttons/); assert.equal((await call('phone_ask', {text: 'Clip?', buttons: ['Yes'], recommended: 'Yes', settles: {project, targets: ['v/part-01/s01/clip-en']}})).goes_with_recommendation_at, undefined);
    const {question} = await call('phone_ask', {text: 'Kettle: 1 or 2?', buttons: ['1', '2'], recommended: '2', settles}); store.changeQuestion(question, {choose_at: new Date().toISOString()});
    const look = () => call('make_images', {project, target}); // looks at the chat afresh, so a changed time counts at once
    const w = await look(); assert.deepEqual([w.from_phone.answers, w.from_phone.chosen_without_an_answer[0].answer], [undefined, '2']); assert.match((await call('decide', {project, target, decision: 'approve', no_reply: true, choice: '1', asset: 'k'})).not_yet, /told that 2/);
    await call('decide', {project, target, decision: 'approve', no_reply: true, asset: 'kettle-2'}); const a = () => JSON.parse(readFileSync(join(d, 'projects', project, 'state.json'), 'utf8')).approvals[target]; assert.deepEqual([a().auto, a().said], [true, '(no answer in time)']); assert.deepEqual((await call('project_status', {project})).chosen_without_an_answer, [target]);
    await call('decide', {project, target, decision: 'approve', user_said: 'keep it'}); assert.deepEqual([a().auto, a().said, a().asset], [undefined, 'keep it', 'kettle-2']);
    const pick = async () => { const {question: id} = await call('phone_ask', {text: 'Kettle again?', buttons: ['1', '2'], recommended: '2', settles}); store.changeQuestion(id, {choose_at: new Date().toISOString()}); await look(); return web.edits().at(-1)!.buttons[0].callback_data; };
    const record = () => call('decide', {project, target, decision: 'approve', no_reply: true, asset: 'kettle-2'}), refused = async () => assert.match((await record()).not_yet, /only the user can decide/);
    web.press(await pick()); assert.equal((await look()).from_phone.taken_back.length, 1); assert.equal((await call('project_status', {project})).answered_but_not_recorded, undefined); await refused();
    await pick(); await record(); assert.equal(a().auto, true); await call('decide', {project, target, decision: 'undo', user_said: 'not that one'}); await refused(); assert.equal(a(), undefined);
    await pick(); await record(); await call('decide', {project, target, decision: 'redo', user_said: 'make new ones'}); assert.equal(a(), undefined); await refused();
    assert.equal((await call('stop_auto_choose', {user_said: 'do not choose for me'})).auto_choose, 'off'); assert.equal((await call('phone_ask', {text: 'Q', buttons: ['1'], recommended: '1', settles})).goes_with_recommendation_at, undefined);
  } finally { await close(); web.close(); }
});
test('no credits and no character in Flow for something the user has not confirmed', async () => {
  const {d, env} = home(), data = join(d, 'data'), studio = new Studio(join(d, 'projects'), new Store(data)); writeFileSync(join(data, 'halt.json'), HALT);
  const p = studio.createProject({...demo, languages: ['en'], aspect: '9:16', resolution: '720p', flow_project: 'Demo'}), v = studio.addVideo(p, {title: 'V', seconds: 4, part_seconds: 60}).video, at = `${v}/part-01`, dir = studio.dir(p, 'videos', v, 'parts', 'part-01');
  writeFileSync(join(d, 'projects', p, 'cast.json'), JSON.stringify({cast: [{name: 'Rover', kind: 'character', look: 'A knee-high delivery robot with six wheels.'}, {name: 'Teller', kind: 'narrator', voice: {gender: 'any', traits: ['calm'], performance: 'calm and warm', line: 'Once there was a robot.'}}]})); writeFileSync(join(studio.dir(p, 'videos', v), 'outline.md'), 'A robot.'); writeFileSync(join(dir, 'script.md'), '| s01 | steam rises |');
  writeFileSync(join(dir, 'shots.json'), JSON.stringify({shots: [{id: 's01', kind: 'action', seconds: 4, action: 'Steam rises.', images: [{slot: 'start', prompt: 'A kettle.'}], video_prompt: 'Steam rises slowly.'}]}));
  studio.change(p, (s) => { s.flow_ready = true; }); for (const t of [`${v}/outline`, `${at}/script`, `${at}/shots`]) studio.decide(p, t, 'approve', 'yes'); studio.decide(p, `${at}/s01/start`, 'approve', '-', {asset: 'k', auto: true}); studio.decide(p, 'cast/Rover/look', 'approve', '-', {asset: 'r', auto: true});
  const {call, close} = await session(d, env, [SERVER]); try {
    const clip = () => call('make_clip', {project: p, target: `${at}/s01/clip-all`}), rover = () => call('create_character', {project: p, name: 'Rover'}); assert.match((await clip()).not_yet, /No credits yet.*s01\/start/); assert.match((await rover()).not_yet, /chosen without an answer/);
    const wav = studio.voiceSample(p, 'Teller', 'Kore'); mkdirSync(dirname(wav), {recursive: true}); writeFileSync(wav, 'x'); studio.decide(p, 'cast/Teller/voice', 'approve', '-', {choice: 'Kore', auto: true}); const teller = () => call('create_character', {project: p, name: 'Teller'}); assert.match((await teller()).not_yet, /voice of Teller was chosen without an answer/);
    await call('decide', {project: p, target: 'cast/Teller/voice', decision: 'approve', user_said: 'keep it'}); assert.match((await teller()).error, /Paused since/);
    for (const target of [`${at}/s01/start`, 'cast/Rover/look']) await call('decide', {project: p, target, decision: 'approve', user_said: 'keep them'}); assert.match((await clip()).error, /Paused since/); assert.match((await rover()).error, /Paused since/);
  } finally { await close(); }
});
test('a second session cannot read the chat or close the questions of the one that is working', async () => {
  const {d, env} = home(), web = await chat(d); mkdirSync(join(d, 'data')); writeFileSync(join(d, 'data', 'halt.json'), HALT); const one = await session(d, env, web.args), two = new Client({name: 'two', version: '1'});
  try {
    await one.call('start_project', demo); await one.call('phone_ask', {text: 'Continue?', buttons: ['Yes']}); await two.connect(new StdioClientTransport({command: process.execPath, args: web.args, env})); const reads = web.of('getUpdates').length;
    for (const [name, a] of [['project_status', {}], ['phone_wait', {minutes: 1}], ['phone_ask', {text: 'Q'}], ['stop_auto_choose', {user_said: 'x'}]] as const) assert.match(((await two.callTool({name, arguments: a})) as {content: {text: string}[]}).content[0].text, /Another flow-studio server/);
    await two.close(); await new Promise((r) => setTimeout(r, 300)); assert.equal(web.of('getUpdates').length, reads); assert.equal(web.edits().length, 0); web.press(web.asked()[0][0].callback_data); assert.equal((await one.call('phone_wait', {minutes: 1})).from_phone.answers[0].answer, 'Yes');
  } finally { await two.close(); await one.close(); web.close(); }
});
const gotIt = (web: {of: (m: string) => {body: string}[]}) => web.of('sendMessage').filter((c) => /in the middle of something/.test(c.body)).length;
describe('the phone is read all the time', {concurrency: true}, () => { // typed text takes 4 quiet seconds, a picture counts at once
test('while Claude is busy elsewhere, a tap gets its tick, typed text gets one reply, and Undo cancels what has not started', async () => {
  const {d, env} = home(), web = await chat(d), data = join(d, 'data'); mkdirSync(data); writeFileSync(join(data, 'halt.json'), HALT); const {call, close} = await session(d, env, web.args), store = new Store(data);
  try {
    const {project} = await call('start_project', demo), ask = (n: string) => call('phone_ask', {text: `${n}: 1 or 2?`, buttons: ['1', '2'], settles: {project, targets: [`cast/${n}/look`]}}); kettle(d, project);
    await ask('Kettle'); await ask('Cup'); await call('decide', {project, target: 'cast/Cup/look', decision: 'approve', user_said: '1', asset: 'cup-1'}); const undoCup = web.edits()[0].buttons[0].callback_data;
    const job = store.create({kind: 'image', project: 'Demo', prompt: 'x', aspect: '1:1', resolution: '1k', references: ['cup-1']}, 0, 'x', `${project}|v/part-01/s01/start|1`);
    // No tool is called from here on.
    web.press(web.asked()[0][1].callback_data); await until(() => web.edits().length === 2); assert.match(web.edits()[1].text, /✓ 2$/); assert.match(web.of('answerCallbackQuery')[0].body, /Got it: 2/); assert.equal(gotIt(web), 0);
    web.press(undoCup); await until(() => store.get(job.id).state === 'cancelled'); assert.equal(JSON.parse(readFileSync(join(d, 'projects', project, 'state.json'), 'utf8')).approvals['cast/Cup/look'], undefined);
    web.press(web.edits()[1].buttons[0].callback_data); await until(() => /Taken back/.test(web.edits().at(-1)!.text) && web.edits().length === 4);
    web.picture('logo.png', {caption: 'make the cup blue'}); await until(() => gotIt(web) === 1); web.text('and the kettle red'); await until(() => (store.mail.messages ?? []).length === 2); assert.equal(gotIt(web), 1);
    const got = (await call('list_jobs')).from_phone; assert.deepEqual(got.messages.map((m: any) => m.text), ['make the cup blue', 'and the kettle red']); assert.equal(got.taken_back.length, 2); assert.equal(got.answers, undefined, 'a choice that was taken back is not passed on');
    assert.deepEqual(store.mail, {}); assert.equal((await call('project_status')).from_phone, undefined);
    const wait = call('phone_wait', {minutes: 1}); await new Promise((r) => setTimeout(r, 300)); web.picture('logo.png', {caption: 'hello'}); assert.deepEqual((await wait).from_phone.messages.map((m: any) => m.text), ['hello']); assert.equal(gotIt(web), 1, 'somebody is listening, so no reply is needed');
  } finally { await close(); web.close(); }
});
test('what the last session was never told is passed to the next one and marked; a session that only stands by does not get it', async () => {
  const {d, env} = home(), web = await chat(d), store = new Store(join(d, 'data')); let s = await session(d, env, web.args), by: typeof s | undefined;
  try {
    await s.call('phone_ask', {text: 'Make the clip for 12 credits?', buttons: ['Make it']}); by = await session(d, env, web.args);
    web.press(web.asked()[0][0].callback_data); web.picture('logo.png', {caption: 'a bit brighter, please'}); await until(() => !!store.mail.answers && !!store.mail.messages);
    const standby = await by.call('project_status'); assert.match(standby.error, /Another flow-studio server/); assert.equal(standby.from_phone, undefined); await by.close(); await s.close(); assert.ok(store.mail.messages);
    s = await session(d, env, web.args); const {from_phone} = await s.call('project_status'); assert.deepEqual([from_phone.answers[0].answer, from_phone.answers[0].earlier_session, from_phone.messages[0].text, from_phone.messages[0].earlier_session], ['Make it', true, 'a bit brighter, please', true]);
    assert.deepEqual(store.mail, {}); web.picture('logo.png'); assert.equal((await s.call('phone_wait', {minutes: 1})).from_phone.messages[0].earlier_session, undefined);
  } finally { await by?.close(); await s.close(); web.close(); }
});
test('the reader gets over a lost connection, says when the bot key is refused, and takes a new key without a restart', async () => {
  const {d, env} = home(), web = await chat(d), {call, close} = await session(d, env, web.args), key = (token: string) => writeFileSync(join(d, 'phone.json'), JSON.stringify({token, bot: 'b', chat: ME}));
  try {
    await call('phone_ask', {text: 'Continue?', buttons: ['Yes']}); await until(() => web.of('getUpdates').some((c) => c.json.timeout > 0)); web.drop(2); web.server.closeAllConnections(); await until(() => web.of('getUpdates').length >= 5); await call('phone_ask', {text: 'And this?', buttons: ['Yes']}); web.press(web.asked()[1][0].callback_data); assert.equal((await call('phone_wait', {minutes: 1})).from_phone.answers[0].answer, 'Yes');
    key(`987654321:${'X'.repeat(35)}`); web.picture('logo.png'); await call('phone_wait', {minutes: 1}); assert.match((await call('phone_wait', {minutes: 1})).error, /does not accept the bot token/);
    key(TOKEN); web.picture('logo.png', {caption: 'back again'}); assert.ok((await call('phone_wait', {minutes: 1})).from_phone.messages.some((m: any) => m.text === 'back again'));
  } finally { await close(); web.close(); }
});
});
