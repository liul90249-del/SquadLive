import assert from 'node:assert/strict';
import test from 'node:test';
import { createBBQSortPlayers, networkPrefix, reportBBQSortPlayers } from '../bbqsort-players.mjs';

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
