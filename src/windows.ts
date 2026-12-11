import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { serializeUiaTask } from "./uia-queue.js";

const execFileAsync = promisify(execFile);

export interface AntigravityWindowInfo {
  id: string;
  title: string;
  processId: number;
  processName: string;
}

export interface DispatchAttachment {
  path: string;
  mimeType: string;
}

export interface WindowDispatchTarget {
  hwnd?: string;
  processId?: number;
  windowTitle?: string;
  conversationId?: string;
  conversationTitle?: string;
  attachments?: DispatchAttachment[];
}

export interface WindowDispatchOutcome {
  dispatchedToWindow: boolean;
  focusedWindow: string | null;
  processId?: number;
  hwnd?: string;
  code?: "CONVERSATION_MISMATCH";
  activeWindowTitle?: string;
  keyword?: string;
  executionFailed?: boolean;
  error?: string;
}

export interface SwitchConversationTarget {
  processId?: number;
  hwnd?: string;
  windowTitle?: string;
  conversationTitle: string;
}

export interface SwitchConversationOutcome {
  ok: boolean;
  activeWindowTitle: string;
  processId?: number;
  hwnd?: string;
  switched: boolean;
  alreadyActive?: boolean;
  windowNotFound?: boolean;
  matchedElement?: string;
  score?: number;
  keyword?: string;
  executionFailed?: boolean;
  error?: string;
}

/**
 * Returns the first non-empty window title candidate that is not literal "null", or "Antigravity".
 */
export function sanitizeWindowTitle(
  ...candidates: Array<string | null | undefined>
): string {
  for (const candidate of candidates) {
    if (typeof candidate !== "string") {
      continue;
    }
    const clean = candidate.trim();
    if (clean.length > 0 && clean.toLowerCase() !== "null") {
      return clean;
    }
  }
  return "Antigravity";
}

export const EXCLUDED_PROCESS_NAMES = new Set([
  "studio64",
  "idea64",
  "code",
  "chrome",
  "msedge",
  "msedgewebview2",
  "firefox",
  "brave",
  "opera",
  "devenv",
  "rider64",
  "webstorm64",
  "pycharm64",
  "explorer",
  "windowsterminal",
  "powershell",
  "pwsh",
  "cmd",
  "conhost",
]);

/**
 * Returns true only when processName is an Antigravity desktop process and not an excluded IDE/browser.
 */
export function isAllowedAntigravityProcess(processName: string): boolean {
  const normalized = processName.trim().toLowerCase().replace(/\.exe$/i, "");
  if (!normalized || EXCLUDED_PROCESS_NAMES.has(normalized)) {
    return false;
  }
  return normalized === "antigravity";
}

const EXCLUDED_PROCESS_PS_ARRAY = Array.from(EXCLUDED_PROCESS_NAMES)
  .map((name) => `'${name}'`)
  .join(",");

const TITLE_STOPWORDS = new Set([
  "you",
  "are",
  "continuing",
  "continue",
  "create",
  "native",
  "existing",
  "an",
  "a",
  "in",
  "the",
  "i",
  "we",
  "my",
  "your",
  "our",
  "this",
  "that",
  "these",
  "those",
  "it",
  "its",
  "is",
  "am",
  "be",
  "been",
  "being",
  "was",
  "were",
  "will",
  "would",
  "can",
  "could",
  "should",
  "have",
  "has",
  "had",
  "do",
  "does",
  "did",
  "to",
  "of",
  "for",
  "on",
  "at",
  "by",
  "from",
  "with",
  "as",
  "into",
  "about",
  "and",
  "or",
  "but",
  "if",
  "so",
  "not",
  "no",
  "yes",
  "just",
  "also",
  "now",
  "here",
  "there",
  "need",
  "want",
  "let",
  "new",
  "current",
  "project",
  "app",
  "application",
  "file",
  "files",
  "code",
  "task",
  "work",
  "working",
  "antigravity",
  "update",
  "fix",
  "add",
  "build",
  "implement",
  "check",
  "test",
  "make",
  "please",
  "read",
  "show",
  "write",
  "help",
  "open",
  "start",
  "run",
  "use",
  "send",
  "get",
  "set",
  "find",
  "move",
  "copy",
  "list",
  "change",
  "remove",
  "delete",
  "explain",
  "review",
  "refactor",
  "debug",
  "configure",
  "install",
  "setup",
  "merhaba",
  "selam",
  "lütfen",
  "bunu",
  "şunu",
  "sadece",
  "ve",
  "ile",
  "için",
  "bir",
  "bu",
  "şu",
  "var",
  "yok",
  "gibi",
  "daha",
  "çok",
  "projesinde",
  "projesi",
]);

const CONVERSATION_ALIAS_RULES: ReadonlyArray<{
  pattern: RegExp;
  aliases: readonly string[];
}> = [
  {
    pattern: /\bmetatrader\s*5\b|\btrading\s+bot\b|\bmt5\b/i,
    aliases: ["MT5", "ProjectX", "Bot"],
  },
  {
    pattern: /\bmobile\b|\bexpo\b|\breact\s+native\b/i,
    aliases: ["Expo Mobile", "Expo"],
  },
  {
    pattern: /\btypescript\s+mcp\b|\bgemini[-_\s]+antigravity[-_\s]+mcp\b|\bmcp\s+server\b/i,
    aliases: ["Initialize TypeScript", "TypeScript", "MCP"],
  },
  {
    pattern: /\bandroid[-_\s]+remote\b|\bzenith\b/i,
    aliases: ["Zenith", "Android", "Remote"],
  },
  {
    pattern: /\blustandrunes\b|\blust\s+and\s+runes\b/i,
    aliases: ["LustAndRunes"],
  },
];

/**
 * Extracts a concise, high-signal search keyword from a conversation title for window/sidebar matching.
 */
