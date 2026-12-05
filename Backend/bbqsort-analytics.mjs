import { createAnalyticsDataClient } from './analytics-data.mjs';

export const BBQ_REPORT_DAYS = [-1, 1, 7, 30, 90];
const events = [
  'bbq_level_start', 'bbq_first_pickup', 'bbq_tray_clear',
  'bbq_level_complete', 'bbq_level_timeout', 'bbq_level_exit', 'bbq_food_pickup', 'bbq_tray_transfer', 'bbq_move_rejected',
];

function count(value) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0) throw new Error('Invalid BBQ Sort Analytics count');
  return number;
}

export function createBBQSortAnalytics(options) {
  const { configured, query } = createAnalyticsDataClient(options);

  return async function report(days) {
    if (!BBQ_REPORT_DAYS.includes(days)) throw new RangeError('Invalid date range');
    if (!configured) return { status: 'not_configured' };
    const dateRanges = [{
      startDate: days === -1 ? 'yesterday' : days === 1 ? 'today' : `${days - 1}daysAgo`,
      endDate: days === -1 ? 'yesterday' : 'today',
    }];
    const audienceMetrics = [{ name: 'newUsers' }, { name: 'activeUsers' }];
    const eventsReport = {
      dateRanges,
      dimensions: [{ name: 'eventName' }],
      metrics: [{ name: 'eventCount' }],
      dimensionFilter: { filter: { fieldName: 'eventName', inListFilter: { values: events } } },
    };
    const [{ reports }, levelReport] = await Promise.all([
      query('batchRunReports', { requests: [
        { dateRanges, metrics: audienceMetrics },
        { dateRanges, dimensions: [{ name: 'date' }], metrics: audienceMetrics, orderBys: [{ dimension: { dimensionName: 'date' }, desc: true }] },
        eventsReport,
      ] }),
      query('runReport', { ...eventsReport, dimensions: [{ name: 'customEvent:bbq_level' }, ...eventsReport.dimensions] })
        .catch(() => null),
    ]);
    if (reports?.length !== 3) throw new Error('Invalid BBQ Sort Analytics report');
    const [audience, daily, totals] = reports;
    const readAudience = ({ metricValues }) => ({ new: count(metricValues[0].value), active: count(metricValues[1].value) });
    const isLimited = report => Boolean(report?.metadata?.subjectToThresholding || report?.metadata?.dataLossFromOtherRow);
    const eventTotals = Object.fromEntries((totals.rows ?? []).map(row => [row.dimensionValues[0].value, count(row.metricValues[0].value)]));
    const byLevel = new Map();
    for (const row of levelReport?.rows ?? []) {
      const [level, event] = row.dimensionValues.map(dimension => dimension.value);
      if (!/^[1-6]$/.test(level) || !events.includes(event)) continue;
      if (!byLevel.has(level)) byLevel.set(level, {});
      byLevel.get(level)[event] = count(row.metricValues[0].value);
    }
    return {
      status: 'ok',
      audience: audience.rows?.[0] ? readAudience(audience.rows[0]) : { new: 0, active: 0 },
      daily: (daily.rows ?? []).map(row => ({ date: row.dimensionValues[0].value.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3'), ...readAudience(row) })),
      eventTotals,
      levelStatus: levelReport ? 'ok' : 'unavailable',
      levels: [...byLevel].sort(([left], [right]) => Number(left) - Number(right)),
      limited: [...reports, levelReport].some(isLimited),
      timeZone: daily.metadata?.timeZone || null,
    };
  };
}
