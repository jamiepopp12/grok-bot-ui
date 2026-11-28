# Put text into the Grok Bot composer and press Send. Does not start or end a call.
param(
  [string]$Text = "",
  [string]$BoxNames = "",
  [string]$SendNames = "",
  [string]$Learned = "",
  [string]$LogFile = ""
)
$ErrorActionPreference = "Stop"

function Write-UiaLog([string]$line) {
  if (-not $LogFile) { return }
  $dir = Split-Path -Parent $LogFile
  if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
  $stamp = Get-Date -Format "yyyy-MM-ddTHH:mm:ss.fffK"
  Add-Content -LiteralPath $LogFile -Value "$stamp $line" -Encoding utf8
}

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Windows.Forms

function Get-GrokWindow {
  $root = [System.Windows.Automation.AutomationElement]::RootElement
  $cond = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Window
  )
  foreach ($window in @($root.FindAll([System.Windows.Automation.TreeScope]::Children, $cond))) {
    $name = ""
    try { $name = [string]$window.Current.Name } catch { continue }
    if ($name -match "Grok Bot UI") { continue }
    if ($name -match "Grok") { return $window }
  }
  return $null
}

function Test-Name([string]$label, [string[]]$wanted) {
  if (-not $label) { return $false }
  foreach ($name in $wanted) {
    if ($name -and $label.Trim().Equals($name.Trim(), [StringComparison]::OrdinalIgnoreCase)) { return $true }
  }
  return $false
}

function Find-ById($root, [string]$automationId) {
  if (-not $automationId) { return $null }
  $cond = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::AutomationIdProperty,
    $automationId
  )
  return $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $cond)
}

function Find-Named($root, [string[]]$wanted, $controlType) {
  $cond = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    $controlType
  )
  foreach ($el in @($root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond))) {
    $label = ""
    try { $label = [string]$el.Current.Name } catch { continue }
    Write-UiaLog "seen $($controlType.ProgrammaticName) name='$label' id='$($el.Current.AutomationId)'"
    if (Test-Name $label $wanted) { return $el }
  }
  return $null
}

Write-UiaLog "deliver start"
$window = Get-GrokWindow
if (-not $window) {
  Write-UiaLog "deliver no window"
  Write-Output '{"ok":false,"method":"fallback","error":"no_window"}'
  exit 0
}
$learned = $null
if ($Learned) {
  try { $learned = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Learned)) | ConvertFrom-Json } catch { $learned = $null }
}
$boxNames = @($BoxNames.Split(",") | ForEach-Object { $_.Trim() } | Where-Object { $_ })
$sendNames = @($SendNames.Split(",") | ForEach-Object { $_.Trim() } | Where-Object { $_ })
$box = $null
if ($learned -and $learned.composer -and $learned.composer.automationId) {
  $box = Find-ById $window ([string]$learned.composer.automationId)
  Write-UiaLog "composer id hit=$([bool]$box)"
}
if (-not $box) {
  foreach ($type in @(
    [System.Windows.Automation.ControlType]::Edit,
    [System.Windows.Automation.ControlType]::Document
  )) {
    $box = Find-Named $window $boxNames $type
    if ($box) { break }
  }
}
if (-not $box) {
  Write-UiaLog "deliver composer not found"
  Write-Output '{"ok":false,"method":"fallback","error":"no_composer"}'
  exit 0
}
$wrote = $false
$pattern = $null
$ok = $false
try { $ok = $box.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$pattern) } catch { $ok = $false }
if ($ok -and $pattern) {
  $pattern.SetValue($Text)
  $wrote = $true
  Write-UiaLog "deliver value pattern"
}
if (-not $wrote) {
  try { $box.SetFocus() } catch {}
  [System.Windows.Forms.Clipboard]::SetText($Text)
  [System.Windows.Forms.SendKeys]::SendWait("^v")
  $wrote = $true
  Write-UiaLog "deliver clipboard paste"
}
$send = $null
if ($learned -and $learned.send -and $learned.send.automationId) {
  $send = Find-ById $window ([string]$learned.send.automationId)
}
if (-not $send) { $send = Find-Named $window $sendNames ([System.Windows.Automation.ControlType]::Button) }
if (-not $send) {
  Write-UiaLog "deliver send not found"
  Write-Output '{"ok":false,"method":"fallback","error":"no_send"}'
  exit 0
}
$invoke = $null
$can = $false
try { $can = $send.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$invoke) } catch { $can = $false }
if ($can -and $invoke) {
  $invoke.Invoke()
  Write-UiaLog "deliver send invoke"
  Write-Output '{"ok":true,"method":"invoke","via":"send"}'
  exit 0
}
Write-UiaLog "deliver send has no invoke"
Write-Output '{"ok":false,"method":"fallback","error":"no_invoke"}'