export function extractConversationKeyword(conversationTitle?: string): string {
  if (!conversationTitle) {
    return "";
  }

  let normalized = conversationTitle.replace(/\s+/g, " ").trim();
  if (normalized.endsWith("...")) {
    normalized = normalized.slice(0, -3).trim();
  }
  if (!normalized) {
    return "";
  }

  const tokens = normalized.match(/[A-Za-z0-9çğıöşüÇĞİÖŞÜ_-]+/g) ?? [];

  // Priority 1: CamelCase/mixed-case (LustAndRunes, ProjectX), uppercase+digit (MT5, V7Project), or slug (android-remote)
  for (const token of tokens) {
    if (TITLE_STOPWORDS.has(token.toLowerCase())) {
      continue;
    }
    if (
      /[a-z][A-Z]/.test(token) ||
      /^(?:[A-Z]{2,}\d+|[A-Z]\d+[A-Za-z0-9]*)$/.test(token) ||
      ((token.includes("-") || token.includes("_")) && token.length >= 4)
    ) {
      return token;
    }
  }

  // Priority 2: First capitalized non-stopword token of length >= 4
  for (const token of tokens) {
    if (
      /^[A-ZÇĞİÖŞÜ]/.test(token) &&
      token.length >= 4 &&
      !TITLE_STOPWORDS.has(token.toLowerCase())
    ) {
      return token;
    }
  }

  // Priority 3: First meaningful non-stopword token of length >= 3
  for (const token of tokens) {
    if (
      token.length >= 3 &&
      !/^\d+$/.test(token) &&
      !TITLE_STOPWORDS.has(token.toLowerCase())
    ) {
      return token;
    }
  }

  return normalized.slice(0, 12).trim();
}

/**
 * Extracts normalized keywords and aliases from a conversation title for scored UIAutomation sidebar matching.
 */
export function extractConversationSearchNeedles(conversationTitle?: string): string[] {
  if (!conversationTitle) {
    return [];
  }

  let normalized = conversationTitle.replace(/\s+/g, " ").trim();
  if (normalized.endsWith("...")) {
    normalized = normalized.slice(0, -3).trim();
  }
  if (!normalized) {
    return [];
  }

  const needles: string[] = [];
  const seen = new Set<string>();
  const addTerm = (candidate?: string) => {
    if (needles.length >= 18) {
      return;
    }
    const clean = (candidate ?? "").replace(/\s+/g, " ").trim();
    if (!clean) {
      return;
    }
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      needles.push(clean);
    }
  };

  // 1. Domain alias rules (MT5/ProjectX, Expo Mobile, Initialize TypeScript, etc.)
  for (const rule of CONVERSATION_ALIAS_RULES) {
    if (rule.pattern.test(normalized)) {
      for (const alias of rule.aliases) {
        addTerm(alias);
      }
    }
  }

  // 2. High-signal extracted keyword
  const keyword = extractConversationKeyword(conversationTitle);
  if (keyword.length >= 2 && !TITLE_STOPWORDS.has(keyword.toLowerCase())) {
    addTerm(keyword);
  }

  // 3. Meaningful non-stopword tokens from the title
  const tokens = normalized.match(/[A-Za-z0-9çğıöşüÇĞİÖŞÜ_-]+/g) ?? [];
  for (const token of tokens) {
    if (needles.length >= 18) {
      break;
    }
    if (
      token.length >= 3 &&
      !/^\d+$/.test(token) &&
      !TITLE_STOPWORDS.has(token.toLowerCase())
    ) {
      addTerm(token);
    }
  }

  // 4. Exact short title match bonus when compact
  if (normalized.length >= 4 && normalized.length <= 48) {
    addTerm(normalized);
  }

  // 5. Fallback if every token was filtered out
  if (needles.length === 0) {
    addTerm(normalized.slice(0, 16).trim());
  }

  return needles;
}

async function runPowerShellScriptFile(
  script: string,
  options: {
    label: string;
    timeout: number;
    env?: NodeJS.ProcessEnv;
  },
): Promise<{ stdout: string; stderr: string }> {
  const tempFile = path.join(
    os.tmpdir(),
    `ag-bridge-${options.label}-${randomUUID()}.ps1`,
  );
  await writeFile(tempFile, `\uFEFF${script}`, "utf8");
  try {
    return await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-File", tempFile],
      {
        timeout: options.timeout,
        maxBuffer: 1024 * 1024,
        windowsHide: true,
        encoding: "utf8",
        env: options.env ?? process.env,
      },
    );
  } finally {
    await unlink(tempFile).catch(() => {});
  }
}

const WIN32_TYPE_DEFINITION = `
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class AntigravityWin32 {
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern bool IsWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool IsIconic(IntPtr hWnd);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetWindowTextLength(IntPtr hWnd);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool BringWindowToTop(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool SetCursorPos(int X, int Y);

    [DllImport("user32.dll")]
    public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);

    public static void ClickPoint(int x, int y) {
        SetCursorPos(x, y);
        mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero);
        mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
    }

    public sealed class WindowEntry {
        public long Hwnd;
        public int Pid;
        public string Title;
    }

    public static string ReadTitle(IntPtr hWnd) {
        int len = GetWindowTextLength(hWnd);
        if (len <= 0) return string.Empty;
        var sb = new StringBuilder(len + 1);
        GetWindowText(hWnd, sb, sb.Capacity);
        return sb.ToString().Trim();
    }

    public static List<WindowEntry> GetVisibleWindows() {
        var list = new List<WindowEntry>();
        EnumWindows((hWnd, lParam) => {
            if (!IsWindowVisible(hWnd)) return true;
            string title = ReadTitle(hWnd);
            if (string.IsNullOrWhiteSpace(title)) return true;
            uint pid = 0;
            GetWindowThreadProcessId(hWnd, out pid);
            list.Add(new WindowEntry {
                Hwnd = hWnd.ToInt64(),
                Pid = unchecked((int)pid),
                Title = title
            });
            return true;
        }, IntPtr.Zero);
        return list;
    }
}
`;

