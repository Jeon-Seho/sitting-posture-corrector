param(
    [Parameter(Mandatory = $true)][string]$TargetExe,
    [Parameter(Mandatory = $true)][string]$IconPath,
    # Shortcut file name without .lnk; the installer build passes its own name (scripts/installer-shortcut.mjs).
    [string]$Name = 'PoseGood'
)
$ErrorActionPreference = 'Stop'
$resolvedExe = (Resolve-Path -LiteralPath $TargetExe).Path
$resolvedIcon = (Resolve-Path -LiteralPath $IconPath).Path
$desktopFolder = [Environment]::GetFolderPath('Desktop')
if (-not (Test-Path -LiteralPath $desktopFolder -PathType Container)) {
    throw 'Windows Desktop folder is unavailable.'
}
$shortcutPath = Join-Path $desktopFolder "$Name.lnk"
$shortcutShell = New-Object -ComObject WScript.Shell
$shortcut = $shortcutShell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = $resolvedExe
$shortcut.WorkingDirectory = Split-Path -Parent $resolvedExe
$shortcut.IconLocation = "$resolvedIcon,0"
$shortcut.Description = $Name
$shortcut.Save()
$verifiedShortcut = $shortcutShell.CreateShortcut($shortcutPath)
if ($verifiedShortcut.TargetPath -ne $resolvedExe) { throw 'Desktop shortcut target verification failed.' }
Write-Output "Desktop shortcut ready: $shortcutPath"
