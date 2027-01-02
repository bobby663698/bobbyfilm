# Windows desktop, user opt-in. No machine/user environment or community credentials are changed.
[CmdletBinding()]
param(
  [string]$Application,
  [string]$Configuration = (Join-Path $env:LOCALAPPDATA 'BobbyFilm-Community\r37d\private\offline-audio.json'),
  [switch]$CheckOnly
)
$ErrorActionPreference='Stop'
if (-not ($Configuration -match '^[a-zA-Z]:[\\/]') -or $Configuration.StartsWith('\\')) {
  throw 'Choose your trusted local audio configuration by absolute path.'
}
$configPath=(Get-Item -LiteralPath $Configuration -ErrorAction Stop).FullName
$settings=Get-Content -LiteralPath $configPath -Raw -Encoding UTF8 | ConvertFrom-Json
foreach ($name in @('python','runtime','kokoro','espeakLibrary','espeakData','whisper')) {
  $value=$settings.$name
  if ($value -isnot [string] -or -not ($value -match '^[a-zA-Z]:[\\/]') -or $value.StartsWith('\\') -or -not (Test-Path -LiteralPath $value)) {
    throw "Missing local component: $name"
  }
}
foreach ($entry in @('model.bin','config.json','tokenizer.json')) {
  if(-not (Test-Path -LiteralPath (Join-Path $settings.whisper $entry) -PathType Leaf)){throw 'English transcriber files are incomplete.'}
}
foreach ($entry in @('model.onnx','af_heart.bin')) {
  if(-not (Test-Path -LiteralPath (Join-Path $settings.kokoro $entry) -PathType Leaf)){throw 'Offline voice files are incomplete.'}
}
if($CheckOnly) { Write-Output 'Offline configuration files found. No model or application was started.';return }
if (-not $Application) {
  Add-Type -AssemblyName System.Windows.Forms
  $pick=New-Object System.Windows.Forms.OpenFileDialog
  try {
    $pick.Title='Choose your installed BobbyFilm desktop application'
    $pick.Filter='BobbyFilm|BobbyFilm.exe'
    if ($pick.ShowDialog() -ne 'OK') {return}
    $Application=$pick.FileName
  } finally { $pick.Dispose() }
}
if ($Application.StartsWith('\\') -or -not ($Application -match '^[a-zA-Z]:[\\/]') -or
    [System.IO.Path]::GetFileName($Application) -ine 'BobbyFilm.exe' -or
    -not (Test-Path -LiteralPath $Application -PathType Leaf)) {
  throw 'Choose your installed BobbyFilm.exe, not an installer.'
}
if (Get-Process -Name 'BobbyFilm' -ErrorAction SilentlyContinue) {
  throw 'Please quit the existing BobbyFilm instance from the system tray before starting with local models.'
}
$prior=$env:BOBBYFILM_OFFLINE_AUDIO
try {
  $env:BOBBYFILM_OFFLINE_AUDIO=$configPath
  Start-Process -FilePath $Application -WorkingDirectory (Split-Path -LiteralPath $Application) -WindowStyle Normal
} finally {
  $env:BOBBYFILM_OFFLINE_AUDIO=$prior
}
