# Popp Bot UI 2.5.0 - session-volume.ps1
# Raises the Grok Bot WASAPI session volume to -Target (0.0 to 1.0, never above 1.0) and unmutes it.
#
# Why 2.4.3 returned before=-1 after=-1:
#   1. It matched one PID only. Grok Bot is Electron/Chromium, and its audio session lives in a
#      child Audio Service / Utility process, not the main window PID.
#   2. It scanned only the default eMultimedia render endpoint. Grok may use eCommunications
#      or a non-default active render device.
#   3. The COM interfaces had no [PreserveSig]. The runtime then treated each "int" return as a
#      hidden [out, retval] slot, so the HRESULT checks (!= 0) read garbage and skipped sessions.
#
# Works in Windows PowerShell 5.1 and PowerShell 7. The C# is kept at C# 5 level and avoids
# System.Core types (no HashSet) so Add-Type compiles on both.
param(
  [int]$GrokPid = 0,
  [double]$Target = 1.0,
  [int]$ExcludePid = 0
)
$ErrorActionPreference = 'Stop'
$inv = [Globalization.CultureInfo]::InvariantCulture

if ([double]::IsNaN($Target)) { $Target = 1.0 }
$Target = [Math]::Min(1.0, [Math]::Max(0.0, $Target))

function Write-Result {
  param(
    [bool]$Ok = $true,
    [bool]$Found = $false,
    [int]$Count = 0,
    [double]$Before = -1,
    [double]$After = -1,
    [int[]]$Pids = @(),
    [string]$Reason = ''
  )
  $safe = ($Reason -replace '[^\w:\.\- ]', '_')
  if ($safe.Length -gt 80) { $safe = $safe.Substring(0, 80) }
  $pidText = (@($Pids) | ForEach-Object { [string]$_ }) -join ','
  $line = '{"ok":' + $Ok.ToString().ToLower() +
    ',"found":' + $Found.ToString().ToLower() +
    ',"matchedCount":' + $Count.ToString($inv) +
    ',"before":' + $Before.ToString('0.##', $inv) +
    ',"after":' + $After.ToString('0.##', $inv) +
    ',"pids":[' + $pidText + ']' +
    ',"reason":"' + $safe + '"}'
  Write-Output $line
}

