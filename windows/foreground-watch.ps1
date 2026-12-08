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
while ($true) {
  $name = ""
  try {
    $foreground = [CoverWatch]::GetForegroundWindow()
    $foregroundId = [uint32]0
    [void][CoverWatch]::GetWindowThreadProcessId($foreground, [ref]$foregroundId)
    if ($foregroundId -ne 0) {
      $foregroundProc = Get-Process -Id $foregroundId -ErrorAction SilentlyContinue
      if ($foregroundProc) { $name = $foregroundProc.ProcessName }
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
      $proc = $null
      if ($procId -ne 0) { $proc = Get-Process -Id $procId -ErrorAction SilentlyContinue }
      $procName = ""
      if ($proc) { $procName = $proc.ProcessName }
      if ($grokIndex -lt 0 -and $procName -eq "Grok Bot") { $grokIndex = $i }
      if ($PoppPid -ne 0 -and $procId -eq [uint32]$PoppPid -and $poppIndex -lt 0) {
        $popp = $handles[$i]
        $poppIndex = $i
      }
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
  Start-Sleep -Milliseconds 40
}
