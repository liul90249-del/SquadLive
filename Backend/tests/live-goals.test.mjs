import test from 'node:test';
import assert from 'node:assert/strict';
import { liveInteractionReport, interactionEvent } from '../live-interaction-report.mjs';
import { sessionMetadata,goalGuidance } from '../live-goals.mjs';

test('only goal enums and validated build metadata survive',()=>{
  const s={};
  sessionMetadata(s,{goal:'listen',type:'live_started',environment:'bad',appVersion:'1.10',build:'<x>',text:'secret'});
  assert.deepEqual(s,{goal:'listen',environment:'unknown',appVersion:'1.10'});
  assert.equal(interactionEvent('interaction_goal',{goal:'listen',reason:'x'}),null);
  assert.deepEqual(interactionEvent('interaction_goal',{goal:'host',reason:'menu',text:'secret'}),{goal:'host',reason:'menu'});
  assert.match(goalGuidance('listen'),/No coaching/);
  assert.equal(goalGuidance('unknown'),'');
});
test('strict feedback, recovery, shortcuts, missing receipts, environment, D1/D7 and wallet join',()=>{
 const date=n=>new Date(Date.parse('2026-12-01T02:00:00Z')+n*1000).toISOString();
 const liveSessions={},liveEvents={};
 function session(id,user,goal,n,count,environment='store'){
   liveSessions[id]={id,userId:user,goal,finalGoal:goal,environment,build:'42',interactionVersion:1,startedAt:date(n),endedAt:date(n+100),inputCount:count};
 }
 let seq=0;
 function event(sessionId,type,n,turnId,reason,goal='listen'){
   liveEvents[++seq]={sessionId,type:'interaction_'+type,createdAt:date(n),turnId,reason,sequence:seq,channel:'voice',intent:'conversation',goal};
 }
 session('a','u','listen',0,2);
 event('a','input',3,'x');event('a','outcome',4,'x','fallback');
 event('a','input',7,'y');event('a','outcome',8,'y','reply');
 session('b','u','listen',86400,2);
 event('b','input',86401,'z');event('b','outcome',86403,'z','reply');
 event('b','input',86406,'q');event('b','outcome',86410,'q','reply');
 session('c','v','host',86400,0);
 event('c','goal',86402,null,'audience_cue','host');
 session('d','w','listen',0,1);
 session('test','qa','practice',0,0,'sandbox');
 const store={liveSessions,liveEvents,coinTransactions:{first:{userId:'u',createdAt:date(86402),type:'coin_spend',coins:-10,note:'AI reply unlock',platformTransactionId:'squadlive-ai:u:z'}}};
 const report=n=>liveInteractionReport(store,{days:30,now:new Date(date(86400*n)),environment:'store',build:'42'});
 const r=report(3);
 assert.equal(r.sessionsTotal,4);
 const [l,p,h]=r.purposes.groups;
 assert.equal(l.complete,2);assert.equal(l.firstOK,1);assert.equal(l.recovered,1);assert.equal(l.continued,1);
 assert.equal(l.aiCoins,10);assert.equal(l.delivered,1);assert.equal(l.continuedAfterSpend,1);
 assert.equal(h.inputs,0);assert.equal(h.cues,1);assert.equal(p.sessions,0);
 assert.deepEqual(l.d1,[1,1]);assert.deepEqual(l.d7,[0,0]);
 assert.deepEqual(report(9).purposes.groups[0].d7,[0,1]);
});

test("review metrics pair evaluations with requests, ignoring retries and unmeasured sessions",()=>{
  assert.equal(interactionEvent("interaction_review",{goal:"host",reason:"gave_5_stars"}),null);
  const liveEvents={}, liveSessions={};
  let k=0;
  const add=(userId,id,...reasons)=>{
    const stamp="2026-12-12T00:00:00Z";
    liveSessions[id]={id,userId,startedAt:stamp,endedAt:stamp,interactionVersion:1,environment:"debug",build:"123"};
    for(const reason of reasons) liveEvents[++k]={type:"interaction_review",sessionId:id,createdAt:stamp,
      ...interactionEvent("interaction_review",{goal:"listen",reason})};
  };
  add("a","1","sessions","earlier_candidate");
  add("a","2","eligible","requested","requested");
  add("a","3","eligible","left");
  add("b","4","no_recording","earlier_candidate");
  add("c","5","eligible","busy");
  add("d","6","eligible","inactive");
  add("e","7","eligible");
  add("f","8");
  const report=environment=>liveInteractionReport({liveEvents,liveSessions},{environment,now:new Date("2026-12-13T00:00:00Z")}).reviews;
  const r=report("debug");
  assert.deepEqual([r.ended,r.checks,r.users,r.eligible,r.eligibleUsers,r.requested,r.requestedUsers],[8,7,5,5,4,1,1]);
  assert.deepEqual([r.earlier,r.additionalUsers,r.pending,r.busy,r.left,r.inactive],[2,1,1,1,1,1]);
  assert.equal(report("store").checks,0);
});

test("post-save rating requests count once and retain the original recap breakdown",()=>{
  const time="2026-12-13T01:00:00Z", liveEvents={},liveSessions={};
  for(const [id,reasons] of Object.entries({a:["eligible","requested_save","requested_save"],b:["one_reply"],c:["eligible","requested"]})){
    liveSessions[id]={id,userId:id,startedAt:time,endedAt:time,interactionVersion:1};
    for (const [i,reason] of reasons.entries()){
      const event=interactionEvent("interaction_review",{goal:"host",reason});
      assert.ok(event);
      liveEvents[id+i]={type:"interaction_review",sessionId:id,createdAt:time,...event};
    }
  }
  const r=liveInteractionReport({liveSessions,liveEvents},{now:new Date("2026-12-13T04:00:00Z")}).reviews;
  assert.deepEqual([r.checks,r.one_reply,r.eligible,r.requested,r.requestedUsers,r.recapRequests,r.requested_save],[3,1,2,2,2,1,1]);
});
