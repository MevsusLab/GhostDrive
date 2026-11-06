# GhostDrive 0.1.1

Windows-first desktop application: Rust core, Tauri 2 shell, TypeScript/Vite UI. Local only; no account, telemetry or server. Deep navy + aged gold, pixel skull rider, red glitch `r` on startup. Respect reduced motion. Original pixel artwork inspired by the user's brief.

## Shipping contract

- Read installed applications from Windows uninstall registry keys (HKCU/HKLM, 32/64-bit). Known package IDs come exclusively from a built-in allowlist.
- Explicit folder selection, size preview, optional VS Code settings/keybindings/snippets. Does not collect credential stores or Telegram sessions; explicitly selected settings can themselves contain user secrets and are encrypted as-is.
- Streaming TAR inside passphrase-encrypted age archive; scrypt + authenticated ChaCha20-Poly1305. No plaintext temporary backup. No compression/deduplication in 0.1.
- Snapshot includes source labels, platform and application inventory inside encryption. Local history stores snapshot name/path/counts, not passwords.
- Single operation at a time, progress, cancellation, clean up partial output. Continue with bounded, explicit skip reports for unreadable nested entries found during scanning; offer strict mode. Abort on post-manifest file changes/read failures or archive write failures. Dependency/cache exclusion is opt-in and preserves source code and .git. Skip symbolic links/junctions and offline cloud placeholders with a report. Hydrated OneDrive files are supported.
- Import any .ghost archive using its password, read metadata, verify entire payload, restore to a fresh directory. Never overwrite original files. Validate entry paths, types, counts, byte totals; authenticate complete encrypted stream before publishing restored folder.
- Reinstall selected allowlisted packages using WinGet after explicit UI confirmation, with cancellation and per-package results. Never execute commands from an archive.
- Persistent operation history; choose default storage, open/reveal artifacts in Explorer.

## Deliberate limits

This is file/profile backup and application reinstallation, not a bootable Windows image. Does not promise browser passwords, sessions, app activation, driver transfer, live database snapshots, arbitrary app profiles, scheduled copies, cloud sync or cross-OS automatic restoration. WinGet needs network/App Installer and installers may request elevation. Close applications before copying their files. Copies on the same disk do not protect against loss of that disk. Keep the archive password separately: no recovery mechanism.

Linux compatibility badges are guidance from a built-in mapping, not a compatibility test or migration engine. Cross-OS transfer and bare-metal recovery are subsequent milestones.

## 0.1.1 storage and visual update

Separate disk/folder and network/NAS selection. UNC path validation, background write/delete probe, optional capacity check, Windows-managed network login; no credential storage or protocol/permission changes. Pixel-grid red startup r uses an original SVG with bevel, extrusion and stepped horizontal glitch fragments.
