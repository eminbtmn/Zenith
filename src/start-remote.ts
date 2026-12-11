import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import qrcode from "qrcode-terminal";
import { loadDotEnv } from "./queue.js";
import { resolveOrCreateBridgeToken } from "./token.js";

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

  const cloudflaredBin = resolveCloudflaredBinary();
  let shuttingDown = false;
  let qrPrinted = false;
  let bridgeProc: ChildProcess | null = null;
  let cloudflaredProc: ChildProcess | null = null;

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
    terminateChild(cloudflaredProc);
    terminateChild(bridgeProc);
    setTimeout(() => process.exit(exitCode), 250).unref();
  };

  for (const sig of ["SIGINT", "SIGTERM"] as const) {
    process.on(sig, () => shutdown(0));
  }

  console.log(`[remote] Starting bridge on 0.0.0.0:${bridgePort}...`);
  bridgeProc = spawn(process.execPath, [bridgeEntry], {
    stdio: "inherit",
    env: {
      ...process.env,
      BRIDGE_HOST: "0.0.0.0",
      BRIDGE_PORT: String(bridgePort),
      ...(bridgeToken ? { BRIDGE_AUTH_TOKEN: bridgeToken } : {}),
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
    const tunnelUrl = match[0].replace(/\/+$/, "");
    const pairingPayload = JSON.stringify({
      url: tunnelUrl,
      token: bridgeToken,
    });

    console.log("\n==================================================");
    console.log("  Zenith QR Pairing Ready — Scan in Zenith App");
    console.log("==================================================\n");
    qrcode.generate(pairingPayload, { small: true });
    console.log(`\nURL: ${tunnelUrl}`);
    console.log("Token: ******** (embedded in QR code)");
    console.log("\nPress Ctrl+C to stop the bridge and tunnel.\n");
  };

  cloudflaredProc.stdout?.on("data", handleTunnelOutput);
  cloudflaredProc.stderr?.on("data", handleTunnelOutput);

  cloudflaredProc.on("error", (err) => {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      console.error(
        `[remote] cloudflared not found (checked PATH and ${path.join(os.homedir(), "cloudflared.exe")}). Install cloudflared and try again.`,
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
}

main();
