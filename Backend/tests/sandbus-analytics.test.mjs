import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import test from 'node:test';
import { createSandBusAnalytics, sandBusHistoryFilters } from '../sandbus-analytics.mjs';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const credentialsJson = JSON.stringify({
  type: 'service_account',
  client_email: 'read-only@example.invalid',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
});

test('unconfigured deployment and invalid range never contact Google', async () => {
  const report = createSandBusAnalytics({ fetcher: () => assert.fail('unexpected request') });
  assert.deepEqual(await report(7), { status: 'not_configured', days: 7 });
  assert.deepEqual(await report.realtime(), { status: 'not_configured', minutes: 30 });
  await assert.rejects(report(8), RangeError);
});

test('requests a read-only token and reports real event counts and average gain by level, build and platform', async () => {
  let tokenRequests = 0;
  let reportRequests = 0;
  const row = (platform, build, level, name, count) => ({
    dimensionValues: [platform, build, level, name].map(value => ({ value })),
    metricValues: [{ value: String(count) }],
  });
  const report = createSandBusAnalytics({
    propertyId: '563966794', credentialsJson, now: () => Date.parse('2026-11-22T16:30:00Z'),
    async fetcher(url, options) {
      if (url === 'https://oauth2.googleapis.com/token') {
        tokenRequests++;
        const payload = options.body.get('assertion').split('.')[1];
        const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
        assert.equal(claims.scope, 'https://www.googleapis.com/auth/analytics.readonly');
        return Response.json({ access_token: 'test-token', expires_in: 3600 });
      }
      reportRequests++;
      assert.equal(url, 'https://analyticsdata.googleapis.com/v1beta/properties/563966794:batchRunReports');
      assert.equal(options.headers.authorization, 'Bearer test-token');
      const { requests } = JSON.parse(options.body);
      assert.deepEqual(requests[0].dateRanges, [{ startDate: '6daysAgo', endDate: 'today' }]);
      assert.ok(requests[1].dimensions.some(({ name }) => name === 'customEvent:sb_level'));
      assert.deepEqual(requests[1].metrics, [{ name: 'eventCount' }]);
      assert.equal(requests[2].dimensionFilter.filter.stringFilter.value, 'sb_shaker_settled');
      assert.deepEqual(requests[3].metrics, [{ name: 'activeUsers' }, { name: 'newUsers' }]);
      assert.deepEqual(requests[4].dimensions, [{ name: 'eventName' }]);
      assert.deepEqual(requests[4].metrics, [{ name: 'eventCount' }, { name: 'totalUsers' }]);
      return Response.json({ reports: [
        { rows: [{ metricValues: [{ value: '4' }, { value: '2' }] }] },
        {
          metadata: { timeZone: 'Asia/Shanghai' },
          rows: [
            row('iOS', '1.0', '30', 'sb_shaker_used', 3),
            row('iOS', '1.0', '30', 'sb_shaker_settled', 2),
            row('iOS', '1.0', '30', 'sb_level_timeout', 1),
            row('Android', '1.0', '3', 'sb_level_complete', 2),
            row('Web', '1.0', '3', 'sb_level_complete', 1),
          ],
        },
        { rows: [{
          dimensionValues: ['iOS', '1.0', '30'].map(value => ({ value })),
          metricValues: [{ value: '13.5' }, { value: '2' }],
        }] },
        { metadata: { timeZone: 'Asia/Shanghai' }, rows: [{
          dimensionValues: [{ value: '20261123' }],
          metricValues: [{ value: '3' }, { value: '2' }],
        }] },
        { rows: [{
          dimensionValues: [{ value: 'sb_level_start' }], metricValues: [{ value: '9' }, { value: '3' }],
        }] },
      ] });
    },
  });
  const results = await Promise.all([report(7), report(7)]);
  assert.equal(tokenRequests, 1);
  assert.equal(reportRequests, 2);
  assert.deepEqual(results[0], results[1]);
  assert.deepEqual(results[0].players, { active: 4, new: 2 });
  assert.equal(results[0].daily.length, 7);
  assert.deepEqual(results[0].daily.at(-1), { date: '2026-11-23', active: 3, new: 2 });
  assert.deepEqual(results[0].daily[0], { date: '2026-11-17', active: 0, new: 0 });
  assert.equal(results[0].eventTotals.sb_level_start, 9);
  assert.equal(results[0].eventUsers.sb_level_start, 3);
  assert.equal(results[0].eventTotalsLimited, false);
  assert.deepEqual(results[0].rows.map(({ level }) => level), ['3', '30']);
  assert.equal(results[0].rows[0].meanShakerGain, null);
  assert.equal(results[0].rows[1].meanShakerGain, 13.5);
  assert.equal(results[0].rows[0].shakerGainSamples, 0);
  assert.equal(results[0].rows[1].shakerGainSamples, 2);
  assert.equal(results[0].rows[1].events.sb_level_timeout, 1);
});

