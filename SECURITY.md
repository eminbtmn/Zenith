# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in **Zenith**, please **do not** open a public GitHub issue with exploit details.

Instead, report it privately via GitHub Security Advisories (**Security -> Advisories -> Report a vulnerability**) on this repository or contact the maintainers directly with:

- A clear description of the vulnerability and potential impact
- Steps to reproduce or a minimal proof-of-concept
- Any suggested remediation if known

We aim to acknowledge reports within **72 hours** and coordinate a fix before public disclosure.

## Security Model Summary

Zenith executes UI Automation and workspace operations on your local PC. Key safeguards enforced by default:

1. **Loopback-First Binding**: The HTTP bridge binds to `127.0.0.1` by default (`BRIDGE_ALLOW_LAN=false`). Remote mobile traffic enters through an encrypted Cloudflare Quick Tunnel (`trycloudflare.com`) or authenticated `wss://` relay.
2. **Untrusted Proxy Defense**: `CF-Connecting-IP` and `X-Forwarded-For` headers are ignored unless the direct TCP peer belongs to `TRUSTED_PROXIES` (preventing rate-limit IP spoofing).
3. **Single-Use QR Pairing & Expiring Sessions**: QR codes contain only a short-lived single-use `pairCode` (5-minute TTL). Session tokens expire (`TOKEN_TTL_HOURS=24` default), are persisted as SHA-256 hashes in `.zenith-sessions.json` (`0600`), and cannot be resurrected across restarts once expired or revoked.
4. **Hardware-Backed Mobile Storage**: Android stores session tokens using Android Keystore (`AES/GCM/NoPadding`), disables cloud backup (`android:allowBackup="false"`), and requires HTTPS outside explicit local dev hosts.
5. **Restricted Remote Permission Escalation**: Remote switching to `Auto` or `Turbo` permission modes is disabled (`403 Forbidden`) unless `ALLOW_REMOTE_UNRESTRICTED_MODES=true` is explicitly configured on the PC.
6. **Workspace Sandboxing**: Uploads, workspace browsing, and Git inspection enforce MIME/extension allowlists, traversal rejection, symbolic-link/junction chain checks, and canonical `realpath` prefix checks.
7. **Relay Isolation**: Production relays fail closed without `RELAY_SECRET`, reject query-string credentials, authenticate over the first WebSocket JSON frame (`{ type: "auth", ... }`), and block hijacking of active `deviceId` connections.
