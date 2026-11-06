use crate::model::VaultInfo;
use anyhow::{ensure, Context, Result};
use std::{fs, io::Write, path::Path};

pub fn normalize_network_path(input: &str) -> Result<String> {
    let value = input.trim().replace('/', "\\");
    let value = if let Some(rest) = value.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}")
    } else {
        value
    };
    let tail = value.strip_prefix(r"\\").context(r"Введите сетевую папку в формате \\NAS\Backups. Для подключённого диска Z: используйте выбор через Проводник.")?;
    let parts: Vec<_> = tail.trim_end_matches('\\').split('\\').collect();
    ensure!(
        parts.len() >= 2
            && parts.iter().all(|part| !part.is_empty()
                && *part != "."
                && *part != ".."
                && !part.ends_with([' ', '.'])
                && !part
                    .chars()
                    .any(|c| c.is_control() || r#":*?"<>|"#.contains(c))),
        r"Нужны имя компьютера/NAS и общая папка: \\NAS\Backups. Ссылка http:// или адрес SFTP сюда не подходят."
    );
    Ok(format!(r"\\{}", parts.join("\\")))
}

pub fn check_vault(input: &str, network: bool) -> Result<VaultInfo> {
    let path = if network {
        normalize_network_path(input)?
    } else {
        input.trim().to_owned()
    };
    ensure!(!path.is_empty(), "Выберите папку хранения.");
    let path_ref = Path::new(&path);
    ensure!(
        path_ref.is_absolute(),
        "Нужен полный путь к папке хранения."
    );
    let hint = if network {
        "Сетевая папка недоступна. Проверьте адрес, подключение и права записи. Если нужен вход, откройте этот адрес в Проводнике Windows и подключитесь, затем повторите проверку."
    } else {
        "Папка недоступна. Проверьте, что диск подключён и у вас есть права записи."
    };
    ensure!(
        fs::metadata(path_ref).context(hint)?.is_dir(),
        "Указанный путь не является папкой."
    );
    // Only a random probe created by this operation is written/deleted. No user
    // files, network credentials, shares or Windows settings are modified.
    let mut probe = tempfile::Builder::new()
        .prefix(".ghostdrive-write-check-")
        .tempfile_in(path_ref)
        .context(hint)?;
    probe
        .write_all(b"GhostDrive storage write check\n")
        .context(hint)?;
    probe.as_file().sync_all().context(hint)?;
    probe
        .close()
        .context("Папка доступна для записи, но не удалось удалить проверочный файл")?;
    let available_bytes = fs2::available_space(path_ref).ok();
    Ok(VaultInfo {
        path,
        network,
        available_bytes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn unc_paths_are_normalized_without_accepting_urls_or_devices() {
        for path in [
            r"\\NAS\Backups",
            r"\\NAS\Backups\",
            "//NAS/Backups",
            r"\\?\UNC\NAS\Backups",
        ] {
            assert_eq!(normalize_network_path(path).unwrap(), r"\\NAS\Backups");
        }
        assert_eq!(
            normalize_network_path(r"\\NAS\Backups\GhostDrive").unwrap(),
            r"\\NAS\Backups\GhostDrive"
        );
        for path in [
            "",
            "https://server/share",
            "sftp://nas",
            r"\\NAS",
            r"\\NAS\",
            r"\\.\C:",
            r"\\?\GLOBALROOT\Device",
            r"\\NAS\Backups\..\Secret",
            r"\\NAS\Backups:ads",
        ] {
            assert!(normalize_network_path(path).is_err(), "{path}");
        }
    }
    #[test]
    fn local_write_probe_is_cleaned_up_and_existing_files_are_untouched() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("keep.txt"), "keep").unwrap();
        let info = check_vault(dir.path().to_str().unwrap(), false).unwrap();
        assert!(!info.network);
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
        assert_eq!(
            fs::read_to_string(dir.path().join("keep.txt")).unwrap(),
            "keep"
        );
        assert!(check_vault(dir.path().join("missing").to_str().unwrap(), false).is_err());
    }
}