test('Google errors are errors and do not become an empty report', async () => {
  const report = createSandBusAnalytics({
    propertyId: '563966794', credentialsJson,
    fetcher: async () => new Response('', { status: 403 }),
  });
  await assert.rejects(report(7), /authentication failed/);
});

test('realtime reports request recent gameplay events and keep both mobile platforms', async () => {
  const row = (platform, event, count) => ({
    dimensionValues: [{ value: platform }, { value: event }],
    metricValues: [{ value: String(count) }],
  });
  const report = createSandBusAnalytics({
    propertyId: '563966794', credentialsJson, now: () => Date.parse('2026-11-22T16:30:00Z'),
    async fetcher(url, options) {
      if (url === 'https://oauth2.googleapis.com/token') {
        return Response.json({ access_token: 'test-token', expires_in: 3600 });
      }
      assert.equal(url, 'https://analyticsdata.googleapis.com/v1beta/properties/563966794:runRealtimeReport');
      assert.equal(options.headers.authorization, 'Bearer test-token');
      const request = JSON.parse(options.body);
      assert.deepEqual(request.dimensions, [{ name: 'platform' }, { name: 'eventName' }]);
      assert.deepEqual(request.metrics, [{ name: 'eventCount' }]);
      assert.ok(request.dimensionFilter.filter.inListFilter.values.includes('sb_first_transfer'));
      return Response.json({ rows: [
        row('iOS', 'sb_first_transfer', 2),
        row('Android', 'sb_first_transfer', 3),
        row('Web', 'sb_first_transfer', 6),
        row('Android', 'session_start', 7),
        row('iOS', 'first_open', 1),
      ] });
    },
  });
  assert.deepEqual(await report.realtime(), {
    status: 'ready', minutes: 30, rows: [
      { platform: 'iOS', event: 'sb_first_transfer', count: 2 },
      { platform: 'Android', event: 'sb_first_transfer', count: 3 },
      { platform: 'Android', event: 'session_start', count: 7 },
      { platform: 'iOS', event: 'first_open', count: 1 },
    ],
  });
});

test('daily suppressed dates remain unknown, while aggregate events survive missing level rows', async () => {
  const report = createSandBusAnalytics({
    propertyId: '563966794', credentialsJson, now: () => Date.parse('2026-11-22T16:30:00Z'),
    async fetcher(url) {
      if (url === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'test-token', expires_in: 3600 });
      return Response.json({ reports: [
        {}, {}, {},
        { metadata: { timeZone: 'Asia/Shanghai', subjectToThresholding: true } },
        { metadata: { subjectToThresholding: true }, rows: [{ dimensionValues: [{ value: 'sb_level_complete' }], metricValues: [{ value: '2' }, { value: '1' }] }] },
      ] });
    },
  });
  const result = await report(7);
  assert.equal(result.daily.at(-1).date, '2026-11-23');
  assert.deepEqual((await report(-1)).daily, [{ date: '2026-11-22', active: null, new: null }]);
  assert.ok(result.daily.every(day => day.new === null && day.active === null));
  assert.equal(result.eventTotals.sb_level_complete, 2);
  assert.equal(result.eventUsers.sb_level_complete, 1);
  assert.equal(result.eventTotalsLimited, true);
  assert.deepEqual(result.rows, []);
  assert.equal(result.limited, true);
});

