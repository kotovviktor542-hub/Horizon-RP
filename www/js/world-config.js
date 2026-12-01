// VEXMORA — конфигурация открытого мира.
//
// Единый источник правды для размеров мира, секторов и биомов. Раньше размеры
// были размазаны по трём файлам (WORLD_CONFIG в data.js, MAP_CONFIG в mapgen.js,
// WORLD_SCALE в sky.js), и они расходились между собой: карта считала мир
// 800×800 м, а 3D-слой — те же числа в world-единицах 0.1 м.
//
// Здесь всё считается в МЕТРАХ и только в метрах. Перевод в world-единицы —
// ровно в одном месте (worldToUnits), чтобы никакая система не изобретала
// свой масштаб.
//
// ┌──────────────────────────────────────────────────────────────────────┐
// │ Мир 8 × 8 км = 16 × 16 секторов по 500 × 500 м = 256 секторов.       │
// │                                                                      │
// │ Сектор — единица загрузки и сохранения состояния.                    │
// │ Чанк рельефа — единица геометрии (64 м), всегда внутри одного сектора.│
// └──────────────────────────────────────────────────────────────────────┘

/** Размер мира в метрах (ТЗ: 8 × 8 км). */
export const WORLD_METERS = 8192;

/** Размер сектора в метрах (ТЗ: 500 × 500 м). */
export const SECTOR_METERS = 512;

/** Секторов по каждой оси: 8192 / 512 = 16. */
export const SECTORS_PER_AXIS = WORLD_METERS / SECTOR_METERS;   // 16

/** Всего секторов: 256. */
export const SECTOR_COUNT = SECTORS_PER_AXIS * SECTORS_PER_AXIS;

/** Чанк геометрии рельефа, метры. Делит сектор нацело: 512 / 64 = 8. */
export const CHUNK_METERS = 64;

/** 1 world-единица старого движка = 0.1 м. Оставлено для совместимости. */
export const WORLD_SCALE = 0.1;

/** world-единиц в метре — обратная величина. */
export const UNITS_PER_METER = 1 / WORLD_SCALE;                 // 10

/**
 * Радиус активной зоны вокруг игрока, метры.
 * 512 м = ровно один сектор в каждую сторону: на краю сектора игрок видит
 * соседние, и подгрузка начинается ДО того, как они появятся в кадре.
 */
export const ACTIVE_RADIUS_METERS = 512;

/**
 * Дальность тумана по умолчанию, метры. Дальше этого объекты не рисуются
 * даже если попали в активную зону — иначе на 8 км мире камера нарисует
 * десятки тысяч деревьев.
 */
export const VIEW_DISTANCE_METERS = 420;

/** Сколько секторов держим в кэше, не выгружая (память телефона). */
export const SECTOR_CACHE_LIMIT = 64;

/** Сектор, в котором точка. */
export function sectorOf(x, z) {
  return {
    sx: Math.max(0, Math.min(SECTORS_PER_AXIS - 1, Math.floor(x / SECTOR_METERS))),
    sz: Math.max(0, Math.min(SECTORS_PER_AXIS - 1, Math.floor(z / SECTOR_METERS)))
  };
}

/** Уникальный целочисленный ключ сектора (для Map без строк). */
export function sectorKey(sx, sz) {
  return sz * SECTORS_PER_AXIS + sx;
}

/** Разбор ключа обратно в координаты сектора. */
export function keyToSector(key) {
  return { sx: key % SECTORS_PER_AXIS, sz: Math.floor(key / SECTORS_PER_AXIS) };
}

/** Индекс сектора из мировых координат (метры). */
export function sectorIndexOf(x, z) {
  const s = sectorOf(x, z);
  return sectorKey(s.sx, s.sz);
}

/** Центр сектора в метрах. */
export function sectorCenter(sx, sz) {
  return {
    x: (sx + 0.5) * SECTOR_METERS,
    z: (sz + 0.5) * SECTOR_METERS
  };
}

/** Есть ли точка внутри мира. */
export function insideWorld(x, z) {
  return x >= 0 && z >= 0 && x < WORLD_METERS && z < WORLD_METERS;
}

/** Метры → world-единицы старого движка. */
export function worldToUnits(meters) {
  return meters * UNITS_PER_METER;
}

/** world-единицы → метры. */
export function unitsToWorld(units) {
  return units * WORLD_SCALE;
}

/**
 * Список секторов в радиусе от точки, отсортированный по расстоянию.
 * Используется загрузчиком: ближние грузятся первыми.
 * @returns {Array<{sx:number, sz:number, key:number, dist:number}>}
 */
export function sectorsInRadius(x, z, radiusMeters) {
  const c = sectorOf(x, z);
  const reach = Math.ceil(radiusMeters / SECTOR_METERS);
  const out = [];
  for (let sz = c.sz - reach; sz <= c.sz + reach; sz++) {
    for (let sx = c.sx - reach; sx <= c.sx + reach; sx++) {
      if (sx < 0 || sz < 0 || sx >= SECTORS_PER_AXIS || sz >= SECTORS_PER_AXIS) continue;
      const ctr = sectorCenter(sx, sz);
      const dx = ctr.x - x;
      const dz = ctr.z - z;
      // Расстояние до ближайшей точки сектора, а не до центра: иначе сосед
      // под ребром считается «далёким» и грузится с опозданием.
      const nx = Math.max(0, Math.abs(dx) - SECTOR_METERS / 2);
      const nz = Math.max(0, Math.abs(dz) - SECTOR_METERS / 2);
      out.push({ sx, sz, key: sectorKey(sx, sz), dist: Math.hypot(nx, nz) });
    }
  }
  out.sort((a, b) => a.dist - b.dist);
  return out;
}
