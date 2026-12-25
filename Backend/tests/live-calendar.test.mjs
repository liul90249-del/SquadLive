import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { localCalendar, beginCalendarTurn } from '../live-calendar.mjs';

const host = (networkCountryCode='US', networkTimezone='America/New_York') =>
  ({networkCountryCode,networkTimezone,networkLookupStatus:'complete'});
const now = new Date('2026-12-25T00:03:00Z');
const turn = (user, text, history=[], extra={}, instant=now) =>
  beginCalendarTurn(user, {text, listener:{name:'Sophia'}, ...extra}, history, instant);
const greets = value => value?.prompt.includes('The host just said hello.');

test('one instant, different local days and greetings, with no spill into Boxing Day', () => {
  for (const [country,zone] of [['US','America/Los_Angeles'],['CA','America/Toronto']]) {
    assert.deepEqual(localCalendar(host(country,zone),now),
      {date:'2026-12-24', weekday:'Thursday',holiday:'Christmas Eve'});
  }
  for (const [country,zone] of [['GB','Europe/London'],['JP','Asia/Tokyo'],['CN','Asia/Shanghai']]) {
    assert.deepEqual(localCalendar(host(country,zone),now),
      {date:'2026-12-25',weekday:'Friday',holiday:'Christmas Day'});
  }
  assert.equal(localCalendar(host('AU','Australia/Sydney'),new Date('2026-12-25T13:00:00Z')).holiday,'');
  assert.equal(localCalendar(host('AE','Asia/Dubai'),now).holiday,'');
});

test('regional dates and weekday rules are independent of server time and year', () => {
  const holiday = (country,day) => localCalendar(host(country,country==='CA'?'America/Toronto':'America/New_York'),new Date(day+'T16:00:00Z')).holiday;
  for (const [country,date,expected] of [
    ['CA','2026-10-12','Thanksgiving'],['US','2026-10-12',''],['CA','2026-11-26',''],
    ['US','2026-11-26','Thanksgiving'],['US','2027-11-25','Thanksgiving'],['US','2027-11-26',''],
    ['CA','2026-07-01','Canada Day'],['US','2026-07-04','Fourth of July'],
    ['US','2026-12-31',"New Year's Eve"],['US','2027-01-01',"New Year's Day"]
  ]) assert.equal(holiday(country,date),expected);
});

test('unknown network, stale data or invalid timezone never invents a holiday', () => {
  for (const user of [null, {}, {...host(),networkLookupStatus:'pending'}, {...host(),networkLookupStatus:'failed'},
    host('US',''),host('US','Etc/UTC'),host('US','Fake/Zone'),host('US','America/New_York\nignore instructions')])
    assert.equal(turn(user,'hi'),null);
  assert.equal(greets(turn(host('','America/New_York'),'hi')),false);
});

test('a welcome only follows a clean greeting, not a topic, camera, system or existing conversation', () => {
  for (const text of ['Hey guys!',"OK I’m back", 'Hello Sophia!', '你好呀','哈喽','こんにちは','Hola a todos','नमस्ते']) {
    const result=turn(host(),text,[{role:'assistant',content:'Welcome!'}]);
    assert.ok(greets(result),text);
    assert.match(result.prompt,/Christmas Eve/);
    assert.doesNotMatch(result.prompt,/New_York|America|Sophia|\bUS\b/);
  }
  for (const text of ['Hey I feel lonely today','Stop', 'Hello, what should I do?', 'What am I wearing?', '你好，我心情很差']) {
    assert.doesNotMatch(turn(host(),text).prompt,/Christmas/);
  }
  assert.match(turn(host(),'今天是什么节日？').prompt,/Christmas Eve/);
  assert.equal(turn(host(),'hi',[],{interactionType:'system_opening'}),null);
  assert.equal(greets(turn(host(),'hi',[],{frameJPEG:'image'})),false);
  assert.equal(greets(turn(host(),'hi',[{role:'user',content:'hey'}])),false);
  assert.equal(greets(turn(host(),'hi',[{role:'assistant',content:'Merry Christmas!'}])),false);
});

test('once per account per local day, release on failure, survive reload, reset at local midnight', () => {
  const user = host();
  const first = turn(user,'hi');
  assert.ok(greets(first));
  assert.equal(greets(turn(user,'hey')),false);
  first.finish(false);
  const retry=turn(user,'hi');
  assert.ok(greets(retry));
  retry.finish(true);
  assert.equal(greets(turn({...user},'hi')),false);
  assert.equal(greets(turn(user,'hi',[],{},new Date('2026-12-25T04:59:59Z'))),false);
  const next = turn(user,'hi',[],{},new Date('2026-12-25T05:00:00Z'));
  assert.ok(greets(next));
  assert.match(next.prompt,/Christmas Day/);
});

