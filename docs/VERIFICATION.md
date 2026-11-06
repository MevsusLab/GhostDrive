# Verification — GhostDrive 0.1.1 — 2026-11-06

Environment: Windows x64, Node 22.22.2, Rust stable 1.99.1 MSVC, Tauri 2.12.5, Vite 7.3.7. Dependencies are locked in Cargo.lock and package-lock.json.

| Check | Result |
| --- | --- |
| `cargo test -p ghostdrive-core` | 17 passed, 0 failed |
| `cargo clippy -p ghostdrive-core --all-targets -- -D warnings` | exit 0; no application warnings |
| `cargo fmt --all -- --check` | exit 0 |
| `npm test` | 12 passed, 0 failed; browser UI with isolated mock native IPC |
| `npm run format:check` | All matched files use Prettier code style |
| `npm audit --omit=dev` | 0 vulnerabilities reported by npm |
| `npm run desktop:build` | release executable + NSIS installer, exit 0 |
| Production-cost crypto smoke | 2 files, 1,000,140 bytes; encrypted, fully verified, restored byte-for-byte; 0.68 seconds on this machine |

The small-file smoke timing is not a throughput benchmark. All test filesystem operations used disposable test data. Application installation was not executed on the host; UI consent/allowlist flows were tested without installing software.

Native window launch, real registry inventory and native folder picker display were observed using Windows UI automation. The helper could not reliably submit the owned folder-picker modal, so a complete native-UI backup/restore roundtrip was not claimed. Real backup/restore I/O and production-cost encryption were independently exercised by Rust tests and the release smoke example.

The build emits a future-compatibility notice for transitive dependency `proc-macro-error2 2.0.1` on Rust 1.99.1; current checks and builds succeed. The application is an unsigned local MVP, with no claim of bare-metal OS recovery or automatic Windows-to-Linux migration.

`docs/screenshots/overview.png` shows the actual browser preview (no invented personal data); the desktop version displays live device/application information instead of the preview banner.

## 0.1.1 regressions

Real Windows sharing locks exercise a blocked file and a nested `.venv/pytest-fixture` directory. Default scan continues with a bounded omission report; strict scan rejects it. A backup containing omissions is fully verified and restored with its skip counter/report intact. Old metadata without the new counter deserializes with zero skips. Optional dependency exclusions preserve source files and `.git`.

Local storage probes were exercised against real temporary directories and preserve existing files. UNC normalization, malformed/device/URL path rejection, mapped-drive chooser flow, permission error rendering, network selection persistence and partial-copy badges were tested. No actual NAS/SMB server was supplied, so no remote-share authentication or transfer was claimed.

Read-only inspection confirmed that the exact reported pytest directory denies enumeration. An optional broad scan of the surrounding large `.venv` tree was stopped at its 30-second test budget; this was not counted as a completed Desktop scan. No permissions or original data were changed.

Visual QA: `docs/screenshots/intro-0.1.1.png`, `network-storage-0.1.1.png`, `backup-with-skips-0.1.1.png`. UI captures use synthetic fixture data.
