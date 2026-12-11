import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const PAIR_CODE_TTL_MS = 5 * 60 * 1000;
const DEFAULT_TOKEN_TTL_HOURS = 24;
const MIN_TOKEN_TTL_HOURS = 0.05;
const MAX_TOKEN_TTL_HOURS = 720;
const MAX_STORED_REVOKED_HASHES = 128;

export interface PersistedDeviceSession {
  id: string;
  deviceId: string;
  deviceName: string;
  tokenHash: string;
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string;
  revokedAt: string | null;
}

export interface SanitizedDeviceSession {
  id: string;
  deviceId: string;
  deviceName: string;
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string;
  revokedAt: string | null;
  status: "active" | "expired" | "revoked";
}

interface SessionStorePayload {
  version: 1;
  sessions: PersistedDeviceSession[];
  revokedTokenHashes: string[];
}

export interface ResolvedBridgeToken {
  token: string;
  source: "env" | "file" | "generated" | "sessions";
  tokenFilePath: string;
}

export function getRepoRoot(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
}

export function getTokenFilePath(): string {
  return path.join(getRepoRoot(), ".zenith-token");
}

export function getDefaultSessionStorePath(): string {
  const override = process.env.SESSION_STORE_PATH?.trim();
  if (override) {
    return path.resolve(override);
  }
  return path.join(getRepoRoot(), ".zenith-sessions.json");
}

export function generateSessionToken(): string {
  return randomBytes(32).toString("hex");
}