const LIST_WINDOWS_SCRIPT = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$excluded = @(${EXCLUDED_PROCESS_PS_ARRAY})
@(Get-Process | Where-Object {
    $_.MainWindowTitle -ne "" -and
    $_.ProcessName -ieq "Antigravity" -and
    ($excluded -notcontains $_.ProcessName.ToLowerInvariant())
} | Select-Object Id, ProcessName, MainWindowTitle) | ConvertTo-Json -Compress
`;

const TEST_IS_ANTIGRAVITY_PROC_PS = `
$excludedProcs = @(${EXCLUDED_PROCESS_PS_ARRAY})
function Test-IsAntigravityProcess {
    param([int]$PidVal)
    if ($PidVal -le 0) {
        return $false
    }
    $p = Get-Process -Id $PidVal -ErrorAction SilentlyContinue
    if ($null -eq $p) {
        return $false
    }
    $pname = ($p.ProcessName + '').Trim()
    if ([string]::IsNullOrWhiteSpace($pname)) {
        return $false
    }
    return ($pname -ieq 'Antigravity') -and ($excludedProcs -notcontains $pname.ToLowerInvariant())
}

function Resolve-SafeWindowTitle {
    param([IntPtr]$WindowHandle, [int]$PidVal, [string]$FallbackTitle)
    $t = ''
    if ($WindowHandle -ne [IntPtr]::Zero) {
        $t = ([AntigravityWin32]::ReadTitle($WindowHandle) + '').Trim()
    }
    if ([string]::IsNullOrWhiteSpace($t) -or $t.Equals('null', [System.StringComparison]::OrdinalIgnoreCase)) {
        if ($PidVal -gt 0) {
            $p = Get-Process -Id $PidVal -ErrorAction SilentlyContinue
            if ($null -ne $p) {
                $t = ($p.MainWindowTitle + '').Trim()
            }
        }
    }
    if ([string]::IsNullOrWhiteSpace($t) -or $t.Equals('null', [System.StringComparison]::OrdinalIgnoreCase)) {
        $t = ($FallbackTitle + '').Trim()
    }
    if ([string]::IsNullOrWhiteSpace($t) -or $t.Equals('null', [System.StringComparison]::OrdinalIgnoreCase)) {
        return 'Antigravity'
    }
    return $t
}
`;

const FIND_AND_CLICK_SIDEBAR_PS = `
function Invoke-ClickSidebarConversation {
    param([IntPtr]$WindowHandle, [string[]]$Needles)
    if ($WindowHandle -eq [IntPtr]::Zero -or $null -eq $Needles -or $Needles.Count -eq 0) {
        return @{ clicked = $false; matchedElement = $null; score = 0 }
    }
    try {
        Add-Type -AssemblyName WindowsBase
        Add-Type -AssemblyName UIAutomationClient
        Add-Type -AssemblyName UIAutomationTypes

        $root = [System.Windows.Automation.AutomationElement]::FromHandle($WindowHandle)
        if ($null -eq $root) {
            return @{ clicked = $false; matchedElement = $null; score = 0 }
        }

        $winRect = $root.Current.BoundingRectangle
        if ($winRect.IsEmpty -or [double]::IsInfinity($winRect.Left) -or [double]::IsInfinity($winRect.Width) -or $winRect.Width -le 0) {
            return @{ clicked = $false; matchedElement = $null; score = 0 }
        }

        $sidebarMaxX = $winRect.Left + [Math]::Min(480.0, [Math]::Max(320.0, $winRect.Width * 0.38))
        $titleBarMaxY = $winRect.Top + 38.0

        $elements = $root.FindAll(
            [System.Windows.Automation.TreeScope]::Descendants,
            [System.Windows.Automation.Condition]::TrueCondition
        )

        $bestScore = 0
        $bestCharWeight = 0
        $bestArea = [double]::MaxValue
        $bestCx = 0
        $bestCy = 0
        $bestName = $null

        foreach ($el in $elements) {
            $elName = ($el.Current.Name + '').Trim()
            if ([string]::IsNullOrWhiteSpace($elName)) {
                continue
            }
            if ($el.Current.IsOffscreen) {
                continue
            }
            $rect = $el.Current.BoundingRectangle
            if ($rect.IsEmpty -or
                [double]::IsInfinity($rect.Left) -or
                [double]::IsInfinity($rect.Top) -or
                [double]::IsInfinity($rect.Width) -or
                [double]::IsInfinity($rect.Height) -or
                $rect.Width -le 0 -or
                $rect.Height -le 0 -or
                $rect.Height -gt 140 -or
                $rect.Top -lt $titleBarMaxY) {
                continue
            }

            $midX = $rect.Left + ($rect.Width / 2.0)
            if ($rect.Left -ge $sidebarMaxX -or $midX -ge $sidebarMaxX) {
                continue
            }

            $score = 0
            $charWeight = 0
            foreach ($needle in $Needles) {
                if ([string]::IsNullOrWhiteSpace($needle)) {
                    continue
                }
                if (Test-TitleMatch -Candidate $elName -Needle $needle) {
                    $score++
                    $charWeight += $needle.Length
                }
            }

            if ($score -le 0) {
                continue
            }

            $area = $rect.Width * $rect.Height
            if ($score -gt $bestScore -or
                ($score -eq $bestScore -and $charWeight -gt $bestCharWeight) -or
                ($score -eq $bestScore -and $charWeight -eq $bestCharWeight -and $area -lt $bestArea)) {
                $bestScore = $score
                $bestCharWeight = $charWeight
                $bestArea = $area
                $bestCx = [int][Math]::Round($midX)
                $bestCy = [int][Math]::Round($rect.Top + ($rect.Height / 2.0))
                $bestName = $elName
            }
        }

        if ($bestScore -gt 0 -and $null -ne $bestName) {
            [AntigravityWin32]::ClickPoint($bestCx, $bestCy)
            Start-Sleep -Milliseconds 500
            return @{ clicked = $true; matchedElement = $bestName; score = $bestScore }
        }
    } catch {
        # Ignore UIAutomation failures and fall back gracefully
    }
    return @{ clicked = $false; matchedElement = $null; score = 0 }
}
`;

const DISPATCH_WINDOW_SCRIPT = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @'
${WIN32_TYPE_DEFINITION}
'@
${TEST_IS_ANTIGRAVITY_PROC_PS}

function Test-TitleMatch {
    param([string]$Candidate, [string]$Needle)
    if ([string]::IsNullOrWhiteSpace($Candidate) -or [string]::IsNullOrWhiteSpace($Needle)) {
        return $false
    }
    $normCandidate = ($Candidate -replace '\\s+', ' ').Trim()
    return $normCandidate.IndexOf($Needle, [System.StringComparison]::OrdinalIgnoreCase) -ge 0
}

${FIND_AND_CLICK_SIDEBAR_PS}

$attachments = @()
$attachmentsB64 = ($env:AG_DISPATCH_ATTACHMENTS_B64 + '').Trim()
if (-not [string]::IsNullOrWhiteSpace($attachmentsB64)) {
    try {
        $attJson = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($attachmentsB64))
        $parsedAtt = $attJson | ConvertFrom-Json
        if ($null -ne $parsedAtt) {
            if ($parsedAtt -is [System.Array]) {
                $attachments = @($parsedAtt)
            } else {
                $attachments = @($parsedAtt)
            }
        }
    } catch {}
}

$instructionB64 = ($env:AG_DISPATCH_INSTRUCTION_B64 + '').Trim()
$text = ''
if (-not [string]::IsNullOrWhiteSpace($instructionB64)) {
    $text = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($instructionB64))
}

if ([string]::IsNullOrWhiteSpace($text) -and $attachments.Count -eq 0) {
    @{ ok = $false; error = 'Instruction and attachments are both empty' } | ConvertTo-Json -Compress
    exit 0
}

$keyword = ''
$keywordB64 = ($env:AG_DISPATCH_CONV_KEYWORD_B64 + '').Trim()
if (-not [string]::IsNullOrWhiteSpace($keywordB64)) {
    $keyword = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($keywordB64)).Trim()
}

$targetHwndStr = ($env:AG_DISPATCH_HWND + '').Trim()
$targetPidStr = ($env:AG_DISPATCH_PID + '').Trim()
$targetTitle = ($env:AG_DISPATCH_TITLE + '').Trim()

[long]$targetHwnd = 0
$hasHwnd = [long]::TryParse($targetHwndStr, [ref]$targetHwnd) -and ($targetHwnd -gt 0)

[int]$targetPid = 0
$hasPid = [int]::TryParse($targetPidStr, [ref]$targetPid) -and ($targetPid -gt 0)

$hwnd = [IntPtr]::Zero
[int]$resolvedPid = 0
$resolvedTitle = ''

if ($hasHwnd) {
    $ptr = [IntPtr]::new($targetHwnd)
    if ([AntigravityWin32]::IsWindow($ptr) -and [AntigravityWin32]::IsWindowVisible($ptr)) {
        [uint32]$foundPid = 0
        [void][AntigravityWin32]::GetWindowThreadProcessId($ptr, [ref]$foundPid)
        if (Test-IsAntigravityProcess -PidVal ([int]$foundPid)) {
            $hwnd = $ptr
            $resolvedPid = [int]$foundPid
            $resolvedTitle = [AntigravityWin32]::ReadTitle($ptr)
        }
    }
}

if ($hwnd -eq [IntPtr]::Zero -and $hasPid -and (Test-IsAntigravityProcess -PidVal $targetPid)) {
    $proc = Get-Process -Id $targetPid -ErrorAction SilentlyContinue
    if ($null -ne $proc -and $proc.MainWindowHandle -ne [IntPtr]::Zero) {
        $mainTitle = ($proc.MainWindowTitle + '').Trim()
        if ([string]::IsNullOrWhiteSpace($targetTitle) -or $mainTitle.IndexOf($targetTitle, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) {
            $hwnd = $proc.MainWindowHandle
            $resolvedPid = [int]$proc.Id
            $resolvedTitle = $mainTitle
        }
    }
}

if ($hwnd -eq [IntPtr]::Zero) {
    $windows = @([AntigravityWin32]::GetVisibleWindows() | Where-Object { Test-IsAntigravityProcess -PidVal ([int]$_.Pid) })
    $matched = $null

    if ($hasPid -and -not [string]::IsNullOrWhiteSpace($targetTitle)) {
        $matched = $windows | Where-Object {
            $_.Pid -eq $targetPid -and $_.Title.Equals($targetTitle, [System.StringComparison]::OrdinalIgnoreCase)
        } | Select-Object -First 1
        if ($null -eq $matched) {
            $matched = $windows | Where-Object {
                $_.Pid -eq $targetPid -and $_.Title.IndexOf($targetTitle, [System.StringComparison]::OrdinalIgnoreCase) -ge 0
            } | Select-Object -First 1
        }
    }

    if ($null -eq $matched -and -not [string]::IsNullOrWhiteSpace($targetTitle)) {
        $matched = $windows | Where-Object {
            $_.Title.Equals($targetTitle, [System.StringComparison]::OrdinalIgnoreCase)
        } | Select-Object -First 1
        if ($null -eq $matched) {
            $matched = $windows | Where-Object {
                $_.Title.IndexOf($targetTitle, [System.StringComparison]::OrdinalIgnoreCase) -ge 0
            } | Select-Object -First 1
        }
    }

    if ($null -eq $matched -and $hasPid) {
        $matched = $windows | Where-Object { $_.Pid -eq $targetPid } | Select-Object -First 1
    }

    if ($null -ne $matched) {
        $hwnd = [IntPtr]::new([long]$matched.Hwnd)
        $resolvedPid = [int]$matched.Pid
        $resolvedTitle = [string]$matched.Title
    }
}

if ($hwnd -eq [IntPtr]::Zero) {
    @{ ok = $false; error = 'Target Antigravity window not found' } | ConvertTo-Json -Compress
    exit 0
}

if ([AntigravityWin32]::IsIconic($hwnd)) {
    [void][AntigravityWin32]::ShowWindow($hwnd, 9)
}
$wshell = New-Object -ComObject WScript.Shell
$activated = $false
if ($resolvedPid -gt 0) {
    $activated = [bool]$wshell.AppActivate($resolvedPid)
}
if (-not $activated -and -not [string]::IsNullOrWhiteSpace($resolvedTitle)) {
    $activated = [bool]$wshell.AppActivate($resolvedTitle)
}
[void][AntigravityWin32]::BringWindowToTop($hwnd)
$fgOk = [bool][AntigravityWin32]::SetForegroundWindow($hwnd)
Start-Sleep -Milliseconds 150

$currentTitle = Resolve-SafeWindowTitle -WindowHandle $hwnd -PidVal $resolvedPid -FallbackTitle $resolvedTitle

$dispatchNeedles = @()
$dispatchNeedlesB64 = ($env:AG_SWITCH_NEEDLES_B64 + '').Trim()
if (-not [string]::IsNullOrWhiteSpace($dispatchNeedlesB64)) {
    try {
        $needlesJson = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($dispatchNeedlesB64))
        $parsedNeedles = $needlesJson | ConvertFrom-Json
        if ($parsedNeedles -is [System.Array]) {
            foreach ($n in $parsedNeedles) {
                $s = ($n + '').Trim()
                if (-not [string]::IsNullOrWhiteSpace($s)) {
                    $dispatchNeedles += $s
                }
            }
        } elseif ($null -ne $parsedNeedles) {
            $s = ($parsedNeedles + '').Trim()
            if (-not [string]::IsNullOrWhiteSpace($s)) {
                $dispatchNeedles += $s
            }
        }
    } catch {
        $dispatchNeedles = @()
    }
}
if ($dispatchNeedles.Count -eq 0 -and -not [string]::IsNullOrWhiteSpace($keyword)) {
    $dispatchNeedles = @($keyword)
}

if ($dispatchNeedles.Count -gt 0) {
    $titleMatchesAny = $false
    foreach ($n in $dispatchNeedles) {
        if (Test-TitleMatch -Candidate $currentTitle -Needle $n) {
            $titleMatchesAny = $true
            break
        }
    }
    if (-not $titleMatchesAny) {
        $sidebarClick = Invoke-ClickSidebarConversation -WindowHandle $hwnd -Needles $dispatchNeedles
        $currentTitle = Resolve-SafeWindowTitle -WindowHandle $hwnd -PidVal $resolvedPid -FallbackTitle $resolvedTitle
        foreach ($n in $dispatchNeedles) {
            if (Test-TitleMatch -Candidate $currentTitle -Needle $n) {
                $titleMatchesAny = $true
                break
            }
        }
        if (-not $titleMatchesAny -and -not $sidebarClick.clicked) {
            @{
                ok = $false
                code = 'CONVERSATION_MISMATCH'
                activeWindowTitle = $currentTitle
                keyword = if ([string]::IsNullOrWhiteSpace($keyword)) { $dispatchNeedles[0] } else { $keyword }
            } | ConvertTo-Json -Compress
            exit 0
        }
    }
}

if ($attachments.Count -gt 0) {
    Add-Type -AssemblyName System.Drawing
    Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
    try {
        $rootEl = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
        if ($null -ne $rootEl) {
            $wr = $rootEl.Current.BoundingRectangle
            $minComposerY = $wr.Bottom - 300.0
            $allEls = $rootEl.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
            $bestEditor = $null
            $bestEditorTop = -1.0
            foreach ($el in $allEls) {
                try {
                    if ($el.Current.IsOffscreen -or -not $el.Current.IsEnabled -or -not $el.Current.IsKeyboardFocusable) { continue }
                    $ct = $el.Current.ControlType.ProgrammaticName
                    if ($ct -notin @('ControlType.Edit', 'ControlType.Document')) { continue }
                    $er = $el.Current.BoundingRectangle
                    if ($er.IsEmpty -or $er.Top -lt $minComposerY) { continue }
                    if ($er.Top -gt $bestEditorTop) {
                        $bestEditorTop = $er.Top
                        $bestEditor = $el
                    }
                } catch {}
            }
            if ($null -ne $bestEditor) {
                $bestEditor.SetFocus()
                Start-Sleep -Milliseconds 120
            }
        }
    } catch {}

    foreach ($att in $attachments) {
        $attPath = ($att.path + '').Trim()
        $attMime = ($att.mimeType + '').Trim().ToLowerInvariant()
        if ([string]::IsNullOrWhiteSpace($attPath) -or -not (Test-Path -LiteralPath $attPath)) { continue }

        if ($attMime.StartsWith('image/')) {
            $fs = $null
            $img = $null
            try {
                $fs = [System.IO.File]::OpenRead($attPath)
                $img = [System.Drawing.Image]::FromStream($fs)
                [System.Windows.Forms.Clipboard]::SetImage($img)
                Start-Sleep -Milliseconds 180
                [System.Windows.Forms.SendKeys]::SendWait('^v')
                Start-Sleep -Milliseconds 480
            } finally {
                if ($null -ne $img) { $img.Dispose() }
                if ($null -ne $fs) { $fs.Dispose() }
            }
        } else {
            $dropList = New-Object System.Collections.Specialized.StringCollection
            [void]$dropList.Add($attPath)
            [System.Windows.Forms.Clipboard]::SetFileDropList($dropList)
            Start-Sleep -Milliseconds 180
            [System.Windows.Forms.SendKeys]::SendWait('^v')
            Start-Sleep -Milliseconds 450
        }
    }
}

if (-not [string]::IsNullOrWhiteSpace($text)) {
    [System.Windows.Forms.Clipboard]::SetText($text)
    Start-Sleep -Milliseconds 300
    [System.Windows.Forms.SendKeys]::SendWait('^v')
    Start-Sleep -Milliseconds 250
} else {
    Start-Sleep -Milliseconds 200
}
[System.Windows.Forms.SendKeys]::SendWait('{ENTER}')

$finalTitle = Resolve-SafeWindowTitle -WindowHandle $hwnd -PidVal $resolvedPid -FallbackTitle $currentTitle

@{
    ok = $true
    focusedWindow = $finalTitle
    processId = $resolvedPid
    hwnd = $hwnd.ToInt64().ToString()
    appActivated = [bool]$activated
    setForeground = [bool]$fgOk
} | ConvertTo-Json -Compress
`;

