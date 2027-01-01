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
 if(env.DV_CDN_READY==='sandbox'&&['dvmedia.cleann.top','dvmedia.dailyme.help'].includes(env.DV_CDN_HOST)&&env.DV_CDN_KEY?.length>=16){
  // Alibaba CDN type A. Configure 1800s validity and private OSS origin.
  const key=now+'-0-0'
  const hash=createHash('md5').update(path+'-'+key+'-'+env.DV_CDN_KEY).digest('hex')
  return 'https://'+env.DV_CDN_HOST+path+'?auth_key='+key+'-'+hash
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
  const target=await segmentURL(env,oss,id,Number(variant),now,exp-now)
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
let lastProbe
export function firstSegments(env,oss,request=globalThis.fetch){
 if(lastProbe)return lastProbe
 lastProbe=(async()=>{
  const rows=[]
  for(const id of Object.keys(clips)){
   const len=clips[id].variants[540].lengths[0]
   if(len>600000) continue
   try{
    const target=await segmentURL(env,oss,id,540,Math.floor(Date.now()/1000),120)
    const start=performance.now()
    const r=await request(target,{headers:{Range:'bytes=0-'+(len-1)},redirect:'error',signal:AbortSignal.timeout(6500)})
    const headersMs=Math.round(performance.now()-start)
    if(r.status!==206||!r.headers.get('content-range')?.startsWith('bytes 0-'+(len-1)+'/')){
     await r.body?.cancel();rows.push({id,status:r.status});continue
    }
    const data=new Uint8Array(await r.arrayBuffer())
    rows.push({id,via:new URL(target).hostname,headersMs,segmentMs:Math.round(performance.now()-start),status:r.status,valid:data.length===len&&data[0]===71})
   }catch {rows.push({id,status:0})}
  }
  return rows
 })()
 return lastProbe
}
