import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { pathToFileURL } from "node:url";

const distUrl = (rel) => pathToFileURL(path.resolve("dist", rel)).href;

const { createBridgeServer } = await import(distUrl("bridge.js"));
const { BridgeAuthManager, generatePairCode, generateSessionToken } = await import(distUrl("security/sessions.js"));
const { SecurityAuditLogger } = await import(distUrl("security/audit-log.js"));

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

async function startTestBridge(overrides = {}) {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "zenith-bridge-test-"));
  const workspaceDir = path.join(rootDir, "workspace");
  const queueDir = path.join(rootDir, "tasks");
  fs.mkdirSync(workspaceDir, { recursive: true });
  fs.mkdirSync(queueDir, { recursive: true });
  fs.writeFileSync(path.join(workspaceDir, "README.md"), "# Test Workspace\n");

  const pairCode = generatePairCode();
  const token = generateSessionToken();
  const authManager = new BridgeAuthManager({
    initialToken: token,
    initialTokenSource: "generated",
    initialPairCode: pairCode,
    sessionStorePath: path.join(rootDir, ".zenith-sessions.json"),
    tokenFilePath: path.join(rootDir, ".zenith-token"),
    tokenTtlMs: 3600_000,
  });

  const policy = {
    bridgeHost: "127.0.0.1",
    allowLan: false,
    allowUnrestrictedModes: false,
    trustedProxies: new Set(["127.0.0.1", "::1"]),
    trustCloudflareHeaders: false,
    maxConcurrentRequests: 16,
    maxBodyBytes: 1024 * 1024,
    maxUploadBodyBytes: 20 * 1024 * 1024,
    maxUploadDecodedBytes: 15 * 1024 * 1024,
    ...overrides.policy,
  };

  const bridge = createBridgeServer({
    config: {
      defaultWorkspacePath: workspaceDir,
      rawQueueDir: "tasks",
      defaultQueueDir: queueDir,
      projectsMap: { demo: workspaceDir },
    },
    policy,
    authManager,
    auditLogger: new SecurityAuditLogger({ silentConsole: true }),
  });

  await new Promise((resolve) => bridge.server.listen(0, "127.0.0.1", resolve));
  const address = bridge.server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  cleanups.push(async () => {
    await bridge.close();
    fs.rmSync(rootDir, { recursive: true, force: true });
  });

  return { baseUrl, token, pairCode, workspaceDir, bridge };
}

