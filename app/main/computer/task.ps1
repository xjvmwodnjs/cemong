# 맡은 창 하나를 돕는 동안 켜져 있는 도우미. 한 줄에 명령 하나를 받고 한 줄로 답한다. 입력이 끊기면 저절로 끝난다.
# 창을 읽고 조작하는 일은 task.cs가 하고, 접근성 명령이 안 통할 때만 여기서 마우스와 키보드를 쓴다.
Add-Type -AssemblyName System.Web.Extensions
Add-Type -ReferencedAssemblies System.Web.Extensions -Path (Join-Path $PSScriptRoot 'task.cs'), (Join-Path $PSScriptRoot 'uia.cs')
$script:sentAt = [Environment]::TickCount

# 사람이 마우스나 키보드를 쓰는 중이면 손을 뗄 때까지 잠깐 기다린다. 서로 밀치지 않게.
function Wait-Quiet {
  for ($n = 0; $n -lt 40; $n++) {
    if ([CemongTask]::Quiet($script:sentAt) -ge 700) { return $true }
    Start-Sleep -Milliseconds 150
  }
  return $false
}
function Send-Task($events, [bool]$nudge = $false) {
  if (!$nudge -and ![CemongTask]::Front()) { return $false } # 보내기 직전에 한 번 더. 다른 창이 앞에 나왔으면 보내지 않는다
  $ok = [CemongDesktop]::Send($events.ToArray())
  $script:sentAt = [Environment]::TickCount
  return $ok
}
function New-Events { return ,(New-Object 'System.Collections.Generic.List[CemongDesktop+Input]') }
function Add-Key($events, [int[]]$codes) {
  foreach ($vk in $codes) { $events.Add([CemongDesktop]::KeyEvent($vk, 0, [int]($vk -ge 33 -and $vk -le 46))) }
  for ($i = $codes.Count - 1; $i -ge 0; $i--) { $events.Add([CemongDesktop]::KeyEvent($codes[$i], 0, [int]($codes[$i] -ge 33 -and $codes[$i] -le 46) + 2)) }
}
# 입력은 맡은 창이 맨 앞일 때만 보낸다.
function Enter-Window {
  if (!(Wait-Quiet)) { return 'busy' }
  if ([CemongTask]::Front()) { return 'ok' }
  # Windows는 방금 입력을 보낸 프로그램에게만 창을 앞으로 가져오게 해 준다. 아무 뜻 없는 키를 한 번 보낸다.
  $events = New-Events; Add-Key $events @(0xE8); [void](Send-Task $events $true)
  if ([CemongTask]::Raise()) { return 'ok' }
  return 'covered'
}

function Read-TaskPicture($c, [switch]$fingerprint) {
  if ($script:taskBrowser) { return @{ code = 'refused' } }
  if ($c.forPoint) {
    $front = Enter-Window
    if ($front -ne 'ok') { return @{ code = $front } }
  }
  try {
    if (!$script:ocrLoaded) { . (Join-Path $PSScriptRoot 'ocr.ps1'); $script:ocrLoaded = $true }
    $r = Read-WindowText @{ handle = $script:taskWindow; owner = $script:taskOwner; title = $c.title; selfPid = $c.selfPid; forPoint = $c.forPoint; waitMs = $c.waitMs } -positions -fingerprint:$fingerprint
    if (!$r.ok) { return @{ code = $r.code } }
    if ($c.forPoint) { $script:pointShot = $r }
    return @{ code = 'ok'; lines = $r.lines; rect = $r.rect; fingerprint = $r.fingerprint }
  } catch { return @{ code = 'helper_error' } }
}

function Test-Point($shot, $x, $y) {
  if (![CemongTask]::Alive() -or [CemongCapture]::Title($script:taskWindow) -cne $shot.title -or
      ([CemongCapture]::Bounds($script:taskWindow) -join ',') -ne ($shot.rect -join ',')) { return 'changed' }
  if (![CemongTask]::Front() -or ![CemongDesktop]::IsActive($script:taskWindow) -or
      ![CemongTask]::Owns($x, $y) -or ![CemongCapture]::Owns($script:taskWindow, $x, $y)) { return 'covered' }
  return 'ok'
}

