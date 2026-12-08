# Frametime OS: measurements and one-shot tools (latency, timer, cleanup, standby purge, PresentMon). Prints one JSON line.
param([string]$Action = '', [string]$Arg = '')
# Uncaught errors go to stderr as one plain line; the app shows it as the error text.
trap { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }
$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$Root = 'C:\Frametime'
New-Item -ItemType Directory -Force -Path $Root | Out-Null
function Log([string]$m) { Add-Content -Path (Join-Path $Root 'log.txt') -Value "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') [tools] $m" -Encoding UTF8 }
function Read-Arg { if (-not $Arg) { return $null }; [Text.Encoding]::UTF8.GetString([byte[]]@(for ($i = 0; $i -lt $Arg.Length; $i += 2) { [Convert]::ToByte($Arg.Substring($i, 2), 16) })) | ConvertFrom-Json }
# PS 5.1 ConvertFrom-Json emits a JSON array as one object; assigning first and returning unrolls it.
function Read-Json([string]$f) { if (Test-Path $f) { try { $j = Get-Content $f -Raw -Encoding UTF8 | ConvertFrom-Json; return $j } catch { Log "$f unreadable: $($_.Exception.Message)" } } }
function Write-Json([string]$f, $o) { [IO.File]::WriteAllText($f, (ConvertTo-Json -InputObject @($o) -Depth 6), (New-Object Text.UTF8Encoding($false))) }

