import { existsSync } from "node:fs";
import { mkdir, readdir, stat, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { z } from "zod";
import {
  getConversationMessages,
  isValidConversationId,
  listConversations,
} from "../conversations.js";
import {
  extractIdempotencyKey,
  parsePositiveInt,
  PayloadTooLargeError,
  readRequestBody,
  sendJson,
} from "../http-utils.js";
import {
  assertCanonicalPathInsideRoot,
  ForbiddenPathError,
} from "../path-safety.js";
import {
  listTaskHistory,
  QueueTaskSchema,
  queueTask,
  type RuntimeConfig,
} from "../queue.js";
import type { SecurityAuditLogger } from "../security/audit-log.js";
import type { IdempotencyStore } from "../security/idempotency.js";
import {
  validateUploadMimeAndExtension,
  type SecurityPolicy,
} from "../security/policy.js";
import {
  detectPendingApproval,
  getComposerState,
  invokeApprovalAction,
  setComposerModel,
  setPermissionMode,
  stopActiveGeneration,
} from "../uia-controls.js";
import {
  dispatchToAntigravityWindow,
  extractConversationKeyword,
  isAllowedAntigravityProcess,
  listAntigravityWindows,
  sanitizeWindowTitle,
  switchAntigravityConversation,
  type DispatchAttachment,
} from "../windows.js";
import {
  deriveAgentStatus,
  getGitDiff,
  getGitStatus,
} from "../workspace-status.js";
import {
  listWorkspaceTree,
  type WorkspaceTreeTypeFilter,
} from "../workspace-tree.js";

const EXCLUDED_PROJECT_DIRS = new Set(["node_modules", ".git", "tasks", "dist"]);

interface DiscoveredProject {
  name: string;
  path: string;
  source: "projects_map" | "workspace" | "discovered";
}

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
      // Ignore unreadable parent directory
    }
  }

  return projects;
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

