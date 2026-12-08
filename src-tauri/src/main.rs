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

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![scan, tweaks, act, cores_apply, reboot])
        .run(tauri::generate_context!())
        .expect("error while running Frametime OS");
}
