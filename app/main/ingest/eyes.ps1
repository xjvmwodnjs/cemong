# 그림과 스캔 문서의 글자를 이 PC에서 읽는다(Windows.Media.Ocr, Windows.Data.Pdf).
# 그림은 메모리에서만 다룬다. 파일, 클립보드, 기록에 남기지 않고 네트워크도 쓰지 않는다.
# 주고받는 법: JSON 한 줄을 받고, 그 안의 bytes만큼 이어서 읽은 뒤, JSON 한 줄로 답한다. 표준 입력이 닫히면 끝난다.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Runtime.WindowsRuntime
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
public static class CemongEyes {
  static readonly Stream In = Console.OpenStandardInput();
  static readonly Stream Out = Console.OpenStandardOutput();
  // 한 줄(UTF-8)을 읽는다. 끝났으면 null.
  public static string Line() {
    var bytes = new List<byte>();
    int b;
    while ((b = In.ReadByte()) >= 0) { if (b == 10) return Encoding.UTF8.GetString(bytes.ToArray()); bytes.Add((byte)b); if (bytes.Count > 1000000) return null; }
    return null;
  }
  public static byte[] Bytes(int size) {
    var data = new byte[size];
    int at = 0, n;
    while (at < size && (n = In.Read(data, at, size - at)) > 0) at += n;
    return at == size ? data : null;
  }
  public static void Say(string line) { var b = Encoding.UTF8.GetBytes(line + "\n"); Out.Write(b, 0, b.Length); Out.Flush(); }

  static readonly Dictionary<int, RotateFlipType> Turn = new Dictionary<int, RotateFlipType> {
    { 2, RotateFlipType.RotateNoneFlipX }, { 3, RotateFlipType.Rotate180FlipNone }, { 4, RotateFlipType.Rotate180FlipX }, { 5, RotateFlipType.Rotate90FlipX },
    { 6, RotateFlipType.Rotate90FlipNone }, { 7, RotateFlipType.Rotate270FlipX }, { 8, RotateFlipType.Rotate270FlipNone } };
  // 여러 쪽짜리 TIFF는 쪽마다 하나씩. 휴대폰 사진은 찍은 방향대로 세운다. 배경이 비치는 그림은 흰 종이에 얹는다.
  public static int Frames(Image image) { try { return image.RawFormat.Equals(ImageFormat.Tiff) ? image.GetFrameCount(FrameDimension.Page) : 1; } catch { return 1; } }
  public static Bitmap Sheet(Image image, int frame, int max, double side) {
    if (frame > 0) image.SelectActiveFrame(FrameDimension.Page, frame);
    double w = image.Width, h = image.Height, scale = 1;
    var drawn = image as Metafile;
    if (side > 0) scale = Math.Min(1.0, side / Math.Max(w, h));
    else if (drawn != null) scale = Math.Min(4.0, 1600.0 / Math.Max(w, h)); // 선으로 된 그림은 크게 그려도 깨지지 않는다
    else if (Math.Max(w, h) < 1800) scale = Math.Min(2.0, 1800.0 / Math.Max(w, h)); // 화면을 찍은 작은 글씨는 키워야 잘 읽힌다
    scale = Math.Min(scale, Math.Min(max / Math.Max(w, h), Math.Sqrt(20000000.0 / w / h)));
    var sheet = new Bitmap(Math.Max(1, (int)(w * scale)), Math.Max(1, (int)(h * scale)), PixelFormat.Format32bppRgb);
    using (var g = Graphics.FromImage(sheet)) {
      g.Clear(Color.White);
      g.InterpolationMode = InterpolationMode.HighQualityBicubic;
      g.PixelOffsetMode = PixelOffsetMode.HighQuality;
      g.DrawImage(image, new Rectangle(0, 0, sheet.Width, sheet.Height));
    }
    try { foreach (var p in image.PropertyItems) { RotateFlipType t; if (p.Id == 0x112 && Turn.TryGetValue(BitConverter.ToUInt16(p.Value, 0), out t)) sheet.RotateFlip(t); } } catch {}
    return sheet;
  }
  public static byte[] Pixels(Bitmap image) {
    var data = image.LockBits(new Rectangle(0, 0, image.Width, image.Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
    try { var bytes = new byte[image.Width * 4 * image.Height]; Marshal.Copy(data.Scan0, bytes, 0, bytes.Length); return bytes; } finally { image.UnlockBits(data); }
  }
  // 가릴 자리를 까맣게 칠한 뒤 줄여서 JPEG으로 만든다. 새로 그린 그림이라 위치나 기기 같은 숨은 정보가 없다.
  public static string Show(Bitmap image, int[] hide, int max) {
    double scale = Math.Min(1.0, (double)max / Math.Max(image.Width, image.Height));
    using (var small = new Bitmap(Math.Max(1, (int)(image.Width * scale)), Math.Max(1, (int)(image.Height * scale)), PixelFormat.Format24bppRgb)) {
      using (var g = Graphics.FromImage(small)) {
        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        g.DrawImage(image, new Rectangle(0, 0, small.Width, small.Height));
        for (int i = 0; i + 3 < hide.Length; i += 4) {
          int pad = Math.Max(3, hide[i + 3] / 4);
          g.FillRectangle(Brushes.Black, (float)((hide[i] - pad) * scale), (float)((hide[i + 1] - pad) * scale), (float)((hide[i + 2] + pad * 2) * scale), (float)((hide[i + 3] + pad * 2) * scale));
        }
      }
      ImageCodecInfo jpeg = null;
      foreach (var c in ImageCodecInfo.GetImageEncoders()) if (c.MimeType == "image/jpeg") jpeg = c;
      using (var quality = new EncoderParameters(1)) using (var stream = new MemoryStream()) {
        quality.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 85L);
        small.Save(stream, jpeg, quality);
        return Convert.ToBase64String(stream.ToArray());
      }
    }
  }
  // 이미지 모델 연결을 시험할 때 쓰는 그림. 내 자료 대신 이것을 보낸다.
  public static Bitmap Sample(string text) {
    var sheet = new Bitmap(900, 420, PixelFormat.Format32bppRgb);
    using (var g = Graphics.FromImage(sheet)) using (var big = new Font("Malgun Gothic", 60, FontStyle.Bold)) {
      g.Clear(Color.White);
      g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAlias;
      g.DrawString(text, big, Brushes.Black, 60, 60);
      g.FillEllipse(Brushes.Red, 100, 230, 150, 150);
      g.FillRectangle(Brushes.Blue, 380, 230, 150, 150);
    }
    return sheet;
  }
}
'@

$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapEncoder, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Data.Pdf.PdfDocument, Windows.Foundation, ContentType = WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 }
$ofResult = $asTask | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1
$ofAction = $asTask | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' } | Select-Object -First 1
function Wait-Result($job, [type]$type) {
  $task = $ofResult.MakeGenericMethod($type).Invoke($null, @($job))
  if (!$task.Wait(30000)) { throw 'late' }
  return $task.Result
}
function Wait-Done($job) { if (!$ofAction.Invoke($null, @($job)).Wait(30000)) { throw 'late' } }

