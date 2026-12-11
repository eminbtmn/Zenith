# Zenith + Gemini Antigravity MCP

Control your desktop **Gemini Antigravity** sessions remotely from your Android phone (**Zenith**) over Wi-Fi or mobile data — engineered with hardware-backed session storage, strict proxy trust boundaries, serialized Windows UI Automation, live agent telemetry, Git diff inspection, and instant single-use QR pairing.

---

## Features

- **1-Tap Single-Use QR Pairing**: Run `Start-Zenith.bat` on Windows to spin up the loopback-bound bridge (`127.0.0.1:3847`) and an encrypted `trycloudflare.com` tunnel, then scan the single-use `pairCode` QR inside Zenith.
- **Live Agent Control Center**:
  - Derived live agent status (`working`, `waiting_approval`, `completed`, `idle`) and one-tap **Stop Generation** (`Durdur`).
  - Workspace **Git Status & Diff Viewer** (`GET /workspace/git-status`, `GET /workspace/git-diff`).
  - Persistent **Task History** (`GET /tasks`) and sanitized **Security Audit Log** viewer (`GET /logs`).
  - **Device Session Management**: Inspect and revoke individual paired mobile sessions (`GET /auth/sessions`, `POST /auth/sessions/:id/revoke`).
- **Model & Local Permissions Control**: Switch the active Antigravity model and Local Permissions mode (`Request Review`, `Default`) safely from mobile (`Auto` and `Turbo` are disabled remotely by default).
- **Live Pending Approval Banner & Notifications**: Detects pending Run / Approve / Reject prompts in Antigravity, fires high-priority Android notifications, and supports optional **Biometric Lock** (`BiometricPrompt`) before sensitive actions.
- **Reliable Connection State Machine**: Detects OS offline/online transitions (`ConnectivityManager`), tracks round-trip latency, monitors session health every 20s, reconnects automatically with exponential backoff + jitter, and uses `Idempotency-Key` protection so dispatches and approvals never replay blindly.
- **Workspace Context & Media Uploads (`+`)**: Search PC workspace files/folders (`@path/to/file`), insert `/` commands, send voice input (`tr-TR` / `en`), or compress & upload phone screenshots safely to `.zenith-uploads/`.
- **Obsidian Dark & Clean Light Themes**: High-contrast neutral UI matching Antigravity Desktop with saved theme preference (`Koyu`, `Açık`, `Sistem`).
- **MCP Stdio Server (`src/index.ts`)**: Exposes `queue_antigravity_task`, `complete_antigravity_task`, and `collect_task_summary` for IDE MCP integration.

---

## Quick Start (3 Steps)

### 1. Start the PC Bridge & Tunnel

