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
