# Prints the foreground process name about three times a second. Does not change focus.
$ErrorActionPreference = "Stop"
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class ForegroundWatch {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
}
"@
while ($true) {
  $name = ""
  try {
    $hwnd = [ForegroundWatch]::GetForegroundWindow()
    $procId = [uint32]0
    [void][ForegroundWatch]::GetWindowThreadProcessId($hwnd, [ref]$procId)
    if ($procId -ne 0) {
      $proc = Get-Process -Id $procId -ErrorAction SilentlyContinue
      if ($proc) { $name = $proc.ProcessName }
    }
  } catch {
    $name = ""
  }
  Write-Output (@{ foreground = $name } | ConvertTo-Json -Compress)
  Start-Sleep -Milliseconds 300
}