test('suppressed audience and level data remain unknown while unrestricted empty data stays zero', async () => {
  let restricted = true;
  const report = createSandBusAnalytics({
    propertyId: '563966794', credentialsJson,
    async fetcher(url) {
      if (url === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'test-token', expires_in: 3600 });
      const metadata = restricted ? { subjectToThresholding: true, dataLossFromOtherRow: true } : {};
      return Response.json({ reports: [
        { metadata },
        { metadata, rows: [{
          dimensionValues: ['Android', '1.0', 'L04', 'sb_level_start'].map(value => ({ value })),
          metricValues: [{ value: '2' }],
        }] },
        {}, {}, {},
      ] });
    },
  });
  const limited = await report(7);
  assert.deepEqual(limited.players, { active: null, new: null });
  assert.equal(limited.levelEventsLimited, true);
  assert.equal(limited.rows[0].events.sb_level_start, 2);
  assert.equal(limited.rows[0].events.sb_level_complete, undefined);

  restricted = false;
  const empty = await report(7);
  assert.deepEqual(empty.players, { active: 0, new: 0 });
  assert.equal(empty.levelEventsLimited, false);
  assert.equal(empty.limited, false);
});

test('breakdown returns acquisition, device, geography and unique level reach with coverage status', async () => {
  const row = (dimensions, metrics) => ({
    dimensionValues: dimensions.map(value => ({ value })),
    metricValues: metrics.map(value => ({ value: String(value) })),
  });
  const report = createSandBusAnalytics({
    propertyId: '563966794', credentialsJson,
    async fetcher(url, options) {
      if (url === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'test-token', expires_in: 3600 });
      assert.match(url, /:batchRunReports$/);
      const { requests } = JSON.parse(options.body);
      assert.deepEqual(requests.map(request => request.dimensions.map(dimension => dimension.name)), [
        ['country', 'city'],
        ['platform', 'appVersion', 'deviceCategory', 'mobileDeviceModel'],
        ['firstUserSource', 'firstUserMedium'],
        ['customEvent:sb_level', 'eventName'],
      ]);
      requests.forEach(request => assert.deepEqual(request.dateRanges, [{ startDate: 'yesterday', endDate: 'yesterday' }]));
      assert.ok(requests[3].dimensionFilter.filter.inListFilter.values.includes('sb_level_complete'));
      return Response.json({ reports: [
        { rows: [row(['United States', 'Seattle'], [8, 12, 15])] },
        { rows: [row(['iOS', '1.0', 'mobile', 'iPhone 11'], [5, 7, 9])] },
        { rows: [row(['(direct)', '(none)'], [2, 4, 6])] },
        { metadata: { subjectToThresholding: true }, rows: [row(['L03', 'sb_level_complete'], [3, 4])] },
      ] });
    },
  });
  assert.deepEqual(await report.breakdown(-1), {
    status: 'ready', days: -1, limited: true, levelReachLimited: true,
    regions: [{ dimensions: ['United States', 'Seattle'], newUsers: 8, activeUsers: 12, sessions: 15 }],
    devices: [{ dimensions: ['iOS', '1.0', 'mobile', 'iPhone 11'], newUsers: 5, activeUsers: 7, sessions: 9 }],
    sources: [{ dimensions: ['(direct)', '(none)'], newUsers: 2, activeUsers: 4, sessions: 6 }],
    levelReach: [{ dimensions: ['L03', 'sb_level_complete'], totalUsers: 3, eventCount: 4 }],
  });
});

