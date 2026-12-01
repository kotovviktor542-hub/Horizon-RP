// VEXMORA 3D — анатомия персонажа: тело из профилей, а не из цилиндров.
//
// Раньше герой был собран из готовых примитивов (CylinderGeometry на руку, на
// ногу, на шею). У цилиндра постоянное сечение: рука не сужается к кисти, бедро
// не переходит в колено, спина остаётся плоской. Из-за этого силуэт читался
// как «манекен из труб», сколько деталей поверх него ни навесь.
//
// Здесь тело строится иначе:
//   1. Профиль — набор сечений по высоте, у каждого свой радиус и сдвиг.
//      Сегментов по кругу: торс 20, конечности 16, череп 22. При 12 сегментах
//      кольцо сечения превращается в 12-угольник, и на плече и бедре виден
//      «угол» — именно это читается как дешёвая модель, сколько деталей
//      поверх неё ни навесь.
//      Сечения соединяются замкнутым кольцом, кольца — в поверхность.
//   2. Нормали считаются по поверхности, поэтому блик ложится по форме:
//      видно округлость плеча, изгиб икры, сужение предплечья к запястью.
//   3. Сечений можно дать больше (у головы — 20), и модель остаётся лёгкой:
//      полигоны уходят туда, где читается силуэт, а не в затылок.
//
// Всё возвращается как BufferGeometry с position/normal/uv — такие геометрии
// склеиваются общей утилитой merge.js и корректно работают с PBR-материалами.

import * as THREE from 'three';

const TAU = Math.PI * 2;

/**
 * Кольцо точек эллипса в плоскости XZ.
 */
function ellipse(segments, rx, rz, cz = 0, cx = 0) {
  const pts = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * TAU;
    pts.push({ x: cx + Math.cos(a) * rx, z: cz + Math.sin(a) * rz });
  }
  return pts;
}

/**
 * Тело из горизонтальных сечений: главный конструктор.
 * @param {Object} opts
 * @param {number} opts.segments число сегментов по кругу (8–24)
 * @param {Array<{y:number, rx:number, rz?:number, cz?:number, cx?:number}>} opts.sections
 * @param {boolean} [opts.capTop]
 * @param {boolean} [opts.capBottom]
 */
