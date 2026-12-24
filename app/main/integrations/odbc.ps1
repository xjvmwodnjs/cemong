$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding($false)
[Console]::InputEncoding = $utf8
[Console]::OutputEncoding = $utf8

# BLOB과 날짜는 JSON으로 그대로 못 실어 보내니 짧은 값으로 바꾼다.
function Convert-CellValue($value) {
  if ($null -eq $value) { return $null }
  if ($value -is [byte[]]) { return '[파일]' }
  if ($value -is [bool]) { return [int]$value }
  if ($value -is [DateTime]) { return $value.ToString('yyyy-MM-ddTHH:mm:ss') }
  if ($value -is [long] -and [Math]::Abs([double]$value) -gt 9007199254740991) { return [string]$value }
  if ($value -is [string] -or $value -is [decimal] -or $value.GetType().IsPrimitive) { return $value }
  return [string]$value
}

# 요청(연결 문자열, SQL, 값, 행 수, 초)은 표준 입력 JSON으로만 받는다. 명령줄에는 비밀과 SQL이 남지 않는다.
$result = $null
$conn = $null
$opened = $false
try {
  $request = [Console]::In.ReadToEnd() | ConvertFrom-Json
  $conn = New-Object System.Data.Odbc.OdbcConnection([string]$request.connection)
  $conn.Open()
  $opened = $true
  if ($request.probe) {
    $result = @{ ok = $true }
  } else {
    $cmd = New-Object System.Data.Odbc.OdbcCommand([string]$request.sql, $conn)
    $cmd.CommandTimeout = [int]$request.timeoutSec
    $values = @()
    if ($null -ne $request.values) { $values = @($request.values) }
    for ($i = 0; $i -lt $values.Count; $i++) {
      if ($null -eq $values[$i]) { [void]$cmd.Parameters.AddWithValue('@p' + $i, [DBNull]::Value) }
      else { [void]$cmd.Parameters.AddWithValue('@p' + $i, $values[$i]) }
    }
    $reader = $cmd.ExecuteReader()
    $rows = New-Object 'System.Collections.Generic.List[object]'
    while ($reader.Read() -and $rows.Count -lt [int]$request.limit) {
      $row = [ordered]@{}
      for ($i = 0; $i -lt $reader.FieldCount; $i++) { $row[$reader.GetName($i)] = Convert-CellValue $reader.GetValue($i) }
      $rows.Add($row)
    }
    $reader.Close()
    $result = @{ ok = $true; rows = $rows.ToArray() }
  }
} catch {
  $code = 'connect'
  if ($opened) { $code = 'query' }
  $result = @{ ok = $false; code = $code }
}
if ($conn) { try { $conn.Close() } catch {} }
[Console]::WriteLine((ConvertTo-Json -InputObject $result -Compress -Depth 4))
