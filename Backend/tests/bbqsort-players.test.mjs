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
