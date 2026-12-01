// VEXMORA — пять биомов открытого мира (ТЗ §1).
//
// Биом определяет: материалы земли, растительность, архитектуру, освещение,
// погоду, атмосферные звуки и уникальные объекты. Здесь — только ДАННЫЕ и
// чистая функция выбора биома по точке мира. Никакой геометрии: её строят
// World Manager и Biome Manager, читая отсюда параметры.
//
// ── Почему зоны, а не шум ────────────────────────────────────────────────
// 256 секторов по 512 м — это 8×8 км. Если выбирать биом шумом, на границе
// получается «рябь»: пиксели одного биома вкраплены в другой. Поэтому биомы
// заданы ЗОНАМИ вокруг опорных точек, а между зонами работает плавный переход
// (см. biomeWeights): в переходной полосе смешиваются цвета земли, плотность
// растительности и параметры погоды. Границы получаются естественными —
// как опушки леса, а не как разрез ножом.
//
// Раскладка 8×8 км, чтобы каждый биом занимал заметную часть мира:
//
// Лес Эльдоры в центре, снег на севере, пустыня на юго-западе, болото на
// западе и побережье на юго-востоке. Между ними остаются естественные
// переходные полосы — там смешиваются цвета, растительность и погода.
//
//        север (z = 0)
//   ┌──────────┬──────────┬──────────┐
//   │          │ НОРДХЕЙМ │          │
//   ├──────────┼──────────┼──────────┤
//   │  МОРВЕН  │ ЭЛЬДОРА  │          │
//   ├──────────┼──────────┼──────────┤
//   │  САХАРИС │          │ АСТЕРИОН │
//   └──────────┴──────────┴──────────┘
//        юг (z = 8192)

import { WORLD_METERS } from './world-config.js';

/**
 * Пять биомов. `center` — опорная точка в метрах, `radius` — радиус влияния.
 * Радиусы подобраны так, чтобы зоны перекрывались: перекрытие и есть переход.
 */
