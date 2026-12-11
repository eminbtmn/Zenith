import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { serializeUiaTask } from "./uia-queue.js";
import { EXCLUDED_PROCESS_NAMES } from "./windows.js";

const execFileAsync = promisify(execFile);

export interface ApprovalActionItem {
  id: string;
  label: string;
  style: "primary" | "secondary" | "danger";
}

export interface PendingApprovalState {
  hasPending: boolean;
  title?: string;
  commandPreview?: string;
  actions: ApprovalActionItem[];
}

export type PermissionMode = "Request Review" | "Default" | "Auto" | "Turbo";

export const PERMISSION_MODES: readonly PermissionMode[] = [
  "Request Review",
  "Default",
  "Auto",
  "Turbo",
];

export const DEFAULT_COMPOSER_MODELS: readonly string[] = [
  "Gemini 4 Neon High",
  "Gemini 4 Neon Flash",
  "Gemini 3.1 Pro",
  "Claude Sonnet 4.5",
  "GPT-5",
];

export interface ComposerState {
  currentModel: string;
  availableModels: string[];
  permissionMode: PermissionMode;
  availableModes: PermissionMode[];
  detectedFromWindow: boolean;
}

export interface ApprovalActionOutcome {
  ok: boolean;
  clickedLabel?: string;
  error?: string;
  pendingApproval: PendingApprovalState;
}

export interface ComposerMutationOutcome {
  ok: boolean;
  state: ComposerState;
  error?: string;
}

const EXCLUDED_PROCESS_PS_ARRAY = Array.from(EXCLUDED_PROCESS_NAMES)
  .map((name) => `'${name}'`)
  .join(",");

const PENDING_APPROVAL_TTL_MS = 2_500;
const COMPOSER_STATE_TTL_MS = 3_000;

let cachedApprovalEntry: {
  key: string;
  expiresAt: number;
  state: PendingApprovalState;
} | null = null;
const pendingApprovalInFlight = new Map<string, Promise<PendingApprovalState>>();

let lastConfirmedComposerState: ComposerState = {
  currentModel: DEFAULT_COMPOSER_MODELS[0],
  availableModels: [...DEFAULT_COMPOSER_MODELS],
  permissionMode: "Default",
  availableModes: [...PERMISSION_MODES],
  detectedFromWindow: false,
};
let cachedComposerEntry: {
  key: string;
  expiresAt: number;
  state: ComposerState;
} | null = null;

