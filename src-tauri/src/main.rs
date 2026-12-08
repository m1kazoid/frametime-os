#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

/// PowerShell scripts are compiled into the exe and written to %TEMP%\frametime before each run.
fn script_body(name: &str) -> Option<&'static str> {
    match name {
        "scan" => Some(include_str!("../scripts/scan.ps1")),
        "tweaks" => Some(include_str!("../scripts/tweaks.ps1")),
        "tools" => Some(include_str!("../scripts/tools.ps1")),
        _ => None,
    }
}

static RUN_ID: AtomicU64 = AtomicU64::new(0);

fn run_script(name: &str, args: &[String]) -> Result<String, String> {
    let body = script_body(name).ok_or_else(|| format!("unknown script {name}"))?;
    let dir: PathBuf = std::env::temp_dir().join("frametime");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    // Unique file per run: two calls at once (or antivirus holding the old file after boot) can't clash.
    let n = RUN_ID.fetch_add(1, Ordering::Relaxed);
    let path = dir.join(format!("{name}-{}-{n}.ps1", std::process::id()));
    // Windows PowerShell 5.1 reads scripts as ANSI unless they start with a UTF-8 BOM.
    let mut bytes = vec![0xEF, 0xBB, 0xBF];
    bytes.extend_from_slice(body.as_bytes());
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;

    let mut cmd = Command::new("powershell.exe");
    cmd.args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File"])
        .arg(&path)
        .args(args);
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW

    let out = cmd.output();
    let _ = std::fs::remove_file(&path);
    let out = out.map_err(|e| format!("powershell: {e}"))?;
    let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if !out.status.success() && stdout.is_empty() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    // Scripts print exactly one JSON line last; take it so stray warnings don't break parsing.
    let json = stdout
        .lines()
        .rev()
        .find(|l| l.trim_start().starts_with('{') || l.trim_start().starts_with('['))
        .unwrap_or(&stdout)
        .to_string();
    Ok(json)
}

async fn run_async(name: &'static str, args: Vec<String>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || run_script(name, &args))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn scan() -> Result<String, String> {
    run_async("scan", vec![]).await
}

#[tauri::command]
async fn tweaks(action: String, ids: Vec<String>) -> Result<String, String> {
    let action = match action.as_str() {
        "apply" | "revert" | "status" | "restore" | "cores-info" | "cores-bench" | "cores-reset" => action,
        _ => return Err("bad action".into()),
    };
    let ids: Vec<String> = ids
        .into_iter()
        .filter(|i| i.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'))
        .collect();
    run_async("tweaks", vec!["-Action".into(), action, "-Ids".into(), ids.join(",")]).await
}

/// Any action that takes a JSON argument. Script and action come from fixed lists; the argument is hex-encoded JSON.
#[tauri::command]
async fn act(script: String, action: String, arg: String) -> Result<String, String> {
    let script: &'static str = match (script.as_str(), action.as_str()) {
        ("tweaks", "cores-apply" | "irq-list" | "irq-set" | "svc-set" | "net-reset") => "tweaks",
        ("tools", "lat" | "lat-list" | "timer-test" | "clean-scan" | "clean-run" | "purge" | "net-flush" | "bench-prep" | "bench" | "bench-list") => "tools",
        _ => return Err("bad action".into()),
    };
    let arg = if arg.is_empty() { "{}".to_string() } else { arg };
    let hex: String = arg.as_bytes().iter().map(|b| format!("{b:02x}")).collect();
    run_async(script, vec!["-Action".into(), action, "-Arg".into(), hex]).await
}

/// Core / interrupt affinity plan from the UI. Sent hex-encoded so quotes survive the command line.
#[tauri::command]
async fn cores_apply(plan: String) -> Result<String, String> {
    let hex: String = plan.as_bytes().iter().map(|b| format!("{b:02x}")).collect();
    run_async("tweaks", vec!["-Action".into(), "cores-apply".into(), "-Arg".into(), hex]).await
}

#[tauri::command]
async fn reboot() -> Result<String, String> {
    let mut cmd = Command::new("shutdown.exe");
    cmd.args(["/r", "/t", "5", "/c", "Frametime OS: перезагрузка, чтобы изменения вступили в силу"]);
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000);
    cmd.status().map_err(|e| e.to_string())?;
    Ok("{\"ok\":true}".into())
}

// ---------- Wallpapers: files live in C:\Frametime\wallpapers ----------
const WALL_DIR: &str = r"C:\Frametime\wallpapers";

