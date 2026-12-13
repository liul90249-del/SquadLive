const goals = ["listen","practice","host","explore"];
const actions = new Set(["menu","command_switch","practice_saved","practice_removed","practice_resumed",
  "positive","problem","share_started","share_completed","share_cancelled","share_failed","video_saved","audience_cue","cue_unavailable"]);
export const validGoal = value => goals.includes(value) ? value : undefined;
export function goalEvent(body) {
  return validGoal(body.goal) && actions.has(body.reason) ? {goal: body.goal, reason: body.reason} : null;
}
export function sessionMetadata(session, body) {
  const goal = validGoal(body.goal);
  if (body.type === "live_started" && !session.goal && goal) {
    session.goal = goal;
    session.environment = ["store","debug","sandbox"].includes(body.environment) ? body.environment : "unknown";
    for (const key of ["appVersion","build"]) {
      if (typeof body[key] === "string" && /^[0-9]+(?:[.][0-9]+){0,3}$/.test(body[key]) && body[key].length <= 24)
        session[key] = body[key];
    }
  }
  if (body.type === "live_ended" && goal) {
    session.finalGoal = goal;
    if (Number.isSafeInteger(body.inputCount) && body.inputCount >= 0)
      session.inputCount = Math.max(session.inputCount || 0, body.inputCount);
  }
}
export function goalGuidance(goal) {
  return ({
    listen: "The host wants company. Listen warmly. Acknowledge one concrete detail. No coaching, exercises, ratings, deadlines, or repeated questions. Offer advice only on request.",
    practice: "Help the host rehearse the chosen topic at their pace. Give one optional example or suggestion at a time. Only critique if asked.",
    host: "Respond like a friendly simulated audience member to the stream topic. Do not invent viewer actions or claim to operate controls.",
    explore: "Follow the current topic naturally. Avoid assuming a training goal, a mood or a desire for advice."
  })[validGoal(goal)] || "";
}

const ok = new Set(["reply","local_reply","command"]);
const day = 86400000;
const dateKey = value => value.slice(0,10);
const after = (a,b) => a.createdAt > b.createdAt || (a.createdAt === b.createdAt && a.sequence > b.sequence);
export function goalReport(rows, store, today, start, now) {
  const groups = [...goals,"unknown"].map(goal => {
    const set = rows.filter(r => (r.session.goal || "unknown") === goal);
    const users = new Set(set.map(r=>r.session.userId));
    const measured = set.filter(r=>r.covered && r.session.interactionVersion === 1);
    const completed = measured.filter(r=>r.session.endedAt && r.session.inputCount === r.turns.length);
    const spoken = completed.filter(r=>r.first);
    const success = spoken.filter(r=>ok.has(r.first.outcome?.reason));
    const failed = spoken.filter(r=>r.first.outcome && !ok.has(r.first.outcome.reason));
    const retained = n => {
      const cohort = completed.filter(r=>r.firstLive && dateKey(r.session.startedAt) < today);
      const target = r=>new Date(Date.parse(r.session.startedAt)+day*n).toISOString().slice(0,10);
      const ready = cohort.filter(r=>target(r)<today);
      const active = new Set(rows.filter(r=>r.covered && r.first).map(r=>r.session.userId+"|"+dateKey(r.session.startedAt)));
      return [ready.filter(r=>active.has(r.session.userId+"|"+target(r))).length,ready.length];
    };
    const activity = rows.filter(r=>r.covered && r.ordered.some(e=>e.type==="interaction_goal" && e.goal===goal));
    const action = name => activity.filter(r=>r.ordered.some(e=>e.type==="interaction_goal" && e.goal===goal && e.reason===name)).length;
    return {goal,actionSessions:activity.length,users:users.size,sessions:set.length,complete:completed.length,
      changed:measured.filter(r=>r.ordered.some(e=>["menu","command_switch"].includes(e.reason))).length,
      first30:spoken.filter(r=>Date.parse(r.first.input.createdAt)-Date.parse(r.session.startedAt)<=30000).length,
      inputs:spoken.length,firstOK:success.length,failed:failed.length,missing:spoken.length-success.length-failed.length,
      recovered:failed.filter(r=>r.turns.slice(1).some(t=>ok.has(t.outcome?.reason) && after(t.input,r.first.outcome))).length,
      continued:success.filter(r=>r.turns.slice(1).some(t=>after(t.input,r.first.outcome) &&
        Date.parse(t.input.createdAt)-Date.parse(r.first.outcome.createdAt)<=60000)).length,
      d1:retained(1),d7:retained(7),positive:action("positive"),problem:action("problem"),
      bookmarks:action("practice_saved"),resumed:action("practice_resumed"),cues:action("audience_cue"),
      shared:action("share_completed"),saved:action("video_saved"),
      shareRequested:action("share_started"),shareFailed:action("share_failed"),shareCancelled:action("share_cancelled"),
      aiCoins:0,viewerCoins:0,recharges:0,subscriptions:0,charged:0,delivered:0,continuedAfterSpend:0};
  });
  const byGoal = new Map(groups.map(g=>[g.goal,g]));
  const accounts = new Map(), rounds = new Map();
  for (const r of rows) {
    if (!accounts.has(r.session.userId)) accounts.set(r.session.userId,[]);
    accounts.get(r.session.userId).push(r.session);
    for(const turn of r.turns) rounds.set("squadlive-ai:"+r.session.userId+":"+turn.input.turnId.toLowerCase(),{turn,r});
  }
  // Never allocate a purchase by proximity when an account used more than one goal.
  const unattributed = {viewerCoins:0,recharges:0,subscriptions:0,aiCoins:0};
  function owner(id) {
    const sessions = accounts.get(id);
    if (!sessions) return null;
    const keys = new Set(sessions.map(s=>s.goal));
    return keys.size===1 && sessions[0].goal && sessions.every(s=>s.finalGoal===s.goal) && !switchers.has(id)
      ? byGoal.get(sessions[0].goal) : unattributed;
  }
  const switchers = new Set(rows.filter(r=>r.ordered.some(e=>["menu","command_switch"].includes(e.reason))).map(r=>r.session.userId));
  const inRange = time => time && time>=start && time<=now.toISOString();
  for(const tx of Object.values(store.coinTransactions || {})) {
    if(!inRange(tx.createdAt)) continue;
    const group=owner(tx.userId);
    if(!group) continue;
    if(tx.type==="coin_purchase" && tx.environment==="Production" && tx.source==="app_store_verified") group.recharges++;
    if(tx.type!=="coin_spend" || !(tx.coins<0)) continue;
    if(tx.note==="AI reply unlock") {
      const match=rounds.get(tx.platformTransactionId);
      if(!match || match.r.session.userId!==tx.userId){unattributed.aiCoins-=tx.coins;continue;}
      const {r,turn}=match;
      const g=byGoal.get(turn.input.goal || r.session.goal || "unknown");
      g.aiCoins-=tx.coins;g.charged++;
      if(turn.outcome?.reason==="reply") {
        g.delivered++;
        if(r.turns.some(t=>after(t.input,turn.outcome)))g.continuedAfterSpend++;
      }
    } else if (/^(live|lobby):\d+ viewers$/.test(tx.note)) group.viewerCoins-=tx.coins;
  }
  for (const sub of Object.values(store.vipSubscriptions || {})) {
    if (sub.environment==="Production" && inRange(sub.startedAt) && sub.status!=="revoked" && sub.amountCents>0) {
      const g=owner(sub.userId);if(g) g.subscriptions++;
    }
  }
  return {groups,unattributed};
}

