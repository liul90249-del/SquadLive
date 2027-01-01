import test from 'node:test'
import assert from 'node:assert/strict'
import {mediaLinks} from '../story-media.mjs'
import {playlist,segmentURL} from '../story-hls.mjs'
const env={DV_OSS_SANDBOX_RELEASES:'ep01-cut1',DV_OSS_READ_SECRET:'test-secret'}
const files=['1.mp4','1-A.mp4','1-B.mp4','1-C.mp4']
const body={release:'ep01-cut1',files,format:'hls',proof:'test',environment:'Sandbox'}
const client={signatureUrlV4:async(m,s,h,p)=>'https://darkvow-video.oss-us-west-1.aliyuncs.com/'+p+'?test='+s}
const now=1800000000
const get=mediaLinks({client,env,verify:async({environment})=>({owner:'test',environment}),now:()=>now*1000})
test('sandbox only, auth enforced, legacy MP4 unchanged',async()=>{
 assert.equal((await get({...body,environment:'Production'})).status,404)
 assert.equal((await mediaLinks({env,client,verify:async()=>null})(body)).status,403)
 assert.match((await get({...body,format:undefined})).body.urls[files[0]],/1\.mp4\?/)
})
test('all master and variant links scoped; reject stale, forged and disabled versions',async()=>{
 const {urls}= (await get(body)).body
 for(const f of files){
  const u=new URL(urls[f])
  assert.equal(await playlist(u,env,client,now+1800),null)
  assert.equal(await playlist(u,{},client,now),null)
  const forged=new URL(u);forged.pathname=forged.pathname.replace('/'+f.slice(0,-4)+'/',f==='1.mp4'?'/1-B/':'/1/')
  assert.equal(await playlist(forged,env,client,now),null)
  const master=await playlist(u,env,client,now)
  const variants=master.split('\n').filter(x=>x.includes('.m3u8?'))
  assert.equal(variants.length,3)
  for(const variant of variants){
   const pl=await playlist(new URL(variant,u),env,client,now)
   assert.ok(pl.includes('/drama/ep01-hls1/'+f.slice(0,-4)+'-'+variant.split('.')[0]+'.ts?test=1800'))
   assert.ok(pl.endsWith('#EXT-X-ENDLIST\n'))
  }
 }
})
test('CDN off until specifically enabled, only approved host and scoped paths',async()=>{
 const cfg={...env,DV_CDN_HOST:'dvmedia.dailyme.help',DV_CDN_KEY:'dummy-key-for-testing'}
 assert.match(await segmentURL(cfg,client,'1',360,now,60),/aliyuncs/)
 assert.match(await segmentURL({...cfg,DV_CDN_READY:'sandbox'},client,'1',360,now,60),/^https:\/\/dvmedia\.dailyme\.help\/drama\/ep01-hls1\/1-360\.ts\?test=60&auth_key=1800000000-0-0-[a-f0-9]{32}$/)
 await assert.rejects(segmentURL(cfg,client,'../',360,now,60))
})
import {firstSegments} from '../story-hls.mjs'
test('US sample strictly checks four fixed byte ranges only once',async()=>{
 let requests=0
 const run=()=>firstSegments(env,client,async(url,opts)=>{
  requests++
  assert.ok(url.includes('-540.ts'))
  const len=Number(opts.headers.Range.split('-')[1])+1
  const bytes=new Uint8Array(len);bytes[0]=71
  return new Response(bytes,{status:206,headers:{'content-range':'bytes 0-'+(len-1)+'/999999'}})
 })
 assert.ok((await run()).every(r=>r.valid))
 await run()
 assert.equal(requests,4)
})
import {playableTarget} from '../story-hls.mjs'
test('fallback to private origin if CDN does not enforce authorization',async()=>{
 const cfg={...env,DV_CDN_HOST:'dvmedia.dailyme.help',DV_CDN_KEY:'dummy-key-for-testing',DV_CDN_READY:'sandbox'}
 const url=await playableTarget(cfg,client,'1',360,now,60,async()=>new Response('bad',{status:200}))
 assert.equal(new URL(url).hostname,'darkvow-video.oss-us-west-1.aliyuncs.com')
})
test('only admit the signed edge after 403 without type A and a valid signed 206',async()=>{
 const {playableTarget}=await import('../story-hls.mjs?valid-edge')
 const cfg={...env,DV_CDN_HOST:'dvmedia.dailyme.help',DV_CDN_KEY:'dummy-key-for-testing',DV_CDN_READY:'sandbox'}
 const calls=[]
 const url=await playableTarget(cfg,client,'1',540,now,60,async target=>{
  calls.push(target)
  if(!target.includes('&auth_key='))return new Response(null,{status:403})
  const bytes=new Uint8Array(188);bytes[0]=71
  return new Response(bytes,{status:206,headers:{'content-length':'188'}})
 })
 assert.equal(calls.length,2)
 assert.equal(calls[1],url)
 assert.ok(url.startsWith(calls[0]+'&auth_key='))
 assert.equal(new URL(url).hostname,'dvmedia.dailyme.help')
})
test('cold sandbox playlist does not wait for edge or leak a signed CDN target',async()=>{
 const {fastTarget}=await import('../story-hls.mjs?nonblocking')
 const cfg={...env,DV_CDN_HOST:'dvmedia.dailyme.help',DV_CDN_KEY:'dummy-key-for-testing',DV_CDN_READY:'sandbox'}
 const slow=()=>new Promise(()=>{})
 const url=await fastTarget(cfg,client,'1',540,now,60,slow)
 assert.equal(new URL(url).hostname,'darkvow-video.oss-us-west-1.aliyuncs.com')
})
test('compare cold, repeat and direct for fixed signed ranges without exposing URLs',async()=>{
 const {firstSegments}=await import('../story-hls.mjs?paired')
 const cfg={...env,DV_CDN_HOST:'dvmedia.dailyme.help',DV_CDN_KEY:'dummy-key-for-testing',DV_CDN_READY:'sandbox'}
 const urls=[]
 const rows=await firstSegments(cfg,client,async(url,opts)=>{
  urls.push(url)
  const n=Number(opts.headers.Range.split('-')[1])+1
  const bytes=new Uint8Array(n);bytes[0]=71
  return new Response(bytes,{status:206,headers:{'content-range':'bytes 0-'+(n-1)+'/999999'}})
 })
 assert.equal(urls.length,12)
 for(let i=0;i<12;i+=3){
  assert.equal(urls[i],urls[i+1])
  assert.equal(new URL(urls[i+2]).hostname,'darkvow-video.oss-us-west-1.aliyuncs.com')
 }
 assert.equal(rows.length,4)
 assert.ok(rows.every(r=>r.valid))
 assert.ok(!JSON.stringify(rows).includes('?'))
})
