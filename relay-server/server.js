import { randomUUID, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { WebSocket, WebSocketServer } from "ws";

const PORT = Number(process.env.PORT?.trim() || "4000");
if (!Number.isInteger(PORT) || PORT < 0 || PORT > 65535) {
  console.error(`Invalid PORT "${process.env.PORT}". Expected an integer 0-65535.`);
  process.exit(1);
}

const HOST = process.env.HOST?.trim() || "0.0.0.0";
const RELAY_SECRET = process.env.RELAY_SECRET?.trim() || "";
const REQUEST_TIMEOUT_MS = Number(process.env.REQUEST_TIMEOUT_MS?.trim() || "30000") || 30_000;
const HEARTBEAT_INTERVAL_MS = 25_000;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const DEVICE_ID_REGEX = /^[a-zA-Z0-9._-]{1,64}$/;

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
  constructor() {
    super("Request body exceeds 2 MiB limit");
  }
}

function timingSafeSecretEquals(expected, provided) {
  if (!expected) return true;
  if (typeof provided !== "string" || !provided) return false;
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
    "Cache-Control": "no-store",
  });
  res.end(body);
}

async function readRequestBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) {
      throw new PayloadTooLargeError();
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
    // Ignore socket write failures during handshake rejection
  }
  socket.destroy();
}

/** @type {Map<string, { ws: WebSocket, isAlive: boolean, connectedAt: string }>} */
const devices = new Map();

/** @type {Map<string, { deviceId: string, ws: WebSocket, res: import("node:http").ServerResponse, timer: NodeJS.Timeout }>} */
const pendingRequests = new Map();

const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_BODY_BYTES + 256 * 1024 });

wss.on("connection", (ws, _req, deviceId) => {
  const existing = devices.get(deviceId);
  if (existing && existing.ws !== ws) {
    try {
      existing.ws.terminate();
    } catch {
      // Ignore cleanup errors for previous socket
    }
  }

  devices.set(deviceId, {
    ws,
    isAlive: true,
    connectedAt: new Date().toISOString(),
  });
  console.log(`[relay-server] Device connected: ${deviceId} (total: ${devices.size})`);

  ws.on("pong", () => {
    const entry = devices.get(deviceId);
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

    if (!msg || typeof msg !== "object" || typeof msg.requestId !== "string") {
      return;
    }

    const pending = pendingRequests.get(msg.requestId);
    if (!pending) {
      return;
    }

    clearTimeout(pending.timer);
    pendingRequests.delete(msg.requestId);

    const { res } = pending;
    if (res.headersSent || res.writableEnded) {
      return;
    }

    const status =
      typeof msg.status === "number" && Number.isInteger(msg.status) && msg.status >= 100 && msg.status <= 599
        ? msg.status
        : 502;
    const responseBody = typeof msg.body === "string" ? msg.body : "";
    const outHeaders = {};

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
    const current = devices.get(deviceId);
    if (current && current.ws === ws) {
      devices.delete(deviceId);
      console.log(`[relay-server] Device disconnected: ${deviceId} (total: ${devices.size})`);
    }

    for (const [reqId, pending] of pendingRequests.entries()) {
      if (pending.ws === ws) {
        clearTimeout(pending.timer);
        pendingRequests.delete(reqId);
        sendJson(pending.res, 502, {
          ok: false,
          error: "Device disconnected before completing the request",
          deviceId,
        });
      }
    }
  });

  ws.on("error", (err) => {
    console.error(`[relay-server] WebSocket error for ${deviceId}:`, err.message);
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
}, HEARTBEAT_INTERVAL_MS);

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

      sendJson(res, 200, {
        ok: true,
        connectedDevices: [...devices.keys()],
        deviceCount: devices.size,
        uptimeSeconds: Math.floor(process.uptime()),
      });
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
          deviceId,
        });
        return;
      }

      let body = "";
      try {
        body = await readRequestBody(req);
      } catch (err) {
        if (err instanceof PayloadTooLargeError) {
          sendJson(res, 413, { ok: false, error: err.message });
          return;
        }
        throw err;
      }

      const subPath = slashIdx === -1 ? "/" : `/${rest.slice(slashIdx + 1)}`;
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
      const timer = setTimeout(() => {
        const entry = pendingRequests.get(requestId);
        if (!entry) return;
        pendingRequests.delete(requestId);
        sendJson(entry.res, 504, {
          ok: false,
          error: "Timed out waiting for PC bridge response",
          deviceId,
        });
      }, REQUEST_TIMEOUT_MS);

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
        sendJson(res, 502, {
          ok: false,
          error: err instanceof Error ? err.message : "Failed to send request over WebSocket",
          deviceId,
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

    const deviceId = parsedUrl.searchParams.get("deviceId")?.trim() || "";
    if (!DEVICE_ID_REGEX.test(deviceId)) {
      rejectUpgrade(socket, 400, "Bad Request");
      return;
    }

    const providedSecret =
      parsedUrl.searchParams.get("secret")?.trim() ||
      (typeof req.headers["x-relay-secret"] === "string"
        ? req.headers["x-relay-secret"].trim()
        : "");

    if (!timingSafeSecretEquals(RELAY_SECRET, providedSecret)) {
      rejectUpgrade(socket, 401, "Unauthorized");
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req, deviceId);
    });
  } catch {
    rejectUpgrade(socket, 400, "Bad Request");
  }
});

server.listen(PORT, HOST, () => {
  const addr = server.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : PORT;
  console.log(
    `[relay-server] Listening on http://${HOST}:${actualPort} (auth: ${RELAY_SECRET ? "enabled" : "disabled"})`,
  );
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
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
        // Ignore close errors during shutdown
      }
    }
    wss.close(() => {
      server.close(() => process.exit(0));
    });
  });
}
