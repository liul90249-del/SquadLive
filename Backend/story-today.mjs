const usd={pass_weekly:1499,pass_monthly:3399,pass_yearly:14999,unlock_endings:299,points_200:599,points_1200:2199,points_9000:14999,member_200:479,member_1200:1499,member_9000:10499}
export const stamp=n=>new Date(n).toISOString().slice(0,10)
export const envName=v=>({Production:'正式',Sandbox:'沙盒',Unknown:'历史待确认'})[v]||'待确认'
export const total=(xs,fn)=>xs.reduce((a,b)=>a+fn(b),0)
export const amount=xs=>xs.every(o=>Object.hasOwn(usd,o.product))?'$'+(total(xs,o=>usd[o.product]*(/^(points|member)_/.test(o.product)&&o.points?o.points/Number(o.product.split('_')[1]):1))/100).toFixed(2):'—'
export function todayStats({generatedAt:now,daily,people,installs,failed}){
 const today=stamp(now),r=daily.find(x=>x.date===today)||{}
 const same=n=>n&&stamp(n)===today
 const formal=people.filter(p=>p.env==='Production')
 const orders=formal.flatMap(p=>p.orders.map(o=>({...o,user:p.id})))
 const newOrders=orders.filter(o=>same(o.start)&&o.state!=='已撤销')
 const passes=newOrders.filter(o=>o.product.startsWith('pass_'))
 const packs=newOrders.filter(o=>/^(points|member)_/.test(o.product))
 const count=fn=>installs.length?installs.filter(fn).length:'—'
 const readers=[
 ['首次记录安装',count(u=>same(u.first))],['今日活跃安装',count(u=>same(u.last))],['近 5 分钟活跃',count(u=>u.last>=now-300000)],
 ['做出选择的安装',count(u=>u.days[today]?.picks.length)],['有发送的安装',count(u=>u.days[today]?.chats)],['到达结局的安装',count(u=>u.days[today]?.ends)]]
 const events=[['进入剧情',r.story_start],['章节开始',r.chapter_start],['观看满 10 秒',r.s10],['观看满 30 秒',r.s30],['观看满 60 秒',r.s60],
 ['展示选择',r.choice_view],['确认选择',r.choice_select],['重选与回看',r.rewind],['到达结局',r.ending_view],['切换字幕',r.subtitle_change],
 ['打开对话',r.chat_open],['发送消息',r.chat_send],['剧情追问',r.film_send],['追问成功',r.film_result],['追问失败',r.film_fail],['对话完成',r.turn_complete],['对话失败',r.turn_fail],['云端尝试',r.attempts],['付费页展示',r.paywall_view]]
 const business=[['当前会员',formal.filter(p=>p.plan).length],['订阅含续期人数',new Set(passes.map(o=>o.user)).size],['订阅订单',passes.length],['充值订单',packs.length],['充值估算 USD',amount(packs)],['结局购买',newOrders.filter(o=>o.product==='unlock_endings').length],['交易总估算 USD',amount(newOrders)],['撤销记录',orders.filter(o=>same(o.revokedAt)).length],['点数消耗',total(formal,p=>p.spentDaily[today]||0)],['奖励点数',total(formal,p=>total(p.rewards,x=>same(x.day)?x.points:0))]]
 return {readers,events:events.map(([k,v])=>[k,v||0]),business:failed?business.map(([k])=>[k,'—']):business}
}