const SWITCH_CONVERSATION_SCRIPT = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
${WIN32_TYPE_DEFINITION}
'@
${TEST_IS_ANTIGRAVITY_PROC_PS}

function Test-TitleMatch {
    param([string]$Candidate, [string]$Needle)
    if ([string]::IsNullOrWhiteSpace($Candidate) -or [string]::IsNullOrWhiteSpace($Needle)) {
        return $false
    }
    $normCandidate = ($Candidate -replace '\\s+', ' ').Trim()
    return $normCandidate.IndexOf($Needle, [System.StringComparison]::OrdinalIgnoreCase) -ge 0
}

${FIND_AND_CLICK_SIDEBAR_PS}

$needles = @()
$needlesB64 = ($env:AG_SWITCH_NEEDLES_B64 + '').Trim()
if (-not [string]::IsNullOrWhiteSpace($needlesB64)) {
    try {
        $needlesJson = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($needlesB64))
        $parsedNeedles = $needlesJson | ConvertFrom-Json
        if ($parsedNeedles -is [System.Array]) {
            foreach ($n in $parsedNeedles) {
                $s = ($n + '').Trim()
                if (-not [string]::IsNullOrWhiteSpace($s)) {
                    $needles += $s
                }
            }
        } elseif ($null -ne $parsedNeedles) {
            $s = ($parsedNeedles + '').Trim()
            if (-not [string]::IsNullOrWhiteSpace($s)) {
                $needles += $s
            }
        }
    } catch {
        $needles = @()
    }
}

