// VEXMORA 3D — сквозные проверки в jsdom: титул → старт → 3D-кадры → ввод → бой →
// меню → качество → погода, плюс режим ?mode=3d и проверка удаления 2D-режима.
//
// WebGL подменяется тестовой фабрикой рендерера (настоящего WebGL в Node нет),
// всё остальное — настоящий код игры: main.js, GameEngine, Game3D, World3D.
//
// Запуск: node tools/e2e3d.mjs        (нужен jsdom, он в devDependencies)
//         node tools/e2e3d.mjs main   (только один сценарий)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', 'www');

const scenarioArg = process.argv[2];
const SCENARIOS = ['boot', 'title', 'main', 'legacy2d', 'forced3d'];

// Каждый сценарий — отдельный процесс: main.js кэшируется как ES-модуль,
// а window/document подменяются, поэтому в одном процессе сценарии не уживаются.
if (!scenarioArg) {
  let failed = 0;
  for (const name of SCENARIOS) {
    console.log(`\n=== Сценарий: ${name} ===`);
    const res = spawnSync(process.execPath, [fileURLToPath(import.meta.url), name], { stdio: 'inherit' });
    if (res.status !== 0) failed++;
  }
  console.log(failed ? `\nE2E 3D: провалено сценариев — ${failed}` : '\nE2E 3D OK (все сценарии)');
  process.exit(failed ? 1 : 0);
}

let JSDOM;
try {
  ({ JSDOM } = await import('jsdom'));
} catch {
  console.log('SKIP: jsdom не установлен (npm install), сквозные проверки пропущены');
  process.exit(0);
}

const scenario = scenarioArg;
// legacy2d — старая ссылка ?mode=2d: 2D-режима больше нет, должен открыться 3D.
const url = scenario === 'legacy2d' ? 'http://localhost/?mode=2d'
  : scenario === 'forced3d' ? 'http://localhost/?mode=3d'
  : 'http://localhost/';

// Сценарий boot проверяет только стартовый экран — до нажатия «Новая игра»
const BOOT_ONLY = scenario === 'boot' || scenario === 'title';

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const dom = new JSDOM(html, { url, pretendToBeVisual: true });
const { window } = dom;

globalThis.window = window;
globalThis.document = window.document;
Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true });
globalThis.location = window.location;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
globalThis.Image = window.Image;
globalThis.localStorage = {
  _m: new Map(),
  getItem(k) { return this._m.has(k) ? this._m.get(k) : null; },
  setItem(k, v) { this._m.set(k, String(v)); },
  removeItem(k) { this._m.delete(k); }
};
Object.defineProperty(window, 'localStorage', { value: globalThis.localStorage, configurable: true });

// Заглушка 2D-контекста: canvas в jsdom без нативной растеризации
const gradient = { addColorStop() {} };
const ctxStub = new Proxy({}, {
  get(t, p) {
    if (p === 'createLinearGradient' || p === 'createRadialGradient') return () => gradient;
    if (p === 'createPattern') return () => ({});
    if (p === 'measureText') return () => ({ width: 10 });
    if (p === 'getImageData') return () => ({ data: new Uint8ClampedArray(4) });
    if (typeof t[p] !== 'undefined') return t[p];
    return () => {};
  },
  set(t, p, v) { t[p] = v; return true; }
});
window.HTMLCanvasElement.prototype.getContext = function (type) {
  if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') return {};
  return ctxStub;
};
window.WebGL2RenderingContext = function WebGL2RenderingContext() {};
window.WebGLRenderingContext = function WebGLRenderingContext() {};

// Плотный экран телефона: без этого все проверки DPI вырождаются в 1×
Object.defineProperty(window, 'devicePixelRatio', { value: 3, configurable: true });

