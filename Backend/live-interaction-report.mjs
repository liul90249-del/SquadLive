import { validGoal, goalEvent, goalReport, reviewEvent, reviewReport } from "./live-goals.mjs";
const dayMilliseconds = 86_400_000;
const outcomes = new Set([
  "reply", "local_reply", "command", "confirmation_needed", "fallback", "quota_exhausted",
  "insufficient_coins", "service_error", "language_mismatch", "throttled", "interrupted"
]);
const diagnostics = new Set(["speech_unavailable", "speech_reconnecting",
  "speech_reply_match", "speech_fragment", "speech_duplicate"]);
const intents = new Set(["comments", "gifts", "audience_prompt", "language", "conversation", "goal"]);

export function interactionEvent(type, body) {
  if (type === "interaction_review") return reviewEvent(body);
  if (type === "interaction_goal") return goalEvent(body);
  if (type === "interaction_diagnostic") {
    return diagnostics.has(body.reason) ? { reason: body.reason } : null;
  }
  if (typeof body.turnId !== "string" || !/^[0-9a-f-]{36}$/i.test(body.turnId)) return null;
  const turnId = body.turnId;
  if (type === "interaction_input") {
    if (!["voice", "text"].includes(body.channel)) return null;
    return {
      turnId, goal:validGoal(body.goal),
      channel: body.channel,
      intent: intents.has(body.intent) ? body.intent : "conversation",
      repeated: body.repeated === true
    };
  }
  if (type === "interaction_outcome" && outcomes.has(body.reason)) {
    return { turnId, reason: body.reason };
  }
  return null;
}

function sessionInteraction(events) {
  const compareEvents = (a, b) => a.createdAt.localeCompare(b.createdAt) ||
    (a.sequence ?? 0) - (b.sequence ?? 0);
  const ordered = [...events].sort(compareEvents);
  const results = new Map();
  const inputs = new Map();
  for (const event of ordered) {
    if (event.type === "interaction_input" && !inputs.has(event.turnId)) inputs.set(event.turnId, event);
    if (event.type === "interaction_outcome" && !results.has(event.turnId)) results.set(event.turnId, event);
  }
  const turns = [...inputs.values()].map(input => ({ input, outcome: results.get(input.turnId) }));
  const first = turns[0];
  const firstSuccess = turns.map(({ outcome }) => outcome)
    .filter(outcome => ["reply", "local_reply", "command"].includes(outcome?.reason)).sort(compareEvents)[0];
  const continued = firstSuccess && turns.some(({ input }) =>
    input.createdAt > firstSuccess.createdAt ||
    (input.createdAt === firstSuccess.createdAt && input.sequence > firstSuccess.sequence)
  );
  const diagnostic = ordered.filter(event => event.type === "interaction_diagnostic");
  return { turns, first, firstSuccess, continued, diagnostic, ordered };
}

function counts(sessions) {
  return {
    sessionsTotal: sessions.length,
    users: new Set(sessions.map(({ session }) => session.userId)).size,
    instrumented: sessions.filter(({ session, covered }) => session.interactionVersion === 1 && covered).length,
    legacyInput: sessions.filter(({ session }) => session.userInteracted).length,
    input: sessions.filter(({ first }) => first).length,
    feedback: sessions.filter(({ firstSuccess }) => firstSuccess).length,
    continued: sessions.filter(({ continued }) => continued).length
  };
}

