# 주 화면에 걸치는 조작 요소를 창의 UI Automation 트리에서만 찾는다.
# 창에서 요소를 통째로 받아 오는 일은 elements.cs가 한다.
function Add-ElementReader {
  if ('CemongElements' -as [type]) { return }
  Add-Type -AssemblyName WindowsBase, UIAutomationClient, UIAutomationTypes
  Add-Type -Path (Join-Path $PSScriptRoot 'elements.cs') -ReferencedAssemblies WindowsBase, UIAutomationClient, UIAutomationTypes
}

function Read-ActionTarget($command) {
  $window = [IntPtr]::new([long]$command.handle)
  if (![CemongDesktop]::IsWindowVisible($window) -or !(Test-WorkWindow $window $command.selfPid) -or
      [CemongDesktop]::Title($window) -cne $command.title) {
    return @{ ok = $false; code = 'window_changed' }
  }
  Add-ElementReader
  $point = $null -ne $command.point
  $x = $y = 0
  if ($point) {
    [CemongDesktop]::UsePhysicalPixels()
    $x = [Math]::Round($command.point[0] * ([CemongDesktop]::GetSystemMetrics(0) - 1) / 1000)
    $y = [Math]::Round($command.point[1] * ([CemongDesktop]::GetSystemMetrics(1) - 1) / 1000)
  }
  $hit = [CemongElements]::ActionTarget($window, $point, $x, $y)
  $item = $null
  if ($null -ne $hit) { $item = @{ name = $hit.Name; type = $hit.Type; help = $hit.Help; code = $hit.Code; password = $hit.Password } }
  return @{ ok = $true; item = $item }
}

# 창 하나에서 사용자가 골라 둔 글만 가져온다. 나머지 글은 읽지 않는다.
function Read-Selection($command) {
  $window = [IntPtr]::new([long]$command.handle)
  if (![CemongDesktop]::IsWindowVisible($window) -or !(Test-WorkWindow $window $command.selfPid) -or [CemongDesktop]::Title($window) -cne $command.title) {
    return @{ ok = $false; code = 'window_changed' }
  }
  Add-ElementReader
  return @{ ok = $true; text = [CemongElements]::Selected($window, 20001, 1500) }
}

# 브라우저 창이 보여 주는 페이지의 주소만 가져온다. "지금 보는 페이지에서 해 줘"라고 시켰을 때만 부른다.
function Read-Address($command) {
  $window = [IntPtr]::new([long]$command.handle)
  if (![CemongDesktop]::IsWindowVisible($window) -or !(Test-WorkWindow $window $command.selfPid)) { return @{ ok = $false; code = 'window_changed' } }
  Add-ElementReader
  return @{ ok = $true; url = [CemongElements]::Address($window) }
}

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
  Add-ElementReader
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