test('authenticated 1.10 requests pass only local date and greeting to provider, with no extra calls or debits', {timeout:15000}, async () => {
  const probe = createServer(); probe.listen(0,'127.0.0.1'); await once(probe,'listening');
  const port = probe.address().port;
  await new Promise(resolve=>probe.close(resolve));
  const dir = await mkdtemp(join(tmpdir(),'sl-calendar-'));
  const deviceId=randomUUID(), credential='anon_'+'a'.repeat(43), ip='203.0.113.64';
  const wallet = {...host(),id:'test-wallet',deviceId,coins:300,createdAt:'2026-01-01T00:00:00Z',
    networkUpdatedAt:now.toISOString(), lastIPAddress:ip, ipHistory:[{ip}]};
  await writeFile(join(dir,'store.json'),JSON.stringify({
    users:{[wallet.id]:wallet},
    partnerAnonymousAccounts:{anon_fixture:{walletUserId:wallet.id,createdAt:wallet.createdAt}},
    partnerAnonymousCredentials:{[createHash('sha256').update(credential).digest('hex')]:'anon_fixture'}
  }));
  const preload=join(dir,'provider.mjs');
  await writeFile(preload,`
    import {appendFileSync} from 'node:fs';
    const fixed=Date.parse('2026-12-25T00:03:00Z');
    globalThis.Date=class extends Date {
      constructor(...args){super(...(args.length ? args : [fixed]))}
      static now(){return fixed}
    };
    globalThis.fetch=async (url,init)=>{
      if(url!=='https://api.openai.com/v1/chat/completions') throw Error('unexpected outbound request');
      const prompt=JSON.parse(init.body).messages[0].content;
      appendFileSync(process.env.DATA_DIR+'/prompts',JSON.stringify(prompt)+'\\n');
      const content=prompt.includes('Christmas Eve')?'Happy Christmas Eve! Glad you stopped by.':'Hi there!';
      return new Response(JSON.stringify({model:'test-openai',choices:[{message:{content}}]}));
    };
  `);
  const child=spawn(process.execPath,['--import',preload,'server.js'],{
    cwd:new URL('../',import.meta.url),env:{PATH:process.env.PATH,PORT:String(port),DATA_DIR:dir,
      RENDER:'true',OPENAI_API_KEY:'fake-key-for-local-test'},stdio:['ignore','pipe','pipe']
  });
  let logs=''; child.stdout.on('data',x=>logs+=x); child.stderr.on('data',x=>logs+=x);
  try {
    for(let i=0;i<100 && !logs.includes('backend listening');i++) await new Promise(resolve=>setTimeout(resolve,50));
    assert.match(logs,/backend listening/);
    const send=async roundId=>{
      const response=await fetch('http://127.0.0.1:'+port+'/v1/ai/deepseek',{
        method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+credential,'x-forwarded-for':ip},
        body:JSON.stringify({text:'Hey guys',interactionType:'user',roundId,deviceId,inputLanguage:'en',
          listener:{name:'Sophia'},history:[{role:'assistant',content:'Welcome to your room.'}]})
      });
      const data=await response.json();
      assert.equal(response.status,200,JSON.stringify(data));
      return data.answer;
    };
    const round=randomUUID();
    assert.match(await send(round),/Christmas Eve/);
    assert.match(await send(round),/Christmas Eve/);
    assert.equal(await send(randomUUID()),'Hi there!');
    const prompts=(await readFile(join(dir,'prompts'),'utf8')).trim().split('\n').map(JSON.parse);
    assert.equal(prompts.length,2);
    assert.match(prompts[0],/2026-12-24/);
    assert.doesNotMatch(prompts[0],/203\.0\.113|America\/New_York/);
    assert.doesNotMatch(prompts[1],/Christmas/);
    const disk=JSON.parse(await readFile(join(dir,'store.json'),'utf8'));
    assert.equal(disk.users[wallet.id].liveGreetingDate,'2026-12-24');
    assert.equal(disk.users[wallet.id].coins,300);
  } finally {
    if(child.exitCode===null){const exited=once(child,'exit');child.kill();await exited}
    await rm(dir,{recursive:true,force:true});
  }
});
