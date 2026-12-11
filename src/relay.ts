import { randomBytes } from "node:crypto";
import { request as httpRequest } from "node:http";

export interface RelayClientOptions {
  relayUrl: string;
  deviceId: string;
  secret?: string;
  localHost: string;
  localPort: number;
}

export interface RelayClientHandle {
  stop: () => void;
}

interface RelayRequestEnvelope {
  requestId?: string;
  type?: string;
  method?: string;
  path?: string;
  headers?: Record<string, string | string[]>;
  body?: string;
}

interface NativeWebSocketEvent {
  data?: unknown;
  code?: number;
  reason?: string;
  message?: string;
}

interface NativeWebSocket {
  readyState: number;
  send: (data: string) => void;
  close: (code?: number, reason?: string) => void;
  addEventListener: (
    type: "open" | "message" | "close" | "error",
    listener: (event: NativeWebSocketEvent) => void,
  ) => void;
}

type WebSocketConstructor = new (url: string) => NativeWebSocket;

const WS_OPEN = 1;
const INITIAL_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 30_000;

function isLoopbackHost(hostname: string): boolean {
  const clean = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  return clean === "127.0.0.1" || clean === "::1" || clean === "localhost";
}

/**
 * Builds the sanitized WebSocket URL for the relay server with zero secrets in query parameters
 * and enforces WSS outside explicit local development overrides.
 */
