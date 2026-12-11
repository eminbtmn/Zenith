import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { request as httpRequest } from "node:http";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import qrcode from "qrcode-terminal";
import { loadDotEnv } from "./queue.js";
import {
  generatePairCode,
  generateSessionToken,
  resolveOrCreateBridgeToken,
} from "./token.js";

const TUNNEL_URL_REGEX = /https:\/\/[a-zA-Z0-9-]+\.trycloudflare\.com/i;

function resolveCloudflaredBinary(): string {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const localBinary = path.join(
    repoRoot,
    process.platform === "win32" ? "cloudflared.exe" : "cloudflared",
  );
  if (existsSync(localBinary)) {
    return localBinary;
  }

  const probeCmd = process.platform === "win32" ? "where.exe" : "which";
  const probe = spawnSync(probeCmd, ["cloudflared"], {
    encoding: "utf8",
    windowsHide: true,
  });

  if (probe.status === 0 && probe.stdout?.trim()) {
    return "cloudflared";
  }

  const homeFallback = path.join(os.homedir(), "cloudflared.exe");
  if (existsSync(homeFallback)) {
    return homeFallback;
  }

  return "cloudflared";
}

function printPairingQr(tunnelUrl: string, pairCode: string): void {
  const pairingPayload = JSON.stringify({
    url: tunnelUrl,
    pairCode,
  });

  console.log("\n==================================================");
  console.log("  Zenith QR Pairing Ready (Single-Use, 5m TTL)");
  console.log("==================================================\n");
  qrcode.generate(pairingPayload, { small: true });
  console.log(`\nURL: ${tunnelUrl}`);
  console.log("Auth: Single-use pairing code embedded (session token protected)");
  console.log("Commands: press 'r' + Enter to revoke token & issue new QR | Ctrl+C to stop.\n");
}

function requestBridgeRotate(
  port: number,
  controlSecret: string,
): Promise<{ pairCode: string; expiresAt: string; pairExpiresAt: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        hostname: "127.0.0.1",
        port,
        path: "/auth/rotate",
        method: "POST",
        headers: {
          "x-bridge-control-secret": controlSecret,
          "Content-Length": "0",
        },
        timeout: 5_000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk) => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
            reject(new Error(`HTTP ${res.statusCode ?? "unknown"}: ${text}`));
            return;
          }
          try {
            const parsed = JSON.parse(text) as {
              pairCode?: string;
              expiresAt?: string;
              pairExpiresAt?: string;
            };
            if (!parsed.pairCode) {
              reject(new Error("Missing pairCode in rotation response"));
              return;
            }
            resolve({
              pairCode: parsed.pairCode,
              expiresAt: parsed.expiresAt ?? "",
              pairExpiresAt: parsed.pairExpiresAt ?? "",
            });
          } catch (err) {
            reject(err);
          }
        });
      },
    );

    req.on("timeout", () => {
      req.destroy(new Error("Rotation request timed out"));
    });
    req.on("error", reject);
    req.end();
  });
}

