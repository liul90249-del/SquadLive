import {createHash} from 'node:crypto'
import {mkdir,readFile,writeFile,rename} from 'node:fs/promises'
import {join} from 'node:path'
import {Environment,SignedDataVerifier} from '@apple/app-store-server-library'
const bundle='com.liul.storychat', appId=6847936863
const plans={pass_weekly:[800,30,6],pass_monthly:[2400,40,29],pass_yearly:[10000,50,364]}
const day=t=>Math.floor(t/86400000)
const hash=value=>createHash('sha256').update(value).digest('hex')
const deny=(status,error)=>({status,body:{error}})
const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
const numeric=x=>typeof x==='string' && /^\d{1,32}$/.test(x)
const signed=x=>typeof x==='string'&&x.length<30000&&x.split('.').length===3
export function appleWalletProof(){
 let roots
 return async ({proof,receipt,environment,notification})=>{
  if(![Environment.SANDBOX,Environment.PRODUCTION].includes(environment))throw Error()
  roots??=await Promise.all(['AppleIncRootCertificate','AppleRootCA-G2','AppleRootCA-G3'].map(n=>readFile(new URL('./certs/'+n+'.cer',import.meta.url))))
  const verifier=new SignedDataVerifier(roots,true,environment,bundle,appId)
  let event, signedAt
  if(notification){
   const n=await verifier.verifyAndDecodeNotification(notification)
   if(n.notificationType==='TEST')return {test:true}
   if(!n.data?.signedTransactionInfo)return {skip:true}
   event=n.notificationType; signedAt=n.signedDate
   receipt=n.data.signedTransactionInfo
  }
  const tx=receipt?await verifier.verifyAndDecodeTransaction(receipt):null
  const identity=notification?tx:await verifier.verifyAndDecodeAppTransaction(proof)
  if(!numeric(identity?.appTransactionId)||identity.bundleId!==bundle)throw Error()
  if(tx&&(tx.bundleId!==bundle||tx.environment!==environment||tx.appTransactionId!==identity.appTransactionId))throw Error()
  return {environment,owner:hash(bundle+'|'+environment+'|'+identity.appTransactionId),tx,event,signedAt}
 }
}
export function storyWallet(dir,verify=appleWalletProof(),clock=Date.now,pool=null){
 const root=join(dir,'darkvow-wallet-v1')
 let queue=Promise.resolve()
 async function commit(b,{owner,tx,event,signedAt,environment},notice){
  const file=join(root,owner+'.json')
  let w
  try{w=JSON.parse(await readFile(file,'utf8'))}catch(e){
   if(e.code!=='ENOENT')throw e
   w={balance:3,version:0,orders:{},spent:{},rewards:{}}
  }
  let dirty=!w.version
  // Only use the environment from the Apple-verified proof. Never infer legacy rows.
  if(environment && !w.environment){w.environment=environment;dirty=true}
  const now=clock(),today=day(now)
  if(tx){
   const id=tx.transactionId,product=tx.productId
   const plan=Object.hasOwn(plans,product)?plans[product]:null
   const pack=/^(points|member)_(200|1200|9000)$/.exec(product)
   if(!numeric(id)||(!plan&&!pack&&product!=='unlock_endings')||!Number.isSafeInteger(tx.purchaseDate)||tx.purchaseDate>now+300000)return deny(422,'invalid order')
   if(plan&&(!Number.isSafeInteger(tx.expiresDate)||tx.expiresDate<=tx.purchaseDate))return deny(422,'invalid period')
   const qty=tx.quantity??1
   if(!Number.isInteger(qty)||qty<1||qty>10)return deny(422,'invalid quantity')
   let o=w.orders[id]
   if(o&&o.product!==product)return deny(409,'order mismatch')
   if(!o){
    const points=plan?plan[0]:pack?Number(pack[2])*qty:0
    o=w.orders[id]={product,points,start:tx.purchaseDate,end:tx.expiresDate||0}
    w.balance+=points
    dirty=true
   }
   const reversal=notice&&event==='REFUND_REVERSED'&&Number.isSafeInteger(signedAt)
   const stamp=notice?signedAt:tx.signedDate
   const when=Number.isSafeInteger(stamp)?stamp:tx.revocationDate
   if((reversal||tx.revocationDate)&&when>(o.refundStamp||0)){
    const revoke=!reversal
    if(!!o.revoked!==revoke){
     let amount=o.points
     for(const reward of Object.values(w.rewards))if(reward.id===id)amount+=reward.amount
     w.balance+=revoke?-amount:amount
    }
    o.revoked=revoke
    o.refundStamp=when
    dirty=true
   }
   if(tx.isUpgraded&&!o.upgraded){o.upgraded=true;dirty=true}
  }
  const active=Object.entries(w.orders).filter(([,o])=>!o.revoked&&!o.upgraded&&o.start<=now&&o.end>now&&Object.hasOwn(plans,o.product)).sort((a,b)=>b[1].start-a[1].start)[0]
  if(!notice&&active){
   const [id,o]=active,[,amount,limit]=plans[o.product],age=today-day(o.start)
   if(age>0&&age<=limit&&!w.rewards[today]){
    w.rewards[today]={id,amount}
    w.balance+=amount;dirty=true
   }
  }
  if(b.memberOffer && !['pass_monthly','pass_yearly'].includes(active?.[1].product))return deny(403,'membership required')
  if(b.operation){
   const op=b.operation.toLowerCase()
   if(!w.spent[op]){
    if(w.balance<1)return deny(409,'insufficient points')
    w.spent[op]=now;w.balance--;dirty=true
   }
  }
  if(dirty){
   w.version++
   await mkdir(root,{recursive:true})
   await writeFile(file+'.tmp',JSON.stringify(w),{mode:0o600,flush:true})
   await rename(file+'.tmp',file)
  }
  const paid=pool&&!notice&&b.ticket==='v1'&&b.environment==='Production'&&w.balance>0&&
    Object.values(w.orders).some(o=>!o.revoked&&(o.points>0||o.product==='unlock_endings'))
  const access=paid?{priorityTicket:pool.issue()}:{}
  return {status:200,body:notice?{ok:true}:{...access,owner,balance:Math.max(0,w.balance),version:w.version,rewarded:!!w.rewards[today],plan:active?.[1].product??null,permanent:Object.values(w.orders).some(o=>o.product==='unlock_endings'&&!o.revoked)}}
 }
 return async (b,notice=false)=>{
  if(!b||typeof b!=='object')return deny(400,'invalid request')
  let input
  if(notice){
   if(!signed(b.signedPayload))return deny(400,'missing notification')
   input={notification:b.signedPayload,environment:b.environment}
  }else{
   if(!signed(b.proof)||(b.receipt!==undefined&&!signed(b.receipt))||(b.operation!==undefined&&(typeof b.operation!=='string'||!uuid.test(b.operation)||b.receipt)))return deny(400,'invalid wallet request')
   input={proof:b.proof,receipt:b.receipt,environment:b.environment}
  }
  let verified
  try{verified=await verify(input)}catch{return deny(401,'Apple verification failed')}
  if(notice&&(verified.test||verified.skip))return {status:200,body:{ok:true}}
  if(!/^[a-f0-9]{64}$/.test(verified.owner)||Boolean(input.receipt)!==Boolean(verified.tx)&&!notice)return deny(401,'invalid proof')
  const job=queue.then(()=>commit(notice?{}:b,verified,notice))
  queue=job.catch(()=>{})
  return job
 }
}
