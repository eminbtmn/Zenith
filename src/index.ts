import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from "@modelcontextprotocol/sdk/types.js";
import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import {
  CompleteTaskSchema,
  QueueTaskSchema,
  completeTask,
  getRuntimeConfig,
  queueTask,
} from "./queue.js";

const execFileAsync = promisify(execFile);
const config = getRuntimeConfig();

const CollectTaskSummarySchema = z.object({
  workspacePath: z.string().trim().min(1).optional(),
});

/**
 * Validates raw tool arguments against a Zod schema and throws McpError on failure.
 */
function parseToolArgs<T extends z.ZodTypeAny>(
  schema: T,
  rawArgs: unknown,
): z.infer<T> {
  const result = schema.safeParse(rawArgs ?? {});
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => {
        const field = issue.path.length > 0 ? issue.path.join(".") : "input";
        return `${field}: ${issue.message}`;
      })
      .join("; ");
    throw new McpError(ErrorCode.InvalidParams, `Invalid parameters: ${details}`);
  }
  return result.data;
}

/**
 * Executes a git subcommand directly without a shell inside the given workspace.
 */
async function runGit(args: string[], cwd: string): Promise<string> {
  const { stdout } = await execFileAsync("git", args, {
    cwd,
    windowsHide: true,
    timeout: 15_000,
    maxBuffer: 1024 * 1024,
  });
  return stdout.trimEnd();
}

/**
 * Queues a task by writing JSON and Markdown files into `<queueDir>/pending`.
 */
async function handleQueueAntigravityTask(rawArgs: unknown) {
  const input = parseToolArgs(QueueTaskSchema, rawArgs);
  const created = await queueTask(config, input);

  return {
    content: [
      {
        type: "text" as const,
        text: [
          `Queued task: ${created.taskId}`,
          `Workspace: ${created.workspacePath}`,
          `JSON file: ${created.jsonPath}`,
          `Markdown file: ${created.mdPath}`,
        ].join("\n"),
      },
    ],
  };
}

/**
 * Marks a pending task complete by moving its files to `<queueDir>/completed`.
 */
async function handleCompleteAntigravityTask(rawArgs: unknown) {
  const input = parseToolArgs(CompleteTaskSchema, rawArgs);
  const result = await completeTask(config, input);

  if (!result.found) {
    return {
      isError: true,
      content: [
        {
          type: "text" as const,
          text: [
            `Task not found in pending queue: ${result.taskId}`,
            `Searched directories: ${result.searchedDirs.join(", ")}`,
          ].join("\n"),
        },
      ],
    };
  }

  const lines = [
    `Completed task: ${result.taskId}`,
    `Workspace: ${result.workspacePath}`,
    `Completed At: ${result.completedAt}`,
    ...(result.jsonPath ? [`JSON file: ${result.jsonPath}`] : []),
    ...(result.mdPath ? [`Markdown file: ${result.mdPath}`] : []),
    ...(result.notes ? [`Notes: ${result.notes}`] : []),
  ];

  return {
    content: [
      {
        type: "text" as const,
        text: lines.join("\n"),
      },
    ],
  };
}

/**
 * Summarizes uncommitted git changes in a target workspace without throwing on non-git folders.
 */
