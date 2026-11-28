# Installs the optional faster-whisper sidecar for the current Windows user.
# No administrator rights. The app looks for this interpreter first:
#   %LOCALAPPDATA%\Grok UI\sidecar-venv\Scripts\python.exe
# Requires the Python launcher (py) and Python 3.12, or 3.11 if 3.12 is absent.
$ErrorActionPreference = "Stop"

$root = Join-Path $env:LOCALAPPDATA "Grok UI"
$venv = Join-Path $root "sidecar-venv"
$python = Join-Path $venv "Scripts\python.exe"

if (-not (Get-Command py -ErrorAction SilentlyContinue)) {
  throw "Python is not installed. Install Python 3.12 for the current user from https://www.python.org/downloads/windows/ and leave the py launcher enabled, then run this script again."
}

New-Item -ItemType Directory -Force -Path $root | Out-Null
if (-not (Test-Path -LiteralPath $python)) {
  & py -3.12 -m venv $venv
  if (-not (Test-Path -LiteralPath $python)) {
    & py -3.11 -m venv $venv
  }
}
if (-not (Test-Path -LiteralPath $python)) {
  throw "Could not create the sidecar venv. Install Python 3.12 or 3.11 and run this script again."
}

& $python -m pip install --upgrade pip
# faster-whisper pulls a CUDA 12 ctranslate2 wheel. The nvidia packages supply
# the cublas and cudnn DLLs that wheel loads. The sidecar adds their bin
# directories with os.add_dll_directory, so they do not have to be on PATH.
& $python -m pip install "faster-whisper>=1.1.0,<2" "nvidia-cublas-cu12>=12.4,<13" "nvidia-cudnn-cu12>=9,<10"
& $python -c "import faster_whisper, ctranslate2; print('faster-whisper ready'); print('cuda devices', ctranslate2.get_cuda_device_count())"
Write-Host "Sidecar Python: $python"
Write-Host "Restart Grok Bot UI. It will use this interpreter automatically."