$primaryKeyword = ($env:AG_SWITCH_KEYWORD + '').Trim()
if ($needles.Count -eq 0 -and -not [string]::IsNullOrWhiteSpace($primaryKeyword)) {
    $needles = @($primaryKeyword)
}

if ($needles.Count -eq 0) {
    @{ ok = $false; switched = $false; activeWindowTitle = 'Antigravity'; error = 'Conversation search keyword is empty' } | ConvertTo-Json -Compress
    exit 0
}

$targetHwndStr = ($env:AG_DISPATCH_HWND + '').Trim()
$targetPidStr = ($env:AG_DISPATCH_PID + '').Trim()
$targetTitle = ($env:AG_DISPATCH_TITLE + '').Trim()

[long]$targetHwnd = 0
$hasHwnd = [long]::TryParse($targetHwndStr, [ref]$targetHwnd) -and ($targetHwnd -gt 0)

[int]$targetPid = 0
$hasPid = [int]::TryParse($targetPidStr, [ref]$targetPid) -and ($targetPid -gt 0)

$hwnd = [IntPtr]::Zero
[int]$resolvedPid = 0
$resolvedTitle = ''

if ($hasHwnd) {
    $ptr = [IntPtr]::new($targetHwnd)
    if ([AntigravityWin32]::IsWindow($ptr) -and [AntigravityWin32]::IsWindowVisible($ptr)) {
        [uint32]$foundPid = 0
        [void][AntigravityWin32]::GetWindowThreadProcessId($ptr, [ref]$foundPid)
        if (Test-IsAntigravityProcess -PidVal ([int]$foundPid)) {
            $hwnd = $ptr
            $resolvedPid = [int]$foundPid
            $resolvedTitle = [AntigravityWin32]::ReadTitle($ptr)
        }
    }
}

