# Reorders Popp Bot above Grok Bot without activating either window.
param([int]$PoppPid = 0)
$ErrorActionPreference = "Continue"
try {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class CoverWatch {
  public delegate bool EnumProc(IntPtr hwnd, IntPtr lparam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc proc, IntPtr lparam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, ref uint processId);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hwnd, IntPtr insertAfter, int x, int y, int cx, int cy, uint flags);
}
'@
} catch {
  $detail = ("$_") -replace '[\r\n"]', ' '
  if ($detail.Length -gt 240) { $detail = $detail.Substring(0, 240) }
  Write-Output ('{"foreground":"","error":"' + $detail + '"}')
  exit 1
}

$topmost = New-Object System.IntPtr -ArgumentList ([int]-1)
$flags = [uint32]19
# Process-name cache (cleared every 2 s). Get-Process per window per loop made the real loop far slower than 25 ms.
$nameCache = @{}
$cacheClock = [System.Diagnostics.Stopwatch]::StartNew()
function Get-ProcName([int]$id) {
  if ($script:nameCache.ContainsKey($id)) { return [string]$script:nameCache[$id] }
  $found = ""
  $p = Get-Process -Id $id -ErrorAction SilentlyContinue
  if ($p) { $found = $p.ProcessName }
  $script:nameCache[$id] = $found
  return $found
}
while ($true) {
  $name = ""
  try {
    if ($cacheClock.ElapsedMilliseconds -gt 2000) {
      $nameCache.Clear()
      $cacheClock.Restart()
    }
    $foreground = [CoverWatch]::GetForegroundWindow()
    $foregroundId = [uint32]0
    [void][CoverWatch]::GetWindowThreadProcessId($foreground, [ref]$foregroundId)
    if ($foregroundId -ne 0) {
      $name = Get-ProcName ([int]$foregroundId)
    }
    $handles = New-Object System.Collections.Generic.List[IntPtr]
    $callback = [CoverWatch+EnumProc]{
      param($hwnd, $lparam)
      if (-not [CoverWatch]::IsWindowVisible($hwnd)) { return $true }
      if ([CoverWatch]::IsIconic($hwnd)) { return $true }
      $script:handles.Add($hwnd)
      return ($script:handles.Count -lt 80)
    }
    $script:handles = $handles
    [void][CoverWatch]::EnumWindows($callback, [IntPtr]::Zero)
    $popp = [IntPtr]::Zero
    $poppIndex = -1
    $grokIndex = -1
    for ($i = 0; $i -lt $handles.Count; $i++) {
      $procId = [uint32]0
      [void][CoverWatch]::GetWindowThreadProcessId($handles[$i], [ref]$procId)
      $procName = ""
      if ($procId -ne 0 -and $procId -ne [uint32]$PoppPid) { $procName = Get-ProcName ([int]$procId) }
      if ($grokIndex -lt 0 -and $procName -eq "Grok Bot") { $grokIndex = $i }
      if ($PoppPid -ne 0 -and $procId -eq [uint32]$PoppPid -and $poppIndex -lt 0) {
        $popp = $handles[$i]
        $poppIndex = $i
      }
      if ($poppIndex -ge 0 -and $grokIndex -ge 0) { break }
    }
    if ($popp -ne [IntPtr]::Zero -and $grokIndex -ge 0 -and $grokIndex -lt $poppIndex) {
      [void][CoverWatch]::SetWindowPos($popp, $topmost, 0, 0, 0, 0, $flags)
    }
  } catch {
    $detail = ("$_") -replace '[\r\n"]', ' '
    if ($detail.Length -gt 240) { $detail = $detail.Substring(0, 240) }
    Write-Output ('{"foreground":"","error":"' + $detail + '"}')
  }
  $safe = ($name -replace '"', '')
  Write-Output ('{"foreground":"' + $safe + '"}')
  Start-Sleep -Milliseconds 25
}
