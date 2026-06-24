$ErrorActionPreference = "Stop"

$ProjectRoot = Join-Path $PSScriptRoot ".."
$SrcDir = Join-Path $ProjectRoot "src"
$DistDir = Join-Path $ProjectRoot "dist"
$ZipPath = Join-Path $ProjectRoot "groups-watcher.zip"

Write-Host "Starting build process..."

# Clean dist directory
if (Test-Path $DistDir) {
    Write-Host "Cleaning dist/ directory..."
    Remove-Item -Path $DistDir -Recurse -Force
}
New-Item -ItemType Directory -Force -Path $DistDir | Out-Null

# Clean old zip
if (Test-Path $ZipPath) {
    Remove-Item -Path $ZipPath -Force
}

# Copy src to dist
Write-Host "Copying files to dist/..."
Copy-Item -Path "$SrcDir\*" -Destination $DistDir -Recurse -Force

# Zip the dist folder
Write-Host "Zipping dist/ folder to groups-watcher.zip..."
Compress-Archive -Path "$DistDir\*" -DestinationPath $ZipPath -Force

$ZipFile = Get-Item $ZipPath
$SizeMB = [math]::Round($ZipFile.Length / 1MB, 2)
Write-Host "Build successful! Created groups-watcher.zip ($SizeMB MB)" -ForegroundColor Green
