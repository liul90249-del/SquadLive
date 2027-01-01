import {readFileSync} from 'node:fs'
import {createHmac,createHash,timingSafeEqual} from 'node:crypto'
const clips=JSON.parse(readFileSync(new URL('./story-hls-index.json',import.meta.url)))
const base='https://squadlive.onrender.com/v1/storychat/hls/'
const prefix='/drama/ep01-hls1/'
const sizes=[540,360,720]
const allowed=env=>env.DV_OSS_SANDBOX_RELEASES?.split(',').includes('ep01-cut1')&&env.DV_OSS_READ_SECRET
const ticket=(env,id,exp)=>createHmac('sha256',env.DV_OSS_READ_SECRET).update('darkvow:ep01-hls1:sandbox:'+id+':'+exp).digest('hex')
export function hlsLinks(files,env,exp){
 if(!allowed(env)||!files.every(f=>Object.hasOwn(clips,f.slice(0,-4))))return null
 return Object.fromEntries(files.map(f=>{
  const id=f.slice(0,-4)
  return [f,base+id+'/master.m3u8?expires='+exp+'&sig='+ticket(env,id,exp)]
 }))
}
export async function segmentURL(env,oss,id,w,now,ttl){
 if(!Object.hasOwn(clips,id)||!sizes.includes(w))throw Error('unknown rendition')
 const path=prefix+id+'-'+w+'.ts'
 if(env.DV_CDN_READY==='sandbox'&&env.DV_CDN_HOST==='dvmedia.dailyme.help'&&env.DV_CDN_KEY?.length>=16){
  // Type A strips auth_key at the edge. Keep the V4 query for the private
  // origin without granting an account-wide CDN role. Do not ignore query
  // parameters or enable a second OSS authorization header at the edge.
  const target=new URL(await oss.signatureUrlV4('GET',ttl,{},path.slice(1)))
  if(target.origin!=='https://darkvow-video.oss-us-west-1.aliyuncs.com'||target.pathname!==path||!target.search)throw Error('Unexpected origin')
  target.hostname=env.DV_CDN_HOST
  const key=now+'-0-0'
  const hash=createHash('md5').update(path+'-'+key+'-'+env.DV_CDN_KEY).digest('hex')
  return target.href+'&auth_key='+key+'-'+hash
 }
 return oss.signatureUrlV4('GET',ttl,{},path.slice(1))
}
export async function playlist(url,env,oss,now=Math.floor(Date.now()/1000)){
 const match=/^\/v1\/storychat\/hls\/(1(?:-[ABC])?)\/(master|360|540|720)\.m3u8$/.exec(url.pathname)
 if(!match||!allowed(env)||!oss)return null
 const [,id,variant]=match, exp=Number(url.searchParams.get('expires')),sig=url.searchParams.get('sig')||''
 if(!Number.isSafeInteger(exp)||exp<=now||exp>now+1800||!(/^[0-9a-f]{64}$/).test(sig)||!timingSafeEqual(Buffer.from(sig),Buffer.from(ticket(env,id,exp))))return null
 const {times,variants}=clips[id]
 const lines=['#EXTM3U','#EXT-X-VERSION:6','#EXT-X-INDEPENDENT-SEGMENTS']
 if(variant==='master'){
  for(const w of sizes){
   const v=variants[w]
   lines.push('#EXT-X-STREAM-INF:BANDWIDTH='+v.peak+',AVERAGE-BANDWIDTH='+v.mean+',RESOLUTION='+w+'x'+w*16/9+',FRAME-RATE=29.970,CODECS="avc1.4d401f,mp4a.40.2"',w+'.m3u8?expires='+exp+'&sig='+sig)
  }
 }else{
  const target=await fastTarget(env,oss,id,Number(variant),now,exp-now)
  lines.push('#EXT-X-TARGETDURATION:2','#EXT-X-MEDIA-SEQUENCE:0','#EXT-X-PLAYLIST-TYPE:VOD')
  let pos=0
  times.forEach((t,i)=>{
   const len=variants[variant].lengths[i]
   lines.push('#EXTINF:'+t+',','#EXT-X-BYTERANGE:'+len+'@'+pos,target)
   pos+=len
  })
  lines.push('#EXT-X-ENDLIST')
 }
 return lines.join('\n')+'\n'
}

