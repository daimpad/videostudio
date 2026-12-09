# Richtet das VideoStudio in diesem Ordner ein oder stellt den Stand wieder her.
#
# Geändert wird nur der Projektordner (node_modules, python\.venv). Einzige Ausnahme ist der
# einmalige Download der Whisper-Modelle (Transkription und Prüfmodell) in den Hugging-Face-Cache des Benutzers.
# Das Skript kann beliebig oft laufen. Administratorrechte sind nicht nötig.
#
# Aufruf:  powershell -ExecutionPolicy Bypass -File scripts\setup.ps1

$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)

function Assert-Tool([string]$Name, [string]$Hint) {
    if (-not (Get-Command $Name -ErrorAction Ignore)) {
        throw "$Name wurde nicht gefunden. $Hint"
    }
}

function Assert-Success([string]$Step) {
    if ($LASTEXITCODE -ne 0) {
        throw "$Step ist fehlgeschlagen (Exit-Code $LASTEXITCODE)."
    }
}

Assert-Tool 'node'   'Installieren mit: winget install OpenJS.NodeJS.LTS'
Assert-Tool 'uv'     'Installieren mit: winget install astral-sh.uv'
Assert-Tool 'ffmpeg' 'Installieren mit: winget install Gyan.FFmpeg'

Write-Host '1/5 Node-Pakete installieren ...'
npm install --no-fund --no-audit
Assert-Success 'npm install'

Write-Host '2/5 Python-3.12-Umgebung anlegen ...'
if (-not (Test-Path 'python\.venv\Scripts\python.exe')) {
    uv venv --python 3.12 'python\.venv'
    Assert-Success 'uv venv'
} else {
    Write-Host '     vorhanden'
}

Write-Host '3/5 Python-Pakete installieren ...'
$requirements = if (Test-Path 'requirements.lock.txt') { 'requirements.lock.txt' } else { 'requirements-dev.txt' }
uv pip install --python 'python\.venv\Scripts\python.exe' -r $requirements
Assert-Success 'uv pip install'

Write-Host '4/5 Headless-Chrome für Remotion laden ...'
npx remotion browser ensure
Assert-Success 'remotion browser ensure'

$studio = Get-Content 'config\studio.json' -Raw -Encoding utf8 | ConvertFrom-Json
$model = $studio.whisper.model
$checkModel = $studio.qc.sync.model
Write-Host "5/5 Whisper-Modell $model laden (einmalig, ca. 1,6 GB) ..."
Push-Location 'python'
try {
    & '.venv\Scripts\python.exe' -m studio_py.transcribe --download-only --model $model
    Assert-Success 'Modell-Download'
    # Die Qualitätsprüfung transkribiert das fertige Video mit einem kleinen Modell erneut. Sie lädt selbst nichts nach.
    if ($studio.qc.sync.enabled -and $checkModel -ne $model) {
        Write-Host "    Prüfmodell $checkModel für die Qualitätsprüfung laden (einmalig, ca. 140 MB) ..."
        & '.venv\Scripts\python.exe' -m studio_py.transcribe --download-only --model $checkModel
        Assert-Success 'Download des Prüfmodells'
    }
} finally {
    Pop-Location
}

Write-Host ''
Write-Host 'Prüfung der Umgebung:'
& '.\studio.cmd' check-env
Assert-Success 'Umgebungsprüfung'
Write-Host ''
Write-Host 'Einrichtung abgeschlossen.'
Write-Host 'Starten: Doppelklick auf start.bat oder .\studio.cmd ui'