describe("Bridge HTTP integration", () => {
  it("protects /health with auth, enforces rate limiting, pair exchange, and session revocation", async () => {
    const { baseUrl, token, pairCode } = await startTestBridge();

    // Unauthenticated /health must reject with 401 and no-store cache headers
    const unauthHealth = await fetch(`${baseUrl}/health`);
    assert.equal(unauthHealth.status, 401);
    assert.match(unauthHealth.headers.get("cache-control") || "", /no-store/);

    // Authenticated /health returns 200 with no-store
    const authHealth = await fetch(`${baseUrl}/health`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(authHealth.status, 200);
    assert.match(authHealth.headers.get("cache-control") || "", /no-store/);
    const authBody = await authHealth.json();
    assert.equal(authBody.status, "ok");

    // Pair exchange succeeds once and fails replay
    const pairRes = await fetch(`${baseUrl}/pair/exchange`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pairCode, deviceId: "android_test_1", deviceName: "Test Phone" }),
    });
    assert.equal(pairRes.status, 200);
    const pairJson = await pairRes.json();
    assert.ok(pairJson.token);
    assert.ok(pairJson.sessionId);

    const replayPair = await fetch(`${baseUrl}/pair/exchange`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pairCode }),
    });
    assert.equal(replayPair.status, 401);

    // Valid token accesses /sessions and revokes paired device session
    const sessionsRes = await fetch(`${baseUrl}/auth/sessions`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(sessionsRes.status, 200);
    const sessionsJson = await sessionsRes.json();
    assert.ok(sessionsJson.sessions.some((s) => s.id === pairJson.sessionId));

    const revokeRes = await fetch(`${baseUrl}/auth/sessions/${pairJson.sessionId}/revoke`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(revokeRes.status, 200);

    // Revoked token must now receive 401
    const revokedHealth = await fetch(`${baseUrl}/health`, {
      headers: { Authorization: `Bearer ${pairJson.token}` },
    });
    assert.equal(revokedHealth.status, 401);

    // Clear prior failures via valid request, then exceed 5 auth failures -> 429 + Retry-After
    const resetRes = await fetch(`${baseUrl}/health`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(resetRes.status, 200);

    for (let i = 0; i < 4; i++) {
      const fail = await fetch(`${baseUrl}/projects`, {
        headers: { Authorization: "Bearer wrong-token" },
      });
      assert.equal(fail.status, 401);
    }
    const blocked = await fetch(`${baseUrl}/projects`, {
      headers: { Authorization: "Bearer wrong-token" },
    });
    assert.equal(blocked.status, 429);
    assert.ok(blocked.headers.get("retry-after"));
  });

  it("enforces remote permission restrictions, upload validation, idempotent tasks, and control endpoints", async () => {
    const { baseUrl, token, workspaceDir } = await startTestBridge();
    const authHeaders = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };

    // Auto and Turbo modes must be rejected with 403 by default
    const autoRes = await fetch(`${baseUrl}/windows/set-permission-mode`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ mode: "Auto" }),
    });
    assert.equal(autoRes.status, 403);

    const turboRes = await fetch(`${baseUrl}/windows/set-permission-mode`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ mode: "Turbo" }),
    });
    assert.equal(turboRes.status, 403);

    // Reject disallowed script extensions on /uploads
    const badUpload = await fetch(`${baseUrl}/uploads`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        filename: "payload.exe",
        mimeType: "application/x-msdownload",
        dataBase64: Buffer.from("MZ").toString("base64"),
      }),
    });
    assert.equal(badUpload.status, 415);

    // Reject path traversal filenames with 403
    const pngBase64 = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").toString("base64");
    const traversalUpload = await fetch(`${baseUrl}/uploads`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        filename: "../../evil.png",
        mimeType: "image/png",
        dataBase64: pngBase64,
      }),
    });
    assert.equal(traversalUpload.status, 403);

    // Valid PNG upload saves inside .zenith-uploads
    const goodUpload = await fetch(`${baseUrl}/uploads`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        filename: "screenshot test.png",
        mimeType: "image/png",
        dataBase64: pngBase64,
      }),
    });
    assert.equal(goodUpload.status, 201);
    const uploadJson = await goodUpload.json();
    assert.ok(uploadJson.id);
    assert.ok(uploadJson.relativePath.startsWith(".zenith-uploads/"));
    assert.ok(fs.existsSync(path.join(workspaceDir, uploadJson.relativePath)));

    // Workspace tree, git status, agent status, logs
    const treeRes = await fetch(`${baseUrl}/workspace/tree?limit=10`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(treeRes.status, 200);
    const treeJson = await treeRes.json();
    assert.ok(treeJson.items.some((item) => item.path === "README.md"));

    const gitRes = await fetch(`${baseUrl}/workspace/git-status`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(gitRes.status, 200);

    const agentRes = await fetch(`${baseUrl}/agent/status`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(agentRes.status, 200);
    const agentJson = await agentRes.json();
    assert.ok(agentJson.state);

    const logsRes = await fetch(`${baseUrl}/logs?limit=10`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(logsRes.status, 200);

    // Idempotent POST /windows/dispatch (queue fallback when no window selected) prevents duplicate task creation
    const idemKey = "test-idem-dispatch-123";
    const dispatchPayload = {
      projectName: "demo",
      title: "Idempotent check",
      instruction: "Verify only one queued task is created",
    };
    const t1 = await fetch(`${baseUrl}/windows/dispatch`, {
      method: "POST",
      headers: { ...authHeaders, "Idempotency-Key": idemKey },
      body: JSON.stringify(dispatchPayload),
    });
    const t2 = await fetch(`${baseUrl}/windows/dispatch`, {
      method: "POST",
      headers: { ...authHeaders, "Idempotency-Key": idemKey },
      body: JSON.stringify(dispatchPayload),
    });
    assert.equal(t1.status, 201);
    assert.equal(t2.status, 201);
    const j1 = await t1.json();
    const j2 = await t2.json();
    assert.equal(j1.taskId, j2.taskId);

    const historyRes = await fetch(`${baseUrl}/tasks`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(historyRes.status, 200);
    const historyJson = await historyRes.json();
    assert.equal(historyJson.tasks.length, 1);
  });
});
