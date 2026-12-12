// VEXMORA 3D — размещение мира: растительность, здания, транспорт, костры, сундуки,
// камни. Использует InstancedMesh для травы/деревьев (тысячи объектов без просадок)
// и LOD-уровни: ближние — полные модели, средние — упрощённые, дальние — билборды/скрыты.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createMaterial, colorMaterial, emissiveMaterial } from '../core/materials.js';
import { Structures, Vehicles3D } from './models.js';
import { buildLandmarkModel, buildFieldGrass } from './landmarks.js';
import { WORLD_SCALE } from '../core/sky.js';

const TAU = Math.PI * 2;

// Декоративные источники света внутри моделей (сундуки, лампы, фары, костры)
// вырезаем: three.js пересчитывает все источники для каждого материала, и
// 49 таких лампочек роняли FPS до 10. Свет ставим отдельно и по бюджету.
export function stripDecorLights(obj) {
  const lights = [];
  obj.traverse((o) => { if (o.isLight) lights.push(o); });
  for (const l of lights) l.parent?.remove(l);
  return lights.length;
}
const rnd = (seed, n = 1) => {
  const v = Math.sin(seed * 12.9898 + n * 78.233) * 43758.5453;
  return v - Math.floor(v);
};

export class WorldBuilder {
  constructor(scene, world, map, terrain, quality = 'high', options = {}) {
    this.scene = scene;
    this.world = world;
    this.map = map;
    this.terrain = terrain;
    this.quality = quality;
    this.group = new THREE.Group();
    this.group.name = 'world-props';
    scene.add(this.group);

    // Размер ячейки для батчей инстансов, в мировых единицах (1 = 10 см).
    //
    // Было 40 единиц = 4 метра: 623 батча из 1354 содержали по одной модели, и
    // в кадре набегало 296 draw call на один только декор. Замер по сетке:
    //   4 м   — 296 draw call в кадре,  116k трис
    //   15 м  — 130 draw call,          317k трис
    //   25 м  —  65 draw call,          361k трис   ← выбрано
    //   35 м  —  52 draw call,          594k трис
    // Дальше выигрыш по draw call почти нулевой, а лишняя геометрия растёт
    // лавиной: целая ячейка попадает в кадр, если виден её угол. 25 м — точка,
    // где связка «CPU на draw call + GPU на лишние трисы» минимальна.
    // На слабом железе ячейка крупнее (меньше draw call), на ультре мельче
    // (аккуратнее отсечение).
    const cellByQuality = { low: 400, medium: 300, high: 250, ultra: 200 };
    this._instanceCell = options.instanceCell || cellByQuality[quality] || 250;
    this.cells = new Map();          // ключ ячейки -> { props, nodes, buildings, ... }
    this.cellSize = 30;              // world-единиц (3 м)
    this.instanced = [];             // { mesh, positions, radius }
    this.buildingMeshes = [];
    this.dynamicProps = [];          // объекты, которым нужна анимация (огонь, свет)
    this.lampLights = [];
    this.campfires = options.campfires || [];

    // Бюджет источников света: ультра — чуть больше, эконом — почти без света
    const lightBudget = { low: 0, medium: 2, high: 4, ultra: 7 };
    this.maxLampLights = lightBudget[quality] ?? 4;
    this.maxFireLights = quality === 'low' ? 1 : 3;

    this._prepareData();
    this._buildInstancedFoliage();
    this._buildStructures();
    this._buildLandmarks();
    this._buildFields();
    this._buildCampfires();
    this._buildVehicles();
    this._buildChests();
    this._initLightPool();
  }

  // ── Пул источников света ────────────────────────────────────────────────
  // Каждый PointLight в сцене добавляется в массив точечных источников всех
  // материалов, а их число входит в ключ программы шейдера. 85 ламп означали
  // 85 источников в КАЖДОМ материале мира постоянно, даже если горели 4.
  //
  // Пул держит фиксированное число источников (бюджет качества) и переназначает
  // их на ближайшие «гнёзда» — лампы, фары, костры, сундуки. Список программ
  // шейдеров перестаёт меняться после старта: перекомпиляции нет вообще,
  // а стоимость пиксельного освещения падает пропорционально бюджету.
  _initLightPool() {
    const maxLamps = this.maxLampLights ?? 4;
    const maxFires = this.maxFireLights ?? 3;
    this.lightPool = [];
    for (let i = 0; i < maxLamps; i++) {
      const light = new THREE.PointLight(0xffc46b, 0, 14, 2);
      light.visible = false;
      light.castShadow = false;
      this.group.add(light);
      this.lightPool.push({ light, kind: 'lamp', target: null });
    }
    for (let i = 0; i < maxFires; i++) {
      const light = new THREE.PointLight(0xff9a3c, 0, 13, 2);
      light.visible = false;
      light.castShadow = false;
      this.group.add(light);
      this.lightPool.push({ light, kind: 'fire', target: null });
    }
    // Отметка в сцене: столько источников и будет всегда (для тестов и отладки)
    this.group.userData.lightPoolSize = this.lightPool.length;
  }

  // Назначить пул на ближайшие гнёзда. Вызывается не чаще 5 раз в секунду:
  // переназначение меняет позицию/цвет источника, но НЕ состав сцены, поэтому
  // шейдеры не пересобираются.
  _assignLightPool(playerPos, lightFactor) {
    const lamps = this.lampLights;
    const fires = [];
    for (const d of this.dynamicProps) if (d.type === 'fire') fires.push(d);

    const dist2 = (x, z) => (x - playerPos.x) ** 2 + (z - playerPos.z) ** 2;
    // Гнёзда, которым сейчас положено гореть, по возрастанию расстояния
    const litLamps = [];
    for (const l of lamps) {
      const want = l.nightOnly ? lightFactor * l.base : l.base;
      if (want <= 0.01) continue;
      const d2 = dist2(l.x, l.z);
      if (d2 > 70 * 70) continue;                    // дальше 70 м не видно
      litLamps.push({ seat: l, want, d2 });
    }
    litLamps.sort((a, b) => a.d2 - b.d2);
    const litFires = fires
      .map((f) => ({ fire: f, d2: dist2(f.x * WORLD_SCALE, f.y * WORLD_SCALE) }))
      .filter((f) => f.d2 < 60 * 60)
      .sort((a, b) => a.d2 - b.d2);

    let lampIdx = 0, fireIdx = 0, litLampCount = 0, litFireCount = 0;
    for (const slot of this.lightPool) {
      if (slot.kind === 'lamp') {
        const pick = litLamps[lampIdx++];
        if (!pick) { slot.light.visible = false; slot.target = null; continue; }
        litLampCount++;
        const seat = pick.seat;
        slot.light.position.set(seat.x, seat.y ?? 3, seat.z);
        slot.light.distance = seat.dist || 14;
        slot.light.color.setHex(seat.color ?? 0xffc46b);
        slot.light.intensity = pick.want;
        slot.light.visible = true;
        slot.target = seat;
      } else {
        const pick = litFires[fireIdx++];
        if (!pick) { slot.light.visible = false; slot.target = null; continue; }
        litFireCount++;
        const f = pick.fire;
        slot.light.position.set(f.x * WORLD_SCALE, f.lightY ?? 1, f.y * WORLD_SCALE);
        slot.light.intensity = f.baseIntensity * (0.7 + lightFactor * 0.5);
        slot.light.visible = true;
        slot.target = f;
      }
    }
    this._litLamps = litLampCount;
    this._litFires = litFireCount;
  }

