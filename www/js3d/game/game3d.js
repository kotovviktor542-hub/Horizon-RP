// VEXMORA 3D — игровой контроллер: WebGL-рендерер, сцена, качество графики,
// освещение/тени, связь ввода с движком, HUD-оверлей, мини-карта, погода.
// Это «фасад», который main.js включает вместо 2D-рендерера.

import * as THREE from 'three';
import { SkySystem, WORLD_SCALE } from '../core/sky.js';
import { TerrainManager } from '../world/terrain.js';
import { WorldBuilder } from '../world/worldbuilder.js';
import { ThirdPersonCamera } from '../core/camera.js';
import { Effects3D } from '../core/effects.js';
import { PostFX } from '../core/postfx.js';
import { CameraManager, CAMERA_MODE } from '../core/camera-manager.js';
import { World3D } from './worldbridge.js';
import { CAMPFIRES } from '../../js/data.js';
import { renderMinimap } from '../../js/minimap.js';
import {
  setDeferTextures, pendingMaterialNames, textureMaterial, materialNames,
  textureMaterialDraft, upgradeQueue, getMaterial, finishUpgrade,
  mapJobs, mapStep, applyJob, jobProgress, setMaxAnisotropy
} from '../core/materials.js';
import { LightBudget } from '../actors/creatures.js';
import {
  screenDensity, overlayDensity, sizeCanvasForDpr, cssSizeOf, watchDpr, SHARPNESS_MODES
} from '../../js/dpi.js';

const QUALITY_PRESETS = {
  // pixelRatio — потолок плотности пикселей. Настоящий DPR телефонов (2–3)
  // умножается на площадь экрана, поэтому «нативное» разрешение на 1440p
  // стоило бы 13 Мпикс на кадр. Итоговая плотность считается в js/dpi.js:
  // min(реальный DPR, потолок пресета, бюджет пикселей). Адаптивное
  // разрешение (renderScale) добирает остальное, если кадры успевают.
  // anisotropy — это НЕ «красивость», а резкость поверхностей под углом.
  // Трава, крыши, дороги и стены видны с камеры почти плашмя: при анизотропии
  // 1–2 они превращаются в мыльные полосы. Драйвер обычно умеет 16, поэтому
  // даём щедро — стоит это доли миллисекунды, а картинку меняет сильнее всего.
  low: {
    label: 'Низкое', pixelRatio: 0.7, shadows: false, shadowSize: 512,
    viewRadius: 2, aa: false, anisotropy: 4, particles: 0.4, weather: false, grass: false, softShadows: false,
    dynamicLights: false, maxDynamic: 0, shadowDistance: 0,
    drawDistance: { boss: 70, enemy: 55 }
  },
  medium: {
    label: 'Среднее', pixelRatio: 0.9, shadows: true, shadowSize: 1024,
    viewRadius: 3, aa: true, anisotropy: 8, particles: 0.7, weather: true, grass: true, softShadows: false,
    dynamicLights: false, maxDynamic: 0, shadowDistance: 38,
    drawDistance: { boss: 95, enemy: 75 }
  },
  high: {
    label: 'Высокое', pixelRatio: 1.1, shadows: true, shadowSize: 2048,
    viewRadius: 4, aa: true, anisotropy: 16, particles: 1, weather: true, grass: true,
    dynamicLights: false, maxDynamic: 0, shadowDistance: 55,
    drawDistance: { boss: 120, enemy: 95 }
  },
  ultra: {
    label: 'Ультра', pixelRatio: 1.5, shadows: true, shadowSize: 2048,
    viewRadius: 5, aa: true, anisotropy: 16, particles: 1.3, weather: true, grass: true,
    dynamicLights: true, maxDynamic: 6, shadowDistance: 70,
    drawDistance: { boss: 150, enemy: 115 }
  }
};

// Тени — самый дорогой проход: сцена рендерится второй раз. Дальность теней
// и бюджет источников света задаются пресетом (на слабых телефонах — 0).
const SHADOW_DEFAULTS = { shadowDistance: 0, dynamicLights: false, maxDynamic: 0 };

export { QUALITY_PRESETS };

export class Game3D {
  constructor(canvas, engine, options = {}) {
    this.canvas = canvas;
    this.engine = engine;
    this.quality = options.quality || engine.settings?.quality || 'medium';
    if (!QUALITY_PRESETS[this.quality]) this.quality = 'medium';
    this.quality3d = options.quality3d || 'high';   // независимое качество 3D
    this.running = false;
    this.ready = false;
    // Внешний цикл: кадры вызывает main.js (единый игровой цикл движка и 3D)
    this.externalLoop = options.externalLoop !== false;
    this.lastTime = 0;
    this.fpsSmooth = 60;
    this.frameCount = 0;
    this.autoQualityTimer = 0;
    this.autoQualityEnabled = options.autoQuality !== false;
    // Динамическое разрешение: если FPS низкий, сначала режем разрешение кадра,
    // а не весь пресет — картинка остаётся детальной, но плавность возвращается.
    this.renderScale = 1;
    // НИЖНИЙ ПРЕДЕЛ ДИНАМИЧЕСКОГО РАЗРЕШЕНИЯ — главный источник «мыла» в движении.
    // Раньше при просадке FPS масштаб падал до 0.45, то есть кадр рисовался
    // меньше половины уже урезанной плотности (1.5 × 0.45 = 0.68 от CSS).
    // Игрок видел резкую картинку в покое и замыленную в бою — именно это
    // читается как «мыло». Теперь пол 0.70: разрешение почти не трогаем,
    // а просадку компенсируем тенями и дальностью (см. _autoAdjustResolution).
    this._resScaleMin = 0.70;
    // Режим резкости (DPI): auto/max/efficient выбирается в настройках и
    // определяет потолок плотности пикселей. См. js/dpi.js.
    this.sharpness = SHARPNESS_MODES.includes(engine.settings?.sharpness)
      ? engine.settings.sharpness : 'auto';
    this._fpsHistory = [];          // короткая история FPS для стабильных решений
    this._resTimer = 0;
    this.options = options;

    if (options.deferredInit) {
      // Инициализация будет вызвана через initStaged() из main.js
      this._deferred = true;
      return;
    }
    this._initRenderer();
    this._initScene();
    this._initWorld();
    this._initUI();
    this._bindResize();
  }

