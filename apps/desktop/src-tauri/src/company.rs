//! The tenant's company row, read from the local database.
//!
//! The currency, language and timezone a till uses live on this row. The sync
//! engine replicates it into the local `companies` collection, so the app reads
//! it with no network at all: a shop that has never been online since install
//! must still open with its own money and language instead of blanks.
//!
//! This module deliberately has no Tauri dependency, so it compiles and runs in a
//! plain `cargo build` and can be exercised against a real database without
//! building the whole desktop shell.

use mongodb::bson::doc;
use mongodb::options::ClientOptions;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::time::Duration;

#[derive(Debug, Serialize, Deserialize)]
pub struct CompanyRow {
    #[serde(rename = "_id")]
    pub id: String,
    pub name: String,
    pub business_type: Option<String>,
    pub default_currency: String,
    pub default_language: String,
    pub timezone: String,
}

/// Reads the company row from the local database.
///
/// `Ok(None)` means the row is not there yet (a fresh install before the first
/// sync). `Err(message)` means the database could not be read at all, so the
/// caller can tell "no data yet" from "the database is down". It never panics: a
/// missing, locked or unreachable database is an error string.
pub fn read_company_row(
    uri: &str,
    db_name: &str,
    company_id: Option<&str>,
) -> Result<Option<CompanyRow>, String> {
    let mut options = ClientOptions::parse(uri)
        .map_err(|error| format!("local database configuration is invalid: {error}"))?;
    options.server_selection_timeout = Some(Duration::from_secs(3));
    options.connect_timeout = Some(Duration::from_secs(3));
    options.app_name = Some("smart-retail-os-desktop".to_string());

    let client = mongodb::sync::Client::with_options(options)
        .map_err(|error| format!("cannot open the local database: {error}"))?;

    // One tenant per install: with no company id we take the only row there is.
    // An empty id is the same as none, so a session that carries "" cannot make
    // the query look for a company whose id is the empty string.
    let filter = match company_id.filter(|id| !id.is_empty()) {
        Some(id) => doc! { "_id": id, "is_deleted": { "$ne": true } },
        None => doc! { "is_deleted": { "$ne": true } },
    };

    client
        .database(db_name)
        .collection::<CompanyRow>("companies")
        .find_one(filter, None)
        .map_err(|error| format!("cannot read the company row from the local database: {error}"))
}

/// The database the installer provisioned, from `<data root>/config/desktop.json`.
pub fn local_database(data_root: &str) -> (String, String) {
    let fallback = (
        "mongodb://127.0.0.1:27017".to_string(),
        "smart_retail_os".to_string(),
    );
    let config = Path::new(data_root).join("config").join("desktop.json");
    let contents = match std::fs::read_to_string(config) {
        Ok(contents) => contents,
        Err(_) => return fallback,
    };
    let parsed: serde_json::Value = match serde_json::from_str(&contents) {
        Ok(parsed) => parsed,
        Err(_) => return fallback,
    };
    let uri = parsed["database"]["uri"]
        .as_str()
        .map(str::to_string)
        .unwrap_or(fallback.0);
    let name = parsed["database"]["name"]
        .as_str()
        .map(str::to_string)
        .unwrap_or(fallback.1);
    (uri, name)
}

#[derive(Deserialize)]
struct SessionUser {
    #[serde(rename = "companyId")]
    company_id: Option<String>,
}

#[derive(Deserialize)]
struct SessionFile {
    user: Option<SessionUser>,
}

/// The signed-in user's company, from the auth session the shell already keeps.
pub fn company_id_from_session_file(path: &Path) -> Option<String> {
    let contents = std::fs::read_to_string(path).ok()?;
    let session: SessionFile = serde_json::from_str(&contents).ok()?;
    session.user.and_then(|user| user.company_id)
}
