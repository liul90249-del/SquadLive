// A read-only view of already completed rounds. Neither the prompt, the
// operation ID nor another account's entries may be supplied by the caller.
export function paidReplies(store, user, before, now = Date.now()) {
  const rounds = store.aiRoundAccounts?.[user.id]?.rounds || {};
  const records = [];
  for (const [id, entry] of Object.entries(rounds)) {
    const result = entry?.result;
    if (!(result?.chargedCoins > 0) || !result.answer) continue;
    const op = store.walletOperations?.[`squadlive-ai:${user.id}:${id}`];
    if (op?.userId !== user.id || op.type !== 'coin_spend' || op.coins !== -result.chargedCoins) continue;
    const age = now - Date.parse(op.createdAt);
    if (!(age >= 0 && age < 7 * 86400000)) continue;
    records.push({id, createdAt:op.createdAt, coins:result.chargedCoins,
      speaker:entry.speaker || 'AI', answer:result.answer});
  }
  records.sort((a,b)=>b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  const start = before ? records.findIndex(r=>r.id === before)+1 : 0;
  if (before && !start) return null;
  const items = records.slice(start,start+50);
  return {items, next:start+items.length < records.length ? items.at(-1).id : null};
}

// Only explicitly enabled, user-curated fields are accepted. Never load prior
// server transcripts. No raw birthday or unrelated profile fields.
export function selectedMemory(body) {
  const m = body.personalContext;
  if (m?.enabled !== true || body.interactionType !== 'user') return null;
  const fields = {};
  for (const [key, limit] of [['address',40],['interests',120],['topic',240]]) {
    if (typeof m[key] !== 'string') continue;
    const value = m[key].replace(/[\p{Cc}\p{Cf}]/gu,' ').trim().slice(0,limit);
    if (value) fields[key] = value;
  }
  return Object.keys(fields).length ? fields : null;
}
