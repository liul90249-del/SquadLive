import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {createHash,randomBytes,randomUUID} from 'node:crypto'
import {mkdtemp,rm,readFile,readdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createRunicRoute} from '../runic-story.mjs'
const example='他敲了两下。\n问修钟人\n查看表盘\n推开侧门'
const valid=()=>({id:randomUUID(),scene:'storyTalk',hero:'苏暮',language:'zh-Hans',action:'我跟他对暗号',setting:'失踪的师父',memory:['钟表匠'],history:['我去了镇上']})
const ok=text=>({ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:text}}],usage:{total_tokens:125}})})
async function setup(t,transport=async()=>ok(example)){
 const directory=await mkdtemp(join(tmpdir(),'runic-isolated-'))
 const token=randomBytes(32).toString('base64url')
 const verifier=createHash('sha256').update(token).digest('hex')
 let busy=false
 const make=()=>createRunicRoute({directory,transport,verifier,model:'test',busy:()=>busy,env:{DEEPSEEK_API_KEY:'fixture'}})
 let route=make()
 const server=createServer((req,res)=>route(req,res))
 server.listen(0,'127.0.0.1');await once(server,'listening')
 t.after(async()=>{server.close();await once(server,'close');await rm(directory,{recursive:true,force:true})})
 const post=(body,auth=token)=>fetch('http://127.0.0.1:'+server.address().port+'/v1/runic/turn',{method:'POST',
  headers:{authorization:'Bearer '+auth,'content-type':'application/json'},body:JSON.stringify(body)})
 return {directory,post,restart:()=>{route=make()},busy:()=>{busy=true}}
}
test('Runic rejects invalid authentication, actions and busy traffic before storage',async t=>{
 const h=await setup(t)
 assert.equal((await h.post(valid(),'invalid')).status,401)
 assert.equal((await h.post({...valid(),scene:'ferry'})).status,400)
 assert.equal((await h.post({...valid(),die:20})).status,400)
 h.busy()
 assert.equal((await h.post(valid())).status,429)
 assert.deepEqual(await readdir(h.directory),[])
})
test('Runic delivery preserves history, job and dice, replay has no side effects',async t=>{
 let calls=0
 const h=await setup(t,async(url,options)=>{
  const job=JSON.parse(JSON.parse(options.body).messages[1].content)
  assert.equal(job.verdict,'Setback')
  assert.deepEqual(job.memory,['钟表匠'])
  assert.deepEqual(job.history,['我去了镇上'])
  calls++
  return ok(example)
 })
 const input={...valid(),scene:'storyCheck',die:3,dc:13,bonus:1}
 const first=await h.post(input)
 assert.equal(first.status,200)
 const result=await first.json()
 assert.equal(result.text,example)
 h.restart()
 assert.deepEqual(await (await h.post(input)).json(),result)
 assert.equal((await h.post({...input,action:'又一次'})).status,409)
 assert.equal(calls,1)
 assert.deepEqual(await readdir(h.directory),['runic-trial'])
 const journal=JSON.parse(await readFile(join(h.directory,'runic-trial','journal.json'),'utf8'))
 assert.deepEqual(Object.values(journal.usage)[0],{requests:1,completed:1,tokens:125})
 assert.ok(!JSON.stringify(journal).includes(input.setting))
})
test('No repeated charge after timeout, empty text or echoed response',async t=>{
 for(const mode of ['timeout','empty','echo']){
  let calls=0
  const h=await setup(t,async()=>{
   calls++
   if(mode==='timeout')throw new DOMException('timeout','TimeoutError')
   return ok(mode==='echo'?example:'')
  })
  const body={...valid(),history:['问他 → 他敲了两下。']}
  assert.equal((await h.post(body)).status,mode==='timeout'?504:502)
  h.restart()
  assert.equal((await h.post(body)).status,424)
  assert.equal(calls,1)
 }
})
test('Structured responses keep private leads separate and answer directly',async t=>{
 const data={narrative:'他答道：“昨天六点。”',actions:['听门外的脚步','查看怀表','检查门锁'],evidence:'表壳内有一张车票。'}
 const h=await setup(t,async(_,o)=>{
  assert.equal(JSON.parse(o.body).response_format.type,'json_object')
  return ok(JSON.stringify(data))
 })
 for(const scene of ['storySeed','storyTalk']){
  const res=await h.post({...valid(),scene,trace:scene==='storyTalk'})
  assert.equal(res.status,200)
  const lines=(await res.json()).text.split('\n')
  assert.deepEqual(lines.slice(0,4),[data.narrative,...data.actions])
  assert.equal(lines[4],(scene==='storyTalk'?'TRACE:':'')+data.evidence)
 }
 data.evidence=data.narrative
 assert.equal((await h.post({...valid(),scene:'storySeed'})).status,502)
 data.actions[1]='查看\n怀表'
 assert.equal((await h.post(valid())).status,502)
})
test('Keep dialogue without an optional clue and normalize paragraphs',async t=>{
 const data={narrative:'他摇摇头。\n“我没见过他。”',actions:['走近柜台','查看怀表','听脚步']}
 const h=await setup(t,async()=>ok(JSON.stringify(data)))
 const res=await h.post({...valid(),trace:true})
 assert.equal(res.status,200)
 assert.deepEqual((await res.json()).text.split('\n'),['他摇摇头。“我没见过他。”',...data.actions])
})
test('Repair malformed structured fields once within quota and cache the result',async t=>{
 let calls=0
 const h=await setup(t,async()=>ok(++calls===1?'{"wrong":true}':example))
 const b=valid()
 assert.equal((await h.post(b)).status,200)
 assert.equal((await h.post(b)).status,200)
 assert.equal(calls,2)
 const journal=JSON.parse(await readFile(join(h.directory,'runic-trial','journal.json'),'utf8'))
 assert.equal(Object.values(journal.usage)[0].requests,2)
})

