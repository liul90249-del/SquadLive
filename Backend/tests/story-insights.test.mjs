import test from 'node:test'
import assert from 'node:assert/strict'
import {googleTrade,alerts,trade,segments,valuable,plotStats,cohorts,audienceGroups} from '../story-insights.mjs'
import {stamp} from '../story-today.mjs'
const now=Date.UTC(2026,11,21,10),day=86400000
const user={first:now-8*day,last:now-3*day,days:{'2026-12-13':{},'2026-12-14':{}},counts:{paywall_view:1},ms:600000,chapters:{'2':{started:now-4*day,ms:5000}},checkpoint:{at:now-3*day,position:31,reason:'pause',clip:'2-A'}}
const order={start:now-2*day,product:'pass_yearly',state:'有效',points:10000}
const p={env:'Production',orders:[order],balance:10003,spent:0,spentDaily:{},rewards:[],lastSpend:0}
test('segments respect active window, purchase and production boundary',()=>{
 assert.deepEqual(segments(user,now),{potential:true,engaged:true,risk:true,dormant:false,first:false})
 assert.equal(segments({...user,paid:now},now).potential,false)
 assert.ok(valuable(p,now))
 assert.ok(!valuable({...p,env:'Sandbox'},now))
 assert.ok(!valuable({...p,orders:[{...order,state:'已撤销'}]},now))
 assert.equal(audienceGroups([user],[p],now)[0][2],'100.0%')
 assert.deepEqual(trade([p,{...p,env:'Unknown'}],7,now),[1,1,0,0,'$149.99'])
 assert.deepEqual(cohorts([user],now)[0].slice(2),['100.0% (1/1)','0.0% (0/1)','0.0% (0/1)','观察中'])
})
test('plot counts ties, speaker preference and 15 second stop buckets',()=>{
 const events=[['choice_select','A'],['choice_select','B'],['chat_send','dante'],['ending_view','none']].map(([name,detail])=>({name,detail,n:2,chapter:'6C'}))
 const r=plotStats(events,[user,{...user,last:now},{...user,lastEnding:now-3*day}],now)
 assert.deepEqual(r.choices,[['6C',4,'50.0%','50.0%','0.0%','A/B']])
 assert.deepEqual(r.roles,[['但丁',0,2]])
 assert.deepEqual(r.endings,[['6C',2,'100.0%']])
 assert.deepEqual(r.stops,[['2-A · 30–44 秒',1]])
})
test('alert minimums, distinct full days, cost spike, refunds and balance',()=>{
 const report={people:[p],installs:Array(19).fill(user),generatedAt:now,failed:0}
 assert.deepEqual(alerts(report,{}),[])
 const events=Object.fromEntries([1,2,3].map(i=>[stamp(now-day*i),{estimatedCost:.05}]))
 events[stamp(now)]={estimatedCost:.10,events:{'film_send/1/private':10,'film_fail/1/private':2}}
 const people=[{...p,orders:Array(10).fill({...order,state:'已撤销'})},p,...[3,4].map(i=>({...p,orders:[{...order,start:now-i*day}]}))]
 const results=alerts({...report,people,installs:Array(20).fill(user)},events).map(r=>r[1]).join(',')
 for(const key of ['AI 成本升高','追问失败','完播偏低','撤销率','账本核对','付费估算下降'])assert.ok(results.includes(key),key)
})

test('GA revenue without purchasers and missing spend do not imply return',()=>{
 const invalid=googleTrade({purchase:[6,0,316.89],ads:[0,0]})
 assert.equal(invalid.conflict,true)
 assert.deepEqual(invalid.row.slice(2,5),['待核对','—','—'])
 assert.equal(invalid.row.at(-1),'—')
 assert.deepEqual(googleTrade({purchase:[10,2,100],ads:[50,2]}).row,[10,2,'$100.00','$10.00','$50.00','$50.00','200.0%'])
})
