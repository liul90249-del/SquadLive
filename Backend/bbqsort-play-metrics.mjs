export const BBQ_DAY = 86400000;
const OFFSET = 8 * 3600000;
export const BBQ_HISTORY_DAYS = 30;

const dayOf = time => Math.floor((time + OFFSET) / BBQ_DAY);
const levels = () => Array.from({ length: 6 }, (_, index) => ({
  level: index + 1, reached: 0, completed: 0, starts: 0, wins: 0,
  timeouts: 0, exits: 0, revives: 0, timedAttempts: 0, activeMs: 0,
}));

function dateRange(days, now) {
  const today = dayOf(now);
  const end = days === -1 ? today - 1 : today;
  return [Math.max(today - BBQ_HISTORY_DAYS + 1, days === -1 ? end : end - days + 1), end];
}

function increment(stats, event) {
  if (event === 'bbq_level_start') stats.starts++;
  if (event === 'bbq_level_complete') stats.wins++;
  if (event === 'bbq_level_timeout') stats.timeouts++;
  if (event === 'bbq_level_exit') stats.exits++;
  if (event === 'bbq_level_revive') stats.revives++;
}

export function recordBBQPlayMetrics(player, events, now) {
  // Seed older installations from records still retained. Their elapsed time was not collected.
  const existing = player.playMetrics;
  const metrics = existing ?? { byDay: {}, attempts: {}, firstPlayedAt: null, highestPlayed: 0, highestCompleted: 0 };
  const oldestDay = dayOf(now) - BBQ_HISTORY_DAYS + 1;
  for (const event of existing ? events : [...player.events, ...events]) {
    if (event.level < 1) continue;
    const day = dayOf(event.at);
    if (day < oldestDay) continue;
    metrics.firstPlayedAt = Math.min(metrics.firstPlayedAt ?? event.at, event.at);
    metrics.highestPlayed = Math.max(metrics.highestPlayed, event.level);
    const daily = (metrics.byDay[day] ??= {});
    const stage = (daily[event.level] ??= { reached: 0, completed: 0, starts: 0, wins: 0, timeouts: 0, exits: 0, revives: 0 });
    stage.reached = 1;
    if (event.event === 'bbq_level_complete') {
      stage.completed = 1;
      metrics.highestCompleted = Math.max(metrics.highestCompleted, event.level);
    }
    increment(stage, event.event);
    if (event.attempt_id && event.active_ms !== undefined) {
      const attempt = (metrics.attempts[event.attempt_id] ??= { level: event.level, byDay: {} });
      if (attempt.level === event.level) {
        attempt.byDay[day] = Math.max(attempt.byDay[day] ?? 0, event.active_ms);
      }
    }
  }
  for (const day of Object.keys(metrics.byDay)) {
    if (Number(day) < oldestDay) delete metrics.byDay[day];
  }
  for (const [id, attempt] of Object.entries(metrics.attempts)) {
    // Preserve the largest older checkpoint so cumulative totals don't leak across the report window.
    for (const [day, active] of Object.entries(attempt.byDay)) {
      if (Number(day) < oldestDay) {
        attempt.beforeWindow = Math.max(attempt.beforeWindow ?? 0, active);
        delete attempt.byDay[day];
      }
    }
    if (!Object.keys(attempt.byDay).length) delete metrics.attempts[id];
  }
  player.playMetrics = metrics;
}

function timing(metric, first, last) {
  let activeMs = 0;
  let timedAttempts = 0;
  const byLevel = new Map();
  for (const attempt of Object.values(metric.attempts)) {
    let before = attempt.beforeWindow ?? 0;
    let during = 0;
    let observed = false;
    for (const [key, active] of Object.entries(attempt.byDay)) {
      const day = Number(key);
      if (day < first) before = Math.max(before, active);
      if (day >= first && day <= last) {
        observed = true;
        during = Math.max(during, active);
      }
    }
    if (!observed || during <= before) continue;
    const elapsed = during - before;
    const stage = byLevel.get(attempt.level) ?? { activeMs: 0, timedAttempts: 0 };
    stage.activeMs += elapsed;
    stage.timedAttempts++;
    byLevel.set(attempt.level, stage);
    activeMs += elapsed;
    timedAttempts++;
  }
  return { activeMs, timedAttempts, byLevel };
}

function getMetrics(player, now) {
  if (player.playMetrics) return player.playMetrics;
  const legacy = { events: player.events };
  recordBBQPlayMetrics(legacy, [], now);
  return legacy.playMetrics;
}

export function bbqPlayerProgress(player, now = Date.now()) {
  const metric = getMetrics(player, now);
  const [first, last] = dateRange(30, now);
  const { activeMs, timedAttempts } = timing(metric, first, last);
  return { firstPlayedAt: metric.firstPlayedAt, highestPlayed: metric.highestPlayed,
    highestCompleted: metric.highestCompleted, activeMs, timedAttempts };
}

export function reportBBQPlayMetrics(players, { days, now = Date.now() }) {
  const [first, last] = dateRange(days, now);
  const funnel = levels();
  const daily = new Map();
  let firstTimePlayers = 0;
  let activePlayers = 0;
  let timedPlayers = 0;
  let activeMs = 0;
  let timedAttempts = 0;
  for (const player of players) {
    const metric = getMetrics(player, now);
    const firstPlayed = metric.firstPlayedAt == null ? null : dayOf(metric.firstPlayedAt);
    if (firstPlayed !== null && firstPlayed >= first && firstPlayed <= last) firstTimePlayers++;
    const reached = new Set();
    const completed = new Set();
    for (const [key, stages] of Object.entries(metric.byDay)) {
      const day = Number(key);
      if (day < first || day > last) continue;
      const report = daily.get(day) ?? { firstTimePlayers: 0, activePlayers: 0, starts: 0, wins: 0, activeMs: 0 };
      report.activePlayers++;
      if (day === firstPlayed) report.firstTimePlayers++;
      report.activeMs += timing(metric, day, day).activeMs;
      for (const [level, stats] of Object.entries(stages)) {
        reached.add(level);
        if (stats.completed) completed.add(level);
        const stage = funnel[Number(level) - 1];
        for (const key of ['starts', 'wins', 'timeouts', 'exits', 'revives']) stage[key] += stats[key];
        report.starts += stats.starts;
        report.wins += stats.wins;
      }
      daily.set(day, report);
    }
    if (reached.size) activePlayers++;
    for (const level of reached) funnel[Number(level) - 1].reached++;
    for (const level of completed) funnel[Number(level) - 1].completed++;
    const measured = timing(metric, first, last);
    if (measured.timedAttempts > 0) timedPlayers++;
    activeMs += measured.activeMs;
    timedAttempts += measured.timedAttempts;
    for (const [level, values] of measured.byLevel) {
      funnel[level - 1].activeMs += values.activeMs;
      funnel[level - 1].timedAttempts += values.timedAttempts;
    }
  }
  return { firstTimePlayers, activePlayers, timedPlayers, activeMs, timedAttempts, funnel,
    daily: [...daily].sort(([a], [b]) => b - a).map(([day, counts]) => ({
      date: new Date(day * BBQ_DAY).toISOString().slice(0, 10), ...counts,
    })) };
}
