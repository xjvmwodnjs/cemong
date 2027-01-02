# 승인한 창 하나를 그 순간 한 번만 메모리에 그려 Windows 내장 글자 인식(Windows.Media.Ocr)으로 글자만 뽑는다.
# 그림은 파일, 클립보드, 기록에 남기지 않는다. 화면을 복사하지 않으므로 위에 겹친 다른 창은 들어오지 않는다.
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Runtime.WindowsRuntime
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;
public static class CemongCapture {
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int max);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT point);
  [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] struct GUITHREADINFO {
    public int Size, Flags;
    public IntPtr Active, Focus, Capture, MenuOwner, MoveSize, Caret;
    public RECT CaretRect;
  }
  [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint thread, ref GUITHREADINFO info);
  [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr hwnd, ref POINT point);
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr hwnd, IntPtr hdc, uint flags);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  // 화면 배율이 125%, 150%여도 실제 픽셀 크기로 그린다.
  public static void UsePhysicalPixels() {
    try { if (SetThreadDpiAwarenessContext(new IntPtr(-4)) != IntPtr.Zero) return; } catch (EntryPointNotFoundException) {}
    SetProcessDPIAware();
  }
  public static string Title(IntPtr hwnd) {
    var text = new StringBuilder(32768);
    GetWindowText(hwnd, text, text.Capacity);
    return text.ToString();
  }
  // 창이 스스로 그린 모습만 받는다. 작은 글씨가 잘 읽히게 두 배로 키우되, 인식 한도와 메모리를 넘지 않게 한다.
  public static int[] Bounds(IntPtr hwnd) {
    RECT r;
    return GetWindowRect(hwnd, out r) ? new[] { r.Left, r.Top, r.Right, r.Bottom } : null;
  }
  public static bool Owns(IntPtr hwnd, int x, int y) {
    return GetAncestor(WindowFromPoint(new POINT { X = x, Y = y }), 2) == hwnd;
  }
  public static int[] CaretRows(IntPtr hwnd) {
    uint owner;
    uint thread = GetWindowThreadProcessId(hwnd, out owner);
    var info = new GUITHREADINFO { Size = Marshal.SizeOf(typeof(GUITHREADINFO)) };
    if (thread == 0 || !GetGUIThreadInfo(thread, ref info) || info.Caret == IntPtr.Zero) return null;
    var top = new POINT { X = info.CaretRect.Left, Y = info.CaretRect.Top };
    var bottom = new POINT { X = info.CaretRect.Right, Y = info.CaretRect.Bottom };
    if (!ClientToScreen(info.Caret, ref top) || !ClientToScreen(info.Caret, ref bottom) || bottom.Y <= top.Y) return null;
    return new[] { top.Y, bottom.Y };
  }
  public static Bitmap Draw(IntPtr hwnd, int max, int[] rect) {
    if (rect == null || rect[2] <= rect[0] || rect[3] <= rect[1]) return null;
    var image = new Bitmap(rect[2] - rect[0], rect[3] - rect[1], PixelFormat.Format32bppRgb);
    bool drawn;
    using (var g = Graphics.FromImage(image)) {
      IntPtr hdc = g.GetHdc();
      try { drawn = PrintWindow(hwnd, hdc, 2); } finally { g.ReleaseHdc(hdc); }
    }
    if (!drawn) { image.Dispose(); return null; }
    double scale = Math.Min((double)max / image.Width, (double)max / image.Height);
    scale = Math.Min(scale, Math.Min(2.0, Math.Sqrt(20000000.0 / image.Width / image.Height)));
    if (scale == 1.0) return image;
    var fitted = new Bitmap(Math.Max(1, (int)(image.Width * scale)), Math.Max(1, (int)(image.Height * scale)), PixelFormat.Format32bppRgb);
    using (var g = Graphics.FromImage(fitted)) {
      g.InterpolationMode = InterpolationMode.HighQualityBicubic;
      g.DrawImage(image, 0, 0, fitted.Width, fitted.Height);
    }
    image.Dispose();
    return fitted;
  }
  // 보안 설정으로 찍히지 않는 창은 한 가지 색으로만 나온다. 그때는 null을 돌려준다.
  public static byte[] Pixels(Bitmap image) {
    var data = image.LockBits(new Rectangle(0, 0, image.Width, image.Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
    try {
      var bytes = new byte[image.Width * 4 * image.Height];
      Marshal.Copy(data.Scan0, bytes, 0, bytes.Length);
      for (int i = 4; i < bytes.Length; i += 4)
        if (bytes[i] != bytes[0] || bytes[i + 1] != bytes[1] || bytes[i + 2] != bytes[2]) return bytes;
      return null;
    } finally { image.UnlockBits(data); }
  }
  public static string Fingerprint(Bitmap image) {
    using (var small = new Bitmap(96, 96, PixelFormat.Format32bppRgb)) {
      using (var g = Graphics.FromImage(small)) {
        g.InterpolationMode = InterpolationMode.HighQualityBilinear;
        g.DrawImage(image, 0, 0, small.Width, small.Height);
      }
      var pixels = Pixels(small);
      if (pixels == null) return null;
      ulong hash = 14695981039346656037UL;
      for (int i = 0; i < pixels.Length; i += 4)
        for (int c = 0; c < 3; c++) hash = unchecked((hash ^ pixels[i + c]) * 1099511628211UL);
      return hash.ToString("x16");
    }
  }
  // 글 사각형의 작은 색 차이는 봐준다. 칸 둘레에서는 가는 커서도 찾아야 한다.
  public static bool Different(byte[] before, byte[] after, int width, int height, int[] window, int[] area, bool focus) {
    double sx = (double)width / (window[2] - window[0]), sy = (double)height / (window[3] - window[1]);
    int left = Math.Max(0, (int)Math.Floor((area[0] - window[0]) * sx));
    int top = Math.Max(0, (int)Math.Floor((area[1] - window[1]) * sy));
    int right = Math.Min(width, (int)Math.Ceiling((area[2] - window[0]) * sx));
    int bottom = Math.Min(height, (int)Math.Ceiling((area[3] - window[1]) * sy));
    int limit = focus ? 4 : Math.Max(4, (right - left) * (bottom - top) / 40);
    for (int y = top; y < bottom; y++)
      for (int x = left; x < right; x++) {
        int i = (y * width + x) * 4;
        if ((Math.Abs(before[i] - after[i]) > 32 || Math.Abs(before[i+1] - after[i+1]) > 32 ||
             Math.Abs(before[i+2] - after[i+2]) > 32) && --limit == 0) return true;
      }
    return false;
  }
}
'@

function script:Get-Reader {
  if ($null -ne $script:reader) { return $script:reader }
  $null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
  $null = [Windows.Globalization.Language, Windows.Foundation, ContentType = WindowsRuntime]
  $null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Foundation, ContentType = WindowsRuntime]
  $script:reader = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new('ko'))
  if ($null -eq $script:reader) { $script:reader = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
  return $script:reader
}