if ($hwnd -eq [IntPtr]::Zero -and $hasPid -and (Test-IsAntigravityProcess -PidVal $targetPid)) {
    $proc = Get-Process -Id $targetPid -ErrorAction SilentlyContinue
    if ($null -ne $proc -and $proc.MainWindowHandle -ne [IntPtr]::Zero) {
        $hwnd = $proc.MainWindowHandle
        $resolvedPid = [int]$proc.Id
        $resolvedTitle = ($proc.MainWindowTitle + '').Trim()
    }
}

if ($hwnd -eq [IntPtr]::Zero) {
    $procFallback = Get-Process | Where-Object {
        $_.MainWindowTitle -ne "" -and
        $_.MainWindowHandle -ne [IntPtr]::Zero -and
        $_.ProcessName -ieq "Antigravity" -and
        ($excludedProcs -notcontains $_.ProcessName.ToLowerInvariant())
    } | Select-Object -First 1
    if ($null -ne $procFallback) {
        $hwnd = $procFallback.MainWindowHandle
        $resolvedPid = [int]$procFallback.Id
        $resolvedTitle = ($procFallback.MainWindowTitle + '').Trim()
    }
}

if ($hwnd -eq [IntPtr]::Zero) {
    $windows = @([AntigravityWin32]::GetVisibleWindows() | Where-Object { Test-IsAntigravityProcess -PidVal ([int]$_.Pid) })
    $matched = $null
    if ($hasPid) {
        $matched = $windows | Where-Object { $_.Pid -eq $targetPid } | Select-Object -First 1
    }
    if ($null -eq $matched -and -not [string]::IsNullOrWhiteSpace($targetTitle)) {
        $matched = $windows | Where-Object {
            $_.Title.IndexOf($targetTitle, [System.StringComparison]::OrdinalIgnoreCase) -ge 0
        } | Select-Object -First 1
    }
    if ($null -eq $matched) {
        $matched = $windows | Select-Object -First 1
    }
    if ($null -ne $matched) {
        $hwnd = [IntPtr]::new([long]$matched.Hwnd)
        $resolvedPid = [int]$matched.Pid
        $resolvedTitle = [string]$matched.Title
    }
}

if ($hwnd -eq [IntPtr]::Zero) {
    @{
        ok = $false
        code = 'WINDOW_NOT_FOUND'
        activeWindowTitle = if ([string]::IsNullOrWhiteSpace($targetTitle)) { 'Antigravity' } else { $targetTitle }
        switched = $false
        error = 'Target Antigravity window not found'
    } | ConvertTo-Json -Compress
    exit 0
}

if ([AntigravityWin32]::IsIconic($hwnd)) {
    [void][AntigravityWin32]::ShowWindow($hwnd, 9)
}
$wshell = New-Object -ComObject WScript.Shell
$activated = $false
if ($resolvedPid -gt 0) {
    $activated = [bool]$wshell.AppActivate($resolvedPid)
}
if (-not $activated -and -not [string]::IsNullOrWhiteSpace($resolvedTitle)) {
    $activated = [bool]$wshell.AppActivate($resolvedTitle)
}
[void][AntigravityWin32]::BringWindowToTop($hwnd)
[void][AntigravityWin32]::SetForegroundWindow($hwnd)
Start-Sleep -Milliseconds 150

