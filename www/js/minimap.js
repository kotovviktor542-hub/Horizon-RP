// VEXMORA — мини-карта.
//
// Раньше мини-карта жила внутри 2D-рендерера (sprites.js), и 3D-режим вызывал
// у него renderMinimap() — то есть 3D зависел от 2D-кода, который сам по себе
// 3D не нужен. При удалении 2D это единственное, что приходилось сохранять.
//
// Здесь только мини-карта: атлас процедурного мира и наложение меток.
// Никаких спрайтов персонажей и тайлов — это была 2D-игра.

import { CAMPFIRES } from './data.js';

export function buildWorldAtlas(engine, size = 640, cache = null) {
    if (typeof document === 'undefined') return null;
    const map = engine.world.map;
    if (!map) return null;
    const store = cache || {};
    if (store._atlas && store._atlasSeed === map.seed && store._atlasSize === size && store._atlasVersion === map.version) {
      return store._atlas;
    }
    const cv = document.createElement('canvas');
    cv.width = size;
    cv.height = size;
    const a = cv.getContext('2d');
    if (!a) return null;
    a.imageSmoothingEnabled = false;

    const PALETTE = {
      water: '#1b4b73', coast: '#d9c48f', plains: '#5a8a45', forest: '#2f5a2c',
      swamp: '#3b4a33', desert: '#c9a066', snow: '#e2edf7', mountains: '#82848a',
      city: '#3b4150'
    };
    const G = map.grid;
    const px = size / G;
    a.fillStyle = PALETTE.water;
    a.fillRect(0, 0, size, size);

    for (let gy = 0; gy < G; gy++) {
      for (let gx = 0; gx < G; gx++) {
        const i = gy * G + gx;
        const biome = map.BIOME_CODES[map.biomeCode[i]];
        if (map.water[i] && !map.bridge[i]) {
          // Глубина и реки оттенками
          a.fillStyle = map.water[i] === 2 ? '#133a5c' : (map.river[i] ? '#2a74a8' : '#2a6a96');
        } else if (map.bridge[i]) {
          a.fillStyle = '#8a8f9a';
        } else {
          a.fillStyle = PALETTE[biome] || PALETTE.plains;
        }
        a.fillRect(Math.floor(gx * px), Math.floor(gy * px), Math.ceil(px), Math.ceil(px));
      }
    }

    // Рельефные тени для гор (объёмность)
    a.globalAlpha = 0.28;
    for (let gy = 0; gy < G; gy++) {
      for (let gx = 0; gx < G; gx++) {
        const i = gy * G + gx;
        if (map.water[i]) continue;
        const e = map.elevation[i];
        if (e > map.seaLevel + 0.16) {
          a.fillStyle = e > map.seaLevel + 0.24 ? '#f8fafc' : '#525761';
          a.fillRect(Math.floor(gx * px), Math.floor(gy * px) + 1, Math.ceil(px), 1);
        }
      }
    }
    a.globalAlpha = 1;

    // Дороги
    for (const r of engine.world.roads || []) {
      a.strokeStyle = 'rgba(24, 28, 36, 0.85)';
      a.lineWidth = Math.max(1, (r.width / map.width) * size);
      a.beginPath();
      a.moveTo((r.x1 / map.width) * size, (r.y1 / map.height) * size);
      a.lineTo((r.x2 / map.width) * size, (r.y2 / map.height) * size);
      a.stroke();
    }

    if (cache) {
      cache._atlas = cv;
      cache._atlasSeed = map.seed;
      cache._atlasSize = size;
      cache._atlasVersion = map.version;
    }
    return cv;
  }


