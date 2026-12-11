# Zenith Relay Server (Optional)

> [!NOTE]
> **This Relay Server is completely optional.** You do **NOT** need it for standard usage — double-clicking `Start-Zenith.bat` (`npm run remote`) in the [root repository](../README.md) automatically launches a Cloudflare Quick Tunnel (`cloudflared`) with QR pairing out of the box.
>
> Use this package only if you want a self-hosted, static relay URL (e.g., on Render or Fly.io) instead of ephemeral Quick Tunnel URLs.

Lightweight HTTP-over-WebSocket relay so the Zenith Android app can reach your PC bridge (`src/bridge.ts`) over mobile data without port forwarding or VPNs.

## Endpoints

- `GET /health` — Returns relay status and connected `deviceId` list.
- `WS /ws?deviceId=<id>&secret=<relaySecret>` — Outbound WebSocket connection from the PC bridge (`25s` ping/pong heartbeat).
- `ALL /r/:deviceId/*` — Forwards HTTP requests over WebSocket to the connected PC bridge (`30s` timeout) and returns its status, headers, and body.

## Deploy to Render / Fly.io

- **Build command:** `npm install`
- **Start command:** `npm start`
- **Environment variables:**
  - `PORT` (provided automatically by Render / Fly.io; defaults to `4000`)
  - `RELAY_SECRET` (recommended shared secret matching `RELAY_SECRET` in PC `.env`)

### Local Test

```bash
npm install
npm start
```

## Connect Your PC Bridge (`.env`)

```env
RELAY_URL=wss://your-relay.onrender.com
RELAY_DEVICE_ID=zenith-pc
RELAY_SECRET=your-shared-relay-secret
```

Then run `npm run bridge` on your PC.

## Connect Zenith on Android

In Zenith's **Bağlantı** tab:
- Set **Sunucu Adresi (URL)** to `https://your-relay.onrender.com/r/zenith-pc`
- Set **Köprü Tokeni** to your PC's token (from `.zenith-token` or `BRIDGE_TOKEN`) — `Authorization: Bearer` / `x-bridge-token` verification is preserved end-to-end.
