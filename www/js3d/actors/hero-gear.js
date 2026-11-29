// VEXMORA 3D — экипировка героя как отдельные модели.
//
// Раньше одежда была «нарисована» на теле: торс — та же геометрия, что и тело,
// только другим материалом. Из-за этого нельзя было ни снять плащ, ни надеть
// доспех поверх, ни показать, что туника подпоясана.
//
// Здесь каждый слой существует отдельно и надевается на тело:
//   • туника с воротом, рукавами и кожаным ремнём;
//   • штаны с манжетами и сапоги с голенищами и подошвой;
//   • перчатки с раструбом, наручи и наплечники;
//   • нагрудник из трёх пластин с клёпками и бармицей;
//   • плащ с воротом-капюшоном на застёжке;
//   • ножны на поясе и перевязь через спину — для «оружие за спиной».
//
// Все детали возвращаются как { mesh, part } и складываются в группы, которые
// анимация двигает вместе с телом: рукав — с плечом, голенище — с голенью.

import * as THREE from 'three';
import { loftBody, mergeAll } from './hero-anatomy.js';

const TAU = Math.PI * 2;

/** Хелпер: меш из нескольких геометрий с одним материалом. */
function meshOf(geos, material, name) {
  const geo = mergeAll(geos.filter(Boolean));
  if (!geo) return null;
  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  if (name) mesh.name = name;
  return mesh;
}

// ── Туника ───────────────────────────────────────────────────────────────
// Свободная ткань поверх торса: у плеч шире тела, к подолу расширяется,
// по кругу идут вертикальные складки. Подол ниже бёдер — так силуэт
// читается как одежда, а не как обтянутый костюм.
export function tunic(segments = 12) {
  const body = loftBody({
    segments,
    folds: { count: 12, depth: 0.045, phase: 0.4 },
    capBottom: false,
    capTop: true,
    sections: [
      { y: -0.02, rx: 0.185, rz: 0.135, cz: 0.006 },
      { y: 0.10, rx: 0.176, rz: 0.128, cz: 0.004 },
      { y: 0.22, rx: 0.163, rz: 0.118, cz: 0.002 },
      { y: 0.32, rx: 0.176, rz: 0.126, cz: 0.006 },
      { y: 0.44, rx: 0.198, rz: 0.140, cz: 0.010 },
      { y: 0.56, rx: 0.208, rz: 0.140, cz: 0.008 },
      { y: 0.64, rx: 0.194, rz: 0.128, cz: 0.000 },
      { y: 0.70, rx: 0.128, rz: 0.102, cz: -0.006 }
    ]
  });
  // Ворот: валик по горловине
  const collar = new THREE.TorusGeometry(0.088, 0.016, 6, 16);
  collar.rotateX(Math.PI / 2);
  collar.translate(0, 0.695, -0.004);
  return mergeAll([body, collar]);
}

/** Рукав: короткий, по форме плеча, с манжетой у края. */
export function sleeve() {
  const body = loftBody({
    segments: 12,
    folds: { count: 8, depth: 0.06 },
    capBottom: false,
    capTop: true,
    sections: [
      { y: 0.020, rx: 0.074, rz: 0.070 },
      { y: 0.090, rx: 0.080, rz: 0.075 },
      { y: 0.160, rx: 0.086, rz: 0.080 },
      { y: 0.230, rx: 0.082, rz: 0.076 }
    ]
  });
  const cuff = new THREE.TorusGeometry(0.076, 0.011, 5, 12);
  cuff.rotateX(Math.PI / 2);
  cuff.translate(0, 0.026, 0);
  return mergeAll([body, cuff]);
}

// ── Штаны и обувь ────────────────────────────────────────────────────────
/** Штанина: свободная сверху, собрана у щиколотки в манжету. */
export function trouserLeg() {
  const body = loftBody({
    segments: 12,
    folds: { count: 9, depth: 0.05 },
    capBottom: false,
    capTop: true,
    sections: [
      { y: 0.000, rx: 0.062, rz: 0.064, cz: 0.004 },
      { y: 0.070, rx: 0.070, rz: 0.074, cz: 0.006 },
      { y: 0.170, rx: 0.086, rz: 0.094, cz: 0.010 },
      { y: 0.290, rx: 0.098, rz: 0.110, cz: 0.014 },
      { y: 0.400, rx: 0.102, rz: 0.116, cz: 0.010 }
    ]
  });
  const cuff = new THREE.CylinderGeometry(0.068, 0.064, 0.05, 12, 1, true);
  cuff.translate(0, 0.020, 0.004);
  return mergeAll([body, cuff]);
}

