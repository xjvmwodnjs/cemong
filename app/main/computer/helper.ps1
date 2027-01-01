$ErrorActionPreference = 'Stop'
$helperClock = [Diagnostics.Stopwatch]::StartNew()
$utf8 = New-Object System.Text.UTF8Encoding($false)
[Console]::InputEncoding = $utf8
[Console]::OutputEncoding = $utf8

# PID 조회가 막힌 창도 제목과 핸들은 돌려준다.
function Get-WindowInfo([IntPtr]$window) {
  [uint32]$owner = 0
  [void][CemongDesktop]::GetWindowThreadProcessId($window, [ref]$owner)
  $app = ''
  try { $app = (Get-Process -Id $owner -ErrorAction Stop).ProcessName } catch {}
  return @{ handle = $window.ToInt64().ToString(); title = [CemongDesktop]::Title($window); app = $app }
}

# 실제 업무 창인지 본다. CE몽 자신의 창(selfPid), 숨은 창, 바탕화면은 뺀다.
function Test-WorkWindow([IntPtr]$window, [int]$selfPid, [bool]$small = $false) {
  if ($window -eq [IntPtr]::Zero -or (!$small -and [CemongDesktop]::IsIconic($window)) -or [CemongDesktop]::Cloaked($window)) { return $false }
  [uint32]$owner = 0
  [void][CemongDesktop]::GetWindowThreadProcessId($window, [ref]$owner)
  if ($owner -eq $selfPid) { return $false }
  $title = [CemongDesktop]::Title($window)
  return [bool]$title -and $title -ne 'Program Manager'
}

# 사용자가 CE몽에게 말하는 동안 맨 앞 창은 대화창이다. 그 바로 뒤의 업무 창을 찾는다(EnumWindows는 앞에서부터 준다).
function Get-WorkWindow([int]$selfPid) {
  $floating = [IntPtr]::Zero
  foreach ($window in [CemongDesktop]::Windows()) {
    if (!(Test-WorkWindow $window $selfPid)) { continue }
    if (![CemongDesktop]::Floating($window)) { return $window }
    if ($floating -eq [IntPtr]::Zero) { $floating = $window }
  }
  return $floating
}

# UI Automation이 제공하는 값 중 우선순위가 높은 하나를 고른다.
function Get-ElementText($element, [int]$remaining) {
  foreach ($pattern in @([Windows.Automation.TextPattern]::Pattern, [Windows.Automation.ValuePattern]::Pattern)) {
    try {
      $provider = $null
      if ($element.TryGetCurrentPattern($pattern, [ref]$provider)) {
        if ($pattern -eq [Windows.Automation.TextPattern]::Pattern) {
          $value = $provider.DocumentRange.GetText($remaining)
        } else {
          $value = $provider.Current.Value
        }
        if ($value) { return $value }
      }
    } catch {}
  }
  return $element.Current.Name
}

# 암호 필드 하위에는 진입하지 않고 현재 창의 텍스트만 제한된 크기로 읽는다.
function Read-Window([IntPtr]$window, [int]$selfPid) {
  Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
  $info = Get-WindowInfo $window
  $root = [Windows.Automation.AutomationElement]::FromHandle($window)
  $walker = [Windows.Automation.TreeWalker]::RawViewWalker
  $stack = New-Object 'System.Collections.Generic.Stack[object]'
  $stack.Push(@{ Element = $root; IsRoot = $true })
  $parts = New-Object Text.StringBuilder
  $clock = [Diagnostics.Stopwatch]::StartNew()
  while ($stack.Count -gt 0 -and $parts.Length -lt 20000 -and $clock.ElapsedMilliseconds -lt 2300) {
    $entry = $stack.Pop()
    $element = $entry.Element
    try {
      if (!$entry.IsRoot) {
        $sibling = $walker.GetNextSibling($element)
        if ($null -ne $sibling) { $stack.Push(@{ Element = $sibling; IsRoot = $false }) }
      }
      if ($element.Current.IsPassword) { continue }
      $remaining = 20000 - $parts.Length
      $value = Get-ElementText $element $remaining
      if ($value) {
        [void]$parts.Append($value.Substring(0, [Math]::Min($value.Length, $remaining)))
        if ($parts.Length -lt 20000) { [void]$parts.Append([char]10) }
      }
      $child = $walker.GetFirstChild($element)
      if ($null -ne $child) { $stack.Push(@{ Element = $child; IsRoot = $false }) }
    } catch {}
  }
  if ($window -ne (Get-WorkWindow $selfPid)) { return @{ ok = $false; code = 'window_changed' } }
  return @{ ok = $true; window = @{ title = $info.title; app = $info.app; text = $parts.ToString().TrimEnd() } }
}