const day=86400000
export function walletHistory(p,now){
 const bought=p.orders.filter(o=>o.start<=now).sort((a,b)=>a.start-b.start)
 const kept=bought.filter(o=>o.state!=='已撤销')
 const refunds=bought.filter(o=>o.state==='已撤销')
 const passes=kept.filter(o=>o.product.startsWith('pass_'))
 const canceled=new Set(refunds.map(o=>o.id))
 const rewards=p.rewards.filter(r=>!canceled.has(r.order))
 const netCredits=total(kept,o=>o.points)+total(rewards,r=>r.points)
 const days=Object.entries(p.spentDaily)
 const last=Math.max(bought.at(-1)?.start||0,p.lastSpend,...p.rewards.map(r=>r.day),...refunds.map(o=>o.revokedAt||0))
 const stage=p.plan?'会员有效':passes.length?'曾订阅':kept.length?'单次商品':refunds.length?'仅有撤销':'无订单'
 return {stage,first:bought[0]?.start,recent:bought.at(-1)?.start,last,
  lifetime:p.env==='Production'?amount(kept):'—',
  spent30:total(days,([d,n])=>d>=stamp(now-29*day)?n:0),spendDays:days.length,
  valid:kept.length,refunds:refunds.length,passes:passes.length,
  packs:kept.filter(o=>/^(points|member)_/.test(o.product)).length,
  credit:total(kept,o=>o.points),reward:total(rewards,r=>r.amount??r.points),
  reversed:total(refunds,o=>o.points)+total(p.rewards,r=>canceled.has(r.order)?r.points:0),
  matches:3+netCredits-p.spent===p.balance}
}
export function visitState(user,now){
 const gap=(Date.parse(stamp(now))-Date.parse(stamp(user.last)))/day
 const activeDays=Object.keys(user.days)
 const revisit=n=>{
  const target=stamp(user.first+n*day)
  if(target>stamp(now))return '未到期'
  if(user.days[target])return '已回访'
  return target===stamp(now)?'观察中':'未回访'
 }
 return {label:gap===0?'今日活跃':gap<7?'近 7 天活跃':gap<30?'7–29 天未活跃':'30 天以上未活跃',
  gap,weekDays:activeDays.filter(d=>d>=stamp(now-6*day)).length,
  monthDays:activeDays.filter(d=>d>=stamp(now-29*day)).length,
  returns:[1,3,7,30].map(revisit)}
}
export function retention(users,now){
 return [1,3,7,30].map((n,i)=>{
  const ready=users.filter(u=>stamp(u.first+n*day)<stamp(now))
  const back=ready.filter(u=>visitState(u,now).returns[i]==='已回访').length
  return ['第 '+n+' 天',ready.length,back,ready.length?(back*100/ready.length).toFixed(1)+'%':'—']
 })
}

export function valueStats(people,now){
 const wallets=people.filter(p=>p.env==='Production')
 const orders=wallets.map(p=>p.orders.filter(o=>o.start<=now&&o.state!=='已撤销'))
 const payers=orders.filter(xs=>xs.length).length
 const gross=amount(orders.flat())
 const avg=n=>n&&gross!=='—'?'$'+(Number(gross.slice(1))/n).toFixed(2):'—'
 return [wallets.length,payers,wallets.length?gross:'—',avg(wallets.length),avg(payers)]
}
export function viewingStats(installs){
 const minutes=n=>n==null?'—':(n/60000).toFixed(2)
 const rate=(n,d)=>d?(100*n/d).toFixed(1)+'%':'—'
 const paid=installs.filter(u=>u.paid)
 const eligible=installs.filter(u=>u.ad&&(!u.pass||u.ad<u.pass))
 const converted=eligible.filter(u=>u.pass)
 const watched=installs.filter(u=>u.ms)
 const chapters=[...new Set(watched.flatMap(u=>Object.keys(u.chapters)))].sort().map(k=>{
  const rows=watched.map(u=>u.chapters[k]).filter(c=>c?.ms)
  const finished=rows.filter(c=>c.finished).length
  return [k,rows.length,minutes(total(rows,c=>c.ms)),finished,rate(finished,rows.length),total(rows,c=>c.skips||0)]
 }).filter(row=>row[1])
 return {chapters,summary:[watched.length,watched.length?minutes(total(watched,u=>u.ms)):'—',paid.length,
 paid.length?minutes(total(paid,u=>u.paid-u.first)/paid.length):'—',eligible.length,converted.length,rate(converted.length,eligible.length)]}
}
