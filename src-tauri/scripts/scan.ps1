# Frametime OS: hardware and Windows scan. Prints one JSON line.
$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function RegVal($path, $name) { try { (Get-ItemProperty -LiteralPath $path -Name $name -ErrorAction Stop).$name } catch { $null } }

Add-Type -IgnoreWarnings -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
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

public static class Disp {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct DISPLAY_DEVICE {
        public int cb;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string DeviceName;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceString;
        public int StateFlags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceID;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceKey;
    }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct DEVMODE {
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmDeviceName;
        public short dmSpecVersion, dmDriverVersion, dmSize, dmDriverExtra;
        public int dmFields, dmPositionX, dmPositionY, dmDisplayOrientation, dmDisplayFixedOutput;
        public short dmColor, dmDuplex, dmYResolution, dmTTOption, dmCollate;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmFormName;
        public short dmLogPixels;
        public int dmBitsPerPel, dmPelsWidth, dmPelsHeight, dmDisplayFlags, dmDisplayFrequency;
        public int dmICMMethod, dmICMIntent, dmMediaType, dmDitherType, dmReserved1, dmReserved2, dmPanningWidth, dmPanningHeight;
    }
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool EnumDisplayDevices(string dev, int i, ref DISPLAY_DEVICE dd, int flags);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool EnumDisplaySettings(string dev, int mode, ref DEVMODE dm);
    // name|width|height|hz|primary|adapter for every display attached to the desktop
    public static string[] List() {
        var res = new System.Collections.Generic.List<string>();
        for (int i = 0; i < 16; i++) {
            DISPLAY_DEVICE dd = new DISPLAY_DEVICE(); dd.cb = Marshal.SizeOf(dd);
            if (!EnumDisplayDevices(null, i, ref dd, 0)) break;
            if ((dd.StateFlags & 1) == 0) continue;
            DEVMODE dm = new DEVMODE(); dm.dmSize = (short)Marshal.SizeOf(dm);
            if (!EnumDisplaySettings(dd.DeviceName, -1, ref dm)) continue;
            DISPLAY_DEVICE mon = new DISPLAY_DEVICE(); mon.cb = Marshal.SizeOf(mon);
            string name = EnumDisplayDevices(dd.DeviceName, 0, ref mon, 0) ? mon.DeviceString : "";
            res.Add(name + "|" + dm.dmPelsWidth + "|" + dm.dmPelsHeight + "|" + dm.dmDisplayFrequency + "|" + ((dd.StateFlags & 4) != 0) + "|" + dd.DeviceString);
        }
        return res.ToArray();
    }
}
'@

$s = [ordered]@{}
$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
$s.cpu = ($cpu.Name -replace '\s+', ' ').Trim()
$s.cores = [int]$cpu.NumberOfCores
$s.threads = [int]$cpu.NumberOfLogicalProcessors

# topology: cores per L3 (CCD), P/E cores
$s.ccds = @(); $s.hybrid = $false; $s.x3d = $false
try {
    [Topo]::Read()
    $cores = @([Topo]::Cores | Where-Object { $_.Group -eq 0 })
    $l3 = @([Topo]::L3 | Where-Object { $_.Group -eq 0 })
    $effs = @($cores | ForEach-Object { $_.Eff } | Sort-Object -Unique)
    $s.hybrid = ($effs.Count -gt 1)
    if ($s.hybrid) { $max = ($effs | Measure-Object -Maximum).Maximum; $s.pCores = @($cores | Where-Object { $_.Eff -eq $max }).Count }
    $s.ccds = @($l3 | ForEach-Object { $m = $_.Mask; [ordered]@{ l3mb = [math]::Round($_.SizeKB / 1024); cores = @($cores | Where-Object { ($_.Mask -band $m) -ne 0 }).Count } })
    if ($l3.Count -gt 1) { $mb = @($s.ccds | ForEach-Object { $_.l3mb }); $s.x3d = (($mb | Measure-Object -Maximum).Maximum -ge 1.5 * ($mb | Measure-Object -Minimum).Minimum) }
} catch { }

