import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {isIP} from 'node:net';

const require = createRequire(import.meta.url);
const day = 86_400_000;
let readers;
async function loadReaders() {
  const {Reader} = await import('mmdb-lib');
  return Promise.all(['asn','geo-whois-asn-country'].map(async name => {
    const file = require.resolve('@ip-location-db/' + name + '-mmdb/' + name + '.mmdb');
    return new Reader(await readFile(file));
  }));
}

export async function localNetwork(ip) {
  readers ??= loadReaders().catch(error => { readers = undefined; throw error; });
  const [asn, country] = await readers;
  const data = asn.get(ip);
  const code = country.get(ip)?.country_code;
  if (!code || !data?.autonomous_system_number || !data.autonomous_system_organization) return null;
  return {countryCode:code, asn:String(data.autonomous_system_number),
    organization:data.autonomous_system_organization};
}

export function cooldown(value, now) {
  if (!value) return day;
  const ms = /^\d+$/.test(value) ? Number(value)*1000 : Date.parse(value)-now;
  return Number.isFinite(ms) && ms > 0 ? Math.max(60_000,ms) : day;
}

// One in-flight request per address, independent of the other products' cache.
export function createSquadLookup(primary, fallback=localNetwork, now=Date.now) {
  const cache = new Map(), pending = new Map();
  let busy = false;
  async function resolve(store, address) {
    const t = now();
    const budget = store.squadIPBudget ??= {calls:[],blockedUntil:0};
    budget.calls = budget.calls.filter(at => at > t-day);
    let reason = '本地限速';
    let failure;
    if (budget.blockedUntil > t) reason = '主服务限流冷却中';
    else if (!busy && budget.calls.length < 500 && t-(budget.calls.at(-1) ?? -Infinity) >= 2000) {
      busy = true;
      budget.calls.push(t);
      try {
        const data = await primary(address);
        if (!data?.countryCode && !data?.organization && !data?.asn) throw Error('Empty IP lookup result');
        return {...data,source:'主服务'};
      } catch (err) {
        failure = err;
        reason = '主服务查询失败';
        if (/HTTP 429|rate limit|too many requests/i.test(err.message)) {
          budget.blockedUntil = now()+cooldown(err.retryAfter,now());
          reason = '主服务限流';
        }
      } finally { busy = false; }
    }
    let data;
    try { data = await fallback(address); } catch { throw Error('Offline database unavailable'); }
    if (!data) throw failure || Error('Offline lookup missed');
    return {...data,source:'本地备用库（'+reason+'）'};
  }
  function lookup(store, address) {
    if (!isIP(address)) return Promise.reject(Error('Invalid IP'));
    if (pending.has(address)) return pending.get(address);
    const hit = cache.get(address);
    if (hit && hit.expires > now()) return Promise.resolve(hit.data);
    const job = resolve(store,address).then(data=>{
      if (cache.size >= 2048) cache.delete(cache.keys().next().value);
      cache.set(address,{data,expires:now()+day});
      return data;
    }).finally(()=>pending.delete(address));
    pending.set(address,job);
    return job;
  }
  return {lookup, pending};
}

export function squadDue(user, now=Date.now()) {
  if (!user.lastIPAddress) return false;
  if (user.networkLookupStatus === 'failed') {
    return now >= (user.squadRetryAt || (Date.parse(user.networkUpdatedAt)||0)+60000);
  }
  if (user.networkLookupStatus === 'complete') {
    return now >= (Date.parse(user.networkUpdatedAt)||0)+7*day;
  }
  return true;
}

export function retryLater(user, now=Date.now()) {
  const delays = [60000,300000,1800000,7200000,21600000,day];
  const index = Math.min(user.squadRetries || 0, delays.length-1);
  user.squadRetryAt = now + delays[index];
  user.squadRetries = index+1;
}
