import {hlsLinks,firstSegments} from './story-hls.mjs'
import OSS from 'ali-oss'
import {appleWalletProof} from './story-wallet.mjs'

export const bucket='darkvow-video'
export const region='oss-us-west-1'
export const validRelease=v=>typeof v==='string'&&/^[a-z0-9][a-z0-9-]{0,39}$/.test(v)&&v!=='qa'
export const validClip=v=>typeof v==='string'&&/^(?:[1-5]|6[ABC])(?:-[ABC]|-end)?\.mp4$/.test(v)&&v!=='5-end.mp4'
export function storage(env,scope){
 const accessKeyId=env['DV_OSS_'+scope+'_ID'],accessKeySecret=env['DV_OSS_'+scope+'_SECRET']
 if(!accessKeyId||!accessKeySecret)return null
 return new OSS({bucket,region,secure:true,authorizationV4:true,accessKeyId,accessKeySecret,stsToken:env['DV_OSS_'+scope+'_TOKEN']||undefined})
}
export function mediaLinks({env=process.env,verify=appleWalletProof(),client,now=Date.now}={}){
 const reject=status=>({status,body:{error:'Video unavailable'}})
 return async body=>{
  const {release,files,proof,environment}=body||{}
  if(!validRelease(release)||!Array.isArray(files)||files.length<1||files.length>4||!files.every(validClip)
    ||!['Sandbox','Production'].includes(environment)||typeof proof!=='string'||proof.length>30000||!proof)return reject(400)
  const versions=environment==='Sandbox'?env.DV_OSS_SANDBOX_RELEASES:env.DV_OSS_RELEASES
  if(!versions?.split(',').includes(release))return reject(404)
  try{
   const identity=await verify({proof,environment})
   if(!identity?.owner||identity.environment!==environment)return reject(403)
  }catch{return reject(403)}
  try{
   const oss=client??storage(env,'READ')
   if(!oss)return reject(503)
   const ttl=1800,expiresAt=Math.floor(now()/1000)+ttl
   if(body.format==='hls' && release==='ep01-cut1' && environment==='Sandbox'){
    const streams=hlsLinks(files,env,expiresAt)
    if(streams){
     if(body.probe===true && env.RENDER==='true'){
      firstSegments(env,oss).then(rows=>console.log('DV_HLS_CHECK',JSON.stringify(rows))).catch(()=>{})
     }
     return {status:200,body:{expiresAt,urls:streams}}
    }
   }
   const urls=Object.fromEntries(await Promise.all([...new Set(files)].map(async file=>
    [file,await oss.signatureUrlV4('GET',ttl,{},'drama/'+release+'/'+file)])))
   return {status:200,body:{expiresAt,urls}}
  }catch{return reject(503)}
 }
}

// Manual diagnostic only. Never expose the key or signed URL in logs or admin responses.
export async function videoProbe(env=process.env,request=globalThis.fetch){
 try{
  const oss=storage(env,'READ')
  if(!oss)return {state:'disabled'}
  const url=await oss.signatureUrlV4('GET',60,{},'drama/qa/qa-darkvow-playback.mp4')
  const res=await request(url,{headers:{Range:'bytes=0-31'},redirect:'error',signal:AbortSignal.timeout(8000)})
  if(res.status!==206||!/^bytes 0-31\/\d+$/.test(res.headers.get('content-range')||'')){
   await res.body?.cancel()
   return {state:res.status===404?'missing':'unavailable',status:res.status}
  }
  const bytes=Buffer.from(await res.arrayBuffer())
  return {state:bytes.length===32&&bytes.toString('ascii',4,8)==='ftyp'?'ready':'invalid'}
 }catch{return {state:'unavailable'}}
}
