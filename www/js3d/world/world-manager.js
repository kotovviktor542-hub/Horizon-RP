// VEXMORA — World Manager (ТЗ §2).
//
// Отвечает за то, какие секторы мира существуют в памяти прямо сейчас.
// Не строит геометрию сам — только решает, ЧТО грузить, в каком порядке,
// что выгружать и что запомнить навсегда.
//
// ── Модель ───────────────────────────────────────────────────────────────
// Мир = 256 секторов (16×16 по 512 м). Сектор — единица загрузки.
// Состояния сектора:
//
//   unloaded  →  loading  →  active  →  cached  →  unloaded
//                   ↑                        │
//                   └────────────────────────┘
//
// • active   — внутри радиуса игрока, объекты созданы и стоят в сцене;
// • cached   — вышли из радиуса, но недалеко: объекты УБРАНЫ из сцены, данные
//              остались в памяти. Возврат мгновенный, без пересборки;
// • unloaded — данные выброшены.
//
// Кэш важен именно на границе секторов: без него игрок, ходящий по стыку
// четырёх секторов, каждые несколько шагов пересобирал бы их заново.
//
// ── Что НЕ выгружается ───────────────────────────────────────────────────
// `persisted` — важные объекты (убитые боссы, открытые сундуки, спасённые NPC,
// построенные объекты). Их состояние живёт в отдельном реестре и переживает
// выгрузку сектора: при повторной загрузке NPC не создаётся заново, сундук не
// становится полным. Это требование ТЗ §2 «предотвращение повторного создания
// NPC» и «сохранение состояния важных объектов».

import {
  SECTOR_METERS, SECTORS_PER_AXIS, SECTOR_COUNT, SECTOR_CACHE_LIMIT,
  ACTIVE_RADIUS_METERS, sectorOf, sectorKey, keyToSector, sectorCenter,
  sectorsInRadius
} from '../../js/world-config.js';

/** Состояния сектора. */
export const SECTOR_STATE = {
  UNLOADED: 'unloaded',
  LOADING: 'loading',
  ACTIVE: 'active',
  CACHED: 'cached'
};

/**
 * Реестр состояний объектов, которые обязаны пережить выгрузку сектора.
 * Ключ — стабильный id объекта (`npc:blacksmith`, `chest:ruins-14`,
 * `boss:canyon_devourer`), значение — произвольные данные.
 */
export class PersistedRegistry {
  constructor() {
    this.data = new Map();
  }

  has(id) { return this.data.has(id); }

  get(id) { return this.data.get(id); }

  set(id, value) { this.data.set(id, value); return this; }

  /** Отметить «уже заспавнен» — защита от повторного создания NPC. */
  markSpawned(id, info = {}) {
    if (this.data.has(id)) return false;   // уже был — не создавать заново
    this.data.set(id, { ...info, spawned: true, spawnedAt: Date.now() });
    return true;
  }

  wasSpawned(id) {
    return !!(this.data.get(id)?.spawned);
  }

  toJSON() {
    return Array.from(this.data.entries());
  }

  static fromJSON(entries) {
    const r = new PersistedRegistry();
    if (Array.isArray(entries)) for (const [k, v] of entries) r.data.set(k, v);
    return r;
  }
}

/**
 * Описание сектора в памяти.
 * `content` — то, что загрузчик положил сюда (меши, группы, источники света).
 * WorldManager не знает, что именно это; он лишь передаёт content загрузчику
 * на активацию и деактивацию.
 */
class SectorRecord {
  constructor(sx, sz) {
    this.sx = sx;
    this.sz = sz;
    this.key = sectorKey(sx, sz);
    this.center = sectorCenter(sx, sz);
    this.state = SECTOR_STATE.UNLOADED;
    this.content = null;
    this.biome = null;
    this.loadedAt = 0;
    this.lastActiveAt = 0;
  }
}

/**
 * Загрузчик — внешний объект, который реально строит и убирает мир.
 * Обязательный интерфейс:
 *   load(sector)   → content   построить объекты сектора
 *   activate(content)          добавить в сцену
 *   deactivate(content)        убрать из сцены, память сохранить
 *   dispose(content)           освободить память
 *   biomeOf(center) → string   какой биом у сектора
 *
 * Все четыре метода могут быть асинхронными — менеджер это поддерживает.
 */
