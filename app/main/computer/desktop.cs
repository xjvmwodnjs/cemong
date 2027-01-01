// 도우미가 쓰는 Windows 기능. 구조체 크기와 DPI 처리를 네이티브 호출과 맞춘다.
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class CemongDesktop {
  // 응답하지 않는 UI Automation 공급자가 도우미를 잡고 있어도 프로세스를 끝낸다.
  public static IDisposable Deadline(int milliseconds) {
    return new System.Threading.Timer(delegate { Environment.Exit(124); }, null, milliseconds, -1);
  }

  public delegate bool EnumCallback(IntPtr hwnd, IntPtr data);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumCallback cb, IntPtr data);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hwnd, int mode);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int max);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern bool IsProcessDPIAware();
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int index);
  [DllImport("user32.dll")] static extern uint SendInput(uint count, Input[] inputs, int size);

  [StructLayout(LayoutKind.Sequential)]
  public struct Mouse {
    public int x, y, data;
    public uint flags, time;
    public IntPtr extra;
  }
  [StructLayout(LayoutKind.Sequential)]
  public struct Keyboard {
    public ushort vk, scan;
    public uint flags, time;
    public IntPtr extra;
  }
  [StructLayout(LayoutKind.Explicit)]
  public struct InputData {
    [FieldOffset(0)] public Mouse mouse;
    [FieldOffset(0)] public Keyboard key;
  }
  [StructLayout(LayoutKind.Sequential)]
  public struct Input {
    public uint type;
    public InputData data;
  }

  // 대상 앱의 UI Automation 호출 없이 창 제목을 확인한다.
  public static string Title(IntPtr hwnd) {
    var text = new StringBuilder(32768);
    GetWindowText(hwnd, text, text.Capacity);
    return text.ToString();
  }

  // 창 목록 콜백은 PowerShell 파이프라인 밖에서 실행한다.
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out int value, int size);

  [DllImport("user32.dll", EntryPoint = "GetWindowLongW")] static extern int GetWindowLong(IntPtr hwnd, int index);
  [DllImport("user32.dll", EntryPoint = "SetWindowLongW")] static extern int SetWindowLong(IntPtr hwnd, int index, int value);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hwnd, int mode);
  // 뒤에서 하는 웹(web/browser.js)이 켠 브라우저의 창만 작업표시줄에서 감추거나 꺼낸다. 앞에 있는 창을 바꾸지 않는다
  public static int Tuck(uint owner, bool hide) {
    int done = 0;
    EnumWindows((hwnd, data) => {
      uint pid; GetWindowThreadProcessId(hwnd, out pid);
      if (pid != owner || !IsWindowVisible(hwnd)) return true;
      int style = GetWindowLong(hwnd, -20); int want = hide ? ((style | 0x80) & ~0x40000) : ((style & ~0x80) | 0x40000);
      if (style != want) { ShowWindow(hwnd, 0); SetWindowLong(hwnd, -20, want); ShowWindow(hwnd, hide ? 8 : 5); done++; }
      return true;
    }, IntPtr.Zero);
    return done;
  }

  // 항상 위에 떠 있는 작은 도구 창은 사용자가 말하는 "지금 창"이 아닐 때가 많다.
  public static bool Floating(IntPtr hwnd) { return (GetWindowLong(hwnd, -20) & 0x88) != 0; }

  // 눈에 안 보이는데 보이는 척하는 스토어 앱 창과, 화면 밖에 둔 창(뒤에서 하는 웹의 브라우저)을 거른다.
  public static bool Cloaked(IntPtr hwnd) {
    int value; Edges at;
    if (DwmGetWindowAttribute(hwnd, 14, out value, 4) == 0 && value != 0) return true;
    return !IsIconic(hwnd) && GetWindowRect(hwnd, out at) && at.Right <= GetSystemMetrics(76) && at.Bottom <= GetSystemMetrics(77); // 76, 77: 모든 모니터를 합친 화면의 왼쪽과 위
  }
  [StructLayout(LayoutKind.Sequential)] struct Edges { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out Edges rect);

  public static IntPtr[] Windows() {
    var handles = new List<IntPtr>();
    EnumWindows(delegate(IntPtr hwnd, IntPtr data) {
      if (IsWindowVisible(hwnd)) handles.Add(hwnd);
      return true;
    }, IntPtr.Zero);
    return handles.ToArray();
  }

  [DllImport("user32.dll")] static extern IntPtr GetThreadDpiAwarenessContext();
  static IntPtr firstDpi;
  // 켜 둔 도우미가 명령 하나를 마칠 때마다 처음 상태로 돌린다. 앞 명령이 바꾼 좌표 기준이 다음 명령에 남지 않게.
  public static void KeepDpi() { try { firstDpi = GetThreadDpiAwarenessContext(); } catch (EntryPointNotFoundException) {} }
  public static void RestoreDpi() { if (firstDpi != IntPtr.Zero) SetThreadDpiAwarenessContext(firstDpi); }

  // 주 모니터와 가상 화면 크기를 읽기 전에 DPI 인식을 적용한다.
  public static void UsePhysicalPixels() {
    try {
      if (SetThreadDpiAwarenessContext(new IntPtr(-4)) != IntPtr.Zero) return;
    } catch (EntryPointNotFoundException) {}
    if (!SetProcessDPIAware() && !IsProcessDPIAware()) throw new InvalidOperationException();
  }

  // 주 모니터 물리 픽셀을 SendInput 가상 화면 좌표로 변환한다.
  public static Input Point(double x, double y) {
    int width = GetSystemMetrics(0), height = GetSystemMetrics(1);
    int virtualWidth = GetSystemMetrics(78), virtualHeight = GetSystemMetrics(79);
    if (width < 1 || height < 1 || virtualWidth < 1 || virtualHeight < 1) throw new InvalidOperationException();
    int px = (int)Math.Round(x * (width - 1) / 1000) - GetSystemMetrics(76);
    int py = (int)Math.Round(y * (height - 1) / 1000) - GetSystemMetrics(77);
    var move = MouseEvent(0xE001, 0);
    move.data.mouse.x = (int)Math.Floor((px + 0.5) * 65536 / virtualWidth);
    move.data.mouse.y = (int)Math.Floor((py + 0.5) * 65536 / virtualHeight);
    return move;
  }

  [StructLayout(LayoutKind.Sequential)] struct Pixel { public int x, y; }
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Pixel point);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);

  // 승인한 창이 맨 앞인지, 누를 자리도 그 창(또는 그 창의 메뉴)인지 본다.
  public static bool IsActive(IntPtr hwnd) { return GetForegroundWindow() == hwnd; }
  public static bool OwnsPoint(IntPtr hwnd, double x, double y) {
    var pixel = new Pixel {
      x = (int)Math.Round(x * (GetSystemMetrics(0) - 1) / 1000), y = (int)Math.Round(y * (GetSystemMetrics(1) - 1) / 1000)
    };
    var hit = WindowFromPoint(pixel);
    return hit != IntPtr.Zero && GetAncestor(hit, 3) == GetAncestor(hwnd, 3);
  }

  // 활성 창을 확인하기 전에 마우스 이벤트를 준비한다.
  public static Input MouseEvent(uint flags, int data) {
    return new Input { data = new InputData { mouse = new Mouse { flags = flags, data = data } } };
  }

  // Unicode 입력과 가상 키 입력을 같은 구조체로 전달한다.
  public static Input KeyEvent(int vk, int scan, uint flags) {
    return new Input { type = 1, data = new InputData {
      key = new Keyboard { vk = (ushort)vk, scan = (ushort)scan, flags = flags }
    } };
  }

  // 버튼이나 키를 누르고 떼는 이벤트를 한 묶음으로 보낸다.
  public static bool Send(Input[] inputs) {
    if (inputs.Length == 0) return true;
    int size = Marshal.SizeOf(typeof(Input));
    uint sent = SendInput((uint)inputs.Length, inputs, size);
    if (sent == inputs.Length) return true;
    if (sent > 0) {
      var releases = new List<Input>();
      for (int i = (int)sent; i < inputs.Length; i++) {
        var input = inputs[i];
        if ((input.type == 1 && (input.data.key.flags & 2) != 0) ||
            (input.type == 0 && (input.data.mouse.flags & 0x54) != 0)) releases.Add(input);
      }
      if (releases.Count > 0) SendInput((uint)releases.Count, releases.ToArray(), size);
    }
    return false;
  }
}
