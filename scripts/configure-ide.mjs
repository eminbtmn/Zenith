import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

function parseCliConfigArg(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--config" && argv[i + 1]) {
      return argv[i + 1];
    }
    if (arg.startsWith("--config=")) {
      return arg.slice("--config=".length);
    }
  }
  return undefined;
}

function readLocalEnv(envPath) {
  const result = {};
  if (!fs.existsSync(envPath)) {
    return result;
  }

  const raw = fs.readFileSync(envPath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }

    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }

    const key = trimmed.slice(0, eqIndex).trim();
    let value = trimmed.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }

    if (key) {
      result[key] = value;
    }
  }

  return result;
}

function resolveTargetConfigPath(explicitPath) {
  if (explicitPath?.trim()) {
    return path.resolve(explicitPath.trim());
  }

  const envConfigPath = process.env.MCP_CONFIG_PATH?.trim();
  if (envConfigPath) {
    return path.resolve(envConfigPath);
  }

  const home = os.homedir();
  const candidates = [
    path.join(home, ".gemini", "config", "mcp_config.json"),
    path.join(home, ".gemini", "antigravity", "mcp_config.json"),
    path.join(repoRoot, ".gemini", "mcp_config.json"),
    path.join(repoRoot, ".mcp.json"),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  const antigravityDir = path.join(home, ".gemini", "antigravity");
  const configDir = path.join(home, ".gemini", "config");
  if (fs.existsSync(antigravityDir) && !fs.existsSync(configDir)) {
    return path.join(antigravityDir, "mcp_config.json");
  }

  return path.join(configDir, "mcp_config.json");
}

function loadExistingJson(filePath) {
  if (!fs.existsSync(filePath)) {
    return {};
  }

  const raw = fs.readFileSync(filePath, "utf8").trim();
  if (!raw) {
    return {};
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    console.error(
      `[configure-ide] Refusing to overwrite invalid JSON in ${filePath}: ${error.message}`,
    );
    process.exit(1);
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    console.error(
      `[configure-ide] Expected a JSON object in ${filePath}. Refusing to overwrite.`,
    );
    process.exit(1);
  }

  return parsed;
}

const explicitConfig = parseCliConfigArg(process.argv.slice(2));
const targetConfigPath = resolveTargetConfigPath(explicitConfig);
const existingConfig = loadExistingJson(targetConfigPath);
const localEnv = readLocalEnv(path.join(repoRoot, ".env"));

const targetWorkspacePath = path.resolve(
  localEnv.TARGET_WORKSPACE_PATH?.trim() || repoRoot,
);
const queueDir = localEnv.QUEUE_DIR?.trim() || "tasks";

const serverEnv = {
  TARGET_WORKSPACE_PATH: targetWorkspacePath,
  QUEUE_DIR: queueDir,
};

const rawProjectsMap = localEnv.PROJECTS_MAP?.trim();
if (rawProjectsMap && rawProjectsMap !== "{}") {
  serverEnv.PROJECTS_MAP = rawProjectsMap;
}

const existingServers =
  typeof existingConfig.mcpServers === "object" &&
  existingConfig.mcpServers !== null &&
  !Array.isArray(existingConfig.mcpServers)
    ? existingConfig.mcpServers
    : {};

const updatedConfig = {
  ...existingConfig,
  mcpServers: {
    ...existingServers,
    "gemini-antigravity-mcp": {
      command: "node",
      args: [path.join(repoRoot, "dist", "index.js")],
      env: serverEnv,
    },
  },
};

fs.mkdirSync(path.dirname(targetConfigPath), { recursive: true });
fs.writeFileSync(
  targetConfigPath,
  `${JSON.stringify(updatedConfig, null, 2)}\n`,
  "utf8",
);

console.log(
  `[configure-ide] Configured "gemini-antigravity-mcp" in ${targetConfigPath}`,
);
