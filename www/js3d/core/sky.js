// VEXMORA 3D — ядро мира: координаты, небо, цикл дня/ночи, погода, освещение.
// Мир игры остаётся прежним (6400x6400 world-единиц на плоскости XZ),
// но теперь у него есть высота Y из процедурной карты (mapgen.js).

import * as THREE from 'three';

export const WORLD_SCALE = 0.1;          // 1 world-единица = 0.1 метра 3D
export const CHUNK_SIZE = 64;             // размер чанка ландшафта в world-единицах (6.4 м)
export const HEIGHT_SCALE = 210;          // амплитуда рельефа в world-единицах

// Преобразование координат игрового движка (2D) в 3D
export const worldTo3D = (x, y) => ({ x: x * WORLD_SCALE, z: y * WORLD_SCALE });
export const worldTo2D = (x, z) => ({ x: x / WORLD_SCALE, y: z / WORLD_SCALE });

// Высота поверхности в world-координатах (с учётом рельефа карты)
export function terrainHeight2D(map, x, y) {
  if (!map) return 0;
  const cell = map.cellAt(x, y);
  const e = cell.elevation;
  if (cell.water && !cell.bridge) return -6;
  const base = Math.max(0, (e - map.seaLevel) * HEIGHT_SCALE);
  // Тот же профиль, что используется в геометрии чанков (см. terrain.js)
  return base;
}

export function terrainHeight3D(map, x, z) {
  const p = worldTo2D(x, z);
  return terrainHeight2D(map, p.x, p.y) * WORLD_SCALE;
}

// Профиль высоты для вершин чанка — единый источник правды для физики и рендера
export function sampleHeight(map, wx, wy, step = 40) {
  if (!map) return 0;
  // Сглаженная выборка: 4 точки билинейно по высотам клеток
  const c = map.cellAt(wx, wy);
  const h00 = cellHeight(map, c.gx, c.gy);
  const h10 = cellHeight(map, c.gx + 1, c.gy);
  const h01 = cellHeight(map, c.gx, c.gy + 1);
  const h11 = cellHeight(map, c.gx + 1, c.gy + 1);
  const fx = (wx / map.cell) - c.gx;
  const fy = (wy / map.cell) - c.gy;
  const h = (h00 * (1 - fx) + h10 * fx) * (1 - fy) + (h01 * (1 - fx) + h11 * fx) * fy;
  return h;
}

function cellHeight(map, gx, gy) {
  const G = map.grid;
  const x = Math.max(0, Math.min(G - 1, gx));
  const y = Math.max(0, Math.min(G - 1, gy));
  const i = y * G + x;
  if (map.water[i] && !map.bridge[i]) return -8;
  const e = map.elevation[i];
  const d = Math.max(0, e - map.seaLevel);
  // Небольшая выпуклость для гор, пологая для равнин
  const t = Math.min(1, d / 0.20);
  return d * HEIGHT_SCALE * (0.75 + t * 0.55);
}

// Градиентный купол неба. Один и тот же шейдер рисует и видимое небо, и
// окружение для отражений (PMREM), поэтому металл «отражает» именно то небо,
// которое видит игрок.
const SKY_VERT = `
  varying vec3 vWorldPosition;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPosition = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;
const SKY_FRAG = `
  uniform vec3 topColor; uniform vec3 bottomColor;
  uniform float offset; uniform float exponent;
  varying vec3 vWorldPosition;
  void main() {
    float h = normalize(vWorldPosition + vec3(0.0, offset, 0.0)).y;
    gl_FragColor = vec4(mix(bottomColor, topColor, max(pow(max(h, 0.0), exponent), 0.0)), 1.0);
  }
