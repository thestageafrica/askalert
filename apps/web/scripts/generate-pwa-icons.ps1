# Regenerates PWA icons from the approved brand asset.
# Source: apps/web/public/brand/AskAlert-New-Icon.png

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$root = Resolve-Path (Join-Path $PSScriptRoot '..')
$srcPath = Join-Path $root 'public/brand/AskAlert-New-Icon.png'
$outDir = Join-Path $root 'public/icons'

if (-not (Test-Path $srcPath)) {
  throw "Missing approved icon: $srcPath"
}

$src = [System.Drawing.Image]::FromFile($srcPath)

function Save-Resized([int]$size, [string]$path) {
  $bmp = New-Object System.Drawing.Bitmap $size, $size
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.Clear([System.Drawing.Color]::FromArgb(255, 15, 21, 69))
  $g.DrawImage($src, 0, 0, $size, $size)
  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose()
  $bmp.Dispose()
}

function Save-Maskable([int]$size, [string]$path) {
  $bmp = New-Object System.Drawing.Bitmap $size, $size
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.Clear([System.Drawing.Color]::FromArgb(255, 15, 21, 69))
  $pad = [int]($size * 0.1)
  $inner = $size - (2 * $pad)
  $g.DrawImage($src, $pad, $pad, $inner, $inner)
  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose()
  $bmp.Dispose()
}

New-Item -ItemType Directory -Force -Path $outDir | Out-Null
Save-Resized 192 (Join-Path $outDir 'icon-192.png')
Save-Resized 512 (Join-Path $outDir 'icon-512.png')
Save-Maskable 512 (Join-Path $outDir 'icon-maskable-512.png')

# Next.js metadata icons
Copy-Item -Force $srcPath (Join-Path $root 'src/app/icon.png')
Copy-Item -Force $srcPath (Join-Path $root 'src/app/apple-icon.png')

$src.Dispose()
Write-Output "Wrote PWA icons from $srcPath"

# ---- Favicon + notification badge (added for push notifications) ----
# Reopen the source (it was disposed above).
$src2 = [System.Drawing.Image]::FromFile($srcPath)

function New-Resized([int]$size) {
  $bmp = New-Object System.Drawing.Bitmap $size, $size, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.Clear([System.Drawing.Color]::FromArgb(255, 15, 21, 69))
  $g.DrawImage($src2, 0, 0, $size, $size)
  $g.Dispose()
  return $bmp
}

# Favicon: 32px png and an ico that embeds 16/32/48 png frames.
$fav32 = New-Resized 32
$fav32.Save((Join-Path $outDir 'favicon-32.png'), [System.Drawing.Imaging.ImageFormat]::Png)
$frames = @()
foreach ($s in 16, 32, 48) {
  $b = New-Resized $s
  $ms = New-Object System.IO.MemoryStream
  $b.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $frames += , @($s, $ms.ToArray())
  $b.Dispose(); $ms.Dispose()
}
$ico = New-Object System.IO.MemoryStream
$w = New-Object System.IO.BinaryWriter $ico
$w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]$frames.Count)
$offset = 6 + 16 * $frames.Count
foreach ($f in $frames) {
  $w.Write([byte]$f[0]); $w.Write([byte]$f[0]); $w.Write([byte]0); $w.Write([byte]0)
  $w.Write([uint16]1); $w.Write([uint16]32)
  $w.Write([uint32]$f[1].Length); $w.Write([uint32]$offset)
  $offset += $f[1].Length
}
foreach ($f in $frames) { $w.Write([byte[]]$f[1]) }
$w.Flush()
[System.IO.File]::WriteAllBytes((Join-Path $root 'public/favicon.ico'), $ico.ToArray())
$fav32.Dispose()

# Badge: 96px, white shape on a fully transparent background. Android uses only
# the alpha channel, so the alpha is how far each pixel is from the navy tile.
$badgeSize = 96
$pad = 8
$tile = New-Resized ($badgeSize - 2 * $pad)
$badge = New-Object System.Drawing.Bitmap $badgeSize, $badgeSize, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
for ($y = 0; $y -lt $badgeSize; $y++) {
  for ($x = 0; $x -lt $badgeSize; $x++) {
    $badge.SetPixel($x, $y, [System.Drawing.Color]::FromArgb(0, 255, 255, 255))
  }
}
for ($y = 0; $y -lt $tile.Height; $y++) {
  for ($x = 0; $x -lt $tile.Width; $x++) {
    $c = $tile.GetPixel($x, $y)
    $dr = $c.R - 15; $dg = $c.G - 21; $db = $c.B - 69
    $dist = [Math]::Sqrt($dr * $dr + $dg * $dg + $db * $db)
    $a = [int][Math]::Min(255, [Math]::Round($dist / 250.0 * 255))
    if ($a -lt 24) { $a = 0 }
    $badge.SetPixel($x + $pad, $y + $pad, [System.Drawing.Color]::FromArgb($a, 255, 255, 255))
  }
}
$badge.Save((Join-Path $outDir 'badge-96.png'), [System.Drawing.Imaging.ImageFormat]::Png)
$badge.Dispose(); $tile.Dispose(); $src2.Dispose()
Write-Output 'Wrote favicon and badge'
