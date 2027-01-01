import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {storyService} from '../storychat.mjs';
test('isolated metrics, role and route memory, quota survives restart',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'dv-metrics-'));
 let day=1;
 const service=()=>storyService(dir,async({payload})=>{
   assert.match(payload.messages[0].content,/Dante.*Godmother.*secretly recorded/);
   return {content:'hello'};
 },()=>new Date(Date.UTC(2026,0,day)));
 const api=service();
 const body={chapter:'6B',character:'dante',tags:['1-C','5-B'],history:[],text:'private message'};
 assert.equal((await api.handle('chat',{...body,tags:['5-A']},'ip')).status,400);
 assert.equal((await api.handle('events',{chapter:'1',detail:'A',name:'choice_select'})).status,200);
 assert.equal((await api.handle('events',{chapter:'1',detail:body.text,name:'choice_select'})).status,400);
 const replies=await Promise.all(Array.from({length:13},()=>api.handle('chat',body,'ip')));
 assert.equal(replies.filter(r=>r.status===200).length,12);
 assert.equal((await service().handle('chat',body,'ip')).status,429);
 for(let i=0;i<48;i++)assert.equal((await api.handle('chat',body,'ip'+i)).status,200);
 assert.equal((await api.handle('chat',body,'new')).status,429);
 day++;
 assert.equal((await api.handle('chat',body,'ip')).status,200);
 assert.equal((await api.report())['2026-01-01'].events['choice_select/1/A'],1);
 assert.doesNotMatch(await readFile(join(dir,'storychat','metrics.json'),'utf8'),/private message|Dante|hello/);
});
test('OpenAI-first turns keep past and present separate and validate speakers before spending',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'dv-cast-'));
 const body={chapter:'6B',character:'ensemble',scene:'past',target:'vivian',text:'Who sent the letter?',tags:[],history:['但Who was there?']};
 let calls=0;
 const api=storyService(dir,undefined,undefined,async ({messages})=>{
  calls++;
  if(calls===1){
   assert.match(messages[0].content,/vivian, lucas, dante/);
   assert.doesNotMatch(messages[0].content,/Godmother|exiled/);
   return {content:'["It was the driver.","Which driver?","Call the one outside."]',source:'openai'};
  }
  if(calls===2)return {content:'["only one"]',source:'openai'};
  return {content:'A reply',source:'deepseek'};
 });
 for(const bad of [{scene:'6A'},{scene:'6B'},{tags:['1-A']},{history:['Xunknown']},{target:'eve'}])
 assert.equal((await api.handle('turn',{...body,...bad},'x')).status,400);
 assert.equal(calls,0);
 const response=await api.handle('turn',body,'x');
 assert.deepEqual(response.body.lines.map(l=>l.speaker),['vivian','lucas','dante']);
 assert.equal(response.body.source,'openai');
 assert.equal((await api.handle('turn',body,'x')).status,502);
 const dm=await api.handle('turn',{chapter:'6B',text:'Hello',tags:[],character:'lucas',history:[]},'x');
 assert.equal(dm.body.source,'deepseek');
 assert.equal(dm.body.answer,'A reply');
});
test('banquet private conversations isolate characters and reject ending data before metering',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'dv-banquet-'));
 const requests=[];
 const api=storyService(dir,undefined,undefined,async ({messages})=>{
   requests.push(messages);
   return {content:'Only the driver knows.',source:'openai'};
 });
 const body={chapter:'1',scene:'past',character:'vivian',tags:[],history:['question','answer'],text:'Who delivered it?'};
 for(const bad of [{chapter:'6B'},{chapter:'6C',character:'lucas'},{tags:['1-A']},{target:'all'},{scene:'6A'},{character:'eve'},{history:['odd']},{history:Array(8).fill('no')}]){
   assert.equal((await api.handle('turn',{...body,...bad},'x')).status,400);
 }
 assert.equal((await api.handle('chat',body,'x')).status,400);
 assert.equal(requests.length,0);
 for(const character of ['vivian','lucas','dante']){
   const response=await api.handle('turn',{...body,character},'x');
   assert.equal(response.body.source,'openai');
   const messages=requests.at(-1);
   assert.match(messages[0].content,new RegExp('^You play '+character+',','i'));
   assert.doesNotMatch(messages[0].content,/Godmother|exile|Ending:|Earlier choices|reconciled/i);
   assert.deepEqual(messages.slice(1).map(x=>x.content),[...body.history,body.text]);
 }
 assert.equal(Object.values(await api.report())[0].attempts,3);
});

