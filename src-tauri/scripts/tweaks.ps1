# Frametime OS: Windows tweaks with full backup. Prints one JSON line.
param([string]$Action = 'status', [string]$Ids = '', [string]$Arg = '')
$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$Root = 'C:\Frametime'
$StateFile = Join-Path $Root 'state.json'
New-Item -ItemType Directory -Force -Path $Root | Out-Null
$script:Logs = New-Object System.Collections.ArrayList
function Log([string]$m) { [void]$script:Logs.Add($m); Add-Content -Path (Join-Path $Root 'log.txt') -Value "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] $m" -Encoding UTF8 }
function New-List { return ,(New-Object System.Collections.ArrayList) }

$MirrorKey = 'Registry::HKEY_LOCAL_MACHINE\SOFTWARE\Frametime'
function Read-StateFile([string]$f) {
    if (-not (Test-Path $f)) { return $null }
    try { return (Get-Content $f -Raw -Encoding UTF8 | ConvertFrom-Json) } catch { Log "state read failed ($f): $($_.Exception.Message)"; return $null }
}
function Load-State {
    $s = @{ Reg = (New-List); Tasks = (New-List); Irq = (New-List); Applied = (New-List); Power = $null; RestoreDate = ''; Cores = $null; Hib = $false; AffinityTask = $false; RestorePoint = $false; PendingReboot = ''; Saved = '' }
    $j = Read-StateFile $StateFile
    if ($null -eq $j) { $j = Read-StateFile "$StateFile.bak"; if ($null -ne $j) { Log 'state restored from state.json.bak' } }
    if ($null -ne $j) {
        foreach ($k in 'Reg', 'Tasks', 'Irq', 'Applied') { if ($j.$k) { foreach ($i in @($j.$k)) { [void]$s[$k].Add($i) } } }
        $s.Power = $j.Power
        $s.Hib = [bool]$j.Hib
        $s.AffinityTask = [bool]$j.AffinityTask
        $s.RestoreDate = [string]$j.RestoreDate
        $s.Cores = $j.Cores
        $s.PendingReboot = [string]$j.PendingReboot
    }
    # Second copy of the applied list lives in the registry, so a broken or missing state.json can't drop it.
    try {
        $m = (Get-ItemProperty -LiteralPath $MirrorKey -Name 'Applied' -ErrorAction Stop).Applied
        foreach ($id in @($m)) { if ($id -and -not ($s.Applied -contains [string]$id)) { [void]$s.Applied.Add([string]$id) } }
    } catch { }
    return $s
}
function Save-State {
    $State.Saved = (Get-Date).ToString('s')
    $json = $State | ConvertTo-Json -Depth 8
    $tmp = "$StateFile.tmp"
    try {
        [System.IO.File]::WriteAllText($tmp, $json, (New-Object System.Text.UTF8Encoding($false)))
        $null = (Get-Content $tmp -Raw -Encoding UTF8 | ConvertFrom-Json)
        if (Test-Path $StateFile) { Copy-Item $StateFile "$StateFile.bak" -Force }
        Move-Item $tmp $StateFile -Force
    } catch { Log "state save failed: $($_.Exception.Message)" }
    try {
        if (-not (Test-Path -LiteralPath $MirrorKey)) { New-Item -Path $MirrorKey -Force | Out-Null }
        New-ItemProperty -LiteralPath $MirrorKey -Name 'Applied' -PropertyType MultiString -Value ([string[]]@($State.Applied)) -Force | Out-Null
    } catch { Log "mirror save failed: $($_.Exception.Message)" }
}
function Mark-Reboot { $State.PendingReboot = (Get-Date).ToString('s') }
function Reboot-Pending {
    if (-not $State.PendingReboot) { return $false }
    try {
        $boot = (Get-CimInstance Win32_OperatingSystem -ErrorAction Stop).LastBootUpTime
        if ($boot -gt [datetime]$State.PendingReboot) { $State.PendingReboot = ''; Save-State; return $false }
    } catch { }
    return $true
}
$State = Load-State

# ---------------------------------------------------------------------------------------------
# Registry helpers with backup
# ---------------------------------------------------------------------------------------------
function Conv-Path([string]$p) {
    $p = $p -replace '^HKLM\\', 'Registry::HKEY_LOCAL_MACHINE\'
    $p = $p -replace '^HKCU\\', 'Registry::HKEY_CURRENT_USER\'
    return $p
}

$script:RegIndex = @{}
foreach ($r in $State.Reg) { $script:RegIndex["$($r.Path)|$($r.Name)"] = $true }
function Backup-Reg([string]$path, [string]$name) {
    $key = "$path|$name"
    if ($script:RegIndex.ContainsKey($key)) { return }
    $script:RegIndex[$key] = $true
    $existed = $false; $kind = $null; $val = $null
    try {
        $key = Get-Item -LiteralPath (Conv-Path $path) -ErrorAction Stop
        if ($key.GetValueNames() -contains $name) {
            $existed = $true
            $kind = $key.GetValueKind($name).ToString()
            $v = $key.GetValue($name, $null, 'DoNotExpandEnvironmentNames')
            if ($v -is [byte[]]) { $val = [Convert]::ToBase64String($v) }
            elseif ($v -is [string[]]) { $val = ($v -join "`n") }
            else { $val = $v }
        }
    } catch { }
    [void]$State.Reg.Add([pscustomobject]@{ Path = $path; Name = $name; Existed = $existed; Kind = $kind; Value = $val })
}

