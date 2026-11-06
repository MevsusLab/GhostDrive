# Security review — GhostDrive 0.1.1

Scope: archive parsing/extraction, filesystem selection, passphrase handling, Tauri IPC/CSP, local catalog and WinGet execution. Local user application; no elevation or network listener. This is an implementation review, not an independent cryptographic audit.

## Resolved finding

**MEDIUM-1 — TAR extended path allocation before validation (fixed).** The original `Archive::entries()` code could let the tar library allocate a GNU long-name record before application-level limits. A password holder could supply an authenticated archive containing a large path payload. Reachability: user explicitly opens an attacker-supplied file and enters its password. Impact: memory exhaustion/termination of the local application (STRIDE: denial of service). The current `crates/ghostdrive-core/src/archive.rs:245` and `archive.rs:313` iterate raw records; `archive.rs:322` caps extended path payloads at 4097 bytes before reading. Unsupported record types are rejected. Regression tests cover ordinary long Unicode paths, oversized extensions and Windows device names including superscript-digit aliases. No unresolved high/critical finding was identified in this review's scope.

## Controls reviewed

- `crates/ghostdrive-core/src/scan.rs:69`: relative paths reject traversal, absolute paths, alternate data streams, separators and reserved Windows names; paths are bounded to 4096 UTF-8 bytes and components to 255 UTF-16 units.
- `archive.rs:374`: every file path is checked and must belong to a declared source; case-insensitive duplicates rejected.
- `archive.rs:405`, `archive.rs:486`: extraction uses create-new files inside a random new staging directory; no restore into pre-existing files or archived symlinks.
- `archive.rs:449`: reads the age stream to authenticated EOF after TAR terminators; corrupt/truncated restores are not published.
- `archive.rs:263`: manifest format, source identifiers, source count, file count and byte totals are bounded/checked; restore checks free space.
- `src-tauri/src/main.rs:375`: executable arguments are fixed; package IDs must match the built-in allowlist before spawning WinGet. No shell interpolation or command from an archive.
- `src/main.ts:160`: registry/archive names and paths are escaped before HTML insertion; hostile-name UI regression test exists.
- `src/main.ts:726`: package installation requires explicit agreement in UI. App runs as the current user; it never elevates itself.
- `src-tauri/tauri.conf.json`: restrictive CSP, no remote frontend/scripts or embedded web content. Capabilities expose pickers/window controls/reveal, without a generic shell or filesystem plugin.
- Passphrases are never persisted in catalog/logs; Rust command strings are zeroized on drop and age owns secret key handling. JS strings cannot be guaranteed erased from runtime memory.

## Limitations

### 0.1.1 delta review

- `crates/ghostdrive-core/src/scan.rs:132` continues on unreadable nested entries only in the default mode. Bounded issue collection (`scan.rs:39`) records the first 200 details plus an exact skipped-object counter. A skipped directory can contain an unknown number of files, so UI never calls the counter a file count. Strict mode returns an error. Explicit dependency exclusions preserve `.git` and source files.
- `archive.rs:60` serializes the actual prepared readable-file count and skip report before streaming. Post-manifest read errors or file changes still abort; cancellation/error does not publish a corrupt partial archive. Windows sharing-denial tests cover real locked files/directories, and full verification/restore of a backup with skips.
- `crates/ghostdrive-core/src/storage.rs:5` validates UNC structure and rejects traversal, URL/device paths and alternate data stream syntax. `storage.rs:28` tests access using only its own random temporary file and removes that probe. It never changes permissions, shares or Windows credentials. Read-only/absent destinations fail before the selected location is persisted.
- `src-tauri/src/main.rs:152` runs validation off the GUI thread, checks cancellation before saving and persists the new location only after a successful probe. `save_preferences` also avoids blocking the UI on network metadata. Filesystem/network timeouts remain managed by Windows; synchronous SMB I/O is not instantly interruptible.
- `src/main.ts:545` exposes separate disk/folder and UNC/NAS choices. `src/main.ts:403` and the completion dialog explicitly label copies with omissions. Storage errors and source paths go through HTML escaping (`src/main.ts:160`). No actual NAS credentials or test share were available; remote-share behavior was checked by parser tests and mocked IPC UI flows, with real probe I/O on a local directory.

The reference locations describe 0.1.1; baseline archive and IPC controls were rechecked alongside the delta. No new high/critical finding was identified in this delta review.

Not protected against a malicious process already running as the same user racing file handles, modifying catalog/WinGet configuration or inspecting process memory. No VSS snapshot: actively changing applications must be closed. TAR payload is streamed, while the source plan and duplicate-path set are proportional to file count (limit 1,000,000). A sudden process/power failure can leave uncommitted temporary files; normal cancellation/error cleans them up. Metadata inspection reads only the initial manifest and is explicitly distinguished from full integrity verification.

Actual package installations are deliberately not run by automated tests. UI tests use isolated IPC fixtures; native launch, registry inventory and system picker display were observed in Windows. Full native picker submission was not completed because the UI automation helper could not target its owned modal reliably; Rust filesystem/archive tests cover real I/O independently.