1. Make sure **Node.js 22+** (or 18+) is installed ([nodejs.org](https://nodejs.org/)).
2. Download or clone this repository on your Windows PC.
3. Double-click **`Start-Zenith.bat`**.
   - Automatically installs npm dependencies and builds `dist/` if needed.
   - Automatically downloads `cloudflared.exe` verified against Cloudflare's official GitHub Releases SHA256 digest if not already installed.
   - Starts the HTTP bridge bound to `127.0.0.1` by default, persists SHA-256 hashed sessions in `.zenith-sessions.json` (`0600`), and prints a **single-use 5-minute `pairCode`** QR code.
   - Press **`r` + Enter** anytime in the terminal to revoke all active sessions and generate a fresh single-use QR code.

### 2. Install Zenith on Android

1. Download **`Zenith.apk`** (and its `.sha256` checksum, if published) from the latest [GitHub Releases](https://github.com/eminbtmn/Zenith/releases/latest) page (see [`android-remote/README.md`](./android-remote/README.md) for app details and source builds).
2. *(Recommended)* Verify the APK SHA256 before installing:
   ```powershell
   certutil -hashfile Zenith.apk SHA256
   ```
   ```bash
   sha256sum Zenith.apk
   ```
3. Open **`Zenith.apk`** on your Android device and allow installation from your browser/file manager if prompted.

### 3. Scan & Connect

1. Open **Zenith** and go to the **Bağlantı** tab.
2. Tap **QR ile Bağlan** and scan the QR code displayed in the `Start-Zenith.bat` terminal.
3. Select your open Antigravity window/conversation and send prompts, approvals, voice notes, or screenshots remotely.

### Reconnecting After Restart

- Closing the `Start-Zenith.bat` terminal stops the local bridge and Cloudflare Tunnel. Keep the terminal minimized (`_`) while using Zenith remotely.
- When you reopen `Start-Zenith.bat`, Cloudflare Quick Tunnel generates a fresh temporary HTTPS URL and pairing QR code—simply tap **QR ile Bağlan** in Zenith and scan the new code to reconnect (existing installation and dependencies are reused, so startup takes only a few seconds).

---

## Architecture Overview

```text
Zenith Android (Kotlin / Compose / Keystore AES-GCM / OkHttp)
       │  HTTPS + Bearer Session Token + Idempotency-Key
       ▼
Cloudflare Quick Tunnel (or optional authenticated WSS Relay)
       │  127.0.0.1:3847
       ▼
PC Bridge (src/bridge.ts)
  ├── src/routes/auth-routes.ts        # Pair exchange, session list, rotate, revoke
  ├── src/routes/control-routes.ts     # Windows, chat, dispatch, stop, git, uploads, logs
  ├── src/security/policy.ts           # Loopback default, proxy trust, payload & MIME caps
  ├── src/security/rate-limiter.ts     # Trusted-proxy IP resolution & bounded 429 limiter
  ├── src/security/sessions.ts         # Persistent SHA-256 session store & 5m pair codes
  ├── src/security/idempotency.ts      # Deduplication for dispatch, approvals, & uploads
  ├── src/security/audit-log.ts        # Sanitized 200-entry audit ring buffer
  ├── src/uia-queue.ts                 # Serialized FIFO queue for Windows UI Automation
  └── src/workspace-status.ts          # Read-only Git status/diff & derived agent status
```

See [`SECURITY.md`](./SECURITY.md) for the complete security architecture and vulnerability reporting policy.

---

## Security Model Highlights

- **Loopback-First Binding**: `bridge.ts` binds to `127.0.0.1` by default (`BRIDGE_ALLOW_LAN=false`). Enable LAN binding only on trusted private Wi-Fi networks when intentionally connecting without a tunnel.
- **Trusted Proxy Boundaries**: `CF-Connecting-IP` and `X-Forwarded-For` headers are ignored unless the direct TCP peer belongs to `TRUSTED_PROXIES`, blocking rate-limit IP spoofing.
- **Expiring, Non-Resurrecting Sessions**: Sessions are stored as SHA-256 hashes in `.zenith-sessions.json` (`0600`) with explicit expiration (`TOKEN_TTL_HOURS=24`) and revocation tracking so expired/revoked tokens remain invalid after restarts.
- **Hardware-Backed Android Storage**: Release builds enforce HTTPS (`android:usesCleartextTraffic="false"`), disable cloud backup (`android:allowBackup="false"`), and encrypt session tokens in Android Keystore (`AES/GCM/NoPadding`).
- **Restricted Remote Escalation**: Switching to `Auto` or `Turbo` permission modes is rejected remotely (`403`) unless `ALLOW_REMOTE_UNRESTRICTED_MODES=true` is explicitly enabled on the PC.
- **Workspace & Symlink Containment**: Every file browse, Git path inspection, upload, and attachment dispatch verifies `fs.lstatSync` (no symlinks or junctions escaping root) and canonical `realpath` prefix bounds.

---

## Configuration Reference (`.env`)

Copy [`.env.example`](./.env.example) to `.env` if you want to override defaults:

| Variable | Default | Description |
| :--- | :--- | :--- |
| `BRIDGE_HOST` | `127.0.0.1` | Bind host (`127.0.0.1` recommended behind Cloudflare Tunnel / relay) |
| `BRIDGE_PORT` | `3847` | HTTP bridge listen port |
| `BRIDGE_ALLOW_LAN` | `false` | Set `true` only to opt into binding `0.0.0.0` on a local LAN |
| `TRUSTED_PROXIES` | *(empty)* | Comma-separated direct proxy IPs trusted for forwarded headers |
| `TRUST_LOOPBACK_PROXY` | `true` | Trust `127.0.0.1` / `::1` when proxying local `cloudflared` or relay requests |
| `TRUST_CLOUDFLARE_PROXY` | `true` | Honor `CF-Connecting-IP` from trusted proxy peers |
| `BRIDGE_MAX_CONCURRENT_REQUESTS` | `32` | Maximum simultaneous in-flight HTTP requests |
| `BRIDGE_TOKEN` | Auto-generated in `.zenith-token` | Optional explicit token override (still tracked by session expiration/revocation) |
| `TOKEN_TTL_HOURS` | `24` | Paired session token lifetime in hours |
| `ALLOW_REMOTE_UNRESTRICTED_MODES` | `false` | Set `true` only if you explicitly allow remote switching to `Auto` / `Turbo` |
| `TARGET_WORKSPACE_PATH` | Current working directory | Workspace scanned for `/workspace/tree`, Git status/diff, and `.zenith-uploads/` |
| `PROJECTS_MAP` | `{}` | Optional JSON map of `projectName` -> workspace path |
| `RELAY_URL`, `RELAY_DEVICE_ID`, `RELAY_SECRET` | *(optional)* | Optional self-hosted WebSocket relay ([`relay-server/`](./relay-server)) |

---

## Commands & Verification

| Command | Purpose |
| :--- | :--- |
| `Start-Zenith.bat` | 1-click Windows launcher (install, build, SHA256-verified `cloudflared.exe`, tunnel + QR) |
| `npm run remote` | Start bridge (`127.0.0.1:3847`) + Cloudflare Tunnel + single-use QR pairing (`r` + Enter rotates) |
| `npm run bridge` | Start local HTTP bridge only (`BRIDGE_HOST`:`BRIDGE_PORT`) |
| `npm run lint` | TypeScript strict type-checking (`tsc --noEmit`) |
| `npm run build` | Compile TypeScript (`src/` -> `dist/`) |
| `npm test` | Build and run Node security, bridge integration, and relay isolation tests (`tests/*.test.mjs`) |
| `npm run checksum:apk` | Compute and print the SHA256 checksum of the built Android release APK |
| `npm start` | Run the MCP stdio server (`dist/index.js`) |

---

## Troubleshooting

- **"401 / Oturum süresi doldu" in Zenith**: Session TTL (`24h` default) elapsed or your session was rotated/revoked. Press `r` + Enter in `Start-Zenith.bat` (or restart it) and scan the new QR code.
- **"429 Çok fazla deneme"**: Triggered after 5 failed auth/pairing attempts within 5 minutes. Wait 15 minutes or restart the local bridge to clear in-memory rate-limit state.
- **No Antigravity windows found**: Ensure Antigravity Desktop is open and not minimized to a hidden workspace, then tap **Yenile** on the **Pencereler** tab.
- **Cleartext HTTP error when typing a local IP**: Release builds allow cleartext HTTP only for explicit loopback/debug testing. Use the `https://*.trycloudflare.com` tunnel URL or an HTTPS relay URL.
- **Relay connection fails with missing secret**: Production `relay-server` refuses to start unless `RELAY_SECRET` is configured (or `RELAY_ALLOW_UNAUTHENTICATED=true` is explicitly set for local-only testing).

---

## License

MIT
