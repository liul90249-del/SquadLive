import { createServer as httpServer } from "node:http";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("SquadLive admin retry shows historical timeout and 429 then clears after success", { timeout: 15000 }, async () => {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));

  const directory = await mkdtemp(join(tmpdir(), "squadlive-activity-test-"));
  const admin = "local-activity-test-admin";
  const credential = "anon_" + "a".repeat(43);
  const deviceId = "10000000-0000-4000-8000-000000000001";
  const user = { id: "user_fixture", deviceId, coins: 300, lastIPAddress:"8.8.8.8", networkLookupStatus:"failed", networkLookupError:"timeout", networkUpdatedAt:new Date().toISOString(), createdAt: new Date(Date.now() - 60_000).toISOString() };
  await writeFile(join(directory, "store.json"), JSON.stringify({
    users: { [user.id]: user },
    partnerAnonymousAccounts: { anon_fixture: { walletUserId: user.id, createdAt: user.createdAt } },
    partnerAnonymousCredentials: { [createHash("sha256").update(credential).digest("hex")]: "anon_fixture" }
  }));

  let succeed=false;
  const mock = httpServer((req,res)=>{
    if (!succeed) { res.writeHead(429); res.end(); return; }
    res.end(JSON.stringify({success:true,connection:{org:"Apple Inc."}}));
  }).listen(0,"127.0.0.1");
  await once(mock,"listening");
  const child = spawn(process.execPath, ["server.js"], {
    cwd: new URL("../", import.meta.url),
    env: { PATH: process.env.PATH, PORT: String(port), DATA_DIR: directory, ADMIN_TOKEN: admin, IP_GEOLOCATION_BASE_URL: "http://127.0.0.1:"+mock.address().port },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let logs = "";
  child.stdout.on("data", data => logs += data);
  child.stderr.on("data", data => logs += data);

  function call(path, body, token) {
    return fetch(`http://127.0.0.1:${port}${path}`, {
      method: body ? "POST" : "GET",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
  }

  try {
    for (let i = 0; i < 100 && !logs.includes("backend listening"); i++) {
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    assert.match(logs, /backend listening/);
    const retry = "/v1/admin/products/squadlive/users/" + user.id + "/network";
    const profile = async () => (await (await call("/v1/admin/users/"+user.id,null,admin)).json()).user;
    assert.equal((await call(retry, {})).status,401);
    assert.equal((await profile()).networkLookupError,"查询超时");
    const failure=await call(retry,{},admin);
    assert.equal(failure.status,502);
    assert.match((await failure.json()).error,/429/);
    assert.match((await profile()).networkLookupError,/429/);
    succeed=true;
    assert.equal((await call(retry,{},admin)).status,200);
    const result=await profile();
    assert.equal(result.networkLookupError,"");
    assert.equal(result.possibleAppleNetwork,true);
    assert.equal(result.coins,300);
  } finally {
    mock.close();

    if (child.exitCode === null) {
      child.kill("SIGTERM");
      await once(child, "exit");
    }
    await rm(directory, { recursive: true, force: true });
  }
});
