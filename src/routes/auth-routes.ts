import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import {
  extractControlSecret,
  extractRequestToken,
  PayloadTooLargeError,
  readRequestBody,
  sendJson,
  sendRateLimitedResponse,
} from "../http-utils.js";
import type { SecurityAuditLogger } from "../security/audit-log.js";
import type { SecurityPolicy } from "../security/policy.js";
import { isLoopbackIp, type BoundedAuthRateLimiter } from "../security/rate-limiter.js";
import type { BridgeAuthManager } from "../security/sessions.js";

const PairExchangeSchema = z.object({
  pairCode: z.string().trim().min(1, "pairCode is required"),
  deviceName: z.string().trim().max(80).optional(),
  deviceId: z.string().trim().max(64).optional(),
});

export interface AuthRouteContext {
  req: IncomingMessage;
  res: ServerResponse;
  method: string;
  pathname: string;
  clientIp: string;
  policy: SecurityPolicy;
  authManager: BridgeAuthManager;
  rateLimiter: BoundedAuthRateLimiter;
  audit: SecurityAuditLogger;
}

/**
 * Handles unauthenticated pairing exchange, token rotation, and authenticated session management routes.
 * Returns `true` if the request was handled.
 */
export async function handleAuthRoutes(ctx: AuthRouteContext): Promise<boolean> {
  const { req, res, method, pathname, clientIp, policy, authManager, rateLimiter, audit } = ctx;

  if (pathname === "/pair/exchange") {
    if (method !== "POST") {
      sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "POST" } });
      return true;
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
      return true;
    }

    let rawBody: string;
    try {
      rawBody = await readRequestBody(req, policy.maxBodyBytes);
    } catch (error) {
      if (error instanceof PayloadTooLargeError) {
        sendJson(req, res, 413, { ok: false, error: error.message });
        return true;
      }
      throw error;
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody);
    } catch {
      const failState = rateLimiter.recordFailure(clientIp);
      audit.log({
        event: "pair_failed",
        ip: clientIp,
        method,
        path: pathname,
        status: failState.blocked ? 429 : 400,
        detail: "Invalid JSON body",
      });
      if (failState.blocked) {
        sendRateLimitedResponse(res, req, failState.retryAfterSec);
        return true;
      }
      sendJson(req, res, 400, { ok: false, error: "Invalid JSON request body" });
      return true;
    }

    const validation = PairExchangeSchema.safeParse(parsedJson);
    if (!validation.success) {
      const failState = rateLimiter.recordFailure(clientIp);
      audit.log({
        event: "pair_failed",
        ip: clientIp,
        method,
        path: pathname,
        status: failState.blocked ? 429 : 400,
        detail: "Validation failed",
      });
      if (failState.blocked) {
        sendRateLimitedResponse(res, req, failState.retryAfterSec);
        return true;
      }
      sendJson(req, res, 400, {
        ok: false,
        error: validation.error.issues.map((i) => i.message).join("; "),
      });
      return true;
    }

    const outcome = authManager.exchangePairCode(validation.data.pairCode, {
      deviceName: validation.data.deviceName,
      deviceId: validation.data.deviceId,
    });
    if (!outcome.ok) {
      const failState = rateLimiter.recordFailure(clientIp);
      audit.log({
        event: "pair_failed",
        ip: clientIp,
        method,
        path: pathname,
        status: failState.blocked ? 429 : 401,
        detail: outcome.reason,
      });
      if (failState.blocked) {
        sendRateLimitedResponse(res, req, failState.retryAfterSec);
        return true;
      }
      const errorMsg =
        outcome.reason === "expired"
          ? "Eşleştirme kodu süresi doldu (5 dk). PC'den yeni QR kod üretin ('r' + Enter)."
          : outcome.reason === "missing"
            ? "Aktif eşleştirme kodu yok veya daha önce kullanıldı. PC'den yeni QR kod üretin."
            : "Geçersiz eşleştirme kodu.";
      sendJson(req, res, 401, {
        ok: false,
        code: outcome.reason === "expired" ? "PAIR_EXPIRED" : "PAIR_INVALID",
        error: errorMsg,
      });
      return true;
    }

    rateLimiter.recordSuccess(clientIp);
    audit.log({
      event: "pair_exchanged",
      ip: clientIp,
      sessionId: outcome.sessionId,
      deviceId: outcome.deviceId,
      method,
      path: pathname,
      status: 200,
    });
    sendJson(req, res, 200, {
      ok: true,
      token: outcome.token,
      sessionId: outcome.sessionId,
      deviceId: outcome.deviceId,
      expiresAt: outcome.expiresAt,
    });
    return true;
  }

  if (pathname === "/auth/rotate") {
    if (method !== "POST") {
      sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "POST" } });
      return true;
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
      return true;
    }

    const socketIp = (req.socket?.remoteAddress || "").replace(/^::ffff:/, "");
    const sessionVerification = authManager.verifyToken(extractRequestToken(req));
    const hasValidLocalControl =
      isLoopbackIp(socketIp) && authManager.verifyControlSecret(extractControlSecret(req));

    if (!sessionVerification.ok && !hasValidLocalControl) {
      const failState = rateLimiter.recordFailure(clientIp);
      audit.log({
        event: "auth_failed",
        ip: clientIp,
        method,
        path: pathname,
        status: failState.blocked ? 429 : 401,
      });
      if (failState.blocked) {
        sendRateLimitedResponse(res, req, failState.retryAfterSec);
        return true;
      }
      sendJson(
        req,
        res,
        401,
        { error: "Unauthorized" },
        { extraHeaders: { "WWW-Authenticate": 'Bearer realm="zenith"' } },
      );
      return true;
    }

    rateLimiter.recordSuccess(clientIp);
    const rotated = authManager.rotate();
    audit.log({
      event: "token_rotated",
      ip: clientIp,
      sessionId: sessionVerification.sessionId,
      deviceId: sessionVerification.deviceId,
      method,
      path: pathname,
      status: 200,
      detail: `revoked=${rotated.revokedCount}`,
    });
    sendJson(req, res, 200, {
      ok: true,
      token: rotated.token,
      expiresAt: rotated.expiresAt,
      pairCode: rotated.pairCode,
      pairExpiresAt: rotated.pairExpiresAt,
      revokedCount: rotated.revokedCount,
    });
    return true;
  }

  return false;
}

