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
