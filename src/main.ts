import './fonts.css';
import './style.css';
import {
  createIcons,
  Activity,
  Archive,
  ArchiveRestore,
  ArrowRight,
  ArrowUpRight,
  Box,
  Boxes,
  Braces,
  Check,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Code2,
  Download,
  FileLock2,
  Files,
  Flame,
  Folder,
  FolderCheck,
  FolderOpen,
  FolderPlus,
  FolderSearch,
  Gamepad2,
  Globe,
  HardDrive,
  Image,
  Info,
  LayoutDashboard,
  ListTree,
  LockKeyhole,
  MessagesSquare,
  Minus,
  Monitor,
  Package,
  PackageCheck,
  PackagePlus,
  Play,
  Plus,
  RefreshCw,
  Route,
  ScanLine,
  Search,
  SearchX,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
  Terminal,
  TriangleAlert,
  UnlockKeyhole,
  X,
} from 'lucide';
const icons = {
  Activity,
  Archive,
  ArchiveRestore,
  ArrowRight,
  ArrowUpRight,
  Box,
  Boxes,
  Braces,
  Check,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Code2,
  Download,
  FileLock2,
  Files,
  Flame,
  Folder,
  FolderCheck,
  FolderOpen,
  FolderPlus,
  FolderSearch,
  Gamepad2,
  Globe,
  HardDrive,
  Image,
  Info,
  LayoutDashboard,
  ListTree,
  LockKeyhole,
  MessagesSquare,
  Minus,
  Monitor,
  Package,
  PackageCheck,
  PackagePlus,
  Play,
  Plus,
  RefreshCw,
  Route,
  ScanLine,
  Search,
  SearchX,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
  Terminal,
  TriangleAlert,
  UnlockKeyhole,
  X,
};
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { command, native, pickArchive, pickFolder, reveal } from './bridge';
import { pixelGlitchR } from './branding';
import type {
  Application,
  Catalog,
  Manifest,
  Page,
  Preview,
  Progress,
  RestoreResult,
  Snapshot,
  Source,
  SystemInfo,
  InstallResult,
  BackupOptions,
  VaultInfo,
} from './types';

const root = document.querySelector<HTMLDivElement>('#app')!;
const blankCatalog = (): Catalog => ({ vault: '', snapshots: [], history: [], skipIntro: false });
const state = {
  page: 'overview' as Page,
  system: null as SystemInfo | null,
  catalog: blankCatalog(),
  loading: native,
  loadError: '',
  sources: [] as Source[],
  selected: new Set<string>(),
  preview: null as Preview | null,
  backupName: 'Мой компьютер',
  busy: false,
  cancelling: false,
  progress: null as Progress | null,
  search: '',
  appFilter: 'all',
  appOrigin: 'device' as 'device' | 'archive',
  archiveApps: [] as Application[],
  selectedApps: new Set<string>(),
  lastRestore: '',
  backupOptions: { strict: false, skipProjectDependencies: false } as BackupOptions,
};
let storageMode: 'folder' | 'network' = 'folder';
let networkDraft = '';
let archiveContext: { path: string; password: string; manifest: Manifest | null } | null = null;
let busyLabel = '';
let toastTimeout = 0;
const e = (value: unknown): string =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
const icon = (name: string, cls = '') =>
  `<i data-lucide="${name}" class="${cls}" aria-hidden="true"></i>`;
const fmt = (n: number) => new Intl.NumberFormat('ru-RU').format(n);
function size(bytes: number): string {
  if (!bytes) return '0 Б';
  const units = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), 4);
  return `${new Intl.NumberFormat('ru-RU', { maximumFractionDigits: i > 1 ? 1 : 0 }).format(bytes / 1024 ** i)} ${units[i]}`;
}
function date(value: string, time = false) {
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleString('ru-RU', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        ...(time ? { hour: '2-digit', minute: '2-digit' } : {}),
      });
}
const disabled = () => (state.busy ? 'disabled' : '');
const partial = (s: { skipped?: number; warnings: string[] }) =>
  (s.skipped ?? 0) > 0 || s.warnings.length > 0;
const warningReport = (warnings: string[], skipped = 0) =>
  warnings.length
    ? `<details class="archive-warnings"><summary>${skipped ? `Пропущено объектов: ${fmt(skipped)}` : 'Сообщения о пропусках'} — открыть отчёт</summary><ul>${warnings.map((w) => `<li>${e(w)}</li>`).join('')}</ul></details>`
    : '';
const currentApps = () =>
  state.appOrigin === 'archive' ? state.archiveApps : (state.system?.applications ?? []);
function refreshIcons() {
  createIcons({ icons, attrs: { 'stroke-width': 1.65 } });
}

function toast(message: string, error = false) {
  const target = document.querySelector<HTMLDivElement>('#toast')!;
  target.innerHTML = `${icon(error ? 'circle-alert' : 'circle-check')}<span>${e(message)}</span><button class="icon-button" data-action="dismiss-toast" aria-label="Закрыть уведомление">${icon('x')}</button>`;
  target.className = `toast visible ${error ? 'error' : ''}`;
  refreshIcons();
  window.clearTimeout(toastTimeout);
  toastTimeout = window.setTimeout(
    () => {
      target.classList.remove('visible');
    },
    error ? 13000 : 6500,
  );
}

function shell() {
  root.innerHTML = `
    <div class="titlebar"><div class="title-drag" data-tauri-drag-region><span class="title-dot"></span>GhostDrive <span class="title-version">/ DESKTOP 0.1.1</span></div><div class="window-actions"><button data-action="minimize" aria-label="Свернуть">${icon('minus')}</button><button data-action="maximize" aria-label="Развернуть">${icon('square')}</button><button data-action="close" aria-label="Закрыть приложение">${icon('x')}</button></div></div>
    <div class="layout"><aside class="sidebar">
      <a class="brand" href="#overview" aria-label="GhostDrive — обзор"><img src="/rider.svg" alt=""/><span>GhostDrive<span class="brand-period">.</span></span></a>
      <div class="sidebar-eyebrow">ТВОЁ ПРОСТРАНСТВО</div>
      <nav aria-label="Главная навигация">${(
        [
          ['overview', 'layout-dashboard', 'Обзор'],
          ['backup', 'scan-line', 'Создать копию'],
          ['vault', 'archive', 'Хранилище'],
          ['apps', 'boxes', 'Приложения'],
          ['activity', 'list-tree', 'Журнал'],
        ] as const
      )
        .map(
          ([page, name, label]) =>
            `<a href="#${page}" data-page="${page}" aria-label="${label}" title="${label}">${icon(name)}<span>${label}</span>${page === 'vault' ? '<span id="vault-count" class="nav-count">0</span>' : ''}</a>`,
        )
        .join('')}</nav>
      <div class="sidebar-bottom"><div class="local-note">${icon('shield-check')}<div><strong>Только под твоим контролем</strong><span>Без аккаунта и телеметрии</span></div></div><a class="settings-link" href="#settings" data-page="settings">${icon('sliders-horizontal')}Настройки<span>⌘</span></a><div class="sidebar-footer"><span>GHOSTDRIVE / 0.1.1</span><span class="tiny-dot"></span></div></div>
    </aside><div class="workspace"><header class="topbar"><div class="breadcrumb">ЛИЧНОЕ ПРОСТРАНСТВО <span>/</span> <strong id="breadcrumb-page">ОБЗОР</strong></div><div class="top-status"><span class="status-dot"></span><span>${native ? 'Локально на устройстве' : 'Веб-превью'}</span><span class="top-divider"></span>${icon('monitor')}<span id="device-name">${native ? 'Подключение…' : 'Desktop interface'}</span></div></header>
    ${!native ? `<div class="preview-banner">${icon('monitor')}<span>Это веб-превью интерфейса. Сканирование, архивы и восстановление работают в desktop-версии.</span><button data-action="help">Как запустить ${icon('arrow-up-right')}</button></div>` : ''}
    <main id="content" tabindex="-1"></main><footer class="workspace-footer"><span><span class="tiny-dot"></span> LOCAL FIRST. ALWAYS.</span><span>ТВОЙ КОМПЬЮТЕР. С ТОБОЙ.</span></footer></div></div>
    <div id="operation" aria-live="polite"></div><div id="toast" role="status" class="toast"></div><dialog id="dialog" aria-labelledby="dialog-title"></dialog><div id="splash-host"></div>`;
  root.addEventListener('click', handleClick);
  root.addEventListener('change', handleChange);
  root.addEventListener('input', handleInput);
  root.addEventListener('submit', handleSubmit);
  document.querySelector('#dialog')!.addEventListener('cancel', (event) => {
    if (state.busy) event.preventDefault();
    else clearArchive();
  });
  window.addEventListener('hashchange', () => navigate(location.hash.slice(1)));
  document.addEventListener('keydown', (event) => {
    if (
      event.ctrlKey &&
      event.key.toLowerCase() === 'n' &&
      !(document.querySelector('#dialog') as HTMLDialogElement).open
    ) {
      event.preventDefault();
      location.hash = 'backup';
    }
  });
  navigate(location.hash.slice(1) || 'overview');
}