function Set-Reg([string]$path, [string]$name, [string]$type, $value) {
    Backup-Reg $path $name
    $pp = Conv-Path $path
    try {
        if (-not (Test-Path -LiteralPath $pp)) { New-Item -Path $pp -Force -ErrorAction Stop | Out-Null }
        New-ItemProperty -LiteralPath $pp -Name $name -PropertyType $type -Value $value -Force -ErrorAction Stop | Out-Null
    } catch {
        # Protected key (TrustedInstaller): nothing changed, so drop the backup entry instead of trying to revert it later.
        $last = $State.Reg.Count - 1
        if ($last -ge 0 -and $State.Reg[$last].Path -eq $path -and $State.Reg[$last].Name -eq $name) { $State.Reg.RemoveAt($last); $script:RegIndex.Remove("$path|$name") }
        Log "  ! $path\$name : $($_.Exception.Message)"
    }
}

function Get-RegValue([string]$path, [string]$name) {
    try { return (Get-ItemProperty -LiteralPath (Conv-Path $path) -Name $name -ErrorAction Stop).$name } catch { return $null }
}

function Set-SvcStart([string]$svc, [int]$start) {
    $p = "HKLM\SYSTEM\CurrentControlSet\Services\$svc"
    if (Test-Path -LiteralPath (Conv-Path $p)) { Set-Reg $p 'Start' 'DWord' $start; return $true }
    return $false
}

function Restore-AllReg {
    $n = 0
    for ($i = $State.Reg.Count - 1; $i -ge 0; $i--) {
        $r = $State.Reg[$i]; $pp = Conv-Path $r.Path
        try {
            if ($r.Existed) {
                if (-not (Test-Path -LiteralPath $pp)) { New-Item -Path $pp -Force | Out-Null }
                $v = $r.Value
                switch ($r.Kind) {
                    'Binary' { $v = [Convert]::FromBase64String([string]$r.Value) }
                    'MultiString' { $v = ([string]$r.Value) -split "`n" }
                    'DWord' { $v = [int64]$r.Value; if ($v -gt [int]::MaxValue) { $v = [int]($v - 4294967296) } else { $v = [int]$v } }
                    'QWord' { $v = [int64]$r.Value }
                }
                New-ItemProperty -LiteralPath $pp -Name $r.Name -PropertyType $r.Kind -Value $v -Force -ErrorAction Stop | Out-Null
            } else {
                Remove-ItemProperty -LiteralPath $pp -Name $r.Name -ErrorAction SilentlyContinue
            }
            $n++
        } catch { Log "  ! revert $($r.Path)\$($r.Name): $($_.Exception.Message)" }
    }
    $State.Reg.Clear()
    return $n
}

function Ensure-RestorePoint {
    $today = (Get-Date).ToString('yyyy-MM-dd')
    if ($State.RestoreDate -eq $today) { Log 'restore point already created today'; return }
    Log 'Создаю точку восстановления (может занять до минуты)...'
    try {
        Enable-ComputerRestore -Drive "$env:SystemDrive\" -ErrorAction SilentlyContinue
        New-ItemProperty -Path 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\SystemRestore' -Name 'SystemRestorePointCreationFrequency' -PropertyType DWord -Value 0 -Force | Out-Null
        Checkpoint-Computer -Description "Frametime $(Get-Date -Format 'dd.MM HH:mm')" -RestorePointType MODIFY_SETTINGS -ErrorAction Stop
        Log 'Точка восстановления создана.'
    } catch { Log "Точку восстановления создать не вышло: $($_.Exception.Message). Бэкап в state.json всё равно ведётся." }
    $State.RestoreDate = $today
}

function Apply-PowerPlan {
    $guid = '77777777-7777-7777-7777-777777777777'
    if (-not $State.Power) {
        $cur = (powercfg /getactivescheme) -join ' '
        if ($cur -match '([0-9a-f]{8}-[0-9a-f-]{27})') { $State.Power = $Matches[1] }
    }
    powercfg /delete $guid 2>$null | Out-Null
    powercfg /duplicatescheme e9a42b02-d5df-448d-aa00-03f14749eb61 $guid 2>$null | Out-Null
    if ($LASTEXITCODE -ne 0) { powercfg /duplicatescheme 8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c $guid | Out-Null }
    powercfg /changename $guid 'Frametime' 'Gaming, no power saving' | Out-Null
    powercfg /setacvalueindex $guid 2a737441-1930-4402-8d77-b2bebba308a3 48e6b7a6-50f5-4782-a5d4-53bb8f07e226 0
    powercfg /setacvalueindex $guid 501a4d13-42af-4429-9fd1-a8218c268e20 ee12f906-d277-404b-b6da-e5fa1a576df5 0
    powercfg /setacvalueindex $guid 0012ee47-9041-4b5d-9b77-535fba8b1442 6738e2c4-e8a5-4a42-b16a-e040e769756e 0
    powercfg /setacvalueindex $guid 238c9fa8-0aad-41ed-83f4-97be242c8f20 29f6c1db-86da-48c5-9fdb-f2b67b1f44da 0
    powercfg /setactive $guid
}