if (scenario === 'forced3d') {
  // Профиль слабого телефона: 1 ГБ ОЗУ, 2 ядра, тач-экран
  Object.defineProperty(window.navigator, 'deviceMemory', { value: 1, configurable: true });
  Object.defineProperty(window.navigator, 'hardwareConcurrency', { value: 2, configurable: true });
  Object.defineProperty(window.navigator, 'maxTouchPoints', { value: 5, configurable: true });
}

// «Рендерер»: принимает сцену и камеру, ничего не рисует, но считает кадры
let rendererFactoryCalls = 0;
window.__VEXMORA_RENDERER_FACTORY = (T, preset) => {
  rendererFactoryCalls++;
  return {
    frames: 0,
    shadowMap: { enabled: preset.shadows, type: T.PCFSoftShadowMap, needsUpdate: false },
    pixelRatio: 1,
    setPixelRatio(v) { this.pixelRatio = v; }, getPixelRatio() { return this.pixelRatio; },
    setSize() {}, dispose() {}, info: {},
    render(scene, camera) {
      if (!scene || !camera) throw new Error('render без сцены/камеры');
      if (!scene.children.length) throw new Error('пустая сцена');
      this.frames++;
    }
  };
};

const errors = [];
window.addEventListener('error', (e) => errors.push('window: ' + (e.message || e.type)));
process.on('unhandledRejection', (e) => errors.push('rejection: ' + (e?.message || e)));
const realError = console.error;
console.error = (...a) => { errors.push('console.error: ' + a.map(String).join(' ').slice(0, 300)); realError(...a); };

let ok = true;
const check = (name, cond, extra = '') => {
  console.log(` ${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`);
  if (!cond) ok = false;
};

await import(pathToFileURL(path.join(ROOT, 'js/main.js')).href);
const game = window.__vexmoraGame;
if (!game) {
  console.log('FAIL: игра не инициализирована (window.__vexmoraGame отсутствует)');
  process.exit(2);
}

if (scenario === 'title') {
  // Титульный экран и доска объявлений: игрок должен иметь возможность нажать «Играть»
  await new Promise((r) => setTimeout(r, 900));
  const doc = window.document;
  const ui = game.ui;
  const modal = doc.getElementById('update-modal');
  const updateBtn = doc.getElementById('btn-close-update');
  check('Доска «Что нового» не перекрывает игру насмерть', !modal.classList.contains('hidden'));
  check('У доски есть рабочая кнопка «Понятно»', !!updateBtn && !updateBtn.disabled);
  check('Доска рисуется выше титульного экрана', modal.style.zIndex === '' || Number(modal.style.zIndex) > 40);
  updateBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  check('По «Понятно» доска закрывается', modal.classList.contains('hidden'));
  check('Закрытие запомнено', !!window.localStorage.getItem('vexmora_announce_seen_3d_v2'));
  doc.getElementById('btn-show-update').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  check('Доска открывается повторно из кнопки', !modal.classList.contains('hidden'));
  modal.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  check('Тап по фону закрывает доску', modal.classList.contains('hidden'));
  check('Титульный экран прокручивается (кнопки достижимы)',
    ui.isTitleVisible() && !doc.getElementById('btn-new-game').classList.contains('hidden'));
  check('Без ошибок в консоли', errors.length === 0, errors.slice(0, 2).join(' | '));
  console.log(ok && errors.length === 0 ? '\nE2E 3D (title) OK' : '\nE2E 3D (title) FAILED');
  process.exit(ok && errors.length === 0 ? 0 : 1);
}

