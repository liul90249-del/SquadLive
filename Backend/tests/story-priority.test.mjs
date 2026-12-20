import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {storyService} from '../storychat.mjs'
import {storyWallet} from '../story-wallet.mjs'
import {priorityPool} from '../story-priority.mjs'
test('verified production purchases reserve 12 of 60, expire, reverse refunds safely',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'dv-budget-'))
 t.after(()=>rm(dir,{recursive:true,force:true}))
 let now=10000000
 const pool=priorityPool(()=>now)
 const tx={transactionId:'3',productId:'points_200',purchaseDate:now}
 const records={'a.b.c':{tx},'r.e.f':{tx:{...tx,revocationDate:now+1},event:'REFUND',signedAt:now+2},
  'u.n.d':{tx,event:'REFUND_REVERSED',signedAt:now+3}}
 const wallet=storyWallet(dir,async b=>({owner:'a'.repeat(64),...records[b.receipt||b.notification]}),()=>now,pool)
 const read=async(receipt,environment='Production')=>(await wallet({environment,proof:'x.y.z',receipt,ticket:'v1'})).body
 assert.equal((await read()).priorityTicket,undefined)
 const ticket=(await read('a.b.c')).priorityTicket
 assert.ok(pool.accepts(ticket))
 assert.equal((await read(undefined,'Sandbox')).priorityTicket,undefined)
 const notify=signedPayload=>wallet({signedPayload},true)
 await notify('r.e.f')
 assert.equal((await read()).balance,3)
 assert.equal((await read()).priorityTicket,undefined)
 await notify('u.n.d');await notify('r.e.f');await notify('u.n.d')
 assert.equal((await read()).balance,203)
 const mock=async()=>({source:'openai',content:'ok'})
 const api=()=>storyService(dir,undefined,()=>new Date(now),mock,pool)
 const service=api()
 const req=(n,priorityTicket,s=service)=>s.handle('turn',{chapter:'6B',character:'dante',tags:[],history:[],text:'hi',priorityTicket},'ip'+n)
 for(let i=0;i<48;i++)assert.equal((await req(i)).status,200)
 assert.equal((await req(49,'forged')).status,429)
 const results=await Promise.all(Array.from({length:14},(_,i)=>req(i+50,ticket)))
 assert.equal(results.filter(r=>r.status===200).length,12)
 assert.equal((await req(100,ticket,api())).status,429)
 now+=900001
 assert.equal(pool.accepts(ticket),false)
})
