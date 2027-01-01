import assert from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {ALLOWED, claudeArgs, guides, kept, lateBy, parseTime, plist, prompt, readResult, reasonToSkip, REFUSED, windowScript} from '../src/schedule.ts';
import {Store} from '../src/store.ts';

const at = {hour: 20, minute: 0}, on = (d: number, h: number, m: number) => new Date(2026, 11, d, h, m);

test('times: only real clock times are accepted', () => {
  assert.deepEqual(parseTime('20:00'), at); assert.deepEqual(parseTime('7:05'), {hour: 7, minute: 5});
  for (const bad of ['24:00', '20', '20:60', '8pm', '', 'off']) assert.equal(parseTime(bad), undefined);
});
test('a late wake-up starts the session only within two hours, also after midnight', () => {
  assert.equal(lateBy(on(27, 20, 0), at), 0); assert.equal(lateBy(on(28, 1, 30), at), 330);
  const skip = (now: Date, openSession = 0) => reasonToSkip({now, at, openSession});
  assert.equal(skip(on(27, 20, 0)), undefined); assert.equal(skip(on(27, 22, 0)), undefined);
  assert.match(skip(on(27, 22, 1))!, /asleep or off until 22:01/); assert.match(skip(on(28, 9, 0))!, /asleep/);
  assert.match(skip(on(27, 20, 0), 77)!, /already open/); assert.equal(reasonToSkip({now: on(28, 3, 0), openSession: 0}), undefined);
});
test('the session refuses whatever it was not given, and cannot reach the computer-only tools', () => {
  const a = claudeArgs('hello'), after = (f: string) => a[a.indexOf(f) + 1];
  assert.equal(after('--permission-mode'), 'dontAsk'); assert.ok(!a.some((x) => /dangerously|bypass/i.test(x))); assert.ok(!after('--tools').includes('Bash'));
  assert.equal(ALLOWED.filter((x) => REFUSED.includes(x)).length, 0);
  assert.ok(REFUSED.includes('mcp__flow-studio__upload_image')); // it can wait for a click in the browser
  // Every tool of the server is on exactly one of the two lists, so a new one is never left out by accident.
  const tools = [...readFileSync(new URL('../src/server.ts', import.meta.url), 'utf8').matchAll(/registerTool\('(\w+)'/g)].map((m) => `mcp__flow-studio__${m[1]}`);
  assert.deepEqual([...ALLOWED, ...REFUSED].filter((x) => x.startsWith('mcp__')).sort(), tools.sort());
  assert.deepEqual(guides('/u/.claude'), ['Read(//u/.claude/skills/video-pipeline/**)', 'Read(//u/.claude/skills/video-script/**)']);
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'home-'))); mkdirSync(join(home, 'skills')); mkdirSync(join(home, 'real')); symlinkSync(join(home, 'real'), join(home, 'skills', 'video-script'));
  assert.deepEqual(guides(home).slice(1), [`Read(/${home}/skills/video-script/**)`, `Read(/${home}/real/**)`]); assert.ok(guides().every((g) => a.includes(g)));
  const p = prompt(on(28, 0, 0), at); assert.match(p, /never past 00:00/); assert.match(p, /after 23:40/); assert.match(p, /next session at 20:00/);
});
test('in a window it is the same session with the same limits, open to the keyboard', () => {
  const a = claudeArgs('hello', true), b = claudeArgs('hello'); assert.equal(b[0], '-p'); assert.equal(a[0], 'hello'); assert.ok(!a.includes('-p') && !a.includes('--output-format'));
  assert.deepEqual(b.slice(1, 1 + a.length), a);
  const p = prompt(on(28, 0, 0), at, true); assert.match(p, /press Esc and type/); assert.match(p, /stays open for the user until 00:00/); assert.doesNotMatch(p, /Nobody is at the computer/); assert.match(p, /before they press Continue/);
  assert.match(prompt(on(28, 0, 0), at), /Nobody is at the computer/);
  if (process.platform === 'win32') return;
  const root = join(mkdtempSync(join(tmpdir(), 'win-')), "it's & here"); mkdirSync(join(root, 'src'), {recursive: true});
  writeFileSync(join(root, 'src', 'schedule.ts'), 'console.log(JSON.stringify([process.argv.slice(2), process.env.CLAUDE_CONFIG_DIR, process.env.DAILY_WINDOW ?? null]))');
  const file = join(root, 'a.command'); writeFileSync(file, windowScript('20:00', {PATH: process.env.PATH, CLAUDE_CONFIG_DIR: "/a b/it's", SECRET: 'x'}, root)); assert.ok(!readFileSync(file, 'utf8').includes('SECRET'));
  assert.deepEqual(JSON.parse(execFileSync('sh', [file], {env: {}}).toString()), [['run', '20:00', 'here'], "/a b/it's", null]);
});
test('the start file is valid, with awkward folder names, and holds no token', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'plist-')), 'a.plist'), text = plist(at, ['/a & b/node', '<x>.ts', 'run', '20:00'], {PATH: '/usr/bin'}, '/tmp/l');
  writeFileSync(file, text); assert.ok(!/token/i.test(text));
  if (process.platform !== 'darwin') return;
  const v = JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', file]).toString());
  assert.deepEqual(v.ProgramArguments, ['/a & b/node', '<x>.ts', 'run', '20:00']); assert.deepEqual(v.StartCalendarInterval, {Hour: 20, Minute: 0}); assert.deepEqual(kept(file), {PATH: '/usr/bin'}); assert.deepEqual(kept(`${file}.none`), {});
});
test('the outcome is read from the record, also when it was cut off', () => {
  const done = '{"type":"system","session_id":"s1"}\n{"type":"result","is_error":false,"result":"ok","session_id":"s1","permission_denials":[{"tool_name":"Bash"},{"tool_name":"Bash"}]}\n';
  assert.deepEqual(readResult(done), {ok: true, text: 'ok', refused: ['Bash'], session: 's1'});
  assert.deepEqual(readResult('{"type":"system","session_id":"s1"}\n{"type":"assis'), {ok: false, text: '', refused: [], session: 's1'});
});
test('an open session is noticed; a leftover number that belongs to another program is not one', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lock-')), store = new Store(dir); assert.equal(store.holder(), 0);
  const other = spawn('sleep', ['30']); writeFileSync(join(dir, 'server.pid'), String(other.pid)); assert.equal(store.holder(), process.platform === 'win32' ? other.pid : 0); other.kill();
  writeFileSync(join(dir, 'server.ts'), 'setTimeout(() => {}, 30000)'); const live = spawn(process.execPath, [join(dir, 'server.ts')]);
  await new Promise((r) => live.once('spawn', r)); writeFileSync(join(dir, 'server.pid'), String(live.pid)); assert.equal(store.holder(), live.pid); assert.equal(store.lock(), live.pid); live.kill();
});