$gpus = @(Get-CimInstance Win32_VideoController | Where-Object { $_.Name -notmatch 'Basic|Virtual|Parsec|Meta|Remote|Mirage' })
$g = $gpus | Where-Object { $_.Name -match 'NVIDIA|Radeon|Arc' } | Select-Object -First 1
if (-not $g) { $g = $gpus | Select-Object -First 1 }
$s.gpu = if ($g) { $g.Name } else { '' }
$s.gpuDriver = if ($g) { $g.DriverVersion } else { '' }
$s.hz = 0; $s.resX = 0; $s.resY = 0
foreach ($v in $gpus) { if ($v.CurrentRefreshRate -gt $s.hz) { $s.hz = [int]$v.CurrentRefreshRate; $s.resX = [int]$v.CurrentHorizontalResolution; $s.resY = [int]$v.CurrentVerticalResolution } }
# every monitor, not only the first adapter's mode
$wmiNames = @()
try { $wmiNames = @(Get-CimInstance -Namespace root\wmi -ClassName WmiMonitorID -ErrorAction Stop | ForEach-Object { (($_.UserFriendlyName | Where-Object { $_ -ne 0 } | ForEach-Object { [char]$_ }) -join '').Trim() }) } catch { }
$s.monitors = @()
try {
    $raw = @([Disp]::List())
    $i = 0
    $s.monitors = @($raw | ForEach-Object {
        $p = $_ -split '\|'
        $n = $p[0]
        if (($n -eq '' -or $n -match 'Generic|PnP|Универсальный') -and $wmiNames.Count -eq $raw.Count -and $wmiNames[$i]) { $n = $wmiNames[$i] }
        $i++
        [ordered]@{ name = $n; w = [int]$p[1]; h = [int]$p[2]; hz = [int]$p[3]; primary = ($p[4] -eq 'True'); gpu = $p[5] }
    })
} catch { }
if ($s.monitors.Count -gt 0) { $pm = @($s.monitors | Where-Object { $_.primary }) + @($s.monitors) | Select-Object -First 1; $s.hz = $pm.hz; $s.resX = $pm.w; $s.resY = $pm.h }

$s.vramMB = $null; $s.rebar = $null; $s.nvDriver = $null
$smi = Get-Command nvidia-smi -ErrorAction SilentlyContinue
if ($smi -and $s.gpu -match 'NVIDIA') {
    $q = (& $smi.Source --query-gpu=driver_version,memory.total --format=csv,noheader,nounits 2>$null | Select-Object -First 1) -split ',\s*'
    if ($q.Count -ge 2) { $s.nvDriver = $q[0]; $s.vramMB = [int]$q[1] }
    $mem = (& $smi.Source -q -d MEMORY 2>$null) -join "`n"
    if ($mem -match 'BAR1 Memory Usage\s*\n\s*Total\s*:\s*(\d+)\s*MiB') { $s.rebar = ([int]$Matches[1] -gt 1024) }
}

$sticks = @(Get-CimInstance Win32_PhysicalMemory)
$first = $sticks | Select-Object -First 1
$s.ramSticks = $sticks.Count
$s.ramGB = [math]::Round((($sticks | Measure-Object Capacity -Sum).Sum) / 1GB)
$s.ramPart = if ($first.PartNumber) { $first.PartNumber.Trim() } else { '' }
$s.ramMaker = if ($first.Manufacturer) { $first.Manufacturer.Trim() } else { '' }
$s.ramSpeed = [int]$first.ConfiguredClockSpeed
$s.ramType = switch ([int]$first.SMBIOSMemoryType) { 34 { 'DDR5' } 26 { 'DDR4' } 24 { 'DDR3' } default { 'DDR' } }

