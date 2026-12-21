import {stamp,total,visitState,walletHistory,amount,retention} from './story-today.mjs'
const day=86400000
const ratio=(a,b)=>b?(100*a/b).toFixed(1)+'%':'—'
const cents=orders=>Math.round(Number(amount(orders).slice(1))*100)
export function segments(u,now){
 const gap=visitState(u,now).gap
 return {
  potential:!u.paid&&!!u.counts.paywall_view&&gap<7,
  engaged:u.ms>=600000||u.choices>=5||u.interactions>=5,
  risk:gap>=3&&gap<7&&!u.counts.ending_view,
  dormant:gap>=7,
  first:stamp(u.first)===stamp(now)
 }
}
export function valuable(p,now){
 return p.env==='Production'&&cents(p.orders.filter(o=>o.start<=now&&o.state!=='已撤销'))>=5000
}
export function audienceGroups(installs,people,now){
 const rows=installs.map(u=>segments(u,now))
 const formal=people.filter(p=>p.env==='Production')
 return [['高价值钱包',formal.filter(p=>valuable(p,now)).length,formal.length,'正式钱包累计估算 ≥ $50'],
 ...[['potential','潜在付费','7 天内活跃、见过付费页且窗口内未观察到购买'],['engaged','深度互动','观看 ≥ 10 分钟、选择 ≥ 5 次或发言 ≥ 5 次'],['risk','流失风险','3–6 天未回访且未见结局'],['dormant','沉默','至少 7 天未回访'],['first','今日首次记录','观察窗口内首次出现于今日']].map(([k,label,rule])=>[label,rows.filter(r=>r[k]).length,rows.length,rule])]
 .map(([name,n,d,rule])=>[name,d?n:'—',ratio(n,d),rule])
}
export function plotStats(details,installs,now){
 const picks={},roles={},ends={},stops={}
 for(const {name,chapter,detail,n} of details){
  if(name==='choice_select'){
   const row=picks[chapter]??={A:0,B:0,C:0}
   row[detail]+=n
  }
  if(['chat_open','chat_send'].includes(name)){
   const r=roles[detail]??={chat_open:0,chat_send:0}
   r[name]+=n
  }
  if(name==='ending_view')ends[chapter]=(ends[chapter]||0)+n
 }
 for(const u of installs){
  const x=u.checkpoint
  if(!x||x.reason==='finish'||x.reason==='skip'||now-u.last<day||u.last>x.at+60000||u.lastEnding>=x.at)continue
  const sec=Math.floor(x.position/15)*15
  const key=x.clip+' · '+sec+'–'+(sec+14)+' 秒'
  stops[key]=(stops[key]||0)+1
 }
 const ranked=obj=>Object.entries(obj).sort((a,b)=>b[1]-a[1])
 return {
  choices:Object.entries(picks).sort(([a],[b])=>a.localeCompare(b)).map(([k,r])=>{
   const n=r.A+r.B+r.C
   return [k,n,...Object.values(r).map(v=>ratio(v,n)),ranked(r).filter(([,v])=>v===Math.max(...Object.values(r))).map(([k])=>k).join('/')]
  }),
  roles:Object.entries(roles).sort((a,b)=>b[1].chat_send-a[1].chat_send).map(([k,r])=>[({lucas:'卢卡斯',dante:'但丁',vivian:'薇薇安'})[k],r.chat_open,r.chat_send]),
  endings:ranked(ends).map(([k,n])=>[k,n,ratio(n,total(Object.values(ends),x=>x))]),
  stops:ranked(stops).slice(0,10)
 }
}
export function cohorts(installs,now){
 const groups=new Map()
 for(const u of installs){
  const key=stamp(u.first)
  if(!groups.has(key))groups.set(key,[])
  groups.get(key).push(u)
 }
 return [...groups].sort(([a],[b])=>b.localeCompare(a)).map(([k,users])=>[k,users.length,...retention(users,now).map(([,n,b,r])=>n?r+' ('+b+'/'+n+')':'观察中')])
}
export function trade(people,days,now){
 const start=stamp(now-(days-1)*day)
 const rows=people.filter(p=>p.env==='Production').map(p=>p.orders.filter(o=>o.start<=now&&stamp(o.start)>=start))
 const kept=rows.map(xs=>xs.filter(o=>o.state!=='已撤销')).filter(xs=>xs.length)
 const all=kept.flat(),refunds=rows.flat().length-all.length
 return [kept.length,all.length,kept.filter(xs=>xs.length>=2).length,refunds,rows.length?amount(all):'—']
}
export function alerts({installs,people,failed,generatedAt:now},events){
 const out=[]
 const formal=people.filter(p=>p.env==='Production')
 const bad=formal.filter(p=>!walletHistory(p,now).matches).length
 if(failed||bad)out.push(['紧急','账本核对',failed+' 个读取失败，'+bad+' 个正式余额不符','核对订单与扣点明细'])
 const current=stamp(now),yesterday=stamp(now-day)
 const refunds=formal.flatMap(p=>p.orders).filter(o=>o.start<=now&&stamp(o.start)>=stamp(now-6*day))
 const revoked=refunds.filter(o=>o.state==='已撤销').length
 if(refunds.length>=10&&revoked/refunds.length>=.2)out.push(['关注','近 7 天撤销率',revoked+'/'+refunds.length,'检查退款原因和权益交付'])
 const revenue=d=>cents(formal.flatMap(p=>p.orders).filter(o=>o.state!=='已撤销'&&o.start<=now&&stamp(o.start)===d))
 const baseline=(fn,d)=>Array.from({length:7},(_,i)=>fn(stamp(Date.parse(d)-(i+1)*day))).filter(Number.isFinite)
 const avg=xs=>total(xs,n=>n)/xs.length
 const week=baseline(revenue,yesterday),past=avg(week)
 if(!failed&&week.filter(x=>x>0).length>=3&&past>=1000&&revenue(yesterday)<=past*.5)out.push(['关注','昨日付费估算下降','昨日 $'+(revenue(yesterday)/100).toFixed(2)+'，此前 7 天日均 $'+(past/100).toFixed(2),'检查付费页和订单回传'])
 for(const d of [current,yesterday]){
  const usage=events[d]?.costs||{}
  if(usage.other||Object.values(usage).some(r=>r.missing))out.push(['核对',d+' AI 费用不完整','缺用量或未知模型','核对供应商返回值'])
  const costs=date=>events[date]?.estimatedCost
  const prev=baseline(costs,d),value=costs(d)
  if(prev.length>=3&&value>=.1&&Math.round(value*1e6)>=Math.round(2*avg(prev)*1e6))out.push(['关注',d+' AI 成本升高','$'+value.toFixed(3)+'，基准 $'+avg(prev).toFixed(3),'检查请求量、重试及长对话'])
  const r=events[d]?.events||{}
  const sum=prefix=>total(Object.entries(r),([k,v])=>k.startsWith(prefix+'/')?v:0)
  const fails=sum('film_fail'),sent=sum('film_send')
  if(sent>=10&&fails/sent>=.2)out.push(['关注',d+' 剧情追问失败',fails+'/'+sent,'检查模型及服务限制'])
 }
 const chapters={}
 for(const u of installs)for(const [k,c] of Object.entries(u.chapters)){
  if(!c.ms||c.started>now-day)continue
  const r=chapters[k]??={n:0,f:0}
  r.n++
  if(c.finished)r.f++
 }
 for(const [k,r] of Object.entries(chapters))if(r.n>=20&&r.f/r.n<.4)out.push(['关注','第 '+k+' 章完播偏低',r.f+'/'+r.n,'检查停留片段及选择门槛'])
 return out
}

export function googleTrade(business){
 const [active,payers,revenue]=business?.purchase||[]
 const [cost,roas]=business?.ads||[]
 const conflict=revenue>0&&(!payers||!active)
 const money=n=>Number.isFinite(n)?'$'+n.toFixed(2):'—'
 return {conflict,row:[active??'—',payers??'—',conflict?'待核对':money(revenue),
  !conflict&&active?money(revenue/active):'—',!conflict&&payers?money(revenue/payers):'—',
  cost>0?money(cost):cost===0?'暂无正成本数据':'不可用',!conflict&&cost>0?(100*roas).toFixed(1)+'%':'—']}
}
