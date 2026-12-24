# Windows 내장 OCR(Windows.Media.Ocr)로 승인한 창 하나를 그 순간 한 번만 메모리에서 찍어
# 글자만 뽑는다. 그림은 파일·클립보드·로그에 남기지 않고 프로세스가 끝나면 사라진다.
# 이 PC의 .NET은 WinRT 대기 확장이 비어 있어서, 완료 확인과 결과 읽기를 ABI 수준(vtable)으로 직접 한다.
$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding($false)
[Console]::InputEncoding = $utf8
[Console]::OutputEncoding = $utf8
Add-Type -AssemblyName System.Drawing

$native = @'
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;
public static class CemongOcr {
  // 어느 단계에서 멈춰도 프로세스가 호출쪽 시간제한(15초)보다 먼저 끝나게 한다.
  public static IDisposable Deadline(int milliseconds) {
    return new System.Threading.Timer(delegate { Environment.Exit(124); }, null, milliseconds, -1);
  }
  delegate int BufferFn(IntPtr self, out IntPtr value);
  delegate int GetStatusFn(IntPtr self, out int status);
  delegate int GetResultsFn(IntPtr self, out IntPtr value);
  delegate int GetIidsFn(IntPtr self, out uint count, out IntPtr iids);
  delegate int PtrFn(IntPtr self, out IntPtr value);
  delegate int TextFn(IntPtr self, out IntPtr value);
  delegate int SizeFn(IntPtr self, out uint count);
  delegate int AtFn(IntPtr self, uint index, out IntPtr value);
  [StructLayout(LayoutKind.Sequential)] struct Rect { public float X, Y, Width, Height; }
  delegate int BoxFn(IntPtr self, out Rect value);
  // Windows ABI 고정값. IOcr*는 winmd에 적힌 대로, 나머지는 표준 IID다.
  static readonly Guid IidInspect = new Guid("AF86E2E0-B12D-4C6A-9C5A-D7AA65101E90");
  static readonly Guid IidAsyncInfo = new Guid("00000036-0000-0000-C000-000000000046");
  static readonly Guid IidBufferBytes = new Guid("905A0FEF-BC53-11DF-8C49-001E4FC686DA");
  static readonly Guid IidOcrResult = new Guid("9bd235b2-175b-3d6a-92e2-388c206e2f63");
  static readonly Guid IidOcrLine = new Guid("0043a16f-e31f-3a24-899c-d444bd088124");
  static readonly Guid IidOcrWord = new Guid("3c2a477a-5cd9-3525-ba2a-23d1e0a68a1d");
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int max);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr hwnd, IntPtr hdc, uint flags);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern bool IsProcessDPIAware();
  [DllImport("combase.dll", CharSet = CharSet.Unicode)] static extern IntPtr WindowsGetStringRawBuffer(IntPtr hstring, out uint length);
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int Left, Top, Right, Bottom; }
  static Delegate Slot(IntPtr self, int index, Type type) {
    IntPtr vtable = Marshal.ReadIntPtr(self);
    IntPtr fn = Marshal.ReadIntPtr(vtable, index * IntPtr.Size);
    return Marshal.GetDelegateForFunctionPointer(fn, type);
  }
  static int QI(IntPtr self, Guid iid, out IntPtr found) {
    return Marshal.QueryInterface(self, ref iid, out found);
  }
  // 125/150% 배율에서도 물리 픽셀 좌표를 쓰게 한다(helper.ps1과 같은 방식).
  public static void UsePhysicalPixels() {
    try { if (SetThreadDpiAwarenessContext(new IntPtr(-4)) != IntPtr.Zero) return; }
    catch (EntryPointNotFoundException) {}
    if (!SetProcessDPIAware() && !IsProcessDPIAware()) throw new InvalidOperationException();
  }
  public static string Title(IntPtr hwnd) {
    var text = new StringBuilder(32768);
    GetWindowText(hwnd, text, text.Capacity);
    return text.ToString();
  }
  // 찍힌 그림이 거의 검정이면 PrintWindow가 실패한 것이다.
  static bool MostlyDark(Bitmap image) {
    var rect = new Rectangle(0, 0, image.Width, image.Height);
    var data = image.LockBits(rect, ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
    try {
      int stride = Math.Abs(data.Stride);
      var pixels = new byte[stride * data.Height];
      Marshal.Copy(data.Scan0, pixels, 0, pixels.Length);
      long total = 0, dark = 0;
      for (int y = 0; y < data.Height; y++) {
        int row = y * stride;
        for (int x = 0; x < data.Width; x++) {
          int i = row + x * 4;
          total++;
          if (pixels[i] < 24 && pixels[i + 1] < 24 && pixels[i + 2] < 24) dark++;
        }
      }
      return total == 0 || dark * 100 >= total * 99;
    } finally { image.UnlockBits(data); }
  }
  // 창 영역만 메모리에서 찍는다. PrintWindow가 까맣게 나오면 화면에서 복사한다.
  public static Bitmap Capture(IntPtr hwnd, out bool screenCopy) {
    screenCopy = false;
    RECT raw;
    if (!GetWindowRect(hwnd, out raw)) return null;
    int width = raw.Right - raw.Left, height = raw.Bottom - raw.Top;
    if (width < 1 || height < 1) return null;
    var image = new Bitmap(width, height);
    using (var g = Graphics.FromImage(image)) {
      IntPtr hdc = g.GetHdc();
      try { PrintWindow(hwnd, hdc, 2); } finally { g.ReleaseHdc(); }
    }
    if (!MostlyDark(image)) return image;
    image.Dispose();
    screenCopy = true;
    var copy = new Bitmap(width, height);
    using (var g = Graphics.FromImage(copy)) {
      g.CopyFromScreen(raw.Left, raw.Top, 0, 0, new Size(width, height));
    }
    return copy;
  }
  // 큰 창은 OCR 한도에 맞춰 줄이고, 작은 창의 작은 글씨는 2배로 키운다.
  public static Bitmap Fit(Bitmap image, int maxDimension) {
    double room = Math.Min((double)maxDimension / image.Width, (double)maxDimension / image.Height);
    double factor = Math.Min(1.0, room);
    if (image.Width < 512 && image.Height < 512) factor = Math.Min(2.0, room);
    if (factor >= 0.999) return image;
    int w = Math.Max(1, (int)Math.Round(image.Width * factor));
    int h = Math.Max(1, (int)Math.Round(image.Height * factor));
    var scaled = new Bitmap(w, h);
    using (var g = Graphics.FromImage(scaled)) {
      g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
      g.DrawImage(image, 0, 0, w, h);
    }
    image.Dispose();
    return scaled;
  }
  public static byte[] LockPixels(Bitmap image) {
    var rect = new Rectangle(0, 0, image.Width, image.Height);
    var data = image.LockBits(rect, ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
    try {
      int length = Math.Abs(data.Stride) * data.Height;
      var bytes = new byte[length];
      Marshal.Copy(data.Scan0, bytes, 0, length);
      return bytes;
    } finally { image.UnlockBits(data); }
  }
  // IBuffer에 픽셀을 통째로 넣는다. 그림이 디스크에 한 번이라도 쓰이지 않게 한다.
  public static string FillBuffer(IntPtr unknown, byte[] data) {
    IntPtr access;
    if (QI(unknown, IidBufferBytes, out access) != 0) return "QI fail";
    try {
      IntPtr pointer;
      int hr = ((BufferFn)Slot(access, 3, typeof(BufferFn)))(access, out pointer);
      if (hr != 0) return "buffer hr=0x" + hr.ToString("X");
      if (pointer == IntPtr.Zero) return "empty";
      Marshal.Copy(data, 0, pointer, data.Length);
      return "ok";
    } finally { Marshal.Release(access); }
  }
  // 완료(7번 칸)를 기다렸다가 결과(8번 칸)를 꺼낸다. 대기 확장이 없는 .NET에서도 되게.
  public static string WaitFor(IntPtr unknown, string operationIid, int timeoutMs, out IntPtr resultUnknown) {
    resultUnknown = IntPtr.Zero;
    IntPtr info;
    if (QI(unknown, IidAsyncInfo, out info) != 0) return "async QI fail";
    int status;
    try {
      var started = DateTime.UtcNow;
      while (true) {
        int hr = ((GetStatusFn)Slot(info, 7, typeof(GetStatusFn)))(info, out status);
        if (hr != 0) return "status hr=0x" + hr.ToString("X");
        if (status != 0) break;
        if ((DateTime.UtcNow - started).TotalMilliseconds > timeoutMs) return "timeout";
        System.Threading.Thread.Sleep(15);
      }
      if (status != 1) return "status=" + status;
    } finally { Marshal.Release(info); }
    IntPtr operation;
    if (QI(unknown, new Guid(operationIid), out operation) != 0) return "operation QI fail";
    try {
      IntPtr value;
      int hr = ((GetResultsFn)Slot(operation, 8, typeof(GetResultsFn)))(operation, out value);
      if (hr != 0) return "results hr=0x" + hr.ToString("X");
      if (value == IntPtr.Zero) return "null";
      resultUnknown = value;
      return "ok";
    } finally { Marshal.Release(operation); }
  }
  // 후보 중 진짜 IVectorView를 고른다. 첫 칸(GetAt/First)을 불러 IOcrLine/IOcrWord로 되묻는다.
  // 시스템 예약 IID(000000xx-…-C000-…-46)는 후보에서 뺀다.
  static string PickVector(IntPtr unknown, Guid elementIid, out IntPtr found) {
    found = IntPtr.Zero;
    IntPtr inspect;
    if (QI(unknown, IidInspect, out inspect) != 0) return null;
    try {
      uint count; IntPtr iids;
      if (((GetIidsFn)Slot(inspect, 3, typeof(GetIidsFn)))(inspect, out count, out iids) != 0) return null;
      var list = new List<Guid>();
      try {
        for (int i = 0; i < count; i++) {
          Guid g = (Guid)Marshal.PtrToStructure(new IntPtr(iids.ToInt64() + i * 16), typeof(Guid));
          byte[] b = g.ToByteArray();
          if (BitConverter.ToUInt32(b, 0) < 0x100 && BitConverter.ToUInt32(b, 4) == 0 && b[8] == 0xC0 && b[15] == 0x46) continue;
          if (g == IidInspect) continue;
          list.Add(g);
        }
      } finally { Marshal.FreeCoTaskMem(iids); }
      foreach (Guid iid in list) {
        IntPtr face;
        if (QI(unknown, iid, out face) != 0) continue;
        IntPtr item;
        int hr = ((AtFn)Slot(face, 6, typeof(AtFn)))(face, 0, out item);
        if (hr != 0 || item == IntPtr.Zero) { Marshal.Release(face); continue; }
        IntPtr probe;
        bool ok = QI(item, elementIid, out probe) == 0;
        if (ok) Marshal.Release(probe);
        Marshal.Release(item);
        if (ok) { found = face; return iid.ToString(); }
        Marshal.Release(face);
      }
      return null;
    } finally { Marshal.Release(inspect); }
  }
  // 단어들의 위치를 합쳐 한 줄의 범위를 얻는다.
  static bool LineBox(IntPtr words, out int x, out int y, out int w, out int h) {
    x = y = w = h = 0;
    IntPtr vector;
    if (PickVector(words, IidOcrWord, out vector) == null) return false;
    try {
      uint count;
      if (((SizeFn)Slot(vector, 7, typeof(SizeFn)))(vector, out count) != 0) return false;
      float x1 = float.MaxValue, y1 = float.MaxValue, x2 = float.MinValue, y2 = float.MinValue;
      for (uint i = 0; i < count; i++) {
        IntPtr word;
        if (((AtFn)Slot(vector, 6, typeof(AtFn)))(vector, i, out word) != 0 || word == IntPtr.Zero) continue;
        IntPtr box;
        if (QI(word, IidOcrWord, out box) == 0) {
          try {
            Rect rect;
            if (((BoxFn)Slot(box, 6, typeof(BoxFn)))(box, out rect) == 0) {
              x1 = Math.Min(x1, rect.X); y1 = Math.Min(y1, rect.Y);
              x2 = Math.Max(x2, rect.X + rect.Width); y2 = Math.Max(y2, rect.Y + rect.Height);
            }
          } finally { Marshal.Release(box); }
        }
        Marshal.Release(word);
      }
      if (x1 == float.MaxValue) return false;
      x = (int)Math.Round(x1); y = (int)Math.Round(y1); w = (int)Math.Round(x2 - x1); h = (int)Math.Round(y2 - y1);
      return true;
    } finally { Marshal.Release(vector); }
  }
  // 접근자를 부르고 결과 참조를 넘겨받는다(호출쪽에서 해제).
  static IntPtr Take(IntPtr unknown, Guid iid, int slot, out IntPtr value) {
    value = IntPtr.Zero;
    IntPtr face;
    if (QI(unknown, iid, out face) != 0) return IntPtr.Zero;
    try {
      IntPtr raw;
      int hr = ((PtrFn)Slot(face, slot, typeof(PtrFn)))(face, out raw);
      if (hr == 0 && raw != IntPtr.Zero) { value = raw; return face; }
      return IntPtr.Zero;
    } finally { if (value == IntPtr.Zero) Marshal.Release(face); }
  }
  static string ReadText(IntPtr unknown, Guid iid, int slot, out string text) {
    text = null;
    IntPtr face;
    if (QI(unknown, iid, out face) != 0) return "QI fail";
    try {
      IntPtr hstring;
      int hr = ((TextFn)Slot(face, slot, typeof(TextFn)))(face, out hstring);
      if (hr != 0) return "hr=0x" + hr.ToString("X");
      if (hstring == IntPtr.Zero) { text = ""; return "ok"; }
      uint length;
      IntPtr buffer = WindowsGetStringRawBuffer(hstring, out length);
      text = length == 0 ? "" : Marshal.PtrToStringUni(buffer, (int)length);
      return "ok";
    } finally { Marshal.Release(face); }
  }
  // 결과의 줄을 "글자<TAB>x,y,w,h" 모양으로 뽑는다. 실패는 TAB 없는 한 줄로 알린다.
  public static string[] ExtractLines(IntPtr resultUnknown, int maxLines) {
    var rows = new List<string>();
    IntPtr result;
    if (QI(resultUnknown, IidOcrResult, out result) != 0) return new string[1] { "result QI fail" };
    try {
      IntPtr lines, vector;
      int hr = ((PtrFn)Slot(result, 6, typeof(PtrFn)))(result, out lines);
      if (hr != 0 || lines == IntPtr.Zero) return new string[1] { "lines hr=0x" + hr.ToString("X") };
      string picked = PickVector(lines, IidOcrLine, out vector);
      if (picked == null) return new string[1] { "no vector" };
      try {
        uint count;
        if (((SizeFn)Slot(vector, 7, typeof(SizeFn)))(vector, out count) != 0) return new string[1] { "size fail" };
        uint limit = Math.Min(count, (uint)maxLines);
        for (uint i = 0; i < limit; i++) {
          IntPtr line;
          if (((AtFn)Slot(vector, 6, typeof(AtFn)))(vector, i, out line) != 0 || line == IntPtr.Zero) continue;
          try {
            string text;
            if (ReadText(line, IidOcrLine, 7, out text) != "ok" || text == null || text.Length == 0) continue;
            int bx = 0, by = 0, bw = 0, bh = 0;
            IntPtr face, words;
            bool boxed = false;
            face = Take(line, IidOcrLine, 6, out words);
            if (face != IntPtr.Zero && words != IntPtr.Zero) {
              try { boxed = LineBox(words, out bx, out by, out bw, out bh); }
              finally { Marshal.Release(face); Marshal.Release(words); }
            }
            if (!boxed) { bx = by = bw = bh = 0; }
            rows.Add(text.Replace('\t', ' ').Replace('\n', ' ') + "\t" + bx + "," + by + "," + bw + "," + bh);
          } finally { Marshal.Release(line); }
        }
      } finally { Marshal.Release(vector); }
    } finally { Marshal.Release(result); }
    return rows.ToArray();
  }
}
'@
Add-Type -TypeDefinition $native -ReferencedAssemblies System.Drawing
# IAsyncOperation<OcrResult>의 IID는 이 형식을 만들면 그 뒤 WinRT 호출이 깨지는 PC가 있어,
# 한 번 쓰고 버리는 자식 프로세스에서만 계산해 받는다.
function Get-OperationIid {
  $inner = '[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)' + [char]10 +
    '$null = [Windows.Foundation.IAsyncOperation`1,Windows.Foundation,ContentType=WindowsRuntime]' + [char]10 +
    '$null = [Windows.Media.Ocr.OcrResult,Windows.Media.Ocr,ContentType=WindowsRuntime]' + [char]10 +
    '$t = [Windows.Foundation.IAsyncOperation`1].MakeGenericType([Windows.Media.Ocr.OcrResult])' + [char]10 +
    '[Console]::Write($t.GUID.ToString())'
  $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($inner))
  $answer = [string](powershell -NoProfile -NonInteractive -EncodedCommand $encoded 2>$null | Select-Object -First 1)
  if ($answer -match '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') { return $answer }
  return $null
}
try {
  $command = [Console]::ReadLine() | ConvertFrom-Json
  $deadline = [CemongOcr]::Deadline(13000)
  [CemongOcr]::UsePhysicalPixels()
  $window = [IntPtr]::new([long]$command.handle)
  if (![CemongOcr]::IsWindow($window)) {
    $result = @{ ok = $false; code = 'no_window' }
  } elseif (![CemongOcr]::IsWindowVisible($window) -or [CemongOcr]::IsIconic($window)) {
    # 최소화되었거나 화면에 안 보이는 창은 찍을 수 없다.
    $result = @{ ok = $false; code = 'minimized' }
  } elseif ($null -ne $command.title -and [CemongOcr]::Title($window) -cne $command.title) {
    # 찍기 직전에 승인할 때 본 창인지 제목으로 확인한다.
    $result = @{ ok = $false; code = 'window_changed' }
  } else {
    $result = @{ ok = $false; code = 'helper_error' }
    $null = [Windows.Media.Ocr.OcrEngine,Windows.Media.Ocr,ContentType=WindowsRuntime]
    $null = [Windows.Globalization.Language,Windows.Globalization,ContentType=WindowsRuntime]
    $null = [Windows.Storage.Streams.Buffer,Windows.Storage.Streams,ContentType=WindowsRuntime]
    $null = [Windows.Graphics.Imaging.SoftwareBitmap,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
    # 언어는 한국어 우선, 없으면 사용자 언어, 그것도 없으면 글자 인식을 못 쓴다.
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new('ko'))
    if ($null -eq $engine) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
    if ($null -eq $engine) {
      $result = @{ ok = $false; code = 'no_ocr' }
    } else {
      $operationIid = Get-OperationIid
      $copied = $false
      $image = [CemongOcr]::Capture($window, [ref]$copied)
      if ($null -eq $operationIid -or $null -eq $image) {
        $result = @{ ok = $false; code = $(if ($null -eq $image) { 'no_window' } else { 'helper_error' }) }
      } else {
        $title = [CemongOcr]::Title($window)
        $originalWidth = $image.Width
        $fitted = [CemongOcr]::Fit($image, [int][Windows.Media.Ocr.OcrEngine]::MaxImageDimension)
        $factor = [Math]::Max(1, $fitted.Width) / [double][Math]::Max(1, $originalWidth)
        $captureWidth = $fitted.Width; $captureHeight = $fitted.Height
        $pixels = [CemongOcr]::LockPixels($fitted); $fitted.Dispose()
        $length = $pixels.Length
        $buffer = New-Object Windows.Storage.Streams.Buffer([uint32]$length)
        $buffer.Length = [uint32]$length
        $bufferUnknown = [Runtime.InteropServices.Marshal]::GetIUnknownForObject($buffer)
        $fill = [CemongOcr]::FillBuffer($bufferUnknown, $pixels)
        [Runtime.InteropServices.Marshal]::Release($bufferUnknown) | Out-Null
        if ($fill -ne 'ok') {
          $result = @{ ok = $false; code = 'helper_error' }
        } else {
          $software = [Windows.Graphics.Imaging.SoftwareBitmap]::CreateCopyFromBuffer($buffer, [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8, $captureWidth, $captureHeight)
          $operation = $engine.RecognizeAsync($software)
          $operationUnknown = [Runtime.InteropServices.Marshal]::GetIUnknownForObject($operation)
          $resultUnknown = [IntPtr]::Zero
          $wait = [CemongOcr]::WaitFor($operationUnknown, $operationIid, 10000, [ref]$resultUnknown)
          [Runtime.InteropServices.Marshal]::Release($operationUnknown) | Out-Null
          if ($wait -ne 'ok') {
            $result = @{ ok = $false; code = 'helper_error' }
          } else {
            $raw = [CemongOcr]::ExtractLines($resultUnknown, 1000)
            if ($raw.Count -eq 1 -and $raw[0] -notmatch "`t") {
              # TAB 없는 한 줄은 실패 표식이다.
              $result = @{ ok = $false; code = 'helper_error' }
            } else {
              $lines = @($raw | ForEach-Object {
                $parts = $_ -split "`t", 2
                $box = @($parts[1] -split ',')
                @{ text = $parts[0]
                  x = [int][Math]::Round([double]$box[0] / $factor); y = [int][Math]::Round([double]$box[1] / $factor)
                  w = [int][Math]::Round([double]$box[2] / $factor); h = [int][Math]::Round([double]$box[3] / $factor) }
              })
              $result = @{ ok = $true; title = $title; lang = [string]$engine.RecognizerLanguage.LanguageTag; lines = $lines }
            }
          }
        }
      }
    }
  }
  if ($null -ne $deadline) { $deadline.Dispose() }
} catch {
  $result = @{ ok = $false; code = 'helper_error' }
}
[Console]::WriteLine((ConvertTo-Json -InputObject $result -Compress -Depth 5))