  // Мир движка пересоздан («Новая игра», смена континента): перестраиваем
  // ландшафт и объекты, иначе 3D-сцена осталась бы на прежней карте.
  rebuildWorld() {
    const map = this.engine.world?.map || null;
    if (!map) return false;
    // Если карта та же самая — пересборка не нужна
    if (map === this.map && this.worldBuilder?.world === this.engine.world) return false;
    try { this.bridge?.dispose(); } catch { /* мост мог быть не создан */ }
    try { this.worldBuilder?.dispose(); } catch { /* уже удалён */ }
    try { this.terrain?.dispose(); } catch { /* уже удалён */ }
    // Группы старых объектов убираем из сцены (материалы общие, их не трогаем)
    if (this.terrain?.group) this.scene.remove(this.terrain.group);
    if (this.worldBuilder?.group) this.scene.remove(this.worldBuilder.group);
    this.map = map;
    this._initWorld();
    // Камера — к новому спавну
    const hx = this.engine.player.x * WORLD_SCALE;
    const hz = this.engine.player.y * WORLD_SCALE;
    const gy = this.terrain.heightAt3D(hx, hz);
    this.controls?.smoothTarget?.set(hx, gy + 1.35, hz);
    return true;
  }

  // Этапная инициализация для экрана загрузки: тяжёлая сборка мира идёт
  // по шагам, между ними браузер успевает перерисовать прогресс.
  async initStaged(onProgress = () => {}) {
    // Сначала строим мир с базовыми материалами (мгновенно), текстуры — потом
    setDeferTextures(true);
    try {
      return await this._initStaged(onProgress);
    } finally {
      setDeferTextures(false);
    }
  }

  async _initStaged(onProgress = () => {}) {
    onProgress(20, 'Подготовка рендерера…');
    await Promise.resolve();
    this._initRenderer();
    onProgress(40, 'Создание неба и света…');
    await Promise.resolve();
    this._initScene();
    onProgress(62, 'Генерация ландшафта и биомов…');
    await Promise.resolve();
    this._initWorld();
    onProgress(88, 'Интерфейс и управление…');
    await Promise.resolve();
    this._initUI();
    this._bindResize();
    onProgress(92, 'Быстрые текстуры поверхностей…');
    // ФАЗА 1: черновые карты 128² на все материалы — ~350 мс вместо 4 секунд.
    // Игрок попадает в мир почти сразу; полные карты дорисуются в игре.
    await this.applyDraftTextures((done, total) => {
      onProgress(92 + Math.round((done / Math.max(1, total)) * 7), 'Быстрые текстуры поверхностей…');
    });
    onProgress(99, 'Детализация в фоне…');
    onProgress(100, 'Готово');
    return this;
  }

