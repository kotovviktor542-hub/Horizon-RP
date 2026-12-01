// VEXMORA 3D — лицо и причёска героя.
//
// Лицо собирается из анатомически осмысленных объёмов, а не из наклеенных
// шариков: глаз сидит в глазнице под веком, нос имеет спинку и крылья,
// губы — верхнюю, нижнюю и уголки, брови повторяют надбровную дугу.
//
// Волосы — не «купол на голове», а масса из прядей: у корней они толще и
// идут назад, к концам сужаются и загибаются. Это даёт объём и силуэт
// причёски, который читается даже в мелком масштабе на телефоне.

import * as THREE from 'three';
import { mergeAll } from './hero-anatomy.js';

const TAU = Math.PI * 2;

/**
 * Глаз: яблоко, радужка, зрачок и блик. Веки — отдельной геометрией, чтобы
 * они перекрывали яблоко сверху и снизу, как настоящие.
 */
export function eyeGeometry() {
  const parts = [];
  // Яблоко (немного сплюснуто по глубине)
  const ball = new THREE.SphereGeometry(0.0195, 12, 10);
  ball.scale(1, 1, 0.88);
  parts.push({ geo: ball, kind: 'sclera' });
  // Радужка
  const iris = new THREE.CircleGeometry(0.0092, 12);
  iris.translate(0, 0, 0.0175);
  parts.push({ geo: iris, kind: 'iris' });
  // Зрачок
  const pupil = new THREE.CircleGeometry(0.0044, 10);
  pupil.translate(0, 0, 0.0180);
  parts.push({ geo: pupil, kind: 'pupil' });
  // Блик — маленькое пятно света, именно оно делает взгляд живым
  const glint = new THREE.CircleGeometry(0.0022, 8);
  glint.translate(-0.003, 0.003, 0.0184);
  parts.push({ geo: glint, kind: 'glint' });
  return parts;
}

/** Верхнее и нижнее веко: тонкие изогнутые полосы поверх глазного яблока. */
export function eyelids() {
  const parts = [];
  // Верхнее веко — дуга от внутреннего угла к внешнему
  const upper = new THREE.TorusGeometry(0.0205, 0.0032, 3, 8, Math.PI * 0.95);
  upper.rotateZ(-0.06);
  upper.translate(0, 0.003, 0.006);
  parts.push(upper);
  const lower = new THREE.TorusGeometry(0.0198, 0.0024, 3, 8, Math.PI * 0.8);
  lower.rotateZ(Math.PI + 0.12);
  lower.translate(0, -0.006, 0.006);
  parts.push(lower);
  return mergeAll(parts);
}

/**
 * Нос: спинка (сужается кверху), кончик и два крыла с ноздрями.
 * Крылья — ключ: без них нос читается как «клюв».
 */
export function noseGeometry() {
  const bridge = new THREE.BoxGeometry(0.019, 0.052, 0.030);
  bridge.translate(0, 0.010, 0.006);
  const tip = new THREE.SphereGeometry(0.0125, 8, 6);
  tip.scale(1.15, 0.95, 1.0);
  tip.translate(0, -0.014, 0.020);
  const wingL = new THREE.SphereGeometry(0.0092, 7, 6);
  wingL.scale(0.9, 0.85, 1.0);
  wingL.translate(-0.0135, -0.016, 0.012);
  const wingR = wingL.clone();
  wingR.translate(0.027, 0, 0);
  return mergeAll([bridge, tip, wingL, wingR]);
}

/** Губы: верхняя с «луком», нижняя полнее, уголки вниз. */
export function mouthGeometry() {
  const upper = new THREE.TorusGeometry(0.0165, 0.0042, 4, 12, Math.PI);
  upper.rotateZ(Math.PI);
  upper.scale(1, 0.42, 1);
  upper.translate(0, -0.002, 0.006);
  const lower = new THREE.TorusGeometry(0.0145, 0.0052, 4, 12, Math.PI);
  lower.scale(1, 0.46, 1);
  lower.translate(0, -0.010, 0.006);
  return mergeAll([upper, lower]);
}

/** Ухо: раковина (полый конус), козелок и мочка. */
export function earGeometry() {
  const shell = new THREE.SphereGeometry(0.026, 8, 6, 0, TAU, 0, Math.PI * 0.62);
  shell.scale(0.42, 1.25, 0.80);
  const helix = new THREE.TorusGeometry(0.020, 0.0042, 3, 8, Math.PI * 1.35);
  helix.rotateY(Math.PI / 2);
  helix.rotateX(0.35);
  helix.scale(1, 1.15, 1);
  helix.translate(0.004, 0.004, 0);
  const lobe = new THREE.SphereGeometry(0.0105, 6, 5);
  lobe.scale(0.5, 0.85, 0.8);
  lobe.translate(0.001, -0.024, 0.002);
  const tragus = new THREE.SphereGeometry(0.0062, 5, 4);
  tragus.scale(0.6, 1, 0.8);
  tragus.translate(0.006, -0.004, 0.008);
  return mergeAll([shell, helix, lobe, tragus]);
}

