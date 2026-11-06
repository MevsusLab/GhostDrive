use crate::{check_cancel, model::*};
use anyhow::{bail, Context, Result};
use std::{
    collections::HashSet,
    fs::{self, File},
    path::{Component, Path, PathBuf},
    sync::atomic::AtomicBool,
    time::SystemTime,
};
use walkdir::WalkDir;

pub const MAX_FILES: usize = 1_000_000;
pub const MAX_ARCHIVE_PATH: usize = 4096;
pub struct PreparedFile {
    pub path: PathBuf,
    pub archive_path: String,
    pub size: u64,
    pub modified: Option<SystemTime>,
}
pub struct Prepared {
    pub sources: Vec<Source>,
    pub files: Vec<PreparedFile>,
    pub bytes: u64,
    pub warnings: Vec<String>,
    pub skipped: u64,
}

const PROJECT_DEPENDENCIES: &[&str] = &[
    ".venv",
    "venv",
    "node_modules",
    "__pycache__",
    ".pytest_cache",
    ".mypy_cache",
    ".ruff_cache",
];

#[derive(Default)]
struct Issues {
    warnings: Vec<String>,
    skipped: u64,
}
impl Issues {
    fn record(&mut self, message: String) {
        self.skipped += 1;
        if self.warnings.len() < 200 {
            self.warnings.push(message);
        }
    }
    fn unreadable(
        &mut self,
        options: &BackupOptions,
        path: &Path,
        reason: impl std::fmt::Display,
    ) -> Result<()> {
        let path = path.to_string_lossy();
        let message = format!(
            "Пропущен недоступный объект: {} — {reason}",
            path.strip_prefix(r"\\?\").unwrap_or(&path)
        );
        if options.strict {
            bail!("Строгий режим: {message}");
        }
        self.record(message);
        Ok(())
    }
}

pub fn safe_relative(value: &str) -> bool {
    if value.is_empty()
        || value.len() > MAX_ARCHIVE_PATH
        || value.contains(['\\', ':', '\0'])
        || value.ends_with('/')
    {
        return false;
    }
    value.split('/').all(|part| {
        if part.is_empty()
            || part == "."
            || part == ".."
            || part.encode_utf16().count() > 255
            || part.ends_with([' ', '.'])
            || part.chars().any(|c| c < ' ' || "<>\"|?*".contains(c))
        {
            return false;
        }
        let stem = part.split('.').next().unwrap_or("").to_ascii_uppercase();
        !matches!(
            stem.as_str(),
            "CON" | "PRN" | "AUX" | "NUL" | "COM¹" | "COM²" | "COM³" | "LPT¹" | "LPT²" | "LPT³"
        ) && !(stem.len() == 4
            && (stem.starts_with("COM") || stem.starts_with("LPT"))
            && matches!(stem.as_bytes()[3], b'1'..=b'9'))
    }) && Path::new(value)
        .components()
        .all(|c| matches!(c, Component::Normal(_)))
}

#[cfg(windows)]
fn excluded_windows_attributes(attributes: u32, name_surrogate: bool) -> bool {
    // Rust FileType::is_symlink includes name-surrogate reparse points (junctions).
    // Hydrated OneDrive files may have REPARSE_POINT without being a link.
    // OFFLINE / RECALL_ON_OPEN / RECALL_ON_DATA_ACCESS require remote hydration.
    name_surrogate || attributes & (0x1000 | 0x40000 | 0x400000) != 0
}

pub fn is_link(path: &Path) -> Result<bool> {
    let meta = fs::symlink_metadata(path)?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        Ok(excluded_windows_attributes(
            meta.file_attributes(),
            meta.file_type().is_symlink(),
        ))
    }
    #[cfg(not(windows))]
    {
        Ok(meta.file_type().is_symlink())
    }
}

pub fn prepare(
    sources: &[Source],
    vault: Option<&Path>,
    cancel: &AtomicBool,
    report: &dyn Fn(Progress),
) -> Result<Prepared> {
    prepare_with_options(sources, vault, &BackupOptions::default(), cancel, report)
}