# 시작 메뉴에서 정확히 일치하며 인자가 없는 로컬 실행 파일만 찾는다.
function Resolve-App([string]$name) {
  $roots = @([Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('CommonPrograms')) |
    Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Container) }
  $links = @(foreach ($root in $roots) {
    Get-ChildItem -LiteralPath $root -Recurse -Filter '*.lnk' -File -ErrorAction SilentlyContinue |
      Where-Object { $_.BaseName -ieq $name }
  })
  $shell = New-Object -ComObject WScript.Shell
  $targets = @(foreach ($link in $links) {
    $shortcut = $shell.CreateShortcut($link.FullName)
    $exe = $shortcut.TargetPath
    if ($shortcut.Arguments -or $exe -notmatch '^[a-z]:\\[^:]+\.exe$') { continue }
    $file = Get-Item -LiteralPath $exe -ErrorAction SilentlyContinue
    if ($null -eq $file -or $file.PSIsContainer) { continue }
    $drive = New-Object IO.DriveInfo($file.PSDrive.Root)
    if ($drive.DriveType -eq [IO.DriveType]::Fixed) { $file }
  })
  $paths = @($targets | Select-Object -ExpandProperty FullName -Unique)
  if ($paths.Count -eq 1) { return @{ ok = $true; exe = $paths[0]; original = $targets[0].VersionInfo.OriginalFilename } }
  # 시작 메뉴에 없으면, 설치할 때 관리자가 등록한 자리(HKLM App Paths)를 본다. 메모장과 탐색기는 Windows 폴더에 있다.
  if ($name -notmatch '^[A-Za-z0-9]{2,30}$') { return @{ ok = $false } }
  $exe = ''
  if ($name -in @('notepad', 'explorer')) { $exe = Join-Path ([Environment]::GetFolderPath('Windows')) "$name.exe" }
  else { try { $exe = [string](Get-ItemProperty -LiteralPath "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\$name.exe" -ErrorAction Stop).'(default)' } catch {} }
  $exe = $exe.Trim('"')
  if ($exe -notmatch '^[a-z]:\\[^:]+\.exe$') { return @{ ok = $false } }
  $file = Get-Item -LiteralPath $exe -ErrorAction SilentlyContinue
  if ($null -eq $file -or $file.PSIsContainer -or (New-Object IO.DriveInfo($file.PSDrive.Root)).DriveType -ne [IO.DriveType]::Fixed) { return @{ ok = $false } }
  return @{ ok = $true; exe = $file.FullName; original = $file.VersionInfo.OriginalFilename }
}

# 명시적으로 지원하는 가상 키만 조합에 넣는다.
function Get-KeyCode([string]$key) {
  if ($key -cmatch '^[a-z0-9]$') { return [int][char]$key.ToUpperInvariant() }
  if ($key -match '^f(?:[1-9]|1[0-9]|2[0-4])$') { return (111 + [int]$key.Substring(1)) }
  $codes = @{
    ctrl = 17; alt = 18; shift = 16; win = 91; enter = 13; escape = 27; tab = 9; space = 32
    backspace = 8; delete = 46; insert = 45; home = 36; end = 35; pageup = 33; pagedown = 34
    left = 37; up = 38; right = 39; down = 40; capslock = 20; plus = 107; minus = 109
  }
  if (!$codes.ContainsKey($key)) { throw 'key' }
  return $codes[$key]
}