function New-WinStream([byte[]]$bytes) {
  $stream = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
  $writer = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForWrite($stream)
  $writer.Write($bytes, 0, $bytes.Length); $writer.Flush()
  $stream.Seek(0)
  return $stream
}
function Get-NetImage($stream) {
  $stream.Seek(0)
  $memory = New-Object System.IO.MemoryStream
  [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($stream).CopyTo($memory)
  $memory.Position = 0
  return [System.Drawing.Image]::FromStream($memory)
}
# 흔한 그림은 .NET이, 휴대폰 사진(heic)과 webp는 Windows에 깔린 코덱이 연다.
function Open-Picture([byte[]]$bytes) {
  try { return [System.Drawing.Image]::FromStream((New-Object System.IO.MemoryStream(, $bytes))) } catch {}
  $decoder = Wait-Result ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync((New-WinStream $bytes))) ([Windows.Graphics.Imaging.BitmapDecoder])
  $pixels = Wait-Result ($decoder.GetSoftwareBitmapAsync('Bgra8', 'Premultiplied')) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $out = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
  $encoder = Wait-Result ([Windows.Graphics.Imaging.BitmapEncoder]::CreateAsync([Windows.Graphics.Imaging.BitmapEncoder]::PngEncoderId, $out)) ([Windows.Graphics.Imaging.BitmapEncoder])
  $encoder.SetSoftwareBitmap($pixels)
  Wait-Done ($encoder.FlushAsync())
  return Get-NetImage $out
}

$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new('ko'))
if ($null -eq $engine) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
$max = [int][Windows.Media.Ocr.OcrEngine]::MaxImageDimension
$picture = $null; $pdf = $null; $sheet = $null; $zoom = 1.0