function script:Read-WindowText($command, [switch]$positions, [switch]$fingerprint) {
  $window = [IntPtr]::new([long]$command.handle)
  if (![CemongCapture]::IsWindow($window)) { return @{ ok = $false; code = 'no_window' } }
  if (![CemongCapture]::IsWindowVisible($window) -or [CemongCapture]::IsIconic($window)) { return @{ ok = $false; code = 'minimized' } }
  # 찍기 직전에 승인할 때 본 창이 맞는지, CE몽 자신의 창은 아닌지 다시 본다.
  $owner = [uint32]0
  $null = [CemongCapture]::GetWindowThreadProcessId($window, [ref]$owner)
  $title = [CemongCapture]::Title($window)
  if ($title -cne [string]$command.title -or !$owner -or $owner -eq [uint32]$command.selfPid -or
      ($positions -and $owner -ne [uint32]$command.owner)) { return @{ ok = $false; code = 'window_changed' } }

  if (!$fingerprint) {
    try { $engine = Get-Reader } catch { return @{ ok = $false; code = 'no_ocr' } }
    if ($null -eq $engine) { return @{ ok = $false; code = 'no_ocr' } }
  }

  [uint32]$currentOwner = 0
  $null = [CemongCapture]::GetWindowThreadProcessId($window, [ref]$currentOwner)
  if ($currentOwner -ne $owner -or [CemongCapture]::Title($window) -cne $title) { return @{ ok = $false; code = 'window_changed' } }
  if (![CemongCapture]::IsWindowVisible($window) -or [CemongCapture]::IsIconic($window)) { return @{ ok = $false; code = 'minimized' } }
  $rect = [CemongCapture]::Bounds($window)
  $image = [CemongCapture]::Draw($window, [int][Windows.Media.Ocr.OcrEngine]::MaxImageDimension, $rect)
  if ($null -eq $image) { return @{ ok = $false; code = 'blank' } }
  $width = $image.Width; $height = $image.Height
  try {
    if ($positions) {
      $mark = [CemongCapture]::Fingerprint($image)
      if ($fingerprint) {
        if (!$mark) { return @{ ok = $false; code = 'blank' } }
        return @{ ok = $true; fingerprint = "$($rect -join ',')/$mark" }
      }
    }
    $pixels = [CemongCapture]::Pixels($image)
  } finally { $image.Dispose() }
  if ($null -eq $pixels) { return @{ ok = $false; code = 'blank' } }

  $buffer = [System.Runtime.InteropServices.WindowsRuntime.WindowsRuntimeBufferExtensions]::AsBuffer($pixels)
  $bitmap = [Windows.Graphics.Imaging.SoftwareBitmap]::CreateCopyFromBuffer($buffer, 'Bgra8', $width, $height, 'Ignore')
  try {
    if (!$script:ocrAsTask) {
      $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
      } | Select-Object -First 1
      $script:ocrAsTask = $asTask.MakeGenericMethod([Windows.Media.Ocr.OcrResult])
    }
    $task = $script:ocrAsTask.Invoke($null, @($engine.RecognizeAsync($bitmap)))
    $wait = if ($command.waitMs) { [int]$command.waitMs } else { 12000 }
    if (!$task.Wait($wait)) { return @{ ok = $false; code = 'helper_error' } }
    $found = $task.Result.Lines | Select-Object -First 1000
    if (!$positions) { return @{ ok = $true; title = $title; lines = @($found | ForEach-Object { [string]$_.Text }) } }
    $after = [uint32]0
    $null = [CemongCapture]::GetWindowThreadProcessId($window, [ref]$after)
    if ($after -ne $owner -or [CemongCapture]::Title($window) -cne $title -or
        ([CemongCapture]::Bounds($window) -join ',') -ne ($rect -join ',')) { return @{ ok = $false; code = 'window_changed' } }
    $sx = ($rect[2] - $rect[0]) / $width; $sy = ($rect[3] - $rect[1]) / $height
    $lines = @(foreach ($line in $found) {
      @{ text = [string]$line.Text; words = @(foreach ($word in $line.Words) {
        $r = $word.BoundingRect
        @{ text = [string]$word.Text; rect = @(
          [Math]::Round($rect[0] + $r.X * $sx), [Math]::Round($rect[1] + $r.Y * $sy),
          [Math]::Round($rect[0] + ($r.X + $r.Width) * $sx), [Math]::Round($rect[1] + ($r.Y + $r.Height) * $sy)) }
      }) }
    })
    $result = @{ ok = $true; title = $title; lines = $lines; rect = $rect; fingerprint = "$($rect -join ',')/$mark" }
    if ($command.forPoint) { $result.pixels = $pixels; $result.width = $width; $result.height = $height }
    return $result
  } finally { $bitmap.Dispose() }
}

if ($MyInvocation.InvocationName -eq '.') { return }
$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding($false)
[Console]::InputEncoding = $utf8
[Console]::OutputEncoding = $utf8
try {
  [CemongCapture]::UsePhysicalPixels()
  try { $null = Get-Reader } catch {} # 어느 창인지 듣기 전에 준비만 해 둔다
  $result = Read-WindowText ([Console]::ReadLine() | ConvertFrom-Json)
} catch {
  $result = @{ ok = $false; code = 'helper_error' }
}
[Console]::WriteLine((ConvertTo-Json -InputObject $result -Compress -Depth 4))
