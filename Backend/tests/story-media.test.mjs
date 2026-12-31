import test from 'node:test'
import assert from 'node:assert/strict'
import {mediaLinks} from '../story-media.mjs'
const body={release:'s1-cut1',files:['1.mp4','1-B.mp4'],environment:'Sandbox',proof:'test'}
const env={DV_OSS_SANDBOX_RELEASES:body.release,DV_OSS_READ_ID:'example',DV_OSS_READ_SECRET:'dummy'}
const verify=async({environment})=>({environment,owner:'example'})
test('only valid clips in enabled releases are signed for verified app installs',async()=>{
 const get=mediaLinks({env,verify})
 for(const files of [[],['../1.mp4'],['qa.mp4'],['5-end.mp4'],['6D.mp4'],Array(5).fill('1.mp4')])assert.equal((await get({...body,files})).status,400)
 assert.equal((await get({...body,environment:'Production'})).status,404)
 assert.equal((await get({...body,release:'../qa'})).status,400)
 assert.equal((await mediaLinks({env})(body)).status,403)
 const r=await get(body)
 assert.equal(r.status,200)
 for(const file of body.files){
  const url=new URL(r.body.urls[file])
  assert.equal(url.origin,'https://darkvow-video.oss-us-west-1.aliyuncs.com')
  assert.equal(url.pathname,'/drama/s1-cut1/'+file)
  assert.equal(url.searchParams.get('x-oss-expires'),'1800')
  assert.ok(url.searchParams.get('x-oss-signature'))
 }
})
import {videoProbe} from '../story-media.mjs'
test('probe reads only the test object and returns status without a signed URL',async()=>{
 assert.deepEqual(await videoProbe({}),{state:'disabled'})
 const res=await videoProbe(env,async(url,options)=>{
  assert.equal(new URL(url).pathname,'/drama/qa/qa-darkvow-playback.mp4')
  assert.equal(options.headers.Range,'bytes=0-31')
  return new Response('0000ftyp'.padEnd(32),{status:206,headers:{'Content-Range':'bytes 0-31/395000'}})
 })
 assert.deepEqual(res,{state:'ready'})
})
