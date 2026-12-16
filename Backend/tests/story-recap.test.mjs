import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {storyService} from '../storychat.mjs';
import {recapContext,recapReply} from '../story-recap.mjs';
const b={chapter:'1',scene:'past',character:'recap',language:'zh-Hans',history:['我Question','卢Reply','我Again','薇Unverified']};
const good={points:[{line:4,note:'A claim'},{line:2,note:'A reply'}],question:'Who can verify it?'};
test('recap validates channel before accounting and shares daily turn quota',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'dv-recap-'));
 let calls=0;
 const api=storyService(dir,undefined,undefined,async({messages})=>{
   calls++;
   assert.match(messages[0].content,/Simplified Chinese/);
   assert.equal(JSON.parse(messages[1].content)[3].speaker,'Vivian');
   return {source:'openai',content:JSON.stringify(good)};
 });
 for(const patch of [{chapter:'6A'},{scene:'6B',chapter:'6B'},{tags:[]},{target:'lucas'},{language:'xx'},
  {history:['卢R','我Q']},{history:['我Q','我Q','但R']},{history:['我Q','旁R']},{history:['我Q','卢']},
  {history:['我Q','但R','我Q']},{history:['我Q','卢'+'a'.repeat(1200)]},{history:Array(7).fill(['我Q','卢A']).flat()}])
  assert.equal((await api.handle('turn',{...b,...patch},'ip')).status,400);
 assert.equal((await api.handle('chat',b,'ip')).status,400);
 assert.equal(calls,0);
 for(let i=0;i<12;i++){
   const result=await api.handle('turn',b,'ip');
   assert.deepEqual(result.body,{...good,points:[...good.points].reverse(),source:'openai'});
 }
 assert.equal((await api.handle('turn',{chapter:'1',character:'lucas',scene:'past',history:[],tags:[],text:'hi'},'ip')).status,429);
 assert.equal(calls,12);
 assert.doesNotMatch(await readFile(join(dir,'storychat','metrics.json'),'utf8'),/Question|Unverified|verify/);
});
test('recap covers all scenes and languages, rejects fabricated line references',async()=>{
 for(const scene of ['past','6A','6B','6C']) for(const language of ['zh-Hans','zh-Hant','en','es','ja','ko']){
   const c=recapContext({...b,scene,language,chapter:scene==='past'?'1':scene,history:['我Q','卢A','我Q2','但B']});
   assert.ok(c);
   assert.equal((await recapReply(c,async()=>({source:'deepseek',content:JSON.stringify(good)}))).body.source,'deepseek');
 }
 for(const points of [[],null,[{line:1,note:'x'}],[{line:5,note:'x'}],[{line:2,note:''}],[good.points[0],good.points[0]]]){
   const r=await recapReply(recapContext(b),async()=>({source:'openai',content:JSON.stringify({...good,points})}));
   assert.equal(r.status,503);
 }
});
