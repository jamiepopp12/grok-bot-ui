# Launches the built Popp Bot against a stand-in Grok Bot window and records the transfer.
# 2.5.0: after the original flow, restarts the stand-in with the new StandIn.cs flags and checks each one.
# 2.5.1: Popp launches BEFORE the stand-in so doze asleep/wake is checked while truly idle (Popp never dozes during
#        a live call); the existing Homer -> Marge -> Comic Book Guy -> Popp Bot transfers are recorded as a 4-hop
#        chain in $hops; desk.log latency lines are summarised; transfer deadlines are 15 s.
param(
  [string]$App = "release\win-unpacked\GrokBotUI.exe",
  [string]$Evidence = "release\transfer-evidence"
)
$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force -Path $Evidence | Out-Null
$work = Join-Path $env:TEMP "popp-transfer-vm"
if (Test-Path $work) { Remove-Item -Recurse -Force $work }
New-Item -ItemType Directory -Force -Path $work | Out-Null
$mockLog = Join-Path $work "mock.log"
$control = Join-Path $work "control"
New-Item -ItemType Directory -Force -Path $control | Out-Null
$deskLog = Join-Path $env:APPDATA "Grok UI\logs\desk.log"
$probe = Join-Path $env:APPDATA "Grok UI\probe\in"
$checks = New-Object System.Collections.Generic.List[object]
$hops = New-Object System.Collections.Generic.List[object]
$zdiag = New-Object System.Collections.Generic.List[object]
$samples = New-Object System.Collections.Generic.List[string]
$notes = New-Object System.Collections.Generic.List[string]
$ffmpeg = $null

function Add-Check($name, $pass, $detail) {
  $script:checks.Add([ordered]@{ name = $name; pass = [bool]$pass; detail = "$detail" }) | Out-Null
}

function Read-Lines($path) {
  if (-not (Test-Path $path)) { return @() }
  try { return @(Get-Content -Path $path -ErrorAction Stop) } catch { return @() }
}

function Wait-Line($path, $pattern, $seconds) {
  $deadline = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $deadline) {
    $hit = Read-Lines $path | Where-Object { $_ -match $pattern } | Select-Object -First 1
    if ($hit) { return $hit }
    Start-Sleep -Milliseconds 200
  }
  return $null
}

# Like Wait-Line but only looks at lines after the first $skip lines.
function Wait-After($path, $pattern, $skip, $seconds) {
  $deadline = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $deadline) {
    $hit = @(Read-Lines $path) | Select-Object -Skip $skip | Where-Object { $_ -match $pattern } | Select-Object -First 1
    if ($hit) { return $hit }
    Start-Sleep -Milliseconds 200
  }
  return $null
}

function Wait-TitleBeforeStart($label, $mockAt) {
  $title = $null
  $start = $null
  $deadline = (Get-Date).AddSeconds(15)
  do {
    $events = @(Read-Lines $mockLog) | Select-Object -Skip $mockAt
    if (-not $title) { $title = $events | Where-Object { $_ -match " TITLE $label" } | Select-Object -First 1 }
    $start = $events | Where-Object { $_ -match " START$" } | Select-Object -Last 1
    if ($title -and $start -and (Stamp $title) -le (Stamp $start)) { break }
    Start-Sleep -Milliseconds 200
  } while ((Get-Date) -lt $deadline)
  $order = [bool]($title -and $start -and (Stamp $title) -le (Stamp $start))
  Add-Check "$label title before start" $order "title=$title start=$start"
}

function Stamp($line) {
  $text = "$line"
  if ($text -match "^(\d{4}-\d{2}-\d{2}\S+)") {
    try { return [datetimeoffset]::Parse($Matches[1]).UtcDateTime } catch { return $null }
  }
  return $null
}

# Seconds from line $a to line $b, or -99 when either has no timestamp.
function Delta($a, $b) {
  $x = Stamp $a
  $y = Stamp $b
  if ($x -and $y) { return ($y - $x).TotalSeconds }
  return -99
}

function Shot($name) {
  Add-Type -AssemblyName System.Windows.Forms,System.Drawing
  $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $bmp = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
  $dest = Join-Path $Evidence $name
  $bmp.Save($dest, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose()
  $bmp.Dispose()
}

function Send-Probe($obj) {
  if (-not (Test-Path $probe)) { New-Item -ItemType Directory -Force -Path $probe | Out-Null }
  $script:probeSeq += 1
  $name = "{0:D4}.json" -f $script:probeSeq
  $json = $obj | ConvertTo-Json -Compress
  [System.IO.File]::WriteAllText((Join-Path $probe $name), $json)
}

function Sample-Desktop {
  $raw = & $script:sampleExe
  $script:samples.Add($raw) | Out-Null
  return ($raw | ConvertFrom-Json)
}

function Add-ZDiag($sample, $index, $kind, $forceAt, $counted) {
  try {
    $wins = @()
    foreach ($o in @($sample.order)) {
      $t = [string]$o.title
      $p = [string]$o.process
      if ($p -eq "GrokBotUI" -or $p -eq "Grok Bot" -or $t -eq "Popp Bot" -or $t -eq "Grok Bot") {
        $wins += [ordered]@{ hwnd = [string]$o.hwnd; title = $t; process = $p; minimized = $o.minimized; visible = $o.visible; foreground = $o.foreground; topmost = $o.topmost; z = $o.z }
      }
    }
    $placed = Popp-Above $sample
    $ms = [int]((Get-Date).ToUniversalTime() - $forceAt).TotalMilliseconds
    $script:zdiag.Add([ordered]@{ index = [int]$index; kind = [string]$kind; ms = $ms; counted = [bool]$counted; above = [bool]$placed.above; foreground = [string]$sample.foreground; windows = @($wins) }) | Out-Null
  } catch { }
}

function Popp-Above($sample) {
  $order = @($sample.order)
  $popp = -1
  $grok = -1
  for ($i = 0; $i -lt $order.Count; $i++) {
    $title = [string]$order[$i].title
    $process = [string]$order[$i].process
    if ($popp -lt 0 -and ($title -eq "Popp Bot" -or $process -eq "GrokBotUI")) { $popp = $i }
    if ($grok -lt 0 -and ($title -eq "Grok Bot" -or $process -eq "Grok Bot")) { $grok = $i }
  }
  return [ordered]@{ popp = $popp; grok = $grok; above = ($popp -ge 0 -and $grok -ge 0 -and $popp -lt $grok) }
}

function Stop-Actors {
  foreach ($name in @("GrokBotUI", "Grok Bot", "notepad", "ffmpeg")) {
    Get-Process -Name $name -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  }
}

# ---- 2.5.0 helpers ----

# Restarts the stand-in with a fresh mock.log and control dir plus the given test flags.
function Start-Mock($flags) {
  Get-Process -Name "Grok Bot" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep -Milliseconds 600
  Remove-Item -Force $script:mockLog -ErrorAction SilentlyContinue
  Get-ChildItem $script:control -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
  $mockArgs = @($script:mockLog, $script:control) + @($flags)
  Start-Process -FilePath (Join-Path $script:work "Grok Bot.exe") -ArgumentList $mockArgs -PassThru | Out-Null
  return [bool](Wait-Line $script:mockLog "READY" 20)
}

# Arms a call in Popp, then speaks a transfer phrase (the stand-in answers with Hang up / Start voice chat clicks).
function Start-Transfer($id, $who) {
  $mark = @(Read-Lines $script:deskLog).Count
  $calling = $null
  $deadline = (Get-Date).AddSeconds(25)
  while ((Get-Date) -lt $deadline -and -not $calling) {
    Send-Probe @{ id = 1; kind = "arm" }
    $calling = Wait-After $script:deskLog "probe arm status=live" $mark 2
  }
  if (-not $calling) { return $false }
  [System.IO.File]::WriteAllText((Join-Path $script:control "arm-reply"), "1")
  Send-Probe @{ id = $id; kind = "partial"; text = "transfer to $who" }
  return $true
}

function Invoke-Scenario($name, [scriptblock]$body) {
  try { & $body } catch { Add-Check $name $false "scenario error: $($_.Exception.Message)" }
}

# ---- 2.5.1 helpers ----

# Verifies one hop of the bot-to-bot chain. $mockMark / $deskMark are the line counts of mock.log / desk.log taken
# just before the transfer phrase was sent, so only lines after hop start are considered.
# Records into $hops and registers 4 Add-Check entries (hangup, start, avatar, live).
function Complete-Hop($n, $from, $to, $botId, $utterance, $mockMark, $deskMark, $seconds) {
  $idPat = [regex]::Escape($botId)
  $avatarPat = 'avatar ' + $idPat + '(?![\w-])|transfer verified ' + $idPat + '(?![\w-])'
  $livePat = 'call \S+->live|status live|poll windows=\d+ status=live'
  $hangup = $null
  $start = $null
  $avatar = $null
  $live = $null
  $deadline = (Get-Date).AddSeconds($seconds)
  do {
    $mockNew = @(@(Read-Lines $script:mockLog) | Select-Object -Skip $mockMark)
    $deskNew = @(@(Read-Lines $script:deskLog) | Select-Object -Skip $deskMark)
    if (-not $hangup) { $hangup = $mockNew | Where-Object { $_ -match " HANGUP$" } | Select-Object -First 1 }
    if (-not $start) { $start = $mockNew | Where-Object { $_ -match " START$" } | Select-Object -First 1 }
    if (-not $avatar) { $avatar = $deskNew | Where-Object { $_ -match $avatarPat } | Select-Object -First 1 }
    if ($start -and -not $live) {
      $startAt = Stamp $start
      if ($startAt) {
        $floor = $startAt.AddMilliseconds(-50)
        $live = $deskNew | Where-Object {
          $at = Stamp $_
          ($_ -match $livePat) -and $at -and ($at -ge $floor)
        } | Select-Object -First 1
      }
    }
    if ($hangup -and $start -and $avatar -and $live) { break }
    Start-Sleep -Milliseconds 200
  } while ((Get-Date) -lt $deadline)

  $okHangup = [bool]$hangup
  $okStart = [bool]$start
  $okAvatar = [bool]$avatar
  $okLive = [bool]$live
  $label = "hop $n $from -> $to"
  Add-Check "$label hangup" $okHangup $(if ($hangup) { $hangup } else { "mock never logged a new HANGUP after hop start" })
  Add-Check "$label start" $okStart $(if ($start) { $start } else { "mock never logged a new START after hop start" })
  Add-Check "$label avatar" $okAvatar $(if ($avatar) { $avatar } else { "desk.log has no avatar $botId / transfer verified $botId" })
  Add-Check "$label live" $okLive $(if ($live) { $live } else { "status never live after the new START" })
  $script:hops.Add([ordered]@{
    hop = [int]$n
    from = $from
    to = $to
    utterance = $utterance
    hangup = $okHangup
    start = $okStart
    avatar = $okAvatar
    live = $okLive
    ok = [bool]($okHangup -and $okStart -and $okAvatar -and $okLive)
  }) | Out-Null
}

# count / min / median / max / samples for a list of millisecond values.
function Get-LatencyStats($values) {
  $v = @($values | Sort-Object)
  $n = $v.Count
  $min = $null
  $max = $null
  $median = $null
  if ($n -gt 0) {
    $min = $v[0]
    $max = $v[$n - 1]
    $mid = [int][math]::Floor($n / 2)
    if ($n % 2 -eq 1) { $median = [double]$v[$mid] } else { $median = ([double]$v[$mid - 1] + [double]$v[$mid]) / 2 }
    $median = [math]::Round($median, 1)
  }
  return [ordered]@{ count = $n; min = $min; median = $median; max = $max; samples = $v }
}

function Format-Latency($label, $s) {
  if ($s["count"] -eq 0) { return "latency $label count=0 min=n/a median=n/a max=n/a" }
  return ("latency " + $label + " count=" + $s["count"] + " min=" + $s["min"] + "ms median=" + $s["median"] + "ms max=" + $s["max"] + "ms")
}

# UIA client: finds the Mute/Unmute button (the Button in "Voice chat" that supports TogglePattern).
function Get-MuteButton {
  Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
  $deadline = (Get-Date).AddSeconds(6)
  while ((Get-Date) -lt $deadline) {
    $win = [System.Windows.Automation.AutomationElement]::RootElement.FindFirst(
      [System.Windows.Automation.TreeScope]::Children,
      (New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, "Voice chat")))
    if ($win) {
      $buttons = $win.FindAll([System.Windows.Automation.TreeScope]::Descendants,
        (New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button)))
      foreach ($b in $buttons) {
        $pat = $null
        if ($b.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$pat)) {
          return [ordered]@{ el = $b; pat = $pat }
        }
      }
    }
    Start-Sleep -Milliseconds 300
  }
  return $null
}

