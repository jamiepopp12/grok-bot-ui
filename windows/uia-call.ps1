# Hands-free Call and Hang up for the Grok Bot window, via UI Automation.
# InvokePattern first. If that is missing, click the center of the element's rectangle.
param(
  [ValidateSet("discover", "learn", "invoke", "watch")]
  [string]$Action = "invoke",
  [ValidateSet("call", "hangup", "mute", "unmute")]
  [string]$Which = "call",
  [string]$Names = "",
  [string]$Learned = "",
  [string]$LogFile = ""
)
$ErrorActionPreference = "Stop"

function Write-UiaLog([string]$line) {
  if (-not $LogFile) { return }
  $dir = Split-Path -Parent $LogFile
  if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
  $stamp = Get-Date -Format "yyyy-MM-ddTHH:mm:ss.fffK"
  Add-Content -LiteralPath $LogFile -Value "$stamp $line" -Encoding utf8
}

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class DeskUia {
  [StructLayout(LayoutKind.Sequential)]
  public struct POINT { public int X; public int Y; }
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vKey);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT pt);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int cmd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr insertAfter, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr hWnd, ref POINT point);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT point);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  public static bool OwnedBy(IntPtr owner, int x, int y) {
    if (owner == IntPtr.Zero) return false;
    POINT point = new POINT();
    point.X = x;
    point.Y = y;
    IntPtr under = WindowFromPoint(point);
    if (under == IntPtr.Zero) return false;
    uint ownerPid;
    uint underPid;
    GetWindowThreadProcessId(owner, out ownerPid);
    GetWindowThreadProcessId(under, out underPid);
    return ownerPid != 0 && ownerPid == underPid;
  }
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr lparam);
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, System.Text.StringBuilder text, int count);
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
  public static bool KeyDown(int key) { return (GetAsyncKeyState(key) & 0x8000) != 0; }
  public static POINT Cursor() { POINT pt; GetCursorPos(out pt); return pt; }
  public static void Click(int x, int y) {
    POINT before;
    GetCursorPos(out before);
    SetCursorPos(x, y);
    mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero);
    mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
    SetCursorPos(before.X, before.Y);
  }
}
"@

function Get-GrokProcessWindows {
  $ids = @{}
  foreach ($proc in @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -eq "Grok Bot" })) {
    $ids[[int]$proc.Id] = $true
  }
  if ($ids.Count -eq 0) { return @() }
  $root = [System.Windows.Automation.AutomationElement]::RootElement
  $cond = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Window
  )
  $found = @()
  foreach ($window in @($root.FindAll([System.Windows.Automation.TreeScope]::Children, $cond))) {
    $procId = 0
    try { $procId = [int]$window.Current.ProcessId } catch { continue }
    if ($ids.ContainsKey($procId)) { $found += $window }
  }
  return $found
}

function Get-GrokWindow {
  $root = [System.Windows.Automation.AutomationElement]::RootElement
  $cond = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Window
  )
  foreach ($window in @($root.FindAll([System.Windows.Automation.TreeScope]::Children, $cond))) {
    $name = ""
    try { $name = [string]$window.Current.Name } catch { continue }
    if ($name -match "Grok Bot UI") { continue }
    if ($name -match "Grok") { return $window }
  }
  return $null
}

function Get-Segment($el) {
  $name = ""
  $id = ""
  $type = ""
  try { $name = [string]$el.Current.Name } catch {}
  try { $id = [string]$el.Current.AutomationId } catch {}
  try { $type = [string]$el.Current.ControlType.ProgrammaticName } catch {}
  return "$type~$name~$id"
}

