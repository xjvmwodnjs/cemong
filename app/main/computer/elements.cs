// 요소를 하나씩 물으면 느리고 종류도 틀리게 온다. 한 번에 통째로 받아 와서 고른다.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Text;
using System.Windows.Automation;

public static class CemongElements {
  public class Row {
    public string Name; public string Type; public bool Enabled;
    public double Left; public double Top; public double Right; public double Bottom;
  }

  public class ActionItem {
    public string Name, Type, Help, Code;
    public bool Password;
  }

  // 한 자리나 초점만 읽는다. 창 안인지 부모를 따라 확인하고, 단추 안의 글은 단추 이름으로 확인한다.
  public static ActionItem ActionTarget(IntPtr window, bool atPoint, double x, double y) {
    var root = AutomationElement.FromHandle(window);
    var hit = atPoint ? AutomationElement.FromPoint(new System.Windows.Point(x, y)) : AutomationElement.FocusedElement;
    var walker = TreeWalker.RawViewWalker;
    var chosen = hit;
    bool foundControl = false;
    for (var item = hit; item != null; item = walker.GetParent(item)) {
      if (item.Equals(root)) {
        if (chosen.Equals(root)) return null;
        var c = chosen.Current;
        var type = c.ControlType.ProgrammaticName.Replace("ControlType.", "");
        if (atPoint && !c.IsPassword && string.IsNullOrWhiteSpace(c.Name) && string.IsNullOrWhiteSpace(c.HelpText) &&
            string.IsNullOrWhiteSpace(c.AutomationId) && (type == "Pane" || type == "Image" || type == "Custom" || type == "Group" || type == "Document")) return null;
        return new ActionItem { Name = c.Name, Type = type, Help = c.HelpText, Code = c.AutomationId, Password = c.IsPassword };
      }
      var kind = item.Current.ControlType;
      if (item.Current.IsPassword || (atPoint && !foundControl && (kind == ControlType.Button || kind == ControlType.SplitButton ||
          kind == ControlType.MenuItem || kind == ControlType.Hyperlink || kind == ControlType.CheckBox || kind == ControlType.RadioButton))) {
        chosen = item;
        foundControl = true;
      }
    }
    return null;
  }

  public static List<Row> Read(IntPtr window) {
    var root = AutomationElement.FromHandle(window);
    var wanted = new CacheRequest { TreeScope = TreeScope.Subtree, TreeFilter = Automation.RawViewCondition, AutomationElementMode = AutomationElementMode.None };
    foreach (var p in new[] { AutomationElement.NameProperty, AutomationElement.ControlTypeProperty, AutomationElement.BoundingRectangleProperty,
        AutomationElement.IsPasswordProperty, AutomationElement.IsOffscreenProperty, AutomationElement.IsEnabledProperty }) wanted.Add(p);
    var rows = new List<Row>();
    Walk(root.GetUpdatedCache(wanted), rows, true);
    return rows;
  }

  // 사용자가 골라 둔(마우스로 끌어 둔) 글. 글을 담는 칸만 보고, 암호칸은 보지 않는다. 본문(Document)을 먼저 본다.
  public static string Selected(IntPtr window, int most, int milliseconds) {
    var clock = Stopwatch.StartNew();
    var root = AutomationElement.FromHandle(window);
    foreach (var type in new[] { ControlType.Document, ControlType.Edit }) {
      var found = root.FindAll(TreeScope.Subtree, new AndCondition(new PropertyCondition(AutomationElement.ControlTypeProperty, type),
        new PropertyCondition(AutomationElement.IsPasswordProperty, false), new PropertyCondition(AutomationElement.IsTextPatternAvailableProperty, true)));
      var seen = 0;
      foreach (AutomationElement element in found) {
        if (++seen > 40 || clock.ElapsedMilliseconds > milliseconds) break;
        try {
          object pattern;
          if (!element.TryGetCurrentPattern(TextPattern.Pattern, out pattern)) continue;
          var text = new StringBuilder();
          foreach (var range in ((TextPattern)pattern).GetSelection()) {
            if (text.Length >= most) break;
            var part = range.GetText(most - text.Length);
            if (string.IsNullOrEmpty(part)) continue;
            if (text.Length > 0) text.Append('\n');
            text.Append(part);
          }
          if (text.ToString().Trim().Length > 0) return text.ToString();
        } catch (Exception) { } // 하나가 답하지 않아도 다른 칸을 본다
      }
    }
    return "";
  }

  // 브라우저가 지금 보여 주는 페이지의 주소 하나. 페이지의 글은 읽지 않는다. 보이는 본문(Document) 가운데 가장 큰 것의 주소를 준다.
  public static string Address(IntPtr window) {
    var found = AutomationElement.FromHandle(window).FindAll(TreeScope.Subtree, new AndCondition(new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Document),
      new PropertyCondition(AutomationElement.IsOffscreenProperty, false), new PropertyCondition(AutomationElement.IsValuePatternAvailableProperty, true)));
    var best = ""; double most = 0;
    foreach (AutomationElement element in found) {
      try {
        var box = element.Current.BoundingRectangle; var size = box.IsEmpty ? 0 : box.Width * box.Height;
        var value = ((ValuePattern)element.GetCurrentPattern(ValuePattern.Pattern)).Current.Value ?? "";
        if (size > most && value.StartsWith("http", StringComparison.OrdinalIgnoreCase)) { most = size; best = value; }
      } catch (Exception) { } // 그사이 바뀐 페이지
    }
    return best;
  }

  static void Walk(AutomationElement element, List<Row> rows, bool isRoot) {
    var c = element.Cached;
    if (!isRoot && !c.IsOffscreen && !c.BoundingRectangle.IsEmpty) {
      var r = c.BoundingRectangle;
      rows.Add(new Row { Name = c.Name ?? "", Type = c.ControlType.ProgrammaticName.Replace("ControlType.", ""), Enabled = c.IsEnabled,
        Left = r.Left, Top = r.Top, Right = r.Right, Bottom = r.Bottom });
    }
    if (c.IsPassword) return; // 암호칸은 이름만 보고 안쪽은 보지 않는다
    foreach (AutomationElement child in element.CachedChildren) Walk(child, rows, false);
  }
}
