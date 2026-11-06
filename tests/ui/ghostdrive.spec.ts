import { test, expect, type Page } from '@playwright/test';

// IPC fixtures exercise the complete frontend flows. Rust tests separately
// exercise real encrypted archives and filesystem operations; these mocks are
// never included in the application bundle.
async function mockDesktop(page: Page) {
  await page.addInitScript(() => {
    const host = window as any;
    host.isTauri = true;
    const applications = [
      {
        name: 'Microsoft Visual Studio Code',
        version: '1.95.0',
        publisher: 'Microsoft',
        packageId: 'Microsoft.VisualStudioCode',
        linux: 'native',
        profile: true,
      },
      {
        name: 'Telegram Desktop',
        version: '5.8',
        publisher: 'Telegram',
        packageId: 'Telegram.TelegramDesktop',
        linux: 'native',
        profile: false,
      },
      {
        name: 'Steam',
        version: '2.10',
        publisher: 'Valve',
        packageId: 'Valve.Steam',
        linux: 'review',
        profile: false,
      },
      {
        name: 'Unknown Tool',
        version: '1.0',
        publisher: 'Test',
        packageId: null,
        linux: 'unknown',
        profile: false,
      },
    ];
    const sources = [
      { id: 'documents', label: 'Документы', path: 'C:\\Fixture\\Documents', kind: 'folder' },
      { id: 'desktop', label: 'Рабочий стол', path: 'C:\\Fixture\\Desktop', kind: 'folder' },
    ];
    const catalog = {
      vault: 'D:\\GhostVault',
      snapshots: [] as any[],
      history: [] as any[],
      skipIntro: true,
    };
    const manifest = {
      format: 1,
      id: 'fixture',
      name: 'Мой ноутбук',
      createdAt: '2026-11-06T09:00:00Z',
      device: 'GHOST-PC',
      platform: 'windows',
      sources,
      applications,
      files: 42,
      bytes: 1048576,
      warnings: [],
    };
    let id = 1;
    const callbacks = new Map();
    host.__ipcCalls = [];
    host.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
      transformCallback(callback: any) {
        callbacks.set(id, callback);
        return id++;
      },
      unregisterCallback() {},
      async invoke(command: string, args: any = {}) {
        // Deliberately omit passwords from the captured call list.
        host.__ipcCalls.push({
          command,
          packageIds: args.packageIds,
          options: args.options,
          path: command === 'select_vault' ? args.path : undefined,
          network: args.network,
        });
        if (command.startsWith('plugin:event|')) return 1;
        if (command === 'bootstrap')
          return {
            system: {
              device: 'GHOST-PC',
              platform: 'windows',
              arch: 'x86_64',
              sources,
              applications,
              winget: true,
            },
            catalog,
            warning: '',
          };
        if (command === 'get_catalog') return catalog;
        if (command === 'preview_backup')
          return {
            files: 42,
            bytes: 1048576,
            warnings: host.__backupWarnings || [],
            skipped: host.__skipped || 0,
            availableBytes: 107374182400,
          };
        if (command === 'select_vault') {
          if (args.path.includes('Missing'))
            throw new Error('Сетевая папка недоступна. Проверьте подключение и права записи.');
          catalog.vault = args.path;
          return {
            catalog,
            info: { path: args.path, network: args.network, availableBytes: 107374182400 },
          };
        }
        if (command === 'save_preferences') {
          catalog.vault = args.vault;
          catalog.skipIntro = args.skipIntro;
          return catalog;
        }
        if (command === 'plugin:dialog|open') {
          if (args.options.directory)
            return args.options.title.includes('Куда восстановить')
              ? 'D:\\Restored'
              : 'D:\\GhostVault';
          return 'D:\\GhostVault\\fixture.ghost';
        }
        if (command === 'create_backup') {
          await new Promise((resolve) => setTimeout(resolve, 70));
          const snapshot = {
            ...manifest,
            name: args.name,
            path: 'D:\\GhostVault\\fixture.ghost',
            archiveBytes: 1050624,
            sources: sources.length,
            applications: applications.length,
            warnings: host.__backupWarnings || [],
            skipped: host.__skipped || 0,
          };
          catalog.snapshots.unshift(snapshot);
          catalog.history.unshift({
            at: manifest.createdAt,
            kind: snapshot.skipped ? 'backup-partial' : 'backup',
            name: args.name,
            detail: snapshot.path,
            success: true,
          });
          return snapshot;
        }
        if (command === 'inspect_archive') {
          if (args.password !== 'fixture-password') throw new Error('Неверный пароль');
          return manifest;
        }
        if (command === 'verify_archive') return manifest;
        if (command === 'restore_archive')
          return { path: 'D:\\Restored\\GhostDrive-Restore-fixture', manifest };
        if (command === 'install_apps')
          return args.packageIds.map((packageId: string) => ({
            packageId,
            success: true,
            message: 'WinGet завершён с кодом 0',
          }));
        return null;
      },
    };
    host.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  });
}

