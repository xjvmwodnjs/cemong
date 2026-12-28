# 켜 두고 여러 번 쓰는 도우미. 한 줄에 명령 하나를 받고 한 줄로 답한다. 할 수 있는 일과 확인하는 것은 한 번 쓰고 끝나는 도우미와 똑같다.
# 입력이 끊기면(CE몽이 꺼지거나 몇 분 안 쓰면) 저절로 끝난다.
function Start-Stay {
  [CemongDesktop]::KeepDpi()
  . (Join-Path $PSScriptRoot 'elements.ps1')
  Add-ElementReader # 처음 쓸 때 기다리지 않게 미리 준비한다
  [Console]::WriteLine('{"ok":true}')
  while ($null -ne ($line = [Console]::ReadLine())) {
    $deadline = $null
    try {
      $command = $line | ConvertFrom-Json
      if ($command.type -in @('stay', 'task')) { throw 'nested' }
      if ($command.type -in @('elements', 'selection', 'action_target')) { $deadline = [CemongDesktop]::Deadline(2500) }
      $result = Invoke-DesktopCommand $command
    } catch { $result = @{ ok = $false; code = 'helper_error' } }
    $answer = ConvertTo-Json -InputObject $result -Compress -Depth 5
    if ($null -ne $deadline) { $deadline.Dispose() }
    [CemongDesktop]::RestoreDpi()
    [Console]::WriteLine($answer)
  }
  exit 0
}
