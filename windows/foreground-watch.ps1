# Reorders Popp Bot above Grok Bot without activating either window.
param([int]$PoppPid = 0)
$ErrorActionPreference = "Continue"
try {
  Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
public static class CoverWatch {
  delegate bool EnumProc(IntPtr hwnd, IntPtr lparam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc proc, IntPtr lparam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, ref uint processId);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hwnd, IntPtr insertAfter, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

  class Row { public IntPtr Hwnd; public uint Pid; }

  static string NameOf(uint pid) {
    try { return Process.GetProcessById((int)pid).ProcessName ?? ""; }
    catch { return ""; }
  }

  public static string Pulse(int poppPid) {
    IntPtr foreground = GetForegroundWindow();
    uint foregroundPid = 0;
    GetWindowThreadProcessId(foreground, ref foregroundPid);
    List<Row> rows = new List<Row>();
    EnumProc proc = delegate(IntPtr hwnd, IntPtr lparam) {
      if (!IsWindowVisible(hwnd) || IsIconic(hwnd)) return true;
      uint pid = 0;
      GetWindowThreadProcessId(hwnd, ref pid);
      Row row = new Row();
      row.Hwnd = hwnd;
      row.Pid = pid;
      rows.Add(row);
      return rows.Count < 80;
    };
    EnumWindows(proc, IntPtr.Zero);
    IntPtr popp = IntPtr.Zero;
    int poppIndex = -1;
    int grokIndex = -1;
    int bestArea = -1;
    for (int i = 0; i < rows.Count; i++) {
      Row row = rows[i];
      string name = NameOf(row.Pid);
      bool isPopp = poppPid != 0 && row.Pid == (uint)poppPid;
      bool isGrok = string.Equals(name, "Grok Bot", StringComparison.OrdinalIgnoreCase);
      if (isGrok && grokIndex < 0) grokIndex = i;
      if (!isPopp) continue;
      RECT rect;
      int area = 0;
      if (GetWindowRect(row.Hwnd, out rect)) {
        int width = rect.Right - rect.Left;
        int height = rect.Bottom - rect.Top;
        if (width > 0 && height > 0) area = width * height;
      }
      if (area >= bestArea) {
        bestArea = area;
        popp = row.Hwnd;
        poppIndex = i;
      }
    }
    if (popp != IntPtr.Zero && grokIndex >= 0 && grokIndex < poppIndex) {
      SetWindowPos(popp, new IntPtr(-1), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010);
    }
    return NameOf(foregroundPid);
  }
}
"@
} catch {
  Write-Output (@{ foreground = ""; error = "$_" } | ConvertTo-Json -Compress)
  exit 1
}
while ($true) {
  $name = ""
  $errorText = ""
  try { $name = [CoverWatch]::Pulse($PoppPid) } catch { $errorText = "$_" }
  if ($errorText) {
    Write-Output (@{ foreground = "$name"; error = "$errorText" } | ConvertTo-Json -Compress)
  } else {
    Write-Output (@{ foreground = "$name" } | ConvertTo-Json -Compress)
  }
  Start-Sleep -Milliseconds 40
}
