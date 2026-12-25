import test from 'node:test';
import assert from 'node:assert/strict';
import {selectedMemory,paidReplies} from '../live-continuity.mjs';
import {beginCalendarTurn} from '../live-calendar.mjs';

test('only curated enabled fields reach a direct reply, never the date of birth',()=>{
  const personalContext={address:' Jay ',interests:'Art',topic:'a'.repeat(360),birthday:'2000-01-01',transcript:'private'};
  const body={interactionType:'user',personalContext};
  assert.equal(selectedMemory(body),null);
  personalContext.enabled=true;
  assert.deepEqual(selectedMemory(body),{address:'Jay',interests:'Art',topic:'a'.repeat(240)});
  assert.equal(selectedMemory({...body,interactionType:'system_opening'}),null);
  const turn=beginCalendarTurn({networkLookupStatus:'complete',networkCountryCode:'US',networkTimezone:'America/New_York'},
    {text:'Hello'},[{role:'assistant',content:'Happy birthday, Jay!'}],new Date('2026-12-25T18:00Z'));
  assert.doesNotMatch(turn.prompt,/Christmas/);
});

test('recover past paid answers only within seven days, wallet bound and stable pagination',()=>{
  const now=Date.parse('2026-12-25T12:00Z');
  const rounds={},walletOperations={};
  const store={aiRoundAccounts:{a:{rounds}},walletOperations};
  for(let i=0;i<55;i++){
    const id='round-'+i;
    rounds[id]={result:{chargedCoins:10,answer:'Answer '+i},signature:'never export'};
    walletOperations['squadlive-ai:a:'+id]={userId:'a',type:'coin_spend',coins:-10,createdAt:new Date(now-i*1000).toISOString()};
  }
  rounds['round-51'].result.chargedCoins=0;
  walletOperations['squadlive-ai:a:round-52'].userId='b';
  walletOperations['squadlive-ai:a:round-53'].createdAt=new Date(now-7*86400000).toISOString();
  delete walletOperations['squadlive-ai:a:round-54'];
  const initial=structuredClone(store);
  const first=paidReplies(store,{id:'a'},null,now);
  assert.equal(first.items.length,50);
  assert.equal(first.items[0].speaker,'AI');
  assert.ok(!JSON.stringify(first).includes('never export'));
  assert.equal(first.next,'round-49');
  const last=paidReplies(store,{id:'a'},first.next,now);
  assert.deepEqual(last.items.map(r=>r.id),['round-50']);
  assert.equal(last.next,null);
  assert.equal(paidReplies(store,{id:'b'},null,now).items.length,0);
  assert.equal(paidReplies(store,{id:'a'},'other',now),null);
  assert.deepEqual(store,initial);
});
