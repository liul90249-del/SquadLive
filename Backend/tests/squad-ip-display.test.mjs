import {readFileSync} from 'node:fs';
import {runInNewContext, Script} from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
const read = name => readFileSync(new URL('../'+name,import.meta.url),'utf8');
const html=read('admin.html'), js=read('server.js');
const ctx={window:{},state:{product:'squadlive'}};
runInNewContext(html.slice(html.indexOf('window.appleReviewIPLabel ='),html.indexOf('const state = {')),ctx);
runInNewContext(js.slice(js.indexOf('function ipFailureReason'),js.indexOf('function adminUserPublic')),ctx);
test('admin scripts compile',()=>{
  for(const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new Script(m[1]);
});
test('only Apple matches highlighted, unknown stays unknown',()=>{
 const badge=ctx.window.squadIPBadge;
 const user={lastIPAddress:'192.0.2.1',possibleAppleNetwork:true,networkLookupStatus:'complete'};
 assert.match(badge(user),/<strong.*疑似 Apple 网络/);
 assert.doesNotMatch(badge({...user,possibleAppleNetwork:false}),/<strong/);
 for(const status of ['pending','failed']) assert.match(badge({...user,networkLookupStatus:status}),/无法判断/);
 assert.equal(badge({}),'未采集 IP');
 assert.match(badge({ip:user.lastIPAddress,possibleAppleNetwork:true},user.lastIPAddress),/<strong/);
 ctx.state.product='other';
 assert.equal(badge(user),ctx.window.appleReviewIPLabel(user));
});
test('admin errors classified without exposing upstream text',()=>{
 for(const [msg,expected] of [['IP lookup returned HTTP 429',/限流/],['IP lookup returned HTTP 503',/503/],['The operation was aborted due to timeout',/超时/],['fetch failed',/连接失败/],['ip_result_save_failed',/保存失败/],['<script>',/^其他错误/],['',/未记录/]]) {
 assert.match(ctx.ipFailureReason({networkLookupStatus:'failed',networkLookupError:msg}),expected);
 }
 assert.equal(ctx.ipFailureReason({networkLookupStatus:'complete',networkLookupError:'timeout'}),'');
});