# Same purge code lives in the service template in tweaks.ps1 (separate scripts, no shared include).
Add-Type @"
using System; using System.Diagnostics; using System.Threading; using System.Threading.Tasks; using System.Runtime.InteropServices;
public static class FtTools {
    [DllImport("ntdll.dll")] public static extern int NtQueryTimerResolution(out uint coarsest, out uint finest, out uint cur);
    [DllImport("ntdll.dll")] public static extern int NtSetTimerResolution(uint want, bool set, out uint cur);
    [DllImport("ntdll.dll")] static extern int NtSetSystemInformation(int cls, ref int info, int len);
    [DllImport("advapi32.dll")] static extern bool OpenProcessToken(IntPtr h, uint acc, out IntPtr tok);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode)] static extern bool LookupPrivilegeValue(string sys, string name, out long luid);
    [StructLayout(LayoutKind.Sequential, Pack = 4)] struct TP { public int Count; public long Luid; public int Attr; }
    [DllImport("advapi32.dll")] static extern bool AdjustTokenPrivileges(IntPtr tok, bool dis, ref TP n, int len, IntPtr p, IntPtr r);
    [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
    public static int Purge() {
        IntPtr t; OpenProcessToken(GetCurrentProcess(), 0x28, out t);
        TP tp = new TP(); tp.Count = 1; tp.Attr = 2; LookupPrivilegeValue(null, "SeProfileSingleProcessPrivilege", out tp.Luid);
        AdjustTokenPrivileges(t, false, ref tp, 0, IntPtr.Zero, IntPtr.Zero);
        int cmd = 4; return NtSetSystemInformation(80, ref cmd, 4);
    }
    // n x Sleep(1): returns { avg ms, max ms }.
    public static double[] Jitter(int n) {
        Stopwatch sw = new Stopwatch(); double sum = 0, max = 0;
        for (int i = 0; i < n; i++) { sw.Restart(); Thread.Sleep(1); double ms = sw.Elapsed.TotalMilliseconds; sum += ms; if (ms > max) max = ms; }
        return new double[] { sum / n, max };
    }
    public static Task<double[]> JitterAsync(int n) { return Task.Factory.StartNew(() => Jitter(n), TaskCreationOptions.LongRunning); }
}
"@
function Get-Timer { $a = [uint32]0; $b = [uint32]0; $c = [uint32]0; [void][FtTools]::NtQueryTimerResolution([ref]$a, [ref]$b, [ref]$c); [ordered]@{ cur = $c / 1e4; finest = $b / 1e4; coarsest = $a / 1e4 } }
function Free-MB { [math]::Round((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory / 1024) }

# ---------- Cleanup ----------
$LA = $env:LOCALAPPDATA
$CleanTargets = @(
    @{ id = 'tmp-user'; name = 'Временные файлы пользователя'; paths = @($env:TEMP) }
    @{ id = 'tmp-win'; name = 'Временные файлы Windows'; paths = @("$env:windir\Temp") }
    @{ id = 'wu'; name = 'Кэш Windows Update'; paths = @("$env:windir\SoftwareDistribution\Download") }
    @{ id = 'do'; name = 'Кэш Delivery Optimization'; paths = @("$env:windir\ServiceProfiles\NetworkService\AppData\Local\Microsoft\Windows\DeliveryOptimization\Cache") }
    @{ id = 'dumps'; name = 'Дампы падений'; paths = @("$env:windir\Minidump", "$env:windir\MEMORY.DMP", "$LA\CrashDumps", "$env:windir\LiveKernelReports") }
    @{ id = 'recycle'; name = 'Корзина'; paths = @("$env:SystemDrive\`$Recycle.Bin") }
    @{ id = 'thumbs'; name = 'Кэш миниатюр'; paths = @("$LA\Microsoft\Windows\Explorer\thumbcache_*.db", "$LA\Microsoft\Windows\Explorer\iconcache_*.db") }
    @{ id = 'shaders'; name = 'Кэш шейдеров'; warn = 'Первый запуск игр после чистки будет со статтером, пока кэш не соберётся заново.'; paths = @("$LA\NVIDIA\DXCache", "$LA\NVIDIA\GLCache", "$LA\D3DSCache", "$LA\AMD\DxCache", "$LA\AMD\DxcCache", "$LA\AMD\VkCache") }
)
# Our own scripts run from %TEMP%\frametime; never delete them mid-run.
function Get-CleanFiles($t) {
    foreach ($p in $t.paths) {
        if (-not (Test-Path $p -ErrorAction SilentlyContinue)) { continue }
        $items = if ((Get-Item $p -Force -ErrorAction SilentlyContinue) -is [IO.DirectoryInfo] -and $p -notmatch '\*') { Get-ChildItem $p -Recurse -Force -File -ErrorAction SilentlyContinue } else { Get-Item $p -Force -ErrorAction SilentlyContinue }
        # Temp: skip files touched in the last day, they may belong to a running installer or to us.
        $fresh = if ($t.id -like 'tmp-*') { (Get-Date).AddDays(-1) } else { [datetime]::MaxValue }
        $items | Where-Object { $_.FullName -notmatch '\\Temp\\frametime\\' -and $_.LastWriteTime -lt $fresh }
    }
}
function Measure-Clean($t) { $s = (Get-CleanFiles $t | Measure-Object Length -Sum).Sum; [int64]$(if ($s) { $s } else { 0 }) }

# ---------- PresentMon ----------
$Tools = Join-Path $Root 'tools'
function Get-PresentMon {
    New-Item -ItemType Directory -Force $Tools | Out-Null
    $have = Get-ChildItem $Tools -Filter 'PresentMon-*-x64.exe' -ErrorAction SilentlyContinue | Sort-Object Name -Descending | Select-Object -First 1
    if ($have) { return $have.FullName }
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    # PS 5.1 hands back the JSON array as one object; assigning first lets foreach walk the releases.
    $rels = Invoke-RestMethod 'https://api.github.com/repos/GameTechDev/PresentMon/releases?per_page=15' -TimeoutSec 30 -UserAgent 'Frametime'
    $asset = $null
    foreach ($r in $rels) { if ($r.prerelease) { continue }; $asset = @($r.assets | Where-Object { $_.name -match '^PresentMon-[\d.]+-x64\.exe$' })[0]; if ($asset) { break } }
    if (-not $asset) { throw 'не нашёл PresentMon-<версия>-x64.exe в релизах GameTechDev/PresentMon' }
    $out = Join-Path $Tools $asset.name
    Invoke-WebRequest $asset.browser_download_url -OutFile "$out.part" -UseBasicParsing -TimeoutSec 180
    Move-Item "$out.part" $out -Force
    Log "PresentMon downloaded: $($asset.name)"
    return $out
}
# Frame time column differs between PresentMon versions; take the first known one.
function Get-FrameStats([string]$csv) {
    $rows = @(Import-Csv $csv)
    if (-not $rows.Count) { throw 'PresentMon не записал ни одного кадра. Игра точно была на экране?' }
    $cols = @($rows[0].PSObject.Properties.Name)
    $col = @('MsBetweenPresents', 'FrameTime', 'MsBetweenAppStart', 'MsBetweenSimulationStart', 'MsBetweenDisplayChange') | Where-Object { $cols -contains $_ } | Select-Object -First 1
    if (-not $col) { $col = $cols | Where-Object { $_ -match 'BetweenPresents|FrameTime' } | Select-Object -First 1 }
    if (-not $col) { throw "в CSV нет колонки времени кадра: $($cols -join ', ')" }
    $inv = [Globalization.CultureInfo]::InvariantCulture
    $ft = [double[]]@($rows | ForEach-Object { $v = 0.0; if ([double]::TryParse([string]$_.$col, [Globalization.NumberStyles]::Float, $inv, [ref]$v) -and $v -gt 0) { $v } })
    if (-not $ft.Length) { throw "колонка $col пустая" }
    $mean = ($ft | Measure-Object -Average).Average
    $desc = [double[]]($ft | Sort-Object -Descending)
    $low = { param($pct) $n = [math]::Max(1, [math]::Ceiling($desc.Length * $pct)); 1000 / (($desc[0..($n - 1)] | Measure-Object -Average).Average) }
    [ordered]@{ frames = $ft.Length; column = $col; fps = [math]::Round(1000 / $mean, 1); low1 = [math]::Round((& $low 0.01), 1); low01 = [math]::Round((& $low 0.001), 1); ft = [math]::Round($mean, 3) }
}

$Extra = $null
switch ($Action) {
    'lat' {
        $a = Read-Arg
        # Win11 gives a process that asks nothing 15.6 ms ticks, so ask for 1 ms like a game would.
        $cur = [uint32]0; [void][FtTools]::NtSetTimerResolution(10000, $true, [ref]$cur)
        $jit = [FtTools]::JitterAsync(1000)
        $sw = [Diagnostics.Stopwatch]::StartNew()
        $cpu = @{}; $sys = @(); $n = 0
        # First formatted-data query only primes the counters; then 10 one-second samples.
        for ($i = 0; $i -le 10; $i++) {
            $p = @(Get-CimInstance Win32_PerfFormattedData_Counters_ProcessorInformation -ErrorAction SilentlyContinue)
            $s = Get-CimInstance Win32_PerfFormattedData_PerfOS_System -ErrorAction SilentlyContinue
            if ($i -gt 0) {
                $n++
                foreach ($x in $p) {
                    if (-not $cpu.ContainsKey($x.Name)) { $cpu[$x.Name] = @{ dpc = 0.0; isr = 0.0; dpcs = 0.0; ints = 0.0; dpcMax = 0.0 } }
                    $c = $cpu[$x.Name]; $c.dpc += $x.PercentDPCTime; $c.isr += $x.PercentInterruptTime; $c.dpcs += $x.DPCsQueuedPersec; $c.ints += $x.InterruptsPersec
                    if ($x.PercentDPCTime -gt $c.dpcMax) { $c.dpcMax = [double]$x.PercentDPCTime }
                }
                $sys += $s
            }
            $wait = ($i + 1) * 1000 - $sw.ElapsedMilliseconds; if ($wait -gt 0) { Start-Sleep -Milliseconds $wait }
        }
        $j = $jit.Result
        [void][FtTools]::NtSetTimerResolution(10000, $false, [ref]$cur)
        $tot = $cpu['_Total']
        if (-not $tot) { throw 'счётчики процессора не ответили (Win32_PerfFormattedData_Counters_ProcessorInformation)' }
        $avg = { param($c, $k) [math]::Round($c[$k] / [math]::Max(1, $n), 2) }
        $cores = @($cpu.Keys | Where-Object { $_ -match '^\d+,\d+$' } | Sort-Object { [int]($_ -split ',')[0] }, { [int]($_ -split ',')[1] } | ForEach-Object {
                $c = $cpu[$_]; [ordered]@{ cpu = $_; dpc = (& $avg $c 'dpc'); isr = (& $avg $c 'isr'); ints = [math]::Round($c.ints / [math]::Max(1, $n)) } })
        $snap = [ordered]@{
            time = (Get-Date).ToString('s'); label = $(if ($a.label) { [string]$a.label } else { 'Замер' })
            dpc = (& $avg $tot 'dpc'); isr = (& $avg $tot 'isr'); dpcMax = [math]::Round($tot.dpcMax, 2)
            dpcs = [math]::Round($tot.dpcs / [math]::Max(1, $n)); ints = [math]::Round($tot.ints / [math]::Max(1, $n))
            ctx = [math]::Round(($sys | Measure-Object ContextSwitchesPersec -Average).Average); queue = [math]::Round(($sys | Measure-Object ProcessorQueueLength -Average).Average, 1)
            timer = (Get-Timer).cur; sleepAvg = [math]::Round($j[0], 3); sleepMax = [math]::Round($j[1], 3)
            cores = $cores
        }
        $hist = @(Read-Json (Join-Path $Root 'latency.json')) + @($snap) | Select-Object -Last 20
        Write-Json (Join-Path $Root 'latency.json') $hist
        $csv = Join-Path $Root 'latency.csv'
        $h = [ordered]@{}; foreach ($k in $snap.Keys) { if ($k -ne 'cores') { $h[$k] = $snap[$k] } }
        [pscustomobject]$h | Export-Csv $csv -Append -NoTypeInformation -Encoding UTF8
        $Extra = [ordered]@{ snap = $snap; history = @($hist) }
    }
    'lat-list' { $Extra = [ordered]@{ history = @(Read-Json (Join-Path $Root 'latency.json')) } }
    'timer-test' {
        $a = Read-Arg; $want = [uint32]$a.res
        if (@(0, 5000, 5070, 10000) -notcontains $want) { throw "bad res $want" }
        $before = Get-Timer; $cur = [uint32]0
        if ($want) { [void][FtTools]::NtSetTimerResolution($want, $true, [ref]$cur) }
        $j = [FtTools]::Jitter(500); $during = Get-Timer
        if ($want) { [void][FtTools]::NtSetTimerResolution($want, $false, [ref]$cur) }
        $Extra = [ordered]@{ res = $want; before = $before; during = $during; sleepAvg = [math]::Round($j[0], 3); sleepMax = [math]::Round($j[1], 3) }
    }
    'clean-scan' {
        $Extra = [ordered]@{ items = @($CleanTargets | ForEach-Object { [ordered]@{ id = $_.id; name = $_.name; warn = [string]$_.warn; bytes = (Measure-Clean $_) } }) }
    }
    'clean-run' {
        $a = Read-Arg; $ids = @($a.ids); $freed = [int64]0; $res = @()
        foreach ($t in $CleanTargets | Where-Object { $ids -contains $_.id }) {
            $before = Measure-Clean $t
            if ($t.id -eq 'recycle') { Clear-RecycleBin -Force -ErrorAction SilentlyContinue }
            elseif ($t.id -eq 'do') { try { Delete-DeliveryOptimizationCache -Force -ErrorAction Stop } catch { Get-CleanFiles $t | Remove-Item -Force -ErrorAction SilentlyContinue } }
            else {
                Get-CleanFiles $t | Remove-Item -Force -ErrorAction SilentlyContinue
                # Empty folders left behind inside cleaned directories.
                foreach ($p in $t.paths) { if ((Test-Path $p -PathType Container) -and $p -notmatch '\*') { Get-ChildItem $p -Recurse -Force -Directory -ErrorAction SilentlyContinue | Sort-Object { $_.FullName.Length } -Descending | Where-Object { $_.FullName -notmatch '\\Temp\\frametime' -and -not (Get-ChildItem $_.FullName -Force -ErrorAction SilentlyContinue) } | Remove-Item -Force -ErrorAction SilentlyContinue } }
            }
            $after = Measure-Clean $t; $freed += [math]::Max(0, $before - $after)
            $res += [ordered]@{ id = $t.id; freed = [math]::Max(0, $before - $after); left = $after }
            Log "clean $($t.id): freed $([math]::Round(($before - $after) / 1MB)) MB, left $([math]::Round($after / 1MB)) MB"
        }
        $Extra = [ordered]@{ freed = $freed; items = $res }
    }
    'purge' {
        $before = Free-MB; $r = [FtTools]::Purge(); Start-Sleep -Milliseconds 300; $after = Free-MB
        Log "standby purge: status $r, free $before -> $after MB"
        $Extra = [ordered]@{ status = $r; before = $before; after = $after }
    }
    'net-flush' { ipconfig /flushdns | Out-Null; $Extra = [ordered]@{ ok = ($LASTEXITCODE -eq 0) } }
    'bench-prep' { $Extra = [ordered]@{ exe = (Get-PresentMon) } }
    'bench' {
        $a = Read-Arg
        $proc = [string]$a.process; if ($proc -notmatch '^[A-Za-z0-9_.\- ]+\.exe$') { throw "bad process $proc" }
        $sec = [math]::Min(600, [math]::Max(5, [int]$a.seconds))
        if (-not (Get-Process -Name ($proc -replace '\.exe$', '') -ErrorAction SilentlyContinue)) { throw "$proc не запущен" }
        $exe = Get-PresentMon
        $csv = Join-Path $Tools 'bench-last.csv'; Remove-Item $csv -Force -ErrorAction SilentlyContinue
        $p = Start-Process $exe -ArgumentList '--process_name', $proc, '--output_file', "`"$csv`"", '--timed', $sec, '--terminate_after_timed', '--stop_existing_session', '--no_console_stats' -PassThru -WindowStyle Hidden
        if (-not $p.WaitForExit(($sec + 30) * 1000)) { $p.Kill(); throw 'PresentMon завис' }
        if (-not (Test-Path $csv)) { throw "PresentMon не поймал ни одного кадра $proc (код $($p.ExitCode)). Игра должна быть на экране, а не свёрнута." }
        $st = Get-FrameStats $csv
        $r = [ordered]@{ time = (Get-Date).ToString('s'); label = $(if ($a.label) { [string]$a.label } else { 'Замер' }); process = $proc; seconds = $sec }
        foreach ($k in $st.Keys) { $r[$k] = $st[$k] }
        $hist = @(Read-Json (Join-Path $Root 'bench.json')) + @($r) | Select-Object -Last 50
        Write-Json (Join-Path $Root 'bench.json') $hist
        Log "bench $proc $sec s [$($r.label)]: $($st.fps) fps, 1% $($st.low1), 0.1% $($st.low01)"
        $Extra = [ordered]@{ result = $r; history = @($hist) }
    }
    'bench-list' { $Extra = [ordered]@{ history = @(Read-Json (Join-Path $Root 'bench.json')) } }
    'bench-check' {
        # Self-check for the stats math: 990 frames at 2 ms + 10 at 10 ms.
        $f = Join-Path $env:TEMP 'ft-bench-check.csv'
        @('Application,MsBetweenPresents') + @(1..990 | ForEach-Object { 'x.exe,2.0' }) + @(1..10 | ForEach-Object { 'x.exe,10.0' }) | Set-Content $f -Encoding ASCII
        $st = Get-FrameStats $f; Remove-Item $f -Force
        if ($st.frames -ne 1000 -or $st.fps -ne 480.8 -or $st.low1 -ne 100 -or $st.low01 -ne 100 -or $st.ft -ne 2.08) { throw "bench-check failed: $($st | ConvertTo-Json -Compress)" }
        $Extra = $st
    }
    default { throw "unknown action $Action" }
}
[ordered]@{ ok = $true; extra = $Extra } | ConvertTo-Json -Depth 8 -Compress
