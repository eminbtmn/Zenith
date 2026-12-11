import { lstatSync, realpathSync } from "node:fs";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { getSafeCanonicalRoot, isInsideCanonicalRoot } from "./path-safety.js";

export type WorkspaceTreeTypeFilter = "files" | "folders" | "all";

export interface WorkspaceTreeEntry {
  path: string;
  name: string;
  type: "file" | "folder";
}

export interface WorkspaceTreeResult {
  root: string;
  items: WorkspaceTreeEntry[];
  truncated: boolean;
}

const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  "build",
  "dist",
  ".gradle",
  ".idea",
  ".next",
  "out",
  "target",
  "__pycache__",
  ".venv",
  ".cache",
]);

const MAX_DEPTH = 8;
const MAX_VISITED_ENTRIES = 4_000;

interface RankedEntry extends WorkspaceTreeEntry {
  score: number;
}

function scoreEntry(entry: WorkspaceTreeEntry, lowerQuery: string): number {
  if (!lowerQuery) {
    return entry.type === "folder" ? 1 : 0;
  }
  const lowerName = entry.name.toLowerCase();
  const lowerPath = entry.path.toLowerCase();

  if (lowerName === lowerQuery) return 100;
  if (lowerName.startsWith(lowerQuery)) return 80;
  if (lowerName.includes(lowerQuery)) return 60;
  if (lowerPath.includes(lowerQuery)) return 40;
  return -1;
}

/**
 * Traverses the workspace root and returns relative file and folder paths matching an optional query.
 */
export async function listWorkspaceTree(
  rootDir: string,
  options?: {
    query?: string;
    type?: WorkspaceTreeTypeFilter;
    limit?: number;
  },
): Promise<WorkspaceTreeResult> {
  const resolvedRoot = path.resolve(rootDir);
  const realWorkspaceRoot = realpathSync(resolvedRoot);
  const safeCanonicalRoot = getSafeCanonicalRoot(realWorkspaceRoot);
  const typeFilter: WorkspaceTreeTypeFilter = options?.type ?? "all";
  const lowerQuery = (options?.query ?? "").trim().toLowerCase();
  const limit = Math.max(1, Math.min(150, options?.limit ?? 50));

  const matches: RankedEntry[] = [];
  let visited = 0;
  let truncated = false;

  async function walk(currentDir: string, relPrefix: string, depth: number): Promise<void> {
    if (depth > MAX_DEPTH || visited >= MAX_VISITED_ENTRIES) {
      truncated = true;
      return;
    }

    let entries;
    try {
      entries = await readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const dirent of entries) {
      if (visited >= MAX_VISITED_ENTRIES) {
        truncated = true;
        return;
      }

      if (dirent.isSymbolicLink()) {
        continue;
      }

      const name = dirent.name;
      const childPath = path.resolve(currentDir, name);
      let realChild: string;
      try {
        const stat = lstatSync(childPath);
        if (stat.isSymbolicLink()) {
          continue;
        }
        realChild = realpathSync(childPath);
      } catch {
        continue;
      }

      if (!isInsideCanonicalRoot(realChild, safeCanonicalRoot)) {
        continue;
      }

      if (dirent.isDirectory()) {
        if (IGNORED_DIRS.has(name) || name.startsWith(".")) {
          continue;
        }
        visited++;
        const relPath = relPrefix ? `${relPrefix}/${name}/` : `${name}/`;
        if (typeFilter === "folders" || typeFilter === "all") {
          const item: WorkspaceTreeEntry = {
            path: relPath,
            name,
            type: "folder",
          };
          const score = scoreEntry(item, lowerQuery);
          if (score >= 0) {
            matches.push({ ...item, score });
          }
        }
        await walk(realChild, relPath.slice(0, -1), depth + 1);
      } else if (dirent.isFile()) {
        visited++;
        if (typeFilter === "files" || typeFilter === "all") {
          const relPath = relPrefix ? `${relPrefix}/${name}` : name;
          const item: WorkspaceTreeEntry = {
            path: relPath,
            name,
            type: "file",
          };
          const score = scoreEntry(item, lowerQuery);
          if (score >= 0) {
            matches.push({ ...item, score });
          }
        }
      }
    }
  }

  await walk(realWorkspaceRoot, "", 0);

  matches.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.path.length !== b.path.length) return a.path.length - b.path.length;
    return a.path.localeCompare(b.path);
  });

  if (matches.length > limit) {
    truncated = true;
  }

  return {
    root: path.basename(resolvedRoot) || "workspace",
    items: matches.slice(0, limit).map(({ path: p, name, type }) => ({
      path: p,
      name,
      type,
    })),
    truncated,
  };
}