test('named dialogue follows knowledge, allows silence and preserves the existing legacy response contract',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'dv-named-'));
 const calls=[];
 let output;
 const api=storyService(dir,undefined,undefined,async({messages})=>{
   calls.push(messages);
   return {source:'openai',content:JSON.stringify(output)};
 });
 const b={chapter:'6B',scene:'past',character:'ensemble',text:'Who actually delivered that letter?',target:'all',tags:[],history:['旁Vivian brought a letter.'],dialogueVersion:2};
 const turn=(extra={})=>api.handle('turn',{...b,...extra},'test-ip');
 assert.equal((await turn({dialogueVersion:3})).status,400);
 assert.equal(calls.length,0);
 const v={speaker:'vivian',text:'I brought it to the table.'};
 const l={speaker:'lucas',text:'Who handed it to you?'};
 const d={speaker:'dante',text:'Did the courier sign anything?'};
 output=[v,d];
 const ok=await turn();
 assert.deepEqual(ok.body,{source:'openai',dialogueVersion:2,lines:[v,d]});
 assert.match(calls[0][0].content,/Vivian brought the sealed envelope/);
 assert.doesNotMatch(calls[0][0].content,/Godmother|exiled/);
 output=[l,v,d];
 assert.equal((await turn({target:'dante'})).status,502);
 assert.match(calls.at(-1)[0].content,/MUST be dante/);
 output=[l,d,{speaker:'lucas',text:'I never saw the receipt.'}];
 assert.equal((await turn({target:'lucas'})).status,200);
 for(const bad of [[v,d],[l,l],[{...l,text:'This is for Lucas alone.'},d],[l,{...d,text:'Evelyn: yes'}],[l,{...d,text:l.text}],[d,{speaker:'evelyn',text:'yes'}],[l]]){
   output=bad;
   assert.equal((await turn({scene:'6B'})).status,502);
 }
 output=['first','second','third'];
 assert.deepEqual((await turn({dialogueVersion:undefined})).body.lines.map(line=>line.speaker),['lucas','dante','vivian']);
 assert.equal(calls.length,11);
 assert.equal(Object.values(await api.report())[0].attempts,11);
});