/// Only plain image file names inside WALL_DIR; the name comes from the UI.
fn wall_path(name: &str) -> Result<PathBuf, String> {
    let lower = name.to_lowercase();
    let ok_ext = [".jpg", ".jpeg", ".png", ".webp"].iter().any(|e| lower.ends_with(e));
    let bad = name.is_empty() || name.len() > 150 || name.contains("..") || name.chars().any(|c| "/\\:*?\"<>|".contains(c) || c.is_control());
    if bad || !ok_ext { return Err(format!("bad file name {name}")); }
    Ok(PathBuf::from(WALL_DIR).join(name))
}

fn unhex(s: &str) -> Option<String> {
    let bytes: Option<Vec<u8>> = (0..s.len()).step_by(2).map(|i| s.get(i..i + 2).and_then(|h| u8::from_str_radix(h, 16).ok())).collect();
    String::from_utf8(bytes?).ok()
}

/// Raw image bytes in the body, file name hex-encoded in the x-name header. Returns the full path.
#[tauri::command]
fn wall_write(request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let tauri::ipc::InvokeBody::Raw(data) = request.body() else { return Err("no image data".into()) };
    if data.len() > 40 << 20 { return Err("картинка больше 40 МБ".into()); }
    let name = request.headers().get("x-name").and_then(|v| v.to_str().ok()).and_then(unhex).ok_or("no name")?;
    let path = wall_path(&name)?;
    std::fs::create_dir_all(WALL_DIR).map_err(|e| e.to_string())?;
    std::fs::write(&path, data).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

#[tauri::command]
fn wall_read(name: String) -> Result<tauri::ipc::Response, String> {
    std::fs::read(wall_path(&name)?).map(tauri::ipc::Response::new).map_err(|e| e.to_string())
}

/// User pictures, without the frametime-*.png files the app renders itself.
#[tauri::command]
fn wall_list() -> Vec<String> {
    let Ok(rd) = std::fs::read_dir(WALL_DIR) else { return vec![] };
    let mut v: Vec<String> = rd.filter_map(|e| e.ok()?.file_name().into_string().ok())
        .filter(|n| !n.starts_with("frametime-") && wall_path(n).is_ok()).collect();
    v.sort();
    v
}

#[tauri::command]
fn wall_del(name: String) -> Result<(), String> {
    std::fs::remove_file(wall_path(&name)?).map_err(|e| e.to_string())
}

#[tauri::command]
fn wall_conf() -> String {
    std::fs::read_to_string(r"C:\Frametime\wallpaper.json").unwrap_or_else(|_| "{}".into())
}

/// Puts a window under the desktop icons (live wallpaper).
#[cfg(windows)]
mod desk {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Foundation::{BOOL, HWND, LPARAM, RECT};
    use windows_sys::Win32::Graphics::Gdi::{EnumDisplayMonitors, HDC, HMONITOR};
    use windows_sys::Win32::UI::Shell::SHQueryUserNotificationState;
    use windows_sys::Win32::UI::WindowsAndMessaging::*;

    fn w(s: &str) -> Vec<u16> { s.encode_utf16().chain(Some(0)).collect() }
    unsafe fn child(parent: HWND, after: HWND, class: &str) -> HWND { FindWindowExW(parent, after, w(class).as_ptr(), null()) }

    pub fn virtual_screen() -> (i32, i32, i32, i32) {
        unsafe { (GetSystemMetrics(SM_XVIRTUALSCREEN), GetSystemMetrics(SM_YVIRTUALSCREEN), GetSystemMetrics(SM_CXVIRTUALSCREEN), GetSystemMetrics(SM_CYVIRTUALSCREEN)) }
    }

    pub fn monitors() -> Vec<RECT> {
        unsafe extern "system" fn cb(_: HMONITOR, _: HDC, r: *mut RECT, lp: LPARAM) -> BOOL { (*(lp as *mut Vec<RECT>)).push(*r); 1 }
        let mut v: Vec<RECT> = Vec::new();
        unsafe { EnumDisplayMonitors(null_mut(), null(), Some(cb), &mut v as *mut Vec<RECT> as LPARAM) };
        v
    }

    /// Pre-24H2 layout: the top-level window holding SHELLDLL_DefView, then the WorkerW right after it.
    unsafe fn classic_worker() -> HWND {
        unsafe extern "system" fn cb(top: HWND, lp: LPARAM) -> BOOL {
            if !child(top, null_mut(), "SHELLDLL_DefView").is_null() { *(lp as *mut HWND) = child(null_mut(), top, "WorkerW"); }
            1
        }
        let mut found: HWND = null_mut();
        EnumWindows(Some(cb), &mut found as *mut HWND as LPARAM);
        found
    }

    /// Returns the new parent or null. Win11 24H2+: Progman holds SHELLDLL_DefView and the wallpaper WorkerW,
    /// and DWM composites only layered children there, so the window goes in layered, right under the icons.
    pub unsafe fn attach(h: HWND, width: i32, height: i32) -> HWND {
        let pm = FindWindowW(w("Progman").as_ptr(), null());
        if pm.is_null() { return null_mut(); }
        let mut raised = child(pm, null_mut(), "WorkerW");
        let mut classic = classic_worker();
        // Explorer counts these messages, so send only when the wallpaper layer is missing.
        for (wp, lp) in [(0xD, 1), (0, 0)] {
            if !raised.is_null() || !classic.is_null() { break; }
            let mut r = 0usize;
            SendMessageTimeoutW(pm, 0x052C, wp, lp, SMTO_NORMAL, 1000, &mut r);
            std::thread::sleep(std::time::Duration::from_millis(250));
            raised = child(pm, null_mut(), "WorkerW");
            classic = classic_worker();
        }
        let style = GetWindowLongPtrW(h, GWL_STYLE) as u32;
        let style = (style & !(WS_POPUP | WS_CAPTION | WS_THICKFRAME | WS_SYSMENU | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_MAXIMIZE)) | WS_CHILD | WS_VISIBLE;
        SetWindowLongPtrW(h, GWL_STYLE, style as isize);
        let ex = GetWindowLongPtrW(h, GWL_EXSTYLE) as u32 | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW;
        SetWindowLongPtrW(h, GWL_EXSTYLE, ex as isize);
        SetWindowPos(h, null_mut(), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
        if !raised.is_null() {
            SetWindowLongPtrW(h, GWL_EXSTYLE, (ex | WS_EX_LAYERED) as isize);
            SetLayeredWindowAttributes(h, 0, 255, LWA_ALPHA);
            SetParent(h, pm);
            let icons = child(pm, null_mut(), "SHELLDLL_DefView");
            SetWindowPos(raised, HWND_BOTTOM, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
            SetWindowPos(h, icons, 0, 0, width, height, SWP_NOACTIVATE | SWP_SHOWWINDOW);
            pm
        } else if !classic.is_null() {
            SetParent(h, classic);
            SetWindowPos(h, null_mut(), 0, 0, width, height, SWP_NOZORDER | SWP_NOACTIVATE | SWP_SHOWWINDOW);
            classic
        } else {
            null_mut()
        }
    }

    pub fn alive(h: HWND) -> bool { unsafe { IsWindow(h) != 0 } }

    /// A fullscreen game, a D3D exclusive app or a presentation is in front.
    pub fn busy() -> bool {
        let mut s = 0;
        unsafe { SHQueryUserNotificationState(&mut s) >= 0 && (2..=4).contains(&s) }
    }
}

/// `frametime-os.exe --wallpaper`: no main window, only wall.html under the desktop icons.
#[cfg(windows)]
fn start_wallpaper(app: &tauri::AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let (vx, vy, vw, vh) = desk::virtual_screen();
    let mons: Vec<String> = desk::monitors().iter()
        .map(|r| format!("{},{},{},{}", r.left - vx, r.top - vy, r.right - r.left, r.bottom - r.top)).collect();
    let win = tauri::WebviewWindowBuilder::new(app, "wp", tauri::WebviewUrl::App("wall.html".into()))
        .initialization_script(&format!("window.__MON = '{}';", mons.join(";")))
        .decorations(false).skip_taskbar(true).focused(false).shadow(false).visible(false)
        .build()?;
    let h = win.hwnd()?.0 as isize;
    let parent = unsafe { desk::attach(h as _, vw, vh) } as isize;
    if parent == 0 { return Err("desktop window not found".into()); }
    win.show()?;
    std::thread::spawn(move || {
        let mut paused = false;
        loop {
            std::thread::sleep(std::time::Duration::from_secs(2));
            // Explorer restarted: our window went with it. Exit 1 so the task starts us again.
            if !desk::alive(parent as _) || !desk::alive(h as _) { std::process::exit(1); }
            let busy = desk::busy();
            if busy != paused { paused = busy; let _ = win.eval(&format!("window.__pause && window.__pause({busy})")); }
        }
    });
    Ok(())
}

fn main() {
    let wallpaper = std::env::args().any(|a| a == "--wallpaper");
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![scan, tweaks, act, cores_apply, reboot, wall_write, wall_read, wall_list, wall_del, wall_conf])
        .setup(move |app| {
            #[cfg(windows)]
            if wallpaper { return start_wallpaper(app.handle()); }
            let cfg = app.config().app.windows.iter().find(|w| w.label == "main").ok_or("no main window in config")?.clone();
            tauri::WebviewWindowBuilder::from_config(app.handle(), &cfg)?.build()?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while running Frametime OS")
        .run(move |_, e| {
            // The wallpaper process must not linger without its window.
            if wallpaper { if let tauri::RunEvent::ExitRequested { .. } = e { std::process::exit(1); } }
        });
}
