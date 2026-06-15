param(
  [string]$ShortcutName = "Codex Timeline.lnk"
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$Launcher = Join-Path $Here "Run-CodexTimeline.cmd"
$Desktop = [Environment]::GetFolderPath("Desktop")
$ShortcutPath = Join-Path $Desktop $ShortcutName

function Resolve-CodexExeForIcon {
  $running = Get-Process -Name Codex -ErrorAction SilentlyContinue |
    Where-Object { $_.Path -and (Test-Path $_.Path) } |
    Select-Object -First 1
  if ($running) {
    return $running.Path
  }
  $package = Get-AppxPackage -Name OpenAI.Codex -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($package -and $package.InstallLocation) {
    $candidate = Join-Path $package.InstallLocation "app\Codex.exe"
    if (Test-Path $candidate) {
      return (Resolve-Path $candidate).Path
    }
  }
  return "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
}

$IconPath = Resolve-CodexExeForIcon
if (!(Test-Path $Launcher)) {
  throw "Launcher not found: $Launcher"
}

$Shell = New-Object -ComObject WScript.Shell
$Shortcut = $Shell.CreateShortcut($ShortcutPath)
$Shortcut.TargetPath = $Launcher
$Shortcut.Arguments = ""
$Shortcut.WorkingDirectory = $Here
$Shortcut.IconLocation = "$IconPath,0"
$Shortcut.Description = "Launch or wake Codex and inject the lightweight conversation Timeline script."
$Shortcut.WindowStyle = 7
$Shortcut.Save()

[PSCustomObject]@{
  ShortcutPath = $ShortcutPath
  TargetPath = $Shortcut.TargetPath
  Arguments = $Shortcut.Arguments
  WorkingDirectory = $Shortcut.WorkingDirectory
  IconLocation = $Shortcut.IconLocation
} | ConvertTo-Json
