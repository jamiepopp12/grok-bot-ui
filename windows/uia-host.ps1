# Persistent UI Automation and audio helper for Popp Bot 2.0.
# Stays running. One JSON command per stdin line, one JSON result per stdout line.
# Read-only except Focus, Start voice chat, Hang up, and a sidebar bot button.
# Does not read chat text and does not log secrets.
$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$csharp = @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace SecretaryHost
{
    public class SessionPeak
    {
        public string Name;
        public float Peak;
        public int Pid;
    }

    public class AudioRead
    {
        public float RenderPeak;
        public float MicPeak;
        public int SessionCount;
        public int SessionHr;
        public SessionPeak[] Sessions;
    }

    public static class Native
    {
        public const int DeviceStateActive = 1;
        public const int DataFlowRender = 0;
        public const int DataFlowCapture = 1;
        public const int RoleMultimedia = 1;
        public const int RoleCommunications = 2;
        public const int ClsCtxAll = 23;

        public static readonly Guid IID_IAudioSessionManager2 = new Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F");
        public static readonly Guid IID_IAudioMeterInformation = new Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064");

        [DllImport("ole32.dll")]
        public static extern int CoInitializeEx(IntPtr reserved, uint coinit);

        [DllImport("user32.dll")]
        public static extern bool EnumWindows(EnumProc lpEnumFunc, IntPtr lParam);
        public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

        [DllImport("user32.dll")]
        public static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool ShowWindow(IntPtr hWnd, int cmd);

        [DllImport("user32.dll")]
        public static extern bool IsIconic(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool IsZoomed(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int x, int y, int cx, int cy, uint flags);

        [DllImport("user32.dll")]
        public static extern uint GetDpiForWindow(IntPtr hwnd);

        [DllImport("user32.dll")]
        public static extern bool GetClientRect(IntPtr hWnd, out RECT rect);

        [DllImport("user32.dll")]
        public static extern bool ClientToScreen(IntPtr hWnd, ref POINT point);

        public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

        [DllImport("user32.dll")]
        public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll")]
        public static extern IntPtr WindowFromPoint(POINT point);

        [DllImport("user32.dll")]
        public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);

        public static bool OwnedBy(IntPtr owner, int x, int y)
        {
            if (owner == IntPtr.Zero) return false;
            POINT point = new POINT();
            point.X = x;
            point.Y = y;
            IntPtr under = WindowFromPoint(point);
            if (under == IntPtr.Zero) return false;
            uint ownerPid;
            uint underPid;
            GetWindowThreadProcessId(owner, out ownerPid);
            GetWindowThreadProcessId(under, out underPid);
            return ownerPid != 0 && ownerPid == underPid;
        }

        [DllImport("user32.dll")]
        public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

        [DllImport("user32.dll")]
        public static extern bool GetCursorPos(out POINT pt);

        [DllImport("user32.dll")]
        public static extern bool SetCursorPos(int x, int y);

        [DllImport("user32.dll")]
        public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);

        public struct POINT { public int X; public int Y; }

        public static void Click(int x, int y)
        {
            POINT before;
            GetCursorPos(out before);
            SetCursorPos(x, y);
            mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero);
            mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
            SetCursorPos(before.X, before.Y);
        }

        public static void Release(object com)
        {
            if (com == null) return;
            try { Marshal.ReleaseComObject(com); } catch { }
        }
    }

    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    public class MMDeviceEnumerator { }

    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IMMDeviceEnumerator
    {
        [PreserveSig] int EnumAudioEndpoints(int dataFlow, int dwStateMask, out IMMDeviceCollection ppDevices);
        [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppEndpoint);
        [PreserveSig] int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string id, out IMMDevice ppDevice);
        [PreserveSig] int RegisterEndpointNotificationCallback(IntPtr client);
        [PreserveSig] int UnregisterEndpointNotificationCallback(IntPtr client);
    }

    [ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387C5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IMMDeviceCollection
    {
        [PreserveSig] int GetCount(out int count);
        [PreserveSig] int Item(int index, out IMMDevice device);
    }

    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IMMDevice
    {
        [PreserveSig] int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object instance);
        [PreserveSig] int OpenPropertyStore(int access, out IntPtr store);
        [PreserveSig] int GetId(out IntPtr id);
        [PreserveSig] int GetState(out int state);
    }

    [ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IAudioSessionManager2
    {
        [PreserveSig] int GetAudioSessionControl(IntPtr sessionGuid, int flags, out IntPtr sessionControl);
        [PreserveSig] int GetSimpleAudioVolume(IntPtr sessionGuid, int flags, out IntPtr volume);
        [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator enumerator);
        [PreserveSig] int RegisterSessionNotification(IntPtr notification);
        [PreserveSig] int UnregisterSessionNotification(IntPtr notification);
        [PreserveSig] int RegisterDuckNotification(IntPtr sessionId, IntPtr notification);
        [PreserveSig] int UnregisterDuckNotification(IntPtr notification);
    }

    [ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IAudioSessionEnumerator
    {
        [PreserveSig] int GetCount(out int count);
        [PreserveSig] int GetSession(int index, out IAudioSessionControl session);
    }

    [ComImport, Guid("F4B1A599-7266-4319-A8BA-D2B174FD9CEA"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IAudioSessionControl
    {
        [PreserveSig] int GetState(out int state);
        [PreserveSig] int GetDisplayName(out IntPtr name);
        [PreserveSig] int SetDisplayName(IntPtr value, IntPtr context);
        [PreserveSig] int GetIconPath(out IntPtr path);
        [PreserveSig] int SetIconPath(IntPtr value, IntPtr context);
        [PreserveSig] int GetGroupingParam(out Guid grouping);
        [PreserveSig] int SetGroupingParam(IntPtr grouping, IntPtr context);
        [PreserveSig] int RegisterAudioSessionNotification(IntPtr notification);
        [PreserveSig] int UnregisterAudioSessionNotification(IntPtr notification);
    }

    [ComImport, Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IAudioSessionControl2
    {
        [PreserveSig] int GetState(out int state);
        [PreserveSig] int GetDisplayName(out IntPtr name);
        [PreserveSig] int SetDisplayName(IntPtr value, IntPtr context);
        [PreserveSig] int GetIconPath(out IntPtr path);
        [PreserveSig] int SetIconPath(IntPtr value, IntPtr context);
        [PreserveSig] int GetGroupingParam(out Guid grouping);
        [PreserveSig] int SetGroupingParam(IntPtr grouping, IntPtr context);
        [PreserveSig] int RegisterAudioSessionNotification(IntPtr notification);
        [PreserveSig] int UnregisterAudioSessionNotification(IntPtr notification);
        [PreserveSig] int GetSessionIdentifier(out IntPtr id);
        [PreserveSig] int GetSessionInstanceIdentifier(out IntPtr id);
        [PreserveSig] int GetProcessId(out uint pid);
        [PreserveSig] int IsSystemSoundsSession();
        [PreserveSig] int SetDuckingPreference(int optOut);
    }


    [ComImport, Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface ISimpleAudioVolume
    {
        [PreserveSig] int SetMasterVolume(float level, ref Guid eventContext);
        [PreserveSig] int GetMasterVolume(out float level);
        [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid eventContext);
        [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
    }

    [ComImport, Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IAudioMeterInformation
    {
        [PreserveSig] int GetPeakValue(out float peak);
        [PreserveSig] int GetMeteringChannelCount(out int channels);
        [PreserveSig] int GetChannelsPeakValues(int count, [Out] float[] peaks);
        [PreserveSig] int QueryHardwareSupport(out int mask);
    }

    public static class Audio
    {
        public static AudioRead Read()
        {
            AudioRead result = new AudioRead();
            result.Sessions = new SessionPeak[0];
            Exception failed = null;
            Thread thread = new Thread(() =>
            {
                Native.CoInitializeEx(IntPtr.Zero, 0);
                try { result = ReadOnThread(); }
                catch (Exception ex) { failed = ex; }
            });
            thread.SetApartmentState(ApartmentState.MTA);
            thread.Start();
            if (!thread.Join(2000))
            {
                result.SessionHr = -1;
                return result;
            }
            if (failed != null) result.SessionHr = -1;
            if (result.Sessions == null) result.Sessions = new SessionPeak[0];
            return result;
        }

        static AudioRead ReadOnThread()
        {
            AudioRead result = new AudioRead();
            result.RenderPeak = Math.Max(EndpointPeak(Native.DataFlowRender, Native.RoleMultimedia), EndpointPeak(Native.DataFlowRender, Native.RoleCommunications));
            result.MicPeak = Math.Max(EndpointPeak(Native.DataFlowCapture, Native.RoleMultimedia), EndpointPeak(Native.DataFlowCapture, Native.RoleCommunications));
            List<SessionPeak> rows = new List<SessionPeak>();
            IMMDeviceEnumerator enumerator = null;
            try
            {
                enumerator = (IMMDeviceEnumerator)new MMDeviceEnumerator();
                CollectDefault(enumerator, Native.RoleMultimedia, rows, result);
                CollectDefault(enumerator, Native.RoleCommunications, rows, result);
                CollectAll(enumerator, rows, result);
            }
            catch
            {
                if (result.SessionHr == 0) result.SessionHr = -1;
            }
            finally
            {
                Native.Release(enumerator);
            }
            result.Sessions = Dedupe(rows);
            result.SessionCount = rows.Count;
            return result;
        }

        static void CollectDefault(IMMDeviceEnumerator enumerator, int role, List<SessionPeak> rows, AudioRead result)
        {
            IMMDevice device = null;
            try
            {
                int hr = enumerator.GetDefaultAudioEndpoint(Native.DataFlowRender, role, out device);
                if (hr < 0 || device == null) return;
                CollectSessions(device, rows, result);
            }
            finally
            {
                Native.Release(device);
            }
        }

        static void CollectAll(IMMDeviceEnumerator enumerator, List<SessionPeak> rows, AudioRead result)
        {
            IMMDeviceCollection collection = null;
            try
            {
                int hr = enumerator.EnumAudioEndpoints(Native.DataFlowRender, Native.DeviceStateActive, out collection);
                if (hr < 0 || collection == null) return;
                int count;
                if (collection.GetCount(out count) < 0) return;
                for (int i = 0; i < count; i++)
                {
                    IMMDevice device = null;
                    try
                    {
                        if (collection.Item(i, out device) < 0 || device == null) continue;
                        CollectSessions(device, rows, result);
                    }
                    finally
                    {
                        Native.Release(device);
                    }
                }
            }
            finally
            {
                Native.Release(collection);
            }
        }

        static void CollectSessions(IMMDevice device, List<SessionPeak> rows, AudioRead result)
        {
            IAudioSessionManager2 manager = null;
            IAudioSessionEnumerator enumerator = null;
            try
            {
                Guid iid = Native.IID_IAudioSessionManager2;
                object instance;
                int hr = device.Activate(ref iid, Native.ClsCtxAll, IntPtr.Zero, out instance);
                if (hr < 0 || instance == null)
                {
                    result.SessionHr = hr;
                    return;
                }
                manager = (IAudioSessionManager2)instance;
                IntPtr touched;
                manager.GetAudioSessionControl(IntPtr.Zero, 0, out touched);
                if (touched != IntPtr.Zero) Marshal.Release(touched);
                hr = manager.GetSessionEnumerator(out enumerator);
                result.SessionHr = hr;
                if (hr < 0 || enumerator == null) return;
                int count;
                if (enumerator.GetCount(out count) < 0 || count < 0) return;
                for (int i = 0; i < count; i++)
                {
                    IAudioSessionControl control = null;
                    try
                    {
                        if (enumerator.GetSession(i, out control) < 0 || control == null) continue;
                        SessionPeak row = new SessionPeak();
                        row.Name = "";
                        row.Peak = 0f;
                        row.Pid = 0;
                        try
                        {
                            IAudioSessionControl2 control2 = (IAudioSessionControl2)control;
                            uint pid;
                            if (control2.GetProcessId(out pid) >= 0) row.Pid = (int)pid;
                            row.Name = ProcessName(row.Pid);
                        }
                        catch
                        {
                            row.Name = "";
                        }
                        try
                        {
                            IAudioMeterInformation meter = (IAudioMeterInformation)control;
                            float peak;
                            if (meter.GetPeakValue(out peak) >= 0) row.Peak = peak;
                        }
                        catch
                        {
                            row.Peak = 0f;
                        }
                        rows.Add(row);
                    }
                    catch
                    {
                    }
                    finally
                    {
                        Native.Release(control);
                    }
                }
            }
            catch
            {
                if (result.SessionHr == 0) result.SessionHr = -1;
            }
            finally
            {
                Native.Release(enumerator);
                Native.Release(manager);
            }
        }

        static SessionPeak[] Dedupe(List<SessionPeak> rows)
        {
            Dictionary<int, SessionPeak> byPid = new Dictionary<int, SessionPeak>();
            List<SessionPeak> anonymous = new List<SessionPeak>();
            foreach (SessionPeak row in rows)
            {
                if (row.Pid <= 0)
                {
                    anonymous.Add(row);
                    continue;
                }
                SessionPeak prior;
                if (!byPid.TryGetValue(row.Pid, out prior) || row.Peak > prior.Peak) byPid[row.Pid] = row;
            }
            List<SessionPeak> all = new List<SessionPeak>(byPid.Values);
            all.AddRange(anonymous);
            return all.ToArray();
        }

        static string ProcessName(int pid)
        {
            if (pid <= 0) return "";
            try
            {
                using (Process process = Process.GetProcessById(pid))
                {
                    return process.ProcessName ?? "";
                }
            }
            catch
            {
                return "";
            }
        }

        static float EndpointPeak(int dataFlow, int role)
        {
            IMMDeviceEnumerator enumerator = null;
            IMMDevice device = null;
            IAudioMeterInformation meter = null;
            try
            {
                enumerator = (IMMDeviceEnumerator)new MMDeviceEnumerator();
                if (enumerator.GetDefaultAudioEndpoint(dataFlow, role, out device) < 0 || device == null) return 0f;
                Guid iid = Native.IID_IAudioMeterInformation;
                object instance;
                if (device.Activate(ref iid, Native.ClsCtxAll, IntPtr.Zero, out instance) < 0 || instance == null) return 0f;
                meter = (IAudioMeterInformation)instance;
                float peak;
                if (meter.GetPeakValue(out peak) < 0) return 0f;
                return peak;
            }
            catch
            {
                return 0f;
            }
            finally
            {
                Native.Release(meter);
                Native.Release(device);
                Native.Release(enumerator);
            }
        }
    }


    public class VolumeChange
    {
        public bool Ok;
        public float Before;
        public float After;
    }

    public static class Volume
    {
        public static VolumeChange RaiseGrok()
        {
            VolumeChange change = new VolumeChange();
            change.Ok = false;
            change.Before = -1f;
            change.After = -1f;
            Thread thread = new Thread(() =>
            {
                Native.CoInitializeEx(IntPtr.Zero, 0);
                try { change = RaiseOnThread(); }
                catch { change.Ok = false; }
            });
            thread.SetApartmentState(ApartmentState.MTA);
            thread.Start();
            thread.Join();
            return change;
        }

        static VolumeChange RaiseOnThread()
        {
            VolumeChange change = new VolumeChange();
            change.Before = -1f;
            change.After = -1f;
            IMMDeviceEnumerator enumerator = null;
            IMMDevice device = null;
            IAudioSessionManager2 manager = null;
            IAudioSessionEnumerator sessions = null;
            try
            {
                enumerator = (IMMDeviceEnumerator)new MMDeviceEnumerator();
                if (enumerator.GetDefaultAudioEndpoint(Native.DataFlowRender, Native.RoleMultimedia, out device) < 0 || device == null) return change;
                Guid iid = Native.IID_IAudioSessionManager2;
                object instance;
                if (device.Activate(ref iid, Native.ClsCtxAll, IntPtr.Zero, out instance) < 0 || instance == null) return change;
                manager = (IAudioSessionManager2)instance;
                if (manager.GetSessionEnumerator(out sessions) < 0 || sessions == null) return change;
                int count;
                if (sessions.GetCount(out count) < 0) return change;
                for (int i = 0; i < count; i++)
                {
                    IAudioSessionControl control = null;
                    try
                    {
                        if (sessions.GetSession(i, out control) < 0 || control == null) continue;
                        IAudioSessionControl2 control2 = (IAudioSessionControl2)control;
                        uint pid;
                        if (control2.GetProcessId(out pid) < 0) continue;
                        string name = "";
                        try { name = Process.GetProcessById((int)pid).ProcessName ?? ""; } catch { name = ""; }
                        if (!name.Equals("Grok Bot", StringComparison.OrdinalIgnoreCase) && !name.Equals("GrokBot", StringComparison.OrdinalIgnoreCase)) continue;
                        ISimpleAudioVolume volume = (ISimpleAudioVolume)control;
                        float before;
                        if (volume.GetMasterVolume(out before) < 0) continue;
                        change.Before = before;
                        float after = before;
                        if (before < 0.999f)
                        {
                            Guid context = Guid.Empty;
                            if (volume.SetMasterVolume(1f, ref context) >= 0) volume.GetMasterVolume(out after);
                        }
                        change.After = after;
                        change.Ok = true;
                        return change;
                    }
                    finally
                    {
                        Native.Release(control);
                    }
                }
            }
            finally
            {
                Native.Release(sessions);
                Native.Release(manager);
                Native.Release(device);
                Native.Release(enumerator);
            }
            return change;
        }
    }

    public static class Window
    {
        public static IntPtr FindGrok()
        {
            IntPtr found = IntPtr.Zero;
            int best = 0;
            Native.EnumWindows((hwnd, lparam) =>
            {
                if (!Native.IsWindowVisible(hwnd) && !Native.IsIconic(hwnd)) return true;
                StringBuilder title = new StringBuilder(512);
                Native.GetWindowText(hwnd, title, title.Capacity);
                string text = title.ToString();
                if (string.IsNullOrWhiteSpace(text)) return true;
                if (text.IndexOf("Grok Bot UI", StringComparison.OrdinalIgnoreCase) >= 0) return true;
                if (text.IndexOf("Popp Bot", StringComparison.OrdinalIgnoreCase) >= 0) return true;
                int score = 0;
                if (string.Equals(text, "Grok Bot", StringComparison.OrdinalIgnoreCase)) score = 100;
                else if (text.IndexOf("Grok Bot", StringComparison.OrdinalIgnoreCase) >= 0) score = 40;
                if (score == 0) return true;
                uint pid;
                Native.GetWindowThreadProcessId(hwnd, out pid);
                string process = "";
                try { process = Process.GetProcessById((int)pid).ProcessName ?? ""; } catch { process = ""; }
                if (!process.Equals("Grok Bot", StringComparison.OrdinalIgnoreCase)) return true;
                if (score > best) { best = score; found = hwnd; }
                return true;
            }, IntPtr.Zero);
            return found;
        }

        public static bool Focus()
        {
            IntPtr hwnd = FindGrok();
            if (hwnd == IntPtr.Zero) return false;
            // SW_SHOWNOACTIVATE. The click runs on Grok Bot while Popp Bot stays the front window.
            Native.ShowWindow(hwnd, 4);
            return true;
        }

        public static IntPtr FindPopp()
        {
            int wanted = 0;
            string raw = Environment.GetEnvironmentVariable("POPP_PID");
            if (!string.IsNullOrEmpty(raw)) int.TryParse(raw, out wanted);
            if (wanted <= 0) return IntPtr.Zero;
            IntPtr found = IntPtr.Zero;
            int bestArea = -1;
            Native.EnumWindows((hwnd, lparam) =>
            {
                uint pid;
                Native.GetWindowThreadProcessId(hwnd, out pid);
                if ((int)pid != wanted) return true;
                if (!Native.IsWindowVisible(hwnd) && !Native.IsIconic(hwnd)) return true;
                StringBuilder title = new StringBuilder(512);
                Native.GetWindowText(hwnd, title, title.Capacity);
                if (title.Length == 0) return true;
                Native.RECT rect;
                int area = 0;
                if (Native.GetWindowRect(hwnd, out rect))
                {
                    area = Math.Max(0, rect.Right - rect.Left) * Math.Max(0, rect.Bottom - rect.Top);
                }
                if (found == IntPtr.Zero || area > bestArea)
                {
                    found = hwnd;
                    bestArea = area;
                }
                return true;
            }, IntPtr.Zero);
            return found;
        }

        public static void CoverPopp()
        {
            IntPtr popp = FindPopp();
            if (popp == IntPtr.Zero) return;
            if (Native.IsIconic(popp) || !Native.IsWindowVisible(popp)) return;
            // Z-order only. Do not move, resize, activate, or pull a minimized window back.
            Native.SetWindowPos(popp, new IntPtr(-1), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010);
        }

        public static bool MaximizeForTransfer()
        {
            IntPtr hwnd = FindGrok();
            if (hwnd == IntPtr.Zero) return false;
            if (Native.IsIconic(hwnd) || !Native.IsZoomed(hwnd)) Native.ShowWindow(hwnd, 3);
            CoverPopp();
            return true;
        }

        public static bool TryStartPoint(out int x, out int y)
        {
            x = 0;
            y = 0;
            IntPtr hwnd = FindGrok();
            if (hwnd == IntPtr.Zero) return false;
            Native.RECT rect;
            if (!Native.GetClientRect(hwnd, out rect)) return false;
            Native.POINT point = new Native.POINT();
            point.X = rect.Right;
            point.Y = rect.Bottom;
            if (!Native.ClientToScreen(hwnd, ref point)) return false;
            uint dpi = Native.GetDpiForWindow(hwnd);
            if (dpi == 0) dpi = 120;
            x = point.X - (int)Math.Round(333.0 * dpi / 120.0);
            y = point.Y - (int)Math.Round(48.0 * dpi / 120.0);
            return true;
        }

        public static bool CallFallbackClick()
        {
            return false;
        }
    }
}
'@

Add-Type -TypeDefinition $csharp -Language CSharp

function Write-Reply($payload) {
  Write-Output ($payload | ConvertTo-Json -Compress -Depth 5)
}

$script:LiveSignals = @("End call", "Hang up", "End voice chat", "Mute", "Unmute", "Voice chat in progress", "Return to the voice chat")
$script:HangupButtons = @("End call", "Hang up", "End voice chat")
$script:ReturnToCall = @("Return to the voice chat")
$script:StartButtons = @("Start voice chat")
$signalFile = Join-Path $PSScriptRoot "call-signals.json"
if (Test-Path $signalFile) {
  $loaded = Get-Content $signalFile -Raw | ConvertFrom-Json
  if ($loaded.live) { $script:LiveSignals = @($loaded.live) }
  if ($loaded.hangup) { $script:HangupButtons = @($loaded.hangup) }
  if ($loaded.returnToCall) { $script:ReturnToCall = @($loaded.returnToCall) }
  if ($loaded.start) { $script:StartButtons = @($loaded.start) }
}
$script:StartButtons = @($script:StartButtons | Where-Object { $_ -and $_ -ne "Voice chat" -and $_ -ne "Call" })

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class GrokWindows {
  public delegate bool EnumProc(IntPtr hwnd, IntPtr lparam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc proc, IntPtr lparam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, ref uint processId);
  public static IntPtr[] HwndsFor(int[] pids) {
    var wanted = new HashSet<uint>();
    foreach (int pid in pids) if (pid > 0) wanted.Add((uint)pid);
    var found = new List<IntPtr>();
    EnumProc callback = delegate(IntPtr hwnd, IntPtr lparam) {
      if (!IsWindowVisible(hwnd)) return true;
      uint pid = 0;
      GetWindowThreadProcessId(hwnd, ref pid);
      if (wanted.Contains(pid)) found.Add(hwnd);
      return true;
    };
    EnumWindows(callback, IntPtr.Zero);
    return found.ToArray();
  }
}
'@

function Test-GrokProcessName([string]$name) {
  if (-not $name) { return $false }
  if ($name -eq "GrokBotUI" -or $name -like "Grok UI*") { return $false }
  return ($name -eq "Grok Bot" -or $name -eq "Grok" -or $name -like "Grok Bot*")
}

function Get-GrokWindows {
  $script:WindowMiss = ""
  $ids = New-Object System.Collections.Generic.List[int]
  $other = @()
  foreach ($proc in @(Get-Process -ErrorAction SilentlyContinue)) {
    $name = [string]$proc.ProcessName
    if (Test-GrokProcessName $name) { [void]$ids.Add([int]$proc.Id) }
    elseif ($name -like "*Grok*" -or $name -like "*grok*") { $other += "$name=$($proc.Id)" }
  }
  if ($ids.Count -eq 0) {
    $script:WindowMiss = "no-process other=$($other -join ',')"
    return @()
  }
  $hwnds = @([GrokWindows]::HwndsFor($ids.ToArray()))
  if ($hwnds.Count -eq 0) {
    $script:WindowMiss = "no-hwnd pids=$($ids -join ',')"
    return @()
  }
  $fromTree = @{}
  $root = [System.Windows.Automation.AutomationElement]::RootElement
  foreach ($child in @($root.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition))) {
    try {
      if (-not $ids.Contains([int]$child.Current.ProcessId)) { continue }
      $fromTree[([int64]$child.Current.NativeWindowHandle).ToString()] = $child
    } catch {}
  }
  $found = @()
  foreach ($hwnd in $hwnds) {
    $key = ([int64]$hwnd).ToString()
    if ($fromTree.ContainsKey($key)) {
      $found += $fromTree[$key]
      continue
    }
    try {
      $element = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]$hwnd)
      if ($element) {
        $found += $element
        $script:WindowMiss = "fromhandle-fallback"
      }
    } catch {
      $script:WindowMiss = "fromhandle-failed pids=$($ids -join ',')"
    }
  }
  if ($found.Count -eq 0 -and -not $script:WindowMiss) { $script:WindowMiss = "fromhandle-empty pids=$($ids -join ',')" }
  if ($found.Count -gt 0 -and $script:WindowMiss -eq "fromhandle-fallback") { $script:WindowMiss = "" }
  return $found
}

function Get-GrokRoot {
  $windows = @(Get-GrokWindows)
  foreach ($window in $windows) {
    $title = ""
    try { $title = [string]$window.Current.Name } catch { $title = "" }
    if ($title -eq "Grok Bot") { return $window }
  }
  if ($windows.Count -gt 0) { return $windows[0] }
  return $null
}

function Get-Buttons($window) {
  $button = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Button
  )
  return @($window.FindAll([System.Windows.Automation.TreeScope]::Descendants, $button))
}

function Get-ButtonName($element) {
  try { return [string]$element.Current.Name } catch { return "" }
}

function Test-Connecting($window) {
  $bar = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::ProgressBar
  )
  foreach ($element in @($window.FindAll([System.Windows.Automation.TreeScope]::Descendants, $bar))) {
    $name = ""
    try { $name = [string]$element.Current.Name } catch { $name = "" }
    if ($name -like "Connecting*") { return $true }
  }
  return $false
}

function Test-Listed([string]$text, $list) {
  if (-not $text) { return $false }
  $label = $text.Trim().ToLowerInvariant()
  foreach ($item in @($list)) {
    $want = ([string]$item).Trim().ToLowerInvariant()
    if (-not $want) { continue }
    if ($label -eq $want) { return $true }
    if ($want.Length -ge 12 -and $label.Contains($want)) { return $true }
  }
  return $false
}

function Test-ExactName([string]$name, $list) {
  if (-not $name) { return $false }
  $label = $name.Trim().ToLowerInvariant()
  foreach ($item in @($list)) {
    $want = ([string]$item).Trim().ToLowerInvariant()
    if ($want -and $label -eq $want) { return $true }
  }
  return $false
}

function Test-ReturnName([string]$name) {
  if (-not $name) { return $false }
  $label = $name.Trim().ToLowerInvariant()
  return ($label -eq "return to the voice chat") -or $label.StartsWith("return to the voice chat ")
}

function Test-InTranscript($element) {
  $cursor = $element
  $guard = 0
  while ($cursor -and $guard -lt 24) {
    $name = ""
    try { $name = [string]$cursor.Current.Name } catch { $name = "" }
    if ($name.Trim().Equals("Conversation transcript", [StringComparison]::OrdinalIgnoreCase)) { return $true }
    try { $cursor = [System.Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($cursor) } catch { break }
    $guard++
  }
  return $false
}

function Test-Button($element) {
  try { return [string]$element.Current.ControlType.ProgrammaticName -eq "ControlType.Button" } catch { return $false }
}

function Test-HangupName([string]$name) {
  return Test-ExactName $name $script:HangupButtons
}

function Test-StartName([string]$name) {
  return Test-ExactName $name $script:StartButtons
}

function Get-ControlTexts($element) {
  $texts = @()
  foreach ($prop in @("Name", "AutomationId", "HelpText")) {
    try {
      $value = [string]$element.Current.$prop
      if ($value -and $value.Trim()) { $texts += $value.Trim() }
    } catch {}
  }
  return $texts
}

function Get-WindowElements($window) {
  $elements = @($window)
  try {
    $elements += @($window.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition))
  } catch {}
  return $elements
}

# Same prefix rules as src/secretary/sidebar.ts. First equal score stays, so the sidebar wins over a later message button.
function Get-SidebarScore([string]$label, [string]$query) {
  if (-not $label -or -not $query) { return 0 }
  $name = ([regex]::Replace($label, "\s+", " ")).Trim().ToLowerInvariant()
  $want = ([regex]::Replace($query, "\s+", " ")).Trim().ToLowerInvariant()
  if (-not $name -or -not $want) { return 0 }
  if ($name -eq $want) { return 1000 + $want.Length }
  $compactName = -join ([regex]::Matches($name, "[a-z0-9]") | ForEach-Object { $_.Value })
  $compactWant = -join ([regex]::Matches($want, "[a-z0-9]") | ForEach-Object { $_.Value })
  if ($compactWant -and $compactName -eq $compactWant) { return 900 + $want.Length }
  foreach ($prefix in @("$want ", "$want,", "$want -", "$want-")) {
    if ($name.StartsWith($prefix)) { return 800 + $want.Length }
  }
  return 0
}

function Find-Sidebar($buttons, $queries) {
  $best = $null
  $bestScore = 0
  foreach ($element in @($buttons)) {
    $label = Get-ButtonName $element
    $score = 0
    foreach ($query in @($queries)) {
      $one = Get-SidebarScore $label $query
      if ($one -gt $score) { $score = $one }
    }
    if ($score -gt $bestScore) {
      $best = $element
      $bestScore = $score
    }
  }
  return $best
}

function Invoke-Allowed($element) {
  $label = Get-ButtonName $element
  $pattern = $null
  $ok = $false
  try { $ok = $element.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pattern) } catch { $ok = $false }
  if ($ok -and $pattern) {
    $pattern.Invoke()
    $script:LastMethod = "uia-invoke"
    return $true
  }
  $legacy = $null
  $hasLegacy = $false
  try { $hasLegacy = $element.TryGetCurrentPattern([System.Windows.Automation.LegacyIAccessiblePattern]::Pattern, [ref]$legacy) } catch { $hasLegacy = $false }
  if ($hasLegacy -and $legacy) {
    try {
      $legacy.DoDefaultAction()
      $script:LastMethod = "uia-default"
      return $true
    } catch {}
  }
  $rect = $element.Current.BoundingRectangle
  if ($rect.Width -lt 2 -or $rect.Height -lt 2) { return $false }
  $x = [int]($rect.X + ($rect.Width / 2))
  $y = [int]($rect.Y + ($rect.Height / 2))
  $owner = [SecretaryHost.Window]::FindGrok()
  if (-not [SecretaryHost.Native]::OwnedBy($owner, $x, $y)) { return $false }
  [SecretaryHost.Native]::Click($x, $y)
  [void][SecretaryHost.Window]::MaximizeForTransfer()
  $script:LastMethod = "uia-rect-click"
  return $true
}

function Get-Snapshot($id) {
  $windows = @(Get-GrokWindows)
  if ($windows.Count -eq 0) {
    $why = [string]$script:WindowMiss
    if (-not $why) { $why = "unspecified" }
    return @{ id = $id; ok = $false; error = "no_window"; call = "unknown"; connecting = $false; startName = ""; hangupName = ""; windows = 0; signals = @(); candidates = @(); note = $why }
  }
  $startName = ""
  $hangupName = ""
  $returnName = ""
  $sawEndChat = $false
  $sawCancel = $false
  $signals = @()
  $candidates = @()
  $titles = @()
  $connecting = $false
  foreach ($window in $windows) {
    try {
      $title = [string]$window.Current.Name
      if ($title -and $titles -notcontains $title) { $titles += $title }
    } catch {}
    if (-not $connecting) { $connecting = Test-Connecting $window }
    foreach ($element in @(Get-WindowElements $window)) {
      if (Test-InTranscript $element) { continue }
      $type = ""
      try { $type = [string]$element.Current.ControlType.ProgrammaticName } catch { continue }
      $button = $type -eq "ControlType.Button"
      $link = $type -eq "ControlType.Hyperlink"
      if (-not $button -and -not $link) { continue }
      $text = ""
      try { $text = [string]$element.Current.Name } catch { continue }
      if (-not $text) { continue }
      $isReturn = Test-ReturnName $text
      if (-not $button -and -not $isReturn) { continue }
      if ($candidates.Count -lt 16 -and $text.Length -le 80 -and -not ($candidates -contains $text)) { $candidates += $text }
      $isLive = $button -and (Test-ExactName $text $script:LiveSignals)
      if (($isLive -or $isReturn) -and -not ($signals -contains $text)) { $signals += $text }
      if ($button -and (Test-StartName $text) -and -not $startName) { $startName = "Start voice chat" }
      if ($button -and (Test-HangupName $text) -and -not $hangupName) { $hangupName = $text }
      if ($button -and $text.Trim().ToLowerInvariant() -eq "end and chat") { $sawEndChat = $true }
      if ($button -and $text.Trim().ToLowerInvariant() -eq "cancel") { $sawCancel = $true }
      if ($isReturn -and -not $returnName) { $returnName = $text }
    }
  }
  $call = "unknown"
  if ($hangupName) { $call = "live" }
  elseif ($connecting) { $call = "connecting" }
  elseif ($startName) { $call = "idle" }
  $endChat = [bool]($sawEndChat -and $sawCancel -and -not $hangupName)
  return @{ id = $id; ok = $true; call = $call; connecting = $connecting; startName = $startName; hangupName = $hangupName; returnName = $returnName; endChat = $endChat; windows = $windows.Count; signals = @($signals); candidates = @($candidates); titles = @($titles) }
}

function Find-AcrossGrok([scriptblock]$match, [switch]$buttonsOnly, [switch]$allowLink) {
  foreach ($window in @(Get-GrokWindows)) {
    foreach ($element in @(Get-WindowElements $window)) {
      if (Test-InTranscript $element) { continue }
      $type = ""
      try { $type = [string]$element.Current.ControlType.ProgrammaticName } catch { continue }
      $button = $type -eq "ControlType.Button"
      $link = $type -eq "ControlType.Hyperlink"
      if ($buttonsOnly -and -not $button -and -not ($allowLink -and $link)) { continue }
      if (-not $buttonsOnly -and -not $button -and -not $link) { continue }
      $text = ""
      try { $text = [string]$element.Current.Name } catch { continue }
      if (-not $text) { continue }
      if (& $match $text) { return @{ element = $element; text = $text } }
    }
  }
  return $null
}

function Find-HangupLive {
  return Find-AcrossGrok { param($text) Test-HangupName $text } -buttonsOnly
}

function Find-ReturnLive {
  return Find-AcrossGrok { param($text) Test-ReturnName $text } -buttonsOnly -allowLink
}

function Wait-CallEnded {
  $deadline = (Get-Date).AddSeconds(3)
  do {
    if (-not (Find-HangupLive) -and -not (Find-ReturnLive)) { return $true }
    Start-Sleep -Milliseconds 200
  } while ((Get-Date) -lt $deadline)
  return $false
}

function Get-WebControlCount($window) {
  if (-not $window) { return 0 }
  $count = 0
  try {
    $all = $window.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
    foreach ($element in @($all)) {
      $type = ""
      try { $type = [string]$element.Current.ControlType.ProgrammaticName } catch { continue }
      if ($type -match "Button|ListItem|Custom|Group|Hyperlink") { $count += 1 }
      if ($count -gt 0) { return $count }
    }
  } catch { return 0 }
  return $count
}

function Wait-GrokWebTree {
  $hwnd = [SecretaryHost.Window]::FindGrok()
  if ($hwnd -eq [IntPtr]::Zero) { return $false }
  $wasIconic = [SecretaryHost.Native]::IsIconic($hwnd)
  [void][SecretaryHost.Window]::MaximizeForTransfer()
  if (-not $wasIconic) { return $true }
  $deadline = (Get-Date).AddMilliseconds(1500)
  do {
    $root = Get-GrokRoot
    if ((Get-WebControlCount $root) -gt 0) { return $true }
    Start-Sleep -Milliseconds 100
  } while ((Get-Date) -lt $deadline)
  return $false
}

function Find-NamedButton([string]$want) {
  foreach ($window in @(Get-GrokWindows)) {
    foreach ($element in @(Get-Buttons $window)) {
      if (Test-InTranscript $element) { continue }
      if (-not (Test-Button $element)) { continue }
      $label = Get-ButtonName $element
      if ($label.Trim().ToLowerInvariant() -eq $want) { return $element }
    }
  }
  return $null
}

function Invoke-NamedButton($element) {
  if (-not $element -or -not (Test-Button $element)) { return $false }
  if (Test-InTranscript $element) { return $false }
  $pattern = $null
  $ok = $false
  try { $ok = $element.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pattern) } catch { $ok = $false }
  if (-not $ok -or -not $pattern) { return $false }
  $pattern.Invoke()
  $script:LastMethod = "uia-invoke"
  return $true
}