const lookup=job=>({...job,scene:'lookup',originalScene:job.scene})
test('Runic lookup is read-only for missing actions and scoped to the same save and payload',async t=>{
 let calls=0
 const h=await setup(t,async(_,options)=>{
  calls++
  assert.ok(!options.body.includes('saveId'))
  return ok(example)
 })
 const a={...valid(),saveId:randomUUID()},b={...valid(),saveId:randomUUID()}
 assert.equal((await h.post(lookup(a))).status,404)
 assert.equal((await h.post(lookup(valid()))).status,400)
 assert.equal((await h.post({...a,saveId:'invalid'})).status,400)
 assert.deepEqual(await readdir(h.directory),[])
 const answer=await (await h.post(a)).json()
 assert.equal(answer.text,example)
 assert.equal((await h.post(b)).status,200)
 h.restart()
 assert.equal((await h.post(lookup({...a,saveId:b.saveId}))).status,409)
 assert.equal((await h.post({...a,saveId:undefined})).status,409)
 assert.equal((await h.post(lookup({...a,action:'另一件事'}))).status,409)
 h.busy()
 assert.deepEqual(await (await h.post(lookup(a))).json(),answer)
 assert.deepEqual(await (await h.post(a)).json(),answer)
 assert.equal(calls,2)
 const file=await readFile(join(h.directory,'runic-trial','journal.json'),'utf8')
 assert.ok(!file.includes(a.saveId))
 const {turns,usage}=JSON.parse(file)
 assert.notEqual(turns[a.id].saveKey,turns[b.id].saveKey)
 const metrics=turns[a.id].metrics
 assert.equal(metrics.attempts,1)
 assert.equal(metrics.tokens,125)
 assert.equal(metrics.lookups,1)
 assert.equal(metrics.replays,1)
 assert.equal(metrics.recovered,true)
 assert.ok(metrics.durationMs>=0)
 assert.equal(turns[b.id].metrics.recovered,false)
 assert.equal(Object.values(usage)[0].requests,2)
})
test('Runic empty provider answer records usage once and lookup never regenerates it',async t=>{
 let calls=0
 const h=await setup(t,async()=>{calls++;return ok('')})
 const job={...valid(),saveId:randomUUID()}
 assert.equal((await h.post(job)).status,502)
 h.restart()
 assert.equal((await h.post(lookup(job))).status,424)
 assert.equal((await h.post(job)).status,424)
 assert.equal(calls,1)
 const {turns}=JSON.parse(await readFile(join(h.directory,'runic-trial','journal.json'),'utf8'))
 assert.equal(turns[job.id].metrics.tokens,125)
 assert.equal(turns[job.id].metrics.failed,true)
 assert.equal(turns[job.id].metrics.recovered,false)
})
test('Runic upgraded save can recover an older journal only by proving the complete payload',async t=>{
 let calls=0
 const h=await setup(t,async()=>{calls++;return ok(example)})
 const old=valid()
 const result=await (await h.post(old)).json()
 const filename=join(h.directory,'runic-trial','journal.json')
 const journal=JSON.parse(await readFile(filename,'utf8'))
 delete journal.turns[old.id].metrics
 const {writeFile}=await import('node:fs/promises')
 await writeFile(filename,JSON.stringify(journal))
 h.restart()
 const upgraded={...old,saveId:randomUUID()}
 assert.equal((await h.post(lookup(upgraded))).status,404)
 assert.equal((await h.post({...upgraded,action:'我改主意了'})).status,409)
 assert.deepEqual(await (await h.post(upgraded)).json(),result)
 assert.equal(calls,1)
})
test('Runic repairs count both provider attempts without double counting a lookup',async t=>{
 let count=0
 const h=await setup(t,async()=>{
   const body=await ok(++count===1?'{"wrong":true}':example).json()
   body.usage={total_tokens:125,prompt_tokens:100,completion_tokens:25,prompt_cache_hit_tokens:40,prompt_cache_miss_tokens:60}
   return {ok:true,json:async()=>body}
 })
 const b={...valid(),saveId:randomUUID(),scene:'storyCheck',die:3,bonus:1,dc:13}
 assert.equal((await h.post(b)).status,200)
 assert.equal((await h.post(lookup({...b,die:4}))).status,409)
 assert.equal((await (await h.post(lookup(b))).json()).verdict,'Setback')
 const {turns}=JSON.parse(await readFile(join(h.directory,'runic-trial','journal.json'),'utf8'))
 const m=turns[b.id].metrics
 assert.deepEqual([m.attempts,m.tokens,m.prompt_tokens,m.completion_tokens,m.prompt_cache_hit_tokens,m.prompt_cache_miss_tokens],[2,250,200,50,80,120])
 assert.equal(count,2)
})
test('An authorized missing lookup reports the UTC budget without creating a trial',async t=>{
 let calls=0
 const h=await setup(t,async()=>ok(++calls===1?'{"wrong":true}':example))
 const fresh=lookup({...valid(),saveId:randomUUID()})
 for(const response of [await h.post(fresh,'invalid'),await h.post({...fresh,saveId:'bad'})]){
   assert.equal(response.headers.get('Runic-Remaining'),null)
   assert.equal(response.headers.get('Runic-Reset'),null)
 }
 const miss=await h.post(fresh)
 assert.equal(miss.status,404)
 assert.equal(miss.headers.get('Runic-Remaining'),'60')
 assert.equal(Number(miss.headers.get('Runic-Reset'))%86400,0)
 assert.deepEqual(await readdir(h.directory),[])
 assert.equal(calls,0)
 assert.equal((await h.post(valid())).status,200)
 assert.equal(calls,2)
 const remaining=await h.post(fresh)
 assert.equal(remaining.headers.get('Runic-Remaining'),'58')
 assert.equal(calls,2)
 h.busy()
 const busy=await h.post(valid())
 assert.equal(busy.status,429)
 assert.equal(busy.headers.get('Retry-After'),null)
})
test('Daily exhaustion delays only new work and preserves saved replies across restart',async t=>{
 let calls=0
 const h=await setup(t,async()=>{calls++;return ok(example)})
 const input={...valid(),saveId:randomUUID()}
 const reply=await (await h.post(input)).json()
 const file=join(h.directory,'runic-trial','journal.json')
 const state=JSON.parse(await readFile(file,'utf8'))
 const day=new Date().toISOString().slice(0,10)
 state.usage[day].requests=60
 const {writeFile}=await import('node:fs/promises')
 await writeFile(file,JSON.stringify(state))
 h.restart()
 const next={...valid(),saveId:input.saveId}
 const start=Date.now()
 const full=await h.post(next)
 assert.equal(full.status,429)
 const seconds=Number(full.headers.get('Retry-After'))
 const reset=Number(full.headers.get('Runic-Reset'))
 assert.ok(seconds>=1 && seconds<=86400)
 assert.equal(reset,(Math.floor(start/86400000)+1)*86400)
 assert.ok(seconds<=Math.ceil(reset-start/1000) && seconds>=Math.ceil(reset-Date.now()/1000))
 const miss=await h.post(lookup(next))
 assert.equal(miss.status,404)
 assert.equal(miss.headers.get('Runic-Remaining'),'0')
 assert.deepEqual(JSON.parse(await readFile(file,'utf8')),state)
 assert.deepEqual(await (await h.post(lookup(input))).json(),reply)
 assert.deepEqual(await (await h.post(input)).json(),reply)
 assert.equal(calls,1)
 const saved=JSON.parse(await readFile(file,'utf8'))
 saved.usage['2000-01-01']=saved.usage[day]
 delete saved.usage[day]
 await writeFile(file,JSON.stringify(saved))
 assert.equal((await h.post(next)).status,200)
 assert.equal(calls,2)
})
