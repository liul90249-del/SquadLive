import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,writeFile,mkdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {summarize,wallets} from '../story-operations.mjs'
import {storyWallet} from '../story-wallet.mjs'
test('anonymous UTC counts exclude old days and network identifiers',()=>{
 const r=summarize({'2026-12-20':{events:{'choice_select/1/A':7}},'2026-12-21':{events:{'choice_select/1/A':3,'chapter_watch/1/s60':1},attempts:2,limits:{sensitive:1}}},1,Date.UTC(2026,11,21))
 assert.equal(r.chapters[0].A,3);assert.equal(r.daily[0].s60,1);assert.equal(r.daily[0].attempts,2)
 assert(!JSON.stringify(r).includes('sensitive'))
})
test('wallet details use verified environments only and mask all raw IDs',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'story-admin-'))
 const now=Date.now(),owner='b'.repeat(64)
 const handle=storyWallet(dir,async()=>({owner,environment:'Sandbox',tx:{transactionId:'123456789012345',productId:'pass_monthly',purchaseDate:now-1,expiresDate:now+100}}),()=>now)
 const input={environment:'Sandbox',proof:'x.y.z',receipt:'a.b.c'}
 assert.equal((await handle(input)).status,200)
 await handle(input)
 const root=join(dir,'darkvow-wallet-v1')
 await writeFile(join(root,'a'.repeat(64)+'.json'),JSON.stringify({orders:{legacy:{product:'unlock_endings',revoked:true}},spent:{private:now},rewards:{},balance:3}))
 const result=await wallets(dir,now)
 const p=result.people.find(x=>x.env==='Sandbox')
 assert.equal(p.plan,'pass_monthly');assert.equal(p.balance,2403);assert.equal(p.orders.length,1)
 assert.equal(result.people.find(x=>x.env==='Unknown').permanent,false)
 assert.equal((await wallets(dir,now+200)).people.find(x=>x.env==='Sandbox').plan,undefined)
 for(const k of [owner,'123456789012345','legacy','private'])assert(!JSON.stringify(result).includes(k))
})

import {activityReport,expireInstalls} from '../story-activity.mjs'
import {storyService} from '../storychat.mjs'
import {todayStats} from '../story-today.mjs'
import {readFile,readdir} from 'node:fs/promises'
test('88 aggregate remains anonymous, 89 explicit installation deduplicates and expires at 90 UTC days',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'story-stats-'))
 let t=Date.UTC(2026,9,1,23,59)
 const api=storyService(dir,undefined,()=>new Date(t))
 const base={name:'story_start',chapter:'1',detail:'none'}
 const id='177580cb-1996-4a0c-a500-60977cc80335'
 const next={...base,installation:id,build:'89'}
 const send=async b=>(await api.handle('events',b)).status
 assert.equal(await send(base),200)
 assert.equal((await activityReport(dir,t)).length,0)
 for(const invalid of [{...next,build:'88'},{...next,text:'x'},{...next,installation:'x'},{...base,build:'89'}])assert.equal(await send(invalid),400)
 assert.equal(await send(next),200)
 t+=120000
 assert.equal(await send(next),200)
 assert.equal(await send({...next,name:'choice_select',detail:'B'}),200)
 assert.equal(await send({...next,name:'chapter_watch',detail:'s30'}),200)
 assert.equal(await send({...next,name:'film_send',detail:'now_group'}),200)
 const users=await activityReport(dir,t)
 assert.equal(users.length,1)
 assert.equal(users[0].week,2)
 assert.equal(users[0].days['2026-10-02'].watch,30)
 assert.deepEqual(users[0].days['2026-10-02'].picks,['1-B'])
 const path=join(dir,'storychat','install-activity')
 assert(!(await readFile(join(path,'2026-10-02.ndjson'),'utf8')).includes(id))
 assert(!JSON.stringify(await api.report()).includes(id))
 const counts=todayStats({generatedAt:t,daily:[],people:[],installs:users})
 assert.deepEqual(counts.readers.map(x=>x[1]),[0,1,1,1,1,0])
 t+=89*86400000
 await expireInstalls(dir,t)
 assert.deepEqual(await readdir(path),['2026-10-02.ndjson'])
 t+=86400000
 await expireInstalls(dir,t)
 assert.deepEqual(await activityReport(dir,t),[])
})
test('today excludes test, unknown and revoked sales and deduplicates pass payers',()=>{
 const t=Date.UTC(2026,11,21)
 const pass={product:'pass_weekly',start:t,points:800}
 const wallet={id:'a',env:'Production',plan:'pass_weekly',spentDaily:{},rewards:[],orders:[pass,pass,{...pass,state:'已撤销',revokedAt:t},{start:t,product:'points_200',points:400}]}
 const stats=todayStats({daily:[],generatedAt:t,installs:[],people:[wallet,{...wallet,env:'Sandbox'},{...wallet,env:'Unknown'}]})
 assert.deepEqual(stats.business.map(x=>x[1]),[1,1,2,1,'$11.98',0,'$41.96',1,0,0])
 assert.equal(stats.readers[0][1],'—')
})