pub fn prepare_with_options(
    sources: &[Source],
    vault: Option<&Path>,
    options: &BackupOptions,
    cancel: &AtomicBool,
    report: &dyn Fn(Progress),
) -> Result<Prepared> {
    if sources.is_empty() {
        bail!("Выберите хотя бы одну папку или профиль.");
    }
    if sources.len() > 100 {
        bail!("За один раз можно сохранить не более 100 источников.");
    }
    let vault = vault
        .map(fs::canonicalize)
        .transpose()
        .context("Не удалось открыть папку хранения")?;
    let mut ids = HashSet::new();
    let mut canonical = Vec::new();
    for source in sources {
        check_cancel(cancel)?;
        if source.id.len() > 64
            || source.id.is_empty()
            || !source
                .id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
            || !ids.insert(source.id.clone())
        {
            bail!("Некорректный или повторяющийся идентификатор источника.");
        }
        if is_link(Path::new(&source.path))? {
            bail!("Источник «{}» — ссылка или недоступный локально облачный объект. Сначала скачайте файлы или выберите локальную папку.", source.label);
        }
        let path = fs::canonicalize(&source.path)
            .with_context(|| format!("Не удалось открыть «{}»", source.label))?;
        if path.parent().is_none() {
            bail!("Выберите конкретную папку вместо всего диска.");
        }
        if let Some(ref vault) = vault {
            if vault.starts_with(&path) || path.starts_with(vault) {
                bail!(
                    "Папка хранения и выбранные источники не должны находиться друг внутри друга."
                );
            }
        }
        if canonical
            .iter()
            .any(|(_, p): &(Source, PathBuf)| path.starts_with(p) || p.starts_with(&path))
        {
            bail!("Выбранные папки пересекаются. Уберите вложенную или повторяющуюся папку.");
        }
        canonical.push((source.clone(), path));
    }
    let mut files = Vec::new();
    let mut bytes = 0u64;
    let mut issues = Issues::default();
    let mut visited = 0u64;
    for (source, root) in &canonical {
        let mut walk = WalkDir::new(root).follow_links(false).into_iter();
        while let Some(entry) = walk.next() {
            check_cancel(cancel)?;
            visited += 1;
            if visited % 128 == 0 {
                report(Progress::new(
                    "scanning",
                    bytes,
                    0,
                    files.len() as u64,
                    &source.label,
                ));
            }
            let entry = match entry {
                Ok(entry) => entry,
                Err(error) => {
                    issues.unreadable(options, error.path().unwrap_or(root), &error)?;
                    continue;
                }
            };
            if options.skip_project_dependencies
                && entry.depth() > 0
                && entry.file_type().is_dir()
                && PROJECT_DEPENDENCIES.iter().any(|name| {
                    entry
                        .file_name()
                        .to_string_lossy()
                        .eq_ignore_ascii_case(name)
                })
            {
                walk.skip_current_dir();
                issues.record(format!(
                    "Исключена папка зависимостей по вашему выбору: {}",
                    entry.path().display()
                ));
                continue;
            }
            let excluded = match is_link(entry.path()) {
                Ok(excluded) => excluded,
                Err(error) => {
                    issues.unreadable(options, entry.path(), error)?;
                    if entry.file_type().is_dir() {
                        walk.skip_current_dir();
                    }
                    continue;
                }
            };
            if excluded {
                if entry.file_type().is_dir() {
                    walk.skip_current_dir();
                }
                issues.record(format!(
                    "Пропущена ссылка/облачный объект: {}",
                    entry.path().display()
                ));
                continue;
            }
            if !entry.file_type().is_file() {
                continue;
            }
            let relative = if root.is_file() {
                PathBuf::from(root.file_name().context("Нет имени файла")?)
            } else {
                entry.path().strip_prefix(root)?.to_path_buf()
            };
            let relative = relative
                .to_str()
                .context("Имя файла содержит неподдерживаемые символы")?
                .replace('\\', "/");
            let archive_path = format!("files/{}/{relative}", source.id);
            if !safe_relative(&archive_path) {
                bail!("Имя «{relative}» нельзя безопасно восстановить на Windows.");
            }
            // Opening here catches Windows sharing violations and denied read
            // permissions before the manifest commits the file count.
            let input = match File::open(entry.path()) {
                Ok(input) => input,
                Err(error) => {
                    issues.unreadable(options, entry.path(), error)?;
                    continue;
                }
            };
            let meta = match input.metadata() {
                Ok(meta) => meta,
                Err(error) => {
                    issues.unreadable(options, entry.path(), error)?;
                    continue;
                }
            };
            bytes = bytes
                .checked_add(meta.len())
                .context("Слишком большой объём данных")?;
            files.push(PreparedFile {
                path: entry.path().into(),
                archive_path,
                size: meta.len(),
                modified: meta.modified().ok(),
            });
            if files.len() > MAX_FILES {
                bail!("Превышен лимит: 1 000 000 файлов в одной копии.");
            }
            if files.len() % 200 == 0 {
                report(Progress::new(
                    "scanning",
                    bytes,
                    0,
                    files.len() as u64,
                    &source.label,
                ));
            }
        }
    }
    if issues.skipped > 0 {
        issues.warnings.push(format!(
            "Копия с пропусками: {} объектов (включая целые папки). Подробности: первые {}. Пустые папки не сохраняются.", issues.skipped, issues.warnings.len()
        ));
    }
    Ok(Prepared {
        sources: canonical.into_iter().map(|(s, _)| s).collect(),
        files,
        bytes,
        warnings: issues.warnings,
        skipped: issues.skipped,
    })
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    #[test]
    fn hydrated_onedrive_is_allowed_but_links_and_remote_placeholders_are_not() {
        assert!(!excluded_windows_attributes(0x400 | 0x10, false));
        assert!(!excluded_windows_attributes(0x400 | 0x80000, false));
        assert!(excluded_windows_attributes(0x400, true));
        for flag in [0x1000, 0x40000, 0x400000] {
            assert!(excluded_windows_attributes(0x400 | flag, false));
        }
    }

    fn test_source(root: &Path) -> Source {
        Source {
            id: "desktop".into(),
            label: "Рабочий стол".into(),
            path: root.to_string_lossy().into(),
            kind: "folder".into(),
        }
    }

    #[test]
    fn locked_file_is_skipped_with_a_report_but_strict_mode_rejects_it() {
        use std::os::windows::fs::OpenOptionsExt;
        let temp = tempfile::tempdir().unwrap();
        fs::write(temp.path().join("readable.txt"), "keep").unwrap();
        let locked = temp.path().join("locked.txt");
        fs::write(&locked, "busy").unwrap();
        let _handle = fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&locked)
            .unwrap();
        let source = test_source(temp.path());
        let cancel = AtomicBool::new(false);
        let result = prepare(std::slice::from_ref(&source), None, &cancel, &|_| {}).unwrap();
        assert_eq!(result.files.len(), 1);
        assert_eq!(result.skipped, 1);
        assert!(result.warnings.iter().any(|w| w.contains("locked.txt")));
        let strict = BackupOptions {
            strict: true,
            ..Default::default()
        };
        let error = prepare_with_options(&[source], None, &strict, &cancel, &|_| {})
            .err()
            .unwrap();
        assert!(error.to_string().contains("Строгий режим"));
    }

    #[test]
    fn inaccessible_nested_venv_directory_does_not_abort_desktop_scan() {
        use std::os::windows::fs::OpenOptionsExt;
        let temp = tempfile::tempdir().unwrap();
        fs::write(temp.path().join("document.txt"), "keep").unwrap();
        let blocked = temp.path().join("project/.venv/pytest-fixture");
        fs::create_dir_all(&blocked).unwrap();
        fs::write(blocked.join("hidden.txt"), "busy").unwrap();
        let _handle = fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .custom_flags(0x02000000)
            .open(&blocked)
            .unwrap();
        let result = prepare(
            &[test_source(temp.path())],
            None,
            &AtomicBool::new(false),
            &|_| {},
        )
        .unwrap();
        assert_eq!(result.files.len(), 1);
        assert!(result.skipped >= 1);
        assert!(result.warnings.iter().any(|w| w.contains("pytest-fixture")));
    }

    #[test]
    fn dependency_exclusion_is_opt_in_and_preserves_git_and_source_code() {
        let temp = tempfile::tempdir().unwrap();
        for name in [
            "project/.venv",
            "project/node_modules",
            "project/.git",
            "project/src",
        ] {
            fs::create_dir_all(temp.path().join(name)).unwrap();
            fs::write(temp.path().join(name).join("data.txt"), name).unwrap();
        }
        let source = test_source(temp.path());
        let cancel = AtomicBool::new(false);
        assert_eq!(
            prepare(std::slice::from_ref(&source), None, &cancel, &|_| {})
                .unwrap()
                .files
                .len(),
            4
        );
        let options = BackupOptions {
            skip_project_dependencies: true,
            ..Default::default()
        };
        let result = prepare_with_options(&[source], None, &options, &cancel, &|_| {}).unwrap();
        assert_eq!(result.files.len(), 2);
        assert_eq!(result.skipped, 2);
        assert!(result
            .files
            .iter()
            .any(|f| f.archive_path.contains(".git/")));
    }
}

pub fn preview(
    sources: &[Source],
    vault: Option<&Path>,
    cancel: &AtomicBool,
    report: &dyn Fn(Progress),
) -> Result<Preview> {
    preview_with_options(sources, vault, &BackupOptions::default(), cancel, report)
}

pub fn preview_with_options(
    sources: &[Source],
    vault: Option<&Path>,
    options: &BackupOptions,
    cancel: &AtomicBool,
    report: &dyn Fn(Progress),
) -> Result<Preview> {
    let prepared = prepare_with_options(sources, vault, options, cancel, report)?;
    Ok(Preview {
        files: prepared.files.len() as u64,
        bytes: prepared.bytes,
        warnings: prepared.warnings,
        available_bytes: vault.and_then(|p| fs2::available_space(p).ok()),
        skipped: prepared.skipped,
    })
}