`;

// ── Палитры неба по времени суток ────────────────────────────────────────
const SKY_KEYS = [
  { t: 0.00, top: 0x05070f, bottom: 0x121b2c, fog: 0x0b1220, sun: 0x3b4a6b, intensity: 0.16, ambient: 0x223047, amb: 0.30 },
  { t: 0.20, top: 0x101a30, bottom: 0x2a2b45, fog: 0x2a2c40, sun: 0x6b5a7a, intensity: 0.30, ambient: 0x3a3f5a, amb: 0.36 },
  { t: 0.28, top: 0x2b3a5e, bottom: 0x8a6a6a, fog: 0x6b5a62, sun: 0xffb27a, intensity: 1.05, ambient: 0x8a7f80, amb: 0.50 },
  { t: 0.36, top: 0x4a7ec0, bottom: 0xc9d8e8, fog: 0xa8bccf, sun: 0xfff0d8, intensity: 1.75, ambient: 0xa9b8c9, amb: 0.62 },
  { t: 0.50, top: 0x5590d8, bottom: 0xd6e6f2, fog: 0xbcd0e0, sun: 0xffffff, intensity: 2.05, ambient: 0xb8c6d4, amb: 0.68 },
  { t: 0.66, top: 0x4a7ec0, bottom: 0xd8c9a8, fog: 0xc0b8a6, sun: 0xffe0b0, intensity: 1.80, ambient: 0xb0a99a, amb: 0.62 },
  { t: 0.76, top: 0x2e3a5c, bottom: 0xc07a52, fog: 0x8a6a5e, sun: 0xff9a54, intensity: 1.10, ambient: 0x8a7a72, amb: 0.48 },
  { t: 0.84, top: 0x141c30, bottom: 0x3a2c3c, fog: 0x2a2438, sun: 0x5a4a6a, intensity: 0.34, ambient: 0x353a52, amb: 0.34 },
  { t: 1.00, top: 0x05070f, bottom: 0x121b2c, fog: 0x0b1220, sun: 0x3b4a6b, intensity: 0.16, ambient: 0x223047, amb: 0.30 }
];

const lerpColor = (a, b, t) => new THREE.Color(a).lerp(new THREE.Color(b), t);

export class SkySystem {
  constructor(scene) {
    this.scene = scene;
    this.time = 0.36;
    this.weather = 'clear';
    this.weatherIntensity = 1;
    this.windStrength = 0.4;

    // Купол неба: сфера с градиентом через вершинные цвета
    const skyGeo = new THREE.SphereGeometry(900, 32, 20);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        topColor: { value: new THREE.Color(0x4a7ec0) },
        bottomColor: { value: new THREE.Color(0xc9d8e8) },
        offset: { value: 60 },
        exponent: { value: 0.75 }
      },
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG
    });
    this.sky = new THREE.Mesh(skyGeo, skyMat);
    this.sky.frustumCulled = false;
    scene.add(this.sky);

    // ── Солнечные лучи и атмосферная дымка ────────────────────────────
    // Раньше небо было просто градиентом: не было ни диска светила, ни
    // рассеянного ореола, ни лучей. Именно они дают «кинематографичность» —
    // глаз читает картинку как снятую камерой, а не собранную из полигонов.
    //
    // Реализация без постобработки (она дорога на мобильном): два аддитивных
    // спрайта в небе — ядро светила и мягкий ореол — плюс объёмный «столб»
    // лучей, который повёрнут к камере. Стоит это два draw call и один
    // blend-pass на несколько сотен пикселей.
    this._buildSunGlow(scene);

    // Солнце и луна (светила)
    this.sun = new THREE.DirectionalLight(0xffffff, 2.0);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 400;
    this.sun.shadow.camera.left = -80;
    this.sun.shadow.camera.right = 80;
    this.sun.shadow.camera.top = 80;
    this.sun.shadow.camera.bottom = -80;
    // Смещения подобраны под 2048-ю карту и дальность теней 34–62 м:
    // меньше normalBias — и появляются полосы на кровле и боках домов
    // (shadow acne), больше — тени «отклеиваются» от ног и колонн.
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.028;
    scene.add(this.sun);
    scene.add(this.sun.target);

    // Полусферический и заполняющий свет — «мягкая» кинематографичная база
    this.hemi = new THREE.HemisphereLight(0xa9b8c9, 0x2a2a20, 1.05);
    scene.add(this.hemi);
    this.fill = new THREE.DirectionalLight(0x8fb8ff, 0.35);
    this.fill.position.set(-1, 0.7, -0.6);
    scene.add(this.fill);

    // ── Окружение для отражений (IBL) ──────────────────────────────────
    // До ремастера фиксированного env map не было вовсе: металл, камень и
    // вода считались по одной полусфере, поэтому выглядели «пластиковыми».
    // Собираем крошечную кубическую сцену (небо + земля) и пересчитываем её
    // только при заметной смене времени суток — это единицы миллисекунд и
    // один раз на кадр максимум, а металл получает живые отражения.
    this.envScene = new THREE.Scene();
    const envGeo = new THREE.SphereGeometry(50, 16, 12);
    this.envSkyMat = new THREE.ShaderMaterial({
      uniforms: {
        topColor: { value: new THREE.Color(0x5590d8) },
        bottomColor: { value: new THREE.Color(0xd6e6f2) },
        offset: { value: 8 },
        exponent: { value: 0.7 }
      },
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false
    });
    this.envSky = new THREE.Mesh(envGeo, this.envSkyMat);
    this.envScene.add(this.envSky);
    // Полусфера «земли»: отражения снизу не должны быть небесно-голубыми.
    this.envGround = new THREE.Mesh(
      new THREE.SphereGeometry(49, 12, 8, 0, Math.PI * 2, Math.PI * 0.5, Math.PI * 0.5),
      new THREE.MeshBasicMaterial({ color: 0x3a3428, side: THREE.BackSide })
    );
    this.envScene.add(this.envGround);
    this.envRT = null;          // WebGLRenderTarget создаётся лениво (нужен renderer)
    this._envTime = -1;
    this.environmentIntensity = 0.38;
    this._envApplied = false;

    this.fog = new THREE.FogExp2(0xa8bccf, 0.0055);
    scene.fog = this.fog;

    // Звёзды
    const starGeo = new THREE.BufferGeometry();
    const starCount = 1400;
    const pos = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const th = Math.random() * Math.PI * 2;
      const ph = Math.acos(Math.random() * 0.95 + 0.05);
      const r = 780;
      pos[i * 3] = Math.sin(ph) * Math.cos(th) * r;
      pos[i * 3 + 1] = Math.cos(ph) * r;
      pos[i * 3 + 2] = Math.sin(ph) * Math.sin(th) * r;
    }
    starGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const starMat = new THREE.PointsMaterial({ color: 0xdfe9ff, size: 2.2, sizeAttenuation: false, transparent: true, opacity: 0 });
    this.stars = new THREE.Points(starGeo, starMat);
    this.stars.frustumCulled = false;
    scene.add(this.stars);
  }

  // Ключевые кадры неба по времени суток (time 0..1)
  sampleSky(t) {
    let a = SKY_KEYS[0], b = SKY_KEYS[SKY_KEYS.length - 1];
    for (let i = 0; i < SKY_KEYS.length - 1; i++) {
      if (t >= SKY_KEYS[i].t && t <= SKY_KEYS[i + 1].t) { a = SKY_KEYS[i]; b = SKY_KEYS[i + 1]; break; }
    }
    const span = Math.max(0.0001, b.t - a.t);
    const k = Math.min(1, Math.max(0, (t - a.t) / span));
    return {
      top: lerpColor(a.top, b.top, k),
      bottom: lerpColor(a.bottom, b.bottom, k),
      fog: lerpColor(a.fog, b.fog, k),
      sun: lerpColor(a.sun, b.sun, k),
      intensity: a.intensity + (b.intensity - a.intensity) * k,
      ambient: lerpColor(a.ambient, b.ambient, k),
      amb: a.amb + (b.amb - a.amb) * k
    };
  }

  /**
   * Диск светила, ореол и объёмные лучи.
   *
   * Три слоя:
   *   1. Ядро — яркий центр, чуть больше самого диска (bleed на матрице).
   *   2. Ореол — широкая мягкая сфера рассеяния, тонируется цветом неба.
   *   3. Лучи — радиальные полосы с прозрачностью по косинусу: они «вращаются»
   *      прочь от солнца и гаснут к краю. Это billboard, он всегда смотрит на
   *      камеру, поэтому лучи не превращаются в плоскую наклейку.
   *
   * Всё аддитивное и с depthWrite: false — не перекрывает геометрию мира и не
   * ломает сортировку прозрачных объектов.
   */
  _buildSunGlow(scene) {
    const mkSprite = (size, paint) => {
      if (typeof document === 'undefined' || !document.createElement) return null;
      const cv = document.createElement('canvas');
      cv.width = cv.height = size;
      const ctx = cv.getContext('2d');
      if (!ctx || typeof ctx.createRadialGradient !== 'function') return null;
      const half = size / 2;
      paint(ctx, half, size);
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.generateMipmaps = false;
      return tex;
    };

    // 1. Ядро светила: почти белый центр с резкой границей диска
    const coreTex = mkSprite(128, (ctx, half, size) => {
      const g = ctx.createRadialGradient(half, half, 0, half, half, half);
      g.addColorStop(0, 'rgba(255,255,252,1)');
      g.addColorStop(0.28, 'rgba(255,251,238,0.92)');
      g.addColorStop(0.42, 'rgba(255,240,205,0.34)');
      g.addColorStop(0.62, 'rgba(255,226,170,0.10)');
      g.addColorStop(1, 'rgba(255,214,150,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);
    });

    // 2. Ореол: широкое рассеяние вокруг светила
    const haloTex = mkSprite(256, (ctx, half, size) => {
      const g = ctx.createRadialGradient(half, half, 0, half, half, half);
      g.addColorStop(0, 'rgba(255,248,228,0.62)');
      g.addColorStop(0.18, 'rgba(255,238,200,0.30)');
      g.addColorStop(0.45, 'rgba(255,226,175,0.10)');
      g.addColorStop(1, 'rgba(255,215,160,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);
    });

    // 3. Лучи: 24 радиальные полосы с мягким спадом
    const raysTex = mkSprite(256, (ctx, half, size) => {
      const g = ctx.createRadialGradient(half, half, 0, half, half, half);
      g.addColorStop(0, 'rgba(255,250,235,0.55)');
      g.addColorStop(0.5, 'rgba(255,240,210,0.16)');
      g.addColorStop(1, 'rgba(255,230,190,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);
      ctx.globalCompositeOperation = 'lighter';
      const RAYS = 24;
      for (let i = 0; i < RAYS; i++) {
        const a = (i / RAYS) * Math.PI * 2 + (i % 2 ? 0.06 : -0.04);
        const w = i % 3 === 0 ? 0.055 : 0.026;   // часть лучей шире
        const len = half * (i % 2 ? 0.82 : 1);
        ctx.beginPath();
        ctx.moveTo(half, half);
        ctx.lineTo(half + Math.cos(a - w) * len, half + Math.sin(a - w) * len);
        ctx.lineTo(half + Math.cos(a + w) * len, half + Math.sin(a + w) * len);
        ctx.closePath();
        const lg = ctx.createRadialGradient(half, half, 0, half, half, len);
        lg.addColorStop(0, 'rgba(255,252,240,0.42)');
        lg.addColorStop(0.4, 'rgba(255,244,220,0.14)');
        lg.addColorStop(1, 'rgba(255,236,200,0)');
        ctx.fillStyle = lg;
        ctx.fill();
      }
    });

    const mkMat = (tex, opacity) => new THREE.SpriteMaterial({
      map: tex, color: 0xffffff, transparent: true, opacity,
      blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false,
      fog: false, toneMapped: false
    });

    this.sunCore = new THREE.Sprite(mkMat(coreTex, 1));
    this.sunHalo = new THREE.Sprite(mkMat(haloTex, 0.85));
    this.sunRays = new THREE.Sprite(mkMat(raysTex, 0.5));

    this.sunCore.scale.setScalar(120);
    this.sunHalo.scale.setScalar(420);
    this.sunRays.scale.setScalar(560);
    this.sunCore.renderOrder = -8;   // до мира, чтобы не закрывать геометрию
    this.sunHalo.renderOrder = -9;
    this.sunRays.renderOrder = -10;
    for (const sp of [this.sunCore, this.sunHalo, this.sunRays]) {
      sp.frustumCulled = false;
      sp.visible = false;
      scene.add(sp);
    }
  }

  setQuality(level) {
    const mapSizes = { low: 512, medium: 1024, high: 2048, ultra: 4096 };
    const size = mapSizes[level] || 1024;
    if (this.sun.shadow.mapSize.x !== size) {
      this.sun.shadow.mapSize.set(size, size);
      if (this.sun.shadow.map) {
        this.sun.shadow.map.dispose();
        this.sun.shadow.map = null;
      }
    }
    this.sun.castShadow = level !== 'low';
    this._shadowLevel = level;
  }

  // Радиус теней: чем меньше область, тем выше фактическое разрешение тени
  // и меньше объектов попадает во второй проход рендера.
  setShadowDistance(distance) {
    const sc = this.sun?.shadow?.camera;
    if (!sc) return;
    const d = Math.max(12, distance || 0);
    if (this._shadowDist === d) return;
    this._shadowDist = d;
    sc.left = -d; sc.right = d; sc.top = d; sc.bottom = -d;
    sc.far = Math.max(120, d * 4);
    sc.updateProjectionMatrix();
  }

  /**
   * Пересобирает окружение для отражений. Вызывается лениво из update():
   * только когда поменялось время суток достаточно заметно.
   * @param {THREE.WebGLRenderer} renderer
   * @param {THREE.Scene} mainScene — сцена, которой нужен scene.environment
   */
  updateEnvironment(renderer, mainScene, top, bottom, amb) {
    if (!renderer || !mainScene || !renderer.capabilities) return false;
    if (renderer.capabilities.isWebGL2 === false) return false;
    try {
      if (!this.envRT) {
        const pmrem = new THREE.PMREMGenerator(renderer);
        pmrem.compileCubemapShader?.();
        // 64 px: для отражений на металле и воде этого достаточно, а память
        // и время генерации в разы меньше, чем у 256 px.
        this._pmrem = pmrem;
        this.envRT = pmrem.fromScene(this.envScene, 0.04, 0.1, 100);
      } else if (this._pmrem) {
        const rt = this._pmrem.fromScene(this.envScene, 0.04, 0.1, 100);
        this.envRT.dispose();
        this.envRT = rt;
      }
      mainScene.environment = this.envRT.texture;
      mainScene.environmentIntensity = this.environmentIntensity;
      this._envApplied = true;
      return true;
    } catch (err) {
      // Без WebGL2/при ошибке рендера игра должна работать как раньше.
      return false;
    }
  }

  update(dt, cameraPos, time, weather = 'clear', weatherIntensity = 1) {
    this.time = ((time % 1) + 1) % 1;
    this.weather = weather;
    this.weatherIntensity = weatherIntensity;
    const s = this.sampleSky(this.time);

    // Погода влияет на цвет неба и плотность тумана
    let top = s.top.clone();
    let bottom = s.bottom.clone();
    let fogColor = s.fog.clone();
    let sunIntensity = s.intensity;
    let fogDensity = 0.0055;

    if (weather === 'rain') {
      top.lerp(new THREE.Color(0x39424f), 0.75);
      bottom.lerp(new THREE.Color(0x6a7482), 0.7);
      fogColor.lerp(new THREE.Color(0x5c6570), 0.7);
      sunIntensity *= 0.42;
      fogDensity = 0.011;
    } else if (weather === 'storm') {
      top.lerp(new THREE.Color(0x1a1f2b), 0.85);
      bottom.lerp(new THREE.Color(0x353b48), 0.8);
      fogColor.lerp(new THREE.Color(0x2b313c), 0.8);
      sunIntensity *= 0.28;
      fogDensity = 0.014;
    } else if (weather === 'snow') {
      top.lerp(new THREE.Color(0x8fa3b8), 0.6);
      bottom.lerp(new THREE.Color(0xd2dde8), 0.65);
      fogColor.lerp(new THREE.Color(0xc2cedb), 0.65);
      sunIntensity *= 0.65;
      fogDensity = 0.013;
    } else if (weather === 'fog') {
      fogColor.lerp(new THREE.Color(0x9aa6b2), 0.8);
      sunIntensity *= 0.7;
      fogDensity = 0.024;
    }

    // Купол неба и звёзды двигаются вместе с камерой — бесконечное небо без артефактов
    if (cameraPos) {
      this.sky.position.set(cameraPos.x, 0, cameraPos.z);
      this.stars.position.set(cameraPos.x, 0, cameraPos.z);
      // Теневая камера солнца следует за игроком
      if (this.sun && this.sun.target) {
        this.sun.target.position.set(cameraPos.x, 0, cameraPos.z);
        this.sun.target.updateMatrixWorld();
      }
    }

    this.sky.material.uniforms.topColor.value.copy(top);
    this.sky.material.uniforms.bottomColor.value.copy(bottom);
    this.fog.color.copy(fogColor);

    // ── Светило и лучи ────────────────────────────────────────────────
    // Позиция берётся из реального направления на солнце (тот же angle, что
    // двигает DirectionalLight) и отодвигается на 700 — внутрь купола неба,
    // но за пределы игровой геометрии. Видимость: днём и в сумерках лучи
    // видны, ночью гаснут; в дождь/шторм почти не проступают сквозь облака.
    if (this.sunCore) {
      const ang = (this.time - 0.25) * Math.PI * 2;
      const dist2 = 700;
      const sx = cameraPos ? cameraPos.x : 0;
      const sz = cameraPos ? cameraPos.z : 0;
      const sy = Math.sin(ang) * dist2 * 0.9;
      for (const sp of [this.sunCore, this.sunHalo, this.sunRays]) {
        sp.position.set(sx + Math.cos(ang) * dist2, sy, sz + Math.sin(ang * 0.6) * dist2 * 0.55);
      }
      // Насколько светило высоко: у горизонта лучи длиннее и краснее.
      const elevation = Math.max(0, Math.sin(ang));
      const weatherDim = weather === 'clear' ? 1 : weather === 'fog' ? 0.45 : 0.18;
      const night = sunIntensity < 0.35;
      const visible = !night && elevation > 0.02 && weatherDim > 0.05;
      this.sunCore.visible = visible;
      this.sunHalo.visible = visible;
      // Лучи заметны, когда солнце низко (утро/вечер) — днём в зените их нет
      this.sunRays.visible = visible && elevation < 0.72;
      if (visible) {
        // Цвет светила тянется к цвету солнца: на закате диск становится
        // оранжевым, днём почти белым.
        this.sunCore.material.color.copy(s.sun);
        this.sunHalo.material.color.copy(s.sun);
        this.sunRays.material.color.copy(s.sun);
        this.sunCore.material.opacity = Math.min(1, 0.75 + elevation * 0.35) * weatherDim;
        this.sunHalo.material.opacity = (0.35 + (1 - elevation) * 0.45) * weatherDim;
        // Чем ниже солнце, тем длиннее и ярче лучи
        this.sunRays.material.opacity = (0.15 + (1 - elevation) * 0.55) * weatherDim;
        // Пыль/дымка усиливает рассеяние
        this.sunRays.scale.setScalar(520 + (1 - elevation) * 260);
      }
    }

    // Окружение для отражений: пересобираем при сдвиге времени суток больше
    // 0.01 (≈15 минут игрового времени). Ночью — реже, днём чаще.
    this.envSkyMat.uniforms.topColor.value.copy(top);
    this.envSkyMat.uniforms.bottomColor.value.copy(bottom);
    // 0.02 игровых суток ≈ 5 секунд реального времени: реже пересобираем
    // кубическую карту, чтобы не ловить микро-подвисания на мобильных.
    if (Math.abs(this.time - this._envTime) > 0.02 || this._envTime < 0) {
      this._envTime = this.time;
      this._envDirty = true;
    }
    this.fog.density = fogDensity;

    // Солнце идёт по дуге: восход на востоке, закат на западе
    const angle = (this.time - 0.25) * Math.PI * 2;
    const dist = 220;
    this.sun.position.set(
      cameraPos.x + Math.cos(angle) * dist,
      cameraPos.y + Math.sin(angle) * dist * 0.9 + 20,
      cameraPos.z + Math.sin(angle * 0.6) * dist * 0.55
    );
    this.sun.target.position.copy(cameraPos);
    this.sun.color.copy(s.sun);
    this.sun.intensity = sunIntensity;
    this.hemi.color.copy(s.ambient);
    // Когда работает IBL (scene.environment), полусферу приглушаем: иначе
    // небо и окружение складываются и картинка выгорает.
    const hemiK = this._envApplied ? 0.72 : 1;
    this.hemi.intensity = s.amb * (weather === 'clear' ? 1 : 1.15) * hemiK;
    this.fill.intensity = 0.12 + (1 - Math.min(1, sunIntensity / 2)) * 0.30;

    // Тень следует за игроком, чтобы она всегда была в кадре
    const sc = this.sun.shadow.camera;
    sc.updateProjectionMatrix();

    this.sky.position.copy(cameraPos);
    this.stars.position.copy(cameraPos);
    this.stars.material.opacity = Math.max(0, 1 - Math.min(1, sunIntensity / 1.1)) * (weather === 'clear' ? 1 : 0.25);

    return { sunIntensity, fogDensity, night: sunIntensity < 0.5 };
  }
}
