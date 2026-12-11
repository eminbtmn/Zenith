# Zenith Relay Server

Lightweight HTTP-over-WebSocket relay so the Zenith Android app can reach your PC `bridge.ts` server from anywhere over mobile data without port forwarding or VPNs.

## Endpoints

- `GET /health` — Returns relay status and connected `deviceId` list.
- `WS /ws?deviceId=<id>&secret=<relaySecret>` — Outbound WebSocket connection from the PC bridge (`25s` ping/pong heartbeat).
- `ALL /r/:deviceId/*` — Forwards HTTP requests over WebSocket to the connected PC bridge (`30s` timeout) and returns its exact status, headers, and body.

## Local Start

```bash
npm install
npm start
```

## Deploy to Render / Fly.io

- **Build command:** `npm install`
- **Start command:** `npm start`
- **Environment variables:**
  - `PORT` (provided automatically by Render / Fly.io, defaults to `4000`)
  - `RELAY_SECRET` (recommended shared secret matching `RELAY_SECRET` in PC `.env`)

## PC Bridge Configuration (`.env`)

```env
RELAY_URL=wss://your-relay.onrender.com
RELAY_DEVICE_ID=zenith-pc
RELAY_SECRET=your-shared-relay-secret
```

## Zenith Android App

Set **Sunucu Adresi (URL)** to:

```
https://your-relay.onrender.com/r/zenith-pc
```

Keep **Köprü Tokeni** set to your PC's `BRIDGE_AUTH_TOKEN` — Bearer / `x-bridge-token` authentication is preserved end-to-end.
