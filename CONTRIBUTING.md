# Contributing to Zenith

Thank you for helping improve **Zenith**!

## Project Structure

```text
src/
  bridge.ts               # HTTP bridge server lifecycle & request entry
  routes/                 # Auth, pairing, session revocation, control endpoints
  security/               # Policy, rate-limiter, sessions, idempotency, audit-log
  uia-queue.ts            # Serialized Windows UI Automation queue
  windows.ts              # Window discovery & dispatch automation
  uia-controls.ts         # Composer model/permission/approval/stop controls
  workspace-status.ts     # Read-only Git status, diff, & derived agent state
  relay.ts                # Hardened WS relay client
  start-remote.ts         # Launcher (bridge + verified cloudflared + QR)
relay-server/             # Optional self-hosted HTTP-over-WS relay
android-remote/           # Kotlin + Jetpack Compose Android client
tests/                    # Node built-in test runner suites (*.test.mjs)
```

## Development Prerequisites

- **Node.js 22+** (or 18+ with `--test`)
- **JDK 17 or JDK 21** + **Android Studio / Gradle 8.7** for `android-remote`

## Local Checks Before Opening a PR

1. **TypeScript lint & build + Node tests**:
   ```bash
   npm install
   npm run lint
   npm test
   ```
2. **Android unit tests & debug/release build** (requires Gradle 8.7 or Android Studio):
   ```bash
   cd android-remote
   gradle testDebugUnitTest assembleDebug
   ```
3. **Never commit secrets or local state**: Verify `.env`, `.zenith-token`, `.zenith-sessions.json`, `.zenith-uploads/`, `*.jks`, and `keystore.properties` remain untracked.

## Coding Standards

- Preserve strict TypeScript (`strict: true`) with zero `any` shortcuts where structured interfaces apply.
- Never silently auto-retry non-idempotent mutations (`POST /windows/dispatch`, `/windows/approval-action`, `/uploads`) when execution outcome is unknown.
- Keep `LazyColumn` scroll performance and `ChatInputBar` recomposition isolation intact when editing Android Compose screens.
