import {googleTrade,audienceGroups,segments,valuable,plotStats,cohorts,trade} from './story-insights.mjs'
import {valueStats,viewingStats,walletHistory,visitState,retention,todayStats,stamp,envName,total} from './story-today.mjs'
const $=id=>document.getElementById('dv'+id)
const date=n=>n?new Date(n).toISOString().slice(0,16).replace('T',' '):'—'
const product=k=>({pass_weekly:'周卡',pass_monthly:'月卡',pass_yearly:'年卡',unlock_endings:'永久结局'})[k]||k||'—'
const names={story_start:'进入剧情',chapter_start:'章节开始',choice_view:'选择页',choice_select:'选择',ending_view:'结局',rewind:'回看',chapter_watch:'观看时长',chat_open:'打开对话',chat_send:'发言',chat_result:'回复',turn_complete:'完成对话',turn_fail:'对话失败',film_send:'剧情追问',film_result:'追问成功',film_fail:'追问失败',scene_start:'场景',paywall_view:'付费页',subtitle_change:'字幕切换',demo_unlock:'演示解锁'}
const ids=['GoogleWarning','Alerts','Groups','Efficiency','Revenue','Paths','Checks','Growth','Retention','Clock','Audience','Today','Business','Readers','Installs','Activity','Cards','Daily','Chapters','Events','List','Person','Scope','Sales','Totals','Google']
let refreshTimer
export async function loadStory({api,escapeHTML:e,table,metricCard,current}){
 clearTimeout(refreshTimer)
 $('Probe').onclick=async()=>{
   $('Probe').disabled=true
   $('ProbeStatus').textContent='正在检查…'
   try{
    const result=await api('/v1/admin/products/storychat/media-check')
    $('ProbeStatus').textContent=({ready:'私有签名通过，测试 MP4 可分段读取',disabled:'尚未配置只读凭证',missing:'暂未找到测试片',invalid:'文件头异常'})[result.state]||'读取失败，请检查授权和文件路径'
   }catch{ $('ProbeStatus').textContent='请求失败，请稍后重试' }
   finally{ $('Probe').disabled=false }
 }
 const days=$('Days').value
 for(const id of ids) $(id).replaceChildren()
 $('Segment').onchange=$('Behavior').onchange=$('Find').oninput=$('Installs').onclick=null
 $('Search').oninput=$('Env').onchange=$('List').onclick=null
 $('Status').textContent='正在读取短剧事件和账本…'
 const grid=(headers,rows)=>table(headers.split('|'),rows.map(row=>'<tr>'+row.map(v=>'<td>'+e(v)+'</td>').join('')+'</tr>'))
 const cards=(rows,left,right)=>rows.map(([a,b,c])=>metricCard(a,b,c,a+' · '+left+' / '+right,left,right)).join('')
 $('Google').textContent='正在读取独立 GA4 媒体资源…'
 async function google(){
  const g=await api('/v1/admin/products/storychat/analytics?days='+days).catch(()=>null)
  if(!current())return
  const {conflict,row}=googleTrade(g?.business)
  const warning=conflict?'GA4 近 '+days+' 天报告了正收入，但购买用户或活跃用户为零。已暂停显示相关收益指标，请核对测试流量及正式订单。':''
  $('GoogleWarning').textContent=warning
  $('Efficiency').innerHTML='<h3>Google 经营效率 · '+days+' 天</h3><p class="sub">GA4 资源时区，含测试。购买收入除以活跃用户或购买用户。ROAS 使用 Google 返回的总收入与广告费用比，仅在有成本时展示，不能用于判断单个广告的增量收益。</p>'+
   grid('活跃用户|购买用户|购买收入 USD|ARPU|ARPPU|广告费 USD|ROAS',[row])+(warning?'<p>'+e(warning)+'</p>':'')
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
  $('Google').innerHTML+='<h3>首次获客与设备 · '+days+' 天</h3><p class="sub">按首次渠道区分自然、付费和其他流量。Direct、Unassigned 和未设置单列，不能据此判断为自然安装。仅展示汇总，各维度不可相加。</p>'+
   (g.growth?g.growth.map((v,i)=>(v.limited?'<p>受隐私阈值或行数限制，最多展示前 100 行。</p>':'')+grid(['首次渠道|来源 / 媒介|推广活动|新增|活跃','设备型号|系统版本|新增|活跃','语言|国家或地区|新增|活跃'][i],v.rows)).join(''):'<p>获客明细暂不可用</p>')
 }
 google().catch(()=>{if(current())$('Google').textContent='Google 报表解析失败'})
 const data=await api('/v1/admin/products/storychat/operations?days='+days)
 if(!current())return
 const {daily,chapters,details,people,failed,generatedAt,installs}=data
 const today=stamp(generatedAt),week=stamp(generatedAt-6*86400000)
 function paintToday(snapshot){
 const stats=snapshot.stats??todayStats(snapshot)
 const generatedAt=snapshot.generatedAt, today=stamp(generatedAt)
 const group=xs=>xs.map(([label,value])=>metricCard(label,e(String(value)),null,label,'','')).join('')
 $('Clock').textContent=today+'（UTC） · 北京时间 08:00 换日 · 更新于 '+new Date(generatedAt).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})+'（北京时间） · 剧情含测试流量 · 当前页可见时每 30 秒更新自建今日指标'
 $('Today').innerHTML=group(stats.events)
 $('Business').innerHTML=group(stats.business)
 $('Readers').innerHTML=group(stats.readers)
 const notices=snapshot.alerts||[]
 $('Alerts').innerHTML='<h3>自建经营预警 · '+notices.length+' 项</h3>'+(notices.length?grid('等级|指标|触发依据|建议',notices):'<p class="sub">暂无触发。样本不足的项目暂不判断。</p>')
 }
 paintToday(data)
 async function tick(){
  if(!current())return
  if(!document.hidden&&$('Head').getBoundingClientRect().bottom>0){
   try{
    const fresh=await api('/v1/admin/products/storychat/operations?days=1&summary=today')
    if(current())paintToday(fresh)
   }catch{if(current())$('Clock').textContent='自动刷新失败，保留上次结果，请手动刷新。'}
  }
  if(current())refreshTimer=setTimeout(tick,30000)
 }
 refreshTimer=setTimeout(tick,30000)
 const fields=items=>'<dl class="dv-fields">'+items.map(([key,value])=>'<div><dt>'+e(key)+'</dt><dd>'+e(value)+'</dd></div>').join('')+'</dl>'
 const min=n=>n==null?'—':(n/60000).toFixed(2)
 const reason={tick:'播放中',panel:'打开面板',exit:'离开播放',pause:'暂停',skip:'跳过',clip:'片段结束',finish:'到达章末'}
 const position=x=>x?x.clip+' · '+x.position+' 秒 · '+reason[x.reason]:'—'
 const device=x=>x?[x.model,'iOS '+x.os,x.region,x.language].join(' / '):'—'
 const format=(n,v)=>n==='device'?device(v):n==='depth'?position(v)+' · +'+(v.ms/1000).toFixed(1)+' 秒':labels[v]||v
 const stats=viewingStats(installs)
 $('Growth').innerHTML='<h2>观看深度与首付 · 最近 90 天</h2><p class="sub">仅统计同意后的安装。首付按窗口内首次收到主动购买成功事件计算，起点为首次记录。广告转会员要求先获奖励后首次开通，无法证明归因。仅含正式购买信号，以独立账本为准。</p>'+
 (installs.length?grid('观看安装|总分钟|付费安装|平均首付耗时（分）|获奖励且此前未订阅（窗口内）|随后订阅|转化率',[stats.summary]):'<p>尚无同意上报的新版安装。Build 88 的匿名次数无法回填。</p>')+
 '<h3>章节完播率</h3><p class="sub">自然到达章末的安装数 ÷ 有播放时长的安装数。直接跳过末段不计完播，途中可跳段。时长按前台实际播放计算，断网或强退可能丢失记录。</p>'+
 grid('章节|观看安装|观看分钟|到达章末|完播率|跳段次数',stats.chapters)+
 '<h3>钱包生命周期价值 · 历史至今</h3><p class="sub">仅正式钱包，剔除撤销订单。按美区标价估算，未扣税费和分成。分母不含未建钱包的安装。'+(failed?'部分账本读取失败。':'')+'</p>'+
 grid('正式钱包|付费钱包|累计付费 USD|每钱包 LTV|每付费钱包 LTV',[valueStats(people,generatedAt)])+
 '<h3>AI 调用成本 · '+days+' 天</h3><p class="sub">全产品按供应商返回的 token 和标准单价估算，含测试和回退。DeepSeek 按高低峰显示范围。缺失用量和未知模型不计价，历史无记录不等于免费。</p>'+
 (data.usage?.length?grid('UTC|模型|响应|未缓存输入|缓存输入|输出|缺用量|已知成本 USD',data.usage):'<p>所选日期尚无模型用量记录。</p>')
 if(data.deviceChecks?.length)$('Checks').innerHTML='<details open><summary>真机验收 · 测试数据不计入经营</summary>'+grid('最后接收 UTC|构建|型号|进入|播放段|观看秒数|选择|最近位置',data.deviceChecks.map(u=>[date(u.last),u.build,u.device?.model||'—',u.counts.story_start||0,u.counts.depth||0,((u.ms||0)/1000).toFixed(1),u.choices,position(u.checkpoint)]))+'</details>'
 const labels={reward:'广告奖励',item:'购买商品',pass:'订阅',lucas:'卢卡斯',dante:'但丁',vivian:'薇薇安',private:'单聊',duo:'双人',now_private:'此刻私聊',now_group:'此刻群聊',cloud:'云端',past:'往事',sequel:'后续',ending:'结局',coins:'点数',none:'—',s10:'10 秒',s30:'30 秒',s60:'60 秒','zh-Hans':'简体中文','zh-Hant':'繁体中文',en:'英语',es:'西班牙语',ja:'日语',ko:'韩语'}
 const byDetail=m=>Object.entries(m).sort((a,b)=>b[1]-a[1]).map(([k,v])=>(labels[k]||k)+' × '+v).join('、')||'未记录'
 const select=(parent,el)=>{for(const b of parent.querySelectorAll('button'))b.setAttribute('aria-pressed',String(el===b))}
 const paths=plotStats(details,installs,generatedAt)
 $('Groups').innerHTML='<p class="sub">分层允许重叠。在下方钱包或观看列表筛选对应群体。安装按 90 天窗口，钱包按全部历史。</p>'+grid('分层|数量|各自占比|判断条件',audienceGroups(installs,people,generatedAt))
 $('Revenue').innerHTML='<h3>正式钱包 · '+days+' 天</h3><p class="sub">按订单发生日，不含沙盒、历史待确认和撤销金额。多笔包含续费。'+(failed?'部分账本读取失败。':'')+'</p>'+grid('付费钱包|保留订单|多笔钱包|已撤销|美区估算 USD',[trade(people,Number(days),generatedAt)])
 $('Paths').innerHTML='<h3>选择、角色与结局 · '+days+' 天</h3><p class="sub">含旧版匿名事件，按次数计算。角色按单聊发送次数排序。</p>'+
 grid('章节|选择总数|A 占比|B 占比|C 占比|热门选项',paths.choices)+grid('角色|打开单聊|发送',paths.roles)+grid('结局|到达次数|占比',paths.endings)+
 '<h3>可能流失的片段 · 90 天</h3><p class="sub">最后播放记录后无明显后续行为，且至少 24 小时未回访。排除章末和跳段，按每 15 秒分组，显示前十。</p>'+grid('片段 · 停留区间|安装数',paths.stops)
 $('Retention').innerHTML=grid('回访日|可观察安装|回访安装|回访率',retention(installs,generatedAt))+'<details><summary>按首次记录日期查看回访</summary>'+grid('首次记录 UTC|安装数|次日|第 3 天|第 7 天|第 30 天',cohorts(installs,generatedAt))+'</details>'
 function showInstalls(){
  if(!current())return
  const q=$('Find').value.toLowerCase().trim()
  const matches=installs.filter(u=>{
   if(![u.id,u.build,u.chapter,device(u.device)].some(v=>v.toLowerCase().includes(q)))return false
   const c=u.counts
   return {...segments(u,generatedAt),all:true,paid:u.paid,converted:u.ad&&u.pass>u.ad,active:stamp(u.last)===today,return:Object.keys(u.days).length>1,lost:visitState(u,generatedAt).gap>=7,stuck:c.choice_view&&!u.choices,end:c.ending_view,send:u.interactions,failed:c.turn_fail||c.film_fail,paywall:c.paywall_view}[$('Behavior').value]
  })
  $('Installs').innerHTML=table(['安装编号','活跃状态','构建','最近章节','型号 / 系统 / 设置地区 / 语言','观看分钟','最近停止位置','首付耗时（分）','近 7 日进入','选择','主动发送','收到回复','活跃天数','首次记录 UTC','最近活跃 UTC'],matches.map(u=>'<tr><td><button data-install="'+e(u.id)+'">'+e(u.id)+'</button></td>'+[visitState(u,generatedAt).label,u.build,u.chapter,device(u.device),min(u.ms),position(u.stop),u.paid?min(u.paid-u.first):"—",u.week,u.choices,u.interactions,u.counts.replies||0,Object.keys(u.days).length,date(u.first),date(u.last)].map(v=>'<td>'+e(v)+'</td>').join('')+'</tr>'),installs.length?'没有匹配的安装':'尚无新版安装记录。Build 88 仅上报匿名次数。')
  $('Activity').replaceChildren()
  $('Installs').onclick=ev=>{
   const u=matches.find(x=>x.id===ev.target.closest('[data-install]')?.dataset.install)
   if(!u||!current())return
   const c=u.counts, r=visitState(u,generatedAt)
   select($('Installs'),ev.target.closest('button'))
   const profile=[['活跃状态',r.label],['构建号',u.build],['首次记录 UTC',date(u.first)],['最后活跃 UTC',date(u.last)],['近 7 / 30 日活跃天数',r.weekDays+' / '+r.monthDays],['最近章节',u.chapter],['进入次数',c.story_start||0],['回看次数',c.rewind||0],['选择页 / 选择', (c.choice_view||0)+' / '+u.choices],['结局展示',c.ending_view||0],['切换过的字幕',byDetail(u.languages)],['角色消息',byDetail(u.characters)],['私聊追问',c.privateAsks||0],['多人追问',c.groupAsks||0],['收到回复',c.replies||0],['对话失败',(c.film_fail||0)+(c.turn_fail||0)],['点数付费页',c.coinOffer||0],['结局付费页',c.endingOffer||0],...[1,3,7,30].map((n,i)=>['第 '+n+' 天',r.returns[i]])]
   profile.unshift(['型号 / 系统 / 设置地区 / 语言',device(u.device)],['实际观看（分）',min(u.ms)],['最近播放记录',position(u.checkpoint)],['最近停止位置',position(u.stop)],['首付 UTC',date(u.paid)],['首付耗时（分）',u.paid?min(u.paid-u.first):'—'],['首付前观看章节',u.paid?Object.entries(u.chapters).filter(([,c])=>c.started<u.paid).map(([k])=>k).join('、')||'—':'—'],['首次广告奖励 UTC',date(u.ad)],['广告后订阅',u.ad&&u.pass>u.ad?'是':'未观察到'])
   $('Activity').innerHTML='<h3>安装 '+e(u.id)+' · 最近 90 天</h3>'+fields(profile)+
    '<h4>章节进度</h4>'+grid('章节|开始|分钟|到达章末|最高观看档位|选择|追问|结局',Object.entries(u.chapters).map(([k,v])=>[k,v.visits,min(v.ms),v.finished?"是":"—",v.watch?v.watch+' 秒':'—',v.choices,v.asks,v.ends]))+
    '<h4>最近 30 条行为 · 按服务器接收顺序</h4>'+grid('时间 UTC|章节|行为|明细',u.recent.slice().reverse().map(([ms,k,n,v])=>[new Date(ms).toISOString().slice(0,19).replace('T',' '),k,names[n]||({funnel:"转化",device:"设备",depth:"播放"})[n]||n,format(n,v)]))+
    '<details><summary>每日行为与选择路径</summary>'+grid('日期|进入|分钟|最高观看档位|选择路径（前 60 次）|主动发送|回复|失败|结局|最近活跃 UTC',Object.entries(u.days).reverse().map(([d,r])=>[d,r.opens,min(r.ms),r.watch?r.watch+' 秒':'—',r.picks.join(' → ')||'—',r.chats,r.replies||0,r.failures||0,r.ends,date(r.last)]))+'</details>'
   $('Activity').scrollIntoView({block:'start'})
  }
 }
 $('Behavior').onchange=$('Find').oninput=showInstalls
 showInstalls()
 $('Status').textContent='按 UTC 汇总已同意用户的事件次数，含测试流量，不按用户去重。云端请求含尝试。更新于 '+date(Date.now())+' UTC'
 const v=(r,k)=>r[k]||0
 const sum=(rows,k)=>rows.reduce((s,r)=>s+v(r,k),0)
 $('Cards').innerHTML=cards([['进入剧情','story_start'],['观看满 60 秒','s60'],['做出选择','choice_select'],['到达结局','ending_view'],['云端请求','attempts'],['付费页展示','paywall_view']].map(([a,k])=>[a,sum(daily,k),v(daily.find(r=>r.date===today)||{},k)]),days+' 天','今日')
 $('Daily').innerHTML=grid('日期|进入剧情|章节开始|10 秒|30 秒|60 秒|选择页|已选择|结局|云端请求|付费页',daily.map(r=>[r.date,...'story_start chapter_start s10 s30 s60 choice_view choice_select ending_view attempts paywall_view'.split(' ').map(k=>v(r,k))]))
 $('Chapters').innerHTML=grid('章节|开始|选择页|A|B|C|追问|追问失败|完成对话|结局',chapters.map(r=>[r.chapter,...'chapter_start choice_view A B C film_send film_fail turn_complete ending_view'.split(' ').map(k=>v(r,k))]))
 $('Events').innerHTML=grid('日期|章节|事件|分类|次数',details.map(r=>[r.date,r.chapter,names[r.name]||r.name,r.detail,r.n]))
 const sales=rows=>grid('购买 UTC|环境|钱包编号|订单编号|商品|原始入点|期限 UTC|状态|撤销记录 UTC',rows.map(o=>[date(o.start),envName(o.env),o.user,o.id,product(o.product),o.points,date(o.end),o.state,date(o.revokedAt)]))
 const histories=new Map(people.map(p=>[p.id,walletHistory(p,generatedAt)]))
 function show(){
  if(!current())return
  const q=$('Search').value.trim().toLowerCase()
  const rows=people.filter(p=>($('Env').value==='All'||p.env===$('Env').value)&&(!q||p.id.includes(q)||p.orders.some(o=>o.id.includes(q)))).filter(p=>{
   const h=histories.get(p.id)
   return {all:true,valuable:valuable(p,generatedAt),vip:p.plan,past:h.stage==='曾订阅',repeat:h.valid>1,revoked:h.refunds,unused:!p.orders.length,spent:h.spent30,check:!h.matches}[$('Segment').value]
  })
  const orders=rows.flatMap(p=>p.orders.map(o=>({...o,env:p.env,user:p.id}))).sort((a,b)=>b.start-a.start)
  $('Scope').textContent=['Production','Sandbox','Unknown'].map((env,i)=>['正式','沙盒','历史待确认'][i]+' '+people.filter(r=>r.env===env).length).join(' · ')+'。仅含 Apple 已验证钱包，非安装人数。编号已脱敏，无法对应匿名观看轨迹。'+(failed?'读取失败 '+failed+' 份，结果不完整。':'')
  $('Totals').innerHTML=metricCard('钱包',rows.length,rows.filter(p=>p.plan).length,'仅当前筛选范围内的验证钱包','总数','有效订阅')+
   metricCard('交易',orders.length,orders.filter(o=>o.state==='已撤销').length,'包含已结束的历史交易','总数','已撤销')+
   metricCard('点数',rows.reduce((a,p)=>a+Math.max(0,p.balance),0),sum(rows,'spent'),'账本余额与累计扣点','可用','累计消耗')
  $('List').innerHTML=table(['钱包编号 · 查看详情','环境','状态','最近账务 UTC','可用点数','今日扣点','近 7 日扣点','累计消耗','最近扣点 UTC','会员','到期 UTC','永久结局','交易'],rows.map(p=>'<tr><td><button type="button" data-wallet="'+e(p.id)+'">'+e(p.id)+'</button></td>'+[envName(p.env),histories.get(p.id).stage,date(histories.get(p.id).last),Math.max(0,p.balance),p.spentDaily[today]||0,total(Object.entries(p.spentDaily),([d,n])=>d>=week?n:0),p.spent,date(p.lastSpend),product(p.plan),date(p.expires),p.permanent?'是':'否',p.orders.length].map(x=>'<td>'+e(x)+'</td>').join('')+'</tr>'))
  $('Sales').innerHTML=sales(orders)
  $('Person').replaceChildren()
  $('List').onclick=ev=>{
   const p=rows.find(x=>x.id===ev.target.closest('[data-wallet]')?.dataset.wallet)
   if(!p||!current())return
   const h=histories.get(p.id)
   select($('List'),ev.target.closest('button'))
   const profile=[['环境',envName(p.env)],['客户状态',h.stage],['会员',product(p.plan)],['会籍到期 UTC',date(p.expires)],['永久结局',p.permanent?'已解锁':'未解锁'],['首笔交易 UTC',date(h.first)],['最近交易 UTC',date(h.recent)],['最近扣点 UTC',date(p.lastSpend)],['未撤销交易',h.valid],['订阅交易（含续期）',h.passes],['点数包订单',h.packs],['撤销订单',h.refunds],['美区估算 USD',h.lifetime],['订单净入点',h.credit],['奖励净入点',h.reward],['撤销收回点数',h.reversed],['近 30 天消耗',h.spent30],['累计消耗天数',h.spendDays],['累计消耗',p.spent],['账面余额',p.balance],['可用余额',Math.max(0,p.balance)],['账本核对',h.matches?'相符':'需复核']]
   $('Person').innerHTML='<h3>钱包 '+e(p.id)+'</h3>'+fields(profile)+'<p class="sub">核对公式为初始 3 点加未撤销订单与奖励，再减累计消耗。仅正式账本估算美区金额。首笔交易时间与注册时间不同。</p><h4>交易记录</h4>'+sales(p.orders.map(o=>({...o,env:p.env,user:p.id})))+'<h4>每日扣点</h4>'+grid('消耗日期 UTC|扣点数',Object.entries(p.spentDaily||{}).sort().reverse())+'<h4>每日奖励</h4>'+grid('每日奖励 UTC|原始赠点|关联订单',p.rewards.map(r=>[date(r.day).slice(0,10),r.points,r.order]))
   $('Person').scrollIntoView({block:'start'})
  }
 }
 $('Segment').onchange=$('Search').oninput=$('Env').onchange=show
 show()
}
