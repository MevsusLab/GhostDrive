#![forbid(unsafe_code)]

pub mod archive;
pub mod catalog;
pub mod inventory;
pub mod model;
pub mod scan;
pub mod storage;

pub use archive::{
    create_backup, create_backup_with_options, inspect_archive, restore_archive, verify_archive,
};
pub use model::*;

use anyhow::{bail, Result};
use std::sync::atomic::{AtomicBool, Ordering};

pub fn check_cancel(cancel: &AtomicBool) -> Result<()> {
    if cancel.load(Ordering::Relaxed) {
        bail!("Операция отменена. Незавершённые данные удалены.");
    }
    Ok(())
}
