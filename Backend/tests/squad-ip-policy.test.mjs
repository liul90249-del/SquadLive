import test from 'node:test';
import assert from 'node:assert/strict';
import {createSquadLookup,localNetwork,cooldown,squadDue,retryLater} from '../squad-ip.mjs';

test('offline country and ASN for both families, unknowns never fabricated',async()=>{
  assert.match((await localNetwork('17.253.144.10')).organization,/apple/i);
  assert.equal((await localNetwork('2606:4700:4700::1111')).asn,'13335');
  assert.equal(await localNetwork('192.0.2.123'),null);
});

test('single flight, short spacing, one day cache and daily budget',async()=>{
  let t=1e9, calls=0;
  const store={};
  const resolver=createSquadLookup(async()=>{calls++;return {countryCode:'US'}},async()=>({asn:'1'}),()=>t);
  const run=ip=>resolver.lookup(store,ip);
  const first=run('1.1.1.1');
  assert.equal(first,run('1.1.1.1'));
  assert.match((await run('8.8.4.4')).source,/限速/);
  await first;
  t+=1000;
  assert.match((await run('8.8.8.8')).source,/限速/);
  t+=3000;
  await run('1.1.1.1');
  assert.equal(calls,1);
  store.squadIPBudget.calls=Array(500).fill(t-10000);
  assert.match((await run('9.9.9.9')).source,/限速/);
  t+=86400001;
  await run('1.1.1.1');
  assert.equal(calls,2);
});

test('429 cooldown survives restart and resumes, fallback on timeout or empty response',async()=>{
  let calls=0,t=1e9;
  const primary=async()=>{
    if(++calls===1) throw Object.assign(Error('HTTP 429'),{retryAfter:'123'});
    return {asn:'1'};
  };
  let store={};
  const run=ip=>createSquadLookup(primary,async()=>({asn:'2'}),()=>t).lookup(store,ip);
  assert.equal((await run('1.1.1.1')).asn,'2');
  store=JSON.parse(JSON.stringify(store));
  t+=122999;
  assert.match((await run('1.1.1.2')).source,/冷却/);
  assert.equal(calls,1);
  t++;
  assert.equal((await run('1.1.1.3')).asn,'1');
  assert.equal(cooldown(null,t),86400000);
  assert.equal(cooldown(new Date(t+90000).toUTCString(),t),90000);
  for(const fn of [async()=>{throw Error('timeout')},async()=>({})]){
    const r=createSquadLookup(fn,async()=>({asn:'3'}));
    assert.equal((await r.lookup({},'1.1.1.1')).asn,'3');
  }
});

test('both services fail, persisted exponential retry schedule caps at one day',async()=>{
  const resolver=createSquadLookup(async()=>{throw Error('timeout')},async()=>null);
  await assert.rejects(resolver.lookup({},'8.8.8.8'),/timeout/);
  assert.equal(resolver.pending.size,0);
  let user={lastIPAddress:'8.8.8.8',networkLookupStatus:'failed'};
  for(const minutes of [1,5,30,120,360,1440,1440]){
    retryLater(user,100000000);
    user=structuredClone(user);
    const deadline=100000000+minutes*60000;
    assert.equal(squadDue(user,deadline-1),false);
    assert.equal(squadDue(user,deadline),true);
  }
});