const pageLabels: Record<Page, string> = {
  overview: 'ОБЗОР',
  backup: 'СОЗДАТЬ КОПИЮ',
  vault: 'ХРАНИЛИЩЕ',
  apps: 'ПРИЛОЖЕНИЯ',
  activity: 'ЖУРНАЛ',
  settings: 'НАСТРОЙКИ',
};
function navigate(page: string) {
  state.page = page in pageLabels ? (page as Page) : 'overview';
  document.querySelectorAll('[data-page]').forEach((link) => {
    const active = (link as HTMLElement).dataset.page === state.page;
    link.classList.toggle('active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  document.querySelector('#breadcrumb-page')!.textContent = pageLabels[state.page];
  render();
  document.querySelector('.workspace')?.scrollTo(0, 0);
}

function heading(eyebrow: string, title: string, subtitle: string, action = '') {
  return `<div class="page-heading"><div><div class="eyebrow">${eyebrow}</div><h1>${title}</h1><p>${subtitle}</p></div>${action}</div>`;
}
function render() {
  document.querySelector('#content')!.innerHTML = state.loadError
    ? `<div class="load-error">${icon('circle-alert')}<h1>Не удалось прочитать данные</h1><p>${e(state.loadError)}</p><button class="button primary" data-action="rescan">Повторить</button></div>`
    : { overview, backup, vault, apps, activity, settings }[state.page]();
  document.querySelector('#vault-count')!.textContent = String(state.catalog.snapshots.length);
  document.querySelector('#device-name')!.textContent =
    state.system?.device ?? (native ? 'Подключение…' : 'Desktop interface');
  refreshIcons();
}

function overview() {
  const snapshots = state.catalog.snapshots;
  const last = snapshots[0];
  return `${heading('MISSION CONTROL', 'Всё своё — с собой.', 'Другой ноутбук. Та же цифровая жизнь.', `<button class="button secondary" data-action="import" ${disabled()}>${icon('folder-open')}Открыть архив</button>`)}
    <section class="hero"><div class="hero-text"><div class="hero-label"><span class="status-dot"></span> ${last ? (partial(last) ? 'КОПИЯ СОХРАНЕНА С ПРОПУСКАМИ' : 'ТВОЯ КОПИЯ СОХРАНЕНА') : 'НОВОЕ УСТРОЙСТВО. БЕЗ ЧИСТОГО ЛИСТА.'}</div><h2>Железо меняется.<br/><span>Твоё остаётся.</span></h2><p>Файлы, настройки и любимые приложения.<br/>Сохрани сейчас. Забери с собой потом.</p><button class="button primary" data-action="new-backup" ${disabled()}>${icon('plus')}Создать ${last ? 'новую ' : 'первую '}копию${icon('arrow-up-right')}</button><div class="hero-footnote">${icon('lock-keyhole')}Зашифровано твоим паролем · Хранится там, где решишь ты</div></div><div class="hero-art" aria-hidden="true"><div class="art-coordinate">GD—001 / KEEP MOVING</div><div class="art-orbit"></div><div class="art-grid"></div><div class="art-moon"></div><img class="rider" src="/rider.svg" alt=""/><span class="art-star star-one">+</span><span class="art-star star-two">+</span><div class="art-caption"><span>NO DATA LEFT BEHIND</span><span>↗</span></div></div></section>
    <section class="stats" aria-label="Состояние копий"><div class="stat"><div>${icon('archive')}<span>СОХРАНЁННЫЕ КОПИИ</span></div><strong>${snapshots.length.toString().padStart(2, '0')}<small>${snapshots.length ? 'в локальной истории' : 'начни с первой'}</small></strong></div><div class="stat"><div>${icon('hard-drive')}<span>В ПОСЛЕДНЕЙ КОПИИ</span></div><strong>${last ? size(last.bytes) : '—'}<small>${last ? `${fmt(last.files)} файлов` : 'данные ещё не сохранены'}</small></strong></div><div class="stat"><div>${icon('boxes')}<span>ПРИЛОЖЕНИЯ НА УСТРОЙСТВЕ</span></div><strong>${state.loading ? '…' : state.system ? fmt(state.system.applications.length) : '—'}<small>${state.system ? `${state.system.applications.filter((a) => a.packageId).length} с рецептом установки` : 'после сканирования системы'}</small></strong></div></section>
    <div class="overview-lower"><section class="section-panel"><div class="section-heading"><h3>Последние копии <span class="subtle-count">${snapshots.length.toString().padStart(2, '0')}</span></h3><a href="#vault" class="text-link">Все копии ${icon('arrow-right')}</a></div>${snapshots.length ? snapshotRows(snapshots.slice(0, 3)) : `<div class="empty-snapshot"><div class="empty-icon">${icon('archive-restore')}</div><div><h4>Здесь начнётся твоя история.</h4><p>Сохрани первую копию — и она будет ждать тебя здесь.</p></div><button class="button small secondary" data-action="new-backup">Начать ${icon('arrow-right')}</button></div>`}<div class="storage-hint">${icon('info')}<span>Для защиты от потери ноутбука храни копию на внешнем диске или другом устройстве.</span></div></section>
    <section class="route-panel"><div class="section-heading"><h3>Твой маршрут</h3>${icon('route')}</div><div class="route-step"><span class="route-node"></span><div><strong>Windows → Windows</strong><span>Файлы, профили, установка приложений</span></div><span class="tag success">MVP</span></div><div class="route-step muted"><span class="route-node"></span><div><strong>Windows → Linux</strong><span>Следующий этап путешествия</span></div><span class="tag">ПОЗЖЕ</span></div><a href="#apps" class="route-link">Посмотреть совместимость ${icon('arrow-up-right')}</a></section></div>
    <div class="steps-strip"><span>ТРИ ШАГА К СПОКОЙСТВИЮ</span><div><b>01</b> Выбери своё</div>${icon('chevron-right')}<div><b>02</b> Сохрани копию</div>${icon('chevron-right')}<div><b>03</b> Забери с собой</div></div>`;
}

function snapshotRows(snapshots: Snapshot[]) {
  return `<div class="snapshot-list">${snapshots.map((s) => `<div class="snapshot-row"><div class="snapshot-icon ${partial(s) ? 'has-warnings' : ''}">${icon(partial(s) ? 'triangle-alert' : 'package-check')}</div><div class="snapshot-main"><strong>${e(s.name)}</strong><span>${date(s.createdAt, true)} <span class="dot-separator">·</span> ${fmt(s.files)} файлов${partial(s) ? ' · С пропусками' : ''}</span></div><span class="snapshot-size">${size(s.archiveBytes)}</span><button class="icon-button" data-action="open-snapshot" data-id="${e(s.id)}" aria-label="Открыть копию ${e(s.name)}">${icon('arrow-up-right')}</button></div>`).join('')}</div>`;
}

function backupPolicyControls() {
  return `<div class="scan-options"><label><input type="checkbox" name="strict-scan" ${state.backupOptions.strict ? 'checked' : ''} ${disabled()}/><span><strong>Строгий режим</strong><small>Останавливать копирование при недоступных объектах. По умолчанию они пропускаются с отчётом.</small></span></label><label><input type="checkbox" name="skip-dependencies" ${state.backupOptions.skipProjectDependencies ? 'checked' : ''} ${disabled()}/><span><strong>Пропускать зависимости и кэши проектов</strong><small>.venv, venv, node_modules, __pycache__ и кэши Python. Исходники и .git сохраняются.</small></span></label></div>`;
}

function backup() {
  const sources = state.sources;
  const selected = sources.filter((s) => state.selected.has(s.id));
  return `${heading('PACK YOUR DIGITAL LIFE', 'Сохрани то, что важно.', 'Выбери файлы и профили. GhostDrive соберёт их в один зашифрованный архив.')}
  <div class="backup-layout"><div class="backup-sections"><section class="form-section"><div class="section-heading"><h3><span class="step-index">01</span>Что берём с собой</h3><button class="text-link" data-action="add-source" ${disabled()}>${icon('folder-plus')}Своя папка</button></div><div class="source-list">${sources.length ? sources.map((s) => `<label class="source-row ${state.selected.has(s.id) ? 'selected' : ''}"><input type="checkbox" name="source" value="${e(s.id)}" ${state.selected.has(s.id) ? 'checked' : ''} ${disabled()}/><span class="source-icon">${icon(s.kind === 'profile' ? 'braces' : ({ documents: 'files', desktop: 'monitor', pictures: 'image', downloads: 'download', 'saved-games': 'gamepad-2' }[s.id] ?? 'folder'))}</span><span class="source-info"><strong>${e(s.label)}</strong><span title="${e(s.path)}">${e(s.path)}</span></span>${s.kind === 'profile' ? '<span class="tag">ПРОФИЛЬ</span>' : ''}</label>`).join('') : `<div class="empty-inline">${icon('folder-search')}<h4>${state.loading ? 'Ищем пользовательские папки…' : native ? 'Добавь папку для сохранения' : 'Папки появятся в desktop-версии'}</h4><p>Источники читаются с твоего устройства. Добавленные папки сохраняются только после запуска копирования.</p></div>`}</div>${backupPolicyControls()}<div class="section-note">${icon('info')}<span>Недоступные при сканировании объекты попадут в отчёт. Закрой приложения перед копированием. Ссылки, облачные объекты и пустые папки не сохраняются. В профиле VS Code — только настройки, клавиши и сниппеты.</span></div></section>
  <section class="form-section"><div class="section-heading"><h3><span class="step-index">02</span>Куда сохраняем</h3></div><button class="destination-picker" data-action="choose-vault" ${disabled()}>${icon('hard-drive')}<span><strong>${state.catalog.vault ? 'Папка хранения выбрана' : 'Выбрать папку хранения'}</strong><span>${e(state.catalog.vault || 'Диск / локальная папка / сетевое хранилище')}</span></span>${icon('chevron-right')}</button></section>
  <section class="form-section"><div class="section-heading"><h3><span class="step-index">03</span>Название и защита</h3>${icon('lock-keyhole')}</div><form id="backup-form"><label class="field">Название копии<input id="backup-name" name="backupName" maxlength="80" value="${e(state.backupName)}" placeholder="Например, мой старый ноутбук" required ${disabled()}/></label><div class="field-pair"><label class="field">Пароль архива<input name="password" type="password" autocomplete="new-password" minlength="10" placeholder="Не менее 10 символов" required ${disabled()}/></label><label class="field">Повтори пароль<input name="confirmation" type="password" autocomplete="new-password" placeholder="Ещё раз, чтобы не ошибиться" required ${disabled()}/></label></div><p class="password-note">Сохрани пароль отдельно. Он не записывается в историю, и восстановить его через GhostDrive невозможно.</p></form></section></div>
  <aside class="backup-summary"><div class="eyebrow">ПЕРЕД СТАРТОМ</div><h3>Твоя следующая<br/>точка сохранения.</h3><div class="summary-graphic">${icon('package-plus')}</div><div class="summary-line"><span>Источников</span><strong>${selected.length.toString().padStart(2, '0')}</strong></div><div class="summary-line"><span>Файлов</span><strong>${state.preview ? fmt(state.preview.files) : '—'}</strong></div><div class="summary-line"><span>Объём данных</span><strong>${state.preview ? size(state.preview.bytes) : '—'}</strong></div><div class="summary-line"><span>Свободно в хранилище</span><strong>${state.preview?.availableBytes != null ? size(state.preview.availableBytes) : '—'}</strong></div><button class="button secondary wide" data-action="preview-backup" ${disabled()} ${!selected.length ? 'disabled' : ''}>${icon('scan-line')}Рассчитать объём</button>${state.preview ? warningReport(state.preview.warnings, state.preview.skipped) : ''}<button class="button primary wide" type="submit" form="backup-form" ${disabled()} ${!selected.length || !state.catalog.vault ? 'disabled' : ''}>${icon('lock-keyhole')}Создать копию ${icon('arrow-right')}</button><p class="summary-caption">Файлы + список приложений.<br/>Это не загрузочный образ Windows.</p></aside></div>`;
}

function vault() {
  const list = state.catalog.snapshots;
  return `${heading('YOUR SAVE POINTS', 'Хранилище.', 'Точки, в которые можно вернуться. Для открытия понадобится пароль.', `<button class="button secondary" data-action="import" ${disabled()}>${icon('folder-open')}Открыть .ghost</button>`)}
    <div class="vault-toolbar"><div>${icon('hard-drive')}<span>${e(state.catalog.vault || 'Папка хранения ещё не выбрана')}</span></div><button class="text-link" data-action="choose-vault" ${disabled()}>Изменить ${icon('arrow-up-right')}</button></div>
    ${list.length ? `<div class="vault-grid">${list.map((s, index) => `<article class="vault-card"><div class="vault-card-top"><div class="vault-art">${icon('archive')}</div><span class="mono">${String(list.length - index).padStart(3, '0')}</span></div><div class="eyebrow">${date(s.createdAt, true)}</div><h2>${e(s.name)}</h2><div class="vault-metrics"><span>${size(s.bytes)}<small>данных</small></span><span>${fmt(s.files)}<small>файлов</small></span><span>${s.applications}<small>приложений</small></span></div><div class="vault-bottom"><span class="tag">${icon('lock-keyhole')} AGE ENCRYPTED</span><button class="button small secondary" data-action="open-snapshot" data-id="${e(s.id)}" ${disabled()}>Открыть ${icon('arrow-up-right')}</button></div>${s.warnings.length ? `<p class="card-warning">${icon('triangle-alert')}Сохранено с пропусками${s.skipped ? `: ${fmt(s.skipped)} объектов` : ''} — смотри отчёт</p>` : ''}</article>`).join('')}</div>` : `<section class="big-empty"><div class="vault-empty-art">${icon('archive')}<span>00</span></div><div class="eyebrow">ПЕРВАЯ ОСТАНОВКА ВПЕРЕДИ</div><h2>Пока здесь чистый горизонт.</h2><p>Создай первую копию или открой архив с другого устройства.<br/>Архивы работают независимо от локальной истории.</p><div class="button-row"><button class="button primary" data-action="new-backup">${icon('plus')}Создать копию</button><button class="button secondary" data-action="import">Открыть архив ${icon('arrow-up-right')}</button></div></section>`}
    <div class="info-strip">${icon('shield-check')}<p><strong>Архив — самостоятельный файл.</strong> Перенеси .ghost на другой компьютер, установи GhostDrive и открой его с паролем. Локальная история не проверяет, остался ли файл на диске.</p></div>`;
}

function appBadge(app: Application) {
  const value = {
    native: ['Есть Linux-версия', 'native'],
    review: ['Нужна проверка', 'review'],
    windows: ['Для Windows', 'windows'],
    unknown: ['Нет данных', 'unknown'],
  }[app.linux] ?? ['Нет данных', 'unknown'];
  return `<span class="compat-badge ${value[1]}"><span></span>${value[0]}</span>`;
}
function appMark(name: string) {
  const lower = name.toLowerCase();
  const matched = lower.includes('telegram')
    ? ['send', 'blue']
    : lower.includes('code')
      ? ['code-2', 'blue']
      : lower.includes('steam')
        ? ['gamepad-2', 'slate']
        : lower.includes('chrome')
          ? ['globe', 'gold']
          : lower.includes('discord')
            ? ['messages-square', 'violet']
            : lower.includes('firefox')
              ? ['flame', 'orange']
              : ['box', 'slate'];
  return `<span class="app-mark ${matched[1]}">${icon(matched[0])}</span>`;
}

function apps() {
  const list = currentApps();
  return `${heading('FAMILIAR TOOLS. FRESH START.', 'Твои приложения.', 'Список сохраняется в архиве. Поддерживаемые программы можно установить через WinGet.', `<button class="button secondary" data-action="rescan" ${disabled()}>${icon('refresh-cw')}Обновить список</button>`)}
    <div class="apps-note">${icon('route')}<div><strong>Думаешь о Linux?</strong><span>Метки ниже — справочник, а не результат тестирования. Автоматический перенос на Linux появится позже.</span></div><span class="tag">В ПЛАНАХ</span></div>
    <div class="apps-controls"><div class="tabs" role="group" aria-label="Источник списка"><button data-action="app-origin" data-value="device" class="${state.appOrigin === 'device' ? 'active' : ''}">Это устройство <span>${state.system?.applications.length ?? '—'}</span></button><button data-action="app-origin" data-value="archive" class="${state.appOrigin === 'archive' ? 'active' : ''}">Из архива <span>${state.archiveApps.length || '—'}</span></button></div><label class="search-field">${icon('search')}<input id="app-search" placeholder="Найти приложение…" aria-label="Поиск приложений" value="${e(state.search)}"/></label></div>
    <div class="app-filter-row"><div class="filter-pills">${[
      ['all', 'Все'],
      ['supported', 'Есть рецепт установки'],
      ['native', 'Есть Linux-версия'],
    ]
      .map(
        ([value, label]) =>
          `<button data-action="app-filter" data-value="${value}" class="${state.appFilter === value ? 'active' : ''}">${label}</button>`,
      )
      .join('')}</div><span class="muted-text mono" id="app-result-count"></span></div>
    <section class="apps-table"><div class="apps-table-head"><span>ПРИЛОЖЕНИЕ</span><span>УСТАНОВКА НА WINDOWS</span><span>НА LINUX</span><span>ВЫБОР</span></div><div id="app-rows">${appRows()}</div></section>
    <div class="apps-install-footer"><div>${icon('package')}<span><strong id="selected-apps-count">${state.selectedApps.size}</strong> выбрано для установки${!state.system?.winget ? '<small> · WinGet не обнаружен</small>' : ''}</span></div><button class="button primary" data-action="confirm-install" ${disabled()} ${!state.selectedApps.size || !state.system?.winget ? 'disabled' : ''}>${icon('download')}Установить выбранное</button></div>
    <p class="fine-print">Приложения определяются по реестру Windows; portable- и некоторые Store-приложения могут отсутствовать. Профили, лицензии и вход в аккаунты не переносятся автоматически.</p>`;
}
function appRows() {
  const list = currentApps().filter(
    (a) =>
      a.name.toLowerCase().includes(state.search.toLowerCase()) &&
      (state.appFilter !== 'supported' || a.packageId) &&
      (state.appFilter !== 'native' || a.linux === 'native'),
  );
  if (!list.length)
    return `<div class="empty-inline">${icon(state.search ? 'search-x' : 'boxes')}<h4>${state.search ? 'Ничего не нашлось' : state.appOrigin === 'archive' ? 'Сначала открой архив' : state.loading ? 'Читаем список приложений…' : 'Список пока пуст'}</h4><p>${state.appOrigin === 'archive' ? 'Открой .ghost в хранилище и выбери «Приложения».' : native ? 'Измени фильтр или обнови список.' : 'Запусти desktop-версию, чтобы увидеть свои программы.'}</p></div>`;
  return list
    .map(
      (a) =>
        `<div class="app-row"><div class="app-identity">${appMark(a.name)}<div><strong>${e(a.name)}</strong><span>${e(a.version || 'Версия не указана')}${a.profile ? '<span class="profile-dot"> · Профиль настроек</span>' : ''}</span></div></div><span class="install-method ${a.packageId ? 'available' : ''}">${icon(a.packageId ? 'check' : 'minus')}${a.packageId ? 'Через WinGet' : 'Вручную'}</span>${appBadge(a)}<label class="app-checkbox"><input type="checkbox" name="app" value="${e(a.packageId || '')}" aria-label="Выбрать ${e(a.name)} для установки" ${a.packageId && state.selectedApps.has(a.packageId) ? 'checked' : ''} ${!a.packageId || state.busy ? 'disabled' : ''}/></label></div>`,
    )
    .join('');
}

function activity() {
  const history = state.catalog.history;
  const labels: Record<string, [string, string]> = {
    backup: ['archive', 'Создание копии'],
    'backup-partial': ['triangle-alert', 'Копия с пропусками'],
    restore: ['archive-restore', 'Восстановление'],
    verify: ['shield-check', 'Проверка целостности'],
    install: ['download', 'Установка'],
  };
  return `${heading('THE JOURNEY SO FAR', 'Журнал.', 'Последние 200 операций на этом устройстве. Пароли сюда не попадают.')}
    <section class="activity-panel">${history.length ? history.map((item) => `<article class="activity-row"><span class="activity-icon ${item.success ? '' : 'failed'}">${icon(labels[item.kind]?.[0] ?? 'activity')}</span><div><div class="activity-title"><strong>${e(item.name)}</strong><span class="tag ${item.kind === 'backup-partial' ? 'warning' : item.success ? 'success' : 'danger'}">${item.kind === 'backup-partial' ? 'С ПРОПУСКАМИ' : item.success ? 'ГОТОВО' : 'НЕ ЗАВЕРШЕНО'}</span></div><p>${e(item.detail)}</p><span class="activity-type">${labels[item.kind]?.[1] ?? item.kind}</span></div><time>${date(item.at, true)}</time></article>`).join('') : `<div class="big-empty compact">${icon('list-tree')}<h2>Путь ещё только начинается.</h2><p>Здесь появятся результаты копирования,<br/>проверок, восстановления и установки.</p></div>`}</section>`;
}

function settings() {
  return `${heading('MAKE IT YOURS', 'Настройки.', 'Меньше лишнего. Больше контроля.')}
    <div class="settings-grid"><section class="form-section"><div class="section-heading"><h3>${icon('hard-drive')}Хранение по умолчанию</h3></div><p class="section-description">Папку можно поменять перед каждой копией. GhostDrive не отправляет файлы на сервер.</p><button class="destination-picker" data-action="choose-vault" ${disabled()}>${icon('folder')}<span><strong>${state.catalog.vault ? 'Текущая папка' : 'Выбрать папку'}</strong><span>${e(state.catalog.vault || 'Хранилище не выбрано')}</span></span>${icon('chevron-right')}</button><div class="section-note">${icon('info')}Внешний диск должен быть подключён во время сохранения и восстановления.</div></section>
    <section class="form-section"><div class="section-heading"><h3>${icon('sparkles')}При запуске</h3></div><label class="toggle-row"><span><strong>Пропускать заставку</strong><small>Сразу открывать панель управления</small></span><input type="checkbox" name="skipIntro" role="switch" ${state.catalog.skipIntro ? 'checked' : ''} ${disabled()}/></label><button class="button secondary" data-action="replay-intro">${icon('play')}Посмотреть заставку</button><p class="section-description">При включённом уменьшении движения анимация автоматически упрощается.</p></section>
    <section class="about-panel"><img src="/rider.svg" alt="Пиксельный байкер с черепом на мотоцикле"/><div><div class="eyebrow">BUILT TO KEEP YOU MOVING</div><h2>GhostDrive<span>.</span></h2><p>Desktop MVP · 0.1.1<br/>Rust + Tauri · Windows first</p><div class="about-tags"><span>Без аккаунта</span><span>Без телеметрии</span><span>Локальные архивы</span></div></div></section>
    <section class="scope-panel"><h3>Что умеет эта версия</h3><p>Выбранные файлы, настройки VS Code, зашифрованные архивы, проверка, восстановление в новую папку и установка известных приложений.</p><h3>Что появится позже</h3><p>Полный образ ОС, расписание, облако и автоматический перенос Windows → Linux. Пароли браузеров, сессии и активация программ сейчас не переносятся.</p></section></div>`;
}

function showDialog(html: string) {
  const dialog = document.querySelector<HTMLDialogElement>('#dialog')!;
  dialog.innerHTML = html;
  refreshIcons();
  if (!dialog.open) dialog.showModal();
  window.setTimeout(
    () =>
      dialog
        .querySelector<HTMLInputElement>('input:not([disabled]), button:not([disabled])')
        ?.focus(),
    30,
  );
}
function closeDialog() {
  if (state.busy) return;
  document.querySelector<HTMLDialogElement>('#dialog')!.close();
  clearArchive();
}
function clearArchive() {
  if (archiveContext) {
    archiveContext.password = '';
    archiveContext = null;
  }
  document
    .querySelectorAll<HTMLInputElement>('#dialog input[type=password]')
    .forEach((input) => (input.value = ''));
}
const dialogClose = () =>
  `<button class="icon-button dialog-close" data-action="close-dialog" aria-label="Закрыть">${icon('x')}</button>`;

async function openArchive(path?: string) {
  if (state.busy) return;
  const chosen = path || (await pickArchive());
  if (!chosen) return;
  clearArchive();
  archiveContext = { path: chosen, password: '', manifest: null };
  showDialog(
    `${dialogClose()}<div class="dialog-symbol">${icon('lock-keyhole')}</div><div class="eyebrow">WELCOME BACK</div><h2 id="dialog-title">Твоя копия ждёт.</h2><p>Введи пароль, чтобы прочитать содержимое архива.</p><div class="archive-path">${icon('file-lock-2')}<span>${e(chosen)}</span></div><form id="unlock-form"><label class="field">Пароль архива<input name="password" type="password" autocomplete="off" required placeholder="Тот самый пароль"/></label><p id="unlock-error" class="form-error" role="alert"></p><button class="button primary wide" type="submit">${icon('unlock-keyhole')}Открыть архив ${icon('arrow-right')}</button></form>`,
  );
}

function archiveDetails() {
  const context = archiveContext;
  const m = context?.manifest;
  if (!m) return;
  showDialog(
    `${dialogClose()}<div class="dialog-symbol">${icon('archive-restore')}</div><div class="eyebrow">YOUR DIGITAL LIFE, PACKED</div><h2 id="dialog-title">${e(m.name)}</h2><p>${e(m.device)} · ${date(m.createdAt, true)}</p><div class="archive-facts"><div><strong>${size(m.bytes)}</strong><span>данных</span></div><div><strong>${fmt(m.files)}</strong><span>файлов</span></div><div><strong>${m.applications.length}</strong><span>приложений</span></div></div><div class="archive-sources">${m.sources.map((s) => `<span>${icon(s.kind === 'profile' ? 'braces' : 'folder')}${e(s.label)}</span>`).join('')}</div>${m.warnings.length ? `<details class="archive-warnings"><summary>Сообщения при создании: ${m.warnings.length}</summary><ul>${m.warnings.map((w) => `<li>${e(w)}</li>`).join('')}</ul></details>` : ''}<div class="dialog-note">${icon('info')}<span>Метаданные прочитаны. Полная проверка целостности выполняется при проверке или восстановлении. Файлы попадут в новую папку; настройки можно перенести из неё вручную.</span></div><div class="dialog-actions"><button class="button secondary" data-action="verify">${icon('shield-check')}Проверить</button><button class="button secondary" data-action="archive-apps">${icon('boxes')}Приложения</button></div><button class="button primary wide" data-action="restore">${icon('archive-restore')}Восстановить в новую папку ${icon('arrow-right')}</button>`,
  );
}

function setBusy(label: string) {
  state.busy = true;
  state.cancelling = false;
  busyLabel = label;
  state.progress = null;
  renderOperation();
  document
    .querySelectorAll<HTMLButtonElement>(
      '#content button, #content input, #dialog button, #dialog input',
    )
    .forEach((el) => (el.disabled = true));
}
function endBusy() {
  state.busy = false;
  state.cancelling = false;
  state.progress = null;
  renderOperation();
  render();
}
function renderOperation() {
  const target = document.querySelector('#operation')!;
  if (!state.busy) {
    target.innerHTML = '';
    return;
  }
  const p = state.progress;
  const percent = p && p.total ? Math.min(100, Math.round((p.done / p.total) * 100)) : null;
  const phase: Record<string, string> = {
    scanning: 'Сканируем файлы',
    encrypting: 'Готовим шифрование',
    copying: 'Сохраняем и шифруем',
    restoring: 'Восстанавливаем',
    verifying: 'Проверяем целостность',
    installing: 'Устанавливаем программы',
    complete: 'Завершаем операцию',
  };
  target.innerHTML = `<div class="operation-card"><div class="operation-top"><span class="operation-spinner"></span><div><strong>${e(p ? (phase[p.phase] ?? busyLabel) : busyLabel)}</strong><span>${e(p?.current || 'Подготавливаем операцию…')}</span></div><button class="button small secondary" data-action="cancel" ${state.cancelling ? 'disabled' : ''}>${state.cancelling ? 'Отменяем…' : 'Отменить'}</button></div><div class="progress-track ${percent === null ? 'indeterminate' : ''}"><span style="width:${percent ?? 35}%"></span></div><div class="progress-footer"><span>${p ? `${fmt(p.files)} файлов${p.total ? ` · ${p.phase === 'installing' ? `${p.done}/${p.total} пакетов` : `${size(p.done)} / ${size(p.total)}`}` : ''}` : 'Окно можно оставить открытым'}</span><span>${percent !== null ? `${percent}%` : 'В РАБОТЕ'}</span></div></div>`;
  refreshIcons();
}

async function refreshCatalog() {
  state.catalog = await command<Catalog>('get_catalog');
}
async function bootstrap() {
  if (!native) return;
  state.loading = true;
  state.loadError = '';
  render();
  try {
    const result = await command<{ system: SystemInfo; catalog: Catalog; warning: string }>(
      'bootstrap',
    );
    state.system = result.system;
    state.catalog = result.catalog;
    const custom = state.sources.filter((s) => s.id.startsWith('custom-'));
    state.sources = [...result.system.sources, ...custom];
    if (!state.selected.size)
      result.system.sources
        .filter((s) => ['documents', 'desktop'].includes(s.id))
        .forEach((s) => state.selected.add(s.id));
    if (result.warning) toast(result.warning, true);
  } catch (error) {
    state.loadError = String(error);
  } finally {
    state.loading = false;
    render();
  }
}

function chooseVault() {
  storageMode = state.catalog.vault.startsWith('\\\\') ? 'network' : 'folder';
  networkDraft = storageMode === 'network' ? state.catalog.vault : '';
  storageChooser();
}

function storageChooser(error = '') {
  showDialog(
    `${dialogClose()}<div class="dialog-symbol">${icon('hard-drive')}</div><div class="eyebrow">CHOOSE YOUR SAFE PLACE</div><h2 id="dialog-title">Где храним твоё?</h2><p>Выбери диск или общую папку на другом компьютере.</p><div class="tabs storage-tabs" role="group" aria-label="Тип хранилища"><button data-action="storage-mode" data-value="folder" class="${storageMode === 'folder' ? 'active' : ''}">${icon('folder')}Диск / папка</button><button data-action="storage-mode" data-value="network" class="${storageMode === 'network' ? 'active' : ''}">${icon('globe')}Сеть / NAS</button></div>${storageMode === 'folder' ? `<div class="storage-description"><strong>Внешний диск или локальная папка</strong><p>Подключи внешний диск и выбери папку на нём. Уже подключённый сетевой диск (например, Z:) тоже виден в Проводнике.</p></div><button class="button primary wide" data-action="pick-vault-folder">${icon('folder-open')}Выбрать через Проводник</button>` : `<form id="network-vault-form"><label class="field">Адрес общей сетевой папки<input id="network-path" name="networkPath" value="${e(networkDraft)}" placeholder="\\\\NAS\\Backups\\GhostDrive" autocomplete="off" spellcheck="false" required/></label><div class="dialog-note">${icon('info')}<span>Нужна существующая общая папка на NAS или другом компьютере: <code>\\\\NAS\\Backups</code>. Если Windows просит вход — открой этот адрес в Проводнике и подключись, затем вернись сюда. GhostDrive использует доступ Windows и не сохраняет сетевые пароли.</span></div><p class="form-error" role="alert">${e(error)}</p><button class="button primary wide" type="submit">${icon('shield-check')}Проверить запись и сохранить</button><button class="button secondary wide" type="button" data-action="pick-vault-folder">${icon('folder-open')}Выбрать через Проводник</button></form>`}<p class="storage-footnote">Перед сохранением проверим доступ, запись и свободное место. Для защиты от поломки ноутбука выбирай отдельное устройство.</p>`,
  );
}

async function saveVault(path: string, network: boolean) {
  document.querySelector<HTMLDialogElement>('#dialog')!.close();
  setBusy(network ? 'Проверяем доступ к сетевой папке' : 'Проверяем папку хранения');
  try {
    const result = await command<{ catalog: Catalog; info: VaultInfo }>('select_vault', {
      path,
      network,
    });
    state.catalog = result.catalog;
    state.preview = null;
    endBusy();
    toast(
      `Хранилище доступно для записи${result.info.availableBytes != null ? ` · свободно ${size(result.info.availableBytes)}` : ''}.`,
    );
  } catch (error) {
    endBusy();
    storageChooser(String(error));
    if (storageMode === 'folder') toast(String(error), true);
  }
}

async function runArchiveOperation(type: 'verify' | 'restore') {
  if (!archiveContext?.manifest || state.busy) return;
  const context = archiveContext;
  const destination =
    type === 'restore'
      ? await pickFolder('Куда восстановить? GhostDrive создаст внутри новую папку.')
      : null;
  if (type === 'restore' && !destination) return;
  // Dialogs live in the browser top layer. Close details so the progress card
  // and cancellation remain reachable throughout a long operation.
  document.querySelector<HTMLDialogElement>('#dialog')!.close();
  setBusy(type === 'restore' ? 'Восстанавливаем копию' : 'Проверяем архив');
  try {
    if (type === 'restore') {
      const result = await command<RestoreResult>('restore_archive', {
        path: context.path,
        password: context.password,
        destination,
      });
      state.lastRestore = result.path;
      state.archiveApps = result.manifest.applications;
      await refreshCatalog();
      endBusy();
      clearArchive();
      showDialog(
        `${dialogClose()}<div class="dialog-symbol success">${icon('check')}</div><div class="eyebrow">WELCOME HOME</div><h2 id="dialog-title">Твоё снова с тобой.</h2><p>${fmt(result.manifest.files)} файлов восстановлено.<br/>Целостность архива проверена полностью.</p><div class="archive-path">${icon('folder-check')}<span>${e(result.path)}</span></div>${warningReport(result.manifest.warnings, result.manifest.skipped)}<p class="dialog-note">Источники находятся в files/ по их идентификаторам. Профили настроек восстановлены как файлы — перенеси их в приложения после проверки.</p><button class="button primary wide" data-action="reveal-restore">${icon('folder-open')}Показать восстановленное</button><button class="button secondary wide" data-action="restored-apps">${icon('boxes')}Перейти к установке приложений</button>`,
      );
    } else {
      await command<Manifest>('verify_archive', { path: context.path, password: context.password });
      await refreshCatalog();
      endBusy();
      archiveDetails();
      toast('Целостность проверена. Все файлы и зашифрованный поток прочитаны без ошибок.');
    }
  } catch (error) {
    await refreshCatalog().catch(() => {});
    endBusy();
    archiveDetails();
    toast(String(error), true);
  }
}

async function handleClick(event: MouseEvent) {
  const button = (event.target as HTMLElement).closest<HTMLElement>('[data-action]');
  if (!button || (button as HTMLButtonElement).disabled) return;
  const action = button.dataset.action;
  try {
    switch (action) {
      case 'new-backup':
        location.hash = 'backup';
        break;
      case 'choose-vault':
        if (!state.busy) await chooseVault();
        break;
      case 'storage-mode':
        storageMode = button.dataset.value === 'network' ? 'network' : 'folder';
        storageChooser();
        break;
      case 'pick-vault-folder': {
        const path = await pickFolder('Где хранить копии GhostDrive?');
        if (path) await saveVault(path, path.startsWith('\\\\'));
        break;
      }
      case 'import':
        await openArchive();
        break;
      case 'open-snapshot':
        await openArchive(state.catalog.snapshots.find((s) => s.id === button.dataset.id)?.path);
        break;
      case 'close-dialog':
        closeDialog();
        break;
      case 'dismiss-toast':
        document.querySelector('#toast')!.classList.remove('visible');
        break;
      case 'rescan':
        if (!state.busy) await bootstrap();
        break;
      case 'add-source': {
        if (state.busy) break;
        const path = await pickFolder('Выбрать папку для резервной копии');
        if (!path) break;
        if (state.sources.some((s) => s.path === path)) {
          toast('Эта папка уже в списке.');
          break;
        }
        const id = `custom-${crypto.randomUUID()}`;
        state.sources.push({
          id,
          label: path.split(/[\\/]/).filter(Boolean).at(-1) || 'Своя папка',
          path,
          kind: 'folder',
        });
        state.selected.add(id);
        state.preview = null;
        render();
        break;
      }
      case 'preview-backup': {
        const sources = state.sources.filter((s) => state.selected.has(s.id));
        setBusy('Считаем объём выбранных данных');
        try {
          state.preview = await command<Preview>('preview_backup', {
            sources,
            vault: state.catalog.vault,
            options: state.backupOptions,
          });
          toast(`Найдено ${fmt(state.preview.files)} файлов · ${size(state.preview.bytes)}`);
        } finally {
          endBusy();
        }
        break;
      }
      case 'cancel':
        state.cancelling = true;
        renderOperation();
        await command('cancel_operation');
        break;
      case 'verify':
        await runArchiveOperation('verify');
        break;
      case 'restore':
        await runArchiveOperation('restore');
        break;
      case 'archive-apps': {
        state.archiveApps = archiveContext?.manifest?.applications ?? [];
        state.appOrigin = 'archive';
        state.selectedApps.clear();
        closeDialog();
        location.hash = 'apps';
        render();
        break;
      }
      case 'restored-apps':
        state.appOrigin = 'archive';
        state.selectedApps.clear();
        closeDialog();
        location.hash = 'apps';
        render();
        break;
      case 'reveal-restore':
        await reveal(state.lastRestore);
        break;
      case 'reveal-backup': {
        const path = button.dataset.path;
        if (path) await reveal(path);
        break;
      }
      case 'app-origin':
        state.appOrigin = button.dataset.value === 'archive' ? 'archive' : 'device';
        state.selectedApps.clear();
        state.search = '';
        render();
        break;
      case 'app-filter':
        state.appFilter = button.dataset.value || 'all';
        render();
        break;
      case 'confirm-install':
        showDialog(
          `${dialogClose()}<div class="dialog-symbol">${icon('download')}</div><h2 id="dialog-title">Установить приложения?</h2><p>Выбрано пакетов: ${state.selectedApps.size}. WinGet скачает их из своего каталога. Установщики могут запросить права администратора.</p><div class="install-package-list">${[...state.selectedApps].map((id) => `<span>${icon('box')}${e(id)}</span>`).join('')}</div><label class="consent"><input type="checkbox" id="install-consent"/><span>Разрешаю установку и принятие соглашений источника WinGet и выбранных пакетов.</span></label><button class="button primary wide" data-action="install" disabled>${icon('download')}Начать установку</button>`,
        );
        break;
      case 'install': {
        if (!(document.querySelector('#install-consent') as HTMLInputElement)?.checked) break;
        document.querySelector<HTMLDialogElement>('#dialog')!.close();
        setBusy('Устанавливаем выбранные приложения');
        try {
          const result = await command<InstallResult[]>('install_apps', {
            packageIds: [...state.selectedApps],
          });
          await refreshCatalog();
          state.selectedApps.clear();
          endBusy();
          showDialog(
            `${dialogClose()}<div class="dialog-symbol">${icon('package-check')}</div><h2 id="dialog-title">Результаты установки.</h2><p>Завершено пакетов: ${result.length}. Подробности сохранены в журнале.</p><div class="install-package-list">${result.map((r) => `<div class="install-result">${icon(r.success ? 'circle-check' : 'circle-alert')}<div><strong>${e(r.packageId)}</strong><span>${e(r.message)}</span></div></div>`).join('')}</div><button class="button secondary wide" data-action="close-dialog">Закрыть</button>`,
          );
        } catch (error) {
          endBusy();
          throw error;
        }
        break;
      }
      case 'replay-intro':
        intro(true);
        break;
      case 'help':
        showDialog(
          `${dialogClose()}<div class="dialog-symbol">${icon('terminal')}</div><h2 id="dialog-title">Запусти GhostDrive.</h2><p>Открой GhostDrive.exe из готовой сборки. Для запуска из исходников:</p><pre class="command-block">npm install\nnpm run desktop</pre><p>Windows: нужны Rust MSVC, Visual Studio C++ Build Tools и WebView2. Если Rust установлен в .tools, команда найдёт его автоматически.</p>`,
        );
        break;
      case 'minimize':
        if (native) await getCurrentWindow().minimize();
        break;
      case 'maximize':
        if (native) await getCurrentWindow().toggleMaximize();
        break;
      case 'close':
        if (native) await getCurrentWindow().close();
        break;
    }
  } catch (error) {
    toast(String(error), true);
  }
}

async function handleChange(event: Event) {
  const input = event.target as HTMLInputElement;
  try {
    if (input.name === 'strict-scan' || input.name === 'skip-dependencies') {
      if (input.name === 'strict-scan') state.backupOptions.strict = input.checked;
      else state.backupOptions.skipProjectDependencies = input.checked;
      state.preview = null;
      render();
    }
    if (input.name === 'source') {
      if (input.checked) state.selected.add(input.value);
      else state.selected.delete(input.value);
      state.preview = null;
      render();
    }
    if (input.name === 'app') {
      if (input.checked) state.selectedApps.add(input.value);
      else state.selectedApps.delete(input.value);
      document.querySelector('#selected-apps-count')!.textContent = String(state.selectedApps.size);
      const install = document.querySelector<HTMLButtonElement>('[data-action=confirm-install]');
      if (install)
        install.disabled = !state.selectedApps.size || !state.system?.winget || state.busy;
    }
    if (input.name === 'skipIntro') {
      state.catalog = await command<Catalog>('save_preferences', {
        vault: state.catalog.vault,
        skipIntro: input.checked,
      });
      localStorage.setItem('ghostdrive-skip-intro', String(input.checked));
      toast('Настройки сохранены.');
    }
    if (input.id === 'install-consent')
      document.querySelector<HTMLButtonElement>('[data-action=install]')!.disabled = !input.checked;
  } catch (error) {
    render();
    toast(String(error), true);
  }
}
function handleInput(event: Event) {
  const input = event.target as HTMLInputElement;
  if (input.id === 'network-path') networkDraft = input.value;
  if (input.id === 'backup-name') state.backupName = input.value;
  if (input.id === 'app-search') {
    state.search = input.value;
    document.querySelector('#app-rows')!.innerHTML = appRows();
    refreshIcons();
  }
}

async function handleSubmit(event: SubmitEvent) {
  const form = event.target as HTMLFormElement;
  if (!['backup-form', 'unlock-form', 'network-vault-form'].includes(form.id)) return;
  event.preventDefault();
  if (state.busy) return;
  if (form.id === 'network-vault-form') {
    networkDraft = String(new FormData(form).get('networkPath') || '').trim();
    try {
      if (
        !networkDraft.replaceAll('/', '\\').startsWith('\\\\') ||
        networkDraft.replaceAll('/', '\\').slice(2).split('\\').filter(Boolean).length < 2
      ) {
        storageChooser(
          'Введи имя компьютера и общую папку, например \\\\NAS\\Backups. Это адрес папки, не ссылка на сайт.',
        );
        return;
      }
      await saveVault(networkDraft, true);
    } catch (error) {
      storageChooser(String(error));
    }
    return;
  }
  const data = new FormData(form);
  const password = String(data.get('password') || '');
  if (form.id === 'unlock-form') {
    if (!archiveContext) return;
    const errorLabel = document.querySelector('#unlock-error')!;
    const submit = form.querySelector<HTMLButtonElement>('button[type=submit]')!;
    submit.disabled = true;
    submit.textContent = 'Открываем…';
    state.busy = true;
    try {
      const manifest = await command<Manifest>('inspect_archive', {
        path: archiveContext.path,
        password,
      });
      archiveContext.password = password;
      archiveContext.manifest = manifest;
      state.busy = false;
      form.reset();
      archiveDetails();
    } catch (error) {
      state.busy = false;
      errorLabel.textContent = String(error);
      submit.disabled = false;
      submit.innerHTML = `${icon('unlock-keyhole')}Открыть архив ${icon('arrow-right')}`;
      refreshIcons();
    }
    return;
  }
  if (password !== data.get('confirmation')) {
    toast('Пароли не совпадают. Проверь оба поля.', true);
    return;
  }
  if ([...password].length < 10) {
    toast('Используй пароль не короче 10 символов.', true);
    return;
  }
  state.backupName = String(data.get('backupName') || '').trim();
  if (!state.backupName) {
    toast('Назови свою копию.', true);
    return;
  }
  const sources = state.sources.filter((s) => state.selected.has(s.id));
  form.reset();
  setBusy('Создаём зашифрованную копию');
  try {
    const snapshot = await command<Snapshot>('create_backup', {
      name: state.backupName,
      sources,
      vault: state.catalog.vault,
      password,
      options: state.backupOptions,
    });
    await refreshCatalog();
    endBusy();
    location.hash = 'vault';
    showDialog(
      `${dialogClose()}<div class="dialog-symbol ${partial(snapshot) ? 'has-warnings' : 'success'}">${icon(partial(snapshot) ? 'triangle-alert' : 'check')}</div><div class="eyebrow">${partial(snapshot) ? 'SAVED WITH EXCEPTIONS' : 'SAVE POINT CREATED'}</div><h2 id="dialog-title">${partial(snapshot) ? 'Копия создана с пропусками.' : 'Своё — сохранили.'}</h2><p>${fmt(snapshot.files)} файлов · ${size(snapshot.bytes)} данных.<br/>Переноси этот архив на другое устройство.</p><div class="archive-path">${icon('file-lock-2')}<span>${e(snapshot.path)}</span></div>${partial(snapshot) ? `<p class="partial-notice">${snapshot.skipped ? `Пропущено объектов: ${fmt(snapshot.skipped)}. ` : ''}Открой отчёт ниже перед удалением оригиналов.</p>` : ''}${warningReport(snapshot.warnings, snapshot.skipped)}<button class="button primary wide" data-action="reveal-backup" data-path="${e(snapshot.path)}">${icon('folder-open')}Показать архив</button><p class="password-note">Проверь архив через «Открыть → Проверить» перед удалением оригиналов. Сохрани пароль отдельно.</p>`,
    );
  } catch (error) {
    await refreshCatalog().catch(() => {});
    endBusy();
    toast(String(error), true);
  }
}

function intro(force = false) {
  if (
    !force &&
    (sessionStorage.getItem('ghostdrive-intro') ||
      localStorage.getItem('ghostdrive-skip-intro') === 'true' ||
      new URLSearchParams(location.search).get('intro') === '0')
  )
    return;
  sessionStorage.setItem('ghostdrive-intro', 'true');
  const host = document.querySelector('#splash-host')!;
  host.innerHTML = `<div class="splash" aria-label="GhostDrive запускается"><div class="splash-art"><img src="/rider.svg" alt=""/></div><div class="splash-wordmark">GhostDrive${pixelGlitchR()}</div><div class="splash-tagline">YOUR WORLD. ANYWHERE.</div><div class="splash-road"><span></span></div><button data-action="skip-intro" class="splash-skip">Пропустить ${icon('arrow-right')}</button></div>`;
  refreshIcons();
  const dismiss = () => {
    host.classList.add('leaving');
    window.setTimeout(() => {
      host.innerHTML = '';
      host.classList.remove('leaving');
    }, 240);
  };
  host.querySelector('button')!.addEventListener('click', dismiss, { once: true });
  window.setTimeout(dismiss, matchMedia('(prefers-reduced-motion: reduce)').matches ? 300 : 2400);
}

shell();
intro();
if (native) {
  await listen<Progress>('ghostdrive:progress', (event) => {
    state.progress = event.payload;
    renderOperation();
  });
  await listen<string>('ghostdrive:close-blocked', (event) => toast(event.payload, true));
  await bootstrap();
}