$Tweaks = @(
    @{ Id = 'power'; Rec = $true; Name = 'План питания Frametime'; Desc = 'Ultimate Performance без экономии USB, PCIe и дисков. ПК не засыпает.'; Do = { Apply-PowerPlan } }
    @{ Id = 'sched'; Rec = $true; Name = 'Планировщик и MMCSS'; Desc = 'Win32PrioritySeparation 0x26, MMCSS профиль Games на High, без троттлинга сети.'; Do = {
            Set-Reg 'HKLM\SYSTEM\CurrentControlSet\Control\PriorityControl' 'Win32PrioritySeparation' 'DWord' 38
            $mm = 'HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Multimedia\SystemProfile'
            Set-Reg $mm 'SystemResponsiveness' 'DWord' 10
            Set-Reg $mm 'NetworkThrottlingIndex' 'DWord' -1
            Set-Reg "$mm\Tasks\Games" 'GPU Priority' 'DWord' 8
            Set-Reg "$mm\Tasks\Games" 'Priority' 'DWord' 6
            Set-Reg "$mm\Tasks\Games" 'Scheduling Category' 'String' 'High'
            Set-Reg "$mm\Tasks\Games" 'SFIO Priority' 'String' 'High' } }
    @{ Id = 'cs2prio'; Rec = $true; Name = 'Высокий приоритет CS2'; Desc = 'cs2.exe всегда стартует с высоким приоритетом CPU.'; Do = {
            Set-Reg 'HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Image File Execution Options\cs2.exe\PerfOptions' 'CpuPriorityClass' 'DWord' 3 } }
    @{ Id = 'dvr'; Rec = $true; Name = 'Выключить Game DVR, включить игровой режим'; Desc = 'Фоновая запись выключена, Game Mode включён.'; Do = {
            Set-Reg 'HKCU\System\GameConfigStore' 'GameDVR_Enabled' 'DWord' 0
            Set-Reg 'HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\GameDVR' 'AppCaptureEnabled' 'DWord' 0
            Set-Reg 'HKLM\SOFTWARE\Policies\Microsoft\Windows\GameDVR' 'AllowGameDVR' 'DWord' 0
            Set-Reg 'HKCU\SOFTWARE\Microsoft\GameBar' 'AutoGameModeEnabled' 'DWord' 1
            Set-Reg 'HKCU\SOFTWARE\Microsoft\GameBar' 'AllowAutoGameMode' 'DWord' 1
            Set-Reg 'HKCU\SOFTWARE\Microsoft\GameBar' 'UseNexusForGameBarEnabled' 'DWord' 0 } }
    @{ Id = 'mouse'; Rec = $true; Name = 'Выключить акселерацию мыши'; Desc = '"Повышенная точность указателя" выкл.'; Do = {
            Set-Reg 'HKCU\Control Panel\Mouse' 'MouseSpeed' 'String' '0'
            Set-Reg 'HKCU\Control Panel\Mouse' 'MouseThreshold1' 'String' '0'
            Set-Reg 'HKCU\Control Panel\Mouse' 'MouseThreshold2' 'String' '0' } }
    @{ Id = 'sticky'; Rec = $true; Name = 'Выключить залипание клавиш'; Desc = 'Shift x5 в игре больше не выкидывает окно.'; Do = {
            Set-Reg 'HKCU\Control Panel\Accessibility\StickyKeys' 'Flags' 'String' '506'
            Set-Reg 'HKCU\Control Panel\Accessibility\Keyboard Response' 'Flags' 'String' '122'
            Set-Reg 'HKCU\Control Panel\Accessibility\ToggleKeys' 'Flags' 'String' '58' } }
    @{ Id = 'menus'; Rec = $true; Name = 'Без задержек меню и автозагрузки'; Desc = 'MenuShowDelay 0, автозагрузка без искусственной паузы.'; Do = {
            Set-Reg 'HKCU\Control Panel\Desktop' 'MenuShowDelay' 'String' '0'
            Set-Reg 'HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer\Serialize' 'StartupDelayInMSec' 'DWord' 0 } }
    @{ Id = 'telemetry'; Rec = $true; Name = 'Телеметрия, реклама, советы'; Desc = 'Политики телеметрии, рекламный ID, советы в пуске, фоновые UWP-приложения, задачи CEIP.'; Do = {
            Set-Reg 'HKLM\SOFTWARE\Policies\Microsoft\Windows\DataCollection' 'AllowTelemetry' 'DWord' 0
            Set-Reg 'HKLM\SOFTWARE\Policies\Microsoft\Windows\DataCollection' 'DoNotShowFeedbackNotifications' 'DWord' 1
            Set-Reg 'HKLM\SOFTWARE\Policies\Microsoft\Windows\AdvertisingInfo' 'DisabledByGroupPolicy' 'DWord' 1
            Set-Reg 'HKLM\SOFTWARE\Policies\Microsoft\Windows\CloudContent' 'DisableWindowsConsumerFeatures' 'DWord' 1
            Set-Reg 'HKLM\SOFTWARE\Policies\Microsoft\Windows\AppPrivacy' 'LetAppsRunInBackground' 'DWord' 2
            Set-Reg 'HKLM\SOFTWARE\Policies\Microsoft\Windows\DeliveryOptimization' 'DODownloadMode' 'DWord' 0
            $cdm = 'HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\ContentDeliveryManager'
            foreach ($v in 'SubscribedContent-338388Enabled', 'SubscribedContent-338389Enabled', 'SubscribedContent-353694Enabled', 'SystemPaneSuggestionsEnabled', 'SilentInstalledAppsEnabled') { Set-Reg $cdm $v 'DWord' 0 }
            foreach ($t in '\Microsoft\Windows\Application Experience\Microsoft Compatibility Appraiser', '\Microsoft\Windows\Application Experience\ProgramDataUpdater', '\Microsoft\Windows\Customer Experience Improvement Program\Consolidator', '\Microsoft\Windows\Customer Experience Improvement Program\UsbCeip', '\Microsoft\Windows\DiskDiagnostic\Microsoft-Windows-DiskDiagnosticDataCollector') {
                schtasks /Change /TN $t /Disable 2>$null | Out-Null
                if ($LASTEXITCODE -eq 0 -and -not ($State.Tasks -contains $t)) { [void]$State.Tasks.Add($t) }
            } } }
    @{ Id = 'vbs'; Rec = $false; Name = 'Выключить изоляцию ядра (VBS / Memory Integrity)'; Desc = '+FPS на Win11. Снижает защиту от уязвимых драйверов. TPM и Secure Boot не трогает.'; Do = {
            Set-Reg 'HKLM\SYSTEM\CurrentControlSet\Control\DeviceGuard' 'EnableVirtualizationBasedSecurity' 'DWord' 0
            Set-Reg 'HKLM\SYSTEM\CurrentControlSet\Control\DeviceGuard\Scenarios\HypervisorEnforcedCodeIntegrity' 'Enabled' 'DWord' 0 } }
    @{ Id = 'hags'; Rec = $false; Name = 'Включить HAGS'; Desc = 'Аппаратное планирование GPU. Нужно для Frame Generation на RTX 40/50.'; Do = {
            Set-Reg 'HKLM\SYSTEM\CurrentControlSet\Control\GraphicsDrivers' 'HwSchMode' 'DWord' 2 } }
    @{ Id = 'timer'; Rec = $false; Name = 'Глобальный таймер (Win11)'; Desc = 'GlobalTimerResolutionRequests = 1: запрос точного таймера от одной программы действует на всю систему, как в Win10.'; Do = {
            if ($Specs.Build -ge 22000) { Set-Reg 'HKLM\SYSTEM\CurrentControlSet\Control\Session Manager\kernel' 'GlobalTimerResolutionRequests' 'DWord' 1 } } }
    @{ Id = 'hib'; Rec = $false; Name = 'Выключить гибернацию и быстрый запуск'; Desc = 'Освобождает место на диске (hiberfil.sys), чистый старт каждый раз.'; Do = {
            powercfg /h off; $State.Hib = $true
            Set-Reg 'HKLM\SYSTEM\CurrentControlSet\Control\Session Manager\Power' 'HiberbootEnabled' 'DWord' 0 } }
    @{ Id = 'wudrv'; Rec = $false; Name = 'Windows Update не ставит драйверы'; Desc = 'Чтобы не перезатирал твой драйвер NVIDIA и чипсета.'; Do = {
            Set-Reg 'HKLM\SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate' 'ExcludeWUDriversInQualityUpdate' 'DWord' 1
            Set-Reg 'HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\DriverSearching' 'SearchOrderConfig' 'DWord' 0 } }
    @{ Id = 'visual'; Rec = $false; Name = 'Без анимаций и прозрачности'; Desc = 'Окна открываются мгновенно.'; Do = {
            Set-Reg 'HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\Themes\Personalize' 'EnableTransparency' 'DWord' 0
            Set-Reg 'HKCU\Control Panel\Desktop\WindowMetrics' 'MinAnimate' 'String' '0'
            Set-Reg 'HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer\Advanced' 'TaskbarAnimations' 'DWord' 0
            Set-Reg 'HKCU\SOFTWARE\Microsoft\Windows\DWM' 'EnableAeroPeek' 'DWord' 0 } }
)