function Get-Path($el, $stop) {
  $parts = New-Object System.Collections.Generic.List[string]
  $cursor = $el
  $guard = 0
  while ($cursor -and $guard -lt 30) {
    if ($stop -and $cursor -eq $stop) { break }
    $parts.Insert(0, (Get-Segment $cursor))
    try { $cursor = [System.Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($cursor) } catch { break }
    $guard++
  }
  return @($parts)
}

function Test-NameMatch([string]$label, [string[]]$wanted) {
  if (-not $label) { return $false }
  foreach ($name in $wanted) {
    if ($name -and $label.Trim().Equals($name.Trim(), [StringComparison]::OrdinalIgnoreCase)) { return $true }
  }
  return $false
}

function Test-InTranscript($element) {
  $cursor = $element
  $guard = 0
  while ($cursor -and $guard -lt 24) {
    $name = ""
    try { $name = [string]$cursor.Current.Name } catch { $name = "" }
    if ($name.Trim().Equals("Conversation transcript", [StringComparison]::OrdinalIgnoreCase)) { return $true }
    try { $cursor = [System.Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($cursor) } catch { break }
    $guard++
  }
  return $false
}

function Find-ById($root, [string]$automationId, [string[]]$wanted) {
  if (-not $automationId) { return $null }
  $cond = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::AutomationIdProperty,
    $automationId
  )
  $hit = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $cond)
  if (-not $hit) { return $null }
  if (Test-InTranscript $hit) { return $null }
  $label = ""
  try { $label = [string]$hit.Current.Name } catch { $label = "" }
  if (@($wanted).Count -gt 0 -and -not (Test-NameMatch $label $wanted)) {
    Write-UiaLog "automationId rejected name='$label' id='$automationId'"
    return $null
  }
  return $hit
}

function Find-ByPath($root, $segments) {
  $cursor = $root
  foreach ($segment in @($segments)) {
    if (-not $segment) { continue }
    $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
    $child = $walker.GetFirstChild($cursor)
    $match = $null
    while ($child) {
      if ((Get-Segment $child) -eq [string]$segment) { $match = $child; break }
      $child = $walker.GetNextSibling($child)
    }
    if (-not $match) { return $null }
    $cursor = $match
  }
  return $cursor
}

function Find-ByNames($root, [string[]]$wanted) {
  $found = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
  foreach ($el in @($found)) {
    if (Test-InTranscript $el) { continue }
    $label = ""
    try { $label = [string]$el.Current.Name } catch { continue }
    if (-not (Test-NameMatch $label $wanted)) { continue }
    $type = ""
    try { $type = [string]$el.Current.ControlType.ProgrammaticName } catch {}
    if ($type -ne "ControlType.Button") { continue }
    Write-UiaLog "seen control name='$label' type='$type'"
    return $el
  }
  return $null
}

function Get-PoppHwnd {
  $wanted = 0
  if ($env:POPP_PID) { [void][int]::TryParse([string]$env:POPP_PID, [ref]$wanted) }
  if ($wanted -le 0) { return [IntPtr]::Zero }
  $proc = Get-Process -Id $wanted -ErrorAction SilentlyContinue
  if ($proc -and $proc.MainWindowHandle -ne 0) { return [IntPtr]$proc.MainWindowHandle }
  return [IntPtr]::Zero
}

function Protect-PoppTop {
  try {
    $popp = Get-PoppHwnd
    if ($popp -eq [IntPtr]::Zero) { return }
    if ([DeskUia]::IsIconic($popp) -or -not [DeskUia]::IsWindowVisible($popp)) { return }
    # Z-order only: SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE. Do not show or move Popp Bot.
    [void][DeskUia]::SetWindowPos($popp, [IntPtr](-1), 0, 0, 0, 0, 0x0001 -bor 0x0002 -bor 0x0010)
  } catch {
    Write-UiaLog "popp topmost $($_.Exception.Message)"
  }
}

function Ensure-GrokMaximized($window) {
  $hwnd = [IntPtr]::Zero
  try { $hwnd = [IntPtr]$window.Current.NativeWindowHandle } catch {}
  if ($hwnd -eq [IntPtr]::Zero) { return }
  if ([DeskUia]::IsIconic($hwnd) -or -not [DeskUia]::IsZoomed($hwnd)) {
    [void][DeskUia]::ShowWindow($hwnd, 3)
    Write-UiaLog "maximized grok before $Which"
  }
  Protect-PoppTop
  $deadline = (Get-Date).AddMilliseconds(1500)
  do {
    $count = @($window.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)).Count
    if ($count -gt 0) { return }
    Start-Sleep -Milliseconds 100
  } while ((Get-Date) -lt $deadline)
}

