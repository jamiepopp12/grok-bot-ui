using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public class Sample
{
    delegate bool EnumProc(IntPtr hwnd, IntPtr lparam);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc proc, IntPtr lparam);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int count);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint processId);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll", CharSet = CharSet.Auto)] static extern IntPtr GetWindowLongPtr(IntPtr hwnd, int index);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);

    static readonly List<string> Rows = new List<string>();

    static string Esc(string value)
    {
        return value.Replace("\\", "\\\\").Replace("\"", "\\\"");
    }

    static string ProcessName(uint pid)
    {
        try { return Process.GetProcessById((int)pid).ProcessName ?? ""; }
        catch { return ""; }
    }

    public static void Main()
    {
        IntPtr fgNow = GetForegroundWindow();
        int zCounter = 0;
        EnumProc proc = delegate(IntPtr hwnd, IntPtr lparam)
        {
            int zi = zCounter++;
            if (!IsWindowVisible(hwnd) || Rows.Count >= 40) return true;
            StringBuilder title = new StringBuilder(512);
            GetWindowText(hwnd, title, title.Capacity);
            string text = title.ToString();
            if (string.IsNullOrWhiteSpace(text)) return true;
            uint pid;
            GetWindowThreadProcessId(hwnd, out pid);
            long style = GetWindowLongPtr(hwnd, -20).ToInt64();
            bool top = (style & 8L) != 0;
            Rows.Add("{\"process\":\"" + Esc(ProcessName(pid)) + "\",\"title\":\"" + Esc(text) + "\",\"topmost\":" + (top ? "true" : "false")
                + ",\"hwnd\":\"0x" + hwnd.ToInt64().ToString("x") + "\",\"minimized\":" + (IsIconic(hwnd) ? "true" : "false")
                + ",\"visible\":" + (IsWindowVisible(hwnd) ? "true" : "false") + ",\"foreground\":" + (hwnd == fgNow ? "true" : "false")
                + ",\"z\":" + zi + "}");
            return true;
        };
        EnumWindows(proc, IntPtr.Zero);
        IntPtr fg = GetForegroundWindow();
        uint fgPid;
        GetWindowThreadProcessId(fg, out fgPid);
        StringBuilder fgTitle = new StringBuilder(512);
        GetWindowText(fg, fgTitle, fgTitle.Capacity);
        Console.Write("{\"foreground\":\"" + Esc(ProcessName(fgPid)) + "\",\"foregroundTitle\":\"" + Esc(fgTitle.ToString()) + "\",\"order\":[");
        Console.Write(string.Join(",", Rows.ToArray()));
        Console.WriteLine("]}");
    }
}
