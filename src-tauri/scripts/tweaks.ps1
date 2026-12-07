# Frametime OS: Windows tweaks with full backup. Prints one JSON line.
param([string]$Action = 'status', [string]$Ids = '')
$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$Root = 'C:\Frametime'
$StateFile = Join-Path $Root 'state.json'
New-Item -ItemType Directory -Force -Path $Root | Out-Null
$script:Logs = New-Object System.Collections.ArrayList
function Log([string]$m) { [void]$script:Logs.Add($m); Add-Content -Path (Join-Path $Root 'log.txt') -Value "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] $m" -Encoding UTF8 }
function New-List { return (New-Object System.Collections.ArrayList) }

function Load-State {
    $s = @{ Reg = (New-List); Tasks = (New-List); Irq = (New-List); Applied = (New-List); Power = $null; Hib = $false; AffinityTask = $false; RestorePoint = $false }
    if (Test-Path $StateFile) {
        try {
            $j = Get-Content $StateFile -Raw -Encoding UTF8 | ConvertFrom-Json
            foreach ($k in 'Reg', 'Tasks', 'Irq', 'Applied') { if ($j.$k) { foreach ($i in @($j.$k)) { [void]$s[$k].Add($i) } } }
            $s.Power = $j.Power
            $s.Hib = [bool]$j.Hib
            $s.AffinityTask = [bool]$j.AffinityTask
        } catch { }
    }
    return $s
}
function Save-State { $State | ConvertTo-Json -Depth 6 | Set-Content -Path $StateFile -Encoding UTF8 }
$State = Load-State

# ---------------------------------------------------------------------------------------------
# Registry helpers with backup
# ---------------------------------------------------------------------------------------------
function Conv-Path([string]$p) {
    $p = $p -replace '^HKLM\\', 'Registry::HKEY_LOCAL_MACHINE\'
    $p = $p -replace '^HKCU\\', 'Registry::HKEY_CURRENT_USER\'
    return $p
}

function Backup-Reg([string]$path, [string]$name) {
    foreach ($r in $State.Reg) { if ($r.Path -eq $path -and $r.Name -eq $name) { return } }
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
    } catch { Log "  ! $path\$name : $($_.Exception.Message)" }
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
    if ($script:RestoreDone) { return }
    Log 'Создаю точку восстановления (может занять до минуты)...'
    try {
        Enable-ComputerRestore -Drive "$env:SystemDrive\" -ErrorAction SilentlyContinue
        New-ItemProperty -Path 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\SystemRestore' -Name 'SystemRestorePointCreationFrequency' -PropertyType DWord -Value 0 -Force | Out-Null
        Checkpoint-Computer -Description "Frametime $(Get-Date -Format 'dd.MM HH:mm')" -RestorePointType MODIFY_SETTINGS -ErrorAction Stop
        Log 'Точка восстановления создана.'
    } catch { Log "Точку восстановления создать не вышло: $($_.Exception.Message). Бэкап в state.json всё равно ведётся." }
    $script:RestoreDone = $true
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


$Specs = @{ Build = [int](Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion').CurrentBuild }
$all = @{}
foreach ($t in $Tweaks) { $all[$t.Id] = $t.Do }
foreach ($b in $BgTweaks) { $all[$b.Id] = $b.Do }
foreach ($g in $SvcGroups) { $svcs = $g.Svcs; $all[$g.Id] = [scriptblock]::Create("foreach (`$x in @('" + ($svcs -join "','") + "')) { [void](Set-SvcStart `$x 4) }") }

$ok = New-List
switch ($Action) {
    'apply' {
        $want = @($Ids -split ',' | Where-Object { $_ })
        if ($want.Count -gt 0) { Ensure-RestorePoint }
        foreach ($id in $want) {
            if (-not $all.ContainsKey($id)) { Log "unknown tweak $id"; continue }
            try { & $all[$id]; [void]$ok.Add($id); if (-not ($State.Applied -contains $id)) { [void]$State.Applied.Add($id) } ; Log "applied $id" }
            catch { Log "failed $id : $($_.Exception.Message)" }
        }
        Save-State
    }
    'revert' {
        $n = Restore-AllReg
        foreach ($t in @($State.Tasks)) { schtasks /Change /TN $t /Enable 2>$null | Out-Null }
        $State.Tasks.Clear(); $State.Irq.Clear(); $State.Applied.Clear()
        if ($State.Power) { powercfg /setactive $State.Power | Out-Null; $State.Power = $null }
        powercfg /delete 77777777-7777-7777-7777-777777777777 2>$null | Out-Null
        if ($State.Hib) { powercfg /h on | Out-Null; $State.Hib = $false }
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
} | ConvertTo-Json -Depth 4 -Compress
