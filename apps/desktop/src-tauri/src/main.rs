// Smart Retail OS — Tauri Desktop Shell
// Rust main entry point

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use tauri::Manager;

mod company;

#[derive(Debug, Serialize, Deserialize)]
struct AuthUser {
    id: String,
    email: String,
    name: String,
    companyId: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
struct AuthSessionStorageEntry {
    token: String,
    user: Option<AuthUser>,
}

fn auth_session_path(app_handle: &tauri::AppHandle) -> Result<PathBuf, String> {
    app_handle
        .path_resolver()
        .app_data_dir()
        .map(|dir| dir.join("auth-session.json"))
        .ok_or_else(|| "Could not resolve app data directory.".to_string())
}

// ─── Health Check Command ────────────────────────────────────────────────────

/// Returns the current app health status.
/// Called from the frontend as: invoke('health_check')
#[tauri::command]
fn health_check() -> serde_json::Value {
    serde_json::json!({
        "status": "ok",
        "version": env!("CARGO_PKG_VERSION"),
        "platform": "desktop",
    })
}

// ─── App Data Directory Command ──────────────────────────────────────────────

/// Returns the path to the app-local data directory.
/// Used by the Node.js bootstrap to locate the MongoDB data files.
#[tauri::command]
fn get_app_data_dir(app_handle: tauri::AppHandle) -> Result<String, String> {
    app_handle
        .path_resolver()
        .app_data_dir()
        .map(|p| p.to_string_lossy().to_string())
        .ok_or_else(|| "Could not resolve app data directory.".to_string())
}

// ─── Auth Session Storage Commands ────────────────────────────────────────────

#[tauri::command]
fn get_auth_session(app_handle: tauri::AppHandle) -> Result<Option<AuthSessionStorageEntry>, String> {
    let path = auth_session_path(&app_handle)?;
    if !path.exists() {
        return Ok(None);
    }

    let contents = fs::read_to_string(&path).map_err(|err| err.to_string())?;
    let session = serde_json::from_str(&contents).map_err(|err| err.to_string())?;
    Ok(Some(session))
}

#[tauri::command]
fn save_auth_session(
    app_handle: tauri::AppHandle,
    session: AuthSessionStorageEntry,
) -> Result<(), String> {
    let path = auth_session_path(&app_handle)?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|err| err.to_string())?;
    }

    let data = serde_json::to_string_pretty(&session).map_err(|err| err.to_string())?;
    fs::write(&path, data).map_err(|err| err.to_string())?;
    Ok(())
}

#[tauri::command]
fn clear_auth_session(app_handle: tauri::AppHandle) -> Result<(), String> {
    let path = auth_session_path(&app_handle)?;
    if path.exists() {
        fs::remove_file(&path).map_err(|err| err.to_string())?;
    }
    Ok(())
}

// ─── Desktop Health Status Command ─────────────────────────────────────────────

#[tauri::command]
fn desktop_health_status() -> serde_json::Value {
    serde_json::json!({
        "dbConnected": false,
        "encryptionActive": false,
    })
}

// ─── Company row (currency, language, timezone) ───────────────────────────────

/// The tenant's company row for the screens that show money and language.
///
/// Contract: no arguments; `{ _id, name, business_type, default_currency,
/// default_language, timezone }` or null when there is no row yet; an error
/// string when the local database cannot be read.
#[tauri::command]
fn get_company_row(app_handle: tauri::AppHandle) -> Result<Option<company::CompanyRow>, String> {
    let (uri, db_name) = company::local_database(DATA_ROOT);
    let company_id = auth_session_path(&app_handle)
        .ok()
        .and_then(|path| company::company_id_from_session_file(&path));
    company::read_company_row(&uri, &db_name, company_id.as_deref())
}

// ─── Local data folder gate ───────────────────────────────────────────────────

/// The product's data folder. Mirrors DEFAULT_DATA_ROOT in
/// packages/infrastructure/desktop-provisioning/src/paths.ts; the installer and
/// the provisioning bundle write it, and the app refuses to start without it.
const DATA_ROOT: &str = r"C:\SmartRetailOS";

fn data_root_problem(root: &str) -> Option<String> {
    let root_path = std::path::Path::new(root);
    if !root_path.exists() {
        return Some(format!(
            "Smart Retail OS cannot start.\n\nThe data folder {root} does not exist.\n\n\
             Reconnect the drive or restore the folder from a backup, then start the app again.\n\
             The app will not create a second, empty database."
        ));
    }
    if !root_path.is_dir() {
        return Some(format!("Smart Retail OS cannot start.\n\n{root} is not a folder."));
    }
    let config = root_path.join("config").join("desktop.json");
    let state = root_path.join("config").join("provisioning-state.json");
    if !config.exists() || !state.exists() {
        return Some(format!(
            "Smart Retail OS cannot start.\n\nThe folder {root} exists but the database has not \
             been provisioned. Run the installer again."
        ));
    }
    let data = root_path.join("data");
    match fs::read_dir(&data) {
        Ok(entries) => {
            if entries.count() == 0 {
                return Some(format!(
                    "Smart Retail OS cannot start.\n\nThe database folder {root}\\data is empty. \
                     Restore it from a backup before starting the app."
                ));
            }
        }
        Err(_) => {
            return Some(format!(
                "Smart Retail OS cannot start.\n\nThe database folder {root}\\data is missing or \
                 not readable. Restore it from a backup before starting the app."
            ));
        }
    }
    None
}

/// Reports the data folder state to the frontend so it can show the same message
/// the native check uses. Read-only: it never creates or repairs anything.
#[tauri::command]
fn data_root_status() -> serde_json::Value {
    match data_root_problem(DATA_ROOT) {
        None => serde_json::json!({ "ok": true, "dataRoot": DATA_ROOT, "message": null }),
        Some(message) => serde_json::json!({ "ok": false, "dataRoot": DATA_ROOT, "message": message }),
    }
}

// ─── Main ────────────────────────────────────────────────────────────────────

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            health_check,
            data_root_status,
            get_company_row,
            get_app_data_dir,
            get_auth_session,
            save_auth_session,
            clear_auth_session,
            desktop_health_status,
        ])
        .setup(|app| {
            // Refuse to start on an installation whose database is not where it
            // should be. Coming up empty would look like a shop that lost its data.
            if let Some(problem) = data_root_problem(DATA_ROOT) {
                eprintln!("{problem}");
                std::process::exit(1);
            }
            if let Some(data_dir) = app.path_resolver().app_data_dir() {
                std::fs::create_dir_all(&data_dir).map_err(|e| {
                    eprintln!("[Smart Retail OS] Failed to create data dir: {e}");
                    e
                })?;
                println!(
                    "[Smart Retail OS] App data directory: {}",
                    data_dir.display()
                );
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Smart Retail OS desktop application");
}
