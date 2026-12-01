// VEXMORA — 3D-сцена главного меню.
//
// Отдельная лёгкая сцена: живая локация из игры (лес, руины, костёр), герой в
// полный рост и медленная кинематографическая камера. Она НЕ использует
// Game3D целиком — там весь мир, враги и физика. Здесь только то, что видно в
// кадре: поэтому меню открывается за доли секунды и не ест память телефона.
//
// Сцена собирается из тех же модулей, что и игра (SkySystem, Foliage,
// Structures, Hero3D), поэтому материалы и стиль совпадают с игровым миром.

import * as THREE from 'three';
import { SkySystem } from '../core/sky.js';
import { Foliage, Structures } from '../world/models.js';
import { createMaterial, colorMaterial, emissiveMaterial, setDeferTextures, getMaterial } from '../core/materials.js';
import { Hero3D } from '../actors/hero.js';
import { mergeStaticMeshes } from '../core/merge.js';
import { WEAPONS } from '../../js/data.js';

// Пресеты качества для меню. Оно легче игры: тут нет чанков ландшафта и
// десятков существ, поэтому даже «низкое» остаётся красивым.
const TITLE_PRESETS = {
  low:    { dpr: 0.85, shadows: false, shadowSize: 512,  trees: 10, clouds: 4,  motes: 26,  antialias: false },
  medium: { dpr: 1.00, shadows: true,  shadowSize: 1024, trees: 16, clouds: 6,  motes: 44,  antialias: false },
  high:   { dpr: 1.25, shadows: true,  shadowSize: 2048, trees: 22, clouds: 8,  motes: 62,  antialias: true },
  ultra:  { dpr: 1.50, shadows: true,  shadowSize: 2048, trees: 28, clouds: 10, motes: 90,  antialias: true }
};

export { TITLE_PRESETS };

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const damp = (cur, target, lambda, dt) => target + (cur - target) * Math.exp(-lambda * dt);

