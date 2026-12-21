import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {storyService} from '../storychat.mjs'
import {activityReport} from '../story-activity.mjs'
import {valueStats,viewingStats} from '../story-today.mjs'
import {addUsage,usageRows} from '../story-growth.mjs'
import {requestLiveCompletion} from '../live-ai-completion.mjs'
test('Install depth, consent identity, completion, purchase ordering and expiry',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'dv-growth-'))
 t.after(()=>rm(dir,{recursive:true,force:true}))
 let now=Date.UTC(2026,11,20)
 const service=storyService(dir,undefined,()=>new Date(now))
 const installation=randomUUID(),base={build:'89',installation,chapter:'1'}
 const send=async(name,detail,extra={})=>(await service.handle('events',{...base,name,detail,...extra},'local')).status
 const device={model:'iPhone12,1',region:'US',language:'en',os:'18.0.1'}
 assert.equal(await send('device',device,{installation:null}),400)
 assert.equal(await send('device',{...device,text:'redacted'}),400)
 assert.equal(await send('device',device),200)
 const row={clip:'1',ms:15000,reason:'tick',position:15}
 assert.equal(await send('depth',{...row,ms:18000}),400)
 assert.equal(await send('depth',{...row,clip:'2'}),400)
 assert.equal(await send('depth',row),200)
 await send('depth',{...row,reason:'skip',ms:5000})
 now+=1000
 await send('funnel','reward')
 now+=59000
 await send('funnel','pass')
 await send('funnel','item')
 await send('depth',{...row,clip:'1-end',reason:'finish',ms:10000},{installation:randomUUID()})
 const users=await activityReport(dir,now)
 assert.equal(users.find(u=>u.device).stop.reason,'skip')
 assert.deepEqual(viewingStats(users),{summary:[2,'0.50',1,'1.00',1,1,'100.0%'],chapters:[['1',2,'0.50',1,'50.0%',1]]})
 assert.equal(viewingStats([{pass:1,ad:2}]).summary[6],'—')
 assert.equal((await activityReport(dir,now+90*86400000)).length,0)
})
test('Historical wallet LTV excludes sandbox, unknown and revocations',()=>{
 const order={product:'pass_monthly',start:1}
 const p={env:'Production',orders:[order,{...order,state:'已撤销'}]}
 assert.deepEqual(valueStats([p,{...p,orders:[]},{...p,env:'Sandbox'},{...p,env:'Unknown'}],10),[2,1,'$33.99','$17.00','$33.99'])
})
test('AI fallback accounts both responses without content, unpriced models stay unknown',async()=>{
 const day={}
 let index=0
 await requestLiveCompletion({messages:[],env:{OPENAI_API_KEY:'mock',DEEPSEEK_API_KEY:'mock'},
 fetchImpl:async()=>({ok:true,status:200,json:async()=>({usage:{prompt_tokens:1100,prompt_tokens_details:{cached_tokens:100},completion_tokens:100},choices:[{message:{content:index++?'test':' '}}]})}),
 onUsage:(...args)=>addUsage(day,...args)})
 addUsage(day,'other','private',null)
 assert.deepEqual(usageRows({day},['day']).map(r=>r.at(-1)),['$0.001208','$0.000210 – $0.000421','—'])
 assert.doesNotMatch(JSON.stringify(day),/mock|test|private/)
})
