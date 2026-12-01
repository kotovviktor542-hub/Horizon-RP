// VEXMORA 3D — библиотека материалов и процедурных текстур.
// Текстуры генерируются на canvas в высоком разрешении (512–1024) с альбедо,
// нормалями (из карты высот карты) и шероховатостью — без внешних файлов,
// поэтому игра работает офлайн, а качество не зависит от загрузки по сети.

import * as THREE from 'three';

const cache = new Map();

// ── Утилиты шума ─────────────────────────────────────────────────────────
export function hash2(x, y, s = 1) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 144665);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
export function vnoise(x, y, s = 1) {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const fx = x - x0, fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = hash2(x0, y0, s), b = hash2(x0 + 1, y0, s);
  const c = hash2(x0, y0 + 1, s), d = hash2(x0 + 1, y0 + 1, s);
  return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
}
export function fbm(x, y, s = 1, oct = 4) {
  let v = 0, amp = 0.5, f = 1;
  for (let i = 0; i < oct; i++) { v += vnoise(x * f, y * f, s + i * 31) * amp; amp *= 0.5; f *= 2; }
  return v;
}

// ── Генерация текстур на canvas ──────────────────────────────────────────
function makeCanvas(size) {
  const cv = document.createElement('canvas');
  cv.width = size; cv.height = size;
  return cv;
}

// ── Аппаратная анизотропия ───────────────────────────────────────────────
// Потолок анизотропии задаёт драйвер (обычно 4–16). Раньше стояли жёсткие 4/8,
// и на устройствах с 16 текстуры выходили заметно мыльнее положенного — особенно
// трава, крыши и дороги, которые смотрят на камеру почти под нулевым углом.
// Один запрос к GL при старте, дальше только чтение числа.
let maxAnisotropy = 4;
export function setMaxAnisotropy(value) {
  const v = Number(value) || 0;
  if (v > 0) maxAnisotropy = v;
  return maxAnisotropy;
}
export function getMaxAnisotropy() { return maxAnisotropy; }

// Сколько анизотропии дать текстуре на данном качестве: не больше, чем умеет
// железо, и не больше, чем позволяет пресет.
function anisoFor(quality) {
  // Сколько анизотропии просить под уровень качества. Раньше «Среднее» просило
  // 8, «Высокое» — тоже 8: текстуры под острым углом (трава, крыши, дороги)
  // оставались мыльными даже на высоком пресете. Теперь 8 / 16 / 16 —
  // в пределах того, что умеет драйвер (обычно 16). Стоит это доли
  // миллисекунды, а видно сразу.
  const want = quality === 'ultra' ? 16 : quality === 'high' ? 16 : quality === 'low' ? 2 : 8;
  return Math.max(1, Math.min(want, maxAnisotropy));
}

function toTexture(canvas, repeat = 1, anisotropy = 4) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.anisotropy = anisotropy;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// Альбедо-текстура материала (цвет + фактура).
// Используется монолитным путём (материалы, созданные вне прогрессивной
// очереди: оружие, эффекты, декор). Крупные миры идут через mapStep().
function albedoTexture(size, paint) {
  const cv = makeCanvas(size);
  const ctx = cv.getContext('2d');
  const img = ctx?.createImageData ? ctx.createImageData(size, size) : null;
  if (!img || !img.data) return cv;          // нет 2D-контекста: останется базовый цвет
  const d = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const c = paint(x / size, y / size, x, y);
      d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = c[3] ?? 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return cv;
}