  // Смена бюджета источников света: старый пул убираем, новый создаём.
  // Состав сцены меняется один раз в момент смены настроек, а не в бою.
  setLightBudget(maxLamps, maxFires) {
    this.maxLampLights = maxLamps;
    this.maxFireLights = maxFires;
    for (const slot of this.lightPool || []) {
      slot.light.parent?.remove(slot.light);
      slot.light.dispose?.();
    }
    this.lightPool = [];
    this._initLightPool();
    this._lightTimer = 0;            // переназначить немедленно
  }

  // ── Индексация данных мира по ячейкам — быстрая выборка при движении ──
  _prepareData() {
    const cellSize = this.cellSize;
    const add = (obj, kind) => {
      const key = `${Math.floor(obj.x / cellSize)},${Math.floor(obj.y / cellSize)}`;
      if (!this.cells.has(key)) this.cells.set(key, { props: [], nodes: [], buildings: [], chests: [], campfires: [], landmarks: [], fields: [] });
      this.cells.get(key)[kind].push(obj);
    };
    this.world.props.forEach(p => add(p, 'props'));
    this.world.nodes.forEach(n => add(n, 'nodes'));
    this.world.buildings.forEach(b => add(b, 'buildings'));
    (this.world.chests || []).forEach(c => add(c, 'chests'));
    (this.world.campfires || []).forEach(c => add(c, 'campfires'));
  }