$SvcGroups = @(
    @{ Id = 'svc-telemetry'; Rec = $true; Name = 'Телеметрия и диагностика'; Warn = 'Перестанет работать встроенное средство устранения неполадок.'; Svcs = @('DiagTrack', 'dmwappushservice', 'diagsvc', 'DPS', 'WdiServiceHost', 'WdiSystemHost', 'WerSvc', 'PcaSvc', 'TroubleshootingSvc', 'diagnosticshub.standardcollector.service') }
    @{ Id = 'svc-junk'; Rec = $true; Name = 'Почти никому не нужное'; Warn = 'Карты офлайн, геолокация, демо-режим, факс, удалённый реестр, DLNA-поиск, родительский контроль, IPv6-туннели.'; Svcs = @('MapsBroker', 'lfsvc', 'RetailDemo', 'Fax', 'WMPNetworkSvc', 'TrkWks', 'RemoteRegistry', 'wisvc', 'WpcMonSvc', 'PhoneSvc', 'SEMgrSvc', 'shpamsvc', 'iphlpsvc', 'lmhosts', 'SSDPSRV', 'upnphost', 'AJRouter', 'ALG', 'NetTcpPortSharing') }
    @{ Id = 'svc-sync'; Rec = $true; Name = 'Синхронизация почты и контактов (UWP)'; Warn = 'Не будут синхронизироваться встроенные Почта, Календарь, Люди.'; Svcs = @('OneSyncSvc', 'PimIndexMaintenanceSvc', 'UnistoreSvc', 'UserDataSvc', 'MessagingService') }
    @{ Id = 'svc-edge'; Rec = $true; Name = 'Фоновые обновления Edge'; Warn = 'Edge будет обновляться только когда открыт.'; Svcs = @('edgeupdate', 'edgeupdatem', 'MicrosoftEdgeElevationService') }
    @{ Id = 'svc-sysmain'; Rec = $true; Name = 'SysMain (Superfetch)'; Warn = 'На NVMe SSD не нужен. На HDD лучше оставить.'; Svcs = @('SysMain') }
    @{ Id = 'svc-search'; Rec = $false; Name = 'Индексация поиска'; Warn = 'Поиск файлов в пуске станет медленнее. Поиск приложений работает.'; Svcs = @('WSearch') }
    @{ Id = 'svc-print'; Rec = $false; Name = 'Печать'; Warn = 'Принтер работать не будет.'; Svcs = @('Spooler', 'PrintNotify') }
    @{ Id = 'svc-bt'; Rec = $false; Name = 'Bluetooth'; Warn = 'Bluetooth наушники и геймпады работать не будут.'; Svcs = @('bthserv', 'BTAGService', 'BthAvctpSvc') }
    @{ Id = 'svc-rdp'; Rec = $false; Name = 'Удалённый рабочий стол'; Warn = 'Нельзя будет подключиться к этому ПК по RDP.'; Svcs = @('TermService', 'SessionEnv', 'UmRdpService') }
    @{ Id = 'svc-sensors'; Rec = $false; Name = 'Датчики, биометрия, смарт-карты, сканеры'; Warn = 'Отпечаток и лицо в Windows Hello, смарт-карты, сканеры перестанут работать.'; Svcs = @('SensorService', 'SensrSvc', 'SensorDataService', 'WbioSrvc', 'SCardSvr', 'ScDeviceEnum', 'stisvc') }
    @{ Id = 'svc-xbox'; Rec = $false; Name = 'Службы Xbox'; Warn = 'Xbox app, Game Pass и проводной геймпад Xbox (XboxGipSvc) перестанут работать.'; Svcs = @('XblAuthManager', 'XblGameSave', 'XboxNetApiSvc', 'XboxGipSvc') }
)

