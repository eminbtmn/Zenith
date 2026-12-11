import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, stat, writeFile } from "node:fs/promises";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { z } from "zod";
import {
  getRuntimeConfig,
  QueueTaskSchema,
  queueTask,
  type RuntimeConfig,
} from "./queue.js";
import {
  assertCanonicalPathInsideRoot,
  ForbiddenPathError,
} from "./path-safety.js";
import { startRelayClient, type RelayClientHandle } from "./relay.js";
import {
  AuthRateLimiter,
  BridgeAuthManager,
  getClientIp,
  isLoopbackIp,
  resolveOrCreateBridgeToken,
} from "./token.js";
import {
  dispatchToAntigravityWindow,
  extractConversationKeyword,
  isAllowedAntigravityProcess,
  listAntigravityWindows,
  sanitizeWindowTitle,
  switchAntigravityConversation,
  type DispatchAttachment,
} from "./windows.js";
import {
  getConversationMessages,
  isValidConversationId,
  listConversations,
} from "./conversations.js";
import {
  detectPendingApproval,
  getComposerState,
  invokeApprovalAction,
  setComposerModel,
  setPermissionMode,
} from "./uia-controls.js";
import {
  listWorkspaceTree,
  type WorkspaceTreeTypeFilter,
} from "./workspace-tree.js";

const EXCLUDED_PROJECT_DIRS = new Set(["node_modules", ".git", "tasks", "dist"]);

interface DiscoveredProject {
  name: string;
  path: string;
  source: "projects_map" | "workspace" | "discovered";
}

/**
 * Discovers unique local projects from PROJECTS_MAP, the current workspace, and its sibling folders.
 */
async function discoverProjects(
  runtimeConfig: RuntimeConfig,
): Promise<DiscoveredProject[]> {
  const projects: DiscoveredProject[] = [];
  const seenNames = new Set<string>();
  const seenPaths = new Set<string>();

  const normalizePathKey = (targetPath: string) => {
    const resolved = path.resolve(targetPath);
    return process.platform === "win32" ? resolved.toLowerCase() : resolved;
  };

  const addProject = (
    name: string,
    targetPath: string,
    source: DiscoveredProject["source"],
  ) => {
    const cleanName = name.trim();
    const resolvedPath = path.resolve(targetPath);
    if (!cleanName) return;

    const nameKey = cleanName.toLowerCase();
    const pathKey = normalizePathKey(resolvedPath);
    if (seenNames.has(nameKey) || seenPaths.has(pathKey)) {
      return;
    }

    seenNames.add(nameKey);
    seenPaths.add(pathKey);
    projects.push({ name: cleanName, path: resolvedPath, source });
  };

  for (const [name, mappedPath] of Object.entries(runtimeConfig.projectsMap)) {
    addProject(name, mappedPath, "projects_map");
  }

  const workspaceName =
    path.basename(runtimeConfig.defaultWorkspacePath) ||
    runtimeConfig.defaultWorkspacePath;
  addProject(workspaceName, runtimeConfig.defaultWorkspacePath, "workspace");

  const parentDir = path.dirname(runtimeConfig.defaultWorkspacePath);
  if (parentDir && parentDir !== runtimeConfig.defaultWorkspacePath) {
    try {
      const entries = await readdir(parentDir, { withFileTypes: true });
      const siblingDirs = entries
        .filter(
          (entry) =>
            entry.isDirectory() &&
            !entry.name.startsWith(".") &&
            !EXCLUDED_PROJECT_DIRS.has(entry.name),
        )
        .map((entry) => entry.name)
        .sort((a, b) => a.localeCompare(b));

      for (const dirName of siblingDirs) {
        addProject(dirName, path.join(parentDir, dirName), "discovered");
      }
    } catch {
      // Ignore unreadable parent directories so discovery never crashes /projects.
    }
  }

  return projects;
}

const MAX_BODY_BYTES = 1024 * 1024;
const MAX_UPLOAD_BODY_BYTES = 20 * 1024 * 1024;
const MAX_UPLOAD_DECODED_BYTES = 20 * 1024 * 1024;

const config = getRuntimeConfig();

const BRIDGE_HOST = process.env.BRIDGE_HOST?.trim() || "127.0.0.1";
const displayHost = BRIDGE_HOST.includes(":")
  ? `[${BRIDGE_HOST}]`
  : BRIDGE_HOST;

const rawPort = process.env.BRIDGE_PORT?.trim() || "3847";
const BRIDGE_PORT = Number(rawPort);
if (!Number.isInteger(BRIDGE_PORT) || BRIDGE_PORT < 0 || BRIDGE_PORT > 65535) {
  console.error(
    `Invalid BRIDGE_PORT "${rawPort}". Expected an integer between 0 and 65535.`,
  );
  process.exit(1);
}

const resolvedToken = resolveOrCreateBridgeToken();
const authManager = new BridgeAuthManager({
  initialToken: resolvedToken.token,
  initialPairCode: process.env.BRIDGE_INITIAL_PAIR_CODE?.trim() || undefined,
  controlSecret: process.env.BRIDGE_CONTROL_SECRET?.trim() || undefined,
});
const rateLimiter = new AuthRateLimiter();
const RELAY_URL = process.env.RELAY_URL?.trim() || "";
const RELAY_DEVICE_ID =
  process.env.RELAY_DEVICE_ID?.trim() || os.hostname().trim() || "zenith-pc";
const RELAY_SECRET = process.env.RELAY_SECRET?.trim() || "";

let relayClient: RelayClientHandle | null = null;

class PayloadTooLargeError extends Error {
  constructor(limitLabel = "1 MiB") {
    super(`Request body exceeds ${limitLabel} limit`);
  }
}

/**
 * Extracts a bearer token or x-bridge-token header from an incoming HTTP request.
 */
function extractRequestToken(req: IncomingMessage): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === "string") {
    const match = authHeader.match(/^bearer\s+(.+)$/i);
    if (match?.[1]) {
      return match[1].trim();
    }
  }

  const headerToken = req.headers["x-bridge-token"];
  if (typeof headerToken === "string" && headerToken.trim()) {
    return headerToken.trim();
  }
  if (Array.isArray(headerToken) && headerToken[0]?.trim()) {
    return headerToken[0].trim();
  }

  return null;
}

function extractControlSecret(req: IncomingMessage): string | null {
  const header = req.headers["x-bridge-control-secret"];
  if (typeof header === "string" && header.trim()) {
    return header.trim();
  }
  if (Array.isArray(header) && header[0]?.trim()) {
    return header[0].trim();
  }
  return null;
}

function sendRateLimitedResponse(res: ServerResponse, req: IncomingMessage, retryAfterSec: number): void {
  sendJson(
    req,
    res,
    429,
    {
      ok: false,
      code: "RATE_LIMITED",
      error: `Too many failed authentication attempts. Try again in ${retryAfterSec} seconds.`,
      retryAfterSeconds: retryAfterSec,
    },
    { extraHeaders: { "Retry-After": String(retryAfterSec) } },
  );
}

/**
 * Reads a UTF-8 request body up to maxBytes (default MAX_BODY_BYTES).
 */
async function readRequestBody(
  req: IncomingMessage,
  maxBytes: number = MAX_BODY_BYTES,
): Promise<string> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > maxBytes) {
      const limitLabel =
        maxBytes >= 1024 * 1024
          ? `${Math.round(maxBytes / (1024 * 1024))} MiB`
          : `${maxBytes} B`;
      throw new PayloadTooLargeError(limitLabel);
    }
    chunks.push(buf);
  }

  return Buffer.concat(chunks).toString("utf8");
}

const GZIP_MIN_BYTES = 1024;

interface SendJsonOptions {
  extraHeaders?: Record<string, string>;
  enableEtag?: boolean;
}

