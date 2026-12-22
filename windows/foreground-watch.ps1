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
  [DllImport("user32.dll", SetLastError = true)] public static extern bool SetWindowPos(IntPtr hwnd, IntPtr insertAfter, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr hwnd, uint cmd);
  public delegate void WinEventProc(IntPtr hook, uint evt, IntPtr hwnd, int idObject, int idChild, uint thread, uint time);
  [StructLayout(LayoutKind.Sequential)] public struct Msg { public IntPtr hwnd; public uint message; public IntPtr wParam; public IntPtr lParam; public uint time; public int ptX; public int ptY; }
  [DllImport("user32.dll")] public static extern IntPtr SetWinEventHook(uint eventMin, uint eventMax, IntPtr hmod, WinEventProc proc, uint idProcess, uint idThread, uint flags);
  [DllImport("user32.dll")] public static extern uint MsgWaitForMultipleObjects(uint count, IntPtr pHandles, bool waitAll, uint ms, uint wakeMask);
  [DllImport("user32.dll")] public static extern bool PeekMessage(out Msg msg, IntPtr hwnd, uint min, uint max, uint remove);
  [DllImport("user32.dll")] public static extern bool TranslateMessage(ref Msg msg);
  [DllImport("user32.dll")] public static extern IntPtr DispatchMessage(ref Msg msg);
  const uint SwpFlags = 19; // SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE
  const uint GwHwndPrev = 3; // GW_HWNDPREV
  static readonly List<IntPtr> handles = new List<IntPtr>();
  static readonly List<uint> pids = new List<uint>();
  static readonly List<bool> icons = new List<bool>();
  static readonly Stopwatch clock = Stopwatch.StartNew();
  static readonly IntPtr HwndTopmost = new IntPtr(-1);
  static readonly IntPtr HwndNoTopmost = new IntPtr(-2);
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
  static long raisedAt = -1000000;
  static string pendingRaise = "";
  static int rzCount, rzErr;
  static bool rzOk, rzBelow, rzRetried, rzRetryOk;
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
  // True when the first Grok window is still above the Popp window (walks GW_HWNDPREV toward the top of the z-order).
  static bool IsBelow(IntPtr popp, IntPtr grokHwnd) {
    IntPtr w = popp;
    for (int n = 0; n < 200; n++) {
      w = GetWindow(w, GwHwndPrev);
      if (w == IntPtr.Zero) return false;
      if (w == grokHwnd) return true;
    }
    return false;
  }
  // Raises one Popp window, re-checks its z-order, and flips only that window when it is still below Grok.
  static void Raise(IntPtr popp, IntPtr grokHwnd) {
    rzCount++;
    bool ok = SetWindowPos(popp, HwndTopmost, 0, 0, 0, 0, SwpFlags);
    int err = ok ? 0 : Marshal.GetLastWin32Error();
    if (!ok) { rzOk = false; if (rzErr == 0) rzErr = err; }
    if (!IsBelow(popp, grokHwnd)) return;
    rzBelow = true;
    rzRetried = true;
    bool a = SetWindowPos(popp, HwndNoTopmost, 0, 0, 0, 0, SwpFlags);
    int errA = a ? 0 : Marshal.GetLastWin32Error();
    bool b = SetWindowPos(popp, HwndTopmost, 0, 0, 0, 0, SwpFlags);
    int errB = b ? 0 : Marshal.GetLastWin32Error();
    if (!a || !b || IsBelow(popp, grokHwnd)) {
      rzRetryOk = false;
      if (rzErr == 0) rzErr = errA != 0 ? errA : errB;
    }
  }
  // Queues a raise report, at most one per 250 ms; the PowerShell loop drains it with TakeRaise.
  static void PublishRaise() {
    long now = clock.ElapsedMilliseconds;
    if (now - raisedAt < 250) return;
    raisedAt = now;
    pendingRaise = "\"raise\":{\"ok\":" + (rzOk ? "true" : "false") + ",\"err\":" + rzErr + ",\"stillBelow\":" + (rzBelow ? "true" : "false") + ",\"retried\":" + (rzRetried ? "true" : "false") + ",\"retryOk\":" + (rzRetried && rzRetryOk ? "true" : "false") + "}";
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
      rzCount = 0; rzOk = true; rzErr = 0; rzBelow = false; rzRetried = false; rzRetryOk = true;
      for (int j = handles.Count - 1; j > grok; j--) {
        if (pids[j] == poppPid && !icons[j]) Raise(handles[j], handles[grok]);
      }
      if (rzCount > 0) PublishRaise();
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
  public static string TakeRaise() {
    string s = pendingRaise;
    pendingRaise = "";
    return s;
  }
  static void OnWinEvent(IntPtr hook, uint evt, IntPtr hwnd, int idObject, int idChild, uint thread, uint time) {
    if (idObject != 0) return; // OBJID_WINDOW only
    try { Scan(watchPid); } catch { }
  }
  // Hooks foreground change and minimize end. Callbacks arrive on this thread only while Wait pumps messages.
  public static bool Install(uint poppPid) {
    watchPid = poppPid;
    if (hooks.Count > 0) return true;
    uint[] events = new uint[] { 0x0003, 0x0017 }; // FOREGROUND, MINIMIZEEND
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
  $raise = ""
  try {
    $name = [string][CoverWatch]::Tick([uint32]$PoppPid)
    $raise = [string][CoverWatch]::TakeRaise()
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
  if ($raise -ne "" -or $name -ne $last -or $sinceOut.ElapsedMilliseconds -ge $interval) {
    $last = $name
    $sinceOut.Restart()
    $safe = ($name -replace '"', '')
    if ($raise -ne "") { Write-Output ('{"foreground":"' + $safe + '",' + $raise + '}') }
    else { Write-Output ('{"foreground":"' + $safe + '"}') }
  }
  if ($hooked) {
    try { [CoverWatch]::Wait(25) } catch { Start-Sleep -Milliseconds 25 }
  } else {
    Start-Sleep -Milliseconds 25
  }
}
