import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface ResolvedBridgeToken {
  token: string;
  source: "env" | "file" | "generated";
  tokenFilePath: string;
}

/**
 * Resolves the bridge authentication token from environment variables (`BRIDGE_TOKEN` /
 * `BRIDGE_AUTH_TOKEN`), or loads/generates a unique per-user 32-byte random hex token
 * stored in `<repoRoot>/.zenith-token` (gitignored).
 */
export function resolveOrCreateBridgeToken(): ResolvedBridgeToken {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const tokenFilePath = path.join(repoRoot, ".zenith-token");

  const envToken =
    process.env.BRIDGE_TOKEN?.trim() ||
    process.env.BRIDGE_AUTH_TOKEN?.trim() ||
    "";
  if (envToken) {
    return { token: envToken, source: "env", tokenFilePath };
  }

  if (existsSync(tokenFilePath)) {
    try {
      const existing = readFileSync(tokenFilePath, "utf8").trim();
      if (existing) {
        return { token: existing, source: "file", tokenFilePath };
      }
    } catch {
      // Fall through to regenerate if unreadable
    }
  }

  const generated = randomBytes(32).toString("hex");
  writeFileSync(tokenFilePath, `${generated}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });

  return { token: generated, source: "generated", tokenFilePath };
}
