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
  requestId: string;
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

function buildRelayWebSocketUrl(
  rawRelayUrl: string,
  deviceId: string,
  secret?: string,
): string {
  let normalized = rawRelayUrl.trim();
  if (/^https:\/\//i.test(normalized)) {
    normalized = `wss://${normalized.slice("https://".length)}`;
  } else if (/^http:\/\//i.test(normalized)) {
    normalized = `ws://${normalized.slice("http://".length)}`;
  } else if (!/^wss?:\/\//i.test(normalized)) {
    normalized = `wss://${normalized}`;
  }

  const parsed = new URL(normalized);
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  parsed.pathname = cleanPath.endsWith("/ws") ? cleanPath : `${cleanPath}/ws`;
  parsed.searchParams.set("deviceId", deviceId);
  if (secret?.trim()) {
    parsed.searchParams.set("secret", secret.trim());
  } else {
    parsed.searchParams.delete("secret");
  }
  return parsed.toString();
}

function forwardLocalHttp(
  localHost: string,
  localPort: number,
  envelope: RelayRequestEnvelope,
): Promise<{ status: number; headers: Record<string, string>; body: string }> {
  return new Promise((resolve) => {
    const method = (envelope.method || "GET").toUpperCase();
    const rawPath = typeof envelope.path === "string" && envelope.path.startsWith("/")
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

/**
 * Connects outbound to the HTTP-over-WebSocket relay server and forwards incoming requests locally.
 */
export function startRelayClient(options: RelayClientOptions): RelayClientHandle {
  const WebSocketImpl = (globalThis as unknown as { WebSocket?: WebSocketConstructor }).WebSocket;
  if (!WebSocketImpl) {
    console.error("[relay] Global WebSocket is unavailable in this Node.js runtime (requires Node >= 18/22 with global WebSocket).");
    return { stop: () => {} };
  }

  let wsUrl: string;
  try {
    wsUrl = buildRelayWebSocketUrl(options.relayUrl, options.deviceId, options.secret);
  } catch (err) {
    console.error("[relay] Invalid RELAY_URL:", err instanceof Error ? err.message : err);
    return { stop: () => {} };
  }

  let stopped = false;
  let backoffMs = INITIAL_BACKOFF_MS;
  let reconnectTimer: NodeJS.Timeout | null = null;
  let currentSocket: NativeWebSocket | null = null;

  const scheduleReconnect = () => {
    if (stopped || reconnectTimer) {
      return;
    }
    const waitMs = backoffMs;
    backoffMs = Math.min(MAX_BACKOFF_MS, backoffMs * 2);
    console.warn(`[relay] Reconnecting in ${Math.round(waitMs / 1000)}s...`);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, waitMs);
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
      backoffMs = INITIAL_BACKOFF_MS;
      console.log(`[relay] Connected as ${options.deviceId}`);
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

      if (!envelope || typeof envelope.requestId !== "string") {
        return;
      }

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
              requestId: envelope.requestId,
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
