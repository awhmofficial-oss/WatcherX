Add-Type -AssemblyName System.Drawing

$srcPath = "C:\Users\Anjuro\.gemini\antigravity\brain\fa683306-149d-4247-8c97-e8c807159c7a\groups_watcher_icon_1782223357873.png"
$outDir = Join-Path $PSScriptRoot "..\src\icons"

if (-not (Test-Path $outDir)) {
    New-Item -ItemType Directory -Force -Path $outDir | Out-Null
}

$src = [System.Drawing.Image]::FromFile($srcPath)

foreach ($size in @(16, 32, 48, 128)) {
    $bmp = New-Object System.Drawing.Bitmap($size, $size)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.DrawImage($src, 0, 0, $size, $size)
    $g.Dispose()

    $outPath = Join-Path $outDir "icon-$size.png"
    $bmp.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
    Write-Host "Created icon-$size.png ($size x $size)"
}

$src.Dispose()
Write-Host "All icons created successfully in $outDir"
