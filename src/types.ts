export interface Source {
  id: string;
  label: string;
  path: string;
  kind: string;
}
export interface BackupOptions {
  strict: boolean;
  skipProjectDependencies: boolean;
}
export interface VaultInfo {
  path: string;
  network: boolean;
  availableBytes: number | null;
}
export interface Application {
  name: string;
  version: string;
  publisher: string;
  packageId: string | null;
  linux: string;
  profile: boolean;
}
export interface SystemInfo {
  device: string;
  platform: string;
  arch: string;
  sources: Source[];
  applications: Application[];
  winget: boolean;
}
export interface Snapshot {
  id: string;
  name: string;
  createdAt: string;
  path: string;
  files: number;
  bytes: number;
  archiveBytes: number;
  sources: number;
  applications: number;
  warnings: string[];
  skipped?: number;
}
export interface HistoryEntry {
  at: string;
  kind: string;
  name: string;
  detail: string;
  success: boolean;
}
export interface Catalog {
  vault: string;
  snapshots: Snapshot[];
  history: HistoryEntry[];
  skipIntro: boolean;
}
export interface Manifest {
  format: number;
  id: string;
  name: string;
  createdAt: string;
  device: string;
  platform: string;
  sources: Source[];
  applications: Application[];
  files: number;
  bytes: number;
  warnings: string[];
  skipped?: number;
}
export interface Progress {
  phase: string;
  done: number;
  total: number;
  files: number;
  current: string;
}
export interface Preview {
  files: number;
  bytes: number;
  warnings: string[];
  availableBytes: number | null;
  skipped?: number;
}
export interface RestoreResult {
  path: string;
  manifest: Manifest;
}
export interface InstallResult {
  packageId: string;
  success: boolean;
  message: string;
}
export type Page = 'overview' | 'backup' | 'vault' | 'apps' | 'activity' | 'settings';