test('web preview is honest, navigation and empty states work', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/?intro=0');
  await expect(page.getByRole('heading', { name: 'Всё своё — с собой.' })).toBeVisible();
  await expect(page.locator('.preview-banner')).toContainText('веб-превью');
  await page.getByRole('link', { name: 'Хранилище', exact: false }).click();
  await expect(page.getByRole('heading', { name: 'Пока здесь чистый горизонт.' })).toBeVisible();
  await page.getByRole('button', { name: 'Открыть .ghost' }).click();
  await expect(page.getByRole('status')).toContainText('desktop-приложении');
  await page.getByRole('link', { name: 'Журнал', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Путь ещё только начинается.' })).toBeVisible();
  await expect(page.locator('[aria-current=page]')).toHaveAttribute('href', '#activity');
  expect(errors).toEqual([]);
});

test('backup validates passwords, previews size, creates and lists an archive (mock IPC)', async ({
  page,
}) => {
  await mockDesktop(page);
  await page.goto('/?intro=0#backup');
  await expect(page.getByLabel('Название копии')).toBeVisible();
  await page.getByRole('button', { name: 'Рассчитать объём' }).click();
  await expect(page.locator('.backup-summary')).toContainText('1 МБ');
  await page.getByLabel('Название копии').fill('Мой ноутбук');
  await page.getByLabel('Пароль архива', { exact: true }).fill('fixture-password');
  await page.getByLabel('Повтори пароль').fill('different-password');
  await page.getByRole('button', { name: 'Создать копию', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Пароли не совпадают');
  await page.getByLabel('Повтори пароль').fill('fixture-password');
  await page.getByRole('button', { name: 'Создать копию', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Своё — сохранили.' })).toBeVisible();
  await page.getByRole('button', { name: 'Закрыть', exact: true }).click();
  await expect(page.locator('.vault-card')).toContainText('Мой ноутбук');
  await page.getByRole('link', { name: 'Журнал', exact: true }).click();
  await expect(page.locator('.activity-row')).toContainText('Мой ноутбук');
  const calls = await page.evaluate(() => (window as any).__ipcCalls);
  expect(calls.filter((c: any) => c.command === 'create_backup')).toHaveLength(1);
});

test('wrong password can be corrected, verification and staged restore succeed (mock IPC)', async ({
  page,
}) => {
  await mockDesktop(page);
  await page.goto('/?intro=0#vault');
  await page.getByRole('button', { name: 'Открыть .ghost' }).click();
  await page.getByLabel('Пароль архива').fill('wrong');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Открыть архив', exact: true })
    .click();
  await expect(page.locator('#unlock-error')).toContainText('Неверный пароль');
  await page.getByLabel('Пароль архива').fill('fixture-password');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Открыть архив', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'Мой ноутбук' })).toBeVisible();
  await page.getByRole('button', { name: 'Проверить', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Целостность проверена');
  await page.getByRole('button', { name: 'Восстановить в новую папку' }).click();
  await expect(page.getByRole('heading', { name: 'Твоё снова с тобой.' })).toBeVisible();
  await page.getByRole('button', { name: 'Перейти к установке приложений' }).click();
  await expect(page.locator('.app-row')).toHaveCount(4);
  await expect(page.locator('.tabs button.active')).toContainText('Из архива');
});

test('app filtering and explicit installation consent (mock IPC)', async ({ page }) => {
  await mockDesktop(page);
  await page.goto('/?intro=0#apps');
  await expect(page.locator('.app-row')).toHaveCount(4);
  await page.getByRole('button', { name: 'Есть рецепт установки', exact: true }).click();
  await expect(page.locator('.app-row')).toHaveCount(3);
  await page.getByRole('textbox', { name: 'Поиск приложений' }).fill('Telegram');
  await expect(page.locator('.app-row')).toHaveCount(1);
  await page.getByLabel('Выбрать Telegram Desktop для установки').check();
  await page.getByRole('button', { name: 'Установить выбранное' }).click();
  await expect(page.getByRole('button', { name: 'Начать установку' })).toBeDisabled();
  await page.locator('#install-consent').check();
  await page.getByRole('button', { name: 'Начать установку' }).click();
  await expect(page.getByRole('heading', { name: 'Результаты установки.' })).toBeVisible();
  const calls = await page.evaluate(() => (window as any).__ipcCalls);
  expect(calls.find((c: any) => c.command === 'install_apps').packageIds).toEqual([
    'Telegram.TelegramDesktop',
  ]);
});

test('restore progress and cancellation remain reachable outside the modal (mock IPC)', async ({
  page,
}) => {
  await mockDesktop(page);
  await page.addInitScript(() => {
    const host = window as any;
    const invoke = host.__TAURI_INTERNALS__.invoke;
    host.__TAURI_INTERNALS__.invoke = async (cmd: string, args: any) => {
      if (cmd === 'restore_archive')
        return new Promise((_resolve, reject) => {
          host.__cancelRestore = reject;
        });
      if (cmd === 'cancel_operation') {
        host.__cancelRestore(new Error('Операция отменена'));
        return null;
      }
      return invoke(cmd, args);
    };
  });
  await page.goto('/?intro=0#vault');
  await page.getByRole('button', { name: 'Открыть .ghost' }).click();
  await page.getByLabel('Пароль архива').fill('fixture-password');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Открыть архив', exact: true })
    .click();
  await page.getByRole('button', { name: 'Восстановить в новую папку' }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await page.getByRole('button', { name: 'Отменить', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Операция отменена');
  await expect(page.getByRole('heading', { name: 'Мой ноутбук' })).toBeVisible();
});

test('untrusted registry names render as text, no execution (mock IPC)', async ({ page }) => {
  await mockDesktop(page);
  await page.addInitScript(() => {
    const host = window as any;
    const invoke = host.__TAURI_INTERNALS__.invoke;
    host.__TAURI_INTERNALS__.invoke = async (cmd: string, args: any) => {
      const result = await invoke(cmd, args);
      if (cmd === 'bootstrap')
        result.system.applications[0].name = '<img src=x onerror="window.pwned=true">';
      return result;
    };
  });
  await page.goto('/?intro=0#apps');
  await expect(page.locator('.app-row').first()).toContainText('<img src=x');
  expect(await page.evaluate(() => (window as any).pwned)).toBeUndefined();
  await expect(page.locator('.app-identity img')).toHaveCount(0);
});

test('layout fits laptop and narrow preview, motion preference is respected', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const width of [1280, 1024, 768, 390]) {
    await page.setViewportSize({ width, height: 850 });
    await page.goto('/?intro=0');
    await expect(page.getByRole('heading', { name: 'Всё своё — с собой.' })).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await page.getByRole('link', { name: 'Создать копию', exact: true }).click();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  }
});

test('startup shows the pixel rider and red r, then yields to the app', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-06T00:00:00Z') });
  await page.clock.pauseAt(new Date('2026-11-06T00:00:01Z'));
  await page.goto('/');
  await expect(page.locator('.splash')).toBeVisible();
  await expect(page.locator('.glitch-letter .pixel-r')).toHaveAttribute(
    'shape-rendering',
    'crispEdges',
  );
  await expect(page.locator('.pixel-r-body path')).toHaveCount(4);
  await expect(page.locator('.pixel-r-fragment')).toHaveCount(2);
  await page.locator('.glitch-letter').evaluate((element) => {
    for (const animation of element.getAnimations({ subtree: true })) {
      animation.pause();
      animation.currentTime = 750;
    }
  });
  await page.screenshot({ path: 'test-results/intro-pixel-r.png' });
  await page.clock.runFor(3000);
  await expect(page.locator('.splash')).toHaveCount(0, { timeout: 6000 });
  await expect(page.getByRole('heading', { name: 'Всё своё — с собой.' })).toBeVisible();
});

test('network storage validates UNC, reports access errors and saves a writable share (mock IPC)', async ({
  page,
}) => {
  await mockDesktop(page);
  await page.goto('/?intro=0#backup');
  await page.getByRole('button', { name: 'Папка хранения выбрана' }).click();
  await expect(page.getByRole('heading', { name: 'Где храним твоё?' })).toBeVisible();
  await page.getByRole('button', { name: 'Сеть / NAS', exact: true }).click();
  await page.screenshot({ path: 'test-results/network-storage.png' });
  const path = page.getByLabel('Адрес общей сетевой папки');
  await expect(path).toHaveAttribute('placeholder', '\\\\NAS\\Backups\\GhostDrive');
  await expect(page.locator('.dialog-note code')).toHaveText('\\\\NAS\\Backups');
  await path.fill('https://nas/backups');
  await page.getByRole('button', { name: 'Проверить запись и сохранить' }).click();
  await expect(page.getByRole('alert')).toContainText('общую папку');
  await path.fill('\\\\NAS\\Missing');
  await page.getByRole('button', { name: 'Проверить запись и сохранить' }).click();
  await expect(page.getByRole('alert')).toContainText('Сетевая папка недоступна');
  await path.fill('\\\\NAS\\Backups\\GhostDrive');
  await page.getByRole('button', { name: 'Проверить запись и сохранить' }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await expect(page.locator('.destination-picker')).toContainText('\\\\NAS\\Backups\\GhostDrive');
  await expect(page.getByRole('status')).toContainText('доступно для записи');
  const calls = await page.evaluate(() => (window as any).__ipcCalls);
  const selection = calls.filter((call: any) => call.command === 'select_vault');
  expect(selection).toHaveLength(2);
  expect(selection[1].network).toBe(true);
});

test('external and mapped drives use the native picker and write validation (mock IPC)', async ({
  page,
}) => {
  await mockDesktop(page);
  await page.goto('/?intro=0#backup');
  await page.getByRole('button', { name: 'Папка хранения выбрана' }).click();
  await expect(page.locator('.storage-description')).toContainText('Z:');
  await page.getByRole('button', { name: 'Выбрать через Проводник' }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await expect(page.getByRole('status')).toContainText('доступно для записи');
  expect(
    await page.evaluate(
      () => (window as any).__ipcCalls.find((c: any) => c.command === 'select_vault').network,
    ),
  ).toBe(false);
});

test('partial backup is labelled in preview, completion, vault and history (mock IPC)', async ({
  page,
}) => {
  await mockDesktop(page);
  await page.addInitScript(() => {
    (window as any).__backupWarnings = [
      'Пропущен недоступный объект: project/.venv/pytest-fixture — Отказано в доступе',
    ];
    (window as any).__skipped = 1;
  });
  await page.goto('/?intro=0#backup');
  await page.getByRole('checkbox', { name: /Пропускать зависимости и кэши/ }).check();
  await page.getByRole('button', { name: 'Рассчитать объём' }).click();
  await expect(page.locator('.backup-summary summary')).toContainText('Пропущено объектов: 1');
  await page.locator('.backup-summary summary').click();
  await expect(page.locator('.backup-summary .archive-warnings')).toContainText('pytest-fixture');
  await page.getByLabel('Пароль архива', { exact: true }).fill('fixture-password');
  await page.getByLabel('Повтори пароль').fill('fixture-password');
  await page.getByRole('button', { name: 'Создать копию', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Копия создана с пропусками.' })).toBeVisible();
  await expect(page.locator('.partial-notice')).toContainText('Пропущено объектов: 1');
  await page.screenshot({ path: 'test-results/backup-with-skips.png' });
  await page.getByRole('button', { name: 'Закрыть', exact: true }).click();
  await expect(page.locator('.vault-card')).toContainText('Сохранено с пропусками: 1');
  await page.getByRole('link', { name: 'Журнал', exact: true }).click();
  await expect(page.locator('.activity-row .tag')).toHaveText('С ПРОПУСКАМИ');
  const calls = await page.evaluate(() => (window as any).__ipcCalls);
  expect(calls.find((c: any) => c.command === 'create_backup').options).toEqual({
    strict: false,
    skipProjectDependencies: true,
  });
});

test('strict read errors leave no successful snapshot (mock IPC)', async ({ page }) => {
  await mockDesktop(page);
  await page.addInitScript(() => {
    const host = window as any;
    const original = host.__TAURI_INTERNALS__.invoke;
    host.__TAURI_INTERNALS__.invoke = (cmd: string, args: any) => {
      if (cmd === 'create_backup' && args.options.strict)
        throw new Error('Строгий режим: Пропущен недоступный объект: locked.txt');
      return original(cmd, args);
    };
  });
  await page.goto('/?intro=0#backup');
  await page.getByRole('checkbox', { name: /Строгий режим/ }).check();
  await page.getByLabel('Пароль архива', { exact: true }).fill('fixture-password');
  await page.getByLabel('Повтори пароль').fill('fixture-password');
  await page.getByRole('button', { name: 'Создать копию', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Строгий режим');
  await page.getByRole('link', { name: 'Хранилище', exact: true }).click();
  await expect(page.locator('.vault-card')).toHaveCount(0);
});
