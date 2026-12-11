# Zenith Relay Server (Optional)

> [!NOTE]
> **This Relay Server is completely optional.** You do **NOT** need it for standard usage — double-clicking `Start-Zenith.bat` (`npm run remote`) in the [root repository](../README.md) automatically launches a Cloudflare Quick Tunnel (`cloudflared`) with QR pairing out of the box.
>
> Use this package only if you want a self-hosted, static `wss://` / `https://` relay endpoint (e.g., on Render or Fly.io) instead of ephemeral Quick Tunnel URLs.

Hardened HTTP-over-WebSocket relay allowing the Zenith Android app to reach your PC bridge (`src/bridge.ts`) over mobile data without port forwarding or VPNs.

## Security Guarantees

- **Fail-Closed Secret Enforcement**: Refuses to start without `RELAY_SECRET` in production (`NODE_ENV=production`) or by default unless `RELAY_ALLOW_UNAUTHENTICATED=true` is explicitly set for local dev.
- **First-Frame Authentication (No URL Secrets)**: Rejects WebSocket upgrades containing `?secret=` (`HTTP 400`). The bridge must authenticate inside the first JSON WebSocket frame (`{ type: "auth", deviceId, instanceId, secret }`) within 5 seconds.
- **Device Hijack Prevention**: Rejects duplicate `deviceId` connections from unauthorized `instanceId` peers (`WS 4009`) and binds every HTTP proxy response strictly to the originating authenticated WebSocket (`pending.ws === ws`).
- **Minimal Health Endpoint**: `GET /health` returns `{ "status": "ok" }` without leaking connected `deviceId` names or internal metadata.

## Endpoints

- `GET /health` — Minimal liveness check (`{ "status": "ok" }`).
- `WS /ws` — Outbound WebSocket connection from the PC bridge authenticated via first JSON frame (`25s` ping/pong heartbeat).
- `ALL /r/:deviceId/*` — Forwards HTTP requests over WebSocket to the connected PC bridge (`30s` timeout, concurrency and payload capped).

## Deploy to Render / Fly.io

- **Build command:** `npm install`
- **Start command:** `npm start`
- **Required Environment Variables:**
  - `NODE_ENV=production`
  - `RELAY_SECRET=<strong-random-secret>` (matching `RELAY_SECRET` in your PC `.env`)
  - `PORT` (automatically provided by Render / Fly.io; defaults to `4000`)

### Local Test

```bash
npm install
RELAY_SECRET=dev-relay-secret npm start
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
- Set **Köprü Tokeni** to a paired session token or `.zenith-token` value — `Authorization: Bearer` / `x-bridge-token` verification stays end-to-end encrypted between Android and your PC bridge.
