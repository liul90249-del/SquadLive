import { createHash, randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import { bbqPlayerProgress, recordBBQPlayMetrics, reportBBQPlayMetrics } from './bbqsort-play-metrics.mjs';

export const BBQ_PLAYER_EVENTS = ['app_open', 'bbq_level_start', 'bbq_first_pickup', 'bbq_food_pickup',
  'bbq_tray_transfer', 'bbq_move_rejected', 'bbq_tray_clear', 'bbq_level_complete', 'bbq_level_timeout', 'bbq_level_exit', 'bbq_level_progress', 'bbq_level_revive'];
const DAY = 86400000;
const BEIJING_OFFSET = 8 * 60 * 60 * 1000;
const receiptEvents = ['bbq_level_start', 'bbq_tray_clear', 'bbq_level_complete'];
const retention = 30 * DAY;
const details = ['restart', 'home', 'matched', 'mismatch', 'full', 'blocked', 'other', 'refilling'];
const maxEvents = 500;
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

export function networkPrefix(address) {
  if (isIP(address) === 4) return `${address.split('.').slice(0, 3).join('.')}.0/24`;
  if (isIP(address) !== 6 || address.includes('.') || address.includes('%')) return null;
  const [left, right] = address.toLowerCase().split('::');
  const start = left ? left.split(':') : [];
  const end = right ? right.split(':') : [];
  const parts = right !== undefined ? [...start, ...Array(8 - start.length - end.length).fill('0'), ...end] : start;
  return `${parts.slice(0, 3).map(part => Number.parseInt(part, 16).toString(16)).join(':')}::/48`;
}

function validate(body, now) {
  if (body?.consent !== true) throw fail('Gameplay analytics consent is required');
  if (!/^[a-f0-9]{64}$/.test(body.credential || '')) throw fail('Invalid installation credential', 401);
  if (!/^\d[\d.]* \([\d.]+\)$/.test(body.version || '') || body.version.length > 30) throw fail('Invalid app version');
  if (!/^[\d.A-Za-z _-]{1,40}$/.test(body.os_version || '')) throw fail('Invalid iOS version');
  if (!Array.isArray(body.events) || body.events.length < 1 || body.events.length > 35) throw fail('Send 1–35 events');
  return body.events.map(event => {
    if (!event || !/^[a-f0-9]{32}$/.test(event.id || '') || !BBQ_PLAYER_EVENTS.includes(event.event)) throw fail('Invalid event');
    if (!Number.isSafeInteger(event.at) || event.at < now - 8 * DAY || event.at > now + 300000) throw fail('Invalid event time');
    if (!Number.isInteger(event.level) || (event.event === 'app_open' ? event.level !== 0 : event.level < 1 || event.level > 6)) throw fail('Invalid level');
    if (event.detail && !details.includes(event.detail)) throw fail('Invalid event detail');
    const result = { id: event.id, event: event.event, at: event.at, level: event.level, detail: event.detail || '' };
    for (const [key, min, max] of [['score', 0, 10000], ['cleared', 0, 50], ['seconds_left', 0, 3600], ['source_slot', -2, 2], ['target_slot', -2, 2]]) {
      const value = event.stats?.[key];
      if (Number.isInteger(value) && value >= min && value <= max) result[key] = value;
    }
    if (event.level > 0 && /^[a-f0-9]{32}$/.test(event.stats?.attempt_id || '')
        && Number.isInteger(event.stats?.active_ms) && event.stats.active_ms >= 0 && event.stats.active_ms <= 600000) {
      result.attempt_id = event.stats.attempt_id;
      result.active_ms = event.stats.active_ms;
    }
    if (['beef', 'chicken', 'corn', 'pepper', 'shrimp'].includes(event.stats?.food)) result.food = event.stats.food;
    return result;
  });
}

export function createBBQSortPlayers({ getStore, saveStore, lookup = async () => null, now = Date.now }) {
  let queue = Promise.resolve();
  return {
    async collect(body, address) {
      const timestamp = now();
      const incoming = validate(body, timestamp);
      const prefix = networkPrefix(address);
      const hash = createHash('sha256').update(body.credential).digest('hex');
      const root = await getStore();
      const previousNetwork = root.bbqSortPlayers?.[hash]?.networks?.find(item => item.prefix === prefix);
      const geo = prefix && !previousNetwork?.country ? await lookup(prefix.split('/')[0]).catch(() => null) : null;
      const run = async () => {
        const state = root.bbqSortPlayers || {};
        const previous = state[hash];
        const account = previous && previous.lastSeen >= timestamp - retention ? structuredClone(previous)
          : { id: randomUUID(), createdAt: timestamp, lastSeen: timestamp, events: [], networks: [] };
        const recentIds = Object.fromEntries(Object.entries(account.recentEventIds || {})
          .filter(([, at]) => at >= timestamp - 8 * DAY));
        const known = new Set([...account.events.map(event => event.id), ...Object.keys(recentIds)]);
        const fresh = [];
        for (const event of incoming) {
          if (known.has(event.id)) continue;
          fresh.push({ ...event, receivedAt: timestamp });
          recentIds[event.id] = timestamp;
          known.add(event.id);
        }
        recordBBQPlayMetrics(account, fresh, timestamp);
        account.recentEventIds = recentIds;
        account.events.push(...fresh);
        account.events = account.events.filter(event => event.at >= timestamp - retention)
          .sort((left, right) => left.at - right.at).slice(-maxEvents);
        account.lastSeen = Math.max(timestamp, account.lastSeen);
        account.version = body.version;
        account.osVersion = body.os_version;
        account.test = account.test === true || body.test === true;
        if (prefix) {
          const cached = account.networks.find(item => item.prefix === prefix);
          const network = { prefix, at: timestamp, country: String(geo?.country || cached?.country || '').slice(0, 90),
            region: String(geo?.region || cached?.region || '').slice(0, 90) };
          account.networks = [network, ...account.networks.filter(item => item.prefix !== prefix && item.at >= timestamp - retention)].slice(0, 12);
        }
        const next = Object.fromEntries(Object.entries(state).filter(([, value]) => value.lastSeen >= timestamp - retention));
        next[hash] = account;
        root.bbqSortPlayers = next;
        try {
          await saveStore(root);
        } catch (error) {
          root.bbqSortPlayers = state;
          throw error;
        }
        return { accepted: incoming.map(event => event.id) };
      };
      const result = queue.then(run, run);
      queue = result.catch(() => {});
      return result;
    },
  };
}

export function reportBBQSortPlayers(root, { id = '', search = '', includeTest = false, now = Date.now() } = {}) {
  const query = search.toLowerCase().slice(0, 120);
  const players = Object.values(root.bbqSortPlayers || {}).filter(player =>
    player.lastSeen >= now - retention && (includeTest || player.test !== true));
  const matching = players.filter(player => [player.id, player.version, player.osVersion,
    ...player.networks.flatMap(net => [net.prefix, net.country, net.region])]
    .some(value => String(value).toLowerCase().includes(query))).sort((a, b) => b.lastSeen - a.lastSeen);
  const counts = new Map();
  for (const player of players) {
    const latest = player.networks[0];
    const key = latest?.country ? [latest.country, latest.region].filter(Boolean).join(' / ') : '未解析';
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const detail = id ? players.find(player => player.id === id) : null;
  if (id && !detail) throw fail('Player not found', 404);
  return { total: players.length, matched: matching.length,
    users: matching.slice(0, 250).map(player => ({
      id: player.id, createdAt: player.createdAt, lastSeen: player.lastSeen, version: player.version,
      osVersion: player.osVersion, test: player.test, network: player.networks[0] ?? null,
      eventCount: player.events.filter(event => event.at >= now - retention).length,
      progress: bbqPlayerProgress(player, now),
    })),
    regions: [...counts].sort((a, b) => b[1] - a[1]),
    detail: detail && { id: detail.id, networks: detail.networks, progress: bbqPlayerProgress(detail, now),
      events: detail.events.filter(event => event.at >= now - retention).slice().reverse() },
  };
}


// This view is independent of Firebase availability and reports persisted event receipts.
export function reportBBQSortReceipts(root, { days, includeTest = false, now = Date.now() }) {
  const today = Math.floor((now + BEIJING_OFFSET) / DAY) * DAY - BEIJING_OFFSET;
  const end = days === -1 ? today : today + DAY;
  const start = Math.max(now - retention, days === -1 ? today - DAY : end - days * DAY);
  const totals = Object.fromEntries(receiptEvents.map(event => [event, 0]));
  const levels = new Map();
  let installations = 0;
  let lastReceivedAt = null;
  const players = Object.values(root.bbqSortPlayers || {}).filter(player =>
    player.lastSeen >= now - retention && (includeTest || player.test !== true));
  for (const player of players) {
    const events = player.events.filter(event => event.at >= start && event.at < end);
    if (!events.length) continue;
    installations += 1;

    for (const event of events) {
      lastReceivedAt = Math.max(lastReceivedAt ?? 0, event.receivedAt ?? event.at);
      if (!receiptEvents.includes(event.event)) continue;
      totals[event.event] += 1;
      if (!levels.has(event.level)) levels.set(event.level, Object.fromEntries(receiptEvents.map(key => [key, 0])));
      levels.get(event.level)[event.event] += 1;
    }
  }
  return { installations, totals, levels: [...levels].sort(([a], [b]) => a - b), lastReceivedAt, retentionDays: 30, play: reportBBQPlayMetrics(players, { days, now }) };
}