function Find-CoordStart($window) {
  $hwnd = [IntPtr]::Zero
  try { $hwnd = [IntPtr]$window.Current.NativeWindowHandle } catch {}
  if ($hwnd -eq [IntPtr]::Zero) { return $null }
  $rect = New-Object DeskUia+RECT
  if (-not [DeskUia]::GetClientRect($hwnd, [ref]$rect)) { return $null }
  $point = New-Object DeskUia+POINT
  $point.X = $rect.Right
  $point.Y = $rect.Bottom
  if (-not [DeskUia]::ClientToScreen($hwnd, [ref]$point)) { return $null }
  $dpi = [DeskUia]::GetDpiForWindow($hwnd)
  if ($dpi -le 0) { $dpi = 120 }
  $x = $point.X - [int][Math]::Round(333.0 * $dpi / 120.0)
  $y = $point.Y - [int][Math]::Round(48.0 * $dpi / 120.0)
  $hit = $null
  try { $hit = [System.Windows.Automation.AutomationElement]::FromPoint((New-Object System.Windows.Point([double]$x, [double]$y))) } catch { return $null }
  if (-not $hit) { return $null }
  if (Test-InTranscript $hit) { return $null }
  $type = ""
  try { $type = [string]$hit.Current.ControlType.ProgrammaticName } catch { return $null }
  if ($type -ne "ControlType.Button") {
    Write-UiaLog "coord fallback refused type='$type'"
    return $null
  }
  $label = ""
  try { $label = [string]$hit.Current.Name } catch { return $null }
  if (-not (Test-NameMatch $label @("Start voice chat"))) {
    Write-UiaLog "coord fallback refused name='$label'"
    return $null
  }
  if (-not [DeskUia]::OwnedBy($hwnd, $x, $y)) {
    Write-UiaLog "coord fallback refused foreign-window x=$x y=$y"
    return $null
  }
  Write-UiaLog "coord fallback verified name='$label' x=$x y=$y"
  return $hit
}

function Invoke-DesiredToggle($el, [bool]$wantMuted) {
  $pattern = $null
  $ok = $false
  try { $ok = $el.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$pattern) } catch { $ok = $false }
  if (-not $ok -or -not $pattern) { return "missing" }
  $state = ""
  try { $state = [string]$pattern.Current.ToggleState } catch { $state = "" }
  $isOn = $state -eq "On" -or $state -eq "1"
  if ($isOn -eq $wantMuted) { return "already" }
  try { $pattern.Toggle() } catch { return "failed" }
  Start-Sleep -Milliseconds 150
  $after = ""
  try { $after = [string]$pattern.Current.ToggleState } catch { $after = "" }
  $nowOn = $after -eq "On" -or $after -eq "1"
  if ($nowOn -eq $wantMuted) { return "toggled" }
  return "failed"
}

