# (D-31) 모델 서버 Windows 쪽 준비 — 관리자 PowerShell에서 실행.
#   powershell -ExecutionPolicy Bypass -File infra\model-server\windows_setup.ps1 [-Distro Ubuntu]
#
# 하는 일(여러 번 실행해도 같음):
#   1. WSL 버전 확인 (systemd는 Microsoft Store판 WSL 0.67.6 이상)
#   2. 전원: 절전·최대 절전 끔(전원 연결 시)
#   3. 작업 스케줄러 "PoseGood-WSL-Keepalive": 부팅 때 로그인 없이 우분투를 깨워 계속 켜 둠
#      → WSL 안 systemd가 Docker를 띄우고, Docker가 추론 컨테이너(restart: unless-stopped)를 띄운다.
# Windows 업데이트로 재부팅돼도 로그인 없이 다시 올라오게 하는 것이 목적(DB PC 멈춤 문제와 같은 일을 막음).
param([string]$Distro = "Ubuntu")
$ErrorActionPreference = "Stop"

function Ok($m)   { Write-Host "  OK   $m" -ForegroundColor Green }
function Warn($m) { Write-Host "  주의 $m" -ForegroundColor Yellow }

if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
        [Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw "관리자 PowerShell에서 실행하세요."
}

Write-Host "`n== 1. WSL 버전"
$ver = (wsl.exe --version 2>$null) -join "`n"
if (-not $ver) { Warn "'wsl --version'이 안 됨 — 옛 WSL. 'wsl --update'로 Store판 WSL을 설치한 뒤 다시 실행"; exit 1 }
Write-Host $ver
$distros = (wsl.exe -l -q) -replace "`0", "" | Where-Object { $_ -ne "" }
if ($distros -notcontains $Distro) { throw "배포판 '$Distro' 없음 — 'wsl -l -v'로 이름 확인 후 -Distro로 지정" }
Ok "배포판 $Distro"

Write-Host "`n== 2. 전원 (전원 연결 시 절전 안 함)"
powercfg /change standby-timeout-ac 0
powercfg /change hibernate-timeout-ac 0
powercfg /change monitor-timeout-ac 10
Ok "절전·최대 절전 0(안 함), 모니터만 10분 뒤 끔"

Write-Host "`n== 3. 부팅 때 WSL 깨우기 (작업 스케줄러)"
$name = "PoseGood-WSL-Keepalive"
$user = "$env:USERDOMAIN\$env:USERNAME"
Write-Host "  로그인하지 않아도 돌도록 이 계정($user)의 Windows 비밀번호가 필요합니다(작업 스케줄러에만 저장)."
$cred = Get-Credential -UserName $user -Message "작업 스케줄러에 등록할 Windows 계정 비밀번호"
$action = New-ScheduledTaskAction -Execute "wsl.exe" -Argument "-d $Distro -u root -- /bin/sh -c `"exec sleep infinity`""
$trigger = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -StartWhenAvailable
if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName $name -Confirm:$false
}
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings `
    -User $user -Password $cred.GetNetworkCredential().Password -RunLevel Highest | Out-Null
Start-ScheduledTask -TaskName $name
Start-Sleep -Seconds 5
$state = (Get-ScheduledTask -TaskName $name).State
Ok "작업 '$name' 등록·시작 (상태: $state)"

Write-Host "`n다음: 우분투에서 'bash infra/model-server/setup_wsl.sh check' → 'up'"
Write-Host "재부팅 시험: Windows를 다시 시작하고 로그인하지 않은 채 메인 서버에서 컨슈머 그룹을 보면 된다(README 5장)."
