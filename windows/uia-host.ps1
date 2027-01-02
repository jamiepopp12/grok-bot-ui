# Persistent UI Automation and audio helper for Popp Bot UI 2.5.0.
# Stays running. One JSON command per stdin line, one JSON result per stdout line.
# Commands run strictly one at a time (single reader loop), so actions are serialized.
# Call controls are matched as ControlType.Button only (Hyperlink also allowed for "Return to the voice chat"),
# by exact case-insensitive name, and never when an ancestor is named "Conversation transcript".
# Does not read chat text and does not log secrets.
# Compatible with Windows PowerShell 5.1 and PowerShell 7 (pwsh).
$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName WindowsBase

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

        // fix30: accessibility wake helpers.
        [DllImport("user32.dll")]
        public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam, uint fuFlags, uint uTimeout, out IntPtr lpdwResult);

        [DllImport("user32.dll")]
        public static extern bool EnumChildWindows(IntPtr hWndParent, EnumProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

        // All descendant windows of parent whose class name equals className (ordinal).
        public static IntPtr[] FindChildrenByClass(IntPtr parent, string className)
        {
            System.Collections.Generic.List<IntPtr> found = new System.Collections.Generic.List<IntPtr>();
            if (parent == IntPtr.Zero) return found.ToArray();
            StringBuilder sb = new StringBuilder(256);
            EnumChildWindows(parent, delegate(IntPtr h, IntPtr l)
            {
                sb.Length = 0;
                if (GetClassName(h, sb, sb.Capacity) > 0 && string.Equals(sb.ToString(), className, StringComparison.Ordinal)) found.Add(h);
                return true;
            }, IntPtr.Zero);
            return found.ToArray();
        }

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
        // Z-order only flags: SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE. Never add any other flag here.
        const uint SWP_NOSIZE = 0x0001;
        const uint SWP_NOMOVE = 0x0002;
        const uint SWP_NOACTIVATE = 0x0010;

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
            // Skipped when minimized or hidden. Never pull a minimized window back.
            if (Native.IsIconic(popp) || !Native.IsWindowVisible(popp)) return;
            // Z-order only: SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE. No move, resize, activate, or close.
            Native.SetWindowPos(popp, new IntPtr(-1), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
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
    }
}
'@

Add-Type -TypeDefinition $csharp -Language CSharp

function Write-Reply($payload) {
  Write-Output ($payload | ConvertTo-Json -Compress -Depth 6)
}

# ---- Signal lists (exact names). call-signals.json may override them. ----
$script:LiveSignals = @("Hang up", "Mute", "Unmute")
$script:HangupButtons = @("Hang up", "End and chat")
$script:ReturnToCall = @("Return to the voice chat")
$script:StartButtons = @("Start voice chat")
$script:MuteButtons = @("Mute", "Unmute")
$script:CancelNames = @("Cancel")
$script:EndAndChatNames = @("End and chat")
$signalFile = Join-Path $PSScriptRoot "call-signals.json"
if (Test-Path $signalFile) {
  $loaded = Get-Content $signalFile -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($loaded.live) { $script:LiveSignals = @($loaded.live) }
  if ($loaded.hangup) { $script:HangupButtons = @($loaded.hangup) }
  if ($loaded.returnToCall) { $script:ReturnToCall = @($loaded.returnToCall) }
  if ($loaded.start) { $script:StartButtons = @($loaded.start) }
  if ($loaded.mute) { $script:MuteButtons = @($loaded.mute) }
  if ($loaded.modal) {
    if ($loaded.modal.cancel) { $script:CancelNames = @($loaded.modal.cancel) }
    if ($loaded.modal.endAndChat) { $script:EndAndChatNames = @($loaded.modal.endAndChat) }
  }
}
$script:StartButtons = @($script:StartButtons | Where-Object { $_ -and $_ -ne "Voice chat" -and $_ -ne "Call" })
$script:SnapSeq = 0
$script:LastMethod = ""
$script:PrevHangup = $false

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

$script:WinCheckOk = $false
$script:GrokWinElements = @()
$script:GrokWinHwnds = @()
$script:GrokWinPids = @()
$script:GrokWinCachedAt = [DateTime]::MinValue
$script:GrokWinCacheTtlSec = 15
$script:GrokWinCacheHit = $false
$script:NameCacheReq = $null
try {
  if (-not ("GrokNative.GrokWinCheck" -as [type])) {
    Add-Type -Namespace GrokNative -Name GrokWinCheck -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hWnd);
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
public static int PidOf(IntPtr h) { uint p = 0; GetWindowThreadProcessId(h, out p); return (int)p; }
'@
  }
  $script:WinCheckOk = [bool]("GrokNative.GrokWinCheck" -as [type])
} catch { $script:WinCheckOk = $false }

# Drops every cached Grok window element so the next Get-GrokWindows does a fresh discovery.
function Clear-GrokWindowCache {
  $script:GrokWinElements = @()
  $script:GrokWinHwnds = @()
  $script:GrokWinPids = @()
  $script:GrokWinCachedAt = [DateTime]::MinValue
}

