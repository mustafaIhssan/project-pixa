param([ValidateSet('Install','Remove')][string]$Action='Install')
$ShortcutFile = Join-Path ([Environment]::GetFolderPath('Startup')) 'Project Pixa.lnk'
if ($Action -eq 'Remove') {
  if (Test-Path -LiteralPath $ShortcutFile) { Remove-Item -LiteralPath $ShortcutFile }
} else {
  $Shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($ShortcutFile)
  $Shortcut.TargetPath = Join-Path $PSScriptRoot 'Project Pixa.cmd'
  $Shortcut.WorkingDirectory = $PSScriptRoot
  $Shortcut.Save()
}