param([string]$InDir, [string]$OutDir)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics,ContentType=WindowsRuntime]
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Await($op, [Type]$t) { $task = $asTask.MakeGenericMethod($t).Invoke($null, @($op)); $task.Wait(-1) | Out-Null; $task.Result }
$null = [Windows.Globalization.Language,Windows.Globalization,ContentType=WindowsRuntime]
$lang = [Windows.Globalization.Language]::new('ko')
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
if (-not $engine) { throw 'no ko OCR engine' }
"max dim: " + [Windows.Media.Ocr.OcrEngine]::MaxImageDimension
Get-ChildItem $InDir -Filter *.png | ForEach-Object {
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($_.FullName)) ([Windows.Storage.StorageFile])
  $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  $dec = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $bmp = Await ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $res = Await ($engine.RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult])
  $lines = @($res.Lines | ForEach-Object { $w = $_.Words; [pscustomobject]@{ text = $_.Text; words = @($w | ForEach-Object { [pscustomobject]@{ t = $_.Text; x = $_.BoundingRect.X; y = $_.BoundingRect.Y; w = $_.BoundingRect.Width; h = $_.BoundingRect.Height } }) } })
  $o = [pscustomobject]@{ file = $_.Name; ms = $sw.ElapsedMilliseconds; w = $bmp.PixelWidth; h = $bmp.PixelHeight; lines = $lines }
  $json = $o | ConvertTo-Json -Depth 6 -Compress
  [IO.File]::WriteAllText((Join-Path $OutDir ($_.BaseName + '.json')), $json, (New-Object Text.UTF8Encoding $false))
  $stream.Dispose()
  "$($_.Name): $($res.Lines.Count) lines, $($sw.ElapsedMilliseconds) ms"
}
