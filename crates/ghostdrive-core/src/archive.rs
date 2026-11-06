use crate::{check_cancel, inventory, model::*, scan};
use age::secrecy::SecretString;
use anyhow::{ensure, Context, Result};
use chrono::Utc;
use std::{
    collections::HashSet,
    fs::{self, File, OpenOptions},
    io::{self, BufReader, BufWriter, Read, Write},
    path::Path,
    sync::atomic::AtomicBool,
};
use tempfile::Builder;
use uuid::Uuid;

const MAX_MANIFEST: u64 = 8 * 1024 * 1024;

fn encryptor(password: &str) -> Result<age::Encryptor> {
    let mut recipient = age::scrypt::Recipient::new(SecretString::from(password.to_owned()));
    // Fixed bounded memory cost. Never invent an encryption format or a cipher.
    recipient.set_work_factor(if cfg!(test) { 10 } else { 17 });
    Ok(age::Encryptor::with_recipients(std::iter::once(
        &recipient as &dyn age::Recipient,
    ))?)
}

fn decryptor(path: &Path, password: &str) -> Result<impl Read> {
    let file = BufReader::new(File::open(path).context("Не удалось открыть архив")?);
    let decryptor =
        age::Decryptor::new_buffered(file).context("Это не поддерживаемый зашифрованный архив")?;
    ensure!(
        decryptor.is_scrypt(),
        "Архив должен быть зашифрован паролем."
    );
    let mut identity = age::scrypt::Identity::new(SecretString::from(password.to_owned()));
    identity.set_max_work_factor(18);
    decryptor
        .decrypt(std::iter::once(&identity as &dyn age::Identity))
        .context("Неверный пароль или повреждённый заголовок архива")
}

pub fn create_backup(
    name: &str,
    sources: &[Source],
    vault: &Path,
    password: &str,
    cancel: &AtomicBool,
    report: &dyn Fn(Progress),
) -> Result<Snapshot> {
    create_backup_with_options(
        name,
        sources,
        vault,
        password,
        &BackupOptions::default(),
        cancel,
        report,
    )
}

