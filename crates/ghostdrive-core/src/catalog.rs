use crate::model::*;
use anyhow::{Context, Result};
use chrono::Utc;
use std::{fs, io::Write, path::Path};
use tempfile::NamedTempFile;

pub fn load(directory: &Path) -> Result<Catalog> {
    let path = directory.join("catalog.json");
    if !path.exists() {
        return Ok(Catalog::default());
    }
    let bytes = fs::read(path).context("Не удалось прочитать локальную историю")?;
    serde_json::from_slice(&bytes).context(
        "Локальная история повреждена. Архивы .ghost от неё не зависят и доступны через импорт.",
    )
}

pub fn save(directory: &Path, catalog: &Catalog) -> Result<()> {
    fs::create_dir_all(directory)?;
    let mut file = NamedTempFile::new_in(directory)?;
    file.write_all(&serde_json::to_vec_pretty(catalog)?)?;
    file.as_file().sync_all()?;
    file.persist(directory.join("catalog.json"))
        .context("Не удалось сохранить локальную историю")?;
    Ok(())
}

pub fn event(catalog: &mut Catalog, kind: &str, name: &str, detail: &str, success: bool) {
    catalog.history.insert(
        0,
        HistoryEntry {
            at: Utc::now().to_rfc3339(),
            kind: kind.into(),
            name: name.into(),
            detail: detail.into(),
            success,
        },
    );
    catalog.history.truncate(200);
}