function acceptsGzip(req: IncomingMessage): boolean {
  const header = req.headers["accept-encoding"];
  const raw = Array.isArray(header) ? header.join(",") : header ?? "";
  return /\bgzip\b/i.test(raw);
}

function computeEtag(bodyBuf: Buffer): string {
  return `"${createHash("sha1").update(bodyBuf).digest("base64url").slice(0, 16)}"`;
}

function matchesIfNoneMatch(
  header: string | string[] | undefined,
  etag: string,
): boolean {
  if (!header) {
    return false;
  }
  const raw = Array.isArray(header) ? header.join(",") : header;
  return raw
    .split(",")
    .map((part) => part.trim().replace(/^W\//i, ""))
    .some((candidate) => candidate === "*" || candidate === etag);
}

/**
 * Sends a JSON HTTP response with optional ETag/304 negotiation and gzip compression.
 */
function sendJson(
  req: IncomingMessage,
  res: ServerResponse,
  statusCode: number,
  payload: unknown,
  options: SendJsonOptions = {},
): void {
  const body = `${JSON.stringify(payload)}\n`;
  const rawBuf = Buffer.from(body, "utf8");
  const extraHeaders = options.extraHeaders ?? {};
  const headers: Record<string, string> = {
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    Vary: "Accept-Encoding",
  };

  if (options.enableEtag) {
    const etag = computeEtag(rawBuf);
    if (matchesIfNoneMatch(req.headers["if-none-match"], etag)) {
      res.writeHead(304, {
        ETag: etag,
        "Cache-Control": "no-cache",
        "X-Content-Type-Options": "nosniff",
        Vary: "Accept-Encoding",
        ...extraHeaders,
      });
      res.end();
      return;
    }
    headers.ETag = etag;
    headers["Cache-Control"] = "no-cache";
  } else {
    headers["Cache-Control"] = "no-store";
  }

  Object.assign(headers, extraHeaders);

  if (rawBuf.byteLength > GZIP_MIN_BYTES && acceptsGzip(req)) {
    const compressed = gzipSync(rawBuf);
    headers["Content-Encoding"] = "gzip";
    headers["Content-Length"] = compressed.byteLength.toString();
    res.writeHead(statusCode, headers);
    res.end(compressed);
    return;
  }

  headers["Content-Length"] = rawBuf.byteLength.toString();
  res.writeHead(statusCode, headers);
  res.end(rawBuf);
}

/**
 * Sends a self-contained HTML response with strict CSP and cache headers.
 */
function sendHtml(res: ServerResponse, statusCode: number, html: string): void {
  res.writeHead(statusCode, {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Length": Buffer.byteLength(html).toString(),
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-store",
    "Content-Security-Policy":
      "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'",
  });
  res.end(html);
}

/**
 * Renders the mobile-friendly single-page task submission form.
 */
function renderMobileUiHtml(): string {
  return `<!DOCTYPE html>
<html lang="tr">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <title>Antigravity Görev Kuyruğu</title>
  <style>
    :root {
      --bg: #f4f6f9;
      --card: #ffffff;
      --text: #111827;
      --muted: #6b7280;
      --border: #d1d5db;
      --accent: #2563eb;
      --accent-hover: #1d4ed8;
      --ok-bg: #ecfdf5;
      --ok-border: #6ee7b7;
      --ok-text: #065f46;
      --err-bg: #fef2f2;
      --err-border: #fca5a5;
      --err-text: #991b1b;
      --chip-bg: #eef2ff;
      --chip-text: #1e40af;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #0b1120;
        --card: #111827;
        --text: #f3f4f6;
        --muted: #9ca3af;
        --border: #374151;
        --accent: #3b82f6;
        --accent-hover: #2563eb;
        --ok-bg: #052e16;
        --ok-border: #166534;
        --ok-text: #86efac;
        --err-bg: #450a0a;
        --err-border: #991b1b;
        --err-text: #fca5a5;
        --chip-bg: #1e293b;
        --chip-text: #93c5fd;
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 16px;
      padding-bottom: max(24px, env(safe-area-inset-bottom));
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.45;
    }
    .container {
      max-width: 560px;
      margin: 0 auto;
    }
    .card {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 18px;
      box-shadow: 0 2px 10px rgba(0, 0, 0, 0.05);
    }
    header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 14px;
    }
    h1 {
      font-size: 1.2rem;
      margin: 0;
    }
    .pill {
      font-size: 0.78rem;
      padding: 4px 10px;
      border-radius: 999px;
      border: 1px solid var(--border);
      color: var(--muted);
      white-space: nowrap;
    }
    .pill.ok {
      background: var(--ok-bg);
      border-color: var(--ok-border);
      color: var(--ok-text);
    }
    .pill.warn {
      background: var(--err-bg);
      border-color: var(--err-border);
      color: var(--err-text);
    }
    .field {
      margin-bottom: 14px;
    }
    label {
      display: block;
      font-size: 0.9rem;
      font-weight: 600;
      margin-bottom: 6px;
    }
    input, textarea, select, button {
      font: inherit;
      font-size: 16px;
    }
    input, textarea, select {
      width: 100%;
      padding: 11px 12px;
      border: 1px solid var(--border);
      border-radius: 10px;
      background: var(--card);
      color: var(--text);
      min-height: 44px;
    }
    textarea {
      resize: vertical;
      min-height: 120px;
    }
    input:focus, textarea:focus, select:focus {
      outline: 2px solid var(--accent);
      outline-offset: 1px;
    }
    .row {
      display: flex;
      gap: 8px;
      align-items: stretch;
    }
    .row input { flex: 1; }
    .btn-secondary {
      min-height: 44px;
      padding: 0 14px;
      border-radius: 10px;
      border: 1px solid var(--border);
      background: transparent;
      color: var(--text);
      cursor: pointer;
    }
    .btn-primary {
      width: 100%;
      min-height: 48px;
      border: none;
      border-radius: 10px;
      background: var(--accent);
      color: #ffffff;
      font-weight: 600;
      cursor: pointer;
    }
    .btn-primary:hover { background: var(--accent-hover); }
    .btn-primary:disabled { opacity: 0.65; cursor: wait; }
    .chips {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-bottom: 8px;
    }
    .chip {
      border: none;
      border-radius: 999px;
      padding: 6px 12px;
      min-height: 34px;
      font-size: 0.85rem;
      background: var(--chip-bg);
      color: var(--chip-text);
      cursor: pointer;
    }
    .chip.active {
      background: var(--accent);
      color: #ffffff;
    }
    .sub-group {
      margin-bottom: 8px;
    }
    .sub-label {
      font-size: 0.78rem;
      font-weight: 600;
      color: var(--muted);
      margin-bottom: 5px;
    }
    .hint {
      font-size: 0.8rem;
      color: var(--muted);
      margin-top: 4px;
    }
    .status-box {
      display: none;
      margin-top: 14px;
      padding: 12px;
      border-radius: 10px;
      border: 1px solid var(--border);
      font-size: 0.92rem;
      word-break: break-word;
      white-space: pre-wrap;
    }
    .status-box.ok {
      display: block;
      background: var(--ok-bg);
      border-color: var(--ok-border);
      color: var(--ok-text);
    }
    .status-box.err {
      display: block;
      background: var(--err-bg);
      border-color: var(--err-border);
      color: var(--err-text);
    }
  </style>
</head>
<body>
  <main class="container">
    <section class="card">
      <header>
        <h1>Antigravity Görev Kuyruğu</h1>
        <span id="healthPill" class="pill">Kontrol ediliyor...</span>
      </header>

      <form id="taskForm">
        <div class="field">
          <label for="projectName">Proje Adı</label>
          <div id="discoveredSection" class="sub-group" hidden>
            <div class="sub-label">Bulunan Projeler</div>
            <div id="discoveredChips" class="chips" aria-label="Bulunan projeler"></div>
          </div>
          <div class="sub-group">
            <div class="sub-label">Hızlı Seçim</div>
            <div id="projectChips" class="chips" aria-label="Hızlı proje önerileri"></div>
          </div>
          <input id="projectName" name="projectName" type="text" list="projectSuggestions" autocomplete="off" required placeholder="örn. gemini-antigravity-mcp" />
          <datalist id="projectSuggestions"></datalist>
        </div>

        <div class="field">
          <label for="title">Başlık</label>
          <input id="title" name="title" type="text" required placeholder="Kısa ve açıklayıcı görev başlığı" />
        </div>

        <div class="field">
          <label for="prompt">Prompt</label>
          <textarea id="prompt" name="prompt" rows="5" required placeholder="Kısa bir not yazın veya Gemini'den aldığınız promptu doğrudan yapıştırın..."></textarea>
          <div class="hint">Uzun açıklama gerekmez; kısa, günlük talimatlar veya Gemini'den kopyaladığınız promptlar doğrudan kabul edilir.</div>
        </div>

        <div class="field">
          <label for="priority">Öncelik</label>
          <select id="priority" name="priority">
            <option value="low">Düşük</option>
            <option value="normal" selected>Normal</option>
            <option value="high">Yüksek</option>
          </select>
        </div>

        <div class="field">
          <label for="bridgeToken">Köprü Tokeni</label>
          <div class="row">
            <input id="bridgeToken" name="bridgeToken" type="password" autocomplete="off" placeholder="Tarayıcıda (localStorage) saklanır" />
            <button id="toggleToken" type="button" class="btn-secondary">Göster</button>
          </div>
          <div class="hint">Yalnızca bu tarayıcıda yerel olarak saklanır; x-bridge-token başlığı ile gönderilir.</div>
        </div>

        <button id="submitBtn" type="submit" class="btn-primary">Gönder</button>
      </form>

      <div id="resultBox" class="status-box" role="status" aria-live="polite"></div>
    </section>
  </main>

  <script>
    (function () {
      const TOKEN_KEY = "ag_bridge_token";
      const LAST_PROJECT_KEY = "ag_last_project";
      const RECENT_PROJECTS_KEY = "ag_recent_projects";

      const form = document.getElementById("taskForm");
      const projectInput = document.getElementById("projectName");
      const projectDatalist = document.getElementById("projectSuggestions");
      const discoveredSection = document.getElementById("discoveredSection");
      const discoveredChips = document.getElementById("discoveredChips");
      const projectChips = document.getElementById("projectChips");
      const titleInput = document.getElementById("title");
      const promptInput = document.getElementById("prompt");
      const prioritySelect = document.getElementById("priority");
      const tokenInput = document.getElementById("bridgeToken");
      const toggleTokenBtn = document.getElementById("toggleToken");
      const submitBtn = document.getElementById("submitBtn");
      const healthPill = document.getElementById("healthPill");
      const resultBox = document.getElementById("resultBox");

      const DEFAULT_PROJECTS = ["gemini-antigravity-mcp", "lust-and-runes", "mt5-bot"];
      let serverProjects = [];
      let discoveredProjects = [];

      function safeStorageGet(key) {
        try {
          return localStorage.getItem(key) || "";
        } catch {
          return "";
        }
      }

      function safeStorageSet(key, value) {
        try {
          localStorage.setItem(key, value);
        } catch {
          // Ignore storage errors in restricted browsers.
        }
      }

      function safeStorageRemove(key) {
        try {
          localStorage.removeItem(key);
        } catch {
          // Ignore storage errors in restricted browsers.
        }
      }

      function getRecentProjects() {
        try {
          const parsed = JSON.parse(safeStorageGet(RECENT_PROJECTS_KEY) || "[]");
          return Array.isArray(parsed) ? parsed.filter((x) => typeof x === "string" && x.trim()) : [];
        } catch {
          return [];
        }
      }

      function saveRecentProject(name) {
        const clean = name.trim();
        if (!clean) return;
        safeStorageSet(LAST_PROJECT_KEY, clean);
        const next = [clean, ...getRecentProjects().filter((p) => p !== clean)].slice(0, 8);
        safeStorageSet(RECENT_PROJECTS_KEY, JSON.stringify(next));
      }

      function updateActiveChips() {
        const current = projectInput.value.trim().toLowerCase();
        for (const chip of form.querySelectorAll(".chips .chip")) {
          const isMatch = current && chip.textContent.trim().toLowerCase() === current;
          chip.classList.toggle("active", Boolean(isMatch));
        }
      }

      function createProjectChip(name, tooltip) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "chip";
        chip.textContent = name;
        if (tooltip) {
          chip.title = tooltip;
        }
        chip.addEventListener("click", () => {
          projectInput.value = name;
          updateActiveChips();
          titleInput.focus();
        });
        return chip;
      }

      function renderProjectSuggestions() {
        const discoveredNames = discoveredProjects.map((p) => p.name);
        const datalistMerged = [];
        const datalistSeen = new Set();
        for (const name of [...discoveredNames, ...serverProjects, ...DEFAULT_PROJECTS, ...getRecentProjects()]) {
          if (!datalistSeen.has(name)) {
            datalistSeen.add(name);
            datalistMerged.push(name);
          }
        }

        projectDatalist.replaceChildren();
        for (const name of datalistMerged) {
          const option = document.createElement("option");
          option.value = name;
          projectDatalist.appendChild(option);
        }

        discoveredChips.replaceChildren();
        for (const item of discoveredProjects) {
          discoveredChips.appendChild(createProjectChip(item.name, item.path));
        }
        discoveredSection.hidden = discoveredProjects.length === 0;

        const quickMerged = [];
        const quickSeen = new Set();
        for (const name of [...serverProjects, ...DEFAULT_PROJECTS, ...getRecentProjects()]) {
          if (!quickSeen.has(name)) {
            quickSeen.add(name);
            quickMerged.push(name);
          }
        }

        projectChips.replaceChildren();
        for (const name of quickMerged) {
          projectChips.appendChild(createProjectChip(name));
        }
        updateActiveChips();
      }

      function showResult(kind, message) {
        resultBox.className = "status-box " + kind;
        resultBox.textContent = message;
      }

      async function fetchWithTimeout(url, options, timeoutMs) {
        const controller = typeof AbortController === "function" ? new AbortController() : null;
        const timer = controller ? setTimeout(() => controller.abort(), timeoutMs || 5000) : null;
        try {
          return await fetch(url, controller ? { ...options, signal: controller.signal } : options);
        } finally {
          if (timer) clearTimeout(timer);
        }
      }

      async function fetchProjects() {
        const token = tokenInput.value.trim();
        const headers = token ? { "x-bridge-token": token } : {};
        try {
          const res = await fetchWithTimeout("/projects", { headers }, 5000);
          if (!res.ok) {
            discoveredProjects = [];
            renderProjectSuggestions();
            return;
          }
          const data = await res.json();
          if (Array.isArray(data.projects)) {
            discoveredProjects = data.projects.filter(
              (item) => item && typeof item.name === "string" && item.name.trim(),
            );
            renderProjectSuggestions();
          }
        } catch {
          discoveredProjects = [];
          renderProjectSuggestions();
        }
      }

      async function checkHealth() {
        const token = tokenInput.value.trim();
        const headers = token ? { "x-bridge-token": token } : {};
        try {
          const res = await fetchWithTimeout("/health", { headers }, 5000);
          if (res.status === 401) {
            healthPill.className = "pill warn";
            healthPill.textContent = "Token gerekli";
            discoveredProjects = [];
            renderProjectSuggestions();
            return;
          }
          if (!res.ok) {
            healthPill.className = "pill warn";
            healthPill.textContent = "Hata " + res.status;
            return;
          }
          const data = await res.json();
          healthPill.className = "pill ok";
          healthPill.textContent = "Bağlandı";
          if (Array.isArray(data.projects)) {
            serverProjects = data.projects.filter((p) => typeof p === "string" && p.trim());
            renderProjectSuggestions();
          }
          fetchProjects();
        } catch {
          healthPill.className = "pill warn";
          healthPill.textContent = "Hata";
        }
      }

      tokenInput.value = safeStorageGet(TOKEN_KEY);
      projectInput.value = safeStorageGet(LAST_PROJECT_KEY);
      renderProjectSuggestions();

      toggleTokenBtn.addEventListener("click", () => {
        const show = tokenInput.type === "password";
        tokenInput.type = show ? "text" : "password";
        toggleTokenBtn.textContent = show ? "Gizle" : "Göster";
      });

      projectInput.addEventListener("input", () => {
        updateActiveChips();
      });

      tokenInput.addEventListener("input", () => {
        const val = tokenInput.value.trim();
        if (val) {
          safeStorageSet(TOKEN_KEY, val);
        } else {
          safeStorageRemove(TOKEN_KEY);
        }
      });

      tokenInput.addEventListener("change", () => {
        checkHealth();
      });

      tokenInput.addEventListener("blur", () => {
        checkHealth();
      });

      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const token = tokenInput.value.trim();
        if (token) {
          safeStorageSet(TOKEN_KEY, token);
        } else {
          safeStorageRemove(TOKEN_KEY);
        }

        const payload = {
          projectName: projectInput.value.trim(),
          title: titleInput.value.trim(),
          prompt: promptInput.value.trim(),
          priority: prioritySelect.value,
        };

        submitBtn.disabled = true;
        submitBtn.textContent = "Gönderiliyor...";
        resultBox.className = "status-box";
        resultBox.textContent = "";

        try {
          const headers = { "Content-Type": "application/json" };
          if (token) {
            headers["x-bridge-token"] = token;
          }

          const res = await fetch("/tasks", {
            method: "POST",
            headers,
            body: JSON.stringify(payload),
          });
          const data = await res.json().catch(() => ({}));

          if (!res.ok) {
            if (res.status === 401) {
              healthPill.className = "pill warn";
              healthPill.textContent = "Token gerekli";
              showResult("err", "Yetkisiz erişim (401): Lütfen Köprü Tokenini kontrol edin.");
            } else {
              showResult("err", "Hata (" + res.status + "): " + (data.error || "Görev kuyruğa eklenemedi."));
            }
            return;
          }

          saveRecentProject(payload.projectName);
          renderProjectSuggestions();
          titleInput.value = "";
          promptInput.value = "";
          healthPill.className = "pill ok";
          healthPill.textContent = "Bağlandı";
          showResult(
            "ok",
            "Görev kuyruğa eklendi!\\nGörev ID: " + data.taskId + (data.workspacePath ? "\\nÇalışma Dizini: " + data.workspacePath : ""),
          );
        } catch (err) {
          showResult("err", "Bağlantı hatası: " + (err && err.message ? err.message : "Köprü sunucusuna ulaşılamadı."));
        } finally {
          submitBtn.disabled = false;
          submitBtn.textContent = "Gönder";
        }
      });

      checkHealth();
    })();
  </script>
</body>
</html>
`;
}

const DispatchAttachmentSchema = z.object({
  path: z.string().trim().min(1, "attachment path is required"),
  mimeType: z.string().trim().min(1, "attachment mimeType is required"),
});

const UploadRequestSchema = z.object({
  filename: z.string().trim().min(1, "filename is required").max(180),
  mimeType: z.string().trim().min(1, "mimeType is required").max(120),
  dataBase64: z.string().trim().min(1, "dataBase64 is required"),
});

const PairExchangeSchema = z.object({
  pairCode: z.string().trim().min(1, "pairCode is required"),
});

const BLOCKED_UPLOAD_EXTENSIONS = new Set([
  ".exe",
  ".bat",
  ".cmd",
  ".ps1",
  ".vbs",
  ".vbe",
  ".js",
  ".jse",
  ".wsf",
  ".wsh",
  ".msi",
  ".msp",
  ".dll",
  ".sys",
  ".scr",
  ".com",
  ".pif",
  ".hta",
  ".jar",
  ".sh",
  ".reg",
  ".lnk",
]);

const ALLOWED_UPLOAD_MIME_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/bmp",
  "image/heic",
  "image/heif",
  "application/pdf",
  "text/plain",
  "text/markdown",
  "text/csv",
  "text/html",
  "text/xml",
  "application/json",
  "application/xml",
  "application/zip",
  "application/x-zip-compressed",
  "application/octet-stream",
]);