$bb = Get-CimInstance Win32_BaseBoard
$s.board = ("$($bb.Manufacturer) $($bb.Product)").Trim()
$bios = Get-CimInstance Win32_BIOS
$s.biosVer = $bios.SMBIOSBIOSVersion
$s.biosDate = if ($bios.ReleaseDate) { $bios.ReleaseDate.ToString('yyyy-MM-dd') } else { '' }

$cv = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion'
$s.build = [int](RegVal $cv 'CurrentBuild')
$s.winVer = RegVal $cv 'DisplayVersion'
$s.edition = RegVal $cv 'EditionID'
$s.winName = if ($s.build -ge 22000) { 'Windows 11' } else { 'Windows 10' }

$s.vbs = $false
try { $dg = Get-CimInstance -Namespace root\Microsoft\Windows\DeviceGuard -ClassName Win32_DeviceGuard -ErrorAction Stop; $s.vbs = ($dg.VirtualizationBasedSecurityStatus -eq 2) } catch { }
$s.hags = ((RegVal 'HKLM:\SYSTEM\CurrentControlSet\Control\GraphicsDrivers' 'HwSchMode') -eq 2)
$gm = RegVal 'HKCU:\SOFTWARE\Microsoft\GameBar' 'AutoGameModeEnabled'
$s.gameMode = ($null -eq $gm -or $gm -eq 1)
$s.gameDvr = ((RegVal 'HKCU:\System\GameConfigStore' 'GameDVR_Enabled') -ne 0)
$s.mouseAccel = ((RegVal 'HKCU:\Control Panel\Mouse' 'MouseSpeed') -ne '0')
$pl = (powercfg /getactivescheme) -join ' '
$s.powerPlan = if ($pl -match '\((.+)\)') { $Matches[1] } else { '' }

$procs = Get-Process
$s.processes = $procs.Count
# Process count on the very first scan, to show "было / стало" on the main screen.
$bl = 'C:\Frametime\baseline.json'
if (-not (Test-Path $bl)) { New-Item -ItemType Directory -Force 'C:\Frametime' | Out-Null; [IO.File]::WriteAllText($bl, ([ordered]@{ processes = $s.processes; date = (Get-Date).ToString('s') } | ConvertTo-Json -Compress)) }
try { $b = Get-Content $bl -Raw | ConvertFrom-Json; $s.baseProcesses = [int]$b.processes; $s.baseDate = [string]$b.date } catch { }
$s.svchost = @($procs | Where-Object { $_.Name -eq 'svchost' }).Count
$s.services = @(Get-Service | Where-Object { $_.Status -eq 'Running' }).Count
$os = Get-CimInstance Win32_OperatingSystem
$s.ramUsedGB = [math]::Round(($os.TotalVisibleMemorySize - $os.FreePhysicalMemory) / 1MB, 1)

$c = Get-PSDrive -Name ($env:SystemDrive.TrimEnd(':'))
$s.cFreeGB = if ($c) { [math]::Round($c.Free / 1GB) } else { 0 }
$s.cFreePct = if ($c) { [math]::Round(100 * $c.Free / ($c.Free + $c.Used)) } else { 100 }

# AMD drivers
$s.amdChipset = $null; $s.amdPpm = $false; $s.amdVcache = $false; $s.adrenalin = $null
foreach ($app in (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*')) {
    if ($app.DisplayName -like 'AMD Chipset Software*' -and -not $s.amdChipset) { $s.amdChipset = [string]$app.DisplayVersion }
    if ($app.DisplayName -match '^AMD Software' -and -not $s.adrenalin) { $s.adrenalin = [string]$app.DisplayVersion }
}
foreach ($d in (Get-PnpDevice -PresentOnly | Where-Object { $_.FriendlyName -match '3D V-Cache|PPM Provisioning' })) {
    if ($d.FriendlyName -match '3D V-Cache') { $s.amdVcache = $true } else { $s.amdPpm = $true }
}
$s.webview2 = [bool](RegVal 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}' 'pv')
$s.pcName = $env:COMPUTERNAME

$s | ConvertTo-Json -Depth 5 -Compress