export function buildRelayWebSocketUrl(rawRelayUrl: string): string {
  let normalized = rawRelayUrl.trim();
  if (/^https:\/\//i.test(normalized)) {
    normalized = `wss://${normalized.slice("https://".length)}`;
  } else if (/^http:\/\//i.test(normalized)) {
    normalized = `ws://${normalized.slice("http://".length)}`;
  } else if (!/^wss?:\/\//i.test(normalized)) {
    normalized = `wss://${normalized}`;
  }

  const parsed = new URL(normalized);
  const allowInsecureLocalWs =
    process.env.ALLOW_INSECURE_LOCAL_WS?.trim().toLowerCase() === "true";
  const isProduction =
    process.env.NODE_ENV?.trim().toLowerCase() === "production";

  if (parsed.protocol === "ws:") {
    if (isProduction || (!isLoopbackHost(parsed.hostname) && !allowInsecureLocalWs)) {
      throw new Error(
        `Insecure ws:// relay URL rejected for host "${parsed.hostname}". Use wss:// or set ALLOW_INSECURE_LOCAL_WS=true for local loopback testing.`,
      );
    }
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  parsed.pathname = cleanPath.endsWith("/ws") ? cleanPath : `${cleanPath}/ws`;
  parsed.search = "";
  return parsed.toString();
}

function forwardLocalHttp(
  localHost: string,
  localPort: number,
  envelope: RelayRequestEnvelope,
): Promise<{ status: number; headers: Record<string, string>; body: string }> {
  return new Promise((resolve) => {
    const method = (envelope.method || "GET").toUpperCase();
    const rawPath =
      typeof envelope.path === "string" && envelope.path.startsWith("/")
        ? envelope.path
        : `/${envelope.path || ""}`;

    const forwardHeaders: Record<string, string> = {};
    if (envelope.headers && typeof envelope.headers === "object") {
      for (const [key, value] of Object.entries(envelope.headers)) {
        const lower = key.toLowerCase();
        if (
          lower === "host" ||
          lower === "connection" ||
          lower === "content-length" ||
          lower === "transfer-encoding" ||
          lower === "accept-encoding"
        ) {
          continue;
        }
        if (typeof value === "string") {
          forwardHeaders[lower] = value;
        } else if (Array.isArray(value)) {
          forwardHeaders[lower] = value.join(", ");
        }
      }
    }

    const bodyText = typeof envelope.body === "string" ? envelope.body : "";
    const hasBody = bodyText.length > 0 && method !== "GET" && method !== "HEAD";
    if (hasBody) {
      forwardHeaders["content-length"] = Buffer.byteLength(bodyText, "utf8").toString();
    }

    const req = httpRequest(
      {
        hostname: localHost,
        port: localPort,
        path: rawPath,
        method,
        headers: forwardHeaders,
        timeout: 26_000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer | string) => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        res.on("end", () => {
          const responseHeaders: Record<string, string> = {};
          for (const [k, v] of Object.entries(res.headers)) {
            if (typeof v === "string") {
              responseHeaders[k] = v;
            } else if (Array.isArray(v)) {
              responseHeaders[k] = v.join(", ");
            }
          }
          resolve({
            status: res.statusCode ?? 200,
            headers: responseHeaders,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );

    req.on("timeout", () => {
      req.destroy(new Error("Local bridge request timed out"));
    });

    req.on("error", (err) => {
      resolve({
        status: 502,
        headers: { "content-type": "application/json; charset=utf-8" },
        body: JSON.stringify({
          ok: false,
          error: `Local bridge forwarding error: ${err.message}`,
        }),
      });
    });

    if (hasBody) {
      req.write(bodyText, "utf8");
    }
    req.end();
  });
}

function computeJitteredBackoff(baseMs: number): number {
  const jitterFactor = 0.75 + Math.random() * 0.5; // +/- 25%
  return Math.round(baseMs * jitterFactor);
}

/**
 * Connects outbound to the HTTP-over-WebSocket relay server using first-frame authentication
 * and forwards incoming requests locally.
 */
export function startRelayClient(options: RelayClientOptions): RelayClientHandle {
  const WebSocketImpl = (globalThis as unknown as { WebSocket?: WebSocketConstructor }).WebSocket;
  if (!WebSocketImpl) {
    console.error(
      "[relay] Global WebSocket is unavailable in this Node.js runtime (requires Node >= 18/22 with global WebSocket).",
    );
    return { stop: () => {} };
  }

  let wsUrl: string;
  try {
    wsUrl = buildRelayWebSocketUrl(options.relayUrl);
  } catch (err) {
    console.error("[relay] Invalid RELAY_URL:", err instanceof Error ? err.message : err);
    return { stop: () => {} };
  }

  const instanceId = randomBytes(8).toString("hex");
  let stopped = false;
  let backoffMs = INITIAL_BACKOFF_MS;
  let reconnectTimer: NodeJS.Timeout | null = null;
  let currentSocket: NativeWebSocket | null = null;

  const scheduleReconnect = () => {
    if (stopped || reconnectTimer) {
      return;
    }
    const waitMs = computeJitteredBackoff(backoffMs);
    backoffMs = Math.min(MAX_BACKOFF_MS, backoffMs * 2);
    console.warn(`[relay] Reconnecting in ${(waitMs / 1000).toFixed(1)}s...`);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, waitMs);
    reconnectTimer.unref();
  };

  const connect = () => {
    if (stopped) return;

    let socket: NativeWebSocket;
    try {
      socket = new WebSocketImpl(wsUrl);
    } catch (err) {
      console.error("[relay] Failed to open WebSocket:", err instanceof Error ? err.message : err);
      scheduleReconnect();
      return;
    }

    currentSocket = socket;

    socket.addEventListener("open", () => {
      if (stopped || currentSocket !== socket) return;
      try {
        socket.send(
          JSON.stringify({
            type: "auth",
            deviceId: options.deviceId,
            instanceId,
            secret: options.secret?.trim() || "",
          }),
        );
      } catch (err) {
        console.error(
          "[relay] Failed to send auth handshake:",
          err instanceof Error ? err.message : err,
        );
      }
    });

    socket.addEventListener("message", (event) => {
      if (stopped || currentSocket !== socket) return;

      let envelope: RelayRequestEnvelope;
      try {
        const rawText =
          typeof event.data === "string"
            ? event.data
            : event.data instanceof ArrayBuffer
              ? Buffer.from(event.data).toString("utf8")
              : String(event.data ?? "");
        envelope = JSON.parse(rawText) as RelayRequestEnvelope;
      } catch {
        return;
      }

      if (!envelope || typeof envelope !== "object") {
        return;
      }

      if (envelope.type === "auth_ok") {
        backoffMs = INITIAL_BACKOFF_MS;
        console.log(`[relay] Authenticated & connected as ${options.deviceId}`);
        return;
      }

      if (typeof envelope.requestId !== "string") {
        return;
      }

      const requestId = envelope.requestId;
      void (async () => {
        const result = await forwardLocalHttp(
          options.localHost,
          options.localPort,
          envelope,
        );
        if (stopped || currentSocket !== socket || socket.readyState !== WS_OPEN) {
          return;
        }
        try {
          socket.send(
            JSON.stringify({
              requestId,
              status: result.status,
              headers: result.headers,
              body: result.body,
            }),
          );
        } catch (err) {
          console.error(
            "[relay] Failed to send response over WebSocket:",
            err instanceof Error ? err.message : err,
          );
        }
      })();
    });

    socket.addEventListener("close", (event) => {
      if (currentSocket === socket) {
        currentSocket = null;
      }
      if (!stopped) {
        console.warn(
          `[relay] Disconnected (code: ${event.code ?? "unknown"}${event.reason ? `, reason: ${event.reason}` : ""})`,
        );
        if (event.code === 4001 || event.code === 4009) {
          console.error(
            "[relay] Connection rejected by relay server (auth failed or duplicate deviceId). Check RELAY_SECRET / RELAY_DEVICE_ID.",
          );
        }
        scheduleReconnect();
      }
    });

    socket.addEventListener("error", (event) => {
      if (!stopped) {
        console.error("[relay] WebSocket error:", event.message ?? "connection failed");
      }
    });
  };

  connect();

  return {
    stop: () => {
      stopped = true;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (currentSocket) {
        try {
          currentSocket.close(1000, "Bridge shutting down");
        } catch {
          // Ignore close errors during shutdown
        }
        currentSocket = null;
      }
    },
  };
}