pub fn create_backup_with_options(
    name: &str,
    sources: &[Source],
    vault: &Path,
    password: &str,
    options: &BackupOptions,
    cancel: &AtomicBool,
    report: &dyn Fn(Progress),
) -> Result<Snapshot> {
    ensure!(
        password.chars().count() >= 10,
        "Пароль должен содержать не менее 10 символов."
    );
    ensure!(
        !name.trim().is_empty() && name.chars().count() <= 80,
        "Название должно содержать от 1 до 80 символов."
    );
    ensure!(vault.is_dir(), "Выберите существующую папку хранения.");
    report(Progress::new(
        "scanning",
        0,
        0,
        0,
        "Проверяем выбранные источники",
    ));
    let prepared = scan::prepare_with_options(sources, Some(vault), options, cancel, report)?;
    let files = prepared.files.len() as u64;
    ensure!(
        files > 0,
        "В выбранных источниках нет локальных файлов для копирования."
    );
    let overhead = files.saturating_mul(2048).saturating_add(16 * 1024 * 1024);
    if let Ok(free) = fs2::available_space(vault) {
        ensure!(
            free > prepared.bytes.saturating_add(overhead),
            "В папке хранения недостаточно свободного места."
        );
    }
    let now = Utc::now();
    let id = Uuid::new_v4().to_string();
    let manifest = Manifest {
        format: 1,
        id: id.clone(),
        name: name.trim().into(),
        created_at: now.to_rfc3339(),
        device: std::env::var("COMPUTERNAME").unwrap_or_else(|_| "Computer".into()),
        platform: std::env::consts::OS.into(),
        sources: prepared.sources,
        applications: inventory::applications(),
        files,
        bytes: prepared.bytes,
        warnings: prepared.warnings,
        skipped: prepared.skipped,
    };
    let mut temporary = Builder::new()
        .prefix(".ghostdrive-")
        .suffix(".partial")
        .tempfile_in(vault)?;
    let output = BufWriter::with_capacity(1024 * 1024, temporary.as_file_mut());
    report(Progress::new(
        "encrypting",
        0,
        manifest.bytes,
        0,
        "Подготавливаем шифрование",
    ));
    let encrypted = encryptor(password)?.wrap_output(output)?;
    let mut archive = tar::Builder::new(encrypted);
    let json = serde_json::to_vec(&manifest)?;
    ensure!(
        json.len() as u64 <= MAX_MANIFEST,
        "Слишком большой манифест."
    );
    let mut header = tar::Header::new_gnu();
    header.set_size(json.len() as u64);
    header.set_mode(0o600);
    header.set_cksum();
    archive.append_data(&mut header, "manifest.json", &json[..])?;
    let mut done = 0;
    for (index, file) in prepared.files.iter().enumerate() {
        check_cancel(cancel)?;
        ensure!(
            !scan::is_link(&file.path)?,
            "Файл был заменён ссылкой во время копирования."
        );
        let mut input = File::open(&file.path).with_context(|| {
            format!(
                "Не удалось прочитать {}. Закройте использующее файл приложение.",
                file.path.display()
            )
        })?;
        let before = input.metadata()?;
        ensure!(before.len() == file.size && before.modified().ok() == file.modified, "Файл изменился во время подготовки: {}. Повторите копирование после закрытия приложения.", file.path.display());
        let mut header = tar::Header::new_gnu();
        header.set_size(file.size);
        header.set_mode(0o600);
        header.set_mtime(now.timestamp() as u64);
        header.set_cksum();
        let mut reader = CountedReader {
            input: &mut input,
            cancel,
            report,
            done: &mut done,
            total: manifest.bytes,
            files: index as u64,
            current: file
                .path
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into(),
        };
        archive
            .append_data(&mut header, &file.archive_path, &mut reader)
            .with_context(|| format!("Не удалось сохранить {}", file.path.display()))?;
        let after = input.metadata()?;
        ensure!(
            after.len() == file.size && after.modified().ok() == file.modified,
            "Файл изменился во время копирования: {}. Архив не сохранён.",
            file.path.display()
        );
    }
    check_cancel(cancel)?;
    let encrypted = archive.into_inner()?;
    let mut output = encrypted.finish()?;
    output.flush()?;
    drop(output);
    temporary.as_file().sync_all()?;
    let archive_bytes = temporary.as_file().metadata()?.len();
    let final_path = fs::canonicalize(vault)?.join(format!(
        "GhostDrive-{}-{}.ghost",
        now.format("%Y%m%d-%H%M%S"),
        &id[..8]
    ));
    temporary
        .persist_noclobber(&final_path)
        .context("Не удалось завершить запись архива")?;
    report(Progress::new(
        "complete",
        manifest.bytes,
        manifest.bytes,
        files,
        "Копия сохранена",
    ));
    Ok(Snapshot {
        id,
        name: manifest.name,
        created_at: manifest.created_at,
        path: final_path.to_string_lossy().into(),
        files,
        bytes: manifest.bytes,
        archive_bytes,
        sources: manifest.sources.len(),
        applications: manifest.applications.len(),
        warnings: manifest.warnings,
        skipped: manifest.skipped,
    })
}

struct CountedReader<'a> {
    input: &'a mut File,
    cancel: &'a AtomicBool,
    report: &'a dyn Fn(Progress),
    done: &'a mut u64,
    total: u64,
    files: u64,
    current: String,
}
impl Read for CountedReader<'_> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        check_cancel(self.cancel).map_err(io::Error::other)?;
        let n = self.input.read(buf)?;
        *self.done += n as u64;
        (self.report)(Progress::new(
            "copying",
            *self.done,
            self.total,
            self.files,
            &self.current,
        ));
        Ok(n)
    }
}

fn read_manifest<R: Read>(archive: &mut tar::Archive<R>) -> Result<Manifest> {
    let mut entries = archive.entries()?.raw(true);
    let mut entry = entries.next().context("В архиве нет манифеста")??;
    ensure!(
        entry.path()?.as_ref() == Path::new("manifest.json")
            && entry.header().entry_type().is_file(),
        "Неподдерживаемая структура архива."
    );
    ensure!(
        entry.size() <= MAX_MANIFEST,
        "Манифест превышает допустимый размер."
    );
    let mut bytes = Vec::new();
    entry.read_to_end(&mut bytes)?;
    let manifest: Manifest = serde_json::from_slice(&bytes).context("Манифест повреждён")?;
    validate_manifest(&manifest)?;
    Ok(manifest)
}