test('limits in geographic rows do not limit the complete level reach report', async () => {
  const report = createSandBusAnalytics({
    propertyId: '563966794', credentialsJson,
    async fetcher(url) {
      if (url === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'test-token', expires_in: 3600 });
      return Response.json({ reports: [{ rowCount: 201 }, {}, {}, { rowCount: 0 }] });
    },
  });
  const result = await report.breakdown(7);
  assert.equal(result.limited, true);
  assert.equal(result.levelReachLimited, false);
  assert.deepEqual(result.levelReach, []);
});

test('first sand reports distinguish timed samples from observed mobile events', async () => {
  const row = (dimensions, metrics) => ({
    dimensionValues: dimensions.map(value => ({ value })),
    metricValues: metrics.map(value => ({ value: String(value) })),
  });
  const report = createSandBusAnalytics({
    propertyId: '563966794', credentialsJson,
    async fetcher(url, options) {
      if (url === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'test-token', expires_in: 3600 });
      assert.match(url, /:runReport$/);
      const request = JSON.parse(options.body);
      assert.equal(request.dimensionFilter.filter.stringFilter.value, 'sb_first_transfer');
      assert.deepEqual(request.metrics.map(metric => metric.name), [
        'eventCount', 'averageCustomEvent:sb_first_sand_seconds', 'countCustomEvent:sb_first_sand_seconds',
      ]);
      return Response.json({ rows: [
        row(['Android','1.0','L03'], [6, 2.5, 3]),
        row(['iOS','1.0','L01'], [3, 0, 0]),
        row(['Web','1.0','L03'], [7, 4, 7]),
        row(['iOS','1.0','(not set)'], [1, 1, 1]),
      ] });
    },
  });
  assert.deepEqual(await report.firstSand(7), {
    status: 'ready', days: 7, limited: false,
    rows: [
      { platform: 'iOS', build: '1.0', level: 'L01', events: 3, samples: 0, meanSeconds: null },
      { platform: 'Android', build: '1.0', level: 'L03', events: 6, samples: 3, meanSeconds: 2.5 },
    ],
  });
});

test('distinguishes an unavailable first-sand metric from API errors and empty samples', async () => {
  for (const testCase of [
    { http: 400, metadata: [], status: 'metric_unavailable', readMetadata: true },
    { http: 400, metadata: [
      { apiName: 'averageCustomEvent:sb_first_sand_seconds' },
      { apiName: 'countCustomEvent:sb_first_sand_seconds' },
    ], status: 'error', readMetadata: true },
    { http: 403, status: 'error', readMetadata: false },
    { http: 200, status: 'ready', readMetadata: false },
  ]) {
    const { http, metadata, status, readMetadata } = testCase;
    let metadataCalls = 0;
    let fallbackCalls = 0;
    const report = createSandBusAnalytics({
      propertyId: '563966794', credentialsJson,
      async fetcher(url, options) {
        if (url === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'test-token', expires_in: 3600 });
        if (url.endsWith('/metadata')) {
          assert.equal(options.headers.authorization, 'Bearer test-token');
          assert.equal(options.method, undefined);
          metadataCalls += 1;
          return Response.json({ metrics: metadata });
        }
        assert.match(url, /:runReport$/);
        const request = JSON.parse(options.body);
        if (request.metrics.length === 1) {
          fallbackCalls++;
          assert.equal(status, 'metric_unavailable');
          assert.deepEqual(request.metrics, [{ name: 'eventCount' }]);
          assert.ok(request.dimensionFilter.andGroup.expressions.some(
            ({ filter }) => filter.fieldName === 'countryId' && filter.stringFilter.value === 'US'));
          return Response.json({ metadata: { subjectToThresholding: true }, rows: [{
            dimensionValues: ['iOS','1.0','L01'].map(value => ({ value })),
            metricValues: [{ value: '5' }],
          }] });
        }
        return Response.json(http === 200 ? {} : { error: 'simulated' }, { status: http });
      },
    });
    if (status === 'error') await assert.rejects(report.firstSand(7), /Analytics report unavailable/);
    else if (status === 'metric_unavailable') assert.deepEqual(
      await report.firstSand(7, sandBusHistoryFilters(new URLSearchParams({ country: 'US' }))),
      { status, days: 7, limited: true, rows: [
        { platform: 'iOS', build: '1.0', level: 'L01', events: 5, samples: null, meanSeconds: null },
      ] },
    );
    else assert.deepEqual(await report.firstSand(7), { status, days: 7, rows: [], limited: false });
    assert.equal(metadataCalls, Number(readMetadata));
    assert.equal(fallbackCalls, Number(status === 'metric_unavailable'));
  }
});