$BgTweaks = @(
    @{ Id = 'bg-split'; Rec = $true; Name = 'Объединить svchost (главное: минус 40-70 процессов)'; Warn = 'Службы делят процессы, как в Win10 на 3 ГБ ОЗУ и в Atlas. Падение одной службы может уронить соседей в группе. Xbox исключён.'; Do = {
            $n = 0
            Get-ChildItem 'HKLM:\SYSTEM\CurrentControlSet\Services' | Where-Object { $_.PSChildName -notmatch 'Xbl|Xbox' } | ForEach-Object {
                $p = Get-ItemProperty -LiteralPath $_.PSPath -ErrorAction SilentlyContinue
                if ($null -ne $p.Start -and ([string]$p.ImagePath) -match 'svchost') {
                    Set-Reg ("HKLM\SYSTEM\CurrentControlSet\Services\" + $_.PSChildName) 'SvcHostSplitDisable' 'DWord' 1; $n++
                }
            }
            Log "  svchost: объединено $n служб" } }
    @{ Id = 'bg-widgets'; Rec = $true; Name = 'Выключить виджеты (Win11)'; Warn = ''; Do = {
            Set-Reg 'HKLM\SOFTWARE\Policies\Microsoft\Dsh' 'AllowNewsAndInterests' 'DWord' 0
            Set-Reg 'HKLM\SOFTWARE\Policies\Microsoft\Windows\Windows Feeds' 'EnableFeeds' 'DWord' 0 } }
    @{ Id = 'bg-copilot'; Rec = $true; Name = 'Выключить Copilot'; Warn = ''; Do = {
            Set-Reg 'HKCU\SOFTWARE\Policies\Microsoft\Windows\WindowsCopilot' 'TurnOffWindowsCopilot' 'DWord' 1
            Set-Reg 'HKLM\SOFTWARE\Policies\Microsoft\Windows\WindowsCopilot' 'TurnOffWindowsCopilot' 'DWord' 1 } }
    @{ Id = 'bg-edge'; Rec = $true; Name = 'Edge не висит в фоне'; Warn = 'Startup Boost и фоновый режим Edge выключены.'; Do = {
            Set-Reg 'HKLM\SOFTWARE\Policies\Microsoft\Edge' 'StartupBoostEnabled' 'DWord' 0
            Set-Reg 'HKLM\SOFTWARE\Policies\Microsoft\Edge' 'BackgroundModeEnabled' 'DWord' 0 } }
    @{ Id = 'bg-bing'; Rec = $true; Name = 'Без Bing в поиске пуска'; Warn = ''; Do = {
            Set-Reg 'HKCU\SOFTWARE\Policies\Microsoft\Windows\Explorer' 'DisableSearchBoxSuggestions' 'DWord' 1
            Set-Reg 'HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\Search' 'BingSearchEnabled' 'DWord' 0 } }
    @{ Id = 'bg-apps'; Rec = $true; Name = 'Запретить фоновые UWP-приложения'; Warn = 'Уведомления от UWP-приложений (не Discord/Telegram desktop) могут приходить с задержкой.'; Do = {
            Set-Reg 'HKLM\SOFTWARE\Policies\Microsoft\Windows\AppPrivacy' 'LetAppsRunInBackground' 'DWord' 2 } }
)


# ---------- cores ----------
function Load-CoreTypes {
    Add-Type -IgnoreWarnings -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
public class CoreInfo { public ulong Mask; public int Eff; public int Group; }
public class L3Info { public ulong Mask; public long SizeKB; public int Group; }

// Reads the real CPU topology: which logical CPUs form each physical core (with its
// efficiency class, P vs E on Intel) and which cores share each L3 cache (one L3 = one CCD on AMD).
public static class Topo {
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool GetLogicalProcessorInformationEx(int relation, IntPtr buffer, ref int length);

    public static CoreInfo[] Cores = new CoreInfo[0];
    public static L3Info[] L3 = new L3Info[0];

    public static void Read() {
        int len = 0;
        GetLogicalProcessorInformationEx(0xFFFF, IntPtr.Zero, ref len);
        if (len <= 0) throw new Exception("GetLogicalProcessorInformationEx: no data");
        IntPtr buf = Marshal.AllocHGlobal(len);
        try {
            if (!GetLogicalProcessorInformationEx(0xFFFF, buf, ref len))
                throw new Exception("GetLogicalProcessorInformationEx failed: " + Marshal.GetLastWin32Error());
            var cores = new System.Collections.Generic.List<CoreInfo>();
            var l3 = new System.Collections.Generic.List<L3Info>();
            int off = 0;
            while (off < len) {
                IntPtr p = new IntPtr(buf.ToInt64() + off);
                int rel = Marshal.ReadInt32(p, 0);
                int size = Marshal.ReadInt32(p, 4);
                if (rel == 0) {
                    // PROCESSOR_RELATIONSHIP: Flags@8, EfficiencyClass@9, GroupMask[0] @32 (Mask) / @40 (Group)
                    CoreInfo c = new CoreInfo();
                    c.Eff = Marshal.ReadByte(p, 9);
                    c.Mask = (ulong)Marshal.ReadInt64(p, 32);
                    c.Group = Marshal.ReadInt16(p, 40);
                    cores.Add(c);
                } else if (rel == 2 && Marshal.ReadByte(p, 8) == 3) {
                    // CACHE_RELATIONSHIP: Level@8, CacheSize@12, GroupMask @40 (Mask) / @48 (Group)
                    L3Info l = new L3Info();
                    l.SizeKB = (long)(uint)Marshal.ReadInt32(p, 12) / 1024;
                    l.Mask = (ulong)Marshal.ReadInt64(p, 40);
                    l.Group = Marshal.ReadInt16(p, 48);
                    l3.Add(l);
                }
                if (size <= 0) break;
                off += size;
            }
            Cores = cores.ToArray();
            L3 = l3.ToArray();
        } finally { Marshal.FreeHGlobal(buf); }
    }
}

public static class SyncBench {
    [DllImport("kernel32.dll")] static extern IntPtr GetCurrentThread();
    [DllImport("kernel32.dll")] static extern UIntPtr SetThreadAffinityMask(IntPtr h, UIntPtr mask);
    public static ulong Sink;
    public static double[] Run(int[] logical, int ms, int passes) {
        double[] best = new double[logical.Length];
        UIntPtr old = SetThreadAffinityMask(GetCurrentThread(), new UIntPtr(1UL << logical[0]));
        Thread.CurrentThread.Priority = ThreadPriority.Highest;
        Spin(400);
        for (int p = 0; p < passes; p++) {
            for (int i = 0; i < logical.Length; i++) {
                SetThreadAffinityMask(GetCurrentThread(), new UIntPtr(1UL << logical[i]));
                Thread.Sleep(40); Spin(150);
                double s = Spin(ms);
                if (s > best[i]) best[i] = s;
            }
        }
        SetThreadAffinityMask(GetCurrentThread(), old);
        return best;
    }
    static double Spin(int ms) {
        Stopwatch sw = Stopwatch.StartNew(); ulong x = 88172645463325252UL; long n = 0;
        while (sw.ElapsedMilliseconds < ms) { for (int k = 0; k < 8192; k++) { x ^= x << 13; x ^= x >> 7; x ^= x << 17; x *= 0x2545F4914F6CDD1DUL; } n++; }
        Sink ^= x; return n * 8192.0 / sw.Elapsed.TotalSeconds;
    }
}
'@
}
function Bits-Of([uint64]$m) { $r = @(); for ($i = 0; $i -lt 64; $i++) { if ((($m -shr $i) -band 1) -eq 1) { $r += $i } }; return , $r }
function Get-CoreInfo {
    [Topo]::Read()
    $cores = @([Topo]::Cores | Where-Object { $_.Group -eq 0 } | Sort-Object { (Bits-Of $_.Mask)[0] })
    $l3 = @([Topo]::L3 | Where-Object { $_.Group -eq 0 } | Sort-Object { (Bits-Of $_.Mask)[0] })
    $effs = @($cores | ForEach-Object { $_.Eff } | Sort-Object -Unique)
    $hybrid = $effs.Count -gt 1
    $maxEff = ($effs | Measure-Object -Maximum).Maximum
    $list = New-List
    for ($i = 0; $i -lt $cores.Count; $i++) {
        $c = $cores[$i]; $ccd = 0
        for ($j = 0; $j -lt $l3.Count; $j++) { if (($l3[$j].Mask -band $c.Mask) -ne 0) { $ccd = $j; break } }
        [void]$list.Add([ordered]@{ index = $i; logical = (Bits-Of $c.Mask); ccd = $ccd; kind = $(if ($hybrid) { if ($c.Eff -eq $maxEff) { 'P' } else { 'E' } } else { '' }) })
    }
    $ccds = @($l3 | ForEach-Object { [ordered]@{ l3mb = [math]::Round($_.SizeKB / 1024) } })
    return [ordered]@{ cores = @($list); ccds = $ccds; hybrid = $hybrid }
}
function Mask-Of($logicalList) { [uint64]$m = 0; foreach ($l in $logicalList) { $m = $m -bor ([uint64]1 -shl $l) }; return $m }

function Set-IrqAffinity($instanceId, [uint64]$mask) {
    $base = "HKLM\SYSTEM\CurrentControlSet\Enum\$instanceId\Device Parameters\Interrupt Management\Affinity Policy"
    $bytes = [BitConverter]::GetBytes($mask)
    $len = 8; while ($len -gt 1 -and $bytes[$len - 1] -eq 0) { $len-- }
    $trim = New-Object byte[] $len; [Array]::Copy($bytes, $trim, $len)
    Set-Reg $base 'DevicePolicy' 'DWord' 4
    Set-Reg $base 'AssignmentSetOverride' 'Binary' $trim
    if (-not ($State.Irq -contains $instanceId)) { [void]$State.Irq.Add($instanceId) }
}

function Install-AffinityWatcher([string[]]$exes, [uint64]$mask) {
    $list = ($exes | ForEach-Object { "'" + ($_ -replace '\.exe$', '') + "'" }) -join ','
    $script = @"
# Frametime game affinity watcher. Generated $(Get-Date -Format 'yyyy-MM-dd HH:mm')
`$names = @($list)
`$mask = [IntPtr][int64]$mask
while (`$true) {
    foreach (`$n in `$names) {
        Get-Process -Name `$n -ErrorAction SilentlyContinue | ForEach-Object {
            try {
                if (`$_.ProcessorAffinity -ne `$mask) { `$_.ProcessorAffinity = `$mask }
                if (`$_.PriorityClass -ne 'High') { `$_.PriorityClass = 'High' }
            } catch { }
        }
    }
    Start-Sleep -Seconds 5
}
"@
    $path = Join-Path $Root 'game-affinity.ps1'
    Set-Content -Path $path -Value $script -Encoding UTF8
    $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$path`""
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
    $principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -RunLevel Highest -LogonType Interactive
    $settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    Register-ScheduledTask -TaskName 'Frametime Game Affinity' -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
    Start-ScheduledTask -TaskName 'Frametime Game Affinity'
    $State.AffinityTask = $true
}

function Remove-AffinityWatcher {
    Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -match 'game-affinity\.ps1' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Unregister-ScheduledTask -TaskName 'Frametime Game Affinity' -Confirm:$false -ErrorAction SilentlyContinue
    $State.AffinityTask = $false
}


$Specs = @{ Build = [int](Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion').CurrentBuild }
$all = @{}
foreach ($t in $Tweaks) { $all[$t.Id] = $t.Do }
foreach ($b in $BgTweaks) { $all[$b.Id] = $b.Do }
foreach ($g in $SvcGroups) { $svcs = $g.Svcs; $all[$g.Id] = [scriptblock]::Create("foreach (`$x in @('" + ($svcs -join "','") + "')) { [void](Set-SvcStart `$x 4) }") }

$ok = New-List
$script:Extra = $null
switch ($Action) {
    'restore' { Ensure-RestorePoint; Save-State }
    'status' {
        # If state got lost but svchost services are still merged in the registry, show the tweak as applied.
        if (-not ($State.Applied -contains 'bg-split')) {
            $n = 0
            Get-ChildItem 'HKLM:\SYSTEM\CurrentControlSet\Services' -ErrorAction SilentlyContinue | ForEach-Object {
                if ((Get-ItemProperty -LiteralPath $_.PSPath -Name 'SvcHostSplitDisable' -ErrorAction SilentlyContinue).SvcHostSplitDisable -eq 1) { $n++ }
            }
            if ($n -ge 20) { [void]$State.Applied.Add('bg-split'); Log "status: svchost merge found in registry ($n services)"; Save-State }
        }
    }
    'cores-info' { Load-CoreTypes; $info = Get-CoreInfo; $info.saved = $State.Cores; $info.task = $State.AffinityTask; $script:Extra = $info }
    'cores-bench' {
        Load-CoreTypes; $info = Get-CoreInfo
        $first = [int[]]@($info.cores | ForEach-Object { $_.logical[0] })
        $script:Extra = [ordered]@{ scores = @([SyncBench]::Run($first, 600, 3) | ForEach-Object { [math]::Round($_ / 1e6, 2) }) }
    }
    'cores-apply' {
        $a = [System.Text.Encoding]::UTF8.GetString([byte[]]@(for ($i = 0; $i -lt $Arg.Length; $i += 2) { [Convert]::ToByte($Arg.Substring($i, 2), 16) })) | ConvertFrom-Json
        Ensure-RestorePoint
        if ($a.gpu.Count -gt 0) {
            $m = Mask-Of @($a.gpu)
            Get-PnpDevice -Class Display -PresentOnly | Where-Object { $_.InstanceId -like 'PCI\*' } | ForEach-Object { Set-IrqAffinity $_.InstanceId $m; Log "gpu irq -> $($a.gpu -join ',') $($_.FriendlyName)" }
        }
        if ($a.usb.Count -gt 0) {
            $m = Mask-Of @($a.usb)
            Get-PnpDevice -Class USB -PresentOnly | Where-Object { $_.InstanceId -like 'PCI\*' } | ForEach-Object { Set-IrqAffinity $_.InstanceId $m; Log "usb irq -> $($a.usb -join ',') $($_.FriendlyName)" }
        }
        $exes = @($a.exes | Where-Object { $_ -match '^[A-Za-z0-9_.\- ]+$' })
        if ($a.game.Count -gt 0 -and $exes.Count -gt 0) { Install-AffinityWatcher $exes (Mask-Of @($a.game)); Log "game $($exes -join ',') -> $($a.game -join ',')" }
        else { Remove-AffinityWatcher }
        $State.Cores = $a
        Mark-Reboot
        Save-State
    }
    'cores-reset' {
        Remove-AffinityWatcher
        foreach ($id in @($State.Irq)) { Remove-Item -LiteralPath (Conv-Path "HKLM\SYSTEM\CurrentControlSet\Enum\$id\Device Parameters\Interrupt Management\Affinity Policy") -Recurse -Force -ErrorAction SilentlyContinue }
        $State.Irq.Clear()
        $keep = New-List; foreach ($r in $State.Reg) { if ($r.Path -notlike '*Affinity Policy') { [void]$keep.Add($r) } }
        $State.Reg = $keep; $State.Cores = $null
        Mark-Reboot
        Save-State
        Log 'cores reset'
    }

    'apply' {
        $want = @($Ids -split ',' | Where-Object { $_ })
        foreach ($id in $want) {
            if (-not $all.ContainsKey($id)) { Log "unknown tweak $id"; continue }
            try { & $all[$id]; [void]$ok.Add($id); if (-not ($State.Applied -contains $id)) { [void]$State.Applied.Add($id) } ; Log "applied $id" }
            catch { Log "failed $id : $($_.Exception.Message)" }
        }
        if ($ok.Count) { Mark-Reboot }
        Save-State
    }
    'revert' {
        Remove-AffinityWatcher
        $n = Restore-AllReg
        foreach ($t in @($State.Tasks)) { schtasks /Change /TN $t /Enable 2>$null | Out-Null }
        $State.Tasks.Clear(); $State.Irq.Clear(); $State.Applied.Clear(); $State.Cores = $null
        if ($State.Power) { powercfg /setactive $State.Power | Out-Null; $State.Power = $null }
        powercfg /delete 77777777-7777-7777-7777-777777777777 2>$null | Out-Null
        if ($State.Hib) { powercfg /h on | Out-Null; $State.Hib = $false }
        Mark-Reboot
        Save-State
        Log "reverted $n values"
    }
}
[ordered]@{
    ok = @($ok)
    applied = @($State.Applied)
    regCount = $State.Reg.Count
    tasks = $State.Tasks.Count
    power = $State.Power
    logs = @($script:Logs)
    restoreDate = $State.RestoreDate
    pendingReboot = (Reboot-Pending)
    cores = $State.Cores
    extra = $script:Extra
} | ConvertTo-Json -Depth 8 -Compress