fn validate_manifest(manifest: &Manifest) -> Result<()> {
    ensure!(
        manifest.format == 1,
        "Эта версия формата пока не поддерживается."
    );
    ensure!(
        manifest.files <= scan::MAX_FILES as u64
            && manifest.sources.len() <= 100
            && !manifest.sources.is_empty(),
        "Некорректный размер манифеста."
    );
    let mut ids = HashSet::new();
    for source in &manifest.sources {
        ensure!(
            source.id.len() <= 64
                && !source.id.is_empty()
                && source
                    .id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
                && ids.insert(&source.id),
            "Некорректный идентификатор источника в архиве."
        );
    }
    Ok(())
}

// Inspection intentionally reads only metadata. The UI must not call it verification.
pub fn inspect_archive(path: &Path, password: &str) -> Result<Manifest> {
    let reader = decryptor(path, password)?;
    let mut archive = tar::Archive::new(reader);
    read_manifest(&mut archive)
}

fn process_archive(
    path: &Path,
    password: &str,
    destination: Option<&Path>,
    cancel: &AtomicBool,
    report: &dyn Fn(Progress),
) -> Result<Manifest> {
    check_cancel(cancel)?;
    let mut archive = tar::Archive::new(decryptor(path, password)?);
    let mut manifest: Option<Manifest> = None;
    let mut files = 0u64;
    let mut bytes = 0u64;
    let mut seen = HashSet::new();
    let mut pending_long_path: Option<String> = None;
    // Parse raw records so TAR extensions cannot allocate arbitrary amounts of
    // memory before our limits. Our writer emits only GNU long-name extensions.
    for entry in archive.entries()?.raw(true) {
        check_cancel(cancel)?;
        let mut entry = entry.context("Повреждён архив: не удалось прочитать запись")?;
        if entry.header().entry_type().is_gnu_longname() {
            ensure!(
                manifest.is_some() && pending_long_path.is_none(),
                "Некорректная расширенная запись пути."
            );
            ensure!(
                entry.size() > 1 && entry.size() <= scan::MAX_ARCHIVE_PATH as u64 + 1,
                "Слишком длинное имя в архиве."
            );
            let mut name = Vec::new();
            entry.read_to_end(&mut name)?;
            ensure!(name.last() == Some(&0), "Некорректное расширенное имя.");
            name.pop();
            let name = String::from_utf8(name).context("Неподдерживаемая кодировка имени")?;
            ensure!(
                scan::safe_relative(&name),
                "Небезопасный расширенный путь в архиве."
            );
            pending_long_path = Some(name);
            continue;
        }
        ensure!(
            entry.header().entry_type().is_file(),
            "Архив содержит ссылку или неподдерживаемый тип записи."
        );
        let entry_path = if let Some(name) = pending_long_path.take() {
            name
        } else {
            entry
                .path()?
                .to_str()
                .context("Неподдерживаемое имя в архиве")?
                .to_owned()
        };
        if manifest.is_none() {
            ensure!(
                entry_path == "manifest.json" && entry.size() <= MAX_MANIFEST,
                "Некорректный манифест."
            );
            let mut data = Vec::new();
            entry.read_to_end(&mut data)?;
            let value: Manifest = serde_json::from_slice(&data)?;
            validate_manifest(&value)?;
            if let Some(dest) = destination {
                let overhead = value
                    .files
                    .saturating_mul(4096)
                    .saturating_add(16 * 1024 * 1024);
                ensure!(
                    fs2::available_space(dest)? > value.bytes.saturating_add(overhead),
                    "Недостаточно места для восстановления."
                );
            }
            manifest = Some(value);
            continue;
        }
        let value = manifest.as_ref().context("В архиве нет манифеста")?;
        ensure!(
            scan::safe_relative(&entry_path),
            "Небезопасный путь в архиве: {entry_path}"
        );
        let mut parts = entry_path.split('/');
        ensure!(
            parts.next() == Some("files"),
            "Неизвестная запись в архиве."
        );
        let source_id = parts.next().context("Нет идентификатора источника")?;
        ensure!(
            value.sources.iter().any(|s| s.id == source_id) && parts.next().is_some(),
            "Неизвестный источник в архиве."
        );
        ensure!(
            seen.insert(entry_path.to_lowercase()),
            "Повторяющийся путь в архиве."
        );
        files += 1;
        bytes = bytes
            .checked_add(entry.size())
            .context("Превышен допустимый размер архива")?;
        ensure!(
            files <= value.files && bytes <= value.bytes,
            "Содержимое не соответствует манифесту."
        );
        let mut output: Box<dyn Write> = if let Some(dest) = destination {
            let target = dest.join(&entry_path);
            fs::create_dir_all(target.parent().context("Нет родительской папки")?)?;
            Box::new(
                OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .open(&target)?,
            )
        } else {
            Box::new(io::sink())
        };
        let mut buffer = [0u8; 64 * 1024];
        let mut copied = 0u64;
        loop {
            check_cancel(cancel)?;
            let n = entry
                .read(&mut buffer)
                .context("Архив повреждён или обрезан")?;
            if n == 0 {
                break;
            }
            output.write_all(&buffer[..n])?;
            copied += n as u64;
            report(Progress::new(
                if destination.is_some() {
                    "restoring"
                } else {
                    "verifying"
                },
                bytes - entry.size() + copied,
                value.bytes,
                files - 1,
                entry_path.rsplit('/').next().unwrap_or(""),
            ));
        }
        output.flush()?;
        ensure!(copied == entry.size(), "Файл в архиве обрезан.");
    }
    ensure!(
        pending_long_path.is_none(),
        "Архив обрезан после расширенного имени."
    );
    let manifest = manifest.context("В архиве нет манифеста")?;
    ensure!(
        files == manifest.files && bytes == manifest.bytes,
        "Архив неполный: число файлов или объём не совпадает."
    );
    // TAR ends before the encrypted stream. Read to authenticated EOF, including the
    // final age chunk; otherwise a truncated ciphertext could look like a valid TAR.
    let mut reader = archive.into_inner();
    let mut buffer = [0u8; 64 * 1024];
    let mut trailing = 0usize;
    loop {
        check_cancel(cancel)?;
        let n = reader
            .read(&mut buffer)
            .context("Не пройдена проверка целостности архива")?;
        if n == 0 {
            break;
        }
        trailing += n;
        ensure!(
            trailing <= 1024 * 1024 && buffer[..n].iter().all(|b| *b == 0),
            "Лишние данные после конца архива."
        );
    }
    check_cancel(cancel)?;
    report(Progress::new(
        "complete",
        bytes,
        bytes,
        files,
        "Проверка целостности завершена",
    ));
    Ok(manifest)
}

