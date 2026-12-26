# Popp bot offline speech, and the older hint loop for other bots.
# Always writes a WAV file. The desk plays that file through Web Audio.
param(
  [string]$WavPath = "",
  [string]$Hints = "",
  [string]$Voice = "",
  [string]$Engine = "",
  [switch]$List
)

$ErrorActionPreference = "Stop"

function Get-VoiceTable {
  $rows = New-Object System.Collections.Generic.List[object]
  try {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime -ErrorAction Stop
    $null = [Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType = WindowsRuntime]
    foreach ($voice in @([Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices)) {
      $rows.Add([pscustomobject]@{
        name = [string]$voice.DisplayName
        culture = [string]$voice.Language
        engine = "winrt"
      }) | Out-Null
    }
  } catch {
    Write-Error "winrt-list $($_.Exception.Message)" -ErrorAction Continue
  }
  try {
    Add-Type -AssemblyName System.Speech
    $synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
    foreach ($installed in @($synth.GetInstalledVoices())) {
      $info = $installed.VoiceInfo
      $rows.Add([pscustomobject]@{
        name = [string]$info.Name
        culture = [string]$info.Culture.Name
        engine = "sapi"
      }) | Out-Null
    }
    $synth.Dispose()
  } catch {
    Write-Error "sapi-list $($_.Exception.Message)" -ErrorAction Continue
  }
  return @($rows.ToArray())
}

if ($List) {
  $voices = @(Get-VoiceTable)
  Write-Output (@{ voices = $voices } | ConvertTo-Json -Compress -Depth 4)
  exit 0
}

if (-not $WavPath) { throw "WavPath is required." }
$ssml = [Console]::In.ReadToEnd()

function Await-WinRt($operation) {
  # Poll the WinRT async operation without generics.
  # AsyncStatus values: Started=0, Completed=1, Canceled=2, Error=3.
  $timeoutMs = 60000
  $clock = [System.Diagnostics.Stopwatch]::StartNew()
  while ([int]$operation.Status -eq 0) {
    if ($clock.ElapsedMilliseconds -ge $timeoutMs) {
      throw "WinRT operation timed out after $([int]($timeoutMs / 1000)) s."
    }
    Start-Sleep -Milliseconds 15
  }
  $status = [int]$operation.Status
  if ($status -eq 1) {
    return $operation.GetResults()
  }
  $code = ""
  try { $code = [string]$operation.ErrorCode.Message } catch { $code = "" }
  if (-not $code) {
    try { $code = [string]$operation.ErrorCode } catch { $code = "unknown" }
  }
  throw "WinRT operation failed: status=$status error=$code"
}

function Save-WinRt([string]$name, [string]$markup, [string]$path) {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $null = [Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType = WindowsRuntime]
  $null = [Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime]
  $synth = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::new()
  if ($name) {
    $match = @([Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices) | Where-Object { $_.DisplayName -eq $name } | Select-Object -First 1
    if (-not $match) { throw "winrt voice not found: $name" }
    $synth.Voice = $match
  }
  $stream = Await-WinRt ($synth.SynthesizeSsmlToStreamAsync($markup))
  $size = [uint32]$stream.Size
  $reader = [Windows.Storage.Streams.DataReader]::new($stream.GetInputStreamAt(0))
  $null = Await-WinRt ($reader.LoadAsync($size))
  $bytes = New-Object byte[] $size
  $reader.ReadBytes($bytes)
  [System.IO.File]::WriteAllBytes($path, $bytes)
  $chosen = ""
  try { $chosen = [string]$synth.Voice.DisplayName } catch { $chosen = $name }
  return $chosen
}

function Save-Sapi([string]$name, [string]$markup, [string]$path) {
  Add-Type -AssemblyName System.Speech
  $synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
  if ($name) { $synth.SelectVoice($name) }
  $synth.SetOutputToWaveFile($path)
  $synth.SpeakSsml($markup)
  $chosen = [string]$synth.Voice.Name
  $synth.Dispose()
  return $chosen
}

function Test-EnGb([string]$name, [string]$culture) {
  if ($culture -and $culture.ToLowerInvariant().StartsWith("en-gb")) { return $true }
  $lower = $name.ToLowerInvariant()
  return $lower.Contains("united kingdom") -or $lower.Contains("en-gb")
}

$chosenName = ""
$chosenEngine = "default"
$wanted = @()
if ($Voice) { $wanted += $Voice }
foreach ($hint in ($Hints -split "\|")) {
  if (-not [string]::IsNullOrWhiteSpace($hint)) { $wanted += $hint.Trim() }
}

if ($Engine -eq "winrt" -and $Voice) {
  try {
    $chosenName = Save-WinRt $Voice $ssml $WavPath
    $chosenEngine = "winrt"
  } catch {
    Write-Error "winrt $($_.Exception.Message)" -ErrorAction Continue
    $chosenName = Save-Sapi "" $ssml $WavPath
    $chosenEngine = "default"
  }
} elseif ($Engine -eq "sapi" -and $Voice) {
  try {
    $chosenName = Save-Sapi $Voice $ssml $WavPath
    $chosenEngine = "sapi"
  } catch {
    Write-Error "sapi $($_.Exception.Message)" -ErrorAction Continue
    $chosenName = Save-Sapi "" $ssml $WavPath
    $chosenEngine = "default"
  }
} else {
  $table = @(Get-VoiceTable)
  $pick = $null
  foreach ($hint in $wanted) {
    $pick = $table | Where-Object { $_.name -eq $hint -or $_.name.StartsWith($hint) -or $hint.StartsWith($_.name) } | Select-Object -First 1
    if ($pick) { break }
  }
  if (-not $pick) {
    $pick = $table | Where-Object { Test-EnGb $_.name $_.culture } | Select-Object -First 1
    if ($pick) { $chosenEngine = "en-gb" }
  }
  if ($pick) {
    if ($pick.engine -eq "winrt") {
      $chosenName = Save-WinRt $pick.name $ssml $WavPath
      if ($chosenEngine -eq "default") { $chosenEngine = "winrt" }
    } else {
      $chosenName = Save-Sapi $pick.name $ssml $WavPath
      if ($chosenEngine -eq "default") { $chosenEngine = "sapi" }
    }
  } else {
    $chosenName = Save-Sapi "" $ssml $WavPath
    $chosenEngine = "default"
  }
}

Write-Output "VOICE:$chosenName"
Write-Output "ENGINE:$chosenEngine"