function hasPathTraversal(raw: string): boolean {
  if (!raw) return false;
  if (raw.includes("\0")) return true;
  return /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(raw);
}

function isUnsafeRawFilename(rawName: string): boolean {
  if (!rawName) return true;
  if (rawName.includes("\0") || rawName.includes("/") || rawName.includes("\\")) {
    return true;
  }
  return hasPathTraversal(rawName) || rawName === "." || rawName === "..";
}

function validateUploadMimeAndExtension(filename: string, mimeType: string): string | null {
  const normalizedMime = mimeType.split(";")[0]?.trim().toLowerCase() || "";
  if (!ALLOWED_UPLOAD_MIME_TYPES.has(normalizedMime)) {
    return `Unsupported MIME type: ${normalizedMime || "unknown"}`;
  }
  const ext = path.extname(filename).toLowerCase();
  if (ext && BLOCKED_UPLOAD_EXTENSIONS.has(ext)) {
    return `Unsafe file extension rejected: ${ext}`;
  }
  return null;
}

function getZenithUploadsDir(workspacePath: string): string {
  return path.resolve(workspacePath, ".zenith-uploads");
}

function sanitizeUploadFilename(rawName: string): string {
  const base = path.basename(rawName.trim()) || "upload";
  const cleaned = base.replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^_+|_+$/g, "");
  return (cleaned || "upload").slice(0, 120);
}