# 마우스 움직임과 버튼 이벤트를 같은 입력 묶음으로 구성한다.
function Add-PointerInput($events, $command) {
  [CemongDesktop]::UsePhysicalPixels()
  $button = $command.button
  if ($command.type -eq 'right_click') { $button = 'right' }
  $down = 2
  if ($button -eq 'right') { $down = 8 }
  if ($button -eq 'middle') { $down = 32 }
  if ($command.type -eq 'drag') {
    $events.Add([CemongDesktop]::Point($command.from_x, $command.from_y))
    $events.Add([CemongDesktop]::MouseEvent($down, 0))
    for ($step = 1; $step -le 8; $step++) {
      $fraction = $step / 8
      $x = $command.from_x + ($command.to_x - $command.from_x) * $fraction
      $y = $command.from_y + ($command.to_y - $command.from_y) * $fraction
      $events.Add([CemongDesktop]::Point($x, $y))
    }
    $events.Add([CemongDesktop]::MouseEvent($down * 2, 0))
    return
  }
  if ($null -ne $command.x) { $events.Add([CemongDesktop]::Point($command.x, $command.y)) }
  if ($command.type -eq 'scroll') {
    if ($command.dy) { $events.Add([CemongDesktop]::MouseEvent(0x800, -120 * $command.dy)) }
    if ($command.dx) { $events.Add([CemongDesktop]::MouseEvent(0x1000, 120 * $command.dx)) }
  }
  if ($command.type -in @('click', 'double_click', 'right_click')) {
    $clicks = 1
    if ($command.type -eq 'double_click') { $clicks = 2 }
    for ($i = 0; $i -lt $clicks; $i++) {
      $events.Add([CemongDesktop]::MouseEvent($down, 0))
      $events.Add([CemongDesktop]::MouseEvent($down * 2, 0))
    }
  }
}

# UTF-16 코드 단위를 그대로 보내 한글과 보충 문자를 입력할 수 있게 한다.
function Send-DesktopInput($command) {
  $events = New-Object 'System.Collections.Generic.List[CemongDesktop+Input]'
  switch ($command.type) {
    'type' {
      foreach ($unit in $command.text.ToCharArray()) {
        $events.Add([CemongDesktop]::KeyEvent(0, [int]$unit, 4))
        $events.Add([CemongDesktop]::KeyEvent(0, [int]$unit, 6))
      }
    }
    'key' {
      $codes = @($command.keys | ForEach-Object { Get-KeyCode $_ })
      for ($i = 0; $i -lt $codes.Count; $i++) {
        $vk = $codes[$i]
        $extended = [int](($vk -ge 33 -and $vk -le 46) -or $vk -eq 91)
        $events.Add([CemongDesktop]::KeyEvent($vk, 0, $extended))
      }
      for ($i = $codes.Count - 1; $i -ge 0; $i--) {
        $vk = $codes[$i]
        $extended = [int](($vk -ge 33 -and $vk -le 46) -or $vk -eq 91)
        $events.Add([CemongDesktop]::KeyEvent($vk, 0, $extended + 2))
      }
    }
    default { Add-PointerInput $events $command }
  }
  $inputs = $events.ToArray()
  if ($null -ne $command.expectWindow) {
    $current = [CemongDesktop]::Title([CemongDesktop]::GetForegroundWindow())
    if ($current -cne $command.expectWindow) { return @{ ok = $false; code = 'window_changed' } }
  }
  if ($null -ne $command.boundHandle) {
    $bound = [IntPtr]::new([long]$command.boundHandle)
    if (![CemongDesktop]::IsActive($bound)) { return @{ ok = $false; code = 'window_changed' } }
    if ($null -ne $command.boundOwner) {
      [uint32]$owner = 0
      [void][CemongDesktop]::GetWindowThreadProcessId($bound, [ref]$owner)
      if ($owner -ne $command.boundOwner) { return @{ ok = $false; code = 'window_changed' } }
    }
    foreach ($pair in @(@('x', 'y'), @('from_x', 'from_y'), @('to_x', 'to_y'))) {
      $x = $command.($pair[0]); $y = $command.($pair[1])
      if ($null -ne $x -and ![CemongDesktop]::OwnsPoint($bound, $x, $y)) { return @{ ok = $false; code = 'window_changed' } }
    }
  }
  return @{ ok = [CemongDesktop]::Send($inputs); verified = $false }
}

