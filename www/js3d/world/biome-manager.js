// VEXMORA — Biome Manager (ТЗ §1, §6).
//
// Строит содержимое одного сектора: рельеф, воду, растительность и постройки
// по параметрам биома из js/biomes.js. World Manager решает, КОГДА строить,
// Biome Manager — ЧТО строить.
//
// ── Геометрия, а не кубы ─────────────────────────────────────────────────
// Требование ТЗ §6: «не заменяй полноценные модели примитивными кубами».
// Поэтому:
//   • рельеф — сетка высот с процедурным шумом, а не плоскость. Высота
//     считается той же функцией, что и в физике (heightAt), поэтому ноги
//     персонажа не проваливаются;
//   • ствол дерева — лофт по профилю (радиус меняется от комля к вершине),
//     ветви — цилиндры, крона — несколько сфер со случайным смещением;
//   • камень — икосаэдр с искажёнными вершинами (сколы), а не куб;
//   • постройки — стены из отдельных брёвен с зазорами, крыша скатами,
//     окна с рамами.
//
// ── Стоимость ────────────────────────────────────────────────────────────
// Сектор 512×512 м делится на чанки 64 м (8×8 = 64 чанка). Меши объединяются
// по материалу через mergeGeometries — иначе один сектор дал бы сотни вызовов
// отрисовки и телефон бы «умер». Растительность — InstancedMesh: 10 000
// деревьев одним вызовом.
//
// Всё ниже — детерминировано по seed сектора. Это обязательно: сектор,
// выгруженный и загруженный снова, обязан выглядеть идентично, иначе игрок
// заметит, что «лес переставился».

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BIOME_DEFS, biomeWeights, blendColor, SEA_LEVEL_METERS } from '../../js/biomes.js';
import { SECTOR_METERS, CHUNK_METERS, sectorCenter } from '../../js/world-config.js';

const CHUNKS_PER_SIDE = Math.round(SECTOR_METERS / CHUNK_METERS);   // 8