async function resolveValidatedUploadAttachments(
  workspacePath: string,
  rawAttachments?: DispatchAttachment[],
): Promise<DispatchAttachment[]> {
  if (!rawAttachments || rawAttachments.length === 0) return [];
  const uploadsRoot = getZenithUploadsDir(workspacePath);
  if (!existsSync(uploadsRoot)) {
    throw new ForbiddenPathError("Forbidden attachment: uploads directory does not exist");
  }
  const resolved: DispatchAttachment[] = [];

  for (const item of rawAttachments) {
    if (hasPathTraversal(item.path)) {
      throw new ForbiddenPathError(`Forbidden attachment path traversal: ${item.path}`);
    }
    const candidate = path.isAbsolute(item.path)
      ? path.resolve(item.path)
      : path.resolve(workspacePath, item.path);

    let safePath: string;
    try {
      safePath = assertCanonicalPathInsideRoot(candidate, uploadsRoot, { mustExist: true });
    } catch (error) {
      if (error instanceof ForbiddenPathError) {
        throw error;
      }
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code === "ENOENT") {
        throw new Error(`Attachment file not found: ${item.path}`);
      }
      throw new ForbiddenPathError(`Forbidden attachment path outside .zenith-uploads: ${item.path}`);
    }

    const info = await stat(safePath).catch(() => null);
    if (!info || !info.isFile()) {
      throw new Error(`Attachment file not found: ${item.path}`);
    }
    resolved.push({
      path: safePath,
      mimeType: item.mimeType,
    });
  }

  return resolved;
}