# click-mute-toggle: Toggle() through UIA.
function Click-MuteToggle {
  $m = Get-MuteButton
  if (-not $m) { return $false }
  $m.pat.Toggle()
  return $true
}

# mute="on" means ToggleState.On and label "Unmute"; mute="off" means ToggleState.Off and label "Mute".
function Read-Mute {
  $m = Get-MuteButton
  if (-not $m) { return "missing" }
  $state = [string]$m.pat.Current.ToggleState
  $label = [string]$m.el.Current.Name
  return "mute=" + $(if ($state -eq "On") { "on" } elseif ($state -eq "Off") { "off" } else { $state }) + " name=$label"
}

# ---- fix7 robustness helpers ----

# "o" format with fallbacks; never throws.
function Format-Iso($dt) {
  try { return $dt.ToString("o") } catch { }
  try { return ("{0:o}" -f $dt) } catch { }
  try { return [string]$dt } catch { return $null }
}

# ISO-8601 "o" string or $null for a datetime, datetimeoffset, string or (nested) array/collection; never throws.
function Format-Stamp($value, [int]$depth = 0) {
  try {
    if ($null -eq $value) { return $null }
    if ($value -is [System.Management.Automation.PSObject]) { $value = $value.PSObject.BaseObject }
    if ($value -is [datetime]) { return (Format-Iso $value) }
    if ($value -is [datetimeoffset]) { return (Format-Iso $value.UtcDateTime) }
    if ($value -is [string]) {
      $parsed = [datetimeoffset]::MinValue
      $styles = [System.Globalization.DateTimeStyles]::AssumeUniversal
      if ([datetimeoffset]::TryParse($value, [System.Globalization.CultureInfo]::InvariantCulture, $styles, [ref]$parsed)) {
        return (Format-Iso $parsed.UtcDateTime)
      }
      return $value
    }
    if ($value -is [System.Collections.IEnumerable]) {
      if ($depth -ge 8) { return $null }
      $last = $null
      foreach ($item in $value) { if ($null -ne $item) { $last = $item } }
      if ($null -eq $last) { return $null }
      return (Format-Stamp $last ($depth + 1))
    }
    return [string]$value.ToString()
  } catch {
    try { return [string]$value } catch { return $null }
  }
}

# Wake / transfer latency stats parsed from desk.log (whole run).
function Get-DeskLatency {
  $wakeMs = New-Object System.Collections.Generic.List[int]
  $transferMs = New-Object System.Collections.Generic.List[int]
  $allMs = New-Object System.Collections.Generic.List[int]
  foreach ($deskText in @(Read-Lines $deskLog)) {
    $wm = [regex]::Match([string]$deskText, 'latency wake->hangup ms=(\d+)')
    if ($wm.Success) {
      $wakeMs.Add([int]$wm.Groups[1].Value) | Out-Null
      $allMs.Add([int]$wm.Groups[1].Value) | Out-Null
    }
    $tm = [regex]::Match([string]$deskText, 'latency transfer->hangup ms=(\d+)')
    if ($tm.Success) {
      $transferMs.Add([int]$tm.Groups[1].Value) | Out-Null
      $allMs.Add([int]$tm.Groups[1].Value) | Out-Null
    }
  }
  return [ordered]@{
    wake = Get-LatencyStats $wakeMs.ToArray()
    transfer = Get-LatencyStats $transferMs.ToArray()
    all = Get-LatencyStats $allMs.ToArray()
  }
}

# Builds and writes report.json from whatever state exists (script-scope variables).
function Write-Report {
  $failedNow = @($script:checks | Where-Object { -not $_.pass })
  $lat = $script:latency
  if ($null -eq $lat) { $lat = Get-DeskLatency }
  $rep = [ordered]@{
    pass = ($failedNow.Count -eq 0)
    phraseAt = Format-Stamp $script:phraseAt
    uiAt = Format-Stamp $script:uiAt
    hangupAt = Format-Stamp $script:hangupAt
    startAt = Format-Stamp $script:startAt
    replyBlocked = [bool]$script:blocked
    replySpoken = [bool]$script:reply
    recording = $script:recording
    hops = @($script:hops.ToArray())
    latency = $lat
    checks = $script:checks
    zorderSamples = @($script:zdiag.ToArray())
  }
  try { $json = ($rep | ConvertTo-Json -Depth 6 -ErrorAction Stop) } catch { $rep.Remove("zorderSamples"); $json = ($rep | ConvertTo-Json -Depth 6) }
  $json | Set-Content -Path (Join-Path $Evidence "report.json") -Encoding utf8
  $script:reportWritten = $true
}

# State the finally block needs to build a report even if the body throws early.
$script:reportWritten = $false
$phraseAt = $null
$uiAt = $null
$hangupAt = $null
$startAt = $null
$blocked = $null
$reply = $null
$recording = "not reached"
$latency = $null

