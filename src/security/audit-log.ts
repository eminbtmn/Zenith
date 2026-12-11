export type AuditEventType =
  | "auth_success"
  | "auth_failed"
  | "auth_rate_limited"
  | "pair_exchanged"
  | "pair_failed"
  | "token_rotated"
  | "session_revoked"
  | "permission_mode_blocked"
  | "permission_mode_changed"
  | "path_traversal_blocked"
  | "upload_rejected"
  | "upload_saved"
  | "dispatch_executed"
  | "approval_executed"
  | "generation_stopped"
  | "concurrency_rejected";

export interface AuditEntry {
  id: number;
  timestamp: string;
  event: AuditEventType;
  ip: string;
  sessionId?: string;
  deviceId?: string;
  method?: string;
  path?: string;
  status?: number;
  detail?: string;
}

const MAX_AUDIT_ENTRIES = 200;

function sanitizeDetail(raw?: string): string | undefined {
  if (!raw) return undefined;
  return raw
    .replace(/(bearer\s+)[a-zA-Z0-9._-]+/gi, "$1********")
    .replace(/(token["':=\s]+)[a-zA-Z0-9._-]{8,}/gi, "$1********")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
}

export class SecurityAuditLogger {
  private readonly entries: AuditEntry[] = [];
  private nextId = 1;
  private readonly silentConsole: boolean;

  constructor(options?: { silentConsole?: boolean }) {
    this.silentConsole = Boolean(options?.silentConsole);
  }

  log(input: Omit<AuditEntry, "id" | "timestamp">): AuditEntry {
    const entry: AuditEntry = {
      id: this.nextId++,
      timestamp: new Date().toISOString(),
      event: input.event,
      ip: input.ip,
      ...(input.sessionId ? { sessionId: input.sessionId } : {}),
      ...(input.deviceId ? { deviceId: input.deviceId } : {}),
      ...(input.method ? { method: input.method } : {}),
      ...(input.path ? { path: input.path } : {}),
      ...(typeof input.status === "number" ? { status: input.status } : {}),
      ...(sanitizeDetail(input.detail) ? { detail: sanitizeDetail(input.detail) } : {}),
    };

    this.entries.push(entry);
    if (this.entries.length > MAX_AUDIT_ENTRIES) {
      this.entries.splice(0, this.entries.length - MAX_AUDIT_ENTRIES);
    }

    if (!this.silentConsole) {
      const parts = [
        `[audit]`,
        entry.event,
        `ip=${entry.ip}`,
        entry.method && entry.path ? `${entry.method} ${entry.path}` : null,
        typeof entry.status === "number" ? `status=${entry.status}` : null,
        entry.sessionId ? `session=${entry.sessionId}` : null,
        entry.detail ? `detail="${entry.detail}"` : null,
      ].filter(Boolean);
      console.log(parts.join(" "));
    }

    return entry;
  }

  getRecentEntries(limit = 60): AuditEntry[] {
    const safeLimit = Math.max(1, Math.min(MAX_AUDIT_ENTRIES, limit));
    return this.entries.slice(-safeLimit).reverse();
  }
}
