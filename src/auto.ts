// Whether Claude may go on with its own recommendation when nobody answers on the phone.
//   npm run auto-choose            show the setting
//   npm run auto-choose -- on      also: off, or a number of minutes such as 45
import {DATA} from './config.ts';
import {Store} from './store.ts';

const store = new Store(DATA), what = (process.argv[2] ?? '').toLowerCase(), minutes = /^\d+$/.test(what) ? Number(what) : undefined;
if (what && !['on', 'off'].includes(what) && (minutes === undefined || minutes < 5 || minutes > 1440)) { console.error('Use "on", "off", or a number of minutes from 5 to 1440.'); process.exit(1); }
if (what) store.autoChoose = {on: what !== 'off', minutes: minutes ?? store.autoChoose.minutes};
const now = store.autoChoose;
console.log(now.on ? `On: after ${now.minutes} minutes without an answer on the phone, Claude goes on with its recommendation. You can undo it, and nothing built on it uses credits before you confirm it.` : 'Off: Claude waits for your answer.');