export async function handleProtectedAuthRoutes(
  ctx: AuthRouteContext & { authSessionId?: string; authDeviceId?: string },
): Promise<boolean> {
  const { req, res, method, pathname, clientIp, authManager, audit, authSessionId, authDeviceId } = ctx;

  if (pathname === "/auth/sessions") {
    if (method !== "GET") {
      sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "GET" } });
      return true;
    }
    sendJson(req, res, 200, {
      sessions: authManager.listSessions(),
      currentSessionId: authSessionId ?? null,
    });
    return true;
  }

  if (pathname.startsWith("/auth/sessions/") && pathname.endsWith("/revoke")) {
    if (method !== "POST") {
      sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "POST" } });
      return true;
    }

    const sessionIdRaw = pathname.slice(
      "/auth/sessions/".length,
      pathname.length - "/revoke".length,
    );
    let targetSessionId = "";
    try {
      targetSessionId = decodeURIComponent(sessionIdRaw).trim();
    } catch {
      sendJson(req, res, 400, { ok: false, error: "Invalid session ID" });
      return true;
    }

    if (!targetSessionId || !authManager.revokeSession(targetSessionId)) {
      sendJson(req, res, 404, { ok: false, error: "Session not found" });
      return true;
    }

    audit.log({
      event: "session_revoked",
      ip: clientIp,
      sessionId: authSessionId,
      deviceId: authDeviceId,
      method,
      path: pathname,
      status: 200,
      detail: `target=${targetSessionId}`,
    });
    sendJson(req, res, 200, {
      ok: true,
      revokedSessionId: targetSessionId,
      sessions: authManager.listSessions(),
    });
    return true;
  }

  return false;
}
