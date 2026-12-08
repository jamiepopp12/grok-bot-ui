# Reorders Popp Bot above Grok Bot without activating either window.
param([int]$PoppPid = 0)
Add-Type -TypeDefinition @"
using System;
using System.Diagnostics;
using System.Text;
using System.Runtime.InteropServices;
public static class CoverWatch {
  delegate bool EnumProc(IntPtr hwnd, IntPtr lparam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc proc, IntPtr lparam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hwnd);
  [DllImport("user32.dll", CharSet = CharSet.Auto)] public static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, ref uint processId);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hwnd, IntPtr insertAfter, int x, int y, int cx, int cy, uint flags);

  static string NameOf(uint pid) {
    try { return Process.GetProcessById((int)pid).ProcessName ?? ""; }
    catch { return ""; }
  }

  public static string Pulse(int poppPid) {
    IntPtr foreground = GetForegroundWindow();
    uint foregroundPid = 0;
    GetWindowThreadProcessId(foreground, ref foregroundPid);
    string foregroundName = NameOf(foregroundPid);
    IntPtr popp = IntPtr.Zero;
    bool sawPopp = false;
    bool grokAbove = false;
    EnumProc proc = delegate(IntPtr hwnd, IntPtr lparam) {
      if (!IsWindowVisible(hwnd) || IsIconic(hwnd)) return true;
      uint pid = 0;
      GetWindowThreadProcessId(hwnd, ref pid);
      StringBuilder title = new StringBuilder(512);
      GetWindowText(hwnd, title, title.Capacity);
      string text = title.ToString();
      string name = NameOf(pid);
      bool isPopp = poppPid != 0 && pid == (uint)poppPid && text.IndexOf("Popp Bot", StringComparison.OrdinalIgnoreCase) >= 0;
      bool isGrok = name.Equals("Grok Bot", StringComparison.OrdinalIgnoreCase) && text.IndexOf("Popp Bot", StringComparison.OrdinalIgnoreCase) < 0;
      if (isGrok && !sawPopp) grokAbove = true;
      if (isPopp && popp == IntPtr.Zero) {
        popp = hwnd;
        sawPopp = true;
      }
      return true;
    };
    EnumWindows(proc, IntPtr.Zero);
    if (popp != IntPtr.Zero && grokAbove) {
      SetWindowPos(popp, new IntPtr(-1), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010);
    }
    return foregroundName ?? "";
  }
}
"@
while ($true) {
  $name = ""
  try { $name = [CoverWatch]::Pulse($PoppPid) } catch { $name = "" }
  Write-Output (@{ foreground = $name } | ConvertTo-Json -Compress)
  Start-Sleep -Milliseconds 40
}