/** Сапог: голенище, подъём и подошва с каблуком — три отдельных объёма. */
export function boot() {
  // Голенище — конус, повторяющий голень
  const shaft = loftBody({
    segments: 12,
    capBottom: false,
    capTop: true,
    sections: [
      { y: 0.000, rx: 0.050, rz: 0.054, cz: 0.004 },
      { y: 0.070, rx: 0.054, rz: 0.060, cz: 0.002 },
      { y: 0.150, rx: 0.060, rz: 0.068, cz: -0.004 },
      { y: 0.200, rx: 0.058, rz: 0.062, cz: -0.002 }
    ]
  });
  // Подъём: от лодыжки к носку
  const vamp = loftBody({
    segments: 10,
    capBottom: true,
    capTop: true,
    sections: [
      { y: 0.000, rx: 0.048, rz: 0.060, cz: 0.020 },
      { y: 0.040, rx: 0.052, rz: 0.070, cz: 0.028 },
      { y: 0.075, rx: 0.046, rz: 0.060, cz: 0.018 }
    ]
  });
  return mergeAll([shaft, vamp]);
}

/** Подошва: отдельная деталь, иначе сапог «врастает» в землю. */
export function bootSole() {
  const shape = new THREE.Shape();
  shape.moveTo(-0.034, -0.036);
  shape.bezierCurveTo(-0.054, -0.012, -0.056, 0.022, -0.034, 0.044);
  shape.lineTo(0.090, 0.046);
  shape.bezierCurveTo(0.118, 0.044, 0.130, 0.016, 0.124, -0.010);
  shape.bezierCurveTo(0.114, -0.030, 0.076, -0.040, 0.020, -0.040);
  shape.lineTo(-0.034, -0.036);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.022, bevelEnabled: false, curveSegments: 4
  });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, 0.012, 0);
  return geo;
}

// ── Руки: перчатки и наручи ──────────────────────────────────────────────
/** Перчатки: манжета-раструб и тыльная накладка. */
export function glove() {
  const cuff = loftBody({
    segments: 10,
    capBottom: false,
    capTop: true,
    sections: [
      { y: 0.000, rx: 0.036, rz: 0.030 },
      { y: 0.040, rx: 0.042, rz: 0.034 },
      { y: 0.070, rx: 0.046, rz: 0.036 }
    ]
  });
  const back = new THREE.BoxGeometry(0.062, 0.040, 0.012);
  back.translate(0, 0.084, 0.020);
  return mergeAll([cuff, back]);
}

/** Наруч: две пластины на предплечье и ремешок. */
export function bracer() {
  const plate = loftBody({
    segments: 10,
    capBottom: false,
    capTop: false,
    sections: [
      { y: 0.000, rx: 0.040, rz: 0.036 },
      { y: 0.070, rx: 0.046, rz: 0.042 },
      { y: 0.130, rx: 0.050, rz: 0.046 }
    ]
  });
  const strap = new THREE.TorusGeometry(0.046, 0.006, 4, 12);
  strap.rotateX(Math.PI / 2);
  strap.translate(0, 0.060, 0);
  return mergeAll([plate, strap]);
}

// ── Броня ────────────────────────────────────────────────────────────────
/**
 * Нагрудник: три пластины с нахлёстом (грудь, живот, боковые), клёпки по
 * краю. Пластины повторяют изгиб торса, поэтому броня «сидит», а не висит
 * коробкой.
 */
export function cuirass() {
  const plates = [];
  // Грудная пластина — широкая, с вырезом под шею
  plates.push(loftBody({
    segments: 12,
    capBottom: true,
    capTop: false,
    sections: [
      { y: 0.330, rx: 0.196, rz: 0.146, cz: 0.010 },
      { y: 0.420, rx: 0.212, rz: 0.154, cz: 0.012 },
      { y: 0.510, rx: 0.218, rz: 0.150, cz: 0.010 },
      { y: 0.590, rx: 0.206, rz: 0.140, cz: 0.004 },
      { y: 0.640, rx: 0.180, rz: 0.126, cz: 0.000 }
    ]
  }));
  // Нижняя пластина (живот) с нахлёстом
  plates.push(loftBody({
    segments: 12,
    capBottom: true,
    capTop: false,
    sections: [
      { y: 0.180, rx: 0.178, rz: 0.130, cz: 0.006 },
      { y: 0.250, rx: 0.186, rz: 0.136, cz: 0.008 },
      { y: 0.320, rx: 0.196, rz: 0.142, cz: 0.010 },
      { y: 0.350, rx: 0.198, rz: 0.144, cz: 0.010 }
    ]
  }));
  // Клёпки: по три с каждой стороны на верхней пластине
  for (const side of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const rivet = new THREE.SphereGeometry(0.009, 6, 5);
      rivet.translate(side * (0.186 - i * 0.008), 0.38 + i * 0.09, 0.126 - i * 0.004);
      plates.push(rivet);
    }
  }
  return mergeAll(plates);
}

