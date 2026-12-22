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
  public delegate void WinEventProc(IntPtr hook, uint evt, IntPtr hwnd, int idObject, int idChild, uint thread, uint time);
  [StructLayout(LayoutKind.Sequential)] public struct Msg { public IntPtr hwnd; public uint message; public IntPtr wParam; public IntPtr lParam; public uint time; public int ptX; public int ptY; }
  [DllImport("user32.dll")] public static extern IntPtr SetWinEventHook(uint eventMin, uint eventMax, IntPtr hmod, WinEventProc proc, uint idProcess, uint idThread, uint flags);
  [DllImport("user32.dll")] public static extern uint MsgWaitForMultipleObjects(uint count, IntPtr pHandles, bool waitAll, uint ms, uint wakeMask);
  [DllImport("user32.dll")] public static extern bool PeekMessage(out Msg msg, IntPtr hwnd, uint min, uint max, uint remove);
  [DllImport("user32.dll")] public static extern bool TranslateMessage(ref Msg msg);
  [DllImport("user32.dll")] public static extern IntPtr DispatchMessage(ref Msg msg);
  const uint SwpFlags = 19; // SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE
  static readonly List<IntPtr> handles = new List<IntPtr>();
  static readonly List<uint> pids = new List<uint>();
  static readonly List<bool> icons = new List<bool>();
  static readonly Stopwatch clock = Stopwatch.StartNew();
  static readonly IntPtr HwndTopmost = new IntPtr(-1);
  static readonly EnumProc collect = Collect;
  const uint QsAllInput = 0x04FF; // QS_ALLINPUT
  const uint PmRemove = 1; // PM_REMOVE
  static readonly WinEventProc hookProc = OnWinEvent; // static field keeps the delegate rooted (no GC)
  static readonly List<IntPtr> hooks = new List<IntPtr>();
  static uint watchPid;
  static bool scanning;
  static string lastFg = "";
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
  // The scan itself: returns the foreground process name and raises Popp windows that sit below the first Grok Bot window.
  static string ScanCore(uint poppPid) {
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
  // Shared by Tick (polling fallback) and the WinEvent callback. The guard stops a re-entrant scan.
  static string Scan(uint poppPid) {
    if (scanning) return lastFg;
    scanning = true;
    try { lastFg = ScanCore(poppPid); } finally { scanning = false; }
    return lastFg;
  }
  public static string Tick(uint poppPid) {
    return Scan(poppPid);
  }
  static void OnWinEvent(IntPtr hook, uint evt, IntPtr hwnd, int idObject, int idChild, uint thread, uint time) {
    if (idObject != 0) return; // OBJID_WINDOW only
    try { Scan(watchPid); } catch { }
  }
  // Hooks foreground change, minimize end and z-order reorder. Callbacks arrive on this thread only while Wait pumps messages.
  public static bool Install(uint poppPid) {
    watchPid = poppPid;
    if (hooks.Count > 0) return true;
    uint[] events = new uint[] { 0x0003, 0x0017, 0x8004 }; // FOREGROUND, MINIMIZEEND, REORDER
    foreach (uint e in events) {
      IntPtr h = SetWinEventHook(e, e, IntPtr.Zero, hookProc, 0, 0, 0); // WINEVENT_OUTOFCONTEXT
      if (h != IntPtr.Zero) hooks.Add(h);
    }
    return hooks.Count > 0;
  }
  // Waits up to ms but wakes on pending messages, then dispatches them so hook callbacks run.
  public static void Wait(uint ms) {
    MsgWaitForMultipleObjects(0, IntPtr.Zero, false, ms, QsAllInput);
    Msg msg;
    while (PeekMessage(out msg, IntPtr.Zero, 0, 0, PmRemove)) {
      TranslateMessage(ref msg);
      DispatchMessage(ref msg);
    }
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
# Event hooks re-raise Popp as soon as Grok changes state; the loop still ticks every 25 ms as a fallback.
$hooked = $false
try { $hooked = [CoverWatch]::Install([uint32]$PoppPid) } catch { $hooked = $false }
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
  if ($hooked) {
    try { [CoverWatch]::Wait(25) } catch { Start-Sleep -Milliseconds 25 }
  } else {
    Start-Sleep -Milliseconds 25
  }
}
