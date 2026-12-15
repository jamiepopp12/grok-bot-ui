# Sets one process's audio-session master volume through ISimpleAudioVolume.
# The API accepts 0.0 to 1.0 only. 1.0 is full level with no extra gain, so it does not clip.
# A level above 1.0 is clamped. Sample gain past that would distort, and this script does not apply it.
param(
  [Parameter(Mandatory = $true)][int]$ProcessId,
  [double]$Level = 1,
  [switch]$GetOnly
)
$ErrorActionPreference = "Stop"
$clamped = [Math]::Min(1.0, [Math]::Max(0.0, $Level))
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class CallSession {
  public static string Apply(int pid, float level, bool readOnly) {
    try {
      var enumerator = (IMMDeviceEnumerator)(object)new MMDeviceEnumerator();
      IMMDevice device;
      enumerator.GetDefaultAudioEndpoint(0, 1, out device);
      Guid iid = typeof(IAudioSessionManager2).GUID;
      object raw;
      device.Activate(ref iid, 23, IntPtr.Zero, out raw);
      var manager = (IAudioSessionManager2)raw;
      IAudioSessionEnumerator sessions;
      manager.GetSessionEnumerator(out sessions);
      int count;
      sessions.GetCount(out count);
      float before = -1;
      bool found = false;
      for (int i = 0; i < count; i++) {
        IAudioSessionControl control;
        if (sessions.GetSession(i, out control) != 0) continue;
        var control2 = control as IAudioSessionControl2;
        if (control2 == null) continue;
        int sessionPid;
        if (control2.GetProcessId(out sessionPid) != 0 || sessionPid != pid) continue;
        var volume = control as ISimpleAudioVolume;
        if (volume == null) continue;
        volume.GetMasterVolume(out before);
        found = true;
        Guid ctx = Guid.Empty;
        if (!readOnly) volume.SetMasterVolume(level, ref ctx);
        float after;
        volume.GetMasterVolume(out after);
        return "before=" + before.ToString("0.00") + " after=" + after.ToString("0.00") + " found=1 note=ISimpleAudioVolume is 0 to 1. 1 is full clean level.";
      }
      return "before=none after=none found=0 note=No audio session for that process. A silent app has no session until it plays. The ceiling stays 1.0.";
    } catch (Exception ex) {
      return "before=none after=none found=0 note=" + ex.GetType().Name;
    }
  }
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumerator {}
  [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceEnumerator {
    int EnumAudioEndpoints(int a, int b, out IMMDevice c);
    int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice device);
    int GetDevice(string id, out IMMDevice device);
    int RegisterEndpointNotificationCallback(IntPtr c);
    int UnregisterEndpointNotificationCallback(IntPtr c);
  }
  [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDevice {
    int Activate(ref Guid iid, int cls, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
    int OpenPropertyStore(int a, out IntPtr b);
    int GetId(out IntPtr id);
    int GetState(out int state);
  }
  [Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionManager2 {
    int GetAudioSessionControl(ref Guid g, int flags, out IAudioSessionControl c);
    int GetSimpleAudioVolume(ref Guid g, int flags, [MarshalAs(UnmanagedType.IUnknown)] out object v);
    int GetSessionEnumerator(out IAudioSessionEnumerator e);
    int RegisterSessionNotification(IntPtr n);
    int UnregisterSessionNotification(IntPtr n);
    int RegisterDuckNotificationNotImpl();
    int UnregisterDuckNotificationNotImpl();
  }
  [Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionEnumerator {
    int GetCount(out int count);
    int GetSession(int index, out IAudioSessionControl session);
  }
  [Guid("F4B1A599-7266-4319-A8CA-E70ACB11E8CD"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionControl {
    int GetState(out int state);
    int GetDisplayName(out IntPtr name);
    int SetDisplayName(string v, ref Guid g);
    int GetIconPath(out IntPtr p);
    int SetIconPath(string v, ref Guid g);
    int GetGroupingParam(out Guid g);
    int SetGroupingParam(ref Guid o, ref Guid g);
    int RegisterAudioSessionNotification(IntPtr n);
    int UnregisterAudioSessionNotification(IntPtr n);
  }
  [Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionControl2 {
    int GetState(out int state);
    int GetDisplayName(out IntPtr name);
    int SetDisplayName(string v, ref Guid g);
    int GetIconPath(out IntPtr p);
    int SetIconPath(string v, ref Guid g);
    int GetGroupingParam(out Guid g);
    int SetGroupingParam(ref Guid o, ref Guid g);
    int RegisterAudioSessionNotification(IntPtr n);
    int UnregisterAudioSessionNotification(IntPtr n);
    int GetSessionIdentifier(out IntPtr id);
    int GetSessionInstanceIdentifier(out IntPtr id);
    int GetProcessId(out int pid);
    int IsSystemSoundsSession();
    int SetDuckingPreference(bool optOut);
  }
  [Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ISimpleAudioVolume {
    int SetMasterVolume(float level, ref Guid ctx);
    int GetMasterVolume(out float level);
    int SetMute(bool mute, ref Guid ctx);
    int GetMute(out bool mute);
  }
}
"@
$result = [CallSession]::Apply($ProcessId, [float]$clamped, [bool]$GetOnly)
Write-Output $result
if ($result -match "note=System\.") { exit 1 }
exit 0