async function runUiaPowerShellScript(
  script: string,
  options: {
    label: string;
    timeout: number;
    env?: NodeJS.ProcessEnv;
  },
): Promise<{ stdout: string; stderr: string }> {
  const tempFile = path.join(
    os.tmpdir(),
    `ag-uia-${options.label}-${randomUUID()}.ps1`,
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

const UIA_SHARED_PREAMBLE = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName WindowsBase
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class AntigravityUiaWin32 {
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
"@ -Language CSharp

$excludedProcs = @(${EXCLUDED_PROCESS_PS_ARRAY})
function Resolve-AntigravityTargetWindow {
    param([string]$PidRaw)
    $pidVal = 0
    [void][int]::TryParse(($PidRaw + '').Trim(), [ref]$pidVal)
    $targetHwnd = [IntPtr]::Zero

    if ($pidVal -gt 0) {
        $p = Get-Process -Id $pidVal -ErrorAction SilentlyContinue
        if ($null -ne $p -and ($p.ProcessName -ieq 'Antigravity') -and ($excludedProcs -notcontains $p.ProcessName.ToLowerInvariant())) {
            if ($p.MainWindowHandle -ne [IntPtr]::Zero -and [AntigravityUiaWin32]::IsWindow($p.MainWindowHandle)) {
                return $p.MainWindowHandle
            }
        }
    }

    $procs = @(Get-Process -Name 'Antigravity' -ErrorAction SilentlyContinue | Where-Object {
        $_.MainWindowHandle -ne [IntPtr]::Zero -and -not [string]::IsNullOrWhiteSpace($_.MainWindowTitle)
    })
    if ($procs.Count -gt 0) {
        return $procs[0].MainWindowHandle
    }

    foreach ($entry in [AntigravityUiaWin32]::GetVisibleWindows()) {
        try {
            $proc = Get-Process -Id $entry.Pid -ErrorAction SilentlyContinue
            if ($null -ne $proc -and $proc.ProcessName -ieq 'Antigravity') {
                return [IntPtr]$entry.Hwnd
            }
        } catch {}
    }

    return [IntPtr]::Zero
}

function Focus-AntigravityWindow {
    param([IntPtr]$WindowHandle)
    if ($WindowHandle -eq [IntPtr]::Zero) { return }
    if ([AntigravityUiaWin32]::IsIconic($WindowHandle)) {
        [void][AntigravityUiaWin32]::ShowWindow($WindowHandle, 9)
        Start-Sleep -Milliseconds 120
    }
    [void][AntigravityUiaWin32]::BringWindowToTop($WindowHandle)
    [void][AntigravityUiaWin32]::SetForegroundWindow($WindowHandle)
    Start-Sleep -Milliseconds 120
}

function Get-UiaElementLabel {
    param([System.Windows.Automation.AutomationElement]$El)
    if ($null -eq $El) { return '' }
    try {
        $direct = ($El.Current.Name + '').Trim()
        if (-not [string]::IsNullOrWhiteSpace($direct)) { return $direct }
        $textCond = New-Object System.Windows.Automation.PropertyCondition(
            [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
            [System.Windows.Automation.ControlType]::Text
        )
        $texts = $El.FindAll([System.Windows.Automation.TreeScope]::Descendants, $textCond)
        $parts = @()
        foreach ($t in $texts) {
            try {
                $tn = ($t.Current.Name + '').Trim()
                if (-not [string]::IsNullOrWhiteSpace($tn)) { $parts += $tn }
                if ($parts.Count -ge 3) { break }
            } catch {}
        }
        return ($parts -join ' ').Trim()
    } catch {
        return ''
    }
}

function Invoke-UiaElement {
    param([System.Windows.Automation.AutomationElement]$El)
    if ($null -eq $El) { return $false }
    try {
        $invObj = $null
        if ($El.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$invObj)) {
            $invObj.Invoke()
            return $true
        }
    } catch {}
    try {
        $selObj = $null
        if ($El.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$selObj)) {
            $selObj.Select()
            return $true
        }
    } catch {}
    try {
        $expObj = $null
        if ($El.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$expObj)) {
            $expObj.Expand()
            return $true
        }
    } catch {}
    try {
        $r = $El.Current.BoundingRectangle
        if (-not $r.IsEmpty -and -not [double]::IsInfinity($r.Left) -and $r.Width -gt 2 -and $r.Height -gt 2) {
            $cx = [int]($r.Left + ($r.Width / 2.0))
            $cy = [int]($r.Top + ($r.Height / 2.0))
            [AntigravityUiaWin32]::ClickPoint($cx, $cy)
            return $true
        }
    } catch {}
    try {
        $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
        $parent = $walker.GetParent($El)
        if ($null -ne $parent) {
            $pr = $parent.Current.BoundingRectangle
            if (-not $pr.IsEmpty -and -not [double]::IsInfinity($pr.Left) -and $pr.Width -gt 2 -and $pr.Height -gt 2) {
                $cx = [int]($pr.Left + ($pr.Width / 2.0))
                $cy = [int]($pr.Top + ($pr.Height / 2.0))
                [AntigravityUiaWin32]::ClickPoint($cx, $cy)
                return $true
            }
        }
    } catch {}
    return $false
}
`;

const DETECT_PENDING_APPROVAL_SCRIPT = `${UIA_SHARED_PREAMBLE}
$hwnd = Resolve-AntigravityTargetWindow $env:AG_UIA_PID
if ($hwnd -eq [IntPtr]::Zero) {
    @{ hasPending = $false; actions = @() } | ConvertTo-Json -Compress -Depth 4
    exit 0
}

$root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
if ($null -eq $root) {
    @{ hasPending = $false; actions = @() } | ConvertTo-Json -Compress -Depth 4
    exit 0
}

$winRect = $root.Current.BoundingRectangle
if ($winRect.IsEmpty -or [double]::IsInfinity($winRect.Width) -or $winRect.Width -le 0) {
    @{ hasPending = $false; actions = @() } | ConvertTo-Json -Compress -Depth 4
    exit 0
}

$minContentX = $winRect.Left + $(if ($winRect.Width -gt 760) { 210.0 } else { 40.0 })
$minContentY = $winRect.Top + 40.0

$primaryRegex = '^(Allow|Approve|Run|Accept|Proceed|Confirm|Run Command|Allow Once|Onayla|Çalıştır|İzin Ver)(\\b|\\s|$)'
$secondaryRegex = '^(Always Allow|Allow Always|Her Zaman İzin Ver)(\\b|\\s|$)'
$dangerRegex = '^(Reject|Deny|Cancel|Decline|Reddet|İptal)(\\b|\\s|$)'

$btnCondition = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Button
)
$buttons = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $btnCondition)

$foundActions = New-Object System.Collections.ArrayList
$seenLabels = @{}
$hasPrimaryOrSecondary = $false
$minBtnY = [double]::MaxValue
$maxBtnY = 0.0

foreach ($btn in $buttons) {
    try {
        if (-not $btn.Current.IsEnabled -or $btn.Current.IsOffscreen) { continue }
        $name = ($btn.Current.Name + '').Trim()
        if ([string]::IsNullOrWhiteSpace($name) -or $name.Length -gt 48) { continue }
        $rect = $btn.Current.BoundingRectangle
        if ($rect.IsEmpty -or [double]::IsInfinity($rect.Left) -or $rect.Width -lt 16 -or $rect.Height -lt 14) { continue }
        if ($rect.Left -lt $minContentX -or $rect.Top -lt $minContentY) { continue }

        $style = $null
        if ($name -imatch $secondaryRegex) {
            $style = 'secondary'
            $hasPrimaryOrSecondary = $true
        } elseif ($name -imatch $primaryRegex) {
            $style = 'primary'
            $hasPrimaryOrSecondary = $true
        } elseif ($name -imatch $dangerRegex) {
            $style = 'danger'
        } else {
            continue
        }

        $key = $name.ToLowerInvariant()
        if ($seenLabels.ContainsKey($key)) { continue }
        $seenLabels[$key] = $true

        if ($rect.Top -lt $minBtnY) { $minBtnY = $rect.Top }
        if ($rect.Bottom -gt $maxBtnY) { $maxBtnY = $rect.Bottom }

        [void]$foundActions.Add(@{
            id = ($key -replace '[^a-z0-9]+', '_').Trim('_')
            label = $name
            style = $style
        })
    } catch {}
}

