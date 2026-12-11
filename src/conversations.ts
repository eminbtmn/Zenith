import { readdir, readFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const BRAIN_DIR = path.join(os.homedir(), ".gemini", "antigravity", "brain");
const TRANSCRIPT_RELATIVE_PARTS = [".system_generated", "logs", "transcript.jsonl"] as const;

export interface ConversationSummary {
  id: string;
  title: string;
  updatedAt: string;
  messageCount: number;
}

export interface ConversationMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  timestamp: string | null;
}

export interface ConversationDetail {
  id: string;
  messages: ConversationMessage[];
  total: number;
  hasMore: boolean;
}

/**
 * Validates that a conversation ID is a safe single directory segment without path traversal.
 */
export function isValidConversationId(id: string): boolean {
  if (!id || id.length > 128) {
    return false;
  }
  if (id.includes("..") || id.includes("/") || id.includes("\\")) {
    return false;
  }
  if (path.basename(id) !== id) {
    return false;
  }
  return /^[a-zA-Z0-9._-]+$/.test(id);
}

function cleanUserText(raw: string): string {
  const userRequestMatch = raw.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i);
  if (userRequestMatch?.[1]) {
    return userRequestMatch[1].trim();
  }

  return raw
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, "")
    .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gi, "")
    .trim();
}

function extractStringField(
  record: Record<string, unknown>,
  keys: readonly string[],
): string | null {
  for (const key of keys) {
    const val = record[key];
    if (typeof val === "string" && val.trim().length > 0) {
      return val;
    }
  }
  return null;
}

function extractTimestamp(record: Record<string, unknown>): string | null {
  const raw =
    typeof record.created_at === "string"
      ? record.created_at
      : typeof record.timestamp === "string"
        ? record.timestamp
        : null;
  return raw && raw.trim().length > 0 ? raw.trim() : null;
}

/**
 * Parses a transcript.jsonl string into user and assistant messages, skipping malformed or non-chat lines.
 */
export function parseTranscriptJsonl(raw: string): ConversationMessage[] {
  const messages: ConversationMessage[] = [];

  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) {
      continue;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      continue;
    }

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      continue;
    }

    const record = parsed as Record<string, unknown>;
    const type = typeof record.type === "string" ? record.type.toUpperCase() : "";
    const source = typeof record.source === "string" ? record.source.toUpperCase() : "";
    const role = typeof record.role === "string" ? record.role.toLowerCase() : "";

    if (type === "GENERIC" || type === "SYSTEM_MESSAGE" || source === "SYSTEM") {
      continue;
    }

    const isUser =
      type === "USER_INPUT" ||
      source === "USER_EXPLICIT" ||
      role === "user";

    if (isUser) {
      const rawText = extractStringField(record, ["content", "text"]);
      if (!rawText) {
        continue;
      }
      const cleaned = cleanUserText(rawText);
      if (!cleaned) {
        continue;
      }
      const timestamp = extractTimestamp(record);
      messages.push({
        id: `${messages.length}-user-${timestamp ?? ""}`,
        role: "user",
        text: cleaned,
        timestamp,
      });
      continue;
    }

    const isAssistant =
      type === "PLANNER_RESPONSE" ||
      role === "assistant" ||
      role === "model";

    if (isAssistant) {
      const rawText = extractStringField(record, ["content", "text"]);
      if (!rawText) {
        continue;
      }
      const cleaned = rawText.trim();
      if (!cleaned) {
        continue;
      }
      const timestamp = extractTimestamp(record);
      messages.push({
        id: `${messages.length}-assistant-${timestamp ?? ""}`,
        role: "assistant",
        text: cleaned,
        timestamp,
      });
    }
  }

  return messages;
}

function deriveConversationTitle(
  messages: ConversationMessage[],
  fallbackId: string,
): string {
  const firstUser = messages.find((m) => m.role === "user");
  if (!firstUser) {
    return fallbackId;
  }

  const firstLine = firstUser.text
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .find((line) => line.length > 0);

  if (!firstLine) {
    return fallbackId;
  }

  if (firstLine.length <= 72) {
    return firstLine;
  }
  return `${firstLine.slice(0, 69).trimEnd()}...`;
}

/**
 * Lists recent Antigravity conversations from ~/.gemini/antigravity/brain read-only, sorted by mtime descending.
 */
export async function listConversations(limit = 20): Promise<ConversationSummary[]> {
  let dirEntries;
  try {
    dirEntries = await readdir(BRAIN_DIR, { withFileTypes: true });
  } catch {
    return [];
  }

  const candidates: Array<{
    id: string;
    transcriptPath: string;
    mtimeMs: number;
    updatedAt: string;
  }> = [];

  await Promise.all(
    dirEntries.map(async (entry) => {
      if (!entry.isDirectory() || !isValidConversationId(entry.name)) {
        return;
      }
      const transcriptPath = path.join(
        BRAIN_DIR,
        entry.name,
        ...TRANSCRIPT_RELATIVE_PARTS,
      );
      try {
        const info = await stat(transcriptPath);
        if (!info.isFile()) {
          return;
        }
        candidates.push({
          id: entry.name,
          transcriptPath,
          mtimeMs: info.mtimeMs,
          updatedAt: info.mtime.toISOString(),
        });
      } catch {
        // Ignore subdirectories without a readable transcript.jsonl
      }
    }),
  );

  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const topCandidates = candidates.slice(0, Math.max(1, limit));

  const summaries = await Promise.all(
    topCandidates.map(async (item): Promise<ConversationSummary> => {
      try {
        const raw = await readFile(item.transcriptPath, "utf8");
        const messages = parseTranscriptJsonl(raw);
        return {
          id: item.id,
          title: deriveConversationTitle(messages, item.id),
          updatedAt: item.updatedAt,
          messageCount: messages.length,
        };
      } catch {
        return {
          id: item.id,
          title: item.id,
          updatedAt: item.updatedAt,
          messageCount: 0,
        };
      }
    }),
  );

  return summaries;
}

/**
 * Reads paginated user/assistant messages (from newest backward by offset) from a conversation's transcript.jsonl read-only.
 */
export async function getConversationMessages(
  id: string,
  limit = 50,
  offset = 0,
): Promise<ConversationDetail | null> {
  if (!isValidConversationId(id)) {
    return null;
  }

  const transcriptPath = path.join(
    BRAIN_DIR,
    id,
    ...TRANSCRIPT_RELATIVE_PARTS,
  );

  let raw: string;
  try {
    raw = await readFile(transcriptPath, "utf8");
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code === "ENOENT" || err.code === "ENOTDIR") {
      return null;
    }
    throw error;
  }

  const allMessages = parseTranscriptJsonl(raw);
  const total = allMessages.length;
  const safeLimit = Math.min(200, Math.max(1, Math.floor(limit)));
  const safeOffset = Math.max(0, Math.floor(offset));
  const end = Math.max(0, total - safeOffset);
  const start = Math.max(0, end - safeLimit);
  const sliced = allMessages.slice(start, end);

  return {
    id,
    messages: sliced,
    total,
    hasMore: start > 0,
  };
}