function Invoke-Element($el, [string]$via) {
  $label = ""
  try { $label = [string]$el.Current.Name } catch {}
  if ($Which -eq "mute" -or $Which -eq "unmute") {
    $plan = Invoke-DesiredToggle $el ($Which -eq "mute")
    if ($plan -eq "already" -or $plan -eq "toggled") {
      Write-UiaLog "invoke which=$Which via=$via method=uia-toggle name='$label' plan=$plan"
      Write-Output (@{ ok = $true; method = "uia-toggle"; via = $via; name = $label } | ConvertTo-Json -Compress)
      return
    }
    if ($plan -eq "failed") {
      Write-UiaLog "invoke which=$Which via=$via method=fallback reason=toggle-failed name='$label'"
      Write-Output (@{ ok = $false; method = "fallback"; via = $via; name = $label; error = "toggle_failed" } | ConvertTo-Json -Compress)
      return
    }
  }
  $pattern = $null
  $ok = $false
  try { $ok = $el.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pattern) } catch { $ok = $false }
  if ($ok -and $pattern) {
    $pattern.Invoke()
    Write-UiaLog "invoke which=$Which via=$via method=uia-invoke name='$label'"
    Write-Output (@{ ok = $true; method = "uia-invoke"; via = $via; name = $label } | ConvertTo-Json -Compress)
    return
  }
  $legacy = $null
  $hasLegacy = $false
  try { $hasLegacy = $el.TryGetCurrentPattern([System.Windows.Automation.LegacyIAccessiblePattern]::Pattern, [ref]$legacy) } catch { $hasLegacy = $false }
  if ($hasLegacy -and $legacy) {
    try {
      $legacy.DoDefaultAction()
      Write-UiaLog "invoke which=$Which via=$via method=uia-default name='$label'"
      Write-Output (@{ ok = $true; method = "uia-default"; via = $via; name = $label } | ConvertTo-Json -Compress)
      return
    } catch {
      Write-UiaLog "default action failed name='$label'"
    }
  }
  $rect = $el.Current.BoundingRectangle
  if ($rect.Width -lt 2 -or $rect.Height -lt 2) {
    Write-UiaLog "invoke which=$Which via=$via method=fallback reason=no-rect name='$label'"
    Write-Output (@{ ok = $false; method = "fallback"; via = $via; name = $label; error = "no_rect" } | ConvertTo-Json -Compress)
    return
  }
  $hwnd = [IntPtr]::Zero
  try { $hwnd = $el.Current.NativeWindowHandle } catch {}
  if ($hwnd -eq [IntPtr]::Zero) {
    $window = Get-GrokWindow
    if ($window) { try { $hwnd = [IntPtr]$window.Current.NativeWindowHandle } catch {} }
  }
  $cx = [int]($rect.X + ($rect.Width / 2))
  $cy = [int]($rect.Y + ($rect.Height / 2))
  if (-not [DeskUia]::OwnedBy($hwnd, $cx, $cy)) {
    Write-UiaLog "invoke which=$Which via=$via method=fallback reason=foreign-window name='$label' x=$cx y=$cy"
    Write-Output (@{ ok = $false; method = "fallback"; via = $via; name = $label; error = "foreign_window" } | ConvertTo-Json -Compress)
    return
  }
  [DeskUia]::Click($cx, $cy)
  Protect-PoppTop
  Write-UiaLog "invoke which=$Which via=$via method=uia-rect-click name='$label' x=$cx y=$cy"
  Write-Output (@{ ok = $true; method = "uia-rect-click"; via = $via; name = $label } | ConvertTo-Json -Compress)
}

Write-UiaLog "action=$Action which=$Which"
$windows = @(Get-GrokProcessWindows)
if ($windows.Count -eq 0) {
  $titled = Get-GrokWindow
  if ($titled) { $windows = @($titled) }
}
$window = $null
foreach ($candidate in @($windows)) {
  $title = ""
  try { $title = [string]$candidate.Current.Name } catch {}
  if ($title -match "Grok") { $window = $candidate; break }
}
if (-not $window -and $windows.Count -gt 0) { $window = $windows[0] }
if (-not $window) {
  Write-UiaLog "no Grok window"
  Write-Output '{"ok":false,"method":"fallback","error":"no_window"}'
  exit 0
}
Write-UiaLog "window='$($window.Current.Name)'"
if ($Action -eq "invoke") { Ensure-GrokMaximized $window }

if ($Action -eq "watch") {
  $button = [System.Windows.Automation.ControlType]::Button
  $cond = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    $button
  )
  $names = New-Object System.Collections.Generic.List[string]
  foreach ($el in @($window.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond))) {
    $label = ""
    try { $label = [string]$el.Current.Name } catch { continue }
    if ($label) { $names.Add($label) }
    if ($names.Count -ge 80) { break }
  }
  $state = "unknown"
  foreach ($label in $names) {
    if ($label -match "end voice chat|hang up|end call|leave call") { $state = "live"; break }
  }
  if ($state -eq "unknown") {
    foreach ($label in $names) {
      if ($label -match "start voice chat") { $state = "idle"; break }
    }
  }
  Write-UiaLog "watch state=$state buttons=$($names.Count)"
  Write-Output (@{ ok = $true; window = $true; state = $state; names = @($names) } | ConvertTo-Json -Compress -Depth 3)
  exit 0
}

if ($Action -eq "discover") {
  $button = [System.Windows.Automation.ControlType]::Button
  $cond = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    $button
  )
  $buttons = @()
  foreach ($el in @($window.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond))) {
    $label = ""
    $id = ""
    try { $label = [string]$el.Current.Name } catch {}
    try { $id = [string]$el.Current.AutomationId } catch {}
    if (-not $label -and -not $id) { continue }
    $rect = $el.Current.BoundingRectangle
    $line = "discover button name='$label' id='$id' x=$([int]$rect.X) y=$([int]$rect.Y) w=$([int]$rect.Width) h=$([int]$rect.Height)"
    Write-UiaLog $line
    $buttons += @{ name = $label; automationId = $id }
    if ($buttons.Count -ge 80) { break }
  }
  Write-Output (@{ ok = $true; buttons = $buttons; count = $buttons.Count } | ConvertTo-Json -Compress -Depth 4)
  exit 0
}

