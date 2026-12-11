import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { pathToFileURL } from "node:url";

const distUrl = (rel) => pathToFileURL(path.resolve("dist", rel)).href;

const { resolveClientIp, BoundedAuthRateLimiter } = await import(distUrl("security/rate-limiter.js"));
const { BridgeAuthManager, generatePairCode, generateSessionToken } = await import(distUrl("security/sessions.js"));
const {
  ForbiddenPathError,
  assertCanonicalPathInsideRoot,
  getSafeCanonicalRoot,
} = await import(distUrl("path-safety.js"));
const { IdempotencyStore } = await import(distUrl("security/idempotency.js"));
const { SecurityAuditLogger } = await import(distUrl("security/audit-log.js"));

const tempDirs = [];

function createTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zenith-sec-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup failures
    }
  }
});

describe("Proxy trust boundaries", () => {
  const policy = {
    trustedProxies: new Set(["127.0.0.1", "::1"]),
    trustCloudflareHeaders: true,
  };

  it("ignores spoofed X-Forwarded-For and CF-Connecting-IP from untrusted peers", () => {
    const req = {
      socket: { remoteAddress: "203.0.113.45" },
      headers: {
        "cf-connecting-ip": "198.51.100.10",
        "x-forwarded-for": "10.0.0.5, 198.51.100.10",
      },
    };
    assert.equal(resolveClientIp(req, policy), "203.0.113.45");
  });

  it("honors CF-Connecting-IP and X-Forwarded-For when direct peer is a trusted proxy", () => {
    const reqCf = {
      socket: { remoteAddress: "127.0.0.1" },
      headers: {
        "cf-connecting-ip": "198.51.100.77",
        "x-forwarded-for": "198.51.100.1",
      },
    };
    assert.equal(resolveClientIp(reqCf, policy), "198.51.100.77");

    const reqXff = {
      socket: { remoteAddress: "::ffff:127.0.0.1" },
      headers: {
        "x-forwarded-for": "198.51.100.55, 127.0.0.1",
      },
    };
    assert.equal(resolveClientIp(reqXff, policy), "198.51.100.55");
  });
});

describe("BoundedAuthRateLimiter", () => {
  it("blocks an IP after 5 failed attempts and resets on success", () => {
    let now = 1_000_000;
    const limiter = new BoundedAuthRateLimiter({
      maxFailures: 5,
      windowMs: 5 * 60 * 1000,
      blockMs: 15 * 60 * 1000,
      cleanupIntervalMs: 0,
      now: () => now,
    });

    for (let i = 0; i < 4; i++) {
      const res = limiter.recordFailure("198.51.100.9");
      assert.equal(res.blocked, false);
    }

    const blockedRes = limiter.recordFailure("198.51.100.9");
    assert.equal(blockedRes.blocked, true);
    assert.ok(blockedRes.retryAfterSec >= 899);
    assert.equal(limiter.checkBlocked("198.51.100.9").blocked, true);

    // Advance past block period
    now += 15 * 60 * 1000 + 1;
    assert.equal(limiter.checkBlocked("198.51.100.9").blocked, false);

    // Verify success clears failures
    limiter.recordFailure("198.51.100.10");
    limiter.recordSuccess("198.51.100.10");
    assert.equal(limiter.checkBlocked("198.51.100.10").blocked, false);
  });

  it("evicts oldest entries cleanly when capacity bound is reached", () => {
    const limiter = new BoundedAuthRateLimiter({
      maxFailures: 5,
      maxEntries: 3,
      cleanupIntervalMs: 0,
    });
    limiter.recordFailure("1.1.1.1");
    limiter.recordFailure("2.2.2.2");
    limiter.recordFailure("3.3.3.3");
    limiter.recordFailure("4.4.4.4");
    assert.ok(limiter.size() <= 3);
  });
});