/**
 * Бровь: три сегмента по надбровной дуге, каждый повёрнут по ходу дуги.
 * Одной палочкой бровь не сделать — она читается как наклейка.
 */
export function eyebrowGeometry(side = 1) {
  const segs = [];
  const pts = [
    { x: -0.026, y: 0.004, w: 0.020, th: 0.0060, rot: 0.10 },
    { x: 0.000, y: 0.010, w: 0.022, th: 0.0068, rot: 0.26 },
    { x: 0.026, y: 0.008, w: 0.018, th: 0.0052, rot: 0.42 }
  ];
  for (const p of pts) {
    const g = new THREE.BoxGeometry(p.w, p.th, 0.011);
    g.rotateZ(p.rot);
    g.translate(p.x * side, p.y, 0);
    segs.push(g);
  }
  return mergeAll(segs);
}

/**
 * Причёска: масса волос из прядей.
 * @param {number} seed разный рисунок у разных вариантов (причёска не одна)
 */
export function hairGeometry(seed = 1) {
  const parts = [];
  const rnd = (n) => {
    const v = Math.sin(seed * 12.9898 + n * 78.233) * 43758.5453;
    return v - Math.floor(v);
  };

  // 1. Основа: шапка волос, посаженная чуть выше линии лба и сзади
  const cap = new THREE.SphereGeometry(0.098, 10, 7, 0, TAU, 0, Math.PI / 1.75);
  cap.scale(1.02, 1.08, 1.04);
  cap.translate(0, 0.012, -0.008);
  parts.push(cap);

  // 2. Пряди по куполу: 3 ряда, в каждом 7–9 прядей, концы сужаются
  const rows = [
    { y: 0.052, r: 0.088, count: 8, len: 0.075, lean: 0.55 },
    { y: 0.020, r: 0.100, count: 9, len: 0.095, lean: 0.75 },
    { y: -0.018, r: 0.098, count: 6, len: 0.115, lean: 0.95 }
  ];
  for (let ri = 0; ri < rows.length; ri++) {
    const row = rows[ri];
    for (let i = 0; i < row.count; i++) {
      // Пропускаем переднюю часть нижних рядов: там лицо
      const a = (i / row.count) * TAU + ri * 0.35;
      const front = Math.cos(a) > 0.55;
      if (front && ri >= 1) continue;
      const len = row.len * (0.8 + rnd(ri * 31 + i) * 0.45);
      const strand = new THREE.ConeGeometry(0.0135 + rnd(i) * 0.005, len, 4);
      // Прядь растёт от корней наружу-вниз
      strand.translate(0, -len / 2, 0);
      strand.rotateX(row.lean + rnd(ri * 7 + i) * 0.35);
      strand.rotateZ((rnd(i * 3 + ri) - 0.5) * 0.6);
      strand.translate(
        Math.cos(a) * row.r * 0.94,
        row.y,
        Math.sin(a) * row.r * 0.94 - 0.010
      );
      parts.push(strand);
    }
  }

  // 3. Чёлка: несколько прядей надо лбом, чуть набок
  for (let i = 0; i < 4; i++) {
    const t = i / 3;
    const strand = new THREE.ConeGeometry(0.012, 0.085 + t * 0.02, 4);
    strand.translate(0, -0.042, 0);
    strand.rotateX(0.5);
    strand.rotateZ(-0.25 + t * 0.5);
    strand.translate(-0.05 + t * 0.10, 0.078, 0.072);
    parts.push(strand);
  }

  // 4. Затылок: длинные пряди до шеи
  for (let i = 0; i < 4; i++) {
    const a = Math.PI * (0.62 + (i / 3) * 0.76);
    const len = 0.10 + rnd(i * 13) * 0.05;
    const strand = new THREE.ConeGeometry(0.016, len, 4);
    strand.translate(0, -len / 2, 0);
    strand.rotateX(0.9);
    strand.translate(Math.cos(a) * 0.082, 0.020, Math.sin(a) * 0.082 - 0.012);
    parts.push(strand);
  }

  return mergeAll(parts);
}

/**
 * Борода (для сурового варианта облика): короткая, по линии челюсти.
 */
export function beardGeometry() {
  const parts = [];
  const shell = new THREE.SphereGeometry(0.072, 12, 8, 0, TAU, Math.PI * 0.34, Math.PI * 0.5);
  shell.scale(1.0, 0.9, 0.86);
  shell.translate(0, 0.030, 0.014);
  parts.push(shell);
  // Бакенбарды
  for (const side of [-1, 1]) {
    const sideburn = new THREE.BoxGeometry(0.016, 0.048, 0.030);
    sideburn.translate(side * 0.070, 0.040, 0.030);
    parts.push(sideburn);
  }
  return mergeAll(parts);
}

/** Шрам через бровь и щёку — деталь, которая делает лицо «прожитым». */
export function scarGeometry() {
  const parts = [];
  for (let i = 0; i < 4; i++) {
    const seg = new THREE.BoxGeometry(0.0075, 0.010, 0.004);
    seg.rotateZ(0.28);
    seg.translate(0.052 + i * 0.004, 0.046 - i * 0.014, 0.040);
    parts.push(seg);
  }
  return mergeAll(parts);
}
