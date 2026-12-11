import { createServer, type Server } from "node:http";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { extractRequestToken, sendHtml, sendJson, sendRateLimitedResponse } from "./http-utils.js";
import { getRuntimeConfig, type RuntimeConfig } from "./queue.js";
import { startRelayClient, type RelayClientHandle } from "./relay.js";
import { handleAuthRoutes, handleProtectedAuthRoutes } from "./routes/auth-routes.js";
import { handleControlRoutes } from "./routes/control-routes.js";
import { SecurityAuditLogger } from "./security/audit-log.js";
import { IdempotencyStore } from "./security/idempotency.js";
import { loadSecurityPolicy, type SecurityPolicy } from "./security/policy.js";
import { BoundedAuthRateLimiter, resolveClientIp } from "./security/rate-limiter.js";
import {
  BridgeAuthManager,
  resolveOrCreateBridgeToken,
  type ResolvedBridgeToken,
} from "./security/sessions.js";
import { renderMobileUiHtml } from "./web-ui.js";

export interface BridgeServerOptions {
  config?: RuntimeConfig;
  policy?: SecurityPolicy;
  authManager?: BridgeAuthManager;
  rateLimiter?: BoundedAuthRateLimiter;
  auditLogger?: SecurityAuditLogger;
  idempotencyStore?: IdempotencyStore;
}

export interface BridgeServerInstance {
  server: Server;
  config: RuntimeConfig;
  policy: SecurityPolicy;
  authManager: BridgeAuthManager;
  rateLimiter: BoundedAuthRateLimiter;
  audit: SecurityAuditLogger;
  close: () => Promise<void>;
}

export function createBridgeServer(options: BridgeServerOptions = {}): BridgeServerInstance {
  const config = options.config ?? getRuntimeConfig();
  const policy = options.policy ?? loadSecurityPolicy();
  const resolvedToken: ResolvedBridgeToken | null = options.authManager
    ? null
    : resolveOrCreateBridgeToken();

  const authManager =
    options.authManager ??
    new BridgeAuthManager({
      initialToken: resolvedToken?.token,
      initialTokenSource: resolvedToken?.source,
      initialPairCode: process.env.BRIDGE_INITIAL_PAIR_CODE?.trim() || undefined,
      controlSecret: process.env.BRIDGE_CONTROL_SECRET?.trim() || undefined,
    });
  const rateLimiter = options.rateLimiter ?? new BoundedAuthRateLimiter();
  const audit = options.auditLogger ?? new SecurityAuditLogger();
  const idempotency = options.idempotencyStore ?? new IdempotencyStore();

  let activeRequests = 0;

  const server = createServer(async (req, res) => {
    if (activeRequests >= policy.maxConcurrentRequests) {
      const clientIp = resolveClientIp(req, policy);
      audit.log({
        event: "concurrency_rejected",
        ip: clientIp,
        method: req.method,
        path: req.url,
        status: 503,
      });
      sendJson(
        req,
        res,
        503,
        { ok: false, error: "Server busy: too many concurrent requests" },
        { extraHeaders: { "Retry-After": "2" } },
      );
      return;
    }

    activeRequests++;
    try {
      const method = req.method?.toUpperCase() ?? "GET";
      const parsedUrl = new URL(req.url ?? "/", "http://localhost");
      const pathname = parsedUrl.pathname;
      const clientIp = resolveClientIp(req, policy);

      if (
        await handleAuthRoutes({
          req,
          res,
          method,
          pathname,
          clientIp,
          policy,
          authManager,
          rateLimiter,
          audit,
        })
      ) {
        return;
      }

      if (pathname === "/") {
        if (method !== "GET") {
          sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "GET" } });
          return;
        }
        sendHtml(res, 200, renderMobileUiHtml());
        return;
      }

      const preCheck = rateLimiter.checkBlocked(clientIp);
      if (preCheck.blocked) {
        audit.log({
          event: "auth_rate_limited",
          ip: clientIp,
          method,
          path: pathname,
          status: 429,
        });
        sendRateLimitedResponse(res, req, preCheck.retryAfterSec);
        return;
      }

      const authCheck = authManager.verifyToken(extractRequestToken(req));
      if (!authCheck.ok) {
        const failState = rateLimiter.recordFailure(clientIp);
        audit.log({
          event: "auth_failed",
          ip: clientIp,
          sessionId: authCheck.sessionId,
          method,
          path: pathname,
          status: failState.blocked ? 429 : 401,
          detail: authCheck.expired ? "expired" : authCheck.revoked ? "revoked" : "invalid",
        });
        if (failState.blocked) {
          sendRateLimitedResponse(res, req, failState.retryAfterSec);
          return;
        }
        sendJson(
          req,
          res,
          401,
          {
            error: authCheck.expired
              ? "Token expired. Pair again or rotate token."
              : authCheck.revoked
                ? "Session revoked. Pair again to continue."
                : "Unauthorized",
            code: authCheck.expired
              ? "TOKEN_EXPIRED"
              : authCheck.revoked
                ? "SESSION_REVOKED"
                : "UNAUTHORIZED",
          },
          { extraHeaders: { "WWW-Authenticate": 'Bearer realm="zenith"' } },
        );
        return;
      }

      rateLimiter.recordSuccess(clientIp);

      if (
        await handleProtectedAuthRoutes({
          req,
          res,
          method,
          pathname,
          clientIp,
          policy,
          authManager,
          rateLimiter,
          audit,
          authSessionId: authCheck.sessionId,
          authDeviceId: authCheck.deviceId,
        })
      ) {
        return;
      }

      if (
        await handleControlRoutes({
          req,
          res,
          method,
          pathname,
          parsedUrl,
          clientIp,
          config,
          policy,
          audit,
          idempotency,
          authSessionId: authCheck.sessionId,
          authDeviceId: authCheck.deviceId,
        })
      ) {
        return;
      }

      sendJson(req, res, 404, { error: "Not found" });
    } catch (error) {
      console.error("Unhandled bridge request error:", error);
      if (!res.headersSent) {
        sendJson(req, res, 500, { error: "Internal server error" });
      } else if (!res.writableEnded) {
        res.end();
      }
    } finally {
      activeRequests = Math.max(0, activeRequests - 1);
    }
  });

  server.headersTimeout = 10_000;
  server.requestTimeout = 45_000;

  return {
    server,
    config,
    policy,
    authManager,
    rateLimiter,
    audit,
    close: () =>
      new Promise<void>((resolve) => {
        rateLimiter.dispose();
        server.close(() => resolve());
      }),
  };
}