# Returns the cached Grok window elements when the cache is younger than the TTL, the cached pids are still Grok processes,
# and a fresh HwndsFor returns exactly the cached hwnds; else $null.
function Get-CachedGrokWindows {
  if (-not $script:WinCheckOk) { return $null }
  $els = @($script:GrokWinElements)
  $hw = @($script:GrokWinHwnds)
  $pp = @($script:GrokWinPids)
  if ($els.Count -eq 0 -or $hw.Count -ne $els.Count -or $pp.Count -ne $els.Count) { return $null }
  if ($script:GrokWinCachedAt -eq [DateTime]::MinValue -or ((Get-Date) - $script:GrokWinCachedAt).TotalSeconds -ge $script:GrokWinCacheTtlSec) { return $null }
  try {
    $uniq = [int[]]@($pp | ForEach-Object { [int]$_ } | Sort-Object -Unique)
    foreach ($p in $uniq) {
      $proc = [System.Diagnostics.Process]::GetProcessById($p)
      if (-not (Test-GrokProcessName ([string]$proc.ProcessName))) { return $null }
    }
    $now = @([GrokWindows]::HwndsFor($uniq))
    if ($now.Count -ne $hw.Count) { return $null }
    $want = New-Object 'System.Collections.Generic.HashSet[int64]'
    foreach ($h in $hw) { [void]$want.Add([int64]$h) }
    $seen = New-Object 'System.Collections.Generic.HashSet[int64]'
    foreach ($h in $now) {
      $k = [int64]$h
      if (-not $want.Contains($k)) { return $null }
      [void]$seen.Add($k)
    }
    if ($seen.Count -ne $want.Count) { return $null }
  } catch { return $null }
  return ,$els
}

function Get-NameCacheRequest {
  if (-not $script:NameCacheReq) {
    try {
      $r = New-Object System.Windows.Automation.CacheRequest
      $r.Add([System.Windows.Automation.AutomationElement]::NameProperty)
      $script:NameCacheReq = $r
    } catch { return $null }
  }
  return $script:NameCacheReq
}

# One cached UIA round trip for the window tree (ControlType + Name). Falls back to Get-WindowElements on any error.
function Get-SnapshotElements($window) {
  try {
    $selfReq = New-Object System.Windows.Automation.CacheRequest
    $selfReq.TreeScope = [System.Windows.Automation.TreeScope]::Element
    $selfReq.Add([System.Windows.Automation.AutomationElement]::ControlTypeProperty)
    $selfReq.Add([System.Windows.Automation.AutomationElement]::NameProperty)
    $self = $window.GetUpdatedCache($selfReq)
    $request = New-Object System.Windows.Automation.CacheRequest
    $request.TreeScope = [System.Windows.Automation.TreeScope]::Element -bor [System.Windows.Automation.TreeScope]::Descendants
    $request.Add([System.Windows.Automation.AutomationElement]::ControlTypeProperty)
    $request.Add([System.Windows.Automation.AutomationElement]::NameProperty)
    $push = $request.Activate()
    try {
      $all = $window.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
    } finally { $push.Dispose() }
    return @{ cached = $true; elements = @(@($self) + @($all)) }
  } catch {
    return @{ cached = $false; elements = @(Get-WindowElements $window) }
  }
}

# True when a cached snapshot holds no Button/ListItem/Custom/Group/Hyperlink controls (or only the window element itself).
function Test-SnapshotEmpty($snap) {
  if (-not $snap -or -not [bool]$snap.cached) { return $false }
  $els = @($snap.elements)
  if ($els.Count -le 1) { return $true }
  foreach ($element in $els) {
    $type = ""
    try { $type = [string]$element.Cached.ControlType.ProgrammaticName } catch { continue }
    if ($type -match "Button|ListItem|Custom|Group|Hyperlink") { return $false }
  }
  return $true
}

# fix31: uncached read of the call controls only (Buttons and Hyperlinks). Live UIA queries, no CacheRequest.
# Used to confirm a suspicious call state. Falls back to the full uncached walk on any error.
function Get-FreshElements($window) {
  $els = @($window)
  try {
    foreach ($ct in @([System.Windows.Automation.ControlType]::Button, [System.Windows.Automation.ControlType]::Hyperlink)) {
      $cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, $ct)
      $els += @($window.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond))
    }
  } catch {
    return @(Get-WindowElements $window)
  }
  return $els
}

function Get-GrokWindows {
  $script:WindowMiss = ""
  $cached = Get-CachedGrokWindows
  if ($null -ne $cached) {
    $script:GrokWinCacheHit = $true
    return $cached
  }
  $script:GrokWinCacheHit = $false
  Clear-GrokWindowCache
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
  $foundHwnds = @()
  foreach ($hwnd in $hwnds) {
    $key = ([int64]$hwnd).ToString()
    if ($fromTree.ContainsKey($key)) {
      $found += $fromTree[$key]
      $foundHwnds += $hwnd
      continue
    }
    try {
      $element = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]$hwnd)
      if ($element) {
        $found += $element
        $foundHwnds += $hwnd
        $script:WindowMiss = "fromhandle-fallback"
      }
    } catch {
      $script:WindowMiss = "fromhandle-failed pids=$($ids -join ',')"
    }
  }
  if ($found.Count -eq 0 -and -not $script:WindowMiss) { $script:WindowMiss = "fromhandle-empty pids=$($ids -join ',')" }
  if ($found.Count -gt 0 -and $script:WindowMiss -eq "fromhandle-fallback") { $script:WindowMiss = "" }
  if ($script:WinCheckOk -and $found.Count -gt 0 -and $found.Count -eq $hwnds.Count) {
    try {
      $foundPids = @()
      $pidsOk = $true
      foreach ($h in $foundHwnds) {
        $p = [GrokNative.GrokWinCheck]::PidOf([IntPtr]([int64]$h))
        if (-not $ids.Contains($p)) { $pidsOk = $false; break }
        $foundPids += $p
      }
      if ($pidsOk) {
        $script:GrokWinElements = @($found)
        $script:GrokWinHwnds = @($foundHwnds | ForEach-Object { [int64]$_ })
        $script:GrokWinPids = @($foundPids)
        $script:GrokWinCachedAt = Get-Date
      }
    } catch { Clear-GrokWindowCache }
  }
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

# Exact, case-insensitive, whole-name match.
function Test-ExactName([string]$name, $list) {
  if (-not $name) { return $false }
  $label = $name.Trim().ToLowerInvariant()
  foreach ($item in @($list)) {
    $want = ([string]$item).Trim().ToLowerInvariant()
    if ($want -and $label -eq $want) { return $true }
  }
  return $false
}

