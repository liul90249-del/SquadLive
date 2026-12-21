import {createAnalyticsDataClient} from './analytics-data.mjs'
export function storyAcquisition(options){
 const {query,configured}=createAnalyticsDataClient(options)
 return async days=>{
  if(!configured)return null
  const dimensions=[['firstUserDefaultChannelGroup','firstUserSourceMedium','firstUserCampaignName'],['mobileDeviceModel','operatingSystemVersion'],['language','country']]
  const {reports}=await query('batchRunReports',{requests:dimensions.map((keys,i)=>({
   dateRanges:[{startDate:days===1?'today':(days-1)+'daysAgo',endDate:'today'}],
   dimensions:keys.map(name=>({name})),metrics:[{name:'newUsers'},{name:'activeUsers'}],
   orderBys:[{metric:{metricName:i?'activeUsers':'newUsers'},desc:true}],limit:'100'
  }))})
  return reports.map(r=>({limited:!!(r.metadata?.subjectToThresholding||r.metadata?.dataLossFromOtherRow||r.rowCount>100),
   rows:(r.rows||[]).map(row=>[...row.dimensionValues,...row.metricValues].map(v=>v.value))}))
 }
}

// Only retain numeric counters and known price classes. Never keep provider payloads.
export function addUsage(day,provider,model,usage){
 const key=provider==='openai'&&/^gpt-5\.4-mini(-\d{4}-\d\d-\d\d)?$/.test(model)?'gpt-5.4-mini':
  provider==='deepseek'&&['deepseek-flash','deepseek-v4-flash'].includes(model)?'deepseek-flash':'other'
 const costs=day.costs??={}
 const r=costs[key]??={calls:0,input:0,cached:0,output:0,missing:0}
 r.calls++
 const input=usage?.prompt_tokens,output=usage?.completion_tokens,cache=usage?.prompt_tokens_details?.cached_tokens??usage?.prompt_cache_hit_tokens??0
 if(![input,output,cache].every(n=>Number.isSafeInteger(n)&&n>=0)||cache>input){r.missing++;return}
 r.input+=input-cache;r.cached+=cache;r.output+=output
}
export function usageRows(events,dates){
 return dates.flatMap(d=>Object.entries(events[d]?.costs||{}).map(([key,r])=>{
  const open=key==='gpt-5.4-mini'
  const value=estimate(key,r)
  const price=key==='other'||r.calls===r.missing?'—':'$'+value.toFixed(6)+(open?'':' – $'+(2*value).toFixed(6))
  return [d,key,r.calls,r.input,r.cached,r.output,r.missing,price]
 }))
}

export function estimate(key,r){
 if(key==='other'||r.calls===r.missing)return null
 return (key==='gpt-5.4-mini'?r.input*.75+r.cached*.075+r.output*4.5:r.input*.15+r.cached*.003+r.output*.6)/1e6
}
export function economics(options){
 const {configured,query}=createAnalyticsDataClient(options)
 return async days=>{
  if(!configured)return null
  const dates=[{startDate:days===1?'today':(days-1)+'daysAgo',endDate:'today'}]
  const report=async names=>{
   const result=await query('runReport',{dateRanges:dates,currencyCode:'USD',metrics:names.map(name=>({name}))})
   if(!result.rows?.length||result.metadata?.subjectToThresholding)return null
   const values=result.rows[0].metricValues.map(v=>Number(v.value))
   return values.length===names.length&&values.every(Number.isFinite)?values:null
  }
  const [purchase,ads]=await Promise.all([report(['activeUsers','totalPurchasers','purchaseRevenue']).catch(()=>null),
    report(['advertiserAdCost','returnOnAdSpend']).catch(()=>null)])
  return {purchase,ads}
 }
}
