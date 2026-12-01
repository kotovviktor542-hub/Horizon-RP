// VEXMORA — проверки главного меню в jsdom.
//
// Меню — не картинка: каждый пункт обязан вести в настоящую систему игры.
// Здесь проверяется именно это: разделы открываются, содержимое рендерится из
// данных, внешность и экипировка меняют живую 3D-модель, «Выход» спрашивает
// подтверждение, а старт игры идёт прежним путём (сохранения не ломаются).
//
// Запуск: node tools/check-menu.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', 'www');

let JSDOM;
try {
  ({ JSDOM } = await import('jsdom'));
} catch {
  console.log('SKIP: jsdom не установлен (npm install)');
  process.exit(0);
}

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const dom = new JSDOM(html, { url: 'http://localhost/', pretendToBeVisual: true });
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
  removeItem(k) { this._m.delete(k); },
  clear() { this._m.clear(); }
};
Object.defineProperty(window, 'localStorage', { value: globalThis.localStorage, configurable: true });

const gradient = { addColorStop() {} };
const ctxStub = new Proxy({}, {
  get(t, p) {
    if (p === 'createLinearGradient' || p === 'createRadialGradient') return () => gradient;
    if (p === 'createPattern') return () => ({});
    if (p === 'measureText') return () => ({ width: 10 });
    if (p === 'createImageData') return (w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h });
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
Object.defineProperty(window, 'devicePixelRatio', { value: 2.5, configurable: true });

// Рендерер-заглушка: 3D-сцена меню собирается по-настоящему, рисует «в никуда»
window.__VEXMORA_RENDERER_FACTORY = (T, preset) => ({
  frames: 0,
  shadowMap: { enabled: preset?.shadows, type: T.PCFSoftShadowMap, needsUpdate: false },
  setPixelRatio() {}, getPixelRatio() { return 1; }, setSize() {}, dispose() {},
  info: {}, capabilities: { isWebGL2: true },
  render(scene, camera) {
    if (!scene || !camera) throw new Error('render без сцены/камеры');
    if (!scene.children.length) throw new Error('пустая сцена');
    this.frames++;
  }
});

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
const click = (el) => el?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

await import(pathToFileURL(path.join(ROOT, 'js/main.js')).href);
const game = window.__vexmoraGame;
const doc = window.document;
const menu = game.menu;

console.log('\n=== Меню: разметка и пункты ===');
check('Меню инициализировано', !!menu);
check('Титульный экран виден', !doc.getElementById('title-screen').classList.contains('hidden'));

const items = doc.querySelectorAll('#menu-panel [data-menu]');
const wanted = ['new', 'character', 'inventory', 'settings', 'world', 'exit'];
const present = [...items].map(b => b.dataset.menu);
check('Все пункты меню на месте', wanted.every(w => present.includes(w)),
  `есть: ${present.join(', ')}`);
check('«Продолжить» скрыто без сохранения',
  doc.getElementById('btn-continue-game').classList.contains('hidden'));
check('Логотип VEXMORA и студия есть',
  !!doc.querySelector('.menu-wordmark') && !!doc.querySelector('.menu-studio'));
check('Нет большого текстового блока на титуле',
  !doc.querySelector('#title-screen .game-subtitle') &&
  (doc.querySelector('.menu-lore') === null || !!doc.querySelector('.menu-lore').closest('.menu-screen')));
check('Канвас 3D-фона меню отделён от игрового',
  !!doc.getElementById('title-canvas-3d') && !!doc.getElementById('game-canvas-3d') &&
  doc.getElementById('title-canvas-3d') !== doc.getElementById('game-canvas-3d'));

console.log('\n=== Разделы открываются и наполняются ===');
click(doc.getElementById('btn-menu-character'));
await new Promise(r => setTimeout(r, 60));
const charScreen = doc.getElementById('menu-screen-character');
check('ПЕРСОНАЖ: экран открыт', !charScreen.classList.contains('hidden'));
check('ПЕРСОНАЖ: выбор причёски есть',
  charScreen.querySelectorAll('[data-hair]').length >= 4,
  `вариантов: ${charScreen.querySelectorAll('[data-hair]').length}`);
check('ПЕРСОНАЖ: выбор бороды есть', charScreen.querySelectorAll('[data-beard]').length === 2);
check('ПЕРСОНАЖ: экипировка перечислена', !!charScreen.querySelector('#gear-list').innerHTML.trim());

// Смена причёски должна дойти до модели
const hairBtn = charScreen.querySelector('[data-hair="3"]');
click(hairBtn);
await new Promise(r => setTimeout(r, 30));
check('ПЕРСОНАЖ: причёска применяется к модели', menu.look.hairSeed === 3,
  `hairSeed=${menu.look.hairSeed}`);
check('ПЕРСОНАЖ: выбор сохраняется в профиле',
  JSON.parse(globalThis.localStorage.getItem('vexmora_player_look_v1') || '{}').hairSeed === 3);

click(charScreen.querySelector('[data-beard="1"]'));
check('ПЕРСОНАЖ: борода включается', menu.look.beard === true);

click(doc.querySelector('#menu-screen-character [data-menu-back]'));
await new Promise(r => setTimeout(r, 300));
check('ПЕРСОНАЖ: возврат на главный экран', !menu.activeScreen);

click(doc.getElementById('btn-menu-inventory'));
await new Promise(r => setTimeout(r, 60));
const invScreen = doc.getElementById('menu-screen-inventory');
check('ИНВЕНТАРЬ: экран открыт', !invScreen.classList.contains('hidden'));
check('ИНВЕНТАРЬ: оружие в руках показано', !!invScreen.querySelector('.iw-name'));
check('ИНВЕНТАРИЙ: быстрый доступ заполнен', invScreen.querySelectorAll('[data-inv-weapon]').length > 0);

click(doc.getElementById('btn-menu-settings'));
await new Promise(r => setTimeout(r, 60));
const setScreen = doc.getElementById('menu-screen-settings');
check('НАСТРОЙКИ: экран открыт', !setScreen.classList.contains('hidden'));
check('НАСТРОЙКИ: реальные настройки игры внутри',
  !!setScreen.querySelector('[data-q3]') && !!setScreen.querySelector('[data-sharp]'));

click(doc.getElementById('btn-menu-world'));
await new Promise(r => setTimeout(r, 60));
const worldScreen = doc.getElementById('menu-screen-world');
check('МИР: экран открыт', !worldScreen.classList.contains('hidden'));
check('МИР: земли и боссы перечислены',
  worldScreen.querySelectorAll('.world-land').length > 0 &&
  worldScreen.querySelectorAll('.world-boss').length > 0);

console.log('\n=== Выход ===');
click(doc.querySelector('#menu-screen-world [data-menu-back]'));
await new Promise(r => setTimeout(r, 260));
click(doc.getElementById('btn-menu-exit'));
check('ВЫХОД: спрашивает подтверждение',
  !doc.getElementById('menu-confirm').classList.contains('hidden'));
click(doc.querySelector('#menu-confirm [data-confirm="cancel"]'));
check('ВЫХОД: «Остаться» закрывает диалог',
  doc.getElementById('menu-confirm').classList.contains('hidden'));

console.log('\n=== Сохранение → профиль и «Продолжить» ===');
// Кладём сохранение так, как его пишет движок
game.engine.resetState();
game.engine.player.level = 7;
game.engine.saveGame(true);
menu.refresh();
check('С сохранением появляется «Продолжить»',
  !doc.getElementById('btn-continue-game').classList.contains('hidden'));
check('Профиль показывает уровень из сохранения',
  doc.getElementById('menu-badge-level').textContent === '7',
  `бейдж: ${doc.getElementById('menu-badge-level').textContent}`);
check('Подпись под «Продолжить» содержит уровень',
  /Ур\. 7/.test(doc.getElementById('menu-save-note').textContent),
  doc.getElementById('menu-save-note').textContent);

console.log('\n=== Старт игры из меню ===');
click(doc.getElementById('btn-new-game'));
await new Promise(r => setTimeout(r, 2600));
check('ИГРАТЬ: игра запущена', game.engine.paused === false);
check('ИГРАТЬ: меню скрыто', doc.getElementById('title-screen').classList.contains('hidden'));
check('ИГРАТЬ: HUD виден', !doc.getElementById('hud').classList.contains('hidden'));
check('ИГРАТЬ: внешность из меню передана герою',
  window.PLAYER_LOOK?.hairSeed === 3 && window.PLAYER_LOOK?.beard === true,
  JSON.stringify(window.PLAYER_LOOK));
check('ИГРАТЬ: сохранение не потеряно', game.engine.hasSave());


// ── Возврат в меню из игры ──────────────────────────────────────────────
// Кнопка «На главный экран» в настройках игры должна возвращать полноценное
// меню: панель кнопок, профиль и 3D-сцену, а не пустой экран.
console.log('\n=== Возврат в меню из игры ===');
game.ui.openModal('settings');
await new Promise(r => setTimeout(r, 60));
const exitBtn = doc.getElementById('btn-exit-title');
check('В настройках игры есть возврат на главный экран', !!exitBtn);
exitBtn?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
await new Promise(r => setTimeout(r, 400));
check('Возврат: титульный экран снова виден',
  !doc.getElementById('title-screen').classList.contains('hidden'));
check('Возврат: HUD игры скрыт', doc.getElementById('hud').classList.contains('hidden'));
check('Возврат: меню активно', game.menu.visible === true);
check('Возврат: игровая логика на паузе', game.engine.paused === true);
check('Возврат: панель кнопок не в «ушедшем» состоянии',
  !doc.getElementById('menu-panel').classList.contains('is-behind'));
check('Возврат: разделы закрыты', !game.menu.activeScreen);
check('Возврат: профиль обновлён', !!doc.getElementById('menu-badge-level').textContent);
check('После возврата меню не падает', errors.length === 0, errors.slice(0, 2).join(' | '));

check('Без ошибок в консоли', errors.length === 0, errors.slice(0, 2).join(' | '));
console.log(ok && errors.length === 0 ? '\nГЛАВНОЕ МЕНЮ: всё работает' : '\nГЛАВНОЕ МЕНЮ: есть провалы');
process.exit(ok && errors.length === 0 ? 0 : 1);