test('historical totals and level counts survive a confirmed missing shaker metric', async () => {
  let batchCalls = 0;
  const report = createSandBusAnalytics({
    propertyId: '563966794', credentialsJson, now: () => Date.parse('2026-11-22T16:30:00Z'),
    async fetcher(url, options) {
      if (url.endsWith('/token')) return Response.json({ access_token: 'test-token', expires_in: 3600 });
      if (url.endsWith('/metadata')) {
        return Response.json({ metrics: [], dimensions: [{ apiName: 'customEvent:sb_level' }] });
      }
      const { requests } = JSON.parse(options.body);
      batchCalls += 1;
      if (batchCalls === 1) {
        assert.equal(requests.length, 5);
        return Response.json({ error: 'unknown metric' }, { status: 400 });
      }
      assert.equal(requests.length, 4);
      assert.ok(requests[1].dimensions.some(({ name }) => name === 'customEvent:sb_level'));
      return Response.json({ reports: [
        { rows: [{ metricValues: [{ value: '4' }, { value: '2' }] }] },
        { rows: [{
          dimensionValues: ['iOS', '1.0', 'L30', 'sb_shaker_settled'].map(value => ({ value })),
          metricValues: [{ value: '3' }],
        }] },
        { metadata: { timeZone: 'Asia/Shanghai' }, rows: [{
          dimensionValues: [{ value: '20261123' }],
          metricValues: [{ value: '3' }, { value: '2' }],
        }] },
        { rows: [{ dimensionValues: [{ value: 'sb_shaker_settled' }], metricValues: [{ value: '3' }, { value: '2' }] }] },
      ] });
    },
  });
  const result = await report(7);
  assert.equal(batchCalls, 2);
  assert.deepEqual(result.unavailable, ['shakerGain']);
  assert.deepEqual(result.players, { active: 4, new: 2 });
  assert.equal(result.daily.at(-1).new, 2);
  assert.equal(result.rows[0].events.sb_shaker_settled, 3);
  assert.equal(result.rows[0].meanShakerGain, null);
  assert.equal(result.eventTotals.sb_shaker_settled, 3);
  assert.equal(result.eventUsers.sb_shaker_settled, 2);
});

test('no registered level dimension preserves aggregate reports and region/device/source breakdowns', async () => {
  const report = createSandBusAnalytics({
    propertyId: '563966794', credentialsJson,
    async fetcher(url, options) {
      if (url.endsWith('/token')) return Response.json({ access_token: 'test-token', expires_in: 3600 });
      if (url.endsWith('/metadata')) return Response.json({ dimensions: [], metrics: [] });
      if (url.endsWith(':runReport')) return Response.json({}, { status: 400 });
      const { requests } = JSON.parse(options.body);
      if (requests.some(({ dimensions }) => dimensions?.some(({ name }) => name === 'customEvent:sb_level'))) {
        return Response.json({ error: 'unknown dimension' }, { status: 400 });
      }
      assert.equal(requests.length, 3);
      return Response.json({ reports: [{}, {}, {}] });
    },
  });
  const [history, breakdown, timing] = await Promise.all([report(1), report.breakdown(1), report.firstSand(1)]);
  assert.deepEqual(history.unavailable, ['levels', 'shakerGain']);
  assert.deepEqual(history.players, { active: 0, new: 0 });
  assert.deepEqual(breakdown.unavailable, ['levelReach']);
  assert.deepEqual(breakdown.regions, []);
  assert.equal(timing.status, 'level_dimension_unavailable');
});