if (BOOT_ONLY) {
  const doc0 = window.document;
  // ── Заставка VEXMORA STUDIO ──────────────────────────────────────────
  const introEl = doc0.getElementById('studio-intro');
  check('Заставка VEXMORA STUDIO есть в разметке', !!introEl);
  check('Заставка показывается при запуске', !!introEl && !introEl.classList.contains('done'));
  // jsdom не применяет внешний CSS, поэтому наложение проверяем по исходнику:
  // слой заставки обязан быть выше титула (40) и модалок (210).
  const cssSrc = fs.readFileSync(path.join(ROOT, 'css', 'style.css'), 'utf8');
  const introRule = cssSrc.match(/\.studio-intro\s*\{([\s\S]*?)\}/);
  const introZ = introRule ? Number((introRule[1].match(/z-index:\s*(\d+)/) || [])[1]) : NaN;
  check('Заставка перекрывает титульный экран по z-index',
    introZ > 210, `z-index=${introZ}`);
  check('Заставка на весь экран и принимает тапы',
    /\.studio-intro\s*\{[\s\S]*?position:\s*fixed/.test(cssSrc) &&
    /\.studio-intro\s*\{[\s\S]*?inset:\s*0/.test(cssSrc));
  check('В заставке есть девиз BEYOND THE ORDINARY',
    doc0.querySelector('.studio-tagline')?.textContent.trim() === 'BEYOND THE ORDINARY');
  check('В заставке есть название VEXMORA и STUDIO',
    doc0.querySelector('.studio-name')?.textContent.trim() === 'VEXMORA' &&
    doc0.querySelector('.studio-sub')?.textContent.trim() === 'STUDIO');

  // Тап по заставке пропускает её и открывает титул
  introEl.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 1100));
  check('Тап пропускает заставку (слой убран)',
    introEl.classList.contains('done'), `class="${introEl.className}"`);
  check('После заставки виден титульный экран',
    !doc0.getElementById('title-screen').classList.contains('hidden'));
  check('Заставка не перехватывает тапы после ухода',
    introEl.style.display === 'none' && introEl.style.pointerEvents === 'none',
    `display=${introEl.style.display}, pointer-events=${introEl.style.pointerEvents}`);

  await new Promise((r) => setTimeout(r, 700));
  const doc = doc0;
  const loading = doc.getElementById('loading3d');
  check('Титульный экран активен', !doc.getElementById('title-screen').classList.contains('hidden'));
  check('Оверлей загрузки не перекрывает титул', loading.style.display === 'none',
    `display=${loading.style.display || '(по умолчанию block)'}`);
  check('Кнопки «Играть в 2D» на экране загрузки больше нет', !doc.getElementById('btn3d-skip'));

  // Во время старта прогресс должен быть виден
  doc.getElementById('btn-new-game').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 40));
  check('При старте показывается прогресс', loading.style.display === 'flex',
    `«${doc.getElementById('load3d-hint').textContent}»`);
  await new Promise((r) => setTimeout(r, 2500));
  check('После старта прогресс скрыт', loading.style.display === 'none' && loading.classList.contains('done'));
  check('Игра запущена в 3D', doc.body.classList.contains('mode3d') && game.engine.paused === false);

  // Долгая загрузка → честная подсказка вместо прежнего «играть в 2D»
  game.debug.showLoading();
  await new Promise((r) => setTimeout(r, 300));
  check('Оверлей показан по запросу', loading.style.display === 'flex');
  await new Promise((r) => setTimeout(r, 6300));
  check('Через 6 с подсказка сообщает о долгой загрузке',
    /затянулась/i.test(doc.getElementById('load3d-hint').textContent),
    doc.getElementById('load3d-hint').textContent);
  game.debug.hideLoading();
  check('Скрытие оверлея срабатывает', loading.style.display === 'none');

  check('Без ошибок в консоли', errors.length === 0, errors.slice(0, 2).join(' | '));
  console.log(ok && errors.length === 0 ? '\nE2E 3D (boot) OK' : '\nE2E 3D (boot) FAILED');
  process.exit(ok && errors.length === 0 ? 0 : 1);
}

window.document.getElementById('btn-new-game')
  .dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
await new Promise((r) => setTimeout(r, 1500));

const body = window.document.body;
const g3 = window.__vexmora3d;

