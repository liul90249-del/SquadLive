import assert from 'node:assert/strict';
import test from 'node:test';
import { createBBQSortPlayers, networkPrefix, reportBBQSortPlayers, reportBBQSortReceipts } from '../bbqsort-players.mjs';

test('consented gameplay is deduplicated, searchable and stripped of raw IPs', async () => {
  const time = Date.UTC(2026, 11, 5, 8);
  const store = {};
  const lookedUp = [];
  const tracker = createBBQSortPlayers({ getStore: async () => store, saveStore: async () => {}, now: () => time,
    lookup: async address => { lookedUp.push(address); return { country: 'United States', region: 'California' }; } });
  const body = { credential: 'a'.repeat(64), consent: true, version: '1.0 (2)', os_version: '27.1', events: [
    { id: 'b'.repeat(32), event: 'app_open', level: 0, detail: '', at: time - 1000 },
    { id: 'c'.repeat(32), event: 'bbq_food_pickup', level: 1, detail: 'matched', at: time,
      stats: { food: 'beef', source_slot: -1, target_slot: 0, score: 10, cleared: 0, seconds_left: 119, private: 'ignored' } },
  ] };
  await assert.rejects(tracker.collect({ ...body, consent: false }, '3.6.9.12'), /consent/);
  assert.equal(store.bbqSortPlayers, undefined);
  await tracker.collect(body, '3.6.9.12');
  await tracker.collect(body, '3.6.9.124');
  assert.deepEqual(lookedUp, ['3.6.9.0']);
  const list = reportBBQSortPlayers(store, { search: 'california', now: time });
  assert.equal(list.total, 1);
  assert.equal(list.users[0].eventCount, 2);
  assert.equal(list.users[0].network.prefix, '3.6.9.0/24');
  const detail = reportBBQSortPlayers(store, { id: list.users[0].id, now: time }).detail;
  assert.equal(detail.events[0].food, 'beef');
  assert.equal(detail.events[0].seconds_left, 119);
  assert.equal(detail.events[0].private, undefined);
  assert(!JSON.stringify(store).includes(body.credential));
  assert(!JSON.stringify(store).includes('3.6.9.124'));
  assert.equal(reportBBQSortPlayers(store, { now: time + 31 * 86400000 }).total, 0);
  assert.equal(networkPrefix('2600:1::55'), '2600:1:0::/48');
});

test('durable live receipt totals use Beijing dates and exclude test installations by default', async () => {
  const now = Date.UTC(2026, 11, 8, 17, 5);
  const store = {};
  let persisted;
  const tracker = createBBQSortPlayers({ getStore: async () => store,
    saveStore: async root => { persisted = JSON.stringify(root); }, now: () => now });
  const live = { credential: 'a'.repeat(64), consent: true, version: '1.1 (26)', os_version: '26.4',
    events: [
      { id: 'a'.repeat(32), event: 'bbq_level_start', level: 1, at: now - 70 * 60 * 1000 },
      { id: 'b'.repeat(32), event: 'bbq_tray_clear', level: 1, at: now - 10000 },
      { id: 'c'.repeat(32), event: 'bbq_level_complete', level: 1, at: now },
    ] };
  await tracker.collect(live, '');
  await tracker.collect(live, '');
  await tracker.collect({ ...live, credential: 'f'.repeat(64), test: true }, '');
  const reloaded = JSON.parse(persisted);
  const today = reportBBQSortReceipts(reloaded, { days: 1, now });
  assert.deepEqual(today.totals, { bbq_level_start: 0, bbq_tray_clear: 1, bbq_level_complete: 1 });
  assert.equal(today.installations, 1);
  assert.deepEqual(today.levels, [[1, today.totals]]);
  assert.equal(reportBBQSortReceipts(reloaded, { days: -1, now }).totals.bbq_level_start, 1);
  assert.equal(reportBBQSortReceipts(reloaded, { days: 1, now, includeTest: true }).totals.bbq_level_complete, 2);
  assert.equal(reportBBQSortPlayers(reloaded, { now }).total, 1);
  const list = reportBBQSortPlayers(reloaded, { now, includeTest: true });
  assert.equal(list.total, 2);
  const testing = list.users.find(player => player.test);
  assert.equal(reportBBQSortPlayers(reloaded, { now, id: testing.id, includeTest: true }).detail.events.length, 3);
});