// Текстура облака: мягкое пятно с рваными краями. Рисуется один раз на
// canvas, дальше это обычный спрайт — дешевле, чем шейдер с шумом на пиксель.
function cloudTexture(size = 256) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const ctx = cv.getContext('2d');
  if (!ctx) return null;
  const g = ctx.createRadialGradient(size / 2, size / 2, size * 0.05, size / 2, size / 2, size * 0.5);
  g.addColorStop(0, 'rgba(255,255,255,0.95)');
  g.addColorStop(0.45, 'rgba(240,240,255,0.55)');
  g.addColorStop(0.75, 'rgba(225,228,255,0.18)');
  g.addColorStop(1, 'rgba(220,225,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  // Рваные клочья по краю: облако не должно быть идеальным кругом
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2;
    const r = size * (0.24 + ((i * 7919) % 100) / 100 * 0.16);
    const x = size / 2 + Math.cos(a) * r;
    const y = size / 2 + Math.sin(a) * r * 0.62;
    const rr = size * (0.05 + ((i * 104729) % 100) / 100 * 0.09);
    const g2 = ctx.createRadialGradient(x, y, 0, x, y, rr);
    g2.addColorStop(0, 'rgba(255,255,255,0.32)');
    g2.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g2;
    ctx.beginPath();
    ctx.arc(x, y, rr, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export class TitleScene {
  constructor(engine, options = {}) {
    this.engine = engine;
    this.canvas = options.canvas || null;
    // Фабрика рендерера: в игре это обычный WebGLRenderer, в автотестах —
    // заглушка без WebGL. Тот же приём, что у Game3D.
    this.rendererFactory = options.rendererFactory
      || (typeof window !== 'undefined' && window.__VEXMORA_RENDERER_FACTORY)
      || null;
    this.quality = engine?.settings?.quality3d || 'high';
    if (!TITLE_PRESETS[this.quality]) this.quality = 'high';
    this.preset = TITLE_PRESETS[this.quality];

    this.ready = false;
    this.time = 0;
    this.layout = 'portrait';
    this.cameraT = 0;          // 0..1 — прогресс «долета» камеры при появлении
    this.introDone = false;
    this.heroState = 'idle';
    this._motes = null;
    this._clouds = [];
    this._disposables = [];
    this._lastT = 0;
    this._lastHeroId = undefined;
    this._lastArmor = undefined;
  }

  // ── Инициализация ───────────────────────────────────────────────────────
  // Разбита на шаги: между ними браузер успевает перерисовать меню, поэтому
  // кнопки не «замирают» на заглушке.
  async init(onProgress = () => {}) {
    // Как и Game3D: пока локация собирается, материалы берут дешёвые карты.
    // Полные 512²/1024² дорисуются уже после первого кадра меню.
    setDeferTextures(true);
    try {
      return await this._initStaged(onProgress);
    } finally {
      setDeferTextures(false);
      this._warmTextures();
    }
  }

  // Фоновая доводка текстур: сначала полные карты для крупных поверхностей
  // (земля, камень, кора), остальное — по остатку времени кадра.
  _warmTextures() {
    const names = ['grass', 'dirt', 'rock', 'bark', 'leaves', 'pine', 'stone', 'iron'];
    const run = (i) => {
      if (i >= names.length) return;
      try { getMaterial(names[i], this.quality); } catch { /* материал не критичен */ }
      setTimeout(() => run(i + 1), 60);
    };
    setTimeout(() => run(0), 240);
  }

  async _initStaged(onProgress = () => {}) {
    onProgress(10, 'Подготовка сцены…');
    await this._frame();
    this._initRenderer();
    onProgress(30, 'Небо и свет…');
    await this._frame();
    this._initScene();
    onProgress(55, 'Локация меню…');
    await this._frame();
    this._initLocation();
    onProgress(78, 'Герой…');
    await this._frame();
    this._initHero();
    onProgress(92, 'Атмосфера…');
    await this._frame();
    this._initAtmosphere();
    this._applyLayout(this.layout, 1);
    this.ready = true;
    onProgress(100, 'Готово');
    return this;
  }

  _frame() {
    return new Promise((r) => {
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => r());
      else setTimeout(r, 0);
    });
  }

  _initRenderer() {
    const p = this.preset;
    const renderer = this.rendererFactory
      ? this.rendererFactory(THREE, { shadows: p.shadows, shadowSize: p.shadowSize, antialias: p.antialias })
      : new THREE.WebGLRenderer({
          canvas: this.canvas || undefined,
          antialias: p.antialias,
          alpha: false,
          powerPreference: 'high-performance',
          stencil: false
        });
    renderer.setPixelRatio?.(this._pixelRatio());
    renderer.setSize?.(this._width(), this._height(), false);
    if (renderer.outputColorSpace !== undefined) renderer.outputColorSpace = THREE.SRGBColorSpace;
    // Тот же тон-маппинг, что в игре: иначе герой в меню и герой в мире
    // выглядят по-разному по контрасту и насыщенности.
    renderer.toneMapping = THREE.NeutralToneMapping ?? THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.02;
    if (renderer.shadowMap) {
      renderer.shadowMap.enabled = p.shadows;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    }
    this.renderer = renderer;
    this._disposables.push({ dispose: () => renderer.dispose() });
  }

  _width() {
    return (typeof window !== 'undefined' && window.innerWidth) || 1280;
  }

  _height() {
    return (typeof window !== 'undefined' && window.innerHeight) || 720;
  }

  // Плотность пикселей: не больше пресета и не больше бюджета площади кадра.
  // Меню висит статично и поверх него текст — мыло здесь заметнее, чем в игре,
  // но и греть телефон лишним миллионом пикселей незачем.
  _pixelRatio() {
    const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    const w = this._width(), h = this._height();
    const budget = Math.sqrt(2.1e6 / Math.max(1, w * h));
    return clamp(Math.min(dpr, this.preset.dpr, budget), 0.7, 2);
  }

  _initScene() {
    const scene = new THREE.Scene();
    this.scene = scene;
    this.camera = new THREE.PerspectiveCamera(46, this._width() / this._height(), 0.1, 900);

    // Небо/солнце/туман — тот же SkySystem, что в игре. Время суток на титуле
    // фиксировано на «золотом часе»: он даёт кинематографичную подсветку
    // героя и длинные тени, а не ровный полдень.
    this.sky = new SkySystem(scene);
    this.sky.setQuality(this.quality);
    // SkySystem приносит своё солнце и полусферу — в меню они не нужны: там
    // своя портретная схема света (контровой, заполняющий, фиолетовый край,
    // костёр). Лишние источники дорожают каждый кадр и «спорят» с героем.
    for (const l of [this.sky.sun, this.sky.fill]) {
      if (l) { scene.remove(l); l.dispose?.(); }
    }
    if (this.sky.hemi) this.sky.hemi.intensity = 0.55;
    this.sky.time = 0.30;                          // раннее утро
    this.sky.update(0.016, this.camera.position, 0.30, 'clear', 1);
    this.sky.fog.density = 0.0085;
    this.sky.fog.color.setHex(0x54637a);

    // Ключевой свет: тёплый «контровой» сзади-слева — он отделяет силуэт
    // героя от фона светлым контуром. Это классический приём портретной
    // схемы, без него модель «приклеена» к заднику.
    this.keyLight = new THREE.DirectionalLight(0xffd9a0, 2.15);
    this.keyLight.position.set(-6.5, 6.2, -7.5);
    this.keyLight.castShadow = this.preset.shadows;
    this.keyLight.shadow.mapSize.set(this.preset.shadowSize, this.preset.shadowSize);
    this.keyLight.shadow.camera.near = 1;
    this.keyLight.shadow.camera.far = 40;
    this.keyLight.shadow.camera.left = -7;
    this.keyLight.shadow.camera.right = 7;
    this.keyLight.shadow.camera.top = 9;
    this.keyLight.shadow.camera.bottom = -3;
    this.keyLight.shadow.bias = -0.0006;
    this.keyLight.shadow.normalBias = 0.022;
    scene.add(this.keyLight);
    scene.add(this.keyLight.target);

    // Тёплый заполняющий свет спереди-справа: убирает «чёрную» половину лица
    this.fillLight = new THREE.DirectionalLight(0xffc78a, 0.55);
    this.fillLight.position.set(5.2, 2.4, 6.0);
    scene.add(this.fillLight);

    // Фиолетовый контровой — фирменный цвет VEXMORA: узкая полоса магии
    // сзади справа. Даёт тот самый «дорогой» цветной край на металле.
    this.rimLight = new THREE.SpotLight(0x9a6bff, 26, 22, Math.PI / 5.2, 0.65, 1.4);
    this.rimLight.position.set(4.6, 3.6, -5.2);
    this.rimLight.target.position.set(0, 1.0, 0);
    scene.add(this.rimLight);
    scene.add(this.rimLight.target);

    // Тёплая подсветка от костра — низ кадра, объясняет «золотой» рефлекс
    this.fireLight = new THREE.PointLight(0xff8a3d, 6.5, 9, 2);
    this.fireLight.position.set(-2.1, 0.55, 2.6);
    this.fireLight.castShadow = false;
    scene.add(this.fireLight);
  }

  // ── Локация ─────────────────────────────────────────────────────────────
  // Поляна у разрушенной крепости: земля, трава, деревья по дуге, руины
  // на заднем плане, костёр слева. Всё — из игровых моделей.
  _initLocation() {
    const group = new THREE.Group();
    group.name = 'title-location';
    this.location = group;
    this.scene.add(group);

    // Земля: широкий диск с текстурой почвы/травы. Рельеф не нужен — камера
    // смотрит почти горизонтально, а лишние вершины на телефоне ни к чему.
    const groundMat = createMaterial('grass', { quality: this.quality, repeat: 12 });
    const groundGeo = new THREE.CircleGeometry(46, 48);
    groundGeo.rotateX(-Math.PI / 2);
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.receiveShadow = true;
    ground.position.y = 0;
    group.add(ground);

    // Пятно утоптанной земли под героем и у костра: без него трава доходит
    // до ног и модель «тонет».
    const dirtMat = createMaterial('dirt', { quality: this.quality, repeat: 2 });
    for (const spec of [
      { x: 0, z: 0, r: 2.6 },
      { x: -2.1, z: 2.6, r: 1.5 }
    ]) {
      const patch = new THREE.Mesh(new THREE.CircleGeometry(spec.r, 20), dirtMat);
      patch.rotation.x = -Math.PI / 2;
      patch.position.set(spec.x, 0.012, spec.z);
      patch.receiveShadow = true;
      group.add(patch);
    }

    // Трава: кустики по поляне, плотнее всего в среднем плане — там, где
    // проходит линия взгляда «за героем».
    const tuftCount = this.preset.trees * 6;
    for (let i = 0; i < tuftCount; i++) {
      const a = (i / tuftCount) * Math.PI * 2 + (i % 7) * 0.31;
      const r = 3.0 + ((i * 37) % 100) / 100 * 13;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r * 0.85 + 1.2;
      if (Math.abs(x) < 1.4 && z > -2 && z < 2.5) continue;   // не под ногами
      const tuft = Foliage.grassTuft(0.85 + ((i * 13) % 40) / 100);
      tuft.position.set(x, 0, z);
      tuft.rotation.y = a * 2.3;
      group.add(tuft);
    }

    // Деревья: две дуги по сторонам кадра. Дальние — крупнее по масштабу,
    // чтобы читалась глубина; между ними остаётся «окно» для неба.
    const treeCount = this.preset.trees;
    for (let i = 0; i < treeCount; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const t = Math.floor(i / 2) / Math.max(1, Math.ceil(treeCount / 2) - 1);
      const a = side * (0.32 + t * 1.0) + Math.PI * (side > 0 ? 0.0 : 0.0);
      // Расставляем по дуге сзади-сбоку, оставляя центр кадра свободным
      const ang = side > 0 ? (0.28 + t * 0.95) : (Math.PI - 0.28 - t * 0.95);
      const r = 7.5 + t * 7.0 + ((i * 17) % 30) / 10;
      const x = Math.cos(ang) * r;
      const z = Math.sin(ang) * r - 1.5;
      const seed = 3 + i * 7;
      const tree = (i % 3 === 0)
        ? Foliage.pine(1.05 + ((i * 11) % 30) / 100, seed)
        : Foliage.deciduous(0.95 + ((i * 19) % 35) / 100, seed);
      tree.position.set(x, 0, z);
      tree.rotation.y = ang + (i % 5) * 0.7;
      group.add(tree);
      void a;
    }

    // Руины на заднем плане: арка/крепость в тумане — глубина и сюжет.
    // Ставим далеко и без теней: они не должны спорить с героем за внимание.
    const ruin = Structures.fortress(13, 6.5, 11, true);
    ruin.position.set(-1.5, 0, -26);
    ruin.rotation.y = 0.32;
    ruin.traverse((o) => { if (o.isMesh) o.castShadow = false; });
    group.add(ruin);

    // Костёр слева-спереди: живой огонь объясняет тёплый свет и притягивает
    // взгляд — это «якорь» композиции помимо героя.
    const fire = Structures.campfire();
    fire.position.set(-2.1, 0, 2.6);
    fire.traverse((o) => { if (o.isMesh) { o.castShadow = true; } });
    group.add(fire);
    this.campfire = fire;

    // Огонь: конусы пламени с аддитивным смешиванием, дышат по времени.
    this.flames = [];
    const flameMat = new THREE.MeshBasicMaterial({
      color: 0xffb44a, transparent: true, opacity: 0.85,
      blending: THREE.AdditiveBlending, depthWrite: false
    });
    for (let i = 0; i < 3; i++) {
      const f = new THREE.Mesh(new THREE.ConeGeometry(0.16 - i * 0.035, 0.5 - i * 0.1, 7), flameMat);
      f.position.set(-2.1 + (i - 1) * 0.07, 0.32 + i * 0.05, 2.6 + (i - 1) * 0.05);
      group.add(f);
      this.flames.push(f);
    }
    this._disposables.push({ dispose: () => flameMat.dispose() });

    // Камни и валуны по краям — чтобы поляна не была «газоном».
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + 0.4;
      const r = 4.5 + ((i * 23) % 50) / 10;
      const rock = Foliage.rock(0.7 + ((i * 31) % 60) / 100, 20 + i);
      rock.position.set(Math.cos(a) * r, 0, Math.sin(a) * r + 0.5);
      rock.rotation.y = a * 1.7;
      group.add(rock);
    }

    // Склейка статики. Дерево — это ~40 мешей (ствол, ветви, кроны), трава —
    // по 1–3 на куст: без склейки поляна давала больше тысячи draw call'ов, и
    // телефон в меню грелся сильнее, чем в бою.
    //
    // Склейка группирует меши по родителю, а каждое дерево — своя группа,
    // поэтому сначала «расплющиваем» локацию: все меши переезжают прямо в
    // group с запечёнными мировыми матрицами. Только потом мержим — иначе
    // получаем десятки отдельных вызовов на одно и то же дерево.
    this._flatten(group);
    this.mergedMeshes = mergeStaticMeshes(group, { keepNames: false });
    group.traverse((o) => {
      if (o.isMesh && o.userData.merged) {
        o.castShadow = true;
        o.receiveShadow = true;
        o.frustumCulled = false;
      }
    });
  }

  // Переносит все меши поддерева в один родитель, запекая трансформации.
  // Свет и группы (нужны анимации огня) не трогаем.
  _flatten(root) {
    const meshes = [];
    root.updateMatrixWorld(true);
    root.traverse((o) => { if (o.isMesh) meshes.push(o); });
    for (const mesh of meshes) {
      const m = mesh.matrixWorld.clone();
      mesh.parent.remove(mesh);
      mesh.matrix.copy(m);
      mesh.matrix.decompose(mesh.position, mesh.quaternion, mesh.scale);
      root.add(mesh);
    }
  }

  // ── Герой ───────────────────────────────────────────────────────────────
  // Полноразмерная модель игрока, одетая по сохранению: экипировка и оружие
  // берутся из того же движка, что и в игре, поэтому на титуле видно то же,
  // что будет в бою.
  _initHero() {
    this.hero = new Hero3D(this.scene);
    this.hero.root.position.set(0.15, 0, 0.4);
    this.hero.root.rotation.y = 0.22;          // чуть в три четверти к камере
    this.syncHeroEquipment(true);

    // Мягкая тень-подложка: у круга земли нет геометрии под ногами, и без
    // этого пятна герой «парит».
    const shadowTex = cloudTexture(128);
    if (shadowTex) {
      const mat = new THREE.MeshBasicMaterial({
        map: shadowTex, transparent: true, opacity: 0.42,
        depthWrite: false, color: 0x0a0d14
      });
      const blob = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 1.5), mat);
      blob.rotation.x = -Math.PI / 2;
      blob.position.set(0.15, 0.018, 0.4);
      this.scene.add(blob);
      this._disposables.push({ dispose: () => { mat.dispose(); shadowTex.dispose(); } });
    }
  }

  // Одеть героя «как в игре». Вызывается и перед показом меню, и при входе в
  // раздел персонажа — поэтому в меню видно реальную экипировку и оружие.
  syncHeroEquipment(force = false) {
    if (!this.hero || !this.engine) return;
    const weaponId = this.engine.inventory?.equippedWeapon;
    if (force || weaponId !== this._lastHeroId) {
      this._lastHeroId = weaponId;
      const def = WEAPONS[weaponId] || null;
      if (def) {
        this.hero.equipWeapon({ category: this._weaponCategory(def), rarity: def.rarity || 'common' });
      }
    }
    const armorId = this.engine.equippedArmor || null;
    if (force || armorId !== this._lastArmor) {
      this._lastArmor = armorId;
      if (armorId) {
        this.hero.setArmor(true, 0x9aa4b2);
        this.hero.setHelmet(true, 0xb0bac8);
      } else {
        this.hero.setArmor(false);
        this.hero.setHelmet(false);
      }
    }
  }

  // Категория для Hero3D: у ближнего боя форма клинка уточняется по названию —
  // ровно как в worldbridge.js, чтобы на титуле и в бою совпадало.
  _weaponCategory(def) {
    let category = def.category || 'melee';
    const title = `${def.name || ''} ${def.id || ''}`.toLowerCase();
    if (category === 'melee') {
      if (/axe|топор|maul|крушитель|hammer|молот/.test(title)) category = 'axe';
      else if (/dagger|knife|кинжал|нож|scythe|коса/.test(title)) category = 'dagger';
      else if (/spear|копь|lance|пика/.test(title)) category = 'spear';
    }
    return category;
  }

  // Смена причёски/бороды на живой модели. Причёска пересобирается целиком
  // (это разные заготовки прядей), борода просто появляется/исчезает.
  applyLook(look = {}) {
    if (!this.hero) return;
    const seed = Number(look.hairSeed) || 1;
    this.hero.hairSeed = seed;
    this.hero.hasBeard = !!look.beard;
    this.hero.rebuildHead?.();
  }

  // ── Атмосфера: облака и пылинки ─────────────────────────────────────────
  _initAtmosphere() {
    const tex = cloudTexture(256);
    if (tex) {
      for (let i = 0; i < this.preset.clouds; i++) {
        const mat = new THREE.SpriteMaterial({
          map: tex, transparent: true, depthWrite: false,
          opacity: 0.30 + (i % 3) * 0.08, color: 0xdfe4ff
        });
        const s = new THREE.Sprite(mat);
        const a = (i / this.preset.clouds) * Math.PI * 2 + 0.6;
        const r = 60 + ((i * 29) % 50);
        s.position.set(Math.cos(a) * r, 24 + ((i * 17) % 26), Math.sin(a) * r);
        const w = 42 + ((i * 41) % 30);
        s.scale.set(w, w * 0.45, 1);
        this.scene.add(s);
        this._clouds.push({ sprite: s, speed: 0.35 + ((i * 13) % 40) / 100, angle: a, radius: r });
        this._disposables.push({ dispose: () => { mat.dispose(); } });
      }
      this._disposables.push({ dispose: () => tex.dispose() });
    }

    // Пылинки/светлячки: медленно всплывают, ловят тёплый свет костра.
    // Points, а не меши — один draw call на всё облако частиц.
    const count = this.preset.motes;
    const pos = new Float32Array(count * 3);
    const phase = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + (i % 5) * 0.4;
      const r = 1.2 + ((i * 53) % 100) / 100 * 7.5;
      pos[i * 3] = Math.cos(a) * r;
      pos[i * 3 + 1] = 0.25 + ((i * 71) % 100) / 100 * 4.2;
      pos[i * 3 + 2] = Math.sin(a) * r * 0.8 + 1.0;
      phase[i] = ((i * 137) % 100) / 100;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this._motePhase = phase;
    this._moteBase = pos.slice();
    const mat = new THREE.PointsMaterial({
      color: 0xffd9a0, size: 0.055, transparent: true, opacity: 0.75,
      depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true
    });
    this._motes = new THREE.Points(geo, mat);
    this._motes.frustumCulled = false;
    this.scene.add(this._motes);
    this._disposables.push({ dispose: () => { geo.dispose(); mat.dispose(); } });
  }

  // ── Компоновка под разрешение ───────────────────────────────────────────
  // На телефоне в портрете герой стоит в нижней трети и занимает центр кадра,
  // интерфейс уходит вниз. На широком экране герой смещается вправо от центра
  // (там его видно целиком), а меню — в левую колонку. Это не «подгонка
  // масштаба», а разные мизансцены.
  _applyLayout(layout, immediate = 0) {
    this.layout = layout;
    // Три мизансцены, а не две:
    //   portrait  — узкий высокий телефон: герой по центру вверху, панель внизу
    //   tall      — планшет/большой телефон: герой справа, панель в левой
    //               колонке снизу (там же, где колонка в горизонтали)
    //   wide      — горизонталь: герой справа, панель в левой колонке
    const wide = layout === 'wide' || layout === 'tall';
    const tall = layout === 'tall';
    // Дистанции и сдвиг кадра подобраны измерением (проекция габарита героя
    // в экранные проценты), а не на глаз: на телефоне панель занимает нижние
    // 42% и левую колонку в горизонтали, герой не должен под них залезать.
    this.camPlan = tall
      ? {
          yaw: -0.26, dist: 5.9, height: 1.95, lookY: 0.95, lookX: 0.62,
          fov: 46, film: -1
        }
      : wide
      ? {
          // Широкий экран: герой — правая половина кадра. Отрицательный
          // filmOffset сдвигает кадр вправо, поэтому колонка кнопок слева
          // остаётся чистой, а герой не прижат к самому краю.
          yaw: -0.30, dist: 4.35, height: 1.62, lookY: 0.99, lookX: 0.62,
          fov: 42, film: -10
        }
      : {
          // Портрет: герой по центру верхней половины, под логотипом и над
          // панелью кнопок.
          yaw: -0.10, dist: 7.0, height: 2.10, lookY: 0.16, lookX: 0.05,
          fov: 46, film: 0
        };
    this.camera.fov = this.camPlan.fov;
    this.camera.filmOffset = this.camPlan.film || 0;
    this.camera.aspect = this._width() / this._height();
    this.camera.updateProjectionMatrix();
    this.hero.root.position.x = wide ? 0.62 : 0.05;   // в tall/wide — правая половина
    if (immediate) this._placeCamera(this.cameraT, 1);
  }

  setLayout(layout) {
    if (layout === this.layout) return;
    this._applyLayout(layout, 0);
  }

  resize() {
    if (!this.renderer || !this.camera) return;
    const w = this._width(), h = this._height();
    this.renderer.setPixelRatio?.(this._pixelRatio());
    this.renderer.setSize?.(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const ratio = w / h;
    this.setLayout(ratio > 1.25 ? 'wide' : (w > 660 ? 'tall' : 'portrait'));
  }

  // Положение камеры для прогресса «долета» t (0 — далеко и высоко, 1 — план)
  _placeCamera(t, dt) {
    const p = this.camPlan;
    // Медленное дыхание камеры: два разных периода, чтобы движение не
    // читалось как «качание маятника» и не зацикливалось на глаз.
    const driftX = Math.sin(this.time * 0.11) * 0.30 + Math.sin(this.time * 0.23) * 0.12;
    const driftY = Math.sin(this.time * 0.17 + 1.1) * 0.10;
    const driftZ = Math.cos(this.time * 0.13) * 0.22;

    const ease = 1 - Math.pow(1 - clamp(t, 0, 1), 3);
    const dist = p.dist + (1 - ease) * 3.4;
    const height = p.height + (1 - ease) * 1.6;

    const yaw = p.yaw + driftX * 0.07;
    const baseX = Math.sin(yaw) * dist;
    const baseZ = Math.cos(yaw) * dist;

    this.camera.position.x = damp(this.camera.position.x, baseX + driftX, 6, Math.max(dt, 0.0001));
    this.camera.position.y = damp(this.camera.position.y, height + driftY, 6, Math.max(dt, 0.0001));
    this.camera.position.z = damp(this.camera.position.z, baseZ + driftZ, 6, Math.max(dt, 0.0001));

    const look = this._lookAt || (this._lookAt = new THREE.Vector3());
    look.set(p.lookX + driftX * 0.18, p.lookY + driftY * 0.5, 0.4);
    this.camera.lookAt(look);
  }

  // Переход к «осмотру персонажа»: камера подходит ближе и поднимается к лицу.
  // Вызывается при открытии раздела ПЕРСОНАЖ и при выходе из него.
  focusHero(on) {
    this._focus = !!on;
    if (this.camPlan) {
      const wide = this.layout === 'wide' || this.layout === 'tall';
      const tall = this.layout === 'tall';
      // Осмотр персонажа: камера подходит к поясу и поднимается к лицу.
      // На телефоне раздел занимает почти весь экран, поэтому герой уходит
      // вверх кадра и показывается «по грудь» — крупнее, чем на планшете.
      this.camPlan = on
        ? {
            yaw: wide ? -0.42 : -0.26, dist: wide ? 2.55 : 2.15,
            height: wide ? 1.42 : 1.36, lookY: wide ? 1.24 : 1.34,
            lookX: wide ? 0.62 : 0.05, fov: wide ? 34 : 38,
            film: wide ? (tall ? -1 : -10) : 0
          }
        : (tall
            ? { yaw: -0.26, dist: 5.9, height: 1.95, lookY: 0.95, lookX: 1.05, fov: 46, film: -1 }
            : wide
              ? { yaw: -0.30, dist: 4.35, height: 1.62, lookY: 0.99, lookX: 0.62, fov: 42, film: -10 }
              : { yaw: -0.10, dist: 7.0, height: 2.10, lookY: 0.16, lookX: 0.05, fov: 46, film: 0 });
      this.camera.fov = this.camPlan.fov;
      this.camera.filmOffset = this.camPlan.film || 0;
      this.camera.updateProjectionMatrix();
    }
  }

  // ── Кадр ────────────────────────────────────────────────────────────────
  update(dt) {
    if (!this.ready) return;
    dt = Math.min(dt, 0.05);
    this.time += dt;

    if (!this.introDone) {
      this.cameraT = Math.min(1, this.cameraT + dt / 2.6);
      if (this.cameraT >= 1) this.introDone = true;
    }
    this._placeCamera(this.cameraT, dt);

    // Герой: idle-анимация из игры. Опции не задаём — значит позиция не
    // перезаписывается, и модель остаётся на месте сцены.
    const t = this.time;
    if (this.hero) {
      const state = this.heroState || 'idle';
      this.hero.setState(state);
      this.hero.update(dt, { speed: state === 'walk' ? 2.2 : 0, maxSpeed: 6 });
      // Едва заметное «дыхание» стойки поверх игровой анимации: живой герой
      // покачивается, а не стоит статуей.
      this.hero.root.position.y = Math.sin(t * 0.9) * 0.004;
    }

    // Огонь: пламя дышит, свет мерцает
    const flicker = 0.86 + Math.sin(t * 8.3) * 0.07 + Math.sin(t * 17.1) * 0.04 + Math.sin(t * 3.1) * 0.03;
    if (this.fireLight) this.fireLight.intensity = 6.5 * flicker;
    for (let i = 0; i < this.flames.length; i++) {
      const f = this.flames[i];
      f.scale.setScalar(0.85 + Math.sin(t * 6 + i * 2.1) * 0.16 + flicker * 0.08);
      f.rotation.y = t * (0.8 + i * 0.3);
    }

    // Облака плывут по кругу
    for (const c of this._clouds) {
      c.angle += c.speed * dt * 0.012;
      c.sprite.position.x = Math.cos(c.angle) * c.radius;
      c.sprite.position.z = Math.sin(c.angle) * c.radius;
    }

    // Пылинки всплывают и мерцают
    if (this._motes) {
      const arr = this._motes.geometry.attributes.position.array;
      const base = this._moteBase;
      for (let i = 0; i < this._motePhase.length; i++) {
        const ph = this._motePhase[i];
        const rise = (t * 0.12 + ph) % 1;
        arr[i * 3] = base[i * 3] + Math.sin(t * 0.6 + ph * 12) * 0.35;
        arr[i * 3 + 1] = base[i * 3 + 1] + rise * 1.8;
        arr[i * 3 + 2] = base[i * 3 + 2] + Math.cos(t * 0.5 + ph * 9) * 0.35;
      }
      this._motes.geometry.attributes.position.needsUpdate = true;
      this._motes.material.opacity = 0.55 + Math.sin(t * 0.8) * 0.16;
    }

    // Небо: медленный цикл дня (очень медленный — титул «залипает» на золотом часе)
    if (this.sky) {
      this.sky.update(dt, this.camera.position, 0.30, 'clear', 1);
    }
    if (this.keyLight) this.keyLight.target.position.set(0, 1.0, 0.4);
  }

  render() {
    if (!this.ready || !this.renderer || !this.scene || !this.camera) return;
    this.renderer.render(this.scene, this.camera);
  }

  // Титул держим в фоне, но экономим батарею: пока меню скрыто за игрой,
  // render() не вызывается (это делает main.js), логика тоже стоит.
  dispose() {
    for (const d of this._disposables) {
      try { d.dispose?.(); } catch { /* уже освобождено */ }
    }
    this._disposables.length = 0;
    this._clouds.length = 0;
    this._motes = null;
    this.hero?.dispose?.();
    this.ready = false;
  }
}