export function loftBody(opts = {}) {
  const segments = Math.max(3, opts.segments || 12);
  const sections = opts.sections || [];
  const positions = [];
  const uvs = [];

  for (let s = 0; s < sections.length; s++) {
    const sec = sections[s];
    const ring = ellipse(segments, sec.rx, sec.rz ?? sec.rx * 0.85, sec.cz || 0, sec.cx || 0);
    // Складки: радиус гуляет по кругу синусом. Это не «шум ради шума» —
    // именно вертикальные сборки отличают ткань от трубы из пластика.
    const folds = opts.folds;
    for (let i = 0; i < segments; i++) {
      let px = ring[i].x, pz = ring[i].z;
      if (folds && folds.depth) {
        const a = (i / segments) * TAU;
        const k = 1 + Math.sin(a * folds.count + (folds.phase || 0)) * folds.depth;
        px = (sec.cx || 0) + (px - (sec.cx || 0)) * k;
        pz = (sec.cz || 0) + (pz - (sec.cz || 0)) * k;
      }
      positions.push(px, sec.y, pz);
      uvs.push(i / segments, s / Math.max(1, sections.length - 1));
    }
  }

  const indices = [];
  for (let s = 0; s < sections.length - 1; s++) {
    for (let i = 0; i < segments; i++) {
      const a = s * segments + i;
      const b = s * segments + ((i + 1) % segments);
      const c = (s + 1) * segments + i;
      const d = (s + 1) * segments + ((i + 1) % segments);
      indices.push(a, c, b, b, c, d);
    }
  }

  const addCap = (sectionIndex, up) => {
    const base = positions.length / 3;
    const sec = sections[sectionIndex];
    positions.push(sec.cx || 0, sec.y, sec.cz || 0);
    uvs.push(0.5, up ? 1 : 0);
    for (let i = 0; i < segments; i++) {
      const cur = sectionIndex * segments + i;
      const nxt = sectionIndex * segments + ((i + 1) % segments);
      if (up) indices.push(base, cur, nxt);
      else indices.push(base, nxt, cur);
    }
  };
  if (opts.capBottom) addCap(0, false);
  if (opts.capTop) addCap(sections.length - 1, true);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Склейка списка геометрий с общим набором атрибутов. */
export function mergeAll(geos) {
  const list = geos.filter(Boolean);
  if (!list.length) return null;
  if (list.length === 1) return list[0];
  const common = ['position', 'normal', 'uv'];
  for (const g of list) {
    for (const name of Object.keys(g.attributes)) {
      if (!common.includes(name)) g.deleteAttribute(name);
    }
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.index) {
      const count = g.attributes.position.count;
      const idx = new Uint32Array(count);
      for (let i = 0; i < count; i++) idx[i] = i;
      g.setIndex(new THREE.BufferAttribute(idx, 1));
    }
  }
  const total = list.reduce((s, g) => s + g.attributes.position.count, 0);
  const positions = new Float32Array(total * 3);
  const normals = new Float32Array(total * 3);
  const uvs = new Float32Array(total * 2);
  const indices = [];
  let vOff = 0;
  for (const g of list) {
    positions.set(g.attributes.position.array, vOff * 3);
    if (g.attributes.normal) normals.set(g.attributes.normal.array, vOff * 3);
    if (g.attributes.uv) uvs.set(g.attributes.uv.array, vOff * 2);
    const gi = g.index.array;
    for (let i = 0; i < gi.length; i++) indices.push(gi[i] + vOff);
    vOff += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  out.setIndex(indices);
  out.computeVertexNormals();
  return out;
}

// ── Профили тела человека ────────────────────────────────────────────────
// Пропорции канонической фигуры ~1.78 м (ноги на земле в y=0). Числа задают
// форму: где тело сужается (талия, запястье), где расширяется (грудь, икра).

/** Торс: таз → талия → грудная клетка → плечевой пояс. */
export function torsoProfile(segments = 18) {
  return loftBody({
    segments, capBottom: true, capTop: true,
    sections: [
      { y: 0.00, rx: 0.162, rz: 0.118, cz: 0.004 },
      { y: 0.07, rx: 0.176, rz: 0.126, cz: 0.004 },
      { y: 0.15, rx: 0.170, rz: 0.120, cz: 0.002 },
      { y: 0.23, rx: 0.152, rz: 0.108, cz: 0.000 },
      { y: 0.31, rx: 0.147, rz: 0.104, cz: 0.002 },
      { y: 0.40, rx: 0.163, rz: 0.116, cz: 0.006 },
      { y: 0.49, rx: 0.185, rz: 0.130, cz: 0.008 },
      { y: 0.56, rx: 0.196, rz: 0.128, cz: 0.006 },
      { y: 0.62, rx: 0.198, rz: 0.120, cz: 0.000 },
      { y: 0.66, rx: 0.178, rz: 0.108, cz: -0.004 },
      { y: 0.69, rx: 0.140, rz: 0.092, cz: -0.006 }
    ]
  });
}

/** Шея: слегка вперёд, расширяется к плечам. */
export function neckProfile(segments = 16) {
  return loftBody({
    segments, capBottom: true, capTop: true,
    sections: [
      { y: 0.00, rx: 0.062, rz: 0.058, cz: 0.004 },
      { y: 0.04, rx: 0.058, rz: 0.054, cz: 0.002 },
      { y: 0.08, rx: 0.055, rz: 0.052, cz: 0.000 },
      { y: 0.12, rx: 0.058, rz: 0.056, cz: -0.004 }
    ]
  });
}

/**
 * Голова. Форма важнее деталей: если череп — шар, никакие глаза не спасут.
 * Череп вытянут назад, лицо уплощено, подбородок сдвинут вперёд.
 */
export function skullProfile(segments = 20) {
  return loftBody({
    segments, capBottom: true, capTop: true,
    sections: [
      { y: 0.000, rx: 0.030, rz: 0.030, cz: 0.055 },
      { y: 0.018, rx: 0.048, rz: 0.048, cz: 0.042 },
      { y: 0.040, rx: 0.064, rz: 0.062, cz: 0.028 },
      { y: 0.062, rx: 0.076, rz: 0.074, cz: 0.016 },
      { y: 0.086, rx: 0.083, rz: 0.082, cz: 0.006 },
      { y: 0.112, rx: 0.086, rz: 0.088, cz: 0.000 },
      { y: 0.136, rx: 0.084, rz: 0.090, cz: -0.006 },
      { y: 0.160, rx: 0.078, rz: 0.086, cz: -0.010 },
      { y: 0.182, rx: 0.066, rz: 0.074, cz: -0.012 },
      { y: 0.200, rx: 0.046, rz: 0.052, cz: -0.010 },
      { y: 0.210, rx: 0.020, rz: 0.022, cz: -0.008 }
    ]
  });
}

/** Плечо → локоть: дельтовидная мышца, к локтю сужается. */
export function upperArmProfile(segments = 16) {
  return loftBody({
    segments, capBottom: true, capTop: true,
    sections: [
      { y: 0.000, rx: 0.050, rz: 0.048 },   // локоть
      { y: 0.070, rx: 0.056, rz: 0.053 },   // двуглавая
      { y: 0.150, rx: 0.062, rz: 0.058 },
      { y: 0.230, rx: 0.068, rz: 0.062 },   // плечо
      { y: 0.300, rx: 0.064, rz: 0.060 },   // под дельтой
      { y: 0.340, rx: 0.056, rz: 0.054 }
    ]
  });
}

/** Локоть → запястье: к кисти рука заметно тоньше — это ключ к «живой» руке. */
export function foreArmProfile(segments = 14) {
  return loftBody({
    segments, capBottom: true, capTop: true,
    sections: [
      { y: 0.000, rx: 0.032, rz: 0.028 },   // запястье
      { y: 0.050, rx: 0.036, rz: 0.032 },
      { y: 0.130, rx: 0.043, rz: 0.039 },   // предплечье
      { y: 0.210, rx: 0.050, rz: 0.045 },
      { y: 0.270, rx: 0.052, rz: 0.048 }    // локоть
    ]
  });
}

/** Бедро → колено: объём сзади, сужение к колену. */
export function thighProfile(segments = 14) {
  return loftBody({
    segments, capBottom: true, capTop: true,
    sections: [
      { y: 0.000, rx: 0.062, rz: 0.064, cz: 0.004 },
      { y: 0.090, rx: 0.070, rz: 0.074, cz: 0.008 },
      { y: 0.200, rx: 0.082, rz: 0.090, cz: 0.012 },
      { y: 0.320, rx: 0.092, rz: 0.104, cz: 0.014 },
      { y: 0.420, rx: 0.096, rz: 0.110, cz: 0.010 },
      { y: 0.460, rx: 0.090, rz: 0.100, cz: 0.004 }
    ]
  });
}

/** Голень → стопа: икра сзади, тонкая лодыжка. */
export function shinProfile(segments = 14) {
  return loftBody({
    segments, capBottom: true, capTop: true,
    sections: [
      { y: 0.000, rx: 0.038, rz: 0.040, cz: 0.004 },
      { y: 0.060, rx: 0.040, rz: 0.044, cz: 0.006 },
      { y: 0.140, rx: 0.049, rz: 0.058, cz: -0.006 },
      { y: 0.230, rx: 0.048, rz: 0.052, cz: -0.004 },
      { y: 0.330, rx: 0.052, rz: 0.054, cz: 0.002 },
      { y: 0.380, rx: 0.056, rz: 0.056, cz: 0.004 }
    ]
  });
}

/** Стопа: пятка → подъём → носок, с фаской по краю. */
export function footGeometry() {
  const shape = new THREE.Shape();
  shape.moveTo(-0.028, -0.030);
  shape.bezierCurveTo(-0.046, -0.010, -0.048, 0.020, -0.030, 0.038);
  shape.lineTo(0.082, 0.040);
  shape.bezierCurveTo(0.108, 0.038, 0.118, 0.014, 0.112, -0.008);
  shape.bezierCurveTo(0.104, -0.026, 0.070, -0.034, 0.020, -0.034);
  shape.bezierCurveTo(-0.004, -0.034, -0.020, -0.034, -0.028, -0.030);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.062, bevelEnabled: true, bevelThickness: 0.012,
    bevelSize: 0.010, bevelSegments: 1, curveSegments: 4
  });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, 0.030, 0);
  return geo;
}