/** Наплечник: две сегментные пластины, вторая свисает на дельту. */
export function pauldron() {
  const top = new THREE.SphereGeometry(0.098, 10, 6, 0, TAU, 0, Math.PI / 2.1);
  top.scale(1.1, 0.85, 1.0);
  top.translate(0, 0.010, 0);
  const lower = new THREE.SphereGeometry(0.082, 8, 5, 0, TAU, 0, Math.PI / 2.3);
  lower.scale(1.08, 0.7, 1.0);
  lower.translate(0, -0.052, 0);
  return mergeAll([top, lower]);
}

/** Бармица (кольчужная юбка от нагрудника) — прикрывает бёдра. */
export function fauld() {
  return loftBody({
    segments: 12,
    folds: { count: 14, depth: 0.05 },
    capBottom: false,
    capTop: false,
    sections: [
      { y: 0.020, rx: 0.190, rz: 0.140, cz: 0.006 },
      { y: 0.090, rx: 0.198, rz: 0.146, cz: 0.008 },
      { y: 0.150, rx: 0.204, rz: 0.150, cz: 0.008 }
    ]
  });
}

/** Шлем: купол, наносник, нащёчники и гребень. */
export function helmet() {
  const dome = new THREE.SphereGeometry(0.098, 12, 8, 0, TAU, 0, Math.PI / 1.9);
  dome.scale(1.0, 1.05, 1.02);
  const rim = new THREE.TorusGeometry(0.096, 0.012, 4, 12);
  rim.rotateX(Math.PI / 2);
  rim.translate(0, 0.004, 0);
  const nose = new THREE.BoxGeometry(0.018, 0.060, 0.016);
  nose.translate(0, -0.020, 0.094);
  const cheekL = new THREE.BoxGeometry(0.014, 0.052, 0.048);
  cheekL.translate(-0.090, -0.024, 0.036);
  const cheekR = cheekL.clone();
  cheekR.translate(0.180, 0, 0);
  const crest = new THREE.BoxGeometry(0.014, 0.052, 0.150);
  crest.translate(0, 0.062, -0.010);
  return mergeAll([dome, rim, nose, cheekL, cheekR, crest]);
}

// ── Плащ ─────────────────────────────────────────────────────────────────
/**
 * Плащ с воротом. Полотно строится сеткой с запасом сегментов по высоте —
 * анимация гнёт его по ветру, и чем больше рядов, тем плавнее волна.
 */
export function capeMesh(width = 0.56, height = 1.02, cols = 5, rows = 10) {
  const geo = new THREE.PlaneGeometry(width, height, cols, rows);
  // Слегка скруглить плечи: углы полотна подняты к вороту
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i);
    const t = (y + height / 2) / height;              // 0 низ, 1 верх
    pos.setX(i, x * (0.72 + t * 0.28));
    pos.setZ(i, Math.sin((x / width) * Math.PI) * 0.05 * (1 - t));
  }
  geo.computeVertexNormals();
  return geo;
}

/** Ворот плаща на застёжке: два «крыла» и застёжка. */
export function capeClasp() {
  const left = new THREE.BoxGeometry(0.10, 0.07, 0.05);
  left.translate(-0.055, 0.66, -0.09);
  const right = new THREE.BoxGeometry(0.10, 0.07, 0.05);
  right.translate(0.055, 0.66, -0.09);
  const pin = new THREE.CylinderGeometry(0.012, 0.012, 0.030, 8);
  pin.rotateZ(Math.PI / 2);
  pin.translate(0, 0.665, -0.075);
  return mergeAll([left, right, pin]);
}

// ── Оружие на теле ───────────────────────────────────────────────────────
/** Ножны на поясе: две створки, устье и наконечник. */
export function scabbard(length = 0.78) {
  const shell = new THREE.BoxGeometry(0.062, length, 0.028);
  const throat = new THREE.TorusGeometry(0.034, 0.010, 4, 10);
  throat.rotateX(Math.PI / 2);
  throat.scale(1, 1, 0.5);
  throat.translate(0, length * 0.46, 0);
  const tip = new THREE.ConeGeometry(0.032, 0.07, 6);
  tip.rotateX(Math.PI);
  tip.scale(1, 1, 0.5);
  tip.translate(0, -length * 0.52, 0);
  return mergeAll([shell, throat, tip]);
}

/** Перевязь через спину: ремень с пряжкой для оружия за спиной. */
export function backStrap() {
  const belt = new THREE.BoxGeometry(0.052, 1.10, 0.016);
  belt.rotateZ(0.55);
  belt.translate(0.02, 0.36, -0.128);
  const buckle = new THREE.BoxGeometry(0.055, 0.050, 0.020);
  buckle.translate(0.20, 0.56, -0.132);
  return mergeAll([belt, buckle]);
}
