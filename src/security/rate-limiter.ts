import type { IncomingMessage } from "node:http";
import type { SecurityPolicy } from "./policy.js";

function normalizeIp(raw?: string | null): string {
  const clean = (raw || "").trim();
  if (!clean) return "unknown";
  return clean.startsWith("::ffff:") ? clean.slice(7) : clean;
}

/**
 * Resolves the effective client IP safely, honoring forwarded proxy headers ONLY when
 * the direct TCP peer belongs to `policy.trustedProxies`.
 */
export function resolveClientIp(
  req: IncomingMessage,
  policy: Pick<SecurityPolicy, "trustedProxies" | "trustCloudflareHeaders">,
): string {
  const peerIp = normalizeIp(req.socket?.remoteAddress);
  if (!policy.trustedProxies.has(peerIp)) {
    return peerIp;
  }

  if (policy.trustCloudflareHeaders) {
    const cfConnectingIp = req.headers["cf-connecting-ip"];
    const rawCf = Array.isArray(cfConnectingIp) ? cfConnectingIp[0] : cfConnectingIp;
    const normalizedCf = normalizeIp(rawCf);
    if (normalizedCf !== "unknown") {
      return normalizedCf;
    }
  }

  const forwarded = req.headers["x-forwarded-for"];
  const rawForwarded = Array.isArray(forwarded) ? forwarded.join(",") : forwarded;
  if (typeof rawForwarded === "string" && rawForwarded.trim()) {
    const chain = rawForwarded
      .split(",")
      .map((part) => normalizeIp(part))
      .filter((ip) => ip !== "unknown");
    for (let i = chain.length - 1; i >= 0; i -= 1) {
      if (!policy.trustedProxies.has(chain[i])) {
        return chain[i];
      }
    }
    if (chain.length > 0) {
      return chain[0];
    }
  }

  return peerIp;
}

export function isLoopbackIp(ip: string): boolean {
  const normalized = normalizeIp(ip);
  return normalized === "127.0.0.1" || normalized === "::1";
}

interface RateLimitRecord {
  failures: number[];
  blockedUntil: number;
  lastSeenAt: number;
}

export interface RateLimiterOptions {
  maxFailures?: number;
  windowMs?: number;
  blockMs?: number;
  maxEntries?: number;
  cleanupIntervalMs?: number;
  now?: () => number;
}

export class BoundedAuthRateLimiter {
  private readonly maxFailures: number;
  private readonly windowMs: number;
  private readonly blockMs: number;
  private readonly maxEntries: number;
  private readonly nowFn: () => number;
  private readonly entries = new Map<string, RateLimitRecord>();
  private cleanupTimer: NodeJS.Timeout | null = null;

  constructor(options?: RateLimiterOptions) {
    this.maxFailures = options?.maxFailures ?? 5;
    this.windowMs = options?.windowMs ?? 5 * 60 * 1000;
    this.blockMs = options?.blockMs ?? 15 * 60 * 1000;
    this.maxEntries = options?.maxEntries ?? 4096;
    this.nowFn = options?.now ?? (() => Date.now());

    const intervalMs = options?.cleanupIntervalMs ?? 5 * 60 * 1000;
    if (intervalMs > 0) {
      this.cleanupTimer = setInterval(() => this.pruneExpired(), intervalMs);
      this.cleanupTimer.unref();
    }
  }

  checkBlocked(clientIp: string): { blocked: boolean; retryAfterSec: number } {
    const now = this.nowFn();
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
    }
    record.failures = record.failures.filter((ts) => now - ts <= this.windowMs);
    if (record.failures.length === 0) {
      this.entries.delete(clientIp);
    }
    return { blocked: false, retryAfterSec: 0 };
  }

  recordFailure(clientIp: string): { blocked: boolean; retryAfterSec: number } {
    const now = this.nowFn();
    const existing = this.entries.get(clientIp);

    if (existing && existing.blockedUntil > now) {
      existing.lastSeenAt = now;
      return {
        blocked: true,
        retryAfterSec: Math.max(1, Math.ceil((existing.blockedUntil - now) / 1000)),
      };
    }

    const record: RateLimitRecord = existing
      ? {
          failures: existing.failures.filter((ts) => now - ts <= this.windowMs),
          blockedUntil: 0,
          lastSeenAt: now,
        }
      : { failures: [], blockedUntil: 0, lastSeenAt: now };

    record.failures.push(now);

    if (record.failures.length >= this.maxFailures) {
      record.blockedUntil = now + this.blockMs;
      record.failures = [];
      this.setBounded(clientIp, record, now);
      return {
        blocked: true,
        retryAfterSec: Math.max(1, Math.ceil(this.blockMs / 1000)),
      };
    }

    this.setBounded(clientIp, record, now);
    return { blocked: false, retryAfterSec: 0 };
  }

  recordSuccess(clientIp: string): void {
    this.entries.delete(clientIp);
  }

  pruneExpired(): number {
    const now = this.nowFn();
    let removed = 0;
    for (const [ip, record] of this.entries.entries()) {
      if (record.blockedUntil > now) {
        continue;
      }
      const recent = record.failures.filter((ts) => now - ts <= this.windowMs);
      if (recent.length === 0) {
        this.entries.delete(ip);
        removed++;
      } else {
        record.failures = recent;
      }
    }
    return removed;
  }

  size(): number {
    return this.entries.size;
  }

  dispose(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
  }

  private setBounded(clientIp: string, record: RateLimitRecord, now: number): void {
    if (!this.entries.has(clientIp) && this.entries.size >= this.maxEntries) {
      this.pruneExpired();
      while (this.entries.size >= this.maxEntries) {
        let oldestIp: string | null = null;
        let oldestSeen = Infinity;
        for (const [ip, rec] of this.entries.entries()) {
          if (rec.blockedUntil <= now && rec.lastSeenAt < oldestSeen) {
            oldestSeen = rec.lastSeenAt;
            oldestIp = ip;
          }
        }
        if (!oldestIp) {
          oldestIp = this.entries.keys().next().value ?? null;
        }
        if (!oldestIp) break;
        this.entries.delete(oldestIp);
      }
    }
    this.entries.set(clientIp, record);
  }
}