  // ФАЗА 1: черновые карты на все материалы разом. 128² считается ~1–3 мс,
  // поэтому здесь достаточно уступать кадр раз в несколько материалов.
  async applyDraftTextures(onStep) {
    const names = materialNames();
    const quality = this.quality3d;
    for (let i = 0; i < names.length; i++) {
      try { textureMaterialDraft(names[i], quality); } catch (err) {
        console.warn('[VEXMORA 3D] черновая текстура', names[i], err?.message);
      }
      onStep?.(i + 1, names.length, names[i]);
      if (i % 4 === 3) await new Promise((r) => {
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => r());
        else setTimeout(r, 0);
      });
    }
    setDeferTextures(false);
    this._upgradeQueue = upgradeQueue();
    this._upgradeIndex = 0;
    this._upgradeJobs = [];
    this._upgradeMaterial = null;
    return this._upgradeQueue.length;
  }

  // ФАЗА 2: доработка одного материала полными картами за кадр.
  // Вызывается из игрового цикла (update). Никогда не блокирует кадр дольше
  // бюджета: каждая карта строится полосами по mapStep().
  // Возвращает true, если в этом кадре что-то делалось.
  upgradeTexturesStep(budgetMs = 6) {
    const queue = this._upgradeQueue;
    if (!queue || this._upgradeIndex >= queue.length) return false;
    const quality = this.quality3d;
    let spent = 0;

    if (!this._upgradeMaterial) {
      this._upgradeMaterial = queue[this._upgradeIndex];
      if (!this._upgradeMaterial) { this._nextUpgrade(); return true; }
      this._upgradeJobs = mapJobs(this._upgradeMaterial, quality);
      this._upgradeJobIndex = 0;
    }
    const mat = getMaterial(this._upgradeMaterial, quality);
    if (!mat) { this._nextUpgrade(); return true; }

    while (spent < budgetMs) {
      const job = this._upgradeJobs[this._upgradeJobIndex];
      // Все карты материала готовы — переходим к следующему материалу
      if (!job) { this._nextUpgrade(); break; }
      const t0 = performance.now();
      const finished = mapStep(job, Math.max(2, budgetMs - spent));
      spent += performance.now() - t0;
      if (finished) {
        applyJob(mat, job, { quality });
        this._upgradeJobIndex++;
        this._upgradeDone = (this._upgradeDone || 0) + 1;
      } else {
        break;                                               // продолжим в следующем кадре
      }
    }
    return true;
  }

  _nextUpgrade() {
    const name = this._upgradeMaterial;
    const quality = this.quality3d;
    if (name) finishUpgrade(name, quality);
    this._upgradeMaterial = null;
    this._upgradeJobs = [];
    this._upgradeIndex = (this._upgradeIndex || 0) + 1;
    // Все материалы доработаны: освобождаем очередь
    if (this._upgradeIndex >= (this._upgradeQueue?.length || 0)) {
      this.texturesComplete = true;
      this.onTexturesComplete?.();
    }
  }

  // Сколько материалов уже доработано (для HUD/отладки)
  get upgradeProgress() {
    const total = this._upgradeQueue?.length || 0;
    return total ? Math.min(1, (this._upgradeIndex || 0) / total) : 1;
  }

  // Дорисовывает процедурные текстуры по ОДНОЙ на кадр: генерация карт
  // 512²/1024² занимает десятки-сотни мс, синхронный блок вешал телефон.
  async applyTexturesStaged(onStep) {
    const pending = pendingMaterialNames();
    const names = pending.length ? pending : [];
    const all = materialNames();
    const quality = this.quality3d;
    for (let i = 0; i < names.length; i++) {
      const name = names[i];
      try { textureMaterial(name, quality); } catch (err) { console.warn('[VEXMORA 3D] текстура', name, err?.message); }
      onStep?.(i + 1, names.length, name);
      // Уступаем кадр, чтобы прогресс-бар и сцена перерисовывались
      await new Promise((r) => {
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => r());
        else setTimeout(r, 0);
      });
    }
    setDeferTextures(false);
    return { textured: names.length, total: all.length };
  }


  // ── Рендерер ───────────────────────────────────────────────────────────
  _initRenderer() {
    const preset = QUALITY_PRESETS[this.quality3d] || QUALITY_PRESETS.high;
    // Бюджет динамических источников света по пресету: на мобильном GPU
    // каждый PointLight считается для всех материалов, поэтому их мало.
    LightBudget.dynamicLights = !!preset.dynamicLights;
    LightBudget.maxDynamic = preset.maxDynamic || 0;
    // Дальность отрисовки существ: дальние модели не попадают в кадр,
    // но логика движка их по-прежнему обрабатывает.
    if (this.bridge) this.bridge.drawDistance = preset.drawDistance;
    // Фабрика рендерера позволяет подменять WebGL в автотестах и на сервере
    if (this.options.rendererFactory) {
      this.renderer = this.options.rendererFactory(THREE, preset);
      this.camera = new THREE.PerspectiveCamera(62, (window.innerWidth || 1280) / (window.innerHeight || 720), 0.1, 1200);
      this.camera.position.set(0, 8, 10);
      this.controls = new ThirdPersonCamera(this.camera, this.canvas);
    // Camera Manager: две полноценные камеры (ТЗ §4). Старый ThirdPersonCamera
    // остаётся как запасной путь — он используется там, где мир ещё не готов
    // (меню, загрузка), и его не ломаем.
    this.cameraManager = new CameraManager(this.camera, this.canvas, {
      eyeHeight: 1.68, distance: 4.2
    });
    // Режим камеры переживает перезапуск: игрок выбрал — так и остаётся.
    if (this.engine?.settings?.cameraMode) {
      this.cameraManager.setMode(this.engine.settings.cameraMode);
    }
      return;
    }
    const renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: preset.aa,
      powerPreference: 'high-performance',
      alpha: false,
      stencil: false,
      preserveDrawingBuffer: false
    });
    // Плотность из общего DPI-модуля: DPR, потолок пресета и бюджет пикселей
    this.density = screenDensity(this.quality3d, {
      width: window.innerWidth, height: window.innerHeight,
      scale: this.renderScale, mode: this.sharpness
    });
    renderer.setPixelRatio(this.density);
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    // ACESFilmic сжимает светлые участки и «расстилает» контраст: камень и
    // дерево начинают выглядеть одинаково серыми. Нейтральный тон-маппинг
    // (NeutralToneMapping, есть в three 0.187) сохраняет локальный контраст
    // и цвет — фактуры читаются. Фолбэк на ACES для старых сборок three.
    renderer.toneMapping = THREE.NeutralToneMapping ?? THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.shadowMap.enabled = preset.shadows;
    // PCFSoft — 9 сэмплов на пиксель; на мобильном это заметно дороже. Мягкие
    // тени оставляем только «Высокому» и «Ультре».
    renderer.shadowMap.type = preset.softShadows === false
      ? THREE.PCFShadowMap
      : THREE.PCFSoftShadowMap;
    renderer.info.autoReset = true;
    // Потолок анизотропии берём у драйвера: текстуры травы, крыш и дорог
    // смотрят на камеру под острым углом, и именно там «мыло» заметнее всего.
    // Раньше стояли жёсткие 4–8 при доступных 16.
    try {
      const maxAniso = renderer.capabilities?.getMaxAnisotropy?.();
      if (maxAniso) setMaxAnisotropy(maxAniso);
    } catch { /* драйвер не ответил — останутся консервативные 4 */ }
    this.renderer = renderer;

    // Дальняя плоскость: туман (FogExp2, плотность 0.0055–0.024) полностью
    // съедает сцену к 300–600 м, а небо рисуется отдельной сферой и от неё не
    // зависит. Раньше far стоял 1200 — половина диапазона z-буфера уходила на
    // пиксели, которых всё равно не видно, и точность глубины была хуже
    // (отсюда «дрожание» теней и z-fighting на дальних стенах). 700 м с запасом
    // покрывает самый прозрачный туман и заметно улучшает точность глубины.
    this.camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 700);
    this.camera.position.set(0, 8, 10);

    this.controls = new ThirdPersonCamera(this.camera, this.canvas);
    // Пост-обработка создаётся сразу, но проходы строятся лениво — только
    // когда пресет качества это разрешает (см. applyQuality).
    this.postfx = PostFX.supported(renderer)
      ? new PostFX(renderer, this.scene, this.camera)
      : null;
    if (this.postfx) {
      this.postfx.applyQuality(this.quality3d, {
        width: window.innerWidth, height: window.innerHeight
      });
    }
  }

  _initScene() {
    const scene = new THREE.Scene();
    this.scene = scene;
    this.sky = new SkySystem(scene);
    this.sky.setQuality(this.quality3d);
    this.effects = new Effects3D(scene);
  }

  _initWorld() {
    const map = this.engine.world?.map || null;
    this.map = map;

    this.terrain = new TerrainManager(this.scene, map, this.quality3d);
    this.terrain.setQuality(this.quality3d);

    const startPos = { x: this.engine.player.x * WORLD_SCALE, z: this.engine.player.y * WORLD_SCALE };
    // Прогреваем чанки вокруг стартовой позиции, чтобы не было пустого экрана
    this.terrain.update(startPos, 0.016, this.quality3d);

    this.worldBuilder = new WorldBuilder(
      this.scene, this.engine.world, map, this.terrain, this.quality3d,
      { campfires: CAMPFIRES }
    );

    this.bridge = new World3D(this.engine, this.scene, this.terrain, this.effects, { quality: this.quality3d });

    // Начальная позиция камеры
    const gy = this.terrain.heightAt3D(startPos.x, startPos.z);
    this.controls.smoothTarget.set(startPos.x, gy + 1.35, startPos.z);
    this.controls.yaw = -Math.PI / 2 + (this.engine.player.facing || 0);
    this.controls.update(0.016, { x: startPos.x, y: gy, z: startPos.z }, (x, z) => this.terrain.heightAt3D(x, z));

    this.ready = true;
  }

  // ── Качество графики ───────────────────────────────────────────────────
  _applyPixelRatio() {
    // Единая точка расчёта плотности: реальный DPR, потолок пресета и бюджет
    // физических пикселей кадра. Раньше формула жила здесь и дублировалась
    // в 2D-рендере, из-за чего слои жили с разной резкостью.
    const ratio = screenDensity(this.quality3d, {
      scale: this.renderScale,
      mode: this.sharpness,
      width: (typeof window !== 'undefined' && window.innerWidth) || 1280,
      height: (typeof window !== 'undefined' && window.innerHeight) || 720
    });
    this.density = ratio;
    this.renderer.setPixelRatio(ratio);
    // Композитор живёт в своих буферах, и renderer.setPixelRatio на них не
    // влияет: без этой строки bloom рендерился в старой плотности, и после
    // просадки FPS кадр «прыгал» по резкости между проходами.
    this.postfx?.setPixelRatio(ratio);
  }

  // Смена режима резкости на ходу: пересчитываем плотность без пересборки мира
  applySharpness(mode, persist = true) {
    if (!SHARPNESS_MODES.includes(mode)) return false;
    this.sharpness = mode;
    if (persist) {
      this.engine.settings.sharpness = mode;
      this.engine.saveGame?.(true);
    }
    this.renderScale = 1;              // начинаем с полного разрешения режима
    // «Экономия» намеренно экономнее, но и здесь пол не ниже 0.60: ниже
    // картинка распадается, и экономия FPS уже не оправдывает потерю резкости.
    this._resScaleMin = mode === 'efficient' ? 0.60 : 0.70;
    this.resize();
    return true;
  }

  applyQuality(level, persist = true) {
    if (!QUALITY_PRESETS[level]) return;
    this.quality3d = level;
    if (persist) {
      this.engine.settings.quality3d = level;
      this._qualityPinned = true;
      this.engine.saveGame?.(true);
    }
    const preset = QUALITY_PRESETS[level];
    const r = this.renderer;
    this.renderScale = 1;               // новый пресет — начинаем с полного разрешения
    this._applyPixelRatio();
    r.setSize(window.innerWidth, window.innerHeight, false);
    r.shadowMap.enabled = preset.shadows;
    r.shadowMap.needsUpdate = true;
    this.sky.setQuality(level);
    this.terrain.setQuality(level);
    // Пост-обработка (свечение источников) — только высокие пресеты.
    this.postfx?.applyQuality(level, {
      width: window.innerWidth, height: window.innerHeight
    });
    // Дальность отрисовки существ и бюджет света следуют за пресетом
    if (this.bridge) this.bridge.drawDistance = preset.drawDistance;
    LightBudget.dynamicLights = !!preset.dynamicLights;
    LightBudget.maxDynamic = preset.maxDynamic || 0;
    if (this.worldBuilder) {
      // Пул источников света пересобирается под новый бюджет
      this.worldBuilder.setLightBudget(
        { low: 0, medium: 2, high: 4, ultra: 7 }[level] ?? 4,
        level === 'low' ? 1 : 3
      );
    }
    // Текстуры другого пресета — другая карта: заново проводим черновую
    // фазу (быстро) и ставим полную в очередь фоновой доработки.
    this.texturesComplete = false;
    this._upgradeQueue = [];
    this._upgradeIndex = 0;
    this._upgradeMaterial = null;
    this._upgradeJobs = [];
    this.applyDraftTextures().catch((err) => {
      console.warn('[VEXMORA 3D] текстуры пресета:', err?.message);
      this.texturesComplete = true;
    });
    // Тени: пересоздаём карту нужного размера
    const sun = this.sky.sunLight || this.sky.sun;
    if (sun && sun.shadow) {
      sun.shadow.mapSize.width = preset.shadowSize;
      sun.shadow.mapSize.height = preset.shadowSize;
      if (sun.shadow.map) {
        sun.shadow.map.dispose();
        sun.shadow.map = null;
      }
    }
  }

  // ── HUD для 3D: виртуальные кнопки и стик ─────────────────────────────
  _initUI() {
    this.hud3d = document.getElementById('hud3d');
    if (!this.hud3d) return;
    this.hud3d.classList.remove('hidden');

    // Кнопки действий 3D
    const bind = (id, action) => {
      const el = document.getElementById(id);
      if (!el) return;
      const down = (e) => { e.preventDefault(); el.classList.add('active'); this._actionDown(action); };
      const up = (e) => { e?.preventDefault?.(); el.classList.remove('active'); this._actionUp(action); };
      el.addEventListener('touchstart', down, { passive: false });
      el.addEventListener('touchend', up, { passive: true });
      el.addEventListener('touchcancel', up, { passive: true });
      el.addEventListener('mousedown', down);
      el.addEventListener('mouseup', up);
      el.addEventListener('mouseleave', up);
    };
    bind('btn3d-attack', 'attack');
    bind('btn3d-heavy', 'heavy');
    bind('btn3d-jump', 'jump');
    bind('btn3d-dodge', 'dodge');
    bind('btn3d-interact', 'interact');
    bind('btn3d-interact-main', 'interact');
    bind('btn3d-block', 'block');
    bind('btn3d-heal', 'heal');
    bind('btn3d-potion', 'potion');
    bind('btn3d-weapon', 'weapon');
    // Кнопка вида: тап переключает первое/третье лицо. Обработчик отдельный,
    // а не через _actionDown: это не удержание, а одиночное нажатие.
    const camBtn = document.getElementById('btn3d-camera');
    if (camBtn) {
      const press = (e) => {
        e.preventDefault();
        camBtn.classList.add('active');
        this.toggleCamera();
        setTimeout(() => camBtn.classList.remove('active'), 140);
      };
      camBtn.addEventListener('touchstart', press, { passive: false });
      camBtn.addEventListener('click', press);
    }

    // Навыки: тап по кнопке → useSkill движка (откат обновляется в HUD)
    const skills = document.querySelectorAll('[data-skill3d]');
    for (const btn of skills) {
      const id = btn.dataset.skill3d;
      const tap = (e) => {
        e.preventDefault();
        btn.classList.add('active');
        this.engine.useSkill?.(id);
        setTimeout(() => btn.classList.remove('active'), 120);
      };
      btn.addEventListener('touchstart', tap, { passive: false });
      btn.addEventListener('mousedown', tap);
    }
    this.skillButtons = skills;

    // Вращение камеры касанием (вторая половина экрана)
    this._bindTouchLook();

    this.stickEl = document.getElementById('stick3d');
    this.knobEl = document.getElementById('stick3d-knob');
    this._bindStick();
  }

  _bindTouchLook() {
    let lookId = null, lastX = 0, lastY = 0;
    const el = this.canvas;
    el.addEventListener('touchstart', (e) => {
      if (!this.running) return;
      for (const t of e.changedTouches) {
        // Зона стика — его фактический прямоугольник с запасом для пальца
        const zone = document.getElementById('stick3d-zone');
        let isStickZone = false;
        if (zone) {
          const r = zone.getBoundingClientRect();
          const pad = 24;
          isStickZone = t.clientX >= r.left - pad && t.clientX <= r.right + pad
            && t.clientY >= r.top - pad && t.clientY <= r.bottom + pad;
        } else {
          isStickZone = t.clientX < window.innerWidth * 0.45 && t.clientY > window.innerHeight * 0.45;
        }
        if (!isStickZone && lookId === null) {
          lookId = t.identifier;
          lastX = t.clientX;
          lastY = t.clientY;
        }
      }
    }, { passive: true });
    el.addEventListener('touchmove', (e) => {
      if (lookId === null) return;
      for (const t of e.changedTouches) {
        if (t.identifier !== lookId) continue;
        const dx = t.clientX - lastX;
        const dy = t.clientY - lastY;
        lastX = t.clientX;
        lastY = t.clientY;
        // Палец вправо → взгляд вправо, палец вверх → взгляд вверх
        // (камера орбитальная: взгляд направлен от камеры к герою).
        this.controls.rotate(-dx * 0.0042, dy * 0.0032);
      }
    }, { passive: true });
    const endLook = (e) => {
      for (const t of e.changedTouches) if (t.identifier === lookId) lookId = null;
    };
    el.addEventListener('touchend', endLook, { passive: true });
    el.addEventListener('touchcancel', endLook, { passive: true });
  }

  _actionDown(action) {
    const e = this.engine;
    switch (action) {
      case 'attack':
        this._attackPending = true;
        this._attackHeld = true;
        break;
      case 'heavy':
        this._heavyPending = true;
        break;
      case 'jump':
        e.jump?.();
        break;
      case 'dodge':
        e.dash?.();
        break;
      case 'interact':
        this._interactPending = true;
        break;
      case 'block':
        this.engine.player.blocking = true;
        break;
      case 'heal':
        e.useConsumable?.('medkit');
        break;
      case 'potion':
        e.useConsumable?.('potion');
        break;
      case 'weapon':
        e.cycleWeapon?.();
        break;
    }
  }

  _actionUp(action) {
    if (action === 'attack') this._attackHeld = false;
    if (action === 'block') this.engine.player.blocking = false;
  }

  _bindStick() {
    const zone = document.getElementById('stick3d-zone');
    const base = this.stickEl;
    const knob = this.knobEl;
    if (!zone || !base) return;
    let pointerId = null;
    let originX = 0, originY = 0;
    // Радиус хода считается от фактического размера стика: при компактном
    // интерфейсе кнопка меньше, но ход остаётся тем же (72% радиуса).
    const stickR = () => Math.max(28, (base.getBoundingClientRect().width || 96) * 0.36);

    const setKnob = (dx, dy) => {
      if (knob) knob.style.transform = `translate(${dx}px, ${dy}px)`;
    };

    const start = (e) => {
      const t = e.changedTouches ? e.changedTouches[0] : e;
      pointerId = e.changedTouches ? t.identifier : 'mouse';
      const rect = base.getBoundingClientRect();
      originX = rect.left + rect.width / 2;
      originY = rect.top + rect.height / 2;
      this._stickActive = true;
      move(e);
    };
    const move = (e) => {
      if (!this._stickActive) return;
      let t = null;
      if (e.changedTouches) {
        for (const tt of e.changedTouches) if (tt.identifier === pointerId) t = tt;
        if (!t) t = e.touches?.[0];
      } else t = e;
      if (!t) return;
      let dx = t.clientX - originX;
      let dy = t.clientY - originY;
      const R = stickR();
      const len = Math.hypot(dx, dy);
      if (len > R) { dx = (dx / len) * R; dy = (dy / len) * R; }
      setKnob(dx, dy);
      this._stickMove = { x: dx / R, y: dy / R };
      e.preventDefault?.();
    };
    const end = () => {
      this._stickActive = false;
      this._stickMove = { x: 0, y: 0 };
      setKnob(0, 0);
    };

    zone.addEventListener('touchstart', (e) => { e.preventDefault(); e.stopPropagation(); start(e); }, { passive: false });
    zone.addEventListener('touchmove', (e) => { e.preventDefault(); move(e); }, { passive: false });
    zone.addEventListener('touchend', end, { passive: true });
    zone.addEventListener('touchcancel', end, { passive: true });
    zone.addEventListener('mousedown', (e) => { e.stopPropagation(); start(e); });
    window.addEventListener('mousemove', (e) => { if (this._stickActive) move(e); });
    window.addEventListener('mouseup', () => { if (this._stickActive) end(); });
  }

  // ── Ввод → движок ──────────────────────────────────────────────────────
  buildInputState(dt) {
    // Стик двигает героя относительно камеры
    const stick = this._stickMove || { x: 0, y: 0 };
    const keys = this._keyState || {};
    let mx = stick.x, my = stick.y;

    // WASD (если стик не используется)
    if (Math.hypot(mx, my) < 0.05) {
      if (keys.forward) my -= 1;
      if (keys.back) my += 1;
      if (keys.left) mx -= 1;
      if (keys.right) mx += 1;
      const l = Math.hypot(mx, my);
      if (l > 1) { mx /= l; my /= l; }
    }

    // Поворот: экранный вектор → мировые координаты по направлению камеры
    const forward = this.controls.getForward();
    const right = this.controls.getRight();
    const mag = Math.hypot(mx, my);
    let worldX = 0, worldY = 0;
    if (mag > 0.03) {
      // my < 0 — вперёд (вверх по экрану)
      const f = -my;
      worldX = forward.x * f + right.x * mx;
      worldY = forward.z * f + right.z * mx;
      const l = Math.hypot(worldX, worldY) || 1;
      worldX /= l; worldY /= l;
    }

    return {
      moveX: mag > 0.03 ? worldX * Math.min(1, mag) : 0,
      moveY: mag > 0.03 ? worldY * Math.min(1, mag) : 0,
      sprintHeld: !!(keys.sprint || mag > 0.94),
      attackHeld: !!this._attackHeld
    };
  }

  _bindKeyboard() {
    if (this._kbBound) return;
    this._kbBound = true;
    this._keyState = {};
    const map = {
      KeyW: 'forward', ArrowUp: 'forward', KeyS: 'back', ArrowDown: 'back',
      KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right',
      ShiftLeft: 'sprint', ShiftRight: 'sprint'
    };
    window.addEventListener('keydown', (ev) => {
      if (!this.running) return;
      if (ev.target && /INPUT|TEXTAREA/.test(ev.target.tagName)) return;
      const k = map[ev.code];
      if (k) this._keyState[k] = true;
      if (ev.code === 'Space') { this._attackPending = true; this._attackHeld = true; ev.preventDefault(); }
      if (ev.code === 'KeyJ') this._attackPending = true;
      if (ev.code === 'KeyK') this._heavyPending = true;
      if (ev.code === 'KeyE') this._interactPending = true;
      if (ev.code === 'KeyQ') this.engine.cycleWeapon?.();
      if (ev.code === 'KeyF') this.engine.player.blocking = true;
      if (ev.code === 'KeyR') this.engine.dash?.();
      if (ev.code === 'KeyI' || ev.code === 'Tab') this._uiToggle?.('inventory');
      if (ev.code === 'KeyM') this._uiToggle?.('map');
      if (ev.code === 'Escape') this._uiToggle?.(null);
    });
    window.addEventListener('keyup', (ev) => {
      const k = map[ev.code];
      if (k) this._keyState[k] = false;
      if (ev.code === 'Space') this._attackHeld = false;
      if (ev.code === 'KeyF') this.engine.player.blocking = false;
    });
    window.addEventListener('blur', () => { this._keyState = {}; this._attackHeld = false; });
  }

  // ── Жизненный цикл ─────────────────────────────────────────────────────
  start() {
    if (this.running) return;
    this.running = true;
    this._bindKeyboard();
    this.lastTime = performance.now();
    if (!this.externalLoop) {
      this._loop = this._loop.bind(this);
      requestAnimationFrame(this._loop);
    }
  }

  // Запрос атаки из любого UI-слоя
  requestAttack() { this._attackPending = true; this._attackHeld = true; }
  requestHeavy() { this._heavyPending = true; }
  requestInteract() { this._interactPending = true; }

  stop() {
    this.running = false;
  }

  _loop(now) {
    if (!this.running) return;
    const rawDt = Math.max(0.0001, (now - this.lastTime) / 1000);
    this.lastTime = now;
    const dt = Math.min(rawDt, 0.06);

    // FPS
    this.fpsSmooth = this.fpsSmooth * 0.92 + (1 / rawDt) * 0.08;

    // Авто-качество: при просадках ниже 34 FPS снижаем уровень
    if (this.autoQualityEnabled) {
      this.autoQualityTimer += dt;
      if (this.autoQualityTimer > 4) {
        this.autoQualityTimer = 0;
        this._autoAdjustQuality();
      }
    }
    // Динамическое разрешение — быстрая реакция (раз в 2 с), пресет меняется реже
    if (this.autoQualityEnabled && !this._qualityPinned) {
      this._resTimer += dt;
      if (this._resTimer > 2) {
        this._resTimer = 0;
        this._autoAdjustResolution();
      }
    }

    try {
      this.update(dt);
      this.render(dt);
    } catch (err) {
      console.error('[VEXMORA 3D] Ошибка кадра:', err);
      this._frameError = err;
      this.running = false;
      if (this.onError) this.onError(err);
      return;
    }

    requestAnimationFrame(this._loop);
  }

  _autoAdjustResolution() {
    if (!this.renderer) return;
    let changed = false;
    // Режем разрешение МЕЛКИМИ шагами и только при устойчивой просадке:
    // раньше один неудачный кадр ронял масштаб на 0.12 (12% резкости разом),
    // и картинка «прыгала» по чёткости. Теперь шаг 0.05 и порог 38 FPS —
    // до пола 0.70 разрешение дойдёт не раньше, чем просадка станет реальной.
    if (this.fpsSmooth < 38 && this.renderScale > this._resScaleMin) {
      this.renderScale = Math.max(this._resScaleMin, this.renderScale - 0.05);
      changed = true;
    } else if (this.fpsSmooth > 54 && this.renderScale < 1) {
      this.renderScale = Math.min(1, this.renderScale + 0.04);
      changed = true;
    }
    if (changed) {
      this._applyPixelRatio();
      this.resize();
      this._resChanges = (this._resChanges || 0) + 1;
    }
  }

  _autoAdjustQuality() {
    const order = ['low', 'medium', 'high', 'ultra'];
    const idx = order.indexOf(this.quality3d);
    if (this._qualityPinned) return;
    if (this.fpsSmooth < 42 && idx > 0) {
      this.applyQuality(order[idx - 1], false);
      this.onAutoQuality?.(this.quality3d);
    } else if (this.fpsSmooth > 57 && idx < order.length - 1 && !this._qualityPinned) {
      // Не поднимаем автоматически выше «высокого» без явного выбора игрока
      if (idx < 2) {
        this.applyQuality(order[idx + 1], false);
        this.onAutoQuality?.(this.quality3d);
      }
    }
  }

  update(dt) {
    const e = this.engine;
    if (!this.ready) return;

    // Фоновая доработка текстур: строго по бюджету, чтобы не рвать кадр.
    // Пока черновые карты уже стоят на материалах, игрок видит полноценный мир.
    if (!this.texturesComplete) {
      // Бюджет подстраивается под реальный FPS: на слабом устройстве кадр
      // и так длинный, и тратить в нём ещё 6 мс на текстуры нельзя.
      const frameMs = (this._frameMs = this._frameMs ? this._frameMs * 0.9 + dt * 1000 * 0.1 : dt * 1000);
      const budget = frameMs > 22 ? 2 : frameMs > 16 ? 4 : 6;
      this.upgradeTexturesStep(budget);
    }
    // В 3D-режиме кнопки 3D-интерфейса — основной источник действий
    if (!this._actionsHooked && this.onAction) {
      this._actionsHooked = true;
    }

    // Ввод: поворот камеры с сенсора/мыши уже обработан в controls
    const look = this._pendingLook;
    if (look) {
      this.controls.rotate(look.x, look.y);
      this._pendingLook = null;
    }

    // Кнопки атаки
    if (this._attackPending) {
      this._attackPending = false;
      const ok = e.performAttack?.();
      if (ok !== false) this.bridge.onPlayerAttack(false);
    }
    if (this._heavyPending) {
      this._heavyPending = false;
      // Тяжёлая атака = рывок с ударом (использует существующую механику)
      const ok = e.performHeavyAttack?.();
      if (ok !== false) {
        this.bridge.onPlayerAttack(true);
        this.controls.addShake(0.5);
      }
    }
    if (this._interactPending) {
      this._interactPending = false;
      const res = e.interact?.();
      this._onInteract?.(res);
    }

    // Сам движок обновляется в main.js (единый цикл), здесь — только 3D
    const p = e.player;
    const hp = { x: p.x * WORLD_SCALE, z: p.y * WORLD_SCALE };
    const gy = this.terrain.heightAt3D(hp.x, hp.z);

    // 3D-сцена
    // Движок мог пересоздать мир (новая игра в меню) — догоняем его
    if (e.world?.map && e.world.map !== this.map) this.rebuildWorld();
    this.terrain.update({ x: hp.x, y: gy, z: hp.z }, dt, this.quality3d);
    this.worldBuilder.update(dt, { x: hp.x, y: gy, z: hp.z }, e.timeOfDay, this.quality3d);
    // Разрушаемые ящики/бочки исчезают в 3D так же, как в логике игры
    this._nodeSyncTimer = (this._nodeSyncTimer || 0) + dt;
    if (this._nodeSyncTimer > 0.4) {
      this._nodeSyncTimer = 0;
      this.worldBuilder.syncNodes?.(e.world.nodes);
    }
    this.bridge.update(dt, this.camera);
    this.effects.update(dt, this.camera, { x: hp.x, y: gy, z: hp.z });

    // ── Оптимизация прохода теней ──
    // Тени стоят второго рендера сцены. Раз в 0.25 с оставляем их только у
    // близких объектов и у врагов рядом с героем (дальние — без теней).
    const preset = QUALITY_PRESETS[this.quality3d] || QUALITY_PRESETS.high;
    this._shadowTimer = (this._shadowTimer || 0) + dt;
    if (this._shadowTimer > 0.25) {
      this._shadowTimer = 0;
      const dist = preset.shadowDistance || 0;
      this.worldBuilder.cullShadows?.({ x: hp.x, z: hp.z }, dist);
      this.sky.setShadowDistance?.(dist);
      for (const [, c] of this.bridge.creatures) {
        const dx = c.root.position.x - hp.x;
        const dz = c.root.position.z - hp.z;
        c.setShadow?.(dist > 0 && (dx * dx + dz * dz) < dist * dist);
      }
    }

    // Небо и погода
    const weather = this._resolveWeather(e);
    this.sky.update(dt, this.camera.position, e.timeOfDay, weather, 1);
    // IBL: пересчёт окружения только когда время суток реально изменилось.
    // На «Низком» и «Среднем» пресетах отражения не включаем: там важнее
    // стабильный кадр, а полусферический свет даёт достаточный объём.
    if (this.sky._envDirty) {
      this.sky._envDirty = false;
      const ibllOn = this.quality3d === 'high' || this.quality3d === 'ultra';
      if (ibllOn) this.sky.updateEnvironment(this.renderer, this.scene);
    }
    this.effects.weather.setWeather(weather, 1);
    // Вода должна знать про дождь: без этого над водой идёт ливень, а
    // поверхность остаётся стеклянной. Рябь от капель — в шейдере воды.
    if (this.terrain?.setRain) {
      this.terrain.setRain(weather === 'rain' ? 0.6 : weather === 'storm' ? 1 : 0);
    }

    // ── Камера ──────────────────────────────────────────────────────────
    // Работает Camera Manager: первое или третье лицо, оба с полной логикой.
    // Позиция ног героя в метрах переводится в мировые единицы один раз.
    const bodyPos = {
      x: hp.x * WORLD_SCALE,
      y: (gy + (p.z || 0)) * WORLD_SCALE,
      z: hp.z * WORLD_SCALE
    };
    // Углы обзора ведёт сенсор/мышь: старый controls по-прежнему принимает
    // ввод, а менеджер читает те же yaw/pitch — один источник ввода, а не два.
    this.cameraManager.yaw = this.controls.yaw;
    this.cameraManager.pitch = this.controls.pitch;
    this.cameraManager.update(dt, bodyPos, this._cameraObstacles());

    // Тело героя в первом лице прячем: иначе камера внутри головы показывает
    // изнанку черепа и шлем.
    const hideBody = this.cameraManager.shouldHideBody;
    if (this.bridge?.hero?.root) {
      const wasHidden = this.bridge.hero.root.userData.camHidden;
      if (wasHidden !== hideBody) {
        this.bridge.hero.root.userData.camHidden = hideBody;
        this.bridge.hero.root.visible = !hideBody;
      }
    }

    // Тряска от урона идёт в обе камеры
    if (e.camera.shake > 0.5) {
      this.controls.addShake(e.camera.shake * 0.02);
      this.cameraManager.addShake(e.camera.shake * 0.02);
      e.camera.shake *= 0.85;
    }

    // HUD и мини-карта пересчитываются не каждый кадр: getNearbyInteractable
    // перебирает здания/спасательных/транспорт, а это чистый CPU-налог.
    this._uiTimer = (this._uiTimer || 0) + dt;
    if (this._uiTimer > 0.2) {
      this._uiTimer = 0;
      this._updateHud3D();
    }
  }

  _resolveWeather(e) {
    // Погода из события движка (если есть) либо из биома/времени
    if (e.weather && typeof e.weather === 'string') return e.weather;
    const biome = e.terrainAt(e.player.x, e.player.y).biome;
    const tod = e.timeOfDay;
    if (biome === 'snow') return 'snow';
    if (biome === 'swamp') return 'fog';
    // Регулярные грозы ночью в горах/городе
    const cycle = (e.dayCount || 1) % 3;
    if ((biome === 'mountains' || biome === 'city') && cycle === 0 && (tod > 0.7 || tod < 0.2)) return 'storm';
    if (biome === 'city' && cycle === 1) return 'rain';
    return 'clear';
  }

  /**
   * Объекты, сквозь которые камера не должна проходить.
   * Список собирается раз в кадр: рельеф и постройки вокруг игрока —
   * проверять весь мир рэйкастом было бы самоубийством для FPS.
   */
  _cameraObstacles() {
    if (!this._obstacleCache || this._obstacleCacheAt !== this.terrain) {
      this._obstacleCache = [];
      this._obstacleCacheAt = this.terrain;
      if (this.terrain?.group) this._obstacleCache.push(this.terrain.group);
      if (this.worldBuilder?.group) this._obstacleCache.push(this.worldBuilder.group);
    }
    return this._obstacleCache;
  }

  /** Переключить вид. Вызывается кнопкой HUD. */
  toggleCamera() {
    const mode = this.cameraManager.toggle();
    this.engine.settings.cameraMode = mode;
    this.engine.saveGame?.(true);
    this.pushToast?.(mode === CAMERA_MODE.FIRST ? '👁 Вид от первого лица' : '🎥 Вид от третьего лица');
    return mode;
  }

  render(dt) {
    // Если композитор активен, кадр идёт через его проходы (bloom + вывод
    // цвета). Прямой render() в этом случае рисовал бы поверх готового кадра
    // и стирал свечение.
    if (!this.postfx || !this.postfx.render(dt)) {
      this.renderer.render(this.scene, this.camera);
    }
    // Мини-карта — отдельный 2D-канвас: 15 Гц достаточно, а каждый кадр
    // рисовать атлас 108×108 незачем.
    this._mapTimer = (this._mapTimer || 0) + (dt || 0.016);
    if (this._mapTimer > 0.066) {
      this._mapTimer = 0;
      this._drawOverlay();
    }
  }

  // ── Мини-карта 3D (canvas поверх) ───────────────────────────────────────
  // Раньше сюда передавался весь 2D-рендерер и вызывался его renderMinimap().
  // Теперь это отдельный minimap-объект (см. js/minimap.js).
  attachMinimap(minimap) {
    this.minimap = minimap;
  }

  // Мини-карта на Retina-экране должна быть резкой: буфер холста растягиваем
  // по DPR, а CSS-размер остаётся прежним (его держит вёрстка .minimap3d-wrap).
  _sizeMinimap(mm) {
    if (!mm) return 0;
    const dens = overlayDensity(this.quality3d, 1);
    const css = cssSizeOf(mm, 84, 84);
    // Пересобираем буфер только при реальном изменении: getBoundingClientRect
    // вызывает layout, а _drawOverlay крутится 15 раз в секунду.
    const key = `${css.width}x${css.height}@${dens}`;
    if (mm.__dpiKey !== key) {
      mm.__dpiKey = key;
      sizeCanvasForDpr(mm, css.width, css.height, dens);
    }
    this.minimapDpi = dens;
    return dens;
  }

  _drawOverlay() {
    const mm = document.getElementById('minimap3d');
    if (!mm) return;
    const ctx = mm.getContext('2d');
    // Без 2D-контекста мини-карту просто не обновляем.
    if (!ctx) return;
    const dens = this._sizeMinimap(mm);
    const w = mm.width, h = mm.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    // Мини-карта рисуется во временный canvas, затем копируется сюда —
    // так размер мини-карты и её DPR не влияют на атлас мира.
    if (this.minimap) {
      try {
        if (!this._offCanvas) {
          this._offCanvas = document.createElement('canvas');
          this._offCtx = this._offCanvas.getContext('2d');
          if (!this._offCtx) return;              // нет контекста — без мини-карты
        }
        // Буфер под DPR: карта рисуется мелкими пикселями, и при 1× она
        // получалась мыльной на телефонах с плотным экраном.
        const offSide = Math.max(108, Math.round(108 * dens));
        if (this._offCanvas.width !== offSide) {
          this._offCanvas.width = offSide;
          this._offCanvas.height = offSide;
        }
        const prevCanvas = this.minimap.canvas;
        const prevCtx = this.minimap.ctx;
        const prevDpr = this.minimap.dpr;
        this.minimap.canvas = this._offCanvas;
        this.minimap.ctx = this._offCtx;
        // Буфер офскрина плотнее логических 108 px — карта должна об этом знать,
        // иначе нарисуется в четверть площади и растянется при копировании.
        this.minimap.dpr = offSide / 108;
        this._offCtx.setTransform(1, 0, 0, 1, 0, 0);
        this._offCtx.clearRect(0, 0, offSide, offSide);
        renderMinimap(this.engine, this.minimap);
        this.minimap.canvas = prevCanvas;
        this.minimap.ctx = prevCtx;
        this.minimap.dpr = prevDpr;
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(this._offCanvas, 0, 0, w, h);
      } catch (err) {
        ctx.fillStyle = '#1a2a1a';
        ctx.fillRect(0, 0, w, h);
      }
    } else {
      ctx.fillStyle = '#1a2a1a';
      ctx.fillRect(0, 0, w, h);
    }
    // Компас (стрелка взгляда камеры)
    ctx.save();
    ctx.translate(w / 2, h / 2);
    // Стрелка компаса масштабируется вместе с плотностью экрана, иначе на
    // Retina она была бы крошечной точкой в углу резкой карты.
    ctx.scale(dens, dens);
    ctx.rotate(-this.controls.yaw);
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.beginPath();
    ctx.moveTo(0, -7);
    ctx.lineTo(5, 6);
    ctx.lineTo(0, 3);
    ctx.lineTo(-5, 6);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    // Рамка
    ctx.strokeStyle = 'rgba(200,220,255,0.35)';
    ctx.lineWidth = Math.max(1, 2 * dens);
    ctx.strokeRect(1, 1, w - 2, h - 2);
  }

  _updateHud3D() {
    const el = document.getElementById('hud3d-fps');
    if (el) el.textContent = `${Math.round(this.fpsSmooth)} FPS`;
    const q = document.getElementById('hud3d-quality');
    if (q) q.textContent = QUALITY_PRESETS[this.quality3d]?.label || '';
    // Кнопка взаимодействия: когда рядом есть объект, над боевым кластером
    // появляется баннер с его названием. Баннер занимает своё место в потоке
    // области bottom-right — он не накрывает боевые кнопки и не висит поверх
    // правой колонки разделов (раньше плавающая кнопка на top:46% ложилась
    // ровно на неё на низких экранах).
    const interBtn = document.getElementById('btn3d-interact');
    const interBanner = document.getElementById('btn3d-interact-main');
    if (this.engine.getNearbyInteractable) {
      const inter = this.engine.getNearbyInteractable();
      if (interBtn) interBtn.classList.toggle('hint', !!inter);
      if (interBanner) {
        interBanner.classList.toggle('hidden', !inter);
        const txt = document.getElementById('btn3d-interact-text');
        if (txt && inter) txt.textContent = inter.label || 'Взаимодействовать';
      }
    }
    // Счётчики аптечек и зелий
    const cons = this.engine.inventory?.consumables || {};
    const healCount = document.getElementById('btn3d-heal-count');
    if (healCount) healCount.textContent = cons.medkit ?? 0;
    const potionCount = document.getElementById('btn3d-potion-count');
    if (potionCount) potionCount.textContent = cons.potion ?? 0;
    // Мини-кнопок 2D больше нет — дубли счётчиков, которые раньше обновлял
    // UI-менеджер, живут на 3D-кнопках.
    const medkits = document.getElementById('hud-medkits');
    if (medkits) medkits.textContent = cons.medkit ?? 0;
    const grenades = document.getElementById('hud-grenades');
    if (grenades) grenades.textContent = cons.grenade ?? 0;
    const healBtn = document.getElementById('btn3d-heal');
    if (healBtn) healBtn.classList.toggle('hint', (cons.medkit ?? 0) > 0 && this.engine.player.hp < this.engine.player.maxHp * 0.5);

    // Навыки: доступность и откат
    if (this.skillButtons) {
      for (const btn of this.skillButtons) {
        const st = this.engine.skills?.[btn.dataset.skill3d];
        const cd = st?.cd || 0;
        const locked = !st || st.level <= 0;
        btn.classList.toggle('locked', locked);
        btn.classList.toggle('cooling', !locked && cd > 0);
        // Готовый навык помечается отдельным классом: подсветка «доступен»
        // видна боковым зрением, без мигания и без лишнего текста.
        btn.classList.toggle('ready', !locked && cd <= 0);
        const label = btn.querySelector('small');
        if (label) label.textContent = locked ? '🔒' : cd > 0 ? Math.ceil(cd) : '';
      }
    }

    // День/ночь на мини-карте
    const day = document.getElementById('hud3d-day');
    if (day) {
      const t = this.engine.timeOfDay;
      const icon = t < 0.22 || t > 0.8 ? '🌙' : t < 0.3 || t > 0.7 ? '🌆' : '☀️';
      day.textContent = `${icon} День ${this.engine.dayCount}`;
    }
  }

  resize() {
    if (!this.renderer) return;
    const w = window.innerWidth, h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this._applyPixelRatio();
    this.renderer.setSize(w, h, false);
    this.postfx?.setSize(w, h);
    // Мини-карта рисуется отдельным холстом — при смене размера окна или
    // плотности экрана её буфер нужно пересобрать, иначе она растянется.
    const mm = typeof document !== 'undefined' ? document.getElementById('minimap3d') : null;
    if (mm) this._sizeMinimap(mm);
  }

  // Плотность экрана изменилась на ходу (перетащили окно на другой монитор,
  // изменили масштаб в системе, повернули телефон). Без этого 3D-слой
  // оставался в старой плотности и картинка становилась мыльной.
  _onDensityChange(density, prev) {
    this._densityNote = `${prev.toFixed(2)}x → ${density.toFixed(2)}x`;
    this.resize();
    this._applyPixelRatio();
    this.renderer?.setSize(window.innerWidth, window.innerHeight, false);
  }

  _bindResize() {
    if (this._resizeBound) return;
    this._resizeBound = true;
    window.addEventListener('resize', () => this.resize());
    window.addEventListener('orientationchange', () => setTimeout(() => this.resize(), 120));
    // Отдельное слежение за DPR: resize не всегда срабатывает при смене
    // масштаба системы (например, окно на 4K-мониторе с масштабом 150%).
    this._dprUnwatch = watchDpr((d, prev) => this._onDensityChange(d, prev));
  }

  dispose() {
    this.stop();
    try { this._dprUnwatch?.(); } catch { /* уже снято */ }
    this._dprUnwatch = null;
    this.bridge?.dispose();
    this.worldBuilder?.dispose();
    this.terrain?.dispose();
    this.renderer?.dispose();
  }
}
