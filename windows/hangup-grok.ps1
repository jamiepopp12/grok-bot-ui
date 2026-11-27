# Best-effort Hang up through UI Automation. Grok Bot documents no hang-up link or shortcut.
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
  Write-Output '{"ok":false,"invoked":false,"error":"no_window"}'
  exit 0
}
$buttonType = [System.Windows.Automation.ControlType]::Button
$buttonCond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, $buttonType)
$buttons = $target.FindAll([System.Windows.Automation.TreeScope]::Descendants, $buttonCond)
foreach ($button in $buttons) {
  $label = ""
  try { $label = $button.Current.Name } catch { continue }
  if ($label -match "^(Hang up|End call|End voice chat)$") {
    $pattern = $null
    $supported = $button.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)
    if ($supported -and $pattern) {
      $pattern.Invoke()
      Write-Output '{"ok":true,"invoked":true}'
      exit 0
    }
  }
}
Write-Output '{"ok":false,"invoked":false,"error":"no_hangup_button"}'
