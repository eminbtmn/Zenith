# Changelog

All notable changes to **Zenith** are documented in this file.

## [Unreleased] — Production Upgrade

### Security Hardening
- Bound HTTP bridge to `127.0.0.1` by default (`BRIDGE_ALLOW_LAN=false` opt-in).
- Fixed proxy trust boundary in `resolveClientIp`: ignored `CF-Connecting-IP` and `X-Forwarded-For` from untrusted TCP peers, preventing rate-limit IP spoofing.
- Replaced unbounded rate-limit tracking with `BoundedAuthRateLimiter` (capacity cap + periodic `.unref()` pruning).
- Replaced in-memory-only tokens with persistent SHA-256 hashed per-device sessions (`.zenith-sessions.json`), preventing expired or revoked tokens from becoming valid again after restart.
- Upgraded relay protocol to fail-closed in production without `RELAY_SECRET`, reject query-string secrets, authenticate via first WebSocket JSON frame, and reject unauthorized duplicate `deviceId` hijacks (`4009`).
- Hardened `path-safety.ts` against symlinks and Windows NTFS junctions along every segment, and added sanitized `SecurityAuditLogger` + `Cache-Control: no-store` response headers.
- Encrypted Android stored session tokens with Android Keystore (`AES/GCM/NoPadding`), enforced HTTPS for non-local hosts in `ConnectionReliability` and `network_security_config.xml`, and restricted debug cleartext config to debug builds.

### Architecture & Reliability
- Refactored `src/bridge.ts` into modular components (`src/routes/*`, `src/security/*`, `src/http-utils.ts`, `src/web-ui.ts`, `src/uia-queue.ts`, `src/workspace-status.ts`).
- Refactored oversized Android UI code into focused modules (`ControlCenterSheets.kt`, `ConnectionSettingsScreen.kt`, `DispatchScreen.kt`, `ConnectionReliability.kt`, `NetworkMonitor.kt`, `SecureTokenStore.kt`, `ZenithNotifications.kt`, `BiometricGuard.kt`).
- Added idempotency-key support (`POST /windows/dispatch`, `/windows/approval-action`, `/uploads`) with `retryOnConnectionFailure(false)` on mutations.
- Added Android `NetworkMonitor`, connection state machine (`OFFLINE`, `CHECKING`, `RECONNECTING`, `CONNECTED`, `TOKEN_REQUIRED`, `EXPIRED_SESSION`, `ERROR`), 20s heartbeat, and exponential backoff + jitter reconnect.

### Control Center & QA
- Added read-only workspace Git status & diff viewer (`GET /workspace/git-status`, `GET /workspace/git-diff`), task history (`GET /tasks`), derived live agent status (`GET /agent/status`), remote generation stop (`POST /windows/stop`), device session revocation (`GET /auth/sessions`, `POST /auth/sessions/:id/revoke`), and sanitized audit log viewer (`GET /logs`).
- Added Android notification channels (`zenith_approvals`, `zenith_tasks`, `zenith_connection`) and optional `BiometricPrompt` protection for sensitive actions.
- Added Node security/integration tests (`tests/*.test.mjs`), Android `ConnectionReliabilityTest.kt`, and `.github/workflows/ci.yml`.