try {
  # Process snapshot (parent links give us the Chromium child tree).
  $procs = @()
  try {
    $procs = @(Get-CimInstance -ClassName Win32_Process | ForEach-Object {
      [pscustomobject]@{
        Id     = [int]$_.ProcessId
        Parent = [int]$_.ParentProcessId
        Name   = [string]$_.Name
        Path   = [string]$_.ExecutablePath
      }
    })
  } catch {
    # Fallback: no parent links, so only name/path matching works.
    $procs = @(Get-Process | ForEach-Object {
      $pp = $null
      try { $pp = $_.Path } catch { }
      [pscustomobject]@{ Id = [int]$_.Id; Parent = 0; Name = [string]$_.ProcessName; Path = [string]$pp }
    })
  }

  function Add-Tree {
    param([int]$Root, $Set)
    if ($Root -le 0) { return }
    $queue = New-Object 'System.Collections.Generic.Queue[int]'
    if ($Set.Add($Root)) { $queue.Enqueue($Root) }
    while ($queue.Count -gt 0) {
      $cur = $queue.Dequeue()
      foreach ($p in $procs) {
        if ($p.Parent -eq $cur -and $p.Id -ne $cur -and $p.Id -gt 0 -and $Set.Add($p.Id)) {
          $queue.Enqueue($p.Id)
        }
      }
    }
  }

  # a) full descendant tree of -GrokPid
  $grokTree = New-Object 'System.Collections.Generic.HashSet[int]'
  Add-Tree -Root $GrokPid -Set $grokTree

  # Our own UI (and its Electron children) must never be touched.
  $uiTree = New-Object 'System.Collections.Generic.HashSet[int]'
  Add-Tree -Root $ExcludePid -Set $uiTree
  $exclude = New-Object 'System.Collections.Generic.HashSet[int]'
  foreach ($i in $uiTree) { if (-not $grokTree.Contains($i)) { [void]$exclude.Add($i) } }
  if ($ExcludePid -gt 0) { [void]$exclude.Add($ExcludePid) }
  [void]$exclude.Add([int]$PID)

  $cand = New-Object 'System.Collections.Generic.HashSet[int]'
  foreach ($i in $grokTree) { [void]$cand.Add($i) }

  # b) any process whose name or path matches Grok, except GrokBotUI
  foreach ($p in $procs) {
    if (($p.Name -match 'GrokBotUI') -or ($p.Path -match 'GrokBotUI')) {
      [void]$exclude.Add($p.Id)
      continue
    }
    if (($p.Name -match 'Grok') -or ($p.Path -match 'Grok')) { [void]$cand.Add($p.Id) }
  }
  foreach ($i in $exclude) { [void]$cand.Remove($i) }

  if (-not ('GrokSessionVol' -as [type])) {
    Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;

public class GrokSessionResult {
  public int Matched;
  public bool Changed;
  public float MinBefore = -1f;
  public float MinAfter = -1f;
  public List<int> Pids = new List<int>();
}

public static class GrokSessionVol {
  static readonly Regex GrokRx = new Regex("Grok", RegexOptions.IgnoreCase);
  static readonly Regex UiRx = new Regex("GrokBotUI", RegexOptions.IgnoreCase);

  static bool TextMatch(string s) {
    return !string.IsNullOrEmpty(s) && GrokRx.IsMatch(s) && !UiRx.IsMatch(s);
  }

  static void AddDevice(List<IMMDevice> devices, Dictionary<string, bool> seen, IMMDevice d) {
    string id;
    if (d.GetId(out id) != 0 || id == null) id = Guid.NewGuid().ToString();
    if (!seen.ContainsKey(id)) { seen[id] = true; devices.Add(d); }
  }

  // Scans eMultimedia (1) + eCommunications (2) defaults and every active render device.
  public static GrokSessionResult Apply(int[] candidates, int[] excluded, float target) {
    if (target > 1f) target = 1f;
    if (target < 0f) target = 0f;
    var cand = new Dictionary<int, bool>();
    foreach (int c in candidates) cand[c] = true;
    var exc = new Dictionary<int, bool>();
    foreach (int e in excluded) exc[e] = true;

    var result = new GrokSessionResult();
    var enumerator = (IMMDeviceEnumerator)(object)new MMDeviceEnumerator();
    var devices = new List<IMMDevice>();
    var seen = new Dictionary<string, bool>(StringComparer.OrdinalIgnoreCase);

    for (int role = 1; role <= 2; role++) {
      IMMDevice def;
      if (enumerator.GetDefaultAudioEndpoint(0, role, out def) == 0 && def != null) AddDevice(devices, seen, def);
    }
    IMMDeviceCollection col;
    if (enumerator.EnumAudioEndpoints(0, 1, out col) == 0 && col != null) {
      uint n;
      col.GetCount(out n);
      for (uint i = 0; i < n; i++) {
        IMMDevice dev;
        if (col.Item(i, out dev) == 0 && dev != null) AddDevice(devices, seen, dev);
      }
    }

    foreach (var device in devices) {
      try { ScanDevice(device, cand, exc, target, result); } catch (Exception) { }
    }
    return result;
  }

  static void ScanDevice(IMMDevice device, Dictionary<int, bool> cand, Dictionary<int, bool> exc, float target, GrokSessionResult result) {
    Guid iid = typeof(IAudioSessionManager2).GUID;
    object raw;
    if (device.Activate(ref iid, 23, IntPtr.Zero, out raw) != 0 || raw == null) return;
    var manager = (IAudioSessionManager2)raw;
    IAudioSessionEnumerator sessions;
    if (manager.GetSessionEnumerator(out sessions) != 0 || sessions == null) return;
    int count;
    if (sessions.GetCount(out count) != 0) return;

    for (int i = 0; i < count; i++) {
      try {
        IAudioSessionControl ctl;
        if (sessions.GetSession(i, out ctl) != 0 || ctl == null) continue;
        var c2 = ctl as IAudioSessionControl2;
        var vol = ctl as ISimpleAudioVolume;
        if (c2 == null || vol == null) continue;

        int sp;
        if (c2.GetProcessId(out sp) < 0) sp = 0;
        if (sp > 0 && exc.ContainsKey(sp)) continue;

        string inst = null, ident = null, disp = null;
        try { c2.GetSessionInstanceIdentifier(out inst); } catch (Exception) { }
        try { c2.GetSessionIdentifier(out ident); } catch (Exception) { }
        try { c2.GetDisplayName(out disp); } catch (Exception) { }

        bool match = (sp > 0 && cand.ContainsKey(sp)) || TextMatch(inst) || TextMatch(ident) || TextMatch(disp);
        if (!match) continue;

        float before;
        if (vol.GetMasterVolume(out before) != 0) continue;
        bool muted = false;
        vol.GetMute(out muted);
        Guid ctx = Guid.Empty;
        if (muted) { vol.SetMute(false, ref ctx); result.Changed = true; }
        if (before < target - 0.0005f) { vol.SetMasterVolume(target, ref ctx); result.Changed = true; }
        float after = before;
        vol.GetMasterVolume(out after);

        if (result.Matched == 0 || before < result.MinBefore) result.MinBefore = before;
        if (result.Matched == 0 || after < result.MinAfter) result.MinAfter = after;
        result.Matched++;
        if (sp > 0 && !result.Pids.Contains(sp)) result.Pids.Add(sp);
      } catch (Exception) { }
    }
  }

  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumerator {}

  [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceEnumerator {
    [PreserveSig] int EnumAudioEndpoints(int dataFlow, int stateMask, out IMMDeviceCollection devices);
    [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice device);
    [PreserveSig] int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string id, out IMMDevice device);
    [PreserveSig] int RegisterEndpointNotificationCallback(IntPtr client);
    [PreserveSig] int UnregisterEndpointNotificationCallback(IntPtr client);
  }

  [Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceCollection {
    [PreserveSig] int GetCount(out uint count);
    [PreserveSig] int Item(uint index, out IMMDevice device);
  }

  [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDevice {
    [PreserveSig] int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
    [PreserveSig] int OpenPropertyStore(int access, out IntPtr props);
    [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
    [PreserveSig] int GetState(out int state);
  }

  [Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionManager2 {
    [PreserveSig] int GetAudioSessionControl(ref Guid g, int flags, out IAudioSessionControl c);
    [PreserveSig] int GetSimpleAudioVolume(ref Guid g, int flags, [MarshalAs(UnmanagedType.IUnknown)] out object v);
    [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator e);
    [PreserveSig] int RegisterSessionNotification(IntPtr n);
    [PreserveSig] int UnregisterSessionNotification(IntPtr n);
    [PreserveSig] int RegisterDuckNotification(IntPtr id, IntPtr n);
    [PreserveSig] int UnregisterDuckNotification(IntPtr n);
  }

  [Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionEnumerator {
    [PreserveSig] int GetCount(out int count);
    [PreserveSig] int GetSession(int index, out IAudioSessionControl session);
  }

  [Guid("F4B1A599-7266-4319-A8CA-E70ACB11E8CD"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionControl {
    [PreserveSig] int GetState(out int state);
    [PreserveSig] int GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string name);
    [PreserveSig] int SetDisplayName([MarshalAs(UnmanagedType.LPWStr)] string v, ref Guid g);
    [PreserveSig] int GetIconPath([MarshalAs(UnmanagedType.LPWStr)] out string p);
    [PreserveSig] int SetIconPath([MarshalAs(UnmanagedType.LPWStr)] string v, ref Guid g);
    [PreserveSig] int GetGroupingParam(out Guid g);
    [PreserveSig] int SetGroupingParam(ref Guid o, ref Guid g);
    [PreserveSig] int RegisterAudioSessionNotification(IntPtr n);
    [PreserveSig] int UnregisterAudioSessionNotification(IntPtr n);
  }

  [Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionControl2 {
    [PreserveSig] int GetState(out int state);
    [PreserveSig] int GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string name);
    [PreserveSig] int SetDisplayName([MarshalAs(UnmanagedType.LPWStr)] string v, ref Guid g);
    [PreserveSig] int GetIconPath([MarshalAs(UnmanagedType.LPWStr)] out string p);
    [PreserveSig] int SetIconPath([MarshalAs(UnmanagedType.LPWStr)] string v, ref Guid g);
    [PreserveSig] int GetGroupingParam(out Guid g);
    [PreserveSig] int SetGroupingParam(ref Guid o, ref Guid g);
    [PreserveSig] int RegisterAudioSessionNotification(IntPtr n);
    [PreserveSig] int UnregisterAudioSessionNotification(IntPtr n);
    [PreserveSig] int GetSessionIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string id);
    [PreserveSig] int GetSessionInstanceIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string id);
    [PreserveSig] int GetProcessId(out int pid);
    [PreserveSig] int IsSystemSoundsSession();
    [PreserveSig] int SetDuckingPreference([MarshalAs(UnmanagedType.Bool)] bool optOut);
  }

  [Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ISimpleAudioVolume {
    [PreserveSig] int SetMasterVolume(float level, ref Guid ctx);
    [PreserveSig] int GetMasterVolume(out float level);
    [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid ctx);
    [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
  }
}
"@
  }

  $res = [GrokSessionVol]::Apply([int[]]@($cand), [int[]]@($exclude), [float]$Target)

  if ($res.Matched -le 0) {
    Write-Result -Ok $true -Found $false -Count 0 -Before -1 -After -1 -Pids @() -Reason 'no-grok-session'
  } else {
    $why = if ($res.Changed) { 'boosted' } else { 'already-at-target' }
    Write-Result -Ok $true -Found $true -Count $res.Matched -Before $res.MinBefore -After $res.MinAfter -Pids ([int[]]$res.Pids.ToArray()) -Reason $why
  }
  exit 0
} catch {
  Write-Result -Ok $false -Found $false -Count 0 -Before -1 -After -1 -Pids @() -Reason ('error:' + $_.Exception.GetType().Name)
  exit 1
}
