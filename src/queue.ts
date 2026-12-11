import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, readdir, readFile, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

export const QueueTaskSchema = z.object({
  projectName: z.string().trim().min(1, "projectName is required"),
  title: z.string().trim().min(1, "title is required"),
  prompt: z.string().trim().min(1, "prompt is required"),
  priority: z.enum(["low", "normal", "high"]).optional().default("normal"),
});

export const CompleteTaskSchema = z.object({
  taskId: z
    .string()
    .trim()
    .min(1, "taskId is required")
    .refine(
      (val) =>
        !val.includes("/") &&
        !val.includes("\\") &&
        !val.includes("..") &&
        path.basename(val) === val,
      "taskId must be a plain identifier without path separators",
    ),
  notes: z.string().trim().optional(),
  projectName: z.string().trim().min(1).optional(),
});

export type QueueTaskInput = z.infer<typeof QueueTaskSchema>;
export type CompleteTaskInput = z.infer<typeof CompleteTaskSchema>;

export interface TaskRecord {
  id: string;
  status: "pending" | "completed";
  projectName: string;
  title: string;
  prompt: string;
  priority: "low" | "normal" | "high";
  workspacePath: string;
  createdAt: string;
  completedAt?: string;
  notes?: string;
}

export interface RuntimeConfig {
  defaultWorkspacePath: string;
  rawQueueDir: string;
  defaultQueueDir: string;
  projectsMap: Record<string, string>;
}

export interface QueuedTaskResult {
  taskId: string;
  workspacePath: string;
  jsonPath: string;
  mdPath: string;
}

export type CompleteTaskResult =
  | {
      found: false;
      taskId: string;
      searchedDirs: string[];
    }
  | {
      found: true;
      taskId: string;
      workspacePath: string;
      completedAt: string;
      notes?: string;
      jsonPath?: string;
      mdPath?: string;
    };

/**
 * Loads key=value pairs from a local .env file without overriding existing env vars.
 */
export function loadDotEnv(envPath = path.join(process.cwd(), ".env")): void {
  let raw: string;
  try {
    raw = readFileSync(envPath, "utf8");
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code === "ENOENT") {
      return;
    }
    throw error;
  }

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

    if (key && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

/**
 * Parses PROJECTS_MAP JSON into a normalized projectName -> resolved workspace path map.
 */
export function loadProjectsMap(
  rawValue = process.env.PROJECTS_MAP,
): Record<string, string> {
  const trimmed = rawValue?.trim();
  if (!trimmed) {
    return {};
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (error) {
    console.error(
      `Warning: Invalid PROJECTS_MAP JSON (${(error as Error).message}). Falling back to empty map.`,
    );
    return {};
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    console.error(
      "Warning: PROJECTS_MAP must be a JSON object mapping projectName to workspace path. Falling back to empty map.",
    );
    return {};
  }

  const projectsMap: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed)) {
    const projectKey = key.trim();
    if (typeof value === "string" && projectKey && value.trim()) {
      projectsMap[projectKey] = path.resolve(value.trim());
    }
  }
  return projectsMap;
}

/**
 * Loads .env (if present) and returns the resolved runtime configuration.
 */
export function getRuntimeConfig(): RuntimeConfig {
  loadDotEnv();

  const defaultWorkspacePath = path.resolve(
    process.env.TARGET_WORKSPACE_PATH?.trim() || process.cwd(),
  );
  const rawQueueDir = process.env.QUEUE_DIR?.trim() || "tasks";
  const defaultQueueDir = path.resolve(defaultWorkspacePath, rawQueueDir);
  const projectsMap = loadProjectsMap(process.env.PROJECTS_MAP);

  return {
    defaultWorkspacePath,
    rawQueueDir,
    defaultQueueDir,
    projectsMap,
  };
}

function compactProjectKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

/**
 * Resolves the workspace path for a given projectName via PROJECTS_MAP, falling back to default.
 * Supports exact normalized matches, compact matches (ignoring spaces/hyphens), and unique prefix/substring aliases.
 */
export function resolveWorkspacePath(
  config: RuntimeConfig,
  projectName?: string,
): string {
  const raw = projectName?.trim();
  if (!raw) {
    return config.defaultWorkspacePath;
  }

  const entries = Object.entries(config.projectsMap);
  if (entries.length === 0) {
    return config.defaultWorkspacePath;
  }

  const lower = raw.toLowerCase();
  const compactQuery = compactProjectKey(raw);

  // 1. Exact case-insensitive match
  for (const [key, workspacePath] of entries) {
    if (key.trim().toLowerCase() === lower) {
      return workspacePath;
    }
  }

  // 2. Exact compact alphanumeric match (e.g., "Lust and Runes" -> "lust-and-runes")
  if (compactQuery) {
    for (const [key, workspacePath] of entries) {
      if (compactProjectKey(key) === compactQuery) {
        return workspacePath;
      }
    }
  }

  // 3. Unique prefix match (when normalized query length >= 2)
  if (lower.length >= 2) {
    const prefixMatches = entries.filter(([key]) => {
      const keyLower = key.trim().toLowerCase();
      const compactKey = compactProjectKey(key);
      return (
        keyLower.startsWith(lower) ||
        (compactQuery.length >= 2 && compactKey.startsWith(compactQuery))
      );
    });
    if (prefixMatches.length === 1) {
      return prefixMatches[0][1];
    }

    // 4. Unique substring / alias match
    const substringMatches = entries.filter(([key]) => {
      const keyLower = key.trim().toLowerCase();
      const compactKey = compactProjectKey(key);
      return (
        keyLower.includes(lower) ||
        lower.includes(keyLower) ||
        (compactQuery.length >= 2 &&
          compactKey.length >= 2 &&
          (compactKey.includes(compactQuery) ||
            compactQuery.includes(compactKey)))
      );
    });
    if (substringMatches.length === 1) {
      return substringMatches[0][1];
    }
  }

  return config.defaultWorkspacePath;
}