function Get-PageImage($sheetPage, [double]$width, [double]$height) {
  $options = New-Object Windows.Data.Pdf.PdfPageRenderOptions
  $options.DestinationWidth = [uint32][Math]::Max(1.0, $width)
  $options.DestinationHeight = [uint32][Math]::Max(1.0, $height)
  $out = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
  Wait-Done ($sheetPage.RenderToStreamAsync($out, $options))
  return Get-NetImage $out
}
function Open-Pdf([byte[]]$bytes) {
  $script:pdf = Wait-Result ([Windows.Data.Pdf.PdfDocument]::LoadFromStreamAsync((New-WinStream $bytes))) ([Windows.Data.Pdf.PdfDocument])
  # Windows는 화면 배율만큼 더 크게 그려 준다. 작게 한 번 그려 그 배율을 알아 둔다.
  $first = $script:pdf.GetPage(0); $tiny = Get-PageImage $first 20.0 20.0
  $script:zoom = [Math]::Max(1.0, $tiny.Width / 20.0); $tiny.Dispose(); $first.Dispose()
}
function Get-Sheet([int]$page) {
  if ($null -ne $script:pdf) {
    $sheetPage = $script:pdf.GetPage([uint32]($page - 1))
    # 192dpi가 가장 빠르고 정확하다.
    $long = [Math]::Max([double]$sheetPage.Size.Width, [double]$sheetPage.Size.Height)
    $side = [Math]::Min(4500.0, $long * 2.0)
    $scale = $side / $long / $script:zoom
    $image = Get-PageImage $sheetPage ($sheetPage.Size.Width * $scale) ($sheetPage.Size.Height * $scale)
    $sheetPage.Dispose()
    try { return [CemongEyes]::Sheet($image, 0, $max, $side) } finally { $image.Dispose() }
  }
  return [CemongEyes]::Sheet($script:picture, $page - 1, $max, 0.0)
}
function Read-Sheet {
  if ($null -eq $engine) { return @{ ok = $true; ocr = $false; lines = @(); width = $script:sheet.Width; height = $script:sheet.Height } }
  $buffer = [System.Runtime.InteropServices.WindowsRuntime.WindowsRuntimeBufferExtensions]::AsBuffer([CemongEyes]::Pixels($script:sheet))
  $bitmap = [Windows.Graphics.Imaging.SoftwareBitmap]::CreateCopyFromBuffer($buffer, 'Bgra8', $script:sheet.Width, $script:sheet.Height, 'Ignore')
  $result = Wait-Result ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
  $bitmap.Dispose()
  $lines = @(foreach ($line in @($result.Lines | Select-Object -First 2000)) {
    $left = 1e9; $top = 1e9; $right = 0.0; $bottom = 0.0
    foreach ($word in $line.Words) { $r = $word.BoundingRect; $left = [Math]::Min($left, $r.X); $top = [Math]::Min($top, $r.Y); $right = [Math]::Max($right, $r.X + $r.Width); $bottom = [Math]::Max($bottom, $r.Y + $r.Height) }
    , @([string]$line.Text, [int]$left, [int]$top, [int]($right - $left), [int]($bottom - $top))
  })
  $angle = 0; if ($null -ne $result.TextAngle) { $angle = [double]$result.TextAngle }
  return @{ ok = $true; ocr = $true; lines = $lines; angle = $angle; width = $script:sheet.Width; height = $script:sheet.Height }
}
function Clear-Open { foreach ($x in @($script:sheet, $script:picture)) { if ($null -ne $x) { $x.Dispose() } }; $script:sheet = $null; $script:picture = $null; $script:pdf = $null }

[CemongEyes]::Say('{"ok":true,"ready":true}')
while ($null -ne ($text = [CemongEyes]::Line())) {
  try {
    $ask = $text | ConvertFrom-Json
    $bytes = $null
    if ($ask.bytes) { $bytes = [CemongEyes]::Bytes([int]$ask.bytes); if ($null -eq $bytes) { break } }
    switch ($ask.do) {
      'picture' { Clear-Open; $picture = Open-Picture $bytes; $answer = @{ ok = $true; pages = [CemongEyes]::Frames($picture); width = $picture.Width; height = $picture.Height } }
      'pdf' { Clear-Open; Open-Pdf $bytes; $answer = @{ ok = $true; pages = [int]$pdf.PageCount } }
      'read' { if ($null -ne $sheet) { $sheet.Dispose(); $sheet = $null }; $sheet = Get-Sheet ([int]$ask.page); $answer = Read-Sheet }
      'show' { $answer = @{ ok = $true; jpeg = [CemongEyes]::Show($sheet, [int[]]@($ask.hide), [int]$ask.max) } }
      'sample' { Clear-Open; $sheet = [CemongEyes]::Sample([string]$ask.text); $answer = @{ ok = $true } }
      default { $answer = @{ ok = $false; code = 'unknown' } }
    }
  } catch {
    $code = 'unreadable'; if ("$($_.Exception.InnerException.Message) $($_.Exception.Message)" -match 'password|0x8007052B') { $code = 'locked' }
    $answer = @{ ok = $false; code = $code }
  }
  [CemongEyes]::Say((ConvertTo-Json -InputObject $answer -Compress -Depth 4))
}