const WindowDispatchSchema = z
  .object({
    instruction: z.string().trim().optional(),
    prompt: z.string().trim().optional(),
    title: z.string().trim().optional(),
    projectName: z.string().trim().optional(),
    priority: z.enum(["low", "normal", "high"]).optional().default("normal"),
    processId: z
      .union([z.number().int().positive(), z.string().trim().regex(/^\d+$/)])
      .optional(),
    pid: z
      .union([z.number().int().positive(), z.string().trim().regex(/^\d+$/)])
      .optional(),
    windowId: z.union([z.string().trim(), z.number().int()]).optional(),
    hwnd: z.union([z.string().trim(), z.number().int()]).optional(),
    windowTitle: z.string().trim().optional(),
    conversationId: z.string().trim().optional(),
    conversationTitle: z.string().trim().optional(),
    contextItems: z.array(z.string().trim().min(1)).max(20).optional(),
    attachments: z.array(DispatchAttachmentSchema).max(10).optional(),
  })
  .refine(
    (data) =>
      Boolean(
        (data.instruction && data.instruction.trim()) ||
          (data.prompt && data.prompt.trim()) ||
          (data.attachments && data.attachments.length > 0),
      ),
    { message: "instruction, prompt, or attachments is required", path: ["instruction"] },
  );

const ApprovalActionSchema = z
  .object({
    actionLabel: z.string().trim().optional(),
    actionId: z.string().trim().optional(),
    processId: z
      .union([z.number().int().positive(), z.string().trim().regex(/^\d+$/)])
      .optional(),
  })
  .refine(
    (data) => Boolean(data.actionLabel?.trim() || data.actionId?.trim()),
    { message: "actionLabel or actionId is required", path: ["actionLabel"] },
  );

const SetModelSchema = z.object({
  model: z.string().trim().min(1, "model is required"),
  processId: z
    .union([z.number().int().positive(), z.string().trim().regex(/^\d+$/)])
    .optional(),
});

const SetPermissionModeSchema = z.object({
  mode: z.enum(["Request Review", "Default", "Auto", "Turbo"]),
  processId: z
    .union([z.number().int().positive(), z.string().trim().regex(/^\d+$/)])
    .optional(),
});

const WindowSwitchConversationSchema = z.object({
  processId: z
    .union([z.number().int().positive(), z.string().trim().regex(/^\d+$/)])
    .optional(),
  pid: z
    .union([z.number().int().positive(), z.string().trim().regex(/^\d+$/)])
    .optional(),
  windowId: z.union([z.string().trim(), z.number().int()]).optional(),
  hwnd: z.union([z.string().trim(), z.number().int()]).optional(),
  windowTitle: z.string().trim().optional(),
  conversationTitle: z.string().trim().min(1, "conversationTitle is required"),
});

function deriveTaskTitle(instruction: string): string {
  const firstLine =
    instruction
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? instruction.trim();

  if (firstLine.length <= 72) {
    return firstLine;
  }
  return `${firstLine.slice(0, 69).trimEnd()}...`;
}

function parsePositiveInt(value?: number | string): number | undefined {
  if (typeof value === "number") {
    return Number.isInteger(value) && value > 0 ? value : undefined;
  }
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const parsed = Number.parseInt(value.trim(), 10);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
  }
  return undefined;
}

