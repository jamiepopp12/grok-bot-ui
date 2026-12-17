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

function Find-ById($root, [string]$automationId) {
  if (-not $automationId) { return $null }
  $cond = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::AutomationIdProperty,
    $automationId
  )
  return $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $cond)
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
    $label = ""
    try { $label = [string]$el.Current.Name } catch { continue }
    if (-not (Test-NameMatch $label $wanted)) { continue }
    $type = ""
    try { $type = [string]$el.Current.ControlType.ProgrammaticName } catch {}
    $pattern = $null
    $invoke = $false
    try { $invoke = $el.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pattern) } catch { $invoke = $false }
    $rect = $el.Current.BoundingRectangle
    $clickable = $invoke -or $rect.Width -ge 2
    if (-not $clickable -and $type -notmatch "Button|ListItem|Custom|Group") { continue }
    Write-UiaLog "seen control name='$label' type='$type'"
    return $el
  }
  return $null
}

function Get-PoppHwnd {
  $proc = Get-Process | Where-Object { $_.MainWindowTitle -like "*Popp Bot*" } | Select-Object -First 1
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

function Invoke-CoordFallback($window) {
  $hwnd = [IntPtr]::Zero
  try { $hwnd = [IntPtr]$window.Current.NativeWindowHandle } catch {}
  if ($hwnd -eq [IntPtr]::Zero) { return $false }
  $rect = New-Object DeskUia+RECT
  if (-not [DeskUia]::GetClientRect($hwnd, [ref]$rect)) { return $false }
  $point = New-Object DeskUia+POINT
  $point.X = $rect.Right
  $point.Y = $rect.Bottom
  if (-not [DeskUia]::ClientToScreen($hwnd, [ref]$point)) { return $false }
  $dpi = [DeskUia]::GetDpiForWindow($hwnd)
  if ($dpi -le 0) { $dpi = 120 }
  $x = $point.X - [int][Math]::Round(333.0 * $dpi / 120.0)
  $y = $point.Y - [int][Math]::Round(48.0 * $dpi / 120.0)
  [DeskUia]::Click($x, $y)
  Protect-PoppTop
  Write-UiaLog "invoke which=$Which method=maximized-coord-fallback x=$x y=$y dpi=$dpi"
  return $true
}

function Invoke-Element($el, [string]$via) {
  $label = ""
  try { $label = [string]$el.Current.Name } catch {}
  $pattern = $null
  $ok = $false
  try { $ok = $el.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pattern) } catch { $ok = $false }
  if ($ok -and $pattern) {
    $pattern.Invoke()
    Write-UiaLog "invoke which=$Which via=$via method=uia-invoke name='$label'"
    Write-Output (@{ ok = $true; method = "uia-invoke"; via = $via; name = $label } | ConvertTo-Json -Compress)
    return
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
  [DeskUia]::Click($cx, $cy)
  Protect-PoppTop
  Write-UiaLog "invoke which=$Which via=$via method=uia-rect-click name='$label' x=$cx y=$cy"
  Write-Output (@{ ok = $true; method = "uia-rect-click"; via = $via; name = $label } | ConvertTo-Json -Compress)
}

Write-UiaLog "action=$Action which=$Which"
$window = Get-GrokWindow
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
if ($Which -eq "call") { $wanted = @($wanted) + @("Start voice chat", "Voice chat", "Call") }
if ($Which -eq "hangup") { $wanted = @($wanted) + @("End call", "Hang up", "Leave call", "Disconnect", "End voice chat") }
$learned = $null
if ($Learned) {
  try { $learned = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Learned)) | ConvertFrom-Json } catch { $learned = $null }
}
$target = $null
$via = ""
if ($learned -and $learned.automationId) {
  $target = Find-ById $window ([string]$learned.automationId)
  if ($target) { $via = "automationId" }
  Write-UiaLog "lookup automationId='$($learned.automationId)' hit=$([bool]$target)"
}
if (-not $target -and $learned -and $learned.path) {
  $target = Find-ByPath $window @($learned.path)
  if ($target) { $via = "path" }
  Write-UiaLog "lookup path hit=$([bool]$target)"
}
if (-not $target -and $learned -and $learned.name) {
  $target = Find-ByNames $window @([string]$learned.name)
  if ($target) { $via = "learned-name" }
}
if (-not $target) {
  $target = Find-ByNames $window $wanted
  if ($target) { $via = "name" }
}
if (-not $target -and $Action -eq "invoke" -and $Which -eq "call") {
  if (Invoke-CoordFallback $window) {
    Write-Output '{"ok":true,"method":"maximized-coord-fallback"}'
    exit 0
  }
}
if (-not $target) {
  Write-UiaLog "invoke which=$Which method=fallback reason=not-found"
  Write-Output '{"ok":false,"method":"fallback","error":"not_found"}'
  exit 0
}
Invoke-Element $target $via