import {walletHistory,visitState,retention} from '../story-today.mjs'
test('wallet profile reconciles refunds, rewards and spending; non-production never priced',()=>{
 const t=Date.UTC(2026,11,21)
 const wallet={env:'Production',balance:202,spent:1,lastSpend:t,spentDaily:{'2026-12-21':1},orders:[
  {id:'1',start:t-1000,product:'pass_monthly',points:2400,state:'已撤销',revokedAt:t},
  {id:'2',start:t,product:'points_200',points:200,state:'有效'}
 ],rewards:[{day:t,order:'1',points:40}]}
 const a=walletHistory(wallet,t)
 assert.equal(a.matches,true)
 assert.equal(a.reversed,2440)
 assert.equal(a.reward,0)
 assert.equal(a.valid,1)
 assert.equal(a.lifetime,'$5.99')
 assert.equal(a.first,t-1000)
 for(const env of ['Sandbox','Unknown'])assert.equal(walletHistory({...wallet,env},t).lifetime,'—')
 assert.equal(walletHistory({...wallet,balance:10},t).matches,false)
})
test('retention excludes partial UTC observation days and distinguishes not due from not returned',()=>{
 const t=Date.UTC(2026,11,21,10),day=86400000
 const u={first:t-7*day,last:t-6*day,days:{'2026-12-14':{},'2026-12-15':{}}}
 const fresh={first:t,last:t,days:{'2026-12-21':{}}}
 assert.deepEqual(visitState(u,t).returns,['已回访','未回访','观察中','未到期'])
 assert.equal(visitState(u,t).weekDays,1)
 const r=retention([u,fresh],t)
 assert.deepEqual(r[0],['第 1 天',1,1,'100.0%'])
 assert.deepEqual(r[2],['第 7 天',0,0,'—'])
})
test('one film question and its two response signals count one send and one answer',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'story-profile-'))
 const t=Date.now(),service=storyService(dir,undefined,()=>new Date(t))
 const send=async(name,detail)=>assert.equal((await service.handle('events',{installation:'177580cb-1996-4a0c-a500-60977cc80335',build:'89',name,chapter:'2',detail})).status,200)
 for(let i=0;i<31;i++)await send('chapter_watch','s10')
 await send('film_send','now_group')
 await send('turn_complete','cloud')
 await send('film_result','now_group')
 await send('subtitle_change','ja')
 await send('paywall_view','coins')
 const [u]=await activityReport(dir,t)
 assert.equal(u.recent.length,30)
 assert.equal(u.counts.groupAsks,1)
 assert.equal(u.interactions,1)
 assert.equal(u.counts.replies,1)
 assert.equal(u.languages.ja,1)
 assert.equal(u.chapters['2'].watch,10)
 assert.equal(u.counts.coinOffer,1)
})