function Find-StartButton {
  foreach ($window in @(Get-GrokWindows)) {
    foreach ($element in @(Get-Buttons $window)) {
      if (Test-InTranscript $element) { continue }
      if (Test-StartName (Get-ButtonName $element)) { return $element }
    }
  }
  return $null
}

function Dismiss-EndChat {
  $end = Find-NamedButton "end and chat"
  $cancel = Find-NamedButton "cancel"
  if (-not $end -or -not $cancel) { return $false }
  if (-not (Invoke-NamedButton $end)) { return $false }
  $deadline = (Get-Date).AddSeconds(4)
  do {
    if (Find-StartButton) { return $true }
    Start-Sleep -Milliseconds 200
  } while ((Get-Date) -lt $deadline)
  return $false
}

function Invoke-VerifiedStartPoint {
  $x = 0
  $y = 0
  if (-not [SecretaryHost.Window]::TryStartPoint([ref]$x, [ref]$y)) { return $false }
  $point = New-Object System.Windows.Point([double]$x, [double]$y)
  $element = $null
  try { $element = [System.Windows.Automation.AutomationElement]::FromPoint($point) } catch { return $false }
  if (-not $element) { return $false }
  if (Test-InTranscript $element) { return $false }
  $type = ""
  try { $type = [string]$element.Current.ControlType.ProgrammaticName } catch { return $false }
  if ($type -ne "ControlType.Button") { return $false }
  $label = ""
  try { $label = [string]$element.Current.Name } catch { return $false }
  if (-not (Test-StartName $label)) { return $false }
  $owner = [SecretaryHost.Window]::FindGrok()
  if (-not [SecretaryHost.Native]::OwnedBy($owner, $x, $y)) { return $false }
  return Invoke-Allowed $element
}