$clickOutcome = Invoke-ClickSidebarConversation -WindowHandle $hwnd -Needles $needles

$activeTitle = Resolve-SafeWindowTitle -WindowHandle $hwnd -PidVal $resolvedPid -FallbackTitle $resolvedTitle

if ($clickOutcome.clicked) {
    @{
        ok = $true
        activeWindowTitle = $activeTitle
        processId = $resolvedPid
        hwnd = $hwnd.ToInt64().ToString()
        switched = $true
        matchedElement = $clickOutcome.matchedElement
        score = [int]$clickOutcome.score
        keyword = $primaryKeyword
    } | ConvertTo-Json -Compress
    exit 0
}

$titleMatches = $false
foreach ($needle in $needles) {
    if (Test-TitleMatch -Candidate $activeTitle -Needle $needle) {
        $titleMatches = $true
        break
    }
}

if ($titleMatches) {
    @{
        ok = $true
        activeWindowTitle = $activeTitle
        processId = $resolvedPid
        hwnd = $hwnd.ToInt64().ToString()
        switched = $false
        alreadyActive = $true
        keyword = $primaryKeyword
    } | ConvertTo-Json -Compress
    exit 0
}

@{
    ok = $false
    activeWindowTitle = $activeTitle
    processId = $resolvedPid
    hwnd = $hwnd.ToInt64().ToString()
    switched = $false
    keyword = $primaryKeyword
    error = 'Matching conversation item not found in sidebar'
} | ConvertTo-Json -Compress
`;

/**
 * Lists visible Antigravity desktop windows on Windows.
 */
export async function listAntigravityWindows(): Promise<AntigravityWindowInfo[]> {
  if (process.platform !== "win32") {
    return [];
  }

  try {
    const { stdout, stderr } = await runPowerShellScriptFile(LIST_WINDOWS_SCRIPT, {
      label: "list-windows",
      timeout: 10_000,
    });

    if (stderr && stderr.trim()) {
      console.error("[bridge] listAntigravityWindows PowerShell stderr:", stderr.trim());
    }

    const rawText = stdout.trim();
    if (!rawText) {
      return [];
    }

    const parsed: unknown = JSON.parse(rawText);
    const rawList: unknown[] = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === "object"
        ? [parsed]
        : [];

    const normalized: AntigravityWindowInfo[] = [];

    for (const entry of rawList) {
      if (!entry || typeof entry !== "object") continue;
      const item = entry as Record<string, unknown>;
      const title =
        typeof item.MainWindowTitle === "string"
          ? item.MainWindowTitle.trim()
          : "";
      if (!title) continue;

      const idNum = Number(item.Id);
      if (!Number.isFinite(idNum) || idNum <= 0) continue;

      const processName =
        typeof item.ProcessName === "string" ? item.ProcessName.trim() : "";
      if (!isAllowedAntigravityProcess(processName)) continue;

      normalized.push({
        id: String(idNum),
        title,
        processId: idNum,
        processName,
      });
    }

    normalized.sort((a, b) => a.title.localeCompare(b.title));

    return normalized;
  } catch (error) {
    const err = error as { stdout?: unknown; stderr?: unknown; message?: string };
    console.error("[bridge] Failed to list Antigravity windows:", err.message || error);
    if (typeof err.stderr === "string" && err.stderr.trim()) {
      console.error("[bridge] PowerShell stderr:", err.stderr.trim());
    }
    return [];
  }
}

/**
 * Focuses the target Antigravity window on Windows, verifies/switches conversation if provided,
 * pastes instruction via clipboard, and presses Enter.
 */
export async function dispatchToAntigravityWindow(
  target: WindowDispatchTarget,
  instruction: string,
): Promise<WindowDispatchOutcome> {
  if (process.platform !== "win32") {
    return {
      dispatchedToWindow: false,
      focusedWindow: null,
      error: "Window automation is only supported on Windows.",
    };
  }

  const extractedKeyword = extractConversationKeyword(target.conversationTitle);
  const dispatchNeedles = extractConversationSearchNeedles(target.conversationTitle);

  const attachments = Array.isArray(target.attachments) ? target.attachments : [];

  console.log("[bridge] Dispatching to window:", {
    processId: target.processId ?? null,
    windowTitle: target.windowTitle ?? null,
    hwnd: target.hwnd ?? null,
    conversationId: target.conversationId ?? null,
    conversationTitle: target.conversationTitle ?? null,
    extractedKeyword: extractedKeyword || null,
    dispatchNeedles,
    instructionLength: instruction.length,
    attachmentCount: attachments.length,
  });

  return serializeUiaTask("dispatch-window", async () => {
    try {
    const { stdout, stderr } = await runPowerShellScriptFile(DISPATCH_WINDOW_SCRIPT, {
      label: "dispatch",
      timeout: attachments.length > 0 ? 25_000 : 18_000,
      env: {
        ...process.env,
        AG_DISPATCH_INSTRUCTION_B64: instruction
          ? Buffer.from(instruction, "utf8").toString("base64")
          : "",
        AG_DISPATCH_ATTACHMENTS_B64:
          attachments.length > 0
            ? Buffer.from(JSON.stringify(attachments), "utf8").toString("base64")
            : "",
        AG_DISPATCH_CONV_KEYWORD_B64: extractedKeyword
          ? Buffer.from(extractedKeyword, "utf8").toString("base64")
          : "",
        AG_SWITCH_NEEDLES_B64:
          dispatchNeedles.length > 0
            ? Buffer.from(JSON.stringify(dispatchNeedles), "utf8").toString("base64")
            : "",
        AG_DISPATCH_HWND: target.hwnd?.trim() ?? "",
        AG_DISPATCH_PID:
          typeof target.processId === "number" && target.processId > 0
            ? String(target.processId)
            : "",
        AG_DISPATCH_TITLE: target.windowTitle?.trim() ?? "",
      },
    });

    if (stdout && stdout.trim()) {
      console.log("[bridge] Window dispatch PowerShell stdout:", stdout.trim());
    }
    if (stderr && stderr.trim()) {
      console.error("[bridge] Window dispatch PowerShell stderr:", stderr.trim());
    }

    const parsed = JSON.parse(stdout.trim()) as {
      ok?: boolean;
      code?: string;
      activeWindowTitle?: string;
      keyword?: string;
      focusedWindow?: string;
      processId?: number;
      hwnd?: string;
      error?: string;
    };

    if (!parsed.ok) {
      if (parsed.code === "CONVERSATION_MISMATCH") {
        return {
          dispatchedToWindow: false,
          focusedWindow: null,
          code: "CONVERSATION_MISMATCH",
          activeWindowTitle: sanitizeWindowTitle(parsed.activeWindowTitle, target.windowTitle),
          keyword: parsed.keyword?.trim() || extractedKeyword,
          error: "CONVERSATION_MISMATCH",
        };
      }

      return {
        dispatchedToWindow: false,
        focusedWindow: null,
        error: parsed.error || "Target window dispatch failed.",
      };
    }

    return {
      dispatchedToWindow: true,
      focusedWindow: sanitizeWindowTitle(parsed.focusedWindow, target.windowTitle),
      processId:
        typeof parsed.processId === "number" ? parsed.processId : target.processId,
      hwnd: parsed.hwnd || target.hwnd,
    };
  } catch (error) {
    const err = error as { stdout?: unknown; stderr?: unknown; message?: string };
    const message =
      error instanceof Error ? error.message : "PowerShell dispatch failed";
    console.error("[bridge] Failed to dispatch instruction to window:", message);
    if (typeof err.stdout === "string" && err.stdout.trim()) {
      console.error("[bridge] PowerShell stdout:", err.stdout.trim());
    }
    if (typeof err.stderr === "string" && err.stderr.trim()) {
      console.error("[bridge] PowerShell stderr:", err.stderr.trim());
    }
      return {
        dispatchedToWindow: false,
        focusedWindow: null,
        executionFailed: true,
        error: message,
      };
    }
  }, attachments.length > 0 ? 28_000 : 22_000);
}

/**
 * Focuses the target Antigravity window and clicks the matching conversation in the left sidebar.
 */
export async function switchAntigravityConversation(
  target: SwitchConversationTarget,
): Promise<SwitchConversationOutcome> {
  if (process.platform !== "win32") {
    return {
      ok: false,
      activeWindowTitle: sanitizeWindowTitle(target.windowTitle),
      switched: false,
      error: "Window automation is only supported on Windows.",
    };
  }

  const needles = extractConversationSearchNeedles(target.conversationTitle);
  const keyword = extractConversationKeyword(target.conversationTitle);

  if (needles.length === 0) {
    return {
      ok: false,
      activeWindowTitle: sanitizeWindowTitle(target.windowTitle),
      switched: false,
      error: "conversationTitle is empty.",
    };
  }

  console.log("[bridge] Switching remote conversation:", {
    processId: target.processId ?? null,
    hwnd: target.hwnd ?? null,
    windowTitle: target.windowTitle ?? null,
    conversationTitle: target.conversationTitle,
    needles,
    keyword: keyword || null,
  });

  return serializeUiaTask("switch-conversation", async () => {
    try {
    const { stdout, stderr } = await runPowerShellScriptFile(SWITCH_CONVERSATION_SCRIPT, {
      label: "switch-conv",
      timeout: 15_000,
      env: {
        ...process.env,
        AG_SWITCH_NEEDLES_B64: Buffer.from(JSON.stringify(needles), "utf8").toString("base64"),
        AG_SWITCH_KEYWORD: keyword || needles[0],
        AG_DISPATCH_HWND: target.hwnd?.trim() ?? "",
        AG_DISPATCH_PID:
          typeof target.processId === "number" && target.processId > 0
            ? String(target.processId)
            : "",
        AG_DISPATCH_TITLE: target.windowTitle?.trim() ?? "",
      },
    });

    if (stdout && stdout.trim()) {
      console.log("[bridge] Conversation switch PowerShell stdout:", stdout.trim());
    }
    if (stderr && stderr.trim()) {
      console.error("[bridge] Conversation switch PowerShell stderr:", stderr.trim());
    }

    const parsed = JSON.parse(stdout.trim()) as {
      ok?: boolean;
      code?: string;
      activeWindowTitle?: string | null;
      processId?: number;
      hwnd?: string;
      switched?: boolean;
      alreadyActive?: boolean;
      matchedElement?: string;
      score?: number;
      keyword?: string;
      error?: string;
    };

    const activeWindowTitle = sanitizeWindowTitle(
      parsed.activeWindowTitle,
      target.windowTitle,
    );

    return {
      ok: Boolean(parsed.ok),
      activeWindowTitle,
      processId:
        typeof parsed.processId === "number" ? parsed.processId : target.processId,
      hwnd: parsed.hwnd || target.hwnd,
      switched: Boolean(parsed.switched),
      alreadyActive: Boolean(parsed.alreadyActive),
      windowNotFound: parsed.code === "WINDOW_NOT_FOUND",
      matchedElement:
        typeof parsed.matchedElement === "string" ? parsed.matchedElement.trim() : undefined,
      score: typeof parsed.score === "number" ? parsed.score : undefined,
      keyword:
        typeof parsed.keyword === "string" && parsed.keyword.trim()
          ? parsed.keyword.trim()
          : keyword || undefined,
      error:
        typeof parsed.error === "string" && parsed.error.trim()
          ? parsed.error.trim()
          : undefined,
    };
  } catch (error) {
    const err = error as { stdout?: unknown; stderr?: unknown; message?: string };
    const message =
      error instanceof Error ? error.message : "PowerShell conversation switch failed";
    console.error("[bridge] Failed to switch Antigravity conversation:", message);
    if (typeof err.stdout === "string" && err.stdout.trim()) {
      console.error("[bridge] PowerShell stdout:", err.stdout.trim());
    }
    if (typeof err.stderr === "string" && err.stderr.trim()) {
      console.error("[bridge] PowerShell stderr:", err.stderr.trim());
    }
      return {
        ok: false,
        activeWindowTitle: sanitizeWindowTitle(target.windowTitle),
        switched: false,
        keyword: keyword || undefined,
        executionFailed: true,
        error: message,
      };
    }
  }, 18_000);
}
