use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct BackupOptions {
    pub strict: bool,
    pub skip_project_dependencies: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    pub id: String,
    pub label: String,
    pub path: String,
    pub kind: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Application {
    pub name: String,
    pub version: String,
    pub publisher: String,
    pub package_id: Option<String>,
    pub linux: String,
    pub profile: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemInfo {
    pub device: String,
    pub platform: String,
    pub arch: String,
    pub sources: Vec<Source>,
    pub applications: Vec<Application>,
    pub winget: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub format: u32,
    pub id: String,
    pub name: String,
    pub created_at: String,
    pub device: String,
    pub platform: String,
    pub sources: Vec<Source>,
    pub applications: Vec<Application>,
    pub files: u64,
    pub bytes: u64,
    pub warnings: Vec<String>,
    #[serde(default)]
    pub skipped: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub id: String,
    pub name: String,
    pub created_at: String,
    pub path: String,
    pub files: u64,
    pub bytes: u64,
    pub archive_bytes: u64,
    pub sources: usize,
    pub applications: usize,
    pub warnings: Vec<String>,
    #[serde(default)]
    pub skipped: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub files: u64,
    pub bytes: u64,
    pub warnings: Vec<String>,
    pub available_bytes: Option<u64>,
    pub skipped: u64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultInfo {
    pub path: String,
    pub network: bool,
    pub available_bytes: Option<u64>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub phase: String,
    pub done: u64,
    pub total: u64,
    pub files: u64,
    pub current: String,
}

impl Progress {
    pub fn new(phase: &str, done: u64, total: u64, files: u64, current: impl Into<String>) -> Self {
        Self {
            phase: phase.into(),
            done,
            total,
            files,
            current: current.into(),
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreResult {
    pub path: String,
    pub manifest: Manifest,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    pub at: String,
    pub kind: String,
    pub name: String,
    pub detail: String,
    pub success: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Catalog {
    pub vault: String,
    pub snapshots: Vec<Snapshot>,
    pub history: Vec<HistoryEntry>,
    #[serde(default)]
    pub skip_intro: bool,
}