# StartsWith match. Used ONLY for "Return to the voice chat".
function Test-ReturnName([string]$name) {
  if (-not $name) { return $false }
  $label = $name.Trim().ToLowerInvariant()
  foreach ($item in @($script:ReturnToCall)) {
    $want = ([string]$item).Trim().ToLowerInvariant()
    if ($want -and $label.StartsWith($want, [StringComparison]::Ordinal)) { return $true }
  }
  return $false
}

# True when ANY ancestor is named "Conversation transcript" (the transcript Group, or an equivalent container).
# Fails closed: a broken tree walk or an absurdly deep chain counts as "inside the transcript".
function Test-InTranscript($element) {
  $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
  $req = Get-NameCacheRequest
  $cursor = $element
  $guard = 0
  while ($cursor -and $guard -lt 128) {
    try {
      if ($req) { $cursor = $walker.GetParent($cursor, $req) } else { $cursor = $walker.GetParent($cursor) }
    } catch {
      try { $cursor = $walker.GetParent($cursor) } catch { return $true }
    }
    if (-not $cursor) { return $false }
    $name = ""
    try { if ($req) { $name = [string]$cursor.Cached.Name } else { $name = [string]$cursor.Current.Name } } catch { try { $name = [string]$cursor.Current.Name } catch { $name = "" } }
    if ($name -and $name.Trim().Equals("Conversation transcript", [StringComparison]::OrdinalIgnoreCase)) { return $true }
    $guard++
  }
  return ($guard -ge 128)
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

function Test-MuteName([string]$name) {
  return Test-ExactName $name $script:MuteButtons
}

function Convert-ToggleState($state) {
  if ($state -eq [System.Windows.Automation.ToggleState]::On) { return "on" }
  if ($state -eq [System.Windows.Automation.ToggleState]::Off) { return "off" }
  return "unknown"
}

# Reads the real TogglePattern of a Mute button. Missing pattern or Indeterminate => "unknown".
function Get-ToggleStateText($element) {
  $pattern = $null
  $ok = $false
  try { $ok = $element.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$pattern) } catch { $ok = $false }
  if (-not $ok -or -not $pattern) { return "unknown" }
  try { return Convert-ToggleState $pattern.Current.ToggleState } catch { return "unknown" }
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
    if ($score -gt $bestScore -and -not (Test-InTranscript $element)) {
      $best = $element
      $bestScore = $score
    }
  }
  return $best
}