if ($Action -eq "learn") {
  while ([DeskUia]::KeyDown(0x01)) { Start-Sleep -Milliseconds 30 }
  $deadline = (Get-Date).AddSeconds(20)
  $hit = $null
  while ((Get-Date) -lt $deadline) {
    if ([DeskUia]::KeyDown(0x01)) {
      $pt = [DeskUia]::Cursor()
      $point = New-Object System.Windows.Point($pt.X, $pt.Y)
      try { $hit = [System.Windows.Automation.AutomationElement]::FromPoint($point) } catch { $hit = $null }
      break
    }
    Start-Sleep -Milliseconds 30
  }
  if (-not $hit) {
    Write-UiaLog "learn timeout which=$Which"
    Write-Output '{"ok":false,"error":"timeout"}'
    exit 0
  }
  $button = @{
    name = [string]$hit.Current.Name
    automationId = [string]$hit.Current.AutomationId
    controlType = [string]$hit.Current.ControlType.ProgrammaticName
    path = @(Get-Path $hit $window)
  }
  Write-UiaLog "learn which=$Which name='$($button.name)' id='$($button.automationId)' type='$($button.controlType)'"
  Write-Output (@{ ok = $true; button = $button } | ConvertTo-Json -Compress -Depth 5)
  exit 0
}

$wanted = @($Names.Split(",") | ForEach-Object { $_.Trim() } | Where-Object { $_ })
if ($Which -eq "call") {
  $wanted = @($wanted | Where-Object { $_ -ne "Voice chat" -and $_ -ne "Call" }) + @("Start voice chat")
}
if ($Which -eq "hangup") { $wanted = @($wanted) + @("End call", "Hang up", "Leave call", "Disconnect", "End voice chat") }
if ($Which -eq "mute" -or $Which -eq "unmute") { $wanted = @("Mute", "Unmute") }
$learned = $null
if ($Learned) {
  try { $learned = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Learned)) | ConvertFrom-Json } catch { $learned = $null }
}
$target = $null
$via = ""
if ($learned -and $learned.automationId) {
  foreach ($root in @($windows)) {
    $target = Find-ById $root ([string]$learned.automationId) $wanted
    if ($target) { break }
  }
  if ($target) { $via = "automationId" }
  Write-UiaLog "lookup automationId='$($learned.automationId)' hit=$([bool]$target)"
}
if (-not $target -and $learned -and $learned.path) {
  foreach ($root in @($windows)) {
    $target = Find-ByPath $root @($learned.path)
    if (-not $target) { continue }
    $pathName = ""
    $pathType = ""
    try { $pathName = [string]$target.Current.Name } catch {}
    try { $pathType = [string]$target.Current.ControlType.ProgrammaticName } catch {}
    $pathButton = $pathType -eq "ControlType.Button"
    if ((Test-InTranscript $target) -or -not $pathButton -or -not (Test-NameMatch $pathName $wanted)) {
      Write-UiaLog "path rejected name='$pathName' type='$pathType'"
      $target = $null
      continue
    }
    break
  }
  if ($target) { $via = "path" }
  Write-UiaLog "lookup path hit=$([bool]$target)"
}
if (-not $target -and $learned -and $learned.name) {
  foreach ($root in @($windows)) {
    $target = Find-ByNames $root @([string]$learned.name)
    if ($target) { break }
  }
  if ($target) { $via = "learned-name" }
}
if (-not $target) {
  foreach ($root in @($windows)) {
    $target = Find-ByNames $root $wanted
    if ($target) { break }
  }
  if ($target) { $via = "name" }
}
if (-not $target -and $Action -eq "invoke" -and $Which -eq "call") {
  $target = Find-CoordStart $window
  if ($target) { $via = "verified-point" }
}
if (-not $target) {
  Write-UiaLog "invoke which=$Which method=fallback reason=not-found"
  Write-Output '{"ok":false,"method":"fallback","error":"not_found"}'
  exit 0
}
Invoke-Element $target $via
