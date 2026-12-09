# 주어진 PID 에서 부모 프로세스를 따라 올라가며 [{pid,name,hwnd,title}] 를 JSON 한 줄로 출력한다(아래→위, 최대 12단계).
# chat.mjs join 이 "에이전트 프로세스 · 창을 가진 프로세스" 를 찾을 때 쓴다. Windows 전용, 읽기만 한다.
param([int]$StartPid = $PID)
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$all = @{}
foreach ($p in (Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, Name)) { $all[[int]$p.ProcessId] = $p }
$chain = @(); $cur = $StartPid; $seen = @{}
while ($cur -and $all.ContainsKey($cur) -and -not $seen.ContainsKey($cur) -and $chain.Count -lt 12) {
  $seen[$cur] = $true; $p = $all[$cur]
  $hwnd = [int64]0; $title = ''
  try { $gp = Get-Process -Id $cur -ErrorAction Stop; $hwnd = [int64]$gp.MainWindowHandle; $title = [string]$gp.MainWindowTitle } catch {}
  $chain += [pscustomobject]@{ pid = $cur; name = [string]$p.Name; hwnd = $hwnd; title = $title }
  $cur = [int]$p.ParentProcessId
}
ConvertTo-Json -InputObject $chain -Compress
