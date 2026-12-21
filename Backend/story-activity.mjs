import {appendFile, mkdir, readdir, unlink} from 'node:fs/promises'
import {createReadStream} from 'node:fs'
import {createInterface} from 'node:readline'
import {createHash} from 'node:crypto'
import {join} from 'node:path'

const utc=t=>new Date(t).toISOString().slice(0,10)
const day=86400000
const cutoff=t=>utc(t-89*day)
const root=dir=>join(dir,'storychat','install-activity')
const files=async dir=>(await readdir(root(dir)).catch(e=>{if(e.code==='ENOENT')return [];throw e})).filter(x=>/^\d{4}-\d\d-\d\d.ndjson$/.test(x)).sort()
export function validInstall(b){
 if(!Object.hasOwn(b,'installation')&&!Object.hasOwn(b,'build'))return true
 return typeof b.installation==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(b.installation)
  &&typeof b.build==='string'&&/^[1-9]\d{0,8}$/.test(b.build)&&Number(b.build)>=89
}
export async function trackInstall(dir,b,t){
 const id=createHash('sha256').update('dark-vow:install:'+b.installation).digest('hex').slice(0,20)
 const record=[t,id,b.build,b.name,b.chapter,b.detail]
 await mkdir(root(dir),{recursive:true})
 await appendFile(join(root(dir),utc(t)+'.ndjson'),JSON.stringify(record)+'\n',{mode:0o600})
}
export async function expireInstalls(dir,t=Date.now(),days=90){
 for(const file of await files(dir))if(file.slice(0,10)<utc(t-(days-1)*day))await unlink(join(root(dir),file))
}
export async function activityReport(dir,t=Date.now()){
 const users=new Map(),today=utc(t),since=utc(t-6*day)
 for(const file of await files(dir)){
  const d=file.slice(0,10)
  if(d<cutoff(t)||d>today)continue
  const lines=createInterface({input:createReadStream(join(root(dir),file)),crlfDelay:Infinity})
  for await(const line of lines){
   let row
   try{row=JSON.parse(line)}catch{continue}
   const [ms,id,build,name,chapter,detail]=row
   const u=users.get(id)??{id,first:ms,last:0,days:{},week:0,choices:0,interactions:0,counts:{},chapters:{},recent:[],languages:{},characters:{}}
   const r=u.days[d]??={opens:0,watch:0,picks:[],chats:0,ends:0,last:0}
   u.first=Math.min(u.first,ms)
   const c=u.chapters[chapter]??={watch:0,visits:0,choices:0,ends:0,asks:0}
   observe(u,c,r,ms,name,chapter,detail)
   u.counts[name]=(u.counts[name]||0)+1
   if(name==='chapter_start')c.visits++
   if(name==='chapter_watch')c.watch=Math.max(c.watch,Number(detail.slice(1)))
   if(name==='choice_select')c.choices++
   if(name==='ending_view')c.ends++
   if(name==='film_send')c.asks++
   if(name==='subtitle_change')u.languages[detail]=(u.languages[detail]||0)+1
   if(name==='chat_send')u.characters[detail]=(u.characters[detail]||0)+1
   if(name==='film_send'){
    const k=['duo','now_group'].includes(detail)?'groupAsks':'privateAsks'
    u.counts[k]=(u.counts[k]||0)+1
   }
   if(name==='paywall_view'){
    const k=detail==='ending'?'endingOffer':'coinOffer'
    u.counts[k]=(u.counts[k]||0)+1
   }
   u.recent.push([ms,chapter,name,detail])
   if(u.recent.length>30)u.recent.shift()
   if(ms>=u.last){u.last=ms;u.build=build;u.chapter=chapter}
   r.last=Math.max(r.last,ms)
   if(name==='story_start'){r.opens++;if(d>=since)u.week++}
   if(name==='chapter_watch')r.watch=Math.max(r.watch,Number(detail.slice(1)))
   if(name==='choice_select'){u.choices++;if(r.picks.length<60)r.picks.push(chapter+'-'+detail)}
   // film_result is also accompanied by turn_complete/cloud. Count just the result.
   if(name==='chat_send'||name==='film_send'){u.interactions++;r.chats++}
   if(name==='film_result'||name==='chat_result'||(name==='turn_complete'&&detail!=='cloud')){
    r.replies=(r.replies||0)+1;u.counts.replies=(u.counts.replies||0)+1
   }
   if(name==='film_fail'||name==='turn_fail')r.failures=(r.failures||0)+1
   if(name==='ending_view'){r.ends++;u.lastEnding=ms}
   users.set(id,u)
  }
 }
 return [...users.values()].sort((a,b)=>b.last-a.last)
}

export function validSignal(b){
 if(!b.installation||!validInstall(b)||Object.keys(b).length!==5)return false
 const x=b.detail
 if(b.name==='funnel')return ['reward','item','pass'].includes(x)
 if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).length!==4)return false
 const matches=(v,re)=>typeof v==='string'&&re.test(v)
 if(b.name==='device')return matches(x.model,/^(?:(?:iPhone|iPad)\d{1,2},\d{1,2}|other)$/)&&matches(x.os,/^\d{1,2}\.\d{1,2}\.\d{1,2}$/)&&matches(x.region,/^(?:[A-Z]{2}|\d{3})$/)&&matches(x.language,/^[a-z]{2,3}$/)
 return b.name==='depth'&&matches(x.clip,/^(?:[1-5]|6[ABC])(?:-[ABC]|-end)?$/)&&x.clip.split('-')[0]===b.chapter
  &&Number.isInteger(x.position)&&x.position>=0&&x.position<=86400&&Number.isInteger(x.ms)&&x.ms>=0&&x.ms<=17000
  &&['tick','exit','clip','pause','finish','skip','panel'].includes(x.reason)
}

function observe(u,c,r,ms,name,chapter,x){
 if(name==='device')u.device=x
 if(name==='depth'){
  c.ms=(c.ms||0)+x.ms
  r.ms=(r.ms||0)+x.ms
  u.ms=(u.ms||0)+x.ms
  u.checkpoint={...x,at:ms}
  if(['exit','pause','panel','skip'].includes(x.reason))u.stop=u.checkpoint
  if(x.ms)c.started=Math.min(c.started??ms,ms)
  if(x.reason==='skip')c.skips=(c.skips||0)+1
  if(x.reason==='finish'&&c.ms)c.finished=true
 }
 if(name==='funnel'){
  if(x==='reward')u.ad=Math.min(u.ad??ms,ms)
  else u.paid=Math.min(u.paid??ms,ms)
  if(x==='pass')u.pass=Math.min(u.pass??ms,ms)
 }
}