const reviewDecisions = ["cooldown","short","no_reply","one_reply","issue","no_recording","sessions","replies","eligible"];
const reviewResults = ["requested","requested_save","left","busy","inactive"];
export function reviewEvent(body) {
  const goal = validGoal(body.goal);
  return goal && [...reviewDecisions,...reviewResults,"earlier_candidate"].includes(body.reason)
    ? {goal,reason:body.reason} : null;
}

// Attribute to the live start date. Replays and late delivery count at most once per session.
export function reviewReport(rows) {
  const ended = rows.filter(r => r.session.endedAt);
  const measured = ended.filter(r=>r.covered).map(r=>{
    const events = r.ordered.filter(e=>e.type==="interaction_review");
    const check = events.find(e=>reviewDecisions.includes(e.reason));
    if (!check) return null;
    const has = reason => events.some(e=>e.reason===reason);
    const eligible = check.reason==="eligible";
    return {user:r.session.userId, goal:check.goal, decision:check.reason,
      candidate:["no_recording","sessions","replies"].includes(check.reason) && has("earlier_candidate"),
      result:eligible ? reviewResults.find(has) || "pending" : null};
  }).filter(Boolean);
  const summarize = list=>{
    const count = (key, value)=>list.filter(r=>r[key]===value).length;
    const users = subset=>new Set(subset.map(r=>r.user)).size;
    const checks=list.filter(r=>r.result);
    const requested=list.filter(r=>r.result==="requested" || r.result==="requested_save");
    const missed=list.filter(r=>r.candidate);
    const existing=new Set(checks.map(r=>r.user));
    return {checks:list.length,users:users(list),eligibleUsers:existing.size,requestedUsers:users(requested),
      earlier:missed.length,additionalUsers:users(missed.filter(r=>!existing.has(r.user))),
      ...Object.fromEntries(reviewDecisions.map(d=>[d,count("decision",d)])),
      ...Object.fromEntries([...reviewResults,"pending"].map(d=>[d,count("result",d)])),
      recapRequests:count("result","requested"),requested:requested.length};
  };
  return {ended:ended.length,...summarize(measured),
    groups:goals.map(goal=>({goal,...summarize(measured.filter(r=>r.goal===goal))})).filter(g=>g.checks)};
}