test('invalid batch requests still fail if their optional definitions exist', async () => {
  let batchCalls = 0;
  const report = createSandBusAnalytics({
    propertyId: '563966794', credentialsJson,
    async fetcher(url) {
      if (url.endsWith('/token')) return Response.json({ access_token: 'test-token', expires_in: 3600 });
      if (url.endsWith('/metadata')) {
        return Response.json({
          dimensions: [{ apiName: 'customEvent:sb_level' }],
          metrics: ['averageCustomEvent:sb_gain_pct', 'countCustomEvent:sb_gain_pct'].map(apiName => ({ apiName })),
        });
      }
      batchCalls += 1;
      return Response.json({ error: 'invalid filter' }, { status: 400 });
    },
  });
  await assert.rejects(report(7), /Analytics report unavailable/);
  assert.equal(batchCalls, 1);
});

test('historical reports combine all selected filters and preserve event filters on retry', async () => {
  const filters = sandBusHistoryFilters(new URLSearchParams({ platform: 'iOS', version: '1.0+87', country: 'us' }));
  assert.deepEqual(filters.map(({ filter }) => [filter.fieldName, filter.stringFilter.value]), [
    ['platform', 'iOS'], ['appVersion', '1.0+87'], ['countryId', 'US'],
  ]);
  let batches = 0;
  let timings = 0;
  const report = createSandBusAnalytics({
    propertyId: '563966794', credentialsJson,
    async fetcher(url, options) {
      if (url.endsWith('/token')) return Response.json({ access_token: 'test-token', expires_in: 3600 });
      if (url.endsWith('/metadata')) {
        return Response.json({ metrics: [], dimensions: [{ apiName: 'customEvent:sb_level' }] });
      }
      const body = JSON.parse(options.body);
      for (const request of body.requests ?? [body]) {
        const { expressions } = request.dimensionFilter.andGroup;
        assert.deepEqual(expressions.slice(0, 3), filters);
        assert.deepEqual(request.dateRanges, [{ startDate: 'yesterday', endDate: 'yesterday' }]);
        if (request.dimensions?.some(({ name }) => name === 'eventName')) {
          assert.equal(expressions.at(-1).filter.fieldName, 'eventName');
        }
      }
      if (!body.requests) {
        timings += 1;
        assert.equal(body.dimensionFilter.andGroup.expressions.at(-1).filter.fieldName, 'eventName');
        return Response.json({});
      }
      batches += 1;
      if (body.requests.length === 5) return Response.json({}, { status: 400 });
      return Response.json({ reports: body.requests.map(() => ({})) });
    },
  });
  const history = await report(-1, filters);
  const breakdown = await report.breakdown(-1, filters);
  const timing = await report.firstSand(-1, filters);
  assert.equal(batches, 3);
  assert.equal(timings, 1);
  assert.deepEqual(history.unavailable, ['shakerGain']);
  assert.deepEqual(breakdown.regions, []);
  assert.deepEqual(timing.rows, []);
});

test('historical filters reject unsupported platform and malformed version or region', () => {
  for (const params of [{ platform: 'Web' }, { version: '1.0/87' }, { country: 'USA' }]) {
    assert.throws(() => sandBusHistoryFilters(new URLSearchParams(params)), RangeError);
  }
  assert.deepEqual(sandBusHistoryFilters(new URLSearchParams()), []);
});
