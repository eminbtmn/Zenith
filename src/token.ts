export {
  PAIR_CODE_TTL_MS,
  BridgeAuthManager,
  generatePairCode,
  generateSessionToken,
  getDefaultSessionStorePath,
  getTokenFilePath,
  hashToken,
  persistBridgeToken,
  resolveOrCreateBridgeToken,
  resolveTokenTtlMs,
  timingSafeEqualStrings,
  type PersistedDeviceSession,
  type ResolvedBridgeToken,
  type SanitizedDeviceSession,
  type TokenVerificationResult,
} from "./security/sessions.js";

export {
  AuthRateLimiter,
  BoundedAuthRateLimiter,
  getClientIpCompat as getClientIp,
  isLoopbackIp,
  resolveClientIp,
} from "./security/rate-limiter-compat.js";