async function handleCollectTaskSummary(rawArgs: unknown) {
  const input = parseToolArgs(CollectTaskSummarySchema, rawArgs);
  const targetWorkspace = input.workspacePath
    ? path.resolve(input.workspacePath)
    : config.defaultWorkspacePath;

  try {
    const info = await stat(targetWorkspace);
    if (!info.isDirectory()) {
      return {
        content: [
          {
            type: "text" as const,
            text: `Workspace: ${targetWorkspace}\nSummary: Target path is not a directory.`,
          },
        ],
      };
    }
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    const detail = err.code === "ENOENT" ? "Directory does not exist." : err.message;
    return {
      content: [
        {
          type: "text" as const,
          text: `Workspace: ${targetWorkspace}\nSummary: Cannot access workspace (${detail}).`,
        },
      ],
    };
  }

  try {
    const [statusOutput, diffStatOutput] = await Promise.all([
      runGit(["status", "--short"], targetWorkspace),
      runGit(["diff", "--stat"], targetWorkspace),
    ]);

    if (!statusOutput && !diffStatOutput) {
      return {
        content: [
          {
            type: "text" as const,
            text: `Workspace: ${targetWorkspace}\nSummary: Working tree is clean (no uncommitted changes).`,
          },
        ],
      };
    }

    const sections = [
      `Workspace: ${targetWorkspace}`,
      "",
      "Git Status (short):",
      statusOutput || "(no status entries)",
      "",
      "Git Diff Stat:",
      diffStatOutput || "(no unstaged diff)",
    ];

    return {
      content: [
        {
          type: "text" as const,
          text: sections.join("\n"),
        },
      ],
    };
  } catch (error) {
    const err = error as NodeJS.ErrnoException & { stderr?: string };
    const stderr = typeof err.stderr === "string" ? err.stderr.trim() : "";
    const combined = `${stderr}\n${err.message ?? ""}`.toLowerCase();

    if (combined.includes("not a git repository")) {
      return {
        content: [
          {
            type: "text" as const,
            text: `Workspace: ${targetWorkspace}\nSummary: Not a git repository (no git status or diff available).`,
          },
        ],
      };
    }

    if (err.code === "ENOENT") {
      return {
        content: [
          {
            type: "text" as const,
            text: `Workspace: ${targetWorkspace}\nSummary: git executable was not found on PATH.`,
          },
        ],
      };
    }

    return {
      content: [
        {
          type: "text" as const,
          text: `Workspace: ${targetWorkspace}\nSummary: Failed to inspect git status (${stderr || err.message || "unknown error"}).`,
        },
      ],
    };
  }
}

const server = new Server(
  {
    name: "gemini-antigravity-mcp",
    version: "0.1.0",
  },
  {
    capabilities: {
      tools: {},
    },
  },
);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: "queue_antigravity_task",
        description:
          "Queue a new task for Antigravity by writing JSON and Markdown files into <queueDir>/pending (resolving projectName via PROJECTS_MAP when configured).",
        inputSchema: {
          type: "object",
          properties: {
            projectName: {
              type: "string",
              description: "Name of the target project.",
            },
            title: {
              type: "string",
              description: "Short descriptive title for the task.",
            },
            prompt: {
              type: "string",
              description: "Full task prompt or instructions.",
            },
            priority: {
              type: "string",
              enum: ["low", "normal", "high"],
              default: "normal",
              description: "Task priority level.",
            },
          },
          required: ["projectName", "title", "prompt"],
          additionalProperties: false,
        },
      },
      {
        name: "complete_antigravity_task",
        description:
          "Mark a pending task complete by moving its .json and .md files from <queueDir>/pending to <queueDir>/completed with a completion timestamp and optional notes.",
        inputSchema: {
          type: "object",
          properties: {
            taskId: {
              type: "string",
              description: "ID of the pending task to complete.",
            },
            notes: {
              type: "string",
              description: "Optional completion notes or summary.",
            },
            projectName: {
              type: "string",
              description:
                "Optional project name to locate the mapped workspace queue first.",
            },
          },
          required: ["taskId"],
          additionalProperties: false,
        },
      },
      {
        name: "collect_task_summary",
        description:
          "Inspect a workspace directory with git status --short and git diff --stat and return a concise summary.",
        inputSchema: {
          type: "object",
          properties: {
            workspacePath: {
              type: "string",
              description:
                "Optional path to the workspace directory. Defaults to TARGET_WORKSPACE_PATH.",
            },
          },
          additionalProperties: false,
        },
      },
    ],
  };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  switch (request.params.name) {
    case "queue_antigravity_task":
      return handleQueueAntigravityTask(request.params.arguments);
    case "complete_antigravity_task":
      return handleCompleteAntigravityTask(request.params.arguments);
    case "collect_task_summary":
      return handleCollectTaskSummary(request.params.arguments);
    default:
      throw new McpError(
        ErrorCode.MethodNotFound,
        `Unknown tool: ${request.params.name}`,
      );
  }
});

/**
 * Starts the MCP server over stdio.
 */
async function main(): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((error) => {
  console.error("Fatal error starting gemini-antigravity-mcp:", error);
  process.exit(1);
});
