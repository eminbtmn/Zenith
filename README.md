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
   - Automatically downloads `cloudflared.exe` if it is not already installed.
   - Generates your own unique per-user auth token in `.zenith-token` (first run).
   - Opens an encrypted Cloudflare Tunnel and displays your pairing **QR code** in the terminal.

### 2. Install Zenith on Android

1. Download **`Zenith.apk`** from the latest [GitHub Releases](https://github.com/eminbtmn/Zenith/releases/latest) page (see [`android-remote/README.md`](./android-remote/README.md) for app details and source builds).
2. Open **`Zenith.apk`** on your Android device and allow installation from your browser/file manager if prompted.

### 3. Scan & Connect

1. Open **Zenith** and go to the **Bağlantı** tab.
2. Tap **QR ile Bağlan** and scan the QR code displayed in the `Start-Zenith.bat` terminal.
3. Select your open Antigravity window/conversation and send prompts, approvals, voice notes, or screenshots remotely.

---

## Security Architecture

- **Per-User Random Token**: On first launch (when `BRIDGE_TOKEN` / `BRIDGE_AUTH_TOKEN` is unset), the bridge generates a cryptographically random 32-byte hex token using `crypto.randomBytes(32)` and saves it locally to `.zenith-token` (gitignored, owner-readable). Every installation gets its own private credential—there are **no hardcoded secrets**.
- **Authenticated Requests**: Every HTTP endpoint except `GET /health` requires constant-time verification via `Authorization: Bearer <token>` or `x-bridge-token`.
- **Encrypted Remote Transport**: `Start-Zenith.bat` (`npm run remote`) exposes your local bridge through an ephemeral HTTPS Cloudflare Quick Tunnel (`https://<id>.trycloudflare.com`) paired with your private token inside the QR payload.
- **Upload Sandboxing**: Uploaded mobile attachments are stored strictly inside `<workspace>/.zenith-uploads/` (gitignored), and `POST /windows/dispatch` rejects any attachment path outside that directory.
- **Safe Conversation Dispatching**: Before pasting prompts or images into Antigravity, the Windows bridge verifies the active conversation title to prevent sending instructions into the wrong chat.

---

## Manual & Developer Usage

### NPM Scripts
| Script | Purpose |
| :--- | :--- |
| `Start-Zenith.bat` | 1-click Windows launcher (install, build, download `cloudflared.exe`, start tunnel + QR) |
| `npm run remote` | Start bridge + Cloudflare Tunnel + QR pairing |
| `npm run bridge` | Start local HTTP bridge only (`BRIDGE_HOST`:`BRIDGE_PORT`) |
| `npm run build` | Compile TypeScript (`src/` -> `dist/`) |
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