if (-not $hasPrimaryOrSecondary -or $foundActions.Count -eq 0) {
    @{ hasPending = $false; actions = @() } | ConvertTo-Json -Compress -Depth 4
    exit 0
}

$titleText = 'Onay Bekleyen İşlem'
$previewParts = New-Object System.Collections.ArrayList
try {
    $textCondition = New-Object System.Windows.Automation.PropertyCondition(
        [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
        [System.Windows.Automation.ControlType]::Text
    )
    $texts = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $textCondition)
    $searchTopY = [Math]::Max($minContentY, $minBtnY - 260.0)
    $searchBottomY = $maxBtnY + 20.0
    foreach ($t in $texts) {
        try {
            if ($t.Current.IsOffscreen) { continue }
            $txt = ($t.Current.Name + '').Trim()
            if ([string]::IsNullOrWhiteSpace($txt) -or $txt.Length -lt 3) { continue }
            $tr = $t.Current.BoundingRectangle
            if ($tr.IsEmpty -or $tr.Left -lt $minContentX) { continue }
            if ($tr.Top -ge $searchTopY -and $tr.Bottom -le $searchBottomY) {
                if (-not $previewParts.Contains($txt) -and $previewParts.Count -lt 5) {
                    [void]$previewParts.Add($txt)
                }
            }
        } catch {}
    }
} catch {}

if ($previewParts.Count -gt 0) {
    $first = [string]$previewParts[0]
    if ($first.Length -le 64) {
        $titleText = $first
    }
}
$joinedPreview = ($previewParts -join " \`n").Trim()
if ($joinedPreview.Length -gt 280) {
    $joinedPreview = $joinedPreview.Substring(0, 277) + '...'
}

@{
    hasPending = $true
    title = $titleText
    commandPreview = $(if ([string]::IsNullOrWhiteSpace($joinedPreview)) { $null } else { $joinedPreview })
    actions = @($foundActions)
} | ConvertTo-Json -Compress -Depth 5
`;

const INVOKE_APPROVAL_ACTION_SCRIPT = `${UIA_SHARED_PREAMBLE}
$hwnd = Resolve-AntigravityTargetWindow $env:AG_UIA_PID
if ($hwnd -eq [IntPtr]::Zero) {
    @{ ok = $false; error = 'Açık Antigravity penceresi bulunamadı.' } | ConvertTo-Json -Compress
    exit 0
}

Focus-AntigravityWindow $hwnd
$root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
if ($null -eq $root) {
    @{ ok = $false; error = 'UIAutomation pencere köküne ulaşılamadı.' } | ConvertTo-Json -Compress
    exit 0
}

$targetLabel = ($env:AG_ACTION_LABEL + '').Trim()
$targetId = ($env:AG_ACTION_ID + '').Trim().ToLowerInvariant()
$winRect = $root.Current.BoundingRectangle
$minContentX = $winRect.Left + $(if ($winRect.Width -gt 760) { 210.0 } else { 40.0 })
$minContentY = $winRect.Top + 40.0

$btnCondition = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Button
)
$buttons = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $btnCondition)

