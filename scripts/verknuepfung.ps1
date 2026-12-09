# Legt die Verknüpfung „VideoStudio“ an. Ein Doppelklick darauf startet das Studio (start.bat).
#
# Ohne Angabe entsteht sie auf dem Desktop. Sonst wird nichts geändert: keine Installation, kein Autostart,
# kein Eintrag in der Registrierung, keine Administratorrechte. Eine vorhandene Verknüpfung mit diesem Namen
# bleibt, wie sie ist. Rückgängig machen: die Verknüpfung löschen.
#
# Aufruf:  powershell -ExecutionPolicy Bypass -File scripts\verknuepfung.ps1
#          powershell -ExecutionPolicy Bypass -File scripts\verknuepfung.ps1 -Ordner "D:\Ein anderer Ordner"

param(
    # Ordner, in dem die Verknüpfung entsteht. Vorgabe ist der Desktop des angemeldeten Benutzers.
    [string]$Ordner = [Environment]::GetFolderPath('Desktop')
)

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$start = Join-Path $root 'start.bat'
if (-not (Test-Path -LiteralPath $start -PathType Leaf)) {
    throw "start.bat fehlt in $root. Die Verknüpfung hätte kein Ziel."
}
if (-not (Test-Path -LiteralPath $Ordner -PathType Container)) {
    throw "Den Ordner gibt es nicht: $Ordner"
}

$link = Join-Path $Ordner 'VideoStudio.lnk'
if (Test-Path -LiteralPath $link) {
    Write-Host "Die Verknüpfung gibt es schon, sie bleibt, wie sie ist: $link"
    Write-Host 'Soll sie neu entstehen (zum Beispiel nach dem Verschieben des Projektordners), die vorhandene vorher löschen.'
    exit 0
}

$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($link)
$shortcut.TargetPath = $start
$shortcut.WorkingDirectory = $root
$shortcut.Description = 'VideoStudio starten'
# Filmstreifen mit Wiedergabe-Dreieck aus den Symbolen von Windows 11. Kennt ein anderes Windows die Nummer nicht,
# zeigt es sein übliches Symbol. Die Verknüpfung startet trotzdem.
$shortcut.IconLocation = "$env:SystemRoot\System32\imageres.dll,178"
$shortcut.Save()

Write-Host "Angelegt: $link"
Write-Host 'Ein Doppelklick darauf startet das VideoStudio und öffnet die Oberfläche im Browser.'
Write-Host 'Läuft es schon, öffnet der Doppelklick nur die Oberfläche.'