/**
 * Resolves the queue directory for a target workspace.
 */
export function resolveQueueDir(
  config: RuntimeConfig,
  workspacePath: string,
): string {
  return path.resolve(workspacePath, config.rawQueueDir);
}

/**
 * Generates a clean, filesystem-safe, unique task ID from the UTC time and title.
 */
export function generateTaskId(title: string, now = new Date()): string {
  const timestamp = now
    .toISOString()
    .replace(/[-:]/g, "")
    .replace("T", "-")
    .slice(0, 15);
  const slug =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "task";
  const suffix = randomUUID().replace(/-/g, "").slice(0, 6);
  return `${timestamp}-${slug}-${suffix}`;
}

/**
 * Formats a queued task record as a readable Markdown document.
 */
export function formatTaskMarkdown(task: TaskRecord): string {
  return [
    `# ${task.title}`,
    "",
    `- **ID**: \`${task.id}\``,
    `- **Status**: ${task.status}`,
    `- **Project**: ${task.projectName}`,
    `- **Priority**: ${task.priority}`,
    `- **Workspace**: \`${task.workspacePath}\``,
    `- **Created At**: ${task.createdAt}`,
    "",
    "## Prompt",
    "",
    task.prompt,
    "",
  ].join("\n");
}

/**
 * Writes both JSON and Markdown task files into `<queueDir>/pending` for the resolved workspace.
 */
export async function queueTask(
  config: RuntimeConfig,
  input: QueueTaskInput,
): Promise<QueuedTaskResult> {
  const now = new Date();
  const taskId = generateTaskId(input.title, now);
  const workspacePath = resolveWorkspacePath(config, input.projectName);
  const queueDir = resolveQueueDir(config, workspacePath);
  const pendingDir = path.join(queueDir, "pending");

  await mkdir(pendingDir, { recursive: true });

  const record: TaskRecord = {
    id: taskId,
    status: "pending",
    projectName: input.projectName,
    title: input.title,
    prompt: input.prompt,
    priority: input.priority,
    workspacePath,
    createdAt: now.toISOString(),
  };

  const jsonPath = path.join(pendingDir, `${taskId}.json`);
  const mdPath = path.join(pendingDir, `${taskId}.md`);

  await Promise.all([
    writeFile(jsonPath, `${JSON.stringify(record, null, 2)}\n`, "utf8"),
    writeFile(mdPath, formatTaskMarkdown(record), "utf8"),
  ]);

  return { taskId, workspacePath, jsonPath, mdPath };
}

async function isExistingFile(filePath: string): Promise<boolean> {
  try {
    const info = await stat(filePath);
    return info.isFile();
  } catch {
    return false;
  }
}

function collectCandidateLocations(
  config: RuntimeConfig,
  projectName?: string,
): Array<{ workspacePath: string; queueDir: string }> {
  const candidates: Array<{ workspacePath: string; queueDir: string }> = [];
  const seenQueueDirs = new Set<string>();

  const addWorkspace = (workspacePath: string) => {
    const queueDir = resolveQueueDir(config, workspacePath);
    const normalizedKey =
      process.platform === "win32" ? queueDir.toLowerCase() : queueDir;
    if (!seenQueueDirs.has(normalizedKey)) {
      seenQueueDirs.add(normalizedKey);
      candidates.push({ workspacePath, queueDir });
    }
  };

  if (projectName?.trim()) {
    addWorkspace(resolveWorkspacePath(config, projectName));
  }
  addWorkspace(config.defaultWorkspacePath);
  for (const mappedPath of Object.values(config.projectsMap)) {
    addWorkspace(mappedPath);
  }

  return candidates;
}

/**
 * Moves a pending task's .json and .md files to `<queueDir>/completed`, recording completion info.
 */
