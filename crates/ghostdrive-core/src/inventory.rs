use crate::model::{Application, Source, SystemInfo};
use std::{collections::BTreeMap, path::PathBuf};

// An archive may describe applications; it can never supply an executable or command.
pub const PACKAGES: &[(&str, &[&str], &str)] = &[
    (
        "Microsoft.VisualStudioCode",
        &["microsoft visual studio code", "visual studio code"],
        "native",
    ),
    (
        "Telegram.TelegramDesktop",
        &["telegram desktop", "telegram"],
        "native",
    ),
    ("Valve.Steam", &["steam"], "review"),
    ("Discord.Discord", &["discord"], "native"),
    ("Mozilla.Firefox", &["mozilla firefox", "firefox"], "native"),
    ("Google.Chrome", &["google chrome"], "native"),
    ("VideoLAN.VLC", &["vlc media player", "vlc"], "native"),
    ("OBSProject.OBSStudio", &["obs studio"], "native"),
    ("Git.Git", &["git"], "native"),
    ("7zip.7zip", &["7-zip"], "review"),
    (
        "Microsoft.PowerToys",
        &["powertoys", "microsoft powertoys"],
        "windows",
    ),
    ("Notepad++.Notepad++", &["notepad++"], "review"),
    ("Spotify.Spotify", &["spotify"], "native"),
    ("Obsidian.Obsidian", &["obsidian"], "native"),
];

pub fn allowed_package(id: &str) -> bool {
    PACKAGES.iter().any(|p| p.0 == id)
}

pub fn identify(name: &str, version: String, publisher: String) -> Application {
    let lower = name.to_lowercase();
    let matched = PACKAGES.iter().find(|(_, names, _)| {
        names.iter().any(|n| {
            lower == *n
                || lower
                    .strip_prefix(n)
                    .is_some_and(|tail| tail.starts_with([' ', '(', '-']))
        })
    });
    Application {
        name: name.into(),
        version,
        publisher,
        package_id: matched.map(|p| p.0.into()),
        linux: matched.map_or("unknown", |p| p.2).into(),
        profile: matched.is_some_and(|p| p.0 == "Microsoft.VisualStudioCode"),
    }
}

#[cfg(windows)]
pub fn applications() -> Vec<Application> {
    use winreg::{enums::*, RegKey};
    let mut apps = BTreeMap::new();
    for hive in [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE] {
        for flags in [KEY_READ | KEY_WOW64_64KEY, KEY_READ | KEY_WOW64_32KEY] {
            let Ok(root) = RegKey::predef(hive).open_subkey_with_flags(
                "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
                flags,
            ) else {
                continue;
            };
            for key in root.enum_keys().flatten() {
                let Ok(app) = root.open_subkey_with_flags(key, KEY_READ) else {
                    continue;
                };
                if app.get_value::<u32, _>("SystemComponent").unwrap_or(0) == 1 {
                    continue;
                }
                let Ok(name) = app.get_value::<String, _>("DisplayName") else {
                    continue;
                };
                if name.trim().is_empty() {
                    continue;
                }
                let version = app.get_value("DisplayVersion").unwrap_or_default();
                let publisher = app.get_value("Publisher").unwrap_or_default();
                apps.entry(name.to_lowercase())
                    .or_insert_with(|| identify(&name, version, publisher));
            }
        }
    }
    apps.into_values().collect()
}

#[cfg(not(windows))]
pub fn applications() -> Vec<Application> {
    Vec::new()
}

pub fn default_sources() -> Vec<Source> {
    let mut candidates: Vec<(&str, &str, Option<PathBuf>, &str)> = vec![
        ("documents", "Документы", dirs::document_dir(), "folder"),
        ("desktop", "Рабочий стол", dirs::desktop_dir(), "folder"),
        ("pictures", "Изображения", dirs::picture_dir(), "folder"),
        ("downloads", "Загрузки", dirs::download_dir(), "folder"),
        (
            "saved-games",
            "Сохранения игр",
            dirs::home_dir().map(|p| p.join("Saved Games")),
            "folder",
        ),
    ];
    if let Some(config) = dirs::config_dir() {
        for (id, label, file) in [
            ("vscode-settings", "VS Code · настройки", "settings.json"),
            (
                "vscode-keys",
                "VS Code · горячие клавиши",
                "keybindings.json",
            ),
            ("vscode-snippets", "VS Code · сниппеты", "snippets"),
        ] {
            candidates.push((
                id,
                label,
                Some(config.join("Code").join("User").join(file)),
                "profile",
            ));
        }
    }
    candidates
        .into_iter()
        .filter_map(|(id, label, path, kind)| {
            let path = path?;
            path.exists().then(|| Source {
                id: id.into(),
                label: label.into(),
                path: path.to_string_lossy().into(),
                kind: kind.into(),
            })
        })
        .collect()
}

pub fn system_info() -> SystemInfo {
    #[cfg(windows)]
    let winget = {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("winget.exe")
            .arg("--version")
            .creation_flags(0x08000000)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .is_ok_and(|s| s.success())
    };
    #[cfg(not(windows))]
    let winget = false;
    SystemInfo {
        device: std::env::var("COMPUTERNAME")
            .or_else(|_| std::env::var("HOSTNAME"))
            .unwrap_or_else(|_| "Мой компьютер".into()),
        platform: std::env::consts::OS.into(),
        arch: std::env::consts::ARCH.into(),
        sources: default_sources(),
        applications: applications(),
        winget,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn package_matching_has_boundaries() {
        assert_eq!(
            identify("Microsoft Visual Studio Code (User)", "".into(), "".into())
                .package_id
                .as_deref(),
            Some("Microsoft.VisualStudioCode")
        );
        assert!(identify("SteamMalware", "".into(), "".into())
            .package_id
            .is_none());
        assert!(!allowed_package("Valve.Steam; Remove-Item C:\\"));
    }
}