test('paused viewing opens only the alternate banquet without a fabricated ending',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'dv-pause-'));
 const calls=[];
 const lines=[{speaker:'vivian',text:'I brought it.'},{speaker:'lucas',text:'Who gave it to you?'}];
 const api=storyService(dir,undefined,undefined,async({messages})=>{
   calls.push(messages);
   return {source:'openai',content:JSON.stringify(lines)};
 });
 const b={chapter:'1',scene:'past',character:'ensemble',text:'Who brought this?',target:'vivian',tags:[],history:['旁An envelope arrives.'],dialogueVersion:2};
 const turn=delta=>api.handle('turn',{...b,...delta},'preview');
 for(const bad of [{scene:'6A'},{scene:'1'},{tags:['1-A']},{chapter:'2'},{dialogueVersion:undefined},{history:['private text']}]){
   assert.equal((await turn(bad)).status,400);
 }
 assert.equal(calls.length,0);
 for(let i=0;i<12;i++)assert.deepEqual((await turn({})).body.lines,lines);
 assert.equal((await turn({})).status,429);
 assert.equal(calls.length,12);
 assert.doesNotMatch(calls[0][0].content,/undefined|exile|Godmother|reconciled|Earlier choices|Ending:/i);
 assert.match(calls[0][0].content,/Alternate anniversary banquet/);
 assert.equal(Object.values(await api.report())[0].attempts,12);
});
test('film turns enforce cue, thread shape, cast order and shared budget',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'dv-film-'));
 let messages, lines=[{speaker:'lucas',text:'I hesitated.'}];
 const api=storyService(dir,undefined,undefined,async input=>{
  messages=input.messages;
  return {source:'openai',content:JSON.stringify(lines)};
 });
 const base={scene:'film',chapter:'2',cue:'L140.4',character:'lucas',dialogueVersion:2,quote:'Sign it.',text:'Why?',tags:[],history:[['When?','Private answer']]};
 const run=(args={})=>api.handle('turn',{...base,...args},'ip');
 for(const args of [{cue:'__proto__'},{chapter:'6A'},{character:'dante'},{tags:['1-A']},{target:'all'},{character:'ensemble'},{history:[['x']]},{history:Array(4).fill(base.history[0])},{text:''},{quote:null}])
  assert.equal((await run(args)).status,400);
 assert.equal(messages,undefined);
 assert.equal((await run()).status,200);
 assert.equal(JSON.parse(messages[1].content).history[0].lucas,'Private answer');
 assert.match(messages[0].content,/English only/);
 assert.equal(messages.at(-1).content,'Why?');
 const group={character:'ensemble',history:[],text:'为什么？'};
 assert.equal((await run(group)).status,502);
 lines.push({speaker:'dante',text:'You pushed her.'});
 assert.equal((await run(group)).status,200);
 assert.doesNotMatch(JSON.stringify(messages),/Private answer/);
 assert.match(messages[0].content,/Chinese only/);
 assert.equal((await run()).status,502);
 lines.reverse();
 assert.equal((await run(group)).status,502);
 lines.pop();
 for(let i=5;i<12;i++)assert.equal((await run({chapter:'6C',cue:'L559.73',character:'dante',history:[]})).status,200);
 assert.equal((await run()).status,429);
 assert.doesNotMatch(await readFile(join(dir,'storychat','metrics.json'),'utf8'),/Private answer|Sign it/);
});
test('watch milestones and cue follow-ups accept only anonymous, typed counters',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'dv-watch-'));
 const api=storyService(dir,undefined,()=>new Date('2026-12-16T09:00:00Z'));
 const send=(name,detail,extra={})=>api.handle('events',{chapter:'6B',name,detail,...extra});
 for(const mark of ['s10','s30','s60'])assert.equal((await send('chapter_watch',mark)).status,200);
 for(const name of ['film_send','film_result','film_fail'])for(const scope of ['private','duo'])
   assert.equal((await send(name,scope)).status,200);
 for(const args of [['chapter_watch','s20'],['chapter_watch','private'],['film_result','lucas'],
   ['film_send','duo',{text:'secret'}],['film_result','duo',{cue:'L123'}],['__proto__','none'],
   ['choice_select','duo'],[['film_fail'],'private']])assert.equal((await send(...args)).status,400);
 const day=(await api.report())['2026-12-16'];
 assert.equal(day.attempts,0);
 assert.equal(Object.keys(day.events).length,9);
 assert.equal(day.events['film_send/6B/duo'],1);
 assert.doesNotMatch(await readFile(join(dir,'storychat','metrics.json'),'utf8'),/secret|L123/);
});
test('paused episode chat keeps the selected cast, current captions and round history separate',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'dv-now-'));
 let seen=[], speakers=['vivian'];
 const live=async({messages})=>{
  seen.push(messages);
  return {source:'openai',content:JSON.stringify(speakers.map((speaker,i)=>({speaker,text:'Reply '+i})))};
 };
 const api=storyService(dir,undefined,undefined,live);
 const base={chapter:'2',scene:'now',cue:'2-B#14',quote:'A knock at the door.',character:'vivian',
  history:[['Who?','Private answer']],tags:[],text:'Was it you?',dialogueVersion:2};
 const turn=patch=>api.handle('turn',{...base,...patch},'ip');
 for(const args of [{cue:'2-B#15'},{cue:'2-B#-1'},{cue:'2-B#0#'},{cue:'2-B#'},{cue:'__proto__#1'},
  {cue:'3-C#1'},{cue:'5-end#0',chapter:'5'},{cue:'6C#0',chapter:'6C'},{character:'ensemble'},
  {tags:['1-A']},{target:'lucas'},{choice:'A'},{history:[['x','a','b']]},{character:'evelyn'}])
  assert.equal((await turn(args)).status,400,JSON.stringify(args));
 assert.equal(seen.length,0);
 assert.equal((await turn({})).status,200);
 assert.deepEqual(JSON.parse(seen[0][1].content),{quote:base.quote,history:[{Evelyn:'Who?',vivian:'Private answer'}]});
 const group={character:'ensemble',history:[]};
 assert.equal((await turn(group)).status,502);
 speakers=['lucas','dante','vivian'];
 assert.equal((await turn(group)).status,200);
 assert.doesNotMatch(JSON.stringify(seen[2]),/Private answer/);
 assert.equal((await turn({...group,chapter:'6A',cue:'6A-end#29'})).status,502);
 speakers.pop();
 assert.equal((await turn({...group,chapter:'6A',cue:'6A-end#29'})).status,200);
 for(let i=5;i<12;i++)assert.equal((await turn({...group,chapter:'6B',cue:'6B#0'})).status,200);
 assert.equal((await turn(group)).status,429);
 assert.doesNotMatch(await readFile(join(dir,'storychat','metrics.json'),'utf8'),/Private answer|knock|Was it you/);
});
test('naming a speaker changes this group turn only and preserves attribution',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'dv-lead-'));
 const seen=[];
 let order=['vivian','lucas','dante'];
 const api=storyService(dir,undefined,undefined,async({messages})=>{
  seen.push(messages);
  return {source:'openai',content:JSON.stringify(order.map(speaker=>({speaker,text:'Reply from '+speaker})))};
 });
 const b={chapter:'1',scene:'now',cue:'1#0',quote:'The mirror',character:'ensemble',
  history:[['First?','L','D','V']],tags:[],text:'Did you notice?',dialogueVersion:2};
 const turn=patch=>api.handle('turn',{...b,...patch},'ip');
 for(const patch of [{target:'all'},{target:'x'},{target:null},{target:['dante']},
  {target:'vivian',chapter:'6B',cue:'6B#0',history:[]},
  {target:'dante',character:'dante',history:[]},
  {target:'dante',scene:'film',chapter:'2',cue:'L140.4',history:[]}])
   assert.equal((await turn(patch)).status,400);
 assert.equal(seen.length,0);
 assert.deepEqual((await turn({target:'vivian'})).body.lines.map(x=>x.speaker),order);
 assert.match(seen[0][0].content,/addressed vivian/);
 assert.equal((await turn({target:'dante'})).status,502);
 order=['dante','lucas','vivian'];
 assert.equal((await turn({target:'dante'})).status,200);
 order=['lucas','dante','vivian'];
 assert.equal((await turn({})).status,200);
 for(const m of seen)assert.deepEqual(JSON.parse(m[1].content).history,[{Evelyn:'First?',lucas:'L',dante:'D',vivian:'V'}]);
 order=['dante','lucas'];
 assert.equal((await turn({chapter:'6B',cue:'6B#0',target:'dante',history:[['Next?','L','D']]})).status,200);
 assert.equal(Object.values(await api.report())[0].attempts,5);
});
test('paused replies use the current caption, respect incomplete narration and separate private quotations',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'dv-ground-'));
 const prompts=[];
 const api=storyService(dir,undefined,undefined,async({messages})=>{
  prompts.push(messages);
  const group=prompts.length===1;
  return {source:'openai',content:JSON.stringify((group?['vivian','lucas','dante']:['vivian']).map(speaker=>({speaker,text:'Mirror '+speaker})))};
 });
 const b={chapter:'1',scene:'now',cue:'1#0',quote:'A pale face in the mirror,',character:'ensemble',
  history:[],tags:[],text:'镜子里最显眼的是什么？',dialogueVersion:2};
 assert.equal((await api.handle('turn',{...b,target:'vivian'},'ip')).status,200);
 const quoted=b.quote+'\nEarlier in the group, vivian said: “Mirror vivian”';
 assert.equal((await api.handle('turn',{...b,character:'vivian',quote:quoted,text:'What did you mean?'},'ip')).status,200);
 assert.match(prompts[0][0].content,/one concrete detail/);
 assert.match(prompts[0][0].content,/incomplete/);
 assert.match(prompts[0][0].content,/previous speaker actually said/);
 assert.match(prompts[0][0].content,/Chinese only/);
 assert.match(prompts[1][0].content,/first person/);
 assert.match(prompts[1][0].content,/English only/);
 assert.equal(JSON.parse(prompts[1][1].content).quote,quoted);
 assert.equal(prompts[1][2].content,'What did you mean?');
 assert.equal(Object.values(await api.report())[0].attempts,2);
});