# 명령을 실행하기 전에 알려진 동작 이름만 선택한다.
function Invoke-DesktopCommand($command) {
  switch ($command.type) {
    'probe' { return @{ ok = $true } }
    'list' {
      $windows = @(foreach ($window in [CemongDesktop]::Windows()) {
        if (Test-WorkWindow $window $command.selfPid) { Get-WindowInfo $window }
      })
      return @{ ok = $true; windows = $windows }
    }
    'read' {
      $window = Get-WorkWindow $command.selfPid
      if ($window -eq [IntPtr]::Zero) { return @{ ok = $false; code = 'no_window' } }
      return (Read-Window $window $command.selfPid)
    }
    'elements' {
      . (Join-Path $PSScriptRoot 'elements.ps1')
      return (Find-WindowElements $command)
    }
    'action_target' {
      . (Join-Path $PSScriptRoot 'elements.ps1')
      return (Read-ActionTarget $command)
    }
    'front' {
      $window = Get-WorkWindow $command.selfPid
      if ($window -eq [IntPtr]::Zero) { return @{ ok = $false; code = 'no_window' } }
      return @{ ok = $true; window = (Get-WindowInfo $window) }
    }
    'selection' {
      . (Join-Path $PSScriptRoot 'elements.ps1')
      return (Read-Selection $command)
    }
    'address' { . (Join-Path $PSScriptRoot 'elements.ps1'); return (Read-Address $command) }
    'resolve' { return (Resolve-App $command.target) }
    'tuck' { return @{ ok = $true; count = [CemongDesktop]::Tuck([uint32]$command.pid, [bool]$command.hide) } }
    'task' { . (Join-Path $PSScriptRoot 'task.ps1'); return (Start-Task) }
    'stay' { . (Join-Path $PSScriptRoot 'stay.ps1'); return (Start-Stay) }
    'focus' {
      $window = [IntPtr]::new([long]$command.handle)
      if (![CemongDesktop]::IsWindowVisible($window)) { return @{ ok = $false } }
      if ([CemongDesktop]::IsIconic($window)) { [void][CemongDesktop]::ShowWindowAsync($window, 9) }
      [void][CemongDesktop]::SetForegroundWindow($window)
      $active = [CemongDesktop]::GetForegroundWindow() -eq $window
      return @{ ok = $active; verified = $active }
    }
    { $_ -in @('click', 'double_click', 'right_click', 'move', 'drag', 'scroll', 'type', 'key') } {
      return (Send-DesktopInput $command)
    }
    default { return @{ ok = $false } }
  }
}

try {
  $command = [Console]::ReadLine() | ConvertFrom-Json
  Add-Type -Path (Join-Path $PSScriptRoot 'desktop.cs')
  if ($command.type -in @('elements', 'selection', 'action_target')) {
    $deadline = [CemongDesktop]::Deadline([Math]::Max(1, 2500 - $helperClock.ElapsedMilliseconds))
  }
  $result = Invoke-DesktopCommand $command
} catch {
  $result = @{ ok = $false; code = 'helper_error' }
}
[Console]::WriteLine((ConvertTo-Json -InputObject $result -Compress -Depth 5))
if ($null -ne $deadline) { $deadline.Dispose() }