const server = createServer(async (req, res) => {
  try {
    const method = req.method?.toUpperCase() ?? "GET";
    const parsedUrl = new URL(req.url ?? "/", "http://localhost");
    const pathname = parsedUrl.pathname;

    const clientIp = getClientIp(req);

    if (pathname === "/pair/exchange") {
      if (method !== "POST") {
        sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "POST" } });
        return;
      }

      const preCheck = rateLimiter.checkBlocked(clientIp);
      if (preCheck.blocked) {
        sendRateLimitedResponse(res, req, preCheck.retryAfterSec);
        return;
      }

      let rawBody: string;
      try {
        rawBody = await readRequestBody(req);
      } catch (error) {
        if (error instanceof PayloadTooLargeError) {
          sendJson(req, res, 413, { ok: false, error: error.message });
          return;
        }
        throw error;
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawBody);
      } catch {
        const failState = rateLimiter.recordFailure(clientIp);
        if (failState.blocked) {
          sendRateLimitedResponse(res, req, failState.retryAfterSec);
          return;
        }
        sendJson(req, res, 400, { ok: false, error: "Invalid JSON request body" });
        return;
      }

      const validation = PairExchangeSchema.safeParse(parsedJson);
      if (!validation.success) {
        const failState = rateLimiter.recordFailure(clientIp);
        if (failState.blocked) {
          sendRateLimitedResponse(res, req, failState.retryAfterSec);
          return;
        }
        sendJson(req, res, 400, {
          ok: false,
          error: validation.error.issues.map((i) => i.message).join("; "),
        });
        return;
      }

      const outcome = authManager.exchangePairCode(validation.data.pairCode);
      if (!outcome.ok) {
        const failState = rateLimiter.recordFailure(clientIp);
        if (failState.blocked) {
          sendRateLimitedResponse(res, req, failState.retryAfterSec);
          return;
        }
        const errorMsg =
          outcome.reason === "expired"
            ? "Eşleştirme kodu süresi doldu (5 dk). PC'den yeni QR kod üretin ('r' + Enter)."
            : outcome.reason === "missing"
              ? "Aktif eşleştirme kodu yok veya daha önce kullanıldı. PC'den yeni QR kod üretin."
              : "Geçersiz eşleştirme kodu.";
        sendJson(req, res, 401, {
          ok: false,
          code: outcome.reason === "expired" ? "PAIR_EXPIRED" : "PAIR_INVALID",
          error: errorMsg,
        });
        return;
      }

      rateLimiter.recordSuccess(clientIp);
      console.log("[bridge] Pairing code exchanged for session token (code burned).");
      sendJson(req, res, 200, {
        ok: true,
        token: outcome.token,
        expiresAt: outcome.expiresAt,
      });
      return;
    }

    if (pathname === "/auth/rotate") {
      if (method !== "POST") {
        sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "POST" } });
        return;
      }

      const preCheck = rateLimiter.checkBlocked(clientIp);
      if (preCheck.blocked) {
        sendRateLimitedResponse(res, req, preCheck.retryAfterSec);
        return;
      }

      const socketIp = (req.socket?.remoteAddress || "").replace(/^::ffff:/, "");
      const hasValidSessionToken = authManager.verifyToken(extractRequestToken(req)).ok;
      const hasValidLocalControl =
        isLoopbackIp(socketIp) && authManager.verifyControlSecret(extractControlSecret(req));

      if (!hasValidSessionToken && !hasValidLocalControl) {
        const failState = rateLimiter.recordFailure(clientIp);
        if (failState.blocked) {
          sendRateLimitedResponse(res, req, failState.retryAfterSec);
          return;
        }
        sendJson(
          req,
          res,
          401,
          { error: "Unauthorized" },
          { extraHeaders: { "WWW-Authenticate": 'Bearer realm="gemini-antigravity-mcp"' } },
        );
        return;
      }

      rateLimiter.recordSuccess(clientIp);
      const rotated = authManager.rotate();
      console.log("[bridge] Token rotated; old token revoked and new single-use pair code issued (TTL: 5m).");
      sendJson(req, res, 200, {
        ok: true,
        token: rotated.token,
        expiresAt: rotated.expiresAt,
        pairCode: rotated.pairCode,
        pairExpiresAt: rotated.pairExpiresAt,
      });
      return;
    }

    if (pathname === "/") {
      if (method !== "GET") {
        sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "GET" } });
        return;
      }

      sendHtml(res, 200, renderMobileUiHtml());
      return;
    }

    const preCheck = rateLimiter.checkBlocked(clientIp);
    if (preCheck.blocked) {
      sendRateLimitedResponse(res, req, preCheck.retryAfterSec);
      return;
    }

    const authCheck = authManager.verifyToken(extractRequestToken(req));
    if (!authCheck.ok) {
      const failState = rateLimiter.recordFailure(clientIp);
      if (failState.blocked) {
        sendRateLimitedResponse(res, req, failState.retryAfterSec);
        return;
      }
      sendJson(
        req,
        res,
        401,
        {
          error: authCheck.expired
            ? "Token expired. Pair again or rotate token."
            : "Unauthorized",
          code: authCheck.expired ? "TOKEN_EXPIRED" : "UNAUTHORIZED",
        },
        { extraHeaders: { "WWW-Authenticate": 'Bearer realm="gemini-antigravity-mcp"' } },
      );
      return;
    }

    rateLimiter.recordSuccess(clientIp);

    if (pathname === "/health") {
      if (method !== "GET") {
        sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "GET" } });
        return;
      }

      sendJson(req, res, 200, {
        status: "ok",
        ok: true,
      });
      return;
    }

    if (pathname === "/projects") {
      if (method !== "GET") {
        sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "GET" } });
        return;
      }

      const projects = await discoverProjects(config);
      sendJson(req, res, 200, { projects });
      return;
    }

    if (pathname === "/windows") {
      if (method !== "GET") {
        sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "GET" } });
        return;
      }

      const windows = (await listAntigravityWindows()).filter((w) =>
        isAllowedAntigravityProcess(w.processName),
      );
      sendJson(req, res, 200, { windows });
      return;
    }

    if (pathname === "/windows/dispatch") {
      if (method !== "POST") {
        sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "POST" } });
        return;
      }

      let rawBody: string;
      try {
        rawBody = await readRequestBody(req);
      } catch (error) {
        if (error instanceof PayloadTooLargeError) {
          sendJson(req, res, 413, { error: error.message });
          return;
        }
        throw error;
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawBody);
      } catch {
        sendJson(req, res, 400, { error: "Invalid JSON request body" });
        return;
      }

      const validation = WindowDispatchSchema.safeParse(parsedJson);
      if (!validation.success) {
        const details = validation.error.issues
          .map((issue) => {
            const field =
              issue.path.length > 0 ? issue.path.join(".") : "input";
            return `${field}: ${issue.message}`;
          })
          .join("; ");
        sendJson(req, res, 400, { error: `Invalid parameters: ${details}` });
        return;
      }

      const data = validation.data;
      let validatedAttachments: DispatchAttachment[] = [];
      try {
        validatedAttachments = await resolveValidatedUploadAttachments(
          config.defaultWorkspacePath,
          data.attachments,
        );
      } catch (err) {
        const statusCode = err instanceof ForbiddenPathError ? 403 : 400;
        sendJson(req, res, statusCode, {
          ok: false,
          error: err instanceof Error ? err.message : "Invalid attachment",
        });
        return;
      }

      const rawInstructionText = (data.instruction || data.prompt || "").trim();
      const formattedContext = (data.contextItems ?? [])
        .map((item) => item.trim())
        .filter((item) => item.length > 0)
        .map((item) => (item.startsWith("@") || item.startsWith("/") ? item : `@${item}`));
      const instructionText =
        formattedContext.length > 0
          ? rawInstructionText
            ? `${formattedContext.join(" ")}\n\n${rawInstructionText}`
            : formattedContext.join(" ")
          : rawInstructionText;
      const queuedPromptText =
        instructionText ||
        (validatedAttachments.length > 0
          ? `(Ek dosya: ${validatedAttachments.map((a) => path.basename(a.path)).join(", ")})`
          : "");
      const resolvedProjectName =
        data.projectName ||
        path.basename(config.defaultWorkspacePath) ||
        "gemini-antigravity-mcp";
      const resolvedTitle = data.title || deriveTaskTitle(queuedPromptText);
      const targetPid = parsePositiveInt(data.processId ?? data.pid);
      const rawHwnd = data.hwnd?.toString().trim() || undefined;
      const rawWindowId = data.windowId?.toString().trim() || undefined;
      const targetHwnd =
        rawHwnd ??
        (rawWindowId && (targetPid === undefined || rawWindowId !== String(targetPid))
          ? rawWindowId
          : undefined);
      const targetWindowTitle = data.windowTitle?.trim() || undefined;
      const conversationId = data.conversationId?.trim() || undefined;
      const conversationTitle = data.conversationTitle?.trim() || undefined;
      const extractedKeyword = extractConversationKeyword(conversationTitle);

      console.log("[bridge] POST /windows/dispatch:", {
        processId: targetPid ?? null,
        windowTitle: targetWindowTitle ?? null,
        conversationId: conversationId ?? null,
        conversationTitle: conversationTitle ?? null,
        extractedKeyword: extractedKeyword || null,
        attachmentCount: validatedAttachments.length,
      });

      if (
        process.platform === "win32" &&
        (targetPid !== undefined || Boolean(targetWindowTitle) || Boolean(targetHwnd))
      ) {
        const outcome = await dispatchToAntigravityWindow(
          {
            hwnd: targetHwnd,
            processId: targetPid,
            windowTitle: targetWindowTitle,
            conversationId,
            conversationTitle,
            attachments: validatedAttachments,
          },
          instructionText,
        );

        if (outcome.code === "CONVERSATION_MISMATCH") {
          const activeTitle = sanitizeWindowTitle(
            outcome.activeWindowTitle,
            targetWindowTitle,
          );
          console.error("[bridge] Conversation mismatch:", {
            conversationTitle: conversationTitle ?? null,
            extractedKeyword: outcome.keyword ?? (extractedKeyword || null),
            activeWindowTitle: activeTitle,
          });
          sendJson(req, res, 409, {
            ok: false,
            code: "CONVERSATION_MISMATCH",
            activeWindowTitle: activeTitle,
            keyword: outcome.keyword ?? (extractedKeyword || null),
            error: `PC'de farklı sohbet açık (${activeTitle}). Yanlış sohbete yazılmaması için gönderim iptal edildi.`,
          });
          return;
        }

        if (outcome.executionFailed || !outcome.dispatchedToWindow) {
          const errMessage = outcome.error || "PowerShell dispatch failed";
          console.error("[bridge] Dispatch failed:", {
            processId: targetPid ?? null,
            windowTitle: targetWindowTitle ?? null,
            error: errMessage,
          });
          sendJson(req, res, 500, {
            ok: false,
            error: errMessage,
          });
          return;
        }

        const created = await queueTask(config, {
          projectName: resolvedProjectName,
          title: resolvedTitle,
          prompt: queuedPromptText,
          priority: data.priority,
        });

        console.log("[bridge] Dispatch succeeded:", {
          taskId: created.taskId,
          focusedWindow: outcome.focusedWindow,
          processId: outcome.processId ?? targetPid ?? null,
        });

        sendJson(req, res, 200, {
          ok: true,
          dispatchedToWindow: outcome.dispatchedToWindow,
          focusedWindow: outcome.focusedWindow,
          windowTitle: sanitizeWindowTitle(outcome.focusedWindow, targetWindowTitle),
          processId: outcome.processId ?? targetPid ?? null,
          taskId: created.taskId,
          workspacePath: created.workspacePath,
          jsonPath: created.jsonPath,
          mdPath: created.mdPath,
        });
        return;
      }

      const created = await queueTask(config, {
        projectName: resolvedProjectName,
        title: resolvedTitle,
        prompt: queuedPromptText,
        priority: data.priority,
      });

      sendJson(req, res, 201, {
        ok: true,
        dispatchedToWindow: false,
        focusedWindow: null,
        windowTitle: sanitizeWindowTitle(targetWindowTitle),
        taskId: created.taskId,
        workspacePath: created.workspacePath,
        jsonPath: created.jsonPath,
        mdPath: created.mdPath,
      });
      return;
    }

    if (pathname === "/windows/switch-conversation") {
      if (method !== "POST") {
        sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "POST" } });
        return;
      }

      let rawBody: string;
      try {
        rawBody = await readRequestBody(req);
      } catch (error) {
        if (error instanceof PayloadTooLargeError) {
          sendJson(req, res, 413, { error: error.message });
          return;
        }
        throw error;
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawBody);
      } catch {
        sendJson(req, res, 400, { error: "Invalid JSON request body" });
        return;
      }

      const validation = WindowSwitchConversationSchema.safeParse(parsedJson);
      if (!validation.success) {
        const details = validation.error.issues
          .map((issue) => {
            const field =
              issue.path.length > 0 ? issue.path.join(".") : "input";
            return `${field}: ${issue.message}`;
          })
          .join("; ");
        sendJson(req, res, 400, { error: `Invalid parameters: ${details}` });
        return;
      }

      const data = validation.data;
      const targetPid = parsePositiveInt(data.processId ?? data.pid);
      const rawHwnd = data.hwnd?.toString().trim() || undefined;
      const rawWindowId = data.windowId?.toString().trim() || undefined;
      const targetHwnd =
        rawHwnd ??
        (rawWindowId && (targetPid === undefined || rawWindowId !== String(targetPid))
          ? rawWindowId
          : undefined);
      const targetWindowTitle = data.windowTitle?.trim() || undefined;
      const conversationTitle = data.conversationTitle.trim();

      if (process.platform !== "win32") {
        sendJson(req, res, 501, {
          ok: false,
          activeWindowTitle: sanitizeWindowTitle(targetWindowTitle),
          error: "Window automation is only supported on Windows.",
        });
        return;
      }

      console.log("[bridge] POST /windows/switch-conversation:", {
        processId: targetPid ?? null,
        conversationTitle,
      });

      const outcome = await switchAntigravityConversation({
        processId: targetPid,
        hwnd: targetHwnd,
        windowTitle: targetWindowTitle,
        conversationTitle,
      });

      const safeTitle = sanitizeWindowTitle(
        outcome.activeWindowTitle,
        targetWindowTitle,
      );

      if (outcome.windowNotFound) {
        sendJson(req, res, 404, {
          ok: false,
          activeWindowTitle: safeTitle,
          error: outcome.error ?? "Target Antigravity window not found",
        });
        return;
      }

      if (outcome.executionFailed) {
        sendJson(req, res, 500, {
          ok: false,
          activeWindowTitle: safeTitle,
          error: outcome.error || "PowerShell conversation switch failed",
        });
        return;
      }

      sendJson(req, res, 200, {
        ok: outcome.ok,
        activeWindowTitle: safeTitle,
        processId: outcome.processId ?? targetPid ?? null,
        switched: outcome.switched,
        ...(outcome.alreadyActive ? { alreadyActive: true } : {}),
        ...(outcome.matchedElement ? { matchedElement: outcome.matchedElement } : {}),
        ...(typeof outcome.score === "number" ? { score: outcome.score } : {}),
        ...(outcome.keyword ? { keyword: outcome.keyword } : {}),
        ...(outcome.error ? { error: outcome.error } : {}),
      });
      return;
    }

    if (pathname === "/tasks") {
      if (method !== "POST") {
        sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "POST" } });
        return;
      }

      let rawBody: string;
      try {
        rawBody = await readRequestBody(req);
      } catch (error) {
        if (error instanceof PayloadTooLargeError) {
          sendJson(req, res, 413, { error: error.message });
          return;
        }
        throw error;
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawBody);
      } catch {
        sendJson(req, res, 400, { error: "Invalid JSON request body" });
        return;
      }

      const validation = QueueTaskSchema.safeParse(parsedJson);
      if (!validation.success) {
        const details = validation.error.issues
          .map((issue) => {
            const field =
              issue.path.length > 0 ? issue.path.join(".") : "input";
            return `${field}: ${issue.message}`;
          })
          .join("; ");
        sendJson(req, res, 400, { error: `Invalid parameters: ${details}` });
        return;
      }

      const created = await queueTask(config, validation.data);
      sendJson(req, res, 201, created);
      return;
    }

    if (pathname === "/conversations") {
      if (method !== "GET") {
        sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "GET" } });
        return;
      }

      const conversations = await listConversations(20);
      sendJson(req, res, 200, { conversations }, { enableEtag: true });
      return;
    }

    if (pathname.startsWith("/conversations/")) {
      if (method !== "GET") {
        sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "GET" } });
        return;
      }

      const rawId = pathname.slice("/conversations/".length);
      let id: string;
      try {
        id = decodeURIComponent(rawId);
      } catch {
        sendJson(req, res, 400, { error: "Invalid conversation ID" });
        return;
      }

      if (!id || id.includes("/") || !isValidConversationId(id)) {
        sendJson(req, res, 400, { error: "Invalid conversation ID" });
        return;
      }

      const rawLimit = parsedUrl.searchParams.get("limit");
      const rawOffset = parsedUrl.searchParams.get("offset");
      const parsedLimit = rawLimit ? Number.parseInt(rawLimit, 10) : 50;
      const parsedOffset = rawOffset ? Number.parseInt(rawOffset, 10) : 0;
      const limit = Number.isFinite(parsedLimit) && parsedLimit > 0
        ? Math.min(200, parsedLimit)
        : 50;
      const offset = Number.isFinite(parsedOffset) && parsedOffset >= 0
        ? parsedOffset
        : 0;

      const detail = await getConversationMessages(id, limit, offset);
      if (!detail) {
        sendJson(req, res, 404, { error: "Conversation not found" });
        return;
      }

      const payload =
        offset === 0
          ? { ...detail, pendingApproval: await detectPendingApproval() }
          : detail;
      sendJson(req, res, 200, payload, { enableEtag: true });
      return;
    }

    if (pathname === "/windows/pending-approvals") {
      if (method !== "GET") {
        sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "GET" } });
        return;
      }

      const rawPid = parsedUrl.searchParams.get("processId") ?? undefined;
      const targetPid = parsePositiveInt(rawPid);
      const force = parsedUrl.searchParams.get("force") === "1";
      const pending = await detectPendingApproval(targetPid, { force });
      sendJson(req, res, 200, pending);
      return;
    }

    if (pathname === "/windows/approval-action") {
      if (method !== "POST") {
        sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "POST" } });
        return;
      }

      let rawBody: string;
      try {
        rawBody = await readRequestBody(req);
      } catch (error) {
        if (error instanceof PayloadTooLargeError) {
          sendJson(req, res, 413, { error: error.message });
          return;
        }
        throw error;
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawBody);
      } catch {
        sendJson(req, res, 400, { error: "Invalid JSON request body" });
        return;
      }

      const validation = ApprovalActionSchema.safeParse(parsedJson);
      if (!validation.success) {
        sendJson(req, res, 400, {
          error: validation.error.issues.map((i) => i.message).join("; "),
        });
        return;
      }

      const data = validation.data;
      const targetPid = parsePositiveInt(data.processId);
      const outcome = await invokeApprovalAction({
        actionLabel: data.actionLabel,
        actionId: data.actionId,
        processId: targetPid,
      });
      sendJson(req, res, outcome.ok ? 200 : 409, outcome);
      return;
    }

    if (pathname === "/windows/composer-state") {
      if (method !== "GET") {
        sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "GET" } });
        return;
      }

      const rawPid = parsedUrl.searchParams.get("processId") ?? undefined;
      const targetPid = parsePositiveInt(rawPid);
      const force = parsedUrl.searchParams.get("force") === "1";
      const composerState = await getComposerState(targetPid, { force });
      sendJson(req, res, 200, composerState);
      return;
    }

    if (pathname === "/windows/set-model") {
      if (method !== "POST") {
        sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "POST" } });
        return;
      }

      let rawBody: string;
      try {
        rawBody = await readRequestBody(req);
      } catch (error) {
        if (error instanceof PayloadTooLargeError) {
          sendJson(req, res, 413, { error: error.message });
          return;
        }
        throw error;
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawBody);
      } catch {
        sendJson(req, res, 400, { error: "Invalid JSON request body" });
        return;
      }

      const validation = SetModelSchema.safeParse(parsedJson);
      if (!validation.success) {
        sendJson(req, res, 400, {
          error: validation.error.issues.map((i) => i.message).join("; "),
        });
        return;
      }

      const outcome = await setComposerModel(
        validation.data.model,
        parsePositiveInt(validation.data.processId),
      );
      sendJson(req, res, outcome.ok ? 200 : 409, outcome);
      return;
    }

    if (pathname === "/windows/set-permission-mode") {
      if (method !== "POST") {
        sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "POST" } });
        return;
      }

      let rawBody: string;
      try {
        rawBody = await readRequestBody(req);
      } catch (error) {
        if (error instanceof PayloadTooLargeError) {
          sendJson(req, res, 413, { error: error.message });
          return;
        }
        throw error;
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawBody);
      } catch {
        sendJson(req, res, 400, { error: "Invalid JSON request body" });
        return;
      }

      const validation = SetPermissionModeSchema.safeParse(parsedJson);
      if (!validation.success) {
        sendJson(req, res, 400, {
          error: validation.error.issues.map((i) => i.message).join("; "),
        });
        return;
      }

      const allowUnrestricted =
        process.env.ALLOW_REMOTE_UNRESTRICTED_MODES?.trim().toLowerCase() === "true";
      if (
        (validation.data.mode === "Auto" || validation.data.mode === "Turbo") &&
        !allowUnrestricted
      ) {
        sendJson(req, res, 403, {
          ok: false,
          code: "REMOTE_MODE_DISABLED",
          error:
            "Auto and Turbo modes are disabled remotely by default. Set ALLOW_REMOTE_UNRESTRICTED_MODES=true in .env to allow.",
        });
        return;
      }

      const outcome = await setPermissionMode(
        validation.data.mode,
        parsePositiveInt(validation.data.processId),
      );
      sendJson(req, res, outcome.ok ? 200 : 409, outcome);
      return;
    }

    if (pathname === "/workspace/tree") {
      if (method !== "GET") {
        sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "GET" } });
        return;
      }

      const query = parsedUrl.searchParams.get("query") ?? "";
      const pathParam = parsedUrl.searchParams.get("path") ?? parsedUrl.searchParams.get("dir") ?? "";
      if (hasPathTraversal(query) || hasPathTraversal(pathParam)) {
        sendJson(req, res, 403, { error: "Forbidden: path traversal detected" });
        return;
      }
      const rawType = parsedUrl.searchParams.get("type")?.trim().toLowerCase();
      const typeFilter: WorkspaceTreeTypeFilter =
        rawType === "files" || rawType === "folders" ? rawType : "all";
      const rawLimit = parsedUrl.searchParams.get("limit");
      const parsedLimit = rawLimit ? Number.parseInt(rawLimit, 10) : 50;
      const limit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? parsedLimit : 50;

      const tree = await listWorkspaceTree(config.defaultWorkspacePath, {
        query,
        type: typeFilter,
        limit,
      });
      sendJson(req, res, 200, tree);
      return;
    }

    if (pathname === "/uploads") {
      if (method !== "POST") {
        sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "POST" } });
        return;
      }

      let rawBody: string;
      try {
        rawBody = await readRequestBody(req, MAX_UPLOAD_BODY_BYTES);
      } catch (error) {
        if (error instanceof PayloadTooLargeError) {
          sendJson(req, res, 413, { ok: false, error: error.message });
          return;
        }
        throw error;
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawBody);
      } catch {
        sendJson(req, res, 400, { ok: false, error: "Invalid JSON request body" });
        return;
      }

      const validation = UploadRequestSchema.safeParse(parsedJson);
      if (!validation.success) {
        sendJson(req, res, 400, {
          ok: false,
          error: validation.error.issues.map((i) => i.message).join("; "),
        });
        return;
      }

      const { filename, mimeType, dataBase64 } = validation.data;
      if (isUnsafeRawFilename(filename)) {
        sendJson(req, res, 403, { ok: false, error: "Forbidden: invalid filename" });
        return;
      }

      const mimeValidationError = validateUploadMimeAndExtension(filename, mimeType);
      if (mimeValidationError) {
        sendJson(req, res, 415, { ok: false, error: mimeValidationError });
        return;
      }

      const base64Body = dataBase64.replace(/^data:[^;]+;base64,/i, "").trim();
      const buffer = Buffer.from(base64Body, "base64");
      if (buffer.length === 0) {
        sendJson(req, res, 400, { ok: false, error: "Decoded upload payload is empty" });
        return;
      }
      if (buffer.length > MAX_UPLOAD_DECODED_BYTES) {
        sendJson(req, res, 413, { ok: false, error: "Decoded upload exceeds 20 MiB limit" });
        return;
      }

      const uploadsDir = getZenithUploadsDir(config.defaultWorkspacePath);
      await mkdir(uploadsDir, { recursive: true });
      const sanitized = sanitizeUploadFilename(filename);
      const id = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const savedName = `${id}_${sanitized}`;
      let targetPath: string;
      try {
        targetPath = assertCanonicalPathInsideRoot(
          path.join(uploadsDir, savedName),
          uploadsDir,
          { mustExist: false },
        );
      } catch (err) {
        sendJson(req, res, 403, {
          ok: false,
          error: err instanceof Error ? err.message : "Forbidden: path outside uploads directory",
        });
        return;
      }
      await writeFile(targetPath, buffer);

      const relativePath = `.zenith-uploads/${savedName}`;
      console.log("[bridge] POST /uploads saved:", {
        id,
        relativePath,
        mimeType,
        bytes: buffer.length,
      });

      sendJson(req, res, 201, {
        ok: true,
        id,
        path: relativePath,
        relativePath,
        filename: savedName,
        mimeType,
      });
      return;
    }

    sendJson(req, res, 404, { error: "Not found" });
  } catch (error) {
    console.error("Unhandled bridge request error:", error);
    if (!res.headersSent) {
      sendJson(req, res, 500, { error: "Internal server error" });
    } else if (!res.writableEnded) {
      res.end();
    }
  }
});

