// Manual client: node test/call.ts '[["flow_status",{}],["create_image",{...}],["wait"]]'
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
const c = new Client({name: 'manual', version: '1'});
await c.connect(new StdioClientTransport({command: 'node', args: ['src/server.ts'], env: {...process.env, NODE_NO_WARNINGS: '1'} as Record<string, string>}));
let last = '';
for (const [name, args] of JSON.parse(process.argv[2]) as [string, Record<string, unknown>][]) {
  const t = Date.now();
  if (name === 'tools') { console.log((await c.listTools()).tools.map((x) => x.name).join(', ')); continue; }
  const r = (await c.callTool(name === 'wait' ? {name: 'get_job', arguments: {id: last, wait_seconds: 50}} : {name, arguments: args ?? {}}, undefined, {timeout: 700_000})) as {content: {text: string}[]};
  const text = r.content[0].text;
  try { last = JSON.parse(text).id ?? last; } catch { /* not a job */ }
  console.log(`== ${name} ${((Date.now() - t) / 1000).toFixed(1)}s\n${text}`);
}
await c.close();
