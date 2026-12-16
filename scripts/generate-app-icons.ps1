# Original Rajkot road-and-skyline app mark. No third-party artwork.
Add-Type -AssemblyName System.Drawing
$output = Join-Path $PSScriptRoot '..\public\icons'
New-Item -ItemType Directory -Force $output | Out-Null
foreach ($size in @(192, 512)) {
  $bitmap = New-Object System.Drawing.Bitmap $size, $size
  $g = [System.Drawing.Graphics]::FromImage($bitmap)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.ScaleTransform(($size / 512.0), ($size / 512.0))
  $g.Clear([System.Drawing.ColorTranslator]::FromHtml('#0d1824'))
  $gold = New-Object System.Drawing.SolidBrush ([System.Drawing.ColorTranslator]::FromHtml('#f5b94f'))
  $blue = New-Object System.Drawing.SolidBrush ([System.Drawing.ColorTranslator]::FromHtml('#638ca5'))
  $white = New-Object System.Drawing.SolidBrush ([System.Drawing.ColorTranslator]::FromHtml('#f5eee0'))
  $g.FillEllipse($gold, 310, 112, 74, 74)
  $g.FillRectangle($blue, 116, 218, 42, 104)
  $g.FillRectangle($blue, 170, 174, 54, 148)
  $g.FillRectangle($blue, 237, 200, 42, 122)
  $g.FillRectangle($blue, 291, 234, 95, 88)
  $font = New-Object System.Drawing.Font 'Arial', 108, ([System.Drawing.FontStyle]::Bold), ([System.Drawing.GraphicsUnit]::Pixel)
  $g.DrawString('R', $font, $white, 207, 198)
  $road = New-Object System.Drawing.Pen ([System.Drawing.ColorTranslator]::FromHtml('#f5b94f')), 14
  $g.DrawBezier($road, 128, 388, 200, 334, 299, 403, 384, 348)
  $bitmap.Save((Join-Path $output "icon-$size.png"), [System.Drawing.Imaging.ImageFormat]::Png)
  $font.Dispose()
  $road.Dispose()
  $gold.Dispose()
  $blue.Dispose()
  $white.Dispose()
  $g.Dispose()
  $bitmap.Dispose()
}