export function renderMinimap(engine, target) {
    const { ctx, canvas, dpr } = target || {};
    if (!ctx || !canvas) return;
    // Буфер мини-карты плотнее CSS-размера: рисуем в логических координатах,
    // а трансформация поднимает всё (включая линии дорог и точки) до DPR.
    const dens = Math.max(1, dpr || 1);
    const mw = Math.max(1, Math.round(canvas.width / dens));
    const mh = Math.max(1, Math.round(canvas.height / dens));
    ctx.setTransform(dens, 0, 0, dens, 0, 0);
    // Состояние ctx могло достаться от прошлой отрисовки (2D-кадр заканчивает
    // save/restore на главном холсте, но мини-карта — другой контекст)
    ctx.imageSmoothingEnabled = false;
    const sx = mw / engine.world.width;
    const sy = mh / engine.world.height;

    // Фон — пиксельный атлас процедурного мира
    const atlas = buildWorldAtlas(engine, 512, target);
    if (atlas) {
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(atlas, 0, 0, mw, mh);
    } else {
      ctx.fillStyle = '#2f5a2c';
      ctx.fillRect(0, 0, mw, mh);
    }

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
    ctx.lineWidth = 1;
    for (const r of engine.world.roads) {
      ctx.beginPath();
      ctx.moveTo(r.x1 * sx, r.y1 * sy);
      ctx.lineTo(r.x2 * sx, r.y2 * sy);
      ctx.stroke();
    }
    // Здания на мини-карте
    ctx.fillStyle = '#cbd5e1';
    for (const bld of engine.world.buildings) {
      ctx.fillRect(bld.x * sx - 1.5, bld.y * sy - 1.5, 3, 3);
    }

    // Костры
    for (const c of CAMPFIRES) {
      ctx.fillStyle = engine.unlockedCamps.includes(c.id) ? '#fb923c' : '#64748b';
      ctx.fillRect(c.x * sx - 2, c.y * sy - 2, 4, 4);
    }

    // Боссы
    ctx.fillStyle = '#ef4444';
    for (const b of engine.bossEntities) {
      ctx.fillRect(b.x * sx - 2.5, b.y * sy - 2.5, 5, 5);
    }

    // Точки спасения (зелёные) и спецконтейнеры (фиолетовые)
    ctx.fillStyle = '#4ade80';
    for (const site of engine.rescueSites || []) {
      if (site.state === 'done') continue;
      ctx.fillRect(site.x * sx - 2, site.y * sy - 2, 4, 4);
    }
    ctx.fillStyle = '#c084fc';
    for (const cache of engine.world.modCaches || []) {
      if (cache.looted) continue;
      ctx.fillRect(cache.x * sx - 2, cache.y * sy - 2, 4, 4);
    }
    // Цель спецоперации
    if (engine.activeContract) {
      ctx.strokeStyle = '#f43f5e';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(engine.activeContract.x * sx - 3.5, engine.activeContract.y * sy - 3.5, 7, 7);
    }

    // ── OPEN WORLD: исследование на карте ────────────────────────────────
    // Открытые места — ромбами по типу, ненайденные пещеры/руины показываем
    // приглушённо (их видно, но без названия), поля — тёплым контуром.
    const landmarks = engine.world.landmarks || [];
    for (const lm of landmarks) {
      const x = lm.x * sx, y = lm.y * sy;
      const open = lm.discovered;
      if (lm.type === 'hidden_cache') {
        if (!open) continue;                 // тайники не подсвечиваем до находки
        ctx.fillStyle = '#fde047';
      } else if (lm.type === 'ruin') {
        ctx.fillStyle = open ? '#fbbf24' : 'rgba(251, 191, 36, 0.45)';
      } else if (lm.type === 'cave_entrance') {
        ctx.fillStyle = open ? '#a78bfa' : 'rgba(167, 139, 250, 0.45)';
      } else {
        ctx.fillStyle = open ? '#93c5fd' : 'rgba(147, 197, 253, 0.4)';
      }
      const size = open ? 3.4 : 2.4;
      ctx.beginPath();
      ctx.moveTo(x, y - size);
      ctx.lineTo(x + size, y);
      ctx.lineTo(x, y + size);
      ctx.lineTo(x - size, y);
      ctx.closePath();
      ctx.fill();
    }
    // Пещеры
    for (const cv of engine.world.caves || []) {
      const x = cv.x * sx, y = cv.y * sy;
      ctx.fillStyle = cv.discovered ? '#a78bfa' : 'rgba(167, 139, 250, 0.5)';
      ctx.beginPath();
      ctx.arc(x, y, cv.discovered ? 2.8 : 2, 0, Math.PI * 2);
      ctx.fill();
    }
    // Огромные поля — золотистый контур
    for (const f of engine.world.fields || []) {
      ctx.strokeStyle = f.kind === 'wheat' ? 'rgba(234, 179, 8, 0.55)' : 'rgba(134, 239, 172, 0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(f.x * sx, f.y * sy, Math.max(2, f.radius * sx), 0, Math.PI * 2);
      ctx.stroke();
    }

    // Цель квеста / спасения / спецоперации
    const objT = engine.getObjectiveTarget ? engine.getObjectiveTarget() : null;
    const q = objT ? null : engine.getActiveQuest();
    const targetP = objT || q?.targetPos;
    if (targetP) {
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(targetP.x * sx - 3, targetP.y * sy - 3, 6, 6);
    }

    // Герой
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(engine.player.x * sx - 2.5, engine.player.y * sy - 2.5, 5, 5);
  }


// ── Цель отрисовки ────────────────────────────────────────────────────────
// Мини-карта и полноэкранная карта рисуются в canvas с 2D-контекстом и знают
// свою плотность (DPR). Раньше эти поля жили на 2D-рендерере; теперь это
// самостоятельный маленький объект, который получают UIManager и Game3D.
export function createMinimapTarget(canvas) {
  const target = {
    canvas: canvas || null,
    ctx: null,
    dpr: 1,
    // Кэш атласа мира: пересобирается только при смене сида/версии/размера.
    _atlas: null,
    _atlasSeed: -1,
    _atlasSize: 0,
    _atlasVersion: -1,
  };
  if (canvas) target.ctx = canvas.getContext('2d');
  target.resize = (w, h, dpr = 1) => {
    if (!target.canvas) return;
    target.dpr = Math.max(1, dpr);
    target.canvas.width = Math.max(1, Math.round(w * target.dpr));
    target.canvas.height = Math.max(1, Math.round(h * target.dpr));
    target.ctx = target.canvas.getContext('2d');
  };
  return target;
}
