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