export class WorldManager {
  /**
   * @param {object} opts
   * @param {object} opts.loader загрузчик секторов
   * @param {number} [opts.activeRadius] радиус активной зоны, метры
   * @param {number} [opts.cacheLimit] сколько секторов держать в кэше
   * @param {number} [opts.maxLoadsPerUpdate] бюджет загрузок на кадр
   * @param {PersistedRegistry} [opts.registry]
   */
  constructor(opts = {}) {
    if (!opts.loader) throw new Error('WorldManager: нужен loader');
    this.loader = opts.loader;
    this.activeRadius = opts.activeRadius ?? ACTIVE_RADIUS_METERS;
    this.cacheLimit = opts.cacheLimit ?? SECTOR_CACHE_LIMIT;
    // Бюджет на кадр: строить 10 секторов подряд — это фриз на секунды.
    // Один сектор за кадр даёт подгрузку без рывков (512 м проходятся ~40 с).
    this.maxLoadsPerUpdate = opts.maxLoadsPerUpdate ?? 1;
    this.registry = opts.registry || new PersistedRegistry();

    /** @type {Map<number, SectorRecord>} */
    this.sectors = new Map();
    this.playerSectorKey = -1;
    this.stats = {
      loaded: 0, activated: 0, deactivated: 0, disposed: 0,
      loadsThisFrame: 0, lastUpdateMs: 0
    };
    this._pendingLoads = [];
    this._listeners = { enter: [], leave: [] };
  }

  on(event, fn) {
    if (this._listeners[event]) this._listeners[event].push(fn);
    return this;
  }

  _emit(event, payload) {
    for (const fn of this._listeners[event] || []) {
      try { fn(payload); } catch (err) { console.error(`WorldManager.${event}:`, err); }
    }
  }

  /** Сектор в памяти или undefined. */
  get(sx, sz) {
    return this.sectors.get(sectorKey(sx, sz));
  }

  /** Состояние точки мира (для отладки и тестов). */
  stateAt(x, z) {
    const s = sectorOf(x, z);
    return this.get(s.sx, s.sz)?.state || SECTOR_STATE.UNLOADED;
  }

  /** Сколько секторов в каждом состоянии. */
  counts() {
    const c = { unloaded: 0, loading: 0, active: 0, cached: 0 };
    for (const rec of this.sectors.values()) c[rec.state] = (c[rec.state] || 0) + 1;
    // Не загруженные сектора в Map не лежат — считаем остаток по миру.
    c.unloaded = SECTOR_COUNT - this.sectors.size;
    return c;
  }

  /**
   * Главный вызов. Двигает мир вокруг игрока.
   * @param {number} dt секунды
   * @param {{x:number, z:number}} playerPos метры
   */
  update(dt, playerPos) {
    const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    this.stats.loadsThisFrame = 0;

    const cur = sectorOf(playerPos.x, playerPos.z);
    const curKey = sectorKey(cur.sx, cur.sz);
    if (curKey !== this.playerSectorKey) {
      const prev = this.playerSectorKey;
      this.playerSectorKey = curKey;
      if (prev >= 0) this._emit('leave', { key: prev, ...keyToSector(prev) });
      this._emit('enter', { key: curKey, sx: cur.sx, sz: cur.sz });
    }

    // 1. Кого держать активным — по расстоянию до сектора, ближние первыми.
    const wanted = sectorsInRadius(playerPos.x, playerPos.z, this.activeRadius);
    const wantedKeys = new Set(wanted.map((s) => s.key));

    // 2. Что вывести из активного состояния.
    for (const rec of this.sectors.values()) {
      if (rec.state === SECTOR_STATE.ACTIVE && !wantedKeys.has(rec.key)) {
        this._deactivate(rec);
      }
    }

    // 3. Что подгрузить: сначала то, что уже в кэше (мгновенно), потом новое.
    this._pendingLoads = [];
    const toActivate = [];
    const toLoad = [];
    for (const w of wanted) {
      const rec = this.sectors.get(w.key);
      if (!rec) { toLoad.push(w); continue; }
      if (rec.state === SECTOR_STATE.CACHED) toActivate.push(rec);
      else if (rec.state === SECTOR_STATE.LOADING) toActivate.push(rec);
      // Загруженный, но не активный (LOADING → ACTIVE прошёл, а активация
      // ещё не вызывалась) тоже нужно поднять: иначе сектор висит без мешей.
      else if (rec.state === SECTOR_STATE.ACTIVE && !rec._activated) toActivate.push(rec);
    }
    // Из кэша возвращаем без лимита: объекты уже построены, это лишь вернуть
    // их в сцену (стоимость — флаг visible и добавление в группу).
    for (const rec of toActivate) this._activate(rec);

    // Новые секторы грузим в пределах бюджета на кадр.
    for (const w of toLoad) {
      if (this.stats.loadsThisFrame >= this.maxLoadsPerUpdate) {
        this._pendingLoads.push(w);
        continue;
      }
      this._load(w);
    }

    // 4. Убрать из кэша то, что дальше всех, если кэш переполнен.
    this._trimCache(playerPos);

    this.stats.lastUpdateMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
    return this;
  }