test('public solo reply is opt-in, addressed, and isolated from ensemble and paused formats',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'dv-addressed-'));
 const calls=[];
 let response;
 const api=storyService(dir,undefined,undefined,async({messages})=>{
   calls.push(messages);
   return {content:JSON.stringify(response),source:'openai'};
 });
 const request={chapter:'1',scene:'past',character:'ensemble',target:'lucas',dialogueVersion:2,
   text:'Just the flower name?',tags:[],history:['我Remember the blue flower.','卢I remember.'],replyMode:'solo'};
 const turn=patch=>api.handle('turn',{...request,...patch},'ip');
 for(const patch of [{target:'all'},{target:'nobody'},{replyMode:'unsafe'},{replyMode:true},
  {dialogueVersion:undefined},{chapter:'6B',scene:'6B',target:'vivian'},{chapter:'2',scene:'now',cue:'L140.4'}])
  assert.equal((await turn(patch)).status,400);
 assert.equal(calls.length,0);
 for(const scene of ['past','6A','6B','6C']){
  const target=scene==='past'?'vivian':scene==='6B'?'dante':'lucas';
  response=[{speaker:target,text:'Blue flower.'}];
  const result=await turn({target,scene,chapter:scene==='past'?'1':scene});
  assert.equal(result.status,200);
  assert.deepEqual(result.body,{source:'openai',dialogueVersion:2,replyMode:'solo',lines:response});
  assert.match(calls.at(-1)[0].content,new RegExp('Only '+target+' may reply'));
  assert.doesNotMatch(calls.at(-1)[0].content,/two distinct|new clue or disagreement/);
  assert.equal(JSON.parse(calls.at(-1)[1].content).publicDialogue.length,2);
 }
 const l={speaker:'lucas',text:'Blue flower.'},d={speaker:'dante',text:'I saw it too.'};
 for(response of [[],[d],[l,d],[l,l],[{...l,text:'Lucas: answer'}]])assert.equal((await turn({})).status,502);
 const {replyMode,...normal}=request;
 response=[l];
 assert.equal((await api.handle('turn',normal,'ip')).status,502);
 response=[l,d];
 assert.equal((await api.handle('turn',normal,'ip')).status,200);
 assert.match(calls.at(-1)[0].content,/Keep every reply on the current topic/);
});

