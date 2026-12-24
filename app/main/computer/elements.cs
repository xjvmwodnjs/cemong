// 요소를 하나씩 물으면 느리고 종류도 틀리게 온다. 한 번에 통째로 받아 와서 고른다.
using System;
using System.Collections.Generic;
using System.Windows.Automation;

public static class CemongElements {
  public class Row {
    public string Name; public string Type; public bool Enabled;
    public double Left; public double Top; public double Right; public double Bottom;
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
