# 에이전트 세션의 터미널 창을 앞으로 가져온다(확인 요청 카드 [창으로]). server.mjs 가 호출한다. Windows 전용.
#   1) 에이전트 프로세스(AgentPid)의 콘솔에 붙어 제목을 읽고 2) 창 소유 프로세스(HostPid)의 보이는 최상위 창 중 제목이 같은 창
#   (없으면 제목 있는 첫 창)을 3) 복원 → 앞으로(그냥 안 되면 Alt 키 한 번 흉내 뒤 다시) → 작업표시줄 깜빡임.
# 키 입력('진행' 등)은 절대 보내지 않는다 — 승인은 사용자가 그 창에서 한다(AGENTS.md 4절).
# 결과 JSON 은 -Out 파일에 쓴다(콘솔에 붙었다 떼면 표준 출력이 그 콘솔로 옮겨 가므로 stdout 은 믿을 수 없다). -Out 이 없으면 stdout.
param([int]$AgentPid = 0, [int]$HostPid = 0, [string]$Out = '')
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -Namespace W -Name N -MemberDefinition @'
[DllImport("kernel32.dll", SetLastError=true)] public static extern bool FreeConsole();
[DllImport("kernel32.dll", SetLastError=true)] public static extern bool AttachConsole(uint pid);
[DllImport("kernel32.dll", CharSet=CharSet.Unicode)] public static extern uint GetConsoleTitleW(System.Text.StringBuilder buf, uint size);
public delegate bool EnumProc(IntPtr h, IntPtr l);
[DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr h, System.Text.StringBuilder s, int n);
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
[DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
[StructLayout(LayoutKind.Sequential)] public struct FLASHWINFO { public uint cbSize; public IntPtr hwnd; public uint dwFlags; public uint uCount; public uint dwTimeout; }
[DllImport("user32.dll")] public static extern bool FlashWindowEx(ref FLASHWINFO fi);
'@
$r = [ordered]@{ focused = $false; flashed = $false; title = $null; hwnd = 0; method = $null; windows = 0 }
[W.N]::FreeConsole() | Out-Null
if ($AgentPid -gt 0 -and [W.N]::AttachConsole([uint32]$AgentPid)) {
  $sb = New-Object System.Text.StringBuilder 1024
  [W.N]::GetConsoleTitleW($sb, 1024) | Out-Null
  $r.title = $sb.ToString()
  [W.N]::FreeConsole() | Out-Null
}
$wins = New-Object System.Collections.ArrayList
$cb = [W.N+EnumProc]{ param($h, $l)
  $owner = [uint32]0
  [W.N]::GetWindowThreadProcessId($h, [ref]$owner) | Out-Null
  if ($owner -eq $HostPid -and [W.N]::IsWindowVisible($h)) {
    $t = New-Object System.Text.StringBuilder 512
    [W.N]::GetWindowTextW($h, $t, 512) | Out-Null
    [void]$wins.Add(@{ hwnd = $h; title = $t.ToString() })
  }
  return $true }
if ($HostPid -gt 0) { [W.N]::EnumWindows($cb, [IntPtr]::Zero) | Out-Null }
$r.windows = $wins.Count
$target = $null
if ($r.title) { $target = @($wins | Where-Object { $_.title -eq $r.title })[0] }
if (-not $target) { $target = @($wins | Where-Object { $_.title })[0] }
if ($target) {
  $h = [IntPtr]$target.hwnd
  $r.hwnd = [int64]$h
  if ([W.N]::IsIconic($h)) { [W.N]::ShowWindow($h, 9) | Out-Null }
  [W.N]::SetForegroundWindow($h) | Out-Null
  if ([W.N]::GetForegroundWindow() -eq $h) { $r.focused = $true; $r.method = 'plain' }
  else {
    [W.N]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero); [W.N]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
    [W.N]::SetForegroundWindow($h) | Out-Null
    if ([W.N]::GetForegroundWindow() -eq $h) { $r.focused = $true; $r.method = 'alt' }
  }
  $fi = New-Object W.N+FLASHWINFO
  $fi.cbSize = [Runtime.InteropServices.Marshal]::SizeOf($fi); $fi.hwnd = $h; $fi.dwFlags = 3 -bor 12; $fi.uCount = 3; $fi.dwTimeout = 0
  $r.flashed = [bool][W.N]::FlashWindowEx([ref]$fi)
}
$json = ConvertTo-Json -InputObject ([pscustomobject]$r) -Compress
if ($Out) { [IO.File]::WriteAllText($Out, $json, (New-Object Text.UTF8Encoding $false)) } else { Write-Output $json }
