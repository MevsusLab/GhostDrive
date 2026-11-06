import { copyFile, mkdir, readdir, writeFile, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
await mkdir('releases', { recursive: true });
const { version } = JSON.parse(await readFile('package.json', 'utf8'));
const portable = `GhostDrive-${version}.exe`;
await copyFile('target/release/ghostdrive.exe', `releases/${portable}`);
const files = [portable];
try {
  await copyFile('target/release/ghostdrive.exe', 'releases/GhostDrive.exe');
  files.push('GhostDrive.exe');
} catch (error) {
  if (!['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error;
  console.warn(
    `Предыдущий GhostDrive.exe занят. Новая версия доступна как ${portable}; работающее приложение не закрывалось.`,
  );
}
for (const file of await readdir('target/release/bundle/nsis')) {
  if (file.includes(`_${version}_`) && file.endsWith('-setup.exe')) {
    await copyFile(`target/release/bundle/nsis/${file}`, `releases/${file}`);
    files.push(file);
  }
}
const sums = [];
for (const file of files)
  sums.push(
    `${createHash('sha256')
      .update(await readFile(`releases/${file}`))
      .digest('hex')}  ${file}`,
  );
await writeFile('releases/SHA256SUMS.txt', sums.join('\n') + '\n');
await copyFile('README.md', 'releases/README.md');
console.log(`Packaged: ${files.join(', ')}`);