// Нормаль-карта из карты высот (для рельефных поверхностей: камень, кора, черепица)
//
// Раньше высота считалась 4 раза на пиксель (для dx и dy), то есть 26 материалов
// × 512² пикселей давали ~27 млн вызовов fbm. Теперь высоты считаются один раз
// в буфер (size+2)² — с рамкой в один пиксель, чтобы центральная разность на
// краях совпадала с прежним поведением (сэмпл за границей через высоту, а не
// через заворот текстуры). Экономия — почти в 4 раза на самой дорогой карте.
function normalTexture(size, heightFn, strength = 2.2) {
  const cv = makeCanvas(size);
  const ctx = cv.getContext('2d');
  const img = ctx?.createImageData ? ctx.createImageData(size, size) : null;
  if (!img || !img.data) return null;        // нормали необязательны
  const d = img.data;

  // Буфер высот с рамкой: [0] и [size+1] — крайние сэмплы за пределами тайла
  const W = size + 2;
  const heights = new Float32Array(W * W);
  for (let y = -1; y <= size; y++) {
    const vy = y / size;
    const row = (y + 1) * W;
    for (let x = -1; x <= size; x++) {
      heights[row + x + 1] = heightFn(x / size, vy, x, y);
    }
  }

  for (let y = 0; y < size; y++) {
    const row = (y + 1) * W;
    const rowUp = row - W;
    const rowDown = row + W;
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const c = x + 1;
      const dx = heights[row + c + 1] - heights[row + c - 1];
      const dy = heights[rowDown + c] - heights[rowUp + c];
      const nx = -dx * strength, ny = -dy * strength, nz = 1;
      const len = Math.hypot(nx, ny, nz) || 1;
      d[i] = ((nx / len) * 0.5 + 0.5) * 255;
      d[i + 1] = ((ny / len) * 0.5 + 0.5) * 255;
      d[i + 2] = ((nz / len) * 0.5 + 0.5) * 255;
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;        // нормали — не цветовые данные
  tex.needsUpdate = true;
  return tex;
}

// Базовый шум шероховатости. У ВСЕХ 26 материалов он одинаковый:
//   fbm(u*12, v*12, 131, 3)
// а отличается только константа roughness из спецификации. Раньше шум считался
// заново для каждого материала и каждого размера — это была самая бесполезная
// работа при загрузке (26 × size² вызовов fbm только за шум). Теперь считается
// один раз на размер и переиспользуется, а масштабируется за доли миллисекунды.
// Шум шероховатости строится полосами: 512² — это 26 мс, и если считать его
// целиком при первом обращении, кадр всё равно рвётся. Поэтому в кэше лежит
// растущий буфер с отметкой готовых строк.
const roughNoiseCache = new Map();       // size -> { buf, done }
function roughNoise(size) {
  let entry = roughNoiseCache.get(size);
  if (!entry) {
    entry = { buf: new Float32Array(size * size), done: 0 };
    roughNoiseCache.set(size, entry);
  }
  return entry;
}
// Досчитывает шум до нужной строки, укладываясь в бюджет. true — готов.
function roughNoiseFill(size, upto, budgetMs) {
  const entry = roughNoise(size);
  if (entry.done > upto) return true;            // строки до upto уже посчитаны
  const t0 = performance.now();
  const { buf } = entry;
  while (entry.done <= upto) {
    const y = entry.done;
    const v = y / size;
    for (let x = 0; x < size; x++) buf[y * size + x] = fbm((x / size) * 12, v * 12, 131, 3);
    entry.done++;
    if ((entry.done & 1) === 0 && performance.now() - t0 > budgetMs) break;
  }
  return entry.done > upto;
}

// Карта шероховатости из общего шума: меняется только константа материала
function roughTextureFromNoise(size, roughness) {
  roughNoiseFill(size, size - 1, Infinity);
  const noise = roughNoise(size).buf;
  return roughTexture(size, (u, v, ix, iy) => {
    const n = noise[(iy ?? Math.round(v * size)) * size + (ix ?? Math.round(u * size))] ?? 0.5;
    return Math.min(1, Math.max(0.25, roughness + (n - 0.5) * 0.28));
  });
}

// Шероховатость (однокомпонентная, зелёный канал)
function roughTexture(size, fn) {
  const cv = makeCanvas(size);
  const ctx = cv.getContext('2d');
  const img = ctx?.createImageData ? ctx.createImageData(size, size) : null;
  if (!img || !img.data) return null;        // карта шероховатости необязательна
  const d = img.data;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = (y * size + x) * 4;
    const v = Math.max(0, Math.min(255, fn(x / size, y / size, x, y) * 255));
    d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;        // шероховатость — линейные данные
  tex.needsUpdate = true;
  return tex;
}

const clamp255 = (v) => v < 0 ? 0 : v > 255 ? 255 : v;
const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

// ── Описания поверхностей ────────────────────────────────────────────────
export const MATERIAL_SPECS = {
  grass: {
    color: [0.30, 0.44, 0.16], roughness: 0.92, metalness: 0,
    albedo: (u, v, x, y) => {
      const n = fbm(u * 22, v * 22, 3, 5);
      const blade = vnoise(u * 150, v * 150, 9);
      const dry = fbm(u * 6, v * 6, 17, 3);
      const base = mixc([46, 78, 30], [86, 118, 44], n);
      const mixed = mixc(base, [120, 122, 62], Math.max(0, dry - 0.55) * 1.8);
      const g = mixed.map((c, i) => clamp255(c + (blade - 0.5) * 26 + (i === 1 ? 6 : 0)));
      return [g[0], g[1], g[2], 255];
    },
    height: (u, v) => fbm(u * 30, v * 30, 11, 3) * 0.7 + vnoise(u * 90, v * 90, 12) * 0.3,
  },
  dirt: {
    color: [0.30, 0.23, 0.15], roughness: 0.96,
    albedo: (u, v) => {
      const n = fbm(u * 14, v * 14, 5, 5);
      const pebble = vnoise(u * 90, v * 90, 11);
      const base = mixc([74, 56, 38], [112, 88, 62], n);
      const c = base.map(k => clamp255(k + (pebble - 0.5) * 30));
      return [c[0], c[1], c[2], 255];
    },
    height: (u, v) => fbm(u * 16, v * 16, 21, 3) * 0.8,
  },
  rock: {
    color: [0.42, 0.42, 0.45], roughness: 0.85,
    albedo: (u, v) => {
      const n = fbm(u * 10, v * 10, 7, 5);
      const crack = Math.abs(fbm(u * 16, v * 16, 21, 4) - 0.5);
      const base = mixc([92, 92, 98], [148, 148, 156], n);
      const dark = crack < 0.03 ? 0.45 : 1;
      const c = base.map(k => clamp255(k * dark));
      return [c[0], c[1], c[2], 255];
    },
    height: (u, v) => fbm(u * 12, v * 12, 7, 5) * 0.6 + Math.abs(fbm(u * 20, v * 20, 21, 3) - 0.5) * -0.5
  },
  sand: {
    color: [0.78, 0.68, 0.46], roughness: 0.93,
    albedo: (u, v) => {
      const dune = fbm(u * 8, v * 8, 13, 4);
      const grain = vnoise(u * 190, v * 190, 23);
      const base = mixc([196, 168, 112], [224, 200, 150], dune);
      const c = base.map(k => clamp255(k + (grain - 0.5) * 22));
      return [c[0], c[1], c[2], 255];
    }
  },
  snow: {
    color: [0.90, 0.93, 0.97], roughness: 0.72,
    albedo: (u, v) => {
      const n = fbm(u * 12, v * 12, 31, 4);
      const sparkle = vnoise(u * 220, v * 220, 37);
      const base = mixc([222, 232, 244], [252, 254, 255], n);
      const c = base.map(k => clamp255(k + (sparkle - 0.5) * 14));
      return [c[0], c[1], c[2], 255];
    }
  },
  swamp: {
    color: [0.24, 0.28, 0.18], roughness: 0.55, metalness: 0.05,
    albedo: (u, v) => {
      const n = fbm(u * 9, v * 9, 41, 5);
      const moss = vnoise(u * 60, v * 60, 43);
      const base = mixc([38, 46, 30], [70, 84, 48], n);
      const c = base.map(k => clamp255(k + (moss - 0.5) * 24));
      return [c[0], c[1], c[2], 255];
    }
  },
  asphalt: {
    color: [0.19, 0.20, 0.23], roughness: 0.78,
    albedo: (u, v) => {
      const n = fbm(u * 40, v * 40, 47, 4);
      const pebble = vnoise(u * 170, v * 170, 53);
      const base = mixc([42, 44, 50], [72, 74, 82], n);
      const c = base.map(k => clamp255(k + (pebble - 0.5) * 22));
      return [c[0], c[1], c[2], 255];
    }
  },
  bark: {
    color: [0.24, 0.16, 0.10], roughness: 0.95,
    albedo: (u, v) => {
      const line = Math.sin(v * 120 + fbm(u * 8, v * 8, 61, 3) * 9);
      const n = fbm(u * 26, v * 26, 63, 4);
      const base = mixc([52, 36, 22], [96, 70, 44], n);
      const c = base.map(k => clamp255(k + line * 14));
      return [c[0], c[1], c[2], 255];
    },
    height: (u, v) => Math.sin(v * 120 + fbm(u * 8, v * 8, 61, 3) * 9) * 0.5 + vnoise(u * 40, v * 40, 67) * 0.4
  },
  leaves: {
    color: [0.20, 0.34, 0.14], roughness: 0.88, transparent: false,
    albedo: (u, v) => {
      const clump = fbm(u * 18, v * 18, 71, 5);
      const leaf = vnoise(u * 110, v * 110, 73);
      const base = mixc([30, 56, 22], [78, 112, 42], clump);
      const c = base.map((k, i) => clamp255(k + (leaf - 0.5) * 34 + (i === 1 ? 8 : 0)));
      return [c[0], c[1], c[2], 255];
    },
    height: (u, v) => fbm(u * 26, v * 26, 51, 3) * 0.9,
  },
  pine: {
    color: [0.13, 0.26, 0.16], roughness: 0.9,
    albedo: (u, v) => {
      const clump = fbm(u * 22, v * 22, 79, 5);
      const needle = vnoise(u * 140, v * 140, 83);
      const base = mixc([20, 42, 26], [54, 84, 48], clump);
      const c = base.map(k => clamp255(k + (needle - 0.5) * 26));
      return [c[0], c[1], c[2], 255];
    }
  },
  stone: {
    color: [0.48, 0.47, 0.44], roughness: 0.82,
    albedo: (u, v) => {
      const block = (Math.floor(u * 8) + Math.floor(v * 16)) % 2;
      const n = fbm(u * 30, v * 30, 89, 4);
      const base = mixc([132, 128, 120], [176, 170, 158], n);
      const c = base.map(k => clamp255(k * (block ? 0.93 : 1.02)));
      return [c[0], c[1], c[2], 255];
    },
    height: (u, v) => {
      const bx = Math.abs((u * 8) % 1 - 0.5), by = Math.abs((v * 16) % 1 - 0.5);
      return Math.min(bx, by) * 1.6 + fbm(u * 30, v * 30, 89, 3) * 0.3;
    }
  },
  metal: {
    color: [0.58, 0.60, 0.64], roughness: 0.35, metalness: 0.85,
    albedo: (u, v) => {
      const n = fbm(u * 25, v * 25, 97, 4);
      const scratch = Math.abs(Math.sin(v * 220 + fbm(u * 12, v * 12, 101, 3) * 6));
      const base = mixc([96, 100, 108], [168, 172, 180], n);
      const c = base.map(k => clamp255(k + (scratch > 0.96 ? 30 : 0)));
      return [c[0], c[1], c[2], 255];
    },
    height: (u, v) => vnoise(u * 60, v * 60, 111) * 0.35,
  },
  cloth: {
    color: [0.36, 0.20, 0.18], roughness: 0.94,
    albedo: (u, v) => {
      const weave = (Math.sin(u * 320) * Math.sin(v * 320)) * 0.5 + 0.5;
      const n = fbm(u * 20, v * 20, 103, 4);
      const base = mixc([76, 44, 38], [132, 82, 68], n);
      const c = base.map(k => clamp255(k + (weave - 0.5) * 18));
      return [c[0], c[1], c[2], 255];
    },
    height: (u, v) => (Math.sin(u * 160) * Math.sin(v * 160)) * 0.35,
  },
  leather: {
    color: [0.28, 0.19, 0.12], roughness: 0.72,
    albedo: (u, v) => {
      const grain = vnoise(u * 90, v * 90, 107);
      const n = fbm(u * 16, v * 16, 109, 4);
      const base = mixc([62, 42, 26], [104, 74, 46], n);
      const c = base.map(k => clamp255(k + (grain - 0.5) * 20));
      return [c[0], c[1], c[2], 255];
    },
    height: (u, v) => fbm(u * 52, v * 52, 101, 3) * 0.8,
  },
  bone: {
    color: [0.86, 0.83, 0.72], roughness: 0.65,
    albedo: (u, v) => {
      const n = fbm(u * 18, v * 18, 113, 4);
      const base = mixc([198, 192, 172], [236, 232, 214], n);
      return [base[0], base[1], base[2], 255];
    }
  },

  // ── REMASTER: материалы, которых не хватало моделям ───────────────────
  // Дерево (доски, древки, щиты): волокна вдоль, сучки и потёртости.
  wood: {
    color: [0.44, 0.31, 0.18], roughness: 0.82,
    albedo: (u, v) => {
      const grain = fbm(u * 6, v * 90, 137, 4);
      const knot = Math.abs(fbm(u * 9, v * 9, 139, 3) - 0.5);
      const base = mixc([92, 62, 34], [146, 106, 62], grain);
      const dark = knot < 0.035 ? 0.62 : 1;
      const c = base.map(k => clamp255(k * dark));
      return [c[0], c[1], c[2], 255];
    },
    height: (u, v) => fbm(u * 5, v * 70, 141, 3) * 0.8
  },
  // Кованое железо: тёмное, с окалиной и задирами — доспехи, клинки, обручи.
  iron: {
    color: [0.30, 0.32, 0.36], roughness: 0.46, metalness: 0.92,
    albedo: (u, v) => {
      const n = fbm(u * 30, v * 30, 143, 4);
      const scale = vnoise(u * 70, v * 70, 147);
      const base = mixc([54, 58, 66], [116, 122, 132], n);
      const c = base.map(k => clamp255(k + (scale - 0.5) * 26));
      return [c[0], c[1], c[2], 255];
    }
  },
  // Позолота/латунь для рукоятей, пряжек и отделки.
  gold: {
    color: [0.78, 0.63, 0.28], roughness: 0.26, metalness: 0.95,
    albedo: (u, v) => {
      const n = fbm(u * 24, v * 24, 149, 4);
      const base = mixc([168, 130, 54], [226, 190, 108], n);
      const c = base.map(k => clamp255(k));
      return [c[0], c[1], c[2], 255];
    }
  },
  // Кожа лица и рук персонажей и NPC.
  skin: {
    color: [0.76, 0.60, 0.47], roughness: 0.66,
    albedo: (u, v) => {
      const pore = vnoise(u * 200, v * 200, 151);
      const n = fbm(u * 16, v * 16, 153, 4);
      const base = mixc([186, 142, 110], [214, 172, 138], n);
      const warmth = vnoise(u * 8, v * 8, 157);
      const c = base.map((k, i) => clamp255(k + (pore - 0.5) * 12 + (i === 0 ? (warmth - 0.5) * 14 : 0)));
      return [c[0], c[1], c[2], 255];
    }
  },
  // Мех животных: короткие пряди с направлением роста.
  fur: {
    color: [0.34, 0.27, 0.20], roughness: 0.92,
    albedo: (u, v) => {
      const strand = Math.sin(v * 260 + fbm(u * 12, v * 12, 163, 3) * 22);
      const n = fbm(u * 20, v * 20, 167, 4);
      const base = mixc([72, 56, 40], [128, 104, 76], n);
      const c = base.map(k => clamp255(k + strand * 16));
      return [c[0], c[1], c[2], 255];
    },
    height: (u, v) => Math.sin(v * 240 + fbm(u * 10, v * 10, 163, 3) * 18) * 0.6
  },
  // Черепица крыш: ряды со швом, выветренная кромка.
  roof: {
    color: [0.38, 0.17, 0.13], roughness: 0.86,
    albedo: (u, v) => {
      const row = Math.floor(v * 14);
      const stagger = (row % 2) * 0.5;
      const seam = Math.abs(((u * 10 + stagger) % 1) - 0.5);
      const n = fbm(u * 22, v * 22, 173, 4);
      const base = mixc([92, 40, 32], [148, 74, 56], n);
      const c = base.map(k => clamp255(k * (seam > 0.44 ? 0.72 : 1)));
      return [c[0], c[1], c[2], 255];
    },
    height: (u, v) => {
      const row = (v * 14) % 1;
      return Math.sin(row * Math.PI) * 1.4 + vnoise(u * 30, v * 30, 179) * 0.25;
    }
  },
  // Чистое стекло витражей/окон (используется с эмиссией отдельно).
  glass: {
    color: [0.55, 0.72, 0.82], roughness: 0.08, metalness: 0.1,
    albedo: (u, v) => {
      const n = fbm(u * 12, v * 12, 181, 3);
      const base = mixc([134, 176, 196], [186, 214, 228], n);
      return [base[0], base[1], base[2], 255];
    }
  },
  // Лёд: голубой, с трещинами — ледяные колоссы и пещеры.
  ice: {
    color: [0.62, 0.80, 0.92], roughness: 0.22, metalness: 0.05,
    albedo: (u, v) => {
      const crack = Math.abs(fbm(u * 10, v * 10, 191, 4) - 0.5);
      const n = fbm(u * 18, v * 18, 193, 3);
      const base = mixc([150, 194, 222], [212, 236, 248], n);
      const c = base.map(k => clamp255(crack < 0.03 ? k * 0.72 : k));
      return [c[0], c[1], c[2], 255];
    }
  },
  // Обожжённая земля и пепел.
  ash: {
    color: [0.32, 0.30, 0.29], roughness: 0.95,
    albedo: (u, v) => {
      const n = fbm(u * 16, v * 16, 197, 5);
      const ember = Math.abs(fbm(u * 40, v * 40, 199, 3) - 0.5);
      const base = mixc([52, 50, 48], [104, 100, 96], n);
      const c = base.map((k, i) => clamp255(ember < 0.02 && i === 0 ? k + 90 : k));
      return [c[0], c[1], c[2], 255];
    }
  },
  // Солома/тростник: крыши хижин, тюки, поля.
  thatch: {
    color: [0.56, 0.47, 0.26], roughness: 0.94,
    albedo: (u, v) => {
      const straw = Math.sin(u * 300 + v * 20) * 0.5 + 0.5;
      const n = fbm(u * 14, v * 40, 211, 4);
      const base = mixc([120, 100, 52], [186, 160, 92], n);
      const c = base.map(k => clamp255(k + (straw - 0.5) * 26));
      return [c[0], c[1], c[2], 255];
    }
  },
  // Цветная ткань для плащей, знамён и шатров.
  canvas: {
    color: [0.42, 0.30, 0.24], roughness: 0.92,
    albedo: (u, v) => {
      const weave = (Math.sin(u * 240) * Math.sin(v * 240)) * 0.5 + 0.5;
      const n = fbm(u * 18, v * 18, 217, 4);
      const stain = fbm(u * 5, v * 5, 219, 3);
      const base = mixc([96, 68, 54], [156, 118, 96], n);
      const c = base.map(k => clamp255(k + (weave - 0.5) * 14 - Math.max(0, stain - 0.6) * 40));
      return [c[0], c[1], c[2], 255];
    }
  }
};

// ── AO и металличность ────────────────────────────────────────────────────
// До этого у материалов были только albedo, normal и roughness. Из-за этого
// стыки кладки, швы досок и глазницы черепов освещались ТАК ЖЕ, как открытые
// поверхности: не было затенения в углублениях, и любая детализация «плоско
// лежала» на форме. Российский стандарт PBR предполагает AO и metalness —
// их и добавляем, из той же карты высот, что даёт нормали (никаких новых
// ассетов, только ещё один проход по уже посчитанным данным).
//
// AO — не «тень от солнца», а затемнение щелей: считается по локальной
// кривизне карты высот (где поверхность вогнута — там темнее).
function aoTexture(size, heightFn) {
  const cv = makeCanvas(size);
  const ctx = cv.getContext('2d');
  const img = ctx?.createImageData ? ctx.createImageData(size, size) : null;
  if (!img || !img.data) return null;
  const d = img.data;
  const W = size + 2;
  const H = new Float32Array(W * W);
  for (let y = -1; y <= size; y++) {
    const row = (y + 1) * W;
    for (let x = -1; x <= size; x++) H[row + x + 1] = heightFn(x / size, y / size, x, y);
  }
  for (let y = 0; y < size; y++) {
    const row = (y + 1) * W;
    for (let x = 0; x < size; x++) {
      const c = x + 1;
      const h = H[row + c];
      // Среднее соседей минус высота: отрицательное значение = впадина
      const avg = (H[row + c - 1] + H[row + c + 1] + H[row - W + c] + H[row + W + c]) * 0.25;
      const cavity = Math.max(0, avg - h);
      // Нормируем в разумный диапазон и превращаем в затемнение 0.45…1.0
      const ao = Math.max(0.45, Math.min(1, 1 - cavity * 1.8));
      const v = Math.round(ao * 255);
      const i = (y * size + x) * 4;
      d[i] = d[i + 1] = d[i + 2] = v;
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// Карта металличности: у металлов блеск идёт пятнами (потёртости, окалина,
// патина), а не ровным слоем. Для неметаллов карта не нужна вовсе — там
// metalness = 0 по всей поверхности, и это дешевле.
function metalnessTexture(size, base, seed) {
  const cv = makeCanvas(size);
  const ctx = cv.getContext('2d');
  const img = ctx?.createImageData ? ctx.createImageData(size, size) : null;
  if (!img || !img.data) return null;
  const d = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      // Крупные пятна потёртости + мелкое зерно
      const patch = fbm(u * 6, v * 6, seed, 3);
      const grain = vnoise(u * 40, v * 40, seed + 7);
      const k = Math.max(0, Math.min(1, base * (0.82 + patch * 0.3 + (grain - 0.5) * 0.12)));
      const val = Math.round(k * 255);
      const i = (y * size + x) * 4;
      d[i] = d[i + 1] = d[i + 2] = val;
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// ── Выразительность рельефа по материалам ────────────────────────────────
// Раньше normalScale был ОДИН на все 26 материалов (0.85), а сила нормалей —
// 3.2. Из-за этого камень, дерево и ткань выглядели одинаково «гладкими»:
// разные цвета были, а разной поверхности нет. Рельеф — то, чем глаз отличает
// камень от дерева, поэтому сила нормалей и высота бугров задаются отдельно.
//
// detail — множитель нормалей (1.0 = базовый), bump — сила карты высот.
const SURFACE = {
  rock:    { detail: 1.45, bump: 4.6 },   // гранит: сколы, грани, крупный рельеф
  stone:   { detail: 1.35, bump: 4.2 },   // тёсаный камень стен
  asphalt: { detail: 1.10, bump: 3.4 },
  brick:   { detail: 1.30, bump: 4.8 },   // швы кладки читаются как канавки
  bark:    { detail: 1.60, bump: 5.2 },   // кора: глубокие продольные борозды
  wood:    { detail: 1.15, bump: 3.6 },   // доски: волокна, но без «коры»
  iron:    { detail: 0.70, bump: 2.2 },   // кованое железо: вмятины, не бугры
  metal:   { detail: 0.65, bump: 2.0 },
  gold:    { detail: 0.55, bump: 1.8 },   // золото гладкое, блеск делает работу
  cloth:   { detail: 0.95, bump: 2.4 },   // ткань: мелкое плетение
  canvas:  { detail: 1.00, bump: 2.6 },
  leather: { detail: 1.05, bump: 2.8 },   // кожа: складки и зерно
  fur:     { detail: 1.25, bump: 3.2 },   // мех: ворс
  skin:    { detail: 0.55, bump: 1.6 },   // кожа персонажа почти гладкая
  dirt:    { detail: 1.15, bump: 3.4 },
  grass:   { detail: 1.05, bump: 2.8 },
  sand:    { detail: 0.80, bump: 2.0 },   // песок мелкий и мягкий
  snow:    { detail: 0.70, bump: 1.8 },
  ice:     { detail: 0.85, bump: 2.4 },
  glass:   { detail: 0.40, bump: 1.2 },
  roof:    { detail: 1.20, bump: 3.8 },   // черепица: волны и стыки
  thatch:  { detail: 1.30, bump: 3.6 },
  leaves:  { detail: 1.10, bump: 3.0 },
  pine:    { detail: 1.20, bump: 3.2 },
  bone:    { detail: 0.90, bump: 2.6 },
  ash:     { detail: 0.95, bump: 2.4 },
  swamp:   { detail: 1.00, bump: 2.6 }
};
export function surfaceDetail(name) {
  return SURFACE[name] || { detail: 1.0, bump: 3.2 };
}

// ── Публичный API ────────────────────────────────────────────────────────
// Режим «сначала цвет, потом текстуры»: включается на время старта игры,
// чтобы телефон не замирал на генерации всех карт сразу.
let deferTextures = false;
const pendingTextures = new Set();
export function setDeferTextures(on) {
  deferTextures = !!on;
  if (!on) pendingTextures.clear();
}
export function pendingMaterialNames() {
  return [...pendingTextures];
}

export function createMaterial(name, opts = {}) {
  const quality = opts.quality || 'high';
  const sizeMap = { low: 128, medium: 256, high: 512, ultra: 1024 };
  const size = sizeMap[quality] || 512;
  const key = `${name}:${quality}:${opts.repeat || 1}`;
  if (cache.has(key)) return cache.get(key);

  if (deferTextures) {
    // Материал отдаём сразу (цвет + параметры), карты дорисуем по одной
    const base = createMaterialBase(name, opts);
    pendingTextures.add(name);
    return base;
  }

  const spec = MATERIAL_SPECS[name] || MATERIAL_SPECS.rock;
  const params = {
    color: new THREE.Color(spec.color[0], spec.color[1], spec.color[2]),
    roughness: spec.roughness ?? 0.9,
    metalness: spec.metalness ?? 0,
    ...(opts.params || {})
  };

  let canvasReady = false;
  try {
    canvasReady = typeof document !== 'undefined' && !!document.createElement &&
      !!document.createElement('canvas')?.getContext?.('2d');
  } catch { canvasReady = false; }

  if (canvasReady) {
   try {
    if (spec.albedo && quality !== 'low') {
      const cv = albedoTexture(size, spec.albedo);
      if (cv) {
        params.map = toTexture(cv, opts.repeat || 1, anisoFor(quality));
        params.color = new THREE.Color(0xffffff);
      }
    }
    if (spec.height && (quality === 'high' || quality === 'ultra')) {
      const surf = surfaceDetail(name);
      const nrm = normalTexture(size, spec.height, surf.bump);
      if (nrm) {
        params.normalMap = nrm;
        params.normalMap.repeat.set(opts.repeat || 1, opts.repeat || 1);
        const k = 0.85 * surf.detail;
        params.normalScale = new THREE.Vector2(k, k);
      }
    }
    if (quality !== 'low') {
      const rough = roughTextureFromNoise(size, spec.roughness ?? 0.9);
      if (rough) {
        params.roughnessMap = rough;
        params.roughnessMap.repeat.set(opts.repeat || 1, opts.repeat || 1);
      }
      // AO из той же карты высот, что даёт нормали: щели и стыки темнеют.
      // Нужен uv2 в three до r152; с r152 aoMap использует те же uv, поэтому
      // достаточно продублировать канал uv у геометрий без второго набора.
      if (spec.height && (quality === 'high' || quality === 'ultra')) {
        // AO — низкочастотный: щели и впадины крупнее пикселя, поэтому карта
        // считается в половинном разрешении от базовой и растягивается
        // билинейной фильтрацией. Экономия 4× по времени загрузки
        // (189 → ~50 мс на материал) без видимой разницы в кадре.
        const ao = aoTexture(Math.max(128, Math.min(size, 512) >> 1), spec.height);
        if (ao) {
          params.aoMap = ao;
          params.aoMap.repeat.set(opts.repeat || 1, opts.repeat || 1);
          params.aoMapIntensity = 0.85;
        }
      }
      // Металличность: карта только для металлов, у остальных это константа 0.
      const metal = spec.metalness ?? 0;
      if (metal > 0.4) {
        const mm = metalnessTexture(size, metal, 311 + (name.length * 17));
        if (mm) {
          params.metalnessMap = mm;
          params.metalnessMap.repeat.set(opts.repeat || 1, opts.repeat || 1);
        }
      }
    }
   } catch (err) {
     console.warn('[VEXMORA 3D] текстуры недоступны, используется базовый цвет:', err?.message);
   }
  } else {
    params.color = new THREE.Color(spec.color[0], spec.color[1], spec.color[2]);
  }

  const mat = new THREE.MeshStandardMaterial(params);
  mat.name = name;
  cache.set(key, mat);
  if (params.map || params.normalMap || params.roughnessMap) texturedKeys.add(key);
  return mat;
}

// ── Пошаговая генерация карт ─────────────────────────────────────────────
// На телефоне материал на «Высоком» качестве считается 150–220 мс — это 10+
// пропущенных кадров подряд, и прогресс-бар стоит на месте. Поэтому карта
// строится полосами по несколько строк: между полосами управление
// возвращается браузеру, полоса прогресса двигается, анимация не рвётся.
//
// Генератор устроен как «конструктор полос»: mapJobs(name, quality) возвращает
// список задач { kind, size, rows(total) }, а mapStep(job, ctx) считает не
// больше budgetMs миллисекунд за вызов. Состояние (буферы, позиция) живёт
// в объекте задачи, поэтому её можно прервать и продолжить в следующем кадре.

// Возвращает список задач для материала: альбедо, нормали, шероховатость
export function mapJobs(name, quality = 'high', sizeOverride = 0) {
  const sizeMap = { low: 128, medium: 256, high: 512, ultra: 1024 };
  const size = sizeOverride || sizeMap[quality] || 512;
  const spec = MATERIAL_SPECS[name] || MATERIAL_SPECS.rock;
  const jobs = [];
  if (spec.albedo && quality !== 'low') jobs.push({ kind: 'albedo', size, rows: size, fn: spec.albedo });
  if (spec.height && (quality === 'high' || quality === 'ultra' || sizeOverride)) {
    jobs.push({ kind: 'normal', size, rows: size, fn: spec.height, strength: 3.2 });
  }
  if (quality !== 'low') jobs.push({ kind: 'rough', size, rows: size, roughness: spec.roughness ?? 0.9 });
  return jobs;
}

// Одна порция работы. Возвращает true, когда задача завершена.
export function mapStep(job, budgetMs = 8) {
  if (job.done) return true;
  const size = job.size;
  if (!job.canvas) {
    job.canvas = makeCanvas(size);
    const ctx = job.canvas.getContext('2d');
    job.img = ctx?.createImageData ? ctx.createImageData(size, size) : null;
    if (!job.img) { job.done = true; return true; }
    job.data = job.img.data;
    job.y = 0;
    if (job.kind === 'normal') {
      // Карта высот с рамкой: считаем заранее по строкам, включая крайние
      job.W = size + 2;
      job.heights = new Float32Array(job.W * job.W);
      job.hy = -1;
    }
  }
  const t0 = performance.now();

  if (job.kind === 'normal') {
    // Сначала высоты — по строкам, включая рамку сверху и снизу
    while (job.hy <= size) {
      const y = job.hy;
      const vy = y / size;
      const row = (y + 1) * job.W;
      for (let x = -1; x <= size; x++) job.heights[row + x + 1] = job.fn(x / size, vy, x, y);
      job.hy++;
      if (performance.now() - t0 > budgetMs) return false;
    }
    // Затем нормали из готовой карты высот
    while (job.y < size) {
      const y = job.y;
      const row = (y + 1) * job.W, up = row - job.W, down = row + job.W;
      for (let x = 0; x < size; x++) {
        const i = (y * size + x) * 4;
        const c = x + 1;
        const dx = job.heights[row + c + 1] - job.heights[row + c - 1];
        const dy = job.heights[down + c] - job.heights[up + c];
        const nx = -dx * job.strength, ny = -dy * job.strength;
        const len = Math.sqrt(nx * nx + ny * ny + 1) || 1;
        const d = job.data;
        d[i] = ((nx / len) * 0.5 + 0.5) * 255;
        d[i + 1] = ((ny / len) * 0.5 + 0.5) * 255;
        d[i + 2] = ((1 / len) * 0.5 + 0.5) * 255;
        d[i + 3] = 255;
      }
      job.y++;
      if (performance.now() - t0 > budgetMs) return false;
    }
  } else if (job.kind === 'rough') {
    // Шум досчитываем полосами впереди курсора: к моменту, когда до строки
    // дойдёт заливка, шум для неё уже готов.
    const ahead = Math.min(size - 1, job.y + 32);
    const ready = roughNoiseFill(size, ahead, Math.max(1, budgetMs - (performance.now() - t0)));
    if (!ready) return false;
    const noise = roughNoise(size).buf;
    while (job.y < size) {
      const y = job.y;
      const rowBase = y * size;
      for (let x = 0; x < size; x++) {
        const i = (rowBase + x) * 4;
        const val = Math.min(1, Math.max(0.25, job.roughness + (noise[rowBase + x] - 0.5) * 0.28));
        const px = val * 255;
        const d = job.data;
        d[i] = d[i + 1] = d[i + 2] = px; d[i + 3] = 255;
      }
      job.y++;
      if ((job.y & 3) === 0 && performance.now() - t0 > budgetMs) return false;
    }
  } else {                                     // albedo
    while (job.y < size) {
      const y = job.y;
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const i = (y * size + x) * 4;
        const c = job.fn(x / size, v, x, y);
        const d = job.data;
        d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = c[3] == null ? 255 : c[3];
      }
      job.y++;
      if ((job.y & 3) === 0 && performance.now() - t0 > budgetMs) return false;
    }
  }

  // Готово: заливаем буфер на холст
  job.canvas.getContext('2d').putImageData(job.img, 0, 0);
  job.done = true;
  return true;
}

// Завернуть готовую задачу в текстуру
export function jobToTexture(job, repeat = 1, quality = 'high') {
  if (!job.done || !job.canvas) return null;
  const tex = new THREE.CanvasTexture(job.canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.anisotropy = anisoFor(quality);
  tex.colorSpace = job.kind === 'albedo' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// Прогресс задачи 0…1 (для полосы загрузки)
export function jobProgress(job) {
  if (job.done) return 1;
  if (job.kind === 'normal') {
    const total = (job.size + 2) + job.size;
    const done = (job.hy + 1) + job.y;
    return Math.max(0, Math.min(1, done / total));
  }
  return Math.max(0, Math.min(1, (job.y || 0) / job.size));
}

// Применить готовую задачу к материалу
export function applyJob(mat, job, opts = {}) {
  if (!job.done || !job.canvas) return false;
  const quality = opts.quality || 'high';
  const tex = jobToTexture(job, opts.repeat || 1, quality);
  if (!tex) return false;
  if (job.kind === 'albedo') {
    if (mat.map) mat.map.dispose();
    mat.map = tex;
    mat.color = new THREE.Color(0xffffff);
    mat.userData.hasAlbedo = true;
  } else if (job.kind === 'normal') {
    if (mat.normalMap) mat.normalMap.dispose();
    mat.normalMap = tex;
    // Имя материала берём из mat.name: applyJob не получает его отдельным
    // аргументом, а прежняя правка обращалась к несуществующей переменной
    // name и роняла весь запуск 3D (ReferenceError в кадре апгрейда текстур).
    const surf = surfaceDetail(mat.name || job.name || '');
    const k = 0.85 * surf.detail;
    mat.normalScale = new THREE.Vector2(k, k);
  } else {
    if (mat.roughnessMap) mat.roughnessMap.dispose();
    mat.roughnessMap = tex;
  }
  mat.needsUpdate = true;
  return true;
}

// ── Прогрессивная текстурировка ──────────────────────────────────────────
// Генерация одной текстуры 512² занимает на телефоне десятки миллисекунд,
// а ультра (1024² + нормали) — сотни. Раньше все 15 материалов строились
// одним синхронным блоком: телефон «замирал» на 3–12 секунд без прогресса.
// Теперь материал создаётся сразу (цвет), а карты дорисовываются по одной.
function paintMaps(mat, name, opts = {}) {
  const quality = opts.quality || 'high';
  const sizeMap = { low: 128, medium: 256, high: 512, ultra: 1024 };
  const size = opts.size || sizeMap[quality] || 512;
  const spec = MATERIAL_SPECS[name] || MATERIAL_SPECS.rock;
  let canvasReady = false;
  try {
    canvasReady = typeof document !== 'undefined' && !!document.createElement &&
      !!document.createElement('canvas')?.getContext?.('2d');
  } catch { canvasReady = false; }
  if (!canvasReady || quality === 'low') return false;
  try {
    if (spec.albedo) {
      const cv = albedoTexture(size, spec.albedo);
      if (cv) {
        mat.map = toTexture(cv, opts.repeat || 1, anisoFor(quality));
        mat.color = new THREE.Color(0xffffff);
      }
    }
    if (spec.height && (quality === 'high' || quality === 'ultra')) {
      const surf = surfaceDetail(name);
      const nrm = normalTexture(size, spec.height, surf.bump);
      if (nrm) {
        mat.normalMap = nrm;
        mat.normalMap.repeat.set(opts.repeat || 1, opts.repeat || 1);
        const k = 0.85 * surf.detail;
        mat.normalScale = new THREE.Vector2(k, k);
      }
    }
    if (quality !== 'low') {
      const rough = roughTextureFromNoise(size, spec.roughness ?? 0.9);
      if (rough) {
        mat.roughnessMap = rough;
        mat.roughnessMap.repeat.set(opts.repeat || 1, opts.repeat || 1);
      }
    }
    mat.needsUpdate = true;
    return true;
  } catch (err) {
    console.warn('[VEXMORA 3D] текстуры недоступны, используется базовый цвет:', err?.message);
    return false;
  }
}

// Кэш «материал дотекстурирован» — чтобы не перерисовывать при повторных вызовах
const texturedKeys = new Set();

// ── Двухфазная текстурировка ─────────────────────────────────────────────
// Фаза 1 (старт): быстрые карты 128². Это ~1 мс на материал вместо 150–200,
//   игра запускается сразу, а не через 4 секунды ожидания.
// Фаза 2 (в игре): полные карты 256/512/1024 дорисовываются по одной за кадр
//   и подменяют черновые. Игрок в это время уже играет.
//
// Черновые карты помечаются userData.draft = true: по этой пометке доработка
// знает, что материал ещё не финальный, и не пересчитывает готовые.
const draftKeys = new Set();          // materialKey -> ждёт полной карты
const DRAFT_SIZE = 128;

export function markDraft(key) { draftKeys.add(key); return draftKeys.size; }
export function draftPending() { return [...draftKeys]; }
export function draftCount() { return draftKeys.size; }
export function clearDraftQueue() { draftKeys.clear(); }

// Возвращает материалы без текстур: базовый цвет + параметры
export function createMaterialBase(name, opts = {}) {
  const quality = opts.quality || 'high';
  const key = `${name}:${quality}:${opts.repeat || 1}`;
  if (cache.has(key)) return cache.get(key);
  const spec = MATERIAL_SPECS[name] || MATERIAL_SPECS.rock;
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(spec.color[0], spec.color[1], spec.color[2]),
    roughness: spec.roughness ?? 0.9,
    metalness: spec.metalness ?? 0,
    ...(opts.params || {})
  });
  mat.name = name;
  mat.userData.baseKey = key;
  mat.userData.baseOpts = { quality, repeat: opts.repeat || 1 };
  cache.set(key, mat);
  return mat;
}

// Список всех материалов, которым нужна текстурировка на текущем качестве
export function materialNames() {
  return Object.keys(MATERIAL_SPECS);
}

// Дотекстурировать один материал по имени (один вызов = один материал = кадр)
export function textureMaterial(name, quality = 'high') {
  const key = `${name}:${quality}:1`;
  const mat = cache.get(key) || createMaterialBase(name, { quality });
  if (texturedKeys.has(key)) return false;
  texturedKeys.add(key);
  draftKeys.delete(key);
  paintMaps(mat, name, { quality });
  return true;
}

// Фаза 1: черновые карты 128² — «пятнами», но почти мгновенно.
export function textureMaterialDraft(name, quality = 'high') {
  const key = `${name}:${quality}:1`;
  const mat = cache.get(key) || createMaterialBase(name, { quality });
  if (texturedKeys.has(key)) return false;
  if (mat.userData.draftDone) return false;
  mat.userData.draftDone = true;
  // Исходный цвет сохраняем: пока карт нет, материал рисуется им
  mat.userData.baseColor = mat.color ? mat.color.clone() : null;
  paintMaps(mat, name, { quality, size: DRAFT_SIZE });
  markDraft(key);
  return true;
}

// Сколько черновых карт ждёт доработки
export function pendingUpgrades() { return draftKeys.size; }

// Материал по имени+качеству (для пошаговой доработки)
export function getMaterial(name, quality = 'high') {
  return cache.get(`${name}:${quality}:1`) || null;
}

// Материал доработан полностью — убрать из очереди
export function finishUpgrade(name, quality = 'high') {
  const key = `${name}:${quality}:1`;
  draftKeys.delete(key);
  texturedKeys.add(key);
}

// Имена материалов, ожидающих полной карты (в порядке появления).
// В очереди лежат ключи вида «name:quality:repeat» — наружу отдаём имя,
// потому что mapJobs()/getMaterial() работают с ним.
export function upgradeQueue() {
  return [...draftKeys].map((k) => k.split(':')[0]);
}

// Сколько материалов уже готово (для прогресс-бара)
export function texturedCount(quality = 'high') {
  let n = 0;
  for (const name of Object.keys(MATERIAL_SPECS)) if (texturedKeys.has(`${name}:${quality}:1`)) n++;
  return n;
}

// Простой цветной материал (для деталей, без текстур — экономия на мелких объектах)
const colorCache = new Map();
export function colorMaterial(hex, opts = {}) {
  const key = `${hex}:${JSON.stringify(opts)}`;
  if (colorCache.has(key)) return colorCache.get(key);
  const mat = new THREE.MeshStandardMaterial({ color: hex, ...opts });
  colorCache.set(key, mat);
  return mat;
}

// Эмиссивный материал (кристаллы, лава, магия, окна)
const emissiveCache = new Map();
export function emissiveMaterial(hex, intensity = 1.6, opts = {}) {
  const key = `${hex}:${intensity}:${JSON.stringify(opts)}`;
  if (emissiveCache.has(key)) return emissiveCache.get(key);
  const mat = new THREE.MeshStandardMaterial({
    color: hex, emissive: hex, emissiveIntensity: intensity,
    roughness: 0.35, metalness: 0.1, ...opts
  });
  emissiveCache.set(key, mat);
  return mat;
}

export function clearMaterialCache() {
  texturedKeys.clear();
  pendingTextures.clear();
  draftKeys.clear();
  cache.clear();
  roughNoiseCache.clear();
  for (const m of colorCache.values()) m.dispose?.();
  colorCache.clear();
  for (const m of emissiveCache.values()) m.dispose?.();
  emissiveCache.clear();
}
