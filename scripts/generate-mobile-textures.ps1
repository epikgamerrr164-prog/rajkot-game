# Preserve the existing PBR asset attribution; these are resized derivatives.
Add-Type -AssemblyName System.Drawing
$ErrorActionPreference = 'Stop'
$root = Join-Path $PSScriptRoot '..\public\textures'
foreach ($size in @(256, 512)) {
  $output = Join-Path $root "mobile-$size"
  New-Item -ItemType Directory -Force $output | Out-Null
  Get-ChildItem (Join-Path $root 'pbr') -Filter '*.jpg' | ForEach-Object {
    $image = [System.Drawing.Image]::FromFile($_.FullName)
    $scale = [Math]::Min(1.0, [double]$size / [Math]::Max($image.Width, $image.Height))
    $width = [Math]::Max(1, [int]($image.Width * $scale))
    $height = [Math]::Max(1, [int]($image.Height * $scale))
    $bitmap = [System.Drawing.Bitmap]::new($width, $height)
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $graphics.DrawImage($image, 0, 0, $bitmap.Width, $bitmap.Height)
    $bitmap.Save((Join-Path $output $_.Name), [System.Drawing.Imaging.ImageFormat]::Jpeg)
    $graphics.Dispose()
    $bitmap.Dispose()
    $image.Dispose()
  }
}
