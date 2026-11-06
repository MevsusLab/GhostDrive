import { invoke, isTauri } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
export const native = isTauri();
export async function command<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  if (!native)
    throw new Error(
      'Работа с системой доступна в desktop-приложении. Запустите GhostDrive.exe или npm run desktop.',
    );
  return invoke<T>(name, args);
}
export async function pickFolder(title: string): Promise<string | null> {
  if (!native) {
    await command('desktop_required');
    return null;
  }
  const result = await open({ title, directory: true, multiple: false });
  return typeof result === 'string' ? result : null;
}
export async function pickArchive(): Promise<string | null> {
  if (!native) {
    await command('desktop_required');
    return null;
  }
  const result = await open({
    title: 'Открыть архив GhostDrive',
    multiple: false,
    filters: [{ name: 'GhostDrive archive', extensions: ['ghost'] }],
  });
  return typeof result === 'string' ? result : null;
}
export async function reveal(path: string) {
  if (native) await revealItemInDir(path);
}
