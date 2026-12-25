// 맡은 창 하나를 읽고 조작한다. 마우스도 초점도 뺏지 않는 접근성 명령(누르기, 값 넣기, 고르기)을 먼저 쓴다.
// 무엇을 해도 되는지는 guard.js가 정한다. 여기서는 "맡은 창과 그 창이 띄운 창" 밖으로 나가지 않는 것만 지킨다.
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using CemongUia;

public static class CemongTask {
  delegate bool EnumCallback(IntPtr hwnd, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumCallback cb, IntPtr data);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hwnd, int mode);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int max);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder text, int max);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out int value, int size);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Spot spot);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out Spot spot);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr hwnd, uint message, IntPtr w, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr hwnd, uint message, IntPtr w, StringBuilder l, uint flags, uint ms, out IntPtr result);
  [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr hwnd);
  [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint thread, ref ThreadInfo info);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr hwnd, int index);
  [StructLayout(LayoutKind.Sequential)] struct Spot { public int x, y; }
  [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LastInput info);
  [StructLayout(LayoutKind.Sequential)] struct Rect { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] struct ThreadInfo { public int size, flags; public IntPtr active, focus, capture, menuOwner, moveSize, caret; public Rect caretRect; }
  [StructLayout(LayoutKind.Sequential)] struct LastInput { public uint size, time; }

  public class Item {
    public int id; public string name; public string type; public string value; public string state; public string code; public string help;
    public bool enabled; public bool password; public bool writable; public bool focus; public bool aside; public double[] rect;
    public int grid; public int row = -1; public int col = -1; public bool cell; public bool bar; // 몇 번째 표의 어느 칸인가, 도구 모음의 단추인가
  }
  public class Cell { public int grid; public int row; public int col; public string text; public double[] rect; }
  public class Grid { public string name; public int rows; }
  public class Screen {
    public string title; public string site; public string[] windows; public List<Item> items = new List<Item>(); public List<string> text = new List<string>(); public List<double[]> spots = new List<double[]>(); public bool more; public double[] rect;
    public List<Grid> grids = new List<Grid>(); public List<Cell> cells = new List<Cell>(); // 표와, 표 안의 글
  }

  const int MaxItems = 160, MaxBars = 160, MaxCells = 900, MaxText = 4000, MaxNodes = 8000;
  static readonly HashSet<string> Controls = new HashSet<string> { "Button", "SplitButton", "Edit", "ComboBox", "MenuItem", "TabItem", "CheckBox", "Hyperlink", "ListItem", "TreeItem", "RadioButton", "DataItem", "Slider", "Spinner" };
  // UI Automation이 정한 번호들
  const int RuntimeId = 30000, Rect_ = 30001, ControlType = 30003, Name = 30005, HasFocus = 30008, IsEnabled = 30010, AutomationId = 30011, HelpText = 30013, IsPassword = 30019, WindowHandle = 30020, IsOffscreen = 30022,
    CanInvoke = 30031, ValueText = 30045, ValueReadOnly = 30046, ExpandState = 30070, Selected = 30079, ToggleState = 30086, DefaultAction = 30100, AriaRole = 30101, AriaProperties = 30102,
    IsCell = 30029, IsGrid = 30030, GridRows = 30062, CellRow = 30064, CellColumn = 30065;
  const int InvokeP = 10000, ValueP = 10002, ScrollP = 10004, ExpandP = 10005, SelectP = 10010, TextP = 10014, ToggleP = 10015, LegacyP = 10018;
  static readonly string[] Types = { "Button", "Calendar", "CheckBox", "ComboBox", "Edit", "Hyperlink", "Image", "ListItem", "List", "Menu", "MenuBar", "MenuItem", "ProgressBar", "RadioButton", "ScrollBar", "Slider", "Spinner", "StatusBar", "Tab", "TabItem",
    "Text", "ToolBar", "ToolTip", "Tree", "TreeItem", "Custom", "Group", "Thumb", "DataGrid", "DataItem", "Document", "SplitButton", "Window", "Pane", "Header", "HeaderItem", "Table", "TitleBar", "Separator" };
  public class Missing : Exception { }

  // 창을 하나라도 만지기 전에 불러야 한다. 프로세스 전체와 이 스레드 둘 다 모니터마다의 진짜 점 좌표를 쓴다.
  public static void UsePhysicalPixels() {
    try { SetProcessDpiAwarenessContext(new IntPtr(-4)); SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch (EntryPointNotFoundException) { SetProcessDPIAware(); }
  }

  static readonly IAutomation ui = Open();
  static readonly ICache tree = Wanted(7), single = Wanted(1); // 7 = 자신과 아래 전부
  static readonly Dictionary<int, IElement> live = new Dictionary<int, IElement>();
  static readonly Dictionary<string, int> numbers = new Dictionary<string, int>(); // 다시 읽어도 같은 것은 같은 번호
  static IAutomation Open() {
    var a = (IAutomation)new CemongUia.Automation();
    a.SetAutoSetFocus(0); // 켜 두면 누를 때마다 창을 앞으로 가져오려다 2초씩 기다리고, 보던 창의 초점을 뺏는다
    a.SetConnectionTimeout(2000); a.SetTransactionTimeout(6000); // 멈춘 프로그램에 붙잡히지 않게
    return a;
  }
  static readonly HashSet<int> done = new HashSet<int>();
  static readonly Dictionary<int, string> seen = new Dictionary<int, string>(); // 규칙(guard.js)에 물어볼 때의 모습. 하기 직전에 견준다
  static readonly List<KeyValuePair<double[], string>> spots = new List<KeyValuePair<double[], string>>(); // 글이 놓인 자리
  static readonly HashSet<int> asides = new HashSet<int>(); // 브라우저가 페이지 밖에 스스로 띄운 창(알림, 권한, 파일 고르기)에 있는 것
  static IntPtr main; static uint owner; static bool browser; static int next; static IElement page; static bool away;

  public static bool Bind(IntPtr window, bool isBrowser) {
    main = window; browser = isBrowser; live.Clear(); numbers.Clear(); seen.Clear(); next = 0; page = null;
    GetWindowThreadProcessId(window, out owner);
    return owner != 0 && IsWindowVisible(window);
  }
  // 맡은 창이 그대로 있는지. 창 번호가 다른 프로그램에 다시 쓰였으면 아니다.
  public static bool Alive() {
    uint pid; GetWindowThreadProcessId(main, out pid);
    return pid == owner && pid != 0 && IsWindowVisible(main);
  }
  static string Title(IntPtr h) { var s = new StringBuilder(1024); GetWindowText(h, s, s.Capacity); return s.ToString(); }
  static string ClassOf(IntPtr h) { var s = new StringBuilder(128); GetClassName(h, s, s.Capacity); return s.ToString(); }
  static bool Hidden(IntPtr h) { int v; return DwmGetWindowAttribute(h, 14, out v, 4) == 0 && v != 0; }

  // 맡은 창이거나, 그 창이 띄운 대화상자나 메뉴인지. 같은 프로그램의 다른 창은 아니다.
  public static bool Mine(IntPtr h) {
    if (h == IntPtr.Zero) return false;
    uint pid; GetWindowThreadProcessId(h, out pid);
    if (pid != owner) return false;
    if (GetAncestor(h, 3) == main || GetAncestor(h, 2) == main) return true;
    // Windows의 기본 메뉴는 주인 창을 알려 주지 않는다. 지금 메뉴를 펼친 창이 어느 것인지 그 스레드에 묻는다.
    if (ClassOf(GetAncestor(h, 2)) != "#32768") return false;
    var info = new ThreadInfo(); info.size = Marshal.SizeOf(typeof(ThreadInfo));
    return GetGUIThreadInfo(GetWindowThreadProcessId(main, out pid), ref info) && info.menuOwner != IntPtr.Zero && (GetAncestor(info.menuOwner, 3) == main || GetAncestor(info.menuOwner, 2) == main);
  }
  static List<IntPtr> Windows() {
    var list = new List<IntPtr>();
    EnumWindows(delegate(IntPtr h, IntPtr d) { if (h != main && IsWindowVisible(h) && !Hidden(h) && Mine(h)) list.Add(h); return true; }, IntPtr.Zero);
    list.Add(main); // 위에 뜬 대화상자부터 읽는다
    return list;
  }

  static ICache Wanted(int scope) {
    var c = ui.CreateCacheRequest(); c.SetTreeScope(scope); c.SetTreeFilter(ui.ControlViewCondition());
    foreach (var p in new[] { RuntimeId, Rect_, ControlType, Name, HasFocus, IsEnabled, AutomationId, HelpText, IsPassword, IsOffscreen, WindowHandle, CanInvoke, ValueText, ValueReadOnly, ExpandState, Selected, ToggleState, DefaultAction, IsCell, IsGrid, GridRows, CellRow, CellColumn }) c.AddProperty(p);
    return c;
  }
  static string Clip(string s, int max) { s = (s ?? "").Replace('\r', ' ').Replace('\n', ' ').Trim(); return s.Length > max ? s.Substring(0, max) + "…" : s; }
  static object Cached(IElement e, int p) { return e.GetCachedPropertyValueEx(p, 1); } // 없는 속성이면 기본값 대신 "없음"이 온다
  static bool Yes(IElement e, int p) { return true.Equals(Cached(e, p)); }
  static string Str(IElement e, int p, int max) { return Clip(Cached(e, p) as string, max); }
  static object Now(IElement e, int p) { return e.GetCurrentPropertyValue(p); }
  static string TypeName(object v) { var n = v is int ? (int)v - 50000 : -1; return n >= 0 && n < Types.Length ? Types[n] : ""; }
  static double[] Box(IElement e) { var r = Cached(e, Rect_) as double[]; return r == null || r.Length < 4 || !(r[2] > 1 && r[3] > 1) ? null : new[] { r[0], r[1], r[0] + r[2], r[1] + r[3] }; }

  // 글 넣는 칸, 단추처럼 이름만으로 다룰 수 있는 모습으로 간추린다.
  static Item Describe(IElement e) {
    var item = new Item { name = Str(e, Name, 160), type = TypeName(Cached(e, ControlType)), enabled = !false.Equals(Cached(e, IsEnabled)), password = Yes(e, IsPassword), focus = Yes(e, HasFocus),
      code = Str(e, AutomationId, 80), help = Str(e, HelpText, 120), rect = Box(e) };
    item.writable = false.Equals(Cached(e, ValueReadOnly)) && item.enabled;
    if (!item.password && (item.type == "Edit" || item.type == "ComboBox" || item.type == "Document" || item.type == "Spinner" || item.type == "DataItem")) item.value = Str(e, ValueText, 200);
    var toggle = Cached(e, ToggleState);
    if (toggle is int) item.state = (int)toggle == 1 ? "on" : "off";
    else if (Yes(e, Selected)) item.state = "selected";
    else if (1.Equals(Cached(e, ExpandState))) item.state = "open";
    return item;
  }

  public static Screen Look() {
    var screen = new Screen { title = Title(main) };
    live.Clear(); spots.Clear(); asides.Clear();
    var titles = new List<string>(); int nodes = 0, chars = 0;
    done.Clear();
    foreach (var h in Windows()) {
      done.Add(h.ToInt32());
      if (h != main) { var t = Title(h); if (t != "") titles.Add(t); }
      IElement root;
      try { root = ui.ElementFromHandleBuildCache(h, tree); } catch (COMException) { if (h == main) throw; continue; } // 읽는 사이에 닫힌 대화상자
      if (h == main && browser) { page = root = Page(root, screen.title); if (root == null) continue; screen.site = Cached(root, ValueText) as string ?? ""; }
      away = browser && h != main;
      bars = cells = 0; Walk(root, screen, "", "", false, new At { row = -1, col = -1 }, ref nodes, ref chars);
    }
    screen.windows = titles.ToArray();
    Rect r; if (GetWindowRect(main, out r)) screen.rect = new double[] { r.Left, r.Top, r.Right, r.Bottom };
    return screen;
  }
  // 브라우저면 지금 보이는 웹 페이지 안쪽만 본다. 주소창과 탭을 만지면 허락한 화면을 벗어날 수 있다.
  // 뒤에 있는 탭이나 옆 창(도우미, 개발자 도구)도 문서로 잡힌다. 창 제목과 이름이 같은 것, 화면에 제대로 놓인 것, 큰 것 순으로 고른다.
  static IElement Page(IElement root, string title) {
    IElement best = null; double top = -1; int nodes = 0;
    var line = new Stack<KeyValuePair<IElement, int>>(); line.Push(new KeyValuePair<IElement, int>(root, 0));
    while (line.Count > 0 && (nodes += 1) < MaxNodes) {
      var at = line.Pop(); var box = Box(at.Key);
      if (TypeName(Cached(at.Key, ControlType)) == "Document") {
        if (box == null || Yes(at.Key, IsOffscreen)) continue;
        var name = Cached(at.Key, Name) as string ?? "";
        var score = (name != "" && title.StartsWith(name) ? 2e9 : 0) + (at.Value > 1 ? 1e9 : 0) + (box[2] - box[0]) * (box[3] - box[1]);
        if (score > top) { top = score; best = at.Key; }
        continue;
      }
      var children = at.Key.GetCachedChildren();
      for (int n = 0, all = children == null ? 0 : children.Length(); n < all; n += 1) line.Push(new KeyValuePair<IElement, int>(children.GetElement(n), at.Value + 1));
    }
    return best;
  }
  struct At { public int grid, row, col; public bool bar; } // 지금 어느 표의 어느 칸 안인가, 도구 모음 안인가
  static int bars, cells;
  static readonly HashSet<string> Frame = new HashSet<string> { "닫기", "최소화", "최대화", "이전 크기로 복원", "Close", "Minimize", "Maximize", "Restore Down" };
  static int Int(IElement e, int p, int none) { var v = Cached(e, p); return v is int ? (int)v : none; }
  static void Walk(IElement e, Screen s, string above, string parent, bool open, At at, ref int nodes, ref int chars) {
    if ((nodes += 1) > MaxNodes) { s.more = true; return; }
    var own = Cached(e, WindowHandle); if (parent != "" && own is int && done.Contains((int)own)) return; // 대화상자는 주인 창 안에도 들어 있다. 이미 읽었다
    var type = TypeName(Cached(e, ControlType)); var name = Str(e, Name, 160); var shown = open || !Yes(e, IsOffscreen);
    if (type == "TitleBar" || type == "ScrollBar" || (type == "Button" && parent == "ComboBox")) return; // 창 닫기, 스크롤 화살표, 펼침 화살표
    if (type == "ToolBar") at.bar = true;
    // 오피스 위쪽 띠에는 로그인한 사람의 이름과, 창을 닫는 단추도 있다. 읽지도 누르지도 않는다.
    if (Str(e, AutomationId, 80).StartsWith("MeControl") || (at.bar && type == "Button" && Frame.Contains(name) && Str(e, AutomationId, 80) == "")) return;
    if (shown && (type == "Table" || type == "DataGrid" || Yes(e, IsGrid))) { s.grids.Add(new Grid { name = name, rows = Int(e, GridRows, 0) }); at.grid = s.grids.Count; at.row = at.col = -1; at.bar = false; }
    var isCell = at.grid > 0 && Yes(e, IsCell); if (isCell) { at.row = Int(e, CellRow, -1); at.col = Int(e, CellColumn, -1); }
    if (shown && Box(e) != null) {
      var press = !Controls.Contains(type) && (Yes(e, CanInvoke) || Clickable(e, type));
      if (press && name == "") name = Label(e);
      var control = Controls.Contains(type) || (type == "Document" && false.Equals(Cached(e, ValueReadOnly))) || (press && name != "");
      if (control) {
        // 표의 칸과 도구 모음의 단추가 많아도 다른 단추와 칸이 밀려나지 않게 따로 센다
        if (at.grid > 0 ? (cells += 1) <= MaxCells : at.bar ? (bars += 1) <= MaxBars : s.items.Count - Math.Min(bars, MaxBars) - Math.Min(cells, MaxCells) < MaxItems) { var item = Describe(e); item.grid = at.grid; item.row = at.row; item.col = at.col; item.cell = isCell || (at.grid > 0 && type == "DataItem"); item.bar = at.bar; item.id = Number(e); item.name = name; item.aside = away; if (away) asides.Add(item.id); live[item.id] = e; s.items.Add(item); } else s.more = true;
      } else if (at.grid > 0 && name != "" && (type == "Text" || type == "Header" || type == "HeaderItem" || isCell)) {
        if (name != above && (cells += 1) <= MaxCells) s.cells.Add(new Cell { grid = at.grid, row = at.row, col = at.col, text = name, rect = Box(e) });
      } else if (type == "Text" && name != "" && name != above) {
        if (spots.Count < 1500) spots.Add(new KeyValuePair<double[], string>(Box(e), name));
        if (chars < MaxText) { s.text.Add(name); s.spots.Add(Box(e)); chars += name.Length; } else s.more = true;
      }
    }
    if (Yes(e, IsPassword)) return; // 암호칸 안쪽은 보지 않는다
    var children = e.GetCachedChildren(); if (children == null) return;
    // 펼친 메뉴에서 지금 짚고 있는 항목을 "안 보임"이라고 알려 주는 프로그램이 있다. 형제가 보이면 함께 보이는 것이다.
    var menu = false;
    if (type == "MenuItem" || type == "Menu") for (int n = 0, all = children.Length(); n < all && !menu; n += 1) { var x = children.GetElement(n); menu = 50011.Equals(Cached(x, ControlType)) && !Yes(x, IsOffscreen); }
    for (int n = 0, all = children.Length(); n < all; n += 1) Walk(children.GetElement(n), s, name, type, menu && 50011.Equals(Cached(children.GetElement(n), ControlType)), at, ref nodes, ref chars);
  }
  // 이름은 없고 글만 품은 것의 이름. 글이 길면 단추가 아니라 넓은 자리다.
  static string Label(IElement e) {
    var found = new StringBuilder(); Words(e, found);
    return found.Length > 60 ? "" : Clip(found.ToString(), 60);
  }
  static void Words(IElement e, StringBuilder found) {
    var children = found.Length > 60 ? null : e.GetCachedChildren();
    for (int n = 0, all = children == null ? 0 : children.Length(); n < all; n += 1) { var x = children.GetElement(n); var name = Str(x, Name, 61); if (name != "") found.Append(found.Length > 0 ? " " : "").Append(name); else Words(x, found); }
  }
  // 단추로 만들지 않고 누르면 움직이게만 해 둔 글이나 그림. 사내 웹 화면에 흔하다.
  static bool Clickable(IElement e, string type) {
    if (type != "Text" && type != "Group" && type != "Image" && type != "Custom") return false;
    var how = (Cached(e, DefaultAction) as string ?? "").ToLowerInvariant();
    return how == "click" || how == "press" || how == "클릭" || how == "누르기";
  }

  static int Number(IElement e) {
    var parts = Cached(e, RuntimeId) as int[]; int id; var box = Box(e); // 고유 번호를 안 주는 옛 프로그램은 종류, 이름, 자리로 알아본다
    var key = parts != null ? string.Join(".", parts) : TypeName(Cached(e, ControlType)) + "|" + Str(e, Name, 160) + "|" + (box == null ? "" : string.Join(",", box)); if (!numbers.TryGetValue(key, out id) || live.ContainsKey(id)) numbers[key] = id = next += 1;
    return id;
  }
  static IElement Get(int id) { IElement e; if (!live.TryGetValue(id, out e)) throw new Missing(); return e; }
  // 맡은 창 안의 것인가. 브라우저는 안쪽에 따로 떨어진 창을 두기도 해서 위로 끝까지 올라가며 본다.
  static bool Inside(IElement e) {
    var walker = ui.RawViewWalker();
    for (var at = e; at != null; at = walker.GetParentElement(at)) { var h = Now(at, WindowHandle); if (h is int && (int)h != 0 && Mine(new IntPtr((int)h))) return true; }
    return false;
  }
  // 누르기 직전의 모습. 그사이 이름이 "저장"에서 "삭제"로 바뀌었을 수 있다.
  public static Item Fresh(int id) { var e = Get(id); if (!Inside(e)) throw new Missing(); var item = Describe(e.BuildUpdatedCache(single)); item.id = id; if (item.name == "" && !Controls.Contains(item.type)) item.name = Label(e.BuildUpdatedCache(tree)); item.aside = asides.Contains(id); seen[id] = Sign(item); return item; }
  static string Sign(Item i) { return i.type + "\n" + i.name + "\n" + i.code + "\n" + i.help + "\n" + i.password; }
  // 규칙에 물어본 뒤로 그대로인가. 사람이 손을 멈추길 기다리는 몇 초 사이에 단추가 바뀔 수 있다.
  public static bool Same(int id) {
    string was; if (!seen.TryGetValue(id, out was)) return false;
    if (id != 0) return Sign(Fresh(id)) == was;
    var e = Get(0); var now = Focused(); return now != null && ui.CompareElements(e, live[0]) != 0 && Sign(now) == was;
  }
  // 브라우저에서는 지금 보는 페이지 안이거나, 따로 뜬 대화상자여야 한다. Tab으로 주소창에 나가 있으면 아니다.
  static bool OnPage(IElement e) { return page != null && Above(e, page); }
  static bool OnPopup(IElement e) {
    var walker = ui.RawViewWalker();
    for (var at = e; at != null; at = walker.GetParentElement(at)) {
      var h = Now(at, WindowHandle); if (h is int && (int)h != 0 && Mine(new IntPtr((int)h)) && GetAncestor(new IntPtr((int)h), 2) != main) return true;
    }
    return false;
  }
  public static Item Focused() {
    var e = ui.GetFocusedElement();
    if (e == null || !Inside(e) || (browser && !OnPage(e) && !OnPopup(e))) return null;
    e = e.BuildUpdatedCache(single); var item = Describe(e); item.id = 0; item.aside = browser && !OnPage(e); live[0] = e; seen[0] = Sign(item); // 0은 "지금 골라진 것"
    return item;
  }
  // 단추를 둘러싼 가장 작은 묶음의 글. "확인"이 무엇을 확인하는 단추인지 알아보는 데 쓴다.
  public static string Around(int id) {
    var walker = ui.ControlViewWalker(); var at = walker.GetParentElement(Get(id)); var found = ""; var texts = ui.CreatePropertyCondition(ControlType, 50020);
    for (int up = 0; up < 6 && at != null; up += 1, at = walker.GetParentElement(at)) {
      var type = TypeName(Now(at, ControlType)); if (type == "Document") break;
      var words = new StringBuilder(Now(at, Name) as string); var list = at.FindAll(4, texts);
      for (int n = 0, all = list.Length(); n < all && words.Length <= 600; n += 1) words.Append(' ').Append(Now(list.GetElement(n), Name) as string);
      if (words.Length > 600) break;
      found = words.ToString();
      if (type == "Window" || found.Length > 200 || (Now(at, AriaRole) as string ?? "").EndsWith("dialog")) break;
    }
    return Clip(found == "" ? Nearby(id) : found, 600);
  }
  // 묶음 없이 페이지에 바로 놓인 단추는 가까이 있는 글을 대신 본다. 위쪽을 더 멀리 본다.
  static string Nearby(int id) {
    var box = Box(Get(id).BuildUpdatedCache(single)); if (box == null) return "";
    var unit = Math.Max(20, Math.Min(80, box[3] - box[1])); var near = new List<KeyValuePair<double, string>>();
    foreach (var s in spots) {
      var r = s.Key; if (r[2] < box[0] - unit * 15 || r[0] > box[2] + unit * 15 || r[3] < box[1] - unit * 12 || r[1] > box[3] + unit * 3) continue;
      near.Add(new KeyValuePair<double, string>(Math.Abs((r[1] + r[3] - box[1] - box[3]) / 2), s.Value));
    }
    near.Sort(delegate(KeyValuePair<double, string> a, KeyValuePair<double, string> b) { return a.Key.CompareTo(b.Key); });
    var found = new StringBuilder(); foreach (var n in near) { if (found.Length > 500) break; found.Append(n.Value).Append(' '); }
    return found.ToString();
  }

  // 응답이 늦는 명령(누르면 대화상자가 뜨는 단추 등)은 기다리지 않고 넘어간다.
  static string Later(Action run) {
    Exception bad = null;
    var t = new Thread(delegate() { try { SetThreadDpiAwarenessContext(new IntPtr(-4)); run(); } catch (Exception e) { bad = e; } }); t.IsBackground = true; t.Start();
    t.Join(1500);
    return bad == null ? "ok" : Marshal.GetHRForException(bad) == unchecked((int)0x80040200) ? "disabled" : "mouse"; // 꺼져 있는 단추
  }
  static T Pattern<T>(IElement e, int id) where T : class { return e.GetCurrentPattern(id) as T; }

  // how: click(고르거나 누르기), open(두 번 누르기에 해당), on/off(체크). "mouse"를 돌려주면 마우스가 필요하다.
  public static string Act(int id, string how) {
    if (!Same(id)) return "changed";
    var e = Get(id);
    if (false.Equals(Now(e, IsEnabled))) return "disabled";
    var type = TypeName(Now(e, ControlType)); var toggle = Pattern<IToggle>(e, ToggleP); var select = Pattern<ISelectionItem>(e, SelectP);
    if (how == "on" || how == "off") {
      var want = how == "on" ? 1 : 0;
      if (toggle == null) return select == null || how == "off" ? "mouse" : Later(select.Select);
      for (int n = 0; n < 2 && toggle.State() != want; n += 1) { // 세 가지 상태인 칸은 두 번 눌러야 할 수 있다
        var before = toggle.State(); var r = Later(toggle.Toggle); if (r != "ok") return r;
        for (int w = 0; w < 20 && toggle.State() == before; w += 1) Thread.Sleep(40); // 아직 안 바뀐 것을 또 누르면 도로 풀린다
      }
      return toggle.State() == want ? "ok" : "mouse";
    }
    if (type == "Edit" || type == "Document") return how == "click" ? Later(e.SetFocus) : "mouse";
    if (how == "click" && select != null && type != "Button" && type != "MenuItem" && type != "Hyperlink") return Later(select.Select);
    // 옛 방식 창의 단추는 누르면 뜨는 대화상자가 닫힐 때까지 명령이 돌아오지 않고, 그동안 그 앱을 읽지도 못한다. 누르라는 신호만 보낸다.
    var own = Now(e, WindowHandle);
    if (type == "Button" && own is int && (int)own != 0 && ClassOf(new IntPtr((int)own)).ToUpperInvariant().Contains("BUTTON")) return PostMessage(new IntPtr((int)own), 0xF5, IntPtr.Zero, IntPtr.Zero) ? "ok" : "mouse";
    var invoke = Pattern<IInvoke>(e, InvokeP);
    if (invoke != null) return Later(invoke.Invoke);
    if (how == "open") return "mouse";
    if (toggle != null) return Later(toggle.Toggle);
    var expand = Pattern<IExpand>(e, ExpandP);
    if (expand != null) return Later(delegate { if (expand.State() == 1) expand.Collapse(); else expand.Expand(); });
    var legacy = Clickable(e.BuildUpdatedCache(single), type) ? Pattern<ILegacy>(e, LegacyP) : null;
    return legacy == null ? "mouse" : Later(legacy.DoDefaultAction);
  }

  public static string ReadText(int id) {
    var e = Get(id);
    if (!false.Equals(Now(e, IsPassword))) return null;
    var value = Pattern<IValue>(e, ValueP); if (value != null && TypeName(Now(e, ControlType)) != "Document") return value.Value() ?? "";
    var text = Pattern<IText>(e, TextP); if (text != null) return text.DocumentRange().GetText(20000);
    return value == null ? null : value.Value() ?? "";
  }
  // 여러 줄을 적는 칸인가. 한 줄 칸에서 줄바꿈 키는 양식을 보내 버릴 수 있다.
  public static bool Multi(int id) {
    var e = Get(id); if (TypeName(Now(e, ControlType)) == "Document") return true;
    if ((Now(e, AriaProperties) as string ?? "").Contains("multiline=true")) return true;
    var own = Now(e, WindowHandle); if (!(own is int) || (int)own == 0) return false;
    var h = new IntPtr((int)own); return ClassOf(h).ToUpperInvariant().Contains("EDIT") && (GetWindowLong(h, -16) & 4) != 0; // ES_MULTILINE
  }
  public static bool SetText(int id, string text) {
    var value = Pattern<IValue>(Get(id), ValueP);
    return value != null && value.IsReadOnly() == 0 && Later(delegate { value.SetValue(text); }) == "ok";
  }
  public static bool Focus(int id) {
    var e = Get(id);
    if (Later(e.SetFocus) != "ok") return false;
    for (int n = 0; n < 10; n += 1) { if (true.Equals(Now(e, HasFocus))) return true; Thread.Sleep(40); }
    return false;
  }
  // 목록 칸에서 하나 고르기. 접힌 채로 안 보이면 펼쳐서 찾는다.
  // options에는 못 찾았을 때 보여 줄, 고를 수 있는 것들이 담긴다.
  public static List<string> options = new List<string>();
  public static string Choose(int id, string option) {
    options.Clear();
    var e = Get(id); var own = Now(e, WindowHandle);
    if (own is int && (int)own != 0 && ClassOf(new IntPtr((int)own)).ToUpperInvariant().Contains("COMBOBOX")) return ChooseClassic(new IntPtr((int)own), option);
    var expand = Pattern<IExpand>(e, ExpandP); var opened = false;
    var rows = ui.CreatePropertyCondition(ControlType, 50007); var kinds = ui.CreateOrCondition(rows, ui.CreatePropertyCondition(ControlType, 50011));
    var old = new HashSet<IntPtr>(Windows()); // 이 칸을 펼치기 전부터 떠 있던 창과 메뉴는 이 칸의 목록이 아니다
    for (int round = 0; round < 8; round += 1) {
      IElement hit = null; int same = 0; options.Clear();
      foreach (var h in Windows()) {
        if (h != main && old.Contains(h)) continue;
        var list = h == main ? e.FindAll(4, kinds) : ui.ElementFromHandle(h).FindAll(4, rows);
        for (int n = 0, all = list.Length(); n < all; n += 1) { var x = list.GetElement(n); var name = Clip(Now(x, Name) as string, 160); options.Add(name); if (name == option) { hit = x; same += 1; } }
        if (hit != null) break;
      }
      if (same > 1) { if (opened) Fold(expand); return "many"; }
      if (hit != null) {
        var pick = Pattern<ISelectionItem>(hit, SelectP); var press = Pattern<IInvoke>(hit, InvokeP);
        var r = pick != null ? Later(pick.Select) : press != null ? Later(press.Invoke) : "mouse";
        if (opened) Fold(expand);
        return r;
      }
      if (!opened || (round == 3 && expand.State() != 1)) { // 웹의 목록은 그 칸에 초점이 있어야 펼쳐진다
        if (expand == null) return "none";
        if (opened) Later(e.SetFocus);
        opened = true; if (Later(expand.Expand) != "ok") return "none";
      }
      Thread.Sleep(120);
    }
    if (opened) Fold(expand);
    return "none";
  }
  // 옛 방식 창의 목록 칸. 목록을 물어보고, 고르고, 주인 창에 바뀌었다고 알린다.
  static int Ask(IntPtr h, uint message, int w, StringBuilder l) { IntPtr r; return SendMessageTimeout(h, message, new IntPtr(w), l, 2, 2000, out r) == IntPtr.Zero ? -1 : (int)r.ToInt64(); }
  static string ChooseClassic(IntPtr h, string option) {
    int hit = -1, same = 0;
    for (int n = 0, all = Math.Min(Ask(h, 0x146, 0, null), 2000); n < all; n += 1) {
      var length = Ask(h, 0x149, n, null); if (length < 0 || length > 4000) continue;
      var text = new StringBuilder(length + 1); Ask(h, 0x148, n, text);
      var name = Clip(text.ToString(), 160); options.Add(name); if (name == option) { hit = n; same += 1; }
    }
    if (same != 1) return same == 0 ? "none" : "many";
    if (Ask(h, 0x14E, hit, null) != hit) return "mouse";
    foreach (var told in new[] { 9, 1 }) PostMessage(GetParent(h), 0x111, new IntPtr((told << 16) | (GetDlgCtrlID(h) & 0xFFFF)), h);
    return "ok";
  }
  static void Fold(IExpand expand) { try { if (expand.State() == 1) Later(expand.Collapse); } catch (COMException) { } }
  // 아래(+)나 위(-)로 한 화면씩. 더 갈 곳이 없으면 end.
  public static string Scroll(int id, int pages) {
    var walker = ui.ControlViewWalker();
    for (var at = id == 0 ? null : Get(id); at != null; at = walker.GetParentElement(at)) {
      var s = Pattern<IScroll>(at, ScrollP);
      if (s == null || s.Scrollable() == 0) continue;
      var from = s.Percent();
      for (int n = 0; n < Math.Abs(pages); n += 1) { s.Scroll(2, pages > 0 ? 3 : 0); Thread.Sleep(60); } // 가로는 그대로(2), 세로는 한 화면(3은 아래, 0은 위)
      return s.Percent() == from ? "end" : "ok";
    }
    return "mouse";
  }

  public static string Json(Screen s) { return new System.Web.Script.Serialization.JavaScriptSerializer { MaxJsonLength = 8000000 }.Serialize(s); }
  public static bool Owns(double x, double y) { return Mine(WindowFromPoint(new Spot { x = (int)Math.Round(x), y = (int)Math.Round(y) })); }
  // 지금 그 요소의 한가운데. 화면 밖이거나 없으면 null.
  public static double[] Center(int id) { var box = Box(Get(id).BuildUpdatedCache(single)); return box == null ? null : new[] { (box[0] + box[2]) / 2, (box[1] + box[3]) / 2 }; }
  // 맡은 창 안에서 다른 것이 그 자리를 덮고 있지 않은가. 다른 프로그램이 덮었는지는 Owns가 본다(CE몽의 표시 창은 눌림을 통과시킨다).
  public static bool Under(int id, double x, double y) {
    var e = Get(id); var hit = ui.ElementFromPoint(new Point { x = (int)Math.Round(x), y = (int)Math.Round(y) });
    return hit == null || !Inside(hit) || Above(hit, e) || Above(e, hit);
  }
  static bool Above(IElement from, IElement to) {
    var walker = ui.RawViewWalker();
    for (var at = from; at != null; at = walker.GetParentElement(at)) if (ui.CompareElements(at, to) != 0) return true;
    return false;
  }
  // 마우스를 잠깐 빌렸다가 있던 자리로 돌려놓는다. 모니터가 여러 대여도 화면 좌표 그대로 쓴다.
  static Spot before;
  public static bool Borrow(double x, double y) { GetCursorPos(out before); return SetCursorPos((int)Math.Round(x), (int)Math.Round(y)); }
  public static void GiveBack() { SetCursorPos(before.x, before.y); }
  public static bool Front() { return Mine(GetForegroundWindow()); }
  public static bool Raise() {
    if (IsIconic(main)) ShowWindow(main, 9);
    if (!Front()) SetForegroundWindow(main);
    for (int n = 0; n < 15 && !Front(); n += 1) Thread.Sleep(30);
    return Front();
  }
  // 마지막으로 사람이 마우스나 키보드를 만진 뒤 지난 시간. since는 우리가 마지막으로 보낸 입력의 때.
  public static int Quiet(int since) {
    var info = new LastInput(); info.size = (uint)Marshal.SizeOf(typeof(LastInput)); GetLastInputInfo(ref info);
    return unchecked((int)info.time - since) <= 60 ? 60000 : unchecked(Environment.TickCount - (int)info.time);
  }
}