// Bounded, fixed-path sandbox check. No client-supplied target or credential logging.
let lastProbe,edgeSlow=false
export function firstSegments(env,oss,request=globalThis.fetch){
 if(lastProbe)return lastProbe
 lastProbe=(async()=>{
  const rows=[]
  for(const id of Object.keys(clips)){
   const len=clips[id].variants[540].lengths[0]
   if(len>600000) continue
   try{
    const target=await segmentURL(env,oss,id,540,Math.floor(Date.now()/1000),120)
    const sample=async target=>{
     const start=performance.now()
     const r=await request(target,{headers:{Range:'bytes=0-'+(len-1)},redirect:'error',signal:AbortSignal.timeout(6500)})
     const headersMs=Math.round(performance.now()-start)
     if(r.status!==206||!r.headers.get('content-range')?.startsWith('bytes 0-'+(len-1)+'/')){
      await r.body?.cancel();return {id,status:r.status}
     }
     const data=new Uint8Array(await r.arrayBuffer())
     return {id,via:new URL(target).hostname,headersMs,segmentMs:Math.round(performance.now()-start),status:r.status,valid:data.length===len&&data[0]===71,cache:/^HIT/i.test(r.headers.get('x-cache')||'')?'hit':'unknown'}
    }
    const cold=await sample(target)
    rows.push(cold)
    if(cold.valid&&cold.via==='dvmedia.dailyme.help'){
     if(cold.segmentMs>900)edgeSlow=true
     const direct=await oss.signatureUrlV4('GET',120,{},prefix.slice(1)+id+'-540.ts')
     const [repeat,origin]=await Promise.all([target,direct].map(t=>sample(t).catch(()=>({id,status:0}))))
     console.log('DV_HLS_PAIR',JSON.stringify({id,repeat,origin}))
    }
   }catch {if(rows.at(-1)?.id!==id)rows.push({id,status:0})}
  }
  return rows
 })()
 return lastProbe
}

// Do not send clients to a new edge until we have observed both enforcement and range reads.
let edgeCheck, edgeCheckedAt=0
export async function playableTarget(env,oss,id,w,now,ttl,request=globalThis.fetch){
 const url=await segmentURL(env,oss,id,w,now,ttl)
 if(new URL(url).hostname!=='dvmedia.dailyme.help')return url
 if(!edgeCheck||Date.now()-edgeCheckedAt>300000){
  edgeCheckedAt=Date.now()
  edgeCheck=(async()=>{
   const unsigned=url.slice(0,url.lastIndexOf('&auth_key='))
   const test=async target=>{
    const response=await request(target,{redirect:'error',headers:{Range:'bytes=0-187'},signal:AbortSignal.timeout(550)})
    if(response.status!==206||response.headers.get('content-length')!=='188'){
     await response.body?.cancel()
     return response.status===403?'denied':'invalid'
    }
    return new Uint8Array(await response.arrayBuffer())[0]===71?'ready':'invalid'
   }
   // Valid origin signature alone must not grant access at the edge.
   return await test(unsigned)==='denied'&&await test(url)==='ready'
  })().catch(()=>false)
 }
 if(await edgeCheck)return url
 return oss.signatureUrlV4('GET',ttl,{},prefix.slice(1)+id+'-'+w+'.ts')
}

// A slow or untested edge must never hold up the first playlist. Probe in
// the background and admit only after both access checks finish promptly.
let decision,checked=0
export async function fastTarget(env,oss,id,w,now,ttl,request=globalThis.fetch){
 const direct=()=>oss.signatureUrlV4('GET',ttl,{},prefix.slice(1)+id+'-'+w+'.ts')
 if(edgeSlow||env.DV_CDN_READY!=='sandbox'||env.DV_CDN_HOST!=='dvmedia.dailyme.help'||!env.DV_CDN_KEY||ttl<5)return direct()
 if(!decision||Date.now()-checked>300000){
  const state={ready:false}
  decision=state
  checked=Date.now()
  playableTarget(env,oss,id,w,now,ttl,request).then(url=>{
   state.ready=new URL(url).hostname==='dvmedia.dailyme.help'
   console.log('DV_HLS_ROUTE',state.ready?'edge-ready':'origin-only')
  }).catch(()=>{})
 }
 return decision.ready?segmentURL(env,oss,id,w,now,ttl):direct()
}
