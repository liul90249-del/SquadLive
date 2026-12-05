import { createAnalyticsDataClient } from './analytics-data.mjs';

const MAX_ROWS = 10000;
const EVENTS = [
  'sb_level_start', 'sb_first_transfer', 'sb_level_complete', 'sb_level_timeout',
  'sb_restart', 'sb_shaker_offered', 'sb_shaker_used', 'sb_shaker_settled',
];

export const SANDBUS_REPORT_DAYS = [-1, 1, 7, 30, 90];

function dateRange(days) {
  if (!SANDBUS_REPORT_DAYS.includes(days)) throw new RangeError('Invalid date range');
  return days === -1
    ? [{ startDate: 'yesterday', endDate: 'yesterday' }]
    : [{ startDate: days === 1 ? 'today' : `${days - 1}daysAgo`, endDate: 'today' }];
}

export function sandBusHistoryFilters(params) {
  const platform = (params.get('platform') || '').trim();
  const version = (params.get('version') || '').trim();
  const country = (params.get('country') || '').trim().toUpperCase();
  if (platform && !['iOS', 'Android'].includes(platform)) throw new RangeError('请选择 iOS 或 Android');
  if (version && !/^[0-9A-Za-z][0-9A-Za-z._+-]{0,31}$/.test(version)) throw new RangeError('请输入有效的 App 版本');
  if (country && !/^[A-Z]{2}$/.test(country)) throw new RangeError('请输入两位国家或地区代码，例如 US');
  return Object.entries({ platform, appVersion: version, countryId: country })
    .filter(([, value]) => value)
    .map(([fieldName, value]) => ({
      filter: { fieldName, stringFilter: { matchType: 'EXACT', value, caseSensitive: true } },
    }));
}

function applyHistoryFilters(request, filters) {
  if (!filters.length) return request;
  const expressions = request.dimensionFilter ? [...filters, request.dimensionFilter] : filters;
  const dimensionFilter = expressions.length === 1 ? expressions[0] : { andGroup: { expressions } };
  return { ...request, dimensionFilter };
}

const LEVEL_DIMENSION = 'customEvent:sb_level';
const SHAKER_METRICS = ['averageCustomEvent:sb_gain_pct', 'countCustomEvent:sb_gain_pct'];
const FIRST_SAND_METRICS = ['averageCustomEvent:sb_first_sand_seconds', 'countCustomEvent:sb_first_sand_seconds'];
const BREAKDOWN_LIMIT = 200;
const LEVEL_REACH_LIMIT = 1000;
const BREAKDOWNS = [
  ['regions', ['country', 'city'], ['newUsers', 'activeUsers', 'sessions']],
  ['devices', ['platform', 'appVersion', 'deviceCategory', 'mobileDeviceModel'], ['newUsers', 'activeUsers', 'sessions']],
  ['sources', ['firstUserSource', 'firstUserMedium'], ['newUsers', 'activeUsers', 'sessions']],
  ['levelReach', [LEVEL_DIMENSION, 'eventName'], ['totalUsers', 'eventCount']],
];

function count(value) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0) throw new Error('Invalid Analytics count');
  return number;
}

function reportIsLimited(report, rowLimit = MAX_ROWS) {
  return Boolean(report.metadata?.subjectToThresholding
    || report.metadata?.dataLossFromOtherRow || report.rowCount > rowLimit);
}