function main(): void {
  loadDotEnv();

  const rawPort = process.env.BRIDGE_PORT?.trim() || "3847";
  const bridgePort = Number(rawPort);
  if (!Number.isInteger(bridgePort) || bridgePort < 1 || bridgePort > 65535) {
    console.error(
      `[remote] Invalid BRIDGE_PORT "${rawPort}". Expected an integer between 1 and 65535.`,
    );
    process.exit(1);
  }

  const resolvedToken = resolveOrCreateBridgeToken();
  const bridgeToken = resolvedToken.token;
  if (resolvedToken.source === "generated") {
    console.log("[remote] Token: ******** (generated new 32-byte token in .zenith-token)");
  } else if (resolvedToken.source === "file") {
    console.log("[remote] Token: ******** (loaded from .zenith-token)");
  } else {
    console.log("[remote] Token: ******** (loaded from environment)");
  }

  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const bridgeEntry = path.join(currentDir, "bridge.js");
  if (!existsSync(bridgeEntry)) {
    console.error(
      `[remote] Missing compiled bridge at ${bridgeEntry}. Run "npm run build" first.`,
    );
    process.exit(1);
  }

  const initialPairCode = generatePairCode();
  const controlSecret = generateSessionToken();
  const cloudflaredBin = resolveCloudflaredBinary();

  let shuttingDown = false;
  let qrPrinted = false;
  let currentTunnelUrl: string | null = null;
  let bridgeProc: ChildProcess | null = null;
  let cloudflaredProc: ChildProcess | null = null;
  let rl: readline.Interface | null = null;

  const terminateChild = (child: ChildProcess | null) => {
    if (!child || child.killed || child.exitCode !== null) {
      return;
    }
    try {
      child.kill("SIGTERM");
    } catch {
      try {
        child.kill();
      } catch {
        // Ignore termination errors
      }
    }
  };

  const shutdown = (exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log("\n[remote] Shutting down bridge and cloudflared tunnel...");
    try {
      rl?.close();
    } catch {
      // Ignore readline close error
    }
    terminateChild(cloudflaredProc);
    terminateChild(bridgeProc);
    setTimeout(() => process.exit(exitCode), 250).unref();
  };

  for (const sig of ["SIGINT", "SIGTERM"] as const) {
    process.on(sig, () => shutdown(0));
  }

  const bindHost =
    process.env.BRIDGE_ALLOW_LAN?.trim().toLowerCase() === "true"
      ? process.env.BRIDGE_HOST?.trim() || "0.0.0.0"
      : "127.0.0.1";

  console.log(`[remote] Starting bridge on ${bindHost}:${bridgePort}...`);
  bridgeProc = spawn(process.execPath, [bridgeEntry], {
    stdio: "inherit",
    env: {
      ...process.env,
      BRIDGE_HOST: bindHost,
      BRIDGE_PORT: String(bridgePort),
      BRIDGE_AUTH_TOKEN: bridgeToken,
      BRIDGE_INITIAL_PAIR_CODE: initialPairCode,
      BRIDGE_CONTROL_SECRET: controlSecret,
    },
  });

  bridgeProc.on("error", (err) => {
    console.error("[remote] Failed to start bridge:", err.message);
    shutdown(1);
  });

  bridgeProc.on("exit", (code) => {
    if (!shuttingDown) {
      console.error(`[remote] Bridge exited unexpectedly (code: ${code ?? "null"}).`);
      shutdown(code ?? 1);
    }
  });

  console.log(`[remote] Starting cloudflared tunnel via "${cloudflaredBin}"...`);
  cloudflaredProc = spawn(
    cloudflaredBin,
    ["tunnel", "--url", `http://127.0.0.1:${bridgePort}`],
    {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    },
  );

  const handleTunnelOutput = (chunk: Buffer | string) => {
    const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
    if (qrPrinted) return;

    const match = text.match(TUNNEL_URL_REGEX);
    if (!match?.[0]) return;

    qrPrinted = true;
    currentTunnelUrl = match[0].replace(/\/+$/, "");
    printPairingQr(currentTunnelUrl, initialPairCode);
  };

  cloudflaredProc.stdout?.on("data", handleTunnelOutput);
  cloudflaredProc.stderr?.on("data", handleTunnelOutput);

  cloudflaredProc.on("error", (err) => {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      console.error(
        `[remote] cloudflared not found (checked PATH and ${path.join(os.homedir(), "cloudflared.exe")}). Run Start-Zenith.bat or node scripts/ensure-cloudflared.mjs.`,
      );
    } else {
      console.error("[remote] Failed to start cloudflared:", err.message);
    }
    shutdown(1);
  });

  cloudflaredProc.on("exit", (code) => {
    if (!shuttingDown) {
      console.error(`[remote] cloudflared exited (code: ${code ?? "null"}).`);
      shutdown(code ?? 1);
    }
  });

  if (process.stdin) {
    rl = readline.createInterface({
      input: process.stdin,
      terminal: Boolean(process.stdin.isTTY),
    });
    rl.on("line", async (line) => {
      if (shuttingDown) return;
      const cmd = line.trim().toLowerCase();
      if (cmd !== "r" && cmd !== "rotate") {
        return;
      }
      if (!currentTunnelUrl) {
        console.log("[remote] Tunnel URL not ready yet; please wait before rotating.");
        return;
      }
      try {
        console.log("[remote] Revoking active session token and generating a fresh QR code...");
        const rotated = await requestBridgeRotate(bridgePort, controlSecret);
        printPairingQr(currentTunnelUrl, rotated.pairCode);
      } catch (err) {
        console.error(
          "[remote] Failed to rotate token:",
          err instanceof Error ? err.message : String(err),
        );
      }
    });
  }
}

main();