$bestBtn = $null
$bestScore = 0
foreach ($btn in $buttons) {
    try {
        if (-not $btn.Current.IsEnabled -or $btn.Current.IsOffscreen) { continue }
        $name = ($btn.Current.Name + '').Trim()
        if ([string]::IsNullOrWhiteSpace($name)) { continue }
        $rect = $btn.Current.BoundingRectangle
        if ($rect.IsEmpty -or $rect.Left -lt $minContentX -or $rect.Top -lt $minContentY) { continue }

        $normId = ($name.ToLowerInvariant() -replace '[^a-z0-9]+', '_').Trim('_')
        $score = 0
        if (-not [string]::IsNullOrWhiteSpace($targetLabel) -and $name.Equals($targetLabel, [System.StringComparison]::OrdinalIgnoreCase)) {
            $score = 100
        } elseif (-not [string]::IsNullOrWhiteSpace($targetId) -and $normId -eq $targetId) {
            $score = 95
        } elseif (-not [string]::IsNullOrWhiteSpace($targetLabel) -and $name.IndexOf($targetLabel, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) {
            $score = 70
        }
        if ($score -gt $bestScore) {
            $bestScore = $score
            $bestBtn = $btn
        }
    } catch {}
}

if ($null -eq $bestBtn) {
    @{ ok = $false; error = "Onay butonu bulunamadı: $targetLabel" } | ConvertTo-Json -Compress
    exit 0
}

$clickedName = ($bestBtn.Current.Name + '').Trim()
$invoked = Invoke-UiaElement $bestBtn
Start-Sleep -Milliseconds 350
@{ ok = $invoked; clickedLabel = $clickedName } | ConvertTo-Json -Compress
`;

const GET_COMPOSER_STATE_SCRIPT = `${UIA_SHARED_PREAMBLE}
$hwnd = Resolve-AntigravityTargetWindow $env:AG_UIA_PID
if ($hwnd -eq [IntPtr]::Zero) {
    @{ detectedFromWindow = $false } | ConvertTo-Json -Compress
    exit 0
}

$root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
if ($null -eq $root) {
    @{ detectedFromWindow = $false } | ConvertTo-Json -Compress
    exit 0
}

$winRect = $root.Current.BoundingRectangle
if ($winRect.IsEmpty -or [double]::IsInfinity($winRect.Bottom)) {
    @{ detectedFromWindow = $false } | ConvertTo-Json -Compress
    exit 0
}

$composerMinY = $winRect.Bottom - 260.0
$targetTypes = @(
    'ControlType.Button',
    'ControlType.MenuItem',
    'ControlType.ComboBox',
    'ControlType.Group',
    'ControlType.Custom',
    'ControlType.Text'
)

$allDescendants = $root.FindAll(
    [System.Windows.Automation.TreeScope]::Descendants,
    [System.Windows.Automation.Condition]::TrueCondition
)

$composerEntries = @()
$detectedModel = $null
$modelRect = $null
$detectedMode = $null

foreach ($el in $allDescendants) {
    try {
        if (-not $el.Current.IsEnabled -or $el.Current.IsOffscreen) { continue }
        $ct = $el.Current.ControlType.ProgrammaticName
        if ($ct -notin $targetTypes) { continue }
        $r = $el.Current.BoundingRectangle
        if ($r.IsEmpty -or [double]::IsInfinity($r.Left) -or $r.Top -lt $composerMinY) { continue }
        $name = Get-UiaElementLabel $el
        if ([string]::IsNullOrWhiteSpace($name) -or $name.Length -gt 80) { continue }

        $composerEntries += [PSCustomObject]@{
            El   = $el
            Name = $name
            Ct   = $ct
            Rect = $r
            Cy   = $r.Top + ($r.Height / 2.0)
        }

        if ($null -eq $detectedModel -and $name -imatch '(Gemini|Claude|GPT|Orchestrator|Sonnet|Opus|Haiku|Neon|Flash|Pro|o3|o4)') {
            $detectedModel = $name
            $modelRect = $r
        }
    } catch {}
}

$bestModeScore = -1
foreach ($entry in $composerEntries) {
    $name = $entry.Name
    $ct = $entry.Ct
    $modeMatch = $null
    $baseScore = 0
    if ($name -imatch '^(Request Review|Default|Auto|Turbo)(\\s|$)') {
        $modeMatch = $Matches[1]
        $baseScore = 100
    } elseif ($name -imatch '(Request Review|Default|Auto|Turbo)' -and ($name -imatch 'Permission' -or $name.Length -le 32)) {
        $modeMatch = $Matches[1]
        $baseScore = 60
    }
    if ($null -eq $modeMatch) { continue }

    $bandBonus = 0
    if ($null -ne $modelRect) {
        $modelCy = $modelRect.Top + ($modelRect.Height / 2.0)
        if ([Math]::Abs($entry.Cy - $modelCy) -le 44.0) { $bandBonus = 40 }
    }
    $ctBonus = if ($ct -in @('ControlType.Button', 'ControlType.ComboBox', 'ControlType.MenuItem')) { 20 } else { 0 }
    $score = $baseScore + $bandBonus + $ctBonus
    if ($score -gt $bestModeScore) {
        $bestModeScore = $score
        $detectedMode = $modeMatch
    }
}

@{
    detectedFromWindow = $true
    currentModel = $detectedModel
    permissionMode = $detectedMode
} | ConvertTo-Json -Compress
`;

const SELECT_COMPOSER_OPTION_SCRIPT = `${UIA_SHARED_PREAMBLE}
$hwnd = Resolve-AntigravityTargetWindow $env:AG_UIA_PID
if ($hwnd -eq [IntPtr]::Zero) {
    @{ ok = $false; error = 'Açık Antigravity penceresi bulunamadı.' } | ConvertTo-Json -Compress
    exit 0
}

Focus-AntigravityWindow $hwnd
$root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
if ($null -eq $root) {
    @{ ok = $false; error = 'UIAutomation pencere köküne ulaşılamadı.' } | ConvertTo-Json -Compress
    exit 0
}

$kind = ($env:AG_OPTION_KIND + '').Trim()
$targetVal = ($env:AG_OPTION_VALUE + '').Trim()
$winRect = $root.Current.BoundingRectangle
$composerMinY = $winRect.Bottom - 260.0

$targetTypes = @(
    'ControlType.Button',
    'ControlType.MenuItem',
    'ControlType.ComboBox',
    'ControlType.Group',
    'ControlType.Custom',
    'ControlType.Text'
)

$allControls = $root.FindAll(
    [System.Windows.Automation.TreeScope]::Descendants,
    [System.Windows.Automation.Condition]::TrueCondition
)

$candidates = @()
$modelRect = $null
foreach ($el in $allControls) {
    try {
        if (-not $el.Current.IsEnabled -or $el.Current.IsOffscreen) { continue }
        $ct = $el.Current.ControlType.ProgrammaticName
        if ($ct -notin $targetTypes) { continue }
        $r = $el.Current.BoundingRectangle
        if ($r.IsEmpty -or [double]::IsInfinity($r.Left) -or $r.Top -lt $composerMinY) { continue }
        $name = Get-UiaElementLabel $el
        if ([string]::IsNullOrWhiteSpace($name) -or $name.Length -gt 80) { continue }

        if ($null -eq $modelRect -and $name -imatch '(Gemini|Claude|GPT|Orchestrator|Sonnet|Opus|Haiku|Neon|Flash|Pro|o3|o4)') {
            $modelRect = $r
        }

        $candidates += [PSCustomObject]@{
            El   = $el
            Name = $name
            Ct   = $ct
            Rect = $r
            Cy   = $r.Top + ($r.Height / 2.0)
        }
    } catch {}
}

$triggerBtn = $null
$bestTriggerScore = -1
foreach ($cand in $candidates) {
    $name = $cand.Name
    $ct = $cand.Ct
    $baseScore = 0
    if ($kind -eq 'mode') {
        if ($name -imatch '^(Request Review|Default|Auto|Turbo)(\\s|$)') {
            $baseScore = 100
        } elseif ($name -imatch '(Permissions?|Request Review|Default|Auto|Turbo)') {
            $baseScore = 60
        }
    } elseif ($kind -eq 'model') {
        if ($name -imatch '(Gemini|Claude|GPT|Orchestrator|Sonnet|Opus|Haiku|Neon|Flash|Pro|o3|o4)') {
            $baseScore = 100
        }
    }
    if ($baseScore -le 0) { continue }

    $bandBonus = 0
    if ($kind -eq 'mode' -and $null -ne $modelRect) {
        $modelCy = $modelRect.Top + ($modelRect.Height / 2.0)
        if ([Math]::Abs($cand.Cy - $modelCy) -le 44.0) { $bandBonus = 40 }
    }
    $ctBonus = switch ($ct) {
        'ControlType.Button'   { 25 }
        'ControlType.ComboBox' { 25 }
        'ControlType.MenuItem' { 20 }
        'ControlType.Group'    { 10 }
        'ControlType.Custom'   { 10 }
        default                { 0 }
    }
    $score = $baseScore + $bandBonus + $ctBonus
    if ($score -gt $bestTriggerScore) {
        $bestTriggerScore = $score
        $triggerBtn = $cand.El
    }
}

if ($null -eq $triggerBtn) {
    $diag = @($candidates | Select-Object -First 14 | ForEach-Object {
        "$($_.Name) [$($_.Ct.Replace('ControlType.', ''))] @($([int]$_.Rect.Left),$([int]$_.Rect.Top))"
    })
    @{
        ok = $false
        error = "Antigravity penceresinde seçici butonu bulunamadı ($kind)."
        diagnostics = $diag
    } | ConvertTo-Json -Compress
    exit 0
}

$triggerName = Get-UiaElementLabel $triggerBtn
$triggerRect = $triggerBtn.Current.BoundingRectangle
$triggerTriggered = Invoke-UiaElement $triggerBtn
Start-Sleep -Milliseconds 320

$allItems = $root.FindAll(
    [System.Windows.Automation.TreeScope]::Descendants,
    [System.Windows.Automation.Condition]::TrueCondition
)

$matchedItem = $null
$bestScore = 0
$popupDiag = @()
foreach ($el in $allItems) {
    try {
        if ($el.Current.IsOffscreen -or -not $el.Current.IsEnabled) { continue }
        $ct = $el.Current.ControlType.ProgrammaticName
        if ($ct -notin @('ControlType.MenuItem', 'ControlType.ListItem', 'ControlType.Button', 'ControlType.Group', 'ControlType.Custom', 'ControlType.Text')) {
            continue
        }
        $name = Get-UiaElementLabel $el
        if ([string]::IsNullOrWhiteSpace($name) -or $name.Length -gt 80) { continue }
        $r = $el.Current.BoundingRectangle
        $sameAsTrigger = (
            -not $r.IsEmpty -and -not $triggerRect.IsEmpty -and
            [Math]::Abs($r.Left - $triggerRect.Left) -lt 4.0 -and
            [Math]::Abs($r.Top - $triggerRect.Top) -lt 4.0 -and
            $name.Equals($triggerName, [System.StringComparison]::OrdinalIgnoreCase)
        )
        if ($sameAsTrigger) { continue }

        if ($popupDiag.Count -lt 12 -and ($r.Top -lt $triggerRect.Top -or $ct -in @('ControlType.MenuItem', 'ControlType.ListItem'))) {
            $popupDiag += "$name [$($ct.Replace('ControlType.', ''))]"
        }

        $score = 0
        if ($name.Equals($targetVal, [System.StringComparison]::OrdinalIgnoreCase)) {
            $score = 100
        } elseif ($name.StartsWith($targetVal, [System.StringComparison]::OrdinalIgnoreCase)) {
            $score = 85
        } elseif ($name -imatch ("(^|\\b)" + [Regex]::Escape($targetVal) + "(\\b|$)")) {
            $score = 75
        } elseif ($name.IndexOf($targetVal, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) {
            $score = 60
        }
        if ($score -gt 0 -and $ct -in @('ControlType.MenuItem', 'ControlType.ListItem', 'ControlType.Button')) {
            $score += 10
        }
        if ($score -gt $bestScore) {
            $bestScore = $score
            $matchedItem = $el
        }
    } catch {}
}

if ($null -eq $matchedItem) {
    try { [System.Windows.Forms.SendKeys]::SendWait('{ESC}') } catch {}
    @{
        ok = $false
        error = "Menüde '$targetVal' seçeneği bulunamadı (tetikleyici: $triggerName, açıldı=$triggerTriggered)."
        diagnostics = $popupDiag
    } | ConvertTo-Json -Compress
    exit 0
}

$clicked = Invoke-UiaElement $matchedItem
Start-Sleep -Milliseconds 200
@{ ok = $clicked; selected = (Get-UiaElementLabel $matchedItem) } | ConvertTo-Json -Compress
`;

export function normalizePermissionMode(raw?: string | null): PermissionMode | null {
  if (!raw) return null;
  const normalized = raw.trim().toLowerCase();
  if (normalized === "request review" || normalized === "request_review") {
    return "Request Review";
  }
  if (normalized === "default") return "Default";
  if (normalized === "auto") return "Auto";
  if (normalized === "turbo") return "Turbo";
  return null;
}

export async function detectPendingApproval(
  processId?: number,
  options?: { force?: boolean },
): Promise<PendingApprovalState> {
  if (process.platform !== "win32") {
    return { hasPending: false, actions: [] };
  }

  const cacheKey = processId && processId > 0 ? String(processId) : "default";
  const now = Date.now();
  if (
    !options?.force &&
    cachedApprovalEntry &&
    cachedApprovalEntry.key === cacheKey &&
    now < cachedApprovalEntry.expiresAt
  ) {
    return cachedApprovalEntry.state;
  }

  const existingFlight = pendingApprovalInFlight.get(cacheKey);
  if (existingFlight) {
    return existingFlight;
  }

  const scanPromise = (async (): Promise<PendingApprovalState> => {
    try {
      const { stdout } = await runUiaPowerShellScript(DETECT_PENDING_APPROVAL_SCRIPT, {
        label: "pending-approval",
        timeout: 3_500,
        env: {
          ...process.env,
          AG_UIA_PID: processId && processId > 0 ? String(processId) : "",
        },
      });
      const parsed = JSON.parse(stdout.trim() || "{}") as {
        hasPending?: boolean;
        title?: string | null;
        commandPreview?: string | null;
        actions?: Array<{
          id?: string;
          label?: string;
          style?: string;
        }>;
      };

      const actions: ApprovalActionItem[] = Array.isArray(parsed.actions)
        ? parsed.actions
            .filter((item) => typeof item?.label === "string" && item.label.trim().length > 0)
            .map((item) => {
              const style: ApprovalActionItem["style"] =
                item.style === "danger" || item.style === "secondary"
                  ? item.style
                  : "primary";
              const label = item.label!.trim();
              const id =
                typeof item.id === "string" && item.id.trim()
                  ? item.id.trim()
                  : label.toLowerCase().replace(/[^a-z0-9]+/g, "_");
              return { id, label, style };
            })
        : [];

      const result: PendingApprovalState = parsed.hasPending && actions.length > 0
        ? {
            hasPending: true,
            title:
              typeof parsed.title === "string" && parsed.title.trim()
                ? parsed.title.trim()
                : "Onay Bekleyen İşlem",
            commandPreview:
              typeof parsed.commandPreview === "string" && parsed.commandPreview.trim()
                ? parsed.commandPreview.trim()
                : undefined,
            actions,
          }
        : { hasPending: false, actions: [] };

      cachedApprovalEntry = {
        key: cacheKey,
        expiresAt: Date.now() + PENDING_APPROVAL_TTL_MS,
        state: result,
      };
      return result;
    } catch {
      const fallback: PendingApprovalState = { hasPending: false, actions: [] };
      cachedApprovalEntry = {
        key: cacheKey,
        expiresAt: Date.now() + 1_200,
        state: fallback,
      };
      return fallback;
    } finally {
      pendingApprovalInFlight.delete(cacheKey);
    }
  })();

  pendingApprovalInFlight.set(cacheKey, scanPromise);
  return scanPromise;
}

export async function invokeApprovalAction(input: {
  actionLabel?: string;
  actionId?: string;
  processId?: number;
}): Promise<ApprovalActionOutcome> {
  cachedApprovalEntry = null;
  if (process.platform !== "win32") {
    return {
      ok: false,
      error: "Approval UI automation is only supported on Windows.",
      pendingApproval: { hasPending: false, actions: [] },
    };
  }

  const label = input.actionLabel?.trim() || input.actionId?.trim() || "";
  if (!label) {
    const current = await detectPendingApproval(input.processId, { force: true });
    return {
      ok: false,
      error: "actionLabel or actionId is required.",
      pendingApproval: current,
    };
  }

  return serializeUiaTask("approval-action", async () => {
    try {
      const { stdout } = await runUiaPowerShellScript(INVOKE_APPROVAL_ACTION_SCRIPT, {
        label: "approval-action",
        timeout: 8_000,
        env: {
          ...process.env,
          AG_UIA_PID: input.processId && input.processId > 0 ? String(input.processId) : "",
          AG_ACTION_LABEL: input.actionLabel?.trim() ?? "",
          AG_ACTION_ID: input.actionId?.trim() ?? "",
        },
      });
      const parsed = JSON.parse(stdout.trim() || "{}") as {
        ok?: boolean;
        clickedLabel?: string;
        error?: string;
      };
      const updatedPending = await detectPendingApproval(input.processId, { force: true });
      return {
        ok: Boolean(parsed.ok),
        clickedLabel:
          typeof parsed.clickedLabel === "string" && parsed.clickedLabel.trim()
            ? parsed.clickedLabel.trim()
            : undefined,
        error:
          typeof parsed.error === "string" && parsed.error.trim()
            ? parsed.error.trim()
            : undefined,
        pendingApproval: updatedPending,
      };
    } catch (error) {
      const updatedPending = await detectPendingApproval(input.processId, { force: true });
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Failed to invoke approval action.",
        pendingApproval: updatedPending,
      };
    }
  }, 12_000);
}

export async function getComposerState(
  processId?: number,
  options?: { force?: boolean },
): Promise<ComposerState> {
  if (process.platform !== "win32") {
    return lastConfirmedComposerState;
  }

  const cacheKey = processId && processId > 0 ? String(processId) : "default";
  const now = Date.now();
  if (
    !options?.force &&
    cachedComposerEntry &&
    cachedComposerEntry.key === cacheKey &&
    now < cachedComposerEntry.expiresAt
  ) {
    return cachedComposerEntry.state;
  }

  try {
    const { stdout } = await runUiaPowerShellScript(GET_COMPOSER_STATE_SCRIPT, {
      label: "composer-state",
      timeout: 4_500,
      env: {
        ...process.env,
        AG_UIA_PID: processId && processId > 0 ? String(processId) : "",
      },
    });
    const parsed = JSON.parse(stdout.trim() || "{}") as {
      detectedFromWindow?: boolean;
      currentModel?: string | null;
      permissionMode?: string | null;
    };

    const resolvedModel =
      typeof parsed.currentModel === "string" && parsed.currentModel.trim()
        ? parsed.currentModel.trim()
        : lastConfirmedComposerState.currentModel;
    const resolvedMode =
      normalizePermissionMode(parsed.permissionMode) ??
      lastConfirmedComposerState.permissionMode;

    const mergedModels: string[] = [];
    const seen = new Set<string>();
    for (const m of [resolvedModel, ...DEFAULT_COMPOSER_MODELS]) {
      const clean = m.trim();
      if (clean && !seen.has(clean.toLowerCase())) {
        seen.add(clean.toLowerCase());
        mergedModels.push(clean);
      }
    }

    lastConfirmedComposerState = {
      currentModel: resolvedModel,
      availableModels: mergedModels,
      permissionMode: resolvedMode,
      availableModes: [...PERMISSION_MODES],
      detectedFromWindow: Boolean(parsed.detectedFromWindow),
    };
    cachedComposerEntry = {
      key: cacheKey,
      expiresAt: Date.now() + COMPOSER_STATE_TTL_MS,
      state: lastConfirmedComposerState,
    };
    return lastConfirmedComposerState;
  } catch {
    return lastConfirmedComposerState;
  }
}

export async function setComposerModel(
  model: string,
  processId?: number,
): Promise<ComposerMutationOutcome> {
  const cleanModel = model.trim();
  if (!cleanModel) {
    return {
      ok: false,
      state: lastConfirmedComposerState,
      error: "Model name is required.",
    };
  }

  if (process.platform !== "win32") {
    return {
      ok: false,
      state: lastConfirmedComposerState,
      error: "Composer automation is only supported on Windows.",
    };
  }

  cachedComposerEntry = null;
  return serializeUiaTask("set-model", async () => {
    try {
      const { stdout } = await runUiaPowerShellScript(SELECT_COMPOSER_OPTION_SCRIPT, {
        label: "set-model",
        timeout: 8_000,
        env: {
          ...process.env,
          AG_UIA_PID: processId && processId > 0 ? String(processId) : "",
          AG_OPTION_KIND: "model",
          AG_OPTION_VALUE: cleanModel,
        },
      });
      const parsed = JSON.parse(stdout.trim() || "{}") as {
        ok?: boolean;
        selected?: string;
        error?: string;
        diagnostics?: string[];
      };

      if (parsed.diagnostics && parsed.diagnostics.length > 0 && !parsed.ok) {
        console.error(`[uia:set-model] diagnostics: ${parsed.diagnostics.join(" | ")}`);
      }

      if (parsed.ok) {
        const chosen =
          typeof parsed.selected === "string" && parsed.selected.trim()
            ? parsed.selected.trim()
            : cleanModel;
        const mergedModels = [chosen, ...lastConfirmedComposerState.availableModels].filter(
          (item, idx, arr) =>
            arr.findIndex((other) => other.toLowerCase() === item.toLowerCase()) === idx,
        );
        lastConfirmedComposerState = {
          ...lastConfirmedComposerState,
          currentModel: chosen,
          availableModels: mergedModels,
          detectedFromWindow: true,
        };
        cachedComposerEntry = {
          key: processId && processId > 0 ? String(processId) : "default",
          expiresAt: Date.now() + COMPOSER_STATE_TTL_MS,
          state: lastConfirmedComposerState,
        };
        return { ok: true, state: lastConfirmedComposerState };
      }

      return {
        ok: false,
        state: lastConfirmedComposerState,
        error: parsed.error || `Model '${cleanModel}' seçilemedi.`,
      };
    } catch (error) {
      return {
        ok: false,
        state: lastConfirmedComposerState,
        error: error instanceof Error ? error.message : "Failed to switch model.",
      };
    }
  }, 12_000);
}

export async function setPermissionMode(
  mode: PermissionMode,
  processId?: number,
): Promise<ComposerMutationOutcome> {
  if (process.platform !== "win32") {
    return {
      ok: false,
      state: lastConfirmedComposerState,
      error: "Composer automation is only supported on Windows.",
    };
  }

  cachedComposerEntry = null;
  return serializeUiaTask("set-permission-mode", async () => {
    try {
      const { stdout } = await runUiaPowerShellScript(SELECT_COMPOSER_OPTION_SCRIPT, {
        label: "set-mode",
        timeout: 8_000,
        env: {
          ...process.env,
          AG_UIA_PID: processId && processId > 0 ? String(processId) : "",
          AG_OPTION_KIND: "mode",
          AG_OPTION_VALUE: mode,
        },
      });
      const parsed = JSON.parse(stdout.trim() || "{}") as {
        ok?: boolean;
        selected?: string;
        error?: string;
        diagnostics?: string[];
      };

      if (parsed.diagnostics && parsed.diagnostics.length > 0 && !parsed.ok) {
        console.error(`[uia:set-mode] diagnostics: ${parsed.diagnostics.join(" | ")}`);
      }

      if (parsed.ok) {
        const resolved = normalizePermissionMode(parsed.selected) ?? mode;
        lastConfirmedComposerState = {
          ...lastConfirmedComposerState,
          permissionMode: resolved,
          detectedFromWindow: true,
        };
        cachedComposerEntry = {
          key: processId && processId > 0 ? String(processId) : "default",
          expiresAt: Date.now() + COMPOSER_STATE_TTL_MS,
          state: lastConfirmedComposerState,
        };
        return { ok: true, state: lastConfirmedComposerState };
      }

      return {
        ok: false,
        state: lastConfirmedComposerState,
        error: parsed.error || `İzin modu '${mode}' seçilemedi.`,
      };
    } catch (error) {
      return {
        ok: false,
        state: lastConfirmedComposerState,
        error: error instanceof Error ? error.message : "Failed to switch permission mode.",
      };
    }
  }, 12_000);
}

const STOP_GENERATION_SCRIPT = `${UIA_SHARED_PREAMBLE}
$hwnd = Resolve-AntigravityTargetWindow $env:AG_UIA_PID
if ($hwnd -eq [IntPtr]::Zero) {
    @{ ok = $false; error = 'Açık Antigravity penceresi bulunamadı.' } | ConvertTo-Json -Compress
    exit 0
}

Focus-AntigravityWindow $hwnd
$root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
if ($null -eq $root) {
    @{ ok = $false; error = 'Antigravity UI ağacına erişilemedi.' } | ConvertTo-Json -Compress
    exit 0
}

$winRect = $root.Current.BoundingRectangle
$composerMinY = $winRect.Bottom - 320.0

$btnCondition = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Button
)
$buttons = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $btnCondition)

