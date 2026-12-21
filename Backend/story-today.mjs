const usd={pass_weekly:1499,pass_monthly:3399,pass_yearly:14999,unlock_endings:299,points_200:599,points_1200:2199,points_9000:14999,member_200:479,member_1200:1499,member_9000:10499}
export const stamp=n=>new Date(n).toISOString().slice(0,10)
export const envName=v=>({Production:'正式',Sandbox:'沙盒',Unknown:'历史待确认'})[v]||'待确认'
export const total=(xs,fn)=>xs.reduce((a,b)=>a+fn(b),0)
export function todayStats({generatedAt:now,daily,people,installs,failed}){
 const today=stamp(now),r=daily.find(x=>x.date===today)||{}
 const same=n=>n&&stamp(n)===today
 const formal=people.filter(p=>p.env==='Production')
 const orders=formal.flatMap(p=>p.orders.map(o=>({...o,user:p.id})))
 const newOrders=orders.filter(o=>same(o.start)&&o.state!=='已撤销')
 const passes=newOrders.filter(o=>o.product.startsWith('pass_'))
 const packs=newOrders.filter(o=>/^(points|member)_/.test(o.product))
 const amount=xs=>xs.every(o=>Object.hasOwn(usd,o.product))?'$'+(total(xs,o=>usd[o.product]*(/^(points|member)_/.test(o.product)&&o.points?o.points/Number(o.product.split('_')[1]):1))/100).toFixed(2):'—'
 const count=fn=>installs.length?installs.filter(fn).length:'—'
 const readers=[
 ['首次记录安装',count(u=>same(u.first))],['今日活跃安装',count(u=>same(u.last))],['近 5 分钟活跃',count(u=>u.last>=now-300000)],
 ['做出选择的安装',count(u=>u.days[today]?.picks.length)],['有互动的安装',count(u=>u.days[today]?.chats)],['到达结局的安装',count(u=>u.days[today]?.ends)]]
 const events=[['进入剧情',r.story_start],['章节开始',r.chapter_start],['观看满 10 秒',r.s10],['观看满 30 秒',r.s30],['观看满 60 秒',r.s60],
 ['展示选择',r.choice_view],['确认选择',r.choice_select],['重选与回看',r.rewind],['到达结局',r.ending_view],['切换字幕',r.subtitle_change],
 ['打开对话',r.chat_open],['发送消息',r.chat_send],['剧情追问',r.film_send],['追问成功',r.film_result],['追问失败',r.film_fail],['对话完成',r.turn_complete],['对话失败',r.turn_fail],['云端尝试',r.attempts],['付费页展示',r.paywall_view]]
 const business=[['当前会员',formal.filter(p=>p.plan).length],['订阅含续期人数',new Set(passes.map(o=>o.user)).size],['订阅订单',passes.length],['充值订单',packs.length],['充值估算 USD',amount(packs)],['结局购买',newOrders.filter(o=>o.product==='unlock_endings').length],['交易总估算 USD',amount(newOrders)],['撤销记录',orders.filter(o=>same(o.revokedAt)).length],['点数消耗',total(formal,p=>p.spentDaily[today]||0)],['奖励点数',total(formal,p=>total(p.rewards,x=>same(x.day)?x.points:0))]]
 return {readers,events:events.map(([k,v])=>[k,v||0]),business:failed?business.map(([k])=>[k,'—']):business}
}