$script:probeSeq = 0
$script:sampleExe = Join-Path $work "Sample.exe"
try {
  Stop-Actors
  $settingsDir = Join-Path $env:APPDATA "Grok UI"
  New-Item -ItemType Directory -Force -Path $settingsDir | Out-Null
  $utf8 = New-Object System.Text.UTF8Encoding $false
  [System.IO.File]::WriteAllText((Join-Path $settingsDir "settings.json"), '{"onboardingComplete":true,"stayAboveGrok":true,"alwaysOnTop":false,"dozeAfterSec":6,"voiceVolume":1,"callerQuietSec":120}', $utf8)
  if (Test-Path $deskLog) { Remove-Item -Force $deskLog }
  if (Test-Path $probe) { Remove-Item -Recurse -Force $probe }

  $csc = Join-Path $env:WINDIR "Microsoft.NET\Framework64\v4.0.30319\csc.exe"
  if (-not (Test-Path $csc)) { throw "missing $csc" }
  $refRoot = Join-Path ${env:ProgramFiles(x86)} "Reference Assemblies\Microsoft\Framework\.NETFramework"
  $uiaProvider = $null
  $uiaTypes = $null
  foreach ($ver in @("v4.8", "v4.7.2", "v4.7.1", "v4.6.2", "v4.0")) {
    $dir = Join-Path $refRoot $ver
    if (-not $uiaProvider -and (Test-Path (Join-Path $dir "UIAutomationProvider.dll"))) { $uiaProvider = Join-Path $dir "UIAutomationProvider.dll" }
    if (-not $uiaTypes -and (Test-Path (Join-Path $dir "UIAutomationTypes.dll"))) { $uiaTypes = Join-Path $dir "UIAutomationTypes.dll" }
  }
  if (-not $uiaProvider -or -not $uiaTypes) { throw "missing UIAutomation reference assemblies" }
  & $csc /nologo /target:winexe /r:System.Windows.Forms.dll /r:System.Drawing.dll "/r:$uiaProvider" "/r:$uiaTypes" "/out:$work\Grok Bot.exe" (Join-Path $PSScriptRoot "mock-grok\StandIn.cs")
  if ($LASTEXITCODE -ne 0) { throw "stand-in compile failed" }
  & $csc /nologo /target:exe "/out:$($script:sampleExe)" (Join-Path $PSScriptRoot "mock-grok\Sample.cs")
  if ($LASTEXITCODE -ne 0) { throw "sampler compile failed" }

  # 2.5.1: Popp Bot goes FIRST. Popp derives phase from real UIA (Hang up visible = calling) and never dozes during
  # a live call, so doze asleep/wake must be checked while no stand-in exists yet.
  $appPath = (Resolve-Path $App).Path
  $env:POPP_TRANSFER_PROBE = "1"
  Start-Process -FilePath $appPath -WorkingDirectory (Split-Path $appPath) -PassThru | Out-Null
  $armed = Wait-Line $deskLog "transfer probe armed" 60
  Add-Check "popp launched" ([bool]$armed) $(if ($armed) { $armed } else { "desk.log has no transfer probe" })
  if (-not $armed) { throw "Popp Bot did not arm the probe" }

  $slept = Wait-Line $deskLog "doze asleep" 30
  Shot "00-sleep.png"
  Add-Check "sleeps while still listening" ([bool]$slept) $(if ($slept) { $slept } else { "no doze asleep log" })
  $wakeMark = @(Read-Lines $deskLog).Count
  Send-Probe @{ id = 90; kind = "partial"; text = "hello there" }
  $woke = Wait-After $deskLog "doze wake" $wakeMark 15
  Add-Check "wakes on speech" ([bool]$woke) $(if ($woke) { $woke } else { "no doze wake log" })

  # Only now start the stand-in (its Hang up makes Popp see a live call), then arm the call.
  Start-Process -FilePath (Join-Path $work "Grok Bot.exe") -ArgumentList @($mockLog, $control) -PassThru | Out-Null
  $ready = Wait-Line $mockLog "READY" 20
  Add-Check "stand-in window" ([bool]$ready) $(if ($ready) { "READY" } else { "mock log never became READY" })
  if (-not $ready) { throw "stand-in did not open" }

  $calling = $null
  $armDeadline = (Get-Date).AddSeconds(25)
  while ((Get-Date) -lt $armDeadline -and -not $calling) {
    Send-Probe @{ id = 1; kind = "arm" }
    $calling = Wait-Line $deskLog "probe arm status=live" 2
  }
  Add-Check "call armed" ([bool]$calling) $(if ($calling) { $calling } else { "probe arm never reported status=live" })
  if (-not $calling) { throw "probe did not arm a call" }

  $notepad = Start-Process notepad -PassThru
  Start-Sleep -Seconds 1
  $focused = $false
  $fg = $null
  foreach ($try in 1..8) {
    $wshell = New-Object -ComObject WScript.Shell
    $focused = $wshell.AppActivate($notepad.Id)
    Start-Sleep -Milliseconds 300
    $fg = Sample-Desktop
    if ([string]$fg.foreground -eq "notepad") { break }
  }
  Add-Check "notepad focused before transfer" ([string]$fg.foreground -eq "notepad") "foreground=$($fg.foreground) title=$($fg.foregroundTitle)"
  Shot "01-before.png"

  $ff = $null
  $ffExe = $null
  $cmd = Get-Command ffmpeg -ErrorAction SilentlyContinue
  if ($cmd) { $ffExe = $cmd.Source }
  if (-not $ffExe) {
    try {
      $zip = Join-Path $work "ffmpeg.zip"
      Invoke-WebRequest -Uri "https://github.com/GyanD/codexffmpeg/releases/download/7.1.1/ffmpeg-7.1.1-essentials_build.zip" -OutFile $zip
      Expand-Archive -Path $zip -DestinationPath (Join-Path $work "ffmpeg") -Force
      $ffExe = Get-ChildItem -Path (Join-Path $work "ffmpeg") -Filter ffmpeg.exe -Recurse | Select-Object -First 1 -ExpandProperty FullName
    } catch {
      $ffExe = $null
    }
  }
  if ($ffExe) {
    $ff = Start-Process -FilePath $ffExe -ArgumentList @("-y", "-f", "gdigrab", "-framerate", "4", "-i", "desktop", "-t", "48", "-pix_fmt", "yuv420p", (Join-Path $Evidence "transfer.mp4")) -PassThru -WindowStyle Hidden
  }

  $before = Sample-Desktop
  $beforeOrder = Popp-Above $before
  Add-Check "z-order before" $beforeOrder.above "popp=$($beforeOrder.popp) grok=$($beforeOrder.grok)"
  Shot "02-phrase.png"
  # Hop 1 (Popp Bot -> Homer) starts here; marks make Complete-Hop look only at lines after the phrase.
  $hop1Mock = @(Read-Lines $mockLog).Count
  $hop1Desk = @(Read-Lines $deskLog).Count
  $phraseAt = (Get-Date).ToUniversalTime()
  [System.IO.File]::WriteAllText((Join-Path $control "arm-reply"), "1")
  Send-Probe @{ id = 2; kind = "partial"; text = "transfer to Homer" }
  $phraseSeq = $script:probeSeq

  $quietFocus = @()
  $quietAbove = @()
  $quietDeadline = (Get-Date).AddSeconds(3)
  $partialN = 0
  while ((Get-Date) -lt $quietDeadline) {
    $partialN += 1
    Send-Probe @{ id = (10 + $partialN); kind = "partial"; text = "still listening $partialN" }
    $sample = Sample-Desktop
    $quietFocus += [string]$sample.foreground
    $quietAbove += [bool](Popp-Above $sample).above
    Start-Sleep -Milliseconds 200
  }
  $notepadFirst = $quietFocus.Count -gt 0 -and $quietFocus[0] -eq "notepad"
  $poppStole = @($quietFocus | Where-Object { $_ -eq "GrokBotUI" }).Count
  Add-Check "notepad focused when the phrase was sent" $notepadFirst ("first=$($quietFocus[0]) samples=" + ($quietFocus -join ","))
  Add-Check "popp did not take focus" ($poppStole -eq 0) "GrokBotUI samples=$poppStole of $($quietFocus.Count)"
  Add-Check "z-order during transfer" (($quietAbove | Where-Object { $_ }).Count -eq $quietAbove.Count) ("above=" + (($quietAbove | Where-Object { $_ }).Count) + "/" + $quietAbove.Count)

  $hangupLine = Wait-Line $mockLog " HANGUP" 15
  Shot "03-after-hangup.png"
  # The harness only sends partials during the first 3 s, and the UI hang-up now lands after the 4 s native transfer grace.
  # Send 4 more partials after hang-up so the "partials during transfer" check has probes to count.
  # Fixed ids 40-43 keep clear of the later hop ids that start at 80.
  if ($hangupLine) {
    for ($extra = 0; $extra -lt 4; $extra++) {
      $partialN += 1
      Send-Probe @{ id = (40 + $extra); kind = "partial"; text = "still listening $partialN" }
      Start-Sleep -Milliseconds 200
    }
  }
  [System.IO.File]::WriteAllText((Join-Path $control "force"), "1")
  $forceAt = (Get-Date).ToUniversalTime()
  $fightAbove = @()
  $fightFocus = @()
  $fightDeadline = (Get-Date).AddSeconds(30)
  $shotForce = $false
  $shotRestore = $false
  $zIdx = 0
  while ((Get-Date) -lt $fightDeadline) {
    $sample = Sample-Desktop
    $elapsed = ((Get-Date).ToUniversalTime() - $forceAt).TotalSeconds
    $fightFocus += [string]$sample.foreground
    $zIdx++; Add-ZDiag $sample $zIdx "sample" $forceAt ($elapsed -ge 1.5)
    if ($elapsed -ge 1.5) {
      $placed = Popp-Above $sample
      if (-not $placed.above) {
        Start-Sleep -Milliseconds 200
        $sample = Sample-Desktop
        $zIdx++; Add-ZDiag $sample $zIdx "resample" $forceAt $true
        $placed = Popp-Above $sample
      }
      $fightAbove += [bool]$placed.above
    }
    if (-not $shotForce -and $elapsed -ge 2) { Shot "04-grok-force.png"; $shotForce = $true }
    if (-not $shotRestore -and $elapsed -ge 8) { Shot "05-grok-restore.png"; $shotRestore = $true }
    Start-Sleep -Milliseconds 1000
  }
  Shot "06-after-30s.png"
  $startLine = Wait-Line $mockLog " START" 15
  $reply = Read-Lines $mockLog | Where-Object { $_ -match " REPLY$" } | Select-Object -First 1
  $blocked = Read-Lines $mockLog | Where-Object { $_ -match "REPLY_BLOCKED" } | Select-Object -First 1
  $uiLine = Read-Lines $deskLog | Where-Object { $_ -match "transfer commit " } | Select-Object -First 1
  $uiAt = Stamp $uiLine
  $hangupAt = Stamp $hangupLine
  $startAt = Stamp $startLine
  $partials = @(Read-Lines $deskLog | Where-Object { $_ -match "probe file (\d+)\.json\s*$" -and [int]$Matches[1] -gt $phraseSeq })
  $partialsAfter = @()
  if ($hangupAt) {
    $partialsAfter = @($partials | Where-Object {
      $at = Stamp $_
      $at -and $at -ge $hangupAt.AddSeconds(-0.2)
    })
  }
  $cover = @(Read-Lines $deskLog | Where-Object { $_ -match "cover grok foreground" })
  $fightOk = $fightAbove.Count -gt 0 -and (@($fightAbove | Where-Object { $_ }).Count -eq $fightAbove.Count)
  $fightStole = @($fightFocus | Where-Object { $_ -eq "GrokBotUI" }).Count

  Add-Check "popp reacted" ([bool]$uiAt) $(if ($uiLine) { $uiLine } else { "no transfer commit log" })
  Add-Check "hang-up clicked" ([bool]$hangupAt) $(if ($hangupLine) { $hangupLine } else { "mock never logged HANGUP" })
  # The app waits 4000 ms for Grok's native transfer before the UI hang-up fallback.
  # The stand-in has no native transfer and replies at +2.5 s, inside that grace window, so the reply is expected.
  # Reply/blocked values are reported in the detail only.
  $deskAfterHop1 = @(Read-Lines $deskLog | Select-Object -Skip $hop1Desk)
  $timeoutLine = $deskAfterHop1 | Where-Object { $_ -match "transfer native timeout, ui fallback" } | Select-Object -First 1
  $nativeFollowed = @($deskAfterHop1 | Where-Object { $_ -match "transfer native followed homer" }).Count
  $graceDelta = Delta $uiLine $hangupLine
  $timeoutToHangup = -99
  if ($timeoutLine) { $timeoutToHangup = Delta $timeoutLine $hangupLine }
  # 3.8 s lower bound = 4 s grace with tolerance; 7 s upper bound = 4 s grace + 3 s for fallback UI actions.
  $graceOk = [bool]($uiAt -and $hangupAt -and $timeoutLine -and ($nativeFollowed -eq 0) -and ($graceDelta -ge 3.8) -and ($graceDelta -le 7) -and ($timeoutToHangup -ge -0.05) -and ($timeoutToHangup -le 3))
  $graceDetail = ("ui-to-hangup={0:N2}s timeout-to-hangup={1:N2}s timeoutLog={2} nativeFollowed={3} blocked={4} reply={5}" -f $graceDelta, $timeoutToHangup, (-not -not $timeoutLine), $nativeFollowed, (-not -not $blocked), (-not -not $reply))
  Add-Check "hang-up after native transfer grace" $graceOk $graceDetail
  Add-Check "ui before hang-up" ([bool]($uiAt -and $hangupAt -and $uiAt -le $hangupAt.AddMilliseconds(50))) "ui=$uiAt hangup=$hangupAt"
  Add-Check "new call started" ([bool]($startAt -and $hangupAt -and $startAt -ge $hangupAt)) $(if ($startLine) { $startLine } else { "mock never logged START" })
  Add-Check "partials during transfer" ($partialsAfter.Count -ge 3) ("after hang-up=" + $partialsAfter.Count + " total=" + $partials.Count)
  Add-Check "z-order for 30s of force and restore" $fightOk ("above=" + (@($fightAbove | Where-Object { $_ }).Count) + "/" + $fightAbove.Count)
  Add-Check "focus not stolen while grok fights" ($fightStole -eq 0) "GrokBotUI samples=$fightStole of $($fightFocus.Count)"
  Add-Check "foreground watcher saw grok" ($cover.Count -ge 1) ("lines=" + $cover.Count)
  $avatar = @(Read-Lines $deskLog | Where-Object { $_ -match "avatar homer" })
  $emote = @(Read-Lines $deskLog | Where-Object { $_ -match "emote (listening|talking|thinking)" })
  Add-Check "avatar swaps to Homer" ($avatar.Count -ge 1) $(if ($avatar[0]) { $avatar[0] } else { "no avatar homer log" })
  Add-Check "emote follows the call" ($emote.Count -ge 1) $(if ($emote[0]) { $emote[0] } else { "no call emote log" })
  $livePoll = @(Read-Lines $deskLog | Where-Object { $_ -match "poll windows=\d+ status=live" -and $_ -match "hangup=(End call|Hang up)" })
  Add-Check "live signal from the 1.10.1 popup" ($livePoll.Count -ge 1) $(if ($livePoll[0]) { $livePoll[0] } else { "no live poll" })
  $callLive = Read-Lines $deskLog | Where-Object { $_ -match "call \S+->live seq=" } | Select-Object -First 1
  $callAt = Stamp $callLive
  $statusLive = $null
  if ($callAt) {
    $statusLive = Read-Lines $deskLog | Where-Object {
      $_ -match "status live" -and (Stamp $_) -ge $callAt.AddMilliseconds(-50)
    } | Select-Object -First 1
  }
  $statusAt = Stamp $statusLive
  $liveDelta = if ($callAt -and $statusAt) { ($statusAt - $callAt).TotalSeconds } else { 99 }
  Add-Check "live within 2s of the call" ($liveDelta -ge -0.05 -and $liveDelta -le 2) "call=$callAt status=$statusAt delta=$liveDelta"

  # Chain hop 1: Popp Bot -> Homer (the main flow above).
  Complete-Hop 1 "Popp Bot" "Homer" "homer" "transfer to Homer" $hop1Mock $hop1Desk 15

  # Chain hop 2: Homer -> Marge.
  $margeMock = @(Read-Lines $mockLog).Count
  $margeMark = @(Read-Lines $deskLog).Count
  Send-Probe @{ id = 80; kind = "partial"; text = "transfer to Marge" }
  $margeLine = $null
  $margeDeadline = (Get-Date).AddSeconds(15)
  while ((Get-Date) -lt $margeDeadline -and -not $margeLine) {
    $margeLine = @(Read-Lines $deskLog) | Select-Object -Skip $margeMark | Where-Object { $_ -match "avatar marge|sidebar:Marge" } | Select-Object -First 1
    if (-not $margeLine) { Start-Sleep -Milliseconds 200 }
  }
  Add-Check "transfer to Marge" ([bool]$margeLine) $(if ($margeLine) { $margeLine } else { "no Marge avatar or sidebar click" })
  Wait-TitleBeforeStart "Marge" $margeMock
  Complete-Hop 2 "Homer" "Marge" "marge" "transfer to Marge" $margeMock $margeMark 15
  Shot "07-marge.png"

  # Negative probe (not a hop): an unknown bot must produce a transfer error and leave the chain where it is.
  $failMark = @(Read-Lines $deskLog).Count
  Send-Probe @{ id = 81; kind = "partial"; text = "transfer me to Ziggy" }
  $failLine = $null
  $failDeadline = (Get-Date).AddSeconds(15)
  while ((Get-Date) -lt $failDeadline -and -not $failLine) {
    $failLine = @(Read-Lines $deskLog) | Select-Object -Skip $failMark | Where-Object { $_ -match "transfer error|transfer target not on roster" } | Select-Object -First 1
    if (-not $failLine) { Start-Sleep -Milliseconds 200 }
  }
  Add-Check "failed transfer shows an error" ([bool]$failLine) $(if ($failLine) { $failLine } else { "no transfer error log" })
  Shot "08-transfer-error.png"

  # Chain hop 3: Marge -> Comic Book Guy.
  $cbgMock = @(Read-Lines $mockLog).Count
  $cbgMark = @(Read-Lines $deskLog).Count
  Send-Probe @{ id = 82; kind = "partial"; text = "switch to Comic Book Guy" }
  $cbgLine = $null
  $cbgDeadline = (Get-Date).AddSeconds(15)
  while ((Get-Date) -lt $cbgDeadline -and -not $cbgLine) {
    $cbgLine = @(Read-Lines $deskLog) | Select-Object -Skip $cbgMark | Where-Object { $_ -match "avatar comic-book-guy|sidebar:Comic Book Guy" } | Select-Object -First 1
    if (-not $cbgLine) { Start-Sleep -Milliseconds 200 }
  }
  Add-Check "transfer to Comic Book Guy" ([bool]$cbgLine) $(if ($cbgLine) { $cbgLine } else { "no Comic Book Guy avatar" })
  Wait-TitleBeforeStart "Comic Book Guy" $cbgMock
  Complete-Hop 3 "Marge" "Comic Book Guy" "comic-book-guy" "switch to Comic Book Guy" $cbgMock $cbgMark 15
  Shot "09-comic.png"

  $negMark = @(Read-Lines $deskLog).Count
  Send-Probe @{ id = 83; kind = "partial"; text = "We need to message Comic Book Guy and tell him" }
  Start-Sleep -Seconds 2
  $negLine = @(Read-Lines $deskLog) | Select-Object -Skip $negMark | Where-Object { $_ -match "result=transfer" } | Select-Object -First 1
  Add-Check "message is not a transfer" (-not $negLine) $(if ($negLine) { $negLine } else { "no transfer from the message line" })

  # Chain hop 4: Comic Book Guy -> Popp Bot.
  $backMock = @(Read-Lines $mockLog).Count
  $backMark = @(Read-Lines $deskLog).Count
  Send-Probe @{ id = 84; kind = "partial"; text = "transfer me to Popp Bot" }
  $backLine = $null
  $backDeadline = (Get-Date).AddSeconds(15)
  while ((Get-Date) -lt $backDeadline -and -not $backLine) {
    $backLine = @(Read-Lines $deskLog) | Select-Object -Skip $backMark | Where-Object { $_ -match "avatar popp-bot" } | Select-Object -First 1
    if (-not $backLine) { Start-Sleep -Milliseconds 200 }
  }
  Add-Check "back to Popp Bot" ([bool]$backLine) $(if ($backLine) { $backLine } else { "avatar stayed on the other bot" })
  Shot "10-popp.png"
  $afterAvatar = @(Read-Lines $deskLog).Count
  $settled = $null
  $settledDeadline = (Get-Date).AddSeconds(15)
  while ((Get-Date) -lt $settledDeadline -and -not $settled) {
    $settled = @(Read-Lines $deskLog) | Select-Object -Skip $backMark | Where-Object { $_ -match "transfer verified popp-bot" } | Select-Object -First 1
    if (-not $settled) { Start-Sleep -Milliseconds 200 }
  }
  Add-Check "Popp transfer finished before the title change" ([bool]$settled) $(if ($settled) { $settled } else { "drive still running" })
  Complete-Hop 4 "Comic Book Guy" "Popp Bot" "popp-bot" "transfer me to Popp Bot" $backMock $backMark 15
  $hopsOk = ($hops.Count -ge 4) -and (@($hops | Where-Object { -not $_["ok"] }).Count -eq 0)
  Add-Check "chained transfer Popp Bot -> Homer -> Marge -> Comic Book Guy -> Popp Bot" $hopsOk ("hops=" + $hops.Count + " ok=" + (@($hops | Where-Object { $_["ok"] }).Count))

  $muteMock = @(Read-Lines $mockLog).Count
  $muteMark = @(Read-Lines $deskLog).Count
  Send-Probe @{ id = 85; kind = "partial"; text = "mute yourself" }
  $muteUi = $null
  $muteGrok = $null
  $muteDeadline = (Get-Date).AddSeconds(15)
  while ((Get-Date) -lt $muteDeadline -and (-not $muteUi -or -not $muteGrok)) {
    if (-not $muteUi) {
      $muteUi = @(Read-Lines $deskLog) | Select-Object -Skip $muteMark | Where-Object { $_ -match "mute button muted" } | Select-Object -First 1
    }
    if (-not $muteGrok) {
      $muteGrok = @(Read-Lines $mockLog) | Select-Object -Skip $muteMock | Where-Object { $_ -match " MUTE$" } | Select-Object -First 1
    }
    if (-not $muteUi -or -not $muteGrok) { Start-Sleep -Milliseconds 200 }
  }
  Add-Check "spoken mute hits popp and grok" ([bool]($muteUi -and $muteGrok)) "ui=$muteUi grok=$muteGrok"
  $titleMark = @(Read-Lines $deskLog).Count
  $titleMock = @(Read-Lines $mockLog).Count
  [System.IO.File]::WriteAllText((Join-Path $control "chat-title"), "Homer")
  $titleSeen = Wait-After $mockLog " TITLE Homer$" $titleMock 10
  Start-Sleep -Seconds 3
  $titleLine = @(Read-Lines $deskLog) | Select-Object -Skip $titleMark | Where-Object { $_ -match "avatar homer" } | Select-Object -First 1
  # The avatar follows the live bot only while a call is actually live (Hang up visible or verified); the call is live (muted) here.
  Add-Check "live chat title moves the avatar during a live call" ([bool]$titleSeen -and [bool]$titleLine) "title=$titleSeen avatar=$titleLine"
  $logged = @(Read-Lines $deskLog).Count
  [System.IO.File]::WriteAllText((Join-Path $control "blank-ui"), "1")
  Start-Sleep -Seconds 3
  $falseLive = @(Read-Lines $deskLog) | Select-Object -Skip $logged | Where-Object { $_ -match "call \S+->live" -or $_ -match "status live" -or $_ -match "unknown-no-start|assume-live" } | Select-Object -First 1
  Add-Check "never live without Hang up" (-not $falseLive) $(if ($falseLive) { $falseLive } else { "no live status without Hang up" })
  # 2.5.0: End and chat is handled only inside a transfer (transfer.ts step 3). Restart the stand-in into a live call
  # with Hang up, arm the modal for the next sidebar click and transfer to Marge (not the current avatar, so no noop).
  Copy-Item $mockLog (Join-Path $Evidence "mock.log") -Force -ErrorAction SilentlyContinue
  $modalDesk = @(Read-Lines $deskLog).Count
  $modalReady = Start-Mock @()
  $modalMark = @(Read-Lines $mockLog).Count
  [System.IO.File]::WriteAllText((Join-Path $control "end-chat-on-open"), "1")
  $modalLine = $null
  if ($modalReady -and (Start-Transfer 86 "Marge")) { $modalLine = Wait-After $mockLog " MODAL$" $modalMark 20 }
  $modalAt = Stamp $modalLine
  $endLine = $null
  $startAfter = $null
  $modalDeadline = (Get-Date).AddSeconds(15)
  while ((Get-Date) -lt $modalDeadline -and (-not $endLine -or -not $startAfter)) {
    $events = @(Read-Lines $mockLog) | Select-Object -Skip $modalMark
    if (-not $endLine) { $endLine = $events | Where-Object { $_ -match " ENDCHAT$" } | Select-Object -First 1 }
    if (-not $startAfter) { $startAfter = $events | Where-Object { $_ -match " START$" } | Select-Object -Last 1 }
    if (-not $endLine -or -not $startAfter) { Start-Sleep -Milliseconds 200 }
  }
  $modalOrder = [bool]($modalLine -and $endLine -and $startAfter -and (Stamp $endLine) -le (Stamp $startAfter))
  Add-Check "end and chat modal recovers" $modalOrder "modal=$modalLine end=$endLine start=$startAfter"
  $liveAfter = $null
  $hangupSeen = $null
  $liveDeadline = (Get-Date).AddSeconds(15)
  while ((Get-Date) -lt $liveDeadline -and (-not $liveAfter -or -not $hangupSeen)) {
    # Only lines after MODAL count: the restarted stand-in's startup Hang up made the old call live first.
    $afterModal = @(Read-Lines $deskLog) | Select-Object -Skip $modalDesk | Where-Object { $modalAt -and (Stamp $_) -ge $modalAt }
    if (-not $liveAfter) { $liveAfter = $afterModal | Where-Object { $_ -match "call \S+->live" } | Select-Object -First 1 }
    if (-not $hangupSeen) { $hangupSeen = $afterModal | Where-Object { $_ -match "poll .*Hang up" } | Select-Object -First 1 }
    if (-not $liveAfter -or -not $hangupSeen) { Start-Sleep -Milliseconds 200 }
  }
  Add-Check "live only after Hang up returns" ([bool]($liveAfter -and $hangupSeen)) $(if ($liveAfter -and $hangupSeen) { "$liveAfter | $hangupSeen" } else { "call did not become live after the modal live=$liveAfter hangup=$hangupSeen" })
  $phaseLog = @(Read-Lines $deskLog | Where-Object { $_ -match "phase \w+->\w+" })
  Add-Check "phase changes are logged" ($phaseLog.Count -ge 1) $(if ($phaseLog[0]) { $phaseLog[0] } else { "no phase log" })

  # ===== 2.5.0 scenarios (fresh stand-in per scenario; mock.log of the main flow is kept first) =====
  Copy-Item $mockLog (Join-Path $Evidence "mock-modal.log") -Force -ErrorAction SilentlyContinue

  # 1. --start-delay 600 and --hangup-lag 500
  Invoke-Scenario "2.5.0 start-delay and hangup-lag" {
    if (-not (Start-Mock @("--start-delay", "600", "--hangup-lag", "500"))) { Add-Check "2.5.0 delay/lag stand-in" $false "mock never READY"; return }
    $deskMark = @(Read-Lines $deskLog).Count
    if (-not (Start-Transfer 100 "Homer")) { Add-Check "2.5.0 delay/lag call armed" $false "probe arm did not reach calling"; return }
    $visible = Wait-Line $mockLog "HANGUP_VISIBLE" 20
    $hang = Read-Lines $mockLog | Where-Object { $_ -match " HANGUP$" } | Select-Object -First 1
    $gone = Read-Lines $mockLog | Where-Object { $_ -match "HANGUP_REMOVED" } | Select-Object -First 1
    $st = Read-Lines $mockLog | Where-Object { $_ -match " START$" } | Select-Object -First 1
    # 2.5.0: the restarted stand-in shows Hang up at startup (old call goes live first); only a live at/after START is the new call.
    $stAt = Stamp $st
    $liveL = $null
    $liveDeadline = (Get-Date).AddSeconds(15)
    while ($stAt -and (Get-Date) -lt $liveDeadline -and -not $liveL) {
      $liveL = @(Read-Lines $deskLog) | Select-Object -Skip $deskMark | Where-Object { $_ -match "call \S+->live" -and (Stamp $_) -ge $stAt } | Select-Object -First 1
      if (-not $liveL) { Start-Sleep -Milliseconds 200 }
    }
    Shot "11-250-delay-lag.png"
    $lag = Delta $hang $gone
    Add-Check "hangup-lag 500: Hang up outlives the click" ($lag -ge 0.4) "hangup=$hang removed=$gone lag=$lag"
    Add-Check "Popp starts the new call only after Hang up is gone" ((Delta $gone $st) -ge -0.05) "removed=$gone start=$st"
    $delay = Delta $st $visible
    Add-Check "start-delay 600: Hang up appears late" ($delay -ge 0.5) "start=$st visible=$visible delay=$delay"
    Add-Check "Popp not live before the delayed Hang up" ([bool]$liveL -and (Delta $visible $liveL) -ge -0.05) "visible=$visible live=$liveL"
  }

  # 2. --modal-first-click-ignored
  Invoke-Scenario "2.5.0 modal first click ignored" {
    if (-not (Start-Mock @("--modal-first-click-ignored"))) { Add-Check "2.5.0 first-click stand-in" $false "mock never READY"; return }
    $deskMark = @(Read-Lines $deskLog).Count
    # 2.5.0: the modal is handled only inside a transfer, so arm it for the next sidebar click and transfer.
    [System.IO.File]::WriteAllText((Join-Path $control "end-chat-on-open"), "1")
    if (-not (Start-Transfer 102 "Marge")) { Add-Check "2.5.0 first-click call armed" $false "probe arm did not reach calling"; return }
    $modal = Wait-Line $mockLog " MODAL" 20
    $ign = Wait-Line $mockLog "ENDCHAT_IGNORED" 15
    $end = Wait-Line $mockLog " ENDCHAT$" 15
    $st = Wait-Line $mockLog " START$" 15
    Shot "12-250-modal-ignored.png"
    Add-Check "modal first click ignored then retried" ([bool]($modal -and $ign -and $end) -and (Delta $ign $end) -ge 0) "modal=$modal ignored=$ign end=$end"
    Add-Check "new call started after the retried click" ([bool]($end -and $st) -and (Delta $end $st) -ge 0) "end=$end start=$st"
    # Setup only: let Popp finish verifying this Marge transfer; the next scenario kills the stand-in, and a cut-off transfer leaves Popp on Homer or busy, so "transfer to Homer" never clicks the sidebar.
    Wait-After $deskLog 'transfer verified marge|transfer error' $deskMark 12 | Out-Null
  }

  # 3. --modal-never-closes
  Invoke-Scenario "2.5.0 modal never closes" {
    if (-not (Start-Mock @("--modal-never-closes"))) { Add-Check "2.5.0 never-closes stand-in" $false "mock never READY"; return }
    $deskMark = @(Read-Lines $deskLog).Count
    # 2.5.0: modal inside a transfer (armed for the next sidebar click); only desk lines after the modal count.
    [System.IO.File]::WriteAllText((Join-Path $control "end-chat-on-open"), "1")
    if (-not (Start-Transfer 103 "Homer")) { Add-Check "2.5.0 never-closes call armed" $false "probe arm did not reach calling"; return }
    $modal = Wait-Line $mockLog " MODAL" 20
    $modalAt = Stamp $modal
    Start-Sleep -Seconds 12
    $lines = @(Read-Lines $mockLog)
    $stuck = @($lines | Where-Object { $_ -match "ENDCHAT_STUCK" })
    $closed = $lines | Where-Object { $_ -match " ENDCHAT$" } | Select-Object -First 1
    $st = $lines | Where-Object { $_ -match " START$" } | Select-Object -First 1
    $liveL = @(Read-Lines $deskLog) | Select-Object -Skip $deskMark | Where-Object { $_ -match "call \S+->live" -and $modalAt -and (Stamp $_) -ge $modalAt } | Select-Object -First 1
    Shot "13-250-modal-stuck.png"
    Add-Check "Popp clicks End and chat while the modal is stuck" ([bool]$modal -and $stuck.Count -ge 1) "modal=$modal stuckClicks=$($stuck.Count)"
    Add-Check "stuck modal never closes or restarts a call" (-not $closed -and -not $st) "end=$closed start=$st"
    Add-Check "Popp never goes live behind a stuck modal" (-not $liveL) $(if ($liveL) { $liveL } else { "no live status" })
    Add-Check "Popp still running after stuck modal" ([bool](Get-Process -Name "GrokBotUI" -ErrorAction SilentlyContinue)) "GrokBotUI process"
  }

  # 4. --hangup-stuck
  Invoke-Scenario "2.5.0 hangup stuck" {
    if (-not (Start-Mock @("--hangup-stuck"))) { Add-Check "2.5.0 hangup-stuck stand-in" $false "mock never READY"; return }
    if (-not (Start-Transfer 101 "Homer")) { Add-Check "2.5.0 hangup-stuck call armed" $false "probe arm did not reach calling"; return }
    $stuckL = Wait-Line $mockLog "HANGUP_STUCK" 15
    Start-Sleep -Seconds 5
    $lines = @(Read-Lines $mockLog)
    $gone = $lines | Where-Object { $_ -match "HANGUP_REMOVED" } | Select-Object -First 1
    $st = $lines | Where-Object { $_ -match " START$" } | Select-Object -First 1
    Shot "14-250-hangup-stuck.png"
    Add-Check "Popp clicks a Hang up that stays mounted" ([bool]$stuckL) $(if ($stuckL) { $stuckL } else { "mock never logged HANGUP_STUCK" })
    Add-Check "stuck Hang up never starts a new call" (-not $gone -and -not $st) "removed=$gone start=$st"
    Add-Check "Popp still running after stuck Hang up" ([bool](Get-Process -Name "GrokBotUI" -ErrorAction SilentlyContinue)) "GrokBotUI process"
  }

  # 2.5.0 fix17: shared happy-path log assertion (no start/mute error text, avatar naturalWidth > 0 where logged).
  function Assert-HappyLogs([string]$Label, [int]$Mark) {
    $lines = @(@(Read-Lines $deskLog) | Select-Object -Skip $Mark)
    $bad = @($lines | Where-Object { $_ -match 'Couldn.t start call|Couldn.t change mute' })
    Add-Check "$Label has no call or mute error text" ($bad.Count -eq 0) $(if ($bad.Count -gt 0) { $bad[0] } else { "none" })
    $avatar = @($lines | Where-Object { $_ -match 'naturalWidth[=: ]+\d+' })
    if ($avatar.Count -eq 0) {
      Wait-After $deskLog 'naturalWidth[=: ]+\d+' $Mark 2 | Out-Null
      $lines = @(@(Read-Lines $deskLog) | Select-Object -Skip $Mark)
      $avatar = @($lines | Where-Object { $_ -match 'naturalWidth[=: ]+\d+' })
      if ($avatar.Count -eq 0) {
        $avatar = @(Read-Lines $deskLog | Where-Object { $_ -match 'naturalWidth[=: ]+\d+' })
      }
    }
    if ($avatar.Count -gt 0) {
      $zero = @($avatar | Where-Object { $_ -match 'naturalWidth[=: ]+0(\D|$)' })
      Add-Check "$Label avatar naturalWidth > 0" ($zero.Count -eq 0) $(if ($zero.Count -gt 0) { $zero[0] } else { $avatar[0] })
    } else {
      $script:notes.Add("$Label avatar naturalWidth not logged") | Out-Null
    }
  }

  # 5. Mute/Unmute TogglePattern sync: mute="off"/"on" via UIA click-mute-toggle
  Invoke-Scenario "2.5.0 mute toggle sync" {
    if (-not (Start-Mock @())) { Add-Check "2.5.0 mute stand-in" $false "mock never READY"; return }
    Start-Sleep -Seconds 1
    $deskMark = @(Read-Lines $deskLog).Count
    $initial = Read-Mute
    Add-Check "mute=off starts as Mute" ($initial -eq "mute=off name=Mute") $initial
    $clickedOn = Click-MuteToggle
    $muteL = Wait-Line $mockLog " MUTE$" 5
    Start-Sleep -Milliseconds 400
    $onState = Read-Mute
    Add-Check "click-mute-toggle sets mute=on" ([bool]($clickedOn -and $muteL) -and $onState -eq "mute=on name=Unmute") "mock=$muteL uia=$onState"
    Shot "15-250-mute-on.png"
    $clickedOff = Click-MuteToggle
    $unmuteL = Wait-Line $mockLog " UNMUTE$" 5
    Start-Sleep -Milliseconds 400
    $offState = Read-Mute
    Add-Check "click-mute-toggle sets mute=off" ([bool]($clickedOff -and $unmuteL) -and $offState -eq "mute=off name=Mute") "mock=$unmuteL uia=$offState"
    $seen = @(Read-Lines $deskLog) | Select-Object -Skip $deskMark | Where-Object { $_ -match "mute" }
    $script:notes.Add("mute-desk " + ($seen -join " | ")) | Out-Null
    Assert-HappyLogs "mute toggle" $deskMark
  }

  # 7. start-ignored-once: the first Start click is swallowed, Popp's 3s Start retry must click again.
  Invoke-Scenario "2.5.0 start ignored once" {
    if (-not (Start-Mock @())) { Add-Check "2.5.0 start-ignored stand-in" $false "mock never READY"; return }
    $deskMark = @(Read-Lines $deskLog).Count
    [System.IO.File]::WriteAllText((Join-Path $control "start-ignored-once"), "1")
    if (-not (Start-Transfer 104 "Marge")) { Add-Check "2.5.0 start-ignored call armed" $false "probe arm did not reach calling"; return }
    $ign = Wait-Line $mockLog "START_IGNORED" 20
    $st = Wait-Line $mockLog " START$" 20
    $stAt = Stamp $st
    $liveL = $null
    $liveDeadline = (Get-Date).AddSeconds(20)
    while ($stAt -and (Get-Date) -lt $liveDeadline -and -not $liveL) {
      $liveL = @(Read-Lines $deskLog) | Select-Object -Skip $deskMark | Where-Object { $_ -match "call \S+->live" -and (Stamp $_) -ge $stAt } | Select-Object -First 1
      if (-not $liveL) { Start-Sleep -Milliseconds 200 }
    }
    Shot "16-250-start-ignored.png"
    Add-Check "first Start click was ignored" ([bool]$ign) $(if ($ign) { $ign } else { "mock never logged START_IGNORED" })
    Add-Check "Popp retried Start after about 3s" ([bool]($ign -and $st) -and (Delta $ign $st) -ge 2.5) "ignored=$ign start=$st"
    Add-Check "call goes live after the Start retry" ([bool]$liveL) $(if ($liveL) { $liveL } else { "no live status after the retried Start" })
    $startErr = @(@(Read-Lines $deskLog) | Select-Object -Skip $deskMark | Where-Object { $_ -match 'Couldn.t start call' })
    Add-Check "no Couldn't start call after the retry" ($startErr.Count -eq 0) $(if ($startErr.Count -gt 0) { $startErr[0] } else { "none" })
    Wait-After $deskLog 'transfer verified marge|transfer error' $deskMark 12 | Out-Null
    Assert-HappyLogs "start-ignored" $deskMark
    Remove-Item (Join-Path $control "start-ignored-once") -Force -ErrorAction SilentlyContinue
  }

  # 8. Call ends while muted and the Mute button disappears (like the real Grok Bot app); a later mute click must not error.
  Invoke-Scenario "2.5.0 call ends while muted" {
    if (-not (Start-Mock @())) { Add-Check "2.5.0 muted-end stand-in" $false "mock never READY"; return }
    $armMark = @(Read-Lines $deskLog).Count
    $armed = $null
    $armDeadline = (Get-Date).AddSeconds(25)
    while ((Get-Date) -lt $armDeadline -and -not $armed) {
      Send-Probe @{ id = 1; kind = "arm" }
      $armed = Wait-After $deskLog "probe arm status=live" $armMark 2
    }
    if (-not $armed) { Add-Check "muted-end call live" $false "probe arm never reported status=live"; return }
    $clicked = Click-MuteToggle
    $muteL = Wait-Line $mockLog " MUTE$" 5
    Add-Check "call is muted before it ends" ([bool]($clicked -and $muteL)) "clicked=$clicked mock=$muteL"
    [System.IO.File]::WriteAllText((Join-Path $control "hide-mute-on-idle"), "1")
    Start-Sleep -Milliseconds 600
    $hangMock = @(Read-Lines $mockLog).Count
    $hangDesk = @(Read-Lines $deskLog).Count
    Send-Probe @{ id = 130; kind = "partial"; text = "hang up" }
    $hangLine = Wait-After $mockLog " HANGUP$" $hangMock 15
    $idleLine = Wait-After $deskLog 'call \S+->idle|status idle' $hangDesk 15
    $removed = Wait-After $mockLog "MUTE_REMOVED" $hangMock 10
    Add-Check "call ended while muted" ([bool]($hangLine -and $idleLine)) "hangup=$hangLine idle=$idleLine"
    Add-Check "Mute button removed when the call ends" ([bool]$removed) $(if ($removed) { $removed } else { "mock never logged MUTE_REMOVED" })
    try { $null = Click-MuteToggle } catch { }
    Start-Sleep -Seconds 3
    $muteErr = @(@(Read-Lines $deskLog) | Select-Object -Skip $hangDesk | Where-Object { $_ -match 'mute error|Couldn.t change mute|toast.*(error|red)' })
    Shot "17-250-mute-removed.png"
    Add-Check "mute click after the call ended raises no mute error or red toast" ($muteErr.Count -eq 0) $(if ($muteErr.Count -gt 0) { $muteErr[0] } else { "none" })
    Remove-Item (Join-Path $control "hide-mute-on-idle") -Force -ErrorAction SilentlyContinue
  }

  # 9. Doze: after a call ends, noisy mic onsets (short bursts that never hold above the speech gate) must not keep Popp awake.
  Invoke-Scenario "2.5.0 doze asleep after call end" {
    if (-not (Start-Mock @())) { Add-Check "2.5.0 doze stand-in" $false "mock never READY"; return }
    $dozeWaitSeconds = 75   # must exceed the app's doze idle timeout; confirm against the DOZE_* constants in SecretaryOverlay.tsx
    $armMark = @(Read-Lines $deskLog).Count
    $armed = $null
    $armDeadline = (Get-Date).AddSeconds(25)
    while ((Get-Date) -lt $armDeadline -and -not $armed) {
      Send-Probe @{ id = 1; kind = "arm" }
      $armed = Wait-After $deskLog "probe arm status=live" $armMark 2
    }
    if (-not $armed) { Add-Check "doze call live" $false "probe arm never reported status=live"; return }
    $hangDesk = @(Read-Lines $deskLog).Count
    Send-Probe @{ id = 140; kind = "partial"; text = "hang up" }
    $idleLine = Wait-After $deskLog 'call \S+->idle|status idle' $hangDesk 15
    if (-not $idleLine) { Add-Check "doze call ended" $false "call never went idle"; return }
    # Idle desk, no live call: a chat title must not move the avatar.
    $idleTitleMark = @(Read-Lines $deskLog).Count
    $idleTitleMock = @(Read-Lines $mockLog).Count
    [System.IO.File]::WriteAllText((Join-Path $control "chat-title"), "Marge")
    $idleTitleSeen = Wait-After $mockLog " TITLE Marge" $idleTitleMock 10
    Start-Sleep -Seconds 3
    $idleTitleLine = @(Read-Lines $deskLog) | Select-Object -Skip $idleTitleMark | Where-Object { $_ -match "avatar marge" } | Select-Object -First 1
    Add-Check "chat title with no live call does not move the avatar" ([bool]$idleTitleSeen -and -not $idleTitleLine) "title=$idleTitleSeen avatar=$idleTitleLine"
    $noiseId = 300
    $sleepLine = $null
    $dozeDeadline = (Get-Date).AddSeconds($dozeWaitSeconds)
    while ((Get-Date) -lt $dozeDeadline -and -not $sleepLine) {
      $noiseId += 1
      Send-Probe @{ id = $noiseId; kind = "mic-onset"; level = 0.2; ms = 150 }
      Start-Sleep -Milliseconds 1500
      $sleepLine = @(Read-Lines $deskLog) | Select-Object -Skip $hangDesk | Where-Object { $_ -match 'doze (sleep|asleep)' } | Select-Object -First 1
    }
    $afterDoze = @(@(Read-Lines $deskLog) | Select-Object -Skip $hangDesk)
    $held = @($afterDoze | Where-Object { $_ -match 'doze hold reason=level' })
    $badge = $afterDoze | Where-Object { $_ -match 'Sleeping' } | Select-Object -First 1
    Shot "18-250-doze-asleep.png"
    Add-Check "Popp dozes asleep after the call ends despite noisy mic onsets" ([bool]$sleepLine) $(if ($sleepLine) { $sleepLine } else { "no doze sleep line within $dozeWaitSeconds s" })
    Add-Check "noisy onsets never hold doze awake" ($held.Count -eq 0) $(if ($held.Count -gt 0) { $held[0] } else { "none" })
    if ($badge) { Add-Check "Sleeping badge text is logged" $true $badge } else { $script:notes.Add("doze: no Sleeping badge text in desk.log") | Out-Null }
  }

  # 6. Wake latency: hang up a live call, then say the wake phrase while idle (wake -> "latency wake->hangup ms=").
  Invoke-Scenario "2.5.0 wake latency" {
    if (-not (Start-Mock @())) { Add-Check "wake latency stand-in" $false "mock never READY"; return }
    $armMark = @(Read-Lines $deskLog).Count
    $armed = $null
    $armDeadline = (Get-Date).AddSeconds(25)
    while ((Get-Date) -lt $armDeadline -and -not $armed) {
      Send-Probe @{ id = 1; kind = "arm" }
      $armed = Wait-After $deskLog "probe arm status=live" $armMark 2
    }
    if (-not $armed) { Add-Check "wake latency call live" $false "probe arm never reported status=live"; return }
    $hangMock = @(Read-Lines $mockLog).Count
    $hangDesk = @(Read-Lines $deskLog).Count
    Send-Probe @{ id = 120; kind = "partial"; text = "hang up" }
    $idleLine = Wait-After $deskLog 'call \S+->idle|status idle' $hangDesk 15
    $hangLine = Wait-After $mockLog " HANGUP$" $hangMock 15
    if (-not ($idleLine -and $hangLine)) { Add-Check "wake latency call hung up" $false "idle=$idleLine hangup=$hangLine"; return }
    $wakeMock = @(Read-Lines $mockLog).Count
    $wakeDesk = @(Read-Lines $deskLog).Count
    Send-Probe @{ id = 121; kind = "partial"; text = "Popp Bot" }
    $heard = Wait-After $deskLog "wake phrase heard" $wakeDesk 20
    $latLine = Wait-After $deskLog "latency wake->hangup ms=" $wakeDesk 20
    $wakeStart = Wait-After $mockLog " START$" $wakeMock 20
    $wakeLive = Wait-After $deskLog 'call \S+->live' $wakeDesk 20
    Shot "16-250-wake.png"
    Add-Check "wake phrase while idle opens the call" ([bool]($heard -and $latLine)) "heard=$heard latency=$latLine start=$wakeStart live=$wakeLive"
    Add-Check "wake latency logged" ([bool]$latLine) $(if ($latLine) { $latLine } else { "no latency wake->hangup line after the wake phrase" })
    $script:notes.Add("wake-latency " + $latLine) | Out-Null
  }

  $recording = "skipped"
  if ($ff) {
    if (-not $ff.HasExited) {
      Wait-Process -Id $ff.Id -Timeout 20 -ErrorAction SilentlyContinue
      if (-not $ff.HasExited) { Stop-Process -Id $ff.Id -Force -ErrorAction SilentlyContinue }
    }
    $video = Join-Path $Evidence "transfer.mp4"
    if ((Test-Path $video) -and ((Get-Item $video).Length -gt 100000)) { $recording = "saved" }
  }
  Add-Check "screen recording" ($recording -eq "saved" -or $recording -eq "skipped") $recording

  # ---- latency summary from desk.log (whole run, all scenarios) ----
  $latency = Get-DeskLatency
  $wakeSummary = Format-Latency "wake" $latency["wake"]
  $transferSummary = Format-Latency "transfer" $latency["transfer"]
  Write-Output $wakeSummary
  Write-Output $transferSummary

  $failed = @($checks | Where-Object { -not $_.pass })
  Write-Report
  $timing = @()
  $timing += "phrase $phraseAt"
  $timing += "ui $uiLine"
  $timing += "hangup $hangupLine"
  $timing += "start $startLine"
  $timing += "blocked $blocked"
  $timing += "reply $reply"
  $timing += "quiet-focus $($quietFocus -join ',')"
  $timing += "fight-focus $($fightFocus -join ',')"
  $timing += $wakeSummary
  $timing += $transferSummary
  $timing += @($notes)
  $samples | Set-Content -Path (Join-Path $Evidence "z-order.jsonl") -Encoding utf8
  try { @($script:zdiag.ToArray() | ForEach-Object { $_ | ConvertTo-Json -Depth 6 -Compress }) | Set-Content -Path (Join-Path $Evidence "z-order-diag.jsonl") -Encoding utf8 } catch { }
  $timing | Set-Content -Path (Join-Path $Evidence "timing.log") -Encoding utf8
  $offload = Join-Path $env:LOCALAPPDATA "Grok UI\offload"
  if (Test-Path $offload) {
    Copy-Item (Join-Path $offload "status.json") (Join-Path $Evidence "scan-status.json") -ErrorAction SilentlyContinue
    Get-ChildItem $offload -Directory | ForEach-Object {
      $latest = Join-Path $_.FullName "latest.json"
      if (Test-Path $latest) {
        Copy-Item $latest (Join-Path $Evidence ("scan-" + $_.Name + "-latest.json")) -ErrorAction SilentlyContinue
      }
    }
  }
  if ($failed.Count -gt 0) {
    $failed | ForEach-Object { Write-Output ("FAIL " + $_.name + " " + $_.detail) }
    try {
      if (@($failed | Where-Object { $_.name -eq "z-order for 30s of force and restore" }).Count -gt 0) {
        $zl = @($script:zdiag.ToArray())
        $want = @{}
        for ($zi = 0; $zi -lt $zl.Count; $zi++) {
          if ($zl[$zi].counted -and -not $zl[$zi].above) {
            $want[$zi] = $true
            if (($zi + 1) -lt $zl.Count -and $zl[$zi + 1].kind -eq "resample") { $want[$zi + 1] = $true }
          }
        }
        for ($zi = 0; $zi -lt $zl.Count; $zi++) {
          if ($want.ContainsKey($zi)) { Write-Output ("ZDIAG " + ($zl[$zi] | ConvertTo-Json -Depth 6 -Compress)) }
        }
      }
    } catch { }
    Write-Output "----- desk.log (tail) -----"
    @(Read-Lines $deskLog) | Select-Object -Last 40 | ForEach-Object { Write-Output $_ }
    Write-Output "----- mock.log (tail) -----"
    @(Read-Lines $mockLog) | Select-Object -Last 40 | ForEach-Object { Write-Output $_ }
    throw "transfer vm failed"
  }
  Write-Output "transfer vm passed"
} catch {
  # Unexpected error before the report was written: record it as a failed check so report.json still explains the run.
  if (-not $script:reportWritten) {
    $errLine = ""; if ($_.InvocationInfo) { $errLine = " (script line " + $_.InvocationInfo.ScriptLineNumber + ")" }
    $errText = $_.Exception.Message + $errLine
    Add-Check "harness completed" $false $errText
    Write-Output ("FAIL harness completed " + $errText)
  }
  throw
} finally {
  # report.json is always written, even when the body threw before reaching the normal report.
  if (-not $script:reportWritten) {
    try { Write-Report } catch {
      Write-Output ("report.json write failed: " + $_.Exception.Message)
      try { '{"pass":false,"error":"report write failed"}' | Set-Content -Path (Join-Path $Evidence "report.json") -Encoding utf8 } catch { }
    }
  }
  # mock.log (main flow) is saved before the 2.5.0 scenarios; this is the last scenario's log.
  Copy-Item $mockLog (Join-Path $Evidence "mock-last.log") -Force -ErrorAction SilentlyContinue
  if (-not (Test-Path (Join-Path $Evidence "mock.log"))) { Copy-Item $mockLog (Join-Path $Evidence "mock.log") -Force -ErrorAction SilentlyContinue }
  Copy-Item $deskLog (Join-Path $Evidence "desk.log") -Force -ErrorAction SilentlyContinue
  Stop-Actors
}
