import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import type { ConversationSummary } from "./conversations.js";
import { assertCanonicalPathInsideRoot, ForbiddenPathError } from "./path-safety.js";
import type { TaskRecord } from "./queue.js";
import type { PendingApprovalState } from "./uia-controls.js";

const execFileAsync = promisify(execFile);
const MAX_DIFF_CHARS = 120_000;

export interface ChangedFileItem {
  path: string;
  status: string;
}

export interface GitStatusSummary {
  isGitRepo: boolean;
  workspaceName: string;
  branch: string | null;
  changedFiles: ChangedFileItem[];
  stagedCount: number;
  unstagedCount: number;
  untrackedCount: number;
}

export interface GitDiffResult {
  isGitRepo: boolean;
  filePath: string | null;
  diff: string;
  truncated: boolean;
}

export type AgentActivityState = "waiting_approval" | "thinking" | "completed" | "idle";

export interface AgentStatusResponse {
  state: AgentActivityState;
  stateLabel: string;
  workspaceName: string;
  branch: string | null;
  pendingApproval: PendingApprovalState;
  changedFileCount: number;
  activeConversationTitle: string | null;
  latestTask: {
    id: string;
    title: string;
    status: "pending" | "completed";
    createdAt: string;
  } | null;
  checkedAt: string;
}

async function runGit(cwd: string, args: string[]): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync("git", args, {
      cwd,
      timeout: 6_000,
      maxBuffer: 2 * 1024 * 1024,
      windowsHide: true,
    });
    return stdout;
  } catch {
    return null;
  }
}

export async function getGitStatus(workspacePath: string): Promise<GitStatusSummary> {
  const workspaceName = path.basename(path.resolve(workspacePath)) || "workspace";
  const inside = await runGit(workspacePath, ["rev-parse", "--is-inside-work-tree"]);
  if (inside?.trim() !== "true") {
    return {
      isGitRepo: false,
      workspaceName,
      branch: null,
      changedFiles: [],
      stagedCount: 0,
      unstagedCount: 0,
      untrackedCount: 0,
    };
  }

  const [branchOut, porcelainOut] = await Promise.all([
    runGit(workspacePath, ["branch", "--show-current"]),
    runGit(workspacePath, ["status", "--porcelain=v1", "-uall"]),
  ]);

  const branch = branchOut?.trim() || "HEAD";
  const changedFiles: ChangedFileItem[] = [];
  let stagedCount = 0;
  let unstagedCount = 0;
  let untrackedCount = 0;

  if (porcelainOut) {
    for (const rawLine of porcelainOut.split(/\r?\n/)) {
      if (rawLine.length < 4) continue;
      const xy = rawLine.slice(0, 2);
      const filePart = rawLine.slice(3).trim();
      if (!filePart) continue;
      const cleanPath = filePart.includes(" -> ")
        ? filePart.split(" -> ").pop()!.trim()
        : filePart;

      if (xy === "??") {
        untrackedCount++;
      } else {
        if (xy[0] !== " " && xy[0] !== "?") stagedCount++;
        if (xy[1] !== " " && xy[1] !== "?") unstagedCount++;
      }

      if (changedFiles.length < 100) {
        changedFiles.push({
          path: cleanPath,
          status: xy === "??" ? "untracked" : xy.trim(),
        });
      }
    }
  }

  return {
    isGitRepo: true,
    workspaceName,
    branch,
    changedFiles,
    stagedCount,
    unstagedCount,
    untrackedCount,
  };
}

export async function getGitDiff(
  workspacePath: string,
  requestedFilePath?: string | null,
): Promise<GitDiffResult> {
  const cleanFile = requestedFilePath?.trim() || null;
  let validatedRelPath: string | null = null;

  if (cleanFile) {
    if (cleanFile.includes("\0") || cleanFile.includes("..")) {
      throw new ForbiddenPathError("Forbidden: invalid file path");
    }
    const candidate = path.resolve(workspacePath, cleanFile);
    const canonical = assertCanonicalPathInsideRoot(candidate, workspacePath, {
      mustExist: false,
    });
    validatedRelPath = path.relative(path.resolve(workspacePath), canonical);
  }

  const inside = await runGit(workspacePath, ["rev-parse", "--is-inside-work-tree"]);
  if (inside?.trim() !== "true") {
    return {
      isGitRepo: false,
      filePath: validatedRelPath,
      diff: "",
      truncated: false,
    };
  }

  const args = ["diff", "--no-color", "HEAD"];
  if (validatedRelPath) {
    args.push("--", validatedRelPath);
  }

  let rawDiff = await runGit(workspacePath, args);
  if (rawDiff === null) {
    // Fallback for repos without initial HEAD commit
    const unstagedArgs = ["diff", "--no-color"];
    if (validatedRelPath) unstagedArgs.push("--", validatedRelPath);
    rawDiff = (await runGit(workspacePath, unstagedArgs)) ?? "";
  }

  const truncated = rawDiff.length > MAX_DIFF_CHARS;
  return {
    isGitRepo: true,
    filePath: validatedRelPath,
    diff: truncated ? `${rawDiff.slice(0, MAX_DIFF_CHARS)}\n\n... [diff truncated]` : rawDiff,
    truncated,
  };
}

export function deriveAgentStatus(input: {
  workspacePath: string;
  gitStatus: GitStatusSummary;
  pendingApproval: PendingApprovalState;
  recentTasks: TaskRecord[];
  conversations: ConversationSummary[];
}): AgentStatusResponse {
  const latestTask = input.recentTasks[0] ?? null;
  const activeConv = input.conversations[0] ?? null;

  let state: AgentActivityState = "idle";
  let stateLabel = "Hazır / Beklemede";

  if (input.pendingApproval.hasPending) {
    state = "waiting_approval";
    stateLabel = "Kullanıcı Onayı Bekleniyor";
  } else if (latestTask && latestTask.status === "pending") {
    const ageMs = Date.now() - Date.parse(latestTask.createdAt);
    if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs < 3 * 60 * 1000) {
      state = "thinking";
      stateLabel = "Aktif Görev İşleniyor";
    }
  } else if (latestTask && latestTask.status === "completed") {
    const completedAgeMs = latestTask.completedAt
      ? Date.now() - Date.parse(latestTask.completedAt)
      : Infinity;
    if (Number.isFinite(completedAgeMs) && completedAgeMs >= 0 && completedAgeMs < 10 * 60 * 1000) {
      state = "completed";
      stateLabel = "Son Görev Tamamlandı";
    }
  }

  return {
    state,
    stateLabel,
    workspaceName: input.gitStatus.workspaceName,
    branch: input.gitStatus.branch,
    pendingApproval: input.pendingApproval,
    changedFileCount: input.gitStatus.changedFiles.length,
    activeConversationTitle: activeConv?.title ?? null,
    latestTask: latestTask
      ? {
          id: latestTask.id,
          title: latestTask.title,
          status: latestTask.status,
          createdAt: latestTask.createdAt,
        }
      : null,
    checkedAt: new Date().toISOString(),
  };
}
