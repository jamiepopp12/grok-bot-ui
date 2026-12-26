# Reorders Popp Bot above Grok Bot without activating either window.
param([int]$PoppPid = 0)
$ErrorActionPreference = "Continue"
try {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Collections.Generic;
using System.Diagnostics;
public static class CoverWatch {
  public delegate bool EnumProc(IntPtr hwnd, IntPtr lparam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc proc, IntPtr lparam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, ref uint processId);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hwnd, IntPtr insertAfter, int x, int y, int cx, int cy, uint flags);
  const uint SwpFlags = 19; // SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE
  static readonly List<IntPtr> handles = new List<IntPtr>();
  static readonly List<uint> pids = new List<uint>();
  static readonly List<bool> icons = new List<bool>();
  static readonly Stopwatch clock = Stopwatch.StartNew();
  static readonly IntPtr HwndTopmost = new IntPtr(-1);
  static readonly EnumProc collect = Collect;
  static Dictionary<uint, string> names = new Dictionary<uint, string>();
  static long refreshedAt = -1000000;
  static bool Collect(IntPtr hwnd, IntPtr lparam) {
    if (!IsWindowVisible(hwnd)) return true;
    uint pid = 0;
    GetWindowThreadProcessId(hwnd, ref pid);
    handles.Add(hwnd);
    pids.Add(pid);
    icons.Add(IsIconic(hwnd));
    return handles.Count < 80;
  }
  // One process snapshot fills the whole pid -> name map. Failed lookups are never cached.
  static void Refresh(long now) {
    Dictionary<uint, string> fresh = new Dictionary<uint, string>();
    foreach (Process p in Process.GetProcesses()) {
      try { fresh[(uint)p.Id] = p.ProcessName; } catch { } finally { p.Dispose(); }
    }
    names = fresh;
    refreshedAt = now;
  }
  static string NameOf(uint pid) {
    string n;
    if (names.TryGetValue(pid, out n)) return n;
    long now = clock.ElapsedMilliseconds;
    if (now - refreshedAt < 100) return "";
    Refresh(now);
    return names.TryGetValue(pid, out n) ? n : "";
  }
  // One scan per call: returns the foreground process name and raises Popp windows that sit below the first Grok Bot window.
  public static string Tick(uint poppPid) {
    long now = clock.ElapsedMilliseconds;
    if (now - refreshedAt > 2000) Refresh(now);
    string fgName = "";
    uint fgPid = 0;
    GetWindowThreadProcessId(GetForegroundWindow(), ref fgPid);
    if (fgPid != 0) fgName = NameOf(fgPid);
    handles.Clear();
    pids.Clear();
    icons.Clear();
    EnumWindows(collect, IntPtr.Zero);
    int grok = -1;
    for (int i = 0; i < handles.Count && grok < 0; i++) {
      uint pid = pids[i];
      if (pid == 0 || pid == poppPid) continue;
      if (NameOf(pid) == "Grok Bot") grok = i;
    }
    if (grok >= 0 && poppPid != 0) {
      // Every visible, non-minimized Popp window below the first Grok window (a minimized Grok counts too: the sampler lists it), bottom first so their order is kept.
      for (int j = handles.Count - 1; j > grok; j--) {
        if (pids[j] == poppPid && !icons[j]) SetWindowPos(handles[j], HwndTopmost, 0, 0, 0, 0, SwpFlags);
      }
    }
    return fgName;
  }
}
'@
} catch {
  $detail = ("$_") -replace '[\r\n"]', ' '
  if ($detail.Length -gt 240) { $detail = $detail.Substring(0, 240) }
  Write-Output ('{"foreground":"","error":"' + $detail + '"}')
  exit 1
}

# One C# call per loop does the whole scan (no per-window PowerShell callbacks, no Get-Process). Output is throttled:
# a line when the foreground name changes, every 80 ms while it is Grok (main.ts raises Popp at >= 80 ms), else every 500 ms.
$last = $null
$sinceOut = [System.Diagnostics.Stopwatch]::StartNew()
$sinceErr = [System.Diagnostics.Stopwatch]::StartNew()
while ($true) {
  $name = ""
  try {
    $name = [string][CoverWatch]::Tick([uint32]$PoppPid)
  } catch {
    if ($sinceErr.ElapsedMilliseconds -ge 1000) {
      $sinceErr.Restart()
      $detail = ("$_") -replace '[\r\n"]', ' '
      if ($detail.Length -gt 240) { $detail = $detail.Substring(0, 240) }
      Write-Output ('{"foreground":"","error":"' + $detail + '"}')
    }
  }
  $interval = 500
  if ($name -match "grok") { $interval = 80 }
  if ($name -ne $last -or $sinceOut.ElapsedMilliseconds -ge $interval) {
    $last = $name
    $sinceOut.Restart()
    $safe = ($name -replace '"', '')
    Write-Output ('{"foreground":"' + $safe + '"}')
  }
  Start-Sleep -Milliseconds 25
}
