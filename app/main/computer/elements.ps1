# 주 화면에 걸치는 조작 요소를 창의 UI Automation 트리에서만 찾는다.
# 요소를 하나씩 물으면 느리고 종류도 틀리게 온다. 한 번에 통째로 받아 와서 고른다.
$elementReader = @'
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
'@

function Find-WindowElements($command) {
  $window = [IntPtr]::new([long]$command.handle)
  if (![CemongDesktop]::IsWindowVisible($window) -or !(Test-WorkWindow $window $command.selfPid)) {
    return @{ ok = $false; code = 'window_changed' }
  }
  $info = Get-WindowInfo $window
  if ($null -ne $command.title -and $info.title -cne $command.title) {
    return @{ ok = $false; code = 'window_changed' }
  }
  [uint32]$owner = 0
  [void][CemongDesktop]::GetWindowThreadProcessId($window, [ref]$owner)
  [CemongDesktop]::UsePhysicalPixels()
  $width = [CemongDesktop]::GetSystemMetrics(0)
  $height = [CemongDesktop]::GetSystemMetrics(1)
  if ($width -lt 2 -or $height -lt 2) { return @{ ok = $false } }
  Add-Type -AssemblyName WindowsBase, UIAutomationClient, UIAutomationTypes
  Add-Type -TypeDefinition $elementReader -ReferencedAssemblies WindowsBase, UIAutomationClient, UIAutomationTypes
  $types = @('Button', 'SplitButton', 'Edit', 'Document', 'ComboBox', 'Menu', 'MenuItem', 'Tab', 'TabItem', 'CheckBox', 'Hyperlink', 'ListItem', 'TreeItem', 'RadioButton')
  $checking = ![string]::IsNullOrEmpty($command.expect)
  $elements = New-Object 'System.Collections.Generic.List[object]'
  $later = New-Object 'System.Collections.Generic.List[object]'
  $matched = $false
  foreach ($row in [CemongElements]::Read($window)) {
    if ($row.Type -notin $types -and !($checking -and $row.Type -eq 'Text')) { continue }
    $left = [Math]::Max(0, $row.Left)
    $top = [Math]::Max(0, $row.Top)
    $right = [Math]::Min($width, $row.Right)
    $bottom = [Math]::Min($height, $row.Bottom)
    if ($right -le $left -or $bottom -le $top) { continue }
    if ($checking) {
      if ($row.Name.IndexOf($command.expect, [StringComparison]::Ordinal) -ge 0) { $matched = $true; break }
      continue
    }
    $x1 = [Math]::Min(1000, 1000 * $left / ($width - 1))
    $y1 = [Math]::Min(1000, 1000 * $top / ($height - 1))
    $x2 = [Math]::Max($x1, 1000 * ($right - 1) / ($width - 1))
    $y2 = [Math]::Max($y1, 1000 * ($bottom - 1) / ($height - 1))
    $item = @{
      name = $row.Name.Substring(0, [Math]::Min(240, $row.Name.Length))
      type = $row.Type; enabled = $row.Enabled
      x = ($x1 + $x2) / 2; y = ($y1 + $y2) / 2; box = @($x1, $y1, $x2, $y2)
    }
    # 긴 목록이 버튼을 밀어내지 않게 목록 항목은 뒤로 보낸다.
    if ($row.Type -in @('ListItem', 'TreeItem')) { $later.Add($item) } else { $elements.Add($item) }
  }
  $elements.AddRange($later)
  if ($elements.Count -gt 150) { $elements.RemoveRange(150, $elements.Count - 150) }
  [uint32]$currentOwner = 0
  [void][CemongDesktop]::GetWindowThreadProcessId($window, [ref]$currentOwner)
  if ($owner -eq 0 -or $owner -ne $currentOwner -or ![CemongDesktop]::IsWindowVisible($window) -or
      !(Test-WorkWindow $window $command.selfPid) -or
      ($null -ne $command.title -and [CemongDesktop]::Title($window) -cne $command.title)) {
    return @{ ok = $false; code = 'window_changed' }
  }
  return @{ ok = $true; elements = $elements.ToArray(); owner = $owner; matched = $matched; complete = $true }
}