export const BIOME_DEFS = {
  eldora: {
    id: 'eldora',
    name: 'Эльдора',
    subtitle: 'Густые леса, реки, водопады и зелёные долины',
    center: { x: 3600, z: 3600 },
    radius: 2900,

    // Земля: базовый и вторичный цвет, материал поверхности, крутизна склонов
    ground: { base: '#2f4a26', alt: '#3d5c2e', surface: 'grass', accent: '#7fa855' },
    // Растительность: плотность на сектор и породы
    vegetation: {
      treeDensity: 1.0, bushDensity: 1.0, grassDensity: 1.0,
      species: ['oak', 'birch', 'pine', 'fern']
    },
    // Архитектура: стиль домов, материал стен и крыш
    architecture: { style: 'timber', wall: 'wood', roof: 'thatch', accent: 'stone' },
    // Освещение: цвет солнца днём, цвет тумана, плотность тумана
    lighting: { sun: '#fff4d6', fog: '#a8c4d4', fogDensity: 0.0055, ambient: '#8fb8d8' },
    // Погода: допустимые состояния и их веса
    weather: { clear: 0.55, rain: 0.25, fog: 0.15, storm: 0.05 },
    // Атмосферные звуки: набор петель (см. AudioManager)
    ambience: { day: 'forest_day', night: 'forest_night', wind: 0.35 },
    // Уникальные объекты окружения
    landmarks: ['waterfall', 'river_mill', 'elders_tree', 'stone_circle'],
    // Высота рельефа в метрах: мягкие холмы
    height: { min: 0, max: 85, roughness: 0.45 }
  },

  nordheim: {
    id: 'nordheim',
    name: 'Нордхейм',
    subtitle: 'Снежные горы, пещеры, ледники и горные поселения',
    center: { x: 2200, z: 6800 },
    radius: 2500,

    ground: { base: '#dfe8ef', alt: '#c8d4de', surface: 'snow', accent: '#8fa8bd' },
    vegetation: {
      treeDensity: 0.35, bushDensity: 0.25, grassDensity: 0.15,
      species: ['fir', 'dead_pine']
    },
    architecture: { style: 'nordic', wall: 'stone', roof: 'wood', accent: 'iron' },
    lighting: { sun: '#e8f0ff', fog: '#c8d8e8', fogDensity: 0.009, ambient: '#b0c8e0' },
    weather: { clear: 0.35, snow: 0.45, fog: 0.15, storm: 0.05 },
    ambience: { day: 'mountain_day', night: 'mountain_night', wind: 0.8 },
    landmarks: ['ice_cave', 'glacier', 'mountain_hall', 'frozen_lake'],
    height: { min: 40, max: 420, roughness: 1.15 }   // горы: высоко и круто
  },

  saharis: {
    id: 'saharis',
    name: 'Сахарис',
    subtitle: 'Пустыня, оазисы, древние руины и песчаные дюны',
    center: { x: 6900, z: 1700 },
    radius: 2600,

    ground: { base: '#c2a06a', alt: '#d4b47e', surface: 'sand', accent: '#8f7550' },
    vegetation: {
      treeDensity: 0.08, bushDensity: 0.12, grassDensity: 0.05,
      species: ['palm', 'dry_bush']
    },
    architecture: { style: 'desert', wall: 'stone', roof: 'clay', accent: 'gold' },
    lighting: { sun: '#ffe8b8', fog: '#e0c898', fogDensity: 0.0065, ambient: '#e8d0a0' },
    weather: { clear: 0.75, fog: 0.15, storm: 0.10 },   // песчаная буря вместо дождя
    ambience: { day: 'desert_day', night: 'desert_night', wind: 0.55 },
    landmarks: ['oasis', 'ruin_temple', 'dune_ridge', 'caravan_camp'],
    height: { min: 0, max: 55, roughness: 0.35 }        // барханы: низко и плавно
  },

  morven: {
    id: 'morven',
    name: 'Морвен',
    subtitle: 'Болота, туман, опасные топи и заброшенные поселения',
    center: { x: 2800, z: 1300 },
    radius: 3000,

    ground: { base: '#3a4232', alt: '#4a5240', surface: 'swamp', accent: '#5c6b48' },
    vegetation: {
      treeDensity: 0.6, bushDensity: 1.2, grassDensity: 1.3,
      species: ['willow', 'reed', 'mangrove', 'moss']
    },
    architecture: { style: 'ruined', wall: 'wood', roof: 'thatch', accent: 'stone' },
    lighting: { sun: '#d8e0c0', fog: '#8a9a7a', fogDensity: 0.014, ambient: '#90a080' },
    weather: { clear: 0.15, fog: 0.55, rain: 0.25, storm: 0.05 },
    ambience: { day: 'swamp_day', night: 'swamp_night', wind: 0.25 },
    landmarks: ['sunken_village', 'willow_grove', 'bog_fire', 'dead_temple'],
    height: { min: -8, max: 30, roughness: 0.25 }        // низина: часть под водой
  },

  asterion: {
    id: 'asterion',
    name: 'Астерион',
    subtitle: 'Побережье, порты, пляжи, скалы и острова',
    center: { x: 6800, z: 6600 },
    radius: 2500,

    ground: { base: '#c8b890', alt: '#a89870', surface: 'sand', accent: '#808878' },
    vegetation: {
      treeDensity: 0.4, bushDensity: 0.5, grassDensity: 0.7,
      species: ['palm', 'cypress', 'sea_grass']
    },
    architecture: { style: 'coastal', wall: 'stone', roof: 'clay', accent: 'wood' },
    lighting: { sun: '#fff0d0', fog: '#a8c0d0', fogDensity: 0.0075, ambient: '#90b0c8' },
    weather: { clear: 0.5, rain: 0.2, fog: 0.2, storm: 0.1 },
    ambience: { day: 'coast_day', night: 'coast_night', wind: 0.65 },
    landmarks: ['harbor', 'lighthouse', 'sea_cliffs', 'island_ruins'],
    height: { min: -12, max: 70, roughness: 0.6 }        // ниже уровня моря — бухты
  }
};

export const BIOME_IDS = Object.keys(BIOME_DEFS);

/** Уровень моря в метрах: ниже — вода. */
export const SEA_LEVEL_METERS = 2;