function normalizeReports(reports, days, now) {
  if (!Array.isArray(reports) || reports.length !== 5) throw new Error('Invalid Analytics reports');
  const [audience, gameplay, shaker, daily, totals] = reports;
  const timeZone = daily.metadata?.timeZone || audience.metadata?.timeZone || gameplay.metadata?.timeZone || null;
  const observedDays = new Map((daily.rows ?? []).map(row => [
    row.dimensionValues[0].value.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3'),
    { active: count(row.metricValues[0]?.value), new: count(row.metricValues[1]?.value) },
  ]));
  let dailyRows = [...observedDays].map(([date, players]) => ({ date, ...players }));
  if (timeZone) {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(now).map(({ type, value }) => [type, value]));
    const today = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day));
    const restricted = reportIsLimited(daily);
    const dayCount = days === -1 ? 1 : days;
    const endDay = days === -1 ? today - 86400000 : today;
    dailyRows = Array.from({ length: dayCount }, (_, index) => {
      const date = new Date(endDay - (dayCount - index - 1) * 86400000).toISOString().slice(0, 10);
      return { date, ...(observedDays.get(date) || { active: restricted ? null : 0, new: restricted ? null : 0 }) };
    });
  }
  dailyRows.sort((a, b) => a.date.localeCompare(b.date));
  const eventTotals = {};
  const eventUsers = {};
  const eventTotalsLimited = reportIsLimited(totals);
  for (const entry of totals.rows ?? []) {
    const event = entry.dimensionValues[0].value;
    if (!EVENTS.includes(event)) continue;
    eventTotals[event] = count(entry.metricValues[0]?.value);
    eventUsers[event] = count(entry.metricValues[1]?.value);
  }
  const audienceValues = audience.rows?.[0]?.metricValues;
  const missingAudienceCount = reportIsLimited(audience) ? null : 0;
  const players = audienceValues
    ? { active: count(audienceValues[0]?.value), new: count(audienceValues[1]?.value) }
    : { active: missingAudienceCount, new: missingAudienceCount };
  const rows = new Map();
  for (const entry of gameplay.rows ?? []) {
    const [platform, build, level, event] = entry.dimensionValues.map(item => item.value);
    if (!EVENTS.includes(event) || !['iOS', 'Android'].includes(platform)) continue;
    const key = JSON.stringify([platform, build, level]);
    if (!rows.has(key)) rows.set(key, { platform, build, level, events: {}, meanShakerGain: null, shakerGainSamples: 0 });
    rows.get(key).events[event] = count(entry.metricValues[0]?.value);
  }
  for (const entry of shaker.rows ?? []) {
    const key = JSON.stringify(entry.dimensionValues.map(item => item.value));
    const row = rows.get(key);
    if (!row) continue;
    const samples = count(entry.metricValues[1]?.value);
    if (!samples) continue;
    const gain = Number(entry.metricValues[0]?.value);
    if (!Number.isFinite(gain) || gain < 0 || gain > 100) throw new Error('Invalid Shaker gain');
    row.meanShakerGain = gain;
    row.shakerGainSamples = samples;
  }
  return {
    players,
    daily: dailyRows,
    eventTotals,
    eventUsers,
    eventTotalsLimited,
    levelEventsLimited: reportIsLimited(gameplay),
    rows: [...rows.values()].sort((a, b) =>
      a.level.localeCompare(b.level, undefined, { numeric: true })
      || a.platform.localeCompare(b.platform)
      || a.build.localeCompare(b.build, undefined, { numeric: true })),
    limited: reports.some(result => reportIsLimited(result)),
    timeZone,
  };
}

