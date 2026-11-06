#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use ghostdrive_core::{self as core, catalog, model::*};
use serde::Serialize;
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager, State};
use zeroize::Zeroizing;

struct AppState {
    directory: PathBuf,
    catalog: Mutex<Catalog>,
    warning: String,
    busy: Arc<AtomicBool>,
    cancel: Arc<AtomicBool>,
}
struct BusyGuard(Arc<AtomicBool>);
impl Drop for BusyGuard {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

fn begin(state: &AppState) -> Result<BusyGuard, String> {
    state
        .busy
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .map_err(|_| "Дождитесь завершения текущей операции.".to_owned())?;
    state.cancel.store(false, Ordering::SeqCst);
    Ok(BusyGuard(state.busy.clone()))
}

fn reporter(app: tauri::AppHandle) -> impl Fn(Progress) {
    let last = Mutex::new((Instant::now() - Duration::from_secs(1), String::new()));
    move |progress: Progress| {
        if let Ok(mut last) = last.lock() {
            if last.0.elapsed() >= Duration::from_millis(90)
                || last.1 != progress.phase
                || progress.phase == "complete"
            {
                last.0 = Instant::now();
                last.1 = progress.phase.clone();
                let _ = app.emit("ghostdrive:progress", progress);
            }
        }
    }
}

fn log(
    app: &tauri::AppHandle,
    kind: &str,
    name: &str,
    detail: &str,
    success: bool,
    snapshot: Option<Snapshot>,
) -> Result<(), String> {
    let state = app.state::<AppState>();
    let mut store = state
        .catalog
        .lock()
        .map_err(|_| "Ошибка локальной истории")?;
    if let Some(snapshot) = snapshot {
        store.snapshots.insert(0, snapshot);
    }
    catalog::event(&mut store, kind, name, detail, success);
    catalog::save(&state.directory, &store).map_err(|e| format!("{e:#}"))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Bootstrap {
    system: SystemInfo,
    catalog: Catalog,
    warning: String,
}

#[tauri::command]
async fn bootstrap(app: tauri::AppHandle) -> Result<Bootstrap, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let catalog = state
            .catalog
            .lock()
            .map_err(|_| "Ошибка локальной истории")?
            .clone();
        Ok(Bootstrap {
            system: core::inventory::system_info(),
            catalog,
            warning: state.warning.clone(),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn get_catalog(state: State<'_, AppState>) -> Result<Catalog, String> {
    state
        .catalog
        .lock()
        .map(|s| s.clone())
        .map_err(|_| "Ошибка локальной истории".into())
}

#[tauri::command]
async fn save_preferences(
    vault: String,
    skip_intro: bool,
    app: tauri::AppHandle,
) -> Result<Catalog, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let previous = state
            .catalog
            .lock()
            .map_err(|_| "Ошибка локальной истории")?
            .vault
            .clone();
        if !vault.is_empty() && vault != previous {
            core::storage::check_vault(&vault, vault.starts_with(r"\\"))
                .map_err(|e| format!("{e:#}"))?;
        }
        let mut store = state
            .catalog
            .lock()
            .map_err(|_| "Ошибка локальной истории")?;
        let mut updated = store.clone();
        updated.vault = vault;
        updated.skip_intro = skip_intro;
        catalog::save(&state.directory, &updated).map_err(|e| format!("{e:#}"))?;
        *store = updated.clone();
        Ok(updated)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct VaultSelection {
    catalog: Catalog,
    info: VaultInfo,
}

#[tauri::command]
async fn select_vault(
    path: String,
    network: bool,
    app: tauri::AppHandle,
) -> Result<VaultSelection, String> {
    let guard = begin(&app.state::<AppState>())?;
    let cancel = app.state::<AppState>().cancel.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        core::check_cancel(&cancel).map_err(|e| e.to_string())?;
        let info = core::storage::check_vault(&path, network).map_err(|e| format!("{e:#}"))?;
        core::check_cancel(&cancel).map_err(|e| e.to_string())?;
        let state = app.state::<AppState>();
        let mut store = state
            .catalog
            .lock()
            .map_err(|_| "Ошибка локальной истории")?;
        let mut updated = store.clone();
        updated.vault = info.path.clone();
        catalog::save(&state.directory, &updated).map_err(|e| format!("{e:#}"))?;
        *store = updated.clone();
        Ok(VaultSelection {
            catalog: updated,
            info,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn cancel_operation(state: State<'_, AppState>) {
    state.cancel.store(true, Ordering::SeqCst);
}

#[tauri::command]
async fn preview_backup(
    sources: Vec<Source>,
    vault: String,
    options: Option<BackupOptions>,
    app: tauri::AppHandle,
) -> Result<Preview, String> {
    let guard = begin(&app.state::<AppState>())?;
    let cancel = app.state::<AppState>().cancel.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        let vault = (!vault.is_empty()).then(|| PathBuf::from(vault));
        core::scan::preview_with_options(
            &sources,
            vault.as_deref(),
            &options.unwrap_or_default(),
            &cancel,
            &reporter(app),
        )
        .map_err(|e| format!("{e:#}"))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn create_backup(
    name: String,
    sources: Vec<Source>,
    vault: String,
    password: String,
    options: Option<BackupOptions>,
    app: tauri::AppHandle,
) -> Result<Snapshot, String> {
    let password = Zeroizing::new(password);
    let guard = begin(&app.state::<AppState>())?;
    let cancel = app.state::<AppState>().cancel.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        let result = core::create_backup_with_options(
            &name,
            &sources,
            &PathBuf::from(vault),
            &password,
            &options.unwrap_or_default(),
            &cancel,
            &reporter(app.clone()),
        );
        match result {
            Ok(mut snapshot) => {
                if let Err(e) = log(
                    &app,
                    if snapshot.skipped > 0 {
                        "backup-partial"
                    } else {
                        "backup"
                    },
                    &snapshot.name,
                    &format!(
                        "{}{}",
                        snapshot.path,
                        if snapshot.skipped > 0 {
                            format!(
                                " · С пропусками: {} объектов. Отчёт находится внутри архива.",
                                snapshot.skipped
                            )
                        } else {
                            String::new()
                        }
                    ),
                    true,
                    Some(snapshot.clone()),
                ) {
                    snapshot.warnings.push(format!(
                        "Архив сохранён: {}. История не записана: {e}",
                        snapshot.path
                    ));
                }
                Ok(snapshot)
            }
            Err(error) => {
                let text = format!("{error:#}");
                let _ = log(&app, "backup", &name, &text, false, None);
                Err(text)
            }
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn inspect_archive(
    path: String,
    password: String,
    app: tauri::AppHandle,
) -> Result<Manifest, String> {
    let password = Zeroizing::new(password);
    let guard = begin(&app.state::<AppState>())?;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        core::inspect_archive(&PathBuf::from(path), &password).map_err(|e| format!("{e:#}"))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn verify_archive(
    path: String,
    password: String,
    app: tauri::AppHandle,
) -> Result<Manifest, String> {
    let password = Zeroizing::new(password);
    let guard = begin(&app.state::<AppState>())?;
    let cancel = app.state::<AppState>().cancel.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        let result = core::verify_archive(
            &PathBuf::from(&path),
            &password,
            &cancel,
            &reporter(app.clone()),
        )
        .map_err(|e| format!("{e:#}"));
        let _ = log(
            &app,
            "verify",
            "Проверка архива",
            result
                .as_ref()
                .map(|_| path.as_str())
                .unwrap_or_else(|e| e.as_str()),
            result.is_ok(),
            None,
        );
        result
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn restore_archive(
    path: String,
    destination: String,
    password: String,
    app: tauri::AppHandle,
) -> Result<RestoreResult, String> {
    let password = Zeroizing::new(password);
    let guard = begin(&app.state::<AppState>())?;
    let cancel = app.state::<AppState>().cancel.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        let result = core::restore_archive(
            &PathBuf::from(&path),
            &PathBuf::from(destination),
            &password,
            &cancel,
            &reporter(app.clone()),
        )
        .map_err(|e| format!("{e:#}"));
        let _ = log(
            &app,
            "restore",
            "Восстановление",
            result
                .as_ref()
                .map(|r| r.path.as_str())
                .unwrap_or_else(|e| e.as_str()),
            result.is_ok(),
            None,
        );
        result
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct InstallResult {
    package_id: String,
    success: bool,
    message: String,
}

#[tauri::command]
async fn install_apps(
    package_ids: Vec<String>,
    app: tauri::AppHandle,
) -> Result<Vec<InstallResult>, String> {
    if package_ids.is_empty()
        || package_ids.len() > 30
        || package_ids
            .iter()
            .any(|id| !core::inventory::allowed_package(id))
    {
        return Err("План содержит неподдерживаемые пакеты.".into());
    }
    let guard = begin(&app.state::<AppState>())?;
    let cancel = app.state::<AppState>().cancel.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        let report = reporter(app.clone());
        let mut results = Vec::new();
        for (index, id) in package_ids.iter().enumerate() {
            if cancel.load(Ordering::SeqCst) { break; }
            report(Progress::new("installing", index as u64, package_ids.len() as u64, index as u64, id));
            #[cfg(windows)]
            let outcome = {
                use std::{os::windows::process::CommandExt, process::{Command, Stdio}};
                match Command::new("winget.exe").args(["install", "--id", id, "--exact", "--source", "winget", "--disable-interactivity", "--accept-source-agreements", "--accept-package-agreements"])
                    .creation_flags(0x08000000).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn() {
                    Ok(mut child) => {
                        let started = Instant::now();
                        loop {
                            if cancel.load(Ordering::SeqCst) || started.elapsed() > Duration::from_secs(900) {
                                let _ = child.kill(); let _ = child.wait();
                                break (false, "Ожидание остановлено. Уже запущенный установщик может продолжить работу; проверьте его окно.".to_owned());
                            }
                            match child.try_wait() {
                                Ok(Some(status)) => break (status.success() || status.code() == Some(3010), format!("WinGet завершён с кодом {}", status.code().unwrap_or(-1))),
                                Ok(None) => std::thread::sleep(Duration::from_millis(200)),
                                Err(e) => { let _ = child.kill(); let _ = child.wait(); break (false, e.to_string()); }
                            }
                        }
                    }
                    Err(e) => (false, format!("WinGet недоступен: {e}. Установите App Installer из Microsoft Store.")),
                }
            };
            #[cfg(not(windows))]
            let outcome = (false, "Установка через WinGet доступна только на Windows.".to_owned());
            let _ = log(&app, "install", id, &outcome.1, outcome.0, None);
            results.push(InstallResult { package_id: id.clone(), success: outcome.0, message: outcome.1 });
        }
        Ok(results)
    }).await.map_err(|e| e.to_string())?
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let directory = app.path().app_data_dir()?;
            std::fs::create_dir_all(&directory)?;
            let (catalog, warning) = match catalog::load(&directory) {
                Ok(c) => (c, String::new()),
                Err(e) => (Catalog::default(), format!("{e:#}")),
            };
            app.manage(AppState {
                directory,
                catalog: Mutex::new(catalog),
                warning,
                busy: Arc::new(AtomicBool::new(false)),
                cancel: Arc::new(AtomicBool::new(false)),
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.state::<AppState>().busy.load(Ordering::SeqCst) {
                    api.prevent_close();
                    let _ = window.emit(
                        "ghostdrive:close-blocked",
                        "Операция ещё выполняется. Сначала отмените её или дождитесь завершения.",
                    );
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            bootstrap,
            get_catalog,
            save_preferences,
            select_vault,
            cancel_operation,
            preview_backup,
            create_backup,
            inspect_archive,
            verify_archive,
            restore_archive,
            install_apps
        ])
        .run(tauri::generate_context!())
        .expect("Не удалось запустить GhostDrive");
}
