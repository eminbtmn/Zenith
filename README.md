# Zenith + Gemini Antigravity MCP

Control your desktop **Gemini Antigravity** sessions remotely from your Android phone (**Zenith**) over Wi-Fi or mobile data — with instant QR pairing, live approval prompts, model/permission switching, workspace file context, image uploads, and voice input.

---

## Features

- **1-Tap QR Pairing**: Run `Start-Zenith.bat` on Windows to spin up the bridge + an encrypted `trycloudflare.com` tunnel and scan the terminal QR code inside Zenith.
- **Control Anywhere**: Works over your local Wi-Fi or anywhere on mobile data with zero port forwarding or VPN setup.
- **Model & Local Permissions Control**: Switch the active Antigravity model and Local Permissions mode (`Request Review`, `Default`, `Auto`, `Turbo`) right from the mobile composer.
- **Live Pending Approval Banner**: Detects pending Run / Approve / Reject prompts in Antigravity and lets you approve or reject from your phone with one tap.
- **Workspace Context & Actions (`+`)**: Search PC workspace files/folders (`@path/to/file`) and insert `/` slash commands directly into your prompt.
- **Phone Image & File Upload**: Pick photos, screenshots, or documents on your phone; Zenith compresses/optimizes images on-device, uploads them to `.zenith-uploads/`, and pastes them straight into Antigravity via clipboard.
- **Voice Input**: Built-in speech-to-text supporting Turkish (`tr-TR`) and English.
- **Obsidian Dark & Clean Light Themes**: High-contrast neutral UI matching Antigravity Desktop with saved theme preference (`Koyu`, `Açık`, `Sistem`).
- **MCP Stdio Server (`src/index.ts`)**: Exposes `queue_antigravity_task`, `complete_antigravity_task`, and `collect_task_summary` for IDE MCP integration.

---

## Quick Start (3 Steps)

### 1. Start the PC Bridge & Tunnel

1. Make sure **Node.js 18+** is installed ([nodejs.org](https://nodejs.org/)).
2. Download or clone this repository on your Windows PC.
3. Double-click **`Start-Zenith.bat`**.
   - Automatically installs npm dependencies and builds `dist/` if needed.
   - Automatically downloads `cloudflared.exe` (verified against Cloudflare's official GitHub release SHA256 digest) if not already installed.
   - Generates your own unique per-user auth token in `.zenith-token` (first run) and issues a **single-use 5-minute pairing code** (`pairCode`) in the QR code.
   - Press **`r` + Enter** anytime in the terminal to revoke the current session token and issue a fresh single-use QR code.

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

## Security Architecture

- **Single-Use QR Pairing & Expiring Sessions**: The terminal QR code embeds only a single-use `pairCode` (5-minute TTL) — **never** the long-lived token. Zenith exchanges it once via `POST /pair/exchange` (burning the code immediately) for a session token (`TOKEN_TTL_HOURS=24` default). Press **`r` + Enter** in the launcher terminal anytime (or call `POST /auth/rotate`) to revoke the active token and print a new QR code.
- **Per-User Random Token**: When `BRIDGE_TOKEN` / `BRIDGE_AUTH_TOKEN` is unset, the bridge generates a cryptographically random 32-byte hex token using `crypto.randomBytes(32)` and saves it locally to `.zenith-token` (gitignored, mode `0600`), masking tokens (`********`) in terminal logs.
- **Brute-Force Rate Limiting**: Failed auth and `POST /pair/exchange` requests are tracked per client IP (`CF-Connecting-IP` / `X-Forwarded-For` / socket IP). After **5 failed attempts within 5 minutes**, that IP is blocked with `429 Too Many Requests` (`Retry-After`) for **15 minutes**.
- **Restricted Remote Permission Modes**: Switching to `Auto` or `Turbo` remotely is blocked (`403 Forbidden`) by default (`ALLOW_REMOTE_UNRESTRICTED_MODES=false`); only `Request Review` and `Default` can be toggled remotely unless explicitly opted in.
- **Verified Binary Download & APK Checksums**: `scripts/ensure-cloudflared.mjs` verifies the official GitHub Releases SHA256 digest before accepting `cloudflared.exe`, and `npm run checksum:apk` computes the SHA256 checksum for release APKs.
- **Canonical Realpath & Symlink Sandboxing**: `GET /workspace/tree`, `POST /uploads`, and `POST /windows/dispatch` verify `fs.lstatSync` (rejecting symbolic links) and `fs.realpathSync` prefix containment inside `.zenith-uploads/` or workspace root.
- **Authenticated Requests & Encrypted Transport**: Every API endpoint (except `POST /pair/exchange` and `/auth/rotate` control handshakes) requires constant-time verification via `Authorization: Bearer <token>` or `x-bridge-token` over an encrypted HTTPS Cloudflare Quick Tunnel.

---

## Manual & Developer Usage

### NPM Scripts
| Script | Purpose |
| :--- | :--- |
| `Start-Zenith.bat` | 1-click Windows launcher (install, build, SHA256-verified `cloudflared.exe`, start tunnel + QR) |
| `npm run remote` | Start bridge + Cloudflare Tunnel + single-use QR pairing (`r` + Enter to rotate) |
| `npm run bridge` | Start local HTTP bridge only (`BRIDGE_HOST`:`BRIDGE_PORT`) |
| `npm run build` | Compile TypeScript (`src/` -> `dist/`) |
| `npm run checksum:apk` | Print the SHA256 digest of the compiled `Zenith.apk` release build |
| `npm start` | Run the MCP stdio server (`dist/index.js`) |
| `npm run setup` | Interactive `.env` setup helper |
| `npm run configure-ide` | Register `gemini-antigravity-mcp` in your IDE `mcp_config.json` |

### Environment Variables (`.env`)
Copy `.env.example` to `.env` only if you want to override defaults:

| Variable | Default | Description |
| :--- | :--- | :--- |
| `TARGET_WORKSPACE_PATH` | Current working directory | Workspace scanned for `/workspace/tree` and `.zenith-uploads/` |
| `BRIDGE_HOST` | `127.0.0.1` | Bind host (`0.0.0.0` when started via `npm run remote`) |
| `BRIDGE_PORT` | `3847` | HTTP bridge listen port |
| `BRIDGE_TOKEN` / `BRIDGE_AUTH_TOKEN` | Auto-generated in `.zenith-token` | Optional explicit bearer token override |
| `TOKEN_TTL_HOURS` | `24` | Session token validity duration in hours |
| `ALLOW_REMOTE_UNRESTRICTED_MODES` | `false` | Set to `true` only if you explicitly allow switching to `Auto` / `Turbo` remotely |
| `PROJECTS_MAP` | `{}` | Optional JSON map of `projectName` -> workspace path |
| `RELAY_URL`, `RELAY_DEVICE_ID`, `RELAY_SECRET` | *(optional)* | Connect to a self-hosted [`relay-server/`](./relay-server) WebSocket relay instead of Quick Tunnel |

### Building the Android App (`android-remote/`)
See [`android-remote/README.md`](./android-remote/README.md) for full mobile documentation. Open `android-remote/` in **Android Studio** (JDK 17/21), or build a release APK from the command line:

```bash
cd android-remote
./gradlew :app:assembleRelease
```

The output APK is written to `android-remote/app/build/outputs/apk/release/`.

---

## License

MIT
