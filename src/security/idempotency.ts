export type IdempotencyCheckResult =
  | { state: "new" }
  | { state: "in_flight" }
  | { state: "completed"; statusCode: number; payload: unknown };

interface StoredIdempotencyEntry {
  status: "in_flight" | "completed";
  statusCode?: number;
  payload?: unknown;
  expiresAt: number;
}

export class IdempotencyStore {
  private readonly maxEntries: number;
  private readonly ttlMs: number;
  private readonly entries = new Map<string, StoredIdempotencyEntry>();

  constructor(options?: { maxEntries?: number; ttlMs?: number }) {
    this.maxEntries = options?.maxEntries ?? 500;
    this.ttlMs = options?.ttlMs ?? 10 * 60 * 1000;
  }

  begin(key: string): IdempotencyCheckResult {
    const cleanKey = key.trim();
    if (!cleanKey) {
      return { state: "new" };
    }

    this.prune();
    const existing = this.entries.get(cleanKey);
    if (existing && existing.expiresAt > Date.now()) {
      if (existing.status === "in_flight") {
        return { state: "in_flight" };
      }
      return {
        state: "completed",
        statusCode: existing.statusCode ?? 200,
        payload: existing.payload,
      };
    }

    if (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) {
        this.entries.delete(oldestKey);
      }
    }

    this.entries.set(cleanKey, {
      status: "in_flight",
      expiresAt: Date.now() + this.ttlMs,
    });
    return { state: "new" };
  }

  complete(key: string, statusCode: number, payload: unknown): void {
    const cleanKey = key.trim();
    if (!cleanKey) return;
    this.entries.set(cleanKey, {
      status: "completed",
      statusCode,
      payload,
      expiresAt: Date.now() + this.ttlMs,
    });
  }

  abort(key: string): void {
    const cleanKey = key.trim();
    if (!cleanKey) return;
    const existing = this.entries.get(cleanKey);
    if (existing?.status === "in_flight") {
      this.entries.delete(cleanKey);
    }
  }

  private prune(): void {
    const now = Date.now();
    for (const [key, entry] of this.entries.entries()) {
      if (entry.expiresAt <= now) {
        this.entries.delete(key);
      }
    }
  }
}