const SwitchConversationSchema = z.object({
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

const StopGenerationSchema = z.object({
  processId: z
    .union([z.number().int().positive(), z.string().trim().regex(/^\d+$/)])
    .optional(),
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

export interface ControlRouteContext {
  req: IncomingMessage;
  res: ServerResponse;
  method: string;
  pathname: string;
  parsedUrl: URL;
  clientIp: string;
  config: RuntimeConfig;
  policy: SecurityPolicy;
  audit: SecurityAuditLogger;
  idempotency: IdempotencyStore;
  authSessionId?: string;
  authDeviceId?: string;
}

export async function handleControlRoutes(ctx: ControlRouteContext): Promise<boolean> {
  const {
    req,
    res,
    method,
    pathname,
    parsedUrl,
    clientIp,
    config,
    policy,
    audit,
    idempotency,
    authSessionId,
    authDeviceId,
  } = ctx;

  if (pathname === "/health") {
    if (method !== "GET") {
      sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "GET" } });
      return true;
    }
    sendJson(req, res, 200, { status: "ok", ok: true });
    return true;
  }

  if (pathname === "/projects") {
    if (method !== "GET") {
      sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "GET" } });
      return true;
    }
    const projects = await discoverProjects(config);
    sendJson(req, res, 200, { projects });
    return true;
  }

  if (pathname === "/windows") {
    if (method !== "GET") {
      sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "GET" } });
      return true;
    }
    const windows = (await listAntigravityWindows()).filter((w) =>
      isAllowedAntigravityProcess(w.processName),
    );
    sendJson(req, res, 200, { windows });
    return true;
  }

  if (pathname === "/agent/status") {
    if (method !== "GET") {
      sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "GET" } });
      return true;
    }

    const rawPid = parsedUrl.searchParams.get("processId") ?? undefined;
    const targetPid = parsePositiveInt(rawPid);
    const [gitStatus, pendingApproval, recentTasks, conversations] = await Promise.all([
      getGitStatus(config.defaultWorkspacePath),
      detectPendingApproval(targetPid),
      listTaskHistory(config, 10),
      listConversations(3),
    ]);

    const status = deriveAgentStatus({
      workspacePath: config.defaultWorkspacePath,
      gitStatus,
      pendingApproval,
      recentTasks,
      conversations,
    });
    sendJson(req, res, 200, status);
    return true;
  }

  if (pathname === "/logs") {
    if (method !== "GET") {
      sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "GET" } });
      return true;
    }
    const rawLimit = parsedUrl.searchParams.get("limit");
    const parsedLimit = rawLimit ? Number.parseInt(rawLimit, 10) : 60;
    const limit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.min(200, parsedLimit) : 60;
    sendJson(req, res, 200, {
      entries: audit.getRecentEntries(limit),
    });
    return true;
  }

  if (pathname === "/workspace/git-status") {
    if (method !== "GET") {
      sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "GET" } });
      return true;
    }
    const status = await getGitStatus(config.defaultWorkspacePath);
    sendJson(req, res, 200, status);
    return true;
  }

  if (pathname === "/workspace/git-diff") {
    if (method !== "GET") {
      sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "GET" } });
      return true;
    }
    const requestedPath = parsedUrl.searchParams.get("path");
    try {
      const diffResult = await getGitDiff(config.defaultWorkspacePath, requestedPath);
      sendJson(req, res, 200, diffResult);
    } catch (error) {
      if (error instanceof ForbiddenPathError) {
        audit.log({
          event: "path_traversal_blocked",
          ip: clientIp,
          sessionId: authSessionId,
          method,
          path: pathname,
          status: 403,
        });
        sendJson(req, res, 403, { error: error.message });
        return true;
      }
      sendJson(req, res, 400, {
        error: error instanceof Error ? error.message : "Failed to compute git diff",
      });
    }
    return true;
  }

  if (pathname === "/windows/dispatch") {
    if (method !== "POST") {
      sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "POST" } });
      return true;
    }

    const rawIdemKey = extractIdempotencyKey(req);
    const scopedIdemKey = rawIdemKey ? `dispatch:${authSessionId || clientIp}:${rawIdemKey}` : "";
    if (scopedIdemKey) {
      const check = idempotency.begin(scopedIdemKey);
      if (check.state === "in_flight") {
        sendJson(req, res, 409, {
          ok: false,
          code: "DUPLICATE_IN_FLIGHT",
          error: "Bu istek halen işleniyor; çift çalıştırma engellendi.",
        });
        return true;
      }
      if (check.state === "completed") {
        sendJson(req, res, check.statusCode, check.payload);
        return true;
      }
    }

    let rawBody: string;
    try {
      rawBody = await readRequestBody(req, policy.maxBodyBytes);
    } catch (error) {
      if (scopedIdemKey) idempotency.abort(scopedIdemKey);
      if (error instanceof PayloadTooLargeError) {
        sendJson(req, res, 413, { error: error.message });
        return true;
      }
      throw error;
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody);
    } catch {
      if (scopedIdemKey) idempotency.abort(scopedIdemKey);
      sendJson(req, res, 400, { error: "Invalid JSON request body" });
      return true;
    }

    const validation = WindowDispatchSchema.safeParse(parsedJson);
    if (!validation.success) {
      if (scopedIdemKey) idempotency.abort(scopedIdemKey);
      const details = validation.error.issues
        .map((issue) => `${issue.path.length > 0 ? issue.path.join(".") : "input"}: ${issue.message}`)
        .join("; ");
      sendJson(req, res, 400, { error: `Invalid parameters: ${details}` });
      return true;
    }

    const data = validation.data;
    let validatedAttachments: DispatchAttachment[] = [];
    try {
      validatedAttachments = await resolveValidatedUploadAttachments(
        config.defaultWorkspacePath,
        data.attachments,
      );
    } catch (err) {
      if (scopedIdemKey) idempotency.abort(scopedIdemKey);
      const statusCode = err instanceof ForbiddenPathError ? 403 : 400;
      if (statusCode === 403) {
        audit.log({
          event: "path_traversal_blocked",
          ip: clientIp,
          sessionId: authSessionId,
          method,
          path: pathname,
          status: 403,
        });
      }
      sendJson(req, res, statusCode, {
        ok: false,
        error: err instanceof Error ? err.message : "Invalid attachment",
      });
      return true;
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
        const activeTitle = sanitizeWindowTitle(outcome.activeWindowTitle, targetWindowTitle);
        const payload = {
          ok: false,
          code: "CONVERSATION_MISMATCH",
          activeWindowTitle: activeTitle,
          keyword: outcome.keyword ?? (extractedKeyword || null),
          error: `PC'de farklı sohbet açık (${activeTitle}). Yanlış sohbete yazılmaması için gönderim iptal edildi.`,
        };
        if (scopedIdemKey) idempotency.complete(scopedIdemKey, 409, payload);
        sendJson(req, res, 409, payload);
        return true;
      }

      if (outcome.executionFailed || !outcome.dispatchedToWindow) {
        const errMessage = outcome.error || "PowerShell dispatch failed";
        if (scopedIdemKey) idempotency.abort(scopedIdemKey);
        sendJson(req, res, 500, { ok: false, error: errMessage });
        return true;
      }

      const created = await queueTask(config, {
        projectName: resolvedProjectName,
        title: resolvedTitle,
        prompt: queuedPromptText,
        priority: data.priority,
      });

      const responsePayload = {
        ok: true,
        dispatchedToWindow: outcome.dispatchedToWindow,
        focusedWindow: outcome.focusedWindow,
        windowTitle: sanitizeWindowTitle(outcome.focusedWindow, targetWindowTitle),
        processId: outcome.processId ?? targetPid ?? null,
        taskId: created.taskId,
        workspacePath: created.workspacePath,
        jsonPath: created.jsonPath,
        mdPath: created.mdPath,
      };
      if (scopedIdemKey) idempotency.complete(scopedIdemKey, 200, responsePayload);
      audit.log({
        event: "dispatch_executed",
        ip: clientIp,
        sessionId: authSessionId,
        deviceId: authDeviceId,
        method,
        path: pathname,
        status: 200,
        detail: `task=${created.taskId} attachments=${validatedAttachments.length}`,
      });
      sendJson(req, res, 200, responsePayload);
      return true;
    }

    const created = await queueTask(config, {
      projectName: resolvedProjectName,
      title: resolvedTitle,
      prompt: queuedPromptText,
      priority: data.priority,
    });

    const queuedPayload = {
      ok: true,
      dispatchedToWindow: false,
      focusedWindow: null,
      windowTitle: sanitizeWindowTitle(targetWindowTitle),
      taskId: created.taskId,
      workspacePath: created.workspacePath,
      jsonPath: created.jsonPath,
      mdPath: created.mdPath,
    };
    if (scopedIdemKey) idempotency.complete(scopedIdemKey, 201, queuedPayload);
    audit.log({
      event: "dispatch_executed",
      ip: clientIp,
      sessionId: authSessionId,
      deviceId: authDeviceId,
      method,
      path: pathname,
      status: 201,
      detail: `queued task=${created.taskId}`,
    });
    sendJson(req, res, 201, queuedPayload);
    return true;
  }

  if (pathname === "/windows/stop") {
    if (method !== "POST") {
      sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "POST" } });
      return true;
    }

    let rawBody = "{}";
    try {
      rawBody = await readRequestBody(req, policy.maxBodyBytes);
    } catch (error) {
      if (error instanceof PayloadTooLargeError) {
        sendJson(req, res, 413, { error: error.message });
        return true;
      }
      throw error;
    }

    let parsedJson: unknown = {};
    if (rawBody.trim()) {
      try {
        parsedJson = JSON.parse(rawBody);
      } catch {
        sendJson(req, res, 400, { error: "Invalid JSON request body" });
        return true;
      }
    }

    const validation = StopGenerationSchema.safeParse(parsedJson);
    if (!validation.success) {
      sendJson(req, res, 400, { error: "Invalid processId" });
      return true;
    }

    const outcome = await stopActiveGeneration(parsePositiveInt(validation.data.processId));
    audit.log({
      event: "generation_stopped",
      ip: clientIp,
      sessionId: authSessionId,
      method,
      path: pathname,
      status: outcome.ok ? 200 : 409,
    });
    sendJson(req, res, outcome.ok ? 200 : 409, outcome);
    return true;
  }

  if (pathname === "/windows/switch-conversation") {
    if (method !== "POST") {
      sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "POST" } });
      return true;
    }

    let rawBody: string;
    try {
      rawBody = await readRequestBody(req, policy.maxBodyBytes);
    } catch (error) {
      if (error instanceof PayloadTooLargeError) {
        sendJson(req, res, 413, { error: error.message });
        return true;
      }
      throw error;
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody);
    } catch {
      sendJson(req, res, 400, { error: "Invalid JSON request body" });
      return true;
    }

    const validation = SwitchConversationSchema.safeParse(parsedJson);
    if (!validation.success) {
      const details = validation.error.issues
        .map((issue) => `${issue.path.length > 0 ? issue.path.join(".") : "input"}: ${issue.message}`)
        .join("; ");
      sendJson(req, res, 400, { error: `Invalid parameters: ${details}` });
      return true;
    }

    if (process.platform !== "win32") {
      sendJson(req, res, 501, {
        ok: false,
        switched: false,
        error: "Window automation is only supported on Windows.",
      });
      return true;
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

    const outcome = await switchAntigravityConversation({
      processId: targetPid,
      hwnd: targetHwnd,
      windowTitle: data.windowTitle,
      conversationTitle: data.conversationTitle,
    });

    if (outcome.windowNotFound) {
      sendJson(req, res, 404, {
        ok: false,
        switched: false,
        activeWindowTitle: outcome.activeWindowTitle,
        error: outcome.error || "Hedef Antigravity penceresi bulunamadı.",
      });
      return true;
    }

    if (outcome.executionFailed) {
      sendJson(req, res, 500, {
        ok: false,
        switched: false,
        activeWindowTitle: outcome.activeWindowTitle,
        error: outcome.error || "PowerShell conversation switch failed.",
      });
      return true;
    }

    sendJson(req, res, 200, {
      ok: outcome.ok,
      switched: outcome.switched,
      alreadyActive: outcome.alreadyActive ?? false,
      activeWindowTitle: outcome.activeWindowTitle,
      processId: outcome.processId ?? targetPid ?? null,
      matchedElement: outcome.matchedElement ?? null,
      keyword: outcome.keyword ?? null,
      error: outcome.error ?? null,
    });
    return true;
  }

  if (pathname === "/tasks") {
    if (method === "GET") {
      const rawLimit = parsedUrl.searchParams.get("limit");
      const parsedLimit = rawLimit ? Number.parseInt(rawLimit, 10) : 30;
      const limit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? parsedLimit : 30;
      const tasks = await listTaskHistory(config, limit);
      sendJson(req, res, 200, { tasks });
      return true;
    }

    if (method !== "POST") {
      sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "GET, POST" } });
      return true;
    }

    let rawBody: string;
    try {
      rawBody = await readRequestBody(req, policy.maxBodyBytes);
    } catch (error) {
      if (error instanceof PayloadTooLargeError) {
        sendJson(req, res, 413, { error: error.message });
        return true;
      }
      throw error;
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody);
    } catch {
      sendJson(req, res, 400, { error: "Invalid JSON request body" });
      return true;
    }

    const validation = QueueTaskSchema.safeParse(parsedJson);
    if (!validation.success) {
      const details = validation.error.issues
        .map((issue) => `${issue.path.length > 0 ? issue.path.join(".") : "input"}: ${issue.message}`)
        .join("; ");
      sendJson(req, res, 400, { error: `Invalid parameters: ${details}` });
      return true;
    }

    const created = await queueTask(config, validation.data);
    sendJson(req, res, 201, created);
    return true;
  }

  if (pathname === "/conversations") {
    if (method !== "GET") {
      sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "GET" } });
      return true;
    }
    const conversations = await listConversations(20);
    sendJson(req, res, 200, { conversations }, { enableEtag: true });
    return true;
  }

  if (pathname.startsWith("/conversations/")) {
    if (method !== "GET") {
      sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "GET" } });
      return true;
    }

    const encodedId = pathname.slice("/conversations/".length);
    let id: string;
    try {
      id = decodeURIComponent(encodedId);
    } catch {
      sendJson(req, res, 400, { error: "Invalid conversation ID" });
      return true;
    }

    if (!isValidConversationId(id)) {
      sendJson(req, res, 400, { error: "Invalid conversation ID" });
      return true;
    }

    const rawLimit = parsedUrl.searchParams.get("limit");
    const rawOffset = parsedUrl.searchParams.get("offset");
    const parsedLimit = rawLimit !== null ? Number.parseInt(rawLimit, 10) : Number.NaN;
    const parsedOffset = rawOffset !== null ? Number.parseInt(rawOffset, 10) : Number.NaN;
    const limit =
      Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.min(200, parsedLimit) : 50;
    const offset = Number.isFinite(parsedOffset) && parsedOffset >= 0 ? parsedOffset : 0;

    const detail = await getConversationMessages(id, limit, offset);
    if (!detail) {
      sendJson(req, res, 404, { error: "Conversation not found" });
      return true;
    }

    const payload =
      offset === 0
        ? { ...detail, pendingApproval: await detectPendingApproval() }
        : detail;
    sendJson(req, res, 200, payload, { enableEtag: true });
    return true;
  }

  if (pathname === "/windows/pending-approvals") {
    if (method !== "GET") {
      sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "GET" } });
      return true;
    }
    const rawPid = parsedUrl.searchParams.get("processId") ?? undefined;
    const targetPid = parsePositiveInt(rawPid);
    const force = parsedUrl.searchParams.get("force") === "1";
    const pending = await detectPendingApproval(targetPid, { force });
    sendJson(req, res, 200, pending);
    return true;
  }

  if (pathname === "/windows/approval-action") {
    if (method !== "POST") {
      sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "POST" } });
      return true;
    }

    const rawIdemKey = extractIdempotencyKey(req);
    const scopedIdemKey = rawIdemKey ? `approval:${authSessionId || clientIp}:${rawIdemKey}` : "";
    if (scopedIdemKey) {
      const check = idempotency.begin(scopedIdemKey);
      if (check.state === "in_flight") {
        sendJson(req, res, 409, { ok: false, error: "Approval already in progress" });
        return true;
      }
      if (check.state === "completed") {
        sendJson(req, res, check.statusCode, check.payload);
        return true;
      }
    }

    let rawBody: string;
    try {
      rawBody = await readRequestBody(req, policy.maxBodyBytes);
    } catch (error) {
      if (scopedIdemKey) idempotency.abort(scopedIdemKey);
      if (error instanceof PayloadTooLargeError) {
        sendJson(req, res, 413, { error: error.message });
        return true;
      }
      throw error;
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody);
    } catch {
      if (scopedIdemKey) idempotency.abort(scopedIdemKey);
      sendJson(req, res, 400, { error: "Invalid JSON request body" });
      return true;
    }

    const validation = ApprovalActionSchema.safeParse(parsedJson);
    if (!validation.success) {
      if (scopedIdemKey) idempotency.abort(scopedIdemKey);
      sendJson(req, res, 400, {
        error: validation.error.issues.map((i) => i.message).join("; "),
      });
      return true;
    }

    const data = validation.data;
    const outcome = await invokeApprovalAction({
      actionLabel: data.actionLabel,
      actionId: data.actionId,
      processId: parsePositiveInt(data.processId),
    });
    const statusCode = outcome.ok ? 200 : 409;
    if (scopedIdemKey) idempotency.complete(scopedIdemKey, statusCode, outcome);
    audit.log({
      event: "approval_executed",
      ip: clientIp,
      sessionId: authSessionId,
      method,
      path: pathname,
      status: statusCode,
      detail: `label="${data.actionLabel || data.actionId}" ok=${outcome.ok}`,
    });
    sendJson(req, res, statusCode, outcome);
    return true;
  }

  if (pathname === "/windows/composer-state") {
    if (method !== "GET") {
      sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "GET" } });
      return true;
    }
    const rawPid = parsedUrl.searchParams.get("processId") ?? undefined;
    const force = parsedUrl.searchParams.get("force") === "1";
    const composerState = await getComposerState(parsePositiveInt(rawPid), { force });
    sendJson(req, res, 200, composerState);
    return true;
  }

  if (pathname === "/windows/set-model") {
    if (method !== "POST") {
      sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "POST" } });
      return true;
    }

    let rawBody: string;
    try {
      rawBody = await readRequestBody(req, policy.maxBodyBytes);
    } catch (error) {
      if (error instanceof PayloadTooLargeError) {
        sendJson(req, res, 413, { error: error.message });
        return true;
      }
      throw error;
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody);
    } catch {
      sendJson(req, res, 400, { error: "Invalid JSON request body" });
      return true;
    }

    const validation = SetModelSchema.safeParse(parsedJson);
    if (!validation.success) {
      sendJson(req, res, 400, {
        error: validation.error.issues.map((i) => i.message).join("; "),
      });
      return true;
    }

    const outcome = await setComposerModel(
      validation.data.model,
      parsePositiveInt(validation.data.processId),
    );
    sendJson(req, res, outcome.ok ? 200 : 409, outcome);
    return true;
  }

  if (pathname === "/windows/set-permission-mode") {
    if (method !== "POST") {
      sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "POST" } });
      return true;
    }

    let rawBody: string;
    try {
      rawBody = await readRequestBody(req, policy.maxBodyBytes);
    } catch (error) {
      if (error instanceof PayloadTooLargeError) {
        sendJson(req, res, 413, { error: error.message });
        return true;
      }
      throw error;
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody);
    } catch {
      sendJson(req, res, 400, { error: "Invalid JSON request body" });
      return true;
    }

    const validation = SetPermissionModeSchema.safeParse(parsedJson);
    if (!validation.success) {
      sendJson(req, res, 400, {
        error: validation.error.issues.map((i) => i.message).join("; "),
      });
      return true;
    }

    if (
      (validation.data.mode === "Auto" || validation.data.mode === "Turbo") &&
      !policy.allowUnrestrictedModes
    ) {
      audit.log({
        event: "permission_mode_blocked",
        ip: clientIp,
        sessionId: authSessionId,
        method,
        path: pathname,
        status: 403,
        detail: validation.data.mode,
      });
      sendJson(req, res, 403, {
        ok: false,
        code: "REMOTE_MODE_DISABLED",
        error:
          "Auto and Turbo modes are disabled remotely by default. Set ALLOW_REMOTE_UNRESTRICTED_MODES=true in .env to allow.",
      });
      return true;
    }

    const outcome = await setPermissionMode(
      validation.data.mode,
      parsePositiveInt(validation.data.processId),
    );
    audit.log({
      event: "permission_mode_changed",
      ip: clientIp,
      sessionId: authSessionId,
      method,
      path: pathname,
      status: outcome.ok ? 200 : 409,
      detail: `${validation.data.mode} ok=${outcome.ok}`,
    });
    sendJson(req, res, outcome.ok ? 200 : 409, outcome);
    return true;
  }

  if (pathname === "/workspace/tree") {
    if (method !== "GET") {
      sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "GET" } });
      return true;
    }

    const query = parsedUrl.searchParams.get("query") ?? "";
    const pathParam = parsedUrl.searchParams.get("path") ?? parsedUrl.searchParams.get("dir") ?? "";
    if (hasPathTraversal(query) || hasPathTraversal(pathParam)) {
      audit.log({
        event: "path_traversal_blocked",
        ip: clientIp,
        sessionId: authSessionId,
        method,
        path: pathname,
        status: 403,
      });
      sendJson(req, res, 403, { error: "Forbidden: path traversal detected" });
      return true;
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
    return true;
  }

  if (pathname === "/uploads") {
    if (method !== "POST") {
      sendJson(req, res, 405, { error: "Method not allowed" }, { extraHeaders: { Allow: "POST" } });
      return true;
    }

    const rawIdemKey = extractIdempotencyKey(req);
    const scopedIdemKey = rawIdemKey ? `upload:${authSessionId || clientIp}:${rawIdemKey}` : "";
    if (scopedIdemKey) {
      const check = idempotency.begin(scopedIdemKey);
      if (check.state === "in_flight") {
        sendJson(req, res, 409, { ok: false, error: "Upload already in progress" });
        return true;
      }
      if (check.state === "completed") {
        sendJson(req, res, check.statusCode, check.payload);
        return true;
      }
    }

    let rawBody: string;
    try {
      rawBody = await readRequestBody(req, policy.maxUploadBodyBytes);
    } catch (error) {
      if (scopedIdemKey) idempotency.abort(scopedIdemKey);
      if (error instanceof PayloadTooLargeError) {
        sendJson(req, res, 413, { ok: false, error: error.message });
        return true;
      }
      throw error;
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody);
    } catch {
      if (scopedIdemKey) idempotency.abort(scopedIdemKey);
      sendJson(req, res, 400, { ok: false, error: "Invalid JSON request body" });
      return true;
    }

    const validation = UploadRequestSchema.safeParse(parsedJson);
    if (!validation.success) {
      if (scopedIdemKey) idempotency.abort(scopedIdemKey);
      sendJson(req, res, 400, {
        ok: false,
        error: validation.error.issues.map((i) => i.message).join("; "),
      });
      return true;
    }

    const { filename, mimeType, dataBase64 } = validation.data;
    if (isUnsafeRawFilename(filename)) {
      if (scopedIdemKey) idempotency.abort(scopedIdemKey);
      audit.log({
        event: "path_traversal_blocked",
        ip: clientIp,
        sessionId: authSessionId,
        method,
        path: pathname,
        status: 403,
      });
      sendJson(req, res, 403, { ok: false, error: "Forbidden: invalid filename" });
      return true;
    }

    const mimeValidationError = validateUploadMimeAndExtension(filename, mimeType);
    if (mimeValidationError) {
      if (scopedIdemKey) idempotency.abort(scopedIdemKey);
      audit.log({
        event: "upload_rejected",
        ip: clientIp,
        sessionId: authSessionId,
        method,
        path: pathname,
        status: 415,
        detail: mimeValidationError,
      });
      sendJson(req, res, 415, { ok: false, error: mimeValidationError });
      return true;
    }

    const base64Body = dataBase64.replace(/^data:[^;]+;base64,/i, "").trim();
    const buffer = Buffer.from(base64Body, "base64");
    if (buffer.length === 0) {
      if (scopedIdemKey) idempotency.abort(scopedIdemKey);
      sendJson(req, res, 400, { ok: false, error: "Decoded upload payload is empty" });
      return true;
    }
    if (buffer.length > policy.maxUploadDecodedBytes) {
      if (scopedIdemKey) idempotency.abort(scopedIdemKey);
      sendJson(req, res, 413, { ok: false, error: "Decoded upload exceeds 20 MiB limit" });
      return true;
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
      if (scopedIdemKey) idempotency.abort(scopedIdemKey);
      audit.log({
        event: "path_traversal_blocked",
        ip: clientIp,
        sessionId: authSessionId,
        method,
        path: pathname,
        status: 403,
      });
      sendJson(req, res, 403, {
        ok: false,
        error: err instanceof Error ? err.message : "Forbidden: path outside uploads directory",
      });
      return true;
    }
    await writeFile(targetPath, buffer);

    const relativePath = `.zenith-uploads/${savedName}`;
    const responsePayload = {
      ok: true,
      id,
      path: relativePath,
      relativePath,
      filename: savedName,
      mimeType,
    };
    if (scopedIdemKey) idempotency.complete(scopedIdemKey, 201, responsePayload);
    audit.log({
      event: "upload_saved",
      ip: clientIp,
      sessionId: authSessionId,
      method,
      path: pathname,
      status: 201,
      detail: `${relativePath} bytes=${buffer.length}`,
    });
    sendJson(req, res, 201, responsePayload);
    return true;
  }

  return false;
}