export function generatePairCode(): string {
  return randomBytes(24).toString("hex");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function persistBridgeToken(token: string, tokenFilePath = getTokenFilePath()): string {
  writeFileSync(tokenFilePath, `${token}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  return tokenFilePath;
}

export function resolveTokenTtlMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.TOKEN_TTL_HOURS?.trim();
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

export function timingSafeEqualStrings(expected: string, provided: string): boolean {
  if (!expected || !provided) return false;
  const expectedBuf = Buffer.from(expected, "utf8");
  const providedBuf = Buffer.from(provided, "utf8");
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return timingSafeEqual(expectedBuf, providedBuf);
}

/**
 * Resolves the bootstrap bridge authentication token from environment (`BRIDGE_TOKEN` /
 * `BRIDGE_AUTH_TOKEN`), `.zenith-token`, or generates a new random 32-byte token.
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
      // Fall through to regenerate
    }
  }

  const generated = generateSessionToken();
  persistBridgeToken(generated, tokenFilePath);
  return { token: generated, source: "generated", tokenFilePath };
}

export interface TokenVerificationResult {
  ok: boolean;
  expired?: boolean;
  revoked?: boolean;
  sessionId?: string;
  deviceId?: string;
}

export class BridgeAuthManager {
  private readonly sessionStorePath: string;
  private readonly controlSecret: string;
  private readonly tokenTtlMs: number;
  private readonly tokenFilePath: string;
  private readonly nowFn: () => number;
  private sessions: PersistedDeviceSession[] = [];
  private revokedTokenHashes: string[] = [];
  private pendingPairCode: { code: string; expiresAt: number } | null;

  constructor(options: {
    initialToken?: string;
    initialTokenSource?: ResolvedBridgeToken["source"];
    initialPairCode?: string;
    controlSecret?: string;
    sessionStorePath?: string;
    tokenFilePath?: string;
    tokenTtlMs?: number;
    now?: () => number;
  }) {
    this.sessionStorePath = options.sessionStorePath || getDefaultSessionStorePath();
    this.tokenFilePath = options.tokenFilePath || getTokenFilePath();
    this.controlSecret = options.controlSecret?.trim() || "";
    this.tokenTtlMs = options.tokenTtlMs ?? resolveTokenTtlMs();
    this.nowFn = options.now ?? (() => Date.now());

    const pairCode = options.initialPairCode?.trim();
    this.pendingPairCode = pairCode
      ? { code: pairCode, expiresAt: this.nowFn() + PAIR_CODE_TTL_MS }
      : null;

    this.loadStoreFromDisk();

    // Ensure initialToken becomes a persisted session ONLY if it has never been revoked or expired.
    const cleanInitial = options.initialToken?.trim() || "";
    if (cleanInitial) {
      const initialHash = hashToken(cleanInitial);
      const alreadyTracked = this.sessions.some((s) =>
        timingSafeEqualStrings(s.tokenHash, initialHash),
      );
      const previouslyRevoked = this.revokedTokenHashes.some((h) =>
        timingSafeEqualStrings(h, initialHash),
      );

      if (!alreadyTracked && !previouslyRevoked) {
        const nowIso = new Date(this.nowFn()).toISOString();
        const expiresIso = new Date(this.nowFn() + this.tokenTtlMs).toISOString();
        this.sessions.push({
          id: options.initialTokenSource === "env" ? "env-session" : "bootstrap-session",
          deviceId: "pc-bootstrap",
          deviceName: options.initialTokenSource === "env" ? "Configured Env Token" : "Local Token",
          tokenHash: initialHash,
          createdAt: nowIso,
          expiresAt: expiresIso,
          lastUsedAt: nowIso,
          revokedAt: null,
        });
        this.saveStoreToDisk();
      }
    }
  }

  verifyToken(provided: string | null): TokenVerificationResult {
    const cleanProvided = provided?.trim() || "";
    if (!cleanProvided) {
      return { ok: false };
    }

    const providedHash = hashToken(cleanProvided);
    const now = this.nowFn();

    if (this.revokedTokenHashes.some((h) => timingSafeEqualStrings(h, providedHash))) {
      return { ok: false, revoked: true };
    }

    for (const session of this.sessions) {
      if (!timingSafeEqualStrings(session.tokenHash, providedHash)) {
        continue;
      }

      if (session.revokedAt) {
        return { ok: false, revoked: true, sessionId: session.id, deviceId: session.deviceId };
      }

      const expMs = Date.parse(session.expiresAt);
      if (!Number.isFinite(expMs) || now >= expMs) {
        return { ok: false, expired: true, sessionId: session.id, deviceId: session.deviceId };
      }

      session.lastUsedAt = new Date(now).toISOString();
      return { ok: true, sessionId: session.id, deviceId: session.deviceId };
    }

    return { ok: false };
  }

  verifyControlSecret(provided: string | null): boolean {
    if (!this.controlSecret || !provided) {
      return false;
    }
    return timingSafeEqualStrings(this.controlSecret, provided.trim());
  }

  exchangePairCode(
    providedCode: string,
    deviceMeta?: { deviceName?: string; deviceId?: string },
  ):
    | { ok: true; token: string; sessionId: string; deviceId: string; expiresAt: string }
    | { ok: false; reason: "missing" | "invalid" | "expired" } {
    const cleanProvided = providedCode.trim();
    const now = this.nowFn();
    if (!this.pendingPairCode) {
      return { ok: false, reason: "missing" };
    }
    if (now > this.pendingPairCode.expiresAt) {
      this.pendingPairCode = null;
      return { ok: false, reason: "expired" };
    }
    if (!timingSafeEqualStrings(this.pendingPairCode.code, cleanProvided)) {
      return { ok: false, reason: "invalid" };
    }

    // Burn single-use pair code immediately and mint a dedicated device session token.
    this.pendingPairCode = null;
    const token = generateSessionToken();
    const tokenHash = hashToken(token);
    const sessionId = `sess_${randomUUID().slice(0, 12)}`;
    const deviceId =
      deviceMeta?.deviceId?.trim().slice(0, 64) ||
      `android_${randomBytes(6).toString("hex")}`;
    const deviceName =
      deviceMeta?.deviceName?.trim().slice(0, 80) || "Zenith Android";
    const nowIso = new Date(now).toISOString();
    const expiresAt = new Date(now + this.tokenTtlMs).toISOString();

    this.sessions.push({
      id: sessionId,
      deviceId,
      deviceName,
      tokenHash,
      createdAt: nowIso,
      expiresAt,
      lastUsedAt: nowIso,
      revokedAt: null,
    });
    this.trimSessions();
    this.saveStoreToDisk();

    return {
      ok: true,
      token,
      sessionId,
      deviceId,
      expiresAt,
    };
  }

  rotate(): {
    token: string;
    expiresAt: string;
    pairCode: string;
    pairExpiresAt: string;
    revokedCount: number;
  } {
    const now = this.nowFn();
    const nowIso = new Date(now).toISOString();
    let revokedCount = 0;

    for (const session of this.sessions) {
      if (!session.revokedAt) {
        session.revokedAt = nowIso;
        this.rememberRevokedHash(session.tokenHash);
        revokedCount++;
      }
    }

    // Keep .zenith-token rotated as well so legacy LAN entry stays rotated after restart.
    const newToken = generateSessionToken();
    const expiresAt = new Date(now + this.tokenTtlMs).toISOString();
    const newPairCode = generatePairCode();
    const pairExpiresAt = new Date(now + PAIR_CODE_TTL_MS).toISOString();
    this.pendingPairCode = { code: newPairCode, expiresAt: now + PAIR_CODE_TTL_MS };

    this.sessions.push({
      id: `sess_${randomUUID().slice(0, 12)}`,
      deviceId: "pc-rotated",
      deviceName: "Rotated Local Session",
      tokenHash: hashToken(newToken),
      createdAt: nowIso,
      expiresAt,
      lastUsedAt: nowIso,
      revokedAt: null,
    });
    this.trimSessions();
    this.saveStoreToDisk();

    try {
      persistBridgeToken(newToken, this.tokenFilePath);
    } catch {
      // Non-fatal if .zenith-token cannot be updated on read-only FS
    }

    return {
      token: newToken,
      expiresAt,
      pairCode: newPairCode,
      pairExpiresAt,
      revokedCount,
    };
  }

  listSessions(): SanitizedDeviceSession[] {
    const now = this.nowFn();
    return [...this.sessions]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((s) => {
        const expMs = Date.parse(s.expiresAt);
        const status: SanitizedDeviceSession["status"] = s.revokedAt
          ? "revoked"
          : !Number.isFinite(expMs) || now >= expMs
            ? "expired"
            : "active";
        return {
          id: s.id,
          deviceId: s.deviceId,
          deviceName: s.deviceName,
          createdAt: s.createdAt,
          expiresAt: s.expiresAt,
          lastUsedAt: s.lastUsedAt,
          revokedAt: s.revokedAt,
          status,
        };
      });
  }

  revokeSession(sessionId: string): boolean {
    const cleanId = sessionId.trim();
    const target = this.sessions.find((s) => s.id === cleanId);
    if (!target) {
      return false;
    }
    if (!target.revokedAt) {
      target.revokedAt = new Date(this.nowFn()).toISOString();
      this.rememberRevokedHash(target.tokenHash);
      this.saveStoreToDisk();
    }
    return true;
  }

  private rememberRevokedHash(tokenHash: string): void {
    if (!this.revokedTokenHashes.includes(tokenHash)) {
      this.revokedTokenHashes.push(tokenHash);
      if (this.revokedTokenHashes.length > MAX_STORED_REVOKED_HASHES) {
        this.revokedTokenHashes.splice(
          0,
          this.revokedTokenHashes.length - MAX_STORED_REVOKED_HASHES,
        );
      }
    }
  }

  private trimSessions(): void {
    if (this.sessions.length > 50) {
      this.sessions = this.sessions.slice(-50);
    }
  }

  private loadStoreFromDisk(): void {
    if (!existsSync(this.sessionStorePath)) {
      return;
    }
    try {
      const raw = readFileSync(this.sessionStorePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<SessionStorePayload>;
      if (Array.isArray(parsed.sessions)) {
        this.sessions = parsed.sessions.filter(
          (s): s is PersistedDeviceSession =>
            Boolean(
              s &&
                typeof s.id === "string" &&
                typeof s.tokenHash === "string" &&
                typeof s.expiresAt === "string",
            ),
        );
      }
      if (Array.isArray(parsed.revokedTokenHashes)) {
        this.revokedTokenHashes = parsed.revokedTokenHashes
          .filter((h): h is string => typeof h === "string" && h.length > 0)
          .slice(-MAX_STORED_REVOKED_HASHES);
      }
    } catch {
      this.sessions = [];
      this.revokedTokenHashes = [];
    }
  }

  private saveStoreToDisk(): void {
    try {
      const payload: SessionStorePayload = {
        version: 1,
        sessions: this.sessions,
        revokedTokenHashes: this.revokedTokenHashes,
      };
      const tmpPath = `${this.sessionStorePath}.${process.pid}.tmp`;
      writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, {
        encoding: "utf8",
        mode: 0o600,
      });
      renameSync(tmpPath, this.sessionStorePath);
    } catch {
      // Best-effort persistence
    }
  }
}