export function liveInteractionReport(store, { days = 7, now = new Date(), detail, environment, build } = {}) {
  const today = now.toISOString().slice(0, 10);
  const start = new Date(Date.parse(today) - (days - 1) * dayMilliseconds).toISOString();
  const allSessions = Object.values(store.liveSessions || {}).filter(session => session.startedAt)
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id));
  const events = Object.values(store.liveEvents || {}).filter(event => event.type?.startsWith("interaction_"));
  const earliestRetained = store.liveEventPrunedThrough;
  const firstSession = new Map();
  const eventsBySession = new Map();
  for (const session of allSessions) {
    if (!firstSession.has(session.userId)) firstSession.set(session.userId, session.id);
  }
  for (const event of events) {
    const list = eventsBySession.get(event.sessionId) || [];
    list.push(event);
    eventsBySession.set(event.sessionId, list);
  }

  const rows = allSessions.filter(session => session.startedAt >= start && session.startedAt <= now.toISOString()
    && (!environment || (session.environment || "unknown") === environment)
    && (!build || session.build === build))
    .map(session => {
      const covered = !earliestRetained || session.startedAt > earliestRetained;
      return {
        session,
        covered,
        firstLive: firstSession.get(session.userId) === session.id,
        ...sessionInteraction(session.interactionVersion === 1 && covered ? eventsBySession.get(session.id) || [] : [])
      };
    });

  if (detail) {
    const row = rows.find(({ session }) => session.id === detail && session.interactionVersion === 1);
    if (!row) return null;
    return {
      sessionId: row.session.id,
      covered: row.covered,
      events: row.ordered.map(({ type, createdAt, channel, reason, intent, repeated, turnId, goal }) =>
        ({ type, createdAt, channel, reason, intent, repeated, goal, turn: row.turns.findIndex(t => t.input.turnId === turnId) + 1 }))
    };
  }

  const measured = rows.filter(({ session, covered }) => session.interactionVersion === 1 && covered);
  const distribution = { zero: 0, one: 0, twoToFour: 0, fivePlus: 0 };
  const channels = { voice: 0, text: 0 };
  const reasons = {};
  const repeated = {};
  const suspectedUnmatched = {};
  const elapsed = [];
  for (const { session, turns, first, diagnostic } of measured) {
    distribution[turns.length === 0 ? "zero" : turns.length === 1 ? "one" : turns.length < 5 ? "twoToFour" : "fivePlus"]++;
    if (first) elapsed.push(Math.max(0, Date.parse(first.input.createdAt) - Date.parse(session.startedAt)) / 1000);
    for (const { input, outcome } of turns) {
      channels[input.channel]++;
      const reason = outcome?.reason || "no_result";
      reasons[reason] = (reasons[reason] || 0) + 1;
      if (input.repeated) repeated[input.intent] = (repeated[input.intent] || 0) + 1;
      if (input.intent !== "conversation" && ["reply", "fallback", "no_result"].includes(reason)) {
        suspectedUnmatched[input.intent] = (suspectedUnmatched[input.intent] || 0) + 1;
      }
    }
    for (const { reason } of diagnostic) reasons[reason] = (reasons[reason] || 0) + 1;
  }
  elapsed.sort((a, b) => a - b);
  const mostRecent = measured.slice().reverse();
  return {
    reviews:reviewReport(rows),
    purposes:goalReport(rows,store,today,start,now),
    today, start: start.slice(0, 10), ...counts(rows), distribution, channels, reasons, repeated, suspectedUnmatched,
    byFirstChannel: Object.fromEntries(["voice", "text"].map(channel =>
      [channel, counts(measured.filter(({ first }) => first?.input.channel === channel))])),
    firstInputMedian: elapsed.length ? (elapsed[Math.floor((elapsed.length - 1) / 2)] + elapsed[Math.floor(elapsed.length / 2)]) / 2 : null,
    firstLive: counts(rows.filter(row => row.firstLive)),
    returning: counts(rows.filter(row => !row.firstLive)),
    daily: Array.from({ length: days }, (_, index) => {
      const date = new Date(Date.parse(start) + index * dayMilliseconds).toISOString().slice(0, 10);
      return { date, ...counts(rows.filter(row => row.session.startedAt.startsWith(date))) };
    }),
    sessions: mostRecent.slice(0, 60).map(({ session, firstLive, first, turns, firstSuccess, continued, diagnostic }) => ({
      id: session.id, goal:session.goal, finalGoal:session.finalGoal, build:session.build, appVersion:session.appVersion, environment:session.environment, startedAt: session.startedAt, durationSeconds: session.durationSeconds,
      ended: Boolean(session.endedAt), firstLive, channel: first?.input.channel,
      turns: turns.length, feedback: firstSuccess?.reason, continued: Boolean(continued),
      lastOutcome: turns.at(-1)?.outcome?.reason, diagnostics: diagnostic.length
    }))
  };
}