$matchedStop = $null
foreach ($btn in $buttons) {
    try {
        if (-not $btn.Current.IsEnabled -or $btn.Current.IsOffscreen) { continue }
        $r = $btn.Current.BoundingRectangle
        if ($r.IsEmpty -or $r.Top -lt $composerMinY) { continue }
        $label = Get-UiaElementLabel $btn
        if ($label -imatch '^(Stop|Cancel|Durdur)(\\s+(generating|generation|run|agent))?$') {
            $matchedStop = $btn
            break
        }
    } catch {}
}

if ($null -eq $matchedStop) {
    @{ ok = $false; error = 'Aktif üretim durdurma (Stop) butonu bulunamadı.' } | ConvertTo-Json -Compress
    exit 0
}

$clicked = Invoke-UiaElement $matchedStop
Start-Sleep -Milliseconds 150
@{ ok = $clicked; clickedLabel = (Get-UiaElementLabel $matchedStop) } | ConvertTo-Json -Compress
`;

export async function stopActiveGeneration(
  processId?: number,
): Promise<{ ok: boolean; clickedLabel?: string; error?: string }> {
  if (process.platform !== "win32") {
    return {
      ok: false,
      error: "Window automation is only supported on Windows.",
    };
  }

  return serializeUiaTask("stop-generation", async () => {
    try {
      const { stdout } = await runUiaPowerShellScript(STOP_GENERATION_SCRIPT, {
        label: "stop-generation",
        timeout: 6_000,
        env: {
          ...process.env,
          AG_UIA_PID: processId && processId > 0 ? String(processId) : "",
        },
      });
      const parsed = JSON.parse(stdout.trim() || "{}") as {
        ok?: boolean;
        clickedLabel?: string;
        error?: string;
      };
      return {
        ok: Boolean(parsed.ok),
        clickedLabel:
          typeof parsed.clickedLabel === "string" && parsed.clickedLabel.trim()
            ? parsed.clickedLabel.trim()
            : undefined,
        error:
          typeof parsed.error === "string" && parsed.error.trim()
            ? parsed.error.trim()
            : undefined,
      };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Failed to stop generation.",
      };
    }
  }, 10_000);
}
