import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';

test('Story operations require admin and serve submitted events', async () => {
 const socket = createServer();
 socket.listen(0, '127.0.0.1'); await once(socket, 'listening');
 const port = socket.address().port; socket.close(); await once(socket, 'close');
 const directory = await mkdtemp(join(tmpdir(), 'storyops-http-'));
 const server = spawn(process.execPath, ['server.js'], {
  cwd: new URL('..', import.meta.url),
  env: { ...process.env, PORT: String(port), DATA_DIR: directory, ADMIN_TOKEN: 'storyops-local-test',
   RENDER: 'false', PARTNER_EVENT_KEYS: '{}', IP_GEOLOCATION_ENABLED: 'false', NODE_ENV: 'test' },
  stdio: ['ignore', 'pipe', 'pipe'],
 });
 let logs = ''; server.stdout.on('data', chunk => logs += chunk); server.stderr.on('data', chunk => logs += chunk);
 const request = (path, body, token) => fetch(`http://127.0.0.1:${port}${path}`, {
  method: body ? 'POST' : 'GET', headers: {
   'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}),
  }, ...(body ? { body: JSON.stringify(body) } : {}),
 });
 try {
  for (let i = 0; i < 100 && !logs.includes('backend listening'); i++) await new Promise(resolve => setTimeout(resolve, 50));
  assert.match(logs, /backend listening/);
  const root='/v1/admin/products/storychat/', token='storyops-local-test'
  for(const k of ['operations','analytics','metrics'])assert.equal((await request(root+k)).status,401)
  assert.equal((await request(root+'operations?days=5',null,token)).status,400)
  assert.equal((await request('/v1/storychat/events',{name:'choice_select',chapter:'1',detail:'A'})).status,200)
  assert.equal((await request('/v1/storychat/events-qa',{name:'choice_select',chapter:'1',detail:'B',build:'89',installation:'12345678-1234-4111-8111-123456789012'})).status,200)
  const resp=await request(root+'operations?days=7',null,token)
  assert.equal(resp.status,200)
  assert.equal(resp.headers.get('cache-control'),'no-store')
  const r=await resp.json()
  assert.equal(r.chapters[0].A,1)
  assert.equal(r.deviceChecks[0].choices,1)
  assert.equal(r.installs.length,0)
  assert.equal(r.chapters[0].B,undefined)
  assert.deepEqual(r.people,[])
  const brief=await (await request(root+'operations?days=1&summary=today',null,token)).json()
  assert.deepEqual(Object.keys(brief).sort(),['alerts','generatedAt','stats'])
  assert.deepEqual(brief.alerts,[])
  assert.equal(Object.fromEntries(brief.stats.events)['确认选择'],1)
  assert.equal((await request('/story-admin.mjs')).status,200)
  assert.equal((await request('/assets/products/storychat.png')).status,200)
  const html=await (await request('/admin')).text()
  assert.match(html,/section-storychat/)
  for(const script of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new Function(script[1])
 } finally {
  server.kill('SIGTERM'); await once(server, 'exit'); await rm(directory, { recursive: true, force: true });
 }
});