/**
 * Вклад каждого биома в точке (0…1), сумма нормируется к 1.
 * Именно так работают плавные переходы: в глубине биома вес = 1, на границе
 * два биома делят влияние. Никаких разрывов на стыке.
 *
 * @param {number} x метры
 * @param {number} z метры
 * @param {number} blendMeters ширина переходной полосы
 * @returns {Array<{id:string, w:number}>} отсортировано по убыванию веса
 */
export function biomeWeights(x, z, blendMeters = 600) {
  const out = [];
  for (const id of BIOME_IDS) {
    const b = BIOME_DEFS[id];
    const d = Math.hypot(x - b.center.x, z - b.center.z);
    // 1 внутри радиуса, линейно к 0 на границе +blend. Линейный спад, а не
    // ступень: на стыке биомов веса складываются и дают равные доли.
    const t = (b.radius + blendMeters - d) / blendMeters;
    const w = Math.max(0, Math.min(1, t));
    if (w > 0) out.push({ id, w });
  }
  // Если точка вне всех зон (углы мира) — берём ближайший биом целиком.
  if (!out.length) {
    let best = BIOME_IDS[0];
    let bestD = Infinity;
    for (const id of BIOME_IDS) {
      const b = BIOME_DEFS[id];
      const d = Math.hypot(x - b.center.x, z - b.center.z);
      if (d < bestD) { bestD = d; best = id; }
    }
    return [{ id: best, w: 1 }];
  }
  const sum = out.reduce((s, o) => s + o.w, 0);
  for (const o of out) o.w /= sum;
  out.sort((a, b) => b.w - a.w);
  return out;
}

/** Доминирующий биом в точке. */
export function biomeAt(x, z, blendMeters = 600) {
  return biomeWeights(x, z, blendMeters)[0].id;
}

/**
 * Смешанный параметр биома в точке: например, плотность деревьев на опушке —
 * среднее между лесом и пустошью. Используется растительностью и погодой.
 */
export function blendScalar(x, z, pick, blendMeters = 600) {
  const ws = biomeWeights(x, z, blendMeters);
  let v = 0;
  for (const { id, w } of ws) v += pick(BIOME_DEFS[id]) * w;
  return v;
}

/**
 * Смешанный цвет в точке. Возвращает hex-строку — так её понимают материалы.
 * Смешивание в sRGB, а не в линейном пространстве: для земли разница
 * незаметна, зато не нужен цветовой конвертер в hot-path генерации.
 */
export function blendColor(x, z, pick, blendMeters = 600) {
  const ws = biomeWeights(x, z, blendMeters);
  let r = 0, g = 0, b = 0;
  for (const { id, w } of ws) {
    const hex = pick(BIOME_DEFS[id]);
    const n = parseInt(hex.slice(1), 16);
    r += ((n >> 16) & 255) * w;
    g += ((n >> 8) & 255) * w;
    b += (n & 255) * w;
  }
  const to = (v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`;
}

/**
 * Биом по индексу сектора — для загрузчика: сектор целиком относится к
 * доминирующему в его центре биому. Так один сектор строится одним набором
 * правил, а плавность обеспечивается переходными секторами на границах.
 */
export function biomeOfSector(indexOrCenter) {
  const c = indexOrCenter;
  return biomeAt(c.x, c.z);
}

/** Проверка целостности данных: все пять биомов описаны полностью. */
export function validateBiomes() {
  const errors = [];
  for (const id of BIOME_IDS) {
    const b = BIOME_DEFS[id];
    for (const key of ['name', 'ground', 'vegetation', 'architecture',
      'lighting', 'weather', 'ambience', 'landmarks', 'height']) {
      if (!b[key]) errors.push(`${id}: нет секции ${key}`);
    }
    if (b.center.x < 0 || b.center.x > WORLD_METERS ||
        b.center.z < 0 || b.center.z > WORLD_METERS) {
      errors.push(`${id}: центр вне мира`);
    }
    const wSum = Object.values(b.weather).reduce((s, v) => s + v, 0);
    if (Math.abs(wSum - 1) > 0.01) errors.push(`${id}: веса погоды дают ${wSum.toFixed(2)}, а не 1`);
    if (!b.landmarks.length) errors.push(`${id}: нет уникальных объектов`);
  }
  return errors;
}
