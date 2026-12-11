import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

function parseCliEnvArg(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--env" && argv[i + 1]) {
      return path.resolve(argv[i + 1]);
    }
    if (arg.startsWith("--env=")) {
      return path.resolve(arg.slice("--env=".length));
    }
  }
  return path.join(repoRoot, ".env");
}

const envPath = parseCliEnvArg(process.argv.slice(2));
const envExamplePath = path.join(repoRoot, ".env.example");

function stripWrappingQuotes(value) {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function runNpm(args) {
  const npmExecPath = process.env.npm_execpath;
  const result = npmExecPath
    ? spawnSync(process.execPath, [npmExecPath, ...args], {
        cwd: repoRoot,
        stdio: "inherit",
      })
    : spawnSync(process.platform === "win32" ? "npm.cmd" : "npm", args, {
        cwd: repoRoot,
        stdio: "inherit",
        shell: process.platform === "win32",
      });

  if (result.error) {
    console.error(`[setup] Failed to execute npm ${args.join(" ")}:`, result.error);
    process.exit(1);
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

function bootstrapEnv() {
  let created = false;
  if (!fs.existsSync(envPath) && fs.existsSync(envExamplePath)) {
    fs.copyFileSync(envExamplePath, envPath);
    created = true;
    console.log("[setup] Created .env from .env.example.");
  }

  const raw = fs.existsSync(envPath) ? fs.readFileSync(envPath, "utf8") : "";
  const lines = raw ? raw.split(/\r?\n/) : [];
  const defaults = new Map([
    ["TARGET_WORKSPACE_PATH", () => process.cwd()],
    ["QUEUE_DIR", () => "tasks"],
    ["BRIDGE_HOST", () => "127.0.0.1"],
    ["BRIDGE_PORT", () => "3847"],
    ["BRIDGE_AUTH_TOKEN", () => randomBytes(32).toString("hex")],
    ["PROJECTS_MAP", () => "{}"],
  ]);

  const seenKeys = new Set();
  const updatedKeys = [];
  let changed = created;

  const updatedLines = lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      return line;
    }

    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) {
      return line;
    }

    const key = line.slice(0, eqIndex).trim();
    const rawValue = line.slice(eqIndex + 1);
    seenKeys.add(key);

    if (defaults.has(key) && stripWrappingQuotes(rawValue) === "") {
      const value = defaults.get(key)();
      changed = true;
      updatedKeys.push(key);
      return `${key}=${value}`;
    }

    return line;
  });

  for (const [key, getValue] of defaults.entries()) {
    if (!seenKeys.has(key)) {
      updatedLines.push(`${key}=${getValue()}`);
      changed = true;
      updatedKeys.push(key);
    }
  }

  if (changed) {
    const normalized = `${updatedLines.join("\n").replace(/\n+$/, "")}\n`;
    fs.writeFileSync(envPath, normalized, "utf8");
    for (const key of updatedKeys) {
      if (key === "BRIDGE_AUTH_TOKEN") {
        console.log(
          "[setup] Generated a unique random BRIDGE_AUTH_TOKEN (32 random bytes) in local .env (gitignored).",
        );
        console.log(
          "[setup] Reminder: Open your local .env file to view BRIDGE_AUTH_TOKEN for Authorization: Bearer <token> or x-bridge-token requests.",
        );
      } else {
        console.log(`[setup] Populated default ${key} in .env.`);
      }
    }
  } else {
    console.log("[setup] Existing .env is already configured.");
  }
}

bootstrapEnv();

const nodeModulesPath = path.join(repoRoot, "node_modules");
if (!fs.existsSync(nodeModulesPath) || process.argv.includes("--install")) {
  console.log("[setup] Installing dependencies...");
  runNpm(["install"]);
}

console.log("[setup] Building TypeScript project...");
runNpm(["run", "build"]);
console.log("[setup] Complete.");