function Get-PointPixels($shot) {
  $image = [CemongCapture]::Draw($script:taskWindow, [int][Windows.Media.Ocr.OcrEngine]::MaxImageDimension, $shot.rect)
  if (!$image) { return $null }
  try {
    if ($image.Width -eq $shot.width -and $image.Height -eq $shot.height) { return ,([CemongCapture]::Pixels($image)) }
  } finally { $image.Dispose() }
}

function Confirm-PointField($c, $shot, $before, $clock) {
  while ($clock.ElapsedMilliseconds -lt 1200) {
    $code = Test-Point $shot $c.x $c.y
    if ($code -ne 'ok') { return $code }
    if ([CemongTask]::Quiet($script:sentAt) -lt 700) { return 'busy' }
    $caret = [CemongCapture]::CaretRows($script:taskWindow)
    if ($caret) {
      if ($caret[0] -lt $c.targetRect[3] -and $caret[1] -gt $c.targetRect[1]) { return 'ok' }
      return 'unfocused'
    }
    $after = Get-PointPixels $shot
    if ($clock.ElapsedMilliseconds -le 1200 -and $after -and [CemongCapture]::Different($before, $after, $shot.width, $shot.height, $shot.rect, $c.fieldRect, $true)) {
      # 찍는 사이 다른 칸에 커서가 생겼으면 그 커서를 우선한다.
      $caret = [CemongCapture]::CaretRows($script:taskWindow)
      if (!$caret -or ($caret[0] -lt $c.targetRect[3] -and $caret[1] -gt $c.targetRect[1])) { return 'ok' }
      return 'unfocused'
    }
    $left = 1200 - $clock.ElapsedMilliseconds
    if ($left -gt 0) { Start-Sleep -Milliseconds ([Math]::Min(80, $left)) }
  }
  return 'unfocused'
}

function Send-Point($c, $shot) {
  if (!$shot -or $script:taskBrowser) { return @{ code = 'changed' } }
  $x = [int]$c.x; $y = [int]$c.y
  if ($x -lt $shot.rect[0] -or $x -ge $shot.rect[2] -or $y -lt $shot.rect[1] -or $y -ge $shot.rect[3]) { return @{ code = 'missing' } }
  if ([CemongTask]::Quiet($script:sentAt) -lt 700) { return @{ code = 'busy' } }
  if ($null -ne $c.text -and $c.text -match '[\x00-\x1f]') { return @{ code = 'oneline' } }
  $events = New-Events
  if ($c.wheel) { $events.Add([CemongDesktop]::MouseEvent(0x800, -120 * $c.wheel)) }
  for ($n = 0; $n -lt $c.clicks; $n++) { $events.Add([CemongDesktop]::MouseEvent(2, 0)); $events.Add([CemongDesktop]::MouseEvent(4, 0)) }
  # 눌러서 칸을 고른 뒤에도 맡은 창이 앞에 있을 때만 적는다. 지우는 키는 만들지 않는다.
  $typing = New-Events
  foreach ($unit in ([string]$c.text).ToCharArray()) {
    $typing.Add([CemongDesktop]::KeyEvent(0, [int]$unit, 4)); $typing.Add([CemongDesktop]::KeyEvent(0, [int]$unit, 6))
  }
  $code = Test-Point $shot $x $y
  if ($code -ne 'ok') { return @{ code = $code } }
  if ($c.targetRect.Count -ne 4 -or ($typing.Count -and $c.fieldRect.Count -ne 4)) { return @{ code = 'changed' } }
  $current = Get-PointPixels $shot
  if (!$current -or [CemongCapture]::Different($shot.pixels, $current, $shot.width, $shot.height, $shot.rect, $c.targetRect, $false)) { return @{ code = 'changed' } }
  $code = Test-Point $shot $x $y
  if ($code -ne 'ok') { return @{ code = $code } }
  if ([CemongTask]::Quiet($script:sentAt) -lt 700) { return @{ code = 'busy' } }
  if (![CemongTask]::Borrow($x, $y)) { return @{ code = 'refused' } }
  try {
    $before = if ($typing.Count) { Get-PointPixels $shot }
    if ($typing.Count -and !$before) { return @{ code = 'unfocused' } }
    $code = Test-Point $shot $x $y
    if ($code -ne 'ok') { return @{ code = $code } }
    $clock = [Diagnostics.Stopwatch]::StartNew()
    if (!(Send-Task $events)) { return @{ code = 'refused' } }
    Start-Sleep -Milliseconds 80
    if ($typing.Count) {
      $code = Confirm-PointField $c $shot $before $clock
      if ($code -ne 'ok') { return @{ code = $code } }
      $code = Test-Point $shot $x $y
      if ($code -ne 'ok') { return @{ code = $code } }
      if ([CemongTask]::Quiet($script:sentAt) -lt 700) { return @{ code = 'busy' } }
      if (!(Send-Task $typing)) { return @{ code = 'refused' } }
    }
    return @{ code = 'ok' }
  } finally { [CemongTask]::GiveBack() }
}

