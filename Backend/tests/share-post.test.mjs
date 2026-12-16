import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {proofSummary,sharePost} from '../share-post.mjs';
const cases = JSON.parse(readFileSync(new URL('./share-post-cases.json', import.meta.url)));
test('post shapes match the iOS fixtures and remove tracking data', () => {
  for (const [platform,input,link] of cases) {
    const post = sharePost(input);
    assert.equal(post?.platform ?? null,platform,input);
    assert.equal(post?.link ?? null,link,input);
  }
});
test('admin distinguishes historical evidence without opening arbitrary links', () => {
  assert.equal(proofSummary({}).proofType,'missing');
  assert.equal(proofSummary({screenshotBase64:'photo'}).proofType,'screenshot');
  assert.equal(proofSummary({proofLink:'https://other.example/'}).reviewLink,null);
  assert.equal(proofSummary({platform:'Instagram',proofLink:cases[1][1]}).proofType,'mismatch');
  assert.equal(proofSummary({platform:'TikTok',proofLink:cases[1][1]}).proofType,'short');
  assert.equal(proofSummary({platform:'TikTok',proofLink:cases[0][1]}).proofType,'post');
});

import {rewardSchedule,reviewAward} from '../share-post.mjs';
test('like boundaries use the frozen total minus the daily credit, not a client-supplied bonus',()=>{
  const item={schedule:rewardSchedule,platform:'Instagram',proofLink:'https://instagram.com/reel/ABCdef_12/'};
  const review=verifiedLikes=>reviewAward(item,{status:'approved',verifiedLikes,postChecked:true});
  for(const [likes,total] of [[0,600],[99,600],[100,1500],[999,1500],[1000,5000],[9999,5000],[10000,20000],[99999,20000],[100000,100000],[9999999,100000]])
    assert.equal(review(likes).bonus,total-100);
  for(const invalid of [null,-1,0.5,undefined,'100000',Infinity,Number.MAX_SAFE_INTEGER+1]) assert.ok(review(invalid).error);
  assert.ok(reviewAward(item,{status:'approved',verifiedLikes:120000,bonusCoins:99999,postChecked:true}).error);
});