const isMainModule =
  Boolean(process.argv[1]) &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isMainModule) {
  const rawPort = process.env.BRIDGE_PORT?.trim() || "3847";
  const bridgePort = Number(rawPort);
  if (!Number.isInteger(bridgePort) || bridgePort < 0 || bridgePort > 65535) {
    console.error(
      `Invalid BRIDGE_PORT "${rawPort}". Expected an integer between 0 and 65535.`,
    );
    process.exit(1);
  }

  const instance = createBridgeServer();
  const displayHost = instance.policy.bridgeHost.includes(":")
    ? `[${instance.policy.bridgeHost}]`
    : instance.policy.bridgeHost;

  console.log("[bridge] Token: ******** (per-device sessions active; .zenith-sessions.json)");
  console.log(
    `[bridge] Security: bind=${instance.policy.bridgeHost}, allowLan=${instance.policy.allowLan}, unrestrictedModes=${instance.policy.allowUnrestrictedModes}`,
  );

  let relayClient: RelayClientHandle | null = null;
  const relayUrl = process.env.RELAY_URL?.trim() || "";
  const relayDeviceId =
    process.env.RELAY_DEVICE_ID?.trim() || os.hostname().trim() || "zenith-pc";
  const relaySecret = process.env.RELAY_SECRET?.trim() || "";

  instance.server.listen(bridgePort, instance.policy.bridgeHost, () => {
    const address = instance.server.address();
    const actualPort =
      typeof address === "object" && address ? address.port : bridgePort;
    console.log(
      `[bridge] Listening on http://${displayHost}:${actualPort} (workspace: ${instance.config.defaultWorkspacePath}, queue: ${instance.config.defaultQueueDir})`,
    );

    if (relayUrl) {
      const localForwardHost =
        instance.policy.bridgeHost === "0.0.0.0" || instance.policy.bridgeHost === "::"
          ? "127.0.0.1"
          : instance.policy.bridgeHost;
      relayClient = startRelayClient({
        relayUrl,
        deviceId: relayDeviceId,
        secret: relaySecret,
        localHost: localForwardHost,
        localPort: actualPort,
      });
    }
  });

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      relayClient?.stop();
      void instance.close().then(() => process.exit(0));
    });
  }
}