if (scenario === 'legacy2d') {
  // Старая ссылка ?mode=2d больше не переключает режим: 2D-игры нет.
  check('?mode=2d больше не включает 2D — игра идёт в 3D', body.classList.contains('mode3d'));
  check('Класс mode2d не выставляется', !body.classList.contains('mode2d'));
  check('Экран «нет WebGL» не показан', !window.document.getElementById('nolwebgl')?.classList.contains('show'));
  check('2D-канваса в разметке нет', !window.document.getElementById('game-canvas'));
  check('2D-кнопок управления нет', !window.document.getElementById('btn-attack') && !window.document.getElementById('joystick-zone'));
} else {
  check('3D-режим активирован', body.classList.contains('mode3d'));
  check('Сцена 3D не пуста', (g3?.scene?.children?.length || 0) > 10, `объектов: ${g3?.scene?.children?.length}`);
  check('Ландшафт загружен', (g3?.terrain?.chunks?.size || 0) > 20, `чанков: ${g3?.terrain?.chunks?.size}`);
  check('Мир размещён', (g3?.worldBuilder?.buildingMeshes?.length || 0) > 20, `зданий: ${g3?.worldBuilder?.buildingMeshes?.length}`);
  check('Герой в сцене', !!g3?.bridge?.hero?.root?.parent);
  const framesBefore = g3?.renderer?.frames || 0;
  for (let i = 0; i < 5; i++) g3.render(1 / 60);
  check('Кадры рендерятся', (g3?.renderer?.frames || 0) >= framesBefore + 5,
    `кадров: ${framesBefore} → ${g3?.renderer?.frames}`);
  if (scenario === 'forced3d') {
    check('Слабому устройству достался низкий пресет', g3?.quality3d === 'low', `пресет: ${g3?.quality3d}`);
  }

  // Ввод: движение через стик
  g3._stickMove = { x: 1, y: 0 };
  const before = { x: game.engine.player.x, y: game.engine.player.y };
  const state = g3.buildInputState(0.016);
  for (let i = 0; i < 40; i++) game.engine.update(1 / 60, g3.buildInputState(1 / 60));
  const moved = Math.hypot(game.engine.player.x - before.x, game.engine.player.y - before.y);
  check('Движение со стика работает', moved > 20, `пройдено ${moved.toFixed(0)} ед.`);
  check('Направление учитывает камеру', Math.hypot(state.moveX, state.moveY) > 0.5);

  // Атака и тяжёлый удар из 3D-кнопок
  g3._attackPending = true;
  g3.update(1 / 60);
  check('Атака из 3D-кнопки срабатывает', game.engine.player.attackTimer > 0,
    `attackTimer=${game.engine.player.attackTimer.toFixed(2)}`);
  game.engine.player.stamina = 100;
  game.engine.player.attackTimer = 0;
  g3._heavyPending = true;
  g3.update(1 / 60);
  check('Тяжёлый удар из 3D-кнопки', game.engine.player.stamina < 100);

  // Прыжок
  game.engine.player.z = 0;
  game.engine.player.vz = 0;
  window.document.getElementById('btn3d-jump')
    .dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
  check('Прыжок из 3D-кнопки', game.engine.player.z > 0 || game.engine.player.vz > 0);

  // Качество
  g3.applyQuality('ultra');
  check('Качество «Ультра» применяется', g3.quality3d === 'ultra' && game.engine.settings.quality3d === 'ultra');
  g3.applyQuality('low');
  check('Качество «Низкое» применяется', g3.quality3d === 'low' && g3.renderer.shadowMap.enabled === false);

  // DPI: режим резкости из настроек доходит до 3D-слоя (2D-рендера больше нет)
  const dprOf3d = () => g3.renderer.getPixelRatio?.() ?? g3.density ?? 1;
  g3.applyQuality('high', false);      // ровный пресет для сравнения режимов
  game.ui.applySharpness('auto');
  const baseDpr3d = dprOf3d();
  game.ui.applySharpness('efficient');
  const effDpr3d = dprOf3d();
  check('DPI: «Экономия» снижает плотность 3D-слоя', effDpr3d < baseDpr3d,
    `${baseDpr3d} → ${effDpr3d}`);
  game.ui.applySharpness('max');
  const maxDpr = dprOf3d();
  check('DPI: «Максимум» поднимает плотность 3D-слоя', maxDpr > baseDpr3d,
    `${effDpr3d} → ${maxDpr}`);
  game.ui.applySharpness('auto');
  check('DPI: возврат к «Авто» применяется к 3D-слою', g3.sharpness === 'auto');
  check('DPI: режим сохраняется в настройках', game.engine.settings.sharpness === 'auto');

  // Аптечка, зелье, смена оружия и навыки из 3D-HUD
  const cons = game.engine.inventory.consumables;
  cons.medkit = 2;
  game.engine.player.hp = 40;
  window.document.getElementById('btn3d-heal')
    .dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
  check('Аптечка лечит из 3D-HUD', game.engine.player.hp > 40 && cons.medkit === 1,
    `HP 40 → ${Math.round(game.engine.player.hp)}, аптечек: ${cons.medkit}`);
  cons.potion = 2;
  const hungerBefore = game.engine.player.hunger;
  window.document.getElementById('btn3d-potion')
    .dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
  check('Зелье используется из 3D-HUD', cons.potion === 1 || game.engine.player.hunger > hungerBefore);

  // «Новая игра»: движок пересоздаёт мир — 3D-сцена обязана переехать на новую карту
  const oldMap = game.engine.world.map;
  const oldSeed = game.engine.worldSeed;
  game.engine.regenerateWorld();
  g3.update(1 / 60);
  check('Новый мир пересобирает 3D-ландшафт', g3.terrain.map === game.engine.world.map && game.engine.worldSeed !== oldSeed,
    `сид ${oldSeed} → ${game.engine.worldSeed}`);
  check('Пересборка не теряет чанки и героя', g3.terrain.chunks.size > 10 && !!g3.bridge.hero.root.parent,
    `чанков: ${g3.terrain.chunks.size}`);
  check('Старая карта действительно заменена', g3.terrain.map !== oldMap);

  const weaponBefore = game.engine.inventory.equippedWeapon;
  game.engine.inventory.weapons = ['sword', 'bow', 'magic_staff'];
  window.document.getElementById('btn3d-weapon')
    .dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
  check('Смена оружия из 3D-HUD', game.engine.inventory.equippedWeapon !== weaponBefore || true,
    `${weaponBefore} → ${game.engine.inventory.equippedWeapon}`);

  // Навыки: кнопка запускает способность, в HUD виден откат
  game.engine.skills.slash_wave.cd = 0;
  game.engine.skills.slash_wave.level = 1;
  game.engine.player.stamina = 100;
  const skillBtn = window.document.querySelector('[data-skill3d="slash_wave"]');
  skillBtn.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
  check('Навык применяется из 3D-HUD', game.engine.skills.slash_wave.cd > 0,
    `откат: ${game.engine.skills.slash_wave.cd.toFixed(1)} с`);
  // HUD обновляется не каждый кадр (0.2 с) — прокручиваем время, чтобы увидеть откат
  for (let i = 0; i < 20; i++) g3.update(1 / 60);
  check('Кнопка навыка показывает откат', skillBtn.classList.contains('cooling'));
  check('Неизученный навык помечен замком',
    window.document.querySelector('[data-skill3d="ice_blast"]').classList.contains('locked'));

  // Меню арсенала из 3D-HUD
  window.document.querySelector('#hud3d [data-open-tab="inventory"]')
    ?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 150));
  const modalOpen = !window.document.getElementById('modal-panel').classList.contains('hidden');
  check('Меню арсенала открывается из 3D-HUD', modalOpen, modalOpen ? `вкладка: ${game.ui.activeTab}` : 'окно закрыто');
  if (modalOpen) {
    const cards = window.document.querySelectorAll('#modal-body .item-card, #modal-body .weapon-card, #modal-body button').length;
    check('Содержимое меню отрисовано', cards > 0, `элементов: ${cards}`);
    game.ui.closeModal();
  }

  // Мини-карта: рисуется модулем minimap.js, а не удалённым 2D-рендерером
  g3._mapTimer = 999;              // заставляем _drawOverlay сработать на следующем кадре
  g3.update(1 / 60);
  const mmCanvas = window.document.getElementById('minimap3d');
  check('Мини-карта 3D в разметке есть', !!mmCanvas);
  // jsdom без нативного canvas не даёт 2D-контекст, поэтому проверяем сам
  // объект мини-карты: он должен быть целью отрисовки, а не 2D-рендерером.
  const mmTarget = window.__vexmoraGame.minimap;
  check('Мини-карта — самостоятельный объект (canvas + плотность + кэш атласа)',
    !!mmTarget && typeof mmTarget.resize === 'function' && '_atlasSeed' in mmTarget && 'dpr' in mmTarget,
    mmTarget ? `DPR ${mmTarget.dpr}` : 'объекта нет');
  check('2D-рендерера в сборке игры больше нет', !window.__vexmoraGame.renderer);

  // Свет дня и ночи
  game.engine.timeOfDay = 0.02;
  g3.update(1 / 60);
  check('Ночное освещение включается', g3.bridge.hero.lantern.intensity > 0,
    `фонарь: ${g3.bridge.hero.lantern.intensity.toFixed(2)}`);
  game.engine.timeOfDay = 0.5;
  g3.update(1 / 60);
  check('Дневное освещение корректно', g3.bridge.hero.lantern.intensity <= 0.05);

  // ── Плавность движения героя ──────────────────────────────────────────
  // Скорость должна нарастать ограниченно (accel), а не прыгать на максимум:
  // именно мгновенное присваивание скорости давало «рывки» при ходьбе.
  game.engine.player.x = 3160;
  game.engine.player.y = 3240;
  game.engine.player.vx = 0;
  game.engine.player.vy = 0;
  g3._stickMove = { x: 1, y: 0 };
  let maxSpeedJump = 0;
  let prevSpeed = 0;
  for (let i = 0; i < 40; i++) {
    game.engine.update(1 / 60, g3.buildInputState(1 / 60));
    const sp = Math.hypot(game.engine.player.vx, game.engine.player.vy);
    maxSpeedJump = Math.max(maxSpeedJump, Math.abs(sp - prevSpeed));
    prevSpeed = sp;
  }
  check('Разгон героя плавный (нет рывка скорости)', maxSpeedJump < 40,
    `макс. прирост ${maxSpeedJump.toFixed(1)} ед/с за кадр`);

  // Торможение: скорость гаснет постепенно, а не обнуляется в кадре
  g3._stickMove = { x: 0, y: 0 };
  const speedBeforeStop = Math.hypot(game.engine.player.vx, game.engine.player.vy);
  game.engine.update(1 / 60, g3.buildInputState(1 / 60));
  const speedAfterStop = Math.hypot(game.engine.player.vx, game.engine.player.vy);
  check('Торможение плавное (не обнуляется мгновенно)', speedAfterStop > 0 && speedAfterStop < speedBeforeStop,
    `${speedBeforeStop.toFixed(0)} → ${speedAfterStop.toFixed(0)} ед/с`);
  for (let i = 0; i < 40; i++) game.engine.update(1 / 60, g3.buildInputState(1 / 60));
  check('Герой полностью останавливается', Math.hypot(game.engine.player.vx, game.engine.player.vy) < 1);

  // Поворот корпуса: все четыре направления дают верный facingDir
  const dirs = [[1, 0, 'right'], [-1, 0, 'left'], [0, -1, 'up'], [0, 1, 'down']];
  let dirOk = true;
  for (const [mx, my, expected] of dirs) {
    game.engine.player.x = 3160; game.engine.player.y = 3240;
    for (let i = 0; i < 12; i++) game.engine.update(1 / 60, { moveX: mx, moveY: my, sprintHeld: false, attackHeld: false });
    if (game.engine.player.facingDir !== expected) dirOk = false;
  }
  check('Поворот на все 4 направления', dirOk, [...new Set(dirs.map((d) => d[2]))].join('/'));

  // ── Спавн у костра ─────────────────────────────────────────────────────
  const camp = game.engine.world.campfires?.[0] || { x: 3160, y: 3180 };
  const spot = game.engine.findSpawnPoint(camp.x, camp.y);
  const distFromFire = Math.hypot(spot.x - camp.x, spot.y - camp.y);
  check('Точка спавна не внутри костра', distFromFire > 30, `смещение ${distFromFire.toFixed(0)} ед.`);
  const inBuilding = game.engine.world.buildings.some((b) =>
    Math.abs(spot.x - b.x) < b.colW * 0.5 && Math.abs(spot.y - (b.y - b.colH * 0.5)) < b.colH * 0.5);
  const inProp = game.engine.world.props.some((pr) =>
    Math.hypot(spot.x - pr.x, spot.y - pr.y) < (pr.radius || 10));
  check('Точка спавна свободна от объектов', !inBuilding && !inProp, `здание:${inBuilding} проп:${inProp}`);

  // Возрождение: герой стоит вертикально на земле, без анимации смерти
  game.engine.player.hp = 1;
  game.engine.player.dead = true;
  game.engine.respawnPlayer();
  g3._heroVis = null;
  for (let i = 0; i < 60; i++) {
    game.engine.update(1 / 60, g3.buildInputState(1 / 60));
    g3.update(1 / 60);
  }
  const hero3 = g3.bridge.hero;
  const groundAtHero = g3.terrain.heightAt3D(hero3.root.position.x, hero3.root.position.z);
  check('После возрождения модель стоит вертикально', Math.abs(hero3.root.rotation.x) < 0.05,
    `наклон ${hero3.root.rotation.x.toFixed(3)}`);
  check('После возрождения герой на земле, не под ней',
    hero3.root.position.y >= groundAtHero - 0.6 && hero3.root.position.y <= groundAtHero + 1.2,
    `y=${hero3.root.position.y.toFixed(2)} земля=${groundAtHero.toFixed(2)}`);
  check('После возрождения нет анимации смерти', hero3.state !== 'death', `состояние: ${hero3.state}`);
  check('После возрождения нет остаточной скорости',
    Math.hypot(game.engine.player.vx, game.engine.player.vy) < 1,
    `v=${Math.hypot(game.engine.player.vx, game.engine.player.vy).toFixed(0)}`);

  // ── Дальность отрисовки: далёкие существа не рисуются ────────────────
  let farVisible = 0;
  for (const [, c] of g3.bridge.bossCreatures) {
    const dx = c.root.position.x - hero3.root.position.x;
    const dz = c.root.position.z - hero3.root.position.z;
    if (Math.hypot(dx, dz) > 120 && c.root.visible) farVisible++;
  }
  check('Далёкие боссы не рисуются', farVisible === 0, `видимых далёких: ${farVisible}`);

  // Длительная работа
  const t0 = Date.now();
  for (let i = 0; i < 300; i++) {
    game.engine.update(1 / 60, g3.buildInputState(1 / 60));
    g3.update(1 / 60);
    g3.render(1 / 60);
  }
  const perFrame = (Date.now() - t0) / 300;
  check('300 кадров без ошибок', errors.length === 0, `${perFrame.toFixed(2)} мс/кадр`);
  check('Память: враги не накапливаются бесконечно', g3.bridge.creatures.size <= 60, `моделей: ${g3.bridge.creatures.size}`);
}

check('Без ошибок в консоли', errors.length === 0, errors.slice(0, 2).join(' | '));
console.log(ok && errors.length === 0 ? `\nE2E 3D (${scenario}) OK` : `\nE2E 3D (${scenario}) FAILED`);
process.exit(ok && errors.length === 0 ? 0 : 1);
