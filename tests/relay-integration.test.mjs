import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { afterEach, describe, it } from "node:test";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const WebSocket = require("../relay-server/node_modules/ws");
const { createRelayServer } = await import(pathToFileURL("./relay-server/server.js").href);

const cleanups = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    try {
      await fn();
    } catch {
      // ignore cleanup errors
    }
  }
});

describe("Relay server authentication and device isolation", () => {
  it("fails closed without RELAY_SECRET unless explicitly allowed for local dev", () => {
    assert.throws(
      () => createRelayServer({ relaySecret: "", nodeEnv: "production", allowUnauthenticated: false }),
      /RELAY_SECRET is required/,
    );
  });

  it("rejects query secrets, requires first-frame auth, isolates duplicate deviceIds, and proxies HTTP", async () => {
    const relaySecret = "super-secret-relay-key-123";
    const relay = createRelayServer({
      relaySecret,
      nodeEnv: "production",
      heartbeatIntervalMs: 60_000,
      requestTimeoutMs: 5_000,
    });
    await new Promise((resolve) => relay.server.listen(0, "127.0.0.1", resolve));
    const port = relay.server.address().port;
    cleanups.push(() => relay.close());

    // Minimal health endpoint must not leak connected devices
    const healthRes = await fetch(`http://127.0.0.1:${port}/health`);
    assert.equal(healthRes.status, 200);
    assert.deepEqual(await healthRes.json(), { status: "ok" });

    // Query parameter secret must be rejected on WebSocket upgrade
    await assert.rejects(
      () =>
        new Promise((resolve, reject) => {
          const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?deviceId=pc-1&secret=${relaySecret}`);
          ws.on("open", () => {
            ws.close();
            resolve();
          });
          ws.on("error", reject);
          ws.on("unexpected-response", (_req, res) => {
            reject(new Error(`HTTP_${res.statusCode}`));
          });
        }),
      /HTTP_400|ECONNRESET/,
    );

    // Invalid secret in first-frame auth closes with 4001
    const badCloseCode = await new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
      ws.on("open", () => {
        ws.send(JSON.stringify({ type: "auth", deviceId: "pc-1", instanceId: "inst-1", secret: "wrong" }));
      });
      ws.on("close", (code) => resolve(code));
      ws.on("error", reject);
    });
    assert.equal(badCloseCode, 4001);

    // Start a tiny local backend HTTP server to test relay -> bridge proxy roundtrip
    const localBackend = createServer((req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ proxiedPath: req.url, status: "ok" }));
    });
    await new Promise((resolve) => localBackend.listen(0, "127.0.0.1", resolve));
    const backendPort = localBackend.address().port;
    cleanups.push(() => new Promise((resolve) => localBackend.close(() => resolve())));

    // Connect valid PC device via first-frame auth
    const pcWs = await new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
      ws.on("open", () => {
        ws.send(JSON.stringify({ type: "auth", deviceId: "zenith-pc", instanceId: "inst-A", secret: relaySecret }));
      });
      ws.on("message", async (raw) => {
        const msg = JSON.parse(raw.toString("utf8"));
        if (msg.type === "auth_ok") {
          resolve(ws);
          return;
        }
        if (msg.requestId && msg.path) {
          const upstream = await fetch(`http://127.0.0.1:${backendPort}${msg.path}`, { method: msg.method });
          const body = await upstream.text();
          ws.send(JSON.stringify({
            requestId: msg.requestId,
            status: upstream.status,
            headers: { "content-type": "application/json" },
            body,
          }));
        }
      });
      ws.on("error", reject);
    });
    cleanups.push(async () => {
      pcWs.close();
    });

    // Attacker trying to hijack same deviceId with a different instanceId must be rejected (4009)
    const hijackCode = await new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
      ws.on("open", () => {
        ws.send(JSON.stringify({ type: "auth", deviceId: "zenith-pc", instanceId: "attacker-inst", secret: relaySecret }));
      });
      ws.on("close", (code) => resolve(code));
      ws.on("error", reject);
    });
    assert.equal(hijackCode, 4009);

    // Spoofed response frame for a non-existent / unowned request must not affect legitimate HTTP proxy call
    pcWs.send(JSON.stringify({ requestId: "forged-req-id", status: 500, headers: {}, body: "forged" }));

    const proxyRes = await fetch(`http://127.0.0.1:${port}/r/zenith-pc/health`);
    assert.equal(proxyRes.status, 200);
    const proxyJson = await proxyRes.json();
    assert.equal(proxyJson.proxiedPath, "/health");
  });
});