function Invoke-Click($id, $target, $queries) {
  if ($target -eq "hang-up") {
    $hwnd = [SecretaryHost.Window]::FindGrok()
    if ($hwnd -ne [IntPtr]::Zero -and [SecretaryHost.Native]::IsIconic($hwnd)) { [void](Wait-GrokWebTree) }
  } elseif ($target -eq "sidebar" -or $target -eq "start-voice-chat") {
    [void](Wait-GrokWebTree)
  }
  $windows = @(Get-GrokWindows)
  if ($windows.Count -eq 0) { return @{ id = $id; ok = $false; error = "no_window" } }
  $window = Get-GrokRoot
  $buttons = @()
  foreach ($one in $windows) { $buttons += @(Get-Buttons $one) }
  $chosen = $null
  if ($target -eq "start-voice-chat") {
    foreach ($element in $buttons) {
      $label = Get-ButtonName $element
      if ($label.Trim().ToLowerInvariant() -eq "send message") { continue }
      if (Test-StartName $label) { $chosen = $element; break }
    }
    if (-not $chosen) {
      $hit = Find-AcrossGrok { param($text) Test-StartName $text } -buttonsOnly
      if ($hit) { $chosen = $hit.element }
    }
    if (-not $chosen) {
      if (Dismiss-EndChat) { $chosen = Find-StartButton }

    }
    if (-not $chosen) {
      if (Invoke-VerifiedStartPoint) {
        return @{ id = $id; ok = $true; name = "Start voice chat"; method = "verified-point" }
      }
      return @{ id = $id; ok = $false; error = "start-not-available"; name = "" }
    }
  } elseif ($target -eq "return-to-call") {
    $back = Find-ReturnLive
    if (-not $back) { return @{ id = $id; ok = $false; error = "return-absent"; name = "" } }
    $chosen = $back.element
  } elseif ($target -eq "hang-up") {
    foreach ($element in $buttons) {
      $label = Get-ButtonName $element
      if (Test-HangupName $label) { $chosen = $element; break }
    }
    if (-not $chosen) {
      $back = Find-ReturnLive
      if ($back) {
        [void](Invoke-Allowed $back.element)
        Start-Sleep -Milliseconds 400
        foreach ($element in @(Get-Buttons (Get-GrokRoot))) {
          $label = Get-ButtonName $element
          if (Test-HangupName $label) { $chosen = $element; break }
        }
      }
    }
    if (-not $chosen) { return @{ id = $id; ok = $false; error = "hang-up-absent"; name = "" } }
  } elseif ($target -eq "sidebar") {
    $chosen = Find-Sidebar $buttons $queries
    if (-not $chosen) { return @{ id = $id; ok = $false; error = "sidebar-miss"; name = "" } }
  } else {
    return @{ id = $id; ok = $false; error = "refused" }
  }
  $name = Get-ButtonName $chosen
  if ($target -eq "start-voice-chat" -and -not (Test-StartName $name)) { return @{ id = $id; ok = $false; error = "refused"; name = "" } }
  if ($target -eq "hang-up" -and -not (Test-HangupName $name)) { return @{ id = $id; ok = $false; error = "refused"; name = "" } }
  if ($target -eq "sidebar") {
    try {
      if ($chosen.Current.IsOffscreen) {
        $scroll = $null
        $canScroll = $false
        try { $canScroll = $chosen.TryGetCurrentPattern([System.Windows.Automation.ScrollItemPattern]::Pattern, [ref]$scroll) } catch { $canScroll = $false }
        if ($canScroll -and $scroll) { $scroll.ScrollIntoView() }
      }
    } catch {}
  }
  $invoked = Invoke-Allowed $chosen
  if (-not $invoked) { return @{ id = $id; ok = $false; error = "click-failed"; name = $name } }
  if ($target -eq "hang-up" -and -not (Wait-CallEnded)) {
    return @{ id = $id; ok = $false; error = "call-still-live"; name = $name }
  }
  $method = if ($script:LastMethod) { $script:LastMethod } else { "uia-invoke" }
  return @{ id = $id; ok = $true; name = $name; method = $method }
}

