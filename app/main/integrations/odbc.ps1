$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding($false)
[Console]::InputEncoding = $utf8
[Console]::OutputEncoding = $utf8

# BLOB과 날짜는 JSON으로 그대로 못 실어 보내니 짧은 값으로 바꾼다. 긴 글은 한 글자 더 남겨 앱이 "줄임"을 알게 한다.
function Convert-CellValue($value, [int]$max) {
  if ($null -eq $value) { return $null }
  if ($value -is [byte[]]) { return '[파일]' }
  if ($value -is [bool]) { return [int]$value }
  if ($value -is [DateTime]) { return $value.ToString('yyyy-MM-ddTHH:mm:ss') }
  if ($value -is [long] -and [Math]::Abs([double]$value) -gt 9007199254740991) { return [string]$value }
  if ($value -is [string] -and $value.Length -gt $max) { return $value.Substring(0, $max + 1) }
  if ($value -is [string] -or $value -is [decimal] -or $value.GetType().IsPrimitive) { return $value }
  return [string]$value
}

# 읽기 전용으로 바꿀 수 있는 서버면 그렇게 한다. 조회문 안의 함수가 값을 바꾸는 일까지 서버가 막아 준다.
function Set-ReadOnlySession($conn) {
  $text = ''
  switch -Regex ([string]$conn.Driver) {
    'psql' { $text = 'SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY' }
    'myodbc|maodbc|mysql|mariadb' { $text = 'SET SESSION TRANSACTION READ ONLY' }
  }
  if (-not $text) { return }
  try { $set = $conn.CreateCommand(); $set.CommandText = $text; [void]$set.ExecuteNonQuery() } catch {}
}

# 요청(연결 문자열, SQL, 값, 행 수, 초)은 표준 입력 JSON으로만 받는다. 명령줄에는 비밀과 SQL이 남지 않는다.
$result = $null
$conn = $null
$opened = $false
$tx = $null
try {
  $request = [Console]::In.ReadToEnd() | ConvertFrom-Json
  $conn = New-Object System.Data.Odbc.OdbcConnection([string]$request.connection)
  $conn.Open()
  $opened = $true
  if ($request.probe) {
    $result = @{ ok = $true }
  } else {
    Set-ReadOnlySession $conn
    # 어떤 서버든 끝나면 되돌린다(아래 Rollback). 거래를 지원하지 않는 드라이버는 그냥 읽는다.
    try { $tx = $conn.BeginTransaction() } catch { $tx = $null }
    if ($tx -and ([string]$conn.Driver) -match 'sqora|oracle|oraodbc|tbodbc|tibero') {
      try { $set = New-Object System.Data.Odbc.OdbcCommand('SET TRANSACTION READ ONLY', $conn, $tx); [void]$set.ExecuteNonQuery() } catch {}
    }
    $cmd = New-Object System.Data.Odbc.OdbcCommand([string]$request.sql, $conn)
    if ($tx) { $cmd.Transaction = $tx }
    $cmd.CommandTimeout = [int]$request.timeoutSec
    $values = @()
    if ($null -ne $request.values) { $values = @($request.values) }
    for ($i = 0; $i -lt $values.Count; $i++) {
      if ($null -eq $values[$i]) { [void]$cmd.Parameters.AddWithValue('@p' + $i, [DBNull]::Value) }
      else { [void]$cmd.Parameters.AddWithValue('@p' + $i, $values[$i]) }
    }
    $reader = $cmd.ExecuteReader()
    $rows = New-Object 'System.Collections.Generic.List[object]'
    $size = 0
    $more = $false
    while ($reader.Read()) {
      if ($rows.Count -ge [int]$request.limit -or $size -gt [int]$request.total) { $more = $true; break }
      $row = [ordered]@{}
      for ($i = 0; $i -lt $reader.FieldCount; $i++) {
        $value = Convert-CellValue $reader.GetValue($i) ([int]$request.cell)
        $row[$reader.GetName($i)] = $value
        $size += ([string]$value).Length
      }
      $rows.Add($row)
    }
    # 남은 결과를 다 받지 않고 멈춘다.
    try { $cmd.Cancel() } catch {}
    $reader.Close()
    $result = @{ ok = $true; rows = $rows.ToArray(); more = $more }
  }
} catch {
  $code = 'connect'
  if ($opened) { $code = 'query' }
  $result = @{ ok = $false; code = $code }
}
if ($tx) { try { $tx.Rollback() } catch {} }
if ($conn) { try { $conn.Close() } catch {} }
[Console]::WriteLine((ConvertTo-Json -InputObject $result -Compress -Depth 4))