pub fn verify_archive(
    path: &Path,
    password: &str,
    cancel: &AtomicBool,
    report: &dyn Fn(Progress),
) -> Result<Manifest> {
    process_archive(path, password, None, cancel, report)
}

pub fn restore_archive(
    path: &Path,
    destination: &Path,
    password: &str,
    cancel: &AtomicBool,
    report: &dyn Fn(Progress),
) -> Result<RestoreResult> {
    ensure!(
        destination.is_dir(),
        "Выберите существующую папку для восстановления."
    );
    let destination = fs::canonicalize(destination)?;
    let staging = Builder::new()
        .prefix(".ghostdrive-restore-")
        .tempdir_in(&destination)?;
    let manifest = process_archive(path, password, Some(staging.path()), cancel, report)?;
    check_cancel(cancel)?;
    fs::write(
        staging.path().join("ghostdrive-manifest.json"),
        serde_json::to_vec_pretty(&manifest)?,
    )?;
    let final_path = destination.join(format!(
        "GhostDrive-Restore-{}-{}",
        Utc::now().format("%Y%m%d-%H%M%S"),
        &Uuid::new_v4().to_string()[..8]
    ));
    // Rename publishes only a fully authenticated restore. The destination is new.
    fs::rename(staging.path(), &final_path)
        .context("Не удалось опубликовать восстановленную папку")?;
    let _ = staging.keep();
    Ok(RestoreResult {
        path: final_path.to_string_lossy().into(),
        manifest,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    const PASSWORD: &str = "correct horse battery staple";
    fn fixture() -> (tempfile::TempDir, Source, std::path::PathBuf) {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("source");
        let vault = temp.path().join("vault");
        fs::create_dir_all(root.join("вложенная")).unwrap();
        fs::create_dir(&vault).unwrap();
        fs::write(root.join("вложенная/файл.txt"), "Привет, GhostDrive 🏍").unwrap();
        fs::write(root.join("empty"), "").unwrap();
        fs::write(root.join("large.bin"), vec![42u8; 200_000]).unwrap();
        let source = Source {
            id: "documents".into(),
            label: "Документы".into(),
            path: root.to_str().unwrap().into(),
            kind: "folder".into(),
        };
        (temp, source, vault)
    }
    #[test]
    fn encrypted_roundtrip_unicode_empty_and_multichunk() {
        let (temp, source, vault) = fixture();
        let cancel = AtomicBool::new(false);
        let snapshot =
            create_backup("Мой ноут", &[source], &vault, PASSWORD, &cancel, &|_| {}).unwrap();
        let bytes = fs::read(&snapshot.path).unwrap();
        assert!(!bytes.windows(9).any(|s| s == b"large.bin"));
        assert_eq!(
            inspect_archive(Path::new(&snapshot.path), PASSWORD)
                .unwrap()
                .files,
            3
        );
        assert!(inspect_archive(Path::new(&snapshot.path), "wrong").is_err());
        assert_eq!(
            verify_archive(Path::new(&snapshot.path), PASSWORD, &cancel, &|_| {})
                .unwrap()
                .files,
            3
        );
        let destination = temp.path().join("restored");
        fs::create_dir(&destination).unwrap();
        let restored = restore_archive(
            Path::new(&snapshot.path),
            &destination,
            PASSWORD,
            &cancel,
            &|_| {},
        )
        .unwrap();
        assert_eq!(
            fs::read_to_string(
                Path::new(&restored.path).join("files/documents/вложенная/файл.txt")
            )
            .unwrap(),
            "Привет, GhostDrive 🏍"
        );
        assert_eq!(
            fs::metadata(Path::new(&restored.path).join("files/documents/large.bin"))
                .unwrap()
                .len(),
            200_000
        );
        assert_eq!(
            fs::metadata(Path::new(&restored.path).join("files/documents/empty"))
                .unwrap()
                .len(),
            0
        );
    }

    #[cfg(windows)]
    #[test]
    fn backup_with_locked_file_remains_verifiable_and_preserves_skip_report() {
        use std::os::windows::fs::OpenOptionsExt;
        let (temp, source, vault) = fixture();
        let locked_path = Path::new(&source.path).join("locked.txt");
        fs::write(&locked_path, "busy").unwrap();
        let _lock = OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&locked_path)
            .unwrap();
        let cancel = AtomicBool::new(false);
        let snapshot = create_backup(
            "Desktop with skips",
            &[source],
            &vault,
            PASSWORD,
            &cancel,
            &|_| {},
        )
        .unwrap();
        assert_eq!(snapshot.skipped, 1);
        assert_eq!(snapshot.files, 3);
        let manifest =
            verify_archive(Path::new(&snapshot.path), PASSWORD, &cancel, &|_| {}).unwrap();
        assert_eq!(manifest.skipped, 1);
        assert!(manifest.warnings.iter().any(|w| w.contains("locked.txt")));
        let restore = restore_archive(
            Path::new(&snapshot.path),
            temp.path(),
            PASSWORD,
            &cancel,
            &|_| {},
        )
        .unwrap();
        assert!(!Path::new(&restore.path)
            .join("files/documents/locked.txt")
            .exists());
        assert!(Path::new(&restore.path)
            .join("files/documents/large.bin")
            .exists());
    }

    #[test]
    fn previous_manifests_without_skip_counter_are_still_readable() {
        let (_temp, source, vault) = fixture();
        let snapshot = create_backup(
            "old metadata",
            &[source],
            &vault,
            PASSWORD,
            &AtomicBool::new(false),
            &|_| {},
        )
        .unwrap();
        let manifest = inspect_archive(Path::new(&snapshot.path), PASSWORD).unwrap();
        let mut json = serde_json::to_value(manifest).unwrap();
        json.as_object_mut().unwrap().remove("skipped");
        assert_eq!(serde_json::from_value::<Manifest>(json).unwrap().skipped, 0);
    }
    #[test]
    fn tampering_truncation_and_cancellation_never_publish_restore() {
        let (temp, source, vault) = fixture();
        let cancel = AtomicBool::new(false);
        let snapshot =
            create_backup("test", &[source], &vault, PASSWORD, &cancel, &|_| {}).unwrap();
        let original = fs::read(&snapshot.path).unwrap();
        let destination = temp.path().join("dest");
        fs::create_dir(&destination).unwrap();
        fs::write(destination.join("existing.txt"), "keep me").unwrap();
        for cut in [1, 16, 60_000] {
            let broken = vault.join(format!("cut-{cut}.ghost"));
            fs::write(&broken, &original[..original.len() - cut]).unwrap();
            assert!(restore_archive(&broken, &destination, PASSWORD, &cancel, &|_| {}).is_err());
        }
        let mut tampered = original.clone();
        let index = tampered.len() / 2;
        tampered[index] ^= 1;
        let broken = vault.join("tampered.ghost");
        fs::write(&broken, tampered).unwrap();
        assert!(restore_archive(&broken, &destination, PASSWORD, &cancel, &|_| {}).is_err());
        cancel.store(true, std::sync::atomic::Ordering::Relaxed);
        assert!(restore_archive(
            Path::new(&snapshot.path),
            &destination,
            PASSWORD,
            &cancel,
            &|_| {}
        )
        .is_err());
        assert_eq!(fs::read_dir(&destination).unwrap().count(), 1);
        assert_eq!(
            fs::read_to_string(destination.join("existing.txt")).unwrap(),
            "keep me"
        );
    }
    #[test]
    fn rejects_recursive_vault_and_duplicate_sources() {
        let (_temp, source, vault) = fixture();
        let cancel = AtomicBool::new(false);
        let nested = Path::new(&source.path).join("backup");
        fs::create_dir(&nested).unwrap();
        assert!(create_backup(
            "test",
            std::slice::from_ref(&source),
            &nested,
            PASSWORD,
            &cancel,
            &|_| {}
        )
        .is_err());
        assert!(create_backup(
            "test",
            &[source.clone(), source],
            &vault,
            PASSWORD,
            &cancel,
            &|_| {}
        )
        .is_err());
        assert_eq!(fs::read_dir(vault).unwrap().count(), 0);
    }
    #[test]
    fn cancelled_backup_removes_partial_archive() {
        let (_temp, source, vault) = fixture();
        let cancel = AtomicBool::new(false);
        let report = |p: Progress| {
            if p.phase == "copying" {
                cancel.store(true, std::sync::atomic::Ordering::Relaxed);
            }
        };
        assert!(create_backup("test", &[source], &vault, PASSWORD, &cancel, &report).is_err());
        assert_eq!(fs::read_dir(vault).unwrap().count(), 0);
    }
    #[test]
    fn portable_paths_reject_traversal_ads_and_windows_devices() {
        for path in [
            "../secret",
            "/absolute",
            "files/a/../../bad",
            "files/a/C:ads",
            "files\\a\\bad",
            "files/a/NUL.txt",
            "files/a/COM1",
            "files/a/COM¹.txt",
            "files/a/x.",
            "files/a/x ",
            "files//bad",
        ] {
            assert!(!scan::safe_relative(path), "{path}");
        }
        assert!(scan::safe_relative("files/documents/Привет/normal.txt"));
        assert!(!scan::safe_relative(&format!(
            "files/a/{}",
            "x".repeat(256)
        )));
    }
    #[test]
    fn long_unicode_names_roundtrip_through_bounded_gnu_extension() {
        let (temp, source, vault) = fixture();
        let name = format!("{}.txt", "д".repeat(90));
        fs::write(Path::new(&source.path).join(&name), "long unicode path").unwrap();
        let cancel = AtomicBool::new(false);
        let snapshot =
            create_backup("long path", &[source], &vault, PASSWORD, &cancel, &|_| {}).unwrap();
        let restored = restore_archive(
            Path::new(&snapshot.path),
            temp.path(),
            PASSWORD,
            &cancel,
            &|_| {},
        )
        .unwrap();
        assert_eq!(restored.manifest.files, 4);
        assert_eq!(
            fs::read_to_string(Path::new(&restored.path).join("files/documents").join(name))
                .unwrap(),
            "long unicode path"
        );
    }

    #[test]
    fn oversized_gnu_path_is_rejected_before_allocating_its_payload() {
        let (temp, source, vault) = fixture();
        let path = vault.join("oversized.ghost");
        let encrypted = encryptor(PASSWORD)
            .unwrap()
            .wrap_output(File::create(&path).unwrap())
            .unwrap();
        let mut tar = tar::Builder::new(encrypted);
        let manifest = Manifest {
            format: 1,
            id: "x".into(),
            name: "oversized".into(),
            created_at: "".into(),
            device: "".into(),
            platform: "windows".into(),
            sources: vec![source],
            applications: vec![],
            files: 1,
            bytes: 1,
            warnings: vec![],
            skipped: 0,
        };
        let json = serde_json::to_vec(&manifest).unwrap();
        let mut header = tar::Header::new_gnu();
        header.set_size(json.len() as u64);
        header.set_mode(0o600);
        header.set_cksum();
        tar.append_data(&mut header, "manifest.json", &json[..])
            .unwrap();
        let mut header = tar::Header::new_gnu();
        header.set_entry_type(tar::EntryType::GNULongName);
        let payload = vec![b'x'; scan::MAX_ARCHIVE_PATH + 2];
        header.set_size(payload.len() as u64);
        header.set_cksum();
        tar.append_data(&mut header, "././@LongLink", &payload[..])
            .unwrap();
        tar.into_inner().unwrap().finish().unwrap();
        let result = restore_archive(
            &path,
            temp.path(),
            PASSWORD,
            &AtomicBool::new(false),
            &|_| {},
        );
        assert!(format!("{:#}", result.unwrap_err()).contains("Слишком длинное имя"));
    }
    #[test]
    fn authenticated_malicious_entry_is_rejected() {
        let (temp, source, vault) = fixture();
        let path = vault.join("evil.ghost");
        let encrypted = encryptor(PASSWORD)
            .unwrap()
            .wrap_output(File::create(&path).unwrap())
            .unwrap();
        let mut tar = tar::Builder::new(encrypted);
        let manifest = Manifest {
            format: 1,
            id: "x".into(),
            name: "evil".into(),
            created_at: "".into(),
            device: "".into(),
            platform: "windows".into(),
            sources: vec![source],
            applications: vec![],
            files: 1,
            bytes: 4,
            warnings: vec![],
            skipped: 0,
        };
        let json = serde_json::to_vec(&manifest).unwrap();
        let mut header = tar::Header::new_gnu();
        header.set_size(json.len() as u64);
        header.set_mode(0o600);
        header.set_cksum();
        tar.append_data(&mut header, "manifest.json", &json[..])
            .unwrap();
        let mut header = tar::Header::new_gnu();
        header.set_size(4);
        header.set_mode(0o600);
        header.set_cksum();
        tar.append_data(&mut header, "files/documents/NUL.txt", &b"evil"[..])
            .unwrap();
        tar.into_inner().unwrap().finish().unwrap();
        let cancel = AtomicBool::new(false);
        assert!(restore_archive(&path, temp.path(), PASSWORD, &cancel, &|_| {}).is_err());
        assert!(!temp.path().join("NUL.txt").exists());
        assert!(!fs::read_dir(temp.path()).unwrap().any(|e| e
            .unwrap()
            .file_name()
            .to_string_lossy()
            .starts_with(".ghostdrive-restore")));
    }
}
