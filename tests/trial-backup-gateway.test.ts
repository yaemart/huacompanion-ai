import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createGateway } from "../scripts/lib/trial-backup-gateway.mjs";
const env = {
  APP_ENV: "trial",
  TRIAL_ACCESS_REQUIRED: "true",
  TRIAL_ACCESS_USER: "trial",
  TRIAL_ACCESS_PASSWORD: "p".repeat(40),
};
const authorization = "Basic " + Buffer.from("trial:" + "p".repeat(40)).toString("base64");
const listen = (server: http.Server) =>
  new Promise<number>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve((server.address() as { port: number }).port));
  });
const close = (server: http.Server) =>
  new Promise<void>((resolve) => {
    server.closeAllConnections();
    server.close(() => resolve());
  });
test("gateway keeps probe alive, denies gate, preserves cookies/body/streaming and isolates maintenance", async () => {
  const upstream = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    res.setHeader("Set-Cookie", ["staff=a; HttpOnly", "other=b"]);
    res.setHeader("Content-Type", "application/json");
    res.write(JSON.stringify({ cookie: req.headers.cookie, body, path: req.url }));
    res.end();
  });
  const upstreamPort = await listen(upstream);
  const gateway = createGateway({ env });
  const port = await listen(gateway.server);
  const url = "http://127.0.0.1:" + port;
  try {
    assert.equal((await fetch(url + "/api/health")).status, 200);
    assert.equal((await fetch(url + "/admin")).status, 503);
    gateway.ready(upstreamPort);
    assert.equal((await fetch(url + "/admin")).status, 401);
    const r = await fetch(url + "/admin?x=1", {
      method: "POST",
      headers: { authorization, cookie: "staff=synthetic" },
      body: "hello=world",
    });
    assert.equal(r.status, 200);
    assert.equal(r.headers.getSetCookie().length, 2);
    assert.deepEqual(await r.json(), {
      cookie: "staff=synthetic",
      body: "hello=world",
      path: "/admin?x=1",
    });
    gateway.maintain();
    assert.equal((await fetch(url + "/admin", { headers: { authorization } })).status, 503);
    assert.equal((await fetch(url + "/api/health", { method: "HEAD" })).status, 200);
  } finally {
    await close(gateway.server);
    await close(upstream);
  }
});

test("unexpected business-process exit is reported, planned maintenance exit is not", async () => {
  const { EventEmitter } = await import("node:events");
  const { nextSupervisor } = await import("../scripts/lib/trial-backup-gateway.mjs");
  const health = http.createServer((_req, res) => res.end("ok"));
  const port = await listen(health);
  let exits = 0;
  let child: any;
  const spawnProcess = () => {
    child = new EventEmitter();
    child.exitCode = null;
    child.signalCode = null;
    child.kill = (signal: string) => {
      child.signalCode = signal;
      child.emit("exit", null, signal);
    };
    return child;
  };
  try {
    const supervisor = nextSupervisor({
      env: {},
      internalPort: port,
      spawnProcess,
      onUnexpectedExit: () => {
        exits++;
      },
    });
    await supervisor.start();
    await supervisor.stop();
    assert.equal(exits, 0);
    await supervisor.start();
    child.exitCode = 1;
    child.emit("exit", 1);
    assert.equal(exits, 1);
  } finally {
    await close(health);
  }
});