function Invoke-TaskCommand($c) {
  $shot = $script:pointShot; $script:pointShot = $null
  switch ($c.op) {
    'list' { return @{ code = 'ok'; windows = @(foreach ($w in [CemongDesktop]::Windows()) { if (Test-WorkWindow $w $c.selfPid ([bool]$c.small)) { $i = Get-WindowInfo $w; $i.small = [CemongDesktop]::IsIconic($w); $i.floating = [CemongDesktop]::Floating($w); $i } }) } }
    'bind' {
      $script:taskWindow = [IntPtr]::new([long]$c.handle); $script:taskBrowser = [bool]$c.browser
      $script:taskOwner = [uint32]0
      $null = [CemongDesktop]::GetWindowThreadProcessId($script:taskWindow, [ref]$script:taskOwner)
      if ([CemongTask]::Bind($script:taskWindow, $script:taskBrowser)) { return @{ code = 'ok' } }
      return @{ code = 'gone' }
    }
  }
  if (![CemongTask]::Alive()) { return @{ code = 'gone' } }
  switch ($c.op) {
    'look' { return [CemongTask]::Look() }
    'ocr' { return (Read-TaskPicture $c) }
    'fingerprint' { return (Read-TaskPicture $c -fingerprint) }
    'point' { return (Send-Point $c $shot) }
    'show' { return @{ code = (Enter-Window) } }
    'item' { return @{ code = 'ok'; item = [CemongTask]::Fresh($c.id); around = $(if ($c.around) { [CemongTask]::Around($c.id) } else { '' }) } }
    'focused' { $item = [CemongTask]::Focused(); return @{ code = 'ok'; item = $item; around = $(if ($item) { [CemongTask]::Around(0) } else { '' }) } }
    'act' { return @{ code = [CemongTask]::Act($c.id, $c.how) } }
    'set' { return @{ code = $(if ([CemongTask]::SetText($c.id, $c.text)) { 'ok' } else { 'mouse' }) } }
    'text' { return @{ code = 'ok'; text = [CemongTask]::ReadText($c.id) } }
    'choose' {
      if ($c.front) { $front = Enter-Window; if ($front -ne 'ok') { return @{ code = $front } } }
      $code = [CemongTask]::Choose($c.id, $c.text); return @{ code = $code; options = @([CemongTask]::options | Select-Object -First 40) }
    }
    'scroll' { return @{ code = [CemongTask]::Scroll([int]$c.id, $c.pages) } }
    'mouse' {
      $front = Enter-Window
      if ($front -ne 'ok') { return @{ code = $front } }
      $x = $c.x; $y = $c.y
      if ($c.clicks) { # 기다리는 사이 바뀌거나 움직였을 수 있어 그 요소를 다시 찾는다
        if (![CemongTask]::Same($c.id)) { return @{ code = 'changed' } }
        $at = [CemongTask]::Center($c.id); if ($null -eq $at) { return @{ code = 'missing' } }
        $x = $at[0]; $y = $at[1]
        if (![CemongTask]::Under($c.id, $x, $y)) { return @{ code = 'covered' } }
      }
      if (![CemongTask]::Owns($x, $y)) { return @{ code = 'covered' } }
      $events = New-Events
      if (![CemongTask]::Borrow($x, $y)) { return @{ code = 'refused' } }
      if ($c.wheel) { $events.Add([CemongDesktop]::MouseEvent(0x800, -120 * $c.wheel)) }
      for ($n = 0; $n -lt $c.clicks; $n++) { $events.Add([CemongDesktop]::MouseEvent(2, 0)); $events.Add([CemongDesktop]::MouseEvent(4, 0)) }
      $sent = Send-Task $events
      Start-Sleep -Milliseconds 80; [CemongTask]::GiveBack()
      return @{ code = $(if ($sent) { 'ok' } else { 'refused' }) }
    }
    'ready' { return @{ code = Enter-Window } }
    'type' { # 줄바꿈은 Shift+Enter로 보낸다. 그냥 Enter는 메신저나 메일에서 보내기가 될 수 있다
      if ($c.text.Contains("`n") -and ![CemongTask]::Multi($c.id)) { return @{ code = 'oneline' } }
      $front = Enter-Window
      if ($front -ne 'ok') { return @{ code = $front } }
      if (![CemongTask]::Focus($c.id)) { return @{ code = 'nofocus' } }
      $events = New-Events
      if ($c.clear) { Add-Key $events @(17, 65); Add-Key $events @(46) } elseif ($c.end) { Add-Key $events @(17, 35) }
      foreach ($unit in $c.text.Replace("`r", '').Replace("`t", ' ').ToCharArray()) {
        if ($unit -eq "`n") { Add-Key $events @(16, 13); continue }
        $events.Add([CemongDesktop]::KeyEvent(0, [int]$unit, 4)); $events.Add([CemongDesktop]::KeyEvent(0, [int]$unit, 6))
      }
      return @{ code = $(if (Send-Task $events) { 'ok' } else { 'refused' }) }
    }
    'keys' {
      $front = Enter-Window
      if ($front -ne 'ok') { return @{ code = $front } }
      if ($c.id -and ![CemongTask]::Focus($c.id)) { return @{ code = 'nofocus' } }
      if ($c.same -and ![CemongTask]::Same([int]$c.id)) { return @{ code = 'changed' } }
      $events = New-Events; Add-Key $events @($c.keys | ForEach-Object { Get-KeyCode $_ })
      return @{ code = $(if (Send-Task $events) { 'ok' } else { 'refused' }) }
    }
  }
  return @{ code = 'unknown' }
}

function Start-Task {
  [CemongTask]::UsePhysicalPixels() # 화면 배율이 100%가 아니면 좌표가 줄어든 채로 와서 엉뚱한 곳을 가리키게 된다
  [Console]::WriteLine('{"code":"ready"}')
  while ($null -ne ($line = [Console]::ReadLine())) {
    try { $result = Invoke-TaskCommand ($line | ConvertFrom-Json) }
    catch {
      $why = $_.Exception; while ($null -ne $why.InnerException) { $why = $why.InnerException }
      $result = @{ code = $(if ($why -is [CemongTask+Missing] -or $why.HResult -eq 0x80040201) { 'missing' } else { 'error' }); kind = "$($why.GetType().Name) $('{0:x8}' -f $why.HResult)" }
    }
    $out = if ($result -is [CemongTask+Screen]) { [CemongTask]::Json($result) } else { ConvertTo-Json -InputObject $result -Compress -Depth 8 }
    [Console]::WriteLine($out)
  }
  return @{ ok = $true }
}