export async function completeTask(
  config: RuntimeConfig,
  input: CompleteTaskInput,
): Promise<CompleteTaskResult> {
  const candidates = collectCandidateLocations(config, input.projectName);
  const searchedDirs: string[] = [];

  let matched:
    | {
        workspacePath: string;
        queueDir: string;
        pendingJsonPath: string;
        pendingMdPath: string;
        hasJson: boolean;
        hasMd: boolean;
      }
    | undefined;

  for (const candidate of candidates) {
    const pendingDir = path.join(candidate.queueDir, "pending");
    searchedDirs.push(pendingDir);

    const pendingJsonPath = path.join(pendingDir, `${input.taskId}.json`);
    const pendingMdPath = path.join(pendingDir, `${input.taskId}.md`);
    const [hasJson, hasMd] = await Promise.all([
      isExistingFile(pendingJsonPath),
      isExistingFile(pendingMdPath),
    ]);

    if (hasJson || hasMd) {
      matched = {
        workspacePath: candidate.workspacePath,
        queueDir: candidate.queueDir,
        pendingJsonPath,
        pendingMdPath,
        hasJson,
        hasMd,
      };
      break;
    }
  }

  if (!matched) {
    return {
      found: false,
      taskId: input.taskId,
      searchedDirs,
    };
  }

  const completedDir = path.join(matched.queueDir, "completed");
  await mkdir(completedDir, { recursive: true });

  const completedAt = new Date().toISOString();
  const cleanNotes = input.notes?.trim() || undefined;
  let completedJsonPath: string | undefined;
  let completedMdPath: string | undefined;

  if (matched.hasJson) {
    const rawJson = await readFile(matched.pendingJsonPath, "utf8");
    let record: Record<string, unknown> = { id: input.taskId };
    try {
      const parsed = JSON.parse(rawJson);
      if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
        record = parsed as Record<string, unknown>;
      }
    } catch {
      record = { id: input.taskId };
    }

    record.status = "completed";
    record.completedAt = completedAt;
    if (cleanNotes) {
      record.notes = cleanNotes;
    }

    completedJsonPath = path.join(completedDir, `${input.taskId}.json`);
    await writeFile(
      completedJsonPath,
      `${JSON.stringify(record, null, 2)}\n`,
      "utf8",
    );
    await unlink(matched.pendingJsonPath);
  }

  if (matched.hasMd) {
    const rawMd = await readFile(matched.pendingMdPath, "utf8");
    const updatedStatusMd = rawMd.replace(
      /^- \*\*Status\*\*: .*$/m,
      "- **Status**: completed",
    );
    const completionSection = [
      "",
      "## Completion",
      "",
      `- **Completed At**: ${completedAt}`,
      ...(cleanNotes ? [`- **Notes**: ${cleanNotes}`] : []),
      "",
    ].join("\n");

    completedMdPath = path.join(completedDir, `${input.taskId}.md`);
    await writeFile(
      completedMdPath,
      `${updatedStatusMd.trimEnd()}\n${completionSection}`,
      "utf8",
    );
    await unlink(matched.pendingMdPath);
  }

  return {
    found: true,
    taskId: input.taskId,
    workspacePath: matched.workspacePath,
    completedAt,
    notes: cleanNotes,
    jsonPath: completedJsonPath,
    mdPath: completedMdPath,
  };
}

/**
 * Lists recent task records from pending and completed queues sorted by createdAt descending.
 */
export async function listTaskHistory(
  config: RuntimeConfig,
  limit = 30,
): Promise<TaskRecord[]> {
  const safeLimit = Math.max(1, Math.min(100, limit));
  const candidates: Array<{ workspacePath: string; queueDir: string }> = [
    { workspacePath: config.defaultWorkspacePath, queueDir: config.defaultQueueDir },
  ];

  for (const mappedWorkspace of Object.values(config.projectsMap)) {
    const resolvedQueueDir = resolveQueueDir(config, mappedWorkspace);
    if (!candidates.some((c) => c.queueDir === resolvedQueueDir)) {
      candidates.push({ workspacePath: mappedWorkspace, queueDir: resolvedQueueDir });
    }
  }

  const records: TaskRecord[] = [];
  for (const { queueDir } of candidates) {
    for (const status of ["pending", "completed"] as const) {
      const folder = path.join(queueDir, status);
      let files: string[];
      try {
        files = await readdir(folder);
      } catch {
        continue;
      }

      for (const file of files) {
        if (!file.endsWith(".json")) continue;
        try {
          const raw = await readFile(path.join(folder, file), "utf8");
          const parsed = JSON.parse(raw) as Partial<TaskRecord>;
          if (parsed && typeof parsed.id === "string" && typeof parsed.title === "string") {
            records.push({
              id: parsed.id,
              status: parsed.status === "completed" ? "completed" : status,
              projectName: parsed.projectName || "workspace",
              title: parsed.title,
              prompt: parsed.prompt || "",
              priority:
                parsed.priority === "high" || parsed.priority === "low"
                  ? parsed.priority
                  : "normal",
              workspacePath: parsed.workspacePath || config.defaultWorkspacePath,
              createdAt: parsed.createdAt || new Date(0).toISOString(),
              ...(parsed.completedAt ? { completedAt: parsed.completedAt } : {}),
              ...(parsed.notes ? { notes: parsed.notes } : {}),
            });
          }
        } catch {
          // Skip malformed task files
        }
      }
    }
  }

  records.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return records.slice(0, safeLimit);
}