# Legacy invoker. InvokePattern, then LegacyIAccessible, then a rect click that is only used when the topmost
# window at that point belongs to Grok Bot. Explicit call actions never use this function.
function Invoke-Allowed($element) {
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

function New-NoWindowSnapshot($id, $seq) {
  $why = [string]$script:WindowMiss
  if (-not $why) { $why = "unspecified" }
  return @{
    id = $id; ok = $false; error = "no_window"; ready = $false; call = "unknown"; connecting = $false
    hangup = $false; mute = "unknown"; muted = $null; start = $false; returnToCall = $false; endChatModal = $false
    treeReady = $false; seq = $seq
    startName = ""; hangupName = ""; muteName = ""; returnName = ""; modalNames = @(); modalOpen = $false
    cancelName = ""; endAndChatName = ""; endChat = $false
    windows = 0; signals = @(); candidates = @(); note = $why
  }
}

function Get-Snapshot($id, $fresh = $false) {
  $script:SnapSeq++
  $seq = $script:SnapSeq
  $fresh = [bool]$fresh
  if ($fresh) { Clear-GrokWindowCache }
  $windows = @(Get-GrokWindows)
  if ($windows.Count -eq 0) { return (New-NoWindowSnapshot $id $seq) }
  $usedCache = [bool]$script:GrokWinCacheHit
  $retried = $false
  $wakeAttempts = 0
  $wakeDeadline = $null
  while ($true) {
    $startName = ""
    $hangupName = ""
    $returnName = ""
    $muteName = ""
    $muteState = "unknown"
    $endAndChatName = ""
    $endAndChatHangup = ""
    $cancelName = ""
    $treeReady = $false
    $signals = @()
    $candidates = @()
    $titles = @()
    $connecting = $false
    foreach ($window in $windows) {
      try {
        $title = ""
        try {
          $hwndVal = [int64]$window.Current.NativeWindowHandle
          if ($hwndVal -ne 0) {
            $sb = New-Object System.Text.StringBuilder 512
            $n = [SecretaryHost.Native]::GetWindowText([IntPtr]$hwndVal, $sb, $sb.Capacity)
            if ($n -gt 0) { $title = $sb.ToString() }
          }
        } catch { $title = "" }
        if (-not $title) { $title = [string]$window.Current.Name }
        if ($title -and $titles -notcontains $title) { $titles += $title }
      } catch {}
      if (-not $connecting) { $connecting = Test-Connecting $window }
      if ($fresh) { $snap = @{ cached = $false; elements = @(Get-FreshElements $window) } } else { $snap = Get-SnapshotElements $window }
      # A cold or stale Chromium tree can return a cached scan with no web controls. Fall back to the uncached walk.
      if (Test-SnapshotEmpty $snap) {
        $snap = @{ cached = $false; elements = @(Get-WindowElements $window) }
      }
      $useCache = [bool]$snap.cached
      foreach ($element in @($snap.elements)) {
        $type = ""
        try { if ($useCache) { $type = [string]$element.Cached.ControlType.ProgrammaticName } else { $type = [string]$element.Current.ControlType.ProgrammaticName } } catch { continue }
        if ($type -match "Button|ListItem|Custom|Group|Hyperlink") { $treeReady = $true }
        $button = $type -eq "ControlType.Button"
        $link = $type -eq "ControlType.Hyperlink"
        if (-not $button -and -not $link) { continue }
        $text = ""
        try { if ($useCache) { $text = [string]$element.Cached.Name } else { $text = [string]$element.Current.Name } } catch { continue }
        if (-not $text) { continue }
        $isReturn = Test-ReturnName $text
        if ($link -and -not $isReturn) { continue }
        # Chat messages must never impersonate call controls.
        if (Test-InTranscript $element) { continue }
        if ($candidates.Count -lt 16 -and $text.Length -le 80 -and -not ($candidates -contains $text)) { $candidates += $text }
        $isLive = $button -and (Test-ExactName $text $script:LiveSignals)
        if (($isLive -or $isReturn) -and -not ($signals -contains $text)) { $signals += $text }
        if ($isReturn -and -not $returnName) { $returnName = $text }
        if (-not $button) { continue }
        if ((Test-StartName $text) -and -not $startName) { $startName = $text.Trim() }
        if (Test-HangupName $text) {
          # fix33 C2: "End and chat" is a hang-up label only when no Cancel button is beside it (decided after the scan).
          if (Test-ExactName $text $script:EndAndChatNames) { if (-not $endAndChatHangup) { $endAndChatHangup = $text.Trim() } }
          elseif (-not $hangupName) { $hangupName = $text.Trim() }
        }
        if ((Test-MuteName $text) -and -not $muteName) {
          $muteName = $text.Trim()
          $muteState = Get-ToggleStateText $element
        }
        if ((Test-ExactName $text $script:EndAndChatNames) -and -not $endAndChatName) { $endAndChatName = $text.Trim() }
        if ((Test-ExactName $text $script:CancelNames) -and -not $cancelName) { $cancelName = $text.Trim() }
      }
    }
    # fix33 C2: promote "End and chat" to the hang-up control only when there is no Cancel button (so it is not the End chat modal).
    if (-not $hangupName -and $endAndChatHangup -and -not $cancelName) {
      $hangupName = $endAndChatHangup
      $endAndChatName = ""
    }
    if ($treeReady) { break }
    if ($fresh) { break }
    if (-not $usedCache -or $retried) {
      # fix30: this pass used fresh windows and the tree is still empty. Covered Chromium windows can stop exposing UIA.
      # Wake accessibility (WM_GETOBJECT only), then re-read. At most 2 wakes, bounded to about 1200 ms.
      if (-not $wakeDeadline) { $wakeDeadline = (Get-Date).AddMilliseconds(1200) }
      $grokHwnd = [SecretaryHost.Window]::FindGrok()
      $grokFound = ($grokHwnd -ne [IntPtr]::Zero)
      $grokIconic = $grokFound -and [SecretaryHost.Native]::IsIconic($grokHwnd)
      $treeEmpty = (-not $treeReady) -and ($candidates.Count -eq 0)
      if ((Get-Date) -lt $wakeDeadline -and (Test-ShouldWakeTree $grokFound $grokIconic $treeEmpty $wakeAttempts)) {
        $wakeAttempts++
        [void](Invoke-GrokAccessibilityWake)
        Start-Sleep -Milliseconds 150
        Clear-GrokWindowCache
        $windows = @(Get-GrokWindows)
        if ($windows.Count -eq 0) { return (New-NoWindowSnapshot $id $seq) }
        continue
      }
      break
    }
    # Cached windows gave an empty tree: drop the cache and scan once more against fresh windows.
    Clear-GrokWindowCache
    $retried = $true
    $windows = @(Get-GrokWindows)
    if ($windows.Count -eq 0) { return (New-NoWindowSnapshot $id $seq) }
  }
  $call = "unknown"
  if ($hangupName) { $call = "live" }
  elseif ($connecting) { $call = "connecting" }
  elseif ($startName) { $call = "idle" }
  $endChatModal = [bool]($endAndChatName -ne "")
  $modalOpen = [bool]($endAndChatName -ne "" -and $cancelName -ne "")
  $endChat = [bool]($modalOpen -and -not $hangupName)
  $modalNames = @()
  if ($endChatModal) {
    $modalNames += $endAndChatName
    if ($cancelName) { $modalNames += $cancelName }
  }
  $muted = $null
  if ($muteState -eq "on") { $muted = $true } elseif ($muteState -eq "off") { $muted = $false }
  return @{
    id = $id; ok = $true; ready = $treeReady; call = $call; connecting = $connecting
    hangup = [bool]($hangupName -ne ""); mute = $muteState; muted = $muted
    start = [bool]($startName -ne ""); returnToCall = [bool]($returnName -ne ""); endChatModal = $endChatModal
    treeReady = $treeReady; seq = $seq
    startName = $startName; hangupName = $hangupName; muteName = $muteName; returnName = $returnName
    modalNames = @($modalNames); modalOpen = $modalOpen; cancelName = $cancelName; endAndChatName = $endAndChatName
    endChat = $endChat
    windows = $windows.Count; signals = @($signals); candidates = @($candidates); titles = @($titles); fresh = $fresh
  }
}

# fix31: snapshot with fresh-read confirmation. The normal poll stays one cached scan.
# A suspicious real read (Hang up together with Start voice chat, or a live call whose Hang up vanished)
# is re-read uncached before it is trusted. An unreadable fresh read never replaces the cached one,
# and windows=0 / treeReady=false / errors never count as a call end (call-hold keeps the live state).
function Invoke-Snapshot($id, [bool]$fresh) {
  $snap = Get-Snapshot $id $fresh
  $real = ($snap.ok -eq $true) -and ($snap.treeReady -eq $true)
  if ($real -and -not $fresh) {
    $why = ""
    if ($snap.hangup -and $snap.start) { $why = "hangup+start" }
    elseif ((-not $snap.hangup) -and $script:PrevHangup) { $why = "live-drop" }
    if ($why) {
      $again = Get-Snapshot $id $true
      if (($again.ok -eq $true) -and ($again.treeReady -eq $true)) {
        $again.note = "fresh-confirm $why cached=$($snap.hangup) fresh=$($again.hangup)"
        $snap = $again
      } else {
        $snap.note = "fresh-confirm $why unreadable keep-cached"
      }
    }
  }
  if (($snap.ok -eq $true) -and ($snap.treeReady -eq $true)) { $script:PrevHangup = [bool]$snap.hangup }
  return $snap
}

# Hyperlink is allowed only together with a return-to-call name match.
function Find-ReturnLive {
  foreach ($window in @(Get-GrokWindows)) {
    $snap = Get-SnapshotElements $window
    $useCache = [bool]$snap.cached
    foreach ($element in @($snap.elements)) {
      $type = ""
      try { if ($useCache) { $type = [string]$element.Cached.ControlType.ProgrammaticName } else { $type = [string]$element.Current.ControlType.ProgrammaticName } } catch { continue }
      if ($type -ne "ControlType.Button" -and $type -ne "ControlType.Hyperlink") { continue }
      $text = ""
      try { if ($useCache) { $text = [string]$element.Cached.Name } else { $text = [string]$element.Current.Name } } catch { continue }
      if (-not $text) { continue }
      if (-not (Test-ReturnName $text)) { continue }
      if (Test-InTranscript $element) { continue }
      return @{ element = $element; text = $text }
    }
  }
  return $null
}

# One strict Button scan over the current Grok windows.
function Find-ButtonByNameScan($names) {
  foreach ($window in @(Get-GrokWindows)) {
    foreach ($element in @(Get-Buttons $window)) {
      if (-not (Test-Button $element)) { continue }
      if (-not (Test-ExactName (Get-ButtonName $element) $names)) { continue }
      if (Test-InTranscript $element) { continue }
      return $element
    }
  }
  return $null
}

# Strict Button lookup: ControlType.Button, exact name from $names, not inside the transcript.
# A miss on cached windows clears the cache and retries once against fresh windows.
function Find-ButtonByName($names) {
  $found = Find-ButtonByNameScan $names
  if ($null -ne $found) { return $found }
  if ($script:GrokWinCacheHit) {
    Clear-GrokWindowCache
    return (Find-ButtonByNameScan $names)
  }
  return $null
}

# fix33 C2: hang-up lookup. "Hang up" (and any other non End-and-chat hangup name) is always allowed.
# A hangup name that equals an End-and-chat name is only returned when no Cancel button exists, so the End chat modal is never pressed.
function Find-HangupButton {
  $plain = @($script:HangupButtons | Where-Object { -not (Test-ExactName ([string]$_) $script:EndAndChatNames) })
  if ($plain.Count -gt 0) {
    $found = Find-ButtonByName $plain
    if ($null -ne $found) { return $found }
  }
  $labelled = @($script:HangupButtons | Where-Object { Test-ExactName ([string]$_) $script:EndAndChatNames })
  if ($labelled.Count -eq 0) { return $null }
  if ($null -ne (Find-ButtonByName $script:CancelNames)) { return $null }
  return (Find-ButtonByName $labelled)
}

# fix31 retry fallback: LegacyIAccessible DoDefaultAction on Grok Bot's own "Hang up" Button only
# (strict Button, exact name from call-signals.json, never inside the transcript).
function Invoke-LegacyHangup($element) {
  if (-not $element -or -not (Test-Button $element)) { return $false }
  if (-not (Test-HangupName (Get-ButtonName $element))) { return $false }
  if (Test-InTranscript $element) { return $false }
  $legacy = $null
  $ok = $false
  try { $ok = $element.TryGetCurrentPattern([System.Windows.Automation.LegacyIAccessiblePattern]::Pattern, [ref]$legacy) } catch { $ok = $false }
  if (-not $ok -or -not $legacy) { return $false }
  try { $legacy.DoDefaultAction() } catch { return $false }
  $script:LastMethod = "uia-default"
  return $true
}

function Invoke-HangupLegacyClick($id) {
  $element = Find-HangupButton
  if (-not $element) { return @{ id = $id; ok = $false; error = "hang-up-absent"; name = "" } }
  $name = Get-ButtonName $element
  $script:LastMethod = ""
  if (-not (Invoke-LegacyHangup $element)) { return @{ id = $id; ok = $false; error = "invoke-unavailable"; name = $name } }
  return @{ id = $id; ok = $true; name = $name; method = "uia-default" }
}

function Wait-CallEnded([double]$seconds = 3) {
  $deadline = (Get-Date).AddSeconds($seconds)
  do {
    if (-not (Find-HangupButton) -and -not (Find-ReturnLive)) { return $true }
    Start-Sleep -Milliseconds 75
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

# fix30: pure decision. Wake only for a found, non-minimized window whose tree is empty, within the attempt budget.
function Test-ShouldWakeTree($windowFound, $iconic, $treeEmpty, $attempts, $maxAttempts = 2) {
  if (-not $windowFound) { return $false }
  if ($iconic) { return $false }
  if (-not $treeEmpty) { return $false }
  return ([int]$attempts -lt [int]$maxAttempts)
}

# fix30: ask Chromium to (re)expose its UIA tree for a covered but not minimized Grok window.
# Sends WM_GETOBJECT only. Never moves, resizes, focuses or reorders any window.
function Invoke-GrokAccessibilityWake {
  $WM_GETOBJECT = 0x003D
  $OBJID_CLIENT = -4
  $SMTO_ABORTIFHUNG = 0x2
  $timeoutMs = 300
  $hwnd = [SecretaryHost.Window]::FindGrok()
  if ($hwnd -eq [IntPtr]::Zero) { return $false }
  if ([SecretaryHost.Native]::IsIconic($hwnd)) { return $false }
  $lParam = [IntPtr][int64]$OBJID_CLIENT
  $targets = @($hwnd)
  try { $targets += @([SecretaryHost.Native]::FindChildrenByClass($hwnd, "Chrome_RenderWidgetHostHWND") | Select-Object -First 2) } catch {}
  $sent = $false
  foreach ($target in $targets) {
    $result = [IntPtr]::Zero
    try {
      [void][SecretaryHost.Native]::SendMessageTimeout([IntPtr]$target, [uint32]$WM_GETOBJECT, [IntPtr]::Zero, $lParam, [uint32]$SMTO_ABORTIFHUNG, [uint32]$timeoutMs, [ref]$result)
      $sent = $true
    } catch {}
  }
  $script:LastWakeInfo = "targets=" + @($targets).Count
  return $sent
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
    Start-Sleep -Milliseconds 50
  } while ((Get-Date) -lt $deadline)
  return $false
}

# Pattern-only invoke. No LegacyIAccessible, no coordinate click.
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

function Dismiss-EndChat {
  $end = Find-ButtonByName $script:EndAndChatNames
  $cancel = Find-ButtonByName $script:CancelNames
  if (-not $end -or -not $cancel) { return $false }
  if (-not (Invoke-NamedButton $end)) { return $false }
  # Brief check only. If the modal ignored the click, return at once so transfer.ts can retry click 2.
  $deadline = (Get-Date).AddMilliseconds(200)
  do {
    if (Find-ButtonByName $script:StartButtons) { return $true }
    Start-Sleep -Milliseconds 50
  } while ((Get-Date) -lt $deadline)
  return $false
}

# Legacy "start" fallback. Only clicks when UIA reports a transcript-free Button "Start voice chat" at that point.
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

# Collects Buttons from every window. A stale window that throws is skipped instead of failing the whole pass.
function Get-AllButtons($windows) {
  $buttons = @()
  foreach ($one in @($windows)) {
    try { $buttons += @(Get-Buttons $one) } catch {}
  }
  return $buttons
}

function Invoke-Sidebar($id, $queries) {
  $windows = @(Get-GrokWindows)
  if ($windows.Count -eq 0) { return @{ id = $id; ok = $false; error = "no_window" } }
  if (@($queries).Count -eq 0) { return @{ id = $id; ok = $false; error = "no-queries"; name = "" } }
  $buttons = @(Get-AllButtons $windows)
  $chosen = Find-Sidebar $buttons $queries
  if (-not $chosen) {
    # Stale or cold window tree: drop the cache, let the web tree wake up, then retry on fresh windows for up to 1500 ms.
    Clear-GrokWindowCache
    [void](Wait-GrokWebTree)
    $deadline = (Get-Date).AddMilliseconds(1500)
    while ($true) {
      Clear-GrokWindowCache
      $windows = @(Get-GrokWindows)
      $buttons = @(Get-AllButtons $windows)
      $chosen = Find-Sidebar $buttons $queries
      if ($chosen) { break }
      if ((Get-Date) -ge $deadline) { break }
      Start-Sleep -Milliseconds 150
    }
  }
  if (-not $chosen -and @($buttons).Count -eq 0) {
    # fix30: no buttons at all means an empty tree (covered window). Wake accessibility, then retry within about 1200 ms.
    $wakeDeadline = (Get-Date).AddMilliseconds(1200)
    $wakeAttempts = 0
    while ($true) {
      $grokHwnd = [SecretaryHost.Window]::FindGrok()
      $grokFound = ($grokHwnd -ne [IntPtr]::Zero)
      $grokIconic = $grokFound -and [SecretaryHost.Native]::IsIconic($grokHwnd)
      if (-not (Test-ShouldWakeTree $grokFound $grokIconic (@($buttons).Count -eq 0) $wakeAttempts 4)) { break }
      $wakeAttempts++
      [void](Invoke-GrokAccessibilityWake)
      Start-Sleep -Milliseconds 150
      Clear-GrokWindowCache
      $windows = @(Get-GrokWindows)
      $buttons = @(Get-AllButtons $windows)
      $chosen = Find-Sidebar $buttons $queries
      if ($chosen) { break }
      if ((Get-Date) -ge $wakeDeadline) { break }
    }
  }
  if (-not $chosen) { return @{ id = $id; ok = $false; error = "sidebar-miss"; name = "" } }
  $name = Get-ButtonName $chosen
  try {
    if ($chosen.Current.IsOffscreen) {
      $scroll = $null
      $canScroll = $false
      try { $canScroll = $chosen.TryGetCurrentPattern([System.Windows.Automation.ScrollItemPattern]::Pattern, [ref]$scroll) } catch { $canScroll = $false }
      if ($canScroll -and $scroll) { $scroll.ScrollIntoView() }
    }
  } catch {}
  $script:LastMethod = ""
  $invoked = $false
  try { $invoked = Invoke-Allowed $chosen } catch { $invoked = $false }
  if (-not $invoked) { return @{ id = $id; ok = $false; error = "click-failed"; name = $name } }
  $method = if ($script:LastMethod) { $script:LastMethod } else { "uia-invoke" }
  return @{ id = $id; ok = $true; name = $name; method = $method }
}

# Legacy "click" command. Target names and reply shapes are unchanged.
function Invoke-Click($id, $target, $queries) {
  if ($target -eq "hang-up") {
    $hwnd = [SecretaryHost.Window]::FindGrok()
    if ($hwnd -ne [IntPtr]::Zero -and [SecretaryHost.Native]::IsIconic($hwnd)) { [void](Wait-GrokWebTree) }
  } elseif ($target -eq "sidebar" -or $target -eq "start-voice-chat") {
    [void](Wait-GrokWebTree)
  }
  $windows = @(Get-GrokWindows)
  if ($windows.Count -eq 0) { return @{ id = $id; ok = $false; error = "no_window" } }
  if ($target -eq "sidebar") { return Invoke-Sidebar $id $queries }
  $script:LastMethod = ""
  $chosen = $null
  if ($target -eq "start-voice-chat") {
    $chosen = Find-ButtonByName $script:StartButtons
    if (-not $chosen) {
      if (Dismiss-EndChat) { $chosen = Find-ButtonByName $script:StartButtons }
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
    $chosen = Find-HangupButton
    if (-not $chosen) {
      $back = Find-ReturnLive
      if ($back) {
        [void](Invoke-Allowed $back.element)
        Start-Sleep -Milliseconds 150
        $chosen = Find-HangupButton
      }
    }
    if (-not $chosen) { return @{ id = $id; ok = $false; error = "hang-up-absent"; name = "" } }
  } else {
    return @{ id = $id; ok = $false; error = "refused" }
  }
  $name = Get-ButtonName $chosen
  if ($target -eq "start-voice-chat" -and -not (Test-StartName $name)) { return @{ id = $id; ok = $false; error = "refused"; name = "" } }
  if ($target -eq "hang-up" -and -not (Test-HangupName $name)) { return @{ id = $id; ok = $false; error = "refused"; name = "" } }
  $invoked = Invoke-Allowed $chosen
  if (-not $invoked) { return @{ id = $id; ok = $false; error = "click-failed"; name = $name } }
  if ($target -eq "hang-up" -and -not (Wait-CallEnded 1)) {
    # fix33: the quick 1 s check did not see the call end. Try Grok Bot's own Hang up button once more through
    # LegacyIAccessible inside this same host call (no runner retry needed), then verify strictly again.
    # ok is only reported when neither Hang up nor Return to call is present.
    $legacyTried = $false
    $ended = $false
    $deadline = (Get-Date).AddSeconds(1)
    do {
      $again = Find-HangupButton
      if ((-not $again) -and (-not (Find-ReturnLive))) { $ended = $true; break }
      if ($again -and (-not $legacyTried)) {
        $legacyTried = $true
        if (Invoke-LegacyHangup $again) { $deadline = (Get-Date).AddSeconds(2) }
      }
      Start-Sleep -Milliseconds 75
    } while ((Get-Date) -lt $deadline)
    if (-not $ended) {
      return @{ id = $id; ok = $false; error = "call-still-live"; name = $name }
    }
  }
  $method = if ($script:LastMethod) { $script:LastMethod } else { "uia-invoke" }
  return @{ id = $id; ok = $true; name = $name; method = $method }
}

# ---- Explicit 2.5.0 actions ----

# Find a strict Button by exact name and Invoke it. InvokePattern only.
function Invoke-ExplicitClick($id, $names, [string]$absentError, [bool]$requireModal = $false, [bool]$hangup = $false) {
  $element = $null
  if ($hangup) { $element = Find-HangupButton } else { $element = Find-ButtonByName $names }
  if (-not $element) { return @{ id = $id; ok = $false; error = $absentError; name = "" } }
  if ($requireModal) {
    if (-not (Find-ButtonByName $script:EndAndChatNames)) { return @{ id = $id; ok = $false; error = "modal-absent"; name = "" } }
  }
  $name = Get-ButtonName $element
  $script:LastMethod = ""
  $invoked = $false
  try { $invoked = Invoke-NamedButton $element } catch { return @{ id = $id; ok = $false; error = "click-failed"; name = $name } }
  if (-not $invoked) { return @{ id = $id; ok = $false; error = "invoke-unavailable"; name = $name } }
  return @{ id = $id; ok = $true; name = $name; method = "uia-invoke" }
}

# Mute is a toggle: TogglePattern.Toggle() only. Never Invoke, never a coordinate click.
function Invoke-MuteToggle($id, $target = "") {
  $element = Find-ButtonByName $script:MuteButtons
  if (-not $element) { return @{ id = $id; ok = $false; error = "mute-absent"; name = "" } }
  $name = Get-ButtonName $element
  $pattern = $null
  $ok = $false
  try { $ok = $element.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$pattern) } catch { $ok = $false }
  if (-not $ok -or -not $pattern) { return @{ id = $id; ok = $false; error = "toggle-unsupported"; name = $name; mute = "unknown" } }
  $before = "unknown"
  try { $before = Convert-ToggleState $pattern.Current.ToggleState } catch { $before = "unknown" }
  # fix32 I2: with an explicit target, read the button's own state and toggle only when it differs (no pre-snapshot).
  if (($target -eq "on" -or $target -eq "off") -and $before -eq $target) {
    return @{ id = $id; ok = $true; name = $name; method = "uia-toggle"; mute = $before; muteBefore = $before; pressed = $false }
  }
  if (($target -eq "on" -or $target -eq "off") -and $before -eq "unknown") {
    return @{ id = $id; ok = $false; error = "mute-unknown"; name = $name; mute = "unknown" }
  }
  try { $pattern.Toggle() } catch { return @{ id = $id; ok = $false; error = "toggle-failed"; name = $name; mute = $before } }
  Start-Sleep -Milliseconds 75
  $after = "unknown"
  try { $after = Convert-ToggleState $pattern.Current.ToggleState } catch { $after = "unknown" }
  $muted = $null
  if ($after -eq "on") { $muted = $true } elseif ($after -eq "off") { $muted = $false }
  return @{ id = $id; ok = $true; name = $name; method = "uia-toggle"; mute = $after; muteBefore = $before; muted = $muted }
}

function Test-ProtocolRegistered([string]$scheme) {
  $key = $null
  $cmd = $null
  try {
    $key = [Microsoft.Win32.Registry]::ClassesRoot.OpenSubKey($scheme)
    if (-not $key) { return $false }
    if ($null -eq $key.GetValue("URL Protocol", $null)) { return $false }
    $cmd = $key.OpenSubKey("shell\open\command")
    return [bool]($cmd -ne $null)
  } catch {
    return $false
  } finally {
    if ($cmd) { $cmd.Close() }
    if ($key) { $key.Close() }
  }
}

function Invoke-OpenDeepLink($id, $command) {
  $url = ""
  if ($command.url -ne $null) { $url = ([string]$command.url).Trim() }
  if (-not $url -or $url.Length -gt 2048 -or $url -notmatch '^grokbot://[^\s"<>|^`]+$') {
    return @{ id = $id; ok = $false; error = "blocked_url"; name = "" }
  }
  if (-not (Test-ProtocolRegistered "grokbot")) {
    return @{ id = $id; ok = $false; error = "protocol-not-registered"; name = "" }
  }
  try { Start-Process -FilePath $url } catch { return @{ id = $id; ok = $false; error = "open-failed"; name = "" } }
  return @{ id = $id; ok = $true; name = "grokbot"; method = "start-process" }
}

function Invoke-BoostVolume($id, $command) {
  $script = Join-Path $PSScriptRoot "session-volume.ps1"
  if (-not (Test-Path -LiteralPath $script)) { return @{ id = $id; ok = $false; error = "session-volume-missing" } }
  $grokPid = 0
  $excludePid = 0
  try { if ($command.grokPid -ne $null) { $grokPid = [int]$command.grokPid } } catch { $grokPid = 0 }
  try { if ($command.excludePid -ne $null) { $excludePid = [int]$command.excludePid } } catch { $excludePid = 0 }
  if ($grokPid -lt 0) { $grokPid = 0 }
  if ($excludePid -le 0) {
    $fromEnv = 0
    if ([int]::TryParse([string]$env:POPP_PID, [ref]$fromEnv)) { $excludePid = $fromEnv }
  }
  if ($excludePid -lt 0) { $excludePid = 0 }
  $exe = (Get-Process -Id $PID).Path
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $exe
  $psi.Arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$script`" -GrokPid $grokPid -ExcludePid $excludePid"
  $psi.UseShellExecute = $false
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.CreateNoWindow = $true
  $psi.StandardOutputEncoding = New-Object System.Text.UTF8Encoding $false
  $proc = $null
  try { $proc = [System.Diagnostics.Process]::Start($psi) } catch { return @{ id = $id; ok = $false; error = "session-volume-start-failed" } }
  $outTask = $proc.StandardOutput.ReadToEndAsync()
  $errTask = $proc.StandardError.ReadToEndAsync()
  if (-not $proc.WaitForExit(12000)) {
    try { $proc.Kill() } catch {}
    return @{ id = $id; ok = $false; error = "session-volume-timeout" }
  }
  $proc.WaitForExit()
  $text = [string]$outTask.Result
  [void]$errTask.Result
  $parsed = $null
  try { $parsed = $text | ConvertFrom-Json } catch { $parsed = $null }
  if (-not $parsed) {
    $lines = @($text -split "\r?\n" | Where-Object { $_.Trim() })
    if ($lines.Count -gt 0) {
      try { $parsed = $lines[$lines.Count - 1] | ConvertFrom-Json } catch { $parsed = $null }
    }
  }
  if (-not $parsed) { return @{ id = $id; ok = $false; error = "session-volume-failed" } }
  $names = @($parsed.PSObject.Properties.Name)
  $reply = @{ id = $id; ok = [bool]($proc.ExitCode -eq 0); result = $parsed }
  if ($names -contains "ok") { $reply.ok = [bool]$parsed.ok }
  foreach ($key in @("found", "matchedCount", "before", "after", "error")) {
    if ($names -contains $key) { $reply[$key] = $parsed.$key }
  }
  if ($names -contains "pids") { $reply.pids = @($parsed.pids) }
  return $reply
}

function Invoke-Explicit($id, [string]$cmd, $command) {
  if ($cmd -eq "click-end-and-chat") {
    return Invoke-ExplicitClick $id $script:EndAndChatNames "end-and-chat-absent"
  }
  if ($cmd -eq "click-cancel-modal") {
    return Invoke-ExplicitClick $id $script:CancelNames "cancel-absent" $true
  }
  if ($cmd -eq "click-hangup") {
    $hwnd = [SecretaryHost.Window]::FindGrok()
    if ($hwnd -ne [IntPtr]::Zero -and [SecretaryHost.Native]::IsIconic($hwnd)) { [void](Wait-GrokWebTree) }
    if ([string]$command.method -eq "legacy") { return Invoke-HangupLegacyClick $id }
    return Invoke-ExplicitClick $id $script:HangupButtons "hang-up-absent" $false $true
  }
  if ($cmd -eq "click-start") {
    [void](Wait-GrokWebTree)
    return Invoke-ExplicitClick $id $script:StartButtons "start-absent"
  }
  if ($cmd -eq "click-mute-toggle") { return Invoke-MuteToggle $id ([string]$command.target) }
  if ($cmd -eq "open-deep-link") { return Invoke-OpenDeepLink $id $command }
  if ($cmd -eq "click-sidebar-bot") {
    [void](Wait-GrokWebTree)
    $queries = @()
    if ($command.queries) { $queries = @($command.queries) }
    return Invoke-Sidebar $id $queries
  }
  if ($cmd -eq "boost-volume") { return Invoke-BoostVolume $id $command }
  return @{ id = $id; ok = $false; error = "refused" }
}

$script:ExplicitCommands = @(
  "click-end-and-chat", "click-cancel-modal", "click-hangup", "click-start",
  "click-mute-toggle", "open-deep-link", "click-sidebar-bot", "boost-volume"
)

Write-Reply @{ id = 0; ok = $true; ready = $true; version = "2.5.0" }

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
      Write-Reply (Invoke-Snapshot $id ($command.fresh -eq $true))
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
    } elseif ($script:ExplicitCommands -contains $cmd) {
      Write-Reply (Invoke-Explicit $id $cmd $command)
    } else {
      Write-Reply @{ id = $id; ok = $false; error = "refused" }
    }
  } catch {
    Write-Reply @{ id = $id; ok = $false; error = "bad_command" }
  }
}
