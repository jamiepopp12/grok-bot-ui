# Moves a visible Grok Bot window with Win32 SetWindowPos. Titles vary, so this can miss.
param(
  [int]$X,
  [int]$Y,
  [int]$Width,
  [int]$Height,
  [string]$Hint = ""
)
$ErrorActionPreference = "Stop"
Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class DeskPlace {
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int cmd);
  public static IntPtr Find(string hint) {
    IntPtr found = IntPtr.Zero;
    int best = 0;
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      var sb = new StringBuilder(512);
      GetWindowText(h, sb, sb.Capacity);
      var title = sb.ToString();
      if (string.IsNullOrWhiteSpace(title)) return true;
      if (title.IndexOf("Grok Bot UI", StringComparison.OrdinalIgnoreCase) >= 0) return true;
      int score = 0;
      if (string.Equals(title, "Grok Bot", StringComparison.OrdinalIgnoreCase)) score = 100;
      else if (title.IndexOf("Grok Bot", StringComparison.OrdinalIgnoreCase) >= 0) score = 80;
      else if (title.IndexOf("Grok", StringComparison.OrdinalIgnoreCase) >= 0) score = 50;
      if (!string.IsNullOrWhiteSpace(hint) && title.IndexOf(hint, StringComparison.OrdinalIgnoreCase) >= 0) score += 40;
      if (score > best) { best = score; found = h; }
      return true;
    }, IntPtr.Zero);
    return best > 0 ? found : IntPtr.Zero;
  }
}
"@
$hwnd = [DeskPlace]::Find($Hint)
if ($hwnd -eq [IntPtr]::Zero) {
  Write-Output '{"ok":false,"moved":false,"error":"no_window"}'
  exit 0
}
[void][DeskPlace]::ShowWindow($hwnd, 9)
$flags = [uint32]68
$moved = [DeskPlace]::SetWindowPos($hwnd, [IntPtr]::Zero, $X, $Y, $Width, $Height, $flags)
if ($moved) { Write-Output '{"ok":true,"moved":true}' } else { Write-Output '{"ok":false,"moved":false,"error":"move_failed"}' }