describe("BridgeAuthManager sessions, pair codes, expiration, and rotation", () => {
  it("burns single-use pair codes, rejects expired/revoked sessions across restarts, and revokes on rotate", () => {
    const dir = createTempDir();
    const sessionStorePath = path.join(dir, ".zenith-sessions.json");
    const tokenFilePath = path.join(dir, ".zenith-token");
    const pairCode = generatePairCode();
    const initialToken = generateSessionToken();
    let now = 1_700_000_000_000;

    const manager = new BridgeAuthManager({
      initialToken,
      initialTokenSource: "generated",
      initialPairCode: pairCode,
      sessionStorePath,
      tokenFilePath,
      tokenTtlMs: 60_000,
      now: () => now,
    });

    assert.equal(manager.verifyToken(initialToken).ok, true);

    const paired = manager.exchangePairCode(pairCode, {
      deviceId: "dev_android_1",
      deviceName: "Pixel Test",
    });
    assert.equal(paired.ok, true);
    if (!paired.ok) return;

    // Replay same pairCode must fail
    const replay = manager.exchangePairCode(pairCode, { deviceId: "dev_attacker" });
    assert.equal(replay.ok, false);
    if (!replay.ok) {
      assert.equal(replay.reason, "missing");
    }

    assert.equal(manager.verifyToken(paired.token).ok, true);

    // Rotate revokes active sessions and issues a new pair code
    const rotated = manager.rotate();
    assert.equal(manager.verifyToken(paired.token).ok, false);
    assert.equal(manager.verifyToken(paired.token).revoked, true);
    assert.equal(manager.verifyToken(rotated.token).ok, true);

    // Reload manager from disk with same revoked initialToken: it must NOT become valid again!
    const reloaded = new BridgeAuthManager({
      initialToken: paired.token,
      initialTokenSource: "file",
      sessionStorePath,
      tokenFilePath,
      tokenTtlMs: 60_000,
      now: () => now,
    });
    assert.equal(reloaded.verifyToken(paired.token).ok, false);

    // Advance clock past TTL -> rotated token expires and fails verification
    now += 61_000;
    const expiredCheck = reloaded.verifyToken(rotated.token);
    assert.equal(expiredCheck.ok, false);
    assert.equal(expiredCheck.expired, true);
  });
});

describe("Path safety and symlink protection", () => {
  it("blocks parent traversal and symlinks while allowing canonical workspace children", () => {
    const dir = createTempDir();
    const rootDir = path.join(dir, "workspace");
    const outsideDir = path.join(dir, "outside");
    fs.mkdirSync(rootDir, { recursive: true });
    fs.mkdirSync(outsideDir, { recursive: true });

    const safeFile = path.join(rootDir, "hello.txt");
    const secretFile = path.join(outsideDir, "secret.txt");
    fs.writeFileSync(safeFile, "ok");
    fs.writeFileSync(secretFile, "top-secret");

    const resolvedSafe = assertCanonicalPathInsideRoot(safeFile, rootDir, { mustExist: true });
    assert.ok(resolvedSafe.startsWith(getSafeCanonicalRoot(rootDir)));

    assert.throws(
      () => assertCanonicalPathInsideRoot(path.join(rootDir, "..", "outside", "secret.txt"), rootDir),
      ForbiddenPathError,
    );

    const symlinkPath = path.join(rootDir, "link.txt");
    let createdLink = false;
    try {
      fs.symlinkSync(secretFile, symlinkPath);
      createdLink = true;
    } catch {
      // Unprivileged Windows users without Developer Mode cannot create file symlinks; skip symlink assertion if EPERM
    }
    if (createdLink) {
      assert.throws(
        () => assertCanonicalPathInsideRoot(symlinkPath, rootDir, { mustExist: true }),
        ForbiddenPathError,
      );
    }
  });
});

describe("IdempotencyStore & SecurityAuditLogger", () => {
  it("tracks in-flight vs completed requests cleanly", () => {
    const store = new IdempotencyStore({ maxEntries: 50, ttlMs: 60_000 });
    assert.deepEqual(store.begin("key-1"), { state: "new" });
    assert.deepEqual(store.begin("key-1"), { state: "in_flight" });
    store.complete("key-1", 200, { ok: true, id: "abc" });
    const done = store.begin("key-1");
    assert.equal(done.state, "completed");
    if (done.state === "completed") {
      assert.equal(done.statusCode, 200);
      assert.deepEqual(done.payload, { ok: true, id: "abc" });
    }
    assert.deepEqual(store.begin("key-abort"), { state: "new" });
    store.abort("key-abort");
    assert.deepEqual(store.begin("key-abort"), { state: "new" });
  });

  it("masks bearer tokens and credentials in audit log details", () => {
    const logger = new SecurityAuditLogger({ silentConsole: true });
    const entry = logger.log({
      event: "auth_failed",
      ip: "127.0.0.1",
      detail: "Header Bearer superSecretToken12345 failed and token=anotherSecret99999",
    });
    assert.ok(!entry.detail.includes("superSecretToken12345"));
    assert.ok(!entry.detail.includes("anotherSecret99999"));
    assert.ok(entry.detail.includes("********"));
  });
});