  _load(desc) {
    const rec = new SectorRecord(desc.sx, desc.sz);
    rec.state = SECTOR_STATE.LOADING;
    this.sectors.set(rec.key, rec);
    this.stats.loadsThisFrame++;
    this.stats.loaded++;

    const finish = (content) => {
      rec.content = content ?? null;
      rec.state = SECTOR_STATE.ACTIVE;
      rec.loadedAt = Date.now();
      rec.lastActiveAt = rec.loadedAt;
      try {
        rec.biome = this.loader.biomeOf ? this.loader.biomeOf(rec.center) : null;
      } catch { rec.biome = null; }
      if (rec.content && this.loader.activate) this.loader.activate(rec.content);
      rec._activated = true;
      this.stats.activated++;
      this._emit('enter', { key: rec.key, sx: rec.sx, sz: rec.sz, biome: rec.biome });
    };

    try {
      const res = this.loader.load(rec);
      if (res && typeof res.then === 'function') {
        res.then(finish).catch((err) => {
          console.error(`WorldManager: сектор ${rec.sx},${rec.sz} не загрузился`, err);
          this.sectors.delete(rec.key);
        });
      } else {
        finish(res);
      }
    } catch (err) {
      console.error(`WorldManager: сектор ${rec.sx},${rec.sz} не загрузился`, err);
      this.sectors.delete(rec.key);
    }
  }

  _activate(rec) {
    if (rec.state === SECTOR_STATE.ACTIVE) return;
    rec.state = SECTOR_STATE.ACTIVE;
    rec.lastActiveAt = Date.now();
    if (rec.content && this.loader.activate) this.loader.activate(rec.content);
    rec._activated = true;
    this.stats.activated++;
  }

  _deactivate(rec) {
    if (rec.state !== SECTOR_STATE.ACTIVE) return;
    rec.state = SECTOR_STATE.CACHED;
    if (rec.content && this.loader.deactivate) this.loader.deactivate(rec.content);
    rec._activated = false;
    this.stats.deactivated++;
  }

  _trimCache(playerPos) {
    const cached = [];
    for (const rec of this.sectors.values()) {
      if (rec.state === SECTOR_STATE.CACHED) cached.push(rec);
    }
    if (cached.length <= this.cacheLimit) return;
    // Дальние выгружаем первыми: расстояние от игрока до центра сектора.
    cached.sort((a, b) => {
      const da = Math.hypot(a.center.x - playerPos.x, a.center.z - playerPos.z);
      const db = Math.hypot(b.center.x - playerPos.x, b.center.z - playerPos.z);
      return db - da;
    });
    const excess = cached.length - this.cacheLimit;
    for (let i = 0; i < excess; i++) {
      const rec = cached[i];
      if (rec.content && this.loader.dispose) {
        try { this.loader.dispose(rec.content); } catch (err) { console.error(err); }
      }
      this.stats.disposed++;
      this.sectors.delete(rec.key);
    }
  }

  /** Телепорт или загрузка сохранения: жёстко переставить мир. */
  teleport(playerPos) {
    for (const rec of Array.from(this.sectors.values())) {
      if (rec.state === SECTOR_STATE.ACTIVE) this._deactivate(rec);
    }
    this.playerSectorKey = -1;
    return this.update(0, playerPos);
  }

  /** Полная выгрузка (выход в меню). Реестр persisted остаётся. */
  disposeAll() {
    for (const rec of this.sectors.values()) {
      if (rec.content && this.loader.dispose) {
        try { this.loader.dispose(rec.content); } catch { /* уже освобождён */ }
      }
    }
    this.sectors.clear();
    this.playerSectorKey = -1;
    this.stats.disposed += 1;
  }

  /** Сколько секторов ещё ждёт загрузки (для индикатора). */
  get pending() { return this._pendingLoads.length; }
}

/** Экспорт для тестов и внешних систем. */
export const WORLD_MANAGER_CONSTANTS = {
  SECTORS_PER_AXIS, SECTOR_COUNT, SECTOR_METERS
};
