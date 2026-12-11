import path from "node:path";

export interface SecurityPolicy {
  bridgeHost: string;
  allowLan: boolean;
  allowUnrestrictedModes: boolean;
  trustedProxies: ReadonlySet<string>;
  trustCloudflareHeaders: boolean;
  maxConcurrentRequests: number;
  maxBodyBytes: number;
  maxUploadBodyBytes: number;
  maxUploadDecodedBytes: number;
}

const DEFAULT_LOOPBACK_HOST = "127.0.0.1";

const BLOCKED_UPLOAD_EXTENSIONS = new Set([
  ".exe",
  ".bat",
  ".cmd",
  ".ps1",
  ".vbs",
  ".vbe",
  ".js",
  ".jse",
  ".wsf",
  ".wsh",
  ".msi",
  ".msp",
  ".dll",
  ".sys",
  ".scr",
  ".com",
  ".pif",
  ".hta",
  ".jar",
  ".sh",
  ".reg",
  ".lnk",
]);

const ALLOWED_UPLOAD_MIME_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/bmp",
  "image/heic",
  "image/heif",
  "application/pdf",
  "text/plain",
  "text/markdown",
  "text/csv",
  "text/html",
  "text/xml",
  "application/json",
  "application/xml",
  "application/zip",
  "application/x-zip-compressed",
  "application/octet-stream",
]);

export function isLoopbackHostOrIp(value: string): boolean {
  const clean = value.trim().toLowerCase().replace(/^::ffff:/, "");
  return (
    clean === "127.0.0.1" ||
    clean === "::1" ||
    clean === "localhost" ||
    clean === "[::1]"
  );
}

export function loadSecurityPolicy(env: NodeJS.ProcessEnv = process.env): SecurityPolicy {
  const allowLan = env.BRIDGE_ALLOW_LAN?.trim().toLowerCase() === "true";
  const requestedHost = env.BRIDGE_HOST?.trim() || DEFAULT_LOOPBACK_HOST;
  let bridgeHost = requestedHost;

  if (!isLoopbackHostOrIp(requestedHost) && !allowLan) {
    console.warn(
      `[security] BRIDGE_HOST="${requestedHost}" is non-loopback but BRIDGE_ALLOW_LAN is not "true". Binding safely to ${DEFAULT_LOOPBACK_HOST}.`,
    );
    bridgeHost = DEFAULT_LOOPBACK_HOST;
  }

  const allowUnrestrictedModes =
    env.ALLOW_REMOTE_UNRESTRICTED_MODES?.trim().toLowerCase() === "true";

  const trustedProxies = new Set<string>();
  const trustLoopbackProxy = env.TRUST_LOOPBACK_PROXY?.trim().toLowerCase() !== "false";
  if (trustLoopbackProxy) {
    trustedProxies.add("127.0.0.1");
    trustedProxies.add("::1");
  }

  const rawTrusted = env.TRUSTED_PROXIES?.trim() || "";
  for (const part of rawTrusted.split(",")) {
    const clean = part.trim().replace(/^::ffff:/, "");
    if (clean) {
      trustedProxies.add(clean);
    }
  }

  const trustCloudflareHeaders =
    env.TRUST_CLOUDFLARE_PROXY?.trim().toLowerCase() !== "false";

  const rawConcurrent = Number(env.BRIDGE_MAX_CONCURRENT_REQUESTS?.trim() || "32");
  const maxConcurrentRequests =
    Number.isInteger(rawConcurrent) && rawConcurrent >= 4 && rawConcurrent <= 256
      ? rawConcurrent
      : 32;

  return {
    bridgeHost,
    allowLan,
    allowUnrestrictedModes,
    trustedProxies,
    trustCloudflareHeaders,
    maxConcurrentRequests,
    maxBodyBytes: 1024 * 1024,
    maxUploadBodyBytes: 20 * 1024 * 1024,
    maxUploadDecodedBytes: 20 * 1024 * 1024,
  };
}

export function validateUploadMimeAndExtension(filename: string, mimeType: string): string | null {
  const normalizedMime = mimeType.split(";")[0]?.trim().toLowerCase() || "";
  if (!ALLOWED_UPLOAD_MIME_TYPES.has(normalizedMime)) {
    return `Unsupported MIME type: ${normalizedMime || "unknown"}`;
  }
  const ext = path.extname(filename).toLowerCase();
  if (ext && BLOCKED_UPLOAD_EXTENSIONS.has(ext)) {
    return `Unsafe file extension rejected: ${ext}`;
  }
  return null;
}
