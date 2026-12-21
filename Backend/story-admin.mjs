import {todayStats,stamp,envName,total} from './story-today.mjs'
const $=id=>document.getElementById('dv'+id)
const date=n=>n?new Date(n).toISOString().slice(0,16).replace('T',' '):'—'
const product=k=>({pass_weekly:'周卡',pass_monthly:'月卡',pass_yearly:'年卡',unlock_endings:'永久结局'})[k]||k||'—'
const names={story_start:'进入剧情',chapter_start:'章节开始',choice_view:'选择页',choice_select:'选择',ending_view:'结局',rewind:'回看',chapter_watch:'观看时长',chat_open:'打开对话',chat_send:'发言',chat_result:'回复',turn_complete:'完成对话',turn_fail:'对话失败',film_send:'剧情追问',film_result:'追问成功',film_fail:'追问失败',scene_start:'场景',paywall_view:'付费页',subtitle_change:'字幕切换',demo_unlock:'演示解锁'}
const ids=['Clock','Audience','Today','Business','Readers','Installs','Activity','Cards','Daily','Chapters','Events','List','Person','Scope','Sales','Totals','Google']
let refreshTimer
export async function loadStory({api,escapeHTML:e,table,metricCard,current}){
 clearTimeout(refreshTimer)
 const days=$('Days').value
 for(const id of ids) $(id).replaceChildren()
 $('Find').oninput=$('Installs').onclick=null
 $('Search').oninput=$('Env').onchange=$('List').onclick=null
 $('Status').textContent='正在读取短剧事件和账本…'
 const grid=(headers,rows)=>table(headers.split('|'),rows.map(row=>'<tr>'+row.map(v=>'<td>'+e(v)+'</td>').join('')+'</tr>'))
 const cards=(rows,left,right)=>rows.map(([a,b,c])=>metricCard(a,b,c,a+' · '+left+' / '+right,left,right)).join('')
 $('Google').textContent='正在读取独立 GA4 媒体资源…'
 async function google(){
  const g=await api('/v1/admin/products/storychat/analytics?days='+days).catch(()=>null)
  if(!current())return
  const link='<a href="https://console.firebase.google.com/project/mafia-choice-dark-vow/analytics/app/ios:com.liul.storychat/streamview" target="_blank" rel="noopener">打开 Firebase 实时报告 ↗</a>'
  if(g?.status!=='ready'){
   const reason=g?.status==='forbidden'?'Google 拒绝读取（403），请核对媒体资源 570202695 的查看权限及 Analytics Data API。':g?.status==='not_configured'?'尚未配置可用的 GA4 服务账号。':'Google 报表暂时不可用，请稍后刷新。'
   $('Google').innerHTML=link+'<p>'+reason+' 自建统计独立运行。</p>'+(g?.viewer?'<p>服务账号 '+e(g.viewer)+'</p>':'');return
  }
  const latest=g.daily.find(r=>r.date===new Intl.DateTimeFormat('sv-SE',{timeZone:g.timeZone||'UTC'}).format(new Date()))
  $('Audience').innerHTML='<h3>Google Analytics · 今日</h3><p class="sub">'+e(g.timeZone)+' · Google 报表可能延迟，缺少当日行时不显示为零。含测试流量。</p><div class="cards">'+[['新增用户',latest?.newUsers],['活跃用户',latest?.activeUsers],['会话',latest?.sessions]].map(([k,v])=>metricCard(k,v??'—',null,'Google Analytics 资源时区','今日','')).join('')+'</div>'
  $('Google').innerHTML=link+'<p class="sub">'+e(g.timeZone)+' · 含测试流量，不与自建事件相加。'+(g.limited?'Google 已限制部分数据。':'')+'</p>'+
   grid('统计期|活跃用户|新增用户|会话',[[days+' 天',g.audience.activeUsers,g.audience.newUsers,g.audience.sessions],...g.daily.map(r=>[r.date,r.activeUsers,r.newUsers,r.sessions])])+
   grid('事件|次数|用户数',g.eventRows.map(r=>[r.name,r.eventCount,r.totalUsers]))+
   grid('版本|设备类型|活跃用户|会话',g.versions.map(r=>[r.version,r.device,r.activeUsers,r.sessions]))+
   grid('国家或地区|城市|活跃用户',g.regions.map(r=>[r.country,r.city,r.activeUsers]))
 }
 google().catch(()=>{if(current())$('Google').textContent='Google 报表解析失败'})
 const data=await api('/v1/admin/products/storychat/operations?days='+days)
 if(!current())return
 const {daily,chapters,details,people,failed,generatedAt,installs}=data
 const today=stamp(generatedAt),week=stamp(generatedAt-6*86400000)
 function paintToday(snapshot){
 const stats=todayStats(snapshot)
 const generatedAt=snapshot.generatedAt, today=stamp(generatedAt)
 const group=xs=>xs.map(([label,value])=>metricCard(label,e(String(value)),null,label,'','')).join('')
 $('Clock').textContent=today+'（UTC） · 北京时间 08:00 换日 · 更新于 '+new Date(generatedAt).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})+'（北京时间） · 剧情含测试流量 · 当前页可见时每 30 秒更新自建今日指标'
 $('Today').innerHTML=group(stats.events)
 $('Business').innerHTML=group(stats.business)
 $('Readers').innerHTML=group(stats.readers)
 }
 paintToday(data)
 async function tick(){
  if(!current())return
  if(!document.hidden&&$('Head').getBoundingClientRect().bottom>0){
   try{
    const fresh=await api('/v1/admin/products/storychat/operations?days=1')
    if(current())paintToday(fresh)
   }catch{if(current())$('Clock').textContent='自动刷新失败，保留上次结果，请手动刷新。'}
  }
  if(current())refreshTimer=setTimeout(tick,30000)
 }
 refreshTimer=setTimeout(tick,30000)
 function showInstalls(){
  if(!current())return
  const q=$('Find').value.toLowerCase().trim()
  const matches=installs.filter(u=>[u.id,u.build,u.chapter].some(v=>v.toLowerCase().includes(q)))
  $('Installs').innerHTML=table(['安装编号','构建','最近章节','近 7 日进入','选择','互动事件','活跃天数','首次记录 UTC','最近活跃 UTC'],matches.map(u=>'<tr><td><button data-install="'+e(u.id)+'">'+e(u.id)+'</button></td>'+[u.build,u.chapter,u.week,u.choices,u.interactions,Object.keys(u.days).length,date(u.first),date(u.last)].map(v=>'<td>'+e(v)+'</td>').join('')+'</tr>'),installs.length?'没有匹配的安装':'尚无新版安装记录。Build 88 仅上报匿名次数。')
  $('Activity').replaceChildren()
  $('Installs').onclick=ev=>{
   const u=matches.find(x=>x.id===ev.target.closest('[data-install]')?.dataset.install)
   if(!u||!current())return
   $('Activity').innerHTML='<h3>安装 '+e(u.id)+' · 最近 90 天</h3>'+grid('日期|进入|最高观看档位|选择路径（前 60 次）|互动事件|结局|最近活跃 UTC',Object.entries(u.days).reverse().map(([d,r])=>[d,r.opens,r.watch?r.watch+' 秒':'—',r.picks.join(' → ')||'—',r.chats,r.ends,date(r.last)]))
   $('Activity').scrollIntoView({block:'nearest'})
  }
 }
 $('Find').oninput=showInstalls
 showInstalls()
 $('Status').textContent='按 UTC 汇总已同意用户的事件次数，含测试流量，不按用户去重。云端请求含尝试。更新于 '+date(Date.now())+' UTC'
 const v=(r,k)=>r[k]||0
 const sum=(rows,k)=>rows.reduce((s,r)=>s+v(r,k),0)
 $('Cards').innerHTML=cards([['进入剧情','story_start'],['观看满 60 秒','s60'],['做出选择','choice_select'],['到达结局','ending_view'],['云端请求','attempts'],['付费页展示','paywall_view']].map(([a,k])=>[a,sum(daily,k),v(daily.find(r=>r.date===today)||{},k)]),days+' 天','今日')
 $('Daily').innerHTML=grid('日期|进入剧情|章节开始|10 秒|30 秒|60 秒|选择页|已选择|结局|云端请求|付费页',daily.map(r=>[r.date,...'story_start chapter_start s10 s30 s60 choice_view choice_select ending_view attempts paywall_view'.split(' ').map(k=>v(r,k))]))
 $('Chapters').innerHTML=grid('章节|开始|选择页|A|B|C|追问|追问失败|完成对话|结局',chapters.map(r=>[r.chapter,...'chapter_start choice_view A B C film_send film_fail turn_complete ending_view'.split(' ').map(k=>v(r,k))]))
 $('Events').innerHTML=grid('日期|章节|事件|分类|次数',details.map(r=>[r.date,r.chapter,names[r.name]||r.name,r.detail,r.n]))
 const sales=rows=>grid('购买 UTC|环境|钱包编号|订单编号|商品|入账点数|期限 UTC|状态',rows.map(o=>[date(o.start),envName(o.env),o.user,o.id,product(o.product),o.points,date(o.end),o.state]))
 function show(){
  if(!current())return
  const q=$('Search').value.trim().toLowerCase()
  const rows=people.filter(p=>($('Env').value==='All'||p.env===$('Env').value)&&(!q||p.id.includes(q)||p.orders.some(o=>o.id.includes(q))))
  const orders=rows.flatMap(p=>p.orders.map(o=>({...o,env:p.env,user:p.id}))).sort((a,b)=>b.start-a.start)
  $('Scope').textContent=['Production','Sandbox','Unknown'].map((env,i)=>['正式','沙盒','历史待确认'][i]+' '+people.filter(r=>r.env===env).length).join(' · ')+'。仅含 Apple 已验证钱包，非安装人数。编号已脱敏，无法对应匿名观看轨迹。'+(failed?'读取失败 '+failed+' 份，结果不完整。':'')
  $('Totals').innerHTML=metricCard('钱包',rows.length,rows.filter(p=>p.plan).length,'仅当前筛选范围内的验证钱包','总数','有效订阅')+
   metricCard('交易',orders.length,orders.filter(o=>o.state==='已撤销').length,'包含已结束的历史交易','总数','已撤销')+
   metricCard('点数',rows.reduce((a,p)=>a+Math.max(0,p.balance),0),sum(rows,'spent'),'账本余额与累计扣点','可用','累计消耗')
  $('List').innerHTML=table(['钱包编号 · 查看详情','环境','可用点数','今日扣点','近 7 日扣点','累计消耗','最近扣点 UTC','会员','到期 UTC','永久结局','交易'],rows.map(p=>'<tr><td><button type="button" data-wallet="'+e(p.id)+'">'+e(p.id)+'</button></td>'+[envName(p.env),Math.max(0,p.balance),p.spentDaily[today]||0,total(Object.entries(p.spentDaily),([d,n])=>d>=week?n:0),p.spent,date(p.lastSpend),product(p.plan),date(p.expires),p.permanent?'是':'否',p.orders.length].map(x=>'<td>'+e(x)+'</td>').join('')+'</tr>'))
  $('Sales').innerHTML=sales(orders)
  $('Person').replaceChildren()
  $('List').onclick=ev=>{
   const p=rows.find(x=>x.id===ev.target.closest('[data-wallet]')?.dataset.wallet)
   if(!p||!current())return
   $('Person').innerHTML='<h3>钱包 '+e(p.id)+' · 账面余额 '+e(p.balance)+'</h3><h4>交易记录</h4>'+sales(p.orders.map(o=>({...o,env:p.env,user:p.id})))+'<h4>每日扣点</h4>'+grid('消耗日期 UTC|扣点数',Object.entries(p.spentDaily||{}).sort().reverse())+'<h4>每日奖励</h4>'+grid('每日奖励 UTC|原始赠点|关联订单',p.rewards.map(r=>[date(r.day).slice(0,10),r.points,r.order]))
   $('Person').scrollIntoView({block:'nearest'})
  }
 }
 $('Search').oninput=$('Env').onchange=show
 show()
}
