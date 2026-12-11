import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const PAIR_CODE_TTL_MS = 5 * 60 * 1000;
const DEFAULT_TOKEN_TTL_HOURS = 24;
const MIN_TOKEN_TTL_HOURS = 0.05;
const MAX_TOKEN_TTL_HOURS = 720;

export interface ResolvedBridgeToken {
  token: string;
  source: "env" | "file" | "generated";
  tokenFilePath: string;
}

export function getTokenFilePath(): string {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  return path.join(repoRoot, ".zenith-token");
}

export function generateSessionToken(): string {
  return randomBytes(32).toString("hex");
}

export function generatePairCode(): string {
  return randomBytes(24).toString("hex");
}

export function persistBridgeToken(token: string, tokenFilePath = getTokenFilePath()): string {
  writeFileSync(tokenFilePath, `${token}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  return tokenFilePath;
}

export function resolveTokenTtlMs(): number {
  const raw = process.env.TOKEN_TTL_HOURS?.trim();
  if (!raw) {
    return DEFAULT_TOKEN_TTL_HOURS * 60 * 60 * 1000;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_TOKEN_TTL_HOURS * 60 * 60 * 1000;
  }
  const clampedHours = Math.max(MIN_TOKEN_TTL_HOURS, Math.min(MAX_TOKEN_TTL_HOURS, parsed));
  return Math.round(clampedHours * 60 * 60 * 1000);
}

/**
 * Resolves the bridge authentication token from environment variables (`BRIDGE_TOKEN` /
 * `BRIDGE_AUTH_TOKEN`), or loads/generates a unique per-user 32-byte random hex token
 * stored in `<repoRoot>/.zenith-token` (gitignored).
 */
export function resolveOrCreateBridgeToken(): ResolvedBridgeToken {
  const tokenFilePath = getTokenFilePath();

  const envToken =
    process.env.BRIDGE_TOKEN?.trim() ||
    process.env.BRIDGE_AUTH_TOKEN?.trim() ||
    "";
  if (envToken) {
    return { token: envToken, source: "env", tokenFilePath };
  }

  if (existsSync(tokenFilePath)) {
    try {
      const existing = readFileSync(tokenFilePath, "utf8").trim();
      if (existing) {
        return { token: existing, source: "file", tokenFilePath };
      }
    } catch {
      // Fall through to regenerate if unreadable
    }
  }

  const generated = generateSessionToken();
  persistBridgeToken(generated, tokenFilePath);

  return { token: generated, source: "generated", tokenFilePath };
}

export function timingSafeEqualStrings(expected: string, provided: string): boolean {
  if (!expected || !provided) return false;
  const expectedBuf = Buffer.from(expected, "utf8");
  const providedBuf = Buffer.from(provided, "utf8");
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return timingSafeEqual(expectedBuf, providedBuf);
}

export class BridgeAuthManager {
  private activeToken: string;
  private tokenExpiresAt: number;
  private pendingPairCode: { code: string; expiresAt: number } | null;
  private readonly controlSecret: string;

  constructor(options: {
    initialToken: string;
    initialPairCode?: string;
    controlSecret?: string;
  }) {
    this.activeToken = options.initialToken.trim();
    this.tokenExpiresAt = Date.now() + resolveTokenTtlMs();
    this.controlSecret = options.controlSecret?.trim() || "";
    const pairCode = options.initialPairCode?.trim();
    this.pendingPairCode = pairCode
      ? { code: pairCode, expiresAt: Date.now() + PAIR_CODE_TTL_MS }
      : null;
  }

  verifyToken(provided: string | null): { ok: boolean; expired?: boolean } {
    if (!this.activeToken || !provided) {
      return { ok: false };
    }
    if (!timingSafeEqualStrings(this.activeToken, provided)) {
      return { ok: false };
    }
    if (Date.now() >= this.tokenExpiresAt) {
      return { ok: false, expired: true };
    }
    return { ok: true };
  }

  verifyControlSecret(provided: string | null): boolean {
    if (!this.controlSecret || !provided) {
      return false;
    }
    return timingSafeEqualStrings(this.controlSecret, provided);
  }

  exchangePairCode(
    providedCode: string,
  ):
    | { ok: true; token: string; expiresAt: string }
    | { ok: false; reason: "missing" | "invalid" | "expired" } {
    const cleanProvided = providedCode.trim();
    if (!this.pendingPairCode) {
      return { ok: false, reason: "missing" };
    }
    if (Date.now() > this.pendingPairCode.expiresAt) {
      this.pendingPairCode = null;
      return { ok: false, reason: "expired" };
    }
    if (!timingSafeEqualStrings(this.pendingPairCode.code, cleanProvided)) {
      return { ok: false, reason: "invalid" };
    }

    // Burn pair code immediately on first successful exchange so it can never be reused.
    this.pendingPairCode = null;
    this.tokenExpiresAt = Date.now() + resolveTokenTtlMs();
    return {
      ok: true,
      token: this.activeToken,
      expiresAt: new Date(this.tokenExpiresAt).toISOString(),
    };
  }

  rotate(): {
    token: string;
    expiresAt: string;
    pairCode: string;
    pairExpiresAt: string;
  } {
    const newToken = generateSessionToken();
    const newPairCode = generatePairCode();
    const now = Date.now();
    const tokenExpMs = now + resolveTokenTtlMs();
    const pairExpMs = now + PAIR_CODE_TTL_MS;

    this.activeToken = newToken;
    this.tokenExpiresAt = tokenExpMs;
    this.pendingPairCode = { code: newPairCode, expiresAt: pairExpMs };

    try {
      persistBridgeToken(newToken);
    } catch {
      // Keep active rotation even if .zenith-token write fails
    }

    return {
      token: newToken,
      expiresAt: new Date(tokenExpMs).toISOString(),
      pairCode: newPairCode,
      pairExpiresAt: new Date(pairExpMs).toISOString(),
    };
  }
}

interface RateLimitRecord {
  failures: number[];
  blockedUntil: number;
}

export class AuthRateLimiter {
  private static readonly MAX_FAILURES = 5;
  private static readonly WINDOW_MS = 5 * 60 * 1000;
  private static readonly BLOCK_MS = 15 * 60 * 1000;

  private readonly entries = new Map<string, RateLimitRecord>();

  checkBlocked(clientIp: string): { blocked: boolean; retryAfterSec: number } {
    const now = Date.now();
    const record = this.entries.get(clientIp);
    if (!record) {
      return { blocked: false, retryAfterSec: 0 };
    }
    if (record.blockedUntil > now) {
      return {
        blocked: true,
        retryAfterSec: Math.max(1, Math.ceil((record.blockedUntil - now) / 1000)),
      };
    }
    if (record.blockedUntil > 0 && record.blockedUntil <= now) {
      record.blockedUntil = 0;
      record.failures = record.failures.filter((ts) => now - ts <= AuthRateLimiter.WINDOW_MS);
      if (record.failures.length === 0) {
        this.entries.delete(clientIp);
      }
    }
    return { blocked: false, retryAfterSec: 0 };
  }

  recordFailure(clientIp: string): { blocked: boolean; retryAfterSec: number } {
    const now = Date.now();
    const existing = this.entries.get(clientIp) ?? { failures: [], blockedUntil: 0 };
    if (existing.blockedUntil > now) {
      return {
        blocked: true,
        retryAfterSec: Math.max(1, Math.ceil((existing.blockedUntil - now) / 1000)),
      };
    }

    existing.failures = existing.failures.filter((ts) => now - ts <= AuthRateLimiter.WINDOW_MS);
    existing.failures.push(now);

    if (existing.failures.length >= AuthRateLimiter.MAX_FAILURES) {
      existing.blockedUntil = now + AuthRateLimiter.BLOCK_MS;
      existing.failures = [];
      this.entries.set(clientIp, existing);
      return {
        blocked: true,
        retryAfterSec: Math.ceil(AuthRateLimiter.BLOCK_MS / 1000),
      };
    }

    this.entries.set(clientIp, existing);
    return { blocked: false, retryAfterSec: 0 };
  }

  recordSuccess(clientIp: string): void {
    this.entries.delete(clientIp);
  }
}

export function getClientIp(req: IncomingMessage): string {
  const cfConnectingIp = req.headers["cf-connecting-ip"];
  if (typeof cfConnectingIp === "string" && cfConnectingIp.trim()) {
    return cfConnectingIp.trim();
  }

  const forwarded = req.headers["x-forwarded-for"];
  const rawForwarded = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  if (typeof rawForwarded === "string" && rawForwarded.trim()) {
    const first = rawForwarded.split(",")[0]?.trim();
    if (first) return first;
  }

  const remote = req.socket?.remoteAddress?.trim() || "unknown";
  return remote.startsWith("::ffff:") ? remote.slice(7) : remote;
}

export function isLoopbackIp(ip: string): boolean {
  return ip === "127.0.0.1" || ip === "::1";
}