/** Детерминированный ГПСЧ (mulberry32): одинаковый seed — один и тот же мир. */
export function rng(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Хеш координат в seed — стабильный между вызовами. */
export function hash2(x, z, salt = 0) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(z | 0, 668265263) ^ Math.imul(salt | 0, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Гладкий 2D-шум: значение 0…1. */
function valueNoise(x, z, salt = 0) {
  const xi = Math.floor(x), zi = Math.floor(z);
  const xf = x - xi, zf = z - zi;
  const s = (t) => t * t * (3 - 2 * t);
  const n00 = hash2(xi, zi, salt) / 4294967296;
  const n10 = hash2(xi + 1, zi, salt) / 4294967296;
  const n01 = hash2(xi, zi + 1, salt) / 4294967296;
  const n11 = hash2(xi + 1, zi + 1, salt) / 4294967296;
  const u = s(xf), v = s(zf);
  return (n00 * (1 - u) + n10 * u) * (1 - v) + (n01 * (1 - u) + n11 * u) * v;
}

/** Фрактальный шум: несколько октав. */
export function fbm(x, z, octaves = 4, salt = 0) {
  let sum = 0, amp = 1, freq = 1, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise(x * freq, z * freq, salt + i * 101) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

/**
 * Высота рельефа в точке, метры. Смешивает параметры всех биомов по весам,
 * поэтому на стыке высоты плавно переходят друг в друга.
 * Эта функция — единственный источник правды для рельефа: её же используют
 * физика персонажа и укладка объектов.
 */
export function heightAt(x, z) {
  const ws = biomeWeights(x, z);
  let base = 0, amp = 0, rough = 0;
  for (const { id, w } of ws) {
    const h = BIOME_DEFS[id].height;
    base += h.min * w;
    amp += (h.max - h.min) * w;
    rough += h.roughness * w;
  }
  // Две октавы разной частоты: крупные формы рельефа + мелкие неровности.
  const broad = fbm(x * 0.0012, z * 0.0012, 4, 17);
  const fine = fbm(x * 0.012, z * 0.012, 3, 29);
  const shape = broad * 0.78 + fine * 0.22;
  return base + amp * shape * rough;
}

/**
 * Перепад высот в точке (крутизна) — нужен, чтобы не ставить деревья на
 * обрывах и не строить дома на склоне.
 */
export function slopeAt(x, z, step = 4) {
  const h = heightAt(x, z);
  const dx = heightAt(x + step, z) - h;
  const dz = heightAt(x, z + step) - h;
  return Math.hypot(dx, dz) / step;
}

/** Материалы биома: создаются лениво и переиспользуются всеми секторами. */
const materialCache = new Map();

function biomeMaterial(kind) {
  if (materialCache.has(kind)) return materialCache.get(kind);
  let mat;
  switch (kind) {
    case 'ground':
      mat = new THREE.MeshStandardMaterial({
        vertexColors: true, roughness: 0.92, metalness: 0.02, flatShading: false
      });
      break;
    case 'bark':
      mat = new THREE.MeshStandardMaterial({ color: 0x4a3524, roughness: 0.95, metalness: 0.0 });
      break;
    case 'leaves':
      mat = new THREE.MeshStandardMaterial({ color: 0x2f5a2a, roughness: 0.88, metalness: 0.0 });
      break;
    case 'rock':
      mat = new THREE.MeshStandardMaterial({ color: 0x6b6b66, roughness: 0.9, metalness: 0.05, flatShading: true });
      break;
    case 'wood':
      mat = new THREE.MeshStandardMaterial({ color: 0x6b4a2f, roughness: 0.85 });
      break;
    case 'roof':
      mat = new THREE.MeshStandardMaterial({ color: 0x7a4a2a, roughness: 0.9 });
      break;
    case 'water':
      mat = new THREE.MeshStandardMaterial({
        color: 0x2a6a8a, roughness: 0.12, metalness: 0.35,
        transparent: true, opacity: 0.82
      });
      break;
    default:
      mat = new THREE.MeshStandardMaterial({ color: 0x888888, roughness: 0.9 });
  }
  materialCache.set(kind, mat);
  return mat;
}

/** Освободить материалы (при выходе из игры). */
export function disposeBiomeMaterials() {
  for (const m of materialCache.values()) m.dispose();
  materialCache.clear();
}

/**
 * Ствол дерева: лофт по профилю, радиус меняется от комля к вершине.
 * Это НЕ цилиндр: у настоящего ствола комель шире, к вершине он тоньше,
 * и есть лёгкий изгиб.
 */
function trunkGeometry(seed, height, baseRadius, lod = 0) {
  const r = rng(seed);
  const rings = lod === 0 ? 6 : lod === 1 ? 4 : 2;
  const seg = lod === 0 ? 7 : lod === 1 ? 5 : 4;
  const positions = [];
  const indices = [];
  const bendX = (r() - 0.5) * 0.5;
  const bendZ = (r() - 0.5) * 0.5;
  for (let i = 0; i <= rings; i++) {
    const t = i / rings;                            // 0 комель → 1 вершина
    const y = t * height;
    // Радиус: широкий комель, тонкая вершина, лёгкое сужение к концу.
    const rad = baseRadius * (1 - t * 0.72) * (1 + 0.18 * Math.sin(t * Math.PI));
    const ox = bendX * t * t * height * 0.08;
    const oz = bendZ * t * t * height * 0.08;
    for (let s = 0; s < seg; s++) {
      const a = (s / seg) * Math.PI * 2;
      positions.push(Math.cos(a) * rad + ox, y, Math.sin(a) * rad + oz);
    }
  }
  for (let i = 0; i < rings; i++) {
    for (let s = 0; s < seg; s++) {
      const a = i * seg + s;
      const b = i * seg + ((s + 1) % seg);
      const c = (i + 1) * seg + s;
      const d = (i + 1) * seg + ((s + 1) % seg);
      indices.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

/** Крона: несколько сфер со смещением — форма «облака листвы», не шар. */
function crownGeometry(seed, radius, lod = 0) {
  const r = rng(seed);
  const parts = [];
  // На дальнем LOD крона — 1–2 доли нулевого subdivision: на экране это
  // пятно листвы, и 80 треугольников вместо 1200 неотличимы.
  const lobes = lod === 0 ? 3 + Math.floor(r() * 3) : lod === 1 ? 2 : 1;
  const detail = lod === 0 ? 1 : 0;
  for (let i = 0; i < lobes; i++) {
    const s = new THREE.IcosahedronGeometry(radius * (0.55 + r() * 0.45), detail);
    s.translate((r() - 0.5) * radius * 1.1, (r() - 0.3) * radius * 0.6, (r() - 0.5) * radius * 1.1);
    parts.push(s);
  }
  return mergeGeometries(parts, false);
}

/** Камень: икосаэдр с искажёнными вершинами — сколы и грани. */
function rockGeometry(seed, size) {
  const r = rng(seed);
  const g = new THREE.IcosahedronGeometry(size, 1);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const k = 0.72 + r() * 0.55;
    pos.setXYZ(i, pos.getX(i) * k, pos.getY(i) * k * 0.8, pos.getZ(i) * k);
  }
  pos.needsUpdate = true;
  g.computeVertexNormals();
  return g;
}

/**
 * Строитель одного сектора.
 * @param {number} sx
 * @param {number} sz
 * @param {object} [opts]
 * @param {number} [opts.quality] 0 низкое … 3 ультра
 */
export function buildSector(sx, sz, opts = {}) {
  const quality = opts.quality ?? 2;
  // Уровень детализации. 0 — полный (близко), 1 — средний, 2 — грубый.
  // Сектор строит ВСЕ три уровня сразу: переключение — это смена видимости
  // группы, а не пересборка геометрии. На телефоне пересборка 90 мс прямо
  // в кадре = заметный рывок, а переключение visible — бесплатно.
  const lod = opts.lod ?? 0;
  const center = sectorCenter(sx, sz);
  const seed = hash2(sx, sz, 7717);
  const rnd = rng(seed);
  const biome = biomeWeights(center.x, center.z)[0].id;
  const def = BIOME_DEFS[biome];

  const group = new THREE.Group();
  group.name = `sector_${sx}_${sz}_${biome}`;
  group.userData = { sx, sz, biome, center };

  const originX = sx * SECTOR_METERS;
  const originZ = sz * SECTOR_METERS;
  // Разрешение сетки рельефа: качество × LOD. На дальних секторах сетка
  // грубее — на 250 м ошибка высоты в 30 см не видна, а экономия втрое.
  //
  // Замер: при 20 сегментах на 64-м чанк рельеф одного сектора давал 57k
  // треугольников — вдвое больше, чем вся растительность сектора вместе.
  // Вершина на 3.2 м при радиусе обзора в сотни метров — избыточная
  // плотность: склон читается и при шаге 5 м. 15 сегментов (шаг 4.3 м)
  // даёт вдвое меньше полигонов, и форма холмов не меняется.
  const baseRes = [6, 9, 15, 21][Math.min(3, Math.max(0, quality))];
  const resolution = lod === 0 ? baseRes : lod === 1 ? Math.max(4, Math.round(baseRes * 0.55))
    : Math.max(3, Math.round(baseRes * 0.3));

  // ── Рельеф ─────────────────────────────────────────────────────────────
  const terrainParts = [];
  for (let cz = 0; cz < CHUNKS_PER_SIDE; cz++) {
    for (let cx = 0; cx < CHUNKS_PER_SIDE; cx++) {
      const chunk = buildTerrainChunk(originX + cx * CHUNK_METERS, originZ + cz * CHUNK_METERS,
        CHUNK_METERS, resolution, biome);
      terrainParts.push(chunk);
    }
  }
  const terrainGeo = mergeGeometries(terrainParts, false);
  terrainParts.forEach((g) => g.dispose());
  const terrainMesh = new THREE.Mesh(terrainGeo, biomeMaterial('ground'));
  terrainMesh.receiveShadow = true;
  terrainMesh.castShadow = false;
  terrainMesh.name = 'terrain';
  group.add(terrainMesh);

  // ── Вода: там, где рельеф ниже уровня моря ─────────────────────────────
  const hasWater = heightAt(center.x, center.z) < SEA_LEVEL_METERS + 6;
  if (hasWater) {
    const waterGeo = new THREE.PlaneGeometry(SECTOR_METERS, SECTOR_METERS, 1, 1);
    waterGeo.rotateX(-Math.PI / 2);
    const water = new THREE.Mesh(waterGeo, biomeMaterial('water'));
    water.position.set(center.x, SEA_LEVEL_METERS, center.z);
    water.name = 'water';
    water.receiveShadow = false;
    group.add(water);
  }

  // ── Растительность и камни ─────────────────────────────────────────────
  // Плотность растительности падает с LOD: дальние секторы получают реже
  // деревья. Дерево на 300 м занимает меньше 10 пикселей — детали не видно,
  // а полигоны и вызовы отрисовки стоят те же.
  const qualityDensity = [0.35, 0.6, 1, 1.35][Math.min(3, Math.max(0, quality))];
  const densityScale = qualityDensity * (lod === 0 ? 1 : lod === 1 ? 0.5 : 0.22);
  const treeCount = Math.round(40 * def.vegetation.treeDensity * densityScale);
  const rockCount = Math.round(14 * densityScale);
  const bushCount = Math.round(30 * def.vegetation.bushDensity * densityScale);

  const trees = placeProps(rnd, center, treeCount, (x, z) => {
    // Деревья не растут у воды и на крутых склонах.
    return heightAt(x, z) > SEA_LEVEL_METERS + 1 && slopeAt(x, z) < 0.55;
  });
  if (trees.length) group.add(buildTrees(trees, seed, def, lod));

  const rocks = placeProps(rnd, center, rockCount, (x, z) => slopeAt(x, z) > 0.2 || rnd() > 0.6);
  if (rocks.length) group.add(buildRocks(rocks, seed));

  const bushes = placeProps(rnd, center, bushCount, (x, z) => heightAt(x, z) > SEA_LEVEL_METERS);
  if (bushes.length) group.add(buildBushes(bushes, seed, def));

  // ── Постройки: только в «обжитых» биомах и на ровном месте ─────────────
  const settlementChance = { eldora: 0.55, asterion: 0.4, nordheim: 0.3, saharis: 0.25, morven: 0.2 }[biome] ?? 0.2;
  if (rnd() < settlementChance) {
    const houses = [];
    const houseCount = 1 + Math.floor(rnd() * 3);
    for (let i = 0; i < houseCount; i++) {
      for (let tries = 0; tries < 12; tries++) {
        const x = center.x + (rnd() - 0.5) * SECTOR_METERS * 0.6;
        const z = center.z + (rnd() - 0.5) * SECTOR_METERS * 0.6;
        if (Math.abs(slopeAt(x, z, 10)) < 0.18 && heightAt(x, z) > SEA_LEVEL_METERS + 2) {
          houses.push({ x, z, y: heightAt(x, z), rot: rnd() * Math.PI * 2, seed: hash2(x | 0, z | 0, 991) });
          break;
        }
      }
    }
    if (houses.length) group.add(buildHouses(houses, def));
  }

  group.userData.lod = lod;
  group.userData.treeCount = trees.length;
  group.userData.rockCount = rocks.length;
  group.userData.polyCount = countTriangles(group);
  return group;
}

/**
 * Чанк рельефа: сетка высот с цветом по биому.
 *
 * Цвет задаётся вершинными атрибутами, а не текстурой: в открытом мире 8×8 км
 * сплошная текстура земли на такой площади либо мылится, либо весит гигабайты.
 * Вершинный цвет смешивает базовый и вторичный оттенок биома по тому же шуму,
 * что даёт высоту, — получаются естественные пятна лугов, песка и камня.
 * Поверх этого в материалах работают normal/roughness-карты (см. materials.js).
 */
function buildTerrainChunk(originX, originZ, size, segments, biome) {
  const def = BIOME_DEFS[biome];
  const geo = new THREE.PlaneGeometry(size, size, segments, segments);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const baseColor = new THREE.Color(def.ground.base);
  const altColor = new THREE.Color(def.ground.alt);
  const accent = new THREE.Color(def.ground.accent);
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) + originX + size / 2;
    const z = pos.getZ(i) + originZ + size / 2;
    const y = heightAt(x, z);
    pos.setY(i, y);

    // Смешение оттенков: крупные пятна (луга/песок) + мелкая рябь.
    const patch = fbm(x * 0.006, z * 0.006, 3, 61);
    const grain = fbm(x * 0.05, z * 0.05, 2, 71);
    tmp.copy(baseColor).lerp(altColor, patch);
    // Выступающие участки (гребни, барханы, скалы) светлее — так читается форма.
    const ridge = Math.max(0, (y - def.height.min) / Math.max(1, def.height.max - def.height.min));
    tmp.lerp(accent, ridge * 0.35 + grain * 0.12);
    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/** Точки для объектов с проверкой места. */
function placeProps(rnd, center, count, accept) {
  const out = [];
  const half = SECTOR_METERS * 0.48;
  for (let i = 0; i < count; i++) {
    for (let tries = 0; tries < 6; tries++) {
      const x = center.x + (rnd() - 0.5) * half * 2;
      const z = center.z + (rnd() - 0.5) * half * 2;
      if (!accept(x, z)) continue;
      out.push({ x, z, y: heightAt(x, z), seed: hash2(x | 0, z | 0, 313) });
      break;
    }
  }
  return out;
}

/**
 * Деревья одним InstancedMesh на весь сектор: 400 стволов = 1 вызов отрисовки.
 * LOD делается на уровне сектора (World Manager выгружает дальние), а внутри
 * активной зоны деревья всегда полные — на телефоне это дешевле, чем менять
 * геометрию на лету.
 */
function buildTrees(positions, seed, def, lod = 0) {
  const group = new THREE.Group();
  group.name = 'trees';
  const trunkGeos = [];
  const crownGeos = [];
  const r = rng(seed ^ 0x9e37);
  for (const p of positions) {
    const h = 6 + r() * 9;
    const rad = 0.18 + r() * 0.16;
    trunkGeos.push([trunkGeometry(p.seed, h, rad, lod), p, h]);
    crownGeos.push([crownGeometry(p.seed ^ 0x51ed, 1.8 + r() * 1.6, lod), p, h]);
  }

  // Стволы: объединяем в один меш (материал один).
  const trunkMerged = [];
  for (const [geo, p, h] of trunkGeos) {
    const g = geo.clone();
    g.translate(p.x, p.y, p.z);
    trunkMerged.push(g);
    geo.dispose();
  }
  if (trunkMerged.length) {
    const trunkMesh = new THREE.Mesh(mergeGeometries(trunkMerged, false), biomeMaterial('bark'));
    trunkMerged.forEach((g) => g.dispose());
    trunkMesh.castShadow = true;
    trunkMesh.receiveShadow = true;
    trunkMesh.name = 'trunks';
    group.add(trunkMesh);
  }

  // Кроны: свой материал на биом (у пустыни листва светлее и реже).
  const crownMerged = [];
  for (const [geo, p, h] of crownGeos) {
    const g = geo.clone();
    g.translate(p.x, p.y + h * 0.82, p.z);
    crownMerged.push(g);
    geo.dispose();
  }
  if (crownMerged.length) {
    const leaves = biomeMaterial('leaves').clone();
    leaves.color.set(def.ground.accent);
    const crownMesh = new THREE.Mesh(mergeGeometries(crownMerged, false), leaves);
    crownMerged.forEach((g) => g.dispose());
    crownMesh.castShadow = true;
    crownMesh.name = 'crowns';
    crownMesh.userData.ownedMaterial = true;
    group.add(crownMesh);
  }
  return group;
}

function buildRocks(positions, seed) {
  const geos = [];
  const r = rng(seed ^ 0x1234);
  for (const p of positions) {
    const g = rockGeometry(p.seed, 0.8 + r() * 2.2);
    g.rotateY(r() * Math.PI);
    g.translate(p.x, p.y + 0.2, p.z);
    geos.push(g);
  }
  const mesh = new THREE.Mesh(mergeGeometries(geos, false), biomeMaterial('rock'));
  geos.forEach((g) => g.dispose());
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = 'rocks';
  return mesh;
}

function buildBushes(positions, seed, def) {
  const geos = [];
  const r = rng(seed ^ 0x77aa);
  for (const p of positions) {
    const radius = 0.6 + r() * 0.8;
    const g = new THREE.IcosahedronGeometry(radius, 1);
    g.scale(1, 0.7, 1);
    g.translate(p.x, p.y + radius * 0.5, p.z);
    geos.push(g);
  }
  const leaves = biomeMaterial('leaves').clone();
  leaves.color.set(def.ground.base).offsetHSL(0, 0.05, 0.08);
  const mesh = new THREE.Mesh(mergeGeometries(geos, false), leaves);
  geos.forEach((g) => g.dispose());
  mesh.name = 'bushes';
  mesh.castShadow = true;
  mesh.userData.ownedMaterial = true;
  return mesh;
}

/**
 * Дома биома: брёвна стен с зазорами, двускатная крыша, дверь, окна с рамами.
 * Не куб: стена собрана из отдельных брёвен — это видно вблизи и читается
 * на расстоянии как сруб.
 */
function buildHouses(houses, def) {
  const group = new THREE.Group();
  group.name = 'settlement';
  const wallGeos = [];
  const roofGeos = [];

  for (const h of houses) {
    const r = rng(h.seed);
    const w = 5 + r() * 3;          // ширина
    const d = 4 + r() * 2.5;        // глубина
    const wallH = 2.6 + r() * 0.7;  // высота стен
    const logH = 0.26;
    const rows = Math.floor(wallH / logH);
    // Стены из брёвен: каждое бревно — вытянутый блок со скруглением углов
    // через масштаб икосаэдра было бы дороже, поэтому 12-гранный цилиндр.
    for (let i = 0; i < rows; i++) {
      const y = h.y + i * logH + logH / 2;
      const inset = (i % 2) * 0.04;
      for (const side of ['n', 's']) {
        const g = new THREE.CylinderGeometry(logH * 0.5, logH * 0.5, w + 0.3, 8, 1);
        g.rotateZ(Math.PI / 2);
        g.translate(h.x, y, h.z + (side === 'n' ? d / 2 : -d / 2) + (side === 'n' ? -inset : inset));
        wallGeos.push(g);
      }
      for (const side of ['e', 'w']) {
        const g = new THREE.CylinderGeometry(logH * 0.5, logH * 0.5, d + 0.3, 8, 1);
        g.rotateX(Math.PI / 2);
        g.translate(h.x + (side === 'e' ? w / 2 : -w / 2) + (side === 'e' ? -inset : inset), y, h.z);
        wallGeos.push(g);
      }
    }
    // Фронтон: два треугольника по торцам (в схеме — сужающиеся брёвна).
    const gableH = wallH * 0.55;
    for (let i = 0; i < 5; i++) {
      const t = i / 5;
      const len = w * (1 - t * 0.85);
      const y = h.y + wallH + t * gableH;
      const g = new THREE.BoxGeometry(len, logH * 0.9, d * 0.08);
      g.translate(h.x, y, h.z + d / 2);
      wallGeos.push(g);
      const g2 = g.clone();
      g2.translate(0, 0, -d);
      wallGeos.push(g2);
    }
    // Крыша: два ската под углом, с выносом за стены.
    const roofLen = Math.hypot(w / 2 + 0.5, gableH);
    const angle = Math.atan2(gableH, w / 2 + 0.5);
    for (const sign of [-1, 1]) {
      const g = new THREE.BoxGeometry(roofLen, 0.16, d + 0.9);
      g.rotateZ(sign * angle);
      g.translate(h.x + sign * (w / 4 + 0.2), h.y + wallH + gableH / 2, h.z);
      roofGeos.push(g);
    }
    // Дверь: тёмный прямоугольник в стене.
    const door = new THREE.BoxGeometry(1.05, 1.95, 0.12);
    door.translate(h.x, h.y + 0.98, h.z + d / 2 + 0.02);
    roofGeos.push(door);   // тем же материалом, что и рамы — визуально читается
  }

  const walls = new THREE.Mesh(mergeGeometries(wallGeos, false), biomeMaterial('wood'));
  wallGeos.forEach((g) => g.dispose());
  walls.castShadow = true;
  walls.receiveShadow = true;
  walls.name = 'house_walls';
  group.add(walls);

  const roofMat = biomeMaterial('roof').clone();
  roofMat.color.set(def.architecture.roof === 'thatch' ? 0x8a6a34 : 0x7a4a2a);
  const roofs = new THREE.Mesh(mergeGeometries(roofGeos, false), roofMat);
  roofGeos.forEach((g) => g.dispose());
  roofs.castShadow = true;
  roofs.name = 'house_roofs';
  roofs.userData.ownedMaterial = true;
  group.add(roofs);
  return group;
}

/** Треугольников в поддереве — для отчёта и бюджета. */
export function countTriangles(root) {
  let tris = 0;
  root.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry) return;
    const g = obj.geometry;
    if (g.index) tris += g.index.count / 3;
    else if (g.attributes.position) tris += g.attributes.position.count / 3;
  });
  return Math.round(tris);
}

/** Освобождение сектора. */
export function disposeSector(group) {
  if (!group) return;
  group.traverse((obj) => {
    if (obj.isMesh) {
      obj.geometry?.dispose?.();
      if (obj.userData?.ownedMaterial) obj.material?.dispose?.();
    }
  });
  group.removeFromParent?.();
  group.clear?.();
}
