//! Production-cost encryption smoke test; touches only its own temporary files.
use anyhow::Result;
use ghostdrive_core::{create_backup, restore_archive, verify_archive, Source};
use std::{fs, path::Path, sync::atomic::AtomicBool, time::Instant};

fn main() -> Result<()> {
    let started = Instant::now();
    let temp = tempfile::tempdir()?;
    let source = temp.path().join("source");
    let vault = temp.path().join("vault");
    let restore = temp.path().join("restore");
    fs::create_dir_all(source.join("Документы"))?;
    fs::create_dir(&vault)?;
    fs::create_dir(&restore)?;
    let content = "Настоящая проверка GhostDrive: файл после восстановления идентичен оригиналу. 🏍";
    fs::write(source.join("Документы/проверка.txt"), content)?;
    let binary: Vec<u8> = (0..1_000_000).map(|i| (i % 251) as u8).collect();
    fs::write(source.join("binary.dat"), &binary)?;
    let input = Source {
        id: "smoke".into(),
        label: "Smoke test".into(),
        path: source.to_string_lossy().into(),
        kind: "folder".into(),
    };
    let cancel = AtomicBool::new(false);
    let password = "ghostdrive-production-cost-smoke";
    let snapshot = create_backup(
        "Production smoke",
        &[input],
        &vault,
        password,
        &cancel,
        &|_| {},
    )?;
    let manifest = verify_archive(Path::new(&snapshot.path), password, &cancel, &|_| {})?;
    let restored = restore_archive(
        Path::new(&snapshot.path),
        &restore,
        password,
        &cancel,
        &|_| {},
    )?;
    assert_eq!(manifest.files, 2);
    assert_eq!(
        fs::read_to_string(Path::new(&restored.path).join("files/smoke/Документы/проверка.txt"))?,
        content
    );
    assert_eq!(
        fs::read(Path::new(&restored.path).join("files/smoke/binary.dat"))?,
        binary
    );
    println!("PRODUCTION SMOKE PASS: {} files / {} bytes; encrypted, fully verified and restored byte-for-byte in {:.2}s", manifest.files, manifest.bytes, started.elapsed().as_secs_f64());
    Ok(())
}
