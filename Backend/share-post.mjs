// Only return a link that the reviewer may safely open. No outbound requests.
// Shape checks cannot establish publication, ownership or short-link destination.
export function sharePost(value) {
  if (typeof value !== 'string' || value.length > 8192) return null;
  const links = value.match(/https?:\/\/[^\s<>"“”]+/gi) || [];
  if (links.length !== 1) return null;
  const raw = links[0].replace(/[.,!?)］\]，。！）]+$/u, '');
  if (Buffer.byteLength(raw) > 2048 || raw.includes('\\') || !/^https:\/\/[a-z0-9.]+\//i.test(raw)) return null;
  const path = raw.split(/[?#]/)[0].replace(/^https:\/\/[^/]+/i, '');
  let url;
  try { url = new URL(raw); } catch { return null; }
  if (url.pathname !== path || url.username || url.password || url.port) return null;
  const host = url.hostname;
  const result = (platform, link, key, shortLink = false) => ({platform, link, key, shortLink});
  if (['www.instagram.com','instagram.com','m.instagram.com'].includes(host)) {
    const share = path.match(/^\/share\/(reel|p)\/([A-Za-z0-9_-]{5,64})\/?$/);
    if (share) return result('Instagram', 'https://www.instagram.com/share/'+share[1]+'/'+share[2]+'/', 'ig-share:'+share[2], true);
    const post = path.match(/^\/(?:[A-Za-z0-9_.]{1,30}\/)?(reel|reels|p|tv)\/([A-Za-z0-9_-]{5,64})\/?$/);
    if (post) return result('Instagram', 'https://www.instagram.com/'+(post[1] === 'reels' ? 'reel' : post[1])+'/'+post[2]+'/', 'ig:'+post[2]);
  }
  if (['www.tiktok.com','tiktok.com','m.tiktok.com'].includes(host)) {
    const video = path.match(/^\/@([A-Za-z0-9_.]{1,32})\/video\/([0-9]{10,22})\/?$/);
    if (video) return result('TikTok', 'https://www.tiktok.com/@'+video[1]+'/video/'+video[2], 'tt:'+video[2]);
    const share = path.match(/^\/t\/([A-Za-z0-9_-]{5,64})\/?$/);
    if (share) return result('TikTok', 'https://www.tiktok.com/t/'+share[1]+'/', 'tt-share:'+share[1], true);
  }
  if (['vm.tiktok.com','vt.tiktok.com'].includes(host)) {
    const share = path.match(/^\/([A-Za-z0-9_-]{5,64})\/?$/);
    if (share) return result('TikTok', 'https://'+host+'/'+share[1]+'/', 'tt-share:'+share[1], true);
  }
  return null;
}

export function proofSummary(item) {
  const post = sharePost(item.proofLink);
  const kind = !item.proofLink ? (item.screenshotBase64 ? 'screenshot' : 'missing')
    : !post ? 'invalid' : post.platform !== item.platform ? 'mismatch'
    : post.shortLink ? 'short' : 'post';
  return { proofType: kind, reviewLink: post && post.platform === item.platform ? post.link : null };
}

// Store the schedule with each claim. Pending posts keep the terms shown at submission.
export const rewardSchedule = {
  version: 'likes-v1',
  baseCoins: 100,
  tiers: [
    { likes: 0, total: 600 },
    { likes: 100, total: 1500 },
    { likes: 1000, total: 5000 },
    { likes: 10000, total: 20000 },
    { likes: 100000, total: 100000 }
  ]
};

export function postKey(item) {
  return item.verifiedPostKey || item.postKey || sharePost(item.proofLink)?.key;
}

export function reviewAward(item, body) {
  if (!item.schedule) {
    const bonus = Number(body.bonusCoins ?? 0);
    return Number.isSafeInteger(bonus) && bonus >= 0 && bonus <= 10000 &&
      (body.status === 'approved' || bonus === 0)
      ? { bonus } : { error: '旧版追加奖励须为 0 至 10000 的整数，拒绝时为 0' };
  }
  if (body.bonusCoins != null) return { error: '新版奖励按点赞数自动计算，请刷新审核页' };
  if (body.status === 'rejected') return body.note?.trim?.() ? { bonus: 0 } : {error:'请填写拒绝原因'};
  const likes = body.verifiedLikes;
  if (body.postChecked !== true || !Number.isSafeInteger(likes) || likes < 0)
    return { error: '请核实原创公开作品并填写非负整数点赞数' };
  const original = sharePost(item.proofLink);
  const direct = original?.shortLink ? sharePost(body.directLink) : original;
  if (!direct || direct.shortLink || direct.platform !== item.platform)
    return { error: '请填写短链接跳转后同平台的作品直达链接' };
  const total = item.schedule.tiers.filter(t => likes >= t.likes).at(-1).total;
  return { bonus: total - item.schedule.baseCoins, verifiedLikes: likes,
    verifiedPostKey: direct.key, verifiedPostLink: direct.link };
}
