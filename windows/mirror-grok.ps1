# Read-only UI Automation text from a visible Grok Bot window.
# Electron fills this tree only when that app exposes accessibility. This desk cannot turn that on.
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$root = [System.Windows.Automation.AutomationElement]::RootElement
$windowType = [System.Windows.Automation.ControlType]::Window
$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, $windowType)
$windows = $root.FindAll([System.Windows.Automation.TreeScope]::Children, $cond)
$target = $null
foreach ($window in $windows) {
  $name = ""
  try { $name = $window.Current.Name } catch { continue }
  if ($name -match "Grok Bot UI") { continue }
  if ($name -match "Grok") { $target = $window; break }
}
if (-not $target) {
  Write-Output '{"ok":false,"lines":[],"note":"Grok Bot is not in a visible window."}'
  exit 0
}
$lines = New-Object System.Collections.Generic.List[string]
$seen = @{}
$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
$nodes = 0
function Add-Line([string]$text) {
  if (-not $text) { return }
  $clean = ($text -replace "\s+", " ").Trim()
  if ($clean.Length -lt 2 -or $clean.Length -gt 500) { return }
  if ($script:seen.ContainsKey($clean)) { return }
  if ($script:lines.Count -ge 40) { return }
  $script:seen[$clean] = $true
  $script:lines.Add($clean)
}
function Walk($el, [int]$depth) {
  if ($depth -gt 12 -or $script:nodes -gt 500 -or $script:lines.Count -ge 40) { return }
  $script:nodes++
  try { Add-Line $el.Current.Name } catch {}
  try {
    $pattern = $null
    $ok = $el.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$pattern)
    if ($ok -and $pattern) { Add-Line $pattern.Current.Value }
  } catch {}
  try {
    $textPattern = $null
    $okText = $el.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern, [ref]$textPattern)
    if ($okText -and $textPattern) { Add-Line $textPattern.DocumentRange.GetText(800) }
  } catch {}
  $child = $script:walker.GetFirstChild($el)
  while ($child) {
    Walk $child ($depth + 1)
    $child = $script:walker.GetNextSibling($child)
  }
}
Walk $target 0
$note = "Read the visible window. If this stays empty, Grok Bot is not exposing its chat to accessibility."
if ($lines.Count -eq 0) { $note = "The Grok Bot window is open, but it did not expose chat text. This desk cannot enable that app's accessibility tree." }
$payload = @{ ok = $true; lines = @($lines); note = $note }
Write-Output ($payload | ConvertTo-Json -Compress)
