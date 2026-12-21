import {readdir,readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {createHash} from 'node:crypto'

const ref=value=>createHash('sha256').update('dv-admin:'+value).digest('hex').slice(0,16)
const stamp=ms=>new Date(ms).toISOString().slice(0,10)
export function summarize(rows,days,now=Date.now()){
 const cutoff=stamp(now-(days-1)*86400000)
 const daily=[],chapters={},details=[]
 for(const date of Object.keys(rows).sort().reverse()){
  if(date<cutoff||date>stamp(now))continue
  const row=rows[date], counts={date,attempts:row.attempts}
  for(const [key,n] of Object.entries(row.events)){
   const [name,chapter,detail]=key.split('/')
   if(!Number.isSafeInteger(n)||n<=0)continue
   const bucket=chapters[chapter]??={chapter}
   for(const obj of [counts,bucket]){
    obj[name]=(obj[name]||0)+n
    if(detail!=='none')obj[detail]=(obj[detail]||0)+n
   }
   details.push({date,name,chapter,detail,n})
  }
  daily.push(counts)
 }
 return {daily,chapters:Object.values(chapters),details}
}

export async function wallets(dir,now=Date.now()){
 const root=join(dir,'darkvow-wallet-v1')
 const names=await readdir(root).catch(e=>{if(e.code==='ENOENT')return [];throw e})
 const files=names.filter(f=>/^[0-9a-f]{64}\.json$/.test(f))
 const people=[]
 let failed=0
 async function worker(){
  while(files.length){
   const name=files.pop()
   try{
    const w=JSON.parse(await readFile(join(root,name),'utf8'))
    const orders=Object.entries(w.orders).map(([key,o])=>({
     id:ref(name+':'+key),product:o.product,revokedAt:o.revoked?o.refundStamp:undefined,points:o.points,start:o.start,end:o.end,
     state:o.revoked?'已撤销':o.upgraded?'已升级':o.start>now?'待生效':o.end&&o.end<=now?'已到期':'有效'
    })).sort((a,b)=>b.start-a.start)
    const active=orders.find(o=>o.state==='有效'&&o.product.startsWith('pass_'))
    const spends=Object.values(w.spent)
    const spentDaily={}
    for(const time of spends){const day=stamp(time);spentDaily[day]=(spentDaily[day]||0)+1}
    const rewards=Object.entries(w.rewards).map(([day,r])=>({day:Number(day)*86400000,points:r.amount,order:ref(name+':'+r.id)}))
    people.push({id:ref(name),env:['Sandbox','Production'].includes(w.environment)?w.environment:'Unknown',
     balance:w.balance,spentDaily,spent:spends.length,lastSpend:spends.reduce((a,b)=>Math.max(a,b),0),
     plan:active?.product,expires:active?.end,orders,rewards,
     permanent:orders.some(o=>o.product==='unlock_endings'&&o.state==='有效')})
   }catch{failed++}
  }
 }
 await Promise.all(Array.from({length:4},worker))
 return {people:people.sort((a,b)=>Math.max(b.lastSpend,b.orders[0]?.start||0)-Math.max(a.lastSpend,a.orders[0]?.start||0)),failed}
}
