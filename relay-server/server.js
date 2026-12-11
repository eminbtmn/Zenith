import { randomUUID, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { WebSocket, WebSocketServer } from "ws";

const DEVICE_ID_REGEX = /^[a-zA-Z0-9._-]{1,64}$/;
const INSTANCE_ID_REGEX = /^[a-zA-Z0-9._-]{1,64}$/;
const AUTH_HANDSHAKE_TIMEOUT_MS = 5_000;
const DEFAULT_MAX_BODY_BYTES = 2 * 1024 * 1024;
const UPLOAD_MAX_BODY_BYTES = 20 * 1024 * 1024;
const MAX_DEVICES = 100;
const MAX_PENDING_PER_DEVICE = 20;
const MAX_AUTH_FAIL_IPS = 2048;

const HOP_BY_HOP_REQ_HEADERS = new Set([
  "host",
  "connection",
  "content-length",
  "transfer-encoding",
  "keep-alive",
  "upgrade",
  "proxy-connection",
  "te",
  "trailer",
  "x-relay-secret",
]);

const HOP_BY_HOP_RES_HEADERS = new Set([
  "connection",
  "content-length",
  "transfer-encoding",
  "keep-alive",
  "upgrade",
  "proxy-connection",
  "te",
  "trailer",
]);

class PayloadTooLargeError extends Error {
  constructor(limitBytes) {
    super(`Request body exceeds ${Math.round(limitBytes / (1024 * 1024))} MiB limit`);
  }
}

function timingSafeSecretEquals(expected, provided) {
  if (!expected || typeof provided !== "string" || !provided) {
    return false;
  }
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(provided, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function sendJson(res, statusCode, payload) {
  const body = `${JSON.stringify(payload)}\n`;
  if (res.headersSent || res.writableEnded) return;
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body).toString(),
    "Cache-Control": "no-store, no-cache, must-revalidate, private",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(body);
}

async function readRequestBody(req, maxBytes) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new PayloadTooLargeError(maxBytes);
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function rejectUpgrade(socket, statusCode, statusText) {
  try {
    socket.write(
      `HTTP/1.1 ${statusCode} ${statusText}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
    );
  } catch {
    // Ignore socket write failures
  }
  socket.destroy();
}

function normalizeRemoteIp(req) {
  const raw = req.socket?.remoteAddress || "unknown";
  return raw.startsWith("::ffff:") ? raw.slice(7) : raw;
}

export function createRelayServer(options = {}) {
  const relaySecret = (
    options.relaySecret ??
    process.env.RELAY_SECRET ??
    ""
  ).trim();
  const isProduction =
    (options.nodeEnv ?? process.env.NODE_ENV ?? "").trim().toLowerCase() === "production";
  const allowUnauthenticated =
    options.allowUnauthenticated ??
    (process.env.RELAY_ALLOW_UNAUTHENTICATED?.trim().toLowerCase() === "true");

  if (!relaySecret && (isProduction || !allowUnauthenticated)) {
    throw new Error(
      "RELAY_SECRET is required. Set RELAY_SECRET in environment (or set RELAY_ALLOW_UNAUTHENTICATED=true explicitly in local development).",
    );
  }

  const requestTimeoutMs =
    options.requestTimeoutMs ??
    (Number(process.env.REQUEST_TIMEOUT_MS?.trim() || "30000") || 30_000);
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? 25_000;

  /** @type {Map<string, { ws: WebSocket, instanceId: string, isAlive: boolean, connectedAt: string, pendingCount: number }>} */
  const devices = new Map();

  /** @type {Map<string, { deviceId: string, ws: WebSocket, res: import("node:http").ServerResponse, timer: NodeJS.Timeout }>} */
  const pendingRequests = new Map();

  /** @type {Map<string, { failures: number[], blockedUntil: number }>} */
  const wsAuthFailures = new Map();

  const isWsIpBlocked = (ip) => {
    const entry = wsAuthFailures.get(ip);
    if (!entry) return false;
    if (entry.blockedUntil > Date.now()) return true;
    if (entry.blockedUntil > 0) wsAuthFailures.delete(ip);
    return false;
  };

  const recordWsAuthFailure = (ip) => {
    const now = Date.now();
    if (!wsAuthFailures.has(ip) && wsAuthFailures.size >= MAX_AUTH_FAIL_IPS) {
      const oldest = wsAuthFailures.keys().next().value;
      if (oldest !== undefined) wsAuthFailures.delete(oldest);
    }
    const existing = wsAuthFailures.get(ip) ?? { failures: [], blockedUntil: 0 };
    existing.failures = existing.failures.filter((ts) => now - ts <= 5 * 60 * 1000);
    existing.failures.push(now);
    if (existing.failures.length >= 5) {
      existing.blockedUntil = now + 15 * 60 * 1000;
      existing.failures = [];
    }
    wsAuthFailures.set(ip, existing);
  };

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: UPLOAD_MAX_BODY_BYTES + 256 * 1024,
  });

  wss.on("connection", (ws, req) => {
    const peerIp = normalizeRemoteIp(req);
    let registeredDeviceId = null;
    let isAuthenticated = false;

    const handshakeTimer = setTimeout(() => {
      if (!isAuthenticated && ws.readyState === WebSocket.OPEN) {
        try {
          ws.close(4001, "Authentication timeout");
        } catch {
          ws.terminate();
        }
      }
    }, AUTH_HANDSHAKE_TIMEOUT_MS);

    ws.on("pong", () => {
      if (!registeredDeviceId) return;
      const entry = devices.get(registeredDeviceId);
      if (entry && entry.ws === ws) {
        entry.isAlive = true;
      }
    });

    ws.on("message", (rawData) => {
      let msg;
      try {
        const text = typeof rawData === "string" ? rawData : rawData.toString("utf8");
        msg = JSON.parse(text);
      } catch {
        return;
      }

      if (!msg || typeof msg !== "object" || Array.isArray(msg)) {
        return;
      }

      if (!isAuthenticated) {
        if (msg.type !== "auth") {
          recordWsAuthFailure(peerIp);
          clearTimeout(handshakeTimer);
          ws.close(4001, "Authentication required");
          return;
        }

        const deviceId = typeof msg.deviceId === "string" ? msg.deviceId.trim() : "";
        const instanceId = typeof msg.instanceId === "string" ? msg.instanceId.trim() : "";
        const providedSecret = typeof msg.secret === "string" ? msg.secret.trim() : "";

        if (!DEVICE_ID_REGEX.test(deviceId) || !INSTANCE_ID_REGEX.test(instanceId)) {
          recordWsAuthFailure(peerIp);
          clearTimeout(handshakeTimer);
          ws.close(4000, "Invalid device or instance identifier");
          return;
        }

        if (!allowUnauthenticated && !timingSafeSecretEquals(relaySecret, providedSecret)) {
          recordWsAuthFailure(peerIp);
          clearTimeout(handshakeTimer);
          ws.close(4001, "Unauthorized");
          return;
        }

        const existing = devices.get(deviceId);
        if (existing && existing.ws !== ws && existing.ws.readyState === WebSocket.OPEN) {
          if (existing.instanceId !== instanceId) {
            clearTimeout(handshakeTimer);
            ws.close(4009, "Device ID already connected by another active instance");
            return;
          }
          try {
            existing.ws.close(1000, "Superseded by same instance reconnect");
          } catch {
            existing.ws.terminate();
          }
        }

        if (!existing && devices.size >= MAX_DEVICES) {
          clearTimeout(handshakeTimer);
          ws.close(4013, "Relay capacity reached");
          return;
        }

        clearTimeout(handshakeTimer);
        wsAuthFailures.delete(peerIp);
        isAuthenticated = true;
        registeredDeviceId = deviceId;
        devices.set(deviceId, {
          ws,
          instanceId,
          isAlive: true,
          connectedAt: new Date().toISOString(),
          pendingCount: 0,
        });

        try {
          ws.send(JSON.stringify({ type: "auth_ok", deviceId }));
        } catch {
          // Ignore send failure right after registration
        }
        console.log(`[relay-server] Device authenticated: ${deviceId}`);
        return;
      }

      if (typeof msg.requestId !== "string") {
        return;
      }

      const pending = pendingRequests.get(msg.requestId);
      if (!pending) {
        return;
      }

      // Strictly prevent cross-device or cross-socket response injection.
      if (pending.ws !== ws || pending.deviceId !== registeredDeviceId) {
        console.warn(
          `[relay-server] Blocked cross-device response injection attempt from ${registeredDeviceId} for ${msg.requestId}`,
        );
        return;
      }

      clearTimeout(pending.timer);
      pendingRequests.delete(msg.requestId);
      const deviceEntry = devices.get(registeredDeviceId);
      if (deviceEntry && deviceEntry.ws === ws && deviceEntry.pendingCount > 0) {
        deviceEntry.pendingCount--;
      }

      const { res } = pending;
      if (res.headersSent || res.writableEnded) {
        return;
      }

      const status =
        typeof msg.status === "number" &&
        Number.isInteger(msg.status) &&
        msg.status >= 100 &&
        msg.status <= 599
          ? msg.status
          : 502;
      const responseBody = typeof msg.body === "string" ? msg.body : "";
      const outHeaders = {
        "cache-control": "no-store, no-cache, must-revalidate, private",
        "x-content-type-options": "nosniff",
      };

      if (msg.headers && typeof msg.headers === "object" && !Array.isArray(msg.headers)) {
        for (const [key, value] of Object.entries(msg.headers)) {
          const lower = key.toLowerCase();
          if (HOP_BY_HOP_RES_HEADERS.has(lower)) continue;
          if (typeof value === "string" || Array.isArray(value)) {
            outHeaders[lower] = value;
          }
        }
      }

      outHeaders["content-length"] = Buffer.byteLength(responseBody, "utf8").toString();
      res.writeHead(status, outHeaders);
      res.end(responseBody, "utf8");
    });

    ws.on("close", () => {
      clearTimeout(handshakeTimer);
      if (registeredDeviceId) {
        const current = devices.get(registeredDeviceId);
        if (current && current.ws === ws) {
          devices.delete(registeredDeviceId);
          console.log(`[relay-server] Device disconnected: ${registeredDeviceId}`);
        }
      }

      for (const [reqId, pending] of pendingRequests.entries()) {
        if (pending.ws === ws) {
          clearTimeout(pending.timer);
          pendingRequests.delete(reqId);
          sendJson(pending.res, 502, {
            ok: false,
            error: "Device disconnected before completing the request",
          });
        }
      }
    });

    ws.on("error", (err) => {
      console.error("[relay-server] WebSocket error:", err.message);
    });
  });

  const heartbeatTimer = setInterval(() => {
    for (const [deviceId, entry] of devices.entries()) {
      if (!entry.isAlive) {
        console.warn(`[relay-server] Heartbeat timeout for ${deviceId}; terminating socket.`);
        entry.ws.terminate();
        continue;
      }
      entry.isAlive = false;
      try {
        entry.ws.ping();
      } catch {
        entry.ws.terminate();
      }
    }
  }, heartbeatIntervalMs);
  heartbeatTimer.unref();

  const server = createServer(async (req, res) => {
    try {
      const method = req.method?.toUpperCase() ?? "GET";
      const parsedUrl = new URL(req.url ?? "/", "http://localhost");
      const pathname = parsedUrl.pathname;

      if (pathname === "/health") {
        if (method !== "GET") {
          sendJson(res, 405, { error: "Method not allowed" });
          return;
        }

        // Do NOT expose connectedDevices, counts, or metadata unauthenticated.
        sendJson(res, 200, { status: "ok" });
        return;
      }

      if (pathname === "/r" || pathname.startsWith("/r/")) {
        const rest = pathname === "/r" ? "" : pathname.slice("/r/".length);
        const slashIdx = rest.indexOf("/");
        const rawDeviceId = slashIdx === -1 ? rest : rest.slice(0, slashIdx);
        let deviceId = "";
        try {
          deviceId = decodeURIComponent(rawDeviceId).trim();
        } catch {
          sendJson(res, 400, { ok: false, error: "Invalid deviceId encoding" });
          return;
        }

        if (!DEVICE_ID_REGEX.test(deviceId)) {
          sendJson(res, 400, { ok: false, error: "Invalid or missing deviceId" });
          return;
        }

        const device = devices.get(deviceId);
        if (!device || device.ws.readyState !== WebSocket.OPEN) {
          sendJson(res, 503, {
            ok: false,
            error: "Device is offline",
          });
          return;
        }

        if (device.pendingCount >= MAX_PENDING_PER_DEVICE) {
          sendJson(res, 429, {
            ok: false,
            error: "Too many concurrent requests queued for device",
          });
          return;
        }

        const subPath = slashIdx === -1 ? "/" : `/${rest.slice(slashIdx + 1)}`;
        const maxBody = subPath === "/uploads" ? UPLOAD_MAX_BODY_BYTES : DEFAULT_MAX_BODY_BYTES;

        let body = "";
        try {
          body = await readRequestBody(req, maxBody);
        } catch (err) {
          if (err instanceof PayloadTooLargeError) {
            sendJson(res, 413, { ok: false, error: err.message });
            return;
          }
          throw err;
        }

        const forwardPath = `${subPath}${parsedUrl.search}`;
        const forwardedHeaders = {};
        for (const [key, value] of Object.entries(req.headers)) {
          const lower = key.toLowerCase();
          if (HOP_BY_HOP_REQ_HEADERS.has(lower) || value === undefined) {
            continue;
          }
          forwardedHeaders[lower] = Array.isArray(value) ? value.join(", ") : value;
        }

        const requestId = randomUUID();
        device.pendingCount++;

        const timer = setTimeout(() => {
          const entry = pendingRequests.get(requestId);
          if (!entry) return;
          pendingRequests.delete(requestId);
          if (device.pendingCount > 0) device.pendingCount--;
          sendJson(entry.res, 504, {
            ok: false,
            error: "Timed out waiting for PC bridge response",
          });
        }, requestTimeoutMs);

        pendingRequests.set(requestId, {
          deviceId,
          ws: device.ws,
          res,
          timer,
        });

        res.on("close", () => {
          const entry = pendingRequests.get(requestId);
          if (entry) {
            clearTimeout(entry.timer);
            pendingRequests.delete(requestId);
            if (device.pendingCount > 0) device.pendingCount--;
          }
        });

        try {
          device.ws.send(
            JSON.stringify({
              requestId,
              method,
              path: forwardPath,
              headers: forwardedHeaders,
              body,
            }),
          );
        } catch (err) {
          clearTimeout(timer);
          pendingRequests.delete(requestId);
          if (device.pendingCount > 0) device.pendingCount--;
          sendJson(res, 502, {
            ok: false,
            error: err instanceof Error ? err.message : "Failed to send request over WebSocket",
          });
        }
        return;
      }

      sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      console.error("[relay-server] Unhandled HTTP error:", err);
      sendJson(res, 500, { error: "Internal server error" });
    }
  });

  server.on("upgrade", (req, socket, head) => {
    try {
      const parsedUrl = new URL(req.url ?? "/", "http://localhost");
      if (parsedUrl.pathname !== "/ws") {
        rejectUpgrade(socket, 404, "Not Found");
        return;
      }

      // Reject credentials in URL query string to prevent exposure in access logs/proxies.
      if (parsedUrl.searchParams.has("secret")) {
        rejectUpgrade(socket, 400, "Bad Request");
        return;
      }

      const peerIp = normalizeRemoteIp(req);
      if (isWsIpBlocked(peerIp)) {
        rejectUpgrade(socket, 429, "Too Many Requests");
        return;
      }

      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit("connection", ws, req);
      });
    } catch {
      rejectUpgrade(socket, 400, "Bad Request");
    }
  });

  const close = () =>
    new Promise((resolve) => {
      clearInterval(heartbeatTimer);
      for (const [reqId, pending] of pendingRequests.entries()) {
        clearTimeout(pending.timer);
        pendingRequests.delete(reqId);
        sendJson(pending.res, 503, { ok: false, error: "Relay server shutting down" });
      }
      for (const entry of devices.values()) {
        try {
          entry.ws.close(1001, "Server shutting down");
        } catch {
          // Ignore close errors
        }
      }
      devices.clear();
      wss.close(() => {
        server.close(() => resolve());
      });
    });

  return {
    server,
    wss,
    devices,
    pendingRequests,
    close,
  };
}

const isMainModule =
  Boolean(process.argv[1]) &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isMainModule) {
  const port = Number(process.env.PORT?.trim() || "4000");
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error(`Invalid PORT "${process.env.PORT}". Expected an integer 0-65535.`);
    process.exit(1);
  }
  const host = process.env.HOST?.trim() || "0.0.0.0";
  const relay = createRelayServer();

  relay.server.listen(port, host, () => {
    const addr = relay.server.address();
    const actualPort = typeof addr === "object" && addr ? addr.port : port;
    console.log(`[relay-server] Listening on http://${host}:${actualPort} (first-frame auth enabled)`);
  });

  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => {
      void relay.close().then(() => process.exit(0));
    });
  }
}