export function createSandBusAnalytics(options) {
  const { configured, query, metadata } = createAnalyticsDataClient(options);
  const now = options?.now ?? Date.now;

  async function batchWithOptionalReports(requests, optionalReports, filters) {
    requests = requests.map(request => applyHistoryFilters(request, filters));
    try {
      return await query('batchRunReports', { requests });
    } catch (error) {
      if (error.cause?.httpStatus !== 400) throw error;
      const schema = await metadata();
      const hasLevel = schema.dimensions?.some(({ apiName }) => apiName === LEVEL_DIMENSION);
      const hasGain = Array.isArray(schema.metrics)
        ? SHAKER_METRICS.every(name => schema.metrics.some(({ apiName }) => apiName === name))
        : undefined;
      const omitted = optionalReports.filter(({ needsGain }) => hasLevel === false || (needsGain && hasGain === false));
      if (!omitted.length) throw error;
      const indices = new Set(omitted.map(({ index }) => index));
      const remaining = requests.filter((_, index) => !indices.has(index));
      const { reports } = await query('batchRunReports', { requests: remaining });
      if (!Array.isArray(reports) || reports.length !== remaining.length) throw new Error('Invalid Analytics reports');
      let cursor = 0;
      return {
        reports: requests.map((_, index) => indices.has(index) ? {} : reports[cursor++]),
        unavailable: omitted.map(({ name }) => name),
      };
    }
  }

  async function report(days, filters = []) {
    const dateRanges = dateRange(days);
    if (!configured) return { status: 'not_configured', days };
    const requestedAt = now();
    const groups = ['platform', 'appVersion', LEVEL_DIMENSION].map(name => ({ name }));
    const { reports, unavailable } = await batchWithOptionalReports([
        { dateRanges, metrics: [{ name: 'activeUsers' }, { name: 'newUsers' }] },
        {
          dateRanges,
          dimensions: [...groups, { name: 'eventName' }],
          metrics: [{ name: 'eventCount' }],
          dimensionFilter: {
            filter: { fieldName: 'eventName', inListFilter: { values: EVENTS } },
          },
          limit: String(MAX_ROWS),
        },
        {
          dateRanges,
          dimensions: groups,
          metrics: SHAKER_METRICS.map(name => ({ name })),
          dimensionFilter: {
            filter: { fieldName: 'eventName', stringFilter: { matchType: 'EXACT', value: 'sb_shaker_settled' } },
          },
          limit: String(MAX_ROWS),
        },
        {
          dateRanges,
          dimensions: [{ name: 'date' }],
          metrics: [{ name: 'activeUsers' }, { name: 'newUsers' }],
          orderBys: [{ dimension: { dimensionName: 'date' } }],
          limit: '90',
        },
        {
          dateRanges,
          dimensions: [{ name: 'eventName' }],
          metrics: [{ name: 'eventCount' }, { name: 'totalUsers' }],
          dimensionFilter: { filter: { fieldName: 'eventName', inListFilter: { values: EVENTS } } },
        },
    ], [
      { index: 1, name: 'levels' },
      { index: 2, name: 'shakerGain', needsGain: true },
    ], filters);
    return { status: 'ready', days, ...normalizeReports(reports, days, requestedAt), ...(unavailable && { unavailable }) };
  }

  report.breakdown = async function breakdown(days, filters = []) {
    const dateRanges = dateRange(days);
    if (!configured) return { status: 'not_configured', days };
    const { reports, unavailable } = await batchWithOptionalReports(
      BREAKDOWNS.map(([key, dimensions, metrics]) => ({
        dateRanges,
        dimensions: dimensions.map(name => ({ name })),
        metrics: metrics.map(name => ({ name })),
        orderBys: [{ metric: { metricName: metrics[0] }, desc: true }],
        limit: String(key === 'levelReach' ? LEVEL_REACH_LIMIT : BREAKDOWN_LIMIT),
        dimensionFilter: key === 'levelReach'
          ? { filter: { fieldName: 'eventName', inListFilter: { values: EVENTS } } }
          : undefined,
      })),
      [{ index: BREAKDOWNS.findIndex(([key]) => key === 'levelReach'), name: 'levelReach' }],
      filters,
    );
    if (!Array.isArray(reports) || reports.length !== BREAKDOWNS.length) {
      throw new Error('Invalid Analytics breakdown reports');
    }
    const levelReachIndex = BREAKDOWNS.findIndex(([key]) => key === 'levelReach');
    const limits = reports.map((result, index) =>
      reportIsLimited(result, index === levelReachIndex ? LEVEL_REACH_LIMIT : BREAKDOWN_LIMIT));
    return {
      status: 'ready', days,
      ...(unavailable && { unavailable }),
      limited: limits.some(Boolean),
      levelReachLimited: limits[levelReachIndex],
      ...Object.fromEntries(BREAKDOWNS.map(([key, , metrics], index) => [
        key, (reports[index].rows ?? []).map(row => ({
          dimensions: row.dimensionValues.map(item => item.value),
          ...Object.fromEntries(metrics.map((metric, i) => [metric, count(row.metricValues[i]?.value)])),
        })),
      ])),
    };
  };

  report.firstSand = async function firstSand(days, filters = []) {
    const dateRanges = dateRange(days);
    if (!configured) return { status: 'not_configured', days };
    const request = applyHistoryFilters({
      dateRanges,
      dimensions: ['platform', 'appVersion', LEVEL_DIMENSION].map(name => ({ name })),
      metrics: ['eventCount', ...FIRST_SAND_METRICS].map(name => ({ name })),
      dimensionFilter: { filter: { fieldName: 'eventName', stringFilter: { matchType: 'EXACT', value: 'sb_first_transfer' } } },
      limit: String(MAX_ROWS),
    }, filters);
    let result;
    let status = 'ready';
    try {
      result = await query('runReport', request);
    } catch (error) {
      if (error.cause?.httpStatus !== 400) throw error;
      const available = await metadata();
      if (Array.isArray(available.dimensions) && !available.dimensions.some(({ apiName }) => apiName === LEVEL_DIMENSION)) {
        return { status: 'level_dimension_unavailable', days };
      }
      if (!Array.isArray(available.metrics)) throw error;
      const names = new Set(available.metrics.map(metric => metric.apiName));
      if (FIRST_SAND_METRICS.every(name => names.has(name))) throw error;
      status = 'metric_unavailable';
      result = await query('runReport', { ...request, metrics: [{ name: 'eventCount' }] });
    }
    const rows = [];
    for (const entry of result.rows ?? []) {
      const [platform, build, level] = entry.dimensionValues.map(item => item.value);
      if (!['iOS', 'Android'].includes(platform) || !/^L(?:0[1-9]|[12]\d|30)$/.test(level)) continue;
      const events = count(entry.metricValues[0]?.value);
      if (!events) continue;
      const samples = status === 'ready' ? count(entry.metricValues[2]?.value) : null;
      const meanSeconds = samples ? Number(entry.metricValues[1]?.value) : null;
      if ((samples !== null && samples > events) || (samples && (!Number.isFinite(meanSeconds) || meanSeconds < 0))) {
        throw new Error('Invalid first sand duration');
      }
      rows.push({ platform, build, level, events, samples, meanSeconds });
    }
    rows.sort((a, b) => a.level.localeCompare(b.level) || a.platform.localeCompare(b.platform) || a.build.localeCompare(b.build, undefined, { numeric: true }));
    return { status, days, rows, limited: reportIsLimited(result) };
  };

  report.realtime = async function realtime() {
    const minutes = 30;
    if (!configured) return { status: 'not_configured', minutes };
    const realtimeEvents = [...EVENTS, 'first_open', 'session_start'];
    const data = await query('runRealtimeReport', {
      dimensions: [{ name: 'platform' }, { name: 'eventName' }],
      metrics: [{ name: 'eventCount' }],
      dimensionFilter: {
        filter: { fieldName: 'eventName', inListFilter: { values: realtimeEvents } },
      },
    });
    const rows = [];
    for (const entry of data.rows ?? []) {
      const [platform, event] = entry.dimensionValues.map(item => item.value);
      if (!['iOS', 'Android'].includes(platform) || !realtimeEvents.includes(event)) continue;
      rows.push({ platform, event, count: count(entry.metricValues[0]?.value) });
    }
    return { status: 'ready', minutes, rows };
  };

  return report;
}
