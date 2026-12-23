# 주 화면에 걸치는 조작 요소를 창의 UI Automation 트리에서만 찾는다.
function Find-WindowElements($command) {
  $clock = [Diagnostics.Stopwatch]::StartNew()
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
  $root = [Windows.Automation.AutomationElement]::FromHandle($window)
  $walker = [Windows.Automation.TreeWalker]::RawViewWalker
  $stack = New-Object 'System.Collections.Generic.Stack[object]'
  $stack.Push(@{ Element = $root; IsRoot = $true })
  $elements = New-Object 'System.Collections.Generic.List[object]'
  $types = @('Button', 'Edit', 'ComboBox', 'Menu', 'MenuItem', 'Tab', 'TabItem', 'CheckBox', 'Hyperlink', 'ListItem', 'RadioButton')
  $checking = ![string]::IsNullOrEmpty($command.expect)
  $matched = $false
  $complete = $true
  # 어댑터의 2.5초 기한 안에 JSON 응답을 쓸 시간을 남긴다.
  while ($stack.Count -gt 0 -and $elements.Count -lt 150 -and $clock.ElapsedMilliseconds -lt 1800) {
    $entry = $stack.Pop()
    $element = $entry.Element
    try {
      if (!$entry.IsRoot) {
        $sibling = $walker.GetNextSibling($element)
        if ($null -ne $sibling) { $stack.Push(@{ Element = $sibling; IsRoot = $false }) }
      }
      $current = $element.Current
      # 암호 요소에서는 이름만 쓰고 하위 노드에는 들어가지 않는다.
      if (!$current.IsPassword) {
        $child = $walker.GetFirstChild($element)
        if ($null -ne $child) { $stack.Push(@{ Element = $child; IsRoot = $false }) }
      }
      if ($entry.IsRoot -or $current.IsOffscreen) { continue }
      $type = $current.ControlType.ProgrammaticName -replace '^ControlType\.', ''
      if ($type -notin $types -and !($checking -and $type -eq 'Text')) { continue }
      $rect = $current.BoundingRectangle
      $left = [Math]::Max(0, $rect.Left)
      $top = [Math]::Max(0, $rect.Top)
      $right = [Math]::Min($width, $rect.Right)
      $bottom = [Math]::Min($height, $rect.Bottom)
      if ($right -le $left -or $bottom -le $top) { continue }
      $name = $current.Name
      if ($checking) {
        if ($name -and $name.IndexOf($command.expect, [StringComparison]::Ordinal) -ge 0) {
          $matched = $true
          break
        }
        continue
      }
      $x1 = 1000 * $left / ($width - 1)
      $y1 = 1000 * $top / ($height - 1)
      $x2 = 1000 * ($right - 1) / ($width - 1)
      $y2 = 1000 * ($bottom - 1) / ($height - 1)
      $x1 = [Math]::Min(1000, $x1)
      $y1 = [Math]::Min(1000, $y1)
      $x2 = [Math]::Max($x1, $x2)
      $y2 = [Math]::Max($y1, $y2)
      $elements.Add(@{
        name = ([string]$name).Substring(0, [Math]::Min(240, ([string]$name).Length))
        type = $type; enabled = $current.IsEnabled
        x = ($x1 + $x2) / 2; y = ($y1 + $y2) / 2; box = @($x1, $y1, $x2, $y2)
      })
    } catch { $complete = $false }
  }
  [uint32]$currentOwner = 0
  [void][CemongDesktop]::GetWindowThreadProcessId($window, [ref]$currentOwner)
  if ($owner -eq 0 -or $owner -ne $currentOwner -or ![CemongDesktop]::IsWindowVisible($window) -or
      !(Test-WorkWindow $window $command.selfPid) -or
      ($null -ne $command.title -and [CemongDesktop]::Title($window) -cne $command.title)) {
    return @{ ok = $false; code = 'window_changed' }
  }
  return @{ ok = $true; elements = $elements.ToArray(); owner = $owner; matched = $matched; complete = ($complete -and $stack.Count -eq 0) }
}