test('level reach is deduplicated by player and duration counts cumulative gameplay once per attempt', async () => {
  const now = Date.UTC(2026, 11, 8, 16, 5);
  const midnight = Date.UTC(2026, 11, 8, 16);
  const store = {};
  let durable;
  const tracker = createBBQSortPlayers({ getStore: async () => store,
    saveStore: async root => { durable = JSON.stringify(root); }, now: () => now });
  const event = (id, at, event, level, attempt, active) => ({
    id: id.toString(16).padStart(32, '0'), event, at, level,
    ...(attempt ? { stats: { attempt_id: attempt.repeat(32), active_ms: active } } : {}),
  });
  const body = { version: '1.1 (27)', os_version: '26.4', consent: true, credential: 'f'.repeat(64), events: [
    event(1, midnight - 60000, 'bbq_level_start', 1, 'a', 0),
    event(2, midnight - 1000, 'bbq_level_progress', 1, 'a', 30000),
    event(3, midnight + 3000, 'bbq_level_complete', 1, 'a', 38000),
    event(4, midnight + 8000, 'bbq_level_start', 2, 'b', 0),
    event(5, midnight + 15000, 'bbq_level_exit', 2, 'b', 7000),
    event(6, midnight + 17000, 'bbq_level_start', 2, 'c', 0),
    event(7, midnight + 29000, 'bbq_level_timeout', 2, 'c', 10000),
    event(8, midnight + 31000, 'bbq_level_revive', 2, 'c', 10000),
    event(9, midnight + 39000, 'bbq_level_complete', 2, 'c', 18000),
    event(10, midnight + 25000, 'bbq_level_progress', 2, 'c', 8000),
  ] };
  await tracker.collect(body, '');
  await tracker.collect(body, '');
  await tracker.collect({ ...body, credential: 'e'.repeat(64), events: [
    event(11, midnight + 5000, 'bbq_level_start', 1),
  ] }, '');
  const restored = JSON.parse(durable);
  const report = reportBBQSortReceipts(restored, { days: 1, now }).play;
  assert.equal(report.firstTimePlayers, 1);
  assert.equal(report.activePlayers, 2);
  assert.equal(report.timedPlayers, 1);
  assert.equal(report.activeMs, 33000);
  assert.equal(report.timedAttempts, 3);
  assert.deepEqual(report.funnel[1], { level: 2, reached: 1, completed: 1, starts: 2, wins: 1,
    timeouts: 1, exits: 1, revives: 1, activeMs: 25000, timedAttempts: 2 });
  const person = reportBBQSortPlayers(restored, { now }).users.find(p => p.progress.highestPlayed === 2);
  assert.equal(person.progress.highestCompleted, 2);
  assert.equal(person.progress.activeMs, 63000);
  assert.equal(reportBBQSortReceipts(restored, { days: -1, now }).play.activeMs, 30000);
});

test('the funnel retains starts outside the displayed raw event history without counting retries twice', async () => {
  const now = Date.UTC(2026, 11, 8, 16, 5);
  const store = {};
  const tracker = createBBQSortPlayers({ getStore: async () => store, saveStore: async () => {}, now: () => now });
  const body = { version: '1.1 (27)', os_version: '26.4', consent: true, credential: 'e'.repeat(64) };
  const events = Array.from({ length: 501 }, (_, i) => ({
    id: (i + 1).toString(16).padStart(32, '0'), event: i === 0 ? 'bbq_level_start' : 'bbq_food_pickup',
    level: 1, at: now - 60000 + i,
  }));
  for (let i = 0; i < events.length; i += 35) await tracker.collect({ ...body, events: events.slice(i, i + 35) }, '');
  assert.equal(reportBBQSortPlayers(store, { now }).users[0].eventCount, 500);
  await tracker.collect({ ...body, events: [events[0]] }, '');
  assert.equal(reportBBQSortReceipts(store, { days: 1, now }).play.funnel[0].starts, 1);
});
