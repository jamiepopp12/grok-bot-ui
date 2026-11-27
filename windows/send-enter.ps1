# Presses Enter in the Grok Bot window after a grokbot:// prompt link fills the composer.
# The link itself does not send. If the window is not in front, the words stay in the composer.
Add-Type -AssemblyName System.Windows.Forms
Start-Sleep -Milliseconds 900
$shell = New-Object -ComObject WScript.Shell
$activated = $false
foreach ($title in @("Supreme Leader", "Grok Bot", "Grok")) {
  if ($shell.AppActivate($title)) {
    $activated = $true
    break
  }
}
if ($activated) {
  Start-Sleep -Milliseconds 250
  [System.Windows.Forms.SendKeys]::SendWait("{ENTER}")
  Write-Output "sent"
} else {
  Write-Output "no-window"
}