test('current questions are distinct from historical dialogue and two addressed speakers can finish the turn',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'dv-questions-'));
 const text='薇薇安，你亲眼看见医生贴邮票了吗？但丁也请说说，邮戳让你怀疑什么？';
 const history=['我信是谁送到桌上的？','薇我送来的。','但邮戳只盖到邮票上。'];
 const lines=[{speaker:'vivian',text:'我没有亲眼看到。'},{speaker:'dante',text:'我怀疑有人换过邮票。'}];
 const api=storyService(dir,undefined,undefined,async({messages})=>{
  assert.deepEqual(messages.map(x=>x.role),['system','user','user']);
  assert.match(messages[0].content,/exactly those two speakers/);
  assert.equal(messages[0].content.includes(text),false);
  assert.deepEqual(JSON.parse(messages[1].content).publicDialogue.map(x=>x[1]),history.map(x=>x.slice(1)));
  assert.equal(messages[2].content,text);
  return {source:'openai',content:JSON.stringify(lines)};
 });
 const result=await api.handle('turn',{chapter:'1',scene:'past',character:'ensemble',dialogueVersion:2,target:'vivian',text,history,tags:[]},'ip');
 assert.deepEqual(result.body.lines,lines);
});

import {filmContext as pausedContext} from '../story-ensemble.mjs'
test('chapter one group at the choice knows the stakes but no future or private facts',()=>{
 const b={scene:'now',chapter:'1',cue:'1#47',character:'ensemble',dialogueVersion:2,quote:'面对酒杯和针管',text:'如果我向教父求助呢？',tags:[],history:[]}
 const context=pausedContext({...b,target:'dante'})
 assert.deepEqual(context.order,['dante','lucas','vivian'])
 const prompt=context.messages[0].content
 for(const fact of ['third anniversary','adoptive father','vial of gland blood','No decision has been made','outwardly conciliatory'])assert.ok(prompt.includes(fact))
 assert.doesNotMatch(prompt,/cedar|recording|shielding|Do not claim to have been physically present/)
 for(const patch of [{cue:'1#0'},{cue:'1#46'},{character:'lucas'},{chapter:'2',cue:'2#47'}]){
  assert.doesNotMatch(pausedContext({...b,...patch}).messages[0].content,/third anniversary/)
 }
 for(const cue of ['1-A#0','1-B#2','1-C#3']){
  const scene=pausedContext({...b,cue}).messages[0].content
  assert.match(scene,/third anniversary/)
  assert.doesNotMatch(scene,/throwing wine|No decision has been made/)
 }
})