/**
 * Ладонь с четырьмя пальцами по три фаланги и отставленным большим.
 * Пальцы полусогнуты: прямая растопыренная кисть читается как «перчатка
 * манекена», полусогнутая — как живая рука.
 */
export function handGeometry(segments = 8) {
  const parts = [];
  parts.push(loftBody({
    segments, capBottom: true, capTop: true,
    sections: [
      { y: 0.000, rx: 0.030, rz: 0.020 },
      { y: 0.044, rx: 0.040, rz: 0.025 },
      { y: 0.086, rx: 0.041, rz: 0.024 }
    ]
  }));

  const fingerSpecs = [
    { x: -0.031, len: 0.062, r: 0.0082 },
    { x: -0.010, len: 0.072, r: 0.0090 },
    { x: 0.011, len: 0.076, r: 0.0094 },
    { x: 0.032, len: 0.068, r: 0.0088 }
  ];
  for (const f of fingerSpecs) {
    let y = 0.086, z = 0.002, curl = 0;
    const joint = [0.42, 0.52, 0.62];
    for (let k = 0; k < 3; k++) {
      const segLen = f.len * (k === 0 ? 0.42 : k === 1 ? 0.34 : 0.24);
      const r0 = f.r * (1 - k * 0.12);
      const geo = new THREE.CylinderGeometry(r0 * 0.92, r0, segLen, 5, 1);
      geo.translate(0, segLen / 2, 0);
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(joint[k] * 0.55, 0, 0));
      const m = new THREE.Matrix4().compose(
        new THREE.Vector3(f.x, y, z), q, new THREE.Vector3(1, 1, 1)
      );
      geo.applyMatrix4(m);
      parts.push(geo);
      curl += joint[k] * 0.55;
      y += Math.cos(curl) * segLen;
      z += Math.sin(curl) * segLen;
      // Кончик пальца скруглён самим конусом фаланги — отдельная сфера
      // добавляла по 40 трис на палец и в кадре не читалась.

    }
  }

  // Большой палец: две фаланги, отставлен в сторону и вперёд
  let base = new THREE.Vector3(-0.036, 0.040, 0.010);
  const thumbDirs = [
    { dir: new THREE.Vector3(-0.55, 0.72, 0.42), len: 0.042, r: 0.0115 },
    { dir: new THREE.Vector3(-0.30, 0.82, 0.48), len: 0.036, r: 0.0098 }
  ];
  for (const td of thumbDirs) {
    const geo = new THREE.CylinderGeometry(td.r * 0.85, td.r, td.len, 5, 1);
    geo.translate(0, td.len / 2, 0);
    const q = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0), td.dir.clone().normalize()
    );
    geo.applyMatrix4(new THREE.Matrix4().compose(base, q, new THREE.Vector3(1, 1, 1)));
    parts.push(geo);
    base = base.clone().add(td.dir.clone().normalize().multiplyScalar(td.len));
  }

  return mergeAll(parts);
}
