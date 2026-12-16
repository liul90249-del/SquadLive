import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { liveInteractionReport } from "../live-interaction-report.mjs";

test("expired event coverage stays out of the measured denominator", () => {
  const session = { id: "old", userId: "u", startedAt: "2026-11-29T01:00:00.000Z", interactionVersion: 1, userInteracted: true };
  const report = liveInteractionReport({
    liveSessions: { old: session },
    liveEventPrunedThrough: "2026-11-29T02:00:00.000Z"
  }, { now: new Date("2026-11-30T10:00:00Z") });
  assert.equal(report.sessionsTotal, 1);
  assert.equal(report.legacyInput, 1);
  assert.equal(report.instrumented, 0);
  assert.equal(report.distribution.zero, 0);
});

test("admin funnel links user input to feedback, excludes openers and separates historical coverage", { timeout: 15000 }, async () => {
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const directory = await mkdtemp(join(tmpdir(), "squad-interaction-"));
  const child = spawn(process.execPath, ["server.js"], {
    cwd: new URL("../", import.meta.url),
    env: { PATH: process.env.PATH, PORT: String(port), DATA_DIR: directory, ADMIN_TOKEN: "local-interaction-test", IP_GEOLOCATION_ENABLED: "false" },
    stdio: ["ignore", "pipe", "pipe"]
  });
  const exit = once(child, "exit");
  try {
    let started = false;
    let errors = "";
    child.stderr.on("data", chunk => { errors += chunk; });
    const output = child.stdout[Symbol.asyncIterator]();
    while (!started) {
      const { value, done } = await output.next();
      assert.ok(!done, `server did not start: ${errors}`);
      started = String(value).includes("SquadLive backend listening");
    }
    const api = `http://127.0.0.1:${port}`;
    const deviceId = randomUUID();
    const sessionId = randomUUID();
    const historical = randomUUID();
    const silent = randomUUID();
    const first = randomUUID();
    const second = randomUUID();
    const third = randomUUID();
    let sequence = 0;
    const fields = (type, details = {}) => ({ deviceId, sessionId, eventId: randomUUID(), type, sequence: ++sequence, ...details });
    const send = async payload => fetch(api + "/v1/live/events", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload)
    });
    const post = async (type, details) => {
      const response = await send(fields(type, details));
      assert.equal(response.status, 200, await response.clone().text());
      return response.json();
    };
    await post("live_started", { sessionId: historical });
    await post("user_spoke", { sessionId: historical });
    await post("live_started", { sessionId: silent, interactionVersion: 1 });
    await post("ai_reply_displayed", { sessionId: silent });
    await post("live_started", { interactionVersion: 1, goal: "practice", environment: "debug", build: "42", appVersion: "1.10" });
    await post("interaction_diagnostic", { reason: "speech_reconnecting" });
    for (const reason of ["speech_reply_match", "speech_duplicate", "speech_fragment"]) {
      await post("interaction_diagnostic", { reason, transcript: "do not keep" });
    }
    await post("interaction_input", { turnId: first, channel: "voice", intent: "comments" });
    await post("interaction_outcome", { turnId: first, reason: "fallback" });
    await post("interaction_input", { turnId: second, channel: "voice", intent: "comments", repeated: true });
    await post("interaction_outcome", { turnId: second, reason: "command" });
    const final = fields("interaction_input", { turnId: third, channel: "text" });
    assert.equal((await send(final)).status, 200);
    assert.deepEqual(await (await send(final)).json(), { received: true, duplicate: true });
    await post("interaction_outcome", { turnId: third, reason: "quota_exhausted" });
    await post("live_ended", { durationSeconds: 10, goal:"listen",inputCount:3 });
    await post("interaction_goal", { goal:"listen",reason:"positive" });
    assert.equal((await send(fields("interaction_outcome", { turnId: third, reason: "arbitrary" }))).status, 400);
    const route = api + "/v1/admin/live-interactions?days=7";
    assert.equal((await fetch(route)).status, 401);
    const options = { headers: { authorization: "Bearer local-interaction-test" } };
    const reportResponse = await fetch(route, options);
    assert.equal(reportResponse.status, 200);
    const report = await reportResponse.json();
    const practice=report.purposes.groups.find(row=>row.goal==="practice");
    assert.equal(practice.complete,1);
    assert.equal(practice.positive,0);
    assert.equal(report.purposes.groups.find(row=>row.goal==="listen").positive,1);
    assert.equal(practice.firstOK,0);
    assert.equal(practice.recovered,1);
    const filtered=await (await fetch(route+"&environment=debug&build=42", options)).json();
    assert.equal(filtered.sessionsTotal,1);
    assert.equal(filtered.sessions[0].finalGoal,"listen");
    assert.equal(report.sessionsTotal, 3);
    assert.equal(report.users, 1);
    assert.equal(report.instrumented, 2);
    assert.equal(report.legacyInput, 1);
    assert.equal(report.input, 1);
    assert.equal(report.feedback, 1);
    assert.equal(report.continued, 1);
    assert.equal(report.distribution.zero, 1);
    assert.equal(report.distribution.twoToFour, 1);
    assert.deepEqual(report.channels, { voice: 2, text: 1 });
    assert.equal(report.byFirstChannel.voice.continued, 1);
    assert.deepEqual(report.reasons, { fallback: 1, command: 1, quota_exhausted: 1, speech_reconnecting: 1,
      speech_reply_match: 1, speech_duplicate: 1, speech_fragment: 1 });
    assert.deepEqual(report.repeated, { comments: 1 });
    assert.deepEqual(report.suspectedUnmatched, { comments: 1 });
    const detail = await (await fetch(route + "&session=" + sessionId, options)).json();
    assert.ok(!JSON.stringify(detail).includes("do not keep"));
    assert.deepEqual(detail.events.filter(event => event.type === "interaction_input").map(event => event.turn), [1, 2, 3]);
    const page = await (await fetch(api + "/admin")).text();
    assert.match(page, /data-section="interactions"/);
    assert.match(page, /最近可测场次/);
  } finally {
    child.kill();
    await exit;
    await rm(directory, { recursive: true, force: true });
  }
});