Write-Reply @{ id = 0; ok = $true; ready = $true }

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $line = $line.Trim()
  if (-not $line) { continue }
  $id = 0
  try {
    $command = $line | ConvertFrom-Json
    if ($command.id -ne $null) { $id = [int]$command.id }
    $cmd = [string]$command.cmd
    if ($cmd -eq "ping") {
      Write-Reply @{ id = $id; ok = $true }
    } elseif ($cmd -eq "prepare") {
      $ready = Wait-GrokWebTree
      if ($ready) { Write-Reply @{ id = $id; ok = $true } } else { Write-Reply @{ id = $id; ok = $false; error = "no_window" } }
    } elseif ($cmd -eq "focus") {
      $focused = [SecretaryHost.Window]::Focus()
      if ($focused) { Write-Reply @{ id = $id; ok = $true } } else { Write-Reply @{ id = $id; ok = $false; error = "no_window" } }
    } elseif ($cmd -eq "snapshot") {
      Write-Reply (Get-Snapshot $id)
    } elseif ($cmd -eq "volume") {
      $raised = [SecretaryHost.Volume]::RaiseGrok()
      Write-Reply @{ id = $id; ok = [bool]$raised.Ok; before = [double]$raised.Before; after = [double]$raised.After }
    } elseif ($cmd -eq "audio") {
      $audio = [SecretaryHost.Audio]::Read()
      $sessions = @()
      foreach ($session in @($audio.Sessions)) {
        if (-not $session) { continue }
        $sessions += @{ name = [string]$session.Name; peak = [double]$session.Peak; pid = [int]$session.Pid }
      }
      Write-Reply @{
        id = $id
        ok = $true
        renderPeak = [double]$audio.RenderPeak
        micPeak = [double]$audio.MicPeak
        sessionCount = [int]$audio.SessionCount
        sessions = $sessions
      }
    } elseif ($cmd -eq "click") {
      $queries = @()
      if ($command.queries) { $queries = @($command.queries) }
      Write-Reply (Invoke-Click $id ([string]$command.target) $queries)
    } else {
      Write-Reply @{ id = $id; ok = $false; error = "refused" }
    }
  } catch {
    Write-Reply @{ id = $id; ok = $false; error = "bad_command" }
  }
}
