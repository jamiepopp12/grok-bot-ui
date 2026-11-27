param(
  [Parameter(Mandatory = $true)][string]$WavPath,
  [string]$Hints = ""
)

$ErrorActionPreference = "Stop"
$ssml = [Console]::In.ReadToEnd()
Add-Type -AssemblyName System.Speech
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
foreach ($hint in ($Hints -split "\|")) {
  if ([string]::IsNullOrWhiteSpace($hint)) { continue }
  try {
    $synth.SelectVoice($hint.Trim())
    break
  } catch {
    continue
  }
}
$synth.SetOutputToWaveFile($WavPath)
$synth.SpeakSsml($ssml)
$synth.Dispose()
Write-Output "OK"
