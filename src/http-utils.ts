import { createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { gzipSync } from "node:zlib";

export class PayloadTooLargeError extends Error {
  constructor(limitLabel = "1 MiB") {
    super(`Request body exceeds ${limitLabel} limit`);
  }
}

export function extractRequestToken(req: IncomingMessage): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === "string") {
    const match = authHeader.match(/^bearer\s+(.+)$/i);
    if (match?.[1]) {
      return match[1].trim();
    }
  }

  const headerToken = req.headers["x-bridge-token"];
  if (typeof headerToken === "string" && headerToken.trim()) {
    return headerToken.trim();
  }
  if (Array.isArray(headerToken) && headerToken[0]?.trim()) {
    return headerToken[0].trim();
  }

  return null;
}

export function extractControlSecret(req: IncomingMessage): string | null {
  const header = req.headers["x-bridge-control-secret"];
  if (typeof header === "string" && header.trim()) {
    return header.trim();
  }
  if (Array.isArray(header) && header[0]?.trim()) {
    return header[0].trim();
  }
  return null;
}

export function extractIdempotencyKey(req: IncomingMessage): string | null {
  const raw = req.headers["idempotency-key"] ?? req.headers["x-idempotency-key"];
  const val = Array.isArray(raw) ? raw[0] : raw;
  if (typeof val === "string" && val.trim().length > 0 && val.trim().length <= 128) {
    return val.trim();
  }
  return null;
}

export async function readRequestBody(
  req: IncomingMessage,
  maxBytes: number,
): Promise<string> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > maxBytes) {
      const limitLabel =
        maxBytes >= 1024 * 1024
          ? `${Math.round(maxBytes / (1024 * 1024))} MiB`
          : `${maxBytes} B`;
      throw new PayloadTooLargeError(limitLabel);
    }
    chunks.push(buf);
  }

  return Buffer.concat(chunks).toString("utf8");
}

const GZIP_MIN_BYTES = 1024;

export interface SendJsonOptions {
  extraHeaders?: Record<string, string>;
  enableEtag?: boolean;
}

function acceptsGzip(req: IncomingMessage): boolean {
  const header = req.headers["accept-encoding"];
  const raw = Array.isArray(header) ? header.join(",") : header ?? "";
  return /\bgzip\b/i.test(raw);
}

function computeEtag(bodyBuf: Buffer): string {
  return `"${createHash("sha1").update(bodyBuf).digest("base64url").slice(0, 16)}"`;
}

function matchesIfNoneMatch(
  header: string | string[] | undefined,
  etag: string,
): boolean {
  if (!header) {
    return false;
  }
  const raw = Array.isArray(header) ? header.join(",") : header;
  return raw
    .split(",")
    .map((part) => part.trim().replace(/^W\//i, ""))
    .some((candidate) => candidate === "*" || candidate === etag);
}

export function sendJson(
  req: IncomingMessage,
  res: ServerResponse,
  statusCode: number,
  payload: unknown,
  options: SendJsonOptions = {},
): void {
  const body = `${JSON.stringify(payload)}\n`;
  const rawBuf = Buffer.from(body, "utf8");
  const extraHeaders = options.extraHeaders ?? {};
  const headers: Record<string, string> = {
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    Vary: "Accept-Encoding",
  };

  if (options.enableEtag) {
    const etag = computeEtag(rawBuf);
    if (matchesIfNoneMatch(req.headers["if-none-match"], etag)) {
      res.writeHead(304, {
        ETag: etag,
        "Cache-Control": "private, no-cache",
        "X-Content-Type-Options": "nosniff",
        Vary: "Accept-Encoding",
        ...extraHeaders,
      });
      res.end();
      return;
    }
    headers.ETag = etag;
    headers["Cache-Control"] = "private, no-cache";
  } else {
    headers["Cache-Control"] = "no-store, no-cache, must-revalidate, private";
    headers.Pragma = "no-cache";
  }

  Object.assign(headers, extraHeaders);

  if (rawBuf.byteLength > GZIP_MIN_BYTES && acceptsGzip(req)) {
    const compressed = gzipSync(rawBuf);
    headers["Content-Encoding"] = "gzip";
    headers["Content-Length"] = compressed.byteLength.toString();
    res.writeHead(statusCode, headers);
    res.end(compressed);
    return;
  }

  headers["Content-Length"] = rawBuf.byteLength.toString();
  res.writeHead(statusCode, headers);
  res.end(rawBuf);
}

export function sendHtml(res: ServerResponse, statusCode: number, html: string): void {
  res.writeHead(statusCode, {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Length": Buffer.byteLength(html).toString(),
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Cache-Control": "no-store, no-cache, must-revalidate, private",
    Pragma: "no-cache",
    "Content-Security-Policy":
      "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'",
  });
  res.end(html);
}

export function sendRateLimitedResponse(
  res: ServerResponse,
  req: IncomingMessage,
  retryAfterSec: number,
): void {
  sendJson(
    req,
    res,
    429,
    {
      ok: false,
      code: "RATE_LIMITED",
      error: `Too many failed authentication attempts. Try again in ${retryAfterSec} seconds.`,
      retryAfterSeconds: retryAfterSec,
    },
    { extraHeaders: { "Retry-After": String(retryAfterSec) } },
  );
}

export function parsePositiveInt(value?: number | string | null): number | undefined {
  if (typeof value === "number") {
    return Number.isInteger(value) && value > 0 ? value : undefined;
  }
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const parsed = Number.parseInt(value.trim(), 10);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
  }
  return undefined;
}