  // Быстрая выборка сущностей в радиусе (в world-единицах)
  queryNear(x, y, radius = 320) {
    const cellSize = this.cellSize;
    const r = Math.ceil(radius / cellSize);
    const cx = Math.floor(x / cellSize);
    const cy = Math.floor(y / cellSize);
    const out = { props: [], nodes: [], buildings: [], chests: [], campfires: [] };
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const cell = this.cells.get(`${cx + dx},${cy + dy}`);
        if (!cell) continue;
        for (const k of Object.keys(out)) {
          const list = cell[k];
          if (!list) continue;
          for (const o of list) {
            if (Math.abs(o.x - x) <= radius && Math.abs(o.y - y) <= radius) out[k].push(o);
          }
        }
      }
    }
    return out;
  }

  // ── Растительность: инстансы деревьев/кустов/камней ─────────────────────
  _buildInstancedFoliage() {
    const q = this.quality;
    const leafMat = createMaterial('leaves', { repeat: 1, quality: q === 'low' ? 'low' : 'medium' });
    const barkMat = createMaterial('bark', { repeat: 1, quality: q === 'low' ? 'low' : 'medium' });
    const pineMat = createMaterial('pine', { repeat: 1, quality: q === 'low' ? 'low' : 'medium' });
    const bushMat = colorMaterial(0x2e4a1e, { roughness: 0.94, flatShading: true });
    const rockMat = createMaterial('rock', { repeat: 1, quality: q === 'low' ? 'low' : 'medium' });

    // Геометрия-«эталон» для каждого вида: строим один раз, потом инстансим
    // variant 0..2 — три разных силуэта дерева. Различия не косметические:
    // высота ствола ±30%, наклон, число скелетных ветвей, размер кроны.
    const makeDeciduous = (detail, variant = 0) => {
      const geos = [];
      const vh = [1.0, 1.28, 0.82][variant % 3];      // высота ствола
      const vTilt = [0.0, 0.035, -0.05][variant % 3];  // наклон ствола
      const vCrown = [1.0, 1.18, 0.86][variant % 3];   // размер кроны
      const trunkH = 3.4 * vh, trunkR = 0.2;
      const trunk = new THREE.CylinderGeometry(trunkR * 0.7, trunkR, trunkH, detail ? 9 : 6, 1);
      trunk.translate(0, trunkH / 2, 0);
      if (vTilt) trunk.rotateZ(vTilt);
      geos.push({ geo: trunk, mat: barkMat });
      // Корни-лапы у основания: дерево «стоит» в земле, а не вставлено в неё.
      if (detail) {
        for (let i = 0; i < 5; i++) {
          const a = (i / 5) * TAU + 0.3;
          const root = new THREE.CylinderGeometry(0.05, 0.09, 0.5, 5);
          root.translate(0, 0.2, 0);
          root.rotateZ(1.05);
          root.rotateY(a);
          root.translate(0, 0.12, 0);
          geos.push({ geo: root, mat: barkMat });
        }
      }
      // Ветви: два уровня — скелетные и тонкие обрастающие.
      const branchCount = (detail ? 4 : 3) + (variant === 1 ? 1 : variant === 2 ? -1 : 0);
      for (let i = 0; i < branchCount; i++) {
        const a = (i / branchCount) * TAU + 0.4;
        const br = new THREE.CylinderGeometry(0.05, 0.08, 1.5, 5);
        br.translate(0, 0.75, 0);
        br.rotateZ(0.7);
        br.rotateY(a);
        br.translate(0, trunkH * 0.62, 0);
        geos.push({ geo: br, mat: barkMat });
        if (detail) {
          const twig = new THREE.CylinderGeometry(0.022, 0.045, 0.9, 4);
          twig.translate(0, 0.45, 0);
          twig.rotateZ(0.45);
          twig.rotateY(a + 0.5);
          twig.translate(Math.cos(a) * 0.75, trunkH * 0.62 + 0.55, Math.sin(a) * 0.75);
          geos.push({ geo: twig, mat: barkMat });
        }
      }
      // Крона: комки разного размера со смещением — живой объём вместо «шара».
      const layers = detail ? 6 : 2;
      for (let i = 0; i < layers; i++) {
        const t = i / Math.max(1, layers - 1);
        const r = (1.55 - t * 0.62) * (0.82 + rnd(i, 13) * 0.36) * vCrown;
        const blob = new THREE.IcosahedronGeometry(r, detail ? 1 : 0);
        const pos = blob.attributes.position;
        for (let k = 0; k < pos.count; k++) {
          const px = pos.getX(k), py = pos.getY(k), pz = pos.getZ(k);
          const n = 1 + (Math.sin(px * 2.3 + pz * 1.7 + i) * 0.5 + 0.5) * 0.18;
          pos.setXYZ(k, px * n, py * n * 0.82, pz * n);
        }
        blob.computeVertexNormals();
        // Смещение комков по кругу с шагом варианта: у разных вариантов
        // крона «закручена» по-разному, поэтому силуэт не повторяется.
        const ang = i * 2.1 + variant * 1.7;
        const off = detail ? 0.42 + variant * 0.12 : 0;
        blob.translate(Math.cos(ang) * off, trunkH + 0.55 + t * 1.35, Math.sin(ang) * off);
        geos.push({ geo: blob, mat: leafMat });
      }
      return geos;
    };

    const makePine = (detail, variant = 0) => {
      const geos = [];
      const pv = [1.0, 1.22, 0.88][variant % 3];
      const trunk = new THREE.CylinderGeometry(0.14, 0.2, 3.0 * pv, detail ? 8 : 5);
      trunk.translate(0, 1.5, 0);
      geos.push({ geo: trunk, mat: barkMat });
      if (detail) {
        // Мутовки голых веток внизу ствола — характерный силуэт ели.
        for (let i = 0; i < 4; i++) {
          const a = (i / 4) * TAU;
          const limb = new THREE.CylinderGeometry(0.03, 0.05, 0.7, 4);
          limb.translate(0, 0.35, 0);
          limb.rotateZ(1.25);
          limb.rotateY(a);
          limb.translate(0, 1.1 + i * 0.32, 0);
          geos.push({ geo: limb, mat: barkMat });
        }
      }
      for (let i = 0; i < (detail ? 7 : 3); i++) {
        const r = 1.5 - i * (detail ? 0.17 : 0.26);
        const cone = new THREE.ConeGeometry(r, 1.6 - i * 0.08, detail ? 10 : 6, 1);
        // Лёгкое смещение ярусов: крона не идеально симметрична.
        cone.rotateY(i * 0.6);
        cone.translate(Math.sin(i) * (detail ? 0.07 : 0), 2.2 + i * 0.86, 0);
        geos.push({ geo: cone, mat: pineMat });
      }
      return geos;
    };

    const makeBush = (detail) => {
      const geos = [];
      for (let i = 0; i < (detail ? 5 : 1); i++) {
        const r = 0.55 - i * 0.075;
        const blob = new THREE.IcosahedronGeometry(r, detail ? 1 : 0);
        blob.translate((rnd(i, 3) - 0.5) * 0.62, 0.45 + i * 0.17, (rnd(i, 7) - 0.5) * 0.62);
        geos.push({ geo: blob, mat: bushMat });
      }
      if (detail) {
        // Веточки-прутики, торчащие из куста, ломают «мыльные» шары.
        for (let i = 0; i < 4; i++) {
          const a = (i / 4) * TAU + 0.7;
          const twig = new THREE.CylinderGeometry(0.012, 0.022, 0.45, 3);
          twig.translate(0, 0.22, 0);
          twig.rotateZ(0.35);
          twig.rotateY(a);
          twig.translate(Math.cos(a) * 0.2, 0.55, Math.sin(a) * 0.2);
          geos.push({ geo: twig, mat: barkMat });
        }
      }
      return geos;
    };

    const makeRock = (detail) => {
      const geo = new THREE.DodecahedronGeometry(1, detail ? 1 : 0);
      const pos = geo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const k = 0.78 + rnd(i, 11) * 0.4;
        pos.setXYZ(i, pos.getX(i) * k, pos.getY(i) * k * 0.75, pos.getZ(i) * k);
      }
      geo.computeVertexNormals();
      const geos = [{ geo, mat: rockMat }];
      if (detail) {
        // Сколы и мох: камни не бывают «голыми шарами».
        for (let i = 0; i < 3; i++) {
          const chip = new THREE.DodecahedronGeometry(0.34 - i * 0.07, 0);
          chip.scale(1, 0.6, 1);
          const a = i * 2.3;
          chip.translate(Math.cos(a) * 0.72, 0.12 + i * 0.09, Math.sin(a) * 0.72);
          geos.push({ geo: chip, mat: rockMat });
        }
        const moss = new THREE.IcosahedronGeometry(0.4, 0);
        moss.scale(1.15, 0.34, 1.05);
        moss.translate(0.12, 0.62, -0.08);
        geos.push({ geo: moss, mat: bushMat });
      }
      return geos;
    };

    // ── Мелочь «живого мира»: цветы, грибы, щебень, костровища ─────────────
    // Это отдельные шаблоны с крошечной геометрией: в кадре они дают 2–4
    // draw call на ячейку и рисуются только вблизи (maxRenderDist).
    const makeFlowers = (detail) => {
      const parts = [];
      const stemMat = colorMaterial(0x4a6b2a, { roughness: 0.95 });
      const petalMat = colorMaterial(0xd9a8c8, { roughness: 0.72 });
      const coreMat = colorMaterial(0xe0a020, { roughness: 0.6 });
      const n = detail ? 6 : 3;
      const stemGeo = new THREE.CylinderGeometry(0.006, 0.008, 0.26, 4);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU + i * 0.7;
        const r = 0.05 + (i % 3) * 0.03;
        const h = 0.2 + (i % 3) * 0.05;
        const stem = stemGeo.clone();
        stem.translate(Math.cos(a) * r, h / 2, Math.sin(a) * r);
        parts.push({ geo: stem, mat: stemMat });
        const head = new THREE.IcosahedronGeometry(0.032, detail ? 1 : 0);
        head.scale(1, 0.6, 1);
        head.translate(Math.cos(a) * r, h, Math.sin(a) * r);
        parts.push({ geo: head, mat: i % 2 ? petalMat : coreMat });
      }
      return parts;
    };

    const makeMushrooms = (detail) => {
      const parts = [];
      const stemMat = colorMaterial(0xd8cfbd, { roughness: 0.9 });
      const capMat = colorMaterial(0x9a2b24, { roughness: 0.7 });
      const n = detail ? 4 : 2;
      for (let i = 0; i < n; i++) {
        const a = i * 1.9;
        const x = Math.cos(a) * 0.09, z = Math.sin(a) * 0.09;
        const s = 0.7 + (i % 3) * 0.2;
        const stem = new THREE.CylinderGeometry(0.016 * s, 0.022 * s, 0.1 * s, 5);
        stem.translate(x, 0.05 * s, z);
        parts.push({ geo: stem, mat: stemMat });
        const cap = new THREE.SphereGeometry(0.05 * s, detail ? 8 : 5, 4, 0, TAU, 0, Math.PI / 2);
        cap.scale(1, 0.7, 1);
        cap.translate(x, 0.1 * s, z);
        parts.push({ geo: cap, mat: capMat });
      }
      return parts;
    };

    const makeRubble = (detail) => {
      const parts = [];
      const n = detail ? 5 : 3;
      for (let i = 0; i < n; i++) {
        const a = i * 2.1 + 0.4;
        const r = 0.1 + (i % 3) * 0.06;
        const chunk = new THREE.DodecahedronGeometry(r, 0);
        chunk.rotateY(a);
        chunk.translate(Math.cos(a) * r * 1.4, r * 0.7, Math.sin(a) * r * 1.4);
        parts.push({ geo: chunk, mat: rockMat });
      }
      return parts;
    };

    // Собираем «шаблоны» и превращаем каждый в 1-2 батча (по материалам)
    // detail=false — упрощённая геометрия для низких настроек
    const mergeParts = (parts) => {
      const byMat = new Map();
      for (const { geo, mat } of parts) {
        if (!byMat.has(mat.uuid)) byMat.set(mat.uuid, { mat, geos: [] });
        byMat.get(mat.uuid).geos.push(geo);
      }
      const batches = [];
      for (const { mat, geos } of byMat.values()) {
        const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
        geos.forEach(g => { if (g !== merged) g.dispose(); });
        if (merged) batches.push({ geometry: merged, material: mat });
      }
      return batches;
    };
    const buildBatches = (partsFactory, count, forceSimple = false) => {
      const useDetail = !forceSimple && (this.quality === 'ultra' || this.quality === 'high');
      return mergeParts(partsFactory(useDetail));
    };

    /**
     * Несколько ВАРИАНТОВ шаблона вместо одного.
     *
     * Было: 512 деревьев — копии одной и той же геометрии, отличались только
     * поворотом и масштабом. В лесу это читается сразу: глаз находит пары
     * одинаковых деревьев и перестаёт верить картинке.
     *
     * Стало: 3 варианта, у которых разная высота ствола, наклон, число и угол
     * ветвей, размер и смещение кроны. Вариант выбирается по позиции объекта,
     * поэтому соседние деревья почти всегда разные, а мир остаётся
     * детерминированным (тот же seed — тот же лес).
     */
    const buildVariantBatches = (partsFactory, count, forceSimple = false, variants = 3) => {
      const useDetail = !forceSimple && (this.quality === 'ultra' || this.quality === 'high');
      const out = [];
      for (let v = 0; v < variants; v++) {
        try { out.push(mergeParts(partsFactory(useDetail, v))); }
        catch { out.push(null); }
      }
      return out;
    };

    // ── LOD для растительности ───────────────────────────────────────────
    // Раньше каждый батч рисовался одной и той же геометрией на любой
    // дистанции: дерево в 180 метрах — это 6–8 кругов кроны по 8 сегментов.
    // Теперь батч получает НИЗКОПОЛИГОНАЛЬНЫЙ двойник той же формы: крона из
    // тех же комков, но с меньшей тесселяцией, без корней и мелких ветвей.
    // Это не «примитив вместо дерева» — силуэт и цвет те же, различить можно
    // только вплотную, а таких деревьев в кадре единицы.
    const buildLodBatches = (partsFactory) => {
      try { return mergeParts(partsFactory(false)); } catch { return null; }
    };

    // Низкое качество — упрощённые кроны и меньше ветвей (без потери силуэта)
    const simple = q === 'low';
    // Три варианта силуэта вместо одного шаблона на все 512 деревьев —
    // иначе лес читается как копипаст (см. buildVariantBatches).
    const treeBatches = buildVariantBatches(makeDeciduous, 512, simple, 3);
    const pineBatches = buildVariantBatches(makePine, 128, simple, 3);
    const bushBatches = buildBatches(makeBush, 532, simple);
    const rockBatches = buildBatches(makeRock, 335, simple);
    // Упрощённые двойники — только там, где детальная версия действительно
    // детальная (на низком качестве упрощать уже нечего).
    const lodOn = q === 'high' || q === 'ultra';
    const treeLod = lodOn ? [0, 1, 2].map((v) => buildLodBatches((d) => makeDeciduous(d, v))) : null;
    const pineLod = lodOn ? [0, 1, 2].map((v) => buildLodBatches((d) => makePine(d, v))) : null;
    const rockLod = lodOn ? buildLodBatches(makeRock) : null;
    // Мелочь есть только на средних и высоких настройках: на «Низком» кадр
    // важнее, а трава/цветы на маленьком экране почти не читаются.
    const detailOn = q !== 'low';
    const flowerBatches = detailOn ? buildBatches(makeFlowers, 420, false) : [];
    const mushroomBatches = detailOn ? buildBatches(makeMushrooms, 220, false) : [];
    const rubbleBatches = detailOn ? buildBatches(makeRubble, 260, false) : [];

    // Распределяем объекты по инстансам
    const buckets = {
      tree: [], pine: [], bush: [], rock: []
    };
    for (const n of this.world.nodes) {
      if (n.respawnTimer > 0) continue;
      if (n.kind === 'tree') buckets.tree.push(n);
      else if (n.kind === 'pine_tree') buckets.pine.push(n);
      else if (n.kind === 'bush') buckets.bush.push(n);
    }
    for (const p of this.world.props) {
      if (p.kind === 'rock') buckets.rock.push(p);
    }
    // Мелочь расставляем детерминированно по узлам кустов и камней: там, где
    // уже есть жизнь, появляются цветы и грибы. Новых коллизий это не создаёт
    // — объекты чисто декоративные и не участвуют в физике.
    if (detailOn) {
      buckets.flower = buckets.bush.filter((n, i) => i % 3 === 0);
      buckets.mushroom = buckets.tree.filter((n, i) => i % 7 === 0);
      buckets.rubble = buckets.rock.filter((n, i) => i % 2 === 0);
    }

    // Батчи нарезаем по пространственным ячейкам: один InstancedMesh на всю карту
    // (с frustumCulled=false) заставлял GPU рисовать тысячи деревьев каждый кадр —
    // даже те, что за спиной. С ячейками лишние батчи отсекаются по фрустуму.
    const INSTANCE_CELL = this._instanceCell || 250;   // мировые единицы (10 см)
    const addInstanced = (batches, list, opts = {}) => {
      if (!list.length) return;
      // batches может быть:
      //   • массивом батчей (прежний путь — один шаблон на все инстансы);
      //   • массивом НАБОРОВ вариантов [[...],[...],[...]] — тогда объект
      //     попадает в набор по своей позиции, и лес перестаёт быть копией.
      const variantSets = Array.isArray(batches[0]) ? batches.filter(Boolean) : null;
      const lodBatches = opts.lod || null;
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const v = new THREE.Vector3();
      const s = new THREE.Vector3();
      // группируем объекты по ячейке мира
      const cells = new Map();
      for (const obj of list) {
        const cx = Math.floor((obj.x * WORLD_SCALE) / INSTANCE_CELL);
        const cz = Math.floor((obj.y * WORLD_SCALE) / INSTANCE_CELL);
        const key = `${cx},${cz}`;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(obj);
      }
      // Вариантный путь: каждый вариант получает СВОИ инстансы, выбранные по
      // позиции объекта. Это дешевле, чем кажется: вызовов отрисовки станет
      // втрое больше (3 варианта × батчи), но каждый рисует втрое меньше
      // инстансов — итоговое число треугольников то же.
      if (variantSets) {
        for (let vi = 0; vi < variantSets.length; vi++) {
          const set = variantSets[vi];
          // Раскладываем объекты по вариантам, сохраняя разбивку по ячейкам.
          const byVariant = new Map();
          for (const [cellKey, items] of cells) {
            const sel = items.filter((o) => (rnd(o.x, 17) * 3 | 0) === vi);
            if (sel.length) byVariant.set(cellKey, sel);
          }
          for (let bi = 0; bi < set.length; bi++) {
            const batch = set[bi];
            if (!batch) continue;
            for (const [, items] of byVariant) {
              if (!items.length) continue;
              const mesh = new THREE.InstancedMesh(batch.geometry, batch.material, items.length);
              mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
              mesh.castShadow = opts.castShadow !== false;
              mesh.userData.baseCastShadow = mesh.castShadow;
              mesh.receiveShadow = true;
              mesh.frustumCulled = true;
              for (let i = 0; i < items.length; i++) {
                const obj = items[i];
                const p3 = { x: obj.x * WORLD_SCALE, z: obj.y * WORLD_SCALE };
                const y = this.terrain.heightAt3D(p3.x, p3.z);
                const scale = (opts.scale || 1) * (0.82 + rnd(obj.x + obj.y, 5) * 0.42);
                v.set(p3.x, y + (opts.yOffset || 0), p3.z);
                q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd(obj.x, 9) * TAU);
                s.set(scale * (opts.sx || 1), scale * (opts.sy || 1), scale * (opts.sz || 1));
                m.compose(v, q, s);
                mesh.setMatrixAt(i, m);
              }
              mesh.instanceMatrix.needsUpdate = true;
              mesh.computeBoundingSphere?.();
              mesh.userData.maxRenderDist = opts.maxRenderDist || 0;
              mesh.userData.variant = vi;
              this.group.add(mesh);
              const lowGeo = lodBatches?.[vi]?.[bi]?.geometry || null;
              if (lowGeo) {
                mesh.userData.lodGeometry = lowGeo;
                mesh.userData.lodHighGeometry = mesh.geometry;
                mesh.userData.lodNear = opts.lodNear || 55;
              }
              this.instanced.push({ mesh, list: items, opts });
            }
          }
        }
        return;
      }
      for (let bi = 0; bi < batches.length; bi++) {
        const batch = batches[bi];
        for (const [, items] of cells) {
        if (!items.length) continue;
        const mesh = new THREE.InstancedMesh(batch.geometry, batch.material, items.length);
        mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
        mesh.castShadow = opts.castShadow !== false;
        mesh.userData.baseCastShadow = mesh.castShadow;
        mesh.receiveShadow = true;
        mesh.frustumCulled = true;
        for (let i = 0; i < items.length; i++) {
          const obj = items[i];
          const p3 = { x: obj.x * WORLD_SCALE, z: obj.y * WORLD_SCALE };
          const y = this.terrain.heightAt3D(p3.x, p3.z);
          const scale = (opts.scale || 1) * (0.82 + rnd(obj.x + obj.y, 5) * 0.42);
          v.set(p3.x, y + (opts.yOffset || 0), p3.z);
          q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd(obj.x, 9) * TAU);
          s.set(scale * (opts.sx || 1), scale * (opts.sy || 1), scale * (opts.sz || 1));
          m.compose(v, q, s);
          mesh.setMatrixAt(i, m);
        }
        mesh.instanceMatrix.needsUpdate = true;
        mesh.computeBoundingSphere?.();
        // Ограничиваем дальность отрисовки для дальних объектов
        mesh.userData.maxRenderDist = opts.maxRenderDist || 0;
        this.group.add(mesh);
        // LOD: геометрия для дальней дистанции. Свой буфер на батч не нужен —
        // позиции инстансов у обоих уровней идентичны, поэтому переключение
        // это подмена ссылки на geometry (без перестройки матриц).
        const lowGeo = lodBatches?.[bi]?.geometry || null;
        if (lowGeo) {
          mesh.userData.lodGeometry = lowGeo;
          mesh.userData.lodHighGeometry = mesh.geometry;   // запоминаем сразу
          mesh.userData.lodNear = opts.lodNear || 55;
        }
        this.instanced.push({ mesh, list: items, opts });
        }
      }
    };

    this._buildPropObjects();
    // Детализация шаблонов выросла (корни, ветки второго порядка, сколы камня),
    // поэтому дистанция отрисовки расширена: иначе новые детали появлялись бы
    // рывком на границе 160 м. Тени по-прежнему отсекаются отдельно
    // (cullShadows) и дешевле самой геометрии.
    const distK = q === 'low' ? 0.72 : 1;
    addInstanced(treeBatches, buckets.tree, { castShadow: true, maxRenderDist: 190 * distK, lod: treeLod, lodNear: 48 });
    addInstanced(pineBatches, buckets.pine, { castShadow: true, maxRenderDist: 190 * distK, lod: pineLod, lodNear: 60 });
    addInstanced(bushBatches, buckets.bush, { castShadow: false, maxRenderDist: 95 * distK });
    addInstanced(rockBatches, buckets.rock, { castShadow: true, maxRenderDist: 130 * distK, yOffset: -0.1, sy: 0.9, lod: rockLod, lodNear: 40 });
    // Декор «живого мира»: близкая дистанция, без теней — почти бесплатно.
    if (detailOn) {
      addInstanced(flowerBatches, buckets.flower, { castShadow: false, maxRenderDist: 42 * distK, yOffset: 0.02 });
      addInstanced(mushroomBatches, buckets.mushroom, { castShadow: false, maxRenderDist: 32 * distK, yOffset: 0.02 });
      addInstanced(rubbleBatches, buckets.rubble, { castShadow: false, maxRenderDist: 70 * distK, yOffset: 0.0 });
    }
  }

  // Ящики, бочки, заборы, колонны руин: разрушаемые объекты мира.
  // Используем общие геометрии и материалы — десятки объектов почти бесплатны.
  _buildPropObjects() {
    const crateGeo = new THREE.BoxGeometry(1.1, 1.0, 1.1);
    const crateMat = createMaterial('bark', { repeat: 1 });
    const crateBandMat = colorMaterial(0x2f2a22, { roughness: 0.9 });
    const barrelGeo = new THREE.CylinderGeometry(0.5, 0.55, 1.15, 12);
    const barrelMat = createMaterial('metal', { repeat: 1 });
    const redBarrelMat = colorMaterial(0x8f2a22, { metalness: 0.55, roughness: 0.45 });
    const fenceGeo = new THREE.BoxGeometry(2.6, 1.1, 0.12);
    const fenceMat = createMaterial('bark', { repeat: 1 });
    const pillarGeo = new THREE.CylinderGeometry(0.52, 0.62, 4.2, 10);
    const pillarMat = createMaterial('stone', { repeat: 1 });

    const crates = [], barrels = [], redBarrels = [], fences = [], pillars = [];
    for (const node of this.world.nodes) {
      if (node.kind === 'crates') crates.push(node);
      else if (node.kind === 'barrel') barrels.push(node);
      else if (node.kind === 'barrel_red') redBarrels.push(node);
    }
    for (const pr of this.world.props) {
      if (pr.kind === 'fence') fences.push(pr);
      else if (pr.kind === 'ruins_pillar') pillars.push(pr);
    }

    const makeInstanced = (geo, mat, list, opts = {}) => {
      if (!list.length) return;
      const mesh = new THREE.InstancedMesh(geo, mat, list.length);
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const v = new THREE.Vector3();
      const sc = new THREE.Vector3();
      for (let i = 0; i < list.length; i++) {
        const o = list[i];
        const x = o.x * WORLD_SCALE, z = o.y * WORLD_SCALE;
        const y = this.terrain.heightAt3D(x, z);
        v.set(x, y + (opts.yOffset || 0), z);
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd(o.x, 7) * TAU);
        const s = opts.scale || 1;
        sc.set(s, s, s);
        m.compose(v, q, sc);
        mesh.setMatrixAt(i, m);
      }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.castShadow = true;
      mesh.userData.baseCastShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.propMeshes = this.propMeshes || [];
      this.propMeshes.push({ mesh, list, kind: opts.kind });
    };

    makeInstanced(crateGeo, crateMat, crates, { yOffset: 0.5, kind: 'crates' });
    makeInstanced(barrelGeo, barrelMat, barrels, { yOffset: 0.58, kind: 'barrel' });
    makeInstanced(barrelGeo, redBarrelMat, redBarrels, { yOffset: 0.58, kind: 'barrel_red' });
    makeInstanced(fenceGeo, fenceMat, fences, { yOffset: 0.58, kind: 'fence' });
    makeInstanced(pillarGeo, pillarMat, pillars, { yOffset: 2.1, kind: 'ruins_pillar' });
  }

  // Скрывает разрушенные узлы (ящики/бочки), чтобы мир совпадал с движком
  syncNodes(nodes) {
    if (!this.propMeshes) return;
    for (const entry of this.propMeshes) {
      if (!['crates', 'barrel', 'barrel_red'].includes(entry.kind)) continue;
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const v = new THREE.Vector3();
      const sc = new THREE.Vector3();
      for (let i = 0; i < entry.list.length; i++) {
        const node = entry.list[i];
        // Движок помечает сломанный узел таймером возрождения (respawnTimer > 0)
        const alive = (node.respawnTimer || 0) <= 0 && node.hp > 0;
        const x = node.x * WORLD_SCALE, z = node.y * WORLD_SCALE;
        const y = this.terrain.heightAt3D(x, z);
        v.set(x, y + (entry.kind === 'crates' ? 0.5 : 0.58), z);
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd(node.x, 7) * TAU);
        sc.setScalar(alive ? 1 : 0.0001);
        m.compose(v, q, sc);
        entry.mesh.setMatrixAt(i, m);
      }
      entry.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  // ── Здания ──────────────────────────────────────────────────────────────
  _buildStructures() {
    const BUILDING_MODELS = {
      house: () => Structures.house(7, 4.2, 6, 1),
      shop: () => Structures.shop(8, 4.6, 6),
      watchtower: () => Structures.watchtower(2.6, 8),
      base: () => Structures.fortress(14, 7, 12, false),
      warehouse: () => Structures.house(9, 5.4, 7, 3),
      factory: () => Structures.fortress(16, 8, 14, false),
      hospital: () => Structures.house(8, 5, 7, 5),
      police: () => Structures.house(8, 5.2, 7, 7),
      bunker: () => Structures.fortress(10, 5, 9, true),
      default: () => Structures.house(6, 3.8, 5, 9)
    };

    for (const b of this.world.buildings) {
      const factory = BUILDING_MODELS[b.kind] || BUILDING_MODELS.default;
      const model = factory();
      const pos = { x: b.x * WORLD_SCALE, z: b.y * WORLD_SCALE };
      const y = this.terrain.heightAt3D(pos.x, pos.z);
      model.position.set(pos.x, y, pos.z);
      // Тот же угол, что и у коллизии здания (см. world.js: addBuilding → angle)
      model.rotation.y = (typeof b.angle === 'number') ? b.angle : rnd(b.x, 3) * TAU;
      model.castShadow = true;
      model.receiveShadow = true;
      // Тени — только у корпуса здания: мелкие детали (окна, вывески, трубы)
      // во втором проходе не нужны и удваивали нагрузку на кадр.
      model.traverse(o => { if (o.isMesh) { o.receiveShadow = true; o.castShadow = false; } });
      model.userData.baseCastShadow = true;
      // Только корпус здания: первый крупный меш даёт читаемую тень,
      // остальные детали во втором проходе не нужны.
      let first = true;
      model.traverse(o => {
        if (!o.isMesh) return;
        if (first && o.geometry?.attributes?.position) { o.castShadow = true; first = false; }
      });
      // Внутренние источники света вырезаем: свет окон ставим отдельно и по бюджету
      stripDecorLights(model);
      model.userData.buildingId = b.id;
      model.userData.building = b;
      model.userData.radius = Math.max(b.colW || 120, b.colH || 120) * WORLD_SCALE * 0.5;
      model.userData.kind = b.kind;
      this.group.add(model);
      this.buildingMeshes.push(model);

      // Свет из окон ночью
      // Свет окон: many-lights дорого, поэтому включаем только ближайшие
      // (см. _updateLights) — остальные лампы остаются с intensity 0.
      // Сами источники света создаёт пул (_initLightPool): их ровно столько,
      // сколько помещается в бюджет качества. Здесь — только «гнездо».
      this.lampLights.push({ base: 0.9, nightOnly: true, x: pos.x, z: pos.z, y: y + 3.2, dist: 14, color: 0xffc46b });

      // Дым из трубы завода/дома (лампы-факелы)
      if (b.smokes) {
        this.dynamicProps.push({ type: 'smoke', x: b.x, y: b.y, height: 6, timer: 0 });
      }
    }
    // Табличка названия локации над зданием (спрайт с текстом).
    // На средних настройках и ниже не создаём — меньше draw calls и чище картинка.
    const labelLimit = this.quality === 'ultra' ? 20 : this.quality === 'high' ? 14 : 0;
    for (const b of this.world.buildings.slice(0, labelLimit)) {
      const sprite = this._makeLabelSprite(b.name || b.kind, 0x1a2230);
      if (!sprite) continue;
      const pos = { x: b.x * WORLD_SCALE, z: b.y * WORLD_SCALE };
      const y = this.terrain.heightAt3D(pos.x, pos.z);
      sprite.position.set(pos.x, y + 9.5, pos.z);
      sprite.scale.set(9, 2.1, 1);
      this.group.add(sprite);
      this.labelSprites = this.labelSprites || [];
      this.labelSprites.push(sprite);
    }
  }

  _makeLabelSprite(text, bg = 0x111826) {
    if (typeof document === 'undefined') return null;
    const cv = document.createElement('canvas');
    cv.width = 512; cv.height = 128;
    const ctx = cv.getContext('2d');
    if (!ctx) return null;                    // нет 2D-контекста (headless/лимит канвасов)
    ctx.fillStyle = `rgba(${(bg >> 16) & 255},${(bg >> 8) & 255},${bg & 255},0.78)`;
    ctx.beginPath();
    const r = 22;
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(4, 20, 504, 88, r);
    } else if (typeof ctx.rect === 'function') {
      ctx.rect(4, 20, 504, 88);
    } else {
      // Ручной скруглённый прямоугольник (старые браузеры и headless-среда)
      ctx.moveTo(4 + r, 20);
      ctx.lineTo(508 - r, 20);
      ctx.lineTo(508, 20 + r);
      ctx.lineTo(508, 108 - r);
      ctx.lineTo(508 - r, 108);
      ctx.lineTo(4 + r, 108);
      ctx.lineTo(4, 108 - r);
      ctx.lineTo(4, 20 + r);
      ctx.closePath();
    }
    ctx.fill();
    ctx.strokeStyle = 'rgba(180,200,230,0.55)';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.font = 'bold 44px system-ui, sans-serif';
    ctx.fillStyle = '#e8eef8';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const t = text.length > 26 ? text.slice(0, 25) + '…' : text;
    ctx.fillText(t, 256, 66);
    const tex = new THREE.CanvasTexture(cv);
    tex.needsUpdate = true;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
    return new THREE.Sprite(mat);
  }

  // ── Костры и лагеря ─────────────────────────────────────────────────────
  // ── OPEN WORLD: руины, достопримечательности, пещеры ───────────────────
  // Модели строятся только для мест в радиусе загрузки и с собственным LOD:
  // при движении далёкие достопримечательности не создаются вовсе, поэтому
  // расширение мира не увеличивает число draw call на кадр.
  _buildLandmarks() {
    const w = this.world;
    this.landmarkGroup = new THREE.Group();
    this.landmarkGroup.name = 'landmarks';
    this.group.add(this.landmarkGroup);
    this.landmarkMeshes = new Map();     // id -> { model, x, z, radius }
    const list = [...(w.landmarks || []), ...(w.caves || [])];
    for (const lm of list) {
      const x = lm.x * WORLD_SCALE, z = lm.y * WORLD_SCALE;
      this.landmarkMeshes.set(lm.id, {
        data: lm, x, z,
        radius: (lm.radius || 90) * WORLD_SCALE,
        model: null,
        built: false
      });
      // Индексируем в ячейки — чтобы при движении не перебирать весь мир
      const key = `${Math.floor(lm.x / this.cellSize)},${Math.floor(lm.y / this.cellSize)}`;
      if (!this.cells.has(key)) this.cells.set(key, { props: [], nodes: [], buildings: [], chests: [], campfires: [], landmarks: [], fields: [] });
      const cell = this.cells.get(key);
      if (!cell.landmarks) cell.landmarks = [];
      cell.landmarks.push(lm);
    }
    this.maxLandmarkModels = this.quality === 'low' ? 6 : this.quality === 'medium' ? 10 : 16;
    this._landmarkCursor = 0;
  }

  _buildFields() {
    const w = this.world;
    this.fieldGroup = new THREE.Group();
    this.fieldGroup.name = 'fields';
    this.group.add(this.fieldGroup);
    this.fieldGrass = new Map();
    // Трава строится лениво: при первом приближении к полю (см. _syncFields)
    for (const f of (w.fields || [])) this.fieldGrass.set(f.id, { data: f, mesh: null });
    this._fieldCheckTimer = 0;
  }

  // Ленивое создание моделей достопримечательностей рядом с игроком
  _syncLandmarks(playerPos) {
    if (!this.landmarkMeshes || !this.landmarkMeshes.size) return;
    const px = playerPos.x, pz = playerPos.z;
    const MAXD = this.quality === 'low' ? 62 : this.quality === 'medium' ? 78 : 92;
    const MAXD2 = MAXD * MAXD;
    let active = 0;
    for (const item of this.landmarkMeshes.values()) {
      const dx = item.x - px, dz = item.z - pz;
      const d2 = dx * dx + dz * dz;
      if (d2 > MAXD2) {
        if (item.model && d2 > (MAXD + 12) * (MAXD + 12)) {
          // Выгружаем: вне зоны видимости модель не нужна
          this.landmarkGroup.remove(item.model);
          this._disposeDeep(item.model);
          item.model = null;
          item.built = false;
        }
        continue;
      }
      if (active >= this.maxLandmarkModels && !item.model) continue;
      if (!item.model) {
        const data = item.data.type === 'cave_ref' ? item.data : item.data;
        const model = buildLandmarkModel({ ...data, kind: data.kind || (item.data.type === 'hidden_cache' ? 'cache' : 'ruin') });
        if (item.data.name && item.data.type === 'ruin') {
          // Руины подписываем: игрок должен видеть, что это точка интереса.
          // Спрайт может не создаться (нет 2D-канваса / лимит канвасов на
          // мобильном) — тогда просто пропускаем подпись, а не падаем.
          const label = this._makeLabelSprite(item.data.name.slice(0, 22), 0x1b2430);
          if (label) {
            label.position.set(item.x, this.terrain.heightAt3D(item.x, item.z) + 5.2, item.z);
            label.scale.multiplyScalar(0.9);
            model.add(label);
          }
        }
        model.position.set(item.x, this.terrain.heightAt3D(item.x, item.z), item.z);
        model.rotation.y = item.data.angle || 0;
        this.landmarkGroup.add(model);
        item.model = model;
        item.built = true;
      } else {
        // Анимация огней и порталов — только у ближних объектов
        const ud = item.model.userData;
        if (ud.flames) {
          const t = (this._landmarkTime || 0) * 6;
          ud.flames.forEach((f, i) => {
            const k = 0.85 + Math.sin(t + i * 1.7) * 0.2;
            f.scale.set(k, 0.9 + Math.sin(t * 1.3 + i) * 0.3, k);
          });
        }
      }
      active++;
    }
    this._landmarkTime = (this._landmarkTime || 0) + 0.016;
  }

  // Трава поля включается при входе и выключается при уходе
  _syncFields(playerPos) {
    if (!this.fieldGrass || !this.fieldGrass.size) return;
    const px = playerPos.x, pz = playerPos.z;
    for (const item of this.fieldGrass.values()) {
      const f = item.data;
      const dx = f.x * WORLD_SCALE - px, dz = f.y * WORLD_SCALE - pz;
      const r = f.radius * WORLD_SCALE + 30;
      const inside = dx * dx + dz * dz < r * r;
      if (inside && !item.mesh) {
        const mesh = buildFieldGrass(f, this.terrain, this.quality);
        this.fieldGroup.add(mesh);
        item.mesh = mesh;
      } else if (!inside && item.mesh) {
        this.fieldGroup.remove(item.mesh);
        item.mesh.geometry?.dispose?.();
        item.mesh.material?.dispose?.();
        item.mesh = null;
      }
    }
  }

  _disposeDeep(obj) {
    obj.traverse?.((o) => {
      if (o.isMesh) {
        o.geometry?.dispose?.();
        if (Array.isArray(o.material)) o.material.forEach(m => m.dispose?.());
        else o.material?.dispose?.();
      }
    });
  }

  _buildCampfires() {
    const fires = this.campfires || [];
    for (const c of fires) {
      const model = Structures.campfire();
      const pos = { x: c.x * WORLD_SCALE, z: c.y * WORLD_SCALE };
      const y = this.terrain.heightAt3D(pos.x, pos.z);
      model.position.set(pos.x, y, pos.z);
      stripDecorLights(model);
      this.group.add(model);
      // Источник света выдаст пул; огню нужна только его позиция
      this.dynamicProps.push({ type: 'fire', x: c.x, y: c.y, model, baseIntensity: 2.2, phase: Math.random() * 10, phaseSeed: Math.random() * 100, lightY: y + 1.1 });
      // Палатка рядом
      if (Math.random() < 0.7) {
        const tent = Structures.tent();
        tent.position.set(pos.x + 2.4, this.terrain.heightAt3D(pos.x + 2.4, pos.z + 1.2), pos.z + 1.2);
        tent.rotation.y = Math.random() * TAU;
        this.group.add(tent);
      }
    }
  }

  // ── Транспорт ───────────────────────────────────────────────────────────
  _buildVehicles() {
    const meshes = new Map();
    for (const veh of this.world.vehicles) {
      const kind = veh.kind || 'car';
      let model;
      if (kind === 'bike' || kind === 'motorcycle') model = Vehicles3D.bike();
      else if (kind === 'quad') model = Vehicles3D.quad();
      else if (kind === 'buggy') model = Vehicles3D.buggy();
      else if (kind === 'speedboat') model = Vehicles3D.speedboat();
      else if (kind === 'boat') model = Vehicles3D.speedboat();
      else model = Vehicles3D.car(kind, {});
      const pos = { x: veh.x * WORLD_SCALE, z: veh.y * WORLD_SCALE };
      let y = this.terrain.heightAt3D(pos.x, pos.z);
      // Катер держится на поверхности воды (плоскость воды в TerrainManager на y=0.05),
      // а не на дне водоёма — иначе модель уходит под воду.
      if (veh.kind === 'speedboat' || veh.kind === 'boat') {
        y = Math.max(y, 0.06);
      }
      model.position.set(pos.x, y + 0.1, pos.z);
      model.rotation.y = veh.angle || 0;
      model.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      stripDecorLights(model);
      // У машин тень нужна только корпусу (второй проход дорогой)
      model.traverse(o => { if (o.isMesh && o.geometry?.type !== 'BoxGeometry') o.castShadow = false; });
      model.userData.vehicleId = veh.id;
      this.group.add(model);
      meshes.set(veh.id, model);
      // Фары: «гнездо» для пула источников — включаются только ночью и рядом
      this.lampLights.push({ base: 0.7, nightOnly: true, x: pos.x, z: pos.z, y: y + 0.9, dist: 10, color: 0xfff0c0 });
    }
    this.vehicleMeshes = meshes;
  }

  // ── Сундуки ─────────────────────────────────────────────────────────────
  _buildChests() {
    this.chestMeshes = new Map();
    const chests = this.world.chests || [];
    for (const c of chests) {
      const g = new THREE.Group();
      const wood = createMaterial('bark', { repeat: 1 });
      const iron = createMaterial('metal', { repeat: 1 });
      const box = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.75, 0.8), wood);
      box.position.y = 0.38;
      box.castShadow = true;
      g.add(box);
      const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 1.15, 10, 1, false, 0, Math.PI), wood);
      lid.rotation.z = Math.PI / 2;
      lid.position.y = 0.75;
      lid.castShadow = true;
      g.add(lid);
      for (const z of [-0.42, 0.42]) {
        const band = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.78, 0.05), iron);
        band.position.set(0, 0.38, z);
        g.add(band);
      }
      const lock = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.2, 0.08), iron);
      lock.position.set(0, 0.55, 0.44);
      g.add(lock);
      stripDecorLights(g);

      const pos = { x: c.x * WORLD_SCALE, z: c.y * WORLD_SCALE };
      const y = this.terrain.heightAt3D(pos.x, pos.z);
      // Свечение сундука — «гнездо» для пула
      this.lampLights.push({ base: c.looted ? 0 : 0.9, nightOnly: false, x: pos.x, z: pos.z, y: y + 0.9, dist: 6, color: c.cursed ? 0xa855f7 : 0xffc46b });
      g.position.set(pos.x, y, pos.z);
      g.rotation.y = Math.random() * TAU;
      g.userData.chest = c;
      this.group.add(g);
      this.chestMeshes.set(c.id, g);
    }
  }

  // ── Бюджет источников света ─────────────────────────────────────────────
  // three.js считает ВСЕ источники для каждого материала: 100+ ламп в сцене
  // роняли FPS до 10. Держим включёнными только ближайшие к герою.
  // Источники света и перекомпиляция шейдеров.
  //
  // Каждый PointLight в сцене — это +1 к массиву точечных источников во всех
  // материалах. Их количество входит в ключ программы шейдера: когда набор
  // «горящих» ламп меняется, three.js пересобирает шейдеры для всех материалов
  // в кадре — это заметный рывок. Поэтому раньше лампы просто гасились
  // (intensity 0), но оставались в сцене: 85 источников висели на каждом
  // материале мира постоянно.
  //
  // Теперь лампы включаются/выключаются как объекты сцены (light.visible), а не
  // только по яркости, поэтому в шейдер попадают лишь реально горящие. Порог
  // переключения — с запасом (гистерезис) и не чаще раза в 0.2 с: набор
  // меняется редко и предсказуемо, компиляция не случается в бою.
  _updateLights(lightFactor, playerPos) {
    // Переназначение пула — не чаще 5 раз в секунду. Состав источников в сцене
    // при этом не меняется (он фиксирован), меняются только позиции и яркость,
    // поэтому перекомпиляции шейдеров не происходит.
    this._lightTimer = (this._lightTimer ?? 0) - 1 / 60;
    if (this._lightTimer <= 0) {
      this._lightTimer = 0.2;
      this._assignLightPool(playerPos, lightFactor);
    }
    // Мерцание костров — на слотах пула, огонь остаётся живым каждый кадр
    const phase = performance.now() * 0.001;
    for (const slot of this.lightPool) {
      if (slot.kind !== 'fire' || !slot.light.visible || !slot.target) continue;
      const f = slot.target;
      const flicker = 1 + Math.sin(phase * 7 + (f.phaseSeed ?? 0)) * 0.16
        + Math.sin(phase * 18.9 + (f.phaseSeed ?? 0)) * 0.1;
      slot.light.intensity = f.baseIntensity * flicker * (0.7 + lightFactor * 0.5);
    }
    return (this._litLamps || 0) + (this._litFires || 0);
  }

  // ── Обновление: огонь, свет, дальность отрисовки, погода ─────────────────
  update(dt, playerPos, timeOfDay, quality) {
    const night = timeOfDay < 0.22 || timeOfDay > 0.78;
    const dusk = (timeOfDay > 0.68 && timeOfDay <= 0.78) || (timeOfDay >= 0.22 && timeOfDay < 0.30);
    const lightFactor = night ? 1 : dusk ? 0.55 : 0;

    // Ближайшие источники света (раз в кадр — дёшево: только сравнение координат)
    this._updateLights(lightFactor, playerPos);

    // OPEN WORLD: достопримечательности и трава полей — по дистанции
    this._syncLandmarks(playerPos);
    this._fieldCheckTimer += dt;
    if (this._fieldCheckTimer > 0.25) {
      this._fieldCheckTimer = 0;
      this._syncFields(playerPos);
    }

    // Костры: мерцание + искры
    for (const d of this.dynamicProps) {
      if (d.type === 'fire') {
        d.phase += dt * 7;
        if (d.model) {
          const flames = d.model.userData.flames;
          if (flames) {
            for (let i = 0; i < flames.length; i++) {
              const f = flames[i];
              const s = 0.85 + Math.sin(d.phase * 1.3 + i * 2.1) * 0.25;
              f.scale.set(s, 0.9 + Math.sin(d.phase + i) * 0.3, s);
            }
          }
        }
      }
    }

    // Дальность отрисовки инстансов: отсекаем далёкие секции
    const px = playerPos.x, pz = playerPos.z;
    const _tmpMat = this._tmpMat || (this._tmpMat = new THREE.Matrix4());
    for (const inst of this.instanced) {
      const maxD = inst.opts.maxRenderDist || 0;
      if (!maxD) continue;
      // Батч нарезан по ячейкам (40 м), поэтому достаточно проверить его центр:
      // раньше перебирали до 400 объектов на каждый батч каждый кадр.
      const count = inst.mesh.count || 0;
      inst.mesh.getMatrixAt(Math.floor(count / 2), _tmpMat);
      const dx = _tmpMat.elements[12] - px;
      const dz = _tmpMat.elements[14] - pz;
      const d2 = dx * dx + dz * dz;
      inst.mesh.visible = d2 < maxD * maxD;
      // LOD: дальние батчи переходят на упрощённую геометрию. Обе версии
      // лежат в памяти (это десятки килобайт), переключение — подмена ссылки.
      const lodGeo = inst.mesh.userData.lodGeometry;
      if (lodGeo) {
        const near = inst.mesh.userData.lodNear || 55;
        const wantGeo = d2 > near * near ? lodGeo : inst.mesh.userData.lodHighGeometry;
        if (wantGeo && inst.mesh.geometry !== wantGeo) inst.mesh.geometry = wantGeo;
      }
    }
  }

  // Поиск здания под курсором/рядом с героем (для взаимодействия)
  findBuildingNear(x, y, radius = 140) {
    let best = null, bestD = radius * radius;
    for (const b of this.world.buildings) {
      const dx = b.x - x, dy = b.y - y;
      const d = dx * dx + dy * dy;
      if (d < bestD) { bestD = d; best = b; }
    }
    return best;
  }

  // Тени: рендерятся вторым проходом, поэтому их получают только близкие
  // и крупные объекты. Иначе 1600+ объектов удваивали нагрузку на кадр.
  cullShadows(heroPos, radius = 60) {
    if (!heroPos) return 0;
    let changed = 0;
    const r2 = radius * radius;
    // За пределами радиуса теней вообще нет — второй проход по ним не нужен
    for (const mesh of this.buildingMeshes || []) {
      const dx = mesh.position.x - heroPos.x;
      const dz = mesh.position.z - heroPos.z;
      const want = (dx * dx + dz * dz) < r2;
      if (mesh.castShadow !== want) { mesh.castShadow = want; changed++; }
    }
    for (const [, mesh] of this.vehicleMeshes || new Map()) {
      const dx = mesh.position.x - heroPos.x;
      const dz = mesh.position.z - heroPos.z;
      const want = (dx * dx + dz * dz) < r2;
      if (mesh.castShadow !== want) { mesh.castShadow = want; changed++; }
    }
    // Растительность: камни в тени не нужны, деревья — только на среднем и выше
    const foliageShadows = radius > 20;
    // Тени растительности — только у ближних ячеек (иначе тень от леса за
    // горизонтом всё равно не видна, но второй проход по ней выполняется)
    const foliageR2 = (radius * 0.75) * (radius * 0.75);
    const m4 = new THREE.Matrix4();
    for (const inst of this.instanced || []) {
      let want = false;
      if (foliageShadows && inst.opts?.castShadow) {
        // Ячейка небольшая (40 м) — достаточно первого инстанса как центра батча
        const count = inst.mesh.count || 0;
        inst.mesh.getMatrixAt(Math.floor(count / 2), m4);
        const dx = m4.elements[12] - heroPos.x;
        const dz = m4.elements[14] - heroPos.z;
        want = (dx * dx + dz * dz) < foliageR2;
      }
      if (inst.mesh.castShadow !== want) { inst.mesh.castShadow = want; changed++; }
    }
    return changed;
  }

  dispose() {
    this.group.traverse(o => {
      if (o.isMesh || o.isInstancedMesh) {
        o.geometry?.dispose?.();
        // Материалы общие (кэш materials.js): их нельзя диспозить по одному,
        // иначе следующие чанки/миры останутся с «мёртвыми» текстурами.
        if (o.userData && o.userData.ownMaterial && o.material) {
          if (Array.isArray(o.material)) o.material.forEach(m => m.dispose?.());
          else o.material.dispose?.();
        }
      }
    });
    this.scene.remove(this.group);
  }
}
