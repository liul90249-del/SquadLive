import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {storyWallet} from '../story-wallet.mjs'
import {randomUUID} from 'node:crypto'
test('signed transactions only',async()=>{
 const handle=storyWallet(tmpdir())
 assert.equal((await handle({proof:'fake.fake.fake',environment:'Sandbox'})).status,401)
 assert.equal((await handle({proof:'fake.fake.fake',environment:'Xcode'})).status,401)
 assert.equal((await handle({signedPayload:'fake.fake.fake',environment:'Production'},true)).status,401)
})
test('concurrency, persistence, refunds, renewal, UTC and environment isolation',async()=>{
 const dir=await mkdtemp(tmpdir()+'/storytest-')
 const start=Date.UTC(2026,11,1),day=86400000
 let time=start
 const pack={transactionId:'10',productId:'points_200',purchaseDate:start}
 const month={transactionId:'11',productId:'pass_monthly',purchaseDate:start,expiresDate:start+30*day}
 const receipts={'a.b.c':pack,'d.e.f':month,'g.h.i':{...month,revocationDate:start+2*day},'j.k.l':{...month,transactionId:'12',purchaseDate:start+30*day,expiresDate:start+61*day},'m.n.o':{...pack,transactionId:'13',productId:'member_9000'}}
 const verify=async b=>({owner:(b.environment==='Sandbox'?'a':'b').repeat(64),tx:receipts[b.receipt||b.notification]})
 let handle=storyWallet(dir,verify,()=>time)
 const get=async (receipt,operation,environment='Sandbox')=>(await handle({environment,proof:'x.y.z',receipt,operation})).body.balance
 const member=()=>handle({environment:'Sandbox',proof:'x.y.z',memberOffer:true})
 assert.equal(await get(),3)
 assert.equal((await member()).status,403)
 await Promise.all(Array.from({length:12},()=>get('a.b.c')))
 assert.equal(await get(),203)
 const op=randomUUID()
 await Promise.all(Array.from({length:12},()=>get(undefined,op)))
 assert.equal(await get(),202)
 assert.equal(await get('d.e.f'),2602)
 assert.equal((await member()).status,200)
 time+=day
 assert.equal(await get(),2642)
 handle=storyWallet(dir,verify,()=>time)
 assert.equal(await get(),2642)
 time+=day
 await handle({environment:'Sandbox',signedPayload:'g.h.i'},true)
 assert.equal(await get('g.h.i'),202)
 assert.equal(await get('d.e.f'),202)
 time=start+30*day
 assert.equal(await get('j.k.l'),2602)
 assert.equal(await get('j.k.l'),2602)
 assert.equal(await get('m.n.o'),11602)
 assert.equal(await get(undefined,undefined,'Production'),3)
 for(let n=0;n<3;n++)await get(undefined,randomUUID(),'Production')
 assert.equal(await get(undefined,randomUUID(),'Production'),undefined)
 assert.equal(await get(undefined,undefined,'Production'),0)
})
