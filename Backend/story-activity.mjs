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
export async function expireInstalls(dir,t=Date.now()){
 for(const file of await files(dir))if(file.slice(0,10)<cutoff(t))await unlink(join(root(dir),file))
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
   const u=users.get(id)??{id,first:ms,last:0,days:{},week:0,choices:0,interactions:0}
   const r=u.days[d]??={opens:0,watch:0,picks:[],chats:0,ends:0,last:0}
   if(ms>=u.last){u.last=ms;u.build=build;u.chapter=chapter}
   r.last=Math.max(r.last,ms)
   if(name==='story_start'){r.opens++;if(d>=since)u.week++}
   if(name==='chapter_watch')r.watch=Math.max(r.watch,Number(detail.slice(1)))
   if(name==='choice_select'){u.choices++;if(r.picks.length<60)r.picks.push(chapter+'-'+detail)}
   if(['chat_send','film_send','turn_complete'].includes(name)){u.interactions++;r.chats++}
   if(name==='ending_view')r.ends++
   users.set(id,u)
  }
 }
 return [...users.values()].sort((a,b)=>b.last-a.last)
}