server.headersTimeout = 10_000;
server.requestTimeout = 45_000;

if (resolvedToken.source === "generated") {
  console.log(
    "[bridge] Token: ******** (generated new 32-byte token in .zenith-token)",
  );
} else if (resolvedToken.source === "file") {
  console.log(
    "[bridge] Token: ******** (loaded from .zenith-token)",
  );
} else {
  console.log(
    "[bridge] Token: ******** (loaded from environment; require Authorization: Bearer or x-bridge-token)",
  );
}

server.listen(BRIDGE_PORT, BRIDGE_HOST, () => {
  const address = server.address();
  const actualPort =
    typeof address === "object" && address ? address.port : BRIDGE_PORT;
  console.log(
    `[bridge] Listening on http://${displayHost}:${actualPort} (workspace: ${config.defaultWorkspacePath}, queue: ${config.defaultQueueDir})`,
  );

  if (RELAY_URL) {
    const localForwardHost =
      BRIDGE_HOST === "0.0.0.0" || BRIDGE_HOST === "::" ? "127.0.0.1" : BRIDGE_HOST;
    relayClient = startRelayClient({
      relayUrl: RELAY_URL,
      deviceId: RELAY_DEVICE_ID,
      secret: RELAY_SECRET,
      localHost: localForwardHost,
      localPort: actualPort,
    });
  }
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    relayClient?.stop();
    server.close(() => {
      process.exit(0);
    });
  });
}
